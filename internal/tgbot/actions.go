package tgbot

import (
	"fmt"
	"regexp"
	"strconv"
	"strings"
	"sync"

	"github.com/ppxb/miyabi/internal/catalogue"
	"github.com/ppxb/miyabi/internal/codeid"
	"github.com/ppxb/miyabi/internal/domain"
	"github.com/ppxb/miyabi/internal/magnet"
)

const maxStoredActions = 512

type actionKind string

const (
	actShowMovie       actionKind = "show_movie"
	actOfflineBest     actionKind = "offline_best"
	actPickMagnets     actionKind = "pick_magnets"
	actOfflineHash     actionKind = "offline_hash"
	actUpgradeBest     actionKind = "upgrade_best"
	actUpgradeHash     actionKind = "upgrade_hash"
	actPickUpgradeMags actionKind = "pick_upgrade_mags"
	actSubMovie        actionKind = "sub_movie"
	actSubActor        actionKind = "sub_actor"
	actUnsub           actionKind = "unsub"
	actSearchSubs      actionKind = "search_subs"
	actFetchSub        actionKind = "fetch_sub"
	actMarkPlayed      actionKind = "mark_played"
	actTaskNext        actionKind = "task_next"
	actTaskCancel      actionKind = "task_cancel"
	actRetryFailed     actionKind = "retry_failed"
	actSearchJavDB     actionKind = "search_javdb"
	actRandom          actionKind = "random"
	actStatus          actionKind = "status"
	actTasks           actionKind = "tasks"
	actOrganize        actionKind = "organize"
	actStats           actionKind = "stats"
	actListSubs        actionKind = "list_subs"
	actListFailed      actionKind = "list_failed"
)

type botAction struct {
	Kind          actionKind
	LibraryID     int
	JavDBID       string
	Code          string
	Hash          string
	ActorID       string
	ActorName     string
	Subscription  int
	OfflineTaskID int
	SubIndex      int
	Played        bool
	FailedName    string
	Query         string
	RandomFilter  string
}

type actionStore struct {
	mu    sync.Mutex
	seq   uint64
	order []string
	items map[string]botAction
}

func newActionStore() *actionStore {
	return &actionStore{items: make(map[string]botAction)}
}

func (s *actionStore) put(act botAction) string {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.seq++
	key := "a:" + strconv.FormatUint(s.seq, 36)
	s.items[key] = act
	s.order = append(s.order, key)
	if len(s.order) > maxStoredActions {
		evict := s.order[0]
		s.order = s.order[1:]
		delete(s.items, evict)
	}
	return key
}

func (s *actionStore) get(key string) (botAction, bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	act, ok := s.items[key]
	return act, ok
}

var (
	directLinkRe = regexp.MustCompile(`(?i)(?:magnet:\?[^\s]+|ed2k://\|file\|[^\s]+)`)
	javdbURLRe   = regexp.MustCompile(`(?i)javdb[^/\s]*/v/([A-Za-z0-9]+)`)
	re4K         = regexp.MustCompile(`(?i)(?:^|\W)(4k|2160p|uhd)(?:\W|$)`)
	reHD         = regexp.MustCompile(`(?i)1080p|fhd|高清`)
	reSub        = regexp.MustCompile(`(?i)中字|字幕|-c\b|-ch\b|-uc\b`)
	reUncensored = regexp.MustCompile(`(?i)无码|無碼|破解|-u\b|-uc\b|uncensored|leaked`)
)

func extractDirectLinks(text string) []string {
	matches := directLinkRe.FindAllString(text, -1)
	seen := make(map[string]bool, len(matches))
	out := make([]string, 0, len(matches))
	for _, raw := range matches {
		trimmed := strings.TrimRight(strings.TrimSpace(raw), ".,;)")
		if trimmed != "" && !seen[trimmed] {
			seen[trimmed] = true
			out = append(out, trimmed)
		}
	}
	return out
}

func extractJavDBID(text string) string {
	if m := javdbURLRe.FindStringSubmatch(text); len(m) == 2 {
		return m[1]
	}
	return ""
}

func extractCodes(text string) []string {
	var codes []string
	seen := make(map[string]bool)
	for _, token := range strings.Fields(text) {
		clean := strings.Trim(token, ".,;:!?()[]{}<>\"'，。；：！？（）【】")
		if clean == "" {
			continue
		}
		if parsed, ok := codeid.Parse(clean); ok {
			norm := codeid.Normalize(parsed)
			if norm != "" && !seen[norm] {
				seen[norm] = true
				codes = append(codes, norm)
			}
		}
	}
	return codes
}

// scoreMagnet delegates to magnet.ScoreForPrefer so Telegram Bot, Web, and
// Upgrade Center stay 100% consistent (including LTX tiers and code-mismatch rejection).
func scoreMagnet(m catalogue.Magnet, prefer string) int {
	return scoreMagnetForCode(m, "", prefer)
}

func scoreMagnetForCode(m catalogue.Magnet, expectedCode, prefer string) int {
	return magnet.ScoreForPrefer(domain.Magnet{
		Hash:        m.Hash,
		Name:        m.Name,
		Size:        m.Size,
		HasSubtitle: m.HasSubtitle,
		HD:          m.HD,
		FilesCount:  m.FilesCount,
		CreatedAt:   m.CreatedAt,
		Sources:     m.Sources,
		Tags:        m.Tags,
		Inferred:    m.Inferred,
	}, expectedCode, prefer)
}

func formatBytes(bytes int64) string {
	switch {
	case bytes >= 1024*1024*1024*1024:
		return fmt.Sprintf("%.2f TB", float64(bytes)/(1024*1024*1024*1024))
	case bytes >= 1024*1024*1024:
		return fmt.Sprintf("%.2f GB", float64(bytes)/(1024*1024*1024))
	case bytes >= 1024*1024:
		return fmt.Sprintf("%.1f MB", float64(bytes)/(1024*1024))
	case bytes > 0:
		return fmt.Sprintf("%d KB", max(1, bytes/1024))
	default:
		return "未知"
	}
}
