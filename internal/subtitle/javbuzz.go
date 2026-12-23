package subtitle

import (
	"context"
	"encoding/json"
	"fmt"
	"net/url"
	"strings"
	"time"

	"github.com/go-resty/resty/v2"
	"github.com/ppxb/miyabi/internal/codeid"
	subtitlemeta "github.com/ppxb/miyabi/internal/domain/subtitle"
	"github.com/ppxb/miyabi/internal/netx"
)

var defaultJavBuzzOrigins = []string{
	"https://javbuzz.com",
	"https://jav50.com",
}

// JavBuzzProvider queries the public Stremio JAV AI subtitle index (65,000+ codes).
type JavBuzzProvider struct {
	origins []string
	client  *resty.Client
}

func NewJavBuzzProvider(proxyManager *netx.ProxyManager) *JavBuzzProvider {
	client := netx.NewRestyClient(proxyManager, netx.RestyOptions{Timeout: 10 * time.Second})
	return &JavBuzzProvider{
		origins: defaultJavBuzzOrigins,
		client:  client,
	}
}

type javbuzzResponse struct {
	Subtitles []struct {
		ID   string `json:"id"`
		URL  string `json:"url"`
		Lang string `json:"lang"`
	} `json:"subtitles"`
}

func (p *JavBuzzProvider) Search(ctx context.Context, code string) ([]Candidate, error) {
	norm := codeid.Normalize(strings.TrimSpace(code))
	if norm == "" {
		return nil, nil
	}

	var lastErr error
	for _, origin := range p.origins {
		endpoint := fmt.Sprintf("%s/stremio/subtitles/movie/%s.json", strings.TrimRight(origin, "/"), url.PathEscape(norm))
		resp, err := p.client.R().SetContext(ctx).Get(endpoint)
		if err != nil {
			lastErr = err
			continue
		}
		if resp.StatusCode() == 404 {
			return nil, nil
		}
		if resp.StatusCode() != 200 {
			lastErr = fmt.Errorf("javbuzz status %d", resp.StatusCode())
			continue
		}

		var parsed javbuzzResponse
		if err := json.Unmarshal(resp.Body(), &parsed); err != nil {
			lastErr = fmt.Errorf("decode javbuzz json: %w", err)
			continue
		}

		candidates := make([]Candidate, 0, 2)
		for _, item := range parsed.Subtitles {
			if item.URL == "" {
				continue
			}
			lang, label := javbuzzLanguage(item.ID, item.Lang)
			if lang == subtitlemeta.LangUnknown {
				continue
			}
			format := "srt"
			if strings.Contains(strings.ToLower(item.URL), ".vtt") {
				format = "vtt"
			}
			candidates = append(candidates, Candidate{
				Provider:   "JavBuzz",
				Name:       fmt.Sprintf("%s.%s.%s", norm, label, format),
				URL:        item.URL,
				Format:     format,
				Language:   lang,
				Version:    subtitlemeta.VersionStandard,
				OriginLang: "zh",
			})
		}
		return candidates, nil
	}
	return nil, lastErr
}

func javbuzzLanguage(id, lang string) (subtitlemeta.Language, string) {
	lowerID := strings.ToLower(id)
	lowerLang := strings.ToLower(lang)
	switch {
	case strings.Contains(lowerID, "zh-hant") || strings.Contains(lowerID, "zh-tw") || lowerLang == "zht":
		return subtitlemeta.LangTraditionalChinese, "zh-TW"
	case strings.Contains(lowerID, "zh-hans") || strings.Contains(lowerID, "zh-cn") || lowerLang == "chi" || lowerLang == "zho":
		return subtitlemeta.LangSimplifiedChinese, "zh-CN"
	default:
		return subtitlemeta.LangUnknown, ""
	}
}
