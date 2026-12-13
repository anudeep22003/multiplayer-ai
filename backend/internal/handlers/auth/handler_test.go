package auth

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	internalauth "github.com/anudeep22003/multiplayer-ai/internal/auth"
	"github.com/anudeep22003/multiplayer-ai/internal/handlers"
)

type stubProfileStore struct {
	getFn    func(ctx context.Context, identity internalauth.Identity) (internalauth.Profile, error)
	upsertFn func(ctx context.Context, identity internalauth.Identity, username string) (internalauth.Profile, error)
}

func (s stubProfileStore) GetProfileByIdentity(ctx context.Context, identity internalauth.Identity) (internalauth.Profile, error) {
	return s.getFn(ctx, identity)
}

func (s stubProfileStore) UpsertProfileForIdentity(ctx context.Context, identity internalauth.Identity, username string) (internalauth.Profile, error) {
	return s.upsertFn(ctx, identity, username)
}

func withIdentity(req *http.Request, id internalauth.Identity) *http.Request {
	return req.WithContext(handlers.WithIdentity(req.Context(), id))
}

func TestGetProfile(t *testing.T) {
	identity := internalauth.Identity{
		Provider: "https://example.supabase.co/auth/v1",
		Subject:  "sub-123",
	}

	t.Run("returns 200 with canonical profile", func(t *testing.T) {
		store := stubProfileStore{
			getFn: func(_ context.Context, got internalauth.Identity) (internalauth.Profile, error) {
				if got.Provider != identity.Provider || got.Subject != identity.Subject {
					t.Fatalf("unexpected identity: %+v", got)
				}
				return internalauth.Profile{UserID: "user-123", Username: "ada"}, nil
			},
		}

		rec := httptest.NewRecorder()
		req := withIdentity(httptest.NewRequest(http.MethodGet, "/", nil), identity)
		NewMux(store).ServeHTTP(rec, req)

		if rec.Code != http.StatusOK {
			t.Fatalf("status = %d, want 200: %s", rec.Code, rec.Body.String())
		}
		var got profileResponse
		if err := json.Unmarshal(rec.Body.Bytes(), &got); err != nil {
			t.Fatal(err)
		}
		if got.UserID != "user-123" || got.Username != "ada" {
			t.Fatalf("unexpected profile response: %+v", got)
		}
	})

	t.Run("returns 404 when profile not provisioned yet", func(t *testing.T) {
		store := stubProfileStore{
			getFn: func(context.Context, internalauth.Identity) (internalauth.Profile, error) {
				return internalauth.Profile{}, internalauth.ErrProfileNotFound
			},
		}

		rec := httptest.NewRecorder()
		req := withIdentity(httptest.NewRequest(http.MethodGet, "/", nil), identity)
		NewMux(store).ServeHTTP(rec, req)

		if rec.Code != http.StatusNotFound {
			t.Fatalf("status = %d, want 404", rec.Code)
		}
	})

	t.Run("returns 401 when identity missing from context", func(t *testing.T) {
		rec := httptest.NewRecorder()
		NewMux(stubProfileStore{}).ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/", nil))

		if rec.Code != http.StatusUnauthorized {
			t.Fatalf("status = %d, want 401", rec.Code)
		}
	})

	t.Run("returns 500 without leaking store error details", func(t *testing.T) {
		store := stubProfileStore{
			getFn: func(context.Context, internalauth.Identity) (internalauth.Profile, error) {
				return internalauth.Profile{}, errors.New("db connection refused")
			},
		}

		rec := httptest.NewRecorder()
		req := withIdentity(httptest.NewRequest(http.MethodGet, "/", nil), identity)
		NewMux(store).ServeHTTP(rec, req)

		if rec.Code != http.StatusInternalServerError {
			t.Fatalf("status = %d, want 500", rec.Code)
		}
		if strings.Contains(rec.Body.String(), "connection refused") {
			t.Fatalf("response leaked internal error: %q", rec.Body.String())
		}
	})
}

func TestPutProfile(t *testing.T) {
	identity := internalauth.Identity{
		Provider: "https://example.supabase.co/auth/v1",
		Subject:  "sub-123",
		Metadata: json.RawMessage(`{"email":"ada@example.com"}`),
	}

	t.Run("trims and lowercases username and returns upserted profile", func(t *testing.T) {
		var gotUsername string
		var gotIdentity internalauth.Identity
		store := stubProfileStore{
			upsertFn: func(_ context.Context, id internalauth.Identity, username string) (internalauth.Profile, error) {
				gotIdentity = id
				gotUsername = username
				return internalauth.Profile{UserID: "user-123", Username: username}, nil
			},
		}

		rec := httptest.NewRecorder()
		req := withIdentity(
			httptest.NewRequest(http.MethodPut, "/", strings.NewReader(`{"username":"  AlIcE  "}`)),
			identity,
		)
		NewMux(store).ServeHTTP(rec, req)

		if rec.Code != http.StatusOK {
			t.Fatalf("status = %d, want 200: %s", rec.Code, rec.Body.String())
		}
		if gotUsername != "alice" {
			t.Fatalf("store username = %q, want alice", gotUsername)
		}
		if gotIdentity.Provider != identity.Provider || gotIdentity.Subject != identity.Subject || string(gotIdentity.Metadata) != string(identity.Metadata) {
			t.Fatalf("unexpected identity passed to store: %+v", gotIdentity)
		}

		var got profileResponse
		if err := json.Unmarshal(rec.Body.Bytes(), &got); err != nil {
			t.Fatal(err)
		}
		if got.UserID != "user-123" || got.Username != "alice" {
			t.Fatalf("unexpected response: %+v", got)
		}
	})

	t.Run("rejects invalid JSON and invalid usernames with 400", func(t *testing.T) {
		mux := NewMux(stubProfileStore{})
		for _, body := range []string{
			`{}`,
			`{"username":"  "}`,
			`{"username":"alice smith"}`,
			`{"username":"alice\tsmith"}`,
			`{"username":1}`,
			`{"username":"valid"} {}`,
		} {
			rec := httptest.NewRecorder()
			req := withIdentity(httptest.NewRequest(http.MethodPut, "/", strings.NewReader(body)), identity)
			mux.ServeHTTP(rec, req)
			if rec.Code != http.StatusBadRequest {
				t.Errorf("putProfile(%s) status = %d, want 400", body, rec.Code)
			}
		}
	})

	t.Run("returns 401 when identity missing from context", func(t *testing.T) {
		rec := httptest.NewRecorder()
		NewMux(stubProfileStore{}).ServeHTTP(rec, httptest.NewRequest(http.MethodPut, "/", strings.NewReader(`{"username":"alice"}`)))

		if rec.Code != http.StatusUnauthorized {
			t.Fatalf("status = %d, want 401", rec.Code)
		}
	})

	t.Run("store error returns 500 without leaking details", func(t *testing.T) {
		store := stubProfileStore{
			upsertFn: func(context.Context, internalauth.Identity, string) (internalauth.Profile, error) {
				return internalauth.Profile{}, errors.New("db timeout")
			},
		}

		rec := httptest.NewRecorder()
		req := withIdentity(httptest.NewRequest(http.MethodPut, "/", strings.NewReader(`{"username":"alice"}`)), identity)
		NewMux(store).ServeHTTP(rec, req)

		if rec.Code != http.StatusInternalServerError {
			t.Fatalf("status = %d, want 500", rec.Code)
		}
		if strings.Contains(rec.Body.String(), "db timeout") {
			t.Fatalf("response leaked internal error: %q", rec.Body.String())
		}
	})
}

func TestProfileMethodNotAllowed(t *testing.T) {
	rec := httptest.NewRecorder()
	NewMux(nil).ServeHTTP(rec, httptest.NewRequest(http.MethodPost, "/", nil))
	if rec.Code != http.StatusMethodNotAllowed {
		t.Fatalf("status = %d, want 405", rec.Code)
	}
}
