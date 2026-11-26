package main

import (
	"context"
	"errors"
	"io/fs"
	"log"
	"os"
	"os/signal"
	"syscall"

	"github.com/anudeep22003/multiplayer-ai/internal"
	"github.com/anudeep22003/multiplayer-ai/internal/app"
	"github.com/anudeep22003/multiplayer-ai/internal/postgres"
	"github.com/anudeep22003/multiplayer-ai/internal/server"
	"github.com/anudeep22003/multiplayer-ai/internal/ws"
	"github.com/joho/godotenv"
)

func main() {
	if err := godotenv.Load(".env.local"); err != nil && !errors.Is(err, fs.ErrNotExist) {
		log.Fatalf("load .env.local: %v", err)
	}

	config, err := internal.Load()
	if err != nil {
		log.Fatal(err)
	}

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	pool, err := postgres.NewPool(ctx, &config)
	if err != nil {
		log.Fatal(err)
	}
	defer pool.Close()

	broadcaster := ws.NewNoopBroadcaster()
	handler := app.NewHandler(pool, broadcaster)
	srv := server.New(&config, handler)

	log.Printf("Starting %s (%s) on %s", config.AppName, config.Environment, srv.Addr)
	if err := server.Run(ctx, srv); err != nil {
		log.Fatal(err)
	}
}
