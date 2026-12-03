package library

import (
	"context"
	"fmt"
	"os"
	"path/filepath"
	"strings"

	"github.com/ppxb/miyabi/internal/domain"
	"github.com/ppxb/miyabi/internal/ent"
	"github.com/ppxb/miyabi/internal/ent/file"
	"github.com/ppxb/miyabi/internal/ent/movie"
	"github.com/ppxb/miyabi/internal/export"
	"github.com/ppxb/miyabi/internal/nfo"
)

func (s *Service) RescrapeMovie(ctx context.Context, id int, code string) (domain.TaskInfo, error) {
	parent, err := s.scanner.RescrapeMovie(ctx, id, code)
	if err != nil {
		return domain.TaskInfo{}, err
	}
	infos, err := s.Workflows(ctx, []*ent.Task{parent})
	if err != nil {
		return domain.TaskInfo{}, err
	}
	return infos[0], nil
}

// DeleteMovie removes a movie from the local library index, cleans up its
// exported local STRM/NFO/subtitle files, and optionally recycles its 115
// video files into the 115 recycle bin.
func (s *Service) DeleteMovie(ctx context.Context, id int, deleteCloud bool) error {
	record, err := s.database.Movie.Query().
		Where(movie.IDEQ(id)).
		WithFiles().
		WithSubtitles().
		Only(ctx)
	if err != nil {
		if ent.IsNotFound(err) {
			return domain.E(domain.KindNotFound, "影片不存在", err)
		}
		return fmt.Errorf("load movie for deletion: %w", err)
	}

	if deleteCloud && s.drive != nil {
		byParent := make(map[string][]string)
		for _, f := range record.Edges.Files {
			if f.AccountID == "" || f.AccountID == domain.LocalAccountID || f.FileID == "" || f.ParentID == "" {
				continue
			}
			byParent[f.ParentID] = append(byParent[f.ParentID], f.FileID)
		}
		if len(byParent) > 0 {
			cloud, err := s.drive.OpenFiles(ctx)
			if err != nil {
				return fmt.Errorf("open 115 for movie deletion: %w", err)
			}
			for parentID, ids := range byParent {
				if err := cloud.Delete(ctx, ids, parentID); err != nil {
					return fmt.Errorf("recycle 115 movie files: %w", err)
				}
			}
		}
	}

	if s.exportMgr != nil {
		cfg := s.exportMgr.Config()
		if cfg.EmbyDir != "" {
			for _, sub := range record.Edges.Subtitles {
				if sub.StoragePath != "" && withinDir(cfg.EmbyDir, sub.StoragePath) {
					_ = os.Remove(sub.StoragePath)
				}
			}
			removeExportFiles(cfg.EmbyDir, record.Code)
		}
	}

	if err := ent.WithTx(ctx, s.database, func(tx *ent.Tx) error {
		if _, err := tx.File.Delete().Where(file.MovieIDEQ(id)).Exec(ctx); err != nil {
			return err
		}
		return tx.Movie.DeleteOneID(id).Exec(ctx)
	}); err != nil {
		return fmt.Errorf("delete movie record: %w", err)
	}

	if s.tasks != nil {
		s.tasks.NotifyLibraryChanged()
	}
	return nil
}

func withinDir(root, target string) bool {
	rel, err := filepath.Rel(root, target)
	return err == nil && rel != ".." && !strings.HasPrefix(rel, ".."+string(filepath.Separator))
}

func removeExportFiles(embyDir, code string) {
	dir := export.EmbyMovieDir(embyDir, code)
	if dir == "" || !withinDir(embyDir, dir) {
		return
	}
	entries, err := os.ReadDir(dir)
	if err != nil {
		return
	}
	stem := strings.ToLower(nfo.FileStem(code))
	for _, entry := range entries {
		if entry.IsDir() {
			continue
		}
		name := entry.Name()
		lower := strings.ToLower(name)
		isArtwork := lower == "poster.jpg" || lower == "fanart.jpg"
		isGenerated := strings.HasPrefix(lower, stem) && (strings.HasSuffix(lower, ".strm") || strings.HasSuffix(lower, ".nfo"))
		if isArtwork || isGenerated {
			_ = os.Remove(filepath.Join(dir, name))
		}
	}
	_ = os.Remove(dir)
}
