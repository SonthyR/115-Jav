package api

import (
	"context"
	"net/http"
	"strconv"
	"strings"

	"github.com/gin-gonic/gin"
	"github.com/ppxb/miyabi/internal/domain"
	subtitlemeta "github.com/ppxb/miyabi/internal/domain/subtitle"
	lib "github.com/ppxb/miyabi/internal/library"
	"github.com/ppxb/miyabi/internal/offline"
)

type LibraryManager interface {
	ViewedManager
	SearchMovies(context.Context, lib.MovieFilter) (lib.Page, error)
	Movie(context.Context, int) (lib.MovieDetail, error)
	Preview(context.Context, int, int) (domain.ImageCandidate, error)
	StartScan(context.Context) (domain.TaskInfo, error)
	StartRebuild(context.Context) (domain.TaskInfo, error)
	RescrapeMovie(context.Context, int, string) (domain.TaskInfo, error)
}

type movieDeleter interface {
	DeleteMovie(context.Context, int, bool) error
}

func libraryMovieDeleteHandler(library LibraryManager) gin.HandlerFunc {
	return func(c *gin.Context) {
		uri, ok := bindURI[struct {
			ID int `uri:"id" binding:"min=1"`
		}](c)
		if !ok {
			return
		}
		deleter, ok := library.(movieDeleter)
		if !ok {
			c.Error(domain.E(domain.KindNotFound, "不支持删除影片", nil))
			return
		}
		deleteCloud := c.Query("delete_cloud") == "1" || strings.EqualFold(c.Query("delete_cloud"), "true")
		respond(c, gin.H{"deleted": true}, deleter.DeleteMovie(c.Request.Context(), uri.ID, deleteCloud))
	}
}

func libraryMovieScrapeHandler(library LibraryManager) gin.HandlerFunc {
	return func(c *gin.Context) {
		uri, ok := bindURI[struct {
			ID int `uri:"id" binding:"min=1"`
		}](c)
		if !ok {
			return
		}
		input, ok := bindJSON[struct {
			Code string `json:"code" binding:"max=120"`
		}](c)
		if !ok {
			return
		}
		job, err := library.RescrapeMovie(c.Request.Context(), uri.ID, input.Code)
		accepted(c, job, err)
	}
}

func libraryRebuildHandler(library LibraryManager) gin.HandlerFunc {
	return func(c *gin.Context) {
		job, err := library.StartRebuild(c.Request.Context())
		accepted(c, job, err)
	}
}

func libraryMovieHandler(library LibraryManager) gin.HandlerFunc {
	return func(c *gin.Context) {
		uri, ok := bindURI[struct {
			ID int `uri:"id" binding:"min=1"`
		}](c)
		if !ok {
			return
		}
		detail, err := library.Movie(c.Request.Context(), uri.ID)
		respond(c, detail, err)
	}
}

func libraryPreviewHandler(library LibraryManager, metadata MetadataManager) gin.HandlerFunc {
	return func(c *gin.Context) {
		uri, ok := bindURI[struct {
			ID    int `uri:"id" binding:"min=1"`
			Index int `uri:"index" binding:"min=0"`
		}](c)
		if !ok {
			return
		}
		candidate, err := library.Preview(c.Request.Context(), uri.ID, uri.Index)
		if err != nil {
			c.Error(err)
			return
		}
		media, err := metadata.Image(c.Request.Context(), candidate)
		if err != nil {
			c.Error(err)
			return
		}
		c.Header("Cache-Control", "private, max-age=3600")
		c.Data(http.StatusOK, media.ContentType, media.Body)
	}
}

type ArtworkReader interface {
	Artwork(string) ([]byte, error)
	SizedArtwork(string, int) ([]byte, error)
}

func libraryArtworkHandler(artwork ArtworkReader) gin.HandlerFunc {
	return func(c *gin.Context) {
		uri, ok := bindURI[struct {
			Key string `uri:"key" binding:"required,len=64,hexadecimal"`
		}](c)
		if !ok {
			return
		}
		// Posters and tiles ask for a small copy; w is one of a few widths.
		query, ok := bindQuery[struct {
			Width int `form:"w" binding:"omitempty,oneof=360 720"`
		}](c)
		if !ok {
			return
		}
		var body []byte
		var err error
		if query.Width > 0 {
			body, err = artwork.SizedArtwork(uri.Key, query.Width)
		} else {
			body, err = artwork.Artwork(uri.Key)
		}
		if err != nil {
			c.Error(err)
			return
		}
		c.Header("Cache-Control", "public, max-age=31536000, immutable")
		c.Data(http.StatusOK, "image/jpeg", body)
	}
}

type libraryPageQuery struct {
	Page       int     `form:"page,default=1" binding:"min=1"`
	Limit      int     `form:"limit,default=20" binding:"min=1,max=100"`
	Query      string  `form:"q" binding:"max=200"`
	Chinese    bool    `form:"chinese"`
	Sort       string  `form:"sort" binding:"omitempty,oneof=added release code rating"`
	Actor      string  `form:"actor" binding:"max=200"`
	Maker      string  `form:"maker" binding:"max=200"`
	Series     string  `form:"series" binding:"max=200"`
	Tag        string  `form:"tag" binding:"max=200"`
	Year       int     `form:"year" binding:"omitempty,min=1900,max=2200"`
	Collection int     `form:"collection" binding:"omitempty,min=1"`
	Watched    string  `form:"watched" binding:"omitempty,oneof=yes no"`
	Problem    string  `form:"problem" binding:"omitempty,oneof=failed nocover versions"`
	Subtitle   string  `form:"subtitle" binding:"omitempty,oneof=external has missing"`
	LTX        string  `form:"ltx" binding:"omitempty,oneof=only none"`
	MinRating  float64 `form:"min_rating" binding:"omitempty,min=0,max=10"`
}

func libraryMoviesHandler(library LibraryManager) gin.HandlerFunc {
	return func(c *gin.Context) {
		query, ok := bindQuery[libraryPageQuery](c)
		if !ok {
			return
		}
		movies, err := library.SearchMovies(c.Request.Context(), lib.MovieFilter{
			Page: query.Page, Limit: query.Limit, Query: query.Query, Chinese: query.Chinese, Sort: query.Sort,
			Actor: query.Actor, Maker: query.Maker, Series: query.Series, Tag: query.Tag,
			Year: query.Year, Collection: query.Collection, Watched: query.Watched, Problem: query.Problem,
			Subtitle: query.Subtitle, LTX: query.LTX, MinRating: query.MinRating,
		})
		respond(c, movies, err)
	}
}

type libraryAuditor interface {
	Audit(context.Context) (lib.AuditReport, error)
	KeepMovieFile(context.Context, int, int, bool) (int, error)
	DeleteAuditFiles(context.Context, []int, bool) (int, error)
}

type libraryRandomPicker interface {
	RandomMovie(context.Context, lib.RandomOptions) (lib.RandomResult, error)
}

type librarySubtitleBatcher interface {
	SubtitleBatchState(context.Context) (lib.SubtitleBatchStatus, error)
	StartSubtitleBatch(context.Context, int, string) (lib.SubtitleBatchStatus, error)
	CancelSubtitleBatch() lib.SubtitleBatchStatus
}

type libraryInsightsReader interface {
	Insights(context.Context) (lib.LibraryInsights, error)
}

type libraryUpgrader interface {
	UpgradeOverview(context.Context, string, int) (lib.UpgradeOverview, error)
	RegisterUpgrade(context.Context, int, string, string, string) (lib.UpgradeRecord, error)
	CancelUpgrade(context.Context, string) error
	ClearFinishedUpgrades(context.Context) error
}

func libraryAuditHandler(library LibraryManager) gin.HandlerFunc {
	return func(c *gin.Context) {
		auditor, ok := library.(libraryAuditor)
		if !ok {
			c.Error(domain.E(domain.KindNotFound, "不支持片库体检", nil))
			return
		}
		report, err := auditor.Audit(c.Request.Context())
		respond(c, report, err)
	}
}

func libraryKeepFileHandler(library LibraryManager) gin.HandlerFunc {
	return func(c *gin.Context) {
		uri, ok := bindURI[struct {
			ID int `uri:"id" binding:"min=1"`
		}](c)
		if !ok {
			return
		}
		auditor, ok := library.(libraryAuditor)
		if !ok {
			c.Error(domain.E(domain.KindNotFound, "不支持保留版本清理", nil))
			return
		}
		input, ok := bindJSON[struct {
			KeepFileID  int  `json:"keep_file_id" binding:"required,min=1"`
			DeleteCloud bool `json:"delete_cloud"`
		}](c)
		if !ok {
			return
		}
		removed, err := auditor.KeepMovieFile(c.Request.Context(), uri.ID, input.KeepFileID, input.DeleteCloud)
		respond(c, gin.H{"removed": removed}, err)
	}
}

func libraryDeleteAuditFilesHandler(library LibraryManager) gin.HandlerFunc {
	return func(c *gin.Context) {
		auditor, ok := library.(libraryAuditor)
		if !ok {
			c.Error(domain.E(domain.KindNotFound, "不支持垃圾分片清理", nil))
			return
		}
		input, ok := bindJSON[struct {
			FileIDs     []int `json:"file_ids" binding:"required,min=1,max=200"`
			DeleteCloud bool  `json:"delete_cloud"`
		}](c)
		if !ok {
			return
		}
		removed, err := auditor.DeleteAuditFiles(c.Request.Context(), input.FileIDs, input.DeleteCloud)
		respond(c, gin.H{"removed": removed}, err)
	}
}

func libraryRandomHandler(library LibraryManager) gin.HandlerFunc {
	return func(c *gin.Context) {
		picker, ok := library.(libraryRandomPicker)
		if !ok {
			c.Error(domain.E(domain.KindNotFound, "不支持随机抽片", nil))
			return
		}
		query, ok := bindQuery[struct {
			Unwatched  bool    `form:"unwatched"`
			Chinese    bool    `form:"chinese"`
			Collection int     `form:"collection" binding:"omitempty,min=1"`
			Actor      string  `form:"actor" binding:"max=200"`
			MinRating  float64 `form:"min_rating" binding:"omitempty,min=0,max=10"`
			Exclude    string  `form:"exclude" binding:"max=2000"`
		}](c)
		if !ok {
			return
		}
		var excludeIDs []int
		for _, part := range strings.Split(query.Exclude, ",") {
			if n, err := strconv.Atoi(strings.TrimSpace(part)); err == nil && n > 0 {
				excludeIDs = append(excludeIDs, n)
			}
		}
		res, err := picker.RandomMovie(c.Request.Context(), lib.RandomOptions{
			Unwatched:  query.Unwatched,
			Chinese:    query.Chinese,
			Collection: query.Collection,
			Actor:      query.Actor,
			MinRating:  query.MinRating,
			ExcludeIDs: excludeIDs,
		})
		respond(c, res, err)
	}
}

func librarySubtitleBatchStateHandler(library LibraryManager) gin.HandlerFunc {
	return func(c *gin.Context) {
		batcher, ok := library.(librarySubtitleBatcher)
		if !ok {
			c.Error(domain.E(domain.KindNotFound, "不支持字幕批量补齐", nil))
			return
		}
		st, err := batcher.SubtitleBatchState(c.Request.Context())
		respond(c, st, err)
	}
}

func librarySubtitleBatchStartHandler(library LibraryManager) gin.HandlerFunc {
	return func(c *gin.Context) {
		batcher, ok := library.(librarySubtitleBatcher)
		if !ok {
			c.Error(domain.E(domain.KindNotFound, "不支持字幕批量补齐", nil))
			return
		}
		var input struct {
			Limit int    `json:"limit"`
			Mode  string `json:"mode"`
		}
		_ = c.ShouldBindJSON(&input)
		st, err := batcher.StartSubtitleBatch(c.Request.Context(), input.Limit, input.Mode)
		respond(c, st, err)
	}
}

func librarySubtitleBatchCancelHandler(library LibraryManager) gin.HandlerFunc {
	return func(c *gin.Context) {
		batcher, ok := library.(librarySubtitleBatcher)
		if !ok {
			c.Error(domain.E(domain.KindNotFound, "不支持字幕批量补齐", nil))
			return
		}
		respond(c, batcher.CancelSubtitleBatch(), nil)
	}
}

type librarySubtitleSettingsManager interface {
	SubtitleSettings(context.Context) subtitlemeta.Settings
	UpdateSubtitleSettings(context.Context, subtitlemeta.Settings) (subtitlemeta.Settings, error)
}

func subtitleSettingsGetHandler(library LibraryManager) gin.HandlerFunc {
	return func(c *gin.Context) {
		mgr, ok := library.(librarySubtitleSettingsManager)
		if !ok {
			respond(c, subtitlemeta.Settings{AutoFetch: true}, nil)
			return
		}
		respond(c, mgr.SubtitleSettings(c.Request.Context()), nil)
	}
}

func subtitleSettingsUpdateHandler(library LibraryManager) gin.HandlerFunc {
	return func(c *gin.Context) {
		mgr, ok := library.(librarySubtitleSettingsManager)
		if !ok {
			c.Error(domain.E(domain.KindNotFound, "不支持修改字幕自动补齐设置", nil))
			return
		}
		input, ok := bindJSON[subtitlemeta.Settings](c)
		if !ok {
			return
		}
		updated, err := mgr.UpdateSubtitleSettings(c.Request.Context(), input)
		respond(c, updated, err)
	}
}

func libraryInsightsHandler(library LibraryManager) gin.HandlerFunc {
	return func(c *gin.Context) {
		reader, ok := library.(libraryInsightsReader)
		if !ok {
			c.Error(domain.E(domain.KindNotFound, "不支持片库数据画像", nil))
			return
		}
		report, err := reader.Insights(c.Request.Context())
		respond(c, report, err)
	}
}

func libraryUpgradesHandler(library LibraryManager) gin.HandlerFunc {
	return func(c *gin.Context) {
		upgrader, ok := library.(libraryUpgrader)
		if !ok {
			c.Error(domain.E(domain.KindNotFound, "不支持洗版升级", nil))
			return
		}
		query, ok := bindQuery[struct {
			Filter string `form:"filter" binding:"omitempty,oneof=all small no_sub censored non_ltx"`
			Limit  int    `form:"limit" binding:"omitempty,min=1,max=200"`
		}](c)
		if !ok {
			return
		}
		res, err := upgrader.UpgradeOverview(c.Request.Context(), query.Filter, query.Limit)
		respond(c, res, err)
	}
}

type upgradeOfflineAdder interface {
	AddForUpgrade(context.Context, string, string, offline.UpgradeBaseline) (domain.OfflineSubmission, error)
}

func submitUpgradeOffline(
	ctx context.Context,
	offlineMgr OfflineManager,
	javdbID string,
	ticket lib.UpgradeRecord,
	hash, rawURL, prefer string,
) (domain.OfflineSubmission, error) {
	if offlineMgr == nil {
		return domain.OfflineSubmission{}, domain.E(domain.KindNotFound, "离线服务不可用", nil)
	}
	if strings.TrimSpace(rawURL) != "" {
		if directURL, ok := offlineMgr.(directURLOfflineAdder); ok {
			return directURL.AddDirectURL(ctx, javdbID, ticket.Code, rawURL)
		}
	}
	if strings.TrimSpace(hash) != "" {
		if direct, ok := offlineMgr.(directOfflineAdder); ok {
			return direct.AddDirect(ctx, javdbID, ticket.Code, hash)
		}
	}
	if strings.TrimSpace(javdbID) == "" {
		return domain.OfflineSubmission{}, domain.E(domain.KindInvalid, "该影片缺少 JavDB 编号，请先重新刮削或在 JavDB 页面直接点击洗版", nil)
	}
	if smart, ok := offlineMgr.(upgradeOfflineAdder); ok {
		return smart.AddForUpgrade(ctx, javdbID, prefer, offline.UpgradeBaseline{
			Code:       ticket.Code,
			Summary:    ticket.OldSummary,
			SizeBytes:  ticket.OldSizeBytes,
			Chinese:    ticket.OldChinese,
			Uncensored: ticket.OldUncensored,
			LTX:        ticket.OldLTX,
			Is4K:       ticket.OldIs4K,
		})
	}
	return offlineMgr.Add(ctx, javdbID, hash)
}

func libraryMovieUpgradeHandler(library LibraryManager, offlineMgr OfflineManager, bridgeMgr BridgeManager) gin.HandlerFunc {
	return func(c *gin.Context) {
		upgrader, ok := library.(libraryUpgrader)
		if !ok {
			c.Error(domain.E(domain.KindNotFound, "不支持洗版升级", nil))
			return
		}
		uri, ok := bindURI[struct {
			ID int `uri:"id" binding:"min=1"`
		}](c)
		if !ok {
			return
		}
		var input struct {
			Hash string `json:"hash" binding:"omitempty,len=40,hexadecimal"`
			URL  string `json:"url" binding:"omitempty,max=4096"`
			Note string `json:"note" binding:"omitempty,max=120"`
		}
		if c.Request.ContentLength > 0 {
			if err := c.ShouldBindJSON(&input); err != nil {
				c.Error(domain.E(domain.KindInvalid, "洗版参数格式不正确", err))
				return
			}
		}
		note := strings.TrimSpace(input.Note)
		if note == "" {
			note = "片库洗版中心"
		}
		ticket, err := upgrader.RegisterUpgrade(c.Request.Context(), uri.ID, "", "", note)
		if err != nil {
			c.Error(err)
			return
		}
		prefer := "hd_sub"
		if bridgeMgr != nil {
			prefer = bridgeMgr.Status().MagnetPrefer
		}
		sub, err := submitUpgradeOffline(c.Request.Context(), offlineMgr, ticket.JavDBID, ticket, input.Hash, input.URL, prefer)
		if err != nil {
			_ = upgrader.CancelUpgrade(c.Request.Context(), ticket.ID)
			c.Error(err)
			return
		}
		accepted(c, gin.H{"upgrade": ticket, "submission": sub}, nil)
	}
}

func libraryUpgradeCancelHandler(library LibraryManager) gin.HandlerFunc {
	return func(c *gin.Context) {
		upgrader, ok := library.(libraryUpgrader)
		if !ok {
			c.Error(domain.E(domain.KindNotFound, "不支持洗版升级", nil))
			return
		}
		id := strings.TrimSpace(c.Param("id"))
		respond(c, gin.H{"removed": true}, upgrader.CancelUpgrade(c.Request.Context(), id))
	}
}

func libraryUpgradeClearHandler(library LibraryManager) gin.HandlerFunc {
	return func(c *gin.Context) {
		upgrader, ok := library.(libraryUpgrader)
		if !ok {
			c.Error(domain.E(domain.KindNotFound, "不支持洗版升级", nil))
			return
		}
		respond(c, gin.H{"cleared": true}, upgrader.ClearFinishedUpgrades(c.Request.Context()))
	}
}

func libraryScanHandler(library LibraryManager, emby EmbyManager) gin.HandlerFunc {
	return func(c *gin.Context) {
		if emby != nil {
			if err := emby.RetryPending(c.Request.Context()); err != nil {
				c.Error(err)
				return
			}
		}
		task, err := library.StartScan(c.Request.Context())
		accepted(c, task, err)
	}
}
