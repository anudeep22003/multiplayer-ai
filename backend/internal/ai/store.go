package ai

import (
	"context"
	"errors"
	"fmt"
	"time"

	"github.com/anudeep22003/multiplayer-ai/internal/db"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

// StreamingMessage holds metadata for a claimed pending assistant row.
type StreamingMessage struct {
	ID        string
	ThreadID  string
	Model     *string
	CreatedAt time.Time
}

// Store is the persistence boundary owned by the AI worker.
// All completion/failure writes are fenced by (messageID, threads.ai_lock_message_id)
// so a stalled/zombie worker can never clobber a newer generation turn.
type Store interface {
	ClaimStreamingMessage(ctx context.Context, threadID, messageID string) (StreamingMessage, bool, error)
	ListMessageHistory(ctx context.Context, threadID, excludeMessageID string) ([]HistoryMessage, error)
	CompleteStreamingMessage(ctx context.Context, threadID, messageID, content string, lastSeq int32) (CompletedMessage, bool, error)
	FailStreamingMessage(ctx context.Context, threadID, messageID string) (owned bool, err error)
}

// PostgresStore implements Store using pgxpool and sqlc-generated Queries.
type PostgresStore struct {
	pool    *pgxpool.Pool
	queries *db.Queries
}

// NewPostgresStore creates a PostgresStore backed by pool and queries.
func NewPostgresStore(pool *pgxpool.Pool, queries *db.Queries) *PostgresStore {
	return &PostgresStore{
		pool:    pool,
		queries: queries,
	}
}

// ClaimStreamingMessage verifies messageID belongs to threadID, is still 'streaming',
// and currently owns threads.ai_lock_message_id.
func (s *PostgresStore) ClaimStreamingMessage(ctx context.Context, threadID, messageID string) (StreamingMessage, bool, error) {
	row, err := s.queries.GetActiveStreamingMessage(ctx, db.GetActiveStreamingMessageParams{
		ID:       messageID,
		ThreadID: threadID,
	})
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return StreamingMessage{}, false, nil
		}
		return StreamingMessage{}, false, fmt.Errorf("claim streaming message: %w", err)
	}

	return StreamingMessage{
		ID:        row.ID,
		ThreadID:  row.ThreadID,
		Model:     row.Model,
		CreatedAt: row.CreatedAt,
	}, true, nil
}

// ListMessageHistory loads completed prior messages for threadID in chronological order.
func (s *PostgresStore) ListMessageHistory(ctx context.Context, threadID, excludeMessageID string) ([]HistoryMessage, error) {
	rows, err := s.queries.ListMessageHistory(ctx, db.ListMessageHistoryParams{
		ThreadID: threadID,
		ID:       excludeMessageID,
	})
	if err != nil {
		return nil, fmt.Errorf("list message history: %w", err)
	}

	history := make([]HistoryMessage, 0, len(rows))
	for _, r := range rows {
		history = append(history, HistoryMessage{
			Role:           r.Role,
			SenderUsername: r.SenderUsername,
			Content:        r.Content,
		})
	}
	return history, nil
}

// CompleteStreamingMessage atomically persists final content, marks messageID 'complete',
// and releases the thread AI lock if and only if messageID still owns threads.ai_lock_message_id.
func (s *PostgresStore) CompleteStreamingMessage(
	ctx context.Context,
	threadID, messageID, content string,
	lastSeq int32,
) (CompletedMessage, bool, error) {
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return CompletedMessage{}, false, fmt.Errorf("begin tx: %w", err)
	}
	defer tx.Rollback(ctx)

	qtx := s.queries.WithTx(tx)

	row, err := qtx.CompleteStreamingMessage(ctx, db.CompleteStreamingMessageParams{
		ID:      messageID,
		Content: content,
		Seq:     lastSeq,
	})
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return CompletedMessage{}, false, nil
		}
		return CompletedMessage{}, false, fmt.Errorf("complete streaming message: %w", err)
	}

	released, err := qtx.ReleaseThreadAILock(ctx, db.ReleaseThreadAILockParams{
		ID:              threadID,
		AiLockMessageID: &messageID,
	})
	if err != nil {
		return CompletedMessage{}, false, fmt.Errorf("release thread ai lock: %w", err)
	}
	if released == 0 {
		// Another generation acquired threads.ai_lock_message_id; roll back message update too.
		return CompletedMessage{}, false, nil
	}

	if err := tx.Commit(ctx); err != nil {
		return CompletedMessage{}, false, fmt.Errorf("commit tx: %w", err)
	}

	return CompletedMessage{
		ID:             row.ID,
		ThreadID:       row.ThreadID,
		Role:           row.Role,
		SenderID:       row.SenderID,
		SenderUsername: nil,
		Model:          row.Model,
		Status:         row.Status,
		Seq:            row.Seq,
		Content:        row.Content,
		CreatedAt:      row.CreatedAt,
	}, true, nil
}

// FailStreamingMessage marks messageID 'failed' and releases the thread lock without bumping updated_at,
// reporting whether messageID still owned threads.ai_lock_message_id.
func (s *PostgresStore) FailStreamingMessage(ctx context.Context, threadID, messageID string) (bool, error) {
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return false, fmt.Errorf("begin tx: %w", err)
	}
	defer tx.Rollback(ctx)

	qtx := s.queries.WithTx(tx)

	if _, err := qtx.MarkMessageFailedIfStreaming(ctx, messageID); err != nil {
		return false, fmt.Errorf("mark message failed: %w", err)
	}

	released, err := qtx.ReleaseThreadAILockNoTouch(ctx, db.ReleaseThreadAILockNoTouchParams{
		ID:              threadID,
		AiLockMessageID: &messageID,
	})
	if err != nil {
		return false, fmt.Errorf("release thread ai lock: %w", err)
	}

	if err := tx.Commit(ctx); err != nil {
		return false, fmt.Errorf("commit tx: %w", err)
	}

	return released > 0, nil
}
