package api

import (
	"context"

	"github.com/gin-gonic/gin"
	"github.com/ppxb/miyabi/internal/notify"
)

// NotifyManager reads, updates, and tests outbound notification settings.
type NotifyManager interface {
	Config() notify.Config
	Update(context.Context, notify.Config) (notify.Config, error)
	Test(context.Context) error
}

func notifyConfigHandler(manager NotifyManager) gin.HandlerFunc {
	return func(c *gin.Context) {
		respond(c, manager.Config(), nil)
	}
}

func notifyUpdateHandler(manager NotifyManager) gin.HandlerFunc {
	return func(c *gin.Context) {
		input, ok := bindJSON[notify.Config](c)
		if !ok {
			return
		}
		updated, err := manager.Update(c.Request.Context(), input)
		respond(c, updated, err)
	}
}

func notifyTestHandler(manager NotifyManager) gin.HandlerFunc {
	return func(c *gin.Context) {
		respond(c, gin.H{"ok": true}, manager.Test(c.Request.Context()))
	}
}
