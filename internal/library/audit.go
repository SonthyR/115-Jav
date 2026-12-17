package library

import (
	"context"
	"fmt"
	"regexp"
	"slices"
	"strings"

	"github.com/ppxb/miyabi/internal/domain"
	subtitlemeta "github.com/ppxb/miyabi/internal/domain/subtitle"
	"github.com/ppxb/miyabi/internal/ent"
	"github.com/ppxb/miyabi/internal/ent/file"
	"github.com/ppxb/miyabi/internal/ent/movie"
)

const lowQualityMaxBytes = 300 * 1024 * 1024 // 300 MiB

var (
	is4KPattern      = regexp.MustCompile(`(?i)(?:^|[^0-9a-z])(4k|2160p)(?:$|[^0-9a-z])`)
	multiPartPattern = regexp.MustCompile(`(?i)(?:[-_\s.]|^)(?:cd|disc|part|pt)\s*0*([1-9])(?:\D|$)`)
)

// AuditFile describes one indexed video file belonging to a movie.
type AuditFile struct {
	ID              int    `json:"id"`
	Name            string `json:"name"`
	Size            int64  `json:"size"`
	Chinese         bool   `json:"chinese"`
	Uncensored      bool   `json:"uncensored"`
	Is4K            bool   `json:"is_4k"`
	Score           int    `json:"score"`
	RecommendedKeep bool   `json:"recommended_keep"`
	CloudBacked     bool   `json:"cloud_backed"`
}

// AuditDuplicateMovie is a movie with multiple candidate video versions.
type AuditDuplicateMovie struct {
	ID      int         `json:"id"`
	Code    string      `json:"code"`
	Title   string      `json:"title"`
	Cover   *string     `json:"cover,omitempty"`
	Poster  *string     `json:"poster,omitempty"`
	Files   []AuditFile `json:"files"`
	CanSave int64       `json:"can_save_bytes"`
}

// AuditLowQualityMovie is a movie whose largest video file is suspiciously small.
type AuditLowQualityMovie struct {
	ID       int     `json:"id"`
	Code     string  `json:"code"`
	Title    string  `json:"title"`
	Cover    *string `json:"cover,omitempty"`
	Poster   *string `json:"poster,omitempty"`
	FileName string  `json:"file_name"`
	Size     int64   `json:"size"`
}

// AuditJunkFile is a suspected ad/promo split file or local .strm leftover
// that can be safely removed without losing the movie's main video.
type AuditJunkFile struct {
	FileID      int     `json:"file_id"`
	MovieID     int     `json:"movie_id"`
	Code        string  `json:"code"`
	Title       string  `json:"title"`
	Cover       *string `json:"cover,omitempty"`
	Poster      *string `json:"poster,omitempty"`
	Name        string  `json:"name"`
	Size        int64   `json:"size"`
	Reason      string  `json:"reason"`
	ReasonLabel string  `json:"reason_label"`
	CloudBacked bool    `json:"cloud_backed"`
}

// AuditReport summarizes library duplicates, small/suspected-fake videos, junk splits, and missing items.
type AuditReport struct {
	TotalMovies          int                    `json:"total_movies"`
	Duplicates           []AuditDuplicateMovie  `json:"duplicates"`
	LowQuality           []AuditLowQualityMovie `json:"low_quality"`
	JunkFiles            []AuditJunkFile        `json:"junk_files"`
	MissingSubtitleCount int                    `json:"missing_subtitle_count"`
	ScrapeFailedCount    int                    `json:"scrape_failed_count"`
}

// Audit scans the mounted library index for duplicate versions, suspiciously
// small videos, missing subtitles, and failed scrapes.
func (s *Service) Audit(ctx context.Context) (AuditReport, error) {
	scope := libraryScope(s.Source())
	records, err := s.database.Movie.Query().
		Where(movie.HasFilesWith(scope)).
		Select(movie.FieldID, movie.FieldCode, movie.FieldTitle, movie.FieldCover, movie.FieldPoster, movie.FieldScrapeStatus).
		WithFiles(func(q *ent.FileQuery) {
			q.Where(scope).Select(file.FieldID, file.FieldMovieID, file.FieldName, file.FieldSize, file.FieldAccountID, file.FieldFileID, file.FieldParentID)
		}).
		WithSubtitles().
		All(ctx)
	if err != nil {
		return AuditReport{}, fmt.Errorf("audit library: %w", err)
	}

	report := AuditReport{
		TotalMovies: len(records),
		Duplicates:  []AuditDuplicateMovie{},
		LowQuality:  []AuditLowQualityMovie{},
		JunkFiles:   []AuditJunkFile{},
	}

	type secondaryCandidate struct {
		rec  *ent.Movie
		file *ent.File
	}
	secondaryBySize := make(map[int64][]secondaryCandidate)
	junkSeen := make(map[int]bool)

	for _, rec := range records {
		if rec.ScrapeStatus == movie.ScrapeStatusFailed {
			report.ScrapeFailedCount++
		}
		files := rec.Edges.Files
		if len(files) == 0 {
			continue
		}

		hasChinese := len(rec.Edges.Subtitles) > 0
		var maxFile *ent.File
		for _, f := range files {
			if hasChineseMark(f.Name) {
				hasChinese = true
			}
			if maxFile == nil || f.Size > maxFile.Size {
				maxFile = f
			}
		}
		if !hasChinese {
			report.MissingSubtitleCount++
		}

		if len(files) >= 2 && !isPureMultiPartSet(files) {
			auditFiles := make([]AuditFile, 0, len(files))
			for _, f := range files {
				af := scoreAuditFile(f)
				auditFiles = append(auditFiles, af)
			}
			slices.SortFunc(auditFiles, func(a, b AuditFile) int {
				if a.Score != b.Score {
					return b.Score - a.Score
				}
				if a.Size != b.Size {
					if b.Size > a.Size {
						return 1
					}
					return -1
				}
				return a.ID - b.ID
			})
			auditFiles[0].RecommendedKeep = true
			var saveBytes int64
			for i := 1; i < len(auditFiles); i++ {
				saveBytes += auditFiles[i].Size
			}
			report.Duplicates = append(report.Duplicates, AuditDuplicateMovie{
				ID:      rec.ID,
				Code:    rec.Code,
				Title:   rec.Title,
				Cover:   rec.Cover,
				Poster:  rec.Poster,
				Files:   auditFiles,
				CanSave: saveBytes,
			})
		}

		if maxFile != nil && maxFile.Size > 0 && maxFile.Size < lowQualityMaxBytes {
			report.LowQuality = append(report.LowQuality, AuditLowQualityMovie{
				ID:       rec.ID,
				Code:     rec.Code,
				Title:    rec.Title,
				Cover:    rec.Cover,
				Poster:   rec.Poster,
				FileName: maxFile.Name,
				Size:     maxFile.Size,
			})
		}

		if len(files) >= 2 && maxFile != nil {
			hasRealVideo := false
			for _, f := range files {
				if !strings.HasSuffix(strings.ToLower(f.Name), ".strm") {
					hasRealVideo = true
					break
				}
			}
			for _, f := range files {
				if hasRealVideo && !isCloudBackedFile(f) && strings.HasSuffix(strings.ToLower(f.Name), ".strm") {
					junkSeen[f.ID] = true
					report.JunkFiles = append(report.JunkFiles, AuditJunkFile{
						FileID:      f.ID,
						MovieID:     rec.ID,
						Code:        rec.Code,
						Title:       rec.Title,
						Cover:       rec.Cover,
						Poster:      rec.Poster,
						Name:        f.Name,
						Size:        f.Size,
						Reason:      "strm_leftover",
						ReasonLabel: "本地 .strm 残留索引",
						CloudBacked: false,
					})
					continue
				}
				if f.ID != maxFile.ID && f.Size >= 10*1024*1024 && f.Size <= 600*1024*1024 {
					secondaryBySize[f.Size] = append(secondaryBySize[f.Size], secondaryCandidate{rec: rec, file: f})
				}
			}
		}
	}

	for _, group := range secondaryBySize {
		movies := make(map[int]bool, len(group))
		for _, item := range group {
			movies[item.rec.ID] = true
		}
		if len(movies) < 3 {
			continue
		}
		label := fmt.Sprintf("疑似同大小广告分片（%d 部影片相同）", len(movies))
		for _, item := range group {
			if junkSeen[item.file.ID] {
				continue
			}
			junkSeen[item.file.ID] = true
			report.JunkFiles = append(report.JunkFiles, AuditJunkFile{
				FileID:      item.file.ID,
				MovieID:     item.rec.ID,
				Code:        item.rec.Code,
				Title:       item.rec.Title,
				Cover:       item.rec.Cover,
				Poster:      item.rec.Poster,
				Name:        item.file.Name,
				Size:        item.file.Size,
				Reason:      "promo_duplicate",
				ReasonLabel: label,
				CloudBacked: isCloudBackedFile(item.file),
			})
		}
	}

	slices.SortFunc(report.JunkFiles, func(a, b AuditJunkFile) int {
		if a.Reason != b.Reason {
			return strings.Compare(a.Reason, b.Reason)
		}
		if b.Size != a.Size {
			if b.Size > a.Size {
				return 1
			}
			return -1
		}
		return strings.Compare(a.Code, b.Code)
	})

	slices.SortFunc(report.Duplicates, func(a, b AuditDuplicateMovie) int {
		if b.CanSave != a.CanSave {
			if b.CanSave > a.CanSave {
				return 1
			}
			return -1
		}
		return strings.Compare(a.Code, b.Code)
	})
	slices.SortFunc(report.LowQuality, func(a, b AuditLowQualityMovie) int {
		if a.Size != b.Size {
			if a.Size < b.Size {
				return -1
			}
			return 1
		}
		return strings.Compare(a.Code, b.Code)
	})
	return report, nil
}

// KeepMovieFile keeps one chosen video file for a movie and removes all other
// duplicate video files from the index (and optionally from 115 into the recycle bin).
func (s *Service) KeepMovieFile(ctx context.Context, movieID, keepFileID int, deleteCloud bool) (int, error) {
	scope := libraryScope(s.Source())
	files, err := s.database.File.Query().
		Where(file.MovieIDEQ(movieID), scope).
		All(ctx)
	if err != nil {
		return 0, fmt.Errorf("load movie files: %w", err)
	}
	foundKeep := false
	var drop []*ent.File
	for _, f := range files {
		if f.ID == keepFileID {
			foundKeep = true
			continue
		}
		drop = append(drop, f)
	}
	if !foundKeep {
		return 0, domain.E(domain.KindNotFound, "要保留的视频文件不存在", nil)
	}
	if len(drop) == 0 {
		return 0, nil
	}

	if deleteCloud && s.drive != nil {
		byParent := make(map[string][]string)
		for _, f := range drop {
			if f.AccountID == "" || f.AccountID == domain.LocalAccountID || f.FileID == "" || f.ParentID == "" {
				continue
			}
			byParent[f.ParentID] = append(byParent[f.ParentID], f.FileID)
		}
		if len(byParent) > 0 {
			cloud, err := s.drive.OpenFiles(ctx)
			if err != nil {
				return 0, fmt.Errorf("open 115 for duplicate cleanup: %w", err)
			}
			for parentID, ids := range byParent {
				if err := cloud.Delete(ctx, ids, parentID); err != nil {
					return 0, fmt.Errorf("recycle duplicate 115 files: %w", err)
				}
			}
		}
	}

	dropIDs := make([]int, len(drop))
	for i, f := range drop {
		dropIDs[i] = f.ID
	}
	if _, err := s.database.File.Delete().Where(file.IDIn(dropIDs...)).Exec(ctx); err != nil {
		return 0, fmt.Errorf("delete duplicate file records: %w", err)
	}
	if s.tasks != nil {
		s.tasks.NotifyLibraryChanged()
	}
	return len(dropIDs), nil
}

// DeleteAuditFiles removes selected secondary junk files (promo splits or
// .strm leftovers) while guaranteeing every affected movie retains at least
// one other video file.
func (s *Service) DeleteAuditFiles(ctx context.Context, fileIDs []int, deleteCloud bool) (int, error) {
	unique := make([]int, 0, len(fileIDs))
	seen := make(map[int]bool, len(fileIDs))
	for _, id := range fileIDs {
		if id > 0 && !seen[id] {
			seen[id] = true
			unique = append(unique, id)
		}
	}
	if len(unique) == 0 {
		return 0, nil
	}

	scope := libraryScope(s.Source())
	targets, err := s.database.File.Query().
		Where(file.IDIn(unique...), scope).
		All(ctx)
	if err != nil {
		return 0, fmt.Errorf("load audit files: %w", err)
	}
	if len(targets) == 0 {
		return 0, nil
	}

	movieIDs := make([]int, 0, len(targets))
	movieSeen := make(map[int]bool, len(targets))
	for _, f := range targets {
		if f.MovieID == nil {
			continue
		}
		mid := *f.MovieID
		if !movieSeen[mid] {
			movieSeen[mid] = true
			movieIDs = append(movieIDs, mid)
		}
	}
	if len(movieIDs) == 0 {
		return 0, nil
	}
	siblings, err := s.database.File.Query().
		Where(file.MovieIDIn(movieIDs...), scope).
		Select(file.FieldID, file.FieldMovieID).
		All(ctx)
	if err != nil {
		return 0, fmt.Errorf("load sibling files: %w", err)
	}
	totalByMovie := make(map[int]int, len(movieIDs))
	for _, sib := range siblings {
		if sib.MovieID != nil {
			totalByMovie[*sib.MovieID]++
		}
	}

	var drop []*ent.File
	droppedByMovie := make(map[int]int, len(movieIDs))
	for _, f := range targets {
		if f.MovieID == nil {
			continue
		}
		mid := *f.MovieID
		if totalByMovie[mid]-droppedByMovie[mid] <= 1 {
			continue
		}
		droppedByMovie[mid]++
		drop = append(drop, f)
	}
	if len(drop) == 0 {
		return 0, domain.E(domain.KindInvalid, "无法清理影片的最后一个视频文件", nil)
	}

	if deleteCloud && s.drive != nil {
		byParent := make(map[string][]string)
		for _, f := range drop {
			if !isCloudBackedFile(f) {
				continue
			}
			byParent[f.ParentID] = append(byParent[f.ParentID], f.FileID)
		}
		if len(byParent) > 0 {
			cloud, err := s.drive.OpenFiles(ctx)
			if err != nil {
				return 0, fmt.Errorf("open 115 for junk cleanup: %w", err)
			}
			for parentID, ids := range byParent {
				if err := cloud.Delete(ctx, ids, parentID); err != nil {
					return 0, fmt.Errorf("recycle junk 115 files: %w", err)
				}
			}
		}
	}

	dropIDs := make([]int, len(drop))
	for i, f := range drop {
		dropIDs[i] = f.ID
	}
	if _, err := s.database.File.Delete().Where(file.IDIn(dropIDs...)).Exec(ctx); err != nil {
		return 0, fmt.Errorf("delete junk file records: %w", err)
	}
	if s.tasks != nil {
		s.tasks.NotifyLibraryChanged()
	}
	return len(dropIDs), nil
}

func isCloudBackedFile(f *ent.File) bool {
	return f.AccountID != "" && f.AccountID != domain.LocalAccountID && f.FileID != "" && f.ParentID != ""
}

func scoreAuditFile(f *ent.File) AuditFile {
	chinese := hasChineseMark(f.Name)
	uncensored := subtitlemeta.IsUncensored(f.Name)
	is4K := is4KPattern.MatchString(f.Name)
	score := 0
	if is4K {
		score += 40
	}
	if uncensored {
		score += 35
	}
	if chinese {
		score += 30
	}
	sizeGB := float64(f.Size) / (1024 * 1024 * 1024)
	switch {
	case sizeGB >= 2 && sizeGB <= 16:
		score += 20
	case sizeGB > 16:
		score += 12
	case sizeGB >= 0.8:
		score += 8
	}
	return AuditFile{
		ID:          f.ID,
		Name:        f.Name,
		Size:        f.Size,
		Chinese:     chinese,
		Uncensored:  uncensored,
		Is4K:        is4K,
		Score:       score,
		CloudBacked: isCloudBackedFile(f),
	}
}

// isPureMultiPartSet reports whether every file in the group carries a distinct
// CD/Part index (e.g. CD1 + CD2), which is a split movie rather than a duplicate.
func isPureMultiPartSet(files []*ent.File) bool {
	if len(files) < 2 {
		return false
	}
	parts := make(map[string]bool, len(files))
	for _, f := range files {
		m := multiPartPattern.FindStringSubmatch(f.Name)
		if len(m) < 2 || parts[m[1]] {
			return false
		}
		parts[m[1]] = true
	}
	return len(parts) == len(files)
}
