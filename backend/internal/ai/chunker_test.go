package ai

import (
	"context"
	"errors"
	"testing"
	"time"
)

func TestBatchTokens(t *testing.T) {
	t.Parallel()

	t.Run("coalesces burst tokens per tick, skips empty ticks, and flushes tail", func(t *testing.T) {
		t.Parallel()

		tokens := make(chan string)
		type flush struct {
			delta string
			seq   int32
		}
		var flushes []flush

		go func() {
			defer close(tokens)
			tokens <- "Hello"
			tokens <- " "
			tokens <- "world"
			// Pause long enough for at least one tick to flush "Hello world",
			// plus an empty tick that must not emit a chunk.
			time.Sleep(35 * time.Millisecond)
			tokens <- "!"
		}()

		full, lastSeq, err := batchTokens(
			context.Background(),
			tokens,
			10*time.Millisecond,
			func(delta string, seq int32) error {
				flushes = append(flushes, flush{delta: delta, seq: seq})
				return nil
			},
		)
		if err != nil {
			t.Fatalf("batchTokens() error = %v", err)
		}
		if full != "Hello world!" {
			t.Fatalf("fullContent = %q, want %q", full, "Hello world!")
		}
		if len(flushes) != 2 {
			t.Fatalf("flushes = %+v, want 2 non-empty chunks", flushes)
		}
		if flushes[0].delta != "Hello world" || flushes[0].seq != 1 {
			t.Errorf("flush[0] = %+v, want {Hello world, 1}", flushes[0])
		}
		if flushes[1].delta != "!" || flushes[1].seq != 2 {
			t.Errorf("flush[1] = %+v, want {!, 2}", flushes[1])
		}
		if lastSeq != 2 {
			t.Errorf("lastSeq = %d, want 2", lastSeq)
		}
	})

	t.Run("handles empty stream without flushing", func(t *testing.T) {
		t.Parallel()

		tokens := make(chan string)
		close(tokens)

		calls := 0
		full, lastSeq, err := batchTokens(context.Background(), tokens, 10*time.Millisecond, func(string, int32) error {
			calls++
			return nil
		})
		if err != nil || full != "" || lastSeq != 0 || calls != 0 {
			t.Fatalf("got (%q, %d, %v, calls=%d), want empty zero result", full, lastSeq, err, calls)
		}
	})

	t.Run("propagates onFlush error", func(t *testing.T) {
		t.Parallel()

		wantErr := errors.New("flush failed")
		tokens := make(chan string, 1)
		tokens <- "abc"
		close(tokens)

		_, _, err := batchTokens(context.Background(), tokens, 10*time.Millisecond, func(string, int32) error {
			return wantErr
		})
		if !errors.Is(err, wantErr) {
			t.Fatalf("err = %v, want %v", err, wantErr)
		}
	})

	t.Run("aborts on context cancellation", func(t *testing.T) {
		t.Parallel()

		ctx, cancel := context.WithCancel(context.Background())
		tokens := make(chan string)
		cancel()

		_, _, err := batchTokens(ctx, tokens, 10*time.Millisecond, func(string, int32) error {
			return nil
		})
		if !errors.Is(err, context.Canceled) {
			t.Fatalf("err = %v, want %v", err, context.Canceled)
		}
	})
}
