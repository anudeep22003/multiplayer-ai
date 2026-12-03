package main

import (
	"context"
	"errors"
	"testing"

	"github.com/anudeep22003/multiplayer-ai/internal/ai"
	"github.com/aws/aws-lambda-go/events"
)

type stubProcessor struct {
	jobs []ai.Job
	err  error
}

func (s *stubProcessor) ProcessJob(_ context.Context, job ai.Job) error {
	s.jobs = append(s.jobs, job)
	return s.err
}

func TestWorkerLambdaHandler(t *testing.T) {
	t.Parallel()

	t.Run("processes valid SQS records and drops malformed payloads", func(t *testing.T) {
		t.Parallel()

		proc := &stubProcessor{}
		h := newHandler(proc)

		err := h(context.Background(), events.SQSEvent{
			Records: []events.SQSMessage{
				{MessageId: "bad-json", Body: `{not json`},
				{MessageId: "missing-id", Body: `{"threadId":"t-1"}`},
				{MessageId: "good", Body: `{"threadId":"t-1","messageId":"m-1"}`},
			},
		})
		if err != nil {
			t.Fatalf("handler unexpected error: %v", err)
		}
		if len(proc.jobs) != 1 || proc.jobs[0] != (ai.Job{ThreadID: "t-1", MessageID: "m-1"}) {
			t.Fatalf("processed jobs = %+v", proc.jobs)
		}
	})

	t.Run("propagates processor error", func(t *testing.T) {
		t.Parallel()

		wantErr := errors.New("db unavailable")
		proc := &stubProcessor{err: wantErr}
		h := newHandler(proc)

		err := h(context.Background(), events.SQSEvent{
			Records: []events.SQSMessage{
				{MessageId: "r-1", Body: `{"threadId":"t-1","messageId":"m-1"}`},
			},
		})
		if !errors.Is(err, wantErr) {
			t.Fatalf("err = %v, want %v", err, wantErr)
		}
	})
}
