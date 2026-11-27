package ws

import (
	"context"
	"errors"
	"strings"
	"time"

	"github.com/anudeep22003/multiplayer-ai/internal/db"
	"github.com/jackc/pgx/v5/pgtype"
)

const defaultConnectionTTL = 2 * time.Hour

var (
	// ErrUnauthorized indicates missing or malformed connection identity parameters.
	ErrUnauthorized = errors.New("unauthorized")
	// ErrForbidden indicates the user is not a participant in the requested thread.
	ErrForbidden = errors.New("forbidden")
)

// ConnectionEventStore is the narrow connection storage interface consumed by ConnectionHooks.
type ConnectionEventStore interface {
	SaveConnection(ctx context.Context, threadID, connectionID, userID string, expireAt int64) error
	DeleteConnectionsByConnectionID(ctx context.Context, connectionID string) error
}

// ParticipantChecker verifies whether a user belongs to a thread.
// It is satisfied directly by *db.Queries.
type ParticipantChecker interface {
	IsThreadParticipant(ctx context.Context, arg db.IsThreadParticipantParams) (bool, error)
}

// ConnectionHooks handles WebSocket $connect and $disconnect lifecycle event
// hooks independent of AWS Lambda event types.
type ConnectionHooks struct {
	store        ConnectionEventStore
	participants ParticipantChecker
	ttl          time.Duration
	now          func() time.Time
}

// NewConnectionHooks constructs WebSocket connection event hooks with a 2-hour TTL.
func NewConnectionHooks(store ConnectionEventStore, participants ParticipantChecker) *ConnectionHooks {
	return &ConnectionHooks{
		store:        store,
		participants: participants,
		ttl:          defaultConnectionTTL,
		now:          time.Now,
	}
}

// OnConnect validates threadID and userID UUIDs, verifies thread membership in
// Postgres, and registers the WebSocket connection in DynamoDB with an expireAt TTL.
func (h *ConnectionHooks) OnConnect(ctx context.Context, connectionID, threadID, userID string) error {
	if connectionID == "" || !isValidUUID(threadID) || !isValidUUID(userID) {
		return ErrUnauthorized
	}

	ok, err := h.participants.IsThreadParticipant(ctx, db.IsThreadParticipantParams{
		ThreadID: threadID,
		UserID:   userID,
	})
	if err != nil {
		return err
	}
	if !ok {
		return ErrForbidden
	}

	expireAt := h.now().UTC().Add(h.ttl).Unix()
	return h.store.SaveConnection(ctx, threadID, connectionID, userID, expireAt)
}

// OnDisconnect removes the WebSocket connection record(s) from DynamoDB idempotently.
func (h *ConnectionHooks) OnDisconnect(ctx context.Context, connectionID string) error {
	if connectionID == "" {
		return nil
	}
	return h.store.DeleteConnectionsByConnectionID(ctx, connectionID)
}

func isValidUUID(s string) bool {
	var id pgtype.UUID
	return id.Scan(s) == nil && strings.EqualFold(s, id.String())
}
