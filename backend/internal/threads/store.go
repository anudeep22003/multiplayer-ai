package threads

import (
	"context"
	"fmt"

	"github.com/anudeep22003/multiplayer-ai/internal/db"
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

// CreateThreadWithParticipant creates a thread and adds its creator as a
// participant inside a single database transaction.
func (s *PostgresStore) CreateThreadWithParticipant(ctx context.Context, title, inviteToken, userID string) (db.Thread, error) {
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return db.Thread{}, fmt.Errorf("begin tx: %w", err)
	}
	defer tx.Rollback(ctx)

	qtx := s.queries.WithTx(tx)

	thread, err := qtx.CreateThread(ctx, db.CreateThreadParams{
		Title:       title,
		InviteToken: inviteToken,
		CreatedBy:   userID,
	})
	if err != nil {
		return db.Thread{}, fmt.Errorf("create thread: %w", err)
	}

	if err := qtx.AddThreadParticipant(ctx, db.AddThreadParticipantParams{
		ThreadID: thread.ID,
		UserID:   userID,
	}); err != nil {
		return db.Thread{}, fmt.Errorf("add creator participant: %w", err)
	}

	if err := tx.Commit(ctx); err != nil {
		return db.Thread{}, fmt.Errorf("commit tx: %w", err)
	}

	return thread, nil
}

// ListUserThreads returns all threads the user participates in, ordered by updated_at DESC.
func (s *PostgresStore) ListUserThreads(ctx context.Context, userID string) ([]db.Thread, error) {
	threads, err := s.queries.ListThreadsByUser(ctx, userID)
	if err != nil {
		return nil, fmt.Errorf("list user threads: %w", err)
	}
	return threads, nil
}
