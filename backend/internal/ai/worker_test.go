package ai

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/anudeep22003/multiplayer-ai/internal"
	"github.com/anudeep22003/multiplayer-ai/internal/db"
	"github.com/anudeep22003/multiplayer-ai/internal/postgres"
)

type stubWorkerStore struct {
	claimFn    func(ctx context.Context, threadID, messageID string) (StreamingMessage, bool, error)
	historyFn  func(ctx context.Context, threadID, excludeMessageID string) ([]HistoryMessage, error)
	completeFn func(ctx context.Context, threadID, messageID, content string, lastSeq int32) (CompletedMessage, bool, error)
	failFn     func(ctx context.Context, threadID, messageID string) (bool, error)
}

func (s *stubWorkerStore) ClaimStreamingMessage(ctx context.Context, threadID, messageID string) (StreamingMessage, bool, error) {
	return s.claimFn(ctx, threadID, messageID)
}

func (s *stubWorkerStore) ListMessageHistory(ctx context.Context, threadID, excludeMessageID string) ([]HistoryMessage, error) {
	return s.historyFn(ctx, threadID, excludeMessageID)
}

func (s *stubWorkerStore) CompleteStreamingMessage(ctx context.Context, threadID, messageID, content string, lastSeq int32) (CompletedMessage, bool, error) {
	return s.completeFn(ctx, threadID, messageID, content, lastSeq)
}

func (s *stubWorkerStore) FailStreamingMessage(ctx context.Context, threadID, messageID string) (bool, error) {
	return s.failFn(ctx, threadID, messageID)
}

type scriptProvider struct {
	model  string
	tokens []string
	err    error
}

func (p *scriptProvider) ModelName() string { return p.model }

func (p *scriptProvider) Stream(_ context.Context, _ []HistoryMessage) (<-chan string, <-chan error) {
	tokensCh := make(chan string, len(p.tokens))
	errCh := make(chan error, 1)
	go func() {
		defer close(errCh)
		defer close(tokensCh)
		for _, tok := range p.tokens {
			tokensCh <- tok
		}
		if p.err != nil {
			errCh <- p.err
		}
	}()
	return tokensCh, errCh
}

type blockingProvider struct {
	model string
}

func (p *blockingProvider) ModelName() string { return p.model }

func (p *blockingProvider) Stream(ctx context.Context, _ []HistoryMessage) (<-chan string, <-chan error) {
	tokensCh := make(chan string)
	errCh := make(chan error, 1)
	go func() {
		defer close(errCh)
		defer close(tokensCh)
		<-ctx.Done()
		errCh <- ctx.Err()
	}()
	return tokensCh, errCh
}

type broadcastCall struct {
	threadID string
	payload  []byte
}

type spyBroadcaster struct {
	calls []broadcastCall
}

func (b *spyBroadcaster) BroadcastToThread(_ context.Context, threadID string, payload []byte) error {
	b.calls = append(b.calls, broadcastCall{threadID: threadID, payload: append([]byte(nil), payload...)})
	return nil
}

func eventTypeOf(t *testing.T, payload []byte) string {
	t.Helper()
	var env struct {
		Type string `json:"type"`
	}
	if err := json.Unmarshal(payload, &env); err != nil {
		t.Fatalf("unmarshal event %q: %v", string(payload), err)
	}
	return env.Type
}

func TestWorker_ProcessJob(t *testing.T) {
	t.Parallel()

	t.Run("happy path streams started, chunks, persists complete message, and broadcasts completed", func(t *testing.T) {
		t.Parallel()

		now := time.Now().UTC().Truncate(time.Second)
		model := DefaultModelName
		var persistedContent string
		var persistedSeq int32

		store := &stubWorkerStore{
			claimFn: func(_ context.Context, threadID, messageID string) (StreamingMessage, bool, error) {
				return StreamingMessage{ID: messageID, ThreadID: threadID, Model: &model, CreatedAt: now}, true, nil
			},
			historyFn: func(context.Context, string, string) ([]HistoryMessage, error) {
				return []HistoryMessage{{Role: "user", Content: "hi"}}, nil
			},
			completeFn: func(_ context.Context, threadID, messageID, content string, lastSeq int32) (CompletedMessage, bool, error) {
				persistedContent, persistedSeq = content, lastSeq
				return CompletedMessage{
					ID:        messageID,
					ThreadID:  threadID,
					Role:      "assistant",
					Model:     &model,
					Status:    "complete",
					Seq:       lastSeq,
					Content:   content,
					CreatedAt: now,
				}, true, nil
			},
		}

		spy := &spyBroadcaster{}
		provider := &scriptProvider{model: DefaultModelName, tokens: []string{"Hello", " ", "world!"}}
		worker := NewWorker(store, provider, spy)
		worker.flushInterval = 5 * time.Millisecond

		if err := worker.ProcessJob(context.Background(), Job{ThreadID: "t-1", MessageID: "m-1"}); err != nil {
			t.Fatalf("ProcessJob() error = %v", err)
		}

		if persistedContent != "Hello world!" || persistedSeq < 1 {
			t.Fatalf("persisted = (%q, seq=%d), want (Hello world!, >=1)", persistedContent, persistedSeq)
		}
		if len(spy.calls) < 3 {
			t.Fatalf("expected >= 3 broadcasts (started, chunk+, completed), got %d", len(spy.calls))
		}
		if got := eventTypeOf(t, spy.calls[0].payload); got != EventStreamStarted {
			t.Errorf("first event = %q, want %q", got, EventStreamStarted)
		}

		var assembled strings.Builder
		for i := 1; i < len(spy.calls)-1; i++ {
			if got := eventTypeOf(t, spy.calls[i].payload); got != EventStreamChunk {
				t.Fatalf("middle event %d = %q, want %q", i, got, EventStreamChunk)
			}
			var chunk StreamChunkEvent
			if err := json.Unmarshal(spy.calls[i].payload, &chunk); err != nil {
				t.Fatal(err)
			}
			assembled.WriteString(chunk.Delta)
		}
		if assembled.String() != "Hello world!" {
			t.Errorf("assembled chunks = %q, want %q", assembled.String(), "Hello world!")
		}
		if got := eventTypeOf(t, spy.calls[len(spy.calls)-1].payload); got != EventStreamCompleted {
			t.Errorf("last event = %q, want %q", got, EventStreamCompleted)
		}
	})

	t.Run("ignores stale or already-claimed job without broadcasting", func(t *testing.T) {
		t.Parallel()

		store := &stubWorkerStore{
			claimFn: func(context.Context, string, string) (StreamingMessage, bool, error) {
				return StreamingMessage{}, false, nil
			},
		}
		spy := &spyBroadcaster{}
		worker := NewWorker(store, &scriptProvider{model: DefaultModelName}, spy)

		if err := worker.ProcessJob(context.Background(), Job{ThreadID: "t-1", MessageID: "m-stale"}); err != nil {
			t.Fatalf("ProcessJob() error = %v", err)
		}
		if len(spy.calls) != 0 {
			t.Fatalf("expected 0 broadcasts for unclaimed job, got %d", len(spy.calls))
		}
	})

	t.Run("provider error marks failed and broadcasts ai_stream_failed when owned", func(t *testing.T) {
		t.Parallel()

		model := DefaultModelName
		failCalled := false
		store := &stubWorkerStore{
			claimFn: func(_ context.Context, threadID, messageID string) (StreamingMessage, bool, error) {
				return StreamingMessage{ID: messageID, ThreadID: threadID, Model: &model}, true, nil
			},
			historyFn: func(context.Context, string, string) ([]HistoryMessage, error) {
				return nil, nil
			},
			failFn: func(_ context.Context, threadID, messageID string) (bool, error) {
				failCalled = true
				return true, nil
			},
		}
		spy := &spyBroadcaster{}
		worker := NewWorker(store, &scriptProvider{model: DefaultModelName, err: errors.New("upstream 500")}, spy)
		worker.flushInterval = 5 * time.Millisecond

		if err := worker.ProcessJob(context.Background(), Job{ThreadID: "t-1", MessageID: "m-1"}); err != nil {
			t.Fatalf("ProcessJob() error = %v", err)
		}
		if !failCalled {
			t.Fatal("expected FailStreamingMessage to be called")
		}
		last := spy.calls[len(spy.calls)-1]
		if got := eventTypeOf(t, last.payload); got != EventStreamFailed {
			t.Fatalf("last event = %q, want %q", got, EventStreamFailed)
		}
		if strings.Contains(string(last.payload), "upstream") {
			t.Fatalf("leaked internal error in stream failed payload: %s", string(last.payload))
		}
	})

	t.Run("zombie worker fenced out at commit does not broadcast completed or failed", func(t *testing.T) {
		t.Parallel()

		model := DefaultModelName
		failCalled := false
		store := &stubWorkerStore{
			claimFn: func(_ context.Context, threadID, messageID string) (StreamingMessage, bool, error) {
				return StreamingMessage{ID: messageID, ThreadID: threadID, Model: &model}, true, nil
			},
			historyFn: func(context.Context, string, string) ([]HistoryMessage, error) {
				return nil, nil
			},
			completeFn: func(context.Context, string, string, string, int32) (CompletedMessage, bool, error) {
				return CompletedMessage{}, false, nil
			},
			failFn: func(context.Context, string, string) (bool, error) {
				failCalled = true
				return false, nil
			},
		}
		spy := &spyBroadcaster{}
		worker := NewWorker(store, &scriptProvider{model: DefaultModelName, tokens: []string{"zombie"}}, spy)
		worker.flushInterval = 5 * time.Millisecond

		if err := worker.ProcessJob(context.Background(), Job{ThreadID: "t-1", MessageID: "m-zombie"}); err != nil {
			t.Fatalf("ProcessJob() error = %v", err)
		}
		if failCalled {
			t.Fatal("zombie fence should not call FailStreamingMessage")
		}
		for _, c := range spy.calls {
			typ := eventTypeOf(t, c.payload)
			if typ == EventStreamCompleted || typ == EventStreamFailed {
				t.Fatalf("fenced zombie emitted forbidden terminal event %q", typ)
			}
		}
	})

	t.Run("hung provider exceeding streamTimeout fails cleanly and broadcasts ai_stream_failed", func(t *testing.T) {
		t.Parallel()

		model := "gpt-5-mini"
		failCalled := false
		store := &stubWorkerStore{
			claimFn: func(_ context.Context, threadID, messageID string) (StreamingMessage, bool, error) {
				return StreamingMessage{ID: messageID, ThreadID: threadID, Model: &model}, true, nil
			},
			historyFn: func(context.Context, string, string) ([]HistoryMessage, error) {
				return []HistoryMessage{{Role: "user", Content: "hi"}}, nil
			},
			failFn: func(_ context.Context, threadID, messageID string) (bool, error) {
				failCalled = true
				return true, nil
			},
		}
		spy := &spyBroadcaster{}
		worker := NewWorker(store, &blockingProvider{model: model}, spy).
			WithStreamTimeout(40 * time.Millisecond)
		worker.flushInterval = 5 * time.Millisecond

		if err := worker.ProcessJob(context.Background(), Job{ThreadID: "t-1", MessageID: "m-timeout"}); err != nil {
			t.Fatalf("ProcessJob() error = %v", err)
		}
		if !failCalled {
			t.Fatal("expected FailStreamingMessage to be called after stream timeout")
		}
		last := spy.calls[len(spy.calls)-1]
		if got := eventTypeOf(t, last.payload); got != EventStreamFailed {
			t.Fatalf("last event = %q, want %q", got, EventStreamFailed)
		}
	})
}

func TestWorkerPostgresIntegration(t *testing.T) {
	dsn := os.Getenv("TEST_DATABASE_URL")
	if dsn == "" {
		t.Skip("TEST_DATABASE_URL not set")
	}

	pool, err := postgres.NewPool(t.Context(), internal.DBConfig{
		DatabaseURL:      dsn,
		DBMaxConns:       2,
		DBConnectTimeout: 5 * time.Second,
	})
	if err != nil {
		t.Fatal(err)
	}
	defer pool.Close()

	queries := db.New(pool)
	suffix := time.Now().UnixNano()
	user, err := queries.UpsertUser(t.Context(), fmt.Sprintf("worker_alice_%d", suffix))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		_, _ = pool.Exec(context.Background(), "DELETE FROM users WHERE id = $1", user.ID)
	})

	thread, err := queries.CreateThread(t.Context(), db.CreateThreadParams{
		Title:       "Worker Integration",
		InviteToken: fmt.Sprintf("tok_%d", suffix),
		CreatedBy:   user.ID,
	})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		_, _ = pool.Exec(context.Background(), "DELETE FROM threads WHERE id = $1", thread.ID)
	})

	if _, err := queries.CreateMessage(t.Context(), db.CreateMessageParams{
		ThreadID: thread.ID,
		SenderID: &user.ID,
		Content:  "summarize our plan",
	}); err != nil {
		t.Fatal(err)
	}

	model := DefaultModelName
	if _, err := queries.AcquireThreadAILock(t.Context(), db.AcquireThreadAILockParams{
		ID:                thread.ID,
		StaleAfterSeconds: 300,
	}); err != nil {
		t.Fatal(err)
	}
	pending, err := queries.CreatePendingAssistantMessage(t.Context(), db.CreatePendingAssistantMessageParams{
		ThreadID: thread.ID,
		Model:    &model,
	})
	if err != nil {
		t.Fatal(err)
	}
	if err := queries.SetThreadAILockMessage(t.Context(), db.SetThreadAILockMessageParams{
		ID:              thread.ID,
		AiLockMessageID: &pending.ID,
	}); err != nil {
		t.Fatal(err)
	}

	spy := &spyBroadcaster{}
	worker := NewWorker(NewPostgresStore(pool, queries), NewMockProvider(time.Millisecond), spy)
	worker.flushInterval = 5 * time.Millisecond

	if err := worker.ProcessJob(t.Context(), Job{ThreadID: thread.ID, MessageID: pending.ID}); err != nil {
		t.Fatalf("ProcessJob() error = %v", err)
	}

	var status, content string
	if err := pool.QueryRow(t.Context(), "SELECT status, content FROM messages WHERE id = $1", pending.ID).Scan(&status, &content); err != nil {
		t.Fatal(err)
	}
	if status != "complete" || !strings.Contains(content, "summarize our plan") {
		t.Fatalf("persisted message = (%q, %q)", status, content)
	}

	var aiStatus string
	var lockMsgID *string
	if err := pool.QueryRow(t.Context(), "SELECT ai_status, ai_lock_message_id FROM threads WHERE id = $1", thread.ID).Scan(&aiStatus, &lockMsgID); err != nil {
		t.Fatal(err)
	}
	if aiStatus != "idle" || lockMsgID != nil {
		t.Fatalf("thread lock after completion = (%q, %v), want (idle, nil)", aiStatus, lockMsgID)
	}
}
