package subtitle

import (
	"errors"
	"fmt"
	"regexp"
	"strconv"
	"strings"
	"unicode"
)

var (
	srtEndStamp = regexp.MustCompile(`(?m)-->\s*(?:(\d{1,2}):)?(\d{1,2}):(\d{1,2})[,.](\d{1,3})`)
	assEndStamp = regexp.MustCompile(`(?im)^\s*dialogue\s*:[^,]*,[^,]*,\s*(\d+):(\d{2}):(\d{2})[.:](\d{1,3})`)
)

// Stats summarizes the timing span and Chinese text density of a downloaded subtitle.
type Stats struct {
	CueCount     int
	MaxEndSec    int
	ChineseChars int
}

// InspectSubtitle extracts cue count, final cue end timestamp, and Chinese
// character count from normalized SRT/VTT/ASS subtitle text.
func InspectSubtitle(text, format string) Stats {
	var stats Stats
	lower := strings.ToLower(format)
	if lower == "ass" || lower == "ssa" {
		matches := assEndStamp.FindAllStringSubmatch(text, -1)
		stats.CueCount = len(matches)
		for _, m := range matches {
			sec := hmsToSec(m[1], m[2], m[3])
			if sec > stats.MaxEndSec {
				stats.MaxEndSec = sec
			}
		}
	} else {
		matches := srtEndStamp.FindAllStringSubmatch(text, -1)
		stats.CueCount = len(matches)
		for _, m := range matches {
			sec := hmsToSec(m[1], m[2], m[3])
			if sec > stats.MaxEndSec {
				stats.MaxEndSec = sec
			}
		}
	}
	for _, r := range text {
		if unicode.Is(unicode.Han, r) {
			stats.ChineseChars++
		}
	}
	return stats
}

// ValidateSubtitle rejects obviously broken, stub, or wrong-runtime subtitles
// when the movie's runtime is known (>= 20 min).
func ValidateSubtitle(text, format string, targetDurationMinutes int) error {
	if targetDurationMinutes < 20 {
		return nil
	}
	stats := InspectSubtitle(text, format)
	if stats.CueCount < 15 {
		return fmt.Errorf("subtitle too short (%d cues)", stats.CueCount)
	}
	if stats.ChineseChars < 20 {
		return errors.New("subtitle lacks sufficient Chinese text")
	}
	targetSec := targetDurationMinutes * 60
	if stats.MaxEndSec < 300 || stats.MaxEndSec < targetSec/4 {
		return fmt.Errorf("subtitle runtime too short (%dm vs movie %dm)", stats.MaxEndSec/60, targetDurationMinutes)
	}
	if stats.MaxEndSec > targetSec+2100 {
		return fmt.Errorf("subtitle runtime exceeds movie (%dm vs movie %dm)", stats.MaxEndSec/60, targetDurationMinutes)
	}
	return nil
}

func hmsToSec(hStr, mStr, sStr string) int {
	h, _ := strconv.Atoi(hStr)
	m, _ := strconv.Atoi(mStr)
	s, _ := strconv.Atoi(sStr)
	return h*3600 + m*60 + s
}
