package tgbot

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"mime/multipart"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/ppxb/miyabi/internal/netx"
)

const (
	defaultTelegramBaseURL = "https://api.telegram.org"
	pollTimeoutSeconds     = 25
	pollHTTPTimeout        = 40 * time.Second
	apiHTTPTimeout         = 20 * time.Second
)

type tgClient struct {
	baseURL    string
	apiClient  *http.Client
	pollClient *http.Client
}

func newTGClient(proxy *netx.ProxyManager, baseURL string) *tgClient {
	if baseURL == "" {
		baseURL = defaultTelegramBaseURL
	}
	transport := netx.NewTransport(proxy)
	return &tgClient{
		baseURL:    strings.TrimRight(baseURL, "/"),
		apiClient:  &http.Client{Timeout: apiHTTPTimeout, Transport: transport},
		pollClient: &http.Client{Timeout: pollHTTPTimeout, Transport: transport},
	}
}

type tgEnvelope[T any] struct {
	OK          bool   `json:"ok"`
	Result      T      `json:"result"`
	ErrorCode   int    `json:"error_code"`
	Description string `json:"description"`
}

type tgUser struct {
	ID        int64  `json:"id"`
	IsBot     bool   `json:"is_bot"`
	FirstName string `json:"first_name"`
	Username  string `json:"username"`
}

type tgChat struct {
	ID    int64  `json:"id"`
	Type  string `json:"type"`
	Title string `json:"title"`
}

type tgMessage struct {
	MessageID int     `json:"message_id"`
	From      *tgUser `json:"from"`
	Chat      tgChat  `json:"chat"`
	Text      string  `json:"text"`
	Caption   string  `json:"caption"`
}

type tgCallbackQuery struct {
	ID      string     `json:"id"`
	From    tgUser     `json:"from"`
	Message *tgMessage `json:"message"`
	Data    string     `json:"data"`
}

type tgUpdate struct {
	UpdateID      int64            `json:"update_id"`
	Message       *tgMessage       `json:"message"`
	CallbackQuery *tgCallbackQuery `json:"callback_query"`
}

type inlineKeyboardMarkup struct {
	InlineKeyboard [][]inlineKeyboardButton `json:"inline_keyboard"`
}

type inlineKeyboardButton struct {
	Text         string `json:"text"`
	CallbackData string `json:"callback_data,omitempty"`
	URL          string `json:"url,omitempty"`
}

type botCommand struct {
	Command     string `json:"command"`
	Description string `json:"description"`
}

func (c *tgClient) endpoint(token, method string) string {
	return fmt.Sprintf("%s/bot%s/%s", c.baseURL, token, method)
}

func callJSON[T any](ctx context.Context, hc *http.Client, url string, payload any) (T, error) {
	var zero T
	var body io.Reader
	if payload != nil {
		raw, err := json.Marshal(payload)
		if err != nil {
			return zero, err
		}
		body = bytes.NewReader(raw)
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, url, body)
	if err != nil {
		return zero, err
	}
	req.Header.Set("Content-Type", "application/json")
	resp, err := hc.Do(req)
	if err != nil {
		return zero, err
	}
	defer resp.Body.Close()
	rawResp, err := io.ReadAll(io.LimitReader(resp.Body, 4<<20))
	if err != nil {
		return zero, err
	}
	var env tgEnvelope[T]
	if err := json.Unmarshal(rawResp, &env); err != nil {
		return zero, fmt.Errorf("telegram HTTP %d: %s", resp.StatusCode, strings.TrimSpace(string(rawResp)))
	}
	if !env.OK {
		return zero, fmt.Errorf("telegram API %d: %s", env.ErrorCode, env.Description)
	}
	return env.Result, nil
}

func (c *tgClient) getMe(ctx context.Context, token string) (tgUser, error) {
	return callJSON[tgUser](ctx, c.apiClient, c.endpoint(token, "getMe"), map[string]any{})
}

func (c *tgClient) setMyCommands(ctx context.Context, token string, commands []botCommand) error {
	_, err := callJSON[bool](ctx, c.apiClient, c.endpoint(token, "setMyCommands"), map[string]any{
		"commands": commands,
	})
	return err
}

func (c *tgClient) getUpdates(ctx context.Context, token string, offset int64) ([]tgUpdate, error) {
	return callJSON[[]tgUpdate](ctx, c.pollClient, c.endpoint(token, "getUpdates"), map[string]any{
		"offset":          offset,
		"timeout":         pollTimeoutSeconds,
		"allowed_updates": []string{"message", "callback_query"},
	})
}

func (c *tgClient) sendHTML(ctx context.Context, token string, chatID int64, text string, markup *inlineKeyboardMarkup) (tgMessage, error) {
	payload := map[string]any{
		"chat_id":                  chatID,
		"text":                     truncateText(text, 4000),
		"parse_mode":               "HTML",
		"disable_web_page_preview": true,
	}
	if markup != nil && len(markup.InlineKeyboard) > 0 {
		payload["reply_markup"] = markup
	}
	return callJSON[tgMessage](ctx, c.apiClient, c.endpoint(token, "sendMessage"), payload)
}

func (c *tgClient) editHTML(ctx context.Context, token string, chatID int64, messageID int, text string, markup *inlineKeyboardMarkup) error {
	payload := map[string]any{
		"chat_id":                  chatID,
		"message_id":               messageID,
		"text":                     truncateText(text, 4000),
		"parse_mode":               "HTML",
		"disable_web_page_preview": true,
	}
	if markup != nil && len(markup.InlineKeyboard) > 0 {
		payload["reply_markup"] = markup
	}
	_, err := callJSON[any](ctx, c.apiClient, c.endpoint(token, "editMessageText"), payload)
	return err
}

func (c *tgClient) sendPhotoBytes(ctx context.Context, token string, chatID int64, photo []byte, filename, caption string, markup *inlineKeyboardMarkup) (tgMessage, error) {
	var zero tgMessage
	var buf bytes.Buffer
	mw := multipart.NewWriter(&buf)
	_ = mw.WriteField("chat_id", strconv.FormatInt(chatID, 10))
	_ = mw.WriteField("caption", truncateText(caption, 1000))
	_ = mw.WriteField("parse_mode", "HTML")
	if markup != nil && len(markup.InlineKeyboard) > 0 {
		if rawMarkup, err := json.Marshal(markup); err == nil {
			_ = mw.WriteField("reply_markup", string(rawMarkup))
		}
	}
	part, err := mw.CreateFormFile("photo", filename)
	if err != nil {
		return zero, err
	}
	if _, err := part.Write(photo); err != nil {
		return zero, err
	}
	if err := mw.Close(); err != nil {
		return zero, err
	}

	req, err := http.NewRequestWithContext(ctx, http.MethodPost, c.endpoint(token, "sendPhoto"), &buf)
	if err != nil {
		return zero, err
	}
	req.Header.Set("Content-Type", mw.FormDataContentType())
	resp, err := c.apiClient.Do(req)
	if err != nil {
		return zero, err
	}
	defer resp.Body.Close()
	rawResp, err := io.ReadAll(io.LimitReader(resp.Body, 4<<20))
	if err != nil {
		return zero, err
	}
	var env tgEnvelope[tgMessage]
	if err := json.Unmarshal(rawResp, &env); err != nil {
		return zero, fmt.Errorf("telegram sendPhoto HTTP %d: %s", resp.StatusCode, strings.TrimSpace(string(rawResp)))
	}
	if !env.OK {
		return zero, fmt.Errorf("telegram sendPhoto %d: %s", env.ErrorCode, env.Description)
	}
	return env.Result, nil
}

func (c *tgClient) answerCallback(ctx context.Context, token, callbackID, text string, alert bool) {
	payload := map[string]any{
		"callback_query_id": callbackID,
	}
	if text != "" {
		payload["text"] = truncateText(text, 180)
	}
	if alert {
		payload["show_alert"] = true
	}
	_, _ = callJSON[bool](ctx, c.apiClient, c.endpoint(token, "answerCallbackQuery"), payload)
}

func (c *tgClient) sendChatAction(ctx context.Context, token string, chatID int64, action string) {
	_, _ = callJSON[bool](ctx, c.apiClient, c.endpoint(token, "sendChatAction"), map[string]any{
		"chat_id": chatID,
		"action":  action,
	})
}

func truncateText(s string, maxRunes int) string {
	runes := []rune(s)
	if len(runes) <= maxRunes {
		return s
	}
	return string(runes[:maxRunes-1]) + "…"
}
