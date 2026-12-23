package library

import (
	"context"
	"fmt"
	"log/slog"
	"slices"
	"strings"
	"sync"
	"time"

	"github.com/ppxb/miyabi/internal/codeid"
	"github.com/ppxb/miyabi/internal/database"
	"github.com/ppxb/miyabi/internal/domain"
	subtitlemeta "github.com/ppxb/miyabi/internal/domain/subtitle"
	"github.com/ppxb/miyabi/internal/ent"
	"github.com/ppxb/miyabi/internal/ent/file"
	"github.com/ppxb/miyabi/internal/ent/movie"
	"github.com/ppxb/miyabi/internal/ent/predicate"
	"github.com/ppxb/miyabi/internal/export"
	"github.com/ppxb/miyabi/internal/magnet"
	"github.com/ppxb/miyabi/internal/pan"
)

const (
	upgradesSetting      = "library.upgrades"
	maxUpgradeHistory    = 150
	smallUpgradeMaxBytes = 2 * 1024 * 1024 * 1024 // 2 GiB
)

// UpgradeCandidate describes a library movie that could benefit from a higher-quality release.
type UpgradeCandidate struct {
	ID          int      `json:"id"`
	Code        string   `json:"code"`
	Title       string   `json:"title"`
	JavDBID     string   `json:"javdb_id,omitempty"`
	Cover       *string  `json:"cover,omitempty"`
	Poster      *string  `json:"poster,omitempty"`
	Rating      float64  `json:"rating"`
	ReleaseDate string   `json:"release_date,omitempty"`
	SizeBytes   int64    `json:"size_bytes"`
	FileCount   int      `json:"file_count"`
	Chinese     bool     `json:"chinese"`
	Uncensored  bool     `json:"uncensored"`
	LTX         bool     `json:"ltx"`
	Is4K        bool     `json:"is_4k"`
	Reasons     []string `json:"reasons"`
	Pending     bool     `json:"pending"`
}

// UpgradeRecord tracks one auto-upgrade lifecycle from offline submission to old-file cleanup.
type UpgradeRecord struct {
	ID            string            `json:"id"`
	MovieID       int               `json:"movie_id"`
	Code          string            `json:"code"`
	JavDBID       string            `json:"javdb_id,omitempty"`
	Title         string            `json:"title"`
	Cover         *string           `json:"cover,omitempty"`
	Poster        *string           `json:"poster,omitempty"`
	Status        string            `json:"status"` // pending | done | cancelled
	OldFileIDs    []int             `json:"old_file_ids,omitempty"`
	OldCloudIDs   []string          `json:"old_cloud_ids,omitempty"`
	OldParentIDs  map[string]string `json:"old_parent_ids,omitempty"`
	OldSummary    string            `json:"old_summary"`
	OldSizeBytes  int64             `json:"old_size_bytes"`
	OldChinese    bool              `json:"old_chinese,omitempty"`
	OldUncensored bool              `json:"old_uncensored,omitempty"`
	OldLTX        bool              `json:"old_ltx,omitempty"`
	OldIs4K       bool              `json:"old_is_4k,omitempty"`
	NewSummary    string            `json:"new_summary,omitempty"`
	NewSizeBytes  int64             `json:"new_size_bytes,omitempty"`
	Note          string            `json:"note,omitempty"`
	CreatedAt     time.Time         `json:"created_at"`
	CompletedAt   *time.Time        `json:"completed_at,omitempty"`
}

// UpgradeOverview bundles upgrade candidates, active/recent upgrade tickets, and counts.
type UpgradeOverview struct {
	Candidates    []UpgradeCandidate `json:"candidates"`
	Upgrades      []UpgradeRecord    `json:"upgrades"`
	PendingCount  int                `json:"pending_count"`
	DoneCount     int                `json:"done_count"`
	SmallCount    int                `json:"small_count"`
	NoSubCount    int                `json:"no_sub_count"`
	CensoredCount int                `json:"censored_count"`
	NonLTXCount   int                `json:"non_ltx_count"`
}

type upgradeTracker struct {
	mu           sync.Mutex
	loaded       bool
	pendingCodes map[string]bool
	onDone       func(UpgradeRecord)
}

// SetOnUpgradeDone registers a callback invoked after an auto-upgrade finishes and old files are recycled.
func (s *Service) SetOnUpgradeDone(fn func(UpgradeRecord)) {
	s.upgrades.mu.Lock()
	s.upgrades.onDone = fn
	s.upgrades.mu.Unlock()
}

func (s *Service) loadUpgradesLocked(ctx context.Context) ([]UpgradeRecord, error) {
	records, _, err := database.LoadSetting[[]UpgradeRecord](ctx, s.database, upgradesSetting)
	if err != nil {
		return nil, fmt.Errorf("load upgrade records: %w", err)
	}
	if records == nil {
		records = []UpgradeRecord{}
	}
	s.syncPendingCodesLocked(records)
	return records, nil
}

func (s *Service) saveUpgradesLocked(ctx context.Context, records []UpgradeRecord) error {
	if len(records) > maxUpgradeHistory {
		// Always keep all pending items, trim oldest finished ones.
		trimmed := make([]UpgradeRecord, 0, maxUpgradeHistory)
		for _, r := range records {
			if r.Status == "pending" {
				trimmed = append(trimmed, r)
			}
		}
		for _, r := range records {
			if len(trimmed) >= maxUpgradeHistory {
				break
			}
			if r.Status != "pending" {
				trimmed = append(trimmed, r)
			}
		}
		records = trimmed
	}
	if err := database.SaveSetting(ctx, s.database, upgradesSetting, records); err != nil {
		return fmt.Errorf("save upgrade records: %w", err)
	}
	s.syncPendingCodesLocked(records)
	return nil
}

func (s *Service) syncPendingCodesLocked(records []UpgradeRecord) {
	pending := make(map[string]bool)
	for _, r := range records {
		if r.Status == "pending" {
			if norm := codeid.Normalize(r.Code); norm != "" {
				pending[norm] = true
			}
		}
	}
	s.upgrades.pendingCodes = pending
	s.upgrades.loaded = true
}

// IsPendingUpgrade reports whether the given movie code currently has an active upgrade ticket.
func (s *Service) IsPendingUpgrade(ctx context.Context, rawCode string) bool {
	code := codeid.Normalize(strings.TrimSpace(rawCode))
	if code == "" {
		return false
	}
	s.upgrades.mu.Lock()
	defer s.upgrades.mu.Unlock()
	if !s.upgrades.loaded {
		if _, err := s.loadUpgradesLocked(ctx); err != nil {
			return false
		}
	}
	return s.upgrades.pendingCodes[code]
}

// UpgradeOverview lists movies eligible for quality/subtitle upgrades along with active and completed upgrade tickets.
func (s *Service) UpgradeOverview(ctx context.Context, filter string, limit int) (UpgradeOverview, error) {
	if limit <= 0 || limit > 200 {
		limit = 60
	}
	s.upgrades.mu.Lock()
	records, err := s.loadUpgradesLocked(ctx)
	s.upgrades.mu.Unlock()
	if err != nil {
		return UpgradeOverview{}, err
	}

	pendingByMovie := make(map[int]bool)
	pendingCount, doneCount := 0, 0
	for _, r := range records {
		switch r.Status {
		case "pending":
			pendingCount++
			pendingByMovie[r.MovieID] = true
		case "done":
			doneCount++
		}
	}

	scope := libraryScope(s.Source())
	movies, err := s.database.Movie.Query().
		Where(movie.HasFilesWith(scope)).
		Select(
			movie.FieldID, movie.FieldCode, movie.FieldTitle, movie.FieldJavdbID,
			movie.FieldCover, movie.FieldPoster, movie.FieldRating, movie.FieldReleaseDate,
			movie.FieldDuration,
		).
		WithFiles(func(q *ent.FileQuery) {
			q.Where(scope).Select(file.FieldID, file.FieldMovieID, file.FieldName, file.FieldSize, file.FieldAccountID)
		}).
		WithSubtitles().
		All(ctx)
	if err != nil {
		return UpgradeOverview{}, fmt.Errorf("query upgrade candidates: %w", err)
	}

	out := UpgradeOverview{
		Candidates:   []UpgradeCandidate{},
		Upgrades:     records,
		PendingCount: pendingCount,
		DoneCount:    doneCount,
	}

	type ranked struct {
		item  UpgradeCandidate
		score int
	}
	var all []ranked

	for _, m := range movies {
		summary := summarizeMovieFiles(m.Edges.Files, len(m.Edges.Subtitles) > 0)
		if summary.videoCount == 0 {
			continue
		}
		isSmall := isLowQualityVideo(summary.maxBytes, m.Duration)
		noSub := !summary.chinese
		censored := !summary.uncensored
		nonLTX := !summary.ltx
		if isSmall {
			out.SmallCount++
		}
		if noSub {
			out.NoSubCount++
		}
		if censored {
			out.CensoredCount++
		}
		if nonLTX {
			out.NonLTXCount++
		}

		matched := false
		switch filter {
		case "small":
			matched = isSmall
		case "no_sub":
			matched = noSub
		case "censored":
			matched = censored
		case "non_ltx":
			matched = nonLTX
		default:
			matched = isSmall || noSub
		}
		if !matched {
			continue
		}

		var reasons []string
		priority := 0
		if isSmall {
			reasons = append(reasons, "低画质 (<2GB)")
			priority += 40
		}
		if noSub {
			reasons = append(reasons, "缺中字")
			priority += 30
		}
		if censored {
			reasons = append(reasons, "有码")
			priority += 10
		} else if nonLTX && filter == "non_ltx" {
			reasons = append(reasons, "非 LTX 破解")
			priority += 8
		}
		rating := 0.0
		if m.Rating != nil {
			rating = *m.Rating
		}
		if rating >= 4.2 {
			priority += 15
		}
		releaseDate := ""
		if m.ReleaseDate != nil {
			releaseDate = m.ReleaseDate.Format("2006-01-02")
		}
		javdbID := ""
		if m.JavdbID != nil {
			javdbID = *m.JavdbID
		}
		all = append(all, ranked{
			item: UpgradeCandidate{
				ID:          m.ID,
				Code:        m.Code,
				Title:       m.Title,
				JavDBID:     javdbID,
				Cover:       m.Cover,
				Poster:      m.Poster,
				Rating:      rating,
				ReleaseDate: releaseDate,
				SizeBytes:   summary.totalBytes,
				FileCount:   summary.videoCount,
				Chinese:     summary.chinese,
				Uncensored:  summary.uncensored,
				LTX:         summary.ltx,
				Is4K:        summary.is4K,
				Reasons:     reasons,
				Pending:     pendingByMovie[m.ID],
			},
			score: priority,
		})
	}

	slices.SortFunc(all, func(a, b ranked) int {
		if a.item.Pending != b.item.Pending {
			if a.item.Pending {
				return -1
			}
			return 1
		}
		if a.score != b.score {
			return b.score - a.score
		}
		if a.item.Rating != b.item.Rating {
			if b.item.Rating > a.item.Rating {
				return 1
			}
			return -1
		}
		if a.item.SizeBytes != b.item.SizeBytes {
			if a.item.SizeBytes < b.item.SizeBytes {
				return -1
			}
			return 1
		}
		return strings.Compare(a.item.Code, b.item.Code)
	})

	if len(all) > limit {
		all = all[:limit]
	}
	out.Candidates = make([]UpgradeCandidate, len(all))
	for i, r := range all {
		out.Candidates[i] = r.item
	}
	return out, nil
}

// RegisterUpgrade snapshots the current files of an in-library movie and records a pending upgrade ticket.
// When a newer version for this movie finishes organizing/scanning, the old files are automatically moved to 115 recycle bin.
func (s *Service) RegisterUpgrade(ctx context.Context, movieID int, javdbID, rawCode, note string) (UpgradeRecord, error) {
	scope := libraryScope(s.Source())
	var matchPreds []predicate.Movie
	if movieID > 0 {
		matchPreds = append(matchPreds, movie.IDEQ(movieID))
	} else {
		if id := strings.TrimSpace(javdbID); id != "" {
			matchPreds = append(matchPreds, movie.JavdbIDEQ(id))
		}
		if code := codeid.Normalize(strings.TrimSpace(rawCode)); code != "" {
			matchPreds = append(matchPreds, movie.CodeEQ(code))
		}
	}
	if len(matchPreds) == 0 {
		return UpgradeRecord{}, domain.E(domain.KindInvalid, "缺少影片标识", nil)
	}

	rec, err := s.database.Movie.Query().
		Where(movie.Or(matchPreds...), movie.HasFilesWith(scope)).
		WithFiles(func(q *ent.FileQuery) {
			q.Where(scope)
		}).
		WithSubtitles().
		First(ctx)
	if ent.IsNotFound(err) {
		return UpgradeRecord{}, domain.E(domain.KindNotFound, "该影片尚未入库，请直接使用离线下载", nil)
	}
	if err != nil {
		return UpgradeRecord{}, fmt.Errorf("load movie for upgrade: %w", err)
	}

	summary := summarizeMovieFiles(rec.Edges.Files, len(rec.Edges.Subtitles) > 0)
	oldFileIDs := make([]int, 0, len(rec.Edges.Files))
	oldCloudIDs := make([]string, 0, len(rec.Edges.Files))
	oldParents := make(map[string]string, len(rec.Edges.Files))
	for _, f := range rec.Edges.Files {
		if domain.IsSTRM(f.Name) && summary.videoCount > 0 {
			continue
		}
		oldFileIDs = append(oldFileIDs, f.ID)
		if f.FileID != "" {
			oldCloudIDs = append(oldCloudIDs, f.FileID)
			if f.AccountID != "" && f.AccountID != domain.LocalAccountID && f.ParentID != "" {
				oldParents[f.FileID] = f.ParentID
			}
		}
	}

	resolvedJavDB := strings.TrimSpace(javdbID)
	if resolvedJavDB == "" && rec.JavdbID != nil {
		resolvedJavDB = *rec.JavdbID
	}

	now := time.Now()
	ticket := UpgradeRecord{
		ID:           fmt.Sprintf("%d-%d", rec.ID, now.UnixMilli()),
		MovieID:      rec.ID,
		Code:         rec.Code,
		JavDBID:      resolvedJavDB,
		Title:        rec.Title,
		Cover:        rec.Cover,
		Poster:       rec.Poster,
		Status:       "pending",
		OldFileIDs:   oldFileIDs,
		OldCloudIDs:  oldCloudIDs,
		OldParentIDs: oldParents,
		OldSummary:    summary.text,
		OldSizeBytes:  summary.totalBytes,
		OldChinese:    summary.chinese,
		OldUncensored: summary.uncensored,
		OldLTX:        summary.ltx,
		OldIs4K:       summary.is4K,
		Note:          strings.TrimSpace(note),
		CreatedAt:    now,
	}

	s.upgrades.mu.Lock()
	defer s.upgrades.mu.Unlock()
	records, err := s.loadUpgradesLocked(ctx)
	if err != nil {
		return UpgradeRecord{}, err
	}
	// Replace any existing pending ticket for the same movie to stay idempotent.
	updated := make([]UpgradeRecord, 0, len(records)+1)
	updated = append(updated, ticket)
	for _, existing := range records {
		if existing.Status == "pending" && (existing.MovieID == rec.ID || codeid.IsEquivalent(existing.Code, rec.Code)) {
			continue
		}
		updated = append(updated, existing)
	}
	if err := s.saveUpgradesLocked(ctx, updated); err != nil {
		return UpgradeRecord{}, err
	}
	return ticket, nil
}

// CancelUpgrade removes a pending upgrade ticket (or deletes a history item).
func (s *Service) CancelUpgrade(ctx context.Context, id string) error {
	id = strings.TrimSpace(id)
	if id == "" {
		return domain.E(domain.KindInvalid, "缺少洗版任务编号", nil)
	}
	s.upgrades.mu.Lock()
	defer s.upgrades.mu.Unlock()
	records, err := s.loadUpgradesLocked(ctx)
	if err != nil {
		return err
	}
	next := make([]UpgradeRecord, 0, len(records))
	found := false
	for _, r := range records {
		if r.ID == id {
			found = true
			continue
		}
		next = append(next, r)
	}
	if !found {
		return nil
	}
	return s.saveUpgradesLocked(ctx, next)
}

// ClearFinishedUpgrades removes all non-pending upgrade history records.
func (s *Service) ClearFinishedUpgrades(ctx context.Context) error {
	s.upgrades.mu.Lock()
	defer s.upgrades.mu.Unlock()
	records, err := s.loadUpgradesLocked(ctx)
	if err != nil {
		return err
	}
	next := make([]UpgradeRecord, 0, len(records))
	for _, r := range records {
		if r.Status == "pending" {
			next = append(next, r)
		}
	}
	return s.saveUpgradesLocked(ctx, next)
}

// ReconcileUpgrades checks pending upgrade tickets after a scan completes.
// Whenever a newer video file for a pending movie has been indexed, any remaining
// old files are automatically moved to the 115 recycle bin and removed from the index.
func (s *Service) ReconcileUpgrades(ctx context.Context, filterCode string) {
	s.upgrades.mu.Lock()
	records, err := s.loadUpgradesLocked(ctx)
	if err != nil {
		s.upgrades.mu.Unlock()
		return
	}
	hasPending := false
	for _, r := range records {
		if r.Status == "pending" {
			hasPending = true
			break
		}
	}
	s.upgrades.mu.Unlock()
	if !hasPending {
		return
	}

	normFilter := codeid.Normalize(strings.TrimSpace(filterCode))
	scope := libraryScope(s.Source())
	var completed []UpgradeRecord
	changed := false

	for i := range records {
		rec := &records[i]
		if rec.Status != "pending" {
			continue
		}
		if normFilter != "" && !codeid.IsEquivalent(rec.Code, normFilter) {
			continue
		}

		files, err := s.database.File.Query().
			Where(file.MovieIDEQ(rec.MovieID), scope).
			All(ctx)
		if err != nil || len(files) == 0 {
			continue
		}

		oldIDSet := make(map[int]bool, len(rec.OldFileIDs))
		for _, id := range rec.OldFileIDs {
			oldIDSet[id] = true
		}
		oldCloudSet := make(map[string]bool, len(rec.OldCloudIDs))
		for _, cid := range rec.OldCloudIDs {
			oldCloudSet[cid] = true
		}

		var newVideos []*ent.File
		var remainingOld []*ent.File
		for _, f := range files {
			if oldIDSet[f.ID] || (f.FileID != "" && oldCloudSet[f.FileID]) {
				remainingOld = append(remainingOld, f)
				continue
			}
			if !domain.IsSTRM(f.Name) {
				newVideos = append(newVideos, f)
			}
		}
		if len(newVideos) == 0 {
			continue
		}

		// Clean up any old files still lingering in 115 or DB.
		if len(remainingOld) > 0 {
			if s.drive != nil {
				byParent := make(map[string][]string)
				for _, f := range remainingOld {
					if f.AccountID == "" || f.AccountID == domain.LocalAccountID || f.FileID == "" || f.ParentID == "" {
						continue
					}
					byParent[f.ParentID] = append(byParent[f.ParentID], f.FileID)
				}
				if len(byParent) > 0 {
					if cloud, openErr := s.drive.OpenFiles(ctx); openErr == nil {
						for parentID, ids := range byParent {
							if delErr := cloud.Delete(ctx, ids, parentID); delErr != nil {
								slog.WarnContext(ctx, "recycle old upgraded 115 files failed", "code", rec.Code, "error", delErr)
							}
						}
					}
				}
			}
			dropIDs := make([]int, len(remainingOld))
			for j, f := range remainingOld {
				dropIDs[j] = f.ID
			}
			if _, delErr := s.database.File.Delete().Where(file.IDIn(dropIDs...)).Exec(ctx); delErr != nil {
				slog.WarnContext(ctx, "delete old upgraded file records failed", "code", rec.Code, "error", delErr)
			}
		}

		hasExtSub, _ := s.database.Movie.Query().Where(movie.IDEQ(rec.MovieID), movie.HasSubtitles()).Exist(ctx)
		newSum := summarizeMovieFiles(newVideos, hasExtSub)
		if !newSum.chinese {
			if attached := s.backfillUpgradeSubtitles(ctx, rec.MovieID, rec.Code, newVideos, newSum.uncensored); attached > 0 {
				hasExtSub = true
				newSum = summarizeMovieFiles(newVideos, hasExtSub)
			}
		}
		now := time.Now()
		rec.Status = "done"
		rec.NewSummary = newSum.text
		rec.NewSizeBytes = newSum.totalBytes
		rec.CompletedAt = &now
		completed = append(completed, *rec)
		changed = true
	}

	if !changed {
		return
	}

	s.upgrades.mu.Lock()
	// Merge completed updates onto latest persisted records to avoid clobbering concurrent registrations.
	latest, err := s.loadUpgradesLocked(ctx)
	if err == nil {
		doneByID := make(map[string]UpgradeRecord, len(completed))
		for _, c := range completed {
			doneByID[c.ID] = c
		}
		for i := range latest {
			if upd, ok := doneByID[latest[i].ID]; ok {
				latest[i] = upd
			}
		}
		_ = s.saveUpgradesLocked(ctx, latest)
	}
	hook := s.upgrades.onDone
	s.upgrades.mu.Unlock()

	if s.tasks != nil {
		s.tasks.NotifyLibraryChanged()
	}
	if hook != nil {
		for _, rec := range completed {
			hook(rec)
		}
	}
}

// backfillUpgradeSubtitles automatically fetches and attaches online Chinese subtitles
// when an upgraded version (such as an unsubbed LTX release) replaces a previously subbed copy.
func (s *Service) backfillUpgradeSubtitles(ctx context.Context, movieID int, code string, videos []*ent.File, uncensored bool) int {
	if s.subExporter == nil || s.exportMgr == nil || len(videos) == 0 {
		return 0
	}
	embyDir := strings.TrimSpace(s.exportMgr.Config().EmbyDir)
	if embyDir == "" {
		return 0
	}
	durMin := 0
	if m, err := s.database.Movie.Query().Where(movie.IDEQ(movieID)).Select(movie.FieldDuration).First(ctx); err == nil && m.Duration != nil && *m.Duration > 0 {
		durMin = *m.Duration
	}
	panFiles := make([]pan.File, len(videos))
	for i, f := range videos {
		panFiles[i] = pan.File{Name: f.Name}
	}
	subCtx, cancel := context.WithTimeout(ctx, 25*time.Second)
	defer cancel()
	target := subtitlemeta.Target{
		Dir:             export.EmbyMovieDir(embyDir, code),
		Stem:            export.MediaStem(code, panFiles),
		Code:            code,
		Uncensored:      uncensored,
		DurationMinutes: durMin,
	}
	written, err := s.subExporter.Export(subCtx, movieID, target)
	if err != nil {
		slog.WarnContext(ctx, "auto-backfill subtitles after upgrade failed", "code", code, "error", err)
		return 0
	}
	if written > 0 {
		slog.InfoContext(ctx, "auto-attached subtitles after upgrade", "code", code, "written", written)
	}
	return written
}

type fileSummary struct {
	totalBytes int64
	maxBytes   int64
	videoCount int
	chinese    bool
	uncensored bool
	ltx        bool
	is4K       bool
	text       string
}

func summarizeMovieFiles(files []*ent.File, hasExternalSub bool) fileSummary {
	var videos []*ent.File
	for _, f := range files {
		if !domain.IsSTRM(f.Name) {
			videos = append(videos, f)
		}
	}
	if len(videos) == 0 {
		videos = files
	}
	out := fileSummary{
		videoCount: len(videos),
		chinese:    hasExternalSub,
	}
	for _, f := range videos {
		out.totalBytes += f.Size
		if f.Size > out.maxBytes {
			out.maxBytes = f.Size
		}
		if hasChineseMark(f.Name) {
			out.chinese = true
		}
		if magnet.IsLTX(f.Name) {
			out.ltx = true
			out.uncensored = true
		}
		if subtitlemeta.IsUncensored(f.Name) {
			out.uncensored = true
		}
		if is4KPattern.MatchString(f.Name) {
			out.is4K = true
		}
	}
	var parts []string
	if out.totalBytes > 0 {
		parts = append(parts, formatBytesCompact(out.totalBytes))
	}
	if out.is4K {
		parts = append(parts, "4K")
	}
	if out.ltx {
		parts = append(parts, "LTX")
	} else if out.uncensored {
		parts = append(parts, "无码")
	}
	if out.chinese {
		parts = append(parts, "中字")
	} else {
		parts = append(parts, "无字")
	}
	out.text = strings.Join(parts, " · ")
	return out
}

func formatBytesCompact(b int64) string {
	const (
		gb = 1024 * 1024 * 1024
		mb = 1024 * 1024
	)
	if b >= gb {
		return fmt.Sprintf("%.2f GB", float64(b)/float64(gb))
	}
	if b >= mb {
		return fmt.Sprintf("%.0f MB", float64(b)/float64(mb))
	}
	return fmt.Sprintf("%d KB", max(1, b/1024))
}

// isLowQualityVideo flags full-length movies under 2 GiB while avoiding false
// positives on short OVA/anime titles (<60 min), which are only flagged when
// their bitrate drops below 15 MiB/min.
func isLowQualityVideo(maxBytes int64, durationMin *int) bool {
	if maxBytes <= 0 {
		return false
	}
	if durationMin != nil && *durationMin > 0 && *durationMin < 60 {
		const minShortBytesPerMin = 15 * 1024 * 1024
		threshold := int64(*durationMin) * minShortBytesPerMin
		return maxBytes < threshold
	}
	return maxBytes < smallUpgradeMaxBytes
}
