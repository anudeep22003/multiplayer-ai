package handlers

import (
	"context"
	"net/http"
	"strings"

	"github.com/jackc/pgx/v5/pgtype"
)

type devUserIDKey struct{}

// WithUserID attaches an authenticated user ID to ctx.
func WithUserID(ctx context.Context, userID string) context.Context {
	return context.WithValue(ctx, devUserIDKey{}, userID)
}

// UserIDFromContext returns the authenticated user ID stored in ctx, if present.
func UserIDFromContext(ctx context.Context) (string, bool) {
	id, ok := ctx.Value(devUserIDKey{}).(string)
	if !ok || id == "" {
		return "", false
	}
	return id, true
}

// DevUserMiddleware attaches the optional development user ID to the request.
func DevUserMiddleware(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		values := r.Header.Values("X-Dev-User-Id")
		if len(values) > 0 {
			var id pgtype.UUID
			if len(values) != 1 || id.Scan(values[0]) != nil || !strings.EqualFold(values[0], id.String()) {
				http.Error(w, "invalid X-Dev-User-Id", http.StatusBadRequest)
				return
			}
			r = r.WithContext(WithUserID(r.Context(), id.String()))
		}
		next.ServeHTTP(w, r)
	})
}

// RequireUser rejects requests that do not carry an authenticated user ID in context.
func RequireUser(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if _, ok := UserIDFromContext(r.Context()); !ok {
			http.Error(w, "unauthorized", http.StatusUnauthorized)
			return
		}
		next.ServeHTTP(w, r)
	})
}
