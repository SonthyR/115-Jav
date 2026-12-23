package api

import (
	"context"
	"net/http"
	"net/url"
	"strconv"
	"strings"

	"github.com/gin-gonic/gin"
	"github.com/ppxb/miyabi/internal/bridge"
	"github.com/ppxb/miyabi/internal/domain"
	lib "github.com/ppxb/miyabi/internal/library"
	"github.com/ppxb/miyabi/internal/monitor"
	"github.com/ppxb/miyabi/internal/organize"
)

type BridgeManager interface {
	Status() bridge.Status
	VerifyToken(token string) bool
	UpdateConfig(ctx context.Context, enabled *bool, serverURL *string, magnetPrefer *string) (bridge.Status, error)
	RotateToken(ctx context.Context) (bridge.Status, error)
	SetIgnored(ctx context.Context, code string, ignored bool) (int, error)
	ClearIgnored(ctx context.Context) error
	IgnoredList() []string
	LookupStates(ctx context.Context, items []bridge.LookupItem) ([]bridge.MovieState, error)
	ActorStats(ctx context.Context, actorID, name string) (bridge.ActorStats, error)
	SearchSubtitles(ctx context.Context, code string, uncensored bool) (bridge.SubtitleSearchResponse, error)
	DownloadSubtitle(ctx context.Context, code string, index int, uncensored bool) (string, []byte, error)
	RenderUserscript(serverURL string) string
}

type directOfflineAdder interface {
	AddDirect(ctx context.Context, movieID, code, hash string) (domain.OfflineSubmission, error)
}

type directURLOfflineAdder interface {
	AddDirectURL(ctx context.Context, movieID, code, rawURL string) (domain.OfflineSubmission, error)
}

type bridgeSettingsResponse struct {
	bridge.Status
	EffectiveServerURL string `json:"effective_server_url"`
	ScriptURL          string `json:"script_url"`
	Version            string `json:"version"`
}

func resolveBridgeServerURL(c *gin.Context, configured, publicURL string) string {
	if base := strings.TrimRight(strings.TrimSpace(configured), "/"); base != "" {
		return base
	}
	if base := strings.TrimRight(strings.TrimSpace(publicURL), "/"); base != "" {
		return base
	}
	scheme := "http"
	if c.Request.TLS != nil || strings.EqualFold(c.GetHeader("X-Forwarded-Proto"), "https") {
		scheme = "https"
	}
	host := c.GetHeader("X-Forwarded-Host")
	if host == "" {
		host = c.Request.Host
	}
	if host == "" {
		return ""
	}
	return scheme + "://" + host
}

func buildBridgeSettingsResponse(c *gin.Context, st bridge.Status, publicURL string) bridgeSettingsResponse {
	effective := resolveBridgeServerURL(c, st.ServerURL, publicURL)
	scriptURL := ""
	if effective != "" && st.Token != "" {
		scriptURL = effective + "/api/bridge/115-jav.user.js?token=" + url.QueryEscape(st.Token)
	}
	return bridgeSettingsResponse{
		Status:             st,
		EffectiveServerURL: effective,
		ScriptURL:          scriptURL,
		Version:            bridge.ScriptVersion,
	}
}

func bridgeSettingsHandler(mgr BridgeManager, publicURL string) gin.HandlerFunc {
	return func(c *gin.Context) {
		respond(c, buildBridgeSettingsResponse(c, mgr.Status(), publicURL), nil)
	}
}

func bridgeSettingsUpdateHandler(mgr BridgeManager, publicURL string) gin.HandlerFunc {
	return func(c *gin.Context) {
		input, ok := bindJSON[struct {
			Enabled      *bool   `json:"enabled"`
			ServerURL    *string `json:"server_url"`
			MagnetPrefer *string `json:"magnet_prefer"`
		}](c)
		if !ok {
			return
		}
		st, err := mgr.UpdateConfig(c.Request.Context(), input.Enabled, input.ServerURL, input.MagnetPrefer)
		if err != nil {
			c.Error(err)
			return
		}
		respond(c, buildBridgeSettingsResponse(c, st, publicURL), nil)
	}
}

func bridgePreferencesUpdateHandler(mgr BridgeManager) gin.HandlerFunc {
	return func(c *gin.Context) {
		input, ok := bindJSON[struct {
			MagnetPrefer string `json:"magnet_prefer" binding:"required"`
		}](c)
		if !ok {
			return
		}
		st, err := mgr.UpdateConfig(c.Request.Context(), nil, nil, &input.MagnetPrefer)
		if err != nil {
			c.Error(err)
			return
		}
		respond(c, gin.H{"magnet_prefer": st.MagnetPrefer}, nil)
	}
}

func bridgeRotateTokenHandler(mgr BridgeManager, publicURL string) gin.HandlerFunc {
	return func(c *gin.Context) {
		st, err := mgr.RotateToken(c.Request.Context())
		if err != nil {
			c.Error(err)
			return
		}
		respond(c, buildBridgeSettingsResponse(c, st, publicURL), nil)
	}
}

func bridgeClearIgnoredHandler(mgr BridgeManager) gin.HandlerFunc {
	return func(c *gin.Context) {
		respond(c, gin.H{"cleared": true}, mgr.ClearIgnored(c.Request.Context()))
	}
}

func bridgeCORSMiddleware() gin.HandlerFunc {
	return func(c *gin.Context) {
		if origin := c.GetHeader("Origin"); origin != "" {
			c.Header("Access-Control-Allow-Origin", origin)
			c.Header("Vary", "Origin")
			c.Header("Access-Control-Allow-Headers", "Authorization, Content-Type")
			c.Header("Access-Control-Allow-Methods", "GET, POST, PUT, DELETE, OPTIONS")
		}
		if c.Request.Method == http.MethodOptions {
			c.AbortWithStatus(http.StatusNoContent)
			return
		}
		c.Next()
	}
}

func bridgeAuthMiddleware(mgr BridgeManager) gin.HandlerFunc {
	return func(c *gin.Context) {
		token := extractBridgeToken(c)
		if !mgr.VerifyToken(token) {
			c.AbortWithStatusJSON(http.StatusUnauthorized, gin.H{
				"error": "油猴桥接令牌无效或桥接功能已关闭",
				"code":  "BRIDGE_UNAUTHORIZED",
			})
			return
		}
		c.Next()
	}
}

func extractBridgeToken(c *gin.Context) string {
	auth := strings.TrimSpace(c.GetHeader("Authorization"))
	if len(auth) > 7 && strings.EqualFold(auth[:7], "Bearer ") {
		return strings.TrimSpace(auth[7:])
	}
	return strings.TrimSpace(c.Query("token"))
}

// bridgeUserscriptHandler serves the dynamically configured Tampermonkey script.
// It accepts either the bridge token (for Tampermonkey @updateURL) or an active
// web session cookie (for one-click install from Settings).
func bridgeUserscriptHandler(mgr BridgeManager, gate AccessGate, publicURL string) gin.HandlerFunc {
	return func(c *gin.Context) {
		authorized := mgr.VerifyToken(extractBridgeToken(c))
		if !authorized {
			if !gate.Enabled() {
				authorized = true
			} else if cookie := extractToken(c); cookie != "" && gate.VerifyToken(cookie) == nil {
				authorized = true
			}
		}
		if !authorized {
			c.AbortWithStatusJSON(http.StatusUnauthorized, gin.H{
				"error": "需要登录后或携带有效桥接令牌下载油猴脚本",
				"code":  "BRIDGE_UNAUTHORIZED",
			})
			return
		}
		server := resolveBridgeServerURL(c, "", publicURL)
		body := mgr.RenderUserscript(server)
		c.Header("Cache-Control", "no-store")
		c.Header("Content-Disposition", `inline; filename="115-jav.user.js"`)
		c.Data(http.StatusOK, "application/javascript; charset=utf-8", []byte(body))
	}
}

func bridgePingHandler(deps Dependencies) gin.HandlerFunc {
	return func(c *gin.Context) {
		connected115 := false
		if deps.Drive != nil {
			if account, err := deps.Drive.Account(c.Request.Context()); err == nil && account.Connected {
				connected115 = true
			}
		}
		respond(c, gin.H{
			"ok":            true,
			"version":       bridge.ScriptVersion,
			"lite":          deps.Lite,
			"connected_115": connected115,
			"magnet_prefer": deps.Bridge.Status().MagnetPrefer,
		}, nil)
	}
}

func bridgeStatesHandler(mgr BridgeManager) gin.HandlerFunc {
	return func(c *gin.Context) {
		input, ok := bindJSON[struct {
			Items []bridge.LookupItem `json:"items" binding:"required,max=200"`
		}](c)
		if !ok {
			return
		}
		states, err := mgr.LookupStates(c.Request.Context(), input.Items)
		if err != nil {
			c.Error(err)
			return
		}
		respond(c, gin.H{"items": states}, nil)
	}
}

func bridgeActorHandler(mgr BridgeManager) gin.HandlerFunc {
	return func(c *gin.Context) {
		stats, err := mgr.ActorStats(c.Request.Context(), c.Query("id"), c.Query("name"))
		respond(c, stats, err)
	}
}

type ltxHintMarker interface {
	MarkPendingLTX(context.Context, string)
}

func bridgeOfflineAddHandler(mgr OfflineManager, catalogueMgr CatalogueManager, orgMgr OrganizeManager) gin.HandlerFunc {
	return func(c *gin.Context) {
		input, ok := bindJSON[struct {
			JavDBID string `json:"javdb_id" binding:"max=64"`
			Code    string `json:"code" binding:"max=64"`
			Hash    string `json:"hash" binding:"omitempty,len=40,hexadecimal"`
			URL     string `json:"url" binding:"omitempty,max=4096"`
			LTX     bool   `json:"ltx"`
		}](c)
		if !ok {
			return
		}
		if input.LTX && strings.TrimSpace(input.Code) != "" {
			if marker, ok := orgMgr.(ltxHintMarker); ok {
				marker.MarkPendingLTX(c.Request.Context(), input.Code)
			}
		}
		javdbID := strings.TrimSpace(input.JavDBID)
		if javdbID == "" && strings.TrimSpace(input.Code) != "" && catalogueMgr != nil {
			if resolved, err := catalogueMgr.ResolveMovieID(c.Request.Context(), strings.TrimSpace(input.Code)); err == nil && resolved != "" {
				javdbID = resolved
			}
		}
		if strings.TrimSpace(input.URL) != "" {
			if directURL, ok := mgr.(directURLOfflineAdder); ok {
				sub, err := directURL.AddDirectURL(c.Request.Context(), javdbID, input.Code, input.URL)
				accepted(c, sub, err)
				return
			}
		}
		if input.Hash != "" {
			if direct, ok := mgr.(directOfflineAdder); ok {
				sub, err := direct.AddDirect(c.Request.Context(), javdbID, input.Code, input.Hash)
				accepted(c, sub, err)
				return
			}
		}
		if javdbID == "" {
			c.Error(domain.E(domain.KindInvalid, "缺少 JavDB 影片编号或磁力链接", nil))
			return
		}
		sub, err := mgr.Add(c.Request.Context(), javdbID, input.Hash)
		accepted(c, sub, err)
	}
}

func bridgeUpgradeHandler(library LibraryManager, offlineMgr OfflineManager, bridgeMgr BridgeManager, orgMgr OrganizeManager) gin.HandlerFunc {
	return func(c *gin.Context) {
		upgrader, ok := library.(libraryUpgrader)
		if !ok {
			c.Error(domain.E(domain.KindNotFound, "不支持洗版升级", nil))
			return
		}
		input, ok := bindJSON[struct {
			JavDBID string `json:"javdb_id" binding:"max=64"`
			Code    string `json:"code" binding:"max=64"`
			Hash    string `json:"hash" binding:"omitempty,len=40,hexadecimal"`
			URL     string `json:"url" binding:"omitempty,max=4096"`
			Note    string `json:"note" binding:"omitempty,max=120"`
			LTX     bool   `json:"ltx"`
		}](c)
		if !ok {
			return
		}
		note := strings.TrimSpace(input.Note)
		if note == "" {
			note = "JavDB 油猴一键洗版"
		}
		ticket, err := upgrader.RegisterUpgrade(c.Request.Context(), 0, input.JavDBID, input.Code, note)
		if err != nil {
			c.Error(err)
			return
		}
		if input.LTX || strings.Contains(strings.ToUpper(note), "LTX") {
			if marker, ok := orgMgr.(ltxHintMarker); ok {
				marker.MarkPendingLTX(c.Request.Context(), ticket.Code)
			}
		}
		javdbID := strings.TrimSpace(input.JavDBID)
		if javdbID == "" {
			javdbID = ticket.JavDBID
		}
		prefer := "hd_sub"
		if bridgeMgr != nil {
			prefer = bridgeMgr.Status().MagnetPrefer
		}
		sub, err := submitUpgradeOffline(c.Request.Context(), offlineMgr, javdbID, ticket, input.Hash, input.URL, prefer)
		if err != nil {
			_ = upgrader.CancelUpgrade(c.Request.Context(), ticket.ID)
			c.Error(err)
			return
		}
		accepted(c, gin.H{"upgrade": ticket, "submission": sub}, nil)
	}
}

func bridgeSubscriptionCreateHandler(mgr SubscriptionManager) gin.HandlerFunc {
	return func(c *gin.Context) {
		input, ok := bindJSON[struct {
			Kind     string `json:"kind" binding:"required,oneof=movie actor"`
			TargetID string `json:"target_id" binding:"required,max=64"`
			Title    string `json:"title" binding:"max=200"`
		}](c)
		if !ok {
			return
		}
		var item monitor.Item
		var err error
		if input.Kind == "actor" {
			item, err = mgr.AddActor(c.Request.Context(), input.TargetID, monitor.AddActorOptions{Title: input.Title})
		} else {
			item, err = mgr.AddMovie(c.Request.Context(), input.TargetID, monitor.AddMovieOptions{})
		}
		created(c, item, err)
	}
}

func bridgeMagnetsHandler(catalogue CatalogueManager) gin.HandlerFunc {
	return func(c *gin.Context) {
		uri, ok := bindURI[movieURI](c)
		if !ok {
			return
		}
		magnets, err := catalogue.Magnets(c.Request.Context(), uri.ID)
		respond(c, magnets, err)
	}
}

func bridgeSubtitlesHandler(mgr BridgeManager) gin.HandlerFunc {
	return func(c *gin.Context) {
		uncensored := c.Query("uncensored") == "1" || strings.EqualFold(c.Query("uncensored"), "true")
		res, err := mgr.SearchSubtitles(c.Request.Context(), c.Query("code"), uncensored)
		respond(c, res, err)
	}
}

func bridgeIgnoredHandler(mgr BridgeManager) gin.HandlerFunc {
	return func(c *gin.Context) {
		input, ok := bindJSON[struct {
			Code    string `json:"code" binding:"required,max=64"`
			Ignored bool   `json:"ignored"`
		}](c)
		if !ok {
			return
		}
		count, err := mgr.SetIgnored(c.Request.Context(), input.Code, input.Ignored)
		respond(c, gin.H{"ignored_count": count}, err)
	}
}

func bridgeIgnoredListHandler(mgr BridgeManager) gin.HandlerFunc {
	return func(c *gin.Context) {
		respond(c, gin.H{"items": mgr.IgnoredList()}, nil)
	}
}

func bridgeLibrarySearchHandler(library LibraryManager) gin.HandlerFunc {
	return func(c *gin.Context) {
		if library == nil {
			respond(c, gin.H{"movies": []lib.Movie{}, "total": 0}, nil)
			return
		}
		q := strings.TrimSpace(c.Query("q"))
		page, err := library.SearchMovies(c.Request.Context(), lib.MovieFilter{
			Page:  1,
			Limit: 12,
			Query: q,
			Sort:  "added",
		})
		if err != nil {
			c.Error(err)
			return
		}
		respond(c, gin.H{"movies": page.Movies, "total": page.Total}, nil)
	}
}

func bridgePlayInfoHandler(deps Dependencies) gin.HandlerFunc {
	return func(c *gin.Context) {
		if deps.Playback == nil {
			c.Error(domain.E(domain.KindNotFound, "播放服务不可用", nil))
			return
		}
		uri, ok := bindURI[libraryMovieURI](c)
		if !ok {
			return
		}
		info, err := deps.Playback.PlayInfo(c.Request.Context(), uri.ID)
		if err != nil {
			c.Error(err)
			return
		}
		base := resolveBridgeServerURL(c, deps.Bridge.Status().ServerURL, deps.PublicURL)
		token := deps.Bridge.Status().Token
		type bridgeFile struct {
			lib.PlayFile
			StreamURL string `json:"stream_url"`
		}
		files := make([]bridgeFile, len(info.Files))
		for i, f := range info.Files {
			streamURL := base + "/api/bridge/play/file/" + url.PathEscape(f.FileID) + "/" + url.PathEscape(f.Name) + "?token=" + url.QueryEscape(token)
			files[i] = bridgeFile{PlayFile: f, StreamURL: streamURL}
		}
		respond(c, gin.H{
			"files":     files,
			"subtitles": info.Subtitles,
			"progress":  info.Progress,
		}, nil)
	}
}

func bridgeSubtitleDownloadHandler(mgr BridgeManager) gin.HandlerFunc {
	return func(c *gin.Context) {
		idx, err := strconv.Atoi(c.Query("index"))
		if err != nil || idx < 0 {
			c.Error(domain.E(domain.KindInvalid, "无效的字幕序号", nil))
			return
		}
		uncensored := c.Query("uncensored") == "1" || strings.EqualFold(c.Query("uncensored"), "true")
		filename, body, err := mgr.DownloadSubtitle(c.Request.Context(), c.Query("code"), idx, uncensored)
		if err != nil {
			c.Error(err)
			return
		}
		c.Header("Content-Disposition", `attachment; filename="`+filename+`"`)
		c.Data(http.StatusOK, "text/plain; charset=utf-8", body)
	}
}

func bridgeSubtitleAttachHandler(player SubtitlePlayer) gin.HandlerFunc {
	return func(c *gin.Context) {
		if player == nil {
			c.Error(domain.E(domain.KindNotFound, "字幕服务不可用", nil))
			return
		}
		uri, ok := bindURI[libraryMovieURI](c)
		if !ok {
			return
		}
		input, ok := bindJSON[struct {
			Index int `json:"index" binding:"min=0"`
		}](c)
		if !ok {
			return
		}
		results, err := player.Search(c.Request.Context(), uri.ID)
		if err != nil {
			c.Error(err)
			return
		}
		if input.Index >= len(results) {
			c.Error(domain.E(domain.KindNotFound, "未找到对应的在线字幕候选", nil))
			return
		}
		if _, err := player.Fetch(c.Request.Context(), uri.ID, input.Index); err != nil {
			c.Error(err)
			return
		}
		respond(c, gin.H{"attached": true, "name": results[input.Index].Name}, nil)
	}
}

func bridgePreviewHandler(deps Dependencies) gin.HandlerFunc {
	return func(c *gin.Context) {
		if deps.Catalogue == nil {
			c.Error(domain.E(domain.KindNotFound, "目录服务不可用", nil))
			return
		}
		uri, ok := bindURI[movieURI](c)
		if !ok {
			return
		}
		detail, err := deps.Catalogue.MovieDetail(c.Request.Context(), uri.ID)
		if err != nil {
			c.Error(err)
			return
		}
		base := resolveBridgeServerURL(c, deps.Bridge.Status().ServerURL, deps.PublicURL)
		token := deps.Bridge.Status().Token
		proxy := func(raw string) string {
			if raw == "" {
				return ""
			}
			return base + "/api/bridge/image?token=" + url.QueryEscape(token) + "&url=" + url.QueryEscape(raw)
		}
		previews := make([]string, 0, min(len(detail.PreviewImages), 6))
		for _, p := range detail.PreviewImages {
			if len(previews) >= 6 {
				break
			}
			raw := p.Thumbnail
			if raw == "" {
				raw = p.Original
			}
			if raw != "" {
				previews = append(previews, proxy(raw))
			}
		}
		actors := make([]string, 0, len(detail.Actors))
		for _, a := range detail.Actors {
			if a.Name != "" {
				actors = append(actors, a.Name)
			}
		}
		respond(c, gin.H{
			"id":           detail.ID,
			"code":         detail.Code,
			"title":        detail.Title,
			"release_date": detail.ReleaseDate,
			"duration":     detail.Duration,
			"rating":       detail.Rating,
			"cover":        proxy(detail.Cover),
			"previews":     previews,
			"actors":       actors,
		}, nil)
	}
}

func bridgeActivityHandler(deps Dependencies) gin.HandlerFunc {
	return func(c *gin.Context) {
		offlineTasks := []domain.OfflineSubmission{}
		if deps.Offline != nil {
			if activity, err := deps.Offline.Activity(c.Request.Context()); err == nil {
				offlineTasks = activity.Tasks
			}
		}
		logs := []organize.Entry{}
		if deps.Organize != nil {
			if entries, err := deps.Organize.Log(c.Request.Context()); err == nil {
				if len(entries) > 10 {
					entries = entries[:10]
				}
				logs = entries
			}
		}
		respond(c, gin.H{
			"lite":         deps.Lite,
			"offline":      offlineTasks,
			"organize_log": logs,
		}, nil)
	}
}
