package auth

import (
	"encoding/base64"
	"encoding/json"
	"reflect"
	"testing"
)

func TestNormalizeProvider(t *testing.T) {
	cases := []struct {
		name string
		in   string
		want string
	}{
		{name: "clean issuer", in: "https://abc.supabase.co/auth/v1", want: "https://abc.supabase.co/auth/v1"},
		{name: "trailing slashes and whitespace", in: "  https://abc.supabase.co/auth/v1///  ", want: "https://abc.supabase.co/auth/v1"},
		{name: "empty", in: "   ", want: ""},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			if got := NormalizeProvider(tc.in); got != tc.want {
				t.Errorf("NormalizeProvider(%q) = %q, want %q", tc.in, got, tc.want)
			}
		})
	}
}

func TestExtractMetadataFromClaims(t *testing.T) {
	t.Run("keeps provider metadata and omits ephemeral claims", func(t *testing.T) {
		claims := map[string]any{
			"iss":        "https://abc.supabase.co/auth/v1",
			"sub":        "user-123",
			"aud":        "authenticated",
			"exp":        1999999999,
			"iat":        1999990000,
			"session_id": "sess-xyz",
			"aal":        "aal1",
			"email":      "ada@example.com",
			"user_metadata": map[string]any{
				"given_name": "Ada",
				"full_name":  "Ada Lovelace",
				"avatar_url": "https://example.com/ada.png",
			},
			"app_metadata": map[string]any{
				"provider":  "google",
				"providers": []any{"google"},
			},
		}

		raw := ExtractMetadataFromClaims(claims)
		var got map[string]any
		if err := json.Unmarshal(raw, &got); err != nil {
			t.Fatalf("unmarshal metadata: %v", err)
		}

		want := map[string]any{
			"email": "ada@example.com",
			"user_metadata": map[string]any{
				"given_name": "Ada",
				"full_name":  "Ada Lovelace",
				"avatar_url": "https://example.com/ada.png",
			},
			"app_metadata": map[string]any{
				"provider":  "google",
				"providers": []any{"google"},
			},
		}
		if !reflect.DeepEqual(got, want) {
			t.Errorf("ExtractMetadataFromClaims() = %#v, want %#v", got, want)
		}
	})

	t.Run("returns empty json object for nil or ephemeral-only claims", func(t *testing.T) {
		if got := string(ExtractMetadataFromClaims(nil)); got != "{}" {
			t.Errorf("nil claims = %s, want {}", got)
		}
		if got := string(ExtractMetadataFromClaims(map[string]any{"sub": "u1", "exp": 123})); got != "{}" {
			t.Errorf("ephemeral-only claims = %s, want {}", got)
		}
	})
}

func TestExtractMetadataFromVerifiedBearer(t *testing.T) {
	makeToken := func(payload any) string {
		header := base64.RawURLEncoding.EncodeToString([]byte(`{"alg":"ES256"}`))
		body, _ := json.Marshal(payload)
		return header + "." + base64.RawURLEncoding.EncodeToString(body) + ".sig"
	}

	t.Run("extracts metadata when subject matches", func(t *testing.T) {
		tok := makeToken(map[string]any{
			"sub":   "sub-123",
			"email": "ada@example.com",
			"user_metadata": map[string]any{
				"given_name": "Ada",
			},
		})

		raw := ExtractMetadataFromVerifiedBearer("Bearer "+tok, "sub-123")
		var got map[string]any
		if err := json.Unmarshal(raw, &got); err != nil {
			t.Fatalf("unmarshal: %v", err)
		}
		if got["email"] != "ada@example.com" {
			t.Errorf("email = %v, want ada@example.com", got["email"])
		}
		if _, hasSub := got["sub"]; hasSub {
			t.Errorf("expected sub to be omitted from metadata, got %#v", got)
		}
	})

	t.Run("returns empty json object on subject mismatch or malformed header", func(t *testing.T) {
		tok := makeToken(map[string]any{
			"sub":   "other-sub",
			"email": "spoof@example.com",
		})

		cases := []struct {
			name   string
			header string
		}{
			{name: "empty header", header: ""},
			{name: "wrong scheme", header: "Basic abc"},
			{name: "not a jwt", header: "Bearer not-a-jwt"},
			{name: "invalid base64", header: "Bearer a.%%%.c"},
			{name: "subject mismatch", header: "Bearer " + tok},
		}

		for _, tc := range cases {
			t.Run(tc.name, func(t *testing.T) {
				if got := string(ExtractMetadataFromVerifiedBearer(tc.header, "sub-123")); got != "{}" {
					t.Errorf("got %s, want {}", got)
				}
			})
		}
	})
}
