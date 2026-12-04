package ai

import (
	"context"
	"encoding/json"
	"errors"
	"log/slog"
	"time"

	"github.com/anudeep22003/multiplayer-ai/internal/ws"
)

const (
	defaultStreamTimeout   = 90 * time.Second
	workerBroadcastTimeout = 5 * time.Second
	workerCleanupTimeout   = 5 * time.Second
	publicStreamFailureMsg = "AI response generation failed"
)

// Worker executes queued AI generation jobs and broadcasts streaming updates over ws.Broadcaster.
type Worker struct {
	store         Store
	provider      Provider
	broadcaster   ws.Broadcaster
	flushInterval time.Duration
	streamTimeout time.Duration
}

// NewWorker constructs a Worker with the default 75ms WebSocket chunk flush interval
// and a 90s LLM stream deadline so cleanup headroom remains inside a 120s Lambda invocation.
func NewWorker(store Store, provider Provider, broadcaster ws.Broadcaster) *Worker {
	return &Worker{
		store:         store,
		provider:      provider,
		broadcaster:   broadcaster,
		flushInterval: DefaultFlushInterval,
		streamTimeout: defaultStreamTimeout,
	}
}

// WithStreamTimeout overrides the maximum duration allowed for a single provider stream.
func (w *Worker) WithStreamTimeout(d time.Duration) *Worker {
	if d > 0 {
		w.streamTimeout = d
	}
	return w
}

// ProcessJob executes a single queued AI job if messageID is still the active fenced lock owner.
func (w *Worker) ProcessJob(ctx context.Context, job Job) error {
	if job.ThreadID == "" || job.MessageID == "" {
		return errors.New("job threadId and messageId are required")
	}

	claimed, owned, err := w.store.ClaimStreamingMessage(ctx, job.ThreadID, job.MessageID)
	if err != nil {
		return err
	}
	if !owned {
		slog.Info("ignoring stale or already-claimed ai job",
			"threadId", job.ThreadID,
			"messageId", job.MessageID,
		)
		return nil
	}

	history, err := w.store.ListMessageHistory(ctx, job.ThreadID, job.MessageID)
	if err != nil {
		w.failAndNotify(job, err)
		return nil
	}

	model := w.provider.ModelName()
	if claimed.Model != nil && *claimed.Model != "" {
		model = *claimed.Model
	}

	w.broadcastJSON(ctx, job.ThreadID, EventStreamStarted, StreamStartedEvent{
		Type:      EventStreamStarted,
		ThreadID:  job.ThreadID,
		MessageID: job.MessageID,
		Model:     model,
		CreatedAt: claimed.CreatedAt,
	})

	streamCtx, cancel := context.WithTimeout(ctx, w.streamTimeout)
	defer cancel()

	tokensCh, errCh := w.provider.Stream(streamCtx, history)
	fullContent, lastSeq, batchErr := batchTokens(streamCtx, tokensCh, w.flushInterval, func(delta string, seq int32) error {
		w.broadcastJSON(streamCtx, job.ThreadID, EventStreamChunk, StreamChunkEvent{
			Type:      EventStreamChunk,
			ThreadID:  job.ThreadID,
			MessageID: job.MessageID,
			Delta:     delta,
			Seq:       seq,
		})
		return nil
	})
	streamErr := <-errCh

	if streamErr != nil || batchErr != nil {
		cause := streamErr
		if cause == nil {
			cause = batchErr
		}
		w.failAndNotify(job, cause)
		return nil
	}

	completed, committed, err := w.store.CompleteStreamingMessage(ctx, job.ThreadID, job.MessageID, fullContent, lastSeq)
	if err != nil {
		w.failAndNotify(job, err)
		return nil
	}
	if !committed {
		slog.Warn("ai worker fenced out before commit; dropping completion",
			"threadId", job.ThreadID,
			"messageId", job.MessageID,
		)
		return nil
	}

	w.broadcastJSON(ctx, job.ThreadID, EventStreamCompleted, StreamCompletedEvent{
		Type:     EventStreamCompleted,
		ThreadID: job.ThreadID,
		Message:  completed,
	})
	return nil
}

func (w *Worker) failAndNotify(job Job, cause error) {
	slog.Error("ai job failed",
		"threadId", job.ThreadID,
		"messageId", job.MessageID,
		"err", cause,
	)

	cleanupCtx, cancel := context.WithTimeout(context.Background(), workerCleanupTimeout)
	defer cancel()

	owned, err := w.store.FailStreamingMessage(cleanupCtx, job.ThreadID, job.MessageID)
	if err != nil {
		slog.Error("fail streaming message cleanup failed",
			"threadId", job.ThreadID,
			"messageId", job.MessageID,
			"err", err,
		)
		return
	}
	if !owned {
		slog.Warn("fenced zombie worker suppressed ai_stream_failed broadcast",
			"threadId", job.ThreadID,
			"messageId", job.MessageID,
		)
		return
	}

	w.broadcastJSON(cleanupCtx, job.ThreadID, EventStreamFailed, StreamFailedEvent{
		Type:      EventStreamFailed,
		ThreadID:  job.ThreadID,
		MessageID: job.MessageID,
		Error:     publicStreamFailureMsg,
	})
}

func (w *Worker) broadcastJSON(ctx context.Context, threadID, eventType string, event any) {
	if w.broadcaster == nil {
		return
	}

	payload, err := json.Marshal(event)
	if err != nil {
		slog.Error("marshal ai ws event", "type", eventType, "threadId", threadID, "err", err)
		return
	}

	bctx, cancel := context.WithTimeout(ctx, workerBroadcastTimeout)
	defer cancel()

	if err := w.broadcaster.BroadcastToThread(bctx, threadID, payload); err != nil {
		slog.Error("broadcast ai ws event failed", "type", eventType, "threadId", threadID, "err", err)
	}
}
