-- name: AcquireThreadAILock :one
UPDATE threads
SET ai_status = 'generating', ai_locked_at = NOW()
WHERE id = $1
  AND (ai_status = 'idle' OR ai_locked_at < NOW() - make_interval(secs => sqlc.arg(stale_after_seconds)::double precision))
RETURNING ai_lock_message_id;

-- name: SetThreadAILockMessage :exec
UPDATE threads
SET ai_lock_message_id = $2
WHERE id = $1;

-- name: GetLatestNonFailedMessageRole :one
SELECT role
FROM messages
WHERE thread_id = $1
  AND status <> 'failed'
ORDER BY created_at DESC, id DESC
LIMIT 1;

-- name: CreatePendingAssistantMessage :one
INSERT INTO messages (thread_id, role, sender_id, model, status, seq, content)
VALUES ($1, 'assistant', NULL, $2, 'streaming', 0, '')
RETURNING id, thread_id, role, sender_id, model, status, seq, content, created_at;

-- name: MarkMessageFailedIfStreaming :execrows
UPDATE messages
SET status = 'failed'
WHERE id = $1 AND status = 'streaming';

-- name: GetActiveStreamingMessage :one
SELECT m.id, m.thread_id, m.model, m.created_at
FROM messages m
INNER JOIN threads t ON t.id = m.thread_id
WHERE m.id = $1
  AND m.thread_id = $2
  AND m.status = 'streaming'
  AND t.ai_lock_message_id = $1;

-- name: ListMessageHistory :many
SELECT m.role, u.username AS sender_username, m.content
FROM messages m
LEFT JOIN users u ON u.id = m.sender_id
WHERE m.thread_id = $1
  AND m.id <> $2
  AND m.status = 'complete'
ORDER BY m.created_at ASC, m.id ASC;

-- name: CompleteStreamingMessage :one
UPDATE messages
SET content = $2, status = 'complete', seq = $3
WHERE id = $1 AND status = 'streaming'
RETURNING id, thread_id, role, sender_id, model, status, seq, content, created_at;

-- name: ReleaseThreadAILock :execrows
UPDATE threads
SET ai_status = 'idle', ai_locked_at = NULL, ai_lock_message_id = NULL, updated_at = NOW()
WHERE id = $1 AND ai_lock_message_id = $2;

-- name: ReleaseThreadAILockNoTouch :execrows
UPDATE threads
SET ai_status = 'idle', ai_locked_at = NULL, ai_lock_message_id = NULL
WHERE id = $1 AND ai_lock_message_id = $2;
