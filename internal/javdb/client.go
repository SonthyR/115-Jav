package javdb

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"math/rand/v2"
	"net/http"
	"net/url"
	"slices"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/go-resty/resty/v2"
	"github.com/google/uuid"
	"github.com/ppxb/miyabi/internal/domain"
	"github.com/ppxb/miyabi/internal/netx"
	"golang.org/x/sync/singleflight"
	"golang.org/x/time/rate"
)

type routeState struct {
	transport jsonTransport
	host      string
	latency   time.Duration
}

type jsonTransport interface {
	request(context.Context, string, string, url.Values, any, string) error
	closeIdleConnections()
}

// Client is the JavDB App API client. It talks anonymously until credentials
// are configured, then keeps a bearer token for every request.
type Client struct {
	options        Options
	limiter        *rate.Limiter
	jitterMax      time.Duration
	cooldownMu     sync.Mutex
	cooldownUntil  time.Time
	authMu         sync.RWMutex
	loginMu        sync.Mutex
	username       string
	password       string
	token          string
	tokenExpiresAt time.Time
	media          *resty.Client
	mediaSlots     chan struct{}
	current        atomic.Pointer[routeState]
	lastProbe      atomic.Pointer[[]RouteCandidate]
	routes         singleflight.Group
	selectionMu    sync.Mutex
	routeContext   context.Context
	stopRoutes     context.CancelFunc
	selector       func(context.Context, routeSelection) (*routeState, error)
	fingerprint    *netx.ProxiedFingerprintClient
	devices        *deviceStore
}

func New(options Options) (*Client, error) {
	if options.DeviceUUID == "" {
		return nil, errors.New("JavDB device UUID is required")
	}
	if _, err := uuid.Parse(options.DeviceUUID); err != nil {
		return nil, fmt.Errorf("parse JavDB device UUID: %w", err)
	}
	if options.Timeout < 0 {
		return nil, errors.New("JavDB timeout must not be negative")
	}
	if options.Timeout == 0 {
		options.Timeout = defaultTimeout
	}
	username := strings.TrimSpace(options.Credentials.Username)
	password := options.Credentials.Password
	token := strings.TrimSpace(options.Credentials.Token)
	if (username == "") != (password == "") {
		return nil, errors.New("JavDB username and password must be configured together")
	}
	expiresAt := tokenExpiry(token)
	if token != "" && !expiresAt.IsZero() && !time.Now().Before(expiresAt) {
		token = ""
		expiresAt = time.Time{}
	}
	options.Credentials = Credentials{}

	fingerprint, err := netx.NewProxiedFingerprintClient(options.Proxy, netx.FingerprintOptions{Timeout: options.Timeout, CookieJar: true})
	if err != nil {
		return nil, fmt.Errorf("create JavDB fingerprint client: %w", err)
	}
	routeContext, stopRoutes := context.WithCancel(context.Background())
	client := &Client{
		options:        options,
		limiter:        rate.NewLimiter(defaultRate, defaultBurst),
		jitterMax:      maxRequestJitter,
		username:       username,
		password:       password,
		token:          token,
		tokenExpiresAt: expiresAt,
		media:          newMediaClient(options),
		mediaSlots:     make(chan struct{}, maxMediaFetches),
		routeContext:   routeContext,
		stopRoutes:     stopRoutes,
		fingerprint:    fingerprint,
		devices:        newDeviceStore(options.Device),
	}
	client.selector = client.selectAndInstall
	if options.Proxy != nil {
		go client.watchProxy()
	}
	if options.CachedHost != "" {
		// Restore the last successful selection without probing. The first GET
		// uses this transport and retains the normal failure recovery path.
		hosts := append(slices.Clone(bootstrapHosts), options.CachedHost)
		known := map[string]probeResult{
			options.CachedHost: {latency: options.CachedLatency},
		}
		if _, err := client.installRoute(routeContext, RouteStatus{
			Host: options.CachedHost, Latency: options.CachedLatency,
			Candidates: routeCandidates(hosts, known),
		}); err != nil {
			client.Close()
			return nil, fmt.Errorf("restore cached JavDB route: %w", err)
		}
	}
	return client, nil
}

// SetDevicePersister registers a callback invoked after a new JD2 device registration.
func (c *Client) SetDevicePersister(persist func(DeviceCredentials)) {
	if c.devices != nil {
		c.devices.setPersister(persist)
	}
}

// NewDeviceUUID creates a device identifier to persist in settings.
func NewDeviceUUID() (string, error) {
	id, err := uuid.NewRandom()
	if err != nil {
		return "", fmt.Errorf("create JavDB device UUID: %w", err)
	}
	return id.String(), nil
}

// FetchCaptcha requests a one-time graphic captcha challenge for login.
func (c *Client) FetchCaptcha(ctx context.Context) (Captcha, error) {
	var data Captcha
	if err := c.doJSON(ctx, http.MethodPost, "/api/v1/auth/captcha", nil, &data, false); err != nil {
		return Captcha{}, err
	}
	if data.CaptchaKey == "" || data.Image == "" {
		return Captcha{}, errors.New("JavDB captcha response missing captcha_key or image")
	}
	return data, nil
}

// Login signs in without a captcha challenge (kept for tests).
func (c *Client) Login(ctx context.Context, username, password string) error {
	username = strings.TrimSpace(username)
	if username == "" || password == "" {
		return errors.New("JavDB username and password are required")
	}

	c.loginMu.Lock()
	defer c.loginMu.Unlock()
	return c.loginLocked(ctx, username, password, "", "")
}

// LoginWithCaptcha signs in with credentials plus a captcha challenge and stores
// the returned bearer token for later requests.
func (c *Client) LoginWithCaptcha(ctx context.Context, username, password, captchaKey, captcha string) error {
	username = strings.TrimSpace(username)
	captchaKey = strings.TrimSpace(captchaKey)
	captcha = strings.TrimSpace(captcha)
	if username == "" || password == "" {
		return domain.E(domain.KindInvalid, "JavDB 用户名和密码不能为空", nil)
	}
	if captchaKey == "" || captcha == "" {
		return domain.E(domain.KindInvalid, "请输入图形验证码", nil)
	}

	c.loginMu.Lock()
	defer c.loginMu.Unlock()
	return c.loginLocked(ctx, username, password, captchaKey, captcha)
}

// loginLocked performs one session request and stores its token; loginMu must be held.
func (c *Client) loginLocked(ctx context.Context, username, password, captchaKey, captcha string) error {
	fields := url.Values{
		"username": {username},
		"password": {password},
	}
	if captchaKey != "" {
		fields.Set("captcha_key", captchaKey)
	}
	if captcha != "" {
		fields.Set("captcha", captcha)
	}
	var data wireSessionData
	if err := c.doJSON(ctx, http.MethodPost, "/api/v1/sessions", fields, &data, false); err != nil {
		return err
	}
	token := data.Token
	if token == "" {
		token = data.AccessToken
	}
	if token == "" {
		return errors.New("JavDB login response did not contain a token")
	}

	c.authMu.Lock()
	c.username, c.password, c.token = username, password, token
	c.tokenExpiresAt = tokenExpiry(token)
	c.authMu.Unlock()
	return nil
}

// Username returns the configured account name, or an empty string when none is set.
func (c *Client) Username() string {
	c.authMu.RLock()
	defer c.authMu.RUnlock()
	return c.username
}

// LoggedIn reports whether a usable bearer token is available.
func (c *Client) LoggedIn() bool { return c.Token() != "" }

// Token returns the current bearer token if it has not expired.
func (c *Client) Token() string {
	c.authMu.RLock()
	defer c.authMu.RUnlock()
	if c.token == "" {
		return ""
	}
	if !c.tokenExpiresAt.IsZero() && !time.Now().Before(c.tokenExpiresAt) {
		return ""
	}
	return c.token
}

func (c *Client) credentials() (string, string) {
	c.authMu.RLock()
	defer c.authMu.RUnlock()
	return c.username, c.password
}

// ClearCredentials removes saved credentials and bearer token so requests run anonymously.
func (c *Client) ClearCredentials() {
	c.authMu.Lock()
	c.username = ""
	c.password = ""
	c.token = ""
	c.tokenExpiresAt = time.Time{}
	c.authMu.Unlock()
}

func (c *Client) invalidateToken(failed string) {
	if failed == "" {
		return
	}
	c.authMu.Lock()
	if c.token == failed {
		c.token = ""
		c.tokenExpiresAt = time.Time{}
	}
	c.authMu.Unlock()
}

func tokenExpiry(token string) time.Time {
	parts := strings.Split(token, ".")
	if len(parts) < 2 {
		return time.Time{}
	}
	payload, err := base64.RawURLEncoding.DecodeString(parts[1])
	if err != nil {
		return time.Time{}
	}
	var claims struct {
		Exp int64 `json:"exp"`
	}
	if err := json.Unmarshal(payload, &claims); err != nil || claims.Exp <= 0 {
		return time.Time{}
	}
	return time.Unix(claims.Exp, 0)
}

// Initialize selects an API route when no cached or active route is available.
func (c *Client) Initialize(ctx context.Context) error {
	_, err := c.ensureRoute(ctx)
	return err
}

// reselect measures every candidate and replaces the active route on success.
func (c *Client) reselect(ctx context.Context) (RouteStatus, error) {
	state, err := c.waitRoute(ctx, "probe-all", func(ctx context.Context) (*routeState, error) {
		return c.selector(ctx, routeSelection{full: true, hosts: c.routeHosts()})
	})
	if err != nil {
		return RouteStatus{}, err
	}
	return c.routeStatus(state), nil
}

// Route returns the active route, if the client has been initialized.
func (c *Client) Route() (RouteStatus, bool) {
	state := c.current.Load()
	return c.routeStatus(state), state != nil
}

// routeStatus combines the active selection with the latest probe results.
// Failed probes update candidates without replacing the active transport.
func (c *Client) routeStatus(state *routeState) RouteStatus {
	var status RouteStatus
	if state != nil {
		status.Host, status.Latency = state.host, state.latency
	}
	if candidates := c.lastProbe.Load(); candidates != nil {
		status.Candidates = *candidates
	} else {
		status.Candidates = routeCandidates(bootstrapHosts, nil)
	}
	return status
}

func (c *Client) routeHosts() []string {
	status, _ := c.Route()
	hosts := make([]string, 0, len(status.Candidates)+1)
	for _, candidate := range status.Candidates {
		hosts = append(hosts, candidate.Host)
	}
	if status.Host != "" {
		hosts = append(hosts, status.Host)
	}
	return hosts
}

// Close releases idle API and image connections.
func (c *Client) Close() {
	c.stopRoutes()
	if c.fingerprint != nil {
		c.fingerprint.Close()
	}
	c.media.GetClient().CloseIdleConnections()
	if state := c.current.Load(); state != nil {
		state.transport.closeIdleConnections()
	}
}

// proxyURL returns the proxy to bind into a new transport, or nil for direct.
func (c *Client) proxyURL() *url.URL {
	if c.options.Proxy == nil {
		return nil
	}
	return c.options.Proxy.Resolve()
}

// watchProxy rebuilds the active transport whenever the proxy changes and
// re-measures candidates through the new proxy.
func (c *Client) watchProxy() {
	for {
		select {
		case <-c.routeContext.Done():
			return
		case _, ok := <-c.fingerprint.Changes():
			if !ok {
				return
			}
			state, err := c.reinstall()
			if err != nil {
				slog.WarnContext(c.routeContext, "JavDB transport keeps previous proxy after change", "error", err)
				continue
			}
			if state != nil {
				go func() { _, _ = c.reselect(c.routeContext) }()
			}
		}
	}
}

// reinstall refreshes the shared fingerprint client and publishes a new route
// snapshot without changing its selection. It returns nil when no route is installed.
func (c *Client) reinstall() (*routeState, error) {
	c.selectionMu.Lock()
	defer c.selectionMu.Unlock()
	if err := c.fingerprint.Refresh(); err != nil {
		return nil, err
	}
	previous := c.current.Load()
	if previous == nil {
		return nil, nil
	}
	state := *previous
	c.current.Store(&state)
	return &state, nil
}

func (c *Client) getJSON(
	ctx context.Context,
	path string,
	params url.Values,
	destination any,
) error {
	return c.doJSON(ctx, http.MethodGet, path, params, destination, true)
}

// doJSON runs one signed request and repeats it after a rate limit, an expired
// token, or a failed route. Each request carries the exact token snapshot read
// for it, so an authentication failure can tell whether another request has
// already renewed that token. The login request itself passes authenticate false.
func (c *Client) doJSON(
	ctx context.Context,
	method string,
	path string,
	params url.Values,
	destination any,
	authenticate bool,
) error {
	state, err := c.ensureRoute(ctx)
	if err != nil {
		return err
	}
	deadline := time.Now().Add(maxRateLimitWait)
	failover := false
	reauthenticated := false
	for retries := 0; ; {
		if err := c.waitRequest(ctx, deadline); err != nil {
			return err
		}
		token := ""
		if authenticate {
			token = c.Token()
		}
		if current := c.current.Load(); current != nil {
			state = current
		}
		err = state.transport.request(ctx, method, path, params, destination, token)
		if ctx.Err() != nil {
			return ctx.Err()
		}
		if authenticate && !reauthenticated && authRequired(err) {
			reauthenticated = true
			if latest := c.Token(); latest != "" && latest != token {
				continue
			}
			c.invalidateToken(token)
			if username, _ := c.credentials(); username != "" {
				return ErrCaptchaRequired
			}
		}
		var response *HTTPError
		if errors.As(err, &response) && response.StatusCode == 429 {
			delay := response.RetryAfter
			if delay <= 0 {
				base := time.Second << retries
				delay = base + rand.N(base/2)
			}
			c.deferRequests(delay)
			if retries == maxRateLimitRetries {
				return err
			}
			retries++
			continue
		}
		if !routeFailure(err) || failover {
			return err
		}
		state, err = c.replaceFailedRoute(ctx, state)
		if err != nil {
			return err
		}
		failover = true
	}
}

func (c *Client) ensureRoute(ctx context.Context) (*routeState, error) {
	if state := c.current.Load(); state != nil {
		return state, nil
	}
	return c.waitRoute(ctx, "initialize", func(ctx context.Context) (*routeState, error) {
		if state := c.current.Load(); state != nil {
			return state, nil
		}
		return c.selector(ctx, routeSelection{full: true, hosts: c.routeHosts()})
	})
}

func (c *Client) replaceFailedRoute(ctx context.Context, failed *routeState) (*routeState, error) {
	return c.waitRoute(ctx, "recover", func(ctx context.Context) (*routeState, error) {
		if current := c.current.Load(); current != failed {
			return current, nil
		}
		return c.selector(ctx, routeSelection{hosts: c.routeHosts()})
	})
}

func (c *Client) waitRoute(ctx context.Context, key string, selectFn func(context.Context) (*routeState, error)) (*routeState, error) {
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	result := c.routes.DoChan(key, func() (any, error) {
		c.selectionMu.Lock()
		defer c.selectionMu.Unlock()
		// Selection belongs to the long-lived client. A browser leaving only
		// cancels its own wait; bootstrap and dynamic probes are bounded.
		shared, cancel := context.WithTimeout(c.routeContext, 3*c.options.Timeout)
		defer cancel()
		return selectFn(shared)
	})
	select {
	case <-ctx.Done():
		return nil, ctx.Err()
	case selected := <-result:
		if selected.Err != nil {
			return nil, selected.Err
		}
		return selected.Val.(*routeState), nil
	}
}

func (c *Client) selectAndInstall(ctx context.Context, options routeSelection) (*routeState, error) {
	result, err := selectRoute(ctx, options, c.probe)
	// Publish completed measurements even if every candidate failed.
	if result.Candidates != nil {
		c.lastProbe.Store(&result.Candidates)
	}
	if err != nil {
		return nil, err
	}
	return c.installRoute(ctx, result)
}

func (c *Client) installRoute(ctx context.Context, status RouteStatus) (*routeState, error) {
	transport, err := routeTransport(status.Host, c.fingerprint, c.options, c.devices)
	if err != nil {
		return nil, err
	}
	if err := ctx.Err(); err != nil {
		transport.closeIdleConnections()
		return nil, err
	}
	state := &routeState{
		transport: transport,
		host:      status.Host,
		latency:   status.Latency,
	}
	previous := c.current.Swap(state)
	c.lastProbe.Store(&status.Candidates)
	if previous != nil {
		previous.transport.closeIdleConnections()
	}
	return state, nil
}

func (c *Client) probe(ctx context.Context, host string, onStart func(time.Time)) (time.Duration, startupData, error) {
	return probeHost(ctx, host, c.proxyURL(), c.options, c.devices, onStart)
}

func probeHost(ctx context.Context, host string, proxy *url.URL, options Options, devices *deviceStore, onStart func(time.Time)) (time.Duration, startupData, error) {
	transport, err := newTransport(host, proxy, options, devices)
	if err != nil {
		return 0, startupData{}, err
	}
	defer transport.closeIdleConnections()

	started := time.Now()
	if onStart != nil {
		onStart(started)
	}
	var startup startupData
	if err := transport.getJSON(ctx, "/api/v1/startup", nil, &startup); err != nil {
		return 0, startupData{}, err
	}
	return time.Since(started), startup, nil
}

func routeFailure(err error) bool {
	if err == nil {
		return false
	}
	var network *networkError
	if errors.As(err, &network) {
		return true
	}
	var response *HTTPError
	if errors.As(err, &response) {
		switch response.StatusCode {
		case 502, 503, 504:
			return true
		}
	}
	return false
}

// Probe measures the bootstrap JavDB route through the given proxy, or
// directly when proxy is nil.
func Probe(ctx context.Context, proxy *url.URL, timeout time.Duration) (time.Duration, error) {
	latency, _, err := probeHost(ctx, bootstrapHosts[0], proxy, Options{Timeout: timeout}, nil, nil)
	return latency, err
}
