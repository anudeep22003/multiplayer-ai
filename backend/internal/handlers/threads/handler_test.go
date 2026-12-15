package threads

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/anudeep22003/multiplayer-ai/internal"
	"github.com/anudeep22003/multiplayer-ai/internal/ai"
	"github.com/anudeep22003/multiplayer-ai/internal/db"
	"github.com/anudeep22003/multiplayer-ai/internal/handlers"
	"github.com/anudeep22003/multiplayer-ai/internal/postgres"
	threadssvc "github.com/anudeep22003/multiplayer-ai/internal/threads"
	"github.com/anudeep22003/multiplayer-ai/internal/ws"
)

func strPtr(s string) *string { return &s }

type stubService struct {
	createThreadFn  func(ctx context.Context, userID, title string) (db.Thread, error)
	listThreadsFn   func(ctx context.Context, userID string) ([]db.Thread, error)
	joinThreadFn    func(ctx context.Context, userID, inviteToken string) (db.Thread, error)
	renameThreadFn  func(ctx context.Context, threadID, userID, title string) (db.Thread, error)
	listMessagesFn  func(ctx context.Context, threadID, userID string) ([]threadssvc.Message, error)
	createMessageFn func(ctx context.Context, threadID, userID, content string) (threadssvc.Message, error)
	triggerAIFn     func(ctx context.Context, threadID, userID string) (threadssvc.Message, error)
	issueWSTicketFn func(ctx context.Context, threadID, userID string) (ws.IssuedTicket, error)
}

func (s *stubService) CreateThread(ctx context.Context, userID, title string) (db.Thread, error) {
	return s.createThreadFn(ctx, userID, title)
}

func (s *stubService) ListThreads(ctx context.Context, userID string) ([]db.Thread, error) {
	return s.listThreadsFn(ctx, userID)
}

func (s *stubService) JoinThread(ctx context.Context, userID, inviteToken string) (db.Thread, error) {
	return s.joinThreadFn(ctx, userID, inviteToken)
}

func (s *stubService) RenameThread(ctx context.Context, threadID, userID, title string) (db.Thread, error) {
	return s.renameThreadFn(ctx, threadID, userID, title)
}

func (s *stubService) ListMessages(ctx context.Context, threadID, userID string) ([]threadssvc.Message, error) {
	return s.listMessagesFn(ctx, threadID, userID)
}

func (s *stubService) CreateMessage(ctx context.Context, threadID, userID, content string) (threadssvc.Message, error) {
	return s.createMessageFn(ctx, threadID, userID, content)
}

func (s *stubService) TriggerAI(ctx context.Context, threadID, userID string) (threadssvc.Message, error) {
	return s.triggerAIFn(ctx, threadID, userID)
}

func (s *stubService) IssueWSTicket(ctx context.Context, threadID, userID string) (ws.IssuedTicket, error) {
	return s.issueWSTicketFn(ctx, threadID, userID)
}

const testUserHeader = "X-Test-User-Id"

func withUser(req *http.Request, userID string) *http.Request {
	return req.WithContext(handlers.WithUserID(req.Context(), userID))
}

func testAuthMiddleware(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		userID := strings.TrimSpace(r.Header.Get(testUserHeader))
		if userID == "" {
			http.Error(w, "unauthorized", http.StatusUnauthorized)
			return
		}
		next.ServeHTTP(w, withUser(r, userID))
	})
}

func TestCreateThread(t *testing.T) {
	const userID = "a035565a-896f-4fdf-9b5a-185e78fb0128"

	t.Run("creates thread with title and returns 201", func(t *testing.T) {
		now := time.Now().UTC().Truncate(time.Second)
		var gotUser, gotTitle string
		svc := &stubService{
			createThreadFn: func(_ context.Context, uid, title string) (db.Thread, error) {
				gotUser, gotTitle = uid, title
				return db.Thread{
					ID:          "b035565a-896f-4fdf-9b5a-185e78fb0128",
					Title:       title,
					InviteToken: "abc123token",
					CreatedBy:   uid,
					CreatedAt:   now,
					UpdatedAt:   now,
				}, nil
			},
		}

		req := withUser(httptest.NewRequest(http.MethodPost, "/", strings.NewReader(`{"title":"Sprint Planning"}`)), userID)
		rec := httptest.NewRecorder()
		NewMux(svc).ServeHTTP(rec, req)

		if rec.Code != http.StatusCreated {
			t.Fatalf("status = %d, want %d: %s", rec.Code, http.StatusCreated, rec.Body.String())
		}
		if gotUser != userID || gotTitle != "Sprint Planning" {
			t.Fatalf("service called with (%q, %q)", gotUser, gotTitle)
		}

		var got threadResponse
		if err := json.Unmarshal(rec.Body.Bytes(), &got); err != nil {
			t.Fatal(err)
		}
		if got.ID == "" || got.Title != "Sprint Planning" || got.InviteToken != "abc123token" || got.CreatedBy != userID || got.AIStatus != threadssvc.AIStatusIdle {
			t.Fatalf("unexpected response: %+v", got)
		}
	})

	t.Run("allows empty body", func(t *testing.T) {
		svc := &stubService{
			createThreadFn: func(_ context.Context, uid, title string) (db.Thread, error) {
				return db.Thread{ID: "t-1", Title: "Untitled Thread", InviteToken: "tok", CreatedBy: uid}, nil
			},
		}

		req := withUser(httptest.NewRequest(http.MethodPost, "/", nil), userID)
		rec := httptest.NewRecorder()
		NewMux(svc).ServeHTTP(rec, req)

		if rec.Code != http.StatusCreated {
			t.Fatalf("status = %d, want %d", rec.Code, http.StatusCreated)
		}
	})

	t.Run("missing user returns 401", func(t *testing.T) {
		rec := httptest.NewRecorder()
		NewMux(&stubService{}).ServeHTTP(rec, httptest.NewRequest(http.MethodPost, "/", strings.NewReader(`{}`)))
		if rec.Code != http.StatusUnauthorized {
			t.Fatalf("status = %d, want %d", rec.Code, http.StatusUnauthorized)
		}
	})

	t.Run("malformed JSON returns 400", func(t *testing.T) {
		for _, body := range []string{`{"title": 123}`, `{bad`, `{} {}`} {
			req := withUser(httptest.NewRequest(http.MethodPost, "/", strings.NewReader(body)), userID)
			rec := httptest.NewRecorder()
			NewMux(&stubService{}).ServeHTTP(rec, req)
			if rec.Code != http.StatusBadRequest {
				t.Errorf("body %q: status = %d, want %d", body, rec.Code, http.StatusBadRequest)
			}
		}
	})

	t.Run("service error returns 500 without leaking details", func(t *testing.T) {
		svc := &stubService{
			createThreadFn: func(context.Context, string, string) (db.Thread, error) {
				return db.Thread{}, errors.New("secret db error")
			},
		}
		req := withUser(httptest.NewRequest(http.MethodPost, "/", strings.NewReader(`{}`)), userID)
		rec := httptest.NewRecorder()
		NewMux(svc).ServeHTTP(rec, req)

		if rec.Code != http.StatusInternalServerError {
			t.Fatalf("status = %d, want %d", rec.Code, http.StatusInternalServerError)
		}
		if strings.Contains(rec.Body.String(), "secret db error") {
			t.Fatalf("response leaked internal error: %q", rec.Body.String())
		}
	})
}

func TestCreateThreadIntegration(t *testing.T) {
	dsn := os.Getenv("TEST_DATABASE_URL")
	if dsn == "" {
		t.Skip("TEST_DATABASE_URL not set")
	}

	cfg := internal.DBConfig{DatabaseURL: dsn, DBMaxConns: 2, DBConnectTimeout: 5 * time.Second}
	pool, err := postgres.NewPool(t.Context(), cfg)
	if err != nil {
		t.Fatal(err)
	}
	defer pool.Close()

	queries := db.New(pool)
	user, err := queries.CreateUser(t.Context(), fmt.Sprintf("test_create_thread_%d", time.Now().UnixNano()))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		_, _ = pool.Exec(context.Background(), "DELETE FROM users WHERE id = $1", user.ID)
	})

	store := threadssvc.NewPostgresStore(pool, queries)
	svc := threadssvc.NewService(store, ws.NewNoopBroadcaster(), ai.NewNoopEnqueuer())
	mux := handlers.Assemble(handlers.RouteGroup{
		Prefix:  "/threads",
		Handler: testAuthMiddleware(NewMux(svc)),
	})

	req := httptest.NewRequest(http.MethodPost, "/threads", strings.NewReader(`{"title":"Integration Thread"}`))
	req.Header.Set(testUserHeader, user.ID)
	rec := httptest.NewRecorder()
	mux.ServeHTTP(rec, req)

	if rec.Code != http.StatusCreated {
		t.Fatalf("status = %d, want %d: %s", rec.Code, http.StatusCreated, rec.Body.String())
	}

	var got threadResponse
	if err := json.Unmarshal(rec.Body.Bytes(), &got); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		_, _ = pool.Exec(context.Background(), "DELETE FROM threads WHERE id = $1", got.ID)
	})

	if got.ID == "" || got.Title != "Integration Thread" || got.InviteToken == "" || got.CreatedBy != user.ID {
		t.Fatalf("unexpected thread response: %+v", got)
	}

	var count int
	if err := pool.QueryRow(t.Context(), "SELECT COUNT(*) FROM thread_participants WHERE thread_id = $1 AND user_id = $2", got.ID, user.ID).Scan(&count); err != nil {
		t.Fatal(err)
	}
	if count != 1 {
		t.Fatalf("participant count = %d, want 1", count)
	}
}

func TestListThreads(t *testing.T) {
	const userID = "a035565a-896f-4fdf-9b5a-185e78fb0128"

	t.Run("returns empty array when user has no threads", func(t *testing.T) {
		svc := &stubService{
			listThreadsFn: func(context.Context, string) ([]db.Thread, error) {
				return nil, nil
			},
		}
		req := withUser(httptest.NewRequest(http.MethodGet, "/", nil), userID)
		rec := httptest.NewRecorder()
		NewMux(svc).ServeHTTP(rec, req)

		if rec.Code != http.StatusOK {
			t.Fatalf("status = %d, want %d", rec.Code, http.StatusOK)
		}
		if strings.TrimSpace(rec.Body.String()) != `{"threads":[]}` {
			t.Fatalf("body = %s, want {\"threads\":[]}", rec.Body.String())
		}
	})

	t.Run("returns threads for user", func(t *testing.T) {
		now := time.Now().UTC().Truncate(time.Second)
		svc := &stubService{
			listThreadsFn: func(_ context.Context, uid string) ([]db.Thread, error) {
				if uid != userID {
					t.Fatalf("userID = %q, want %q", uid, userID)
				}
				return []db.Thread{
					{ID: "t-2", Title: "Newer", InviteToken: "tok2", CreatedBy: uid, CreatedAt: now, UpdatedAt: now},
					{ID: "t-1", Title: "Older", InviteToken: "tok1", CreatedBy: uid, CreatedAt: now, UpdatedAt: now.Add(-time.Minute)},
				}, nil
			},
		}
		req := withUser(httptest.NewRequest(http.MethodGet, "/", nil), userID)
		rec := httptest.NewRecorder()
		NewMux(svc).ServeHTTP(rec, req)

		if rec.Code != http.StatusOK {
			t.Fatalf("status = %d, want %d", rec.Code, http.StatusOK)
		}
		var got struct {
			Threads []threadResponse `json:"threads"`
		}
		if err := json.Unmarshal(rec.Body.Bytes(), &got); err != nil {
			t.Fatal(err)
		}
		if len(got.Threads) != 2 || got.Threads[0].ID != "t-2" || got.Threads[1].ID != "t-1" {
			t.Fatalf("unexpected threads: %+v", got.Threads)
		}
	})

	t.Run("missing user returns 401", func(t *testing.T) {
		rec := httptest.NewRecorder()
		NewMux(&stubService{}).ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/", nil))
		if rec.Code != http.StatusUnauthorized {
			t.Fatalf("status = %d, want %d", rec.Code, http.StatusUnauthorized)
		}
	})
}

func TestListThreadsIntegration(t *testing.T) {
	dsn := os.Getenv("TEST_DATABASE_URL")
	if dsn == "" {
		t.Skip("TEST_DATABASE_URL not set")
	}

	cfg := internal.DBConfig{DatabaseURL: dsn, DBMaxConns: 2, DBConnectTimeout: 5 * time.Second}
	pool, err := postgres.NewPool(t.Context(), cfg)
	if err != nil {
		t.Fatal(err)
	}
	defer pool.Close()

	queries := db.New(pool)
	suffix := time.Now().UnixNano()
	userA, err := queries.CreateUser(t.Context(), fmt.Sprintf("list_a_%d", suffix))
	if err != nil {
		t.Fatal(err)
	}
	userB, err := queries.CreateUser(t.Context(), fmt.Sprintf("list_b_%d", suffix))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		_, _ = pool.Exec(context.Background(), "DELETE FROM users WHERE id IN ($1, $2)", userA.ID, userB.ID)
	})

	store := threadssvc.NewPostgresStore(pool, queries)
	svc := threadssvc.NewService(store, ws.NewNoopBroadcaster(), ai.NewNoopEnqueuer())

	t1, err := svc.CreateThread(t.Context(), userA.ID, "Older")
	if err != nil {
		t.Fatal(err)
	}
	t2, err := svc.CreateThread(t.Context(), userA.ID, "Newer")
	if err != nil {
		t.Fatal(err)
	}
	t3, err := svc.CreateThread(t.Context(), userB.ID, "Other User")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		_, _ = pool.Exec(context.Background(), "DELETE FROM threads WHERE id IN ($1, $2, $3)", t1.ID, t2.ID, t3.ID)
	})

	// Ensure distinct updated_at ordering.
	if _, err := pool.Exec(t.Context(), "UPDATE threads SET updated_at = NOW() - INTERVAL '1 minute' WHERE id = $1", t1.ID); err != nil {
		t.Fatal(err)
	}

	mux := handlers.Assemble(handlers.RouteGroup{
		Prefix:  "/threads",
		Handler: testAuthMiddleware(NewMux(svc)),
	})

	req := httptest.NewRequest(http.MethodGet, "/threads", nil)
	req.Header.Set(testUserHeader, userA.ID)
	rec := httptest.NewRecorder()
	mux.ServeHTTP(rec, req)

	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d, want %d: %s", rec.Code, http.StatusOK, rec.Body.String())
	}

	var got struct {
		Threads []threadResponse `json:"threads"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &got); err != nil {
		t.Fatal(err)
	}
	if len(got.Threads) != 2 || got.Threads[0].ID != t2.ID || got.Threads[1].ID != t1.ID {
		t.Fatalf("got threads = %+v, want [%s, %s]", got.Threads, t2.ID, t1.ID)
	}
}

func TestJoinThread(t *testing.T) {
	const userID = "a035565a-896f-4fdf-9b5a-185e78fb0128"

	t.Run("joins thread and returns 200", func(t *testing.T) {
		svc := &stubService{
			joinThreadFn: func(_ context.Context, uid, token string) (db.Thread, error) {
				if uid != userID || token != "tok-123" {
					t.Fatalf("got (%q, %q)", uid, token)
				}
				return db.Thread{ID: "t-1", Title: "Shared", InviteToken: token, CreatedBy: "owner-1"}, nil
			},
		}

		req := withUser(httptest.NewRequest(http.MethodPost, "/join", strings.NewReader(`{"inviteToken":"tok-123"}`)), userID)
		rec := httptest.NewRecorder()
		NewMux(svc).ServeHTTP(rec, req)

		if rec.Code != http.StatusOK {
			t.Fatalf("status = %d, want %d: %s", rec.Code, http.StatusOK, rec.Body.String())
		}
		var got threadResponse
		if err := json.Unmarshal(rec.Body.Bytes(), &got); err != nil {
			t.Fatal(err)
		}
		if got.ID != "t-1" || got.InviteToken != "tok-123" {
			t.Fatalf("unexpected response: %+v", got)
		}
	})

	t.Run("unknown token returns 404", func(t *testing.T) {
		svc := &stubService{
			joinThreadFn: func(context.Context, string, string) (db.Thread, error) {
				return db.Thread{}, threadssvc.ErrNotFound
			},
		}
		req := withUser(httptest.NewRequest(http.MethodPost, "/join", strings.NewReader(`{"inviteToken":"nope"}`)), userID)
		rec := httptest.NewRecorder()
		NewMux(svc).ServeHTTP(rec, req)

		if rec.Code != http.StatusNotFound {
			t.Fatalf("status = %d, want %d", rec.Code, http.StatusNotFound)
		}
	})

	t.Run("empty token returns 400", func(t *testing.T) {
		svc := &stubService{
			joinThreadFn: func(context.Context, string, string) (db.Thread, error) {
				return db.Thread{}, threadssvc.ErrInvalidInput
			},
		}
		req := withUser(httptest.NewRequest(http.MethodPost, "/join", strings.NewReader(`{"inviteToken":""}`)), userID)
		rec := httptest.NewRecorder()
		NewMux(svc).ServeHTTP(rec, req)

		if rec.Code != http.StatusBadRequest {
			t.Fatalf("status = %d, want %d", rec.Code, http.StatusBadRequest)
		}
	})

	t.Run("missing user returns 401", func(t *testing.T) {
		rec := httptest.NewRecorder()
		NewMux(&stubService{}).ServeHTTP(rec, httptest.NewRequest(http.MethodPost, "/join", strings.NewReader(`{"inviteToken":"tok"}`)))
		if rec.Code != http.StatusUnauthorized {
			t.Fatalf("status = %d, want %d", rec.Code, http.StatusUnauthorized)
		}
	})
}

func TestJoinThreadIntegration(t *testing.T) {
	dsn := os.Getenv("TEST_DATABASE_URL")
	if dsn == "" {
		t.Skip("TEST_DATABASE_URL not set")
	}

	cfg := internal.DBConfig{DatabaseURL: dsn, DBMaxConns: 2, DBConnectTimeout: 5 * time.Second}
	pool, err := postgres.NewPool(t.Context(), cfg)
	if err != nil {
		t.Fatal(err)
	}
	defer pool.Close()

	queries := db.New(pool)
	suffix := time.Now().UnixNano()
	owner, err := queries.CreateUser(t.Context(), fmt.Sprintf("join_owner_%d", suffix))
	if err != nil {
		t.Fatal(err)
	}
	joiner, err := queries.CreateUser(t.Context(), fmt.Sprintf("join_member_%d", suffix))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		_, _ = pool.Exec(context.Background(), "DELETE FROM users WHERE id IN ($1, $2)", owner.ID, joiner.ID)
	})

	store := threadssvc.NewPostgresStore(pool, queries)
	svc := threadssvc.NewService(store, ws.NewNoopBroadcaster(), ai.NewNoopEnqueuer())

	created, err := svc.CreateThread(t.Context(), owner.ID, "Joinable")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		_, _ = pool.Exec(context.Background(), "DELETE FROM threads WHERE id = $1", created.ID)
	})

	mux := handlers.Assemble(handlers.RouteGroup{
		Prefix:  "/threads",
		Handler: testAuthMiddleware(NewMux(svc)),
	})

	// Join twice to verify ON CONFLICT DO NOTHING idempotency.
	for i := range 2 {
		body := fmt.Sprintf(`{"inviteToken":%q}`, created.InviteToken)
		req := httptest.NewRequest(http.MethodPost, "/threads/join", strings.NewReader(body))
		req.Header.Set(testUserHeader, joiner.ID)
		rec := httptest.NewRecorder()
		mux.ServeHTTP(rec, req)

		if rec.Code != http.StatusOK {
			t.Fatalf("attempt %d: status = %d, want %d: %s", i+1, rec.Code, http.StatusOK, rec.Body.String())
		}
		var got threadResponse
		if err := json.Unmarshal(rec.Body.Bytes(), &got); err != nil {
			t.Fatal(err)
		}
		if got.ID != created.ID {
			t.Fatalf("attempt %d: got ID %q, want %q", i+1, got.ID, created.ID)
		}
	}

	// Unknown invite token returns 404.
	req := httptest.NewRequest(http.MethodPost, "/threads/join", strings.NewReader(`{"inviteToken":"does-not-exist"}`))
	req.Header.Set(testUserHeader, joiner.ID)
	rec := httptest.NewRecorder()
	mux.ServeHTTP(rec, req)
	if rec.Code != http.StatusNotFound {
		t.Fatalf("unknown token status = %d, want %d", rec.Code, http.StatusNotFound)
	}
}

func TestListMessages(t *testing.T) {
	const (
		userID   = "a035565a-896f-4fdf-9b5a-185e78fb0128"
		threadID = "b035565a-896f-4fdf-9b5a-185e78fb0128"
	)

	t.Run("returns messages for participant", func(t *testing.T) {
		now := time.Now().UTC().Truncate(time.Second)
		svc := &stubService{
			listMessagesFn: func(_ context.Context, tid, uid string) ([]threadssvc.Message, error) {
				if tid != threadID || uid != userID {
					t.Fatalf("got (%q, %q)", tid, uid)
				}
				return []threadssvc.Message{
					{
						ID:             "m-1",
						ThreadID:       tid,
						Role:           threadssvc.RoleUser,
						SenderID:       strPtr(uid),
						SenderUsername: strPtr("alice"),
						Status:         threadssvc.MessageStatusComplete,
						Content:        "hello",
						CreatedAt:      now,
					},
				}, nil
			},
		}

		req := withUser(httptest.NewRequest(http.MethodGet, "/"+threadID+"/messages", nil), userID)
		rec := httptest.NewRecorder()
		NewMux(svc).ServeHTTP(rec, req)

		if rec.Code != http.StatusOK {
			t.Fatalf("status = %d, want %d: %s", rec.Code, http.StatusOK, rec.Body.String())
		}
		var got struct {
			Messages []threadssvc.Message `json:"messages"`
		}
		if err := json.Unmarshal(rec.Body.Bytes(), &got); err != nil {
			t.Fatal(err)
		}
		if len(got.Messages) != 1 || got.Messages[0].SenderUsername == nil || *got.Messages[0].SenderUsername != "alice" || got.Messages[0].Content != "hello" {
			t.Fatalf("unexpected messages: %+v", got.Messages)
		}
	})

	t.Run("non-participant returns 403", func(t *testing.T) {
		svc := &stubService{
			listMessagesFn: func(context.Context, string, string) ([]threadssvc.Message, error) {
				return nil, threadssvc.ErrForbidden
			},
		}
		req := withUser(httptest.NewRequest(http.MethodGet, "/"+threadID+"/messages", nil), userID)
		rec := httptest.NewRecorder()
		NewMux(svc).ServeHTTP(rec, req)

		if rec.Code != http.StatusForbidden {
			t.Fatalf("status = %d, want %d", rec.Code, http.StatusForbidden)
		}
	})

	t.Run("invalid thread UUID returns 400", func(t *testing.T) {
		req := withUser(httptest.NewRequest(http.MethodGet, "/not-a-uuid/messages", nil), userID)
		rec := httptest.NewRecorder()
		NewMux(&stubService{}).ServeHTTP(rec, req)

		if rec.Code != http.StatusBadRequest {
			t.Fatalf("status = %d, want %d", rec.Code, http.StatusBadRequest)
		}
	})

	t.Run("missing user returns 401", func(t *testing.T) {
		rec := httptest.NewRecorder()
		NewMux(&stubService{}).ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/"+threadID+"/messages", nil))
		if rec.Code != http.StatusUnauthorized {
			t.Fatalf("status = %d, want %d", rec.Code, http.StatusUnauthorized)
		}
	})
}

func TestListMessagesIntegration(t *testing.T) {
	dsn := os.Getenv("TEST_DATABASE_URL")
	if dsn == "" {
		t.Skip("TEST_DATABASE_URL not set")
	}

	cfg := internal.DBConfig{DatabaseURL: dsn, DBMaxConns: 2, DBConnectTimeout: 5 * time.Second}
	pool, err := postgres.NewPool(t.Context(), cfg)
	if err != nil {
		t.Fatal(err)
	}
	defer pool.Close()

	queries := db.New(pool)
	suffix := time.Now().UnixNano()
	alice, err := queries.CreateUser(t.Context(), fmt.Sprintf("listmsg_alice_%d", suffix))
	if err != nil {
		t.Fatal(err)
	}
	outsider, err := queries.CreateUser(t.Context(), fmt.Sprintf("listmsg_outsider_%d", suffix))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		_, _ = pool.Exec(context.Background(), "DELETE FROM users WHERE id IN ($1, $2)", alice.ID, outsider.ID)
	})

	store := threadssvc.NewPostgresStore(pool, queries)
	svc := threadssvc.NewService(store, ws.NewNoopBroadcaster(), ai.NewNoopEnqueuer())
	thread, err := svc.CreateThread(t.Context(), alice.ID, "Msg Thread")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		_, _ = pool.Exec(context.Background(), "DELETE FROM threads WHERE id = $1", thread.ID)
	})

	if _, err := pool.Exec(t.Context(),
		"INSERT INTO messages (thread_id, sender_id, content, created_at) VALUES ($1, $2, 'first', NOW() - INTERVAL '2 seconds'), ($1, $2, 'second', NOW() - INTERVAL '1 second')",
		thread.ID, alice.ID,
	); err != nil {
		t.Fatal(err)
	}

	mux := handlers.Assemble(handlers.RouteGroup{
		Prefix:  "/threads",
		Handler: testAuthMiddleware(NewMux(svc)),
	})

	// Non-participant gets 403.
	reqForbidden := httptest.NewRequest(http.MethodGet, "/threads/"+thread.ID+"/messages", nil)
	reqForbidden.Header.Set(testUserHeader, outsider.ID)
	recForbidden := httptest.NewRecorder()
	mux.ServeHTTP(recForbidden, reqForbidden)
	if recForbidden.Code != http.StatusForbidden {
		t.Fatalf("outsider status = %d, want %d", recForbidden.Code, http.StatusForbidden)
	}

	// Participant gets messages in chronological order with senderUsername.
	req := httptest.NewRequest(http.MethodGet, "/threads/"+thread.ID+"/messages", nil)
	req.Header.Set(testUserHeader, alice.ID)
	rec := httptest.NewRecorder()
	mux.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d, want %d: %s", rec.Code, http.StatusOK, rec.Body.String())
	}

	var got struct {
		Messages []threadssvc.Message `json:"messages"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &got); err != nil {
		t.Fatal(err)
	}
	if len(got.Messages) != 2 || got.Messages[0].Content != "first" || got.Messages[1].Content != "second" {
		t.Fatalf("unexpected messages: %+v", got.Messages)
	}
	if got.Messages[0].SenderUsername == nil || *got.Messages[0].SenderUsername != alice.Username {
		t.Fatalf("senderUsername = %v, want %q", got.Messages[0].SenderUsername, alice.Username)
	}
}

type recordingBroadcaster struct {
	calls []struct {
		threadID string
		payload  []byte
	}
}

func (b *recordingBroadcaster) BroadcastToThread(_ context.Context, threadID string, payload []byte) error {
	b.calls = append(b.calls, struct {
		threadID string
		payload  []byte
	}{threadID: threadID, payload: append([]byte(nil), payload...)})
	return nil
}

func TestCreateMessage(t *testing.T) {
	const (
		userID   = "a035565a-896f-4fdf-9b5a-185e78fb0128"
		threadID = "b035565a-896f-4fdf-9b5a-185e78fb0128"
	)

	t.Run("creates message and returns 201", func(t *testing.T) {
		now := time.Now().UTC().Truncate(time.Second)
		svc := &stubService{
			createMessageFn: func(_ context.Context, tid, uid, content string) (threadssvc.Message, error) {
				if tid != threadID || uid != userID || content != "hello" {
					t.Fatalf("got (%q, %q, %q)", tid, uid, content)
				}
				return threadssvc.Message{
					ID:             "m-1",
					ThreadID:       tid,
					Role:           threadssvc.RoleUser,
					SenderID:       strPtr(uid),
					SenderUsername: strPtr("alice"),
					Status:         threadssvc.MessageStatusComplete,
					Content:        content,
					CreatedAt:      now,
				}, nil
			},
		}

		req := withUser(httptest.NewRequest(http.MethodPost, "/"+threadID+"/messages", strings.NewReader(`{"content":"hello"}`)), userID)
		rec := httptest.NewRecorder()
		NewMux(svc).ServeHTTP(rec, req)

		if rec.Code != http.StatusCreated {
			t.Fatalf("status = %d, want %d: %s", rec.Code, http.StatusCreated, rec.Body.String())
		}
		var got struct {
			Message threadssvc.Message `json:"message"`
		}
		if err := json.Unmarshal(rec.Body.Bytes(), &got); err != nil {
			t.Fatal(err)
		}
		if got.Message.ID != "m-1" || got.Message.SenderUsername == nil || *got.Message.SenderUsername != "alice" || got.Message.Content != "hello" {
			t.Fatalf("unexpected response: %+v", got)
		}
	})

	t.Run("non-participant returns 403", func(t *testing.T) {
		svc := &stubService{
			createMessageFn: func(context.Context, string, string, string) (threadssvc.Message, error) {
				return threadssvc.Message{}, threadssvc.ErrForbidden
			},
		}
		req := withUser(httptest.NewRequest(http.MethodPost, "/"+threadID+"/messages", strings.NewReader(`{"content":"hi"}`)), userID)
		rec := httptest.NewRecorder()
		NewMux(svc).ServeHTTP(rec, req)
		if rec.Code != http.StatusForbidden {
			t.Fatalf("status = %d, want %d", rec.Code, http.StatusForbidden)
		}
	})

	t.Run("empty content returns 400", func(t *testing.T) {
		svc := &stubService{
			createMessageFn: func(context.Context, string, string, string) (threadssvc.Message, error) {
				return threadssvc.Message{}, threadssvc.ErrInvalidInput
			},
		}
		req := withUser(httptest.NewRequest(http.MethodPost, "/"+threadID+"/messages", strings.NewReader(`{"content":"  "}`)), userID)
		rec := httptest.NewRecorder()
		NewMux(svc).ServeHTTP(rec, req)
		if rec.Code != http.StatusBadRequest {
			t.Fatalf("status = %d, want %d", rec.Code, http.StatusBadRequest)
		}
	})

	t.Run("invalid thread UUID returns 400", func(t *testing.T) {
		req := withUser(httptest.NewRequest(http.MethodPost, "/not-a-uuid/messages", strings.NewReader(`{"content":"hi"}`)), userID)
		rec := httptest.NewRecorder()
		NewMux(&stubService{}).ServeHTTP(rec, req)
		if rec.Code != http.StatusBadRequest {
			t.Fatalf("status = %d, want %d", rec.Code, http.StatusBadRequest)
		}
	})

	t.Run("missing user returns 401", func(t *testing.T) {
		rec := httptest.NewRecorder()
		NewMux(&stubService{}).ServeHTTP(rec, httptest.NewRequest(http.MethodPost, "/"+threadID+"/messages", strings.NewReader(`{"content":"hi"}`)))
		if rec.Code != http.StatusUnauthorized {
			t.Fatalf("status = %d, want %d", rec.Code, http.StatusUnauthorized)
		}
	})
}

func TestCreateMessageIntegration(t *testing.T) {
	dsn := os.Getenv("TEST_DATABASE_URL")
	if dsn == "" {
		t.Skip("TEST_DATABASE_URL not set")
	}

	cfg := internal.DBConfig{DatabaseURL: dsn, DBMaxConns: 2, DBConnectTimeout: 5 * time.Second}
	pool, err := postgres.NewPool(t.Context(), cfg)
	if err != nil {
		t.Fatal(err)
	}
	defer pool.Close()

	queries := db.New(pool)
	suffix := time.Now().UnixNano()
	alice, err := queries.CreateUser(t.Context(), fmt.Sprintf("createmsg_alice_%d", suffix))
	if err != nil {
		t.Fatal(err)
	}
	outsider, err := queries.CreateUser(t.Context(), fmt.Sprintf("createmsg_outsider_%d", suffix))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		_, _ = pool.Exec(context.Background(), "DELETE FROM users WHERE id IN ($1, $2)", alice.ID, outsider.ID)
	})

	spy := &recordingBroadcaster{}
	store := threadssvc.NewPostgresStore(pool, queries)
	svc := threadssvc.NewService(store, spy, ai.NewNoopEnqueuer())
	thread, err := svc.CreateThread(t.Context(), alice.ID, "Live Chat")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		_, _ = pool.Exec(context.Background(), "DELETE FROM threads WHERE id = $1", thread.ID)
	})

	// Backdate updated_at so we can verify POST /messages bumps it.
	if _, err := pool.Exec(t.Context(), "UPDATE threads SET updated_at = NOW() - INTERVAL '5 minutes' WHERE id = $1", thread.ID); err != nil {
		t.Fatal(err)
	}
	var beforeUpdatedAt time.Time
	if err := pool.QueryRow(t.Context(), "SELECT updated_at FROM threads WHERE id = $1", thread.ID).Scan(&beforeUpdatedAt); err != nil {
		t.Fatal(err)
	}

	mux := handlers.Assemble(handlers.RouteGroup{
		Prefix:  "/threads",
		Handler: testAuthMiddleware(NewMux(svc)),
	})

	// Missing auth header returns 401.
	rec401 := httptest.NewRecorder()
	mux.ServeHTTP(rec401, httptest.NewRequest(http.MethodPost, "/threads/"+thread.ID+"/messages", strings.NewReader(`{"content":"hi"}`)))
	if rec401.Code != http.StatusUnauthorized {
		t.Fatalf("missing header status = %d, want %d", rec401.Code, http.StatusUnauthorized)
	}

	// Non-participant returns 403.
	req403 := httptest.NewRequest(http.MethodPost, "/threads/"+thread.ID+"/messages", strings.NewReader(`{"content":"hi"}`))
	req403.Header.Set(testUserHeader, outsider.ID)
	rec403 := httptest.NewRecorder()
	mux.ServeHTTP(rec403, req403)
	if rec403.Code != http.StatusForbidden {
		t.Fatalf("outsider status = %d, want %d", rec403.Code, http.StatusForbidden)
	}

	// Participant creates message -> 201 + updated_at bumped + broadcast invoked.
	req := httptest.NewRequest(http.MethodPost, "/threads/"+thread.ID+"/messages", strings.NewReader(`{"content":"  Hello multiplayer!  "}`))
	req.Header.Set(testUserHeader, alice.ID)
	rec := httptest.NewRecorder()
	mux.ServeHTTP(rec, req)
	if rec.Code != http.StatusCreated {
		t.Fatalf("status = %d, want %d: %s", rec.Code, http.StatusCreated, rec.Body.String())
	}

	var got struct {
		Message threadssvc.Message `json:"message"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &got); err != nil {
		t.Fatal(err)
	}
	if got.Message.ID == "" || got.Message.Content != "Hello multiplayer!" || got.Message.SenderUsername == nil || *got.Message.SenderUsername != alice.Username {
		t.Fatalf("unexpected message: %+v", got.Message)
	}

	var afterUpdatedAt time.Time
	if err := pool.QueryRow(t.Context(), "SELECT updated_at FROM threads WHERE id = $1", thread.ID).Scan(&afterUpdatedAt); err != nil {
		t.Fatal(err)
	}
	if !afterUpdatedAt.After(beforeUpdatedAt) {
		t.Fatalf("updated_at was not bumped: before=%v after=%v", beforeUpdatedAt, afterUpdatedAt)
	}

	if len(spy.calls) != 1 || spy.calls[0].threadID != thread.ID {
		t.Fatalf("expected 1 broadcast call for %s, got %+v", thread.ID, spy.calls)
	}
	var frame struct {
		Type     string             `json:"type"`
		ThreadID string             `json:"threadId"`
		Message  threadssvc.Message `json:"message"`
	}
	if err := json.Unmarshal(spy.calls[0].payload, &frame); err != nil {
		t.Fatalf("unmarshal broadcast frame: %v", err)
	}
	if frame.Type != "user_message_created" || frame.ThreadID != thread.ID || frame.Message.ID != got.Message.ID || frame.Message.SenderUsername == nil || *frame.Message.SenderUsername != alice.Username {
		t.Fatalf("unexpected broadcast frame: %+v", frame)
	}
}

func TestTriggerAI(t *testing.T) {
	const (
		userID   = "a035565a-896f-4fdf-9b5a-185e78fb0128"
		threadID = "b035565a-896f-4fdf-9b5a-185e78fb0128"
	)

	t.Run("returns 202 Accepted with streaming assistant message", func(t *testing.T) {
		now := time.Now().UTC().Truncate(time.Second)
		svc := &stubService{
			triggerAIFn: func(_ context.Context, tid, uid string) (threadssvc.Message, error) {
				if tid != threadID || uid != userID {
					t.Fatalf("got (%q, %q)", tid, uid)
				}
				return threadssvc.Message{
					ID:        "m-ai-1",
					ThreadID:  tid,
					Role:      threadssvc.RoleAssistant,
					Model:     strPtr(ai.DefaultModelName),
					Status:    threadssvc.MessageStatusStreaming,
					CreatedAt: now,
				}, nil
			},
		}

		req := withUser(httptest.NewRequest(http.MethodPost, "/"+threadID+"/ai", nil), userID)
		rec := httptest.NewRecorder()
		NewMux(svc).ServeHTTP(rec, req)

		if rec.Code != http.StatusAccepted {
			t.Fatalf("status = %d, want %d: %s", rec.Code, http.StatusAccepted, rec.Body.String())
		}

		var got struct {
			Message threadssvc.Message `json:"message"`
		}
		if err := json.Unmarshal(rec.Body.Bytes(), &got); err != nil {
			t.Fatal(err)
		}
		if got.Message.ID != "m-ai-1" || got.Message.Role != threadssvc.RoleAssistant || got.Message.Status != threadssvc.MessageStatusStreaming {
			t.Fatalf("unexpected message: %+v", got.Message)
		}
		if got.Message.SenderID != nil || got.Message.SenderUsername != nil {
			t.Fatalf("expected nil sender fields for assistant, got %+v", got.Message)
		}
		if got.Message.Model == nil || *got.Message.Model != ai.DefaultModelName {
			t.Fatalf("model = %v, want %q", got.Message.Model, ai.DefaultModelName)
		}
	})

	t.Run("returns 409 Conflict when AI generation is already active", func(t *testing.T) {
		svc := &stubService{
			triggerAIFn: func(context.Context, string, string) (threadssvc.Message, error) {
				return threadssvc.Message{}, threadssvc.ErrAIBusy
			},
		}
		req := withUser(httptest.NewRequest(http.MethodPost, "/"+threadID+"/ai", nil), userID)
		rec := httptest.NewRecorder()
		NewMux(svc).ServeHTTP(rec, req)
		if rec.Code != http.StatusConflict {
			t.Fatalf("status = %d, want %d", rec.Code, http.StatusConflict)
		}
	})

	t.Run("returns 400 Bad Request when thread has no unanswered user message", func(t *testing.T) {
		svc := &stubService{
			triggerAIFn: func(context.Context, string, string) (threadssvc.Message, error) {
				return threadssvc.Message{}, threadssvc.ErrAINeedsUserMessage
			},
		}
		req := withUser(httptest.NewRequest(http.MethodPost, "/"+threadID+"/ai", nil), userID)
		rec := httptest.NewRecorder()
		NewMux(svc).ServeHTTP(rec, req)
		if rec.Code != http.StatusBadRequest {
			t.Fatalf("status = %d, want %d", rec.Code, http.StatusBadRequest)
		}
	})

	t.Run("returns 403 for non-participant", func(t *testing.T) {
		svc := &stubService{
			triggerAIFn: func(context.Context, string, string) (threadssvc.Message, error) {
				return threadssvc.Message{}, threadssvc.ErrForbidden
			},
		}
		req := withUser(httptest.NewRequest(http.MethodPost, "/"+threadID+"/ai", nil), userID)
		rec := httptest.NewRecorder()
		NewMux(svc).ServeHTTP(rec, req)
		if rec.Code != http.StatusForbidden {
			t.Fatalf("status = %d, want %d", rec.Code, http.StatusForbidden)
		}
	})

	t.Run("returns 400 on invalid thread UUID", func(t *testing.T) {
		req := withUser(httptest.NewRequest(http.MethodPost, "/not-a-uuid/ai", nil), userID)
		rec := httptest.NewRecorder()
		NewMux(&stubService{}).ServeHTTP(rec, req)
		if rec.Code != http.StatusBadRequest {
			t.Fatalf("status = %d, want %d", rec.Code, http.StatusBadRequest)
		}
	})

	t.Run("returns 401 when user is missing", func(t *testing.T) {
		rec := httptest.NewRecorder()
		NewMux(&stubService{}).ServeHTTP(rec, httptest.NewRequest(http.MethodPost, "/"+threadID+"/ai", nil))
		if rec.Code != http.StatusUnauthorized {
			t.Fatalf("status = %d, want %d", rec.Code, http.StatusUnauthorized)
		}
	})

	t.Run("returns 500 without leaking internal error", func(t *testing.T) {
		svc := &stubService{
			triggerAIFn: func(context.Context, string, string) (threadssvc.Message, error) {
				return threadssvc.Message{}, errors.New("secret sqs error")
			},
		}
		req := withUser(httptest.NewRequest(http.MethodPost, "/"+threadID+"/ai", nil), userID)
		rec := httptest.NewRecorder()
		NewMux(svc).ServeHTTP(rec, req)
		if rec.Code != http.StatusInternalServerError {
			t.Fatalf("status = %d, want %d", rec.Code, http.StatusInternalServerError)
		}
		if strings.Contains(rec.Body.String(), "secret") {
			t.Fatalf("leaked internal error: %q", rec.Body.String())
		}
	})
}

func TestTriggerAIIntegration(t *testing.T) {
	dsn := os.Getenv("TEST_DATABASE_URL")
	if dsn == "" {
		t.Skip("TEST_DATABASE_URL not set")
	}

	cfg := internal.DBConfig{DatabaseURL: dsn, DBMaxConns: 2, DBConnectTimeout: 5 * time.Second}
	pool, err := postgres.NewPool(t.Context(), cfg)
	if err != nil {
		t.Fatal(err)
	}
	defer pool.Close()

	queries := db.New(pool)
	suffix := time.Now().UnixNano()
	alice, err := queries.CreateUser(t.Context(), fmt.Sprintf("ai_alice_%d", suffix))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		_, _ = pool.Exec(context.Background(), "DELETE FROM users WHERE id = $1", alice.ID)
	})

	store := threadssvc.NewPostgresStore(pool, queries)
	svc := threadssvc.NewService(store, ws.NewNoopBroadcaster(), ai.NewNoopEnqueuer())
	thread, err := svc.CreateThread(t.Context(), alice.ID, "AI Thread")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		_, _ = pool.Exec(context.Background(), "DELETE FROM threads WHERE id = $1", thread.ID)
	})

	mux := handlers.Assemble(handlers.RouteGroup{
		Prefix:  "/threads",
		Handler: testAuthMiddleware(NewMux(svc)),
	})

	// Triggering on an empty thread returns 400 Bad Request.
	reqEmpty := httptest.NewRequest(http.MethodPost, "/threads/"+thread.ID+"/ai", nil)
	reqEmpty.Header.Set(testUserHeader, alice.ID)
	recEmpty := httptest.NewRecorder()
	mux.ServeHTTP(recEmpty, reqEmpty)
	if recEmpty.Code != http.StatusBadRequest {
		t.Fatalf("empty thread trigger status = %d, want %d", recEmpty.Code, http.StatusBadRequest)
	}

	// Post a user message so the thread is eligible for AI generation.
	if _, err := svc.CreateMessage(t.Context(), thread.ID, alice.ID, "Hello AI"); err != nil {
		t.Fatal(err)
	}

	// First trigger succeeds with 202.
	req1 := httptest.NewRequest(http.MethodPost, "/threads/"+thread.ID+"/ai", nil)
	req1.Header.Set(testUserHeader, alice.ID)
	rec1 := httptest.NewRecorder()
	mux.ServeHTTP(rec1, req1)
	if rec1.Code != http.StatusAccepted {
		t.Fatalf("first trigger status = %d, want %d: %s", rec1.Code, http.StatusAccepted, rec1.Body.String())
	}
	var got1 struct {
		Message threadssvc.Message `json:"message"`
	}
	if err := json.Unmarshal(rec1.Body.Bytes(), &got1); err != nil {
		t.Fatal(err)
	}

	// Second concurrent trigger returns 409 Conflict.
	req2 := httptest.NewRequest(http.MethodPost, "/threads/"+thread.ID+"/ai", nil)
	req2.Header.Set(testUserHeader, alice.ID)
	rec2 := httptest.NewRecorder()
	mux.ServeHTTP(rec2, req2)
	if rec2.Code != http.StatusConflict {
		t.Fatalf("concurrent trigger status = %d, want %d", rec2.Code, http.StatusConflict)
	}

	// Backdate ai_locked_at past 5 minutes -> stale reclaim succeeds and fails M1.
	if _, err := pool.Exec(t.Context(), "UPDATE threads SET ai_locked_at = NOW() - INTERVAL '6 minutes' WHERE id = $1", thread.ID); err != nil {
		t.Fatal(err)
	}
	req3 := httptest.NewRequest(http.MethodPost, "/threads/"+thread.ID+"/ai", nil)
	req3.Header.Set(testUserHeader, alice.ID)
	rec3 := httptest.NewRecorder()
	mux.ServeHTTP(rec3, req3)
	if rec3.Code != http.StatusAccepted {
		t.Fatalf("reclaim trigger status = %d, want %d: %s", rec3.Code, http.StatusAccepted, rec3.Body.String())
	}
	var m1Status string
	if err := pool.QueryRow(t.Context(), "SELECT status FROM messages WHERE id = $1", got1.Message.ID).Scan(&m1Status); err != nil {
		t.Fatal(err)
	}
	if m1Status != threadssvc.MessageStatusFailed {
		t.Fatalf("stale message status = %q, want %q", m1Status, threadssvc.MessageStatusFailed)
	}

	// Once the latest assistant message completes, triggering again returns 400 until a user posts.
	var reclaimedID string
	var got3 struct {
		Message threadssvc.Message `json:"message"`
	}
	if err := json.Unmarshal(rec3.Body.Bytes(), &got3); err != nil {
		t.Fatal(err)
	}
	reclaimedID = got3.Message.ID
	if _, err := pool.Exec(t.Context(),
		"UPDATE messages SET status = 'complete', content = 'Done' WHERE id = $1", reclaimedID); err != nil {
		t.Fatal(err)
	}
	if _, err := pool.Exec(t.Context(),
		"UPDATE threads SET ai_status = 'idle', ai_locked_at = NULL, ai_lock_message_id = NULL WHERE id = $1", thread.ID); err != nil {
		t.Fatal(err)
	}

	reqCompleted := httptest.NewRequest(http.MethodPost, "/threads/"+thread.ID+"/ai", nil)
	reqCompleted.Header.Set(testUserHeader, alice.ID)
	recCompleted := httptest.NewRecorder()
	mux.ServeHTTP(recCompleted, reqCompleted)
	if recCompleted.Code != http.StatusBadRequest {
		t.Fatalf("trigger after completed assistant message = %d, want %d", recCompleted.Code, http.StatusBadRequest)
	}
}

func TestIssueWSTicket(t *testing.T) {
	const (
		userID   = "a035565a-896f-4fdf-9b5a-185e78fb0128"
		threadID = "b035565a-896f-4fdf-9b5a-185e78fb0128"
	)

	t.Run("returns 200 with ticket, expiresAt, and no-store cache header", func(t *testing.T) {
		wantExpiry := time.Date(2026, 12, 7, 18, 5, 30, 0, time.UTC)
		var gotThread, gotUser string
		svc := &stubService{
			issueWSTicketFn: func(_ context.Context, tid, uid string) (ws.IssuedTicket, error) {
				gotThread, gotUser = tid, uid
				return ws.IssuedTicket{
					Token:     "v1.payload.sig",
					ExpiresAt: wantExpiry,
				}, nil
			},
		}

		req := withUser(httptest.NewRequest(http.MethodPost, "/"+threadID+"/ws-ticket", nil), userID)
		rec := httptest.NewRecorder()
		NewMux(svc).ServeHTTP(rec, req)

		if rec.Code != http.StatusOK {
			t.Fatalf("status = %d, want %d: %s", rec.Code, http.StatusOK, rec.Body.String())
		}
		if got := rec.Header().Get("Cache-Control"); got != "no-store" {
			t.Fatalf("Cache-Control = %q, want no-store", got)
		}
		if gotThread != threadID || gotUser != userID {
			t.Fatalf("IssueWSTicket called with (%q, %q)", gotThread, gotUser)
		}

		var body struct {
			Ticket    string    `json:"ticket"`
			ExpiresAt time.Time `json:"expiresAt"`
		}
		if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
			t.Fatal(err)
		}
		if body.Ticket != "v1.payload.sig" || !body.ExpiresAt.Equal(wantExpiry) {
			t.Fatalf("body = %+v, want ticket=v1.payload.sig expiresAt=%v", body, wantExpiry)
		}
	})

	t.Run("maps missing user, invalid thread id, and service errors", func(t *testing.T) {
		tests := []struct {
			name     string
			path     string
			withUser bool
			svcErr   error
			wantCode int
		}{
			{
				name:     "missing user returns 401",
				path:     "/" + threadID + "/ws-ticket",
				withUser: false,
				wantCode: http.StatusUnauthorized,
			},
			{
				name:     "invalid thread uuid returns 400",
				path:     "/not-a-uuid/ws-ticket",
				withUser: true,
				wantCode: http.StatusBadRequest,
			},
			{
				name:     "non-participant returns 403",
				path:     "/" + threadID + "/ws-ticket",
				withUser: true,
				svcErr:   threadssvc.ErrForbidden,
				wantCode: http.StatusForbidden,
			},
			{
				name:     "unavailable signer returns 503",
				path:     "/" + threadID + "/ws-ticket",
				withUser: true,
				svcErr:   threadssvc.ErrWSTicketsUnavailable,
				wantCode: http.StatusServiceUnavailable,
			},
			{
				name:     "unexpected error returns 500",
				path:     "/" + threadID + "/ws-ticket",
				withUser: true,
				svcErr:   errors.New("db error"),
				wantCode: http.StatusInternalServerError,
			},
		}

		for _, tc := range tests {
			t.Run(tc.name, func(t *testing.T) {
				svc := &stubService{
					issueWSTicketFn: func(context.Context, string, string) (ws.IssuedTicket, error) {
						return ws.IssuedTicket{}, tc.svcErr
					},
				}
				req := httptest.NewRequest(http.MethodPost, tc.path, nil)
				if tc.withUser {
					req = withUser(req, userID)
				}
				rec := httptest.NewRecorder()
				NewMux(svc).ServeHTTP(rec, req)

				if rec.Code != tc.wantCode {
					t.Fatalf("status = %d, want %d: %s", rec.Code, tc.wantCode, rec.Body.String())
				}
			})
		}
	})
}

func TestInternalServerErrorsEmitStructuredLogs(t *testing.T) {
	const (
		userID        = "a035565a-896f-4fdf-9b5a-185e78fb0128"
		threadID      = "b035565a-896f-4fdf-9b5a-185e78fb0128"
		secretToken   = "secret-invite-token-xyz"
		internalCause = "postgres connection reset by peer"
	)

	boom := errors.New(internalCause)
	svc := &stubService{
		createThreadFn: func(context.Context, string, string) (db.Thread, error) {
			return db.Thread{}, boom
		},
		listThreadsFn: func(context.Context, string) ([]db.Thread, error) {
			return nil, boom
		},
		joinThreadFn: func(context.Context, string, string) (db.Thread, error) {
			return db.Thread{}, boom
		},
		renameThreadFn: func(context.Context, string, string, string) (db.Thread, error) {
			return db.Thread{}, boom
		},
		listMessagesFn: func(context.Context, string, string) ([]threadssvc.Message, error) {
			return nil, boom
		},
		createMessageFn: func(context.Context, string, string, string) (threadssvc.Message, error) {
			return threadssvc.Message{}, boom
		},
		triggerAIFn: func(context.Context, string, string) (threadssvc.Message, error) {
			return threadssvc.Message{}, boom
		},
		issueWSTicketFn: func(context.Context, string, string) (ws.IssuedTicket, error) {
			return ws.IssuedTicket{}, boom
		},
	}

	tests := []struct {
		name           string
		method         string
		target         string
		body           string
		wantLogMsg     string
		wantThreadAttr bool
	}{
		{
			name:       "createThread",
			method:     http.MethodPost,
			target:     "/",
			body:       `{"title":"Demo"}`,
			wantLogMsg: "create thread failed",
		},
		{
			name:       "listThreads",
			method:     http.MethodGet,
			target:     "/",
			wantLogMsg: "list threads failed",
		},
		{
			name:       "joinThread",
			method:     http.MethodPost,
			target:     "/join",
			body:       `{"inviteToken":"` + secretToken + `"}`,
			wantLogMsg: "join thread failed",
		},
		{
			name:           "renameThread",
			method:         http.MethodPatch,
			target:         "/" + threadID,
			body:           `{"title":"Renamed"}`,
			wantLogMsg:     "rename thread failed",
			wantThreadAttr: true,
		},
		{
			name:           "listMessages",
			method:         http.MethodGet,
			target:         "/" + threadID + "/messages",
			wantLogMsg:     "list messages failed",
			wantThreadAttr: true,
		},
		{
			name:           "createMessage",
			method:         http.MethodPost,
			target:         "/" + threadID + "/messages",
			body:           `{"content":"hello"}`,
			wantLogMsg:     "create message failed",
			wantThreadAttr: true,
		},
		{
			name:           "triggerAI",
			method:         http.MethodPost,
			target:         "/" + threadID + "/ai",
			wantLogMsg:     "trigger ai failed",
			wantThreadAttr: true,
		},
		{
			name:           "issueWSTicket",
			method:         http.MethodPost,
			target:         "/" + threadID + "/ws-ticket",
			wantLogMsg:     "issue websocket ticket failed",
			wantThreadAttr: true,
		},
	}

	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			var buf bytes.Buffer
			prev := slog.Default()
			slog.SetDefault(slog.New(slog.NewJSONHandler(&buf, nil)))
			t.Cleanup(func() { slog.SetDefault(prev) })

			req := withUser(httptest.NewRequest(tc.method, tc.target, strings.NewReader(tc.body)), userID)
			rec := httptest.NewRecorder()
			NewMux(svc).ServeHTTP(rec, req)

			if rec.Code != http.StatusInternalServerError {
				t.Fatalf("status = %d, want %d", rec.Code, http.StatusInternalServerError)
			}
			if strings.Contains(rec.Body.String(), internalCause) {
				t.Fatalf("response body leaked internal error: %q", rec.Body.String())
			}

			var entry map[string]any
			if err := json.Unmarshal(buf.Bytes(), &entry); err != nil {
				t.Fatalf("expected JSON error log, got %q: %v", buf.String(), err)
			}
			if entry["level"] != "ERROR" {
				t.Errorf("level = %v, want ERROR", entry["level"])
			}
			if entry["msg"] != tc.wantLogMsg {
				t.Errorf("msg = %v, want %q", entry["msg"], tc.wantLogMsg)
			}
			if entry["error"] != internalCause {
				t.Errorf("error = %v, want %q", entry["error"], internalCause)
			}
			if entry["userId"] != userID {
				t.Errorf("userId = %v, want %q", entry["userId"], userID)
			}
			if tc.wantThreadAttr && entry["threadId"] != threadID {
				t.Errorf("threadId = %v, want %q", entry["threadId"], threadID)
			}
			if strings.Contains(buf.String(), secretToken) {
				t.Errorf("log entry leaked invite token: %s", buf.String())
			}
		})
	}
}

func TestRenameThread(t *testing.T) {
	const (
		userID   = "a035565a-896f-4fdf-9b5a-185e78fb0128"
		threadID = "b035565a-896f-4fdf-9b5a-185e78fb0128"
	)

	t.Run("renames thread and returns 200 with thread response", func(t *testing.T) {
		now := time.Now().UTC().Truncate(time.Second)
		var gotThreadID, gotUserID, gotTitle string
		svc := &stubService{
			renameThreadFn: func(_ context.Context, tid, uid, title string) (db.Thread, error) {
				gotThreadID, gotUserID, gotTitle = tid, uid, title
				return db.Thread{
					ID:          tid,
					Title:       "Renamed Room",
					InviteToken: "tok-abc",
					CreatedBy:   uid,
					AiStatus:    threadssvc.AIStatusIdle,
					CreatedAt:   now.Add(-time.Hour),
					UpdatedAt:   now,
				}, nil
			},
		}

		req := withUser(
			httptest.NewRequest(http.MethodPatch, "/"+threadID, strings.NewReader(`{"title":"Renamed Room"}`)),
			userID,
		)
		rec := httptest.NewRecorder()
		NewMux(svc).ServeHTTP(rec, req)

		if rec.Code != http.StatusOK {
			t.Fatalf("status = %d, want %d: %s", rec.Code, http.StatusOK, rec.Body.String())
		}
		if gotThreadID != threadID || gotUserID != userID || gotTitle != "Renamed Room" {
			t.Fatalf("RenameThread called with (%q, %q, %q)", gotThreadID, gotUserID, gotTitle)
		}

		var got threadResponse
		if err := json.Unmarshal(rec.Body.Bytes(), &got); err != nil {
			t.Fatalf("unmarshal response: %v", err)
		}
		if got.ID != threadID || got.Title != "Renamed Room" || got.InviteToken != "tok-abc" {
			t.Fatalf("unexpected response: %+v", got)
		}
	})

	tests := []struct {
		name       string
		withAuth   bool
		path       string
		body       string
		svcErr     error
		wantStatus int
	}{
		{
			name:       "unauthorized when user missing from context",
			withAuth:   false,
			path:       "/" + threadID,
			body:       `{"title":"Renamed"}`,
			wantStatus: http.StatusUnauthorized,
		},
		{
			name:       "bad request on invalid thread uuid",
			withAuth:   true,
			path:       "/not-a-uuid",
			body:       `{"title":"Renamed"}`,
			wantStatus: http.StatusBadRequest,
		},
		{
			name:       "bad request on invalid JSON",
			withAuth:   true,
			path:       "/" + threadID,
			body:       `{invalid`,
			wantStatus: http.StatusBadRequest,
		},
		{
			name:       "bad request on trailing JSON data",
			withAuth:   true,
			path:       "/" + threadID,
			body:       `{"title":"A"}{"extra":1}`,
			wantStatus: http.StatusBadRequest,
		},
		{
			name:       "bad request on ErrInvalidInput",
			withAuth:   true,
			path:       "/" + threadID,
			body:       `{"title":"   "}`,
			svcErr:     threadssvc.ErrInvalidInput,
			wantStatus: http.StatusBadRequest,
		},
		{
			name:       "forbidden on ErrForbidden",
			withAuth:   true,
			path:       "/" + threadID,
			body:       `{"title":"Renamed"}`,
			svcErr:     threadssvc.ErrForbidden,
			wantStatus: http.StatusForbidden,
		},
		{
			name:       "not found on ErrNotFound",
			withAuth:   true,
			path:       "/" + threadID,
			body:       `{"title":"Renamed"}`,
			svcErr:     threadssvc.ErrNotFound,
			wantStatus: http.StatusNotFound,
		},
		{
			name:       "internal error on unexpected service failure",
			withAuth:   true,
			path:       "/" + threadID,
			body:       `{"title":"Renamed"}`,
			svcErr:     errors.New("db down"),
			wantStatus: http.StatusInternalServerError,
		},
	}

	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			svc := &stubService{
				renameThreadFn: func(context.Context, string, string, string) (db.Thread, error) {
					return db.Thread{}, tc.svcErr
				},
			}
			req := httptest.NewRequest(http.MethodPatch, tc.path, strings.NewReader(tc.body))
			if tc.withAuth {
				req = withUser(req, userID)
			}
			rec := httptest.NewRecorder()
			NewMux(svc).ServeHTTP(rec, req)

			if rec.Code != tc.wantStatus {
				t.Fatalf("status = %d, want %d: %s", rec.Code, tc.wantStatus, rec.Body.String())
			}
		})
	}
}

func TestRenameThreadIntegration(t *testing.T) {
	dsn := os.Getenv("TEST_DATABASE_URL")
	if dsn == "" {
		t.Skip("TEST_DATABASE_URL not set")
	}

	cfg := internal.DBConfig{DatabaseURL: dsn, DBMaxConns: 2, DBConnectTimeout: 5 * time.Second}
	pool, err := postgres.NewPool(t.Context(), cfg)
	if err != nil {
		t.Fatal(err)
	}
	defer pool.Close()

	queries := db.New(pool)
	owner, err := queries.CreateUser(t.Context(), fmt.Sprintf("test_rename_owner_%d", time.Now().UnixNano()))
	if err != nil {
		t.Fatal(err)
	}
	participant, err := queries.CreateUser(t.Context(), fmt.Sprintf("test_rename_member_%d", time.Now().UnixNano()))
	if err != nil {
		t.Fatal(err)
	}
	outsider, err := queries.CreateUser(t.Context(), fmt.Sprintf("test_rename_outsider_%d", time.Now().UnixNano()))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		_, _ = pool.Exec(context.Background(), "DELETE FROM users WHERE id IN ($1, $2, $3)", owner.ID, participant.ID, outsider.ID)
	})

	store := threadssvc.NewPostgresStore(pool, queries)
	svc := threadssvc.NewService(store, ws.NewNoopBroadcaster(), ai.NewNoopEnqueuer())

	thread, err := svc.CreateThread(t.Context(), owner.ID, "Original Title")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		_, _ = pool.Exec(context.Background(), "DELETE FROM threads WHERE id = $1", thread.ID)
	})
	if _, err := svc.JoinThread(t.Context(), participant.ID, thread.InviteToken); err != nil {
		t.Fatal(err)
	}

	mux := handlers.Assemble(handlers.RouteGroup{
		Prefix:  "/threads",
		Handler: testAuthMiddleware(NewMux(svc)),
	})

	// Outsider is rejected with 403.
	outsiderReq := httptest.NewRequest(http.MethodPatch, "/threads/"+thread.ID, strings.NewReader(`{"title":"Hacked"}`))
	outsiderReq.Header.Set(testUserHeader, outsider.ID)
	outsiderRec := httptest.NewRecorder()
	mux.ServeHTTP(outsiderRec, outsiderReq)
	if outsiderRec.Code != http.StatusForbidden {
		t.Fatalf("outsider status = %d, want 403", outsiderRec.Code)
	}

	// Non-creator participant can rename, preserving updated_at.
	renameReq := httptest.NewRequest(http.MethodPatch, "/threads/"+thread.ID, strings.NewReader(`{"title":"  Sprint Retro  "}`))
	renameReq.Header.Set(testUserHeader, participant.ID)
	renameRec := httptest.NewRecorder()
	mux.ServeHTTP(renameRec, renameReq)
	if renameRec.Code != http.StatusOK {
		t.Fatalf("participant status = %d, want 200: %s", renameRec.Code, renameRec.Body.String())
	}

	var got threadResponse
	if err := json.Unmarshal(renameRec.Body.Bytes(), &got); err != nil {
		t.Fatal(err)
	}
	if got.Title != "Sprint Retro" {
		t.Fatalf("title = %q, want Sprint Retro", got.Title)
	}
	if !got.UpdatedAt.Equal(thread.UpdatedAt) {
		t.Fatalf("updatedAt changed from %v to %v, want preserved", thread.UpdatedAt, got.UpdatedAt)
	}
}
