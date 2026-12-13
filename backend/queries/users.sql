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
