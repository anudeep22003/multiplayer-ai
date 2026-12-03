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
