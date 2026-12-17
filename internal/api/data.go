package api

import (
	"context"
	"fmt"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/ppxb/miyabi/internal/domain"
	"github.com/ppxb/miyabi/internal/maintenance"
)

type MaintenanceManager interface {
	Info(context.Context) (maintenance.Info, error)
	ClearCache(context.Context) (maintenance.Info, error)
}

type databaseBackupProvider interface {
	Snapshot(context.Context) (string, func(), error)
	BackupFile(string) (string, error)
}

func dataInfoHandler(data MaintenanceManager) gin.HandlerFunc {
	return func(c *gin.Context) {
		info, err := data.Info(c.Request.Context())
		respond(c, info, err)
	}
}

func dataClearCacheHandler(data MaintenanceManager) gin.HandlerFunc {
	return func(c *gin.Context) {
		info, err := data.ClearCache(c.Request.Context())
		respond(c, info, err)
	}
}

func dataBackupDownloadHandler(data MaintenanceManager) gin.HandlerFunc {
	return func(c *gin.Context) {
		provider, ok := data.(databaseBackupProvider)
		if !ok {
			c.Error(domain.E(domain.KindNotFound, "不支持数据库快照导出", nil))
			return
		}
		path, cleanup, err := provider.Snapshot(c.Request.Context())
		if err != nil {
			c.Error(err)
			return
		}
		defer cleanup()
		filename := fmt.Sprintf("miyabi-backup-%s.db", time.Now().Format("20060102-150405"))
		c.FileAttachment(path, filename)
	}
}

func dataBackupItemDownloadHandler(data MaintenanceManager) gin.HandlerFunc {
	return func(c *gin.Context) {
		provider, ok := data.(databaseBackupProvider)
		if !ok {
			c.Error(domain.E(domain.KindNotFound, "不支持下载历史备份", nil))
			return
		}
		name := c.Param("name")
		path, err := provider.BackupFile(name)
		if err != nil {
			c.Error(err)
			return
		}
		c.FileAttachment(path, name)
	}
}
