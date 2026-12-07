package ws

import (
	"crypto/hmac"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"time"
)

const (
	ticketVersion        = "v1"
	ticketSeparator      = "."
	ticketSegmentCount   = 3
	minTicketSecretBytes = 32

	// DefaultTicketTTL is the default validity window for stateless WebSocket connect tickets.
	DefaultTicketTTL = 30 * time.Second
)

var (
	// ErrInvalidTicket indicates a malformed, tampered, or mismatched WebSocket ticket.
	ErrInvalidTicket = errors.New("invalid websocket ticket")
	// ErrExpiredTicket indicates a validly signed WebSocket ticket whose expiry has elapsed.
	ErrExpiredTicket = errors.New("expired websocket ticket")
)

// TicketClaims holds the authenticated user and thread bound to a WebSocket connect ticket.
type TicketClaims struct {
	UserID    string `json:"uid"`
	ThreadID  string `json:"tid"`
	ExpiresAt int64  `json:"exp"`
}

// IssuedTicket is the opaque token and expiry returned to clients requesting WS access.
type IssuedTicket struct {
	Token     string
	ExpiresAt time.Time
}

// TicketService mints and verifies short-lived HMAC-SHA256 WebSocket connect tickets.
type TicketService struct {
	secret []byte
	ttl    time.Duration
	now    func() time.Time
}

// NewTicketService constructs a TicketService enforcing a minimum secret length and positive TTL.
func NewTicketService(secret string, ttl time.Duration) (*TicketService, error) {
	if len(secret) < minTicketSecretBytes {
		return nil, fmt.Errorf("ws ticket secret must be at least %d bytes", minTicketSecretBytes)
	}
	if ttl <= 0 {
		return nil, errors.New("ws ticket ttl must be positive")
	}

	return &TicketService{
		secret: []byte(secret),
		ttl:    ttl,
		now:    time.Now,
	}, nil
}

// Mint issues an HMAC-signed WebSocket connect ticket scoped to (userID, threadID).
func (s *TicketService) Mint(userID, threadID string) (IssuedTicket, error) {
	if !isValidUUID(userID) || !isValidUUID(threadID) {
		return IssuedTicket{}, ErrInvalidTicket
	}

	expiresAt := s.now().UTC().Add(s.ttl).Truncate(time.Second)
	claims := TicketClaims{
		UserID:    userID,
		ThreadID:  threadID,
		ExpiresAt: expiresAt.Unix(),
	}

	payloadJSON, err := json.Marshal(claims)
	if err != nil {
		return IssuedTicket{}, fmt.Errorf("marshal ws ticket claims: %w", err)
	}

	signingInput := ticketVersion + ticketSeparator + base64.RawURLEncoding.EncodeToString(payloadJSON)
	sig := s.sign(signingInput)

	return IssuedTicket{
		Token:     signingInput + ticketSeparator + base64.RawURLEncoding.EncodeToString(sig),
		ExpiresAt: expiresAt,
	}, nil
}

// Verify checks the ticket's signature, expiry, and target threadID, returning its verified claims.
func (s *TicketService) Verify(token, expectedThreadID string) (TicketClaims, error) {
	if token == "" || !isValidUUID(expectedThreadID) {
		return TicketClaims{}, ErrInvalidTicket
	}

	parts := strings.Split(token, ticketSeparator)
	if len(parts) != ticketSegmentCount || parts[0] != ticketVersion || parts[1] == "" || parts[2] == "" {
		return TicketClaims{}, ErrInvalidTicket
	}

	sigBytes, err := base64.RawURLEncoding.DecodeString(parts[2])
	if err != nil {
		return TicketClaims{}, ErrInvalidTicket
	}

	// Verify HMAC before parsing JSON so untrusted payloads are never unmarshaled.
	expectedSig := s.sign(parts[0] + ticketSeparator + parts[1])
	if !hmac.Equal(sigBytes, expectedSig) {
		return TicketClaims{}, ErrInvalidTicket
	}

	payloadJSON, err := base64.RawURLEncoding.DecodeString(parts[1])
	if err != nil {
		return TicketClaims{}, ErrInvalidTicket
	}

	var claims TicketClaims
	if err := json.Unmarshal(payloadJSON, &claims); err != nil {
		return TicketClaims{}, ErrInvalidTicket
	}

	if claims.ExpiresAt <= s.now().UTC().Unix() {
		return TicketClaims{}, ErrExpiredTicket
	}

	if !isValidUUID(claims.UserID) || !isValidUUID(claims.ThreadID) {
		return TicketClaims{}, ErrInvalidTicket
	}

	if !strings.EqualFold(claims.ThreadID, expectedThreadID) {
		return TicketClaims{}, ErrInvalidTicket
	}

	return claims, nil
}

func (s *TicketService) sign(signingInput string) []byte {
	mac := hmac.New(sha256.New, s.secret)
	_, _ = mac.Write([]byte(signingInput))
	return mac.Sum(nil)
}
