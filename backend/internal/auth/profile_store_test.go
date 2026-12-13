package auth

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"sync"
	"testing"
	"time"

	"github.com/anudeep22003/multiplayer-ai/internal"
	"github.com/anudeep22003/multiplayer-ai/internal/db"
	"github.com/anudeep22003/multiplayer-ai/internal/postgres"
	"github.com/jackc/pgx/v5/pgtype"
)

func TestNormalizeMetadataJSON(t *testing.T) {
	cases := []struct {
		name string
		in   json.RawMessage
		want string
	}{
		{name: "nil defaults to empty json object", in: nil, want: "{}"},
		{name: "empty defaults to empty json object", in: json.RawMessage{}, want: "{}"},
		{name: "invalid json defaults to empty json object", in: json.RawMessage("not-json"), want: "{}"},
		{name: "valid json preserved", in: json.RawMessage(`{"email":"ada@example.com"}`), want: `{"email":"ada@example.com"}`},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			got := normalizeMetadataJSON(tc.in)
			if got != tc.want {
				t.Errorf("normalizeMetadataJSON(%q) = %q, want %q", string(tc.in), got, tc.want)
			}

			// Verify pgx simple protocol (oid=0, TextFormatCode) encodes metadata as JSON text, not bytea hex.
			encoded, err := pgtype.NewMap().Encode(0, pgtype.TextFormatCode, got, nil)
			if err != nil {
				t.Fatalf("pgtype simple-protocol encode error: %v", err)
			}
			if string(encoded) != tc.want {
				t.Errorf("pgtype simple-protocol encoded = %q, want %q", string(encoded), tc.want)
			}
		})
	}
}

func TestPostgresProfileStore_Integration(t *testing.T) {
	dsn := os.Getenv("TEST_DATABASE_URL")
	if dsn == "" {
		t.Skip("TEST_DATABASE_URL not set; skipping integration test")
	}

	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer cancel()

	pool, err := postgres.NewPool(ctx, internal.DBConfig{
		DatabaseURL:       dsn,
		DBMaxConns:        5,
		DBMinConns:        1,
		DBMaxConnLifetime: 5 * time.Minute,
		DBMaxConnIdleTime: time.Minute,
		DBConnectTimeout:  5 * time.Second,
	})
	if err != nil {
		t.Fatalf("connect test db: %v", err)
	}
	defer pool.Close()

	store := NewPostgresProfileStore(pool, db.New(pool))
	provider := fmt.Sprintf("https://test-%d.supabase.co/auth/v1", time.Now().UnixNano())
	subjectA := "sub-a"
	subjectB := "sub-b"

	t.Cleanup(func() {
		cleanupCtx, cleanupCancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cleanupCancel()
		_, _ = pool.Exec(cleanupCtx, `
			DELETE FROM users
			WHERE id IN (SELECT user_id FROM user_identities WHERE provider = $1)
		`, provider)
	})

	identityA := Identity{
		Provider: provider,
		Subject:  subjectA,
		Metadata: json.RawMessage(`{"email":"ada@example.com","user_metadata":{"given_name":"Ada"}}`),
	}

	// Unknown identity returns ErrProfileNotFound.
	if _, err := store.GetProfileByIdentity(ctx, identityA); !errors.Is(err, ErrProfileNotFound) {
		t.Fatalf("GetProfileByIdentity(unknown) error = %v, want ErrProfileNotFound", err)
	}

	// First upsert creates user + identity.
	created, err := store.UpsertProfileForIdentity(ctx, identityA, "ada")
	if err != nil {
		t.Fatalf("UpsertProfileForIdentity(create) error: %v", err)
	}
	if created.UserID == "" || created.Username != "ada" {
		t.Fatalf("unexpected created profile: %+v", created)
	}

	// Subsequent lookup returns the same canonical user.
	found, err := store.GetProfileByIdentity(ctx, identityA)
	if err != nil {
		t.Fatalf("GetProfileByIdentity(found) error: %v", err)
	}
	if found != created {
		t.Errorf("GetProfileByIdentity() = %+v, want %+v", found, created)
	}

	// Updating profile keeps the same UserID, updates username, and updates metadata.
	identityAUpdated := Identity{
		Provider: provider,
		Subject:  subjectA,
		Metadata: json.RawMessage(`{"email":"ada.new@example.com"}`),
	}
	updated, err := store.UpsertProfileForIdentity(ctx, identityAUpdated, "lovelace")
	if err != nil {
		t.Fatalf("UpsertProfileForIdentity(update) error: %v", err)
	}
	if updated.UserID != created.UserID || updated.Username != "lovelace" {
		t.Errorf("updated profile = %+v, want UserID=%s Username=lovelace", updated, created.UserID)
	}

	// Second distinct identity can share the same display username (non-unique usernames).
	identityB := Identity{
		Provider: provider,
		Subject:  subjectB,
		Metadata: json.RawMessage(`{"email":"other@example.com"}`),
	}
	createdB, err := store.UpsertProfileForIdentity(ctx, identityB, "lovelace")
	if err != nil {
		t.Fatalf("UpsertProfileForIdentity(duplicate username) error: %v", err)
	}
	if createdB.UserID == created.UserID {
		t.Errorf("expected distinct UserID for distinct identity, got same %s", createdB.UserID)
	}

	// Concurrent first-time upserts for the same identity converge on one canonical UserID.
	raceIdentity := Identity{
		Provider: provider,
		Subject:  "sub-race",
		Metadata: json.RawMessage(`{"email":"race@example.com"}`),
	}
	const workers = 4
	results := make([]Profile, workers)
	errs := make([]error, workers)
	var wg sync.WaitGroup
	for i := 0; i < workers; i++ {
		wg.Add(1)
		go func(idx int) {
			defer wg.Done()
			results[idx], errs[idx] = store.UpsertProfileForIdentity(ctx, raceIdentity, "racer")
		}(i)
	}
	wg.Wait()

	for i := 0; i < workers; i++ {
		if errs[i] != nil {
			t.Fatalf("worker %d upsert error: %v", i, errs[i])
		}
		if results[i].UserID != results[0].UserID {
			t.Errorf("worker %d UserID = %s, want %s", i, results[i].UserID, results[0].UserID)
		}
	}
}
