package ws

import (
	"encoding/base64"
	"encoding/json"
	"errors"
	"strings"
	"testing"
	"time"
)

const (
	testTicketSecret = "0123456789abcdef0123456789abcdef"
	testAltSecret    = "fedcba9876543210fedcba9876543210"
)

func TestNewTicketServiceValidation(t *testing.T) {
	tests := []struct {
		name   string
		secret string
		ttl    time.Duration
	}{
		{name: "empty secret", secret: "", ttl: DefaultTicketTTL},
		{name: "short secret", secret: "too-short", ttl: DefaultTicketTTL},
		{name: "zero ttl", secret: testTicketSecret, ttl: 0},
		{name: "negative ttl", secret: testTicketSecret, ttl: -time.Second},
	}

	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			if _, err := NewTicketService(tc.secret, tc.ttl); err == nil {
				t.Fatalf("NewTicketService() expected error for %s, got nil", tc.name)
			}
		})
	}
}

func TestTicketServiceMintAndVerify(t *testing.T) {
	const (
		userID   = "11111111-1111-4111-8111-111111111111"
		threadID = "22222222-2222-4222-8222-222222222222"
		otherID  = "33333333-3333-4333-8333-333333333333"
	)

	now := time.Date(2026, 12, 7, 18, 0, 0, 0, time.UTC)
	svc, err := NewTicketService(testTicketSecret, DefaultTicketTTL)
	if err != nil {
		t.Fatalf("NewTicketService() error = %v", err)
	}
	svc.now = func() time.Time { return now }

	issued, err := svc.Mint(userID, threadID)
	if err != nil {
		t.Fatalf("Mint() error = %v", err)
	}

	wantExpiry := now.Add(DefaultTicketTTL)
	if !issued.ExpiresAt.Equal(wantExpiry) {
		t.Fatalf("ExpiresAt = %v, want %v", issued.ExpiresAt, wantExpiry)
	}

	claims, err := svc.Verify(issued.Token, threadID)
	if err != nil {
		t.Fatalf("Verify() error = %v", err)
	}
	if claims.UserID != userID || claims.ThreadID != threadID || claims.ExpiresAt != wantExpiry.Unix() {
		t.Fatalf("claims = %+v, want uid=%q tid=%q exp=%d", claims, userID, threadID, wantExpiry.Unix())
	}

	t.Run("mint rejects invalid UUIDs", func(t *testing.T) {
		if _, err := svc.Mint("not-a-uuid", threadID); !errors.Is(err, ErrInvalidTicket) {
			t.Errorf("Mint(bad user) err = %v, want ErrInvalidTicket", err)
		}
		if _, err := svc.Mint(userID, "not-a-uuid"); !errors.Is(err, ErrInvalidTicket) {
			t.Errorf("Mint(bad thread) err = %v, want ErrInvalidTicket", err)
		}
	})

	t.Run("verify rejects invalid inputs, tampering, wrong version, and thread mismatch", func(t *testing.T) {
		parts := strings.Split(issued.Token, ".")
		tamperedPayload := base64.RawURLEncoding.EncodeToString([]byte(`{"uid":"` + otherID + `","tid":"` + threadID + `","exp":9999999999}`))
		tamperedToken := parts[0] + "." + tamperedPayload + "." + parts[2]
		wrongVersionToken := "v2." + parts[1] + "." + parts[2]

		otherSvc, _ := NewTicketService(testAltSecret, DefaultTicketTTL)
		otherSvc.now = func() time.Time { return now }
		wrongSecretTicket, _ := otherSvc.Mint(userID, threadID)

		invalidJSONToken := func() string {
			badPayload := base64.RawURLEncoding.EncodeToString([]byte("{not-json"))
			input := "v1." + badPayload
			return input + "." + base64.RawURLEncoding.EncodeToString(svc.sign(input))
		}()

		nonUUIDClaimToken := func() string {
			payload, _ := json.Marshal(TicketClaims{UserID: "bad", ThreadID: threadID, ExpiresAt: wantExpiry.Unix()})
			input := "v1." + base64.RawURLEncoding.EncodeToString(payload)
			return input + "." + base64.RawURLEncoding.EncodeToString(svc.sign(input))
		}()

		tests := []struct {
			name     string
			token    string
			threadID string
		}{
			{name: "empty token", token: "", threadID: threadID},
			{name: "invalid expected thread UUID", token: issued.Token, threadID: "not-a-uuid"},
			{name: "too few segments", token: "v1.abc", threadID: threadID},
			{name: "empty segment", token: "v1..sig", threadID: threadID},
			{name: "wrong version", token: wrongVersionToken, threadID: threadID},
			{name: "bad base64 signature", token: parts[0] + "." + parts[1] + ".***", threadID: threadID},
			{name: "tampered payload", token: tamperedToken, threadID: threadID},
			{name: "wrong secret", token: wrongSecretTicket.Token, threadID: threadID},
			{name: "thread mismatch", token: issued.Token, threadID: otherID},
			{name: "corrupt JSON under valid signature", token: invalidJSONToken, threadID: threadID},
			{name: "non-UUID userId under valid signature", token: nonUUIDClaimToken, threadID: threadID},
		}

		for _, tc := range tests {
			t.Run(tc.name, func(t *testing.T) {
				if _, err := svc.Verify(tc.token, tc.threadID); !errors.Is(err, ErrInvalidTicket) {
					t.Errorf("Verify() error = %v, want ErrInvalidTicket", err)
				}
			})
		}
	})

	t.Run("verify detects expired tickets at and past expiry", func(t *testing.T) {
		atExpiry := wantExpiry
		svc.now = func() time.Time { return atExpiry }
		if _, err := svc.Verify(issued.Token, threadID); !errors.Is(err, ErrExpiredTicket) {
			t.Fatalf("Verify(at expiry) error = %v, want ErrExpiredTicket", err)
		}

		afterExpiry := wantExpiry.Add(time.Second)
		svc.now = func() time.Time { return afterExpiry }
		if _, err := svc.Verify(issued.Token, threadID); !errors.Is(err, ErrExpiredTicket) {
			t.Fatalf("Verify(after expiry) error = %v, want ErrExpiredTicket", err)
		}
	})
}
