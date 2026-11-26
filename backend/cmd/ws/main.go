package main

import (
	"context"
	"log/slog"
	"net/http"

	"github.com/aws/aws-lambda-go/events"
	"github.com/aws/aws-lambda-go/lambda"
)

func handler(ctx context.Context, req events.APIGatewayWebsocketProxyRequest) (events.APIGatewayProxyResponse, error) {
	slog.Info("ws event: route=%s connId=%s query=%v",
		req.RequestContext.RouteKey,
		req.RequestContext.ConnectionID,
		req.QueryStringParameters,
	)

	switch req.RequestContext.RouteKey {
	case "$connect", "$disconnect", "$default":
		return events.APIGatewayProxyResponse{
			StatusCode: http.StatusOK,
		}, nil
	default:
		return events.APIGatewayProxyResponse{
			StatusCode: http.StatusBadRequest,
		}, nil
	}
}

func main() {
	lambda.Start(handler)
}
