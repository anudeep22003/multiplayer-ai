-- +goose Up
ALTER TABLE threads
    ADD COLUMN ai_status TEXT NOT NULL DEFAULT 'idle'
        CHECK (ai_status IN ('idle', 'generating')),
    ADD COLUMN ai_locked_at TIMESTAMPTZ,
    ADD COLUMN ai_lock_message_id UUID;

ALTER TABLE messages
    ADD COLUMN role TEXT NOT NULL DEFAULT 'user'
        CHECK (role IN ('user', 'assistant')),
    ALTER COLUMN sender_id DROP NOT NULL,
    ADD COLUMN model TEXT,
    ADD COLUMN status TEXT NOT NULL DEFAULT 'complete'
        CHECK (status IN ('streaming', 'complete', 'failed')),
    ADD COLUMN seq INT NOT NULL DEFAULT 0,
    ADD CONSTRAINT chk_messages_role_sender CHECK (
        (role = 'user' AND sender_id IS NOT NULL) OR
        (role = 'assistant' AND sender_id IS NULL)
    );

ALTER TABLE threads
    ADD CONSTRAINT fk_threads_ai_lock_message
        FOREIGN KEY (ai_lock_message_id) REFERENCES messages(id) ON DELETE SET NULL;

-- +goose Down
ALTER TABLE threads
    DROP CONSTRAINT IF EXISTS fk_threads_ai_lock_message,
    DROP COLUMN IF EXISTS ai_lock_message_id,
    DROP COLUMN IF EXISTS ai_locked_at,
    DROP COLUMN IF EXISTS ai_status;

ALTER TABLE messages
    DROP CONSTRAINT IF EXISTS chk_messages_role_sender,
    DROP COLUMN IF EXISTS seq,
    DROP COLUMN IF EXISTS status,
    DROP COLUMN IF EXISTS model,
    ALTER COLUMN sender_id SET NOT NULL,
    DROP COLUMN IF EXISTS role;
