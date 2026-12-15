package handlers

import (
	"bytes"
	"encoding/json"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestRecoverPanics(t *testing.T) {
	t.Run("passes through normal responses without logging errors", func(t *testing.T) {
		var buf bytes.Buffer
		prev := slog.Default()
		slog.SetDefault(slog.New(slog.NewJSONHandler(&buf, nil)))
		t.Cleanup(func() { slog.SetDefault(prev) })

		h := RecoverPanics(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
			w.WriteHeader(http.StatusCreated)
			_, _ = w.Write([]byte("ok"))
		}))

		req := httptest.NewRequest(http.MethodPost, "/threads", nil)
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, req)

		if rec.Code != http.StatusCreated {
			t.Fatalf("status = %d, want %d", rec.Code, http.StatusCreated)
		}
		if rec.Body.String() != "ok" {
			t.Fatalf("body = %q, want %q", rec.Body.String(), "ok")
		}
		if buf.Len() != 0 {
			t.Fatalf("expected no log output, got %q", buf.String())
		}
	})

	t.Run("recovers panic before write, logs structured error, and returns generic 500", func(t *testing.T) {
		var buf bytes.Buffer
		prev := slog.Default()
		slog.SetDefault(slog.New(slog.NewJSONHandler(&buf, nil)))
		t.Cleanup(func() { slog.SetDefault(prev) })

		const secretPanic = "nil pointer dereference in thread service"
		h := RecoverPanics(http.HandlerFunc(func(http.ResponseWriter, *http.Request) {
			panic(secretPanic)
		}))

		req := httptest.NewRequest(http.MethodGet, "/threads/123/messages", nil)
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, req)

		if rec.Code != http.StatusInternalServerError {
			t.Fatalf("status = %d, want %d", rec.Code, http.StatusInternalServerError)
		}
		if strings.Contains(rec.Body.String(), secretPanic) {
			t.Fatalf("response body leaked panic details: %q", rec.Body.String())
		}
		if !strings.Contains(rec.Body.String(), errMsgInternalServerError) {
			t.Fatalf("body = %q, want %q", rec.Body.String(), errMsgInternalServerError)
		}

		var entry map[string]any
		if err := json.Unmarshal(buf.Bytes(), &entry); err != nil {
			t.Fatalf("expected JSON error log, got %q: %v", buf.String(), err)
		}
		if entry["level"] != "ERROR" {
			t.Errorf("level = %v, want ERROR", entry["level"])
		}
		if entry["msg"] != logMsgHTTPHandlerPanic {
			t.Errorf("msg = %v, want %q", entry["msg"], logMsgHTTPHandlerPanic)
		}
		if entry["method"] != http.MethodGet {
			t.Errorf("method = %v, want %q", entry["method"], http.MethodGet)
		}
		if entry["path"] != "/threads/123/messages" {
			t.Errorf("path = %v, want %q", entry["path"], "/threads/123/messages")
		}
		if entry["panic"] != secretPanic {
			t.Errorf("panic = %v, want %q", entry["panic"], secretPanic)
		}
		stack, _ := entry["stack"].(string)
		if !strings.Contains(stack, "TestRecoverPanics") {
			t.Errorf("stack trace missing test frame: %q", stack)
		}
	})

	t.Run("recovers panic after partial write without overwriting status", func(t *testing.T) {
		var buf bytes.Buffer
		prev := slog.Default()
		slog.SetDefault(slog.New(slog.NewJSONHandler(&buf, nil)))
		t.Cleanup(func() { slog.SetDefault(prev) })

		h := RecoverPanics(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
			w.WriteHeader(http.StatusAccepted)
			_, _ = w.Write([]byte("partial"))
			panic("late panic")
		}))

		req := httptest.NewRequest(http.MethodPost, "/threads/123/ai", nil)
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, req)

		if rec.Code != http.StatusAccepted {
			t.Fatalf("status = %d, want %d", rec.Code, http.StatusAccepted)
		}
		if rec.Body.String() != "partial" {
			t.Fatalf("body = %q, want %q", rec.Body.String(), "partial")
		}

		var entry map[string]any
		if err := json.Unmarshal(buf.Bytes(), &entry); err != nil {
			t.Fatalf("expected JSON error log, got %q: %v", buf.String(), err)
		}
		if entry["panic"] != "late panic" {
			t.Errorf("panic = %v, want %q", entry["panic"], "late panic")
		}
	})

	t.Run("re-panics http.ErrAbortHandler", func(t *testing.T) {
		h := RecoverPanics(http.HandlerFunc(func(http.ResponseWriter, *http.Request) {
			panic(http.ErrAbortHandler)
		}))

		defer func() {
			if rec := recover(); rec != http.ErrAbortHandler {
				t.Fatalf("recover() = %v, want http.ErrAbortHandler", rec)
			}
		}()

		req := httptest.NewRequest(http.MethodGet, "/health", nil)
		h.ServeHTTP(httptest.NewRecorder(), req)
	})
}
