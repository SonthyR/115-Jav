package subtitle

import (
	"bytes"
	"cmp"
	"context"
	"fmt"
	"net/url"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/go-resty/resty/v2"
	subtitlemeta "github.com/ppxb/miyabi/internal/domain/subtitle"
	"github.com/ppxb/miyabi/internal/netx"
	"golang.org/x/net/html"
)

const defaultSubtitleCatOrigin = "https://www.subtitlecat.com"

var (
	translatedFromPattern = regexp.MustCompile(`(?i)translated\s+from\s+([a-z][a-z\s()-]*?)\s*(?:\)|$)`)
	downloadsPattern      = regexp.MustCompile(`(?i)(\d[\d,]*)\s*downloads?`)
)

type SubtitleCatProvider struct {
	origin string
	client *resty.Client
}

func NewSubtitleCatProvider(proxyManager *netx.ProxyManager) *SubtitleCatProvider {
	opts := netx.RestyOptions{Timeout: 15 * time.Second}
	client := netx.NewRestyClient(proxyManager, opts)
	return &SubtitleCatProvider{origin: defaultSubtitleCatOrigin, client: client}
}

type catSearchEntry struct {
	Name       string
	DetailURL  string
	OriginLang string // zh, ja, en, ko, etc.
	Votes      int    // +1 thumbs up, -1 thumbs down
	Downloads  int
}

func (p *SubtitleCatProvider) Search(ctx context.Context, code string) ([]Candidate, error) {
	clean := strings.TrimSpace(code)
	if clean == "" {
		return nil, nil
	}

	searchURL := fmt.Sprintf("%s/index.php?search=%s", p.origin, url.QueryEscape(clean))
	resp, err := p.client.R().SetContext(ctx).Get(searchURL)
	if err != nil {
		return nil, fmt.Errorf("subtitlecat search request: %w", err)
	}
	if resp.StatusCode() != 200 {
		return nil, fmt.Errorf("subtitlecat search status %d", resp.StatusCode())
	}

	entries := parseSubtitleCatSearch(resp.Body(), p.origin)
	if len(entries) == 0 {
		return nil, nil
	}

	// Keep exact code matches before capping to top 5 detail fetches so wrong
	// releases (e.g. ABP-123 when searching ABP-1) never crowd out real matches.
	matched := make([]catSearchEntry, 0, len(entries))
	for _, entry := range entries {
		if identifies(entry.Name, clean) {
			matched = append(matched, entry)
		}
	}
	if len(matched) > 0 {
		entries = matched
	}

	slices.SortStableFunc(entries, func(a, b catSearchEntry) int {
		if diff := cmp.Compare(subtitleCatEntryPriority(b), subtitleCatEntryPriority(a)); diff != 0 {
			return diff
		}
		return cmp.Compare(b.Downloads, a.Downloads)
	})
	if len(entries) > 5 {
		entries = entries[:5]
	}

	var candidates []Candidate
	for _, entry := range entries {
		select {
		case <-ctx.Done():
			return candidates, ctx.Err()
		default:
		}

		detailResp, err := p.client.R().SetContext(ctx).Get(entry.DetailURL)
		if err != nil || detailResp.StatusCode() != 200 {
			continue
		}

		items := parseSubtitleCatDetail(detailResp.Body(), entry, p.origin)
		candidates = append(candidates, items...)
	}

	return candidates, nil
}

func subtitleCatEntryPriority(e catSearchEntry) int {
	score := e.Votes * 25
	switch e.OriginLang {
	case "zh":
		score += 100
	case "ja":
		score += 40
	case "":
		score += 20
	default:
		score -= 20
	}
	if e.Downloads >= 50 {
		score += 15
	} else if e.Downloads >= 10 {
		score += 8
	}
	return score
}

func parseSubtitleCatSearch(body []byte, origin string) []catSearchEntry {
	doc, err := html.Parse(bytes.NewReader(body))
	if err != nil {
		return nil
	}

	var entries []catSearchEntry
	seen := make(map[string]bool)

	var walkRows func(*html.Node)
	walkRows = func(n *html.Node) {
		if n.Type == html.ElementNode && n.Data == "tr" {
			if entry, ok := parseSubtitleCatRow(n, origin); ok && !seen[entry.DetailURL] {
				seen[entry.DetailURL] = true
				entries = append(entries, entry)
			}
			return
		}
		for c := n.FirstChild; c != nil; c = c.NextSibling {
			walkRows(c)
		}
	}
	walkRows(doc)

	// Fallback for simplified/test HTML without <tr> rows.
	if len(entries) == 0 {
		var walkLinks func(*html.Node)
		walkLinks = func(n *html.Node) {
			if n.Type == html.ElementNode && n.Data == "a" {
				href := getAttr(n, "href")
				if strings.Contains(href, "subs/") {
					name := extractText(n)
					if name != "" {
						fullURL := resolveOriginURL(origin, href)
						if !seen[fullURL] {
							seen[fullURL] = true
							entries = append(entries, catSearchEntry{Name: name, DetailURL: fullURL})
						}
					}
				}
			}
			for c := n.FirstChild; c != nil; c = c.NextSibling {
				walkLinks(c)
			}
		}
		walkLinks(doc)
	}
	return entries
}

func parseSubtitleCatRow(tr *html.Node, origin string) (catSearchEntry, bool) {
	var entry catSearchEntry
	var findLink func(*html.Node)
	findLink = func(n *html.Node) {
		if entry.DetailURL != "" {
			return
		}
		if n.Type == html.ElementNode && n.Data == "a" {
			href := getAttr(n, "href")
			if strings.Contains(href, "subs/") {
				if name := extractText(n); name != "" {
					entry.Name = name
					entry.DetailURL = resolveOriginURL(origin, href)
					return
				}
			}
		}
		for c := n.FirstChild; c != nil; c = c.NextSibling {
			findLink(c)
		}
	}
	findLink(tr)
	if entry.DetailURL == "" {
		return catSearchEntry{}, false
	}

	rowText := extractText(tr)
	if m := translatedFromPattern.FindStringSubmatch(rowText); len(m) == 2 {
		entry.OriginLang = normalizeOriginLang(m[1])
	}
	if strings.Contains(rowText, "👍") {
		entry.Votes = 1
	} else if strings.Contains(rowText, "👎") {
		entry.Votes = -1
	}
	if m := downloadsPattern.FindStringSubmatch(rowText); len(m) == 2 {
		if n, err := strconv.Atoi(strings.ReplaceAll(m[1], ",", "")); err == nil {
			entry.Downloads = n
		}
	}
	return entry, true
}

func normalizeOriginLang(raw string) string {
	lower := strings.ToLower(strings.TrimSpace(raw))
	switch {
	case strings.Contains(lower, "chinese"):
		return "zh"
	case strings.Contains(lower, "japanese"):
		return "ja"
	case strings.Contains(lower, "english"):
		return "en"
	case strings.Contains(lower, "korean"):
		return "ko"
	case lower == "":
		return ""
	default:
		return lower
	}
}

func resolveOriginURL(origin, href string) string {
	if strings.HasPrefix(href, "http") {
		return href
	}
	return strings.TrimRight(origin, "/") + "/" + strings.TrimPrefix(href, "/")
}

func parseSubtitleCatDetail(body []byte, entry catSearchEntry, origin string) []Candidate {
	doc, err := html.Parse(bytes.NewReader(body))
	if err != nil {
		return nil
	}

	var candidates []Candidate
	var walk func(*html.Node)
	walk = func(n *html.Node) {
		if n.Type == html.ElementNode && hasClass(n, "sub-single") {
			var flagAlt string
			var downloadURL string

			var innerWalk func(*html.Node)
			innerWalk = func(in *html.Node) {
				if in.Type == html.ElementNode {
					if in.Data == "img" && hasClass(in, "flag") {
						flagAlt = getAttr(in, "alt")
					}
					if in.Data == "a" && hasClass(in, "green-link") {
						href := getAttr(in, "href")
						if strings.HasSuffix(strings.ToLower(href), ".srt") {
							downloadURL = resolveOriginURL(origin, href)
						}
					}
				}
				for c := in.FirstChild; c != nil; c = c.NextSibling {
					innerWalk(c)
				}
			}
			innerWalk(n)

			if downloadURL != "" {
				lang := subtitlemeta.LangUnknown
				switch strings.ToLower(flagAlt) {
				case "zh-cn":
					lang = subtitlemeta.LangSimplifiedChinese
				case "zh-tw":
					lang = subtitlemeta.LangTraditionalChinese
				}

				if lang != subtitlemeta.LangUnknown {
					candidates = append(candidates, Candidate{
						Provider:          "SubtitleCat",
						Name:              entry.Name,
						URL:               downloadURL,
						Format:            "srt",
						Language:          lang,
						Version:           subtitlemeta.DetectVersion(entry.Name),
						OriginLang:        entry.OriginLang,
						Votes:             entry.Votes,
						Downloads:         entry.Downloads,
						MachineTranslated: entry.OriginLang != "" && entry.OriginLang != "zh",
					})
				}
			}
		}

		for c := n.FirstChild; c != nil; c = c.NextSibling {
			walk(c)
		}
	}
	walk(doc)
	return candidates
}

func getAttr(n *html.Node, key string) string {
	for _, attr := range n.Attr {
		if attr.Key == key {
			return attr.Val
		}
	}
	return ""
}

func hasClass(n *html.Node, targetClass string) bool {
	classAttr := getAttr(n, "class")
	for _, c := range strings.Fields(classAttr) {
		if c == targetClass {
			return true
		}
	}
	return false
}

func extractText(n *html.Node) string {
	var sb strings.Builder
	var walk func(*html.Node)
	walk = func(node *html.Node) {
		if node.Type == html.TextNode {
			sb.WriteString(node.Data)
		}
		for c := node.FirstChild; c != nil; c = c.NextSibling {
			walk(c)
		}
	}
	walk(n)
	return strings.TrimSpace(sb.String())
}
