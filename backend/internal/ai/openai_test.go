package ai

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strings"
	"testing"
	"time"

	"github.com/openai/openai-go/v3"
)

type roundTripFunc func(*http.Request) (*http.Response, error)

func (f roundTripFunc) RoundTrip(req *http.Request) (*http.Response, error) {
	return f(req)
}

func strPtr(s string) *string {
	return &s
}

func formatSSE(events ...[2]string) string {
	var b strings.Builder
	for _, ev := range events {
		fmt.Fprintf(&b, "event: %s\ndata: %s\n\n", ev[0], ev[1])
	}
	return b.String()
}

func sseHTTPResponse(body string) *http.Response {
	return &http.Response{
		StatusCode: http.StatusOK,
		Header:     http.Header{"Content-Type": []string{"text/event-stream"}},
		Body:       io.NopCloser(strings.NewReader(body)),
	}
}

func collectStream(t *testing.T, tokensCh <-chan string, errCh <-chan error) (string, error) {
	t.Helper()
	var out strings.Builder
	for tok := range tokensCh {
		out.WriteString(tok)
	}
	err, ok := <-errCh
	if ok {
		return out.String(), err
	}
	return out.String(), nil
}

func TestNewOpenAIProvider_Validation(t *testing.T) {
	t.Parallel()

	if _, err := NewOpenAIProvider(OpenAIConfig{Model: "gpt-5-mini"}); err == nil {
		t.Fatal("expected error when APIKey is empty")
	}
	if _, err := NewOpenAIProvider(OpenAIConfig{APIKey: "sk-test"}); err == nil {
		t.Fatal("expected error when Model is empty")
	}
}

func TestOpenAIProvider_Stream(t *testing.T) {
	t.Parallel()

	t.Run("happy path sends stateless Responses request and streams text deltas", func(t *testing.T) {
		t.Parallel()

		var capturedBody map[string]any
		var capturedPath string
		var capturedAuth string

		client := &http.Client{
			Transport: roundTripFunc(func(r *http.Request) (*http.Response, error) {
				capturedPath = r.URL.Path
				capturedAuth = r.Header.Get("Authorization")

				raw, err := io.ReadAll(r.Body)
				if err != nil {
					return nil, err
				}
				if err := json.Unmarshal(raw, &capturedBody); err != nil {
					return nil, err
				}

				sse := formatSSE(
					[2]string{"response.created", `{"type":"response.created","sequence_number":0,"response":{"id":"resp_1","status":"in_progress"}}`},
					[2]string{"response.output_text.delta", `{"type":"response.output_text.delta","sequence_number":1,"item_id":"msg_1","output_index":0,"content_index":0,"delta":"Hello","logprobs":[]}`},
					[2]string{"response.output_text.delta", `{"type":"response.output_text.delta","sequence_number":2,"item_id":"msg_1","output_index":0,"content_index":0,"delta":" world!","logprobs":[]}`},
					[2]string{"response.completed", `{"type":"response.completed","sequence_number":3,"response":{"id":"resp_1","status":"completed"}}`},
				)
				return sseHTTPResponse(sse), nil
			}),
		}

		provider, err := NewOpenAIProvider(OpenAIConfig{
			APIKey:          "sk-test-key",
			Model:           "gpt-5-mini",
			BaseURL:         "https://openai.example.test/v1",
			MaxOutputTokens: 2048,
			HTTPClient:      client,
		})
		if err != nil {
			t.Fatalf("NewOpenAIProvider() error = %v", err)
		}

		history := []HistoryMessage{
			{Role: "user", SenderUsername: strPtr("alice"), Content: "What is 2+2?"},
			{Role: "assistant", Content: "It is 4."},
			{Role: "user", SenderUsername: strPtr("bob"), Content: "And 4+4?"},
		}

		tokensCh, errCh := provider.Stream(context.Background(), history)
		gotText, err := collectStream(t, tokensCh, errCh)
		if err != nil {
			t.Fatalf("Stream() unexpected error = %v", err)
		}
		if gotText != "Hello world!" {
			t.Fatalf("streamed text = %q, want %q", gotText, "Hello world!")
		}

		if capturedPath != "/v1/responses" {
			t.Errorf("path = %q, want /v1/responses", capturedPath)
		}
		if capturedAuth != "Bearer sk-test-key" {
			t.Errorf("Authorization = %q, want Bearer sk-test-key", capturedAuth)
		}
		if capturedBody["model"] != "gpt-5-mini" {
			t.Errorf("request model = %v, want gpt-5-mini", capturedBody["model"])
		}
		if capturedBody["store"] != false {
			t.Errorf("request store = %v, want false", capturedBody["store"])
		}
		if capturedBody["stream"] != true {
			t.Errorf("request stream = %v, want true", capturedBody["stream"])
		}
		if capturedBody["max_output_tokens"] != float64(2048) {
			t.Errorf("request max_output_tokens = %v, want 2048", capturedBody["max_output_tokens"])
		}
		if instr, _ := capturedBody["instructions"].(string); !strings.Contains(instr, "[username]") {
			t.Errorf("unexpected instructions = %q", instr)
		}

		inputSlice, ok := capturedBody["input"].([]any)
		if !ok || len(inputSlice) != 3 {
			t.Fatalf("request input = %#v, want 3 items", capturedBody["input"])
		}
		first := inputSlice[0].(map[string]any)
		second := inputSlice[1].(map[string]any)
		third := inputSlice[2].(map[string]any)
		if first["role"] != "user" || first["content"] != "[alice]: What is 2+2?" {
			t.Errorf("first turn = %#v", first)
		}
		if second["role"] != "assistant" || second["content"] != "It is 4." {
			t.Errorf("second turn = %#v", second)
		}
		if third["role"] != "user" || third["content"] != "[bob]: And 4+4?" {
			t.Errorf("third turn = %#v", third)
		}
	})

	t.Run("response.failed event surfaces error after streamed chunks", func(t *testing.T) {
		t.Parallel()

		client := &http.Client{
			Transport: roundTripFunc(func(_ *http.Request) (*http.Response, error) {
				sse := formatSSE(
					[2]string{"response.output_text.delta", `{"type":"response.output_text.delta","sequence_number":1,"item_id":"msg_1","output_index":0,"content_index":0,"delta":"Partial","logprobs":[]}`},
					[2]string{"response.failed", `{"type":"response.failed","sequence_number":2,"response":{"id":"resp_1","status":"failed","error":{"code":"server_error","message":"backend blew up"}}}`},
				)
				return sseHTTPResponse(sse), nil
			}),
		}

		provider, err := NewOpenAIProvider(OpenAIConfig{
			APIKey:     "sk-test-key",
			Model:      "gpt-5-mini",
			BaseURL:    "https://openai.example.test/v1",
			HTTPClient: client,
		})
		if err != nil {
			t.Fatal(err)
		}

		tokensCh, errCh := provider.Stream(context.Background(), []HistoryMessage{{Role: "user", Content: "hi"}})
		gotText, err := collectStream(t, tokensCh, errCh)
		if gotText != "Partial" {
			t.Errorf("partial text = %q, want %q", gotText, "Partial")
		}
		if err == nil || !strings.Contains(err.Error(), "server_error") {
			t.Fatalf("expected server_error failure, got %v", err)
		}
	})

	t.Run("response.incomplete allows max_output_tokens but rejects content_filter", func(t *testing.T) {
		t.Parallel()

		t.Run("max_output_tokens completes gracefully", func(t *testing.T) {
			t.Parallel()
			client := &http.Client{
				Transport: roundTripFunc(func(_ *http.Request) (*http.Response, error) {
					sse := formatSSE(
						[2]string{"response.output_text.delta", `{"type":"response.output_text.delta","sequence_number":1,"item_id":"msg_1","output_index":0,"content_index":0,"delta":"Cut off","logprobs":[]}`},
						[2]string{"response.incomplete", `{"type":"response.incomplete","sequence_number":2,"response":{"id":"resp_1","status":"incomplete","incomplete_details":{"reason":"max_output_tokens"}}}`},
					)
					return sseHTTPResponse(sse), nil
				}),
			}

			provider, _ := NewOpenAIProvider(OpenAIConfig{
				APIKey:     "sk-test-key",
				Model:      "gpt-5-mini",
				BaseURL:    "https://openai.example.test/v1",
				HTTPClient: client,
			})
			tokensCh, errCh := provider.Stream(context.Background(), []HistoryMessage{{Role: "user", Content: "hi"}})
			gotText, err := collectStream(t, tokensCh, errCh)
			if err != nil {
				t.Fatalf("expected nil error for max_output_tokens, got %v", err)
			}
			if gotText != "Cut off" {
				t.Errorf("text = %q, want %q", gotText, "Cut off")
			}
		})

		t.Run("content_filter returns error", func(t *testing.T) {
			t.Parallel()
			client := &http.Client{
				Transport: roundTripFunc(func(_ *http.Request) (*http.Response, error) {
					sse := formatSSE(
						[2]string{"response.incomplete", `{"type":"response.incomplete","sequence_number":1,"response":{"id":"resp_1","status":"incomplete","incomplete_details":{"reason":"content_filter"}}}`},
					)
					return sseHTTPResponse(sse), nil
				}),
			}

			provider, _ := NewOpenAIProvider(OpenAIConfig{
				APIKey:     "sk-test-key",
				Model:      "gpt-5-mini",
				BaseURL:    "https://openai.example.test/v1",
				HTTPClient: client,
			})
			tokensCh, errCh := provider.Stream(context.Background(), []HistoryMessage{{Role: "user", Content: "hi"}})
			_, err := collectStream(t, tokensCh, errCh)
			if err == nil || !strings.Contains(err.Error(), "content_filter") {
				t.Fatalf("expected content_filter error, got %v", err)
			}
		})
	})

	t.Run("error SSE event surfaces stream error", func(t *testing.T) {
		t.Parallel()

		client := &http.Client{
			Transport: roundTripFunc(func(_ *http.Request) (*http.Response, error) {
				sse := formatSSE(
					[2]string{"error", `{"type":"error","sequence_number":1,"code":"rate_limit_exceeded","message":"too many requests","param":""}`},
				)
				return sseHTTPResponse(sse), nil
			}),
		}

		provider, _ := NewOpenAIProvider(OpenAIConfig{
			APIKey:     "sk-test-key",
			Model:      "gpt-5-mini",
			BaseURL:    "https://openai.example.test/v1",
			HTTPClient: client,
		})
		tokensCh, errCh := provider.Stream(context.Background(), []HistoryMessage{{Role: "user", Content: "hi"}})
		_, err := collectStream(t, tokensCh, errCh)
		if err == nil || !strings.Contains(err.Error(), "rate_limit_exceeded") {
			t.Fatalf("expected rate_limit_exceeded error, got %v", err)
		}
	})

	t.Run("non-2xx HTTP status propagates structured API error details", func(t *testing.T) {
		t.Parallel()

		cases := []struct {
			name        string
			statusCode  int
			body        string
			wantSubstrs []string
		}{
			{
				name:       "401 invalid api key",
				statusCode: http.StatusUnauthorized,
				body:       `{"error":{"message":"invalid api key","type":"invalid_request_error","code":"invalid_api_key"}}`,
				wantSubstrs: []string{
					"status=401",
					`type="invalid_request_error"`,
					`code="invalid_api_key"`,
					`message="invalid api key"`,
				},
			},
			{
				name:       "404 model not found",
				statusCode: http.StatusNotFound,
				body:       `{"error":{"message":"The model does not exist","type":"invalid_request_error","code":"model_not_found"}}`,
				wantSubstrs: []string{
					"status=404",
					`type="invalid_request_error"`,
					`code="model_not_found"`,
					`message="The model does not exist"`,
				},
			},
		}

		for _, tc := range cases {
			t.Run(tc.name, func(t *testing.T) {
				t.Parallel()

				client := &http.Client{
					Transport: roundTripFunc(func(_ *http.Request) (*http.Response, error) {
						return &http.Response{
							StatusCode: tc.statusCode,
							Header:     http.Header{"Content-Type": []string{"application/json"}},
							Body:       io.NopCloser(bytes.NewBufferString(tc.body)),
						}, nil
					}),
				}

				provider, _ := NewOpenAIProvider(OpenAIConfig{
					APIKey:     "sk-bad",
					Model:      "gpt-5-mini",
					BaseURL:    "https://openai.example.test/v1",
					HTTPClient: client,
				})
				tokensCh, errCh := provider.Stream(context.Background(), []HistoryMessage{{Role: "user", Content: "hi"}})
				_, err := collectStream(t, tokensCh, errCh)
				if err == nil {
					t.Fatal("expected error, got nil")
				}
				for _, want := range tc.wantSubstrs {
					if !strings.Contains(err.Error(), want) {
						t.Errorf("error %q missing %q", err.Error(), want)
					}
				}
				var apiErr *openai.Error
				if !errors.As(err, &apiErr) || apiErr.StatusCode != tc.statusCode {
					t.Errorf("errors.As(*openai.Error) = (%v, %+v), want status %d", apiErr != nil, apiErr, tc.statusCode)
				}
			})
		}
	})

	t.Run("context cancellation closes channels cleanly mid-stream", func(t *testing.T) {
		t.Parallel()

		client := &http.Client{
			Transport: roundTripFunc(func(r *http.Request) (*http.Response, error) {
				pr, pw := io.Pipe()
				go func() {
					_, _ = io.WriteString(pw, formatSSE(
						[2]string{"response.output_text.delta", `{"type":"response.output_text.delta","sequence_number":1,"item_id":"msg_1","output_index":0,"content_index":0,"delta":"First","logprobs":[]}`},
					))
					<-r.Context().Done()
					_ = pw.CloseWithError(r.Context().Err())
				}()
				return &http.Response{
					StatusCode: http.StatusOK,
					Header:     http.Header{"Content-Type": []string{"text/event-stream"}},
					Body:       pr,
				}, nil
			}),
		}

		provider, _ := NewOpenAIProvider(OpenAIConfig{
			APIKey:     "sk-test-key",
			Model:      "gpt-5-mini",
			BaseURL:    "https://openai.example.test/v1",
			HTTPClient: client,
		})

		ctx, cancel := context.WithTimeout(context.Background(), 100*time.Millisecond)
		defer cancel()

		tokensCh, errCh := provider.Stream(ctx, []HistoryMessage{{Role: "user", Content: "hi"}})
		gotText, err := collectStream(t, tokensCh, errCh)
		if gotText != "First" {
			t.Errorf("text before cancel = %q, want First", gotText)
		}
		if err == nil {
			t.Fatal("expected error after context cancellation")
		}
	})
}
