package library

import (
	"cmp"
	"context"
	"fmt"
	"math"
	"slices"
	"strconv"

	"github.com/ppxb/miyabi/internal/ent"
	"github.com/ppxb/miyabi/internal/ent/actor"
	"github.com/ppxb/miyabi/internal/ent/file"
	"github.com/ppxb/miyabi/internal/ent/movie"
	"github.com/ppxb/miyabi/internal/ent/playbackprogress"
	entsubtitle "github.com/ppxb/miyabi/internal/ent/subtitle"
	"github.com/ppxb/miyabi/internal/ent/tag"
)

// InsightsOverview holds high-level library metrics and quality/coverage counts.
type InsightsOverview struct {
	TotalMovies       int     `json:"total_movies"`
	TotalFiles        int     `json:"total_files"`
	TotalBytes        int64   `json:"total_bytes"`
	AvgBytesPerMovie  int64   `json:"avg_bytes_per_movie"`
	TotalDurationMin  int     `json:"total_duration_min"`
	WatchedCount      int     `json:"watched_count"`
	UnwatchedCount    int     `json:"unwatched_count"`
	ChineseCount      int     `json:"chinese_count"`
	ExternalSubCount  int     `json:"external_sub_count"`
	UncensoredCount   int     `json:"uncensored_count"`
	LTXCount          int     `json:"ltx_count"`
	FourKCount        int     `json:"four_k_count"`
	SmallVideoCount   int     `json:"small_video_count"`
	ScrapeFailedCount int     `json:"scrape_failed_count"`
	AvgRating         float64 `json:"avg_rating"`
}

// InsightBucket groups movies into a size range.
type InsightBucket struct {
	Label string `json:"label"`
	Count int    `json:"count"`
	Bytes int64  `json:"bytes"`
}

// InsightYear summarizes releases for a calendar year.
type InsightYear struct {
	Year  string `json:"year"`
	Count int    `json:"count"`
	Bytes int64  `json:"bytes"`
}

// InsightRank ranks an actor, maker, series, or tag by movie count and storage size.
type InsightRank struct {
	Name    string `json:"name"`
	Count   int    `json:"count"`
	Bytes   int64  `json:"bytes"`
	Watched int    `json:"watched"`
}

// InsightMovie highlights a top storage-consuming movie.
type InsightMovie struct {
	ID         int     `json:"id"`
	Code       string  `json:"code"`
	Title      string  `json:"title"`
	Cover      *string `json:"cover,omitempty"`
	Poster     *string `json:"poster,omitempty"`
	SizeBytes  int64   `json:"size_bytes"`
	FileCount  int     `json:"file_count"`
	Chinese    bool    `json:"chinese"`
	Uncensored bool    `json:"uncensored"`
	LTX        bool    `json:"ltx"`
	Is4K       bool    `json:"is_4k"`
}

// LibraryInsights is the full analytics payload for the library insights & storage dashboard.
type LibraryInsights struct {
	Overview        InsightsOverview `json:"overview"`
	SizeBuckets     []InsightBucket  `json:"size_buckets"`
	YearTrend       []InsightYear    `json:"year_trend"`
	TopActors       []InsightRank    `json:"top_actors"`
	TopActorsBySize []InsightRank    `json:"top_actors_by_size"`
	TopMakers       []InsightRank    `json:"top_makers"`
	TopMakersBySize []InsightRank    `json:"top_makers_by_size"`
	TopSeries       []InsightRank    `json:"top_series"`
	TopTags         []InsightRank    `json:"top_tags"`
	LargestMovies   []InsightMovie   `json:"largest_movies"`
}

// Insights computes library statistics, quality coverage, rankings, and 115 storage breakdown.
func (s *Service) Insights(ctx context.Context) (LibraryInsights, error) {
	scope := libraryScope(s.Source())
	records, err := s.database.Movie.Query().
		Where(movie.HasFilesWith(scope)).
		Select(
			movie.FieldID, movie.FieldCode, movie.FieldTitle,
			movie.FieldCover, movie.FieldPoster, movie.FieldRating,
			movie.FieldReleaseDate, movie.FieldDuration, movie.FieldScrapeStatus,
			movie.FieldMakerName, movie.FieldSeriesName,
		).
		WithFiles(func(q *ent.FileQuery) {
			q.Where(scope).Select(file.FieldID, file.FieldMovieID, file.FieldName, file.FieldSize, file.FieldAccountID)
		}).
		WithSubtitles(func(q *ent.SubtitleQuery) {
			q.Where(entsubtitle.StoragePathNEQ("")).Select(entsubtitle.FieldID, entsubtitle.FieldMovieID)
		}).
		WithProgress(func(q *ent.PlaybackProgressQuery) {
			q.Select(playbackprogress.FieldMovieID, playbackprogress.FieldPlayed)
		}).
		WithActors(func(q *ent.ActorQuery) {
			q.Where(actor.GenderNEQ(actor.GenderMale)).Select(actor.FieldID, actor.FieldName)
		}).
		WithTags(func(q *ent.TagQuery) {
			q.Select(tag.FieldID, tag.FieldName)
		}).
		All(ctx)
	if err != nil {
		return LibraryInsights{}, fmt.Errorf("compute library insights: %w", err)
	}

	people := s.aliases.People(ctx)

	buckets := []InsightBucket{
		{Label: "< 1 GB"},
		{Label: "1 - 3 GB"},
		{Label: "3 - 6 GB"},
		{Label: "6 - 10 GB"},
		{Label: "10 GB+"},
	}

	type acc struct {
		count   int
		bytes   int64
		watched int
	}
	actorAcc := make(map[string]*acc)
	makerAcc := make(map[string]*acc)
	seriesAcc := make(map[string]*acc)
	tagAcc := make(map[string]*acc)
	yearAcc := make(map[string]*acc)
	addAcc := func(m map[string]*acc, key string, bytes int64, watched bool) {
		if key == "" {
			return
		}
		cur := m[key]
		if cur == nil {
			cur = &acc{}
			m[key] = cur
		}
		cur.count++
		cur.bytes += bytes
		if watched {
			cur.watched++
		}
	}

	var overview InsightsOverview
	overview.TotalMovies = len(records)
	ratingSum := 0.0
	ratingCount := 0
	largest := make([]InsightMovie, 0, len(records))

	const gb = 1024 * 1024 * 1024

	for _, rec := range records {
		if rec.ScrapeStatus == movie.ScrapeStatusFailed {
			overview.ScrapeFailedCount++
		}
		if rec.Duration != nil && *rec.Duration > 0 {
			overview.TotalDurationMin += *rec.Duration
		}
		if rec.Rating != nil && *rec.Rating > 0 {
			ratingSum += *rec.Rating
			ratingCount++
		}

		hasExtSub := len(rec.Edges.Subtitles) > 0
		if hasExtSub {
			overview.ExternalSubCount++
		}
		summary := summarizeMovieFiles(rec.Edges.Files, hasExtSub)
		overview.TotalFiles += summary.videoCount
		overview.TotalBytes += summary.totalBytes

		watched := rec.Edges.Progress != nil && rec.Edges.Progress.Played
		if watched {
			overview.WatchedCount++
		} else {
			overview.UnwatchedCount++
		}
		if summary.chinese {
			overview.ChineseCount++
		}
		if summary.uncensored {
			overview.UncensoredCount++
		}
		if summary.ltx {
			overview.LTXCount++
		}
		if summary.is4K {
			overview.FourKCount++
		}
		if isLowQualityVideo(summary.maxBytes, rec.Duration) {
			overview.SmallVideoCount++
		}

		// Size bucket based on total video bytes of this movie.
		if summary.totalBytes > 0 {
			idx := 0
			switch {
			case summary.totalBytes < 1*gb:
				idx = 0
			case summary.totalBytes < 3*gb:
				idx = 1
			case summary.totalBytes < 6*gb:
				idx = 2
			case summary.totalBytes < 10*gb:
				idx = 3
			default:
				idx = 4
			}
			buckets[idx].Count++
			buckets[idx].Bytes += summary.totalBytes
		}

		seenActors := make(map[string]bool, len(rec.Edges.Actors))
		for _, a := range rec.Edges.Actors {
			name := people.Name(a.Name)
			if name != "" && !seenActors[name] {
				seenActors[name] = true
				addAcc(actorAcc, name, summary.totalBytes, watched)
			}
		}
		if rec.MakerName != nil && *rec.MakerName != "" {
			addAcc(makerAcc, *rec.MakerName, summary.totalBytes, watched)
		}
		if rec.SeriesName != nil && *rec.SeriesName != "" {
			addAcc(seriesAcc, *rec.SeriesName, summary.totalBytes, watched)
		}
		seenTags := make(map[string]bool, len(rec.Edges.Tags))
		for _, t := range rec.Edges.Tags {
			if t.Name != "" && !seenTags[t.Name] {
				seenTags[t.Name] = true
				addAcc(tagAcc, t.Name, summary.totalBytes, watched)
			}
		}
		if rec.ReleaseDate != nil {
			addAcc(yearAcc, strconv.Itoa(rec.ReleaseDate.Year()), summary.totalBytes, watched)
		}

		if summary.totalBytes > 0 {
			largest = append(largest, InsightMovie{
				ID:         rec.ID,
				Code:       rec.Code,
				Title:      rec.Title,
				Cover:      rec.Cover,
				Poster:     rec.Poster,
				SizeBytes:  summary.totalBytes,
				FileCount:  summary.videoCount,
				Chinese:    summary.chinese,
				Uncensored: summary.uncensored,
				LTX:        summary.ltx,
				Is4K:       summary.is4K,
			})
		}
	}

	if overview.TotalMovies > 0 {
		overview.AvgBytesPerMovie = overview.TotalBytes / int64(overview.TotalMovies)
	}
	if ratingCount > 0 {
		overview.AvgRating = math.Round((ratingSum/float64(ratingCount))*100) / 100
	}

	rankByCount := func(m map[string]*acc, limit int) []InsightRank {
		list := make([]InsightRank, 0, len(m))
		for name, v := range m {
			list = append(list, InsightRank{Name: name, Count: v.count, Bytes: v.bytes, Watched: v.watched})
		}
		slices.SortFunc(list, func(a, b InsightRank) int {
			return cmp.Or(cmp.Compare(b.Count, a.Count), cmp.Compare(b.Bytes, a.Bytes), cmp.Compare(a.Name, b.Name))
		})
		if len(list) > limit {
			list = list[:limit]
		}
		return list
	}
	rankBySize := func(m map[string]*acc, limit int) []InsightRank {
		list := make([]InsightRank, 0, len(m))
		for name, v := range m {
			list = append(list, InsightRank{Name: name, Count: v.count, Bytes: v.bytes, Watched: v.watched})
		}
		slices.SortFunc(list, func(a, b InsightRank) int {
			return cmp.Or(cmp.Compare(b.Bytes, a.Bytes), cmp.Compare(b.Count, a.Count), cmp.Compare(a.Name, b.Name))
		})
		if len(list) > limit {
			list = list[:limit]
		}
		return list
	}

	years := make([]InsightYear, 0, len(yearAcc))
	for y, v := range yearAcc {
		years = append(years, InsightYear{Year: y, Count: v.count, Bytes: v.bytes})
	}
	slices.SortFunc(years, func(a, b InsightYear) int {
		return cmp.Compare(b.Year, a.Year)
	})
	if len(years) > 12 {
		years = years[:12]
	}
	slices.Reverse(years)

	slices.SortFunc(largest, func(a, b InsightMovie) int {
		return cmp.Or(cmp.Compare(b.SizeBytes, a.SizeBytes), cmp.Compare(a.Code, b.Code))
	})
	if len(largest) > 12 {
		largest = largest[:12]
	}

	return LibraryInsights{
		Overview:        overview,
		SizeBuckets:     buckets,
		YearTrend:       years,
		TopActors:       rankByCount(actorAcc, 12),
		TopActorsBySize: rankBySize(actorAcc, 10),
		TopMakers:       rankByCount(makerAcc, 10),
		TopMakersBySize: rankBySize(makerAcc, 10),
		TopSeries:       rankByCount(seriesAcc, 10),
		TopTags:         rankByCount(tagAcc, 18),
		LargestMovies:   largest,
	}, nil
}
