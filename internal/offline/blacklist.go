package offline

import (
	"context"
	"slices"
	"strings"
	"time"

	"github.com/ppxb/miyabi/internal/database"
)

const (
	blacklistSetting    = "offline.blacklist"
	maxBlacklistedItems = 500
)

// BlacklistedMagnet records a magnet hash that failed or stalled on 115 so
// future smart picks and auto-failovers skip it automatically.
type BlacklistedMagnet struct {
	Hash      string    `json:"hash"`
	Code      string    `json:"code,omitempty"`
	Reason    string    `json:"reason,omitempty"`
	CreatedAt time.Time `json:"created_at"`
}

// Blacklist returns all currently blacklisted magnet hashes, newest first.
func (s *Service) Blacklist(ctx context.Context) ([]BlacklistedMagnet, error) {
	items, _, err := database.LoadSetting[[]BlacklistedMagnet](ctx, s.database, blacklistSetting)
	if err != nil {
		return nil, err
	}
	if items == nil {
		return []BlacklistedMagnet{}, nil
	}
	return items, nil
}

// RemoveBlacklist removes one hash from the magnet blacklist.
func (s *Service) RemoveBlacklist(ctx context.Context, hash string) error {
	target := strings.ToLower(strings.TrimSpace(hash))
	if target == "" {
		return nil
	}
	items, err := s.Blacklist(ctx)
	if err != nil {
		return err
	}
	filtered := make([]BlacklistedMagnet, 0, len(items))
	for _, item := range items {
		if strings.ToLower(item.Hash) != target {
			filtered = append(filtered, item)
		}
	}
	return database.SaveSetting(ctx, s.database, blacklistSetting, filtered)
}

// ClearBlacklist removes every entry from the failed magnet blacklist.
func (s *Service) ClearBlacklist(ctx context.Context) error {
	return database.SaveSetting(ctx, s.database, blacklistSetting, []BlacklistedMagnet{})
}

func (s *Service) blacklistSet(ctx context.Context) map[string]bool {
	items, err := s.Blacklist(ctx)
	if err != nil || len(items) == 0 {
		return nil
	}
	set := make(map[string]bool, len(items))
	for _, item := range items {
		if h := strings.ToLower(strings.TrimSpace(item.Hash)); h != "" {
			set[h] = true
		}
	}
	return set
}

func (s *Service) recordBlacklist(ctx context.Context, code, reason string, hashes ...string) {
	cleaned := make([]string, 0, len(hashes))
	for _, h := range hashes {
		h = strings.ToLower(strings.TrimSpace(h))
		if h != "" && !slices.Contains(cleaned, h) {
			cleaned = append(cleaned, h)
		}
	}
	if len(cleaned) == 0 {
		return
	}
	items, err := s.Blacklist(ctx)
	if err != nil {
		return
	}
	existing := make(map[string]bool, len(items))
	for _, item := range items {
		existing[strings.ToLower(item.Hash)] = true
	}
	added := make([]BlacklistedMagnet, 0, len(cleaned))
	now := s.now()
	for _, h := range cleaned {
		if existing[h] {
			continue
		}
		existing[h] = true
		added = append(added, BlacklistedMagnet{
			Hash:      h,
			Code:      code,
			Reason:    reason,
			CreatedAt: now,
		})
	}
	if len(added) == 0 {
		return
	}
	merged := append(added, items...)
	if len(merged) > maxBlacklistedItems {
		merged = merged[:maxBlacklistedItems]
	}
	_ = database.SaveSetting(ctx, s.database, blacklistSetting, merged)
}
