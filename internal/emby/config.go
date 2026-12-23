package emby

import (
	"net/url"
	"strings"

	"github.com/ppxb/miyabi/internal/domain"
)

const SettingKey = "emby.config"

// Config represents Emby integration settings.
type Config struct {
	Enabled     bool     `json:"enabled"`
	ServerURL   string   `json:"server_url"`
	APIKey      string   `json:"api_key"`
	MediaPath   string   `json:"media_path"`
	LocalDir    string   `json:"local_dir"`
	SyncActors    *bool    `json:"sync_actors,omitempty"`
	PublicURL     string   `json:"public_url,omitempty"`
	ClientViews   []string `json:"client_views,omitempty"`
	LTXTitleBadge *bool    `json:"ltx_title_badge,omitempty"`
}

// IsLTXTitleBadge reports whether the built-in Emby server prepends "[LTX]"
// to movie titles for LTX decensored releases (defaults to true).
func (c Config) IsLTXTitleBadge() bool {
	if c.LTXTitleBadge == nil {
		return true
	}
	return *c.LTXTitleBadge
}

// DefaultClientViews returns the default optional top-level libraries exposed
// by the built-in Emby server (in addition to the always-present "全部影片").
func DefaultClientViews() []string {
	return []string{"chinese", "ltx", "uncensored", "high_rated", "unwatched", "four_k", "boxsets"}
}

var validClientViews = map[string]bool{
	"chinese":     true,
	"ltx":         true,
	"uncensored":  true,
	"high_rated":  true,
	"unwatched":   true,
	"four_k":      true,
	"recent_year": true,
	"boxsets":     true,
}

// NormalizeClientViews keeps valid, deduplicated view keys in canonical order.
func NormalizeClientViews(raw []string) []string {
	if raw == nil {
		return DefaultClientViews()
	}
	seen := make(map[string]bool, len(raw))
	out := make([]string, 0, len(raw))
	for _, key := range raw {
		k := strings.ToLower(strings.TrimSpace(key))
		if validClientViews[k] && !seen[k] {
			seen[k] = true
			out = append(out, k)
		}
	}
	return out
}

// EffectiveClientViews returns the configured optional views or the defaults.
func (c Config) EffectiveClientViews() []string {
	return NormalizeClientViews(c.ClientViews)
}

// IsSyncActors returns whether actor avatar synchronization is enabled (defaults to true).
func (c *Config) IsSyncActors() bool {
	if c.SyncActors == nil {
		return true
	}
	return *c.SyncActors
}

// Normalize trims inputs and validates required fields when enabled.
func (c *Config) Normalize() error {
	c.ServerURL = strings.TrimRight(strings.TrimSpace(c.ServerURL), "/")
	c.APIKey = strings.TrimSpace(c.APIKey)
	c.MediaPath = strings.TrimSpace(c.MediaPath)
	c.LocalDir = strings.TrimSpace(c.LocalDir)
	c.PublicURL = strings.TrimRight(strings.TrimSpace(c.PublicURL), "/")
	if c.SyncActors == nil {
		defaultSync := true
		c.SyncActors = &defaultSync
	}

	if c.Enabled {
		if c.ServerURL == "" {
			return domain.E(domain.KindInvalid, "启用 Emby 时必须填写服务器地址", nil)
		}
		u, err := url.Parse(c.ServerURL)
		if err != nil || u.Scheme == "" || u.Host == "" {
			return domain.E(domain.KindInvalid, "Emby 服务器地址格式不正确，需包含 http:// 或 https://", nil)
		}
		if c.APIKey == "" {
			return domain.E(domain.KindInvalid, "启用 Emby 时必须填写 API Key", nil)
		}
	}
	return nil
}

func (c Config) ready() bool { return c.Enabled && c.ServerURL != "" && c.APIKey != "" }
