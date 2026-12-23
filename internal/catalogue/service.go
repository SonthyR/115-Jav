package catalogue

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"strings"
	"sync"
	"time"

	"github.com/ppxb/miyabi/internal/database"
	"github.com/ppxb/miyabi/internal/domain"
	"github.com/ppxb/miyabi/internal/ent"
	"github.com/ppxb/miyabi/internal/javdb"
	"github.com/ppxb/miyabi/internal/magnet"
	"github.com/ppxb/miyabi/internal/netx"
)

const (
	javdbDeviceSetting     = "javdb.device_uuid"
	javdbDeviceAuthSetting = "javdb.device_auth"
	javdbRouteSetting      = "javdb.route"
	javdbAccountSetting    = "javdb.account"
)

type persistedRoute struct {
	Host      string `json:"host"`
	LatencyMS int64  `json:"latency_ms"`
}

// Service combines JavDB catalogue data with Miyabi's local library and workflow state.
type Service struct {
	database   *ent.Client
	local      LocalState
	javdb      JavDBClient
	javbus     JavBusSource
	aggregator *magnet.Aggregator

	proxy   *netx.ProxyManager
	lists   *responseCache[[]domain.Movie]
	details *responseCache[domain.MovieDetail]
	tags    *responseCache[[]domain.TagCategory]
	magnets *responseCache[[]domain.Magnet]

	persistRouteMu sync.Mutex
	// Used only to avoid redundant database writes; live state belongs to JavDB.
	lastSavedRoute persistedRoute
	onAuthExpired  func()
}

// SetOnAuthExpired registers a callback fired when JavDB rejects the saved token.
func (service *Service) SetOnAuthExpired(fn func()) { service.onAuthExpired = fn }

// New creates the lazy JavDB client and restores/persists device UUID, route and
// account settings. A stored account wins over the credentials supplied from
// the environment. On success, Close also releases the supplied magnet source.
func New(
	ctx context.Context,
	db *ent.Client,
	proxy *netx.ProxyManager,
	local LocalState,
	supplement JavBusSource,
	account javdb.Credentials,
) (*Service, error) {
	deviceUUID, found, err := database.LoadSetting[string](ctx, db, javdbDeviceSetting)
	if err != nil {
		return nil, err
	}
	if !found {
		deviceUUID, err = javdb.NewDeviceUUID()
		if err != nil {
			return nil, err
		}
		if err := database.SaveSetting(ctx, db, javdbDeviceSetting, deviceUUID); err != nil {
			return nil, err
		}
	}

	stored, found, err := database.LoadSetting[javdb.Credentials](ctx, db, javdbAccountSetting)
	if err != nil {
		return nil, err
	}
	if found {
		if stored.Username != "" && stored.Password != "" {
			account = stored
		} else {
			// Explicit logout saved empty credentials; stay anonymous even if env vars exist.
			account = javdb.Credentials{}
		}
	}

	device, _, err := database.LoadSetting[javdb.DeviceCredentials](ctx, db, javdbDeviceAuthSetting)
	if err != nil {
		return nil, err
	}

	route, _, err := database.LoadSetting[persistedRoute](ctx, db, javdbRouteSetting)
	if err != nil {
		return nil, err
	}
	client, err := javdb.New(javdb.Options{
		DeviceUUID:    deviceUUID,
		Device:        device,
		Proxy:         proxy,
		CachedHost:    route.Host,
		CachedLatency: time.Duration(route.LatencyMS) * time.Millisecond,
		Credentials:   account,
	})
	if err != nil {
		return nil, err
	}
	client.SetDevicePersister(func(creds javdb.DeviceCredentials) {
		saveCtx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		if err := database.SaveSetting(saveCtx, db, javdbDeviceAuthSetting, creds); err != nil {
			slog.Warn("failed to persist JavDB JD2 device credentials", "error", err)
		}
	})

	service := newService(db, client, supplement, local, route)
	service.proxy = proxy
	return service, nil
}

// NewWithClients assembles explicit clients using the same cache and aggregation
// pipeline as New. JavDB is required; JavBus may be nil. Close releases both clients.
func NewWithClients(
	ctx context.Context,
	db *ent.Client,
	primary JavDBClient,
	supplement JavBusSource,
	local LocalState,
) (*Service, error) {
	route, _, err := database.LoadSetting[persistedRoute](ctx, db, javdbRouteSetting)
	if err != nil {
		return nil, err
	}
	return newService(db, primary, supplement, local, route), nil
}

// Response caches absorb repeated page loads; entries are small and short-lived
// so JavDB changes (new magnets, edited metadata) surface within minutes.
const (
	listCacheSize, listCacheTTL       = 256, 10 * time.Minute
	detailCacheSize, detailCacheTTL   = 512, 30 * time.Minute
	tagsCacheSize, tagsCacheTTL       = 5, 24 * time.Hour
	magnetsCacheSize, magnetsCacheTTL = 64, time.Minute
)

func newService(database *ent.Client, primary JavDBClient, supplement JavBusSource, local LocalState, route persistedRoute) *Service {
	sources := []magnet.Source{primary}
	if supplement != nil {
		sources = append(sources, supplement)
	}
	return &Service{
		database:       database,
		javdb:          primary,
		javbus:         supplement,
		aggregator:     magnet.NewAggregator(sources, 0),
		lists:          newResponseCache[[]domain.Movie](listCacheSize, listCacheTTL),
		details:        newResponseCache[domain.MovieDetail](detailCacheSize, detailCacheTTL),
		tags:           newResponseCache[[]domain.TagCategory](tagsCacheSize, tagsCacheTTL),
		magnets:        newResponseCache[[]domain.Magnet](magnetsCacheSize, magnetsCacheTTL),
		local:          local,
		lastSavedRoute: route,
	}
}

func (service *Service) Close() {
	service.javdb.Close()
	if service.javbus != nil {
		service.javbus.Close()
	}
}

// JavDBAccount reports whether a JavDB account is configured and signed in.
func (service *Service) JavDBAccount(context.Context) (JavDBAccount, error) {
	username := service.javdb.Username()
	return JavDBAccount{
		Configured: username != "",
		LoggedIn:   service.javdb.LoggedIn(),
		Username:   username,
	}, nil
}

// FetchJavDBCaptcha fetches a one-time graphic captcha challenge from JavDB.
func (service *Service) FetchJavDBCaptcha(ctx context.Context) (javdb.Captcha, error) {
	captcha, err := service.javdb.FetchCaptcha(ctx)
	if err != nil {
		var apiErr *javdb.APIError
		if errors.As(err, &apiErr) {
			return javdb.Captcha{}, domain.E(domain.KindUpstream, apiErr.PublicMessage(), err)
		}
		return javdb.Captcha{}, domain.E(domain.KindUpstream, "获取 JavDB 验证码失败，请检查网络或代理后重试", err)
	}
	return captcha, nil
}

// UpdateJavDBAccount signs in with a captcha challenge before saving credentials
// and bearer token, so rejected credentials are not kept.
func (service *Service) UpdateJavDBAccount(ctx context.Context, username, password, captchaKey, captcha string) error {
	username = strings.TrimSpace(username)
	captchaKey = strings.TrimSpace(captchaKey)
	captcha = strings.TrimSpace(captcha)
	if username == "" || password == "" {
		return domain.E(domain.KindInvalid, "JavDB 用户名和密码不能为空", nil)
	}
	if captchaKey == "" || captcha == "" {
		return domain.E(domain.KindInvalid, "请输入图形验证码", nil)
	}
	if err := service.javdb.LoginWithCaptcha(ctx, username, password, captchaKey, captcha); err != nil {
		if domain.IsKind(err, domain.KindInvalid) {
			return err
		}
		if javdb.IsAuthError(err) {
			return domain.E(domain.KindInvalid, "JavDB 用户名或密码错误，请检查后重试", err)
		}
		var apiErr *javdb.APIError
		if errors.As(err, &apiErr) {
			return domain.E(domain.KindInvalid, apiErr.PublicMessage(), err)
		}
		return domain.E(domain.KindUpstream, "连不上 JavDB，请检查网络或代理后重试", err)
	}
	account := javdb.Credentials{
		Username: service.javdb.Username(),
		Password: password,
		Token:    service.javdb.Token(),
	}
	if err := database.SaveSetting(ctx, service.database, javdbAccountSetting, account); err != nil {
		return fmt.Errorf("save JavDB account: %w", err)
	}
	return nil
}

// ClearJavDBAccount signs out the saved JavDB account and switches back to anonymous mode.
func (service *Service) ClearJavDBAccount(ctx context.Context) error {
	if clearer, ok := service.javdb.(interface{ ClearCredentials() }); ok {
		clearer.ClearCredentials()
	}
	if err := database.SaveSetting(ctx, service.database, javdbAccountSetting, javdb.Credentials{}); err != nil {
		return fmt.Errorf("clear JavDB account: %w", err)
	}
	return nil
}

func (service *Service) Search(
	ctx context.Context,
	keyword string,
	options domain.SearchOptions,
) ([]Movie, error) {
	keyword = strings.TrimSpace(keyword)
	key := fmt.Sprintf("search:%q:%#v", keyword, options)
	movies, err := cachedJavDB(ctx, service, service.lists, key, func(ctx context.Context) ([]domain.Movie, error) {
		return service.javdb.Search(ctx, keyword, options)
	})
	if err != nil {
		return nil, fmt.Errorf("search JavDB: %w", err)
	}
	return projectMovies(ctx, movies), nil
}

func (service *Service) Browse(
	ctx context.Context,
	options domain.BrowseOptions,
) ([]Movie, error) {
	key := fmt.Sprintf("browse:%#v", options)
	movies, err := cachedJavDB(ctx, service, service.lists, key, func(ctx context.Context) ([]domain.Movie, error) {
		return service.javdb.Browse(ctx, options)
	})
	if err != nil {
		return nil, fmt.Errorf("browse JavDB: %w", err)
	}
	return projectMovies(ctx, movies), nil
}

func (service *Service) CatalogueDetail(ctx context.Context, movieID string) (domain.MovieDetail, error) {
	return cachedJavDB(ctx, service, service.details, movieID, func(ctx context.Context) (domain.MovieDetail, error) {
		detail, err := service.javdb.MovieDetail(ctx, movieID)
		if err != nil {
			return domain.MovieDetail{}, err
		}
		if err := service.completeMovieTags(ctx, &detail); err != nil {
			return domain.MovieDetail{}, err
		}
		return detail, nil
	})
}

func (service *Service) RefreshCatalogueDetail(ctx context.Context, movieID string) (domain.MovieDetail, error) {
	service.details.invalidate(movieID)
	return service.CatalogueDetail(ctx, movieID)
}

func (service *Service) MovieDetail(ctx context.Context, movieID string) (MovieDetail, error) {
	movie, err := service.CatalogueDetail(ctx, movieID)
	if err != nil {
		return MovieDetail{}, fmt.Errorf("get JavDB movie detail: %w", err)
	}
	projected := projectMovies(ctx, []domain.Movie{movie.Movie})
	return MovieDetail{
		Movie:         projected[0],
		Zone:          movie.Zone,
		ActorMovies:   movie.ActorMovies,
		RelatedMovies: movie.RelatedMovies,
	}, nil
}

func (service *Service) MovieCode(ctx context.Context, movieID string) (string, error) {
	movie, err := service.CatalogueDetail(ctx, movieID)
	if err != nil {
		return "", err
	}
	return movie.Code, nil
}

func (service *Service) MovieSummary(ctx context.Context, movieID string) (domain.MovieSummary, error) {
	detail, err := service.MovieDetail(ctx, movieID)
	if err != nil {
		return domain.MovieSummary{}, err
	}
	return domain.MovieSummary{
		ID:          detail.ID,
		Code:        detail.Code,
		Title:       detail.Title,
		Cover:       detail.Cover,
		ReleaseDate: detail.ReleaseDate,
	}, nil
}

// BrowseMovies returns browsed movies as domain types for callers requiring domain boundaries.
func (service *Service) BrowseMovies(ctx context.Context, options domain.BrowseOptions) ([]domain.Movie, error) {
	movies, err := service.Browse(ctx, options)
	if err != nil {
		return nil, err
	}
	res := make([]domain.Movie, len(movies))
	for i, m := range movies {
		res[i] = m.Movie
	}
	return res, nil
}

func (service *Service) Media(ctx context.Context, rawURL string) (domain.Media, error) {
	media, err := service.javdb.FetchMedia(ctx, rawURL)
	if err != nil {
		return domain.Media{}, fmt.Errorf("fetch JavDB media: %w", err)
	}
	return media, nil
}

func (service *Service) Tags(ctx context.Context, zone domain.Zone) ([]domain.TagCategory, error) {
	categories, err := cachedJavDB(ctx, service, service.tags, string(zone), func(ctx context.Context) ([]domain.TagCategory, error) {
		return service.javdb.Tags(ctx, zone)
	})
	if err != nil {
		return nil, fmt.Errorf("get JavDB tags: %w", err)
	}
	return categories, nil
}

func (service *Service) ResolveMovieID(ctx context.Context, code string) (string, error) {
	id, err := service.javdb.ResolveMovieID(ctx, code)
	if err != nil {
		if errors.Is(err, javdb.ErrCaptchaRequired) && service.onAuthExpired != nil {
			service.onAuthExpired()
		}
		return "", fmt.Errorf("resolve JavDB movie ID: %w", err)
	}
	if err := service.persistActiveRoute(ctx); err != nil {
		return "", err
	}
	return id, nil
}

func projectMovies(
	ctx context.Context,
	source []domain.Movie,
) []Movie {
	if len(source) == 0 {
		return []Movie{}
	}

	now := time.Now()
	today := time.Date(now.Year(), now.Month(), now.Day(), 0, 0, 0, 0, time.Local)
	result := make([]Movie, len(source))
	for index, item := range source {
		releaseStatus := ReleaseUnknown
		item.ReleaseDate = strings.TrimSpace(item.ReleaseDate)
		if item.ReleaseDate != "" {
			releaseDate, err := time.ParseInLocation("2006-01-02", item.ReleaseDate, time.Local)
			if err != nil {
				slog.WarnContext(ctx, "invalid JavDB release date; omitting date",
					"movie_id", item.ID, "field", "release_date", "value", item.ReleaseDate)
				item.ReleaseDate = ""
			} else if releaseDate.After(today) {
				releaseStatus = ReleaseUpcoming
			} else {
				releaseStatus = ReleaseReleased
			}
		}
		result[index] = Movie{
			Movie:         item,
			ReleaseStatus: releaseStatus,
		}
	}
	return result
}

func (service *Service) persistActiveRoute(ctx context.Context) error {
	service.persistRouteMu.Lock()
	defer service.persistRouteMu.Unlock()
	active, ok := service.javdb.Route()
	if !ok {
		return nil
	}
	route := persistedRoute{Host: active.Host, LatencyMS: active.Latency.Milliseconds()}
	if route == service.lastSavedRoute {
		return nil
	}
	if err := database.SaveSetting(ctx, service.database, javdbRouteSetting, route); err != nil {
		return fmt.Errorf("cache JavDB route: %w", err)
	}
	service.lastSavedRoute = route
	return nil
}
