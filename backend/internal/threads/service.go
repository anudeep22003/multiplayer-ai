package threads

import (
	"context"
	"errors"
	"strings"
	"time"

	"github.com/anudeep22003/multiplayer-ai/internal/ai"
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
	// ErrAIBusy indicates another AI generation turn holds an active thread lock.
	ErrAIBusy = errors.New("ai generation already in progress")
	// ErrAINeedsUserMessage indicates the thread has no unanswered user message for the AI to respond to.
	ErrAINeedsUserMessage = errors.New("send a message before asking ai")
	// ErrWSTicketsUnavailable indicates the server was started without a WS ticket signing secret.
	ErrWSTicketsUnavailable = errors.New("websocket tickets unavailable")
)

const (
	RoleUser      = "user"
	RoleAssistant = "assistant"

	MessageStatusStreaming = "streaming"
	MessageStatusComplete  = "complete"
	MessageStatusFailed    = "failed"

	AIStatusIdle       = "idle"
	AIStatusGenerating = "generating"
)

// Message represents a thread message (user or assistant) hydrated with sender metadata.
type Message struct {
	ID             string    `json:"id"`
	ThreadID       string    `json:"threadId"`
	Role           string    `json:"role"`
	SenderID       *string   `json:"senderId"`
	SenderUsername *string   `json:"senderUsername"`
	Model          *string   `json:"model"`
	Status         string    `json:"status"`
	Seq            int32     `json:"seq"`
	Content        string    `json:"content"`
	CreatedAt      time.Time `json:"createdAt"`
}

// Store is the persistence boundary owned by the threads domain subsystem.
type Store interface {
	CreateThreadWithParticipant(ctx context.Context, title, inviteToken, userID string) (db.Thread, error)
	ListUserThreads(ctx context.Context, userID string) ([]db.Thread, error)
	JoinThreadByToken(ctx context.Context, inviteToken, userID string) (db.Thread, error)
	IsParticipant(ctx context.Context, threadID, userID string) (bool, error)
	UpdateThreadTitle(ctx context.Context, threadID, title string) (db.Thread, error)
	ListMessages(ctx context.Context, threadID string) ([]Message, error)
	CreateMessageAndTouchThread(ctx context.Context, threadID, senderID, content string) (Message, error)
	AcquireAILockAndCreateMessage(ctx context.Context, threadID, model string, staleAfter time.Duration) (Message, error)
	ReleaseAILockOnFailure(ctx context.Context, threadID, messageID string) error
}

// Service implements threads, messages, and async AI trigger domain logic.
type Service struct {
	store        Store
	broadcaster  ws.Broadcaster
	aiEnqueuer   ai.Enqueuer
	ticketSigner WSTicketSigner
	aiModel      string
}

// NewService constructs a Service backed by store, broadcaster, and aiEnqueuer.
func NewService(store Store, broadcaster ws.Broadcaster, aiEnqueuer ai.Enqueuer) *Service {
	return &Service{
		store:       store,
		broadcaster: broadcaster,
		aiEnqueuer:  aiEnqueuer,
		aiModel:     ai.DefaultModelName,
	}
}

// WithAIModel overrides the canonical model recorded on new pending assistant messages.
func (s *Service) WithAIModel(model string) *Service {
	if trimmed := strings.TrimSpace(model); trimmed != "" {
		s.aiModel = trimmed
	}
	return s
}

// WithTicketSigner configures the signer used to mint WebSocket connect tickets.
func (s *Service) WithTicketSigner(signer WSTicketSigner) *Service {
	s.ticketSigner = signer
	return s
}
