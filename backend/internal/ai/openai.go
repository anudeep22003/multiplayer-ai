package ai

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"strings"

	"github.com/openai/openai-go/v3"
	"github.com/openai/openai-go/v3/option"
	"github.com/openai/openai-go/v3/responses"
)

const defaultMultiplayerSystemPrompt = "You are a helpful AI assistant participating in a shared multiplayer chat thread. " +
	"Human messages are formatted as `[username]: message` so you know who is speaking. " +
	"Address participants naturally by name when helpful, and respond directly without prefixing your own message with a username or `[assistant]:`."

// OpenAIConfig configures the stateless OpenAI Responses API Provider.
type OpenAIConfig struct {
	APIKey          string
	Model           string
	BaseURL         string
	MaxOutputTokens int64
	SystemPrompt    string
	HTTPClient      *http.Client
}

// OpenAIProvider streams text deltas from the OpenAI Responses API without server-side state (store=false).
type OpenAIProvider struct {
	client          openai.Client
	model           string
	systemPrompt    string
	maxOutputTokens int64
}

// NewOpenAIProvider constructs an OpenAIProvider and validates required credentials and model settings.
func NewOpenAIProvider(cfg OpenAIConfig) (*OpenAIProvider, error) {
	if strings.TrimSpace(cfg.APIKey) == "" {
		return nil, errors.New("openai api key is required")
	}
	if strings.TrimSpace(cfg.Model) == "" {
		return nil, errors.New("openai model is required")
	}

	opts := []option.RequestOption{
		option.WithAPIKey(cfg.APIKey),
	}
	if strings.TrimSpace(cfg.BaseURL) != "" {
		opts = append(opts, option.WithBaseURL(cfg.BaseURL))
	}
	if cfg.HTTPClient != nil {
		opts = append(opts, option.WithHTTPClient(cfg.HTTPClient))
	}

	prompt := strings.TrimSpace(cfg.SystemPrompt)
	if prompt == "" {
		prompt = defaultMultiplayerSystemPrompt
	}

	return &OpenAIProvider{
		client:          openai.NewClient(opts...),
		model:           cfg.Model,
		systemPrompt:    prompt,
		maxOutputTokens: cfg.MaxOutputTokens,
	}, nil
}

// ModelName returns the configured OpenAI model identifier.
func (p *OpenAIProvider) ModelName() string {
	return p.model
}

// Stream opens a stateless OpenAI Responses API SSE stream for the full conversation history.
// tokensCh always closes before errCh receives at most one terminal error and closes.
func (p *OpenAIProvider) Stream(ctx context.Context, history []HistoryMessage) (<-chan string, <-chan error) {
	tokensCh := make(chan string)
	errCh := make(chan error, 1)

	go func() {
		defer close(errCh)
		defer close(tokensCh)

		stream := p.client.Responses.NewStreaming(ctx, p.buildResponsesParams(history))
		defer func() {
			_ = stream.Close()
		}()

		for stream.Next() {
			switch ev := stream.Current().AsAny().(type) {
			case responses.ResponseTextDeltaEvent:
				if ev.Delta == "" {
					continue
				}
				select {
				case <-ctx.Done():
					errCh <- ctx.Err()
					return
				case tokensCh <- ev.Delta:
				}
			case responses.ResponseFailedEvent:
				errCh <- fmt.Errorf("openai response failed (%s): %s", ev.Response.Error.Code, ev.Response.Error.Message)
				return
			case responses.ResponseIncompleteEvent:
				reason := ev.Response.IncompleteDetails.Reason
				if reason == "max_output_tokens" {
					slog.Warn("openai response truncated at max_output_tokens", "model", p.model)
					continue
				}
				errCh <- fmt.Errorf("openai response incomplete: %s", reason)
				return
			case responses.ResponseErrorEvent:
				errCh <- fmt.Errorf("openai stream error (%s): %s", ev.Code, ev.Message)
				return
			}
			// Lifecycle events like response.created and response.completed are ignored because
			// Worker broadcasts ai_stream_started and ai_stream_completed around our own DB rows.
		}

		if err := stream.Err(); err != nil {
			errCh <- formatOpenAIStreamError(err)
		}
	}()

	return tokensCh, errCh
}

func formatOpenAIStreamError(err error) error {
	var apiErr *openai.Error
	if errors.As(err, &apiErr) {
		return fmt.Errorf(
			"openai stream (status=%d type=%q code=%q message=%q): %w",
			apiErr.StatusCode,
			apiErr.Type,
			apiErr.Code,
			apiErr.Message,
			err,
		)
	}
	return fmt.Errorf("openai stream: %w", err)
}

func (p *OpenAIProvider) buildResponsesParams(history []HistoryMessage) responses.ResponseNewParams {
	params := responses.ResponseNewParams{
		Model:        p.model,
		Instructions: openai.String(p.systemPrompt),
		// Opt out of OpenAI server-side response storage so Postgres remains the single source
		// of truth and other LLM providers can implement ai.Provider identically.
		Store: openai.Bool(false),
		Input: responses.ResponseNewParamsInputUnion{
			OfInputItemList: buildResponsesInput(history),
		},
	}
	if p.maxOutputTokens > 0 {
		params.MaxOutputTokens = openai.Int(p.maxOutputTokens)
	}
	return params
}

func buildResponsesInput(history []HistoryMessage) responses.ResponseInputParam {
	items := make(responses.ResponseInputParam, 0, len(history))
	for _, msg := range history {
		if msg.Role == "assistant" {
			items = append(items, responses.ResponseInputItemParamOfMessage(
				msg.Content,
				responses.EasyInputMessageRoleAssistant,
			))
			continue
		}

		items = append(items, responses.ResponseInputItemParamOfMessage(
			formatUserTurn(msg.SenderUsername, msg.Content),
			responses.EasyInputMessageRoleUser,
		))
	}
	return items
}

func formatUserTurn(username *string, content string) string {
	if username == nil || strings.TrimSpace(*username) == "" {
		return content
	}
	return fmt.Sprintf("[%s]: %s", *username, content)
}
