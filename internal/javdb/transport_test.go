package javdb

import (
	"context"
	"errors"
	"io"
	"net/url"
	"strings"
	"testing"

	http "github.com/bogdanfinn/fhttp"
)

type responseClient struct {
	response *http.Response
}

func (client *responseClient) Do(*http.Request) (*http.Response, error) {
	return client.response, nil
}

func (*responseClient) CloseIdleConnections() {}

type recordingClient struct {
	request *http.Request
	body    string
}

func (client *recordingClient) Do(request *http.Request) (*http.Response, error) {
	client.request = request
	body, err := io.ReadAll(request.Body)
	if err != nil {
		return nil, err
	}
	client.body = string(body)
	return &http.Response{
		StatusCode: 200,
		Header:     http.Header{},
		Body:       io.NopCloser(strings.NewReader(`{"success":true,"data":{}}`)),
	}, nil
}

func (*recordingClient) CloseIdleConnections() {}

type failingBody struct{}

func (failingBody) Read([]byte) (int, error) {
	return 0, errors.New("read failed")
}

func (failingBody) Close() error {
	return nil
}

func TestTransportBuildsSignedAppRequest(t *testing.T) {
	device := DeviceCredentials{DeviceID: "dev-1", DeviceSecret: "sec-1"}
	transport := &transport{host: "https://api.example", deviceUUID: "device-1", devices: newDeviceStore(device)}
	request, err := transport.newRequest(
		context.Background(),
		http.MethodGet,
		"/api/v2/search",
		url.Values{"q": {"SSIS-589"}},
		1784134914,
		"",
		device,
	)
	if err != nil {
		t.Fatal(err)
	}

	query := request.URL.Query()
	if query.Get("q") != "SSIS-589" || query.Get("device_uuid") != "device-1" {
		t.Fatalf("query = %v", query)
	}
	if query.Get("app_version") != appVersion || query.Get("platform") != "android" {
		t.Fatalf("public params = %v", query)
	}
	if got := request.Header.Get("accept-language"); got != "zh-TW" {
		t.Fatalf("accept-language = %q, want zh-TW", got)
	}
	if got := request.Header.Get("X-JD-Device"); got != "dev-1" {
		t.Fatalf("X-JD-Device = %q, want dev-1", got)
	}
	if got := request.Header.Get("X-JD-Ts"); got != "1784134914" {
		t.Fatalf("X-JD-Ts = %q", got)
	}
	nonce := request.Header.Get("X-JD-Nonce")
	wantSign := jd2Sign([]byte("sec-1"), jd2Canonical("GET", "/api/v2/search", request.URL.RawQuery, nil, 1784134914, nonce, "dev-1"))
	if got := request.Header.Get("X-JD-Sign"); got != wantSign {
		t.Fatalf("X-JD-Sign = %q, want %q", got, wantSign)
	}
	if got := request.Header.Get("user-agent"); got != userAgent {
		t.Fatalf("user-agent = %q", got)
	}
	if got := request.Header.Get("authorization"); got != "" {
		t.Fatalf("anonymous request carried authorization %q", got)
	}
}

func TestTransportAttachesBearerToken(t *testing.T) {
	device := DeviceCredentials{DeviceID: "dev-1", DeviceSecret: "sec-1"}
	transport := &transport{host: "https://api.example", deviceUUID: "device-1", devices: newDeviceStore(device)}
	request, err := transport.newRequest(
		context.Background(),
		http.MethodGet,
		"/api/v2/search",
		nil,
		1784134914,
		"token-1",
		device,
	)
	if err != nil {
		t.Fatal(err)
	}
	if got := request.Header.Get("authorization"); got != "Bearer token-1" {
		t.Fatalf("authorization = %q, want Bearer token-1", got)
	}
}

func TestTransportPostsSignedLoginForm(t *testing.T) {
	client := &recordingClient{}
	device := DeviceCredentials{DeviceID: "dev-1", DeviceSecret: "sec-1"}
	transport := &transport{host: "https://api.example", deviceUUID: "device-1", client: client, devices: newDeviceStore(device)}
	err := transport.request(context.Background(), http.MethodPost, "/api/v1/sessions", url.Values{
		"username": {"alice"},
		"password": {"secret"},
	}, nil, "")
	if err != nil {
		t.Fatal(err)
	}

	request := client.request
	if request.Method != http.MethodPost {
		t.Fatalf("method = %s, want POST", request.Method)
	}
	if got := request.Header.Get("content-type"); got != "application/x-www-form-urlencoded" {
		t.Fatalf("content-type = %q", got)
	}
	if got := request.Header.Get("authorization"); got != "" {
		t.Fatalf("login request carried authorization %q", got)
	}
	if got := request.Header.Get("X-JD-Sign"); got == "" {
		t.Fatal("login request is not signed")
	}
	form, err := url.ParseQuery(client.body)
	if err != nil {
		t.Fatal(err)
	}
	if form.Get("username") != "alice" || form.Get("password") != "secret" {
		t.Fatalf("login form = %v", form)
	}
	if request.URL.Query().Get("device_uuid") != "device-1" {
		t.Fatalf("public params missing from POST query: %q", request.URL.RawQuery)
	}
}

func TestTransportClassifiesResponseReadFailureAsNetworkError(t *testing.T) {
	device := DeviceCredentials{DeviceID: "dev-1", DeviceSecret: "sec-1"}
	transport := &transport{
		host:       "https://api.example",
		deviceUUID: "device-1",
		devices:    newDeviceStore(device),
		client: &responseClient{response: &http.Response{
			StatusCode: 200,
			Body:       failingBody{},
		}},
	}

	err := transport.getJSON(context.Background(), "/api/v2/search", nil, nil)
	var network *networkError
	if !errors.As(err, &network) || !strings.Contains(err.Error(), "read JavDB response") {
		t.Fatalf("error = %v, want networkError", err)
	}
}

type infiniteBody struct{}

func (infiniteBody) Read(p []byte) (int, error) {
	for i := range p {
		p[i] = 'x'
	}
	return len(p), nil
}

func (infiniteBody) Close() error {
	return nil
}

func TestTransportLimitsResponseBodyExceedingMax(t *testing.T) {
	transport := &transport{
		host:       "https://api.example",
		deviceUUID: "device-1",
		client: &responseClient{response: &http.Response{
			StatusCode: 200,
			Body:       infiniteBody{},
		}},
	}

	err := transport.getJSON(context.Background(), "/api/v2/search", nil, nil)
	var network *networkError
	if !errors.As(err, &network) || !strings.Contains(err.Error(), "exceeded") {
		t.Fatalf("error = %v, want networkError with exceeded limit", err)
	}
}

var _ io.ReadCloser = failingBody{}
var _ io.ReadCloser = infiniteBody{}
