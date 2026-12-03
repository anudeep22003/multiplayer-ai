package ai

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"

	"github.com/aws/aws-sdk-go-v2/aws"
	"github.com/aws/aws-sdk-go-v2/service/sqs"
)

// Job is the SQS FIFO message payload representing one AI generation turn.
// MessageGroupId is ThreadID and MessageDeduplicationId is MessageID.
type Job struct {
	ThreadID  string `json:"threadId"`
	MessageID string `json:"messageId"`
}

// Enqueuer submits AI generation jobs to an async work queue.
type Enqueuer interface {
	Enqueue(ctx context.Context, job Job) error
}

// SQSSender is the narrow AWS SQS client interface consumed by SQSEnqueuer.
// It is satisfied directly by *sqs.Client.
type SQSSender interface {
	SendMessage(ctx context.Context, params *sqs.SendMessageInput, optFns ...func(*sqs.Options)) (*sqs.SendMessageOutput, error)
}

// SQSEnqueuer dispatches AI jobs to an SQS FIFO queue partitioned by threadId
// and deduplicated by messageId.
type SQSEnqueuer struct {
	queueURL string
	client   SQSSender
}

// NewSQSEnqueuer constructs an SQSEnqueuer targeting queueURL via client.
func NewSQSEnqueuer(queueURL string, client SQSSender) *SQSEnqueuer {
	return &SQSEnqueuer{
		queueURL: queueURL,
		client:   client,
	}
}

// Enqueue validates job fields, serializes job to JSON, and sends it to SQS FIFO.
func (e *SQSEnqueuer) Enqueue(ctx context.Context, job Job) error {
	if e.queueURL == "" {
		return errors.New("ai queue url is required")
	}
	if job.ThreadID == "" || job.MessageID == "" {
		return errors.New("job threadId and messageId are required")
	}

	body, err := json.Marshal(job)
	if err != nil {
		return fmt.Errorf("marshal ai job: %w", err)
	}

	_, err = e.client.SendMessage(ctx, &sqs.SendMessageInput{
		QueueUrl:               aws.String(e.queueURL),
		MessageBody:            aws.String(string(body)),
		MessageGroupId:         aws.String(job.ThreadID),
		MessageDeduplicationId: aws.String(job.MessageID),
	})
	if err != nil {
		return fmt.Errorf("send sqs ai job: %w", err)
	}
	return nil
}

// NoopEnqueuer logs enqueue calls without performing network I/O.
// Used by cmd/server locally and unit tests.
type NoopEnqueuer struct{}

// NewNoopEnqueuer returns an Enqueuer that logs and discards jobs.
func NewNoopEnqueuer() *NoopEnqueuer {
	return &NoopEnqueuer{}
}

// Enqueue logs the job attempt and returns nil.
func (e *NoopEnqueuer) Enqueue(_ context.Context, job Job) error {
	slog.Info("noop ai enqueue",
		"threadId", job.ThreadID,
		"messageId", job.MessageID,
	)
	return nil
}
