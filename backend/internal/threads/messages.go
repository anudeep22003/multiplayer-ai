package threads

import "context"

// ListMessages returns all messages in threadID if userID is a participant.
func (s *Service) ListMessages(ctx context.Context, threadID, userID string) ([]Message, error) {
	ok, err := s.store.IsParticipant(ctx, threadID, userID)
	if err != nil {
		return nil, err
	}
	if !ok {
		return nil, ErrForbidden
	}

	return s.store.ListMessages(ctx, threadID)
}
