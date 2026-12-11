package main

import (
	"context"
	"errors"
	"net/http"
	"testing"
	"time"

	"github.com/anudeep22003/multiplayer-ai/internal/ws"
	"github.com/aws/aws-lambda-go/events"
)

const (
	testSecret   = "0123456789abcdef0123456789abcdef"
	testUserID   = "11111111-1111-4111-8111-111111111111"
	testThreadID = "22222222-2222-4222-8222-222222222222"
	testOtherTID = "33333333-3333-4333-8333-333333333333"
)

type spyLifecycle struct {
	onConnectCalled    bool
	gotConnID          string
	gotThreadID        string
	gotUserID          string
	onConnectErr       error
	onDisconnectCalled bool
	onDisconnectErr    error
}

func (s *spyLifecycle) OnConnect(_ context.Context, connectionID, threadID, userID string) error {
	s.onConnectCalled = true
	s.gotConnID = connectionID
	s.gotThreadID = threadID
	s.gotUserID = userID
	return s.onConnectErr
}

func (s *spyLifecycle) OnDisconnect(_ context.Context, connectionID string) error {
	s.onDisconnectCalled = true
	s.gotConnID = connectionID
	return s.onDisconnectErr
}

type stubVerifier struct {
	claims ws.TicketClaims
	err    error
}

func (s stubVerifier) Verify(string, string) (ws.TicketClaims, error) {
	return s.claims, s.err
}

func newRequest(route string, query map[string]string) events.APIGatewayWebsocketProxyRequest {
	return events.APIGatewayWebsocketProxyRequest{
		QueryStringParameters: query,
		RequestContext: events.APIGatewayWebsocketProxyRequestContext{
			RouteKey:     route,
			ConnectionID: "conn-1",
		},
	}
}

func TestWSHandler(t *testing.T) {
	verifier, err := ws.NewTicketService(testSecret, 30*time.Second)
	if err != nil {
		t.Fatalf("NewTicketService() error = %v", err)
	}
	issued, err := verifier.Mint(testUserID, testThreadID)
	if err != nil {
		t.Fatalf("Mint() error = %v", err)
	}

	t.Run("$connect rejects missing, invalid, and mismatched tickets before OnConnect", func(t *testing.T) {
		tests := []struct {
			name  string
			query map[string]string
		}{
			{
				name:  "legacy userId param without ticket",
				query: map[string]string{"threadId": testThreadID, "userId": testUserID},
			},
			{
				name:  "missing ticket",
				query: map[string]string{"threadId": testThreadID},
			},
			{
				name:  "tampered ticket",
				query: map[string]string{"threadId": testThreadID, "ticket": issued.Token + "tamper"},
			},
			{
				name:  "thread mismatch",
				query: map[string]string{"threadId": testOtherTID, "ticket": issued.Token},
			},
		}

		for _, tc := range tests {
			t.Run(tc.name, func(t *testing.T) {
				hooks := &spyLifecycle{}
				resp, err := newHandler(hooks, verifier)(context.Background(), newRequest(routeConnect, tc.query))
				if err != nil {
					t.Fatalf("handler err = %v", err)
				}
				if resp.StatusCode != http.StatusUnauthorized {
					t.Fatalf("status = %d, want %d", resp.StatusCode, http.StatusUnauthorized)
				}
				if hooks.onConnectCalled {
					t.Fatal("OnConnect must not be called when ticket verification fails")
				}
			})
		}
	})

	t.Run("$connect rejects expired ticket deterministically before OnConnect", func(t *testing.T) {
		hooks := &spyLifecycle{}
		expiredVerifier := stubVerifier{err: ws.ErrExpiredTicket}
		resp, err := newHandler(hooks, expiredVerifier)(context.Background(), newRequest(routeConnect, map[string]string{
			"threadId": testThreadID,
			"ticket":   issued.Token,
		}))
		if err != nil {
			t.Fatalf("handler err = %v", err)
		}
		if resp.StatusCode != http.StatusUnauthorized {
			t.Fatalf("status = %d, want %d", resp.StatusCode, http.StatusUnauthorized)
		}
		if hooks.onConnectCalled {
			t.Fatal("OnConnect must not be called for expired tickets")
		}
	})

	t.Run("$connect accepts valid ticket and passes verified userID to OnConnect", func(t *testing.T) {
		hooks := &spyLifecycle{}
		resp, err := newHandler(hooks, verifier)(context.Background(), newRequest(routeConnect, map[string]string{
			"threadId": testThreadID,
			"ticket":   issued.Token,
		}))
		if err != nil {
			t.Fatalf("handler err = %v", err)
		}
		if resp.StatusCode != http.StatusOK {
			t.Fatalf("status = %d, want %d", resp.StatusCode, http.StatusOK)
		}
		if !hooks.onConnectCalled || hooks.gotConnID != "conn-1" || hooks.gotThreadID != testThreadID || hooks.gotUserID != testUserID {
			t.Fatalf("unexpected OnConnect args: %+v", hooks)
		}
	})

	t.Run("$connect maps hook errors cleanly", func(t *testing.T) {
		tests := []struct {
			name     string
			hookErr  error
			wantCode int
		}{
			{name: "unauthorized", hookErr: ws.ErrUnauthorized, wantCode: http.StatusUnauthorized},
			{name: "forbidden", hookErr: ws.ErrForbidden, wantCode: http.StatusForbidden},
			{name: "unexpected", hookErr: errors.New("ddb down"), wantCode: http.StatusInternalServerError},
		}

		for _, tc := range tests {
			t.Run(tc.name, func(t *testing.T) {
				hooks := &spyLifecycle{onConnectErr: tc.hookErr}
				resp, err := newHandler(hooks, verifier)(context.Background(), newRequest(routeConnect, map[string]string{
					"threadId": testThreadID,
					"ticket":   issued.Token,
				}))
				if err != nil {
					t.Fatalf("handler err = %v", err)
				}
				if resp.StatusCode != tc.wantCode {
					t.Fatalf("status = %d, want %d", resp.StatusCode, tc.wantCode)
				}
			})
		}
	})

	t.Run("$disconnect and $default return 200", func(t *testing.T) {
		hooks := &spyLifecycle{}
		respDisc, err := newHandler(hooks, verifier)(context.Background(), newRequest(routeDisconnect, nil))
		if err != nil || respDisc.StatusCode != http.StatusOK || !hooks.onDisconnectCalled {
			t.Fatalf("$disconnect resp=%+v err=%v called=%v", respDisc, err, hooks.onDisconnectCalled)
		}

		respDef, err := newHandler(hooks, verifier)(context.Background(), newRequest(routeDefault, nil))
		if err != nil || respDef.StatusCode != http.StatusOK {
			t.Fatalf("$default resp=%+v err=%v", respDef, err)
		}
	})
}
