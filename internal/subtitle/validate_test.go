package subtitle

import (
	"fmt"
	"strings"
	"testing"

	subtitlemeta "github.com/ppxb/miyabi/internal/domain/subtitle"
)

func TestParseSubtitleCatSearchExtractsOriginAndMetrics(t *testing.T) {
	htmlBody := `<table>
<tr><td><a href="subs/1707/ssis-001-zhTW.html">ssis-001-zhTW</a> (translated from Chinese)</td><td>&nbsp;</td><td>56 KB</td><td>10 downloads</td></tr>
<tr><td><a href="subs/256/SSIS-001.html">SSIS-001</a> (translated from English)</td><td><span>👍</span></td><td>135 KB</td><td>80 downloads</td></tr>
</table>`
	entries := parseSubtitleCatSearch([]byte(htmlBody), defaultSubtitleCatOrigin)
	if len(entries) != 2 {
		t.Fatalf("entries = %d, want 2", len(entries))
	}
	if entries[0].OriginLang != "zh" || entries[0].Downloads != 10 {
		t.Fatalf("entry[0] = %+v", entries[0])
	}
	if entries[1].OriginLang != "en" || entries[1].Votes != 1 || entries[1].Downloads != 80 {
		t.Fatalf("entry[1] = %+v", entries[1])
	}
	if subtitleCatEntryPriority(entries[0]) <= subtitleCatEntryPriority(entries[1]) {
		t.Fatalf("original Chinese entry should outrank English double-hop translation")
	}
}

func TestRankWithContextPrefersOriginalAndMatchingDuration(t *testing.T) {
	candidates := []Candidate{
		{
			Provider:          "SubtitleCat",
			Name:              "SONE-012.srt",
			URL:               "https://example.com/en-hop.srt",
			Format:            "srt",
			Language:          subtitlemeta.LangSimplifiedChinese,
			Version:           subtitlemeta.VersionStandard,
			OriginLang:        "en",
			MachineTranslated: true,
		},
		{
			Provider:    "迅雷",
			Name:        "SONE-012.srt",
			URL:         "https://example.com/wrong-dur.srt",
			Format:      "srt",
			Language:    subtitlemeta.LangSimplifiedChinese,
			Version:     subtitlemeta.VersionStandard,
			DurationSec: 25 * 60, // wrong 25m duration for 120m movie
		},
		{
			Provider:   "JavBuzz",
			Name:       "SONE-012.zh-CN.srt",
			URL:        "https://example.com/javbuzz.srt",
			Format:     "srt",
			Language:   subtitlemeta.LangSimplifiedChinese,
			Version:    subtitlemeta.VersionStandard,
			OriginLang: "zh",
		},
		{
			Provider:    "迅雷",
			Name:        "SONE-012-cd2.srt",
			URL:         "https://example.com/cd2.srt",
			Format:      "srt",
			Language:    subtitlemeta.LangSimplifiedChinese,
			Version:     subtitlemeta.VersionStandard,
			DurationSec: 120 * 60,
		},
	}

	ranked := RankWithContext(candidates, "SONE-012", false, 120*60, 1)
	if len(ranked) != 3 {
		t.Fatalf("len(ranked) = %d, want 3 (cd2 should be filtered out for part 1)", len(ranked))
	}
	if ranked[0].Provider != "JavBuzz" {
		t.Fatalf("top ranked = %+v, want JavBuzz", ranked[0])
	}
	if ranked[len(ranked)-1].URL != "https://example.com/wrong-dur.srt" {
		t.Fatalf("wrong duration should rank last: %+v", ranked)
	}

	// SubtitleCat direct / original Chinese / Japanese->Chinese must outrank JavBuzz.
	preferred := RankWithContext([]Candidate{
		{
			Provider:   "JavBuzz",
			Name:       "SONE-012.zh-CN.srt",
			URL:        "https://example.com/javbuzz.srt",
			Format:     "srt",
			Language:   subtitlemeta.LangSimplifiedChinese,
			Version:    subtitlemeta.VersionStandard,
			OriginLang: "zh",
		},
		{
			Provider:   "SubtitleCat",
			Name:       "SONE-012.srt",
			URL:        "https://example.com/subcat-ja.srt",
			Format:     "srt",
			Language:   subtitlemeta.LangSimplifiedChinese,
			Version:    subtitlemeta.VersionStandard,
			OriginLang: "ja",
		},
		{
			Provider:   "SubtitleCat",
			Name:       "SONE-012-zh.srt",
			URL:        "https://example.com/subcat-zh.srt",
			Format:     "srt",
			Language:   subtitlemeta.LangSimplifiedChinese,
			Version:    subtitlemeta.VersionStandard,
			OriginLang: "zh",
		},
	}, "SONE-012", false, 120*60, 0)
	if len(preferred) != 3 || preferred[0].URL != "https://example.com/subcat-zh.srt" || preferred[1].URL != "https://example.com/subcat-ja.srt" || preferred[2].Provider != "JavBuzz" {
		t.Fatalf("expected SubtitleCat(zh) > SubtitleCat(ja) > JavBuzz, got %+v", preferred)
	}
}

func TestValidateSubtitleRejectsStubAndWrongDuration(t *testing.T) {
	stub := "1\n00:00:01,000 --> 00:00:03,000\n广告文字测试\n"
	if err := ValidateSubtitle(stub, "srt", 120); err == nil {
		t.Fatal("expected stub subtitle to be rejected for 120m movie")
	}

	var good strings.Builder
	for i := 1; i <= 30; i++ {
		min := i * 3
		fmt.Fprintf(&good, "%d\n%02d:%02d:01,000 --> %02d:%02d:03,000\n这是一段完整的中文对白内容测试\n\n",
			i, min/60, min%60, min/60, min%60)
	}
	if err := ValidateSubtitle(good.String(), "srt", 120); err != nil {
		t.Fatalf("valid 90m subtitle for 120m movie rejected: %v", err)
	}
	if err := ValidateSubtitle(good.String(), "srt", 30); err == nil {
		t.Fatal("expected 90m subtitle to be rejected for 30m movie")
	}
}

func TestToVTTHandlesSingleDigitSeconds(t *testing.T) {
	raw := "1\n00:00:0,200 --> 00:00:5,400\n你好世界\n"
	body, _, err := Normalize([]byte(raw), "srt")
	if err != nil {
		t.Fatalf("Normalize single-digit second: %v", err)
	}
	vtt := ToVTT(string(body), "srt")
	if !strings.Contains(vtt, "00:00:00.200 --> 00:00:05.400") {
		t.Fatalf("unexpected VTT output:\n%s", vtt)
	}
}

func TestRefreshOnlinePreservesLocalAndReplacesBadOnline(t *testing.T) {
	var goodSRT strings.Builder
	for i := 1; i <= 30; i++ {
		min := i * 3
		fmt.Fprintf(&goodSRT, "%d\n%02d:%02d:01,000 --> %02d:%02d:03,000\n这是一段高质量完整中文字幕对白内容\n\n",
			i, min/60, min%60, min/60, min%60)
	}
	service, db, movieID, target := exportFixture(t, map[string]string{
		"/javbuzz.srt": goodSRT.String(),
	}, Candidate{
		Provider:   "JavBuzz",
		Name:       "ABP-123.zh-CN.srt",
		URL:        "/javbuzz.srt",
		Format:     "srt",
		Language:   subtitlemeta.LangSimplifiedChinese,
		Version:    subtitlemeta.VersionStandard,
		OriginLang: "zh",
	})
	target.DurationMinutes = 120
	ctx := t.Context()

	// Seed one local track (must survive) and one bad stub online track (must be replaced).
	localPath := target.Path(subtitlemeta.Kind{Language: subtitlemeta.LangTraditionalChinese, Version: subtitlemeta.VersionStandard, Format: "ass"})
	if err := writeFile(localPath, []byte(simplifiedASS)); err != nil {
		t.Fatal(err)
	}
	db.Subtitle.Create().SetMovieID(movieID).SetName("ABP-123.zh-TW.ass").
		SetLanguage("zh-TW").SetFormat("ass").SetVersionTag("standard").
		SetSource("local").SetSourceURL("").SetStoragePath(localPath).SaveX(ctx)

	badPath := target.Path(subtitlemeta.Kind{Language: subtitlemeta.LangSimplifiedChinese, Version: subtitlemeta.VersionStandard, Format: "srt"})
	if err := writeFile(badPath, []byte("1\n00:00:01,000 --> 00:00:02,000\n短广告\n")); err != nil {
		t.Fatal(err)
	}
	db.Subtitle.Create().SetMovieID(movieID).SetName("ABP-123.zh-CN.srt").
		SetLanguage("zh-CN").SetFormat("srt").SetVersionTag("standard").
		SetSource("迅雷").SetSourceURL("http://93.184.216.34/old.srt").SetStoragePath(badPath).SaveX(ctx)

	written, err := service.RefreshOnline(ctx, movieID, target, false)
	if err != nil || written != 1 {
		t.Fatalf("RefreshOnline = (%d, %v), want (1, nil)", written, err)
	}
	tracks := db.Subtitle.Query().AllX(ctx)
	if len(tracks) != 2 {
		t.Fatalf("expected 2 tracks (local + upgraded JavBuzz), got %d", len(tracks))
	}
	hasLocal, hasJavBuzz := false, false
	for _, tr := range tracks {
		if tr.Source == "local" {
			hasLocal = true
		}
		if tr.Source == "JavBuzz" {
			hasJavBuzz = true
		}
	}
	if !hasLocal || !hasJavBuzz {
		t.Fatalf("tracks = %+v, want local + JavBuzz", tracks)
	}
}
