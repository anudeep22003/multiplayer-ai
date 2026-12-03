package threads

import (
	"context"
	"fmt"
	"log/slog"
	"time"

	"github.com/anudeep22003/multiplayer-ai/internal/ai"
)

const (
	staleAILockTTL   = 5 * time.Minute
	aiCleanupTimeout = 5 * time.Second
)

// TriggerAI verifies thread membership, acquires the fenced thread AI lock,
// inserts a pending 'streaming' assistant message, and enqueues an async ai.Job.
// If enqueueing fails, the fenced lock and pending message are rolled back.
func (s *Service) TriggerAI(ctx context.Context, threadID, userID string) (Message, error) {
	ok, err := s.store.IsParticipant(ctx, threadID, userID)
	if err != nil {
		return Message{}, err
	}
	if !ok {
		return Message{}, ErrForbidden
	}

	msg, err := s.store.AcquireAILockAndCreateMessage(ctx, threadID, s.aiModel, staleAILockTTL)
	if err != nil {
		return Message{}, err
	}

	if err := s.aiEnqueuer.Enqueue(ctx, ai.Job{
		ThreadID:  threadID,
		MessageID: msg.ID,
	}); err != nil {
		// Use a detached context so lock rollback still completes if the HTTP request canceled mid-flight.
		cleanupCtx, cancel := context.WithTimeout(context.Background(), aiCleanupTimeout)
		defer cancel()
		if releaseErr := s.store.ReleaseAILockOnFailure(cleanupCtx, threadID, msg.ID); releaseErr != nil {
			slog.Error("rollback ai lock after enqueue failure",
				"threadId", threadID,
				"messageId", msg.ID,
				"err", releaseErr,
			)
		}
		return Message{}, fmt.Errorf("enqueue ai job: %w", err)
	}

	return msg, nil
}
