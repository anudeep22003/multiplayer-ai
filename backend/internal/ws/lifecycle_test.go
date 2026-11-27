package ws

import (
	"context"
	"errors"
	"testing"
	"time"

	"github.com/anudeep22003/multiplayer-ai/internal/db"
)

type stubLifecycleStore struct {
	putFn    func(ctx context.Context, threadID, connectionID, userID string, expireAt int64) error
	deleteFn func(ctx context.Context, connectionID string) error
}

func (s *stubLifecycleStore) Put(ctx context.Context, threadID, connectionID, userID string, expireAt int64) error {
	return s.putFn(ctx, threadID, connectionID, userID, expireAt)
}

func (s *stubLifecycleStore) DeleteByConnectionID(ctx context.Context, connectionID string) error {
	return s.deleteFn(ctx, connectionID)
}

type stubParticipantChecker struct {
	fn func(ctx context.Context, arg db.IsThreadParticipantParams) (bool, error)
}

func (p *stubParticipantChecker) IsThreadParticipant(ctx context.Context, arg db.IsThreadParticipantParams) (bool, error) {
	return p.fn(ctx, arg)
}

func TestLifecycleConnect(t *testing.T) {
	const (
		validThreadID = "a035565a-896f-4fdf-9b5a-185e78fb0128"
		validUserID   = "b035565a-896f-4fdf-9b5a-185e78fb0128"
		connID        = "conn-abc"
	)

	t.Run("missing or invalid UUIDs return ErrUnauthorized", func(t *testing.T) {
		l := NewLifecycle(&stubLifecycleStore{}, &stubParticipantChecker{})
		cases := []struct {
			connID, threadID, userID string
		}{
			{"", validThreadID, validUserID},
			{connID, "", validUserID},
			{connID, validThreadID, ""},
			{connID, "not-a-uuid", validUserID},
			{connID, validThreadID, "not-a-uuid"},
		}
		for _, tc := range cases {
			if err := l.Connect(context.Background(), tc.connID, tc.threadID, tc.userID); !errors.Is(err, ErrUnauthorized) {
				t.Errorf("Connect(%q, %q, %q) = %v, want %v", tc.connID, tc.threadID, tc.userID, err, ErrUnauthorized)
			}
		}
	})

	t.Run("non-participant returns ErrForbidden", func(t *testing.T) {
		l := NewLifecycle(
			&stubLifecycleStore{},
			&stubParticipantChecker{
				fn: func(context.Context, db.IsThreadParticipantParams) (bool, error) {
					return false, nil
				},
			},
		)
		if err := l.Connect(context.Background(), connID, validThreadID, validUserID); !errors.Is(err, ErrForbidden) {
			t.Fatalf("Connect() = %v, want %v", err, ErrForbidden)
		}
	})

	t.Run("valid participant writes connection with 2h expireAt TTL", func(t *testing.T) {
		fixedNow := time.Date(2026, 11, 27, 16, 0, 0, 0, time.UTC)
		wantExpireAt := fixedNow.Add(defaultConnectionTTL).Unix()

		var gotThread, gotConn, gotUser string
		var gotExpire int64
		store := &stubLifecycleStore{
			putFn: func(_ context.Context, threadID, connectionID, userID string, expireAt int64) error {
				gotThread, gotConn, gotUser, gotExpire = threadID, connectionID, userID, expireAt
				return nil
			},
		}
		checker := &stubParticipantChecker{
			fn: func(_ context.Context, arg db.IsThreadParticipantParams) (bool, error) {
				if arg.ThreadID != validThreadID || arg.UserID != validUserID {
					t.Fatalf("unexpected participant check: %+v", arg)
				}
				return true, nil
			},
		}

		l := NewLifecycle(store, checker)
		l.now = func() time.Time { return fixedNow }

		if err := l.Connect(context.Background(), connID, validThreadID, validUserID); err != nil {
			t.Fatalf("Connect() error = %v", err)
		}
		if gotThread != validThreadID || gotConn != connID || gotUser != validUserID || gotExpire != wantExpireAt {
			t.Fatalf("Put got (%q, %q, %q, %d), want (%q, %q, %q, %d)",
				gotThread, gotConn, gotUser, gotExpire,
				validThreadID, connID, validUserID, wantExpireAt,
			)
		}
	})
}

func TestLifecycleDisconnect(t *testing.T) {
	var gotConnID string
	store := &stubLifecycleStore{
		deleteFn: func(_ context.Context, connectionID string) error {
			gotConnID = connectionID
			return nil
		},
	}

	l := NewLifecycle(store, nil)
	if err := l.Disconnect(context.Background(), "conn-xyz"); err != nil {
		t.Fatalf("Disconnect() error = %v", err)
	}
	if gotConnID != "conn-xyz" {
		t.Fatalf("DeleteByConnectionID got %q, want %q", gotConnID, "conn-xyz")
	}
}
