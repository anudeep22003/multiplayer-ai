package ai

import (
	"context"
	"errors"
	"strings"
	"testing"
	"time"
)

func TestMockProvider_Stream(t *testing.T) {
	t.Parallel()

	t.Run("streams deterministic text incorporating latest user prompt", func(t *testing.T) {
		t.Parallel()

		p := NewMockProvider(time.Millisecond)
		if p.ModelName() != DefaultModelName {
			t.Fatalf("ModelName() = %q, want %q", p.ModelName(), DefaultModelName)
		}

		user := "alice"
		tokensCh, errCh := p.Stream(context.Background(), []HistoryMessage{
			{Role: "user", SenderUsername: &user, Content: "explain SQS FIFO"},
		})

		var sb strings.Builder
		for tok := range tokensCh {
			sb.WriteString(tok)
		}
		if err := <-errCh; err != nil {
			t.Fatalf("Stream() unexpected error: %v", err)
		}

		got := sb.String()
		if !strings.Contains(got, "Here is a shared AI response") {
			t.Errorf("streamed content missing base text: %q", got)
		}
		if !strings.Contains(got, "explain SQS FIFO") {
			t.Errorf("streamed content missing user prompt echo: %q", got)
		}
	})

	t.Run("stops cleanly on context cancellation", func(t *testing.T) {
		t.Parallel()

		p := NewMockProvider(50 * time.Millisecond)
		ctx, cancel := context.WithCancel(context.Background())

		tokensCh, errCh := p.Stream(ctx, nil)
		// Read first token then cancel before the next interval completes.
		<-tokensCh
		cancel()

		for range tokensCh {
		}
		if err := <-errCh; !errors.Is(err, context.Canceled) {
			t.Fatalf("err = %v, want %v", err, context.Canceled)
		}
	})
}
