package library

import (
	"context"
	"fmt"
	"sync"
	"time"

	"github.com/ppxb/miyabi/internal/domain"
	subtitlemeta "github.com/ppxb/miyabi/internal/domain/subtitle"
	"github.com/ppxb/miyabi/internal/ent"
	"github.com/ppxb/miyabi/internal/ent/file"
	"github.com/ppxb/miyabi/internal/ent/movie"
	"github.com/ppxb/miyabi/internal/export"
	"github.com/ppxb/miyabi/internal/pan"
)

const (
	defaultSubtitleBatchLimit = 50
	maxSubtitleBatchLimit     = 300
	subtitleBatchPace         = 600 * time.Millisecond
)

// SubtitleExporter downloads and attaches online subtitles beside a movie's .strm.
type SubtitleExporter interface {
	Export(ctx context.Context, movieID int, target subtitlemeta.Target) (int, error)
}

// SubtitleBatchStatus reports the progress of a library-wide subtitle backfill job.
type SubtitleBatchStatus struct {
	Running      bool   `json:"running"`
	Total        int    `json:"total"`
	Processed    int    `json:"processed"`
	Attached     int    `json:"attached"`
	Skipped      int    `json:"skipped"`
	Failed       int    `json:"failed"`
	CurrentCode  string `json:"current_code,omitempty"`
	MissingCount int    `json:"missing_count"`
	LastError    string `json:"last_error,omitempty"`
}

type subtitleBatchManager struct {
	mu     sync.Mutex
	status SubtitleBatchStatus
	cancel context.CancelFunc
}

type subtitleCandidate struct {
	movieID    int
	code       string
	fileName   string
	uncensored bool
}

// SetSubtitleExporter binds the subtitle service used by bulk subtitle backfill.
func (s *Service) SetSubtitleExporter(exporter SubtitleExporter) {
	s.subExporter = exporter
}

// SubtitleBatchState returns current backfill progress and how many movies still lack subtitles.
func (s *Service) SubtitleBatchState(ctx context.Context) (SubtitleBatchStatus, error) {
	candidates, err := s.missingSubtitleCandidates(ctx)
	if err != nil {
		return SubtitleBatchStatus{}, err
	}
	s.subBatch.mu.Lock()
	st := s.subBatch.status
	s.subBatch.mu.Unlock()
	st.MissingCount = len(candidates)
	return st, nil
}

// StartSubtitleBatch launches a background job to search and attach external
// Chinese subtitles for movies lacking hardcoded or attached subtitles.
func (s *Service) StartSubtitleBatch(ctx context.Context, limit int) (SubtitleBatchStatus, error) {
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

	candidates, err := s.missingSubtitleCandidates(ctx)
	if err != nil {
		return SubtitleBatchStatus{}, err
	}

	s.subBatch.mu.Lock()
	if s.subBatch.status.Running {
		st := s.subBatch.status
		st.MissingCount = len(candidates)
		s.subBatch.mu.Unlock()
		return st, nil
	}
	if len(candidates) == 0 {
		s.subBatch.status = SubtitleBatchStatus{MissingCount: 0}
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
		Running:      true,
		Total:        len(work),
		MissingCount: len(candidates),
	}
	st := s.subBatch.status
	s.subBatch.mu.Unlock()

	go s.runSubtitleBatch(runCtx, embyDir, work)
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

func (s *Service) runSubtitleBatch(ctx context.Context, embyDir string, work []subtitleCandidate) {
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

	for idx, item := range work {
		if ctx.Err() != nil {
			return
		}
		s.subBatch.mu.Lock()
		s.subBatch.status.CurrentCode = item.code
		s.subBatch.mu.Unlock()

		target := subtitlemeta.Target{
			Dir:        export.EmbyMovieDir(embyDir, item.code),
			Stem:       export.MediaStem(item.code, []pan.File{{Name: item.fileName}}),
			Code:       item.code,
			Uncensored: item.uncensored,
		}
		written, err := s.subExporter.Export(ctx, item.movieID, target)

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
		Select(movie.FieldID, movie.FieldCode).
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
		candidates = append(candidates, subtitleCandidate{
			movieID:    rec.ID,
			code:       rec.Code,
			fileName:   name,
			uncensored: subtitlemeta.IsUncensored(name),
		})
	}
	return candidates, nil
}
