package auth

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"strings"
	"unicode"

	internalauth "github.com/anudeep22003/multiplayer-ai/internal/auth"
	"github.com/anudeep22003/multiplayer-ai/internal/handlers"
)

const (
	errMsgUnauthorized         = "unauthorized"
	errMsgProfileNotFound      = "profile not found"
	errMsgInvalidJSON          = "invalid JSON"
	errMsgUsernameEmpty        = "username cannot be empty"
	errMsgUsernameWhitespace   = "username cannot contain spaces"
	errMsgProfileLookupFailed  = "failed to load profile"
	errMsgProfileUpdateFailed  = "failed to save profile"
)

// ProfileStore is the consumer-defined interface for resolving and provisioning canonical profiles.
type ProfileStore interface {
	GetProfileByIdentity(ctx context.Context, identity internalauth.Identity) (internalauth.Profile, error)
	UpsertProfileForIdentity(ctx context.Context, identity internalauth.Identity, username string) (internalauth.Profile, error)
}

type profileResponse struct {
	UserID   string `json:"userId"`
	Username string `json:"username"`
}

type handler struct {
	store ProfileStore
}

// NewMux builds the /me route mux for profile lookup and provisioning.
func NewMux(store ProfileStore) *http.ServeMux {
	h := &handler{store: store}

	mux := http.NewServeMux()
	mux.HandleFunc("GET /{$}", h.getProfile)
	mux.HandleFunc("PUT /{$}", h.putProfile)

	return mux
}

func (h *handler) getProfile(w http.ResponseWriter, r *http.Request) {
	identity, ok := handlers.IdentityFromContext(r.Context())
	if !ok {
		http.Error(w, errMsgUnauthorized, http.StatusUnauthorized)
		return
	}

	profile, err := h.store.GetProfileByIdentity(r.Context(), identity)
	if err != nil {
		if errors.Is(err, internalauth.ErrProfileNotFound) {
			http.Error(w, errMsgProfileNotFound, http.StatusNotFound)
			return
		}
		slog.ErrorContext(r.Context(), "get profile failed", "provider", identity.Provider, "error", err)
		http.Error(w, errMsgProfileLookupFailed, http.StatusInternalServerError)
		return
	}

	writeProfileJSON(w, profile)
}

func (h *handler) putProfile(w http.ResponseWriter, r *http.Request) {
	identity, ok := handlers.IdentityFromContext(r.Context())
	if !ok {
		http.Error(w, errMsgUnauthorized, http.StatusUnauthorized)
		return
	}

	var input struct {
		Username string `json:"username"`
	}

	decoder := json.NewDecoder(r.Body)
	if err := decoder.Decode(&input); err != nil {
		http.Error(w, errMsgInvalidJSON, http.StatusBadRequest)
		return
	}
	if err := decoder.Decode(&struct{}{}); !errors.Is(err, io.EOF) {
		http.Error(w, errMsgInvalidJSON, http.StatusBadRequest)
		return
	}

	username := strings.ToLower(strings.TrimSpace(input.Username))
	if username == "" {
		http.Error(w, errMsgUsernameEmpty, http.StatusBadRequest)
		return
	}
	if strings.ContainsFunc(username, unicode.IsSpace) {
		http.Error(w, errMsgUsernameWhitespace, http.StatusBadRequest)
		return
	}

	profile, err := h.store.UpsertProfileForIdentity(r.Context(), identity, username)
	if err != nil {
		slog.ErrorContext(r.Context(), "upsert profile failed", "provider", identity.Provider, "error", err)
		http.Error(w, errMsgProfileUpdateFailed, http.StatusInternalServerError)
		return
	}

	writeProfileJSON(w, profile)
}

func writeProfileJSON(w http.ResponseWriter, profile internalauth.Profile) {
	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(profileResponse{
		UserID:   profile.UserID,
		Username: profile.Username,
	})
}
