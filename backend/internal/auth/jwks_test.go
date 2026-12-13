package auth

import (
	"bytes"
	"context"
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"encoding/base64"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/anudeep22003/multiplayer-ai/internal"
	"github.com/golang-jwt/jwt/v5"
)

type roundTripFunc func(*http.Request) (*http.Response, error)

func (fn roundTripFunc) RoundTrip(req *http.Request) (*http.Response, error) {
	return fn(req)
}

func generateTestECDSAKey(t *testing.T, kid string) (*ecdsa.PrivateKey, []byte) {
	t.Helper()

	priv, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	if err != nil {
		t.Fatalf("generate ecdsa key: %v", err)
	}

	const coordSize = 32
	xBytes := priv.PublicKey.X.FillBytes(make([]byte, coordSize))
	yBytes := priv.PublicKey.Y.FillBytes(make([]byte, coordSize))

	jwksDoc := map[string]any{
		"keys": []map[string]any{
			{
				"kty": "EC",
				"crv": "P-256",
				"kid": kid,
				"use": "sig",
				"alg": "ES256",
				"x":   base64.RawURLEncoding.EncodeToString(xBytes),
				"y":   base64.RawURLEncoding.EncodeToString(yBytes),
			},
		},
	}

	encoded, err := json.Marshal(jwksDoc)
	if err != nil {
		t.Fatalf("marshal jwks: %v", err)
	}
	return priv, encoded
}

func signTestES256JWT(t *testing.T, key *ecdsa.PrivateKey, kid string, claims jwt.MapClaims) string {
	t.Helper()

	token := jwt.NewWithClaims(jwt.SigningMethodES256, claims)
	token.Header["kid"] = kid
	signed, err := token.SignedString(key)
	if err != nil {
		t.Fatalf("sign jwt: %v", err)
	}
	return signed
}

func TestJWKSExtractor(t *testing.T) {
	const (
		issuer   = "https://example.supabase.co/auth/v1"
		audience = "authenticated"
		kid      = "test-ec-key-1"
	)

	signingKey, jwksJSON := generateTestECDSAKey(t, kid)
	otherKey, _ := generateTestECDSAKey(t, "other-key")

	var requestedURL string
	httpClient := &http.Client{
		Transport: roundTripFunc(func(req *http.Request) (*http.Response, error) {
			requestedURL = req.URL.String()
			return &http.Response{
				StatusCode: http.StatusOK,
				Header:     http.Header{"Content-Type": []string{"application/json"}},
				Body:       io.NopCloser(bytes.NewReader(jwksJSON)),
			}, nil
		}),
	}

	extractor, err := newJWKSExtractorWithClient(context.Background(), internal.JWTAuthConfig{
		AuthIssuer:   issuer + "/",
		AuthAudience: audience,
	}, httpClient)
	if err != nil {
		t.Fatalf("newJWKSExtractorWithClient() error: %v", err)
	}
	defer extractor.Close()

	if wantURL := issuer + jwksPathSuffix; requestedURL != wantURL {
		t.Errorf("jwks fetch URL = %q, want %q", requestedURL, wantURL)
	}

	now := time.Now().UTC()

	t.Run("accepts valid ES256 JWT and extracts metadata", func(t *testing.T) {
		token := signTestES256JWT(t, signingKey, kid, jwt.MapClaims{
			"iss":        issuer,
			"sub":        "supabase-user-42",
			"aud":        audience,
			"exp":        now.Add(10 * time.Minute).Unix(),
			"iat":        now.Unix(),
			"session_id": "ephemeral-session",
			"email":      "grace@example.com",
			"user_metadata": map[string]any{
				"given_name": "Grace",
				"full_name":  "Grace Hopper",
			},
		})

		req := httptest.NewRequest(http.MethodGet, "/me", nil)
		req.Header.Set("Authorization", "Bearer "+token)

		identity, err := extractor.Extract(req)
		if err != nil {
			t.Fatalf("Extract() unexpected error: %v", err)
		}
		if identity.Provider != issuer {
			t.Errorf("Provider = %q, want %q", identity.Provider, issuer)
		}
		if identity.Subject != "supabase-user-42" {
			t.Errorf("Subject = %q, want %q", identity.Subject, "supabase-user-42")
		}

		var meta map[string]any
		if err := json.Unmarshal(identity.Metadata, &meta); err != nil {
			t.Fatalf("unmarshal metadata: %v", err)
		}
		if meta["email"] != "grace@example.com" {
			t.Errorf("metadata.email = %v, want grace@example.com", meta["email"])
		}
		if _, hasSessionID := meta["session_id"]; hasSessionID {
			t.Errorf("expected ephemeral session_id to be stripped from metadata: %#v", meta)
		}
	})

	t.Run("rejects invalid tokens with ErrUnauthorized", func(t *testing.T) {
		hs256Token, err := jwt.NewWithClaims(jwt.SigningMethodHS256, jwt.MapClaims{
			"iss": issuer,
			"sub": "u1",
			"aud": audience,
			"exp": now.Add(5 * time.Minute).Unix(),
		}).SignedString([]byte("symmetric-secret"))
		if err != nil {
			t.Fatalf("sign hs256: %v", err)
		}

		cases := []struct {
			name   string
			header string
		}{
			{
				name:   "missing authorization header",
				header: "",
			},
			{
				name:   "malformed authorization scheme",
				header: "Token abc",
			},
			{
				name: "expired token",
				header: "Bearer " + signTestES256JWT(t, signingKey, kid, jwt.MapClaims{
					"iss": issuer,
					"sub": "u1",
					"aud": audience,
					"exp": now.Add(-1 * time.Minute).Unix(),
				}),
			},
			{
				name: "wrong issuer",
				header: "Bearer " + signTestES256JWT(t, signingKey, kid, jwt.MapClaims{
					"iss": "https://evil.example.com/auth/v1",
					"sub": "u1",
					"aud": audience,
					"exp": now.Add(5 * time.Minute).Unix(),
				}),
			},
			{
				name: "wrong audience",
				header: "Bearer " + signTestES256JWT(t, signingKey, kid, jwt.MapClaims{
					"iss": issuer,
					"sub": "u1",
					"aud": "anon",
					"exp": now.Add(5 * time.Minute).Unix(),
				}),
			},
			{
				name: "missing subject",
				header: "Bearer " + signTestES256JWT(t, signingKey, kid, jwt.MapClaims{
					"iss": issuer,
					"aud": audience,
					"exp": now.Add(5 * time.Minute).Unix(),
				}),
			},
			{
				name: "unknown signing key",
				header: "Bearer " + signTestES256JWT(t, otherKey, "other-key", jwt.MapClaims{
					"iss": issuer,
					"sub": "u1",
					"aud": audience,
					"exp": now.Add(5 * time.Minute).Unix(),
				}),
			},
			{
				name:   "symmetric HS256 rejected",
				header: "Bearer " + hs256Token,
			},
		}

		for _, tc := range cases {
			t.Run(tc.name, func(t *testing.T) {
				req := httptest.NewRequest(http.MethodGet, "/me", nil)
				if tc.header != "" {
					req.Header.Set("Authorization", tc.header)
				}

				_, err := extractor.Extract(req)
				if !errors.Is(err, ErrUnauthorized) {
					t.Errorf("Extract() error = %v, want ErrUnauthorized", err)
				}
			})
		}
	})

	t.Run("honors explicit AuthJWKSURL override", func(t *testing.T) {
		const customJWKS = "https://cdn.example.com/custom-jwks.json"
		var gotURL string
		customClient := &http.Client{
			Transport: roundTripFunc(func(req *http.Request) (*http.Response, error) {
				gotURL = req.URL.String()
				return &http.Response{
					StatusCode: http.StatusOK,
					Header:     http.Header{"Content-Type": []string{"application/json"}},
					Body:       io.NopCloser(bytes.NewReader(jwksJSON)),
				}, nil
			}),
		}

		ext, err := newJWKSExtractorWithClient(context.Background(), internal.JWTAuthConfig{
			AuthIssuer:   issuer,
			AuthJWKSURL:  customJWKS,
			AuthAudience: audience,
		}, customClient)
		if err != nil {
			t.Fatalf("newJWKSExtractorWithClient() error: %v", err)
		}
		defer ext.Close()

		if gotURL != customJWKS {
			t.Errorf("jwks fetch URL = %q, want %q", gotURL, customJWKS)
		}
	})
}
