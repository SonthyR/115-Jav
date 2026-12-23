package magnet

import (
	"cmp"
	"regexp"
	"slices"
	"strings"

	"github.com/ppxb/miyabi/internal/domain"
)

// PreferenceLevel specifies how much an attribute such as subtitles matters.
type PreferenceLevel string

const (
	PreferencePreferred PreferenceLevel = "preferred" // 优先
	PreferenceRequired  PreferenceLevel = "required"  // 必须
	PreferenceAny       PreferenceLevel = "any"       // 不限
)

// UncensoredFilter specifies tolerance for uncensored / leaked releases.
type UncensoredFilter string

const (
	UncensoredPreferred UncensoredFilter = "preferred" // 优先
	UncensoredRequired  UncensoredFilter = "required"  // 必须
	UncensoredExclude   UncensoredFilter = "exclude"   // 排除
	UncensoredAny       UncensoredFilter = "any"       // 不限
)

// Preferences configures magnet selection.
type Preferences struct {
	Subtitle   PreferenceLevel  `json:"subtitle"`
	HD         PreferenceLevel  `json:"hd"`
	Uncensored UncensoredFilter `json:"uncensored"`
}

// DefaultPreferences prefers subtitles and HD and does not care about censorship.
func DefaultPreferences() Preferences {
	return Preferences{Subtitle: PreferencePreferred, HD: PreferencePreferred, Uncensored: UncensoredAny}
}

// Normalized fills empty fields with the defaults.
func (p Preferences) Normalized() Preferences {
	defaults := DefaultPreferences()
	if p.Subtitle == "" {
		p.Subtitle = defaults.Subtitle
	}
	if p.HD == "" {
		p.HD = defaults.HD
	}
	if p.Uncensored == "" {
		p.Uncensored = defaults.Uncensored
	}
	return p
}

// Validate rejects values outside the enumerations.
func (p Preferences) Validate() error {
	switch p.Subtitle {
	case PreferencePreferred, PreferenceRequired, PreferenceAny:
	default:
		return domain.E(domain.KindInvalid, "字幕偏好无效", nil)
	}
	switch p.HD {
	case PreferencePreferred, PreferenceRequired, PreferenceAny:
	default:
		return domain.E(domain.KindInvalid, "高清偏好无效", nil)
	}
	switch p.Uncensored {
	case UncensoredPreferred, UncensoredRequired, UncensoredExclude, UncensoredAny:
	default:
		return domain.E(domain.KindInvalid, "无码偏好无效", nil)
	}
	return nil
}

// Picker selects the best magnet for a set of preferences.
type Picker struct {
	prefs Preferences
}

func NewPicker(prefs Preferences) *Picker {
	return &Picker{prefs: prefs.Normalized()}
}

// Score tiers keep the attributes strictly ordered: subtitle beats HD beats
// uncensored. An inferred attribute is worth half of a site-verified one.
const (
	scoreSubtitle   = 10000
	scoreHD         = 1000
	scoreUncensored = 100
)

type candidate struct {
	magnet domain.Magnet
	score  int
}

// Pick filters by the required and excluded preferences, scores the rest by
// the preferred ones, and returns the best magnet. The second result is false
// when nothing qualifies. Input magnets must already include aggregated inference tags.
func (p *Picker) Pick(magnets []domain.Magnet) (domain.Magnet, bool) {
	var passed []candidate
	for _, m := range magnets {
		if IsMismatch(m) {
			continue
		}
		verifiedSubtitle := m.HasSubtitle
		inferredSubtitle := !verifiedSubtitle && hasTag(m, domain.MagnetTagSubtitle)
		verifiedHD := m.HD
		inferredHD := !verifiedHD && hasTag(m, domain.MagnetTag4K)
		uncensored := IsUncensored(m)

		if p.prefs.Subtitle == PreferenceRequired && !verifiedSubtitle && !inferredSubtitle {
			continue
		}
		if p.prefs.HD == PreferenceRequired && !verifiedHD && !inferredHD {
			continue
		}
		if p.prefs.Uncensored == UncensoredExclude && uncensored {
			continue
		}
		if p.prefs.Uncensored == UncensoredRequired && !uncensored {
			continue
		}

		score := 0
		if p.prefs.Subtitle == PreferencePreferred {
			score += weighted(scoreSubtitle, verifiedSubtitle, inferredSubtitle)
		}
		if p.prefs.HD == PreferencePreferred {
			score += weighted(scoreHD, verifiedHD, inferredHD)
		}
		if p.prefs.Uncensored == UncensoredPreferred && uncensored {
			score += scoreUncensored / 2
		}
		passed = append(passed, candidate{magnet: m, score: score})
	}
	if len(passed) == 0 {
		return domain.Magnet{}, false
	}

	// Ties: larger, more files, JavDB-listed, then most recently added.
	slices.SortStableFunc(passed, func(a, b candidate) int {
		if a.score != b.score {
			return cmp.Compare(b.score, a.score)
		}
		return compareMagnets(a.magnet, b.magnet)
	})
	return passed[0].magnet, true
}

func weighted(full int, verified, inferred bool) int {
	switch {
	case verified:
		return full
	case inferred:
		return full / 2
	default:
		return 0
	}
}

// compareMagnets orders by size, file count, JavDB presence and newest date.
func compareMagnets(a, b domain.Magnet) int {
	if a.Size != b.Size {
		return cmp.Compare(b.Size, a.Size)
	}
	if a.FilesCount != b.FilesCount {
		return cmp.Compare(b.FilesCount, a.FilesCount)
	}
	aJavDB := slices.Contains(a.Sources, domain.MagnetSourceJavDB)
	bJavDB := slices.Contains(b.Sources, domain.MagnetSourceJavDB)
	if aJavDB != bJavDB {
		if aJavDB {
			return -1
		}
		return 1
	}
	return cmp.Compare(b.CreatedAt, a.CreatedAt)
}

var (
	rePreferHD       = regexp.MustCompile(`(?i)1080p|fhd|高清`)
	rePreferRestored = regexp.MustCompile(`(?i)restored|prob4|chf3|iris\d|apo\d|ai修复|ai修復`)
	rePreferBundle   = regexp.MustCompile(`(?i)合集|打包|預告|预告|sample|promo`)

	// DefaultPriorityOrder is the canonical list of all 5 sortable magnet preference factors.
	DefaultPriorityOrder = []string{"sub", "hd", "ltx", "uncensored", "restored"}

	// rankWeights strictly separate higher-priority factors from lower ones so #1 leads decisively,
	// while still allowing secondary attributes + golden file size to break ties cleanly.
	rankWeights = [5]int{140, 75, 42, 22, 10}
)

// ParsePriorityOrder resolves either a legacy preset name ("ltx", "hd_sub", "uncensored", "restored")
// or a comma-separated custom priority order (e.g. "ltx,sub,hd,uncensored,restored") into a
// normalized 5-element permutation of {"ltx", "sub", "hd", "uncensored", "restored"}.
func ParsePriorityOrder(raw string) []string {
	s := strings.TrimSpace(strings.ToLower(raw))
	switch s {
	case "", "hd_sub":
		return []string{"sub", "hd", "ltx", "uncensored", "restored"}
	case "ltx":
		return []string{"ltx", "sub", "hd", "uncensored", "restored"}
	case "uncensored":
		return []string{"ltx", "uncensored", "sub", "hd", "restored"}
	case "restored":
		return []string{"ltx", "restored", "sub", "hd", "uncensored"}
	}
	valid := map[string]bool{
		"ltx": true, "sub": true, "hd": true, "uncensored": true, "restored": true,
	}
	seen := make(map[string]bool, 5)
	order := make([]string, 0, 5)
	for _, part := range strings.Split(s, ",") {
		key := strings.TrimSpace(part)
		if valid[key] && !seen[key] {
			seen[key] = true
			order = append(order, key)
		}
	}
	for _, fallback := range DefaultPriorityOrder {
		if !seen[fallback] {
			seen[fallback] = true
			order = append(order, fallback)
		}
	}
	return order
}

// NormalizePrefer canonicalizes any preset or custom comma-separated priority order
// while preserving legacy single-token preset names for compatibility.
func NormalizePrefer(raw string) string {
	s := strings.TrimSpace(strings.ToLower(raw))
	switch s {
	case "", "hd_sub":
		return "hd_sub"
	case "ltx", "uncensored", "restored":
		return s
	default:
		return strings.Join(ParsePriorityOrder(s), ",")
	}
}

// ScoreForPrefer ranks magnets using the synced Web / Userscript / Telegram Bot priority order.
// Accepts both legacy presets ("ltx" | "hd_sub" | "uncensored" | "restored") and custom
// comma-separated orders (e.g. "ltx,sub,hd,uncensored,restored").
// Mismatched-code ("串番") magnets always receive a massive penalty so they are never auto-picked.
func ScoreForPrefer(m domain.Magnet, expectedCode, prefer string) int {
	if IsMismatch(m) || IsCodeMismatch(m.Name, expectedCode) {
		return -1000
	}
	inf := Infer(m.Name)
	text := strings.ToLower(m.Name + " " + strings.Join(m.Tags, " "))
	hasOfficialSub := m.HasSubtitle
	hasSub := hasOfficialSub || hasTag(m, domain.MagnetTagSubtitle) || inf.HasSubtitle
	is4K := hasTag(m, domain.MagnetTag4K) || inf.Has4K
	isHD := is4K || m.HD || hasTag(m, domain.MagnetTagHD) || rePreferHD.MatchString(text)
	isLTX := IsLTXMagnet(m) || inf.HasLTX
	isUncensored := isLTX || IsUncensored(m) || inf.HasUncensored || inf.HasCracked
	isRestored := rePreferRestored.MatchString(text)

	order := ParsePriorityOrder(prefer)
	score := 0
	for idx, key := range order {
		if idx >= len(rankWeights) {
			break
		}
		w := rankWeights[idx]
		switch key {
		case "ltx":
			if isLTX {
				score += w
			}
		case "sub":
			if hasOfficialSub {
				score += w
			} else if hasSub {
				score += w * 85 / 100
			}
		case "hd":
			if is4K {
				score += w
			} else if isHD {
				score += w * 80 / 100
			}
		case "uncensored":
			if isUncensored {
				score += w
			}
		case "restored":
			if !isLTX && isRestored {
				score += w
			}
		}
	}

	gb := float64(m.Size) / (1024 * 1024 * 1024)
	switch {
	case gb >= 3 && gb <= 14:
		score += 30
	case gb > 14 && gb <= 22:
		score += 15
	case gb >= 2 && gb < 3:
		score += 10
	case gb >= 1 && gb < 2:
		score -= 15
	case gb > 0 && gb < 1:
		score -= 65
	case gb > 22 && gb <= 30:
		score -= 15
	case gb > 30:
		score -= 45
	}

	n := m.FilesCount
	if n <= 0 {
		n = 1
	}
	switch {
	case n <= 3:
		score += 15
	case n <= 6:
		score += 5
	case n <= 10:
		score -= 15
	case n <= 20:
		score -= 40
	default:
		score -= 75
	}

	if rePreferBundle.MatchString(text) {
		score -= 50
	}
	return score
}

// PickForPrefer selects the highest-scoring non-mismatched magnet for the given synced preference.
func PickForPrefer(magnets []domain.Magnet, expectedCode, prefer string) (domain.Magnet, bool) {
	var valid []domain.Magnet
	for _, m := range magnets {
		if IsMismatch(m) || IsCodeMismatch(m.Name, expectedCode) {
			continue
		}
		valid = append(valid, m)
	}
	if len(valid) == 0 {
		return domain.Magnet{}, false
	}
	slices.SortStableFunc(valid, func(a, b domain.Magnet) int {
		sa := ScoreForPrefer(a, expectedCode, prefer)
		sb := ScoreForPrefer(b, expectedCode, prefer)
		if sa != sb {
			return cmp.Compare(sb, sa)
		}
		return compareMagnets(a, b)
	})
	return valid[0], true
}
