package handlers

import (
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestDevUserMiddleware(t *testing.T) {
	const id = "a035565a-896f-4fdf-9b5a-185e78fb0128"
	for _, tc := range []struct {
		headers []string
		wantID  any
		status  int
	}{
		{nil, nil, 200}, {[]string{id}, id, 200}, {[]string{""}, nil, 400}, {[]string{"bad"}, nil, 400}, {[]string{id, id}, nil, 400},
	} {
		req := httptest.NewRequest("GET", "/health", nil)
		for _, value := range tc.headers {
			req.Header.Add("X-Dev-User-Id", value)
		}
		rec := httptest.NewRecorder()
		DevUserMiddleware(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			if got := r.Context().Value(devUserIDKey{}); got != tc.wantID {
				t.Errorf("context ID = %v, want %v", got, tc.wantID)
			}
		})).ServeHTTP(rec, req)
		if rec.Code != tc.status {
			t.Errorf("headers %q: status = %d, want %d", tc.headers, rec.Code, tc.status)
		}
	}
}

func TestUserIDContextHelpers(t *testing.T) {
	req := httptest.NewRequest(http.MethodGet, "/threads", nil)
	if id, ok := UserIDFromContext(req.Context()); ok || id != "" {
		t.Fatalf("UserIDFromContext(empty) = (%q, %v), want (\"\", false)", id, ok)
	}

	const want = "a035565a-896f-4fdf-9b5a-185e78fb0128"
	ctx := WithUserID(req.Context(), want)
	if id, ok := UserIDFromContext(ctx); !ok || id != want {
		t.Fatalf("UserIDFromContext(set) = (%q, %v), want (%q, true)", id, ok, want)
	}
}

func TestRequireUser(t *testing.T) {
	const id = "a035565a-896f-4fdf-9b5a-185e78fb0128"
	handler := Chain(DevUserMiddleware, RequireUser)(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		got, ok := UserIDFromContext(r.Context())
		if !ok || got != id {
			t.Errorf("UserIDFromContext = (%q, %v), want (%q, true)", got, ok, id)
		}
		w.WriteHeader(http.StatusOK)
	}))

	tests := []struct {
		name       string
		header     string
		wantStatus int
	}{
		{name: "missing header returns 401", header: "", wantStatus: http.StatusUnauthorized},
		{name: "invalid uuid returns 400", header: "not-a-uuid", wantStatus: http.StatusBadRequest},
		{name: "valid uuid succeeds", header: id, wantStatus: http.StatusOK},
	}

	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			req := httptest.NewRequest(http.MethodGet, "/threads", nil)
			if tc.header != "" {
				req.Header.Set("X-Dev-User-Id", tc.header)
			}
			rec := httptest.NewRecorder()
			handler.ServeHTTP(rec, req)
			if rec.Code != tc.wantStatus {
				t.Errorf("status = %d, want %d", rec.Code, tc.wantStatus)
			}
		})
	}
}
