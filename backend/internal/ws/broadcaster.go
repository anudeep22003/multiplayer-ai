package ws

import (
	"context"
	"log/slog"
)

// Broadcaster pushes serialized real-time events to all active WebSocket
// connections subscribed to a thread.
type Broadcaster interface {
	BroadcastToThread(ctx context.Context, threadID string, payload []byte) error
}

// NoopBroadcaster logs broadcast calls without performing network I/O.
type NoopBroadcaster struct{}

// NewNoopBroadcaster returns a Broadcaster that logs and discards events.
func NewNoopBroadcaster() *NoopBroadcaster {
	return &NoopBroadcaster{}
}

// BroadcastToThread logs the broadcast attempt and returns nil.
func (b *NoopBroadcaster) BroadcastToThread(_ context.Context, threadID string, payload []byte) error {
	slog.Info("noop broadcast",
		"threadId", threadID,
		"bytes", len(payload),
	)
	return nil
}
