package threads

import (
	"context"
	"errors"
	"time"

	"github.com/anudeep22003/multiplayer-ai/internal/db"
	"github.com/anudeep22003/multiplayer-ai/internal/ws"
)

var (
	// ErrNotFound indicates the requested thread or invite token does not exist.
	ErrNotFound = errors.New("not found")
	// ErrForbidden indicates the authenticated user is not a participant in the thread.
	ErrForbidden = errors.New("forbidden")
	// ErrInvalidInput indicates a caller-supplied argument failed domain validation.
	ErrInvalidInput = errors.New("invalid input")
)

// Message represents a thread message hydrated with its sender's username.
type Message struct {
	ID             string    `json:"id"`
	ThreadID       string    `json:"threadId"`
	SenderID       string    `json:"senderId"`
	SenderUsername string    `json:"senderUsername"`
	Content        string    `json:"content"`
	CreatedAt      time.Time `json:"createdAt"`
}

// Store is the persistence boundary owned by the threads domain subsystem.
type Store interface {
	CreateThreadWithParticipant(ctx context.Context, title, inviteToken, userID string) (db.Thread, error)
	ListUserThreads(ctx context.Context, userID string) ([]db.Thread, error)
	JoinThreadByToken(ctx context.Context, inviteToken, userID string) (db.Thread, error)
	IsParticipant(ctx context.Context, threadID, userID string) (bool, error)
	ListMessages(ctx context.Context, threadID string) ([]Message, error)
	CreateMessageAndTouchThread(ctx context.Context, threadID, senderID, content string) (Message, error)
}

// Service implements threads and messages domain logic.
type Service struct {
	store       Store
	broadcaster ws.Broadcaster
}

// NewService constructs a Service backed by store and broadcaster.
func NewService(store Store, broadcaster ws.Broadcaster) *Service {
	return &Service{
		store:       store,
		broadcaster: broadcaster,
	}
}
