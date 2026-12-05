package ai

import "time"

const (
	EventStreamStarted   = "ai_stream_started"
	EventStreamChunk     = "ai_stream_chunk"
	EventStreamCompleted = "ai_stream_completed"
	EventStreamFailed    = "ai_stream_failed"
)

// CompletedMessage mirrors the flat JSON message contract returned by REST endpoints.
type CompletedMessage struct {
	ID             string    `json:"id"`
	ThreadID       string    `json:"threadId"`
	Role           string    `json:"role"`
	SenderID       *string   `json:"senderId"`
	SenderUsername *string   `json:"senderUsername"`
	Model          *string   `json:"model"`
	Status         string    `json:"status"`
	Seq            int32     `json:"seq"`
	Content        string    `json:"content"`
	CreatedAt      time.Time `json:"createdAt"`
}

type StreamStartedEvent struct {
	Type      string    `json:"type"`
	ThreadID  string    `json:"threadId"`
	MessageID string    `json:"messageId"`
	Model     string    `json:"model"`
	CreatedAt time.Time `json:"createdAt"`
}

type StreamChunkEvent struct {
	Type      string `json:"type"`
	ThreadID  string `json:"threadId"`
	MessageID string `json:"messageId"`
	Delta     string `json:"delta"`
	Seq       int32  `json:"seq"`
}

type StreamCompletedEvent struct {
	Type     string           `json:"type"`
	ThreadID string           `json:"threadId"`
	Message  CompletedMessage `json:"message"`
}

type StreamFailedEvent struct {
	Type      string `json:"type"`
	ThreadID  string `json:"threadId"`
	MessageID string `json:"messageId"`
	Error     string `json:"error"`
}
