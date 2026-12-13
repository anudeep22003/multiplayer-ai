package internal

import (
	"fmt"
	"time"

	"github.com/caarlos0/env/v11"
)

// DBConfig holds PostgreSQL connection and pool settings shared by all DB-backed binaries.
type DBConfig struct {
	DatabaseURL       string        `env:"DATABASE_URL,notEmpty"`
	DBMaxConns        int32         `env:"DB_MAX_CONNS" envDefault:"25"`
	DBMinConns        int32         `env:"DB_MIN_CONNS" envDefault:"2"`
	DBMaxConnLifetime time.Duration `env:"DB_MAX_CONN_LIFETIME" envDefault:"1h"`
	DBMaxConnIdleTime time.Duration `env:"DB_MAX_CONN_IDLE_TIME" envDefault:"30m"`
	DBConnectTimeout  time.Duration `env:"DB_CONNECT_TIMEOUT" envDefault:"5s"`
}

// ServerConfig holds local HTTP listener settings used only by cmd/server.
type ServerConfig struct {
	AppName      string        `env:"APP_NAME" envDefault:"multiplayer-ai"`
	Environment  string        `env:"APP_ENV" envDefault:"development"`
	LogLevel     string        `env:"LOG_LEVEL" envDefault:"info"`
	Host         string        `env:"HOST" envDefault:"0.0.0.0"`
	Port         uint16        `env:"PORT" envDefault:"8080"`
	ReadTimeout  time.Duration `env:"READ_TIMEOUT" envDefault:"10s"`
	WriteTimeout time.Duration `env:"WRITE_TIMEOUT" envDefault:"10s"`
	IdleTimeout  time.Duration `env:"IDLE_TIMEOUT" envDefault:"60s"`
}

// WSPushConfig holds AWS resources needed to push events over API Gateway WebSockets.
type WSPushConfig struct {
	ConnectionsTable     string `env:"CONNECTIONS_TABLE,notEmpty"`
	WSManagementEndpoint string `env:"WS_MANAGEMENT_ENDPOINT,notEmpty"`
}

// WSTicketConfig holds the shared HMAC signing secret and TTL for WebSocket connect tickets.
type WSTicketConfig struct {
	WSTicketSecret string        `env:"WS_TICKET_SECRET,notEmpty"`
	WSTicketTTL    time.Duration `env:"WS_TICKET_TTL" envDefault:"30s"`
}

// JWTAuthConfig holds OIDC/JWKS settings used to verify Bearer JWTs locally in cmd/server.
type JWTAuthConfig struct {
	AuthIssuer   string `env:"AUTH_ISSUER,notEmpty"`
	AuthJWKSURL  string `env:"AUTH_JWKS_URL"`
	AuthAudience string `env:"AUTH_AUDIENCE" envDefault:"authenticated"`
}

// AIModelConfig holds the canonical AI model name shared by binaries that create or run AI jobs.
type AIModelConfig struct {
	AIModel string `env:"AI_MODEL" envDefault:"gpt-5-mini"`
}

// AIWorkerConfig holds LLM provider selection, credentials, and generation guardrails for cmd/worker.
type AIWorkerConfig struct {
	AIModelConfig
	AIProvider        string        `env:"AI_PROVIDER" envDefault:"openai"`
	OpenAIAPIKey      string        `env:"OPENAI_API_KEY"`
	OpenAIBaseURL     string        `env:"OPENAI_BASE_URL"`
	AIMaxOutputTokens int64         `env:"AI_MAX_OUTPUT_TOKENS" envDefault:"2048"`
	AIStreamTimeout   time.Duration `env:"AI_STREAM_TIMEOUT" envDefault:"90s"`
}

// LoadConfig parses environment variables into a binary-specific config struct T,
// applying envDefault values and enforcing notEmpty tags only for fields in T.
func LoadConfig[T any]() (T, error) {
	cfg, err := env.ParseAs[T]()
	if err != nil {
		var zero T
		return zero, fmt.Errorf("load config: %w", err)
	}
	return cfg, nil
}
