package main

import (
	"context"
	"errors"
	"io/fs"
	"log"
	"log/slog"
	"net/http"

	"github.com/anudeep22003/multiplayer-ai/internal"
	"github.com/anudeep22003/multiplayer-ai/internal/db"
	"github.com/anudeep22003/multiplayer-ai/internal/postgres"
	"github.com/anudeep22003/multiplayer-ai/internal/ws"
	"github.com/aws/aws-lambda-go/events"
	"github.com/aws/aws-lambda-go/lambda"
	awsconfig "github.com/aws/aws-sdk-go-v2/config"
	"github.com/aws/aws-sdk-go-v2/service/dynamodb"
	"github.com/joho/godotenv"
)

const (
	routeConnect    = "$connect"
	routeDisconnect = "$disconnect"
	routeDefault    = "$default"

	queryParamThreadID = "threadId"
	queryParamUserID   = "userId"
)

func newHandler(lifecycle *ws.Lifecycle) func(context.Context, events.APIGatewayWebsocketProxyRequest) (events.APIGatewayProxyResponse, error) {
	return func(ctx context.Context, req events.APIGatewayWebsocketProxyRequest) (events.APIGatewayProxyResponse, error) {
		route := req.RequestContext.RouteKey
		connID := req.RequestContext.ConnectionID

		slog.Info("ws event",
			"route", route,
			"connId", connID,
		)

		switch route {
		case routeConnect:
			threadID := req.QueryStringParameters[queryParamThreadID]
			userID := req.QueryStringParameters[queryParamUserID]
			if err := lifecycle.Connect(ctx, connID, threadID, userID); err != nil {
				switch {
				case errors.Is(err, ws.ErrUnauthorized):
					return events.APIGatewayProxyResponse{StatusCode: http.StatusUnauthorized}, nil
				case errors.Is(err, ws.ErrForbidden):
					return events.APIGatewayProxyResponse{StatusCode: http.StatusForbidden}, nil
				default:
					slog.Error("ws connect failed", "connId", connID, "threadId", threadID, "err", err)
					return events.APIGatewayProxyResponse{StatusCode: http.StatusInternalServerError}, nil
				}
			}
			return events.APIGatewayProxyResponse{StatusCode: http.StatusOK}, nil

		case routeDisconnect:
			if err := lifecycle.Disconnect(ctx, connID); err != nil {
				slog.Error("ws disconnect failed", "connId", connID, "err", err)
			}
			return events.APIGatewayProxyResponse{StatusCode: http.StatusOK}, nil

		case routeDefault:
			return events.APIGatewayProxyResponse{StatusCode: http.StatusOK}, nil

		default:
			return events.APIGatewayProxyResponse{StatusCode: http.StatusBadRequest}, nil
		}
	}
}

func main() {
	if err := godotenv.Load(".env.local"); err != nil && !errors.Is(err, fs.ErrNotExist) {
		log.Fatalf("load .env.local: %v", err)
	}

	cfg, err := internal.Load()
	if err != nil {
		log.Fatal("invalid application configuration")
	}
	if cfg.ConnectionsTable == "" {
		log.Fatal("CONNECTIONS_TABLE must be set")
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
	connStore := ws.NewDynamoStore(cfg.ConnectionsTable, ddbClient)
	lifecycle := ws.NewLifecycle(connStore, db.New(pool))

	lambda.Start(newHandler(lifecycle))
}
