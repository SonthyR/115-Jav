package library

import (
	"context"

	"entgo.io/ent/dialect/sql"
	"fmt"
	"slices"
	"strings"
	"time"

	"github.com/ppxb/miyabi/internal/actoralias"
	"github.com/ppxb/miyabi/internal/database"
	"github.com/ppxb/miyabi/internal/domain"
	"github.com/ppxb/miyabi/internal/drive"
	"github.com/ppxb/miyabi/internal/ent"
	"github.com/ppxb/miyabi/internal/ent/actor"
	"github.com/ppxb/miyabi/internal/ent/collectionitem"
	"github.com/ppxb/miyabi/internal/ent/file"
	"github.com/ppxb/miyabi/internal/ent/movie"
	"github.com/ppxb/miyabi/internal/ent/playbackprogress"
	"github.com/ppxb/miyabi/internal/ent/predicate"
	entsubtitle "github.com/ppxb/miyabi/internal/ent/subtitle"
	"github.com/ppxb/miyabi/internal/ent/tag"
	"github.com/ppxb/miyabi/internal/ent/task"
	"github.com/ppxb/miyabi/internal/export"
	mediaimage "github.com/ppxb/miyabi/internal/image"
	"github.com/ppxb/miyabi/internal/library/scan"
	"github.com/ppxb/miyabi/internal/magnet"
	"github.com/ppxb/miyabi/internal/syncx"
	"github.com/ppxb/miyabi/internal/tasks"
)

type Entity struct {
	Provider string `json:"provider,omitempty"`
	ID       string `json:"id,omitempty"`
	Name     string `json:"name"`
}

type Tag struct {
	ID       int    `json:"id"`
	Provider string `json:"provider"`
	SourceID string `json:"source_id"`
	Name     string `json:"name"`
}

type Movie struct {
	ID           int                `json:"id"`
	Code         string             `json:"code"`
	Title        string             `json:"title"`
	JavDBID      *string            `json:"javdb_id,omitempty"`
	Cover        *string            `json:"cover,omitempty"`
	Poster       *string            `json:"poster,omitempty"`
	Fanart       string             `json:"fanart,omitempty"`
	ReleaseDate  string             `json:"release_date,omitempty"`
	Duration     int                `json:"duration"`
	Rating       float64            `json:"rating"`
	Director     *Entity            `json:"director,omitempty"`
	Maker        *Entity            `json:"maker,omitempty"`
	Series       *Entity            `json:"series,omitempty"`
	Actors       []Entity           `json:"actors"`
	Tags         []Tag              `json:"tags"`
	ScrapeStatus movie.ScrapeStatus `json:"scrape_status"`
	// FileCount is how many videos of the movie, versions or parts, the library holds.
	FileCount int `json:"file_count"`
	// Chinese marks a movie with a video named as having Chinese subtitles.
	Chinese bool `json:"chinese,omitempty"`
	// LTX marks a movie with an LTX / Jasna decensored video file.
	LTX bool `json:"ltx,omitempty"`
	// Played marks a movie watched to the end, here or in an Emby client.
	Played  bool      `json:"played,omitempty"`
	AddedAt time.Time `json:"-"`
}

type Page struct {
	Source  *domain.LibrarySource `json:"source,omitempty"`
	Movies  []Movie               `json:"movies"`
	Total   int                   `json:"total"`
	Page    int                   `json:"page"`
	HasMore bool                  `json:"has_more"`
}

type Service struct {
	database     *ent.Client
	drive        *drive.Drive
	tasks        *tasks.Service
	scanner      *scan.Scanner
	localScanner *scan.LocalScanner
	exportMgr    *export.Manager
	scanLock     syncx.ContextLock
	aliases      *actoralias.Index
	facets       facetsCache
	subExporter  SubtitleExporter
	subBatch     subtitleBatchManager
	upgrades     upgradeTracker
}

type Options struct {
	ExportManager *export.Manager
	// Pacing defaults to scan.DefaultPacing; tests can provide a no-op.
	Pacing func(context.Context) error
}

func New(database *ent.Client, d *drive.Drive, tasks *tasks.Service, images *mediaimage.Cache, options Options) *Service {
	svc := &Service{
		database:     database,
		drive:        d,
		tasks:        tasks,
		scanner:      scan.New(d, database, images, tasks, options.ExportManager, options.Pacing),
		localScanner: scan.NewLocalScanner(database, images),
		exportMgr:    options.ExportManager,
		aliases:      actoralias.New(database),
	}
	if d != nil && tasks != nil {
		d.SetMountListener(func(ctx context.Context, event drive.MountEvent) error {
			if event.Source.Directory.ID != "" {
				if _, err := svc.EnqueueFreshScan(ctx, event.Source); err != nil {
					return err
				}
			}
			tasks.NotifyLibraryChanged()
			return nil
		})
	}
	return svc
}

func (s *Service) StartScan(ctx context.Context) (domain.TaskInfo, error) {
	sess, err := s.drive.Open(ctx)
	if err != nil {
		return domain.TaskInfo{}, err
	}
	return s.EnqueueScan(ctx, sess.Source())
}

// StartRebuild scans the current source and refreshes every matched movie.
func (s *Service) StartRebuild(ctx context.Context) (domain.TaskInfo, error) {
	sess, err := s.drive.Open(ctx)
	if err != nil {
		return domain.TaskInfo{}, err
	}
	return s.enqueueScan(ctx, sess.Source(), true, task.StatusQueued, task.StatusRunning)
}

// Source returns the currently mounted library source, or nil if unmounted.
func (s *Service) Source() *domain.LibrarySource {
	if s.drive == nil {
		return nil
	}
	return s.drive.Source()
}

// MatchingMovies queries local movies matching any of the given JavDB IDs or normalized codes
// that possess indexed files in the currently mounted library source or local library.
func (s *Service) MatchingMovies(ctx context.Context, javdbIDs []string, codes []string) ([]domain.LocalMovie, error) {
	if len(javdbIDs) == 0 && len(codes) == 0 {
		return nil, nil
	}
	records, err := s.database.Movie.Query().Where(
		movie.Or(movie.JavdbIDIn(javdbIDs...), movie.And(movie.JavdbIDIsNil(), movie.CodeIn(codes...))),
		movie.HasFilesWith(libraryScope(s.Source())),
	).Select(movie.FieldID, movie.FieldCode, movie.FieldJavdbID).All(ctx)
	if err != nil {
		return nil, fmt.Errorf("query matching movies: %w", err)
	}
	result := make([]domain.LocalMovie, len(records))
	for i, r := range records {
		result[i] = domain.LocalMovie{
			ID:      r.ID,
			Code:    r.Code,
			JavDBID: r.JavdbID,
		}
	}
	return result, nil
}

// SetMediaNotifier binds the library/Emby cycle before task workers start.
func (s *Service) SetMediaNotifier(notifier export.MediaNotifier) {
	s.scanner.SetMediaNotifier(notifier)
	s.localScanner.SetMediaNotifier(notifier)
}

func (s *Service) Scan(ctx context.Context, job tasks.Job) error {
	if err := s.scanLock.Lock(ctx); err != nil {
		return err
	}
	defer s.scanLock.Unlock()
	payload, err := tasks.DecodePayload[domain.ScanPayload](job.Payload)
	if err != nil {
		return err
	}
	if payload.Source.AccountID == domain.LocalAccountID {
		// Imports must not observe partially rewritten STRM or exported sidecars.
		return s.exportMgr.WithConfig(func(export.Config) error {
			return s.scanLocal(ctx, job.ID, payload)
		})
	}
	if err := s.scanner.Run(ctx, job); err != nil {
		return err
	}
	s.ReconcileUpgrades(ctx, payload.Code)
	if payload.Code != "" {
		go s.autoBackfillMovieSubtitle(context.WithoutCancel(ctx), payload.Code)
	}
	return nil
}

func (s *Service) Finished(_ context.Context, _ *ent.Tx, job tasks.Job, _ error) (tasks.Change, error) {
	payload, err := tasks.DecodePayload[domain.ScanPayload](job.Payload)
	if err == nil && payload.Source.AccountID == domain.LocalAccountID {
		return tasks.ChangeLibrary, nil
	}
	return tasks.ChangeOffline, nil
}

// EnqueueTargetedScan creates a targeted scan task inside the caller's transaction.
func (s *Service) EnqueueTargetedScan(ctx context.Context, tx *ent.Tx, source domain.LibrarySource, targetID string, offlineTaskID int, code, javdbID string) (int, error) {
	encoded, err := tasks.EncodePayload(domain.ScanPayload{
		Source:        source,
		Scan:          domain.ScanProgress{Stage: "queued", CurrentPath: source.Directory.Path},
		TargetID:      targetID,
		OfflineTaskID: offlineTaskID,
		Code:          code,
		JavDBID:       javdbID,
	})
	if err != nil {
		return 0, err
	}
	taskRecord, err := tx.Task.Create().
		SetType(tasks.KindScan.String()).
		SetPayload(encoded).
		Save(ctx)
	if err != nil {
		return 0, err
	}
	tx.OnCommit(func(next ent.Committer) ent.Committer {
		return ent.CommitFunc(func(ctx context.Context, tx *ent.Tx) error {
			if err := next.Commit(ctx, tx); err != nil {
				return err
			}
			s.tasks.WakePool()
			return nil
		})
	})
	return taskRecord.ID, nil
}

func libraryScope(source *domain.LibrarySource) predicate.File {
	local := file.AccountIDEQ(domain.LocalAccountID)
	if source != nil {
		return file.Or(database.LibraryFiles(*source), local)
	}
	return local
}

func (s *Service) Movies(ctx context.Context, page, limit int) (Page, error) {
	return s.SearchMovies(ctx, MovieFilter{Page: page, Limit: limit})
}

// MovieFilter narrows and orders the library listing.
type MovieFilter struct {
	Page, Limit int
	// Query matches the code, title or an actor's name.
	Query string
	// Chinese keeps movies whose video names mark Chinese subtitles.
	Chinese bool
	// Sort is added (default), release, code or rating.
	Sort string
	// Actor, Maker, Series and Tag match names exactly, so a person or label
	// from different sources is one filter.
	Actor, Maker, Series, Tag string
	Year                      int
	Collection                int
	// IDs keeps only these movies; ExcludeIDs leaves these out.
	IDs, ExcludeIDs []int
	// Offset, when set, replaces the page as the number of movies to skip.
	Offset int
	// Reverse flips the usual direction of the sort.
	Reverse bool
	// Watched is "yes" for movies watched to the end, "no" for the rest.
	Watched string
	// Problem keeps movies needing attention: "failed" scrapes, "nocover"
	// movies without artwork, or "versions" with more than one video.
	Problem string
	// Subtitle narrows by subtitle presence: "external" (attached external subtitle),
	// "has" (either hardcoded Chinese mark or external subtitle), or "missing" (neither).
	Subtitle string
	// LTX narrows by LTX decensored release: "only" or "none".
	LTX string
	// Uncensored keeps movies with uncensored/decensored/LTX markers in filenames.
	Uncensored bool
	// FourK keeps movies with 4K/2160P markers in filenames.
	FourK bool
	// MinRating keeps movies with rating >= MinRating.
	MinRating float64
}

// chineseMarks are the name fragments that mark Chinese subtitles, as
// substrings SQLite can match: -C and -UC as organizing names them, and a
// ch glued to the code (pred-709ch.mp4) as many releases do.
var chineseMarks = []string{"-c.", "-c-", "-c_", "-c ", "_c.", "-uc.", "-uc-", "ch.", "-ch-", "中字", "中文字幕"}

// ltxMarks are SQLite-friendly substrings identifying LTX / Jasna decensored files
// without falsely matching a movie code prefix like LTX-001.
var ltxMarks = []string{"-ltx", "_ltx", ".ltx", " ltx", "jasna"}

var uncensoredMarks = []string{
	"-u.", "-u-", "-u_", "_u.", "-uc.", "-uc-", "-uc_", "_uc.",
	"-ltx", "_ltx", ".ltx", " ltx", "jasna",
	"无码", "無碼", "破解", "uncensored", "leaked",
}

var fourKMarks = []string{"-4k", "_4k", ".4k", " 4k", "2160p"}

func hasChineseMark(name string) bool {
	name = strings.ToLower(name)
	return slices.ContainsFunc(chineseMarks, func(mark string) bool { return strings.Contains(name, mark) })
}

func (s *Service) SearchMovies(ctx context.Context, filter MovieFilter) (Page, error) {
	page, limit := max(filter.Page, 1), filter.Limit
	result := Page{Movies: []Movie{}, Page: page, Source: s.Source()}
	scope := libraryScope(result.Source)
	where := []predicate.Movie{movie.HasFilesWith(scope)}
	if query := strings.TrimSpace(filter.Query); query != "" {
		where = append(where, movie.Or(movie.CodeContainsFold(query), movie.TitleContainsFold(query),
			movie.HasActorsWith(actor.Or(actor.NameContainsFold(query), actor.NameZhtContainsFold(query)))))
	}
	if filter.Chinese {
		marks := make([]predicate.File, len(chineseMarks))
		for i, mark := range chineseMarks {
			marks[i] = file.NameContainsFold(mark)
		}
		where = append(where, movie.Or(movie.HasFilesWith(scope, file.Or(marks...)), movie.HasSubtitles()))
	}
	switch filter.Subtitle {
	case "external":
		where = append(where, movie.HasSubtitles())
	case "has":
		marks := make([]predicate.File, len(chineseMarks))
		for i, mark := range chineseMarks {
			marks[i] = file.NameContainsFold(mark)
		}
		where = append(where, movie.Or(movie.HasFilesWith(scope, file.Or(marks...)), movie.HasSubtitles()))
	case "missing":
		marks := make([]predicate.File, len(chineseMarks))
		for i, mark := range chineseMarks {
			marks[i] = file.NameContainsFold(mark)
		}
		where = append(where, movie.Not(movie.HasFilesWith(scope, file.Or(marks...))), movie.Not(movie.HasSubtitles()))
	}
	switch filter.LTX {
	case "only":
		marks := make([]predicate.File, len(ltxMarks))
		for i, mark := range ltxMarks {
			marks[i] = file.NameContainsFold(mark)
		}
		where = append(where, movie.HasFilesWith(scope, file.Or(marks...)))
	case "none":
		marks := make([]predicate.File, len(ltxMarks))
		for i, mark := range ltxMarks {
			marks[i] = file.NameContainsFold(mark)
		}
		where = append(where, movie.Not(movie.HasFilesWith(scope, file.Or(marks...))))
	}
	if filter.Uncensored {
		marks := make([]predicate.File, len(uncensoredMarks))
		for i, mark := range uncensoredMarks {
			marks[i] = file.NameContainsFold(mark)
		}
		where = append(where, movie.HasFilesWith(scope, file.Or(marks...)))
	}
	if filter.FourK {
		marks := make([]predicate.File, len(fourKMarks))
		for i, mark := range fourKMarks {
			marks[i] = file.NameContainsFold(mark)
		}
		where = append(where, movie.HasFilesWith(scope, file.Or(marks...)))
	}
	if filter.MinRating > 0 {
		where = append(where, movie.RatingGTE(filter.MinRating))
	}
	people := s.aliases.People(ctx)
	if filter.Actor != "" {
		names := people.Names(filter.Actor)
		where = append(where, movie.HasActorsWith(actor.Or(actor.NameIn(names...), actor.NameZhtIn(names...))))
	}
	if filter.Maker != "" {
		where = append(where, movie.MakerNameEQ(filter.Maker))
	}
	if filter.Series != "" {
		where = append(where, movie.SeriesNameEQ(filter.Series))
	}
	if filter.Tag != "" {
		where = append(where, movie.HasTagsWith(tag.Or(tag.NameEQ(filter.Tag), tag.NameZhtEQ(filter.Tag))))
	}
	if filter.Year > 0 {
		start := time.Date(filter.Year, 1, 1, 0, 0, 0, 0, time.UTC)
		where = append(where, movie.ReleaseDateGTE(start), movie.ReleaseDateLT(start.AddDate(1, 0, 0)))
	}
	if filter.Collection > 0 {
		where = append(where, movie.HasCollectionItemsWith(collectionitem.CollectionIDEQ(filter.Collection)))
	}
	if filter.IDs != nil {
		where = append(where, movie.IDIn(filter.IDs...))
	}
	if len(filter.ExcludeIDs) > 0 {
		where = append(where, movie.IDNotIn(filter.ExcludeIDs...))
	}
	switch filter.Watched {
	case "yes":
		where = append(where, movie.HasProgressWith(playbackprogress.Played(true)))
	case "no":
		where = append(where, movie.Not(movie.HasProgressWith(playbackprogress.Played(true))))
	}
	switch filter.Problem {
	case "failed":
		where = append(where, movie.ScrapeStatusEQ(movie.ScrapeStatusFailed))
	case "nocover":
		where = append(where, movie.Or(movie.CoverIsNil(), movie.CoverEQ("")), movie.ScrapeStatusNEQ(movie.ScrapeStatusPending))
	case "versions":
		where = append(where, func(selector *sql.Selector) {
			files := sql.Table(file.Table)
			several := sql.Select(files.C(file.FieldMovieID)).From(files)
			scope(several)
			several.GroupBy(files.C(file.FieldMovieID)).Having(sql.GT(sql.Count("*"), 1))
			selector.Where(sql.In(selector.C(movie.FieldID), several))
		})
	}
	field, ascending := movie.FieldCreatedAt, false
	switch filter.Sort {
	case "release":
		field = movie.FieldReleaseDate
	case "code":
		field, ascending = movie.FieldCode, true
	case "rating":
		field = movie.FieldRating
	}
	direction := ent.Desc
	if ascending != filter.Reverse {
		direction = ent.Asc
	}
	order := []movie.OrderOption{direction(field), direction(movie.FieldID)}
	offset := (page - 1) * limit
	if filter.Offset > 0 {
		offset = filter.Offset
	}
	var err error
	result.Total, err = s.database.Movie.Query().Where(where...).Count(ctx)
	if err != nil {
		return result, fmt.Errorf("count library index: %w", err)
	}
	if result.Total == 0 {
		return result, nil
	}
	records, err := s.database.Movie.Query().Where(where...).
		Select(movie.FieldID, movie.FieldCode, movie.FieldTitle, movie.FieldJavdbID, movie.FieldCover, movie.FieldPoster,
			movie.FieldFanarts, movie.FieldReleaseDate, movie.FieldDuration, movie.FieldRating,
			movie.FieldDirectorID, movie.FieldDirectorName, movie.FieldMakerID, movie.FieldMakerName,
			movie.FieldSeriesID, movie.FieldSeriesName,
			movie.FieldScrapeStatus, movie.FieldCreatedAt).
		Order(order...).
		Offset(offset).Limit(limit).
		WithActors(func(query *ent.ActorQuery) {
			query.Select(actor.FieldID, actor.FieldProvider, actor.FieldSourceID, actor.FieldName).Order(ent.Asc(actor.FieldName), ent.Asc(actor.FieldID))
		}).
		WithTags(func(query *ent.TagQuery) {
			query.Select(tag.FieldID, tag.FieldProvider, tag.FieldSourceID, tag.FieldName).Order(ent.Asc(tag.FieldName), ent.Asc(tag.FieldID))
		}).
		WithFiles(func(query *ent.FileQuery) {
			query.Where(scope).Select(file.FieldID, file.FieldMovieID, file.FieldName)
		}).All(ctx)
	if err != nil {
		return result, fmt.Errorf("list library movies: %w", err)
	}
	for _, record := range records {
		item := Movie{
			ID: record.ID, Code: record.Code, Title: record.Title,
			JavDBID: record.JavdbID, Cover: record.Cover, Poster: record.Poster,
			Duration: domain.ValueOrZero(record.Duration), Rating: domain.ValueOrZero(record.Rating),
			Director: libraryEntity(record.DirectorID, record.DirectorName),
			Maker:    libraryEntity(record.MakerID, record.MakerName), Series: libraryEntity(record.SeriesID, record.SeriesName),
			Actors: make([]Entity, 0, len(record.Edges.Actors)),
			Tags:   make([]Tag, 0, len(record.Edges.Tags)), ScrapeStatus: record.ScrapeStatus,
			FileCount: len(record.Edges.Files), AddedAt: record.CreatedAt,
			Chinese: slices.ContainsFunc(record.Edges.Files, func(video *ent.File) bool { return hasChineseMark(video.Name) }),
			LTX:     slices.ContainsFunc(record.Edges.Files, func(video *ent.File) bool { return magnet.IsLTX(video.Name) }),
		}
		if record.ReleaseDate != nil {
			item.ReleaseDate = record.ReleaseDate.Format(time.DateOnly)
		}
		if len(record.Fanarts) > 0 {
			item.Fanart = record.Fanarts[0]
		}
		item.Actors = mergeActors(people, record.Edges.Actors)
		for _, label := range record.Edges.Tags {
			item.Tags = append(item.Tags, Tag{ID: label.ID, Provider: label.Provider, SourceID: label.SourceID, Name: label.Name})
		}
		result.Movies = append(result.Movies, item)
	}
	ids := make([]int, len(result.Movies))
	for i, item := range result.Movies {
		ids[i] = item.ID
	}
	played, err := s.database.PlaybackProgress.Query().
		Where(playbackprogress.MovieIDIn(ids...), playbackprogress.Played(true)).
		Select(playbackprogress.FieldMovieID).Ints(ctx)
	if err != nil {
		return result, fmt.Errorf("read watched movies: %w", err)
	}
	extSubbed, err := s.database.Subtitle.Query().
		Where(entsubtitle.MovieIDIn(ids...), entsubtitle.StoragePathNEQ("")).
		Select(entsubtitle.FieldMovieID).Ints(ctx)
	if err != nil {
		return result, fmt.Errorf("read movie subtitles: %w", err)
	}
	for i := range result.Movies {
		result.Movies[i].Played = slices.Contains(played, result.Movies[i].ID)
		if !result.Movies[i].Chinese && slices.Contains(extSubbed, result.Movies[i].ID) {
			result.Movies[i].Chinese = true
		}
	}
	result.HasMore = offset+len(result.Movies) < result.Total
	return result, nil
}

// mergeActors lists a movie's actors under the names shown for them, once
// per person.
func mergeActors(people actoralias.People, actors []*ent.Actor) []Entity {
	result := make([]Entity, 0, len(actors))
	for _, person := range actors {
		name := people.Name(person.Name)
		if slices.ContainsFunc(result, func(entity Entity) bool { return entity.Name == name }) {
			continue
		}
		result = append(result, Entity{Provider: person.Provider, ID: person.SourceID, Name: name})
	}
	return result
}

func libraryEntity(id, name *string) *Entity {
	if name == nil || *name == "" {
		return nil
	}
	return &Entity{ID: domain.ValueOrZero(id), Name: *name}
}
