package main

import (
	"context"
	"errors"
	"io/fs"
	"log"

	"github.com/anudeep22003/multiplayer-ai/internal"
	"github.com/anudeep22003/multiplayer-ai/internal/ai"
	"github.com/anudeep22003/multiplayer-ai/internal/app"
	"github.com/anudeep22003/multiplayer-ai/internal/postgres"
	"github.com/anudeep22003/multiplayer-ai/internal/ws"
	"github.com/aws/aws-lambda-go/lambda"
	"github.com/aws/aws-sdk-go-v2/aws"
	awsconfig "github.com/aws/aws-sdk-go-v2/config"
	"github.com/aws/aws-sdk-go-v2/service/apigatewaymanagementapi"
	"github.com/aws/aws-sdk-go-v2/service/dynamodb"
	"github.com/aws/aws-sdk-go-v2/service/sqs"
	"github.com/awslabs/aws-lambda-go-api-proxy/httpadapter"
	"github.com/joho/godotenv"
)

type config struct {
	internal.DBConfig
	internal.WSPushConfig
	internal.WSTicketConfig
	internal.AIModelConfig
	AIQueueURL string `env:"AI_QUEUE_URL,notEmpty"`
}

func main() {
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
	sqsClient := sqs.NewFromConfig(awsCfg)

	connStore := ws.NewDynamoStore(cfg.ConnectionsTable, ddbClient)
	broadcaster := ws.NewAPIGWBroadcaster(connStore, apigwClient)
	aiEnqueuer := ai.NewSQSEnqueuer(cfg.AIQueueURL, sqsClient)
	ticketSigner, err := ws.NewTicketService(cfg.WSTicketSecret, cfg.WSTicketTTL)
	if err != nil {
		log.Fatalf("invalid ws ticket configuration: %v", err)
	}
	handler := app.NewHandler(app.HandlerDeps{
		Pool:         pool,
		Broadcaster:  broadcaster,
		AIEnqueuer:   aiEnqueuer,
		TicketSigner: ticketSigner,
		AIModel:      cfg.AIModel,
	})

	adapter := httpadapter.NewV2(handler)
	lambda.Start(adapter.ProxyWithContext)
}
