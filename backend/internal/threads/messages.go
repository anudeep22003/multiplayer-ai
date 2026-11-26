package threads

import (
	"context"
	"encoding/json"
	"log/slog"
	"strings"
	"time"
)

const broadcastTimeout = 2 * time.Second

type messageCreatedEvent struct {
	Type     string  `json:"type"`
	ThreadID string  `json:"threadId"`
	Message  Message `json:"message"`
}

// ListMessages returns all messages in threadID if userID is a participant.
func (s *Service) ListMessages(ctx context.Context, threadID, userID string) ([]Message, error) {
	ok, err := s.store.IsParticipant(ctx, threadID, userID)
	if err != nil {
		return nil, err
	}
	if !ok {
		return nil, ErrForbidden
	}

	return s.store.ListMessages(ctx, threadID)
}

// CreateMessage validates membership and content, persists the message, bumps
// threads.updated_at, and performs a best-effort WebSocket broadcast.
func (s *Service) CreateMessage(ctx context.Context, threadID, userID, content string) (Message, error) {
	ok, err := s.store.IsParticipant(ctx, threadID, userID)
	if err != nil {
		return Message{}, err
	}
	if !ok {
		return Message{}, ErrForbidden
	}

	content = strings.TrimSpace(content)
	if content == "" {
		return Message{}, ErrInvalidInput
	}

	msg, err := s.store.CreateMessageAndTouchThread(ctx, threadID, userID, content)
	if err != nil {
		return Message{}, err
	}

	s.broadcastMessageCreated(ctx, threadID, msg)
	return msg, nil
}

func (s *Service) broadcastMessageCreated(ctx context.Context, threadID string, msg Message) {
	if s.broadcaster == nil {
		return
	}

	payload, err := json.Marshal(messageCreatedEvent{
		Type:     "user_message_created",
		ThreadID: threadID,
		Message:  msg,
	})
	if err != nil {
		slog.Error("marshal user_message_created event", "threadId", threadID, "err", err)
		return
	}

	bctx, cancel := context.WithTimeout(ctx, broadcastTimeout)
	defer cancel()

	if err := s.broadcaster.BroadcastToThread(bctx, threadID, payload); err != nil {
		slog.Error("broadcast user_message_created failed", "threadId", threadID, "err", err)
	}
}
