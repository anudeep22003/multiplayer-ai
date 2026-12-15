package threads

import (
	"context"
	"crypto/rand"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"log/slog"
	"strings"
	"unicode/utf8"

	"github.com/anudeep22003/multiplayer-ai/internal/db"
)

const (
	defaultThreadTitle = "Untitled Thread"
	// MaxThreadTitleLength is the maximum permitted UTF-8 rune count for a thread title.
	MaxThreadTitleLength   = 120
	eventTypeThreadUpdated = "thread_updated"
)

type threadUpdatedEvent struct {
	Type     string `json:"type"`
	ThreadID string `json:"threadId"`
	Title    string `json:"title"`
}

// CreateThread creates a new thread with a URL-safe random invite token and
// adds userID as its initial participant.
func (s *Service) CreateThread(ctx context.Context, userID, title string) (db.Thread, error) {
	title = strings.TrimSpace(title)
	if title == "" {
		title = defaultThreadTitle
	}

	token, err := generateInviteToken()
	if err != nil {
		return db.Thread{}, fmt.Errorf("generate invite token: %w", err)
	}

	return s.store.CreateThreadWithParticipant(ctx, title, token, userID)
}

// ListThreads returns all threads the user participates in, ordered by updated_at DESC.
func (s *Service) ListThreads(ctx context.Context, userID string) ([]db.Thread, error) {
	return s.store.ListUserThreads(ctx, userID)
}

// JoinThread adds userID to the thread identified by inviteToken.
func (s *Service) JoinThread(ctx context.Context, userID, inviteToken string) (db.Thread, error) {
	inviteToken = strings.TrimSpace(inviteToken)
	if inviteToken == "" {
		return db.Thread{}, ErrInvalidInput
	}
	return s.store.JoinThreadByToken(ctx, inviteToken, userID)
}

// RenameThread validates participant membership and title length, updates the
// thread title without changing updated_at, and performs a best-effort
// WebSocket broadcast to active connections in the thread.
func (s *Service) RenameThread(ctx context.Context, threadID, userID, title string) (db.Thread, error) {
	ok, err := s.store.IsParticipant(ctx, threadID, userID)
	if err != nil {
		return db.Thread{}, err
	}
	if !ok {
		return db.Thread{}, ErrForbidden
	}

	title = strings.TrimSpace(title)
	if title == "" || utf8.RuneCountInString(title) > MaxThreadTitleLength {
		return db.Thread{}, ErrInvalidInput
	}

	thread, err := s.store.UpdateThreadTitle(ctx, threadID, title)
	if err != nil {
		return db.Thread{}, err
	}

	s.broadcastThreadUpdated(ctx, thread.ID, thread.Title)
	return thread, nil
}

func (s *Service) broadcastThreadUpdated(ctx context.Context, threadID, title string) {
	if s.broadcaster == nil {
		return
	}

	payload, err := json.Marshal(threadUpdatedEvent{
		Type:     eventTypeThreadUpdated,
		ThreadID: threadID,
		Title:    title,
	})
	if err != nil {
		slog.Error("marshal thread_updated event", "threadId", threadID, "err", err)
		return
	}

	bctx, cancel := context.WithTimeout(ctx, broadcastTimeout)
	defer cancel()

	if err := s.broadcaster.BroadcastToThread(bctx, threadID, payload); err != nil {
		slog.Error("broadcast thread_updated failed", "threadId", threadID, "err", err)
	}
}

func generateInviteToken() (string, error) {
	var raw [16]byte
	if _, err := rand.Read(raw[:]); err != nil {
		return "", err
	}
	return base64.RawURLEncoding.EncodeToString(raw[:]), nil
}
