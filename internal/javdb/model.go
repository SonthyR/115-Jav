package javdb

import (
	"errors"
	"fmt"
	"time"

	"github.com/ppxb/miyabi/internal/domain"
	"github.com/ppxb/miyabi/internal/netx"
)

const (
	appVersion       = "official"
	appVersionNumber = "1.9.44"
	userAgent        = "Dart/3.14 (dart:io)"
	defaultLanguage  = "zh-TW"
	defaultTimeout   = 20 * time.Second
	defaultRate      = 0.45
	defaultBurst     = 1
)

// Credentials is a JavDB account and optional persisted bearer token.
type Credentials struct {
	Username string `json:"username"`
	Password string `json:"password"`
	Token    string `json:"token,omitempty"`
}

// Captcha is a one-time login challenge returned by POST /api/v1/auth/captcha.
type Captcha struct {
	CaptchaKey string `json:"captcha_key"`
	Image      string `json:"image"`
	ExpiresIn  int    `json:"expires_in"`
}

// ErrCaptchaRequired is returned when a configured account has no usable token
// or its token was rejected and a fresh captcha login is required.
var ErrCaptchaRequired = domain.E(domain.KindUnauthorized, "JavDB 登录已失效，请在「设置 → JavDB 账号」输入验证码重新登录", nil)

// DeviceCredentials are issued by JavDB when registering an App API device.
type DeviceCredentials struct {
	DeviceID     string `json:"device_id"`
	DeviceSecret string `json:"device_secret"`
}

// Options configures the JavDB App API client.
type Options struct {
	CachedHost    string
	CachedLatency time.Duration
	DeviceUUID    string
	Device        DeviceCredentials
	Proxy         *netx.ProxyManager
	Timeout       time.Duration
	Credentials   Credentials
}

// RouteStatus describes the currently selected API route.
type RouteStatus struct {
	Host       string
	Latency    time.Duration
	Candidates []RouteCandidate
}

type RouteAvailability string

const (
	RouteUntested    RouteAvailability = "untested"
	RouteAvailable   RouteAvailability = "available"
	RouteUnavailable RouteAvailability = "unavailable"
)

type RouteCandidate struct {
	Host    string
	Latency time.Duration
	Status  RouteAvailability
}

// APIError is returned when JavDB responds with success: 0.
type APIError struct {
	Action  string
	Message string
}

func (e *APIError) Error() string {
	if e.Action == "" && e.Message == "" {
		return "JavDB API error"
	}
	if e.Action == "" {
		return e.Message
	}
	if e.Message == "" {
		return e.Action
	}
	return fmt.Sprintf("%s: %s", e.Action, e.Message)
}

func (e *APIError) DomainKind() domain.Kind { return domain.KindUpstream }

func (e *APIError) PublicMessage() string {
	if authActions[e.Action] {
		return "JavDB 需要登录，请在设置中登录 JavDB 账号"
	}
	if e.Message == "" {
		return "JavDB 返回了错误"
	}
	return "JavDB 返回了错误：" + e.Message
}

// authActions are the API error actions that mean the bearer token is missing
// or no longer valid.
var authActions = map[string]bool{
	"JWTVerificationError": true,
	"JWTExpired":           true,
	"JWTInvalid":           true,
	"Unauthorized":         true,
	"LoginRequired":        true,
	"AuthRequired":         true,
	"AuthenticationFailed": true,
	"TokenInvalid":         true,
	"TokenExpired":         true,
	"InvalidToken":         true,
}

func authRequired(err error) bool {
	var failure *APIError
	return errors.As(err, &failure) && authActions[failure.Action]
}

// IsAuthError reports whether err represents a rejected login or bearer token.
func IsAuthError(err error) bool {
	var response *HTTPError
	if errors.As(err, &response) && (response.StatusCode == 401 || response.StatusCode == 403) {
		return true
	}
	return authRequired(err)
}

// HTTPError is returned for a non-success HTTP status.
type HTTPError struct {
	StatusCode int
	RetryAfter time.Duration
}

func (e *HTTPError) Error() string {
	return fmt.Sprintf("JavDB returned HTTP %d", e.StatusCode)
}

func (e *HTTPError) DomainKind() domain.Kind { return domain.KindUpstream }

func (e *HTTPError) Retryable() bool {
	return (&domain.HTTPError{StatusCode: e.StatusCode}).Retryable()
}
func (e *HTTPError) RetryWait() time.Duration { return e.RetryAfter }

func (e *HTTPError) PublicMessage() string {
	if e.StatusCode == 429 {
		return "JavDB 请求过于频繁，请稍后重试"
	}
	return fmt.Sprintf("JavDB 服务异常（HTTP %d），请稍后重试", e.StatusCode)
}
