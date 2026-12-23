package bridge

import (
	"context"
	"crypto/rand"
	"crypto/subtle"
	"encoding/hex"
	"fmt"
	"net/url"
	"slices"
	"strings"
	"sync"

	"entgo.io/ent/dialect/sql"
	"entgo.io/ent/dialect/sql/sqljson"
	"github.com/ppxb/miyabi/internal/codeid"
	"github.com/ppxb/miyabi/internal/database"
	"github.com/ppxb/miyabi/internal/domain"
	subtitlemeta "github.com/ppxb/miyabi/internal/domain/subtitle"
	"github.com/ppxb/miyabi/internal/drive"
	"github.com/ppxb/miyabi/internal/ent"
	"github.com/ppxb/miyabi/internal/ent/actor"
	"github.com/ppxb/miyabi/internal/ent/file"
	"github.com/ppxb/miyabi/internal/ent/movie"
	"github.com/ppxb/miyabi/internal/ent/offlinedownload"
	"github.com/ppxb/miyabi/internal/ent/playbackprogress"
	"github.com/ppxb/miyabi/internal/ent/predicate"
	"github.com/ppxb/miyabi/internal/ent/subscription"
	entsubtitle "github.com/ppxb/miyabi/internal/ent/subtitle"
	"github.com/ppxb/miyabi/internal/ent/task"
	"github.com/ppxb/miyabi/internal/magnet"
	"github.com/ppxb/miyabi/internal/subtitle"
	"github.com/ppxb/miyabi/internal/tasks"
)

const (
	configSetting    = "bridge.config"
	ignoredSetting   = "bridge.ignored"
	ScriptVersion    = "1.11.17"
	maxBatchItems    = 200
	maxSubSearchKeep = 32
)

type Config struct {
	Enabled      bool   `json:"enabled"`
	Token        string `json:"token"`
	ServerURL    string `json:"server_url"`
	MagnetPrefer string `json:"magnet_prefer,omitempty"`
}

type Status struct {
	Enabled      bool   `json:"enabled"`
	Token        string `json:"token"`
	ServerURL    string `json:"server_url"`
	MagnetPrefer string `json:"magnet_prefer"`
	IgnoredCount int    `json:"ignored_count"`
}

func normalizeMagnetPrefer(raw string) string {
	return magnet.NormalizePrefer(raw)
}

type LookupItem struct {
	ID   string `json:"id"`
	Code string `json:"code"`
}

type MovieState struct {
	ID                 string  `json:"id"`
	Code               string  `json:"code"`
	State              string  `json:"state"` // library, processing, saving, none
	LibraryID          int     `json:"library_id,omitempty"`
	Chinese            bool    `json:"chinese,omitempty"`
	Uncensored         bool    `json:"uncensored,omitempty"`
	LTX                bool    `json:"ltx,omitempty"`
	Is4K               bool    `json:"is_4k,omitempty"`
	SizeBytes          int64   `json:"size_bytes,omitempty"`
	FileCount          int     `json:"file_count,omitempty"`
	Upgrading          bool    `json:"upgrading,omitempty"`
	Played             bool    `json:"played,omitempty"`
	Progress           float64 `json:"progress,omitempty"`
	OfflineID          int     `json:"offline_id,omitempty"`
	DownloadPercent    int     `json:"download_percent,omitempty"`
	Subscribed         bool    `json:"subscribed,omitempty"`
	SubscriptionID     int     `json:"subscription_id,omitempty"`
	SubscriptionStatus string  `json:"subscription_status,omitempty"`
	Ignored            bool    `json:"ignored,omitempty"`
}

type ActorStats struct {
	ActorID            string `json:"actor_id"`
	Name               string `json:"name"`
	InLibrary          int    `json:"in_library"`
	Played             int    `json:"played"`
	Subscribed         bool   `json:"subscribed"`
	SubscriptionID     int    `json:"subscription_id,omitempty"`
	SubscriptionStatus string `json:"subscription_status,omitempty"`
}

type SubtitlePreview struct {
	Index    int    `json:"index"`
	Name     string `json:"name"`
	Language string `json:"language"`
	Source   string `json:"source"`
	Format   string `json:"format"`
}

type SubtitleSearchResponse struct {
	Code  string            `json:"code"`
	Count int               `json:"count"`
	Items []SubtitlePreview `json:"items"`
}

// Service powers the browser userscript bridge, reusing existing settings and library data.
type Service struct {
	db             *ent.Client
	drive          *drive.Drive
	finder         *subtitle.Finder
	upgradeChecker func(context.Context, string) bool
	mu             sync.RWMutex
	cfg            Config
	ignored        map[string]bool

	subMu    sync.Mutex
	subCache map[string][]subtitle.Candidate
	subOrder []string
}

// SetUpgradeChecker injects a fast check for whether a movie code has an active upgrade ticket.
func (s *Service) SetUpgradeChecker(fn func(context.Context, string) bool) {
	s.mu.Lock()
	s.upgradeChecker = fn
	s.mu.Unlock()
}

func New(ctx context.Context, db *ent.Client, d *drive.Drive, finder *subtitle.Finder) (*Service, error) {
	svc := &Service{
		db:       db,
		drive:    d,
		finder:   finder,
		ignored:  make(map[string]bool),
		subCache: make(map[string][]subtitle.Candidate),
	}
	cfg, found, err := database.LoadSetting[Config](ctx, db, configSetting)
	if err != nil {
		return nil, fmt.Errorf("load bridge config: %w", err)
	}
	if !found || cfg.Token == "" {
		token, err := generateToken()
		if err != nil {
			return nil, fmt.Errorf("generate bridge token: %w", err)
		}
		if !found {
			cfg.Enabled = true
		}
		cfg.Token = token
		if err := database.SaveSetting(ctx, db, configSetting, cfg); err != nil {
			return nil, fmt.Errorf("save initial bridge config: %w", err)
		}
	}
	svc.cfg = cfg
	svc.cfg.MagnetPrefer = normalizeMagnetPrefer(svc.cfg.MagnetPrefer)

	list, _, err := database.LoadSetting[[]string](ctx, db, ignoredSetting)
	if err != nil {
		return nil, fmt.Errorf("load bridge ignored list: %w", err)
	}
	for _, code := range list {
		if norm := codeid.Normalize(code); norm != "" {
			svc.ignored[norm] = true
		}
	}
	return svc, nil
}

func generateToken() (string, error) {
	buf := make([]byte, 24)
	if _, err := rand.Read(buf); err != nil {
		return "", err
	}
	return hex.EncodeToString(buf), nil
}

func (s *Service) Status() Status {
	s.mu.RLock()
	defer s.mu.RUnlock()
	return Status{
		Enabled:      s.cfg.Enabled,
		Token:        s.cfg.Token,
		ServerURL:    s.cfg.ServerURL,
		MagnetPrefer: normalizeMagnetPrefer(s.cfg.MagnetPrefer),
		IgnoredCount: len(s.ignored),
	}
}

func (s *Service) VerifyToken(candidate string) bool {
	s.mu.RLock()
	enabled := s.cfg.Enabled
	expected := s.cfg.Token
	s.mu.RUnlock()
	if !enabled || expected == "" || candidate == "" {
		return false
	}
	return subtle.ConstantTimeCompare([]byte(expected), []byte(candidate)) == 1
}

func (s *Service) UpdateConfig(ctx context.Context, enabled *bool, serverURL *string, magnetPrefer *string) (Status, error) {
	s.mu.Lock()
	next := s.cfg
	if enabled != nil {
		next.Enabled = *enabled
	}
	if serverURL != nil {
		trimmed := strings.TrimRight(strings.TrimSpace(*serverURL), "/")
		if trimmed != "" {
			parsed, err := url.Parse(trimmed)
			if err != nil || (parsed.Scheme != "http" && parsed.Scheme != "https") || parsed.Host == "" {
				s.mu.Unlock()
				return Status{}, domain.E(domain.KindInvalid, "服务器地址必须以 http:// 或 https:// 开头", nil)
			}
		}
		next.ServerURL = trimmed
	}
	if magnetPrefer != nil {
		next.MagnetPrefer = normalizeMagnetPrefer(*magnetPrefer)
	}
	if err := database.SaveSetting(ctx, s.db, configSetting, next); err != nil {
		s.mu.Unlock()
		return Status{}, fmt.Errorf("save bridge config: %w", err)
	}
	s.cfg = next
	count := len(s.ignored)
	s.mu.Unlock()
	return Status{
		Enabled:      next.Enabled,
		Token:        next.Token,
		ServerURL:    next.ServerURL,
		MagnetPrefer: normalizeMagnetPrefer(next.MagnetPrefer),
		IgnoredCount: count,
	}, nil
}

func (s *Service) RotateToken(ctx context.Context) (Status, error) {
	token, err := generateToken()
	if err != nil {
		return Status{}, fmt.Errorf("generate bridge token: %w", err)
	}
	s.mu.Lock()
	next := s.cfg
	next.Token = token
	if err := database.SaveSetting(ctx, s.db, configSetting, next); err != nil {
		s.mu.Unlock()
		return Status{}, fmt.Errorf("save rotated bridge token: %w", err)
	}
	s.cfg = next
	count := len(s.ignored)
	s.mu.Unlock()
	return Status{
		Enabled:      next.Enabled,
		Token:        next.Token,
		ServerURL:    next.ServerURL,
		MagnetPrefer: normalizeMagnetPrefer(next.MagnetPrefer),
		IgnoredCount: count,
	}, nil
}

func (s *Service) SetIgnored(ctx context.Context, rawCode string, ignored bool) (int, error) {
	code := codeid.Normalize(strings.TrimSpace(rawCode))
	if code == "" {
		return 0, domain.E(domain.KindInvalid, "缺少有效的影片番号", nil)
	}
	s.mu.Lock()
	if ignored {
		s.ignored[code] = true
	} else {
		delete(s.ignored, code)
	}
	list := make([]string, 0, len(s.ignored))
	for key := range s.ignored {
		list = append(list, key)
	}
	slices.Sort(list)
	if err := database.SaveSetting(ctx, s.db, ignoredSetting, list); err != nil {
		s.mu.Unlock()
		return 0, fmt.Errorf("save bridge ignored list: %w", err)
	}
	count := len(s.ignored)
	s.mu.Unlock()
	return count, nil
}

func (s *Service) ClearIgnored(ctx context.Context) error {
	s.mu.Lock()
	if err := database.SaveSetting(ctx, s.db, ignoredSetting, []string{}); err != nil {
		s.mu.Unlock()
		return fmt.Errorf("clear bridge ignored list: %w", err)
	}
	s.ignored = make(map[string]bool)
	s.mu.Unlock()
	return nil
}

func (s *Service) IgnoredList() []string {
	s.mu.RLock()
	defer s.mu.RUnlock()
	list := make([]string, 0, len(s.ignored))
	for code := range s.ignored {
		list = append(list, code)
	}
	slices.Sort(list)
	return list
}

func (s *Service) LookupStates(ctx context.Context, items []LookupItem) ([]MovieState, error) {
	if len(items) > maxBatchItems {
		items = items[:maxBatchItems]
	}
	results := make([]MovieState, len(items))
	if len(items) == 0 {
		return results, nil
	}

	s.mu.RLock()
	ignoredSnap := make(map[string]bool, len(s.ignored))
	for k, v := range s.ignored {
		ignoredSnap[k] = v
	}
	s.mu.RUnlock()

	var javdbIDs []string
	var codes []string
	idSet := make(map[string]bool, len(items))
	codeSet := make(map[string]bool, len(items))
	for i, item := range items {
		id := strings.TrimSpace(item.ID)
		code := codeid.Normalize(strings.TrimSpace(item.Code))
		results[i] = MovieState{
			ID:      id,
			Code:    code,
			State:   "none",
			Ignored: code != "" && ignoredSnap[code],
		}
		if id != "" && !idSet[id] {
			idSet[id] = true
			javdbIDs = append(javdbIDs, id)
		}
		if code != "" && !codeSet[code] {
			codeSet[code] = true
			codes = append(codes, code)
		}
	}

	var source *domain.LibrarySource
	if s.drive != nil {
		source = s.drive.Source()
	}

	// 1. Match local library movies (by JavDB ID or normalized code) with files in active source.
	if len(javdbIDs) > 0 || len(codes) > 0 {
		var matchPreds []predicate.Movie
		if len(javdbIDs) > 0 {
			matchPreds = append(matchPreds, movie.JavdbIDIn(javdbIDs...))
		}
		if len(codes) > 0 {
			matchPreds = append(matchPreds, movie.CodeIn(codes...))
		}
		filePred := file.AccountIDEQ(domain.LocalAccountID)
		if source != nil {
			filePred = file.Or(database.LibraryFiles(*source), filePred)
		}
		movies, err := s.db.Movie.Query().
			Where(movie.Or(matchPreds...), movie.HasFilesWith(filePred)).
			WithFiles(func(q *ent.FileQuery) {
				q.Where(filePred).Select(file.FieldMovieID, file.FieldName, file.FieldSize)
			}).
			WithSubtitles(func(q *ent.SubtitleQuery) {
				q.Where(entsubtitle.StoragePathNEQ("")).Select(entsubtitle.FieldMovieID, entsubtitle.FieldLanguage)
			}).
			WithProgress().
			All(ctx)
		if err != nil {
			return nil, fmt.Errorf("query bridge library movies: %w", err)
		}
		byID := make(map[string]*ent.Movie, len(movies))
		byCode := make(map[string]*ent.Movie, len(movies))
		for _, m := range movies {
			if m.JavdbID != nil && *m.JavdbID != "" {
				byID[*m.JavdbID] = m
			}
			if norm := codeid.Normalize(m.Code); norm != "" {
				byCode[norm] = m
			}
		}
		for i := range results {
			var matched *ent.Movie
			if results[i].ID != "" {
				matched = byID[results[i].ID]
			}
			if matched == nil && results[i].Code != "" {
				matched = byCode[results[i].Code]
			}
			if matched == nil {
				continue
			}
			results[i].State = "library"
			results[i].LibraryID = matched.ID
			results[i].Chinese = hasChineseSubtitle(matched)
			sizeBytes, fileCount, uncensored, ltx, is4K := summarizeBridgeFiles(matched.Edges.Files)
			results[i].SizeBytes = sizeBytes
			results[i].FileCount = fileCount
			results[i].Uncensored = uncensored
			results[i].LTX = ltx
			results[i].Is4K = is4K
			s.mu.RLock()
			checkUpgrade := s.upgradeChecker
			s.mu.RUnlock()
			if checkUpgrade != nil {
				results[i].Upgrading = checkUpgrade(ctx, matched.Code)
			}
			if prog := matched.Edges.Progress; prog != nil {
				results[i].Played = prog.Played
				if prog.Duration > 0 && prog.Position > 0 && !prog.Played {
					ratio := prog.Position / prog.Duration
					if ratio > 1 {
						ratio = 1
					}
					results[i].Progress = ratio
				}
			}
		}
	}

	// 2. Match subscriptions for requested JavDB IDs or codes.
	if len(javdbIDs) > 0 || len(codes) > 0 {
		var subPreds []predicate.Subscription
		if len(javdbIDs) > 0 {
			subPreds = append(subPreds, subscription.TargetIDIn(javdbIDs...))
		}
		if len(codes) > 0 {
			subPreds = append(subPreds, subscription.CodeIn(codes...))
		}
		subs, err := s.db.Subscription.Query().
			Where(subscription.KindEQ(subscription.KindMovie), subscription.Or(subPreds...)).
			Select(subscription.FieldID, subscription.FieldTargetID, subscription.FieldCode, subscription.FieldStatus).
			All(ctx)
		if err != nil {
			return nil, fmt.Errorf("query bridge subscriptions: %w", err)
		}
		subByTarget := make(map[string]*ent.Subscription, len(subs))
		subByCode := make(map[string]*ent.Subscription, len(subs))
		for _, sub := range subs {
			if sub.TargetID != "" {
				subByTarget[sub.TargetID] = sub
			}
			if norm := codeid.Normalize(sub.Code); norm != "" {
				subByCode[norm] = sub
			}
		}
		for i := range results {
			sub := subByTarget[results[i].ID]
			if sub == nil && results[i].Code != "" {
				sub = subByCode[results[i].Code]
			}
			if sub != nil {
				results[i].Subscribed = true
				results[i].SubscriptionID = sub.ID
				results[i].SubscriptionStatus = string(sub.Status)
			}
		}
	}

	// 3. Match active offline downloads and scan/scrape workflows for items not yet in library.
	if source != nil {
		var pendingIDs []string
		var pendingAny []any
		var pendingCodes []string
		for _, r := range results {
			if r.State != "none" {
				continue
			}
			if r.ID != "" {
				pendingIDs = append(pendingIDs, r.ID)
				pendingAny = append(pendingAny, r.ID)
			}
			if r.Code != "" {
				pendingCodes = append(pendingCodes, r.Code)
			}
		}
		if len(pendingIDs) > 0 || len(pendingCodes) > 0 {
			var dlPreds []predicate.OfflineDownload
			if len(pendingIDs) > 0 {
				dlPreds = append(dlPreds, offlinedownload.JavdbIDIn(pendingIDs...))
			}
			if len(pendingCodes) > 0 {
				dlPreds = append(dlPreds, offlinedownload.CodeIn(pendingCodes...))
			}
			downloads, err := s.db.OfflineDownload.Query().Where(
				offlinedownload.AccountIDEQ(source.AccountID),
				offlinedownload.DirectoryIDEQ(source.Directory.ID),
				offlinedownload.Or(dlPreds...),
				offlinedownload.Or(
					offlinedownload.StatusEQ(offlinedownload.StatusRunning),
					offlinedownload.And(
						offlinedownload.StatusEQ(offlinedownload.StatusDone),
						offlinedownload.ScanTaskIDEQ(0),
						offlinedownload.Or(offlinedownload.FileIDNEQ(""), offlinedownload.AwaitingLocationEQ(true)),
					),
				),
			).All(ctx)
			if err != nil {
				return nil, fmt.Errorf("query bridge downloads: %w", err)
			}
			dlByID := make(map[string]*ent.OfflineDownload, len(downloads))
			dlByCode := make(map[string]*ent.OfflineDownload, len(downloads))
			for _, dl := range downloads {
				if dl.JavdbID != "" {
					dlByID[dl.JavdbID] = dl
				}
				if norm := codeid.Normalize(dl.Code); norm != "" {
					dlByCode[norm] = dl
				}
			}

			processing := make(map[string]bool)
			if len(pendingAny) > 0 {
				var active []struct {
					JavDBID string `json:"javdb_id"`
				}
				err = s.db.Task.Query().Where(
					task.TypeIn(tasks.KindScan.String(), tasks.KindScrape.String()),
					task.StatusIn(task.StatusQueued, task.StatusRunning),
					func(sel *sql.Selector) {
						sel.Where(sql.And(
							sqljson.ValueIn(task.FieldPayload, pendingAny, sqljson.Path("javdb_id")),
							sqljson.ValueEQ(task.FieldPayload, source.AccountID, sqljson.Path("source", "account_id")),
							sqljson.ValueEQ(task.FieldPayload, source.Directory.ID, sqljson.Path("source", "directory", "id")),
						))
					},
					func(sel *sql.Selector) {
						sel.Select(sql.As(tasks.JSONExtract(sel.C(task.FieldPayload), "javdb_id"), "javdb_id"))
					},
				).Select(task.FieldID).Scan(ctx, &active)
				if err != nil {
					return nil, fmt.Errorf("query bridge active tasks: %w", err)
				}
				for _, rec := range active {
					processing[rec.JavDBID] = true
				}
			}

			for i := range results {
				if results[i].State != "none" {
					continue
				}
				if results[i].ID != "" && processing[results[i].ID] {
					results[i].State = "processing"
					continue
				}
				dl := dlByID[results[i].ID]
				if dl == nil && results[i].Code != "" {
					dl = dlByCode[results[i].Code]
				}
				if dl != nil {
					results[i].OfflineID = dl.ID
					if dl.Status == offlinedownload.StatusRunning {
						results[i].State = "saving"
						results[i].DownloadPercent = dl.Progress
					} else {
						results[i].State = "processing"
					}
				}
			}
		}
	}

	return results, nil
}

func (s *Service) ActorStats(ctx context.Context, actorID, name string) (ActorStats, error) {
	actorID = strings.TrimSpace(actorID)
	name = strings.TrimSpace(name)
	stats := ActorStats{ActorID: actorID, Name: name}
	if actorID == "" && name == "" {
		return stats, nil
	}

	if actorID != "" {
		sub, err := s.db.Subscription.Query().
			Where(subscription.KindEQ(subscription.KindActor), subscription.TargetIDEQ(actorID)).
			First(ctx)
		if err != nil && !ent.IsNotFound(err) {
			return stats, fmt.Errorf("query actor subscription: %w", err)
		}
		if sub != nil {
			stats.Subscribed = true
			stats.SubscriptionID = sub.ID
			stats.SubscriptionStatus = string(sub.Status)
		}
	}

	var actorPreds []predicate.Actor
	if actorID != "" {
		actorPreds = append(actorPreds, actor.And(actor.ProviderEQ("javdb"), actor.SourceIDEQ(actorID)))
	}
	if name != "" {
		actorPreds = append(actorPreds, actor.NameEQ(name), actor.NameZhtEQ(name))
	}
	var source *domain.LibrarySource
	if s.drive != nil {
		source = s.drive.Source()
	}
	filePred := file.AccountIDEQ(domain.LocalAccountID)
	if source != nil {
		filePred = file.Or(database.LibraryFiles(*source), filePred)
	}
	movies, err := s.db.Movie.Query().
		Where(movie.HasActorsWith(actor.Or(actorPreds...)), movie.HasFilesWith(filePred)).
		WithProgress(func(q *ent.PlaybackProgressQuery) {
			q.Select(playbackprogress.FieldMovieID, playbackprogress.FieldPlayed)
		}).
		Select(movie.FieldID).
		All(ctx)
	if err != nil {
		return stats, fmt.Errorf("query actor library movies: %w", err)
	}
	stats.InLibrary = len(movies)
	for _, m := range movies {
		if m.Edges.Progress != nil && m.Edges.Progress.Played {
			stats.Played++
		}
	}
	return stats, nil
}

func subCacheKey(code string, uncensored bool) string {
	if uncensored {
		return code + ":u"
	}
	return code
}

func (s *Service) SearchSubtitles(ctx context.Context, rawCode string, uncensored bool) (SubtitleSearchResponse, error) {
	code := codeid.Normalize(strings.TrimSpace(rawCode))
	if code == "" {
		return SubtitleSearchResponse{}, domain.E(domain.KindInvalid, "缺少有效的影片番号", nil)
	}
	if s.finder == nil {
		return SubtitleSearchResponse{Code: code, Items: []SubtitlePreview{}}, nil
	}
	candidates := s.finder.Search(ctx, code, uncensored)
	key := subCacheKey(code, uncensored)
	s.subMu.Lock()
	if _, exists := s.subCache[key]; !exists {
		s.subOrder = append(s.subOrder, key)
		if len(s.subOrder) > maxSubSearchKeep {
			delete(s.subCache, s.subOrder[0])
			s.subOrder = s.subOrder[1:]
		}
	}
	s.subCache[key] = candidates
	s.subMu.Unlock()

	items := make([]SubtitlePreview, 0, min(len(candidates), 10))
	for i, c := range candidates {
		if len(items) >= 10 {
			break
		}
		items = append(items, SubtitlePreview{
			Index:    i,
			Name:     c.Name,
			Language: string(c.Language),
			Source:   c.DisplayProvider(),
			Format:   c.Format,
		})
	}
	return SubtitleSearchResponse{
		Code:  code,
		Count: len(candidates),
		Items: items,
	}, nil
}

// DownloadSubtitle fetches one candidate from the cached subtitle search so the
// user can save it locally directly from JavDB.
func (s *Service) DownloadSubtitle(ctx context.Context, rawCode string, index int, uncensored bool) (string, []byte, error) {
	code := codeid.Normalize(strings.TrimSpace(rawCode))
	if code == "" || index < 0 {
		return "", nil, domain.E(domain.KindInvalid, "参数无效", nil)
	}
	if s.finder == nil {
		return "", nil, domain.E(domain.KindNotFound, "字幕服务不可用", nil)
	}
	key := subCacheKey(code, uncensored)
	s.subMu.Lock()
	candidates := s.subCache[key]
	s.subMu.Unlock()
	if len(candidates) == 0 {
		candidates = s.finder.Search(ctx, code, uncensored)
	}
	if index >= len(candidates) {
		return "", nil, domain.E(domain.KindNotFound, "字幕结果已过期，请重新搜索", nil)
	}
	candidate := candidates[index]
	body, _, err := s.finder.Download(ctx, candidate)
	if err != nil {
		return "", nil, domain.E(domain.KindUpstream, "下载字幕失败", err)
	}
	ext := strings.TrimPrefix(strings.ToLower(candidate.Format), ".")
	if ext == "" {
		ext = "srt"
	}
	filename := fmt.Sprintf("%s.%s", code, ext)
	return filename, body, nil
}

var chineseMarks = []string{"-c.", "-c-", "-c_", "-c ", "_c.", "-uc.", "-uc-", "ch.", "-ch-", "中字", "中文字幕"}

func hasChineseSubtitle(m *ent.Movie) bool {
	for _, f := range m.Edges.Files {
		lower := strings.ToLower(f.Name)
		if slices.ContainsFunc(chineseMarks, func(mark string) bool { return strings.Contains(lower, mark) }) {
			return true
		}
	}
	for _, sub := range m.Edges.Subtitles {
		if strings.HasPrefix(strings.ToLower(sub.Language), "zh") {
			return true
		}
	}
	return false
}

func summarizeBridgeFiles(files []*ent.File) (sizeBytes int64, fileCount int, uncensored bool, ltx bool, is4K bool) {
	var videos []*ent.File
	for _, f := range files {
		if !domain.IsSTRM(f.Name) {
			videos = append(videos, f)
		}
	}
	if len(videos) == 0 {
		videos = files
	}
	fileCount = len(videos)
	for _, f := range videos {
		sizeBytes += f.Size
		if magnet.IsLTX(f.Name) {
			ltx = true
			uncensored = true
		}
		if subtitlemeta.IsUncensored(f.Name) {
			uncensored = true
		}
		lower := strings.ToLower(f.Name)
		if strings.Contains(lower, "4k") || strings.Contains(lower, "2160p") {
			is4K = true
		}
	}
	return sizeBytes, fileCount, uncensored, ltx, is4K
}
