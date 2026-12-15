package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"log"
	"log/slog"
	"strings"
	"time"

	"github.com/anudeep22003/multiplayer-ai/internal"
	"github.com/anudeep22003/multiplayer-ai/internal/ai"
	"github.com/anudeep22003/multiplayer-ai/internal/db"
	"github.com/anudeep22003/multiplayer-ai/internal/postgres"
	"github.com/anudeep22003/multiplayer-ai/internal/ws"
	"github.com/aws/aws-lambda-go/events"
	"github.com/aws/aws-lambda-go/lambda"
	"github.com/aws/aws-sdk-go-v2/aws"
	awsconfig "github.com/aws/aws-sdk-go-v2/config"
	"github.com/aws/aws-sdk-go-v2/service/apigatewaymanagementapi"
	"github.com/aws/aws-sdk-go-v2/service/dynamodb"
	"github.com/joho/godotenv"
)

const defaultMockTokenInterval = 20 * time.Millisecond

type config struct {
	internal.DBConfig
	internal.WSPushConfig
	internal.AIWorkerConfig
}

func buildProvider(cfg internal.AIWorkerConfig) (ai.Provider, error) {
	switch strings.ToLower(strings.TrimSpace(cfg.AIProvider)) {
	case "openai":
		return ai.NewOpenAIProvider(ai.OpenAIConfig{
			APIKey:          cfg.OpenAIAPIKey,
			Model:           cfg.AIModel,
			BaseURL:         cfg.OpenAIBaseURL,
			MaxOutputTokens: cfg.AIMaxOutputTokens,
		})
	case "mock":
		return ai.NewMockProvider(defaultMockTokenInterval), nil
	default:
		return nil, fmt.Errorf("unsupported AI_PROVIDER %q (expected openai or mock)", cfg.AIProvider)
	}
}

// JobProcessor is the narrow worker interface consumed by the SQS Lambda handler.
type JobProcessor interface {
	ProcessJob(ctx context.Context, job ai.Job) error
}

func newHandler(processor JobProcessor) func(context.Context, events.SQSEvent) error {
	return func(ctx context.Context, ev events.SQSEvent) error {
		for _, rec := range ev.Records {
			var job ai.Job
			if err := json.Unmarshal([]byte(rec.Body), &job); err != nil {
				// Drop malformed payloads so a bad message never wedges its FIFO MessageGroupId.
				slog.Error("drop malformed sqs ai job", "sqsMessageId", rec.MessageId, "err", err)
				continue
			}
			if job.ThreadID == "" || job.MessageID == "" {
				slog.Error("drop sqs ai job missing ids", "sqsMessageId", rec.MessageId)
				continue
			}
			if err := processor.ProcessJob(ctx, job); err != nil {
				return err
			}
		}
		return nil
	}
}

func main() {
	internal.InitJSONLogger()

	if err := godotenv.Load(".env.local"); err != nil && !errors.Is(err, fs.ErrNotExist) {
		log.Fatalf("load .env.local: %v", err)
	}

	cfg, err := internal.LoadConfig[config]()
	if err != nil {
		log.Fatalf("invalid application configuration: %v", err)
	}

	ctx := context.Background()

	pool, err := postgres.NewPool(ctx, cfg.DBConfig)
	if err != nil {
		log.Fatal("could not initialize PostgreSQL pool")
	}
	defer pool.Close()

	awsCfg, err := awsconfig.LoadDefaultConfig(ctx)
	if err != nil {
		log.Fatalf("load aws config: %v", err)
	}

	ddbClient := dynamodb.NewFromConfig(awsCfg)
	apigwClient := apigatewaymanagementapi.NewFromConfig(awsCfg, func(o *apigatewaymanagementapi.Options) {
		o.BaseEndpoint = aws.String(cfg.WSManagementEndpoint)
	})

	connStore := ws.NewDynamoStore(cfg.ConnectionsTable, ddbClient)
	broadcaster := ws.NewAPIGWBroadcaster(connStore, apigwClient)
	store := ai.NewPostgresStore(pool, db.New(pool))
	provider, err := buildProvider(cfg.AIWorkerConfig)
	if err != nil {
		log.Fatalf("initialize ai provider: %v", err)
	}
	worker := ai.NewWorker(store, provider, broadcaster).WithStreamTimeout(cfg.AIStreamTimeout)

	lambda.Start(newHandler(worker))
}
