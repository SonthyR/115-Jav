package api

import (
	"context"
	"net/http"
	"strings"

	"github.com/gin-gonic/gin"
	"github.com/ppxb/miyabi/internal/domain"
	lib "github.com/ppxb/miyabi/internal/library"
)

type LibraryManager interface {
	ViewedManager
	SearchMovies(context.Context, lib.MovieFilter) (lib.Page, error)
	Movie(context.Context, int) (lib.MovieDetail, error)
	Preview(context.Context, int, int) (domain.ImageCandidate, error)
	StartScan(context.Context) (domain.TaskInfo, error)
	StartRebuild(context.Context) (domain.TaskInfo, error)
	RescrapeMovie(context.Context, int, string) (domain.TaskInfo, error)
}

type movieDeleter interface {
	DeleteMovie(context.Context, int, bool) error
}

func libraryMovieDeleteHandler(library LibraryManager) gin.HandlerFunc {
	return func(c *gin.Context) {
		uri, ok := bindURI[struct {
			ID int `uri:"id" binding:"min=1"`
		}](c)
		if !ok {
			return
		}
		deleter, ok := library.(movieDeleter)
		if !ok {
			c.Error(domain.E(domain.KindNotFound, "不支持删除影片", nil))
			return
		}
		deleteCloud := c.Query("delete_cloud") == "1" || strings.EqualFold(c.Query("delete_cloud"), "true")
		respond(c, gin.H{"deleted": true}, deleter.DeleteMovie(c.Request.Context(), uri.ID, deleteCloud))
	}
}

func libraryMovieScrapeHandler(library LibraryManager) gin.HandlerFunc {
	return func(c *gin.Context) {
		uri, ok := bindURI[struct {
			ID int `uri:"id" binding:"min=1"`
		}](c)
		if !ok {
			return
		}
		input, ok := bindJSON[struct {
			Code string `json:"code" binding:"max=120"`
		}](c)
		if !ok {
			return
		}
		job, err := library.RescrapeMovie(c.Request.Context(), uri.ID, input.Code)
		accepted(c, job, err)
	}
}

func libraryRebuildHandler(library LibraryManager) gin.HandlerFunc {
	return func(c *gin.Context) {
		job, err := library.StartRebuild(c.Request.Context())
		accepted(c, job, err)
	}
}

func libraryMovieHandler(library LibraryManager) gin.HandlerFunc {
	return func(c *gin.Context) {
		uri, ok := bindURI[struct {
			ID int `uri:"id" binding:"min=1"`
		}](c)
		if !ok {
			return
		}
		detail, err := library.Movie(c.Request.Context(), uri.ID)
		respond(c, detail, err)
	}
}

func libraryPreviewHandler(library LibraryManager, metadata MetadataManager) gin.HandlerFunc {
	return func(c *gin.Context) {
		uri, ok := bindURI[struct {
			ID    int `uri:"id" binding:"min=1"`
			Index int `uri:"index" binding:"min=0"`
		}](c)
		if !ok {
			return
		}
		candidate, err := library.Preview(c.Request.Context(), uri.ID, uri.Index)
		if err != nil {
			c.Error(err)
			return
		}
		media, err := metadata.Image(c.Request.Context(), candidate)
		if err != nil {
			c.Error(err)
			return
		}
		c.Header("Cache-Control", "private, max-age=3600")
		c.Data(http.StatusOK, media.ContentType, media.Body)
	}
}

type ArtworkReader interface {
	Artwork(string) ([]byte, error)
	SizedArtwork(string, int) ([]byte, error)
}

func libraryArtworkHandler(artwork ArtworkReader) gin.HandlerFunc {
	return func(c *gin.Context) {
		uri, ok := bindURI[struct {
			Key string `uri:"key" binding:"required,len=64,hexadecimal"`
		}](c)
		if !ok {
			return
		}
		// Posters and tiles ask for a small copy; w is one of a few widths.
		query, ok := bindQuery[struct {
			Width int `form:"w" binding:"omitempty,oneof=360 720"`
		}](c)
		if !ok {
			return
		}
		var body []byte
		var err error
		if query.Width > 0 {
			body, err = artwork.SizedArtwork(uri.Key, query.Width)
		} else {
			body, err = artwork.Artwork(uri.Key)
		}
		if err != nil {
			c.Error(err)
			return
		}
		c.Header("Cache-Control", "public, max-age=31536000, immutable")
		c.Data(http.StatusOK, "image/jpeg", body)
	}
}

type libraryPageQuery struct {
	Page       int    `form:"page,default=1" binding:"min=1"`
	Limit      int    `form:"limit,default=20" binding:"min=1,max=100"`
	Query      string `form:"q" binding:"max=200"`
	Chinese    bool   `form:"chinese"`
	Sort       string `form:"sort" binding:"omitempty,oneof=added release code rating"`
	Actor      string `form:"actor" binding:"max=200"`
	Maker      string `form:"maker" binding:"max=200"`
	Series     string `form:"series" binding:"max=200"`
	Tag        string `form:"tag" binding:"max=200"`
	Year       int    `form:"year" binding:"omitempty,min=1900,max=2200"`
	Collection int    `form:"collection" binding:"omitempty,min=1"`
	Watched    string `form:"watched" binding:"omitempty,oneof=yes no"`
	Problem    string `form:"problem" binding:"omitempty,oneof=failed nocover versions"`
}

func libraryMoviesHandler(library LibraryManager) gin.HandlerFunc {
	return func(c *gin.Context) {
		query, ok := bindQuery[libraryPageQuery](c)
		if !ok {
			return
		}
		movies, err := library.SearchMovies(c.Request.Context(), lib.MovieFilter{
			Page: query.Page, Limit: query.Limit, Query: query.Query, Chinese: query.Chinese, Sort: query.Sort,
			Actor: query.Actor, Maker: query.Maker, Series: query.Series, Tag: query.Tag,
			Year: query.Year, Collection: query.Collection, Watched: query.Watched, Problem: query.Problem,
		})
		respond(c, movies, err)
	}
}

func libraryScanHandler(library LibraryManager, emby EmbyManager) gin.HandlerFunc {
	return func(c *gin.Context) {
		if emby != nil {
			if err := emby.RetryPending(c.Request.Context()); err != nil {
				c.Error(err)
				return
			}
		}
		task, err := library.StartScan(c.Request.Context())
		accepted(c, task, err)
	}
}
