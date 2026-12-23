package library

import (
	"context"
	"fmt"
	"log/slog"
	"path/filepath"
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
	entsubtitle "github.com/ppxb/miyabi/internal/ent/subtitle"
	"github.com/ppxb/miyabi/internal/export"
	"github.com/ppxb/miyabi/internal/pan"
)

const (
	defaultSubtitleBatchLimit = 50
	maxSubtitleBatchLimit     = 500
	subtitleBatchPace         = 600 * time.Millisecond

	SubtitleBatchModeMissing       = "missing"
	SubtitleBatchModeFixInvalid    = "fix_invalid"
	SubtitleBatchModeUpgradeOnline = "upgrade_online"
)

// SubtitleExporter downloads and attaches online subtitles beside a movie's .strm.
type SubtitleExporter interface {
	Export(ctx context.Context, movieID int, target subtitlemeta.Target) (int, error)
}

type subtitleRefresher interface {
	RefreshOnline(ctx context.Context, movieID int, target subtitlemeta.Target, forceAll bool) (int, error)
}

// SubtitleBatchStatus reports the progress of a library-wide subtitle backfill or upgrade job.
type SubtitleBatchStatus struct {
	Running          bool   `json:"running"`
	Mode             string `json:"mode,omitempty"`
	Total            int    `json:"total"`
	Processed        int    `json:"processed"`
	Attached         int    `json:"attached"`
	Skipped          int    `json:"skipped"`
	Failed           int    `json:"failed"`
	CurrentCode      string `json:"current_code,omitempty"`
	MissingCount     int    `json:"missing_count"`
	OnlineMovieCount int    `json:"online_movie_count"`
	LastError        string `json:"last_error,omitempty"`
}

type subtitleBatchManager struct {
	mu     sync.Mutex
	status SubtitleBatchStatus
	cancel context.CancelFunc
}

type subtitleCandidate struct {
	movieID         int
	code            string
	fileName        string
	dirOverride     string
	uncensored      bool
	durationMinutes int
}

// SetSubtitleExporter binds the subtitle service used by bulk subtitle backfill.
func (s *Service) SetSubtitleExporter(exporter SubtitleExporter) {
	s.subExporter = exporter
}

// SubtitleSettings returns automatic subtitle attachment preferences.
func (s *Service) SubtitleSettings(ctx context.Context) subtitlemeta.Settings {
	if s.database == nil {
		return subtitlemeta.Settings{AutoFetch: true}
	}
	cfg, found, err := database.LoadSetting[subtitlemeta.Settings](ctx, s.database, subtitlemeta.AutoFetchSettingKey)
	if err != nil || !found {
		return subtitlemeta.Settings{AutoFetch: true}
	}
	return cfg
}

// UpdateSubtitleSettings persists automatic subtitle attachment preferences.
func (s *Service) UpdateSubtitleSettings(ctx context.Context, cfg subtitlemeta.Settings) (subtitlemeta.Settings, error) {
	if err := database.SaveSetting(ctx, s.database, subtitlemeta.AutoFetchSettingKey, cfg); err != nil {
		return subtitlemeta.Settings{}, err
	}
	return cfg, nil
}

// autoBackfillMovieSubtitle silently searches and attaches Chinese subtitles
// for a newly scanned unsubbed movie when automatic subtitle fetching is enabled.
func (s *Service) autoBackfillMovieSubtitle(ctx context.Context, rawCode string) {
	code := codeid.Normalize(strings.TrimSpace(rawCode))
	if code == "" || s.subExporter == nil || s.exportMgr == nil {
		return
	}
	if !s.SubtitleSettings(ctx).AutoFetch {
		return
	}
	scope := libraryScope(s.Source())
	m, err := s.database.Movie.Query().
		Where(movie.CodeEqualFold(code), movie.HasFilesWith(scope)).
		WithFiles(func(q *ent.FileQuery) { q.Where(scope) }).
		WithSubtitles(func(q *ent.SubtitleQuery) { q.Where(entsubtitle.StoragePathNEQ("")) }).
		First(ctx)
	if err != nil || len(m.Edges.Files) == 0 {
		return
	}
	hasExtSub := len(m.Edges.Subtitles) > 0
	summary := summarizeMovieFiles(m.Edges.Files, hasExtSub)
	if summary.chinese || summary.videoCount != 1 {
		return
	}
	if written := s.backfillUpgradeSubtitles(ctx, m.ID, m.Code, m.Edges.Files, summary.uncensored); written > 0 {
		slog.InfoContext(ctx, "auto-attached subtitles for newly scanned movie", "code", m.Code, "written", written)
		if s.tasks != nil {
			s.tasks.NotifyLibraryChanged()
		}
	}
}

func normalizeSubtitleBatchMode(raw string) string {
	switch raw {
	case SubtitleBatchModeFixInvalid, SubtitleBatchModeUpgradeOnline:
		return raw
	default:
		return SubtitleBatchModeMissing
	}
}

// SubtitleBatchState returns current backfill/upgrade progress and candidate counts.
func (s *Service) SubtitleBatchState(ctx context.Context) (SubtitleBatchStatus, error) {
	missing, err := s.missingSubtitleCandidates(ctx)
	if err != nil {
		return SubtitleBatchStatus{}, err
	}
	online, err := s.onlineSubtitleCandidates(ctx, false)
	if err != nil {
		return SubtitleBatchStatus{}, err
	}
	s.subBatch.mu.Lock()
	st := s.subBatch.status
	s.subBatch.mu.Unlock()
	st.MissingCount = len(missing)
	st.OnlineMovieCount = len(online)
	return st, nil
}

// StartSubtitleBatch launches a background job to backfill missing subtitles or
// validate/upgrade existing online subtitles (never touching local tracks).
func (s *Service) StartSubtitleBatch(ctx context.Context, limit int, rawMode string) (SubtitleBatchStatus, error) {
	if s.subExporter == nil || s.exportMgr == nil {
		return SubtitleBatchStatus{}, domain.E(domain.KindInvalid, "字幕导出服务未就绪", nil)
	}
	embyDir := s.exportMgr.Config().EmbyDir
	if embyDir == "" {
		return SubtitleBatchStatus{}, domain.E(domain.KindInvalid, "本地媒体目录未配置，无法保存外挂字幕", nil)
	}
	if limit <= 0 {
		limit = defaultSubtitleBatchLimit
	} else if limit > maxSubtitleBatchLimit {
		limit = maxSubtitleBatchLimit
	}
	mode := normalizeSubtitleBatchMode(rawMode)

	missing, err := s.missingSubtitleCandidates(ctx)
	if err != nil {
		return SubtitleBatchStatus{}, err
	}
	onlineAll, err := s.onlineSubtitleCandidates(ctx, false)
	if err != nil {
		return SubtitleBatchStatus{}, err
	}

	var candidates []subtitleCandidate
	switch mode {
	case SubtitleBatchModeFixInvalid:
		candidates = onlineAll
	case SubtitleBatchModeUpgradeOnline:
		candidates, err = s.onlineSubtitleCandidates(ctx, true)
		if err != nil {
			return SubtitleBatchStatus{}, err
		}
	default:
		candidates = missing
	}

	s.subBatch.mu.Lock()
	if s.subBatch.status.Running {
		st := s.subBatch.status
		st.MissingCount = len(missing)
		st.OnlineMovieCount = len(onlineAll)
		s.subBatch.mu.Unlock()
		return st, nil
	}
	if len(candidates) == 0 {
		s.subBatch.status = SubtitleBatchStatus{
			Mode:             mode,
			MissingCount:     len(missing),
			OnlineMovieCount: len(onlineAll),
		}
		st := s.subBatch.status
		s.subBatch.mu.Unlock()
		return st, nil
	}
	work := candidates
	if len(work) > limit {
		work = work[:limit]
	}
	runCtx, cancel := context.WithCancel(context.Background())
	s.subBatch.cancel = cancel
	s.subBatch.status = SubtitleBatchStatus{
		Running:          true,
		Mode:             mode,
		Total:            len(work),
		MissingCount:     len(missing),
		OnlineMovieCount: len(onlineAll),
	}
	st := s.subBatch.status
	s.subBatch.mu.Unlock()

	go s.runSubtitleBatch(runCtx, embyDir, mode, work)
	return st, nil
}

// CancelSubtitleBatch stops an active subtitle backfill job if one is running.
func (s *Service) CancelSubtitleBatch() SubtitleBatchStatus {
	s.subBatch.mu.Lock()
	if s.subBatch.cancel != nil {
		s.subBatch.cancel()
	}
	st := s.subBatch.status
	s.subBatch.mu.Unlock()
	return st
}

func (s *Service) runSubtitleBatch(ctx context.Context, embyDir, mode string, work []subtitleCandidate) {
	defer func() {
		s.subBatch.mu.Lock()
		s.subBatch.status.Running = false
		s.subBatch.status.CurrentCode = ""
		s.subBatch.cancel = nil
		attached := s.subBatch.status.Attached
		s.subBatch.mu.Unlock()
		if attached > 0 && s.tasks != nil {
			s.tasks.NotifyLibraryChanged()
		}
	}()

	refresher, hasRefresher := s.subExporter.(subtitleRefresher)

	for idx, item := range work {
		if ctx.Err() != nil {
			return
		}
		s.subBatch.mu.Lock()
		s.subBatch.status.CurrentCode = item.code
		s.subBatch.mu.Unlock()

		dir := item.dirOverride
		if dir == "" {
			dir = export.EmbyMovieDir(embyDir, item.code)
		}
		target := subtitlemeta.Target{
			Dir:             dir,
			Stem:            export.MediaStem(item.code, []pan.File{{Name: item.fileName}}),
			Code:            item.code,
			Uncensored:      item.uncensored,
			DurationMinutes: item.durationMinutes,
		}

		var (
			written int
			err     error
		)
		if (mode == SubtitleBatchModeFixInvalid || mode == SubtitleBatchModeUpgradeOnline) && hasRefresher {
			written, err = refresher.RefreshOnline(ctx, item.movieID, target, mode == SubtitleBatchModeUpgradeOnline)
		} else {
			written, err = s.subExporter.Export(ctx, item.movieID, target)
		}

		s.subBatch.mu.Lock()
		s.subBatch.status.Processed++
		if err != nil {
			s.subBatch.status.Failed++
			s.subBatch.status.LastError = fmt.Sprintf("%s: %v", item.code, err)
		} else if written > 0 {
			s.subBatch.status.Attached++
		} else {
			s.subBatch.status.Skipped++
		}
		s.subBatch.mu.Unlock()

		if idx+1 < len(work) {
			select {
			case <-ctx.Done():
				return
			case <-time.After(subtitleBatchPace):
			}
		}
	}
}

func (s *Service) missingSubtitleCandidates(ctx context.Context) ([]subtitleCandidate, error) {
	scope := libraryScope(s.Source())
	records, err := s.database.Movie.Query().
		Where(movie.HasFilesWith(scope), movie.Not(movie.HasSubtitles())).
		Select(movie.FieldID, movie.FieldCode, movie.FieldDuration).
		Order(ent.Desc(movie.FieldCreatedAt), ent.Desc(movie.FieldID)).
		WithFiles(func(q *ent.FileQuery) {
			q.Where(scope).Select(file.FieldID, file.FieldMovieID, file.FieldName)
		}).
		All(ctx)
	if err != nil {
		return nil, fmt.Errorf("list movies missing subtitles: %w", err)
	}
	candidates := make([]subtitleCandidate, 0, len(records))
	for _, rec := range records {
		if len(rec.Edges.Files) != 1 {
			continue
		}
		name := rec.Edges.Files[0].Name
		if hasChineseMark(name) {
			continue
		}
		durMin := 0
		if rec.Duration != nil && *rec.Duration > 0 {
			durMin = *rec.Duration
		}
		candidates = append(candidates, subtitleCandidate{
			movieID:         rec.ID,
			code:            rec.Code,
			fileName:        name,
			uncensored:      subtitlemeta.IsUncensored(name),
			durationMinutes: durMin,
		})
	}
	return candidates, nil
}

func (s *Service) onlineSubtitleCandidates(ctx context.Context, skipJavBuzz bool) ([]subtitleCandidate, error) {
	scope := libraryScope(s.Source())
	records, err := s.database.Movie.Query().
		Where(
			movie.HasFilesWith(scope),
			movie.HasSubtitlesWith(
				entsubtitle.SourceNEQ("local"),
				entsubtitle.SourceURLNEQ(""),
			),
		).
		Select(movie.FieldID, movie.FieldCode, movie.FieldDuration).
		Order(ent.Desc(movie.FieldCreatedAt), ent.Desc(movie.FieldID)).
		WithFiles(func(q *ent.FileQuery) {
			q.Where(scope).Select(file.FieldID, file.FieldMovieID, file.FieldName)
		}).
		WithSubtitles(func(q *ent.SubtitleQuery) {
			q.Select(entsubtitle.FieldID, entsubtitle.FieldMovieID, entsubtitle.FieldSource, entsubtitle.FieldSourceURL, entsubtitle.FieldStoragePath)
		}).
		All(ctx)
	if err != nil {
		return nil, fmt.Errorf("list movies with online subtitles: %w", err)
	}

	candidates := make([]subtitleCandidate, 0, len(records))
	for _, rec := range records {
		if len(rec.Edges.Files) != 1 {
			continue
		}
		dirOverride := ""
		hasJavBuzz := false
		hasLegacyOnline := false
		for _, sub := range rec.Edges.Subtitles {
			if sub.Source == "local" || sub.SourceURL == "" {
				continue
			}
			if sub.StoragePath != "" && dirOverride == "" {
				dirOverride = filepath.Dir(sub.StoragePath)
			}
			if sub.Source == "JavBuzz" {
				hasJavBuzz = true
			} else {
				hasLegacyOnline = true
			}
		}
		if skipJavBuzz && hasJavBuzz && !hasLegacyOnline {
			continue
		}
		name := rec.Edges.Files[0].Name
		durMin := 0
		if rec.Duration != nil && *rec.Duration > 0 {
			durMin = *rec.Duration
		}
		candidates = append(candidates, subtitleCandidate{
			movieID:         rec.ID,
			code:            rec.Code,
			fileName:        name,
			dirOverride:     dirOverride,
			uncensored:      subtitlemeta.IsUncensored(name),
			durationMinutes: durMin,
		})
	}
	return candidates, nil
}
