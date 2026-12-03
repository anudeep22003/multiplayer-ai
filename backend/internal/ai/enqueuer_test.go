package ai

import (
	"context"
	"encoding/json"
	"errors"
	"testing"

	"github.com/aws/aws-sdk-go-v2/aws"
	"github.com/aws/aws-sdk-go-v2/service/sqs"
)

type stubSQSSender struct {
	inputs []*sqs.SendMessageInput
	err    error
}

func (s *stubSQSSender) SendMessage(_ context.Context, params *sqs.SendMessageInput, _ ...func(*sqs.Options)) (*sqs.SendMessageOutput, error) {
	s.inputs = append(s.inputs, params)
	if s.err != nil {
		return nil, s.err
	}
	return &sqs.SendMessageOutput{MessageId: aws.String("sqs-msg-1")}, nil
}

func TestSQSEnqueuer_Enqueue(t *testing.T) {
	t.Parallel()

	t.Run("sends JSON job with threadId group and messageId dedup", func(t *testing.T) {
		t.Parallel()

		sender := &stubSQSSender{}
		enqueuer := NewSQSEnqueuer("https://sqs.us-east-2.amazonaws.com/123456789012/AiJobs.fifo", sender)
		job := Job{ThreadID: "thread-1", MessageID: "msg-1"}

		if err := enqueuer.Enqueue(context.Background(), job); err != nil {
			t.Fatalf("Enqueue() unexpected error: %v", err)
		}

		if len(sender.inputs) != 1 {
			t.Fatalf("SendMessage calls = %d, want 1", len(sender.inputs))
		}
		got := sender.inputs[0]
		if aws.ToString(got.QueueUrl) != "https://sqs.us-east-2.amazonaws.com/123456789012/AiJobs.fifo" {
			t.Errorf("QueueUrl = %q", aws.ToString(got.QueueUrl))
		}
		if aws.ToString(got.MessageGroupId) != "thread-1" {
			t.Errorf("MessageGroupId = %q, want %q", aws.ToString(got.MessageGroupId), "thread-1")
		}
		if aws.ToString(got.MessageDeduplicationId) != "msg-1" {
			t.Errorf("MessageDeduplicationId = %q, want %q", aws.ToString(got.MessageDeduplicationId), "msg-1")
		}

		var decoded Job
		if err := json.Unmarshal([]byte(aws.ToString(got.MessageBody)), &decoded); err != nil {
			t.Fatalf("unmarshal MessageBody: %v", err)
		}
		if decoded != job {
			t.Errorf("decoded job = %+v, want %+v", decoded, job)
		}
	})

	t.Run("rejects empty queue url or missing job IDs", func(t *testing.T) {
		t.Parallel()

		sender := &stubSQSSender{}
		if err := NewSQSEnqueuer("", sender).Enqueue(context.Background(), Job{ThreadID: "t", MessageID: "m"}); err == nil {
			t.Fatal("expected error for empty queueURL")
		}
		if err := NewSQSEnqueuer("https://sqs.example/q.fifo", sender).Enqueue(context.Background(), Job{ThreadID: "", MessageID: "m"}); err == nil {
			t.Fatal("expected error for empty ThreadID")
		}
		if err := NewSQSEnqueuer("https://sqs.example/q.fifo", sender).Enqueue(context.Background(), Job{ThreadID: "t", MessageID: ""}); err == nil {
			t.Fatal("expected error for empty MessageID")
		}
		if len(sender.inputs) != 0 {
			t.Fatalf("expected 0 SQS calls on validation failure, got %d", len(sender.inputs))
		}
	})

	t.Run("propagates SQS client errors", func(t *testing.T) {
		t.Parallel()

		wantErr := errors.New("sqs unavailable")
		sender := &stubSQSSender{err: wantErr}
		enqueuer := NewSQSEnqueuer("https://sqs.example/q.fifo", sender)

		err := enqueuer.Enqueue(context.Background(), Job{ThreadID: "t-1", MessageID: "m-1"})
		if !errors.Is(err, wantErr) {
			t.Fatalf("err = %v, want %v", err, wantErr)
		}
	})
}
