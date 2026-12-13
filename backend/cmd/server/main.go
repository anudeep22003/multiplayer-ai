package main

import (
	"context"
	"errors"
	"io/fs"
	"log"
	"os"
	"os/signal"
	"syscall"
	"time"

	"github.com/anudeep22003/multiplayer-ai/internal"
	"github.com/anudeep22003/multiplayer-ai/internal/ai"
	"github.com/anudeep22003/multiplayer-ai/internal/app"
	internalauth "github.com/anudeep22003/multiplayer-ai/internal/auth"
	"github.com/anudeep22003/multiplayer-ai/internal/postgres"
	"github.com/anudeep22003/multiplayer-ai/internal/server"
	"github.com/anudeep22003/multiplayer-ai/internal/threads"
	"github.com/anudeep22003/multiplayer-ai/internal/ws"
	"github.com/joho/godotenv"
)

type config struct {
	internal.DBConfig
	internal.ServerConfig
	internal.JWTAuthConfig
	WSTicketSecret string        `env:"WS_TICKET_SECRET"`
	WSTicketTTL    time.Duration `env:"WS_TICKET_TTL" envDefault:"30s"`
}

func main() {
	if err := godotenv.Load(".env.local"); err != nil && !errors.Is(err, fs.ErrNotExist) {
		log.Fatalf("load .env.local: %v", err)
	}

	cfg, err := internal.LoadConfig[config]()
	if err != nil {
		log.Fatal(err)
	}

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	pool, err := postgres.NewPool(ctx, cfg.DBConfig)
	if err != nil {
		log.Fatal(err)
	}
	defer pool.Close()

	identityExtractor, err := internalauth.NewJWKSExtractor(ctx, cfg.JWTAuthConfig)
	if err != nil {
		log.Fatalf("init jwt verifier: %v", err)
	}
	defer identityExtractor.Close()

	broadcaster := ws.NewNoopBroadcaster()
	aiEnqueuer := ai.NewNoopEnqueuer()
	var ticketSigner threads.WSTicketSigner
	if cfg.WSTicketSecret != "" {
		signer, err := ws.NewTicketService(cfg.WSTicketSecret, cfg.WSTicketTTL)
		if err != nil {
			log.Fatal(err)
		}
		ticketSigner = signer
	}
	handler := app.NewHandler(app.HandlerDeps{
		Pool:              pool,
		Broadcaster:       broadcaster,
		AIEnqueuer:        aiEnqueuer,
		TicketSigner:      ticketSigner,
		IdentityExtractor: identityExtractor,
	})
	srv := server.New(cfg.ServerConfig, handler)

	log.Printf("Starting %s (%s) on %s", cfg.AppName, cfg.Environment, srv.Addr)
	if err := server.Run(ctx, srv); err != nil {
		log.Fatal(err)
	}
}
