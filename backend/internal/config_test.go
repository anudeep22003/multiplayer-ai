package internal

import (
	"testing"
	"time"
)

func TestLoadConfig(t *testing.T) {
	t.Run("DBConfig missing DATABASE_URL returns error", func(t *testing.T) {
		t.Setenv("DATABASE_URL", "")

		if _, err := LoadConfig[DBConfig](); err == nil {
			t.Fatal("expected error when DATABASE_URL is empty, got nil")
		}
	})

	t.Run("DBConfig loads required DATABASE_URL and pool defaults", func(t *testing.T) {
		wantDSN := "postgres://multiplayer_ai:multiplayer_ai@localhost:5432/multiplayer_ai?sslmode=disable"
		t.Setenv("DATABASE_URL", wantDSN)

		cfg, err := LoadConfig[DBConfig]()
		if err != nil {
			t.Fatalf("LoadConfig[DBConfig]() unexpected error: %v", err)
		}

		if cfg.DatabaseURL != wantDSN {
			t.Errorf("DatabaseURL = %q, want %q", cfg.DatabaseURL, wantDSN)
		}
		if cfg.DBMaxConns != 25 {
			t.Errorf("DBMaxConns = %d, want 25", cfg.DBMaxConns)
		}
		if cfg.DBMinConns != 2 {
			t.Errorf("DBMinConns = %d, want 2", cfg.DBMinConns)
		}
		if cfg.DBMaxConnLifetime != time.Hour {
			t.Errorf("DBMaxConnLifetime = %v, want 1h", cfg.DBMaxConnLifetime)
		}
		if cfg.DBMaxConnIdleTime != 30*time.Minute {
			t.Errorf("DBMaxConnIdleTime = %v, want 30m", cfg.DBMaxConnIdleTime)
		}
		if cfg.DBConnectTimeout != 5*time.Second {
			t.Errorf("DBConnectTimeout = %v, want 5s", cfg.DBConnectTimeout)
		}
	})

	t.Run("ServerConfig loads defaults without requiring DATABASE_URL or AWS env vars", func(t *testing.T) {
		t.Setenv("DATABASE_URL", "")
		t.Setenv("CONNECTIONS_TABLE", "")
		t.Setenv("WS_MANAGEMENT_ENDPOINT", "")

		cfg, err := LoadConfig[ServerConfig]()
		if err != nil {
			t.Fatalf("LoadConfig[ServerConfig]() unexpected error: %v", err)
		}
		if cfg.Host != "0.0.0.0" || cfg.Port != 8080 {
			t.Errorf("Host:Port = %s:%d, want 0.0.0.0:8080", cfg.Host, cfg.Port)
		}
		if cfg.ReadTimeout != 10*time.Second || cfg.WriteTimeout != 10*time.Second || cfg.IdleTimeout != 60*time.Second {
			t.Errorf("timeouts = (%v, %v, %v), want (10s, 10s, 60s)", cfg.ReadTimeout, cfg.WriteTimeout, cfg.IdleTimeout)
		}
	})

	t.Run("WSPushConfig requires both CONNECTIONS_TABLE and WS_MANAGEMENT_ENDPOINT", func(t *testing.T) {
		t.Setenv("CONNECTIONS_TABLE", "multiplayer-ai-dev-wsConnections")
		t.Setenv("WS_MANAGEMENT_ENDPOINT", "")

		if _, err := LoadConfig[WSPushConfig](); err == nil {
			t.Fatal("expected error when WS_MANAGEMENT_ENDPOINT is empty, got nil")
		}

		t.Setenv("WS_MANAGEMENT_ENDPOINT", "https://abc123.execute-api.us-east-2.amazonaws.com/$default")
		cfg, err := LoadConfig[WSPushConfig]()
		if err != nil {
			t.Fatalf("LoadConfig[WSPushConfig]() unexpected error: %v", err)
		}
		if cfg.ConnectionsTable != "multiplayer-ai-dev-wsConnections" {
			t.Errorf("ConnectionsTable = %q, want %q", cfg.ConnectionsTable, "multiplayer-ai-dev-wsConnections")
		}
		if cfg.WSManagementEndpoint != "https://abc123.execute-api.us-east-2.amazonaws.com/$default" {
			t.Errorf("WSManagementEndpoint = %q, want %q", cfg.WSManagementEndpoint, "https://abc123.execute-api.us-east-2.amazonaws.com/$default")
		}
	})

	t.Run("composite binary config parses embedded structs together", func(t *testing.T) {
		type apiConfig struct {
			DBConfig
			WSPushConfig
		}
		wantDSN := "postgres://multiplayer_ai:multiplayer_ai@localhost:5432/multiplayer_ai?sslmode=disable"
		t.Setenv("DATABASE_URL", wantDSN)
		t.Setenv("CONNECTIONS_TABLE", "tbl")
		t.Setenv("WS_MANAGEMENT_ENDPOINT", "https://ws.example.com/$default")

		cfg, err := LoadConfig[apiConfig]()
		if err != nil {
			t.Fatalf("LoadConfig[apiConfig]() unexpected error: %v", err)
		}
		if cfg.DatabaseURL != wantDSN || cfg.ConnectionsTable != "tbl" {
			t.Errorf("unexpected composite config: %+v", cfg)
		}
	})

	t.Run("AIModelConfig and AIWorkerConfig require AI_MODEL and load defaults and overrides", func(t *testing.T) {
		t.Setenv("AI_MODEL", "")
		t.Setenv("AI_PROVIDER", "")
		t.Setenv("OPENAI_API_KEY", "")
		t.Setenv("OPENAI_BASE_URL", "")
		t.Setenv("AI_MAX_OUTPUT_TOKENS", "")
		t.Setenv("AI_STREAM_TIMEOUT", "")

		if _, err := LoadConfig[AIModelConfig](); err == nil {
			t.Fatal("expected error when AI_MODEL is empty, got nil")
		}
		if _, err := LoadConfig[AIWorkerConfig](); err == nil {
			t.Fatal("expected error when AI_MODEL is empty for AIWorkerConfig, got nil")
		}

		t.Setenv("AI_MODEL", "gpt-6-luna")

		modelCfg, err := LoadConfig[AIModelConfig]()
		if err != nil {
			t.Fatalf("LoadConfig[AIModelConfig]() unexpected error: %v", err)
		}
		if modelCfg.AIModel != "gpt-6-luna" {
			t.Errorf("AIModel = %q, want %q", modelCfg.AIModel, "gpt-6-luna")
		}

		workerCfg, err := LoadConfig[AIWorkerConfig]()
		if err != nil {
			t.Fatalf("LoadConfig[AIWorkerConfig]() unexpected error: %v", err)
		}
		if workerCfg.AIModel != "gpt-6-luna" ||
			workerCfg.AIProvider != "openai" ||
			workerCfg.OpenAIAPIKey != "" ||
			workerCfg.OpenAIBaseURL != "" ||
			workerCfg.AIMaxOutputTokens != 2048 ||
			workerCfg.AIStreamTimeout != 90*time.Second {
			t.Errorf("unexpected default AIWorkerConfig: %+v", workerCfg)
		}

		t.Setenv("AI_MODEL", "gpt-6-luna-alt")
		t.Setenv("AI_PROVIDER", "mock")
		t.Setenv("OPENAI_API_KEY", "sk-test")
		t.Setenv("OPENAI_BASE_URL", "https://proxy.example.com/v1")
		t.Setenv("AI_MAX_OUTPUT_TOKENS", "4096")
		t.Setenv("AI_STREAM_TIMEOUT", "45s")

		overrideCfg, err := LoadConfig[AIWorkerConfig]()
		if err != nil {
			t.Fatalf("LoadConfig[AIWorkerConfig]() override error: %v", err)
		}
		if overrideCfg.AIModel != "gpt-6-luna-alt" ||
			overrideCfg.AIProvider != "mock" ||
			overrideCfg.OpenAIAPIKey != "sk-test" ||
			overrideCfg.OpenAIBaseURL != "https://proxy.example.com/v1" ||
			overrideCfg.AIMaxOutputTokens != 4096 ||
			overrideCfg.AIStreamTimeout != 45*time.Second {
			t.Errorf("unexpected overridden AIWorkerConfig: %+v", overrideCfg)
		}
	})

	t.Run("WSTicketConfig requires WS_TICKET_SECRET and defaults TTL to 30s", func(t *testing.T) {
		t.Setenv("WS_TICKET_SECRET", "")
		t.Setenv("WS_TICKET_TTL", "")

		if _, err := LoadConfig[WSTicketConfig](); err == nil {
			t.Fatal("expected error when WS_TICKET_SECRET is empty, got nil")
		}

		wantSecret := "0123456789abcdef0123456789abcdef"
		t.Setenv("WS_TICKET_SECRET", wantSecret)

		cfg, err := LoadConfig[WSTicketConfig]()
		if err != nil {
			t.Fatalf("LoadConfig[WSTicketConfig]() unexpected error: %v", err)
		}
		if cfg.WSTicketSecret != wantSecret {
			t.Errorf("WSTicketSecret = %q, want %q", cfg.WSTicketSecret, wantSecret)
		}
		if cfg.WSTicketTTL != 30*time.Second {
			t.Errorf("WSTicketTTL = %v, want 30s", cfg.WSTicketTTL)
		}

		t.Setenv("WS_TICKET_TTL", "45s")
		overrideCfg, err := LoadConfig[WSTicketConfig]()
		if err != nil {
			t.Fatalf("LoadConfig[WSTicketConfig]() override error: %v", err)
		}
		if overrideCfg.WSTicketTTL != 45*time.Second {
			t.Errorf("WSTicketTTL override = %v, want 45s", overrideCfg.WSTicketTTL)
		}
	})

	t.Run("JWTAuthConfig requires AUTH_ISSUER and defaults audience to authenticated", func(t *testing.T) {
		t.Setenv("AUTH_ISSUER", "")
		t.Setenv("AUTH_JWKS_URL", "")
		t.Setenv("AUTH_AUDIENCE", "")

		if _, err := LoadConfig[JWTAuthConfig](); err == nil {
			t.Fatal("expected error when AUTH_ISSUER is empty, got nil")
		}

		wantIssuer := "https://example.supabase.co/auth/v1"
		t.Setenv("AUTH_ISSUER", wantIssuer)

		cfg, err := LoadConfig[JWTAuthConfig]()
		if err != nil {
			t.Fatalf("LoadConfig[JWTAuthConfig]() unexpected error: %v", err)
		}
		if cfg.AuthIssuer != wantIssuer {
			t.Errorf("AuthIssuer = %q, want %q", cfg.AuthIssuer, wantIssuer)
		}
		if cfg.AuthJWKSURL != "" {
			t.Errorf("AuthJWKSURL = %q, want empty", cfg.AuthJWKSURL)
		}
		if cfg.AuthAudience != "authenticated" {
			t.Errorf("AuthAudience = %q, want %q", cfg.AuthAudience, "authenticated")
		}

		wantJWKS := "https://example.supabase.co/auth/v1/.well-known/jwks.json"
		t.Setenv("AUTH_JWKS_URL", wantJWKS)
		t.Setenv("AUTH_AUDIENCE", "custom-aud")

		overrideCfg, err := LoadConfig[JWTAuthConfig]()
		if err != nil {
			t.Fatalf("LoadConfig[JWTAuthConfig]() override error: %v", err)
		}
		if overrideCfg.AuthJWKSURL != wantJWKS {
			t.Errorf("AuthJWKSURL override = %q, want %q", overrideCfg.AuthJWKSURL, wantJWKS)
		}
		if overrideCfg.AuthAudience != "custom-aud" {
			t.Errorf("AuthAudience override = %q, want %q", overrideCfg.AuthAudience, "custom-aud")
		}
	})
}
