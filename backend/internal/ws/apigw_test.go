package ws

import (
	"bytes"
	"context"
	"errors"
	"sync"
	"testing"

	"github.com/aws/aws-sdk-go-v2/aws"
	"github.com/aws/aws-sdk-go-v2/service/apigatewaymanagementapi"
	apigwtypes "github.com/aws/aws-sdk-go-v2/service/apigatewaymanagementapi/types"
)

type stubThreadConnectionStore struct {
	mu      sync.Mutex
	connIDs []string
	listErr error
	deleted [][2]string
	delErr  error
}

func (s *stubThreadConnectionStore) ListActiveConnectionIDsByThreadID(_ context.Context, _ string) ([]string, error) {
	return s.connIDs, s.listErr
}

func (s *stubThreadConnectionStore) DeleteConnection(_ context.Context, threadID, connectionID string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.deleted = append(s.deleted, [2]string{threadID, connectionID})
	return s.delErr
}

type stubConnectionPoster struct {
	mu       sync.Mutex
	posted   map[string][]byte
	errByID  map[string]error
}

func (p *stubConnectionPoster) PostToConnection(_ context.Context, params *apigatewaymanagementapi.PostToConnectionInput, _ ...func(*apigatewaymanagementapi.Options)) (*apigatewaymanagementapi.PostToConnectionOutput, error) {
	id := aws.ToString(params.ConnectionId)
	p.mu.Lock()
	if p.posted == nil {
		p.posted = make(map[string][]byte)
	}
	p.posted[id] = append([]byte(nil), params.Data...)
	err := p.errByID[id]
	p.mu.Unlock()
	if err != nil {
		return nil, err
	}
	return &apigatewaymanagementapi.PostToConnectionOutput{}, nil
}

func TestAPIGWBroadcasterFanOutAndCleanup(t *testing.T) {
	payload := []byte(`{"type":"user_message_created","threadId":"t-1"}`)

	t.Run("fans out to all active connections", func(t *testing.T) {
		store := &stubThreadConnectionStore{connIDs: []string{"c-1", "c-2", "c-3"}}
		poster := &stubConnectionPoster{}

		b := NewAPIGWBroadcaster(store, poster)
		if err := b.BroadcastToThread(context.Background(), "t-1", payload); err != nil {
			t.Fatalf("BroadcastToThread() error = %v", err)
		}

		for _, id := range store.connIDs {
			got, ok := poster.posted[id]
			if !ok {
				t.Fatalf("connection %q did not receive payload", id)
			}
			if !bytes.Equal(got, payload) {
				t.Fatalf("connection %q payload = %s, want %s", id, got, payload)
			}
		}
		if len(store.deleted) != 0 {
			t.Fatalf("expected no deletes, got %v", store.deleted)
		}
	})

	t.Run("deletes 410 Gone connection without aborting sibling deliveries", func(t *testing.T) {
		store := &stubThreadConnectionStore{connIDs: []string{"c-active", "c-stale", "c-transient-err"}}
		poster := &stubConnectionPoster{
			errByID: map[string]error{
				"c-stale":         &apigwtypes.GoneException{Message: aws.String("gone")},
				"c-transient-err": errors.New("network timeout"),
			},
		}

		b := NewAPIGWBroadcaster(store, poster)
		if err := b.BroadcastToThread(context.Background(), "t-1", payload); err != nil {
			t.Fatalf("BroadcastToThread() error = %v", err)
		}

		if !bytes.Equal(poster.posted["c-active"], payload) {
			t.Fatalf("active connection did not receive payload")
		}
		if len(store.deleted) != 1 || store.deleted[0] != [2]string{"t-1", "c-stale"} {
			t.Fatalf("deleted = %v, want [[t-1 c-stale]]", store.deleted)
		}
	})

	t.Run("propagates store ListByThread error", func(t *testing.T) {
		wantErr := errors.New("ddb unavailable")
		store := &stubThreadConnectionStore{listErr: wantErr}
		b := NewAPIGWBroadcaster(store, &stubConnectionPoster{})

		if err := b.BroadcastToThread(context.Background(), "t-1", payload); !errors.Is(err, wantErr) {
			t.Fatalf("error = %v, want %v", err, wantErr)
		}
	})
}
