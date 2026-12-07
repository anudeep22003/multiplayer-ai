package app

import (
	"net/http"

	"github.com/anudeep22003/multiplayer-ai/internal/ai"
	"github.com/anudeep22003/multiplayer-ai/internal/db"
	"github.com/anudeep22003/multiplayer-ai/internal/handlers"
	"github.com/anudeep22003/multiplayer-ai/internal/handlers/auth"
	"github.com/anudeep22003/multiplayer-ai/internal/handlers/health"
	threadshandler "github.com/anudeep22003/multiplayer-ai/internal/handlers/threads"
	"github.com/anudeep22003/multiplayer-ai/internal/threads"
	"github.com/anudeep22003/multiplayer-ai/internal/ws"
	"github.com/jackc/pgx/v5/pgxpool"
)

// HandlerDeps holds the runtime dependencies injected into the HTTP router
// by cmd/api (real AWS adapters) or cmd/server (local noop adapters).
type HandlerDeps struct {
	Pool         *pgxpool.Pool
	Broadcaster  ws.Broadcaster
	AIEnqueuer   ai.Enqueuer
	TicketSigner threads.WSTicketSigner
	AIModel      string
}

// NewHandler wires all HTTP route groups onto a single root handler.
func NewHandler(deps HandlerDeps) http.Handler {
	queries := db.New(deps.Pool)
	threadStore := threads.NewPostgresStore(deps.Pool, queries)
	threadSvc := threads.NewService(threadStore, deps.Broadcaster, deps.AIEnqueuer).
		WithAIModel(deps.AIModel).
		WithTicketSigner(deps.TicketSigner)

	return handlers.Assemble(
		handlers.RouteGroup{
			Prefix: "", Handler: health.NewMux(deps.Pool),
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
