package threads

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/anudeep22003/multiplayer-ai/internal"
	"github.com/anudeep22003/multiplayer-ai/internal/db"
	"github.com/anudeep22003/multiplayer-ai/internal/handlers"
	"github.com/anudeep22003/multiplayer-ai/internal/postgres"
	threadssvc "github.com/anudeep22003/multiplayer-ai/internal/threads"
	"github.com/anudeep22003/multiplayer-ai/internal/ws"
)

type stubService struct {
	createThreadFn func(ctx context.Context, userID, title string) (db.Thread, error)
}

func (s *stubService) CreateThread(ctx context.Context, userID, title string) (db.Thread, error) {
	return s.createThreadFn(ctx, userID, title)
}

func withUser(req *http.Request, userID string) *http.Request {
	return req.WithContext(handlers.WithUserID(req.Context(), userID))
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
		if got.ID == "" || got.Title != "Sprint Planning" || got.InviteToken != "abc123token" || got.CreatedBy != userID {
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

	cfg := internal.Config{DatabaseURL: dsn, DBMaxConns: 2, DBConnectTimeout: 5 * time.Second}
	pool, err := postgres.NewPool(t.Context(), &cfg)
	if err != nil {
		t.Fatal(err)
	}
	defer pool.Close()

	queries := db.New(pool)
	user, err := queries.UpsertUser(t.Context(), fmt.Sprintf("test_create_thread_%d", time.Now().UnixNano()))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		_, _ = pool.Exec(context.Background(), "DELETE FROM users WHERE id = $1", user.ID)
	})

	store := threadssvc.NewPostgresStore(pool, queries)
	svc := threadssvc.NewService(store, ws.NewNoopBroadcaster())
	mux := handlers.Assemble(handlers.RouteGroup{
		Prefix:  "/threads",
		Handler: handlers.Chain(handlers.DevUserMiddleware, handlers.RequireUser)(NewMux(svc)),
	})

	req := httptest.NewRequest(http.MethodPost, "/threads", strings.NewReader(`{"title":"Integration Thread"}`))
	req.Header.Set("X-Dev-User-Id", user.ID)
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
