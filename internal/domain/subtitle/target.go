package subtitle

import (
	"path/filepath"
	"strings"
)

// Target locates the exported .strm file a movie's subtitles accompany.
type Target struct {
	Dir  string
	Stem string
	Code string
	// Uncensored selects subtitles timed for uncensored cuts.
	Uncensored bool
	// HardSubtitled videos already show Chinese subtitles; no online search is made.
	HardSubtitled bool
	// DurationMinutes is the movie's known runtime in minutes (0 if unknown),
	// used to rank duration-matched subtitles and reject mismatched stubs.
	DurationMinutes int
	// Part is the 1-based disc/CD index for split releases (0 for single-file movies).
	Part int
}

// Path names a subtitle so Emby attaches it to the .strm and reads its
// language: <stem>[.<version>].<language>.<format>.
func (target Target) Path(kind Kind) string {
	parts := []string{target.Stem}
	if kind.Version != VersionStandard && kind.Version != "" {
		parts = append(parts, string(kind.Version))
	}
	parts = append(parts, string(kind.Language), kind.Format)
	return filepath.Join(target.Dir, strings.Join(parts, "."))
}

// Kind groups interchangeable subtitles. Emby lists one track per kind, so a
// movie keeps at most one subtitle of each.
type Kind struct {
	Language Language
	Version  VersionTag
	Format   string
}
