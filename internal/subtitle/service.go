package subtitle

import (
	"context"
	"crypto/sha256"
	"errors"
	"fmt"
	"os"
	"path/filepath"

	"github.com/ppxb/miyabi/internal/atomicfile"
	subtitlemeta "github.com/ppxb/miyabi/internal/domain/subtitle"
	"github.com/ppxb/miyabi/internal/ent"
	"github.com/ppxb/miyabi/internal/ent/subtitle"
)

const (
	// MaxTracks bounds the subtitles exported per movie, one of each subtitlemeta.Kind.
	MaxTracks = 3
	// maxDownloads bounds the subtitles downloaded per export: a candidate
	// without a language hint may turn out to repeat an exported kind.
	maxDownloads = 8
)

// Service exports movie subtitles beside their Emby .strm files.
type Service struct {
	db     *ent.Client
	finder *Finder
}

func NewService(db *ent.Client, finder *Finder) *Service {
	return &Service{db: db, finder: finder}
}

// Export writes a movie's subtitles beside its .strm file and returns how many
// files it wrote. Existing exports are reused; online subtitles fill the
// remaining kinds up to MaxTracks.
func (s *Service) Export(ctx context.Context, movieID int, target subtitlemeta.Target) (int, error) {
	tracks, err := s.db.Subtitle.Query().Where(subtitle.MovieIDEQ(movieID)).Order(ent.Asc(subtitle.FieldID)).All(ctx)
	if err != nil {
		return 0, fmt.Errorf("list movie subtitles: %w", err)
	}
	exported := make(map[subtitlemeta.Kind]bool)
	var pending []*ent.Subtitle
	for _, track := range tracks {
		if filepath.Dir(track.StoragePath) == target.Dir && fileExists(track.StoragePath) {
			exported[trackKind(track)] = true
		} else {
			pending = append(pending, track)
		}
	}
	written := 0
	var errs []error
	for _, track := range pending {
		if track.SourceURL != "" {
			// The exported file was removed, or predates exports beside the .strm.
			// Drop the record and any stale copy; the online search replaces it.
			if kind := trackKind(track); kind.Format != "" && !exported[kind] {
				_ = os.Remove(target.Path(kind))
			}
		}
		errs = append(errs, s.db.Subtitle.DeleteOne(track).Exec(ctx))
	}
	if !target.HardSubtitled && len(exported) < MaxTracks {
		count, err := s.exportOnline(ctx, movieID, target, exported)
		written += count
		errs = append(errs, err)
	}
	return written, errors.Join(errs...)
}

type download struct {
	body     []byte
	language subtitlemeta.Language
	err      error
}

// exportOnline fills the remaining kinds in two passes: first a language or
// cut the movie lacks, then another format of one it has.
func (s *Service) exportOnline(ctx context.Context, movieID int, target subtitlemeta.Target, exported map[subtitlemeta.Kind]bool) (int, error) {
	candidates := s.finder.SearchWithContext(ctx, target.Code, target.Uncensored, target.DurationMinutes*60, target.Part)
	downloads := make(map[string]download)
	written := make(map[[sha256.Size]byte]bool)
	for _, distinctLanguage := range []bool{true, false} {
		for _, candidate := range candidates {
			if len(exported) >= MaxTracks {
				return len(written), nil
			}
			if candidate.Language != subtitlemeta.LangUnknown && !wanted(candidate.Kind(), exported, distinctLanguage) {
				continue
			}
			result, fetched := downloads[candidate.URL]
			if !fetched {
				if len(downloads) >= maxDownloads {
					continue
				}
				result.body, result.language, result.err = s.finder.Download(ctx, candidate)
				if result.err == nil && target.DurationMinutes > 0 {
					if decoded, err := DecodeToUTF8(result.body); err == nil {
						if err := ValidateSubtitle(decoded, candidate.Format, target.DurationMinutes); err != nil {
							result.err = err
						}
					}
				}
				downloads[candidate.URL] = result
			}
			if result.err != nil {
				continue
			}
			candidate.Language = result.language
			digest := sha256.Sum256(result.body)
			if !wanted(candidate.Kind(), exported, distinctLanguage) || written[digest] {
				continue
			}
			destination := target.Path(candidate.Kind())
			if err := writeFile(destination, result.body); err != nil {
				return len(written), err
			}
			exported[candidate.Kind()] = true
			written[digest] = true
			if err := s.db.Subtitle.Create().SetMovieID(movieID).SetName(filepath.Base(destination)).
				SetLanguage(string(candidate.Language)).SetFormat(candidate.Format).SetVersionTag(string(candidate.Version)).
				SetSource(candidate.Provider).SetSourceURL(candidate.URL).SetStoragePath(destination).Exec(ctx); err != nil {
				return len(written), fmt.Errorf("record online subtitle: %w", err)
			}
		}
	}
	return len(written), nil
}

// RefreshOnline inspects a movie's existing online subtitles (never touching
// local/embedded tracks) and safely replaces them when validated better tracks
// are found from the current providers. When forceAll is false, movies whose
// existing online tracks all pass ValidateSubtitle are skipped untouched.
func (s *Service) RefreshOnline(ctx context.Context, movieID int, target subtitlemeta.Target, forceAll bool) (int, error) {
	tracks, err := s.db.Subtitle.Query().Where(subtitle.MovieIDEQ(movieID)).Order(ent.Asc(subtitle.FieldID)).All(ctx)
	if err != nil {
		return 0, fmt.Errorf("list movie subtitles: %w", err)
	}
	var online []*ent.Subtitle
	localKinds := make(map[subtitlemeta.Kind]bool)
	hasValidJavBuzz := false
	allOnlineValid := true

	for _, track := range tracks {
		if track.Source == "local" || track.SourceURL == "" {
			if fileExists(track.StoragePath) {
				localKinds[trackKind(track)] = true
			}
			continue
		}
		online = append(online, track)
		valid := false
		if fileExists(track.StoragePath) {
			if raw, readErr := os.ReadFile(track.StoragePath); readErr == nil {
				if decoded, decErr := DecodeToUTF8(raw); decErr == nil {
					if ValidateSubtitle(decoded, track.Format, target.DurationMinutes) == nil {
						valid = true
					}
				}
			}
		}
		if !valid {
			allOnlineValid = false
		} else if track.Source == "JavBuzz" {
			hasValidJavBuzz = true
		}
	}

	if len(online) == 0 {
		return 0, nil
	}
	if !forceAll && allOnlineValid {
		return 0, nil
	}
	if forceAll && hasValidJavBuzz && allOnlineValid {
		return 0, nil
	}

	candidates := s.finder.SearchWithContext(ctx, target.Code, target.Uncensored, target.DurationMinutes*60, target.Part)
	if len(candidates) == 0 {
		return 0, nil
	}

	type stagedTrack struct {
		candidate Candidate
		body      []byte
		dest      string
	}
	staged := make([]stagedTrack, 0, MaxTracks)
	planned := make(map[subtitlemeta.Kind]bool, len(localKinds))
	for k := range localKinds {
		planned[k] = true
	}
	downloads := make(map[string]download)
	seenDigest := make(map[[sha256.Size]byte]bool)

	for _, distinctLanguage := range []bool{true, false} {
		for _, candidate := range candidates {
			if len(planned) >= MaxTracks {
				break
			}
			if candidate.Language != subtitlemeta.LangUnknown && !wanted(candidate.Kind(), planned, distinctLanguage) {
				continue
			}
			result, fetched := downloads[candidate.URL]
			if !fetched {
				if len(downloads) >= maxDownloads {
					continue
				}
				result.body, result.language, result.err = s.finder.Download(ctx, candidate)
				if result.err == nil && target.DurationMinutes > 0 {
					if decoded, decErr := DecodeToUTF8(result.body); decErr == nil {
						if valErr := ValidateSubtitle(decoded, candidate.Format, target.DurationMinutes); valErr != nil {
							result.err = valErr
						}
					}
				}
				downloads[candidate.URL] = result
			}
			if result.err != nil {
				continue
			}
			candidate.Language = result.language
			digest := sha256.Sum256(result.body)
			if !wanted(candidate.Kind(), planned, distinctLanguage) || seenDigest[digest] {
				continue
			}
			planned[candidate.Kind()] = true
			seenDigest[digest] = true
			staged = append(staged, stagedTrack{
				candidate: candidate,
				body:      result.body,
				dest:      target.Path(candidate.Kind()),
			})
		}
	}

	// Never remove old online subtitles unless we have at least one validated replacement.
	if len(staged) == 0 {
		return 0, nil
	}

	newPaths := make(map[string]bool, len(staged))
	for _, item := range staged {
		if err := writeFile(item.dest, item.body); err != nil {
			return 0, err
		}
		newPaths[item.dest] = true
	}

	for _, old := range online {
		if old.StoragePath != "" && !newPaths[old.StoragePath] {
			_ = os.Remove(old.StoragePath)
		}
		if err := s.db.Subtitle.DeleteOne(old).Exec(ctx); err != nil {
			return 0, fmt.Errorf("delete replaced subtitle record: %w", err)
		}
	}

	for _, item := range staged {
		if err := s.db.Subtitle.Create().SetMovieID(movieID).SetName(filepath.Base(item.dest)).
			SetLanguage(string(item.candidate.Language)).SetFormat(item.candidate.Format).
			SetVersionTag(string(item.candidate.Version)).SetSource(item.candidate.Provider).
			SetSourceURL(item.candidate.URL).SetStoragePath(item.dest).Exec(ctx); err != nil {
			return 0, fmt.Errorf("record upgraded subtitle: %w", err)
		}
	}
	return len(staged), nil
}

// wanted reports whether kind adds a track. With distinctLanguage, the movie
// must also lack any format of the kind's language and cut.
func wanted(kind subtitlemeta.Kind, exported map[subtitlemeta.Kind]bool, distinctLanguage bool) bool {
	if exported[kind] {
		return false
	}
	if distinctLanguage {
		for other := range exported {
			if other.Language == kind.Language && other.Version == kind.Version {
				return false
			}
		}
	}
	return true
}

func trackKind(track *ent.Subtitle) subtitlemeta.Kind {
	return subtitlemeta.Kind{Language: subtitlemeta.Language(track.Language), Version: subtitlemeta.VersionTag(track.VersionTag), Format: subtitlemeta.Format(track.Format)}
}

func fileExists(name string) bool {
	info, err := os.Stat(name)
	return err == nil && !info.IsDir()
}

func writeFile(name string, body []byte) error {
	if err := os.MkdirAll(filepath.Dir(name), 0o755); err != nil {
		return fmt.Errorf("create subtitle directory: %w", err)
	}
	if err := atomicfile.WriteFile(name, body, 0o644); err != nil {
		return fmt.Errorf("write subtitle: %w", err)
	}
	return nil
}
