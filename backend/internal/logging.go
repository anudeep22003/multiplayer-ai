package internal

import (
	"log/slog"
	"os"
)

// InitJSONLogger installs a structured JSON slog handler on stdout as the
// default logger so AWS Lambda and CloudWatch Logs Insights parse fields natively.
func InitJSONLogger() {
	slog.SetDefault(slog.New(slog.NewJSONHandler(os.Stdout, nil)))
}
