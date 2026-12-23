package providers

import (
	"context"
	"fmt"
	"net/url"
	"regexp"
	"strings"

	"github.com/ppxb/miyabi/internal/codeid"
	"github.com/ppxb/miyabi/internal/domain"
	"github.com/ppxb/miyabi/internal/metadata"
	"github.com/ppxb/miyabi/internal/netx"
	"golang.org/x/net/html"
)

const javbusBaseURL = "https://www.javbus.com"

type javbusPageFetcher interface {
	Available() bool
	MoviePage(ctx context.Context, code string) (string, error)
}

// JavBus fetches fallback movie metadata and artwork from JavBus detail pages,
// reusing the existing TLS-fingerprinted JavBus client.
type JavBus struct {
	client
	bus javbusPageFetcher
}

func NewJavBus(bus javbusPageFetcher, proxy *netx.ProxyManager) *JavBus {
	return &JavBus{
		client: newClient(proxy, javbusBaseURL+"/", "dv=1; existmag=all", "javbus.com", "dmm.co.jp", "mgstage.com"),
		bus:    bus,
	}
}

func (*JavBus) ID() string { return "javbus" }

var (
	javbusCodeFormat = regexp.MustCompile(`^[A-Z0-9][A-Z0-9_-]{2,}$`)
	javbusUC         = regexp.MustCompile(`var\s+uc\s*=\s*([01])\s*;`)
	javbusGID        = regexp.MustCompile(`var\s+gid\s*=\s*(\d+)\s*;`)
)

func (*JavBus) Supports(code string) bool {
	norm := codeid.Normalize(strings.TrimSpace(code))
	if norm == "" || strings.HasPrefix(norm, "FC2-") || strings.HasPrefix(norm, "FC2") {
		return false
	}
	return javbusCodeFormat.MatchString(norm)
}

func (s *JavBus) Fetch(ctx context.Context, ref domain.MovieRef) (domain.MovieMetadata, error) {
	if s.bus == nil {
		return domain.MovieMetadata{}, metadata.ErrNotFound
	}
	code := codeid.Normalize(strings.TrimSpace(ref.Code))
	if !s.Supports(code) {
		return domain.MovieMetadata{}, metadata.ErrNotFound
	}
	body, err := s.bus.MoviePage(ctx, code)
	if err != nil {
		return domain.MovieMetadata{}, err
	}
	if body == "" {
		return domain.MovieMetadata{}, metadata.ErrNotFound
	}
	return parseJavBus(body, javbusBaseURL, code)
}

func parseJavBus(body, base, requestedCode string) (domain.MovieMetadata, error) {
	doc, err := html.Parse(strings.NewReader(body))
	if err != nil {
		return domain.MovieMetadata{}, fmt.Errorf("parse JavBus HTML: %w", err)
	}

	info := first(doc, func(n *html.Node) bool { return n.Data == "div" && hasClass(n, "info") })
	if info == nil {
		return domain.MovieMetadata{}, metadata.ErrNotFound
	}

	var (
		foundCode string
		release   string
		duration  int
		director  *domain.Director
		maker     *domain.Maker
		series    *domain.Series
		tags      []domain.Tag
	)
	seenTags := make(map[string]bool)

	for _, p := range nodes(info, func(n *html.Node) bool { return n.Data == "p" }) {
		headerNode := first(p, func(n *html.Node) bool { return n.Data == "span" && hasClass(n, "header") })
		header := strings.TrimSpace(text(headerNode))
		full := strings.TrimSpace(text(p))
		value := strings.TrimSpace(strings.TrimPrefix(full, header))
		value = strings.TrimSpace(strings.TrimLeft(value, ":："))

		switch {
		case strings.Contains(header, "識別碼") || strings.Contains(header, "识别码") || strings.HasPrefix(header, "ID"):
			foundCode = codeid.Normalize(value)
		case strings.Contains(header, "發行日期") || strings.Contains(header, "发行日期") || strings.Contains(header, "Release"):
			release = releaseDate(value)
		case strings.Contains(header, "長度") || strings.Contains(header, "长度") || strings.Contains(header, "Length"):
			duration = integer(value)
		case strings.Contains(header, "導演") || strings.Contains(header, "导演") || strings.Contains(header, "Director"):
			if a := tag(p, "a"); a != nil {
				if name := strings.TrimSpace(text(a)); name != "" {
					director = &domain.Director{Provider: "javbus", ID: lastPathSegment(attr(a, "href")), Name: name}
				}
			}
		case strings.Contains(header, "製作商") || strings.Contains(header, "制作商") || strings.Contains(header, "Studio"):
			if a := tag(p, "a"); a != nil {
				if name := strings.TrimSpace(text(a)); name != "" {
					maker = &domain.Maker{Provider: "javbus", ID: lastPathSegment(attr(a, "href")), Name: name}
				}
			}
		case strings.Contains(header, "系列") || strings.Contains(header, "Series"):
			if a := tag(p, "a"); a != nil {
				if name := strings.TrimSpace(text(a)); name != "" {
					series = &domain.Series{Provider: "javbus", ID: lastPathSegment(attr(a, "href")), Name: name}
				}
			}
		}

		for _, span := range nodes(p, func(n *html.Node) bool { return n.Data == "span" && hasClass(n, "genre") }) {
			a := tag(span, "a")
			if a == nil {
				continue
			}
			href := attr(a, "href")
			if !strings.Contains(href, "/genre/") {
				continue
			}
			name := strings.TrimSpace(text(a))
			id := lastPathSegment(href)
			if name != "" && !seenTags[name] {
				seenTags[name] = true
				tags = append(tags, domain.Tag{Provider: "javbus", ID: id, Name: name})
			}
		}
	}

	if foundCode == "" {
		return domain.MovieMetadata{}, metadata.ErrNotFound
	}
	if requestedCode != "" && !codeid.IsFormatEquivalent(foundCode, requestedCode) {
		return domain.MovieMetadata{}, fmt.Errorf("JavBus 页面番号 %s 与请求 %s 不一致", foundCode, requestedCode)
	}

	rawTitle := strings.TrimSpace(text(tag(doc, "h3")))
	title := stripCodePrefix(rawTitle, foundCode)
	if title == "" {
		title = foundCode
	}

	zone := domain.ZoneCensored
	if m := javbusUC.FindStringSubmatch(body); len(m) == 2 && m[1] == "1" {
		zone = domain.ZoneUncensored
	}
	sourceID := foundCode
	if m := javbusGID.FindStringSubmatch(body); len(m) == 2 && m[1] != "" {
		sourceID = m[1]
	}

	var actors []domain.Actor
	seenActors := make(map[string]bool)
	if waterfall := first(doc, func(n *html.Node) bool { return attr(n, "id") == "avatar-waterfall" }); waterfall != nil {
		for _, a := range nodes(waterfall, func(n *html.Node) bool { return n.Data == "a" && hasClass(n, "avatar-box") }) {
			name := strings.TrimSpace(text(tag(a, "span")))
			if name == "" {
				name = strings.TrimSpace(attr(tag(a, "img"), "title"))
			}
			id := lastPathSegment(attr(a, "href"))
			if name == "" || seenActors[name] {
				continue
			}
			seenActors[name] = true
			avatar := ""
			if src := strings.TrimSpace(attr(tag(a, "img"), "src")); src != "" && !strings.Contains(src, "nowprinting") {
				avatar = absolute(base, src)
			}
			actors = append(actors, domain.Actor{Provider: "javbus", ID: id, Name: name, Avatar: avatar})
		}
	}
	if len(actors) == 0 {
		for _, a := range nodes(info, func(n *html.Node) bool {
			return n.Data == "a" && strings.Contains(attr(n, "href"), "/star/")
		}) {
			name := strings.TrimSpace(text(a))
			id := lastPathSegment(attr(a, "href"))
			if name == "" || seenActors[name] {
				continue
			}
			seenActors[name] = true
			actors = append(actors, domain.Actor{Provider: "javbus", ID: id, Name: name})
		}
	}

	cover := ""
	if a := first(doc, func(n *html.Node) bool { return n.Data == "a" && hasClass(n, "bigImage") }); a != nil {
		cover = absolute(base, strings.TrimSpace(attr(a, "href")))
		if cover == "" {
			cover = absolute(base, strings.TrimSpace(attr(tag(a, "img"), "src")))
		}
	}

	detail := domain.MovieDetail{
		Movie: domain.Movie{
			Code:        foundCode,
			Title:       title,
			OriginTitle: title,
			Cover:       cover,
			Thumbnail:   cover,
			ReleaseDate: release,
			Duration:    duration,
			Sources:     []domain.SourceID{{Provider: "javbus", ID: sourceID}},
			Actors:      actors,
			Director:    director,
			Maker:       maker,
			Series:      series,
			Tags:        tags,
		},
		Zone: zone,
	}

	result := domain.MovieMetadata{Detail: detail}
	if cover != "" {
		cand := domain.ImageCandidate{
			Provider: "javbus",
			URL:      cover,
			Role:     "cover",
		}
		if zone == domain.ZoneUncensored {
			cand.Layout = domain.CoverSingle
		}
		result.Images = append(result.Images, cand)
	}

	if samples := first(doc, func(n *html.Node) bool { return attr(n, "id") == "sample-waterfall" }); samples != nil {
		seenPreview := make(map[string]bool)
		for _, a := range nodes(samples, func(n *html.Node) bool { return n.Data == "a" && hasClass(n, "sample-box") }) {
			orig := absolute(base, strings.TrimSpace(attr(a, "href")))
			thumb := absolute(base, strings.TrimSpace(attr(tag(a, "img"), "src")))
			if orig == "" {
				orig = thumb
			}
			if thumb == "" {
				thumb = orig
			}
			if orig == "" || seenPreview[orig] {
				continue
			}
			seenPreview[orig] = true
			result.Detail.PreviewImages = append(result.Detail.PreviewImages, domain.PreviewImage{
				Original:  orig,
				Thumbnail: thumb,
			})
			result.Images = append(result.Images, domain.ImageCandidate{
				Provider: "javbus",
				URL:      orig,
				Role:     "preview",
			})
		}
	}
	result.Detail.HasPreview = len(result.Detail.PreviewImages) > 0
	return result, nil
}

func stripCodePrefix(title, code string) string {
	trimmed := strings.TrimSpace(title)
	if len(trimmed) >= len(code) && strings.EqualFold(trimmed[:len(code)], code) {
		rest := strings.TrimSpace(trimmed[len(code):])
		if rest != "" {
			return rest
		}
	}
	return trimmed
}

func lastPathSegment(raw string) string {
	u, err := url.Parse(strings.TrimSpace(raw))
	if err != nil {
		return ""
	}
	path := strings.Trim(u.Path, "/")
	if path == "" {
		return ""
	}
	if idx := strings.LastIndex(path, "/"); idx >= 0 {
		return path[idx+1:]
	}
	return path
}
