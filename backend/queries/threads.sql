-- name: CreateThread :one
INSERT INTO threads (title, invite_token, created_by)
VALUES ($1, $2, $3)
RETURNING id, title, invite_token, created_by, created_at, updated_at;

-- name: AddThreadParticipant :exec
INSERT INTO thread_participants (thread_id, user_id)
VALUES ($1, $2)
ON CONFLICT (thread_id, user_id) DO NOTHING;
