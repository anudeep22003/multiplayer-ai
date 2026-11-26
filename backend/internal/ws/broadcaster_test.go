package ws

import (
	"context"
	"testing"
)

func TestNoopBroadcaster(t *testing.T) {
	var b Broadcaster = NewNoopBroadcaster()
	if err := b.BroadcastToThread(context.Background(), "thread-123", []byte(`{"type":"user_message_created"}`)); err != nil {
		t.Fatalf("BroadcastToThread() error = %v, want nil", err)
	}
}
