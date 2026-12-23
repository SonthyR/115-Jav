package api

import (
	"bytes"
	"compress/gzip"
	"io/fs"
	"log/slog"
	"mime"
	"net/http"
	"path"
	"regexp"
	"strings"
	"sync"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/ppxb/miyabi/internal/domain"
)

type Dependencies struct {
	Logger         *slog.Logger
	Access         AccessGate
	Catalogue      CatalogueManager
	Metadata       MetadataManager
	Drive          DriveManager
	Offline        OfflineManager
	Monitor        SubscriptionManager
	Library        LibraryManager
	STRM           STRMRelay
	Tasks          TaskManager
	Artwork        ArtworkReader
	Maintenance    MaintenanceManager
	Network        NetworkManager
	Emby           EmbyManager
	Organize       OrganizeManager
	ActorLinks     ActorLinker
	JavDB          JavDBAccountManager
	Playback       PlaybackManager
	Subtitles      SubtitlePlayer
	Transcoder     TranscodeRelay
	Collections    CollectionManager
	EmbyLibrary    EmbyLibrary
	EmbySubtitles  SubtitleSource
	Avatars        AvatarSource
	Bridge         BridgeManager
	Notify         NotifyManager
	TelegramBot    TelegramBotStatusProvider
	Frontend       fs.FS
	PublicURL      string
	STRMToken      string
	TrustedProxies []string
	// Lite tells the web app to hide playback; the Emby API is off then too.
	Lite bool
}

// NewRouter requires an Access gate, including when password protection is disabled.
func NewRouter(deps Dependencies) *gin.Engine {
	gin.SetMode(gin.ReleaseMode)
	router := gin.New()
	if deps.Logger == nil {
		deps.Logger = slog.Default()
	}

	if len(deps.TrustedProxies) > 0 {
		_ = router.SetTrustedProxies(deps.TrustedProxies)
	} else {
		_ = router.SetTrustedProxies(nil)
	}

	router.Use(
		requestLoggingMiddleware(deps.Logger),
		requestDiagnosticsMiddleware(),
		recoveryMiddleware(deps.Logger),
		errorMiddleware(deps.Logger),
		securityHeadersMiddleware(),
	)

	loginLimiter := newLoginRateLimiter(5, 5*time.Minute, 24*time.Hour)
	if deps.EmbyLibrary != nil {
		router.Use(newEmbyServer(deps, loginLimiter).middleware)
	}

	if deps.Bridge != nil {
		bridgeGroup := router.Group("/api/bridge", noStore(), bridgeCORSMiddleware())
		bridgeGroup.GET("/115-jav.user.js", bridgeUserscriptHandler(deps.Bridge, deps.Access, deps.PublicURL))
		bridgeAuthed := bridgeGroup.Group("", bridgeAuthMiddleware(deps.Bridge))
		bridgeAuthed.GET("/ping", bridgePingHandler(deps))
		bridgeAuthed.PUT("/preferences", bridgePreferencesUpdateHandler(deps.Bridge))
		bridgeAuthed.POST("/states", bridgeStatesHandler(deps.Bridge))
		bridgeAuthed.GET("/actor", bridgeActorHandler(deps.Bridge))
		bridgeAuthed.POST("/offline", bridgeOfflineAddHandler(deps.Offline, deps.Catalogue, deps.Organize))
		bridgeAuthed.POST("/offline/:id/next", offlineControlHandler(deps.Offline, true))
		bridgeAuthed.POST("/offline/:id/cancel", offlineControlHandler(deps.Offline, false))
		bridgeAuthed.POST("/manual", offlineManualHandler(deps.Offline))
		bridgeAuthed.POST("/subscriptions", bridgeSubscriptionCreateHandler(deps.Monitor))
		bridgeAuthed.DELETE("/subscriptions/:id", subscriptionRemoveHandler(deps.Monitor))
		bridgeAuthed.GET("/magnets/:id", bridgeMagnetsHandler(deps.Catalogue))
		bridgeAuthed.GET("/subtitles", bridgeSubtitlesHandler(deps.Bridge))
		bridgeAuthed.GET("/subtitles/download", bridgeSubtitleDownloadHandler(deps.Bridge))
		bridgeAuthed.GET("/ignored", bridgeIgnoredListHandler(deps.Bridge))
		bridgeAuthed.POST("/ignored", bridgeIgnoredHandler(deps.Bridge))
		bridgeAuthed.GET("/activity", bridgeActivityHandler(deps))
		bridgeAuthed.GET("/search", bridgeLibrarySearchHandler(deps.Library))
		bridgeAuthed.GET("/preview/:id", bridgePreviewHandler(deps))
		bridgeAuthed.GET("/image", imageHandler(deps.Catalogue))
		if deps.Collections != nil {
			bridgeAuthed.GET("/collections", collectionListHandler(deps.Collections))
			bridgeAuthed.POST("/collections", collectionCreateHandler(deps.Collections))
			bridgeAuthed.GET("/movies/:id/collections", movieCollectionsHandler(deps.Collections))
			bridgeAuthed.PUT("/collections/:id/movies/:movieID", collectionAddHandler(deps.Collections))
			bridgeAuthed.DELETE("/collections/:id/movies/:movieID", collectionRemoveHandler(deps.Collections))
		}
		if deps.Playback != nil {
			bridgeAuthed.PUT("/movies/:id/played", markPlayedHandler(deps.Playback))
			bridgeAuthed.GET("/movies/:id/play", bridgePlayInfoHandler(deps))
		}
		if deps.STRM != nil {
			bridgeStream := playStreamHandler(deps.STRM)
			bridgeAuthed.GET("/play/file/:fileID/*filename", bridgeStream)
			bridgeAuthed.HEAD("/play/file/:fileID/*filename", bridgeStream)
		}
		if deps.Subtitles != nil {
			bridgeAuthed.POST("/movies/:id/subtitles/attach", bridgeSubtitleAttachHandler(deps.Subtitles))
		}
		if deps.Organize != nil {
			bridgeAuthed.POST("/organize/run", organizeRunHandler(deps.Organize))
		}
		if deps.Library != nil && deps.Offline != nil {
			bridgeAuthed.POST("/upgrade", bridgeUpgradeHandler(deps.Library, deps.Offline, deps.Bridge, deps.Organize))
		}
	}

	api := router.Group("/api", sameOriginMiddleware())

	authAPI := api.Group("/auth", noStore())
	authAPI.GET("/config", accessConfigHandler(deps.Access, deps.Lite))
	authAPI.POST("/login", accessLoginHandler(deps.Access, loginLimiter))

	// Exported .strm files keep this path; it must stay stable across releases.
	strmHandler := strmStreamHandler(deps.STRM, deps.STRMToken, deps.Access)
	api.GET("/strm/play/:fileID", noStore(), strmHandler)
	api.HEAD("/strm/play/:fileID", noStore(), strmHandler)
	api.GET("/strm/play/:fileID/*filename", noStore(), strmHandler)
	api.HEAD("/strm/play/:fileID/*filename", noStore(), strmHandler)

	protected := api.Group("", authMiddleware(deps.Access))

	settingsAPI := protected.Group("/settings", noStore())
	settingsAPI.GET("/scraping", metadataSettingsHandler(deps.Metadata))
	settingsAPI.PUT("/scraping", metadataUpdateHandler(deps.Metadata))
	settingsAPI.GET("/subtitles", subtitleSettingsGetHandler(deps.Library))
	settingsAPI.PUT("/subtitles", subtitleSettingsUpdateHandler(deps.Library))
	settingsAPI.GET("/system", dataInfoHandler(deps.Maintenance))
	settingsAPI.GET("/backup", dataBackupDownloadHandler(deps.Maintenance))
	settingsAPI.GET("/backups/:name", dataBackupItemDownloadHandler(deps.Maintenance))
	settingsAPI.DELETE("/cache", dataClearCacheHandler(deps.Maintenance))
	settingsAPI.GET("/network", networkHandler(deps.Network))
	settingsAPI.PUT("/network", networkUpdateHandler(deps.Network))
	settingsAPI.POST("/network/test", networkTestHandler(deps.Network))
	settingsAPI.GET("/emby", embyConfigHandler(deps.Emby))
	settingsAPI.PUT("/emby", embyUpdateHandler(deps.Emby))
	settingsAPI.PUT("/emby/views", embyClientViewsUpdateHandler(deps.Emby))
	settingsAPI.POST("/emby/test", embyTestHandler(deps.Emby))
	settingsAPI.GET("/organize", organizeConfigHandler(deps.Organize))
	settingsAPI.PUT("/organize", organizeUpdateHandler(deps.Organize))
	settingsAPI.GET("/subscription", subscriptionSettingsGetHandler(deps.Monitor))
	settingsAPI.PUT("/subscription", subscriptionSettingsUpdateHandler(deps.Monitor))
	settingsAPI.GET("/javdb", javdbAccountHandler(deps.JavDB))
	settingsAPI.POST("/javdb/captcha", javdbCaptchaHandler(deps.JavDB))
	settingsAPI.POST("/javdb", javdbAccountUpdateHandler(deps.JavDB))
	settingsAPI.DELETE("/javdb", javdbAccountClearHandler(deps.JavDB))
	if deps.Bridge != nil {
		settingsAPI.GET("/bridge", bridgeSettingsHandler(deps.Bridge, deps.PublicURL))
		settingsAPI.PUT("/bridge", bridgeSettingsUpdateHandler(deps.Bridge, deps.PublicURL))
		settingsAPI.POST("/bridge/token", bridgeRotateTokenHandler(deps.Bridge, deps.PublicURL))
		settingsAPI.DELETE("/bridge/ignored", bridgeClearIgnoredHandler(deps.Bridge))
	}
	if deps.Notify != nil {
		settingsAPI.GET("/notify", notifyConfigHandler(deps.Notify))
		settingsAPI.PUT("/notify", notifyUpdateHandler(deps.Notify))
		settingsAPI.POST("/notify/test", notifyTestHandler(deps.Notify))
		settingsAPI.GET("/notify/bot", notifyBotStatusHandler(deps.TelegramBot))
	}

	protected.GET("/library/movies", libraryMoviesHandler(deps.Library))
	protected.GET("/library/audit", noStore(), libraryAuditHandler(deps.Library))
	protected.POST("/library/audit/files/delete", libraryDeleteAuditFilesHandler(deps.Library))
	protected.GET("/library/insights", noStore(), libraryInsightsHandler(deps.Library))
	protected.GET("/library/upgrades", noStore(), libraryUpgradesHandler(deps.Library))
	protected.DELETE("/library/upgrades", libraryUpgradeClearHandler(deps.Library))
	protected.DELETE("/library/upgrades/:id", libraryUpgradeCancelHandler(deps.Library))
	protected.GET("/library/random", noStore(), libraryRandomHandler(deps.Library))
	protected.GET("/library/subtitles/batch", noStore(), librarySubtitleBatchStateHandler(deps.Library))
	protected.POST("/library/subtitles/batch", librarySubtitleBatchStartHandler(deps.Library))
	protected.DELETE("/library/subtitles/batch", librarySubtitleBatchCancelHandler(deps.Library))
	protected.GET("/library/movies/:id", libraryMovieHandler(deps.Library))
	protected.DELETE("/library/movies/:id", libraryMovieDeleteHandler(deps.Library))
	protected.POST("/library/movies/:id/files/keep", libraryKeepFileHandler(deps.Library))
	protected.POST("/library/movies/:id/upgrade", libraryMovieUpgradeHandler(deps.Library, deps.Offline, deps.Bridge))
	protected.POST("/library/movies/:id/scrape", libraryMovieScrapeHandler(deps.Library))
	protected.GET("/library/movies/:id/previews/:index", libraryPreviewHandler(deps.Library, deps.Metadata))
	protected.POST("/library/scan", libraryScanHandler(deps.Library, deps.Emby))
	protected.POST("/library/rebuild", libraryRebuildHandler(deps.Library))
	protected.GET("/library/artwork/:key", libraryArtworkHandler(deps.Artwork))
	protected.GET("/library/movies/:id/play", noStore(), playInfoHandler(deps.Playback))
	protected.PUT("/library/movies/:id/progress", saveProgressHandler(deps.Playback))
	protected.DELETE("/library/movies/:id/progress", clearProgressHandler(deps.Playback))
	protected.PUT("/library/movies/:id/played", markPlayedHandler(deps.Playback))
	protected.GET("/library/continue", noStore(), continueWatchingHandler(deps.Playback))
	protected.GET("/library/movies/:id/subtitles/:subtitleID", noStore(), subtitleTrackHandler(deps.Subtitles))
	protected.GET("/library/movies/:id/subtitle-search", noStore(), subtitleSearchHandler(deps.Subtitles))
	protected.GET("/library/movies/:id/subtitle-search/:index", noStore(), subtitleFetchHandler(deps.Subtitles))

	protected.GET("/library/facets", noStore(), libraryFacetsHandler(deps.Collections))
	protected.GET("/actors/avatar", actorAvatarHandler(deps.Avatars))
	protected.GET("/library/movies/:id/collections", noStore(), movieCollectionsHandler(deps.Collections))
	collectionsAPI := protected.Group("/collections", noStore())
	collectionsAPI.GET("", collectionListHandler(deps.Collections))
	collectionsAPI.POST("", collectionCreateHandler(deps.Collections))
	collectionsAPI.PATCH("/:id", collectionRenameHandler(deps.Collections))
	collectionsAPI.DELETE("/:id", collectionDeleteHandler(deps.Collections))
	collectionsAPI.PUT("/:id/movies/:movieID", collectionAddHandler(deps.Collections))
	collectionsAPI.DELETE("/:id/movies/:movieID", collectionRemoveHandler(deps.Collections))

	hls := newHLSSigner()
	protected.GET("/play/file/:fileID", noStore(), playStreamHandler(deps.STRM))
	protected.GET("/play/file/:fileID/transcodes", noStore(), transcodesHandler(deps.Transcoder, hls))
	protected.GET("/play/hls", hlsProxyHandler(deps.Transcoder, hls))

	protected.GET("/organize/log", noStore(), organizeLogHandler(deps.Organize))
	protected.POST("/organize/run", organizeRunHandler(deps.Organize))
	protected.GET("/organize/actors", noStore(), organizeActorsHandler(deps.Organize))
	protected.POST("/organize/actors/merge", organizeMergeActorsHandler(deps.Organize))
	if deps.ActorLinks != nil {
		protected.GET("/organize/actors/link", noStore(), actorLinkStatusHandler(deps.ActorLinks))
		protected.POST("/organize/actors/link", actorLinkStartHandler(deps.ActorLinks))
	}
	protected.GET("/organize/failed", noStore(), organizeFailedHandler(deps.Organize))
	protected.DELETE("/organize/failed", organizeDeleteFailedHandler(deps.Organize))
	protected.POST("/organize/retry", organizeRetryHandler(deps.Organize))

	protected.GET("/tasks", noStore(), tasksHandler(deps.Tasks))
	protected.POST("/tasks/:id/retry", taskRetryHandler(deps.Tasks))
	protected.PUT("/tasks/library-control", taskLibraryControlHandler(deps.Tasks))
	protected.GET("/tasks/events", taskEventsHandler(deps.Tasks))
	protected.GET("/offline/tasks", noStore(), offlineActivityHandler(deps.Offline))
	protected.POST("/offline/manual", offlineManualHandler(deps.Offline))
	protected.GET("/offline/blacklist", noStore(), offlineBlacklistHandler(deps.Offline))
	protected.DELETE("/offline/blacklist", offlineClearBlacklistHandler(deps.Offline))
	protected.DELETE("/offline/blacklist/:hash", offlineRemoveBlacklistHandler(deps.Offline))
	protected.POST("/offline/tasks/:id/cancel", offlineControlHandler(deps.Offline, false))
	protected.POST("/offline/tasks/:id/next", offlineControlHandler(deps.Offline, true))

	subscriptionsAPI := protected.Group("/subscriptions", noStore())
	subscriptionsAPI.GET("", subscriptionListHandler(deps.Monitor))
	subscriptionsAPI.GET("/targets", subscriptionTargetsHandler(deps.Monitor))
	subscriptionsAPI.POST("", subscriptionCreateHandler(deps.Monitor))
	subscriptionsAPI.PATCH("/:id", subscriptionUpdateHandler(deps.Monitor))
	subscriptionsAPI.DELETE("/:id", subscriptionRemoveHandler(deps.Monitor))
	subscriptionsAPI.POST("/:id/enqueue", subscriptionEnqueueSingleHandler(deps.Monitor))
	subscriptionsAPI.POST("/enqueue", subscriptionEnqueueBatchHandler(deps.Monitor))
	subscriptionsAPI.GET("/actors/feed", subscriptionActorFeedHandler(deps.Monitor))
	subscriptionsAPI.GET("/actors/:id/feed", subscriptionActorFeedHandler(deps.Monitor))

	protected.GET("/discover/movies", discoverBrowseHandler(deps.Catalogue))
	protected.POST("/discover/movie-states", noStore(), discoverMovieStatesHandler(deps.Catalogue))
	protected.GET("/discover/viewed", noStore(), discoverViewedHandler(deps.Library))
	protected.POST("/discover/viewed", discoverAddViewedHandler(deps.Library))
	protected.GET("/discover/search", discoverSearchHandler(deps.Catalogue))
	protected.GET("/discover/tags", discoverTagsHandler(deps.Catalogue))
	protected.GET("/discover/movies/:id", discoverMovieHandler(deps.Catalogue))
	protected.GET("/discover/movies/resolve", discoverResolveMovieHandler(deps.Catalogue))
	protected.GET("/discover/movies/:id/magnets", discoverMagnetsHandler(deps.Catalogue))
	protected.POST("/discover/movies/:id/offline", offlineAddHandler(deps.Offline))
	protected.GET("/image", imageHandler(deps.Catalogue))

	panAPI := protected.Group("/pan", noStore())
	panAPI.GET("/account", panAccountHandler(deps.Drive))
	panAPI.DELETE("/account", panDisconnectHandler(deps.Drive))
	panAPI.POST("/login", panBeginLoginHandler(deps.Drive))
	panAPI.GET("/login/:id", panLoginStatusHandler(deps.Drive))
	panAPI.GET("/files", panFilesHandler(deps.Drive))
	panAPI.PUT("/directory", panSelectDirectoryHandler(deps.Drive))
	panAPI.DELETE("/directory", panClearDirectoryHandler(deps.Drive))

	if deps.Frontend != nil {
		installFrontend(router, deps.Frontend)
	}
	return router
}

// Vite's default output names contain an eight-character content hash.
var hashedFrontendAsset = regexp.MustCompile(`^assets/.+-[A-Za-z0-9_-]{8}\.[^/]+$`)

func installFrontend(router *gin.Engine, frontend fs.FS) {
	// The home-screen app manifest; Go has no type for it built in.
	_ = mime.AddExtensionType(".webmanifest", "application/manifest+json")
	fileServer := http.FileServer(http.FS(frontend))
	compressed := &sync.Map{}
	indexHTML, indexErr := fs.ReadFile(frontend, "index.html")
	serveIndex := func(c *gin.Context) {
		if indexErr != nil {
			c.AbortWithStatus(http.StatusNotFound)
			return
		}
		http.ServeContent(c.Writer, c.Request, "index.html", time.Time{}, bytes.NewReader(indexHTML))
	}
	router.NoRoute(func(c *gin.Context) {
		if c.Request.URL.Path == "/api" || strings.HasPrefix(c.Request.URL.Path, "/api/") {
			c.Error(domain.E(domain.KindNotFound, "not found", nil))
			return
		}
		c.Header("Cache-Control", "no-cache")
		if c.Request.Method != http.MethodGet && c.Request.Method != http.MethodHead {
			c.Header("Allow", "GET, HEAD")
			c.AbortWithStatus(http.StatusMethodNotAllowed)
			return
		}

		requestedPath := strings.TrimSuffix(strings.TrimPrefix(c.Request.URL.Path, "/"), "/")
		if requestedPath == "" || requestedPath == "index.html" {
			serveIndex(c)
			return
		}
		if !fs.ValidPath(requestedPath) {
			c.AbortWithStatus(http.StatusNotFound)
			return
		}
		if info, err := fs.Stat(frontend, requestedPath); err == nil {
			if info.IsDir() {
				c.AbortWithStatus(http.StatusNotFound)
				return
			}
			if hashedFrontendAsset.MatchString(requestedPath) {
				c.Header("Cache-Control", "public, max-age=31536000, immutable")
				if serveCompressed(c, frontend, requestedPath, compressed) {
					return
				}
			}
			fileServer.ServeHTTP(c.Writer, c.Request)
			return
		}
		// Missing assets must not receive an HTML response or immutable caching.
		if requestedPath == "assets" || strings.HasPrefix(requestedPath, "assets/") || path.Ext(requestedPath) != "" {
			c.AbortWithStatus(http.StatusNotFound)
			return
		}

		serveIndex(c)
	})
}

// compressible are the built asset types worth sending gzipped; fonts and
// images are compressed already.
var compressible = map[string]bool{".js": true, ".css": true, ".svg": true, ".json": true}

// serveCompressed sends a gzipped copy of a built script or stylesheet,
// compressed once on first request, to clients that accept it.
func serveCompressed(c *gin.Context, frontend fs.FS, name string, cache *sync.Map) bool {
	if !compressible[path.Ext(name)] || !strings.Contains(c.GetHeader("Accept-Encoding"), "gzip") {
		return false
	}
	body, ok := cache.Load(name)
	if !ok {
		raw, err := fs.ReadFile(frontend, name)
		if err != nil {
			return false
		}
		var buffer bytes.Buffer
		writer, _ := gzip.NewWriterLevel(&buffer, gzip.BestCompression)
		_, _ = writer.Write(raw)
		_ = writer.Close()
		body, _ = cache.LoadOrStore(name, buffer.Bytes())
	}
	c.Header("Content-Encoding", "gzip")
	c.Header("Vary", "Accept-Encoding")
	c.Data(http.StatusOK, mime.TypeByExtension(path.Ext(name)), body.([]byte))
	return true
}

func securityHeadersMiddleware() gin.HandlerFunc {
	return func(c *gin.Context) {
		c.Header("X-Content-Type-Options", "nosniff")
		c.Header("X-Frame-Options", "DENY")
		c.Header("Referrer-Policy", "strict-origin-when-cross-origin")
		c.Next()
	}
}
