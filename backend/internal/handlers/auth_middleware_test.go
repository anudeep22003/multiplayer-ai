package handlers

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	internalauth "github.com/anudeep22003/multiplayer-ai/internal/auth"
)

type stubExtractor struct {
	fn func(r *http.Request) (internalauth.Identity, error)
}

func (s stubExtractor) Extract(r *http.Request) (internalauth.Identity, error) {
	return s.fn(r)
}

type stubResolver struct {
	fn func(ctx context.Context, identity internalauth.Identity) (internalauth.Profile, error)
}

func (s stubResolver) GetProfileByIdentity(ctx context.Context, identity internalauth.Identity) (internalauth.Profile, error) {
	return s.fn(ctx, identity)
}

func TestRequireIdentity(t *testing.T) {
	t.Run("attaches verified identity to request context", func(t *testing.T) {
		want := internalauth.Identity{
			Provider: "https://example.supabase.co/auth/v1",
			Subject:  "sub-123",
			Metadata: json.RawMessage(`{"email":"ada@example.com"}`),
		}

		var got internalauth.Identity
		var gotOK bool
		mw := RequireIdentity(stubExtractor{
			fn: func(*http.Request) (internalauth.Identity, error) {
				return want, nil
			},
		})

		rec := httptest.NewRecorder()
		mw(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			got, gotOK = IdentityFromContext(r.Context())
			w.WriteHeader(http.StatusOK)
		})).ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/me", nil))

		if rec.Code != http.StatusOK {
			t.Fatalf("status = %d, want 200", rec.Code)
		}
		if !gotOK || got.Provider != want.Provider || got.Subject != want.Subject || string(got.Metadata) != string(want.Metadata) {
			t.Fatalf("got identity = (%+v, %v), want (%+v, true)", got, gotOK, want)
		}
	})

	cases := []struct {
		name       string
		extractor  IdentityExtractor
		wantStatus int
	}{
		{
			name:       "nil extractor returns 401",
			extractor:  nil,
			wantStatus: http.StatusUnauthorized,
		},
		{
			name: "ErrUnauthorized returns 401",
			extractor: stubExtractor{fn: func(*http.Request) (internalauth.Identity, error) {
				return internalauth.Identity{}, internalauth.ErrUnauthorized
			}},
			wantStatus: http.StatusUnauthorized,
		},
		{
			name: "empty subject returns 401",
			extractor: stubExtractor{fn: func(*http.Request) (internalauth.Identity, error) {
				return internalauth.Identity{Provider: "https://iss"}, nil
			}},
			wantStatus: http.StatusUnauthorized,
		},
		{
			name: "unexpected extractor error returns 500 without leaking details",
			extractor: stubExtractor{fn: func(*http.Request) (internalauth.Identity, error) {
				return internalauth.Identity{}, errors.New("secret internal failure")
			}},
			wantStatus: http.StatusInternalServerError,
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			rec := httptest.NewRecorder()
			RequireIdentity(tc.extractor)(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
				t.Fatal("next handler should not be called")
			})).ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/me", nil))

			if rec.Code != tc.wantStatus {
				t.Errorf("status = %d, want %d", rec.Code, tc.wantStatus)
			}
			if strings.Contains(rec.Body.String(), "secret internal failure") {
				t.Errorf("response leaked internal error: %q", rec.Body.String())
			}
		})
	}
}

func TestResolveUser(t *testing.T) {
	validIdentity := internalauth.Identity{
		Provider: "https://example.supabase.co/auth/v1",
		Subject:  "sub-123",
	}

	t.Run("resolves identity to canonical UserID in context", func(t *testing.T) {
		var gotUserID string
		var gotOK bool

		handler := Chain(
			RequireIdentity(stubExtractor{fn: func(*http.Request) (internalauth.Identity, error) {
				return validIdentity, nil
			}}),
			ResolveUser(stubResolver{fn: func(_ context.Context, id internalauth.Identity) (internalauth.Profile, error) {
				if id.Subject != validIdentity.Subject {
					t.Errorf("unexpected identity: %+v", id)
				}
				return internalauth.Profile{UserID: "user-uuid-1", Username: "ada"}, nil
			}}),
		)(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			gotUserID, gotOK = UserIDFromContext(r.Context())
			w.WriteHeader(http.StatusOK)
		}))

		rec := httptest.NewRecorder()
		handler.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/threads", nil))

		if rec.Code != http.StatusOK {
			t.Fatalf("status = %d, want 200", rec.Code)
		}
		if !gotOK || gotUserID != "user-uuid-1" {
			t.Fatalf("UserIDFromContext() = (%q, %v), want (user-uuid-1, true)", gotUserID, gotOK)
		}
	})

	t.Run("missing identity in context returns 401", func(t *testing.T) {
		rec := httptest.NewRecorder()
		ResolveUser(stubResolver{})(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
			t.Fatal("next handler should not be called")
		})).ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/threads", nil))

		if rec.Code != http.StatusUnauthorized {
			t.Errorf("status = %d, want 401", rec.Code)
		}
	})

	t.Run("unprovisioned profile returns 403", func(t *testing.T) {
		req := httptest.NewRequest(http.MethodGet, "/threads", nil)
		req = req.WithContext(WithIdentity(req.Context(), validIdentity))

		rec := httptest.NewRecorder()
		ResolveUser(stubResolver{fn: func(context.Context, internalauth.Identity) (internalauth.Profile, error) {
			return internalauth.Profile{}, internalauth.ErrProfileNotFound
		}})(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
			t.Fatal("next handler should not be called")
		})).ServeHTTP(rec, req)

		if rec.Code != http.StatusForbidden {
			t.Errorf("status = %d, want 403", rec.Code)
		}
	})

	t.Run("store error returns 500 without leaking details", func(t *testing.T) {
		req := httptest.NewRequest(http.MethodGet, "/threads", nil)
		req = req.WithContext(WithIdentity(req.Context(), validIdentity))

		rec := httptest.NewRecorder()
		ResolveUser(stubResolver{fn: func(context.Context, internalauth.Identity) (internalauth.Profile, error) {
			return internalauth.Profile{}, errors.New("postgres down")
		}})(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
			t.Fatal("next handler should not be called")
		})).ServeHTTP(rec, req)

		if rec.Code != http.StatusInternalServerError {
			t.Errorf("status = %d, want 500", rec.Code)
		}
		if strings.Contains(rec.Body.String(), "postgres down") {
			t.Errorf("response leaked internal error: %q", rec.Body.String())
		}
	})
}
