package api

import (
	"context"

	"github.com/gin-gonic/gin"
	"github.com/ppxb/miyabi/internal/catalogue"
	"github.com/ppxb/miyabi/internal/javdb"
)

// JavDBAccountManager reads and updates the JavDB login used by the catalogue.
type JavDBAccountManager interface {
	JavDBAccount(context.Context) (catalogue.JavDBAccount, error)
	FetchJavDBCaptcha(context.Context) (javdb.Captcha, error)
	UpdateJavDBAccount(context.Context, string, string, string, string) error
}

type javdbAccountInput struct {
	Username   string `json:"username" binding:"required"`
	Password   string `json:"password" binding:"required"`
	CaptchaKey string `json:"captcha_key" binding:"required"`
	Captcha    string `json:"captcha" binding:"required"`
}

func javdbAccountHandler(manager JavDBAccountManager) gin.HandlerFunc {
	return func(c *gin.Context) {
		account, err := manager.JavDBAccount(c.Request.Context())
		respond(c, account, err)
	}
}

func javdbCaptchaHandler(manager JavDBAccountManager) gin.HandlerFunc {
	return func(c *gin.Context) {
		captcha, err := manager.FetchJavDBCaptcha(c.Request.Context())
		respond(c, captcha, err)
	}
}

func javdbAccountUpdateHandler(manager JavDBAccountManager) gin.HandlerFunc {
	return func(c *gin.Context) {
		input, ok := bindJSON[javdbAccountInput](c)
		if !ok {
			return
		}
		if err := manager.UpdateJavDBAccount(
			c.Request.Context(),
			input.Username,
			input.Password,
			input.CaptchaKey,
			input.Captcha,
		); err != nil {
			c.Error(err)
			return
		}
		account, err := manager.JavDBAccount(c.Request.Context())
		respond(c, account, err)
	}
}

type javdbAccountClearer interface {
	ClearJavDBAccount(context.Context) error
}

func javdbAccountClearHandler(manager JavDBAccountManager) gin.HandlerFunc {
	return func(c *gin.Context) {
		if clearer, ok := manager.(javdbAccountClearer); ok {
			if err := clearer.ClearJavDBAccount(c.Request.Context()); err != nil {
				c.Error(err)
				return
			}
		}
		account, err := manager.JavDBAccount(c.Request.Context())
		respond(c, account, err)
	}
}
