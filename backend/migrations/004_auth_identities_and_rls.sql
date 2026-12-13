-- +goose Up
ALTER TABLE users
    DROP CONSTRAINT IF EXISTS users_username_key;

CREATE TABLE IF NOT EXISTS user_identities (
    provider   TEXT NOT NULL,
    subject    TEXT NOT NULL,
    user_id    UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    metadata   JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (provider, subject)
);

CREATE INDEX IF NOT EXISTS idx_user_identities_user_id
    ON user_identities (user_id);

-- Lock down Supabase PostgREST (anon/authenticated roles) with deny-all RLS.
-- Backend Go services connect as the table-owning DB role (bypasses RLS) and enforce authorization in Go.
ALTER TABLE users ENABLE ROW LEVEL SECURITY;
ALTER TABLE user_identities ENABLE ROW LEVEL SECURITY;
ALTER TABLE threads ENABLE ROW LEVEL SECURITY;
ALTER TABLE thread_participants ENABLE ROW LEVEL SECURITY;
ALTER TABLE messages ENABLE ROW LEVEL SECURITY;

-- +goose Down
ALTER TABLE messages DISABLE ROW LEVEL SECURITY;
ALTER TABLE thread_participants DISABLE ROW LEVEL SECURITY;
ALTER TABLE threads DISABLE ROW LEVEL SECURITY;
ALTER TABLE user_identities DISABLE ROW LEVEL SECURITY;
ALTER TABLE users DISABLE ROW LEVEL SECURITY;

DROP TABLE IF EXISTS user_identities;

ALTER TABLE users
    ADD CONSTRAINT users_username_key UNIQUE (username);
