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

// ConnectionLifecycleStore is the narrow connection storage interface consumed by Lifecycle.
type ConnectionLifecycleStore interface {
	Put(ctx context.Context, threadID, connectionID, userID string, expireAt int64) error
	DeleteByConnectionID(ctx context.Context, connectionID string) error
}

// ParticipantChecker verifies whether a user belongs to a thread.
// It is satisfied directly by *db.Queries.
type ParticipantChecker interface {
	IsThreadParticipant(ctx context.Context, arg db.IsThreadParticipantParams) (bool, error)
}

// Lifecycle manages WebSocket connection registration and cleanup independent
// of AWS Lambda event types.
type Lifecycle struct {
	store        ConnectionLifecycleStore
	participants ParticipantChecker
	ttl          time.Duration
	now          func() time.Time
}

// NewLifecycle constructs a Lifecycle handler with a 2-hour connection TTL.
func NewLifecycle(store ConnectionLifecycleStore, participants ParticipantChecker) *Lifecycle {
	return &Lifecycle{
		store:        store,
		participants: participants,
		ttl:          defaultConnectionTTL,
		now:          time.Now,
	}
}

// Connect validates threadID and userID UUIDs, verifies thread membership in
// Postgres, and registers the connection in DynamoDB with an expireAt TTL.
func (l *Lifecycle) Connect(ctx context.Context, connectionID, threadID, userID string) error {
	if connectionID == "" || !isValidUUID(threadID) || !isValidUUID(userID) {
		return ErrUnauthorized
	}

	ok, err := l.participants.IsThreadParticipant(ctx, db.IsThreadParticipantParams{
		ThreadID: threadID,
		UserID:   userID,
	})
	if err != nil {
		return err
	}
	if !ok {
		return ErrForbidden
	}

	expireAt := l.now().UTC().Add(l.ttl).Unix()
	return l.store.Put(ctx, threadID, connectionID, userID, expireAt)
}

// Disconnect removes the connection record from DynamoDB idempotently.
func (l *Lifecycle) Disconnect(ctx context.Context, connectionID string) error {
	if connectionID == "" {
		return nil
	}
	return l.store.DeleteByConnectionID(ctx, connectionID)
}

func isValidUUID(s string) bool {
	var id pgtype.UUID
	return id.Scan(s) == nil && strings.EqualFold(s, id.String())
}
