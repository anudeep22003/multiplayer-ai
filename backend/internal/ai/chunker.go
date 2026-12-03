package ai

import (
	"context"
	"strings"
	"time"
)

// DefaultFlushInterval is the WebSocket coalescing cadence for streamed AI tokens.
const DefaultFlushInterval = 75 * time.Millisecond

// batchTokens coalesces tokens arriving on tokens and invokes onFlush(delta, seq)
// every interval whenever non-empty, performing a final flush on channel close.
func batchTokens(
	ctx context.Context,
	tokens <-chan string,
	interval time.Duration,
	onFlush func(delta string, seq int32) error,
) (fullContent string, lastSeq int32, err error) {
	if interval <= 0 {
		interval = DefaultFlushInterval
	}

	ticker := time.NewTicker(interval)
	defer ticker.Stop()

	var pending strings.Builder
	var full strings.Builder
	var seq int32

	flush := func() error {
		if pending.Len() == 0 {
			return nil
		}
		seq++
		delta := pending.String()
		pending.Reset()
		return onFlush(delta, seq)
	}

	for {
		select {
		case <-ctx.Done():
			return full.String(), seq, ctx.Err()
		case tok, ok := <-tokens:
			if !ok {
				if err := flush(); err != nil {
					return full.String(), seq, err
				}
				return full.String(), seq, nil
			}
			if tok == "" {
				continue
			}
			pending.WriteString(tok)
			full.WriteString(tok)
		case <-ticker.C:
			if err := flush(); err != nil {
				return full.String(), seq, err
			}
		}
	}
}
