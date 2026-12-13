package handlers

import (
	"context"
	"errors"
	"log/slog"
	"net/http"

	internalauth "github.com/anudeep22003/multiplayer-ai/internal/auth"
)

const (
	errMsgUnauthorized    = "unauthorized"
	errMsgProfileRequired = "profile setup required"
	errMsgAuthFailed      = "authentication failed"
)

// IdentityExtractor extracts a verified external identity from an incoming HTTP request.
// Implemented by cmd/api (API Gateway JWT claims) and internal/auth.JWKSExtractor (local server).
type IdentityExtractor interface {
	Extract(r *http.Request) (internalauth.Identity, error)
}

// UserResolver resolves a verified external identity to a canonical public.users profile.
type UserResolver interface {
	GetProfileByIdentity(ctx context.Context, identity internalauth.Identity) (internalauth.Profile, error)
}

// RequireIdentity verifies the caller's external identity and attaches it to the request context.
func RequireIdentity(extractor IdentityExtractor) Middleware {
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			if extractor == nil {
				http.Error(w, errMsgUnauthorized, http.StatusUnauthorized)
				return
			}

			identity, err := extractor.Extract(r)
			if err != nil {
				if errors.Is(err, internalauth.ErrUnauthorized) {
					http.Error(w, errMsgUnauthorized, http.StatusUnauthorized)
					return
				}
				slog.ErrorContext(r.Context(), "extract identity failed", "error", err)
				http.Error(w, errMsgAuthFailed, http.StatusInternalServerError)
				return
			}

			if identity.Provider == "" || identity.Subject == "" {
				http.Error(w, errMsgUnauthorized, http.StatusUnauthorized)
				return
			}

			next.ServeHTTP(w, r.WithContext(WithIdentity(r.Context(), identity)))
		})
	}
}

// ResolveUser maps the verified external identity in context to the canonical public.users.id
// and attaches it via WithUserID. Returns 401 if Identity is missing, 403 if the user has not
// yet completed profile setup, and 500 on unexpected store failures.
func ResolveUser(resolver UserResolver) Middleware {
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			identity, ok := IdentityFromContext(r.Context())
			if !ok {
				http.Error(w, errMsgUnauthorized, http.StatusUnauthorized)
				return
			}

			if resolver == nil {
				http.Error(w, errMsgAuthFailed, http.StatusInternalServerError)
				return
			}

			profile, err := resolver.GetProfileByIdentity(r.Context(), identity)
			if err != nil {
				if errors.Is(err, internalauth.ErrProfileNotFound) {
					http.Error(w, errMsgProfileRequired, http.StatusForbidden)
					return
				}
				slog.ErrorContext(r.Context(), "resolve user failed", "provider", identity.Provider, "error", err)
				http.Error(w, errMsgAuthFailed, http.StatusInternalServerError)
				return
			}

			next.ServeHTTP(w, r.WithContext(WithUserID(r.Context(), profile.UserID)))
		})
	}
}
