-- name: CreateThread :one
INSERT INTO threads (title, invite_token, created_by)
VALUES ($1, $2, $3)
RETURNING id, title, invite_token, created_by, ai_status, created_at, updated_at;

-- name: AddThreadParticipant :exec
INSERT INTO thread_participants (thread_id, user_id)
VALUES ($1, $2)
ON CONFLICT (thread_id, user_id) DO NOTHING;

-- name: ListThreadsByUser :many
SELECT t.id, t.title, t.invite_token, t.created_by, t.ai_status, t.created_at, t.updated_at
FROM threads t
INNER JOIN thread_participants tp ON tp.thread_id = t.id
WHERE tp.user_id = $1
ORDER BY t.updated_at DESC, t.id DESC;

-- name: GetThreadByInviteToken :one
SELECT id, title, invite_token, created_by, ai_status, created_at, updated_at
FROM threads
WHERE invite_token = $1;

-- name: IsThreadParticipant :one
SELECT EXISTS (
    SELECT 1
    FROM thread_participants
    WHERE thread_id = $1 AND user_id = $2
) AS is_participant;

-- name: UpdateThreadTitle :one
UPDATE threads
SET title = $2
WHERE id = $1
RETURNING id, title, invite_token, created_by, ai_status, created_at, updated_at;
