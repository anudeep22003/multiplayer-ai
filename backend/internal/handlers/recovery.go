package handlers

import (
	"log/slog"
	"net/http"
	"runtime/debug"
)

const (
	logMsgHTTPHandlerPanic    = "http handler panic"
	errMsgInternalServerError = "internal server error"
)

type headerTrackingResponseWriter struct {
	http.ResponseWriter
	wroteHeader bool
}

func (w *headerTrackingResponseWriter) WriteHeader(statusCode int) {
	if !w.wroteHeader {
		w.wroteHeader = true
		w.ResponseWriter.WriteHeader(statusCode)
	}
}

func (w *headerTrackingResponseWriter) Write(p []byte) (int, error) {
	if !w.wroteHeader {
		w.wroteHeader = true
	}
	return w.ResponseWriter.Write(p)
}

func (w *headerTrackingResponseWriter) Unwrap() http.ResponseWriter {
	return w.ResponseWriter
}

// RecoverPanics catches unexpected panics from downstream middleware or handlers,
// logs a structured ERROR with stack trace, and returns a generic 500 response
// when headers have not yet been written.
func RecoverPanics(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		tw := &headerTrackingResponseWriter{ResponseWriter: w}
		defer func() {
			rec := recover()
			if rec == nil {
				return
			}
			// Preserve net/http's sentinel panic for deliberate silent connection aborts.
			if rec == http.ErrAbortHandler {
				panic(rec)
			}

			slog.ErrorContext(
				r.Context(),
				logMsgHTTPHandlerPanic,
				"method", r.Method,
				"path", r.URL.Path,
				"panic", rec,
				"stack", string(debug.Stack()),
			)

			if !tw.wroteHeader {
				http.Error(tw, errMsgInternalServerError, http.StatusInternalServerError)
			}
		}()

		next.ServeHTTP(tw, r)
	})
}
