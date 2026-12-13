package auth

import (
	"encoding/base64"
	"encoding/json"
	"errors"
	"strings"
)

const (
	emptyJSONObject = "{}"
	bearerPrefix    = "Bearer "
	jwtSegmentCount = 3
)

var (
	// ErrUnauthorized indicates a missing, invalid, or expired authentication credential.
	ErrUnauthorized = errors.New("unauthorized")
	// ErrProfileNotFound indicates a verified identity has not yet provisioned a public.users profile.
	ErrProfileNotFound = errors.New("profile not found")
)

// metadataClaimKeys lists non-ephemeral identity metadata fields preserved from verified JWTs.
var metadataClaimKeys = []string{
	"email",
	"email_verified",
	"name",
	"given_name",
	"family_name",
	"picture",
	"user_metadata",
	"app_metadata",
}

// Identity represents a verified external auth principal (OIDC iss + sub + provider metadata).
type Identity struct {
	Provider string
	Subject  string
	Metadata json.RawMessage
}

// Profile represents the canonical internal user record in public.users.
type Profile struct {
	UserID   string
	Username string
}

// NormalizeProvider strips surrounding whitespace and trailing slashes from an OIDC issuer string.
func NormalizeProvider(issuer string) string {
	return strings.TrimRight(strings.TrimSpace(issuer), "/")
}

// ExtractMetadataFromClaims keeps provider/user metadata fields from verified JWT claims
// while omitting ephemeral token/session fields (exp, iat, session_id, aal, etc.).
// Always returns valid JSON bytes, defaulting to `{}`.
func ExtractMetadataFromClaims(claims map[string]any) json.RawMessage {
	if len(claims) == 0 {
		return json.RawMessage(emptyJSONObject)
	}

	filtered := make(map[string]any, len(metadataClaimKeys))
	for _, key := range metadataClaimKeys {
		val, ok := claims[key]
		if !ok || val == nil {
			continue
		}
		filtered[key] = val
	}

	if len(filtered) == 0 {
		return json.RawMessage(emptyJSONObject)
	}

	encoded, err := json.Marshal(filtered)
	if err != nil {
		return json.RawMessage(emptyJSONObject)
	}
	return json.RawMessage(encoded)
}

// ExtractMetadataFromVerifiedBearer decodes the payload segment of an already-verified
// `Authorization: Bearer <jwt>` header (e.g. behind AWS API Gateway JWT Authorizer),
// verifies that its `sub` matches expectedSubject, and delegates to ExtractMetadataFromClaims.
// Returns `{}` on any missing, malformed, or mismatched header.
func ExtractMetadataFromVerifiedBearer(authHeader, expectedSubject string) json.RawMessage {
	token, ok := extractBearerToken(authHeader)
	if !ok {
		return json.RawMessage(emptyJSONObject)
	}

	parts := strings.Split(token, ".")
	if len(parts) != jwtSegmentCount {
		return json.RawMessage(emptyJSONObject)
	}

	payloadBytes, err := base64.RawURLEncoding.DecodeString(parts[1])
	if err != nil {
		return json.RawMessage(emptyJSONObject)
	}

	var claims map[string]any
	if err := json.Unmarshal(payloadBytes, &claims); err != nil {
		return json.RawMessage(emptyJSONObject)
	}

	sub, ok := claims["sub"].(string)
	if !ok || strings.TrimSpace(sub) != strings.TrimSpace(expectedSubject) {
		return json.RawMessage(emptyJSONObject)
	}

	return ExtractMetadataFromClaims(claims)
}

func extractBearerToken(authHeader string) (string, bool) {
	trimmed := strings.TrimSpace(authHeader)
	if len(trimmed) <= len(bearerPrefix) || !strings.EqualFold(trimmed[:len(bearerPrefix)], bearerPrefix) {
		return "", false
	}
	token := strings.TrimSpace(trimmed[len(bearerPrefix):])
	if token == "" {
		return "", false
	}
	return token, true
}

func normalizeMetadataBytes(raw json.RawMessage) []byte {
	if len(raw) == 0 || !json.Valid(raw) {
		return []byte(emptyJSONObject)
	}
	return []byte(raw)
}
