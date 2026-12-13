-- Finds an existing user or creates a new one in a single database call,
-- and returns whether the user was just created (is_new).
--
-- 1. ON CONFLICT (username) DO UPDATE SET username = EXCLUDED.username
--    Performs a no-op update on conflict so RETURNING hands back the existing row.
-- 2. (xmax = 0)::boolean AS is_new
--    Freshly inserted rows have xmax = 0 (true); updated rows have non-zero xmax (false).
-- name: UpsertUser :one
INSERT INTO users (username) VALUES ($1)
ON CONFLICT (username) DO UPDATE SET username = EXCLUDED.username
RETURNING id, username, (xmax = 0)::boolean AS is_new;

-- name: CreateUser :one
INSERT INTO users (username)
VALUES ($1)
RETURNING id, username, created_at;

-- name: UpdateUsername :one
UPDATE users
SET username = $2
WHERE id = $1
RETURNING id, username, created_at;

-- name: CreateUserIdentity :one
INSERT INTO user_identities (provider, subject, user_id, metadata)
VALUES ($1, $2, $3, $4)
ON CONFLICT (provider, subject) DO NOTHING
RETURNING user_id;

-- name: UpdateUserIdentityMetadata :exec
UPDATE user_identities
SET metadata = $3, updated_at = NOW()
WHERE provider = $1 AND subject = $2;

-- name: GetUserByIdentity :one
SELECT u.id, u.username, u.created_at
FROM user_identities ui
JOIN users u ON u.id = ui.user_id
WHERE ui.provider = $1 AND ui.subject = $2;
