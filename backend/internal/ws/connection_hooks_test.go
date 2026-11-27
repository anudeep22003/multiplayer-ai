package ws

import (
	"context"
	"errors"
	"testing"
	"time"

	"github.com/anudeep22003/multiplayer-ai/internal/db"
)

type stubConnectionEventStore struct {
	saveFn   func(ctx context.Context, threadID, connectionID, userID string, expireAt int64) error
	deleteFn func(ctx context.Context, connectionID string) error
}

func (s *stubConnectionEventStore) SaveConnection(ctx context.Context, threadID, connectionID, userID string, expireAt int64) error {
	return s.saveFn(ctx, threadID, connectionID, userID, expireAt)
}

func (s *stubConnectionEventStore) DeleteConnectionsByConnectionID(ctx context.Context, connectionID string) error {
	return s.deleteFn(ctx, connectionID)
}

type stubParticipantChecker struct {
	fn func(ctx context.Context, arg db.IsThreadParticipantParams) (bool, error)
}

func (p *stubParticipantChecker) IsThreadParticipant(ctx context.Context, arg db.IsThreadParticipantParams) (bool, error) {
	return p.fn(ctx, arg)
}

func TestConnectionHooksOnConnect(t *testing.T) {
	const (
		validThreadID = "a035565a-896f-4fdf-9b5a-185e78fb0128"
		validUserID   = "b035565a-896f-4fdf-9b5a-185e78fb0128"
		connID        = "conn-abc"
	)

	t.Run("missing or invalid UUIDs return ErrUnauthorized", func(t *testing.T) {
		hooks := NewConnectionHooks(&stubConnectionEventStore{}, &stubParticipantChecker{})
		cases := []struct {
			connID, threadID, userID string
		}{
			{"", validThreadID, validUserID},
			{connID, "", validUserID},
			{connID, validThreadID, ""},
			{connID, "not-a-uuid", validUserID},
			{connID, validThreadID, "not-a-uuid"},
		}
		for _, tc := range cases {
			if err := hooks.OnConnect(context.Background(), tc.connID, tc.threadID, tc.userID); !errors.Is(err, ErrUnauthorized) {
				t.Errorf("OnConnect(%q, %q, %q) = %v, want %v", tc.connID, tc.threadID, tc.userID, err, ErrUnauthorized)
			}
		}
	})

	t.Run("non-participant returns ErrForbidden", func(t *testing.T) {
		hooks := NewConnectionHooks(
			&stubConnectionEventStore{},
			&stubParticipantChecker{
				fn: func(context.Context, db.IsThreadParticipantParams) (bool, error) {
					return false, nil
				},
			},
		)
		if err := hooks.OnConnect(context.Background(), connID, validThreadID, validUserID); !errors.Is(err, ErrForbidden) {
			t.Fatalf("OnConnect() = %v, want %v", err, ErrForbidden)
		}
	})

	t.Run("valid participant saves connection with 2h expireAt TTL", func(t *testing.T) {
		fixedNow := time.Date(2026, 11, 27, 16, 0, 0, 0, time.UTC)
		wantExpireAt := fixedNow.Add(defaultConnectionTTL).Unix()

		var gotThread, gotConn, gotUser string
		var gotExpire int64
		store := &stubConnectionEventStore{
			saveFn: func(_ context.Context, threadID, connectionID, userID string, expireAt int64) error {
				gotThread, gotConn, gotUser, gotExpire = threadID, connectionID, userID, expireAt
				return nil
			},
		}
		checker := &stubParticipantChecker{
			fn: func(_ context.Context, arg db.IsThreadParticipantParams) (bool, error) {
				if arg.ThreadID != validThreadID || arg.UserID != validUserID {
					t.Fatalf("unexpected participant check: %+v", arg)
				}
				return true, nil
			},
		}

		hooks := NewConnectionHooks(store, checker)
		hooks.now = func() time.Time { return fixedNow }

		if err := hooks.OnConnect(context.Background(), connID, validThreadID, validUserID); err != nil {
			t.Fatalf("OnConnect() error = %v", err)
		}
		if gotThread != validThreadID || gotConn != connID || gotUser != validUserID || gotExpire != wantExpireAt {
			t.Fatalf("SaveConnection got (%q, %q, %q, %d), want (%q, %q, %q, %d)",
				gotThread, gotConn, gotUser, gotExpire,
				validThreadID, connID, validUserID, wantExpireAt,
			)
		}
	})
}

func TestConnectionHooksOnDisconnect(t *testing.T) {
	var gotConnID string
	store := &stubConnectionEventStore{
		deleteFn: func(_ context.Context, connectionID string) error {
			gotConnID = connectionID
			return nil
		},
	}

	hooks := NewConnectionHooks(store, nil)
	if err := hooks.OnDisconnect(context.Background(), "conn-xyz"); err != nil {
		t.Fatalf("OnDisconnect() error = %v", err)
	}
	if gotConnID != "conn-xyz" {
		t.Fatalf("DeleteConnectionsByConnectionID got %q, want %q", gotConnID, "conn-xyz")
	}
}
