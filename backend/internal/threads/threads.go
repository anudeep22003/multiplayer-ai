package threads

import (
	"context"
	"crypto/rand"
	"encoding/base64"
	"fmt"
	"strings"

	"github.com/anudeep22003/multiplayer-ai/internal/db"
)

const defaultThreadTitle = "Untitled Thread"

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

func generateInviteToken() (string, error) {
	var raw [16]byte
	if _, err := rand.Read(raw[:]); err != nil {
		return "", err
	}
	return base64.RawURLEncoding.EncodeToString(raw[:]), nil
}
