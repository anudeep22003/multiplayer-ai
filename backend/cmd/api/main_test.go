package main

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"net/http"
	"testing"

	internalauth "github.com/anudeep22003/multiplayer-ai/internal/auth"
	"github.com/aws/aws-lambda-go/events"
	"github.com/awslabs/aws-lambda-go-api-proxy/httpadapter"
)

func makeTestBearer(payload map[string]any) string {
	header := base64.RawURLEncoding.EncodeToString([]byte(`{"alg":"ES256"}`))
	body, _ := json.Marshal(payload)
	return "Bearer " + header + "." + base64.RawURLEncoding.EncodeToString(body) + ".sig"
}

func TestAPIGatewayIdentityExtractor(t *testing.T) {
	const (
		issuer  = "https://example.supabase.co/auth/v1"
		subject = "supabase-sub-1"
	)

	t.Run("extracts verified iss, sub, and clean JSON metadata from API Gateway v2 event", func(t *testing.T) {
		var gotIdentity internalauth.Identity
		var gotErr error

		adapter := httpadapter.NewV2(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			gotIdentity, gotErr = apiGatewayIdentityExtractor{}.Extract(r)
			w.WriteHeader(http.StatusOK)
		}))

		resp, err := adapter.ProxyWithContext(context.Background(), events.APIGatewayV2HTTPRequest{
			Version: "2.0",
			RawPath: "/me",
			Headers: map[string]string{
				"authorization": makeTestBearer(map[string]any{
					"sub":   subject,
					"email": "ada@example.com",
					"user_metadata": map[string]any{
						"given_name": "Ada",
					},
				}),
			},
			RequestContext: events.APIGatewayV2HTTPRequestContext{
				HTTP: events.APIGatewayV2HTTPRequestContextHTTPDescription{
					Method: http.MethodGet,
					Path:   "/me",
				},
				Authorizer: &events.APIGatewayV2HTTPRequestContextAuthorizerDescription{
					JWT: &events.APIGatewayV2HTTPRequestContextAuthorizerJWTDescription{
						Claims: map[string]string{
							"iss": issuer + "/",
							"sub": subject,
						},
					},
				},
			},
		})
		if err != nil {
			t.Fatalf("ProxyWithContext() error: %v", err)
		}
		if resp.StatusCode != http.StatusOK {
			t.Fatalf("status = %d, want 200", resp.StatusCode)
		}
		if gotErr != nil {
			t.Fatalf("Extract() unexpected error: %v", gotErr)
		}
		if gotIdentity.Provider != issuer {
			t.Errorf("Provider = %q, want %q", gotIdentity.Provider, issuer)
		}
		if gotIdentity.Subject != subject {
			t.Errorf("Subject = %q, want %q", gotIdentity.Subject, subject)
		}

		var meta map[string]any
		if err := json.Unmarshal(gotIdentity.Metadata, &meta); err != nil {
			t.Fatalf("unmarshal metadata: %v", err)
		}
		if meta["email"] != "ada@example.com" {
			t.Errorf("metadata.email = %v, want ada@example.com", meta["email"])
		}
	})

	t.Run("rejects requests missing authorizer, JWT, iss, or sub", func(t *testing.T) {
		cases := []struct {
			name       string
			authorizer *events.APIGatewayV2HTTPRequestContextAuthorizerDescription
		}{
			{
				name:       "nil authorizer",
				authorizer: nil,
			},
			{
				name:       "nil jwt",
				authorizer: &events.APIGatewayV2HTTPRequestContextAuthorizerDescription{},
			},
			{
				name: "missing iss",
				authorizer: &events.APIGatewayV2HTTPRequestContextAuthorizerDescription{
					JWT: &events.APIGatewayV2HTTPRequestContextAuthorizerJWTDescription{
						Claims: map[string]string{"sub": subject},
					},
				},
			},
			{
				name: "missing sub",
				authorizer: &events.APIGatewayV2HTTPRequestContextAuthorizerDescription{
					JWT: &events.APIGatewayV2HTTPRequestContextAuthorizerJWTDescription{
						Claims: map[string]string{"iss": issuer},
					},
				},
			},
		}

		for _, tc := range cases {
			t.Run(tc.name, func(t *testing.T) {
				var gotErr error
				adapter := httpadapter.NewV2(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
					_, gotErr = apiGatewayIdentityExtractor{}.Extract(r)
					w.WriteHeader(http.StatusOK)
				}))

				_, err := adapter.ProxyWithContext(context.Background(), events.APIGatewayV2HTTPRequest{
					Version: "2.0",
					RawPath: "/me",
					RequestContext: events.APIGatewayV2HTTPRequestContext{
						HTTP: events.APIGatewayV2HTTPRequestContextHTTPDescription{
							Method: http.MethodGet,
							Path:   "/me",
						},
						Authorizer: tc.authorizer,
					},
				})
				if err != nil {
					t.Fatalf("ProxyWithContext() error: %v", err)
				}
				if !errors.Is(gotErr, internalauth.ErrUnauthorized) {
					t.Errorf("Extract() error = %v, want ErrUnauthorized", gotErr)
				}
			})
		}
	})
}
