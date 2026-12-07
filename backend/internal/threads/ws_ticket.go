package threads

import (
	"context"

	"github.com/anudeep22003/multiplayer-ai/internal/ws"
)

// WSTicketSigner mints short-lived WebSocket connect tickets scoped to (userID, threadID).
type WSTicketSigner interface {
	Mint(userID, threadID string) (ws.IssuedTicket, error)
}

// IssueWSTicket verifies thread membership and mints a short-lived WebSocket connect ticket.
func (s *Service) IssueWSTicket(ctx context.Context, threadID, userID string) (ws.IssuedTicket, error) {
	if s.ticketSigner == nil {
		return ws.IssuedTicket{}, ErrWSTicketsUnavailable
	}

	ok, err := s.store.IsParticipant(ctx, threadID, userID)
	if err != nil {
		return ws.IssuedTicket{}, err
	}
	if !ok {
		return ws.IssuedTicket{}, ErrForbidden
	}

	return s.ticketSigner.Mint(userID, threadID)
}
