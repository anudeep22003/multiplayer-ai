package threads

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"strings"
	"time"

	"github.com/anudeep22003/multiplayer-ai/internal/db"
	"github.com/anudeep22003/multiplayer-ai/internal/handlers"
	threadssvc "github.com/anudeep22003/multiplayer-ai/internal/threads"
	"github.com/anudeep22003/multiplayer-ai/internal/ws"
	"github.com/jackc/pgx/v5/pgtype"
)

// Service is the narrow domain interface consumed by the threads HTTP handlers.
type Service interface {
	CreateThread(ctx context.Context, userID, title string) (db.Thread, error)
	ListThreads(ctx context.Context, userID string) ([]db.Thread, error)
	JoinThread(ctx context.Context, userID, inviteToken string) (db.Thread, error)
	RenameThread(ctx context.Context, threadID, userID, title string) (db.Thread, error)
	ListMessages(ctx context.Context, threadID, userID string) ([]threadssvc.Message, error)
	CreateMessage(ctx context.Context, threadID, userID, content string) (threadssvc.Message, error)
	TriggerAI(ctx context.Context, threadID, userID string) (threadssvc.Message, error)
	IssueWSTicket(ctx context.Context, threadID, userID string) (ws.IssuedTicket, error)
}

type handler struct {
	svc Service
}

type threadResponse struct {
	ID          string    `json:"id"`
	Title       string    `json:"title"`
	InviteToken string    `json:"inviteToken"`
	CreatedBy   string    `json:"createdBy"`
	AIStatus    string    `json:"aiStatus"`
	CreatedAt   time.Time `json:"createdAt"`
	UpdatedAt   time.Time `json:"updatedAt"`
}

func toThreadResponse(t db.Thread) threadResponse {
	aiStatus := t.AiStatus
	if aiStatus == "" {
		aiStatus = threadssvc.AIStatusIdle
	}
	return threadResponse{
		ID:          t.ID,
		Title:       t.Title,
		InviteToken: t.InviteToken,
		CreatedBy:   t.CreatedBy,
		AIStatus:    aiStatus,
		CreatedAt:   t.CreatedAt,
		UpdatedAt:   t.UpdatedAt,
	}
}

const (
	errMsgInvalidTitle       = "title must be between 1 and 120 characters"
	errMsgRenameThreadFailed = "failed to rename thread"
)

// NewMux constructs the HTTP handler for the /threads route group.
func NewMux(svc Service) *http.ServeMux {
	h := &handler{svc: svc}

	mux := http.NewServeMux()
	mux.HandleFunc("POST /{$}", h.createThread)
	mux.HandleFunc("GET /{$}", h.listThreads)
	mux.HandleFunc("POST /join", h.joinThread)
	mux.HandleFunc("PATCH /{id}", h.renameThread)
	mux.HandleFunc("GET /{id}/messages", h.listMessages)
	mux.HandleFunc("POST /{id}/messages", h.createMessage)
	mux.HandleFunc("POST /{id}/ai", h.triggerAI)
	mux.HandleFunc("POST /{id}/ws-ticket", h.issueWSTicket)

	return mux
}

func (h *handler) renameThread(w http.ResponseWriter, r *http.Request) {
	userID, ok := handlers.UserIDFromContext(r.Context())
	if !ok {
		http.Error(w, "unauthorized", http.StatusUnauthorized)
		return
	}

	threadID := r.PathValue("id")
	if !isValidUUID(threadID) {
		http.Error(w, "invalid thread id", http.StatusBadRequest)
		return
	}

	var input struct {
		Title string `json:"title"`
	}
	if err := decodeJSON(r.Body, &input); err != nil {
		http.Error(w, "invalid JSON", http.StatusBadRequest)
		return
	}

	thread, err := h.svc.RenameThread(r.Context(), threadID, userID, input.Title)
	if err != nil {
		switch {
		case errors.Is(err, threadssvc.ErrForbidden):
			http.Error(w, "forbidden", http.StatusForbidden)
		case errors.Is(err, threadssvc.ErrNotFound):
			http.Error(w, "thread not found", http.StatusNotFound)
		case errors.Is(err, threadssvc.ErrInvalidInput):
			http.Error(w, errMsgInvalidTitle, http.StatusBadRequest)
		default:
			slog.ErrorContext(r.Context(), "rename thread failed", "threadId", threadID, "userId", userID, "error", err)
			http.Error(w, errMsgRenameThreadFailed, http.StatusInternalServerError)
		}
		return
	}

	writeJSON(w, http.StatusOK, toThreadResponse(thread))
}

func (h *handler) issueWSTicket(w http.ResponseWriter, r *http.Request) {
	userID, ok := handlers.UserIDFromContext(r.Context())
	if !ok {
		http.Error(w, "unauthorized", http.StatusUnauthorized)
		return
	}

	threadID := r.PathValue("id")
	if !isValidUUID(threadID) {
		http.Error(w, "invalid thread id", http.StatusBadRequest)
		return
	}

	issued, err := h.svc.IssueWSTicket(r.Context(), threadID, userID)
	if err != nil {
		switch {
		case errors.Is(err, threadssvc.ErrForbidden):
			http.Error(w, "forbidden", http.StatusForbidden)
		case errors.Is(err, threadssvc.ErrWSTicketsUnavailable):
			http.Error(w, "websocket tickets unavailable", http.StatusServiceUnavailable)
		default:
			slog.ErrorContext(r.Context(), "issue websocket ticket failed", "threadId", threadID, "userId", userID, "error", err)
			http.Error(w, "failed to issue websocket ticket", http.StatusInternalServerError)
		}
		return
	}

	w.Header().Set("Cache-Control", "no-store")
	writeJSON(w, http.StatusOK, struct {
		Ticket    string    `json:"ticket"`
		ExpiresAt time.Time `json:"expiresAt"`
	}{
		Ticket:    issued.Token,
		ExpiresAt: issued.ExpiresAt,
	})
}

func (h *handler) triggerAI(w http.ResponseWriter, r *http.Request) {
	userID, ok := handlers.UserIDFromContext(r.Context())
	if !ok {
		http.Error(w, "unauthorized", http.StatusUnauthorized)
		return
	}

	threadID := r.PathValue("id")
	if !isValidUUID(threadID) {
		http.Error(w, "invalid thread id", http.StatusBadRequest)
		return
	}

	msg, err := h.svc.TriggerAI(r.Context(), threadID, userID)
	if err != nil {
		switch {
		case errors.Is(err, threadssvc.ErrForbidden):
			http.Error(w, "forbidden", http.StatusForbidden)
		case errors.Is(err, threadssvc.ErrAIBusy):
			http.Error(w, "ai generation already in progress", http.StatusConflict)
		case errors.Is(err, threadssvc.ErrAINeedsUserMessage):
			http.Error(w, "send a message before asking ai", http.StatusBadRequest)
		default:
			slog.ErrorContext(r.Context(), "trigger ai failed", "threadId", threadID, "userId", userID, "error", err)
			http.Error(w, "failed to trigger ai", http.StatusInternalServerError)
		}
		return
	}

	writeJSON(w, http.StatusAccepted, struct {
		Message threadssvc.Message `json:"message"`
	}{
		Message: msg,
	})
}

func (h *handler) createMessage(w http.ResponseWriter, r *http.Request) {
	userID, ok := handlers.UserIDFromContext(r.Context())
	if !ok {
		http.Error(w, "unauthorized", http.StatusUnauthorized)
		return
	}

	threadID := r.PathValue("id")
	if !isValidUUID(threadID) {
		http.Error(w, "invalid thread id", http.StatusBadRequest)
		return
	}

	var input struct {
		Content string `json:"content"`
	}
	if err := decodeJSON(r.Body, &input); err != nil {
		http.Error(w, "invalid JSON", http.StatusBadRequest)
		return
	}

	msg, err := h.svc.CreateMessage(r.Context(), threadID, userID, input.Content)
	if err != nil {
		switch {
		case errors.Is(err, threadssvc.ErrForbidden):
			http.Error(w, "forbidden", http.StatusForbidden)
		case errors.Is(err, threadssvc.ErrInvalidInput):
			http.Error(w, "content cannot be empty", http.StatusBadRequest)
		default:
			slog.ErrorContext(r.Context(), "create message failed", "threadId", threadID, "userId", userID, "error", err)
			http.Error(w, "failed to create message", http.StatusInternalServerError)
		}
		return
	}

	writeJSON(w, http.StatusCreated, struct {
		Message threadssvc.Message `json:"message"`
	}{
		Message: msg,
	})
}

func (h *handler) listMessages(w http.ResponseWriter, r *http.Request) {
	userID, ok := handlers.UserIDFromContext(r.Context())
	if !ok {
		http.Error(w, "unauthorized", http.StatusUnauthorized)
		return
	}

	threadID := r.PathValue("id")
	if !isValidUUID(threadID) {
		http.Error(w, "invalid thread id", http.StatusBadRequest)
		return
	}

	messages, err := h.svc.ListMessages(r.Context(), threadID, userID)
	if err != nil {
		if errors.Is(err, threadssvc.ErrForbidden) {
			http.Error(w, "forbidden", http.StatusForbidden)
			return
		}
		slog.ErrorContext(r.Context(), "list messages failed", "threadId", threadID, "userId", userID, "error", err)
		http.Error(w, "failed to list messages", http.StatusInternalServerError)
		return
	}

	if messages == nil {
		messages = []threadssvc.Message{}
	}

	writeJSON(w, http.StatusOK, struct {
		Messages []threadssvc.Message `json:"messages"`
	}{
		Messages: messages,
	})
}

func isValidUUID(s string) bool {
	var id pgtype.UUID
	return id.Scan(s) == nil && strings.EqualFold(s, id.String())
}

func (h *handler) joinThread(w http.ResponseWriter, r *http.Request) {
	userID, ok := handlers.UserIDFromContext(r.Context())
	if !ok {
		http.Error(w, "unauthorized", http.StatusUnauthorized)
		return
	}

	var input struct {
		InviteToken string `json:"inviteToken"`
	}
	if err := decodeJSON(r.Body, &input); err != nil {
		http.Error(w, "invalid JSON", http.StatusBadRequest)
		return
	}

	thread, err := h.svc.JoinThread(r.Context(), userID, input.InviteToken)
	if err != nil {
		switch {
		case errors.Is(err, threadssvc.ErrInvalidInput):
			http.Error(w, "inviteToken cannot be empty", http.StatusBadRequest)
		case errors.Is(err, threadssvc.ErrNotFound):
			http.Error(w, "thread not found", http.StatusNotFound)
		default:
			slog.ErrorContext(r.Context(), "join thread failed", "userId", userID, "error", err)
			http.Error(w, "failed to join thread", http.StatusInternalServerError)
		}
		return
	}

	writeJSON(w, http.StatusOK, toThreadResponse(thread))
}

func decodeJSON(body io.Reader, dst any) error {
	if body == nil {
		return errors.New("empty body")
	}
	dec := json.NewDecoder(body)
	if err := dec.Decode(dst); err != nil {
		return err
	}
	if err := dec.Decode(&struct{}{}); !errors.Is(err, io.EOF) {
		return errors.New("trailing data")
	}
	return nil
}

func (h *handler) listThreads(w http.ResponseWriter, r *http.Request) {
	userID, ok := handlers.UserIDFromContext(r.Context())
	if !ok {
		http.Error(w, "unauthorized", http.StatusUnauthorized)
		return
	}

	threads, err := h.svc.ListThreads(r.Context(), userID)
	if err != nil {
		slog.ErrorContext(r.Context(), "list threads failed", "userId", userID, "error", err)
		http.Error(w, "failed to list threads", http.StatusInternalServerError)
		return
	}

	items := make([]threadResponse, 0, len(threads))
	for _, t := range threads {
		items = append(items, toThreadResponse(t))
	}

	writeJSON(w, http.StatusOK, struct {
		Threads []threadResponse `json:"threads"`
	}{
		Threads: items,
	})
}

func (h *handler) createThread(w http.ResponseWriter, r *http.Request) {
	userID, ok := handlers.UserIDFromContext(r.Context())
	if !ok {
		http.Error(w, "unauthorized", http.StatusUnauthorized)
		return
	}

	var input struct {
		Title string `json:"title"`
	}

	if err := decodeOptionalJSON(r.Body, &input); err != nil {
		http.Error(w, "invalid JSON", http.StatusBadRequest)
		return
	}

	thread, err := h.svc.CreateThread(r.Context(), userID, input.Title)
	if err != nil {
		slog.ErrorContext(r.Context(), "create thread failed", "userId", userID, "error", err)
		http.Error(w, "failed to create thread", http.StatusInternalServerError)
		return
	}

	writeJSON(w, http.StatusCreated, toThreadResponse(thread))
}

func decodeOptionalJSON(body io.Reader, dst any) error {
	if body == nil {
		return nil
	}
	dec := json.NewDecoder(body)
	if err := dec.Decode(dst); err != nil {
		if errors.Is(err, io.EOF) {
			return nil
		}
		return err
	}
	if err := dec.Decode(&struct{}{}); !errors.Is(err, io.EOF) {
		return errors.New("trailing data")
	}
	return nil
}

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}
