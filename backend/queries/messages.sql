-- name: ListMessagesByThread :many
SELECT
    m.id,
    m.thread_id,
    m.role,
    m.sender_id,
    u.username AS sender_username,
    m.model,
    m.status,
    m.seq,
    m.content,
    m.created_at
FROM messages m
LEFT JOIN users u ON u.id = m.sender_id
WHERE m.thread_id = $1
ORDER BY m.created_at ASC, m.id ASC;

-- name: CreateMessage :one
WITH inserted AS (
    INSERT INTO messages (thread_id, role, sender_id, content)
    VALUES ($1, 'user', $2, $3)
    RETURNING id, thread_id, role, sender_id, model, status, seq, content, created_at
)
SELECT
    i.id,
    i.thread_id,
    i.role,
    i.sender_id,
    u.username AS sender_username,
    i.model,
    i.status,
    i.seq,
    i.content,
    i.created_at
FROM inserted i
LEFT JOIN users u ON u.id = i.sender_id;

-- name: TouchThreadUpdatedAt :exec
UPDATE threads
SET updated_at = NOW()
WHERE id = $1;
