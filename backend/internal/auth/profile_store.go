package auth

import (
	"context"
	"errors"
	"fmt"

	"github.com/anudeep22003/multiplayer-ai/internal/db"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

const maxIdentityUpsertAttempts = 2

var errIdentityInsertRace = errors.New("user identity insert race")

// PostgresProfileStore resolves and provisions canonical public.users rows backed by user_identities.
type PostgresProfileStore struct {
	pool    *pgxpool.Pool
	queries *db.Queries
}

// NewPostgresProfileStore creates a PostgresProfileStore backed by pool and queries.
func NewPostgresProfileStore(pool *pgxpool.Pool, queries *db.Queries) *PostgresProfileStore {
	return &PostgresProfileStore{
		pool:    pool,
		queries: queries,
	}
}

// GetProfileByIdentity resolves (provider, subject) to the canonical Profile,
// returning ErrProfileNotFound when no identity mapping exists yet.
func (s *PostgresProfileStore) GetProfileByIdentity(ctx context.Context, identity Identity) (Profile, error) {
	user, err := s.queries.GetUserByIdentity(ctx, db.GetUserByIdentityParams{
		Provider: identity.Provider,
		Subject:  identity.Subject,
	})
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return Profile{}, ErrProfileNotFound
		}
		return Profile{}, fmt.Errorf("get user by identity: %w", err)
	}

	return Profile{
		UserID:   user.ID,
		Username: user.Username,
	}, nil
}

// UpsertProfileForIdentity atomically provisions (users + user_identities) or updates
// (users.username + user_identities.metadata) inside a single transaction. If a concurrent
// request wins the (provider, subject) insert race, the transaction rolls back cleanly so no
// orphan users row is left behind, and the operation retries once on the update path.
func (s *PostgresProfileStore) UpsertProfileForIdentity(ctx context.Context, identity Identity, username string) (Profile, error) {
	metadataBytes := normalizeMetadataBytes(identity.Metadata)

	var lastErr error
	for attempt := 0; attempt < maxIdentityUpsertAttempts; attempt++ {
		profile, err := s.upsertOnce(ctx, identity, username, metadataBytes)
		if err == nil {
			return profile, nil
		}
		if !errors.Is(err, errIdentityInsertRace) {
			return Profile{}, err
		}
		lastErr = err
	}

	return Profile{}, fmt.Errorf("upsert profile after retry: %w", lastErr)
}

func (s *PostgresProfileStore) upsertOnce(
	ctx context.Context,
	identity Identity,
	username string,
	metadataBytes []byte,
) (Profile, error) {
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return Profile{}, fmt.Errorf("begin profile upsert tx: %w", err)
	}
	defer tx.Rollback(ctx)

	qtx := s.queries.WithTx(tx)

	existing, err := qtx.GetUserByIdentity(ctx, db.GetUserByIdentityParams{
		Provider: identity.Provider,
		Subject:  identity.Subject,
	})
	if err == nil {
		updated, err := qtx.UpdateUsername(ctx, db.UpdateUsernameParams{
			ID:       existing.ID,
			Username: username,
		})
		if err != nil {
			return Profile{}, fmt.Errorf("update username: %w", err)
		}

		if err := qtx.UpdateUserIdentityMetadata(ctx, db.UpdateUserIdentityMetadataParams{
			Provider: identity.Provider,
			Subject:  identity.Subject,
			Metadata: metadataBytes,
		}); err != nil {
			return Profile{}, fmt.Errorf("update identity metadata: %w", err)
		}

		if err := tx.Commit(ctx); err != nil {
			return Profile{}, fmt.Errorf("commit profile update tx: %w", err)
		}

		return Profile{
			UserID:   updated.ID,
			Username: updated.Username,
		}, nil
	}

	if !errors.Is(err, pgx.ErrNoRows) {
		return Profile{}, fmt.Errorf("lookup identity in tx: %w", err)
	}

	created, err := qtx.CreateUser(ctx, username)
	if err != nil {
		return Profile{}, fmt.Errorf("create user: %w", err)
	}

	_, err = qtx.CreateUserIdentity(ctx, db.CreateUserIdentityParams{
		Provider: identity.Provider,
		Subject:  identity.Subject,
		UserID:   created.ID,
		Metadata: metadataBytes,
	})
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			// Another concurrent transaction won the (provider, subject) primary key;
			// defer tx.Rollback(ctx) cleans up the uncommitted users row before retrying.
			return Profile{}, errIdentityInsertRace
		}
		return Profile{}, fmt.Errorf("create user identity: %w", err)
	}

	if err := tx.Commit(ctx); err != nil {
		return Profile{}, fmt.Errorf("commit profile create tx: %w", err)
	}

	return Profile{
		UserID:   created.ID,
		Username: created.Username,
	}, nil
}
