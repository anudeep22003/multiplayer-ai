package threads

import (
	"context"
	"encoding/json"
	"errors"
	"strings"
	"testing"
	"time"

	"github.com/anudeep22003/multiplayer-ai/internal/ai"
	"github.com/anudeep22003/multiplayer-ai/internal/db"
	"github.com/anudeep22003/multiplayer-ai/internal/ws"
)

func strPtr(s string) *string { return &s }

type spyBroadcaster struct {
	calls []struct {
		threadID string
		payload  []byte
	}
	err error
}

func (b *spyBroadcaster) BroadcastToThread(_ context.Context, threadID string, payload []byte) error {
	b.calls = append(b.calls, struct {
		threadID string
		payload  []byte
	}{threadID: threadID, payload: append([]byte(nil), payload...)})
	return b.err
}

type stubStore struct {
	createThreadFn      func(ctx context.Context, title, inviteToken, userID string) (db.Thread, error)
	listUserThreadsFn   func(ctx context.Context, userID string) ([]db.Thread, error)
	joinThreadByTokenFn func(ctx context.Context, inviteToken, userID string) (db.Thread, error)
	isParticipantFn     func(ctx context.Context, threadID, userID string) (bool, error)
	updateThreadTitleFn func(ctx context.Context, threadID, title string) (db.Thread, error)
	listMessagesFn      func(ctx context.Context, threadID string) ([]Message, error)
	createMessageFn     func(ctx context.Context, threadID, senderID, content string) (Message, error)
	acquireAILockFn     func(ctx context.Context, threadID, model string, staleAfter time.Duration) (Message, error)
	releaseAILockFn     func(ctx context.Context, threadID, messageID string) error
}

func (s *stubStore) CreateThreadWithParticipant(ctx context.Context, title, inviteToken, userID string) (db.Thread, error) {
	return s.createThreadFn(ctx, title, inviteToken, userID)
}

func (s *stubStore) ListUserThreads(ctx context.Context, userID string) ([]db.Thread, error) {
	return s.listUserThreadsFn(ctx, userID)
}

func (s *stubStore) JoinThreadByToken(ctx context.Context, inviteToken, userID string) (db.Thread, error) {
	return s.joinThreadByTokenFn(ctx, inviteToken, userID)
}

func (s *stubStore) IsParticipant(ctx context.Context, threadID, userID string) (bool, error) {
	return s.isParticipantFn(ctx, threadID, userID)
}

func (s *stubStore) UpdateThreadTitle(ctx context.Context, threadID, title string) (db.Thread, error) {
	return s.updateThreadTitleFn(ctx, threadID, title)
}

func (s *stubStore) ListMessages(ctx context.Context, threadID string) ([]Message, error) {
	return s.listMessagesFn(ctx, threadID)
}

func (s *stubStore) CreateMessageAndTouchThread(ctx context.Context, threadID, senderID, content string) (Message, error) {
	return s.createMessageFn(ctx, threadID, senderID, content)
}

func (s *stubStore) AcquireAILockAndCreateMessage(ctx context.Context, threadID, model string, staleAfter time.Duration) (Message, error) {
	return s.acquireAILockFn(ctx, threadID, model, staleAfter)
}

func (s *stubStore) ReleaseAILockOnFailure(ctx context.Context, threadID, messageID string) error {
	return s.releaseAILockFn(ctx, threadID, messageID)
}

type spyEnqueuer struct {
	jobs []ai.Job
	err  error
}

func (e *spyEnqueuer) Enqueue(_ context.Context, job ai.Job) error {
	e.jobs = append(e.jobs, job)
	return e.err
}

func TestServiceCreateThread(t *testing.T) {
	t.Run("defaults blank title and generates URL-safe invite token", func(t *testing.T) {
		var gotTitle, gotToken, gotUser string
		now := time.Now().UTC()
		store := &stubStore{
			createThreadFn: func(_ context.Context, title, inviteToken, userID string) (db.Thread, error) {
				gotTitle, gotToken, gotUser = title, inviteToken, userID
				return db.Thread{
					ID:          "thread-1",
					Title:       title,
					InviteToken: inviteToken,
					CreatedBy:   userID,
					CreatedAt:   now,
					UpdatedAt:   now,
				}, nil
			},
		}

		svc := NewService(store, ws.NewNoopBroadcaster(), ai.NewNoopEnqueuer())
		thread, err := svc.CreateThread(context.Background(), "user-1", "   ")
		if err != nil {
			t.Fatalf("CreateThread() error = %v", err)
		}
		if gotTitle != defaultThreadTitle || thread.Title != defaultThreadTitle {
			t.Fatalf("title = %q, want %q", gotTitle, defaultThreadTitle)
		}
		if gotUser != "user-1" {
			t.Fatalf("userID = %q, want %q", gotUser, "user-1")
		}
		if len(gotToken) != 22 || strings.ContainsAny(gotToken, "+/=") {
			t.Fatalf("inviteToken = %q, want 22-char base64url token", gotToken)
		}
	})

	t.Run("trims provided title", func(t *testing.T) {
		var gotTitle string
		store := &stubStore{
			createThreadFn: func(_ context.Context, title, inviteToken, userID string) (db.Thread, error) {
				gotTitle = title
				return db.Thread{ID: "thread-2", Title: title, InviteToken: inviteToken, CreatedBy: userID}, nil
			},
		}

		svc := NewService(store, ws.NewNoopBroadcaster(), ai.NewNoopEnqueuer())
		if _, err := svc.CreateThread(context.Background(), "user-1", "  Design Chat  "); err != nil {
			t.Fatalf("CreateThread() error = %v", err)
		}
		if gotTitle != "Design Chat" {
			t.Fatalf("title = %q, want %q", gotTitle, "Design Chat")
		}
	})

	t.Run("propagates store error", func(t *testing.T) {
		wantErr := errors.New("db down")
		store := &stubStore{
			createThreadFn: func(context.Context, string, string, string) (db.Thread, error) {
				return db.Thread{}, wantErr
			},
		}

		svc := NewService(store, ws.NewNoopBroadcaster(), ai.NewNoopEnqueuer())
		if _, err := svc.CreateThread(context.Background(), "user-1", "Chat"); !errors.Is(err, wantErr) {
			t.Fatalf("error = %v, want %v", err, wantErr)
		}
	})
}

func TestServiceListThreads(t *testing.T) {
	want := []db.Thread{{ID: "t-1", Title: "Alpha"}}
	store := &stubStore{
		listUserThreadsFn: func(_ context.Context, userID string) ([]db.Thread, error) {
			if userID != "user-1" {
				t.Fatalf("userID = %q, want %q", userID, "user-1")
			}
			return want, nil
		},
	}

	svc := NewService(store, ws.NewNoopBroadcaster(), ai.NewNoopEnqueuer())
	got, err := svc.ListThreads(context.Background(), "user-1")
	if err != nil {
		t.Fatalf("ListThreads() error = %v", err)
	}
	if len(got) != 1 || got[0].ID != "t-1" {
		t.Fatalf("got = %+v, want %+v", got, want)
	}
}

func TestServiceJoinThread(t *testing.T) {
	t.Run("rejects blank invite token", func(t *testing.T) {
		svc := NewService(&stubStore{}, ws.NewNoopBroadcaster(), ai.NewNoopEnqueuer())
		if _, err := svc.JoinThread(context.Background(), "user-1", "   "); !errors.Is(err, ErrInvalidInput) {
			t.Fatalf("error = %v, want %v", err, ErrInvalidInput)
		}
	})

	t.Run("trims token and delegates to store", func(t *testing.T) {
		var gotToken, gotUser string
		store := &stubStore{
			joinThreadByTokenFn: func(_ context.Context, token, userID string) (db.Thread, error) {
				gotToken, gotUser = token, userID
				return db.Thread{ID: "t-1", InviteToken: token}, nil
			},
		}
		svc := NewService(store, ws.NewNoopBroadcaster(), ai.NewNoopEnqueuer())
		thread, err := svc.JoinThread(context.Background(), "user-2", "  tok-abc  ")
		if err != nil {
			t.Fatalf("JoinThread() error = %v", err)
		}
		if gotToken != "tok-abc" || gotUser != "user-2" || thread.ID != "t-1" {
			t.Fatalf("got (%q, %q, %+v)", gotToken, gotUser, thread)
		}
	})

	t.Run("propagates ErrNotFound", func(t *testing.T) {
		store := &stubStore{
			joinThreadByTokenFn: func(context.Context, string, string) (db.Thread, error) {
				return db.Thread{}, ErrNotFound
			},
		}
		svc := NewService(store, ws.NewNoopBroadcaster(), ai.NewNoopEnqueuer())
		if _, err := svc.JoinThread(context.Background(), "user-2", "missing"); !errors.Is(err, ErrNotFound) {
			t.Fatalf("error = %v, want %v", err, ErrNotFound)
		}
	})
}

func TestServiceListMessages(t *testing.T) {
	t.Run("returns ErrForbidden for non-participant", func(t *testing.T) {
		store := &stubStore{
			isParticipantFn: func(context.Context, string, string) (bool, error) {
				return false, nil
			},
		}
		svc := NewService(store, ws.NewNoopBroadcaster(), ai.NewNoopEnqueuer())
		if _, err := svc.ListMessages(context.Background(), "t-1", "outsider"); !errors.Is(err, ErrForbidden) {
			t.Fatalf("error = %v, want %v", err, ErrForbidden)
		}
	})

	t.Run("returns messages for participant", func(t *testing.T) {
		want := []Message{{ID: "m-1", ThreadID: "t-1", Role: RoleUser, SenderID: strPtr("u-1"), SenderUsername: strPtr("alice"), Status: MessageStatusComplete, Content: "hi"}}
		store := &stubStore{
			isParticipantFn: func(context.Context, string, string) (bool, error) {
				return true, nil
			},
			listMessagesFn: func(_ context.Context, threadID string) ([]Message, error) {
				if threadID != "t-1" {
					t.Fatalf("threadID = %q, want %q", threadID, "t-1")
				}
				return want, nil
			},
		}
		svc := NewService(store, ws.NewNoopBroadcaster(), ai.NewNoopEnqueuer())
		got, err := svc.ListMessages(context.Background(), "t-1", "u-1")
		if err != nil {
			t.Fatalf("ListMessages() error = %v", err)
		}
		if len(got) != 1 || got[0].ID != "m-1" || got[0].SenderUsername == nil || *got[0].SenderUsername != "alice" {
			t.Fatalf("got = %+v, want %+v", got, want)
		}
	})
}

func TestServiceCreateMessage(t *testing.T) {
	t.Run("returns ErrForbidden for non-participant", func(t *testing.T) {
		spy := &spyBroadcaster{}
		store := &stubStore{
			isParticipantFn: func(context.Context, string, string) (bool, error) {
				return false, nil
			},
		}
		svc := NewService(store, spy, ai.NewNoopEnqueuer())
		if _, err := svc.CreateMessage(context.Background(), "t-1", "outsider", "hello"); !errors.Is(err, ErrForbidden) {
			t.Fatalf("error = %v, want %v", err, ErrForbidden)
		}
		if len(spy.calls) != 0 {
			t.Fatalf("expected no broadcast on forbidden")
		}
	})

	t.Run("returns ErrInvalidInput for blank content", func(t *testing.T) {
		spy := &spyBroadcaster{}
		store := &stubStore{
			isParticipantFn: func(context.Context, string, string) (bool, error) {
				return true, nil
			},
		}
		svc := NewService(store, spy, ai.NewNoopEnqueuer())
		if _, err := svc.CreateMessage(context.Background(), "t-1", "u-1", "   "); !errors.Is(err, ErrInvalidInput) {
			t.Fatalf("error = %v, want %v", err, ErrInvalidInput)
		}
		if len(spy.calls) != 0 {
			t.Fatalf("expected no broadcast on invalid input")
		}
	})

	t.Run("persists trimmed message and broadcasts user_message_created frame", func(t *testing.T) {
		now := time.Now().UTC().Truncate(time.Second)
		spy := &spyBroadcaster{}
		var gotContent string
		store := &stubStore{
			isParticipantFn: func(context.Context, string, string) (bool, error) {
				return true, nil
			},
			createMessageFn: func(_ context.Context, threadID, senderID, content string) (Message, error) {
				gotContent = content
				return Message{
					ID:             "m-1",
					ThreadID:       threadID,
					Role:           RoleUser,
					SenderID:       strPtr(senderID),
					SenderUsername: strPtr("alice"),
					Status:         MessageStatusComplete,
					Content:        content,
					CreatedAt:      now,
				}, nil
			},
		}

		svc := NewService(store, spy, ai.NewNoopEnqueuer())
		msg, err := svc.CreateMessage(context.Background(), "t-1", "u-1", "  hello world  ")
		if err != nil {
			t.Fatalf("CreateMessage() error = %v", err)
		}
		if gotContent != "hello world" || msg.Content != "hello world" || msg.SenderUsername == nil || *msg.SenderUsername != "alice" {
			t.Fatalf("unexpected message: %+v", msg)
		}
		if len(spy.calls) != 1 || spy.calls[0].threadID != "t-1" {
			t.Fatalf("unexpected broadcast calls: %+v", spy.calls)
		}

		var frame struct {
			Type     string  `json:"type"`
			ThreadID string  `json:"threadId"`
			Message  Message `json:"message"`
		}
		if err := json.Unmarshal(spy.calls[0].payload, &frame); err != nil {
			t.Fatalf("unmarshal broadcast payload: %v", err)
		}
		if frame.Type != "user_message_created" || frame.ThreadID != "t-1" || frame.Message.ID != "m-1" || frame.Message.SenderUsername == nil || *frame.Message.SenderUsername != "alice" {
			t.Fatalf("unexpected broadcast frame: %+v", frame)
		}
	})

	t.Run("broadcast error does not fail CreateMessage", func(t *testing.T) {
		spy := &spyBroadcaster{err: errors.New("apigw timeout")}
		store := &stubStore{
			isParticipantFn: func(context.Context, string, string) (bool, error) {
				return true, nil
			},
			createMessageFn: func(_ context.Context, threadID, senderID, content string) (Message, error) {
				return Message{ID: "m-2", ThreadID: threadID, Role: RoleUser, SenderID: strPtr(senderID), Status: MessageStatusComplete, Content: content}, nil
			},
		}

		svc := NewService(store, spy, ai.NewNoopEnqueuer())
		msg, err := svc.CreateMessage(context.Background(), "t-1", "u-1", "still succeeds")
		if err != nil {
			t.Fatalf("CreateMessage() error = %v, want nil", err)
		}
		if msg.ID != "m-2" || len(spy.calls) != 1 {
			t.Fatalf("unexpected result: msg=%+v calls=%d", msg, len(spy.calls))
		}
	})
}

func TestServiceTriggerAI(t *testing.T) {
	t.Run("returns ErrForbidden for non-participant", func(t *testing.T) {
		enq := &spyEnqueuer{}
		store := &stubStore{
			isParticipantFn: func(context.Context, string, string) (bool, error) {
				return false, nil
			},
		}
		svc := NewService(store, ws.NewNoopBroadcaster(), enq)
		if _, err := svc.TriggerAI(context.Background(), "t-1", "outsider"); !errors.Is(err, ErrForbidden) {
			t.Fatalf("error = %v, want %v", err, ErrForbidden)
		}
		if len(enq.jobs) != 0 {
			t.Fatalf("expected no enqueued jobs on forbidden")
		}
	})

	t.Run("returns ErrAIBusy when lock is already held", func(t *testing.T) {
		enq := &spyEnqueuer{}
		store := &stubStore{
			isParticipantFn: func(context.Context, string, string) (bool, error) {
				return true, nil
			},
			acquireAILockFn: func(context.Context, string, string, time.Duration) (Message, error) {
				return Message{}, ErrAIBusy
			},
		}
		svc := NewService(store, ws.NewNoopBroadcaster(), enq)
		if _, err := svc.TriggerAI(context.Background(), "t-1", "u-1"); !errors.Is(err, ErrAIBusy) {
			t.Fatalf("error = %v, want %v", err, ErrAIBusy)
		}
		if len(enq.jobs) != 0 {
			t.Fatalf("expected no enqueued jobs when busy")
		}
	})

	t.Run("returns ErrAINeedsUserMessage without enqueueing when store rejects turn", func(t *testing.T) {
		enq := &spyEnqueuer{}
		store := &stubStore{
			isParticipantFn: func(context.Context, string, string) (bool, error) {
				return true, nil
			},
			acquireAILockFn: func(context.Context, string, string, time.Duration) (Message, error) {
				return Message{}, ErrAINeedsUserMessage
			},
		}
		svc := NewService(store, ws.NewNoopBroadcaster(), enq)
		if _, err := svc.TriggerAI(context.Background(), "t-1", "u-1"); !errors.Is(err, ErrAINeedsUserMessage) {
			t.Fatalf("error = %v, want %v", err, ErrAINeedsUserMessage)
		}
		if len(enq.jobs) != 0 {
			t.Fatalf("expected no enqueued jobs when user prompt is missing")
		}
	})

	t.Run("acquires lock, creates pending message, and enqueues job", func(t *testing.T) {
		enq := &spyEnqueuer{}
		var gotModel string
		var gotTTL time.Duration
		store := &stubStore{
			isParticipantFn: func(context.Context, string, string) (bool, error) {
				return true, nil
			},
			acquireAILockFn: func(_ context.Context, threadID, model string, staleAfter time.Duration) (Message, error) {
				gotModel, gotTTL = model, staleAfter
				return Message{
					ID:       "m-ai-1",
					ThreadID: threadID,
					Role:     RoleAssistant,
					Model:    strPtr(model),
					Status:   MessageStatusStreaming,
				}, nil
			},
		}

		svc := NewService(store, ws.NewNoopBroadcaster(), enq)
		msg, err := svc.TriggerAI(context.Background(), "t-1", "u-1")
		if err != nil {
			t.Fatalf("TriggerAI() error = %v", err)
		}
		if gotModel != ai.DefaultModelName || gotTTL != staleAILockTTL {
			t.Fatalf("acquire called with (%q, %v)", gotModel, gotTTL)
		}
		if msg.ID != "m-ai-1" || msg.Status != MessageStatusStreaming {
			t.Fatalf("unexpected msg: %+v", msg)
		}
		if len(enq.jobs) != 1 || enq.jobs[0] != (ai.Job{ThreadID: "t-1", MessageID: "m-ai-1"}) {
			t.Fatalf("enqueued jobs = %+v", enq.jobs)
		}
	})

	t.Run("releases lock with non-canceled cleanup context when enqueue fails", func(t *testing.T) {
		wantErr := errors.New("sqs down")
		enq := &spyEnqueuer{err: wantErr}
		var releasedThread, releasedMsg string
		var cleanupCtxAlive bool
		store := &stubStore{
			isParticipantFn: func(context.Context, string, string) (bool, error) {
				return true, nil
			},
			acquireAILockFn: func(_ context.Context, threadID, model string, _ time.Duration) (Message, error) {
				return Message{ID: "m-ai-2", ThreadID: threadID, Role: RoleAssistant, Status: MessageStatusStreaming}, nil
			},
			releaseAILockFn: func(ctx context.Context, threadID, messageID string) error {
				releasedThread, releasedMsg = threadID, messageID
				cleanupCtxAlive = ctx.Err() == nil
				return nil
			},
		}

		ctx, cancel := context.WithCancel(context.Background())
		cancel()

		svc := NewService(store, ws.NewNoopBroadcaster(), enq)
		_, err := svc.TriggerAI(ctx, "t-1", "u-1")
		if !errors.Is(err, wantErr) {
			t.Fatalf("err = %v, want %v", err, wantErr)
		}
		if releasedThread != "t-1" || releasedMsg != "m-ai-2" {
			t.Fatalf("released (%q, %q), want (t-1, m-ai-2)", releasedThread, releasedMsg)
		}
		if !cleanupCtxAlive {
			t.Fatal("expected cleanup context to remain uncanceled after caller canceled")
		}
	})

	t.Run("records configured AI model on pending assistant message", func(t *testing.T) {
		var recordedModel string
		store := &stubStore{
			isParticipantFn: func(context.Context, string, string) (bool, error) {
				return true, nil
			},
			acquireAILockFn: func(_ context.Context, threadID, model string, _ time.Duration) (Message, error) {
				recordedModel = model
				return Message{ID: "m-ai-3", ThreadID: threadID, Role: RoleAssistant, Model: &model, Status: MessageStatusStreaming}, nil
			},
		}

		svc := NewService(store, ws.NewNoopBroadcaster(), &spyEnqueuer{}).WithAIModel("gpt-5-mini")
		msg, err := svc.TriggerAI(context.Background(), "t-1", "u-1")
		if err != nil {
			t.Fatalf("TriggerAI() unexpected error: %v", err)
		}
		if recordedModel != "gpt-5-mini" || msg.Model == nil || *msg.Model != "gpt-5-mini" {
			t.Fatalf("recordedModel = %q, msg.Model = %v, want gpt-5-mini", recordedModel, msg.Model)
		}
	})
}

type stubTicketSigner struct {
	mintFn func(userID, threadID string) (ws.IssuedTicket, error)
}

func (s *stubTicketSigner) Mint(userID, threadID string) (ws.IssuedTicket, error) {
	return s.mintFn(userID, threadID)
}

func TestServiceIssueWSTicket(t *testing.T) {
	now := time.Date(2026, 12, 7, 18, 0, 0, 0, time.UTC)

	t.Run("returns ErrWSTicketsUnavailable when signer is nil", func(t *testing.T) {
		svc := NewService(&stubStore{}, ws.NewNoopBroadcaster(), &spyEnqueuer{})
		if _, err := svc.IssueWSTicket(context.Background(), "t-1", "u-1"); !errors.Is(err, ErrWSTicketsUnavailable) {
			t.Fatalf("IssueWSTicket() err = %v, want ErrWSTicketsUnavailable", err)
		}
	})

	t.Run("returns ErrForbidden when caller is not a thread participant", func(t *testing.T) {
		mintCalled := false
		store := &stubStore{
			isParticipantFn: func(context.Context, string, string) (bool, error) {
				return false, nil
			},
		}
		signer := &stubTicketSigner{
			mintFn: func(string, string) (ws.IssuedTicket, error) {
				mintCalled = true
				return ws.IssuedTicket{}, nil
			},
		}

		svc := NewService(store, ws.NewNoopBroadcaster(), &spyEnqueuer{}).WithTicketSigner(signer)
		if _, err := svc.IssueWSTicket(context.Background(), "t-1", "outsider"); !errors.Is(err, ErrForbidden) {
			t.Fatalf("IssueWSTicket() err = %v, want ErrForbidden", err)
		}
		if mintCalled {
			t.Fatal("Mint should not be called for non-participant")
		}
	})

	t.Run("propagates participant lookup and signer errors", func(t *testing.T) {
		wantErr := errors.New("db down")
		store := &stubStore{
			isParticipantFn: func(context.Context, string, string) (bool, error) {
				return false, wantErr
			},
		}
		svc := NewService(store, ws.NewNoopBroadcaster(), &spyEnqueuer{}).WithTicketSigner(&stubTicketSigner{})
		if _, err := svc.IssueWSTicket(context.Background(), "t-1", "u-1"); !errors.Is(err, wantErr) {
			t.Fatalf("IssueWSTicket() err = %v, want %v", err, wantErr)
		}

		signErr := errors.New("bad uuid")
		store.isParticipantFn = func(context.Context, string, string) (bool, error) { return true, nil }
		svc = NewService(store, ws.NewNoopBroadcaster(), &spyEnqueuer{}).WithTicketSigner(&stubTicketSigner{
			mintFn: func(string, string) (ws.IssuedTicket, error) {
				return ws.IssuedTicket{}, signErr
			},
		})
		if _, err := svc.IssueWSTicket(context.Background(), "t-1", "u-1"); !errors.Is(err, signErr) {
			t.Fatalf("IssueWSTicket() signer err = %v, want %v", err, signErr)
		}
	})

	t.Run("mints ticket for verified thread participant", func(t *testing.T) {
		var gotUser, gotThread string
		want := ws.IssuedTicket{Token: "v1.payload.sig", ExpiresAt: now.Add(30 * time.Second)}
		store := &stubStore{
			isParticipantFn: func(context.Context, string, string) (bool, error) {
				return true, nil
			},
		}
		signer := &stubTicketSigner{
			mintFn: func(userID, threadID string) (ws.IssuedTicket, error) {
				gotUser, gotThread = userID, threadID
				return want, nil
			},
		}

		svc := NewService(store, ws.NewNoopBroadcaster(), &spyEnqueuer{}).WithTicketSigner(signer)
		got, err := svc.IssueWSTicket(context.Background(), "t-1", "u-1")
		if err != nil {
			t.Fatalf("IssueWSTicket() error = %v", err)
		}
		if gotUser != "u-1" || gotThread != "t-1" {
			t.Fatalf("Mint called with (%q, %q), want (u-1, t-1)", gotUser, gotThread)
		}
		if got.Token != want.Token || !got.ExpiresAt.Equal(want.ExpiresAt) {
			t.Fatalf("IssueWSTicket() = %+v, want %+v", got, want)
		}
	})
}

func TestServiceRenameThread(t *testing.T) {
	now := time.Now().UTC().Truncate(time.Second)

	t.Run("trims title, updates thread, and broadcasts thread_updated", func(t *testing.T) {
		var gotThreadID, gotTitle string
		broadcaster := &spyBroadcaster{}
		store := &stubStore{
			isParticipantFn: func(context.Context, string, string) (bool, error) {
				return true, nil
			},
			updateThreadTitleFn: func(_ context.Context, threadID, title string) (db.Thread, error) {
				gotThreadID, gotTitle = threadID, title
				return db.Thread{
					ID:          threadID,
					Title:       title,
					InviteToken: "tok-1",
					CreatedBy:   "owner-1",
					AiStatus:    AIStatusIdle,
					CreatedAt:   now.Add(-time.Hour),
					UpdatedAt:   now,
				}, nil
			},
		}

		svc := NewService(store, broadcaster, ai.NewNoopEnqueuer())
		updated, err := svc.RenameThread(context.Background(), "thread-1", "participant-2", "  Renamed Chat  ")
		if err != nil {
			t.Fatalf("RenameThread() error = %v", err)
		}
		if gotThreadID != "thread-1" || gotTitle != "Renamed Chat" || updated.Title != "Renamed Chat" {
			t.Fatalf("got (%q, %q, %q), want (thread-1, Renamed Chat, Renamed Chat)", gotThreadID, gotTitle, updated.Title)
		}
		if len(broadcaster.calls) != 1 {
			t.Fatalf("broadcast calls = %d, want 1", len(broadcaster.calls))
		}
		if broadcaster.calls[0].threadID != "thread-1" {
			t.Fatalf("broadcast threadID = %q, want thread-1", broadcaster.calls[0].threadID)
		}
		var evt threadUpdatedEvent
		if err := json.Unmarshal(broadcaster.calls[0].payload, &evt); err != nil {
			t.Fatalf("unmarshal broadcast payload: %v", err)
		}
		if evt.Type != eventTypeThreadUpdated || evt.ThreadID != "thread-1" || evt.Title != "Renamed Chat" {
			t.Fatalf("broadcast event = %+v, want thread_updated for thread-1/Renamed Chat", evt)
		}
	})

	t.Run("rejects non-participant with ErrForbidden", func(t *testing.T) {
		updateCalled := false
		store := &stubStore{
			isParticipantFn: func(context.Context, string, string) (bool, error) {
				return false, nil
			},
			updateThreadTitleFn: func(context.Context, string, string) (db.Thread, error) {
				updateCalled = true
				return db.Thread{}, nil
			},
		}

		svc := NewService(store, &spyBroadcaster{}, ai.NewNoopEnqueuer())
		if _, err := svc.RenameThread(context.Background(), "thread-1", "stranger", "New Title"); !errors.Is(err, ErrForbidden) {
			t.Fatalf("RenameThread() error = %v, want ErrForbidden", err)
		}
		if updateCalled {
			t.Fatal("UpdateThreadTitle should not be called for non-participant")
		}
	})

	t.Run("rejects empty and over-limit titles with ErrInvalidInput", func(t *testing.T) {
		store := &stubStore{
			isParticipantFn: func(context.Context, string, string) (bool, error) {
				return true, nil
			},
		}
		svc := NewService(store, &spyBroadcaster{}, ai.NewNoopEnqueuer())

		cases := []string{
			"",
			"   \t\n  ",
			strings.Repeat("a", MaxThreadTitleLength+1),
			strings.Repeat("é", MaxThreadTitleLength+1),
		}
		for _, title := range cases {
			if _, err := svc.RenameThread(context.Background(), "thread-1", "user-1", title); !errors.Is(err, ErrInvalidInput) {
				t.Fatalf("RenameThread(%q) error = %v, want ErrInvalidInput", title, err)
			}
		}
	})

	t.Run("accepts exact max UTF-8 rune length and tolerates broadcast failure", func(t *testing.T) {
		exactMax := strings.Repeat("é", MaxThreadTitleLength)
		broadcaster := &spyBroadcaster{err: errors.New("ws unavailable")}
		store := &stubStore{
			isParticipantFn: func(context.Context, string, string) (bool, error) {
				return true, nil
			},
			updateThreadTitleFn: func(_ context.Context, threadID, title string) (db.Thread, error) {
				return db.Thread{ID: threadID, Title: title}, nil
			},
		}

		svc := NewService(store, broadcaster, ai.NewNoopEnqueuer())
		got, err := svc.RenameThread(context.Background(), "thread-1", "user-1", exactMax)
		if err != nil {
			t.Fatalf("RenameThread() error = %v, want nil", err)
		}
		if got.Title != exactMax {
			t.Fatalf("title len = %d, want %d", len(got.Title), len(exactMax))
		}
		if len(broadcaster.calls) != 1 {
			t.Fatalf("broadcast calls = %d, want 1", len(broadcaster.calls))
		}
	})
}
