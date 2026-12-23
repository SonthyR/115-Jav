package subtitle

import (
	"cmp"
	"regexp"
	"slices"
	"strconv"

	"github.com/ppxb/miyabi/internal/codeid"
	subtitlemeta "github.com/ppxb/miyabi/internal/domain/subtitle"
)

var subtitlePartPattern = regexp.MustCompile(`(?i)(?:[-_\s.]|^)(?:cd|disc|part|pt)\s*0*([1-9])(?:\D|$)`)

// Candidate is a subtitle offered by an online provider.
type Candidate struct {
	Provider string
	Name     string
	URL      string
	Format   string
	// Language is subtitlemeta.LangUnknown when the provider gave no hint; it is then
	// detected from the downloaded text.
	Language          subtitlemeta.Language
	Version           subtitlemeta.VersionTag
	DurationSec       int
	OriginLang        string
	Votes             int
	Downloads         int
	MachineTranslated bool
	Score             int
}

func (c Candidate) Kind() subtitlemeta.Kind {
	return subtitlemeta.Kind{Language: c.Language, Version: c.Version, Format: c.Format}
}

// DisplayProvider returns a user-friendly provider label carrying translation/duration hints.
func (c Candidate) DisplayProvider() string {
	switch c.Provider {
	case "SubtitleCat":
		switch {
		case c.OriginLang == "zh":
			return "SubtitleCat · 原传中字"
		case c.OriginLang == "ja":
			return "SubtitleCat · 日译中"
		case c.MachineTranslated:
			return "SubtitleCat · 机翻"
		}
	case "迅雷":
		if c.MachineTranslated {
			return "迅雷 · 机翻"
		}
		if c.DurationSec >= 60 {
			return "迅雷 · " + strconv.Itoa(c.DurationSec/60) + "m"
		}
	case "JavBuzz":
		return "JavBuzz · AI精校"
	}
	return c.Provider
}

// DetectPart extracts a 1-based CD/Part index from a filename (0 if none).
func DetectPart(name string) int {
	if m := subtitlePartPattern.FindStringSubmatch(name); len(m) == 2 {
		if n, err := strconv.Atoi(m[1]); err == nil && n > 0 {
			return n
		}
	}
	return 0
}

// Rank keeps candidates that name the movie's catalogue number and orders
// them by relevance.
func Rank(candidates []Candidate, code string, uncensored bool) []Candidate {
	return RankWithContext(candidates, code, uncensored, 0, 0)
}

// RankWithContext ranks candidates using optional movie runtime (in seconds)
// and disc/part index so duration-matched, original-Chinese tracks win over
// multi-hop machine translations or mismatched cuts.
func RankWithContext(candidates []Candidate, code string, uncensored bool, targetDurationSec, videoPart int) []Candidate {
	ranked := make([]Candidate, 0, len(candidates))
	for _, candidate := range candidates {
		if !identifies(candidate.Name, code) || candidate.Format == "" {
			continue
		}
		// Uncensored cuts are retimed; their subtitles drift on censored releases.
		leaked := candidate.Version == subtitlemeta.VersionUncensored || candidate.Version == subtitlemeta.VersionLeaked
		if leaked && !uncensored {
			continue
		}
		subPart := DetectPart(candidate.Name)
		if videoPart > 0 && subPart > 0 && subPart != videoPart {
			continue
		}
		candidate.Score = scoreCandidate(candidate, uncensored, targetDurationSec, videoPart, subPart)
		ranked = append(ranked, candidate)
	}
	slices.SortStableFunc(ranked, func(a, b Candidate) int { return cmp.Compare(b.Score, a.Score) })
	return ranked
}

func identifies(name, code string) bool {
	parsed, ok := codeid.Parse(name)
	return ok && codeid.IsEquivalent(parsed, code)
}

func scoreCandidate(candidate Candidate, uncensored bool, targetDurationSec, videoPart, subPart int) int {
	score := 0
	switch candidate.Language {
	case subtitlemeta.LangSimplifiedChinese:
		score += 150
	case subtitlemeta.LangTraditionalChinese:
		score += 120
	default:
		score += 100
	}
	// SRT renders on every Emby client; ASS keeps styling but may be burned in by the server.
	switch candidate.Format {
	case "srt":
		score += 30
	case "ass", "ssa":
		score += 20
	default:
		score += 10
	}
	switch {
	case uncensored && (candidate.Version == subtitlemeta.VersionUncensored || candidate.Version == subtitlemeta.VersionLeaked):
		score += 150
	case candidate.Version == subtitlemeta.VersionStandard:
		score += 60
	}

	// Source & translation quality: prefer SubtitleCat first (original Chinese / Japanese->Chinese / direct),
	// while still falling back to JavBuzz if SubtitleCat only has third-language double-hop machine translations.
	switch candidate.Provider {
	case "SubtitleCat":
		switch candidate.OriginLang {
		case "zh":
			score += 85
		case "ja":
			score += 65
		case "":
			score += 55
		default:
			score -= 45
		}
	case "JavBuzz":
		score += 45
	default:
		if candidate.MachineTranslated {
			score -= 45
		}
	}

	if candidate.Votes > 0 {
		score += 15
	} else if candidate.Votes < 0 {
		score -= 35
	}
	if candidate.Downloads >= 50 {
		score += 12
	} else if candidate.Downloads >= 10 {
		score += 6
	}

	// Duration alignment when the provider reports subtitle runtime.
	if candidate.DurationSec > 0 && targetDurationSec > 0 {
		diff := candidate.DurationSec - targetDurationSec
		if diff < 0 {
			diff = -diff
		}
		switch {
		case targetDurationSec >= 1800 && candidate.DurationSec < 300:
			score -= 100
		case diff <= 300:
			score += 35
		case diff <= 720:
			score += 12
		case diff > 1500:
			score -= 90
		}
	}

	if videoPart > 0 && subPart == videoPart {
		score += 50
	}
	return score
}
