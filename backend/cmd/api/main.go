package main

import (
	"context"
	"errors"
	"io/fs"
	"log"

	"github.com/anudeep22003/multiplayer-ai/internal"
	"github.com/anudeep22003/multiplayer-ai/internal/app"
	"github.com/anudeep22003/multiplayer-ai/internal/postgres"
	"github.com/anudeep22003/multiplayer-ai/internal/ws"
	"github.com/aws/aws-lambda-go/lambda"
	"github.com/aws/aws-sdk-go-v2/aws"
	awsconfig "github.com/aws/aws-sdk-go-v2/config"
	"github.com/aws/aws-sdk-go-v2/service/apigatewaymanagementapi"
	"github.com/aws/aws-sdk-go-v2/service/dynamodb"
	"github.com/awslabs/aws-lambda-go-api-proxy/httpadapter"
	"github.com/joho/godotenv"
)

func main() {
	if err := godotenv.Load(".env.local"); err != nil && !errors.Is(err, fs.ErrNotExist) {
		log.Fatalf("load .env.local: %v", err)
	}

	cfg, err := internal.Load()
	if err != nil {
		log.Fatal("invalid application configuration")
	}
	if cfg.ConnectionsTable == "" || cfg.WSManagementEndpoint == "" {
		log.Fatal("CONNECTIONS_TABLE and WS_MANAGEMENT_ENDPOINT must be set")
	}

	ctx := context.Background()

	pool, err := postgres.NewPool(ctx, &cfg)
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
	handler := app.NewHandler(pool, broadcaster)

	adapter := httpadapter.NewV2(handler)
	lambda.Start(adapter.ProxyWithContext)
}
