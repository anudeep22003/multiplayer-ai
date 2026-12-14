package app

import (
	"net/http"

	"github.com/anudeep22003/multiplayer-ai/internal/ai"
	internalauth "github.com/anudeep22003/multiplayer-ai/internal/auth"
	"github.com/anudeep22003/multiplayer-ai/internal/db"
	"github.com/anudeep22003/multiplayer-ai/internal/handlers"
	authhandler "github.com/anudeep22003/multiplayer-ai/internal/handlers/auth"
	"github.com/anudeep22003/multiplayer-ai/internal/handlers/health"
	threadshandler "github.com/anudeep22003/multiplayer-ai/internal/handlers/threads"
	"github.com/anudeep22003/multiplayer-ai/internal/threads"
	"github.com/anudeep22003/multiplayer-ai/internal/ws"
	"github.com/jackc/pgx/v5/pgxpool"
)

// HandlerDeps holds the runtime dependencies injected into the HTTP router
// by cmd/api (AWS adapters) or cmd/server (local adapters).
type HandlerDeps struct {
	Pool              *pgxpool.Pool
	Broadcaster       ws.Broadcaster
	AIEnqueuer        ai.Enqueuer
	TicketSigner      threads.WSTicketSigner
	IdentityExtractor handlers.IdentityExtractor
	AIModel           string
}

// NewHandler wires all HTTP route groups onto a single root handler.
func NewHandler(deps HandlerDeps) http.Handler {
	queries := db.New(deps.Pool)
	profileStore := internalauth.NewPostgresProfileStore(deps.Pool, queries)
	threadStore := threads.NewPostgresStore(deps.Pool, queries)
	threadSvc := threads.NewService(threadStore, deps.Broadcaster, deps.AIEnqueuer).
		WithAIModel(deps.AIModel).
		WithTicketSigner(deps.TicketSigner)

	return handlers.RecoverPanics(handlers.Assemble(
		handlers.RouteGroup{
			Prefix:  "",
			Handler: health.NewMux(deps.Pool),
		},
		handlers.RouteGroup{
			Prefix:  "/me",
			Handler: handlers.RequireIdentity(deps.IdentityExtractor)(authhandler.NewMux(profileStore)),
		},
		handlers.RouteGroup{
			Prefix: "/threads",
			Handler: handlers.Chain(
				handlers.RequireIdentity(deps.IdentityExtractor),
				handlers.ResolveUser(profileStore),
			)(threadshandler.NewMux(threadSvc)),
		},
	))
}
