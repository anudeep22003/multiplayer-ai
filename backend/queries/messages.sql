-- name: ListMessagesByThread :many
SELECT
    m.id,
    m.thread_id,
    m.sender_id,
    COALESCE(u.username, '')::text AS sender_username,
    m.content,
    m.created_at
FROM messages m
LEFT JOIN users u ON u.id = m.sender_id
WHERE m.thread_id = $1
ORDER BY m.created_at ASC, m.id ASC;
