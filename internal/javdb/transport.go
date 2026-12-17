package javdb

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/url"
	"strings"
	"sync"
	"time"

	http "github.com/bogdanfinn/fhttp"
	"github.com/ppxb/miyabi/internal/domain"
	"github.com/ppxb/miyabi/internal/netx"
)

type deviceStore struct {
	mu      sync.Mutex
	device  DeviceCredentials
	persist func(DeviceCredentials)
}

func newDeviceStore(initial DeviceCredentials) *deviceStore {
	return &deviceStore{device: initial}
}

func (s *deviceStore) setPersister(persist func(DeviceCredentials)) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.persist = persist
}

type transport struct {
	host       string
	client     netx.FingerprintHTTPClient
	deviceUUID string
	devices    *deviceStore
}

// routeTransport uses the managed client for normal API requests. Probe
// transports remain independent and retain the proxy they were created with.
func routeTransport(host string, client netx.FingerprintHTTPClient, options Options, devices *deviceStore) (*transport, error) {
	host, err := normalizeHost(host)
	if err != nil {
		return nil, err
	}
	if devices == nil {
		devices = newDeviceStore(options.Device)
	}
	return &transport{host: host, client: client, deviceUUID: options.DeviceUUID, devices: devices}, nil
}

type networkError struct {
	err error
}

func (e *networkError) Error() string {
	return e.err.Error()
}

func (e *networkError) Unwrap() error {
	return e.err
}

func (e *networkError) DomainKind() domain.Kind { return domain.KindUpstream }

func (e *networkError) PublicMessage() string {
	return "暂时无法连接 JavDB，请稍后重试或检查网络代理"
}

// newTransport builds an independent client for a route probe. Its proxy stays
// fixed for the duration of that measurement.
func newTransport(host string, proxy *url.URL, options Options, devices *deviceStore) (*transport, error) {
	host, err := normalizeHost(host)
	if err != nil {
		return nil, err
	}
	client, err := netx.NewFingerprintClient(netx.FingerprintOptions{
		Timeout: options.Timeout, Proxy: proxy, CookieJar: true,
	})
	if err != nil {
		return nil, fmt.Errorf("create JavDB transport: %w", err)
	}
	if devices == nil {
		devices = newDeviceStore(options.Device)
	}
	return &transport{host: host, client: client, deviceUUID: options.DeviceUUID, devices: devices}, nil
}

func (t *transport) closeIdleConnections() {
	t.client.CloseIdleConnections()
}

const maxResponseBodyBytes = 4 << 20 // 4 MiB

func (t *transport) getJSON(
	ctx context.Context,
	path string,
	params url.Values,
	destination any,
) error {
	return t.request(ctx, http.MethodGet, path, params, destination, "")
}

func (t *transport) request(
	ctx context.Context,
	method string,
	path string,
	params url.Values,
	destination any,
	token string,
) error {
	device, err := t.ensureDevice(ctx)
	if err != nil {
		return err
	}
	request, err := t.newRequest(ctx, method, path, params, time.Now().Unix(), token, device)
	if err != nil {
		return err
	}
	response, err := t.client.Do(request)
	if err != nil {
		return &networkError{err: err}
	}
	defer response.Body.Close()

	if response.StatusCode < 200 || response.StatusCode >= 300 {
		_, _ = io.CopyN(io.Discard, response.Body, 4096)
		return &HTTPError{StatusCode: response.StatusCode, RetryAfter: parseRetryAfter(response.Header.Get("Retry-After"), time.Now())}
	}

	return readJSONResponse(response, destination)
}

func readJSONResponse(response *http.Response, destination any) error {
	limited := io.LimitReader(response.Body, maxResponseBodyBytes+1)
	body, err := io.ReadAll(limited)
	if err != nil {
		return &networkError{err: fmt.Errorf("read JavDB response: %w", err)}
	}
	if int64(len(body)) > maxResponseBodyBytes {
		return &networkError{err: fmt.Errorf("JavDB response exceeded %d bytes limit", maxResponseBodyBytes)}
	}
	return decodeEnvelope(body, destination)
}

type deviceRegistrationBody struct {
	Platform         string `json:"platform"`
	AppVersion       string `json:"app_version"`
	AppVersionNumber string `json:"app_version_number"`
}

func (t *transport) ensureDevice(ctx context.Context) (DeviceCredentials, error) {
	if t.devices == nil {
		t.devices = newDeviceStore(DeviceCredentials{})
	}
	t.devices.mu.Lock()
	if t.devices.device.DeviceID != "" && t.devices.device.DeviceSecret != "" {
		device := t.devices.device
		t.devices.mu.Unlock()
		return device, nil
	}
	device, err := t.registerDevice(ctx)
	if err != nil {
		t.devices.mu.Unlock()
		return DeviceCredentials{}, err
	}
	t.devices.device = device
	persist := t.devices.persist
	t.devices.mu.Unlock()
	if persist != nil {
		persist(device)
	}
	return device, nil
}

func (t *transport) registerDevice(ctx context.Context) (DeviceCredentials, error) {
	body, err := json.Marshal(deviceRegistrationBody{
		Platform:         "android",
		AppVersion:       appVersion,
		AppVersionNumber: appVersionNumber,
	})
	if err != nil {
		return DeviceCredentials{}, fmt.Errorf("encode JavDB device registration: %w", err)
	}
	nonce, err := newNonce()
	if err != nil {
		return DeviceCredentials{}, fmt.Errorf("create JavDB nonce: %w", err)
	}
	request, err := t.signedRequest(ctx, http.MethodPost, deviceRegistrationPath, "", body, time.Now().Unix(), nonce, []byte(appSigningKey), appKeyID, "X-JD-Key", "")
	if err != nil {
		return DeviceCredentials{}, err
	}
	request.Header.Set("content-type", "application/json")
	response, err := t.client.Do(request)
	if err != nil {
		return DeviceCredentials{}, &networkError{err: err}
	}
	defer response.Body.Close()

	if response.StatusCode < 200 || response.StatusCode >= 300 {
		_, _ = io.CopyN(io.Discard, response.Body, 4096)
		return DeviceCredentials{}, &HTTPError{StatusCode: response.StatusCode, RetryAfter: parseRetryAfter(response.Header.Get("Retry-After"), time.Now())}
	}
	var device DeviceCredentials
	if err := readJSONResponse(response, &device); err != nil {
		return DeviceCredentials{}, err
	}
	if device.DeviceID == "" || device.DeviceSecret == "" {
		return DeviceCredentials{}, errors.New("JavDB device registration response missing device_id/device_secret")
	}
	return device, nil
}

func publicParams(deviceUUID string) url.Values {
	return url.Values{
		"app_channel":        {"official"},
		"app_version":        {appVersion},
		"app_version_number": {appVersionNumber},
		"platform":           {"android"},
		"system_version":     {"13"},
		"device_model":       {"Pixel 6"},
		"device_name":        {"Pixel"},
		"device_uuid":        {deviceUUID},
	}
}

func (t *transport) newRequest(
	ctx context.Context,
	method string,
	path string,
	fields url.Values,
	timestamp int64,
	token string,
	device DeviceCredentials,
) (*http.Request, error) {
	query := publicParams(t.deviceUUID)
	var body []byte
	if method == http.MethodGet {
		for key, items := range fields {
			for _, value := range items {
				query.Add(key, value)
			}
		}
	} else if len(fields) > 0 {
		body = []byte(fields.Encode())
	}
	nonce, err := newNonce()
	if err != nil {
		return nil, fmt.Errorf("create JavDB nonce: %w", err)
	}
	request, err := t.signedRequest(ctx, method, path, query.Encode(), body, timestamp, nonce, []byte(device.DeviceSecret), device.DeviceID, "X-JD-Device", token)
	if err != nil {
		return nil, err
	}
	if method != http.MethodGet {
		request.Header.Set("content-type", "application/x-www-form-urlencoded")
	}
	return request, nil
}

func (t *transport) signedRequest(
	ctx context.Context,
	method string,
	path string,
	query string,
	body []byte,
	timestamp int64,
	nonce string,
	signingKey []byte,
	signerID string,
	signerHeader string,
	token string,
) (*http.Request, error) {
	path = "/" + strings.TrimLeft(path, "/")
	canonical := jd2Canonical(method, path, query, body, timestamp, nonce, signerID)
	target := t.host + path
	if query != "" {
		target += "?" + query
	}
	var reader io.Reader
	if body != nil {
		reader = bytes.NewReader(body)
	}
	request, err := http.NewRequestWithContext(ctx, method, target, reader)
	if err != nil {
		return nil, fmt.Errorf("create JavDB request: %w", err)
	}
	request.Header.Set("accept-language", defaultLanguage)
	request.Header.Set("connection", "keep-alive")
	request.Header.Set(signerHeader, signerID)
	request.Header.Set("X-JD-Ts", fmt.Sprintf("%d", timestamp))
	request.Header.Set("X-JD-Nonce", nonce)
	request.Header.Set("X-JD-Sign", jd2Sign(signingKey, canonical))
	request.Header.Set("user-agent", userAgent)
	if signerHeader == "X-JD-Device" && token != "" {
		request.Header.Set("authorization", "Bearer "+token)
	}
	return request, nil
}
