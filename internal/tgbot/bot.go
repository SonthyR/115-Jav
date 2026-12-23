package tgbot

import (
	"context"
	"fmt"
	"html"
	"log/slog"
	"net/url"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/ppxb/miyabi/internal/bridge"
	"github.com/ppxb/miyabi/internal/catalogue"
	"github.com/ppxb/miyabi/internal/codeid"
	"github.com/ppxb/miyabi/internal/domain"
	"github.com/ppxb/miyabi/internal/drive"
	"github.com/ppxb/miyabi/internal/library"
	"github.com/ppxb/miyabi/internal/magnet"
	"github.com/ppxb/miyabi/internal/monitor"
	"github.com/ppxb/miyabi/internal/netx"
	"github.com/ppxb/miyabi/internal/notify"
	"github.com/ppxb/miyabi/internal/offline"
	"github.com/ppxb/miyabi/internal/organize"
	"github.com/ppxb/miyabi/internal/subtitle"
)

// Status describes the live Telegram Bot connection state shown in Web Settings.
type Status struct {
	Enabled     bool       `json:"enabled"`
	Running     bool       `json:"running"`
	Connected   bool       `json:"connected"`
	BotUsername string     `json:"bot_username,omitempty"`
	LastError   string     `json:"last_error,omitempty"`
	LastPollAt  *time.Time `json:"last_poll_at,omitempty"`
}

// Deps groups the backend services controlled by the Telegram Bot.
type Deps struct {
	Logger    *slog.Logger
	Proxy     *netx.ProxyManager
	Notify    *notify.Service
	Catalogue *catalogue.Service
	Offline   *offline.Service
	Library   *library.Service
	Monitor   *monitor.Service
	Organize  *organize.Service
	Drive     *drive.Drive
	Subtitles *subtitle.Player
	Bridge    *bridge.Service
	PublicURL string
	BaseURL   string // optional override for tests
}

// Bot provides an interactive two-way Telegram Bot over Long Polling.
type Bot struct {
	deps    Deps
	logger  *slog.Logger
	tg      *tgClient
	actions *actionStore
	reload  chan struct{}

	statusMu sync.RWMutex
	status   Status
}

func New(deps Deps) *Bot {
	logger := deps.Logger
	if logger == nil {
		logger = slog.Default()
	}
	return &Bot{
		deps:    deps,
		logger:  logger,
		tg:      newTGClient(deps.Proxy, deps.BaseURL),
		actions: newActionStore(),
		reload:  make(chan struct{}, 1),
	}
}

// Reload signals the polling loop to re-read notification/bot settings immediately.
func (b *Bot) Reload() {
	select {
	case b.reload <- struct{}{}:
	default:
	}
}

// Status returns a snapshot of the live Bot connection state.
func (b *Bot) Status() Status {
	b.statusMu.RLock()
	defer b.statusMu.RUnlock()
	return b.status
}

func (b *Bot) setStatus(fn func(*Status)) {
	b.statusMu.Lock()
	fn(&b.status)
	b.statusMu.Unlock()
}

// Run polls Telegram updates until ctx is cancelled, automatically reacting to
// live config updates and transient network errors with exponential backoff.
func (b *Bot) Run(ctx context.Context) {
	var (
		activeToken string
		offset      int64
		backoff     = 2 * time.Second
	)
	for {
		if ctx.Err() != nil {
			b.setStatus(func(s *Status) {
				s.Running = false
				s.Connected = false
			})
			return
		}

		cfg := b.deps.Notify.Config()
		if !cfg.TelegramBotEnabled || cfg.TelegramBotToken == "" {
			activeToken = ""
			b.setStatus(func(s *Status) {
				s.Enabled = false
				s.Running = false
				s.Connected = false
				s.BotUsername = ""
				s.LastError = ""
			})
			select {
			case <-ctx.Done():
				return
			case <-b.reload:
				continue
			case <-time.After(15 * time.Second):
				continue
			}
		}

		b.setStatus(func(s *Status) {
			s.Enabled = true
			s.Running = true
		})

		if activeToken != cfg.TelegramBotToken {
			me, err := b.tg.getMe(ctx, cfg.TelegramBotToken)
			if err != nil {
				if ctx.Err() != nil {
					return
				}
				b.setStatus(func(s *Status) {
					s.Connected = false
					s.LastError = "连接 Telegram 失败：" + err.Error()
				})
				b.logger.WarnContext(ctx, "telegram bot getMe failed", "error", err)
				if !sleepOrReload(ctx, b.reload, backoff) {
					return
				}
				backoff = min(backoff*2, 30*time.Second)
				continue
			}
			activeToken = cfg.TelegramBotToken
			offset = 0
			backoff = 2 * time.Second
			b.setStatus(func(s *Status) {
				s.Connected = true
				s.BotUsername = me.Username
				s.LastError = ""
			})
			b.logger.InfoContext(ctx, "telegram bot connected", "username", me.Username)
			_ = b.tg.setMyCommands(ctx, activeToken, defaultBotCommands())
		}

		pollCtx, cancelPoll := context.WithCancel(ctx)
		go func() {
			select {
			case <-b.reload:
				cancelPoll()
			case <-pollCtx.Done():
			}
		}()

		updates, err := b.tg.getUpdates(pollCtx, activeToken, offset)
		cancelPoll()

		if err != nil {
			if ctx.Err() != nil {
				return
			}
			// Config reload interrupted long poll cleanly — loop immediately.
			select {
			case <-b.reload:
				continue
			default:
			}
			if pollCtx.Err() != nil && ctx.Err() == nil {
				continue
			}
			b.setStatus(func(s *Status) {
				s.Connected = false
				s.LastError = "拉取消息失败：" + err.Error()
			})
			b.logger.WarnContext(ctx, "telegram bot getUpdates failed", "error", err)
			if !sleepOrReload(ctx, b.reload, backoff) {
				return
			}
			backoff = min(backoff*2, 30*time.Second)
			continue
		}

		backoff = 2 * time.Second
		now := time.Now()
		b.setStatus(func(s *Status) {
			s.Connected = true
			s.LastError = ""
			s.LastPollAt = &now
		})

		for _, upd := range updates {
			if upd.UpdateID >= offset {
				offset = upd.UpdateID + 1
			}
			go b.handleUpdateSafe(ctx, activeToken, cfg, upd)
		}
	}
}

func sleepOrReload(ctx context.Context, reload <-chan struct{}, d time.Duration) bool {
	timer := time.NewTimer(d)
	defer timer.Stop()
	select {
	case <-ctx.Done():
		return false
	case <-reload:
		return true
	case <-timer.C:
		return true
	}
}

func defaultBotCommands() []botCommand {
	return []botCommand{
		{Command: "status", Description: "系统总览、115空间与离线进度"},
		{Command: "tasks", Description: "活跃离线任务（支持换源/取消）"},
		{Command: "random", Description: "今天看什么（随机抽片）"},
		{Command: "organize", Description: "立即整理 115 整理前目录"},
		{Command: "failed", Description: "查看与重试整理失败项"},
		{Command: "s", Description: "搜索 JavDB 与片库，如 /s SSIS-001"},
		{Command: "lib", Description: "搜索本地已入库影片"},
		{Command: "sub", Description: "查看或管理订阅列表"},
		{Command: "stats", Description: "片库数据画像速览"},
		{Command: "id", Description: "查看当前聊天 Chat ID"},
		{Command: "help", Description: "查看全部用法说明"},
	}
}

func (b *Bot) isAuthorized(cfg notify.Config, chatID, userID int64) bool {
	chatStr := strconv.FormatInt(chatID, 10)
	userStr := strconv.FormatInt(userID, 10)
	if cfg.TelegramChatID != "" && (cfg.TelegramChatID == chatStr || cfg.TelegramChatID == userStr) {
		return true
	}
	for _, part := range strings.FieldsFunc(cfg.TelegramAllowedUsers, func(r rune) bool {
		return r == ',' || r == ' ' || r == ';' || r == '\n'
	}) {
		p := strings.TrimSpace(part)
		if p != "" && (p == chatStr || p == userStr) {
			return true
		}
	}
	return false
}

func (b *Bot) handleUpdateSafe(ctx context.Context, token string, cfg notify.Config, upd tgUpdate) {
	defer func() {
		if r := recover(); r != nil {
			b.logger.ErrorContext(ctx, "telegram bot handler panic", "recover", r)
		}
	}()
	reqCtx, cancel := context.WithTimeout(ctx, 45*time.Second)
	defer cancel()

	if upd.CallbackQuery != nil {
		b.handleCallback(reqCtx, token, cfg, upd.CallbackQuery)
		return
	}
	if upd.Message != nil {
		b.handleMessage(reqCtx, token, cfg, upd.Message)
	}
}

func (b *Bot) handleMessage(ctx context.Context, token string, cfg notify.Config, msg *tgMessage) {
	text := strings.TrimSpace(msg.Text)
	if text == "" {
		text = strings.TrimSpace(msg.Caption)
	}
	if text == "" {
		return
	}
	var userID int64
	if msg.From != nil {
		userID = msg.From.ID
	}

	// /id is always safe to answer so users can easily discover their Chat ID during setup.
	cmd, arg := parseCommand(text)
	if cmd == "id" {
		authLabel := "未授权（请在 115-JAV 设置页填入此 Chat ID）"
		if b.isAuthorized(cfg, msg.Chat.ID, userID) {
			authLabel = "已授权 ✅"
		}
		_, _ = b.tg.sendHTML(ctx, token, msg.Chat.ID,
			fmt.Sprintf("🪪 <b>当前 Chat ID</b>：<code>%d</code>\n👤 <b>用户 ID</b>：<code>%d</code>\n🔐 <b>状态</b>：%s",
				msg.Chat.ID, userID, authLabel), nil)
		return
	}

	if !b.isAuthorized(cfg, msg.Chat.ID, userID) {
		b.logger.WarnContext(ctx, "ignored unauthorized telegram message", "chat_id", msg.Chat.ID, "user_id", userID)
		return
	}

	switch cmd {
	case "start", "help":
		b.sendHelp(ctx, token, msg.Chat.ID)
	case "status":
		b.sendStatus(ctx, token, msg.Chat.ID, 0)
	case "tasks":
		b.sendTasks(ctx, token, msg.Chat.ID, 0)
	case "organize":
		b.triggerOrganize(ctx, token, msg.Chat.ID)
	case "failed":
		b.sendFailed(ctx, token, msg.Chat.ID, 0)
	case "random":
		b.sendRandom(ctx, token, msg.Chat.ID, arg)
	case "stats":
		b.sendStats(ctx, token, msg.Chat.ID)
	case "sub", "subs":
		if arg != "" {
			b.handleQuickSubscribe(ctx, token, msg.Chat.ID, arg)
		} else {
			b.sendSubscriptions(ctx, token, msg.Chat.ID, 0)
		}
	case "lib":
		if arg == "" {
			_, _ = b.tg.sendHTML(ctx, token, msg.Chat.ID, "用法：<code>/lib 番号或演员名</code>", nil)
			return
		}
		b.searchLocalLibrary(ctx, token, msg.Chat.ID, arg)
	case "s", "search":
		if arg == "" {
			_, _ = b.tg.sendHTML(ctx, token, msg.Chat.ID, "用法：<code>/s SSIS-001</code> 或 <code>/s 演员名</code>", nil)
			return
		}
		b.handleFreeText(ctx, token, msg.Chat.ID, arg, true)
	default:
		if cmd != "" {
			_, _ = b.tg.sendHTML(ctx, token, msg.Chat.ID, "未识别的命令，发送 /help 查看可用功能。", nil)
			return
		}
		b.handleFreeText(ctx, token, msg.Chat.ID, text, false)
	}
}

func parseCommand(text string) (cmd, arg string) {
	if !strings.HasPrefix(text, "/") {
		return "", ""
	}
	fields := strings.Fields(text)
	head := strings.TrimPrefix(fields[0], "/")
	if idx := strings.Index(head, "@"); idx >= 0 {
		head = head[:idx]
	}
	rest := strings.TrimSpace(strings.TrimPrefix(text, fields[0]))
	return strings.ToLower(head), rest
}

func (b *Bot) handleFreeText(ctx context.Context, token string, chatID int64, text string, forceSearch bool) {
	// 1. Direct magnet / ED2K links -> submit straight to 115 offline!
	if links := extractDirectLinks(text); len(links) > 0 {
		b.submitDirectLinks(ctx, token, chatID, links)
		return
	}

	// 2. Direct JavDB URL -> show movie card directly!
	if javdbID := extractJavDBID(text); javdbID != "" {
		b.showMovieCard(ctx, token, chatID, 0, javdbID, "")
		return
	}

	// 3. Movie code(s) -> if single code, open full movie card; if multiple codes, show quick list!
	if !forceSearch {
		if codes := extractCodes(text); len(codes) == 1 {
			b.showMovieCard(ctx, token, chatID, 0, "", codes[0])
			return
		} else if len(codes) > 1 {
			b.sendCodePicker(ctx, token, chatID, codes)
			return
		}
	}

	// 4. Keyword / actor name -> search local library first, with one-tap JavDB search button!
	if forceSearch {
		b.searchJavDB(ctx, token, chatID, text)
		return
	}
	b.searchLocalLibrary(ctx, token, chatID, text)
}

func (b *Bot) sendHelp(ctx context.Context, token string, chatID int64) {
	msg := strings.Join([]string{
		"🎬 <b>115-JAV 随身遥控器已就绪</b>",
		"",
		"<b>直接发送以下任意内容即可操作：</b>",
		"• <b>番号</b>（如 <code>SSIS-001</code>、<code>MIDA-241</code>）→ 查片库/封面/磁力/一键离线或洗版",
		"• <b>JavDB 链接</b> → 直接打开影片卡片",
		"• <b>magnet:? / ed2k:// 链接</b>（支持多条换行）→ 秒推 115 离线",
		"• <b>演员名 / 关键词</b> → 搜本地片库，可一键转查 JavDB",
		"",
		"<b>常用快捷指令：</b>",
		"/status · 115 空间、离线进度与洗版概览",
		"/tasks · 活跃离线任务（换源 / 取消）",
		"/random · 今天看什么（支持 <code>/random 未看</code> / <code>中字</code>）",
		"/organize · 立即整理 115 整理前目录",
		"/failed · 查看与重试整理失败项",
		"/sub · 查看或管理影片/演员订阅",
		"/stats · 片库数据画像速览",
	}, "\n")
	kb := &inlineKeyboardMarkup{
		InlineKeyboard: [][]inlineKeyboardButton{
			{
				{Text: "📊 系统状态", CallbackData: b.actions.put(botAction{Kind: actStatus})},
				{Text: "📥 离线任务", CallbackData: b.actions.put(botAction{Kind: actTasks})},
			},
			{
				{Text: "🎲 今天看什么", CallbackData: b.actions.put(botAction{Kind: actRandom, RandomFilter: "unwatched"})},
				{Text: "⚡ 立即整理", CallbackData: b.actions.put(botAction{Kind: actOrganize})},
			},
			{
				{Text: "⭐ 订阅列表", CallbackData: b.actions.put(botAction{Kind: actListSubs})},
				{Text: "📈 片库画像", CallbackData: b.actions.put(botAction{Kind: actStats})},
			},
		},
	}
	_, _ = b.tg.sendHTML(ctx, token, chatID, msg, kb)
}

func (b *Bot) submitDirectLinks(ctx context.Context, token string, chatID int64, links []string) {
	b.tg.sendChatAction(ctx, token, chatID, "typing")
	results, err := b.deps.Offline.SubmitManualURLs(ctx, links)
	if err != nil {
		_, _ = b.tg.sendHTML(ctx, token, chatID, "❌ <b>推送离线失败</b>\n"+html.EscapeString(err.Error()), nil)
		return
	}
	var sb strings.Builder
	okCount := 0
	for _, res := range results {
		if res.OK {
			okCount++
		}
	}
	fmt.Fprintf(&sb, "🧲 <b>手动离线推送完成</b>（成功 %d / 共 %d）\n", okCount, len(results))
	for i, res := range results {
		if i >= 12 {
			fmt.Fprintf(&sb, "\n…其余 %d 条省略", len(results)-i)
			break
		}
		label := ""
		if codes := extractCodes(res.URL); len(codes) > 0 {
			label = codes[0]
		} else if len(res.Hash) >= 10 {
			label = res.Hash[:10]
		} else {
			label = fmt.Sprintf("链接 #%d", i+1)
		}
		if res.OK {
			fmt.Fprintf(&sb, "\n✅ <code>%s</code> · 已加入 115 离线", html.EscapeString(label))
		} else {
			fmt.Fprintf(&sb, "\n❌ <code>%s</code> · %s", html.EscapeString(label), html.EscapeString(res.Error))
		}
	}
	kb := &inlineKeyboardMarkup{
		InlineKeyboard: [][]inlineKeyboardButton{
			{{Text: "📥 查看离线进度", CallbackData: b.actions.put(botAction{Kind: actTasks})}},
		},
	}
	_, _ = b.tg.sendHTML(ctx, token, chatID, sb.String(), kb)
}

func (b *Bot) sendCodePicker(ctx context.Context, token string, chatID int64, codes []string) {
	if len(codes) > 10 {
		codes = codes[:10]
	}
	var rows [][]inlineKeyboardButton
	for i := 0; i < len(codes); i += 2 {
		row := []inlineKeyboardButton{
			{Text: "🎬 " + codes[i], CallbackData: b.actions.put(botAction{Kind: actShowMovie, Code: codes[i]})},
		}
		if i+1 < len(codes) {
			row = append(row, inlineKeyboardButton{
				Text:         "🎬 " + codes[i+1],
				CallbackData: b.actions.put(botAction{Kind: actShowMovie, Code: codes[i+1]}),
			})
		}
		rows = append(rows, row)
	}
	_, _ = b.tg.sendHTML(ctx, token, chatID,
		fmt.Sprintf("识别到 <b>%d</b> 个番号，点选查看详情与操作：", len(codes)),
		&inlineKeyboardMarkup{InlineKeyboard: rows})
}

func (b *Bot) showMovieCard(ctx context.Context, token string, chatID int64, libraryID int, javdbID, rawCode string) {
	b.tg.sendChatAction(ctx, token, chatID, "typing")
	code := codeid.Normalize(strings.TrimSpace(rawCode))

	var (
		localMovie *library.MovieDetail
		localEntry *library.Movie
		catDetail  *catalogue.MovieDetail
		magnets    []catalogue.Magnet
		coverBytes []byte
	)

	// 1. Check local library first.
	if libraryID > 0 {
		if m, err := b.deps.Library.Movie(ctx, libraryID); err == nil {
			localMovie = &m
			code = m.Code
			if javdbID == "" && m.ID != "" {
				javdbID = m.ID
			}
		}
	}
	if localMovie == nil && (code != "" || javdbID != "") {
		var ids, codes []string
		if javdbID != "" {
			ids = []string{javdbID}
		}
		if code != "" {
			codes = []string{code}
		}
		if matched, err := b.deps.Library.MatchingMovies(ctx, ids, codes); err == nil && len(matched) > 0 {
			libraryID = matched[0].ID
			if m, err := b.deps.Library.Movie(ctx, libraryID); err == nil {
				localMovie = &m
				code = m.Code
				if javdbID == "" && m.ID != "" {
					javdbID = m.ID
				}
			}
		}
	}
	if libraryID > 0 && code != "" {
		if page, err := b.deps.Library.SearchMovies(ctx, library.MovieFilter{Query: code, Limit: 5}); err == nil {
			for i := range page.Movies {
				if page.Movies[i].ID == libraryID {
					localEntry = &page.Movies[i]
					break
				}
			}
		}
	}

	// 2. Resolve JavDB detail & magnets if available.
	if javdbID == "" && code != "" && b.deps.Catalogue != nil {
		if resolved, err := b.deps.Catalogue.ResolveMovieID(ctx, code); err == nil && resolved != "" {
			javdbID = resolved
		}
	}
	if javdbID != "" && b.deps.Catalogue != nil {
		if detail, err := b.deps.Catalogue.MovieDetail(ctx, javdbID); err == nil {
			catDetail = &detail
			if code == "" {
				code = detail.Code
			}
		}
		if mags, err := b.deps.Catalogue.Magnets(ctx, javdbID); err == nil {
			magnets = mags
		}
	}

	if localMovie == nil && catDetail == nil {
		_, _ = b.tg.sendHTML(ctx, token, chatID,
			fmt.Sprintf("未找到 <code>%s</code> 的片库或 JavDB 资料。", html.EscapeString(firstNonEmpty(code, javdbID))), nil)
		return
	}

	// Pick display metadata & cover.
	title := ""
	releaseDate := ""
	duration := 0
	rating := 0.0
	var actors []domain.Actor
	coverURL := ""
	if catDetail != nil {
		title = catDetail.Title
		releaseDate = catDetail.ReleaseDate
		duration = catDetail.Duration
		rating = catDetail.Rating
		actors = catDetail.Actors
		coverURL = catDetail.Cover
	}
	if localMovie != nil {
		if title == "" {
			title = localMovie.Title
		}
		if releaseDate == "" {
			releaseDate = localMovie.ReleaseDate
		}
		if duration == 0 {
			duration = localMovie.Duration
		}
		if rating == 0 {
			rating = localMovie.Rating
		}
		if len(actors) == 0 {
			actors = localMovie.Actors
		}
		if coverURL == "" {
			coverURL = localMovie.Cover
		}
	}

	if coverURL != "" && strings.HasPrefix(coverURL, "http") && b.deps.Catalogue != nil {
		if media, err := b.deps.Catalogue.Media(ctx, coverURL); err == nil && len(media.Body) > 0 && len(media.Body) <= 8<<20 {
			coverBytes = media.Body
		}
	}

	var sb strings.Builder
	fmt.Fprintf(&sb, "🎬 <b>%s</b>\n", html.EscapeString(code))
	if title != "" && title != code {
		fmt.Fprintf(&sb, "%s\n", html.EscapeString(truncateText(title, 180)))
	}

	var metaParts []string
	if rating > 0 {
		metaParts = append(metaParts, fmt.Sprintf("⭐ %.2f", rating))
	}
	if releaseDate != "" {
		metaParts = append(metaParts, "📅 "+releaseDate)
	}
	if duration > 0 {
		metaParts = append(metaParts, fmt.Sprintf("⏱ %d分钟", duration))
	}
	if len(metaParts) > 0 {
		fmt.Fprintf(&sb, "\n%s", strings.Join(metaParts, " · "))
	}

	if len(actors) > 0 {
		names := make([]string, 0, min(len(actors), 5))
		for _, a := range actors[:min(len(actors), 5)] {
			names = append(names, html.EscapeString(a.Name))
		}
		fmt.Fprintf(&sb, "\n👩 %s", strings.Join(names, " / "))
	}

	if localMovie != nil {
		var localTags []string
		if localEntry != nil {
			if localEntry.Chinese {
				localTags = append(localTags, "中字")
			} else {
				localTags = append(localTags, "无字")
			}
			if localEntry.Played {
				localTags = append(localTags, "已看")
			} else {
				localTags = append(localTags, "未看")
			}
		}
		fmt.Fprintf(&sb, "\n\n✅ <b>已在片库</b>")
		if len(localTags) > 0 {
			fmt.Fprintf(&sb, " · %s", strings.Join(localTags, " / "))
		}
		if b.deps.Library.IsPendingUpgrade(ctx, code) {
			sb.WriteString(" · 🔄 洗版中")
		}
	} else {
		sb.WriteString("\n\n📦 <b>片库状态</b>：未收录")
	}

	if len(magnets) > 0 {
		prefer := b.magnetPrefer()
		best := b.rankMagnets(magnets, code, prefer)[0]
		fmt.Fprintf(&sb, "\n🧲 <b>可用磁力</b>：%d 条（推荐：%s）", len(magnets), html.EscapeString(formatMagnetSummary(best, code)))
	} else if javdbID != "" {
		sb.WriteString("\n🧲 <b>可用磁力</b>：暂无")
	}

	// Build contextual inline keyboard.
	var rows [][]inlineKeyboardButton
	if localMovie != nil {
		var row1 []inlineKeyboardButton
		if javdbID != "" && len(magnets) > 0 {
			row1 = append(row1,
				inlineKeyboardButton{
					Text:         "🔄 一键洗版",
					CallbackData: b.actions.put(botAction{Kind: actUpgradeBest, LibraryID: libraryID, JavDBID: javdbID, Code: code}),
				},
				inlineKeyboardButton{
					Text:         fmt.Sprintf("🧲 选磁力洗版(%d)", len(magnets)),
					CallbackData: b.actions.put(botAction{Kind: actPickUpgradeMags, LibraryID: libraryID, JavDBID: javdbID, Code: code}),
				},
			)
		}
		if len(row1) > 0 {
			rows = append(rows, row1)
		}
		nextPlayed := true
		playLabel := "✅ 标为已看"
		if localEntry != nil && localEntry.Played {
			nextPlayed = false
			playLabel = "↩️ 标为未看"
		}
		row2 := []inlineKeyboardButton{
			{Text: "💬 查/挂字幕", CallbackData: b.actions.put(botAction{Kind: actSearchSubs, LibraryID: libraryID, Code: code})},
			{Text: playLabel, CallbackData: b.actions.put(botAction{Kind: actMarkPlayed, LibraryID: libraryID, Code: code, Played: nextPlayed})},
		}
		rows = append(rows, row2)
		var linkRow []inlineKeyboardButton
		if base := strings.TrimRight(strings.TrimSpace(b.deps.PublicURL), "/"); base != "" {
			linkRow = append(linkRow, inlineKeyboardButton{
				Text: "🌐 在 115-JAV 打开",
				URL:  fmt.Sprintf("%s/movie/%d", base, libraryID),
			})
		}
		if code != "" {
			linkRow = append(linkRow, inlineKeyboardButton{
				Text: "✨ 查 LTX 库",
				URL:  "https://ltxlib.dpdns.org/movie/" + url.PathEscape(code),
			})
		}
		if len(linkRow) > 0 {
			rows = append(rows, linkRow)
		}
	} else {
		if javdbID != "" && len(magnets) > 0 {
			rows = append(rows, []inlineKeyboardButton{
				{
					Text:         "⬇️ 一键离线最佳",
					CallbackData: b.actions.put(botAction{Kind: actOfflineBest, JavDBID: javdbID, Code: code}),
				},
				{
					Text:         fmt.Sprintf("🧲 挑磁力(%d)", len(magnets)),
					CallbackData: b.actions.put(botAction{Kind: actPickMagnets, JavDBID: javdbID, Code: code}),
				},
			})
		}
		var subRow []inlineKeyboardButton
		if javdbID != "" {
			subRow = append(subRow, inlineKeyboardButton{
				Text:         "⭐ 订阅影片",
				CallbackData: b.actions.put(botAction{Kind: actSubMovie, JavDBID: javdbID, Code: code}),
			})
		}
		if len(actors) > 0 && actors[0].ID != "" {
			subRow = append(subRow, inlineKeyboardButton{
				Text:         "👤 订阅 " + truncateText(actors[0].Name, 10),
				CallbackData: b.actions.put(botAction{Kind: actSubActor, ActorID: actors[0].ID, ActorName: actors[0].Name}),
			})
		}
		if len(subRow) > 0 {
			rows = append(rows, subRow)
		}
		if code != "" {
			rows = append(rows, []inlineKeyboardButton{
				{Text: "✨ 查 LTX 库", URL: "https://ltxlib.dpdns.org/movie/" + url.PathEscape(code)},
			})
		}
	}

	kb := &inlineKeyboardMarkup{InlineKeyboard: rows}
	if len(coverBytes) > 0 {
		if _, err := b.tg.sendPhotoBytes(ctx, token, chatID, coverBytes, code+".jpg", sb.String(), kb); err == nil {
			return
		}
	}
	_, _ = b.tg.sendHTML(ctx, token, chatID, sb.String(), kb)
}

func (b *Bot) handleCallback(ctx context.Context, token string, cfg notify.Config, cb *tgCallbackQuery) {
	if cb.Message == nil {
		b.tg.answerCallback(ctx, token, cb.ID, "", false)
		return
	}
	chatID := cb.Message.Chat.ID
	if !b.isAuthorized(cfg, chatID, cb.From.ID) {
		b.tg.answerCallback(ctx, token, cb.ID, "未授权操作", true)
		return
	}

	act, ok := b.actions.get(cb.Data)
	if !ok {
		b.tg.answerCallback(ctx, token, cb.ID, "按钮已过期，请重新发送指令", true)
		return
	}

	switch act.Kind {
	case actStatus:
		b.tg.answerCallback(ctx, token, cb.ID, "正在刷新状态…", false)
		b.sendStatus(ctx, token, chatID, cb.Message.MessageID)
	case actTasks:
		b.tg.answerCallback(ctx, token, cb.ID, "正在加载任务…", false)
		b.sendTasks(ctx, token, chatID, 0)
	case actOrganize:
		b.tg.answerCallback(ctx, token, cb.ID, "已触发立即整理", false)
		b.triggerOrganize(ctx, token, chatID)
	case actListFailed:
		b.tg.answerCallback(ctx, token, cb.ID, "读取失败列表…", false)
		b.sendFailed(ctx, token, chatID, 0)
	case actStats:
		b.tg.answerCallback(ctx, token, cb.ID, "统计片库中…", false)
		b.sendStats(ctx, token, chatID)
	case actListSubs:
		b.tg.answerCallback(ctx, token, cb.ID, "读取订阅中…", false)
		b.sendSubscriptions(ctx, token, chatID, 0)
	case actRandom:
		b.tg.answerCallback(ctx, token, cb.ID, "抽取中…", false)
		b.sendRandom(ctx, token, chatID, act.RandomFilter)
	case actShowMovie:
		b.tg.answerCallback(ctx, token, cb.ID, "正在打开 "+act.Code, false)
		b.showMovieCard(ctx, token, chatID, act.LibraryID, act.JavDBID, act.Code)
	case actSearchJavDB:
		b.tg.answerCallback(ctx, token, cb.ID, "正在搜 JavDB…", false)
		b.searchJavDB(ctx, token, chatID, act.Query)
	case actOfflineBest:
		b.tg.answerCallback(ctx, token, cb.ID, "正在挑选最佳磁力并推 115…", false)
		b.doOfflineBest(ctx, token, chatID, act.JavDBID, act.Code)
	case actPickMagnets:
		b.tg.answerCallback(ctx, token, cb.ID, "加载磁力列表…", false)
		b.sendMagnetPicker(ctx, token, chatID, act.LibraryID, act.JavDBID, act.Code, false)
	case actPickUpgradeMags:
		b.tg.answerCallback(ctx, token, cb.ID, "加载洗版磁力…", false)
		b.sendMagnetPicker(ctx, token, chatID, act.LibraryID, act.JavDBID, act.Code, true)
	case actOfflineHash:
		b.tg.answerCallback(ctx, token, cb.ID, "正在推送磁力到 115…", false)
		if _, err := b.deps.Offline.Add(ctx, act.JavDBID, act.Hash); err != nil {
			_, _ = b.tg.sendHTML(ctx, token, chatID, "❌ 离线失败："+html.EscapeString(err.Error()), nil)
			return
		}
		_, _ = b.tg.sendHTML(ctx, token, chatID,
			fmt.Sprintf("✅ <code>%s</code> 已推送选定磁力到 115 离线，完成后将自动整理入库。", html.EscapeString(act.Code)), nil)
	case actUpgradeBest:
		b.tg.answerCallback(ctx, token, cb.ID, "正在启动全自动洗版…", false)
		b.doUpgrade(ctx, token, chatID, act.LibraryID, act.JavDBID, act.Code, "")
	case actUpgradeHash:
		b.tg.answerCallback(ctx, token, cb.ID, "正在用选定磁力启动洗版…", false)
		b.doUpgrade(ctx, token, chatID, act.LibraryID, act.JavDBID, act.Code, act.Hash)
	case actSubMovie:
		if _, err := b.deps.Monitor.AddMovie(ctx, act.JavDBID, monitor.AddMovieOptions{}); err != nil {
			b.tg.answerCallback(ctx, token, cb.ID, "订阅失败："+err.Error(), true)
			return
		}
		b.tg.answerCallback(ctx, token, cb.ID, "已订阅 "+act.Code, false)
		_, _ = b.tg.sendHTML(ctx, token, chatID, fmt.Sprintf("⭐ 已订阅影片 <code>%s</code>，发现合适资源后将自动处理。", html.EscapeString(act.Code)), nil)
	case actSubActor:
		if _, err := b.deps.Monitor.AddActor(ctx, act.ActorID, monitor.AddActorOptions{Title: act.ActorName}); err != nil {
			b.tg.answerCallback(ctx, token, cb.ID, "订阅失败："+err.Error(), true)
			return
		}
		b.tg.answerCallback(ctx, token, cb.ID, "已订阅演员 "+act.ActorName, false)
		_, _ = b.tg.sendHTML(ctx, token, chatID, fmt.Sprintf("👤 已订阅演员 <b>%s</b>，新作发布后将自动追更。", html.EscapeString(act.ActorName)), nil)
	case actUnsub:
		if err := b.deps.Monitor.Remove(ctx, act.Subscription); err != nil {
			b.tg.answerCallback(ctx, token, cb.ID, "取消失败："+err.Error(), true)
			return
		}
		b.tg.answerCallback(ctx, token, cb.ID, "已取消订阅", false)
		b.sendSubscriptions(ctx, token, chatID, cb.Message.MessageID)
	case actMarkPlayed:
		if err := b.deps.Library.MarkPlayed(ctx, act.LibraryID, act.Played); err != nil {
			b.tg.answerCallback(ctx, token, cb.ID, "操作失败："+err.Error(), true)
			return
		}
		label := "已标为已看 ✅"
		if !act.Played {
			label = "已标为未看 ↩️"
		}
		b.tg.answerCallback(ctx, token, cb.ID, act.Code+" "+label, false)
	case actSearchSubs:
		b.tg.answerCallback(ctx, token, cb.ID, "正在搜索在线字幕…", false)
		b.sendSubtitlePicker(ctx, token, chatID, act.LibraryID, act.Code)
	case actFetchSub:
		b.tg.answerCallback(ctx, token, cb.ID, "正在下载并挂载字幕…", false)
		if _, err := b.deps.Subtitles.Fetch(ctx, act.LibraryID, act.SubIndex); err != nil {
			_, _ = b.tg.sendHTML(ctx, token, chatID, "❌ 挂载字幕失败："+html.EscapeString(err.Error()), nil)
			return
		}
		_, _ = b.tg.sendHTML(ctx, token, chatID, fmt.Sprintf("💬 <code>%s</code> 字幕已下载并挂载，网页与 Emby 均可直接加载。", html.EscapeString(act.Code)), nil)
	case actTaskNext:
		b.tg.answerCallback(ctx, token, cb.ID, "正在切换下一条磁力…", false)
		if _, err := b.deps.Offline.TryNext(ctx, act.OfflineTaskID); err != nil {
			_, _ = b.tg.sendHTML(ctx, token, chatID, "❌ 换源失败："+html.EscapeString(err.Error()), nil)
			return
		}
		b.sendTasks(ctx, token, chatID, cb.Message.MessageID)
	case actTaskCancel:
		b.tg.answerCallback(ctx, token, cb.ID, "正在取消任务…", false)
		if _, err := b.deps.Offline.Cancel(ctx, act.OfflineTaskID); err != nil {
			_, _ = b.tg.sendHTML(ctx, token, chatID, "❌ 取消失败："+html.EscapeString(err.Error()), nil)
			return
		}
		b.sendTasks(ctx, token, chatID, cb.Message.MessageID)
	case actRetryFailed:
		b.tg.answerCallback(ctx, token, cb.ID, "正在重试整理 "+act.Code, false)
		entry, err := b.deps.Organize.Retry(ctx, act.FailedName, act.Code)
		if err != nil {
			_, _ = b.tg.sendHTML(ctx, token, chatID, fmt.Sprintf("❌ 重试 <code>%s</code> 失败：%s", html.EscapeString(act.Code), html.EscapeString(err.Error())), nil)
			return
		}
		_, _ = b.tg.sendHTML(ctx, token, chatID, fmt.Sprintf("✅ <code>%s</code> 重试整理完成\n%s", html.EscapeString(entry.Code), html.EscapeString(entry.Target)), nil)
		b.sendFailed(ctx, token, chatID, cb.Message.MessageID)
	}
}

func (b *Bot) magnetPrefer() string {
	if b.deps.Bridge != nil {
		return b.deps.Bridge.Status().MagnetPrefer
	}
	return "hd_sub"
}

func (b *Bot) rankMagnets(mags []catalogue.Magnet, expectedCode, prefer string) []catalogue.Magnet {
	ranked := slices.Clone(mags)
	slices.SortStableFunc(ranked, func(a, c catalogue.Magnet) int {
		sa, sc := scoreMagnetForCode(a, expectedCode, prefer), scoreMagnetForCode(c, expectedCode, prefer)
		if sa != sc {
			return sc - sa
		}
		if c.Size > a.Size {
			return 1
		}
		if c.Size < a.Size {
			return -1
		}
		return 0
	})
	return ranked
}

func formatMagnetSummary(m catalogue.Magnet, expectedCode string) string {
	var tags []string
	if magnet.IsCodeMismatch(m.Name, expectedCode) || slices.Contains(m.Tags, domain.MagnetTagMismatch) {
		tags = append(tags, "⚠️疑似串番")
	}
	text := strings.ToLower(m.Name + " " + strings.Join(m.Tags, " "))
	if magnet.IsLTX(m.Name) || slices.Contains(m.Tags, domain.MagnetTagLTX) {
		tags = append(tags, "✨LTX")
	} else if reUncensored.MatchString(text) {
		tags = append(tags, "无码")
	}
	if re4K.MatchString(text) {
		tags = append(tags, "4K")
	} else if m.HD || reHD.MatchString(text) {
		tags = append(tags, "HD")
	}
	if m.HasSubtitle || reSub.MatchString(text) {
		tags = append(tags, "中字")
	}
	tags = append(tags, formatBytes(m.Size))
	return strings.Join(tags, " · ")
}

func (b *Bot) doOfflineBest(ctx context.Context, token string, chatID int64, javdbID, code string) {
	mags, err := b.deps.Catalogue.Magnets(ctx, javdbID)
	if err != nil {
		_, _ = b.tg.sendHTML(ctx, token, chatID, "❌ 读取磁力失败："+html.EscapeString(err.Error()), nil)
		return
	}
	if len(mags) == 0 {
		_, _ = b.tg.sendHTML(ctx, token, chatID, fmt.Sprintf("⚠️ <code>%s</code> 暂无可用磁力。", html.EscapeString(code)), nil)
		return
	}
	best := b.rankMagnets(mags, code, b.magnetPrefer())[0]
	if magnet.IsCodeMismatch(best.Name, code) || slices.Contains(best.Tags, domain.MagnetTagMismatch) {
		_, _ = b.tg.sendHTML(ctx, token, chatID, fmt.Sprintf("⚠️ <code>%s</code> 当前可用磁力均疑似串番，已拦截自动推送，请手动检查。", html.EscapeString(code)), nil)
		return
	}
	if _, err := b.deps.Offline.Add(ctx, javdbID, best.Hash); err != nil {
		_, _ = b.tg.sendHTML(ctx, token, chatID, "❌ 推送离线失败："+html.EscapeString(err.Error()), nil)
		return
	}
	_, _ = b.tg.sendHTML(ctx, token, chatID,
		fmt.Sprintf("✅ <code>%s</code> 已推最佳磁力到 115\n📦 %s\n<code>%s</code>",
			html.EscapeString(code), html.EscapeString(formatMagnetSummary(best, code)), html.EscapeString(truncateText(best.Name, 80))), nil)
}

func (b *Bot) doUpgrade(ctx context.Context, token string, chatID int64, libraryID int, javdbID, code, hash string) {
	ticket, err := b.deps.Library.RegisterUpgrade(ctx, libraryID, javdbID, code, "Telegram Bot 洗版")
	if err != nil {
		_, _ = b.tg.sendHTML(ctx, token, chatID, "❌ 登记洗版任务失败："+html.EscapeString(err.Error()), nil)
		return
	}
	if hash == "" {
		if _, err := b.deps.Offline.AddForUpgrade(ctx, javdbID, b.magnetPrefer(), offline.UpgradeBaseline{
			Code:       ticket.Code,
			Summary:    ticket.OldSummary,
			SizeBytes:  ticket.OldSizeBytes,
			Chinese:    ticket.OldChinese,
			Uncensored: ticket.OldUncensored,
			LTX:        ticket.OldLTX,
			Is4K:       ticket.OldIs4K,
		}); err != nil {
			_ = b.deps.Library.CancelUpgrade(ctx, ticket.ID)
			_, _ = b.tg.sendHTML(ctx, token, chatID, "❌ "+html.EscapeString(err.Error()), nil)
			return
		}
	} else {
		if _, err := b.deps.Offline.Add(ctx, javdbID, hash); err != nil {
			_ = b.deps.Library.CancelUpgrade(ctx, ticket.ID)
			_, _ = b.tg.sendHTML(ctx, token, chatID, "❌ 推送洗版离线失败："+html.EscapeString(err.Error()), nil)
			return
		}
	}
	_, _ = b.tg.sendHTML(ctx, token, chatID,
		fmt.Sprintf("🔄 <code>%s</code> 全自动洗版已启动！\n新版本整理入库后将自动把旧版移入 115 回收站并通知你。",
			html.EscapeString(code)), nil)
}

func (b *Bot) sendMagnetPicker(ctx context.Context, token string, chatID int64, libraryID int, javdbID, code string, upgrade bool) {
	mags, err := b.deps.Catalogue.Magnets(ctx, javdbID)
	if err != nil || len(mags) == 0 {
		_, _ = b.tg.sendHTML(ctx, token, chatID, fmt.Sprintf("⚠️ <code>%s</code> 暂无可选磁力。", html.EscapeString(code)), nil)
		return
	}
	ranked := b.rankMagnets(mags, code, b.magnetPrefer())
	if len(ranked) > 6 {
		ranked = ranked[:6]
	}
	var sb strings.Builder
	if upgrade {
		fmt.Fprintf(&sb, "🔄 <b>%s · 选择洗版磁力</b>（按当前偏好排序）\n", html.EscapeString(code))
	} else {
		fmt.Fprintf(&sb, "🧲 <b>%s · 选择离线磁力</b>（按当前偏好排序）\n", html.EscapeString(code))
	}
	var rows [][]inlineKeyboardButton
	for i, m := range ranked {
		star := ""
		if i == 0 && !magnet.IsCodeMismatch(m.Name, code) && !slices.Contains(m.Tags, domain.MagnetTagMismatch) {
			star = "★推荐 "
		}
		summary := formatMagnetSummary(m, code)
		fmt.Fprintf(&sb, "\n<b>%d.</b> %s%s\n<code>%s</code>", i+1, star, html.EscapeString(summary), html.EscapeString(truncateText(m.Name, 64)))
		kind := actOfflineHash
		prefix := "⬇️ "
		if upgrade {
			kind = actUpgradeHash
			prefix = "🔄 "
		}
		rows = append(rows, []inlineKeyboardButton{{
			Text: fmt.Sprintf("%s#%d %s%s", prefix, i+1, star, summary),
			CallbackData: b.actions.put(botAction{
				Kind:      kind,
				LibraryID: libraryID,
				JavDBID:   javdbID,
				Code:      code,
				Hash:      m.Hash,
			}),
		}})
	}
	_, _ = b.tg.sendHTML(ctx, token, chatID, sb.String(), &inlineKeyboardMarkup{InlineKeyboard: rows})
}

func (b *Bot) sendSubtitlePicker(ctx context.Context, token string, chatID int64, libraryID int, code string) {
	if b.deps.Subtitles == nil || libraryID <= 0 {
		_, _ = b.tg.sendHTML(ctx, token, chatID, "⚠️ 仅已入库影片支持一键挂载外挂字幕。", nil)
		return
	}
	results, err := b.deps.Subtitles.Search(ctx, libraryID)
	if err != nil {
		_, _ = b.tg.sendHTML(ctx, token, chatID, "❌ 搜索字幕失败："+html.EscapeString(err.Error()), nil)
		return
	}
	if len(results) == 0 {
		_, _ = b.tg.sendHTML(ctx, token, chatID, fmt.Sprintf("💬 未找到 <code>%s</code> 的可用中文字幕。", html.EscapeString(code)), nil)
		return
	}
	if len(results) > 6 {
		results = results[:6]
	}
	var sb strings.Builder
	fmt.Fprintf(&sb, "💬 <b>%s · 在线字幕候选</b>（点选即下载并挂载）\n", html.EscapeString(code))
	var rows [][]inlineKeyboardButton
	for i, sub := range results {
		fmt.Fprintf(&sb, "\n<b>%d.</b> [%s] %s (%s)", i+1, html.EscapeString(sub.Provider), html.EscapeString(truncateText(sub.Name, 48)), html.EscapeString(sub.Language))
		rows = append(rows, []inlineKeyboardButton{{
			Text: fmt.Sprintf("📥 #%d %s · %s", i+1, truncateText(sub.Provider, 16), sub.Language),
			CallbackData: b.actions.put(botAction{
				Kind:      actFetchSub,
				LibraryID: libraryID,
				Code:      code,
				SubIndex:  sub.Index,
			}),
		}})
	}
	_, _ = b.tg.sendHTML(ctx, token, chatID, sb.String(), &inlineKeyboardMarkup{InlineKeyboard: rows})
}

func (b *Bot) sendStatus(ctx context.Context, token string, chatID int64, editMsgID int) {
	var sb strings.Builder
	sb.WriteString("📊 <b>115-JAV 系统总览</b>\n")

	if b.deps.Drive != nil {
		if acc, err := b.deps.Drive.Account(ctx); err == nil && acc.Connected && acc.Account != nil {
			remain := acc.Account.Space.Remaining.Formatted
			if remain == "" {
				remain = formatBytes(acc.Account.Space.Remaining.Bytes)
			}
			total := acc.Account.Space.Total.Formatted
			if total == "" {
				total = formatBytes(acc.Account.Space.Total.Bytes)
			}
			fmt.Fprintf(&sb, "\n☁️ <b>115 网盘</b>：%s · 剩余 %s / 共 %s",
				html.EscapeString(acc.Account.Name), html.EscapeString(remain), html.EscapeString(total))
		} else {
			sb.WriteString("\n☁️ <b>115 网盘</b>：未连接或会话失效")
		}
	}

	activeOffline := 0
	failedOffline := 0
	if b.deps.Offline != nil {
		if act, err := b.deps.Offline.Activity(ctx); err == nil {
			for _, t := range act.Tasks {
				if t.Phase == "downloading" || t.Processing {
					activeOffline++
				} else if t.Status == "failed" {
					failedOffline++
				}
			}
		}
	}
	fmt.Fprintf(&sb, "\n📥 <b>离线任务</b>：进行中 %d · 失败 %d", activeOffline, failedOffline)

	if b.deps.Library != nil {
		if up, err := b.deps.Library.UpgradeOverview(ctx, "all", 1); err == nil {
			fmt.Fprintf(&sb, "\n🔄 <b>全自动洗版</b>：进行中 %d · 已完成 %d", up.PendingCount, up.DoneCount)
		}
	}

	failedOrg := 0
	if b.deps.Organize != nil {
		if items, err := b.deps.Organize.Failed(ctx); err == nil {
			failedOrg = len(items)
		}
	}
	fmt.Fprintf(&sb, "\n🗂 <b>整理失败目录</b>：%d 项", failedOrg)

	kb := &inlineKeyboardMarkup{
		InlineKeyboard: [][]inlineKeyboardButton{
			{
				{Text: "🔄 刷新", CallbackData: b.actions.put(botAction{Kind: actStatus})},
				{Text: "⚡ 立即整理", CallbackData: b.actions.put(botAction{Kind: actOrganize})},
			},
			{
				{Text: fmt.Sprintf("📥 离线任务(%d)", activeOffline), CallbackData: b.actions.put(botAction{Kind: actTasks})},
				{Text: fmt.Sprintf("⚠️ 整理失败(%d)", failedOrg), CallbackData: b.actions.put(botAction{Kind: actListFailed})},
			},
		},
	}
	if editMsgID > 0 {
		_ = b.tg.editHTML(ctx, token, chatID, editMsgID, sb.String(), kb)
		return
	}
	_, _ = b.tg.sendHTML(ctx, token, chatID, sb.String(), kb)
}

func (b *Bot) sendTasks(ctx context.Context, token string, chatID int64, editMsgID int) {
	act, err := b.deps.Offline.Activity(ctx)
	if err != nil {
		_, _ = b.tg.sendHTML(ctx, token, chatID, "❌ 读取离线任务失败："+html.EscapeString(err.Error()), nil)
		return
	}
	var sb strings.Builder
	sb.WriteString("📥 <b>最近离线下载任务</b>\n")
	var rows [][]inlineKeyboardButton
	shown := 0
	for _, t := range act.Tasks {
		if shown >= 8 {
			break
		}
		shown++
		icon := "✅"
		state := string(t.Phase)
		if t.Status == "failed" || t.Status == "cancelled" {
			icon = "❌"
			state = string(t.Status)
		} else if t.Phase == "downloading" {
			icon = "⏬"
			state = fmt.Sprintf("%d%%", t.Progress)
		} else if t.Processing || t.Phase == "processing" {
			icon = "⚙️"
			state = "整理入库中"
		} else if t.Phase == "in_library" {
			state = "已入库"
		}
		fmt.Fprintf(&sb, "\n%s <code>%s</code> · %s", icon, html.EscapeString(t.Code), html.EscapeString(state))
		if t.Error != nil && *t.Error != "" && t.Phase != "downloading" && !t.Processing {
			fmt.Fprintf(&sb, "\n   <i>%s</i>", html.EscapeString(truncateText(*t.Error, 60)))
		}
		if (t.Phase == "downloading" || t.Processing) && (t.CanSwitch || t.CanCancel) {
			var btnRow []inlineKeyboardButton
			if t.CanSwitch {
				btnRow = append(btnRow, inlineKeyboardButton{
					Text:         "⏭ 换源 " + t.Code,
					CallbackData: b.actions.put(botAction{Kind: actTaskNext, OfflineTaskID: t.TaskID, Code: t.Code}),
				})
			}
			if t.CanCancel {
				btnRow = append(btnRow, inlineKeyboardButton{
					Text:         "❌ 取消 " + t.Code,
					CallbackData: b.actions.put(botAction{Kind: actTaskCancel, OfflineTaskID: t.TaskID, Code: t.Code}),
				})
			}
			rows = append(rows, btnRow)
		}
	}
	if shown == 0 {
		sb.WriteString("\n当前没有离线记录。")
	}
	rows = append(rows, []inlineKeyboardButton{
		{Text: "🔄 刷新任务", CallbackData: b.actions.put(botAction{Kind: actTasks})},
	})
	kb := &inlineKeyboardMarkup{InlineKeyboard: rows}
	if editMsgID > 0 {
		_ = b.tg.editHTML(ctx, token, chatID, editMsgID, sb.String(), kb)
		return
	}
	_, _ = b.tg.sendHTML(ctx, token, chatID, sb.String(), kb)
}

func (b *Bot) triggerOrganize(ctx context.Context, token string, chatID int64) {
	b.deps.Organize.Trigger(ctx)
	_, _ = b.tg.sendHTML(ctx, token, chatID, "⚡ <b>已触发 115 整理前目录立即扫描整理</b>，完成后会自动通知你。", nil)
}

func (b *Bot) sendFailed(ctx context.Context, token string, chatID int64, editMsgID int) {
	items, err := b.deps.Organize.Failed(ctx)
	if err != nil {
		_, _ = b.tg.sendHTML(ctx, token, chatID, "❌ 读取失败目录出错："+html.EscapeString(err.Error()), nil)
		return
	}
	if len(items) == 0 {
		msg := "✅ 整理失败目录是空的，一切正常！"
		if editMsgID > 0 {
			_ = b.tg.editHTML(ctx, token, chatID, editMsgID, msg, nil)
		} else {
			_, _ = b.tg.sendHTML(ctx, token, chatID, msg, nil)
		}
		return
	}
	var sb strings.Builder
	fmt.Fprintf(&sb, "⚠️ <b>整理失败目录（共 %d 项）</b>\n", len(items))
	var rows [][]inlineKeyboardButton
	for i, item := range items {
		if i >= 8 {
			fmt.Fprintf(&sb, "\n…其余 %d 项请到网页查看", len(items)-i)
			break
		}
		code := firstNonEmpty(item.Code, item.Name)
		fmt.Fprintf(&sb, "\n<b>%d.</b> <code>%s</code>\n   <i>%s</i>",
			i+1, html.EscapeString(code), html.EscapeString(truncateText(firstNonEmpty(item.Reason, item.Name), 70)))
		if item.Code != "" {
			rows = append(rows, []inlineKeyboardButton{{
				Text: "🔁 重试 " + item.Code,
				CallbackData: b.actions.put(botAction{
					Kind:       actRetryFailed,
					FailedName: item.Name,
					Code:       item.Code,
				}),
			}})
		}
	}
	kb := &inlineKeyboardMarkup{InlineKeyboard: rows}
	if editMsgID > 0 {
		_ = b.tg.editHTML(ctx, token, chatID, editMsgID, sb.String(), kb)
		return
	}
	_, _ = b.tg.sendHTML(ctx, token, chatID, sb.String(), kb)
}

func (b *Bot) sendRandom(ctx context.Context, token string, chatID int64, filter string) {
	opts := library.RandomOptions{}
	lower := strings.ToLower(strings.TrimSpace(filter))
	if strings.Contains(lower, "未看") || strings.Contains(lower, "unwatched") {
		opts.Unwatched = true
	}
	if strings.Contains(lower, "中字") || strings.Contains(lower, "zh") || strings.Contains(lower, "sub") {
		opts.Chinese = true
	}
	res, err := b.deps.Library.RandomMovie(ctx, opts)
	if err != nil {
		_, _ = b.tg.sendHTML(ctx, token, chatID, "❌ 随机抽片失败："+html.EscapeString(err.Error()), nil)
		return
	}
	if res.Movie == nil {
		_, _ = b.tg.sendHTML(ctx, token, chatID, "🎲 没有符合条件的影片，换个条件试试吧。", nil)
		return
	}
	b.showMovieCard(ctx, token, chatID, res.Movie.ID, "", res.Movie.Code)
	_, _ = b.tg.sendHTML(ctx, token, chatID,
		fmt.Sprintf("🎲 从 <b>%d</b> 部候选中抽中 <code>%s</code>", res.PoolSize, html.EscapeString(res.Movie.Code)),
		&inlineKeyboardMarkup{InlineKeyboard: [][]inlineKeyboardButton{
			{
				{Text: "🎲 再抽一部", CallbackData: b.actions.put(botAction{Kind: actRandom, RandomFilter: filter})},
				{Text: "🎲 抽未看中字", CallbackData: b.actions.put(botAction{Kind: actRandom, RandomFilter: "unwatched sub"})},
			},
		}})
}

func (b *Bot) sendStats(ctx context.Context, token string, chatID int64) {
	b.tg.sendChatAction(ctx, token, chatID, "typing")
	ins, err := b.deps.Library.Insights(ctx)
	if err != nil {
		_, _ = b.tg.sendHTML(ctx, token, chatID, "❌ 统计片库失败："+html.EscapeString(err.Error()), nil)
		return
	}
	ov := ins.Overview
	subPct := 0.0
	watchPct := 0.0
	if ov.TotalMovies > 0 {
		subPct = float64(ov.ChineseCount) * 100 / float64(ov.TotalMovies)
		watchPct = float64(ov.WatchedCount) * 100 / float64(ov.TotalMovies)
	}
	var sb strings.Builder
	fmt.Fprintf(&sb, "📈 <b>片库数据画像</b>\n\n")
	fmt.Fprintf(&sb, "🎬 <b>影片总数</b>：%d 部（%d 个视频文件）\n", ov.TotalMovies, ov.TotalFiles)
	fmt.Fprintf(&sb, "💾 <b>占用空间</b>：%s\n", formatBytes(ov.TotalBytes))
	fmt.Fprintf(&sb, "💬 <b>中字覆盖</b>：%d 部（%.1f%%）\n", ov.ChineseCount, subPct)
	fmt.Fprintf(&sb, "💎 <b>画质分布</b>：4K %d 部 · 无码/破解 %d 部\n", ov.FourKCount, ov.UncensoredCount)
	fmt.Fprintf(&sb, "👀 <b>观看进度</b>：已看 %d 部（%.1f%%）", ov.WatchedCount, watchPct)
	if ov.AvgRating > 0 {
		fmt.Fprintf(&sb, " · 均分 ⭐ %.2f", ov.AvgRating)
	}
	if len(ins.TopActors) > 0 {
		sb.WriteString("\n\n👑 <b>收藏 Top 5 女优</b>")
		for i, a := range ins.TopActors[:min(5, len(ins.TopActors))] {
			fmt.Fprintf(&sb, "\n%d. %s · %d 部 (%s)", i+1, html.EscapeString(a.Name), a.Count, formatBytes(a.Bytes))
		}
	}
	_, _ = b.tg.sendHTML(ctx, token, chatID, sb.String(), nil)
}

func (b *Bot) sendSubscriptions(ctx context.Context, token string, chatID int64, editMsgID int) {
	items, err := b.deps.Monitor.List(ctx, "", 1, 10)
	if err != nil {
		_, _ = b.tg.sendHTML(ctx, token, chatID, "❌ 读取订阅失败："+html.EscapeString(err.Error()), nil)
		return
	}
	if len(items) == 0 {
		msg := "⭐ 当前没有订阅。发送番号后可直接点「订阅影片」或「订阅演员」。"
		if editMsgID > 0 {
			_ = b.tg.editHTML(ctx, token, chatID, editMsgID, msg, nil)
		} else {
			_, _ = b.tg.sendHTML(ctx, token, chatID, msg, nil)
		}
		return
	}
	var sb strings.Builder
	fmt.Fprintf(&sb, "⭐ <b>当前订阅列表（最近 %d 条）</b>\n", len(items))
	var rows [][]inlineKeyboardButton
	for i, item := range items {
		icon := "🎬"
		if item.Kind == "actor" {
			icon = "👤"
		}
		name := firstNonEmpty(item.Code, item.Title, item.TargetID)
		fmt.Fprintf(&sb, "\n%d. %s <b>%s</b> · %s", i+1, icon, html.EscapeString(truncateText(name, 28)), html.EscapeString(string(item.Status)))
		if i < 6 {
			rows = append(rows, []inlineKeyboardButton{{
				Text:         "🗑 取消 " + truncateText(name, 16),
				CallbackData: b.actions.put(botAction{Kind: actUnsub, Subscription: item.ID}),
			}})
		}
	}
	kb := &inlineKeyboardMarkup{InlineKeyboard: rows}
	if editMsgID > 0 {
		_ = b.tg.editHTML(ctx, token, chatID, editMsgID, sb.String(), kb)
		return
	}
	_, _ = b.tg.sendHTML(ctx, token, chatID, sb.String(), kb)
}

func (b *Bot) handleQuickSubscribe(ctx context.Context, token string, chatID int64, arg string) {
	if codes := extractCodes(arg); len(codes) > 0 {
		javdbID, err := b.deps.Catalogue.ResolveMovieID(ctx, codes[0])
		if err != nil || javdbID == "" {
			_, _ = b.tg.sendHTML(ctx, token, chatID, fmt.Sprintf("❌ 未能在 JavDB 找到 <code>%s</code>。", html.EscapeString(codes[0])), nil)
			return
		}
		if _, err := b.deps.Monitor.AddMovie(ctx, javdbID, monitor.AddMovieOptions{}); err != nil {
			_, _ = b.tg.sendHTML(ctx, token, chatID, "❌ 订阅失败："+html.EscapeString(err.Error()), nil)
			return
		}
		_, _ = b.tg.sendHTML(ctx, token, chatID, fmt.Sprintf("⭐ 已订阅影片 <code>%s</code>。", html.EscapeString(codes[0])), nil)
		return
	}
	b.searchJavDB(ctx, token, chatID, arg)
}

func (b *Bot) searchLocalLibrary(ctx context.Context, token string, chatID int64, query string) {
	b.tg.sendChatAction(ctx, token, chatID, "typing")
	page, err := b.deps.Library.SearchMovies(ctx, library.MovieFilter{Query: query, Limit: 8})
	if err != nil {
		_, _ = b.tg.sendHTML(ctx, token, chatID, "❌ 搜索片库失败："+html.EscapeString(err.Error()), nil)
		return
	}
	if len(page.Movies) == 0 {
		kb := &inlineKeyboardMarkup{
			InlineKeyboard: [][]inlineKeyboardButton{
				{{Text: "🔍 去 JavDB 搜索「" + truncateText(query, 16) + "」", CallbackData: b.actions.put(botAction{Kind: actSearchJavDB, Query: query})}},
			},
		}
		_, _ = b.tg.sendHTML(ctx, token, chatID, fmt.Sprintf("本地片库未找到「<b>%s</b>」，要不要去 JavDB 搜一下？", html.EscapeString(query)), kb)
		return
	}
	if len(page.Movies) == 1 {
		b.showMovieCard(ctx, token, chatID, page.Movies[0].ID, "", page.Movies[0].Code)
		return
	}
	var sb strings.Builder
	fmt.Fprintf(&sb, "📚 <b>片库搜索「%s」</b>（共 %d 部，显示前 %d 部）\n", html.EscapeString(query), page.Total, len(page.Movies))
	var rows [][]inlineKeyboardButton
	for i, m := range page.Movies {
		sub := "无字"
		if m.Chinese {
			sub = "中字"
		}
		fmt.Fprintf(&sb, "\n%d. <code>%s</code> · %s · %s", i+1, html.EscapeString(m.Code), sub, html.EscapeString(truncateText(m.Title, 32)))
		rows = append(rows, []inlineKeyboardButton{{
			Text:         fmt.Sprintf("🎬 %s · %s", m.Code, truncateText(m.Title, 20)),
			CallbackData: b.actions.put(botAction{Kind: actShowMovie, LibraryID: m.ID, Code: m.Code}),
		}})
	}
	rows = append(rows, []inlineKeyboardButton{
		{Text: "🔍 去 JavDB 搜更多", CallbackData: b.actions.put(botAction{Kind: actSearchJavDB, Query: query})},
	})
	_, _ = b.tg.sendHTML(ctx, token, chatID, sb.String(), &inlineKeyboardMarkup{InlineKeyboard: rows})
}

func (b *Bot) searchJavDB(ctx context.Context, token string, chatID int64, query string) {
	b.tg.sendChatAction(ctx, token, chatID, "typing")
	movies, err := b.deps.Catalogue.Search(ctx, query, domain.SearchOptions{Page: 1, Limit: 8})
	if err != nil {
		_, _ = b.tg.sendHTML(ctx, token, chatID, "❌ JavDB 搜索失败："+html.EscapeString(err.Error()), nil)
		return
	}
	if len(movies) == 0 {
		_, _ = b.tg.sendHTML(ctx, token, chatID, fmt.Sprintf("🔍 JavDB 未找到「<b>%s</b>」相关影片。", html.EscapeString(query)), nil)
		return
	}
	if len(movies) == 1 {
		b.showMovieCard(ctx, token, chatID, 0, movies[0].ID, movies[0].Code)
		return
	}
	var sb strings.Builder
	fmt.Fprintf(&sb, "🔍 <b>JavDB 搜索「%s」</b>（前 %d 条）\n", html.EscapeString(query), len(movies))
	var rows [][]inlineKeyboardButton
	for i, m := range movies {
		fmt.Fprintf(&sb, "\n%d. <code>%s</code>", i+1, html.EscapeString(m.Code))
		if m.Rating > 0 {
			fmt.Fprintf(&sb, " ⭐%.1f", m.Rating)
		}
		if m.Title != "" {
			fmt.Fprintf(&sb, " · %s", html.EscapeString(truncateText(m.Title, 30)))
		}
		rows = append(rows, []inlineKeyboardButton{{
			Text:         fmt.Sprintf("🎬 %s · %s", m.Code, truncateText(m.Title, 20)),
			CallbackData: b.actions.put(botAction{Kind: actShowMovie, JavDBID: m.ID, Code: m.Code}),
		}})
	}
	_, _ = b.tg.sendHTML(ctx, token, chatID, sb.String(), &inlineKeyboardMarkup{InlineKeyboard: rows})
}

func firstNonEmpty(vals ...string) string {
	for _, v := range vals {
		if strings.TrimSpace(v) != "" {
			return strings.TrimSpace(v)
		}
	}
	return ""
}
