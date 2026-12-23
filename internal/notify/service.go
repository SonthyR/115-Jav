package notify

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"net/url"
	"strings"
	"sync"
	"time"

	"github.com/ppxb/miyabi/internal/database"
	"github.com/ppxb/miyabi/internal/domain"
	"github.com/ppxb/miyabi/internal/ent"
	"github.com/ppxb/miyabi/internal/netx"
)

const (
	configSetting  = "notify.config"
	authCooldown   = 6 * time.Hour
	requestTimeout = 10 * time.Second
)

// Event identifies a notification trigger category.
type Event string

const (
	EventOrganizeSuccess Event = "organize_success"
	EventOrganizeFailed  Event = "organize_failed"
	EventOfflineFailed   Event = "offline_failed"
	EventJavDBAuth       Event = "javdb_auth"
	EventPanAuth         Event = "pan_auth"
	EventTest            Event = "test"
)

// Config stores user-configurable notification channels and event toggles.
type Config struct {
	Enabled              bool   `json:"enabled"`
	TelegramBotToken     string `json:"telegram_bot_token"`
	TelegramChatID       string `json:"telegram_chat_id"`
	TelegramBotEnabled   bool   `json:"telegram_bot_enabled"`
	TelegramAllowedUsers string `json:"telegram_allowed_users"`
	BarkURL              string `json:"bark_url"`
	WebhookURL           string `json:"webhook_url"`
	OnOrganizeSuccess    bool   `json:"on_organize_success"`
	OnOrganizeFailed     bool   `json:"on_organize_failed"`
	OnOfflineFailed      bool   `json:"on_offline_failed"`
	OnJavDBAuth          bool   `json:"on_javdb_auth"`
	OnPanAuth            bool   `json:"on_pan_auth"`
}

func defaultConfig() Config {
	return Config{
		OnOrganizeSuccess: true,
		OnOrganizeFailed:  true,
		OnOfflineFailed:   true,
		OnJavDBAuth:       true,
		OnPanAuth:         true,
	}
}

func (c Config) normalized() Config {
	c.TelegramBotToken = strings.TrimSpace(c.TelegramBotToken)
	c.TelegramChatID = strings.TrimSpace(c.TelegramChatID)
	c.TelegramAllowedUsers = strings.TrimSpace(c.TelegramAllowedUsers)
	c.BarkURL = strings.TrimRight(strings.TrimSpace(c.BarkURL), "/")
	c.WebhookURL = strings.TrimSpace(c.WebhookURL)
	return c
}

func (c Config) validate() error {
	if c.BarkURL != "" {
		if err := validateHTTPURL(c.BarkURL, "Bark 推送地址"); err != nil {
			return err
		}
	}
	if c.WebhookURL != "" {
		if err := validateHTTPURL(c.WebhookURL, "Webhook 地址"); err != nil {
			return err
		}
	}
	if c.TelegramBotEnabled && c.TelegramBotToken == "" {
		return domain.E(domain.KindInvalid, "开启 Telegram 双向 Bot 需先填写 Bot Token", nil)
	}
	if !c.TelegramBotEnabled && (c.TelegramBotToken == "") != (c.TelegramChatID == "") {
		return domain.E(domain.KindInvalid, "Telegram Bot Token 和 Chat ID 需成对填写", nil)
	}
	return nil
}

func validateHTTPURL(raw, label string) error {
	parsed, err := url.Parse(raw)
	if err != nil || (parsed.Scheme != "http" && parsed.Scheme != "https") || parsed.Host == "" {
		return domain.E(domain.KindInvalid, label+"需以 http:// 或 https:// 开头", nil)
	}
	return nil
}

func (c Config) hasChannel() bool {
	return (c.TelegramBotToken != "" && c.TelegramChatID != "") || c.BarkURL != "" || c.WebhookURL != ""
}

func (c Config) allows(event Event) bool {
	if event == EventTest {
		return true
	}
	if !c.Enabled {
		return false
	}
	switch event {
	case EventOrganizeSuccess:
		return c.OnOrganizeSuccess
	case EventOrganizeFailed:
		return c.OnOrganizeFailed
	case EventOfflineFailed:
		return c.OnOfflineFailed
	case EventJavDBAuth:
		return c.OnJavDBAuth
	case EventPanAuth:
		return c.OnPanAuth
	default:
		return true
	}
}

// Service dispatches outbound notifications to Telegram, Bark, and Webhook.
type Service struct {
	db          *ent.Client
	client      *http.Client
	telegramURL string
	logger      *slog.Logger

	mu       sync.RWMutex
	cfg      Config
	lastSent map[Event]time.Time
	now      func() time.Time
	onChange func()
}

// SetOnChange registers a callback invoked whenever settings are updated.
func (s *Service) SetOnChange(fn func()) {
	s.mu.Lock()
	s.onChange = fn
	s.mu.Unlock()
}

// New loads persisted notification settings and returns a ready Service.
func New(ctx context.Context, db *ent.Client, proxy *netx.ProxyManager, logger *slog.Logger) (*Service, error) {
	cfg := defaultConfig()
	if stored, found, err := database.LoadSetting[Config](ctx, db, configSetting); err != nil {
		return nil, fmt.Errorf("load notify config: %w", err)
	} else if found {
		cfg = stored.normalized()
	}
	if logger == nil {
		logger = slog.Default()
	}
	return &Service{
		db:          db,
		client:      &http.Client{Timeout: requestTimeout, Transport: netx.NewTransport(proxy)},
		telegramURL: "https://api.telegram.org",
		logger:      logger,
		cfg:         cfg,
		lastSent:    make(map[Event]time.Time),
		now:         time.Now,
	}, nil
}

// Config returns the current notification configuration.
func (s *Service) Config() Config {
	s.mu.RLock()
	defer s.mu.RUnlock()
	return s.cfg
}

// Update validates and persists notification configuration.
func (s *Service) Update(ctx context.Context, next Config) (Config, error) {
	next = next.normalized()
	if err := next.validate(); err != nil {
		return Config{}, err
	}
	if err := database.SaveSetting(ctx, s.db, configSetting, next); err != nil {
		return Config{}, fmt.Errorf("save notify config: %w", err)
	}
	s.mu.Lock()
	s.cfg = next
	cb := s.onChange
	s.mu.Unlock()
	if cb != nil {
		cb()
	}
	return next, nil
}

// Test dispatches a test notification synchronously to all configured channels.
func (s *Service) Test(ctx context.Context) error {
	cfg := s.Config()
	if !cfg.hasChannel() {
		return domain.E(domain.KindInvalid, "请先填写至少一个推送渠道（Telegram、Bark 或 Webhook）", nil)
	}
	return s.dispatch(ctx, cfg, EventTest, "115-JAV 推送测试", "如果你收到这条消息，说明消息推送通道配置成功。")
}

// SendAsync dispatches a notification in the background without blocking the caller.
func (s *Service) SendAsync(event Event, title, body string) {
	if s == nil {
		return
	}
	cfg := s.Config()
	if !cfg.allows(event) || !cfg.hasChannel() {
		return
	}
	if event == EventJavDBAuth || event == EventPanAuth {
		s.mu.Lock()
		now := s.now()
		if prev, ok := s.lastSent[event]; ok && now.Sub(prev) < authCooldown {
			s.mu.Unlock()
			return
		}
		s.lastSent[event] = now
		s.mu.Unlock()
	}
	go func() {
		ctx, cancel := context.WithTimeout(context.Background(), requestTimeout)
		defer cancel()
		if err := s.dispatch(ctx, cfg, event, title, body); err != nil {
			s.logger.Warn("notification dispatch failed", "event", event, "error", err)
		}
	}()
}

func (s *Service) dispatch(ctx context.Context, cfg Config, event Event, title, body string) error {
	var errs []error
	if cfg.TelegramBotToken != "" && cfg.TelegramChatID != "" {
		if err := s.sendTelegram(ctx, cfg.TelegramBotToken, cfg.TelegramChatID, title, body); err != nil {
			errs = append(errs, fmt.Errorf("Telegram: %w", err))
		}
	}
	if cfg.BarkURL != "" {
		if err := s.sendBark(ctx, cfg.BarkURL, title, body); err != nil {
			errs = append(errs, fmt.Errorf("Bark: %w", err))
		}
	}
	if cfg.WebhookURL != "" {
		if err := s.sendWebhook(ctx, cfg.WebhookURL, event, title, body); err != nil {
			errs = append(errs, fmt.Errorf("Webhook: %w", err))
		}
	}
	return errors.Join(errs...)
}

func (s *Service) sendTelegram(ctx context.Context, token, chatID, title, body string) error {
	endpoint := strings.TrimRight(s.telegramURL, "/") + "/bot" + token + "/sendMessage"
	payload := map[string]any{
		"chat_id": chatID,
		"text":    title + "\n" + body,
	}
	return s.postJSON(ctx, endpoint, payload)
}

func (s *Service) sendBark(ctx context.Context, barkURL, title, body string) error {
	payload := map[string]any{
		"title": title,
		"body":  body,
		"group": "115-JAV",
	}
	return s.postJSON(ctx, barkURL, payload)
}

func (s *Service) sendWebhook(ctx context.Context, webhookURL string, event Event, title, body string) error {
	full := title + "\n" + body
	payload := map[string]any{
		"event":   string(event),
		"title":   title,
		"body":    body,
		"time":    s.now().Format(time.RFC3339),
		"content": full,
		"msgtype": "text",
		"text":    map[string]string{"content": full},
	}
	return s.postJSON(ctx, webhookURL, payload)
}

func (s *Service) postJSON(ctx context.Context, endpoint string, payload any) error {
	raw, err := json.Marshal(payload)
	if err != nil {
		return err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, endpoint, bytes.NewReader(raw))
	if err != nil {
		return err
	}
	req.Header.Set("Content-Type", "application/json")
	resp, err := s.client.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		snippet, _ := io.ReadAll(io.LimitReader(resp.Body, 512))
		return fmt.Errorf("HTTP %d: %s", resp.StatusCode, strings.TrimSpace(string(snippet)))
	}
	return nil
}
