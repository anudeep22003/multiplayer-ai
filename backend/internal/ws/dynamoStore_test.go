package ws

import (
	"context"
	"reflect"
	"strconv"
	"testing"

	"github.com/aws/aws-sdk-go-v2/aws"
	"github.com/aws/aws-sdk-go-v2/service/dynamodb"
	ddbtypes "github.com/aws/aws-sdk-go-v2/service/dynamodb/types"
)

const testConnectionsTable = "test-ws-connections"

type fakeDynamoAPI struct {
	putFn    func(ctx context.Context, params *dynamodb.PutItemInput) (*dynamodb.PutItemOutput, error)
	queryFn  func(ctx context.Context, params *dynamodb.QueryInput) (*dynamodb.QueryOutput, error)
	deleteFn func(ctx context.Context, params *dynamodb.DeleteItemInput) (*dynamodb.DeleteItemOutput, error)
}

func (f *fakeDynamoAPI) PutItem(ctx context.Context, params *dynamodb.PutItemInput, _ ...func(*dynamodb.Options)) (*dynamodb.PutItemOutput, error) {
	return f.putFn(ctx, params)
}

func (f *fakeDynamoAPI) Query(ctx context.Context, params *dynamodb.QueryInput, _ ...func(*dynamodb.Options)) (*dynamodb.QueryOutput, error) {
	return f.queryFn(ctx, params)
}

func (f *fakeDynamoAPI) DeleteItem(ctx context.Context, params *dynamodb.DeleteItemInput, _ ...func(*dynamodb.Options)) (*dynamodb.DeleteItemOutput, error) {
	return f.deleteFn(ctx, params)
}

func TestDynamoStoreSaveConnection(t *testing.T) {
	const (
		threadID = "thread-1"
		connID   = "conn-1"
		userID   = "user-1"
		expireAt = int64(1735689600)
	)

	var gotInput *dynamodb.PutItemInput
	ddb := &fakeDynamoAPI{
		putFn: func(_ context.Context, params *dynamodb.PutItemInput) (*dynamodb.PutItemOutput, error) {
			gotInput = params
			return &dynamodb.PutItemOutput{}, nil
		},
	}

	store := NewDynamoStore(testConnectionsTable, ddb)
	if err := store.SaveConnection(context.Background(), threadID, connID, userID, expireAt); err != nil {
		t.Fatalf("SaveConnection() error = %v", err)
	}

	if aws.ToString(gotInput.TableName) != testConnectionsTable {
		t.Fatalf("TableName = %q, want %q", aws.ToString(gotInput.TableName), testConnectionsTable)
	}
	if got := gotInput.Item[attrThreadID].(*ddbtypes.AttributeValueMemberS).Value; got != threadID {
		t.Fatalf("threadId = %q, want %q", got, threadID)
	}
	if got := gotInput.Item[attrConnectionID].(*ddbtypes.AttributeValueMemberS).Value; got != connID {
		t.Fatalf("connectionId = %q, want %q", got, connID)
	}
	if got := gotInput.Item[attrUserID].(*ddbtypes.AttributeValueMemberS).Value; got != userID {
		t.Fatalf("userId = %q, want %q", got, userID)
	}
	if got := gotInput.Item[attrExpireAt].(*ddbtypes.AttributeValueMemberN).Value; got != strconv.FormatInt(expireAt, 10) {
		t.Fatalf("expireAt = %q, want %q", got, strconv.FormatInt(expireAt, 10))
	}
}

func TestDynamoStoreListActiveConnectionIDsByThreadIDPagination(t *testing.T) {
	page := 0
	ddb := &fakeDynamoAPI{
		queryFn: func(_ context.Context, params *dynamodb.QueryInput) (*dynamodb.QueryOutput, error) {
			page++
			if aws.ToString(params.ProjectionExpression) != attrConnectionID {
				t.Fatalf("ProjectionExpression = %q, want %q", aws.ToString(params.ProjectionExpression), attrConnectionID)
			}
			if page == 1 {
				if params.ExclusiveStartKey != nil {
					t.Fatalf("page 1 ExclusiveStartKey should be nil")
				}
				return &dynamodb.QueryOutput{
					Items: []map[string]ddbtypes.AttributeValue{
						{attrConnectionID: &ddbtypes.AttributeValueMemberS{Value: "conn-1"}},
					},
					LastEvaluatedKey: map[string]ddbtypes.AttributeValue{
						attrConnectionID: &ddbtypes.AttributeValueMemberS{Value: "conn-1"},
					},
				}, nil
			}
			if params.ExclusiveStartKey == nil {
				t.Fatalf("page 2 ExclusiveStartKey should be set")
			}
			return &dynamodb.QueryOutput{
				Items: []map[string]ddbtypes.AttributeValue{
					{attrConnectionID: &ddbtypes.AttributeValueMemberS{Value: "conn-2"}},
				},
			}, nil
		},
	}

	store := NewDynamoStore(testConnectionsTable, ddb)
	got, err := store.ListActiveConnectionIDsByThreadID(context.Background(), "thread-1")
	if err != nil {
		t.Fatalf("ListActiveConnectionIDsByThreadID() error = %v", err)
	}
	want := []string{"conn-1", "conn-2"}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("ListActiveConnectionIDsByThreadID() = %v, want %v", got, want)
	}
}

func TestDynamoStoreDeleteConnectionsByConnectionID(t *testing.T) {
	t.Run("queries ConnectionIdIndex and deletes matching item", func(t *testing.T) {
		var deletedThread, deletedConn string
		ddb := &fakeDynamoAPI{
			queryFn: func(_ context.Context, params *dynamodb.QueryInput) (*dynamodb.QueryOutput, error) {
				if aws.ToString(params.IndexName) != connectionIDIndexName {
					t.Fatalf("IndexName = %q, want %q", aws.ToString(params.IndexName), connectionIDIndexName)
				}
				return &dynamodb.QueryOutput{
					Items: []map[string]ddbtypes.AttributeValue{
						{attrThreadID: &ddbtypes.AttributeValueMemberS{Value: "thread-9"}},
					},
				}, nil
			},
			deleteFn: func(_ context.Context, params *dynamodb.DeleteItemInput) (*dynamodb.DeleteItemOutput, error) {
				deletedThread = params.Key[attrThreadID].(*ddbtypes.AttributeValueMemberS).Value
				deletedConn = params.Key[attrConnectionID].(*ddbtypes.AttributeValueMemberS).Value
				return &dynamodb.DeleteItemOutput{}, nil
			},
		}

		store := NewDynamoStore(testConnectionsTable, ddb)
		if err := store.DeleteConnectionsByConnectionID(context.Background(), "conn-9"); err != nil {
			t.Fatalf("DeleteConnectionsByConnectionID() error = %v", err)
		}
		if deletedThread != "thread-9" || deletedConn != "conn-9" {
			t.Fatalf("deleted (%q, %q), want (%q, %q)", deletedThread, deletedConn, "thread-9", "conn-9")
		}
	})

	t.Run("idempotent when item already deleted", func(t *testing.T) {
		deleteCalled := false
		ddb := &fakeDynamoAPI{
			queryFn: func(context.Context, *dynamodb.QueryInput) (*dynamodb.QueryOutput, error) {
				return &dynamodb.QueryOutput{}, nil
			},
			deleteFn: func(context.Context, *dynamodb.DeleteItemInput) (*dynamodb.DeleteItemOutput, error) {
				deleteCalled = true
				return &dynamodb.DeleteItemOutput{}, nil
			},
		}

		store := NewDynamoStore(testConnectionsTable, ddb)
		if err := store.DeleteConnectionsByConnectionID(context.Background(), "conn-missing"); err != nil {
			t.Fatalf("DeleteConnectionsByConnectionID() error = %v", err)
		}
		if deleteCalled {
			t.Fatalf("DeleteItem should not be called when GSI returns no items")
		}
	})
}
