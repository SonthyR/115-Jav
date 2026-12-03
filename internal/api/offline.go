package api

import (
	"context"

	"github.com/gin-gonic/gin"
	"github.com/ppxb/miyabi/internal/domain"
	"github.com/ppxb/miyabi/internal/offline"
)

type OfflineManager interface {
	Add(context.Context, string, string) (domain.OfflineSubmission, error)
	Activity(context.Context) (offline.Activity, error)
	Cancel(context.Context, int) (domain.OfflineSubmission, error)
	TryNext(context.Context, int) (domain.OfflineSubmission, error)
}

func offlineControlHandler(manager OfflineManager, next bool) gin.HandlerFunc {
	return func(c *gin.Context) {
		uri, ok := bindURI[struct {
			ID int `uri:"id" binding:"required,min=1"`
		}](c)
		if !ok {
			return
		}
		var result domain.OfflineSubmission
		var err error
		if next {
			result, err = manager.TryNext(c.Request.Context(), uri.ID)
		} else {
			result, err = manager.Cancel(c.Request.Context(), uri.ID)
		}
		accepted(c, result, err)
	}
}

func offlineActivityHandler(offline OfflineManager) gin.HandlerFunc {
	return func(c *gin.Context) {
		activity, err := offline.Activity(c.Request.Context())
		respond(c, activity, err)
	}
}

type offlineInput struct {
	Hash string `json:"hash" binding:"omitempty,len=40,hexadecimal"`
}

func offlineAddHandler(offline OfflineManager) gin.HandlerFunc {
	return func(c *gin.Context) {
		uri, ok := bindURI[movieURI](c)
		if !ok {
			return
		}
		input, ok := bindJSON[offlineInput](c)
		if !ok {
			return
		}
		submission, err := offline.Add(c.Request.Context(), uri.ID, input.Hash)
		accepted(c, submission, err)
	}
}

type manualOfflineSubmitter interface {
	SubmitManualURLs(context.Context, []string) ([]offline.ManualResult, error)
}

func offlineManualHandler(manager OfflineManager) gin.HandlerFunc {
	return func(c *gin.Context) {
		submitter, ok := manager.(manualOfflineSubmitter)
		if !ok {
			c.Error(domain.E(domain.KindNotFound, "不支持手动离线提交", nil))
			return
		}
		input, ok := bindJSON[struct {
			URLs []string `json:"urls" binding:"required,min=1,max=50"`
		}](c)
		if !ok {
			return
		}
		results, err := submitter.SubmitManualURLs(c.Request.Context(), input.URLs)
		respond(c, gin.H{"results": results}, err)
	}
}
