package ws

import (
	"context"
	"fmt"
	"strconv"

	"github.com/aws/aws-sdk-go-v2/aws"
	"github.com/aws/aws-sdk-go-v2/service/dynamodb"
	ddbtypes "github.com/aws/aws-sdk-go-v2/service/dynamodb/types"
)

const (
	connectionIDIndexName = "ConnectionIdIndex"

	attrThreadID     = "threadId"
	attrConnectionID = "connectionId"
	attrUserID       = "userId"
	attrExpireAt     = "expireAt"

	exprValThreadID     = ":threadId"
	exprValConnectionID = ":connectionId"

	keyCondByThreadID     = attrThreadID + " = " + exprValThreadID
	keyCondByConnectionID = attrConnectionID + " = " + exprValConnectionID
)

// DynamoAPI is the narrow AWS DynamoDB client interface consumed by DynamoStore.
// It is satisfied directly by *dynamodb.Client.
type DynamoAPI interface {
	PutItem(ctx context.Context, params *dynamodb.PutItemInput, optFns ...func(*dynamodb.Options)) (*dynamodb.PutItemOutput, error)
	Query(ctx context.Context, params *dynamodb.QueryInput, optFns ...func(*dynamodb.Options)) (*dynamodb.QueryOutput, error)
	DeleteItem(ctx context.Context, params *dynamodb.DeleteItemInput, optFns ...func(*dynamodb.Options)) (*dynamodb.DeleteItemOutput, error)
}

// DynamoStore owns all DynamoDB operations for the ephemeral WebSocket
// connections table (PK: threadId, SK: connectionId, GSI: ConnectionIdIndex).
type DynamoStore struct {
	tableName string
	indexName string
	ddb       DynamoAPI
}

// NewDynamoStore constructs a DynamoStore bound to tableName and ddb.
func NewDynamoStore(tableName string, ddb DynamoAPI) *DynamoStore {
	return &DynamoStore{
		tableName: tableName,
		indexName: connectionIDIndexName,
		ddb:       ddb,
	}
}

// SaveConnection writes a WebSocket connection record with a DynamoDB TTL
// (expireAt as Unix epoch seconds stored as a Number attribute).
func (s *DynamoStore) SaveConnection(ctx context.Context, threadID, connectionID, userID string, expireAt int64) error {
	_, err := s.ddb.PutItem(ctx, &dynamodb.PutItemInput{
		TableName: aws.String(s.tableName),
		Item: map[string]ddbtypes.AttributeValue{
			attrThreadID:     &ddbtypes.AttributeValueMemberS{Value: threadID},
			attrConnectionID: &ddbtypes.AttributeValueMemberS{Value: connectionID},
			attrUserID:       &ddbtypes.AttributeValueMemberS{Value: userID},
			attrExpireAt:     &ddbtypes.AttributeValueMemberN{Value: strconv.FormatInt(expireAt, 10)},
		},
	})
	if err != nil {
		return fmt.Errorf("put ws connection: %w", err)
	}
	return nil
}

// ListActiveConnectionIDsByThreadID returns all active WebSocket connectionIds
// subscribed to threadID.
func (s *DynamoStore) ListActiveConnectionIDsByThreadID(ctx context.Context, threadID string) ([]string, error) {
	var (
		connIDs []string
		lastKey map[string]ddbtypes.AttributeValue
	)

	// DynamoDB caps every Query response at 1 MB of evaluated data. When a
	// partition holds more items than fit in a single page, DynamoDB returns
	// LastEvaluatedKey; we pass it back as ExclusiveStartKey until empty so no
	// active connections are silently dropped.
	for {
		out, err := s.ddb.Query(ctx, &dynamodb.QueryInput{
			TableName:              aws.String(s.tableName),
			KeyConditionExpression: aws.String(keyCondByThreadID),
			ExpressionAttributeValues: map[string]ddbtypes.AttributeValue{
				exprValThreadID: &ddbtypes.AttributeValueMemberS{Value: threadID},
			},
			ProjectionExpression: aws.String(attrConnectionID),
			ExclusiveStartKey:    lastKey,
		})
		if err != nil {
			return nil, fmt.Errorf("query connections by thread: %w", err)
		}

		for _, item := range out.Items {
			if attr, ok := item[attrConnectionID].(*ddbtypes.AttributeValueMemberS); ok && attr.Value != "" {
				connIDs = append(connIDs, attr.Value)
			}
		}

		if len(out.LastEvaluatedKey) == 0 {
			break
		}
		lastKey = out.LastEvaluatedKey
	}

	return connIDs, nil
}

// DeleteConnection removes a single (threadId, connectionId) record from the connections table.
func (s *DynamoStore) DeleteConnection(ctx context.Context, threadID, connectionID string) error {
	_, err := s.ddb.DeleteItem(ctx, &dynamodb.DeleteItemInput{
		TableName: aws.String(s.tableName),
		Key: map[string]ddbtypes.AttributeValue{
			attrThreadID:     &ddbtypes.AttributeValueMemberS{Value: threadID},
			attrConnectionID: &ddbtypes.AttributeValueMemberS{Value: connectionID},
		},
	})
	if err != nil {
		return fmt.Errorf("delete ws connection: %w", err)
	}
	return nil
}

// DeleteConnectionsByConnectionID looks up threadId(s) via ConnectionIdIndex and
// deletes each matching record. It is idempotent if the connection was already removed.
func (s *DynamoStore) DeleteConnectionsByConnectionID(ctx context.Context, connectionID string) error {
	var (
		threadIDs []string
		lastKey   map[string]ddbtypes.AttributeValue
	)

	// Loop on LastEvaluatedKey in case the GSI query spans multiple 1 MB pages.
	for {
		out, err := s.ddb.Query(ctx, &dynamodb.QueryInput{
			TableName:              aws.String(s.tableName),
			IndexName:              aws.String(s.indexName),
			KeyConditionExpression: aws.String(keyCondByConnectionID),
			ExpressionAttributeValues: map[string]ddbtypes.AttributeValue{
				exprValConnectionID: &ddbtypes.AttributeValueMemberS{Value: connectionID},
			},
			ProjectionExpression: aws.String(attrThreadID),
			ExclusiveStartKey:    lastKey,
		})
		if err != nil {
			return fmt.Errorf("query connection index: %w", err)
		}

		for _, item := range out.Items {
			if attr, ok := item[attrThreadID].(*ddbtypes.AttributeValueMemberS); ok && attr.Value != "" {
				threadIDs = append(threadIDs, attr.Value)
			}
		}

		if len(out.LastEvaluatedKey) == 0 {
			break
		}
		lastKey = out.LastEvaluatedKey
	}

	for _, threadID := range threadIDs {
		if err := s.DeleteConnection(ctx, threadID, connectionID); err != nil {
			return err
		}
	}

	return nil
}
