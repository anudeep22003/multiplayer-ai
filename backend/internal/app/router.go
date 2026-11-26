package app

import (
	"net/http"

	"github.com/anudeep22003/multiplayer-ai/internal/db"
	"github.com/anudeep22003/multiplayer-ai/internal/handlers"
	"github.com/anudeep22003/multiplayer-ai/internal/handlers/auth"
	"github.com/anudeep22003/multiplayer-ai/internal/handlers/health"
	threadshandler "github.com/anudeep22003/multiplayer-ai/internal/handlers/threads"
	"github.com/anudeep22003/multiplayer-ai/internal/threads"
	"github.com/anudeep22003/multiplayer-ai/internal/ws"
	"github.com/jackc/pgx/v5/pgxpool"
)

// NewHandler wires all HTTP route groups onto a single root handler.
func NewHandler(pool *pgxpool.Pool, broadcaster ws.Broadcaster) http.Handler {
	queries := db.New(pool)
	threadStore := threads.NewPostgresStore(pool, queries)
	threadSvc := threads.NewService(threadStore, broadcaster)

	return handlers.Assemble(
		handlers.RouteGroup{
			Prefix: "", Handler: health.NewMux(pool),
		},
		handlers.RouteGroup{
			Prefix: "/auth", Handler: handlers.DevUserMiddleware(auth.NewMux(queries)),
		},
		handlers.RouteGroup{
			Prefix:  "/threads",
			Handler: handlers.Chain(handlers.DevUserMiddleware, handlers.RequireUser)(threadshandler.NewMux(threadSvc)),
		},
	)
}
