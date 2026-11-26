package threads

import (
	"context"
	"errors"
	"strings"
	"testing"
	"time"

	"github.com/anudeep22003/multiplayer-ai/internal/db"
	"github.com/anudeep22003/multiplayer-ai/internal/ws"
)

type stubStore struct {
	createThreadFn func(ctx context.Context, title, inviteToken, userID string) (db.Thread, error)
}

func (s *stubStore) CreateThreadWithParticipant(ctx context.Context, title, inviteToken, userID string) (db.Thread, error) {
	return s.createThreadFn(ctx, title, inviteToken, userID)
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

		svc := NewService(store, ws.NewNoopBroadcaster())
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

		svc := NewService(store, ws.NewNoopBroadcaster())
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

		svc := NewService(store, ws.NewNoopBroadcaster())
		if _, err := svc.CreateThread(context.Background(), "user-1", "Chat"); !errors.Is(err, wantErr) {
			t.Fatalf("error = %v, want %v", err, wantErr)
		}
	})
}
