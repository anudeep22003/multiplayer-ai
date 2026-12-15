package threads

import (
	"context"
	"errors"
	"fmt"
	"time"

	"github.com/anudeep22003/multiplayer-ai/internal/db"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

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

func threadFromFields(id, title, inviteToken, createdBy, aiStatus string, createdAt, updatedAt time.Time) db.Thread {
	return db.Thread{
		ID:          id,
		Title:       title,
		InviteToken: inviteToken,
		CreatedBy:   createdBy,
		AiStatus:    aiStatus,
		CreatedAt:   createdAt,
		UpdatedAt:   updatedAt,
	}
}

func messageFromFields(
	id, threadID, role string,
	senderID, senderUsername, model *string,
	status string,
	seq int32,
	content string,
	createdAt time.Time,
) Message {
	return Message{
		ID:             id,
		ThreadID:       threadID,
		Role:           role,
		SenderID:       senderID,
		SenderUsername: senderUsername,
		Model:          model,
		Status:         status,
		Seq:            seq,
		Content:        content,
		CreatedAt:      createdAt,
	}
}

// CreateThreadWithParticipant creates a thread and adds its creator as a
// participant inside a single database transaction.
func (s *PostgresStore) CreateThreadWithParticipant(ctx context.Context, title, inviteToken, userID string) (db.Thread, error) {
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return db.Thread{}, fmt.Errorf("begin tx: %w", err)
	}
	defer tx.Rollback(ctx)

	qtx := s.queries.WithTx(tx)

	row, err := qtx.CreateThread(ctx, db.CreateThreadParams{
		Title:       title,
		InviteToken: inviteToken,
		CreatedBy:   userID,
	})
	if err != nil {
		return db.Thread{}, fmt.Errorf("create thread: %w", err)
	}

	if err := qtx.AddThreadParticipant(ctx, db.AddThreadParticipantParams{
		ThreadID: row.ID,
		UserID:   userID,
	}); err != nil {
		return db.Thread{}, fmt.Errorf("add creator participant: %w", err)
	}

	if err := tx.Commit(ctx); err != nil {
		return db.Thread{}, fmt.Errorf("commit tx: %w", err)
	}

	return threadFromFields(row.ID, row.Title, row.InviteToken, row.CreatedBy, row.AiStatus, row.CreatedAt, row.UpdatedAt), nil
}

// ListUserThreads returns all threads the user participates in, ordered by updated_at DESC.
func (s *PostgresStore) ListUserThreads(ctx context.Context, userID string) ([]db.Thread, error) {
	rows, err := s.queries.ListThreadsByUser(ctx, userID)
	if err != nil {
		return nil, fmt.Errorf("list user threads: %w", err)
	}
	threads := make([]db.Thread, 0, len(rows))
	for _, r := range rows {
		threads = append(threads, threadFromFields(r.ID, r.Title, r.InviteToken, r.CreatedBy, r.AiStatus, r.CreatedAt, r.UpdatedAt))
	}
	return threads, nil
}

// JoinThreadByToken looks up a thread by inviteToken and idempotently adds userID
// as a participant. Returns ErrNotFound if no thread matches inviteToken.
func (s *PostgresStore) JoinThreadByToken(ctx context.Context, inviteToken, userID string) (db.Thread, error) {
	row, err := s.queries.GetThreadByInviteToken(ctx, inviteToken)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return db.Thread{}, ErrNotFound
		}
		return db.Thread{}, fmt.Errorf("get thread by invite token: %w", err)
	}

	if err := s.queries.AddThreadParticipant(ctx, db.AddThreadParticipantParams{
		ThreadID: row.ID,
		UserID:   userID,
	}); err != nil {
		return db.Thread{}, fmt.Errorf("add participant: %w", err)
	}

	return threadFromFields(row.ID, row.Title, row.InviteToken, row.CreatedBy, row.AiStatus, row.CreatedAt, row.UpdatedAt), nil
}

// IsParticipant reports whether userID is a participant of threadID.
func (s *PostgresStore) IsParticipant(ctx context.Context, threadID, userID string) (bool, error) {
	ok, err := s.queries.IsThreadParticipant(ctx, db.IsThreadParticipantParams{
		ThreadID: threadID,
		UserID:   userID,
	})
	if err != nil {
		return false, fmt.Errorf("check thread participant: %w", err)
	}
	return ok, nil
}

// UpdateThreadTitle updates a thread's title without changing updated_at.
// Returns ErrNotFound if no thread matches threadID.
func (s *PostgresStore) UpdateThreadTitle(ctx context.Context, threadID, title string) (db.Thread, error) {
	row, err := s.queries.UpdateThreadTitle(ctx, db.UpdateThreadTitleParams{
		ID:    threadID,
		Title: title,
	})
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return db.Thread{}, ErrNotFound
		}
		return db.Thread{}, fmt.Errorf("update thread title: %w", err)
	}
	return threadFromFields(row.ID, row.Title, row.InviteToken, row.CreatedBy, row.AiStatus, row.CreatedAt, row.UpdatedAt), nil
}

// ListMessages returns all messages in threadID ordered chronologically.
func (s *PostgresStore) ListMessages(ctx context.Context, threadID string) ([]Message, error) {
	rows, err := s.queries.ListMessagesByThread(ctx, threadID)
	if err != nil {
		return nil, fmt.Errorf("list messages: %w", err)
	}

	messages := make([]Message, 0, len(rows))
	for _, r := range rows {
		messages = append(messages, messageFromFields(
			r.ID, r.ThreadID, r.Role, r.SenderID, r.SenderUsername, r.Model, r.Status, r.Seq, r.Content, r.CreatedAt,
		))
	}
	return messages, nil
}

// CreateMessageAndTouchThread inserts a message, updates threads.updated_at,
// and returns the hydrated Message inside a single database transaction.
func (s *PostgresStore) CreateMessageAndTouchThread(ctx context.Context, threadID, senderID, content string) (Message, error) {
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return Message{}, fmt.Errorf("begin tx: %w", err)
	}
	defer tx.Rollback(ctx)

	qtx := s.queries.WithTx(tx)

	row, err := qtx.CreateMessage(ctx, db.CreateMessageParams{
		ThreadID: threadID,
		SenderID: &senderID,
		Content:  content,
	})
	if err != nil {
		return Message{}, fmt.Errorf("create message: %w", err)
	}

	if err := qtx.TouchThreadUpdatedAt(ctx, threadID); err != nil {
		return Message{}, fmt.Errorf("touch thread updated_at: %w", err)
	}

	if err := tx.Commit(ctx); err != nil {
		return Message{}, fmt.Errorf("commit tx: %w", err)
	}

	return messageFromFields(
		row.ID, row.ThreadID, row.Role, row.SenderID, row.SenderUsername, row.Model, row.Status, row.Seq, row.Content, row.CreatedAt,
	), nil
}

// AcquireAILockAndCreateMessage atomically acquires (or reclaims if stale) the
// thread AI lock, marks any reclaimed stale message 'failed', inserts a new
// 'streaming' assistant row, and binds threads.ai_lock_message_id to that row.
func (s *PostgresStore) AcquireAILockAndCreateMessage(ctx context.Context, threadID, model string, staleAfter time.Duration) (Message, error) {
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return Message{}, fmt.Errorf("begin tx: %w", err)
	}
	defer tx.Rollback(ctx)

	qtx := s.queries.WithTx(tx)

	prevLockMsgID, err := qtx.AcquireThreadAILock(ctx, db.AcquireThreadAILockParams{
		ID:                threadID,
		StaleAfterSeconds: staleAfter.Seconds(),
	})
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return Message{}, ErrAIBusy
		}
		return Message{}, fmt.Errorf("acquire thread ai lock: %w", err)
	}

	if prevLockMsgID != nil {
		if _, err := qtx.MarkMessageFailedIfStreaming(ctx, *prevLockMsgID); err != nil {
			return Message{}, fmt.Errorf("fail stale streaming message: %w", err)
		}
	}

	// Checked after lock acquisition and stale cleanup so concurrent triggers serialize
	// on the thread lock row and failed AI rows never block a user retry.
	latestRole, err := qtx.GetLatestNonFailedMessageRole(ctx, threadID)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return Message{}, ErrAINeedsUserMessage
		}
		return Message{}, fmt.Errorf("get latest non-failed message role: %w", err)
	}
	if latestRole != RoleUser {
		return Message{}, ErrAINeedsUserMessage
	}

	var modelPtr *string
	if model != "" {
		modelPtr = &model
	}
	row, err := qtx.CreatePendingAssistantMessage(ctx, db.CreatePendingAssistantMessageParams{
		ThreadID: threadID,
		Model:    modelPtr,
	})
	if err != nil {
		return Message{}, fmt.Errorf("create pending assistant message: %w", err)
	}

	if err := qtx.SetThreadAILockMessage(ctx, db.SetThreadAILockMessageParams{
		ID:              threadID,
		AiLockMessageID: &row.ID,
	}); err != nil {
		return Message{}, fmt.Errorf("set thread ai lock message: %w", err)
	}

	if err := tx.Commit(ctx); err != nil {
		return Message{}, fmt.Errorf("commit tx: %w", err)
	}

	return messageFromFields(
		row.ID, row.ThreadID, row.Role, row.SenderID, nil, row.Model, row.Status, row.Seq, row.Content, row.CreatedAt,
	), nil
}

// ReleaseAILockOnFailure marks messageID 'failed' and resets the thread lock to 'idle'
// only if messageID still owns threads.ai_lock_message_id.
func (s *PostgresStore) ReleaseAILockOnFailure(ctx context.Context, threadID, messageID string) error {
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return fmt.Errorf("begin tx: %w", err)
	}
	defer tx.Rollback(ctx)

	qtx := s.queries.WithTx(tx)

	if _, err := qtx.MarkMessageFailedIfStreaming(ctx, messageID); err != nil {
		return fmt.Errorf("mark message failed: %w", err)
	}

	if _, err := qtx.ReleaseThreadAILockNoTouch(ctx, db.ReleaseThreadAILockNoTouchParams{
		ID:              threadID,
		AiLockMessageID: &messageID,
	}); err != nil {
		return fmt.Errorf("release thread ai lock: %w", err)
	}

	if err := tx.Commit(ctx); err != nil {
		return fmt.Errorf("commit tx: %w", err)
	}
	return nil
}
