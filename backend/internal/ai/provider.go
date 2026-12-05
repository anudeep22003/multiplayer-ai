package ai

import (
	"context"
	"fmt"
	"strings"
	"time"
)

const DefaultModelName = "mock-v1"

var mockResponseWords = []string{
	"Here", "is", "a", "shared", "AI", "response", "streamed", "live",
	"to", "everyone", "in", "this", "thread.", "Each", "word", "arrives",
	"as", "tokens", "and", "coalesces", "into", "75ms", "WebSocket",
	"chunks", "before", "persisting", "to", "PostgreSQL.",
}

// HistoryMessage is a prompt-ready conversation turn passed to a Provider.
type HistoryMessage struct {
	Role           string
	SenderUsername *string
	Content        string
}

// Provider streams assistant response tokens for a thread's conversation history.
type Provider interface {
	ModelName() string
	Stream(ctx context.Context, history []HistoryMessage) (<-chan string, <-chan error)
}

// MockProvider emits deterministic canned tokens at a fixed interval
// to exercise the 75ms WebSocket chunker end-to-end before Step 5 adds a real LLM client.
type MockProvider struct {
	model         string
	tokenInterval time.Duration
}

// NewMockProvider constructs a MockProvider.
func NewMockProvider(tokenInterval time.Duration) *MockProvider {
	return &MockProvider{
		model:         DefaultModelName,
		tokenInterval: tokenInterval,
	}
}

// ModelName returns the canonical model identifier persisted on assistant messages.
func (p *MockProvider) ModelName() string {
	return p.model
}

// Stream emits mock tokens until complete or ctx is canceled.
// tokensCh always closes before errCh receives at most one error and closes.
func (p *MockProvider) Stream(ctx context.Context, history []HistoryMessage) (<-chan string, <-chan error) {
	tokensCh := make(chan string)
	errCh := make(chan error, 1)

	tokens := buildMockTokens(history)

	go func() {
		defer close(errCh)
		defer close(tokensCh)

		for i, tok := range tokens {
			if i > 0 && p.tokenInterval > 0 {
				timer := time.NewTimer(p.tokenInterval)
				select {
				case <-ctx.Done():
					timer.Stop()
					errCh <- ctx.Err()
					return
				case <-timer.C:
				}
			}

			select {
			case <-ctx.Done():
				errCh <- ctx.Err()
				return
			case tokensCh <- tok:
			}
		}
	}()

	return tokensCh, errCh
}

func buildMockTokens(history []HistoryMessage) []string {
	tokens := make([]string, 0, len(mockResponseWords)+6)
	for i, w := range mockResponseWords {
		if i > 0 {
			tokens = append(tokens, " "+w)
		} else {
			tokens = append(tokens, w)
		}
	}

	if lastPrompt := lastUserPrompt(history); lastPrompt != "" {
		note := fmt.Sprintf(" (Prompt context: %q)", lastPrompt)
		for _, word := range strings.SplitAfter(note, " ") {
			if word != "" {
				tokens = append(tokens, word)
			}
		}
	}

	return tokens
}

func lastUserPrompt(history []HistoryMessage) string {
	for i := len(history) - 1; i >= 0; i-- {
		if history[i].Role == "user" {
			text := strings.TrimSpace(history[i].Content)
			if len(text) > 48 {
				return text[:45] + "..."
			}
			return text
		}
	}
	return ""
}
