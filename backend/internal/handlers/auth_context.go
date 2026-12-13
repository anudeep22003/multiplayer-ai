package handlers

import (
	"context"

	internalauth "github.com/anudeep22003/multiplayer-ai/internal/auth"
)

type userIDContextKey struct{}
type identityContextKey struct{}

// WithUserID attaches the canonical public.users.id to ctx.
func WithUserID(ctx context.Context, userID string) context.Context {
	return context.WithValue(ctx, userIDContextKey{}, userID)
}

// UserIDFromContext returns the canonical public.users.id stored in ctx, if present.
func UserIDFromContext(ctx context.Context) (string, bool) {
	id, ok := ctx.Value(userIDContextKey{}).(string)
	if !ok || id == "" {
		return "", false
	}
	return id, true
}

// WithIdentity attaches a verified external auth.Identity to ctx.
func WithIdentity(ctx context.Context, identity internalauth.Identity) context.Context {
	return context.WithValue(ctx, identityContextKey{}, identity)
}

// IdentityFromContext returns the verified external auth.Identity stored in ctx, if present.
func IdentityFromContext(ctx context.Context) (internalauth.Identity, bool) {
	identity, ok := ctx.Value(identityContextKey{}).(internalauth.Identity)
	if !ok || identity.Provider == "" || identity.Subject == "" {
		return internalauth.Identity{}, false
	}
	return identity, true
}
