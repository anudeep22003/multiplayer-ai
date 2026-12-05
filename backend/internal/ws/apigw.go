package ws

import (
	"context"
	"errors"
	"log/slog"
	"sync"
	"time"

	"github.com/aws/aws-sdk-go-v2/aws"
	"github.com/aws/aws-sdk-go-v2/service/apigatewaymanagementapi"
	apigwtypes "github.com/aws/aws-sdk-go-v2/service/apigatewaymanagementapi/types"
)

const (
	defaultMaxBroadcastWorkers = 16
	defaultPostTimeout         = 5 * time.Second
	defaultCleanupTimeout      = 2 * time.Second
)

// ThreadConnectionStore is the narrow connection storage interface consumed by APIGWBroadcaster.
type ThreadConnectionStore interface {
	ListActiveConnectionIDsByThreadID(ctx context.Context, threadID string) ([]string, error)
	DeleteConnection(ctx context.Context, threadID, connectionID string) error
}

// ConnectionPoster is the narrow AWS API Gateway Management API interface
// consumed by APIGWBroadcaster. It is satisfied directly by *apigatewaymanagementapi.Client.
type ConnectionPoster interface {
	PostToConnection(ctx context.Context, params *apigatewaymanagementapi.PostToConnectionInput, optFns ...func(*apigatewaymanagementapi.Options)) (*apigatewaymanagementapi.PostToConnectionOutput, error)
}

// APIGWBroadcaster fans out real-time payloads to all WebSocket connections
// registered for a thread via AWS API Gateway Management API.
type APIGWBroadcaster struct {
	store          ThreadConnectionStore
	apigw          ConnectionPoster
	maxWorkers     int
	postTimeout    time.Duration
	cleanupTimeout time.Duration
}

// NewAPIGWBroadcaster constructs an APIGWBroadcaster with bounded fan-out concurrency.
func NewAPIGWBroadcaster(store ThreadConnectionStore, apigw ConnectionPoster) *APIGWBroadcaster {
	return &APIGWBroadcaster{
		store:          store,
		apigw:          apigw,
		maxWorkers:     defaultMaxBroadcastWorkers,
		postTimeout:    defaultPostTimeout,
		cleanupTimeout: defaultCleanupTimeout,
	}
}

// BroadcastToThread looks up all connectionIds for threadID and delivers payload
// concurrently. Stale sockets returning HTTP 410 GoneException are lazily deleted.
// Individual socket failures are logged without aborting remaining deliveries.
func (b *APIGWBroadcaster) BroadcastToThread(ctx context.Context, threadID string, payload []byte) error {
	connIDs, err := b.store.ListActiveConnectionIDsByThreadID(ctx, threadID)
	if err != nil {
		return err
	}
	if len(connIDs) == 0 {
		return nil
	}

	sem := make(chan struct{}, b.maxWorkers)
	var wg sync.WaitGroup

	for _, connID := range connIDs {
		wg.Add(1)
		sem <- struct{}{}
		go func(id string) {
			defer wg.Done()
			defer func() { <-sem }()
			b.deliverOne(ctx, threadID, id, payload)
		}(connID)
	}

	wg.Wait()
	return nil
}

func (b *APIGWBroadcaster) deliverOne(ctx context.Context, threadID, connectionID string, payload []byte) {
	postCtx, cancel := context.WithTimeout(ctx, b.postTimeout)
	defer cancel()

	_, err := b.apigw.PostToConnection(postCtx, &apigatewaymanagementapi.PostToConnectionInput{
		ConnectionId: aws.String(connectionID),
		Data:         payload,
	})
	if err == nil {
		return
	}

	var gone *apigwtypes.GoneException
	if errors.As(err, &gone) {
		cleanupCtx, cleanupCancel := context.WithTimeout(ctx, b.cleanupTimeout)
		defer cleanupCancel()

		if delErr := b.store.DeleteConnection(cleanupCtx, threadID, connectionID); delErr != nil {
			slog.Error("cleanup stale ws connection failed",
				"threadId", threadID,
				"connectionId", connectionID,
				"err", delErr,
			)
		}
		return
	}

	slog.Error("post to ws connection failed",
		"threadId", threadID,
		"connectionId", connectionID,
		"err", err,
	)
}
