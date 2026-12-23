package api

import (
	"context"

	"github.com/gin-gonic/gin"
	"github.com/ppxb/miyabi/internal/domain"
	"github.com/ppxb/miyabi/internal/emby"
)

// EmbyManager defines the contract for reading, saving, and testing Emby settings.
type EmbyManager interface {
	Config(context.Context) (emby.Config, error)
	RetryPending(context.Context) error
	UpdateConfig(context.Context, emby.Config) error
	Test(context.Context, emby.Config) (emby.ServerInfo, error)
}

func embyConfigHandler(manager EmbyManager) gin.HandlerFunc {
	return func(c *gin.Context) {
		cfg, err := manager.Config(c.Request.Context())
		if err == nil {
			if cfg.ClientViews == nil {
				cfg.ClientViews = emby.DefaultClientViews()
			}
			if cfg.LTXTitleBadge == nil {
				v := true
				cfg.LTXTitleBadge = &v
			}
		}
		respond(c, cfg, err)
	}
}

type embyClientDisplayUpdater interface {
	UpdateClientDisplay(context.Context, []string, *bool) ([]string, bool, error)
}

type embyClientViewUpdater interface {
	UpdateClientViews(context.Context, []string) ([]string, error)
}

func embyClientViewsUpdateHandler(manager EmbyManager) gin.HandlerFunc {
	return func(c *gin.Context) {
		input, ok := bindJSON[struct {
			Views         []string `json:"views"`
			LTXTitleBadge *bool    `json:"ltx_title_badge"`
		}](c)
		if !ok {
			return
		}
		if updater, ok := manager.(embyClientDisplayUpdater); ok {
			views, ltxBadge, err := updater.UpdateClientDisplay(c.Request.Context(), input.Views, input.LTXTitleBadge)
			respond(c, gin.H{"views": views, "ltx_title_badge": ltxBadge}, err)
			return
		}
		updater, ok := manager.(embyClientViewUpdater)
		if !ok {
			c.Error(domain.E(domain.KindNotFound, "不支持配置客户端分类", nil))
			return
		}
		views := input.Views
		if views == nil {
			views = []string{}
		}
		updated, err := updater.UpdateClientViews(c.Request.Context(), views)
		respond(c, gin.H{"views": updated, "ltx_title_badge": true}, err)
	}
}

func embyUpdateHandler(manager EmbyManager) gin.HandlerFunc {
	return func(c *gin.Context) {
		cfg, ok := bindJSON[emby.Config](c)
		if !ok {
			return
		}
		if err := manager.UpdateConfig(c.Request.Context(), cfg); err != nil {
			c.Error(err)
			return
		}
		updated, err := manager.Config(c.Request.Context())
		respond(c, updated, err)
	}
}

func embyTestHandler(manager EmbyManager) gin.HandlerFunc {
	return func(c *gin.Context) {
		var cfg emby.Config
		if c.Request.ContentLength != 0 {
			bodyConfig, ok := bindJSON[emby.Config](c)
			if !ok {
				return
			}
			cfg = bodyConfig
		} else {
			var err error
			cfg, err = manager.Config(c.Request.Context())
			if err != nil {
				c.Error(err)
				return
			}
		}
		info, err := manager.Test(c.Request.Context(), cfg)
		respond(c, info, err)
	}
}
