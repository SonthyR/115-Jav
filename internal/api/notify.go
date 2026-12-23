package api

import (
	"context"

	"github.com/gin-gonic/gin"
	"github.com/ppxb/miyabi/internal/notify"
	"github.com/ppxb/miyabi/internal/tgbot"
)

// NotifyManager reads, updates, and tests outbound notification settings.
type NotifyManager interface {
	Config() notify.Config
	Update(context.Context, notify.Config) (notify.Config, error)
	Test(context.Context) error
}

// TelegramBotStatusProvider reports live Telegram Bot long-polling status.
type TelegramBotStatusProvider interface {
	Status() tgbot.Status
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

func notifyBotStatusHandler(bot TelegramBotStatusProvider) gin.HandlerFunc {
	return func(c *gin.Context) {
		if bot == nil {
			respond(c, tgbot.Status{}, nil)
			return
		}
		respond(c, bot.Status(), nil)
	}
}
