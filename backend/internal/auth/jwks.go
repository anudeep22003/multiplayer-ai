package auth

import (
	"context"
	"fmt"
	"net/http"
	"strings"
	"time"

	"github.com/MicahParks/keyfunc/v3"
	"github.com/anudeep22003/multiplayer-ai/internal"
	"github.com/golang-jwt/jwt/v5"
)

const (
	jwksPathSuffix  = "/.well-known/jwks.json"
	jwksHTTPTimeout = 10 * time.Second
)

var allowedJWTSigningMethods = []string{
	jwt.SigningMethodES256.Alg(),
	jwt.SigningMethodES384.Alg(),
	jwt.SigningMethodRS256.Alg(),
	jwt.SigningMethodRS384.Alg(),
	jwt.SigningMethodRS512.Alg(),
	jwt.SigningMethodEdDSA.Alg(),
}

// JWKSExtractor verifies `Authorization: Bearer <jwt>` tokens against a cached OIDC JWKS endpoint.
type JWKSExtractor struct {
	issuer   string
	audience string
	jwks     keyfunc.Keyfunc
	cancel   context.CancelFunc
}

// NewJWKSExtractor initializes a cached OIDC/JWKS verifier from cfg.
func NewJWKSExtractor(ctx context.Context, cfg internal.JWTAuthConfig) (*JWKSExtractor, error) {
	httpClient := &http.Client{Timeout: jwksHTTPTimeout}
	return newJWKSExtractorWithClient(ctx, cfg, httpClient)
}

func newJWKSExtractorWithClient(ctx context.Context, cfg internal.JWTAuthConfig, httpClient *http.Client) (*JWKSExtractor, error) {
	issuer := NormalizeProvider(cfg.AuthIssuer)
	if issuer == "" {
		return nil, fmt.Errorf("init jwks extractor: auth issuer must not be empty")
	}

	jwksURL := strings.TrimSpace(cfg.AuthJWKSURL)
	if jwksURL == "" {
		jwksURL = issuer + jwksPathSuffix
	}

	jwksCtx, cancel := context.WithCancel(ctx)
	kf, err := keyfunc.NewDefaultOverrideCtx(jwksCtx, []string{jwksURL}, keyfunc.Override{
		Client:      httpClient,
		HTTPTimeout: jwksHTTPTimeout,
	})
	if err != nil {
		cancel()
		return nil, fmt.Errorf("init jwks keyfunc (%s): %w", jwksURL, err)
	}

	return &JWKSExtractor{
		issuer:   issuer,
		audience: strings.TrimSpace(cfg.AuthAudience),
		jwks:     kf,
		cancel:   cancel,
	}, nil
}

// Extract validates the request's Bearer JWT (signature, issuer, audience, expiry, subject)
// and returns the verified Identity with sanitized provider metadata JSON.
func (e *JWKSExtractor) Extract(r *http.Request) (Identity, error) {
	rawToken, ok := extractBearerToken(r.Header.Get("Authorization"))
	if !ok {
		return Identity{}, ErrUnauthorized
	}

	parserOpts := []jwt.ParserOption{
		jwt.WithValidMethods(allowedJWTSigningMethods),
		jwt.WithIssuer(e.issuer),
		jwt.WithExpirationRequired(),
	}
	if e.audience != "" {
		parserOpts = append(parserOpts, jwt.WithAudience(e.audience))
	}

	claims := jwt.MapClaims{}
	parsed, err := jwt.ParseWithClaims(rawToken, claims, e.jwks.Keyfunc, parserOpts...)
	if err != nil || !parsed.Valid {
		return Identity{}, ErrUnauthorized
	}

	subject, err := claims.GetSubject()
	if err != nil || strings.TrimSpace(subject) == "" {
		return Identity{}, ErrUnauthorized
	}

	issuer, err := claims.GetIssuer()
	if err != nil {
		return Identity{}, ErrUnauthorized
	}

	provider := NormalizeProvider(issuer)
	if provider == "" {
		return Identity{}, ErrUnauthorized
	}

	return Identity{
		Provider: provider,
		Subject:  strings.TrimSpace(subject),
		Metadata: ExtractMetadataFromClaims(map[string]any(claims)),
	}, nil
}

// Close stops background JWKS refresh goroutines cleanly on shutdown.
func (e *JWKSExtractor) Close() {
	if e != nil && e.cancel != nil {
		e.cancel()
	}
}
