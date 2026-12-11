package catalogue

import (
	"context"
	"errors"
	"testing"

	"github.com/ppxb/miyabi/internal/database"
	"github.com/ppxb/miyabi/internal/domain"
	"github.com/ppxb/miyabi/internal/javdb"
)

type accountProvider struct {
	stubProviderWithMagnets
	username   string
	password   string
	captchaKey string
	captcha    string
	token      string
	loggedIn   bool
	loginErr   error
	captchaRes javdb.Captcha
	captchaErr error
}

func (provider *accountProvider) FetchCaptcha(context.Context) (javdb.Captcha, error) {
	if provider.captchaErr != nil {
		return javdb.Captcha{}, provider.captchaErr
	}
	return provider.captchaRes, nil
}

func (provider *accountProvider) LoginWithCaptcha(_ context.Context, username, password, captchaKey, captcha string) error {
	if provider.loginErr != nil {
		return provider.loginErr
	}
	provider.username, provider.password = username, password
	provider.captchaKey, provider.captcha = captchaKey, captcha
	provider.token, provider.loggedIn = "tok-saved", true
	return nil
}

func (provider *accountProvider) LoggedIn() bool   { return provider.loggedIn }
func (provider *accountProvider) Token() string    { return provider.token }
func (provider *accountProvider) Username() string { return provider.username }

func TestUpdateJavDBAccountPersistsCredentialsAndToken(t *testing.T) {
	store, err := database.Open(t.Context(), t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer store.Close()

	provider := &accountProvider{}
	service, err := NewWithClients(t.Context(), store.Client, provider, nil, nil)
	if err != nil {
		t.Fatal(err)
	}
	defer service.Close()

	if err := service.UpdateJavDBAccount(t.Context(), " alice ", "secret", "key-1", "1234"); err != nil {
		t.Fatal(err)
	}
	account, err := service.JavDBAccount(t.Context())
	if err != nil || !account.Configured || !account.LoggedIn || account.Username != "alice" {
		t.Fatalf("account = %+v, error = %v", account, err)
	}
	if provider.username != "alice" || provider.password != "secret" || provider.captchaKey != "key-1" || provider.captcha != "1234" {
		t.Fatalf("login args = %q / %q / %q / %q", provider.username, provider.password, provider.captchaKey, provider.captcha)
	}
	stored, found, err := database.LoadSetting[javdb.Credentials](t.Context(), store.Client, javdbAccountSetting)
	if err != nil || !found || stored.Username != "alice" || stored.Password != "secret" || stored.Token != "tok-saved" {
		t.Fatalf("stored account = %+v, found = %t, error = %v", stored, found, err)
	}
}

func TestUpdateJavDBAccountRejectsInvalidCredentials(t *testing.T) {
	tests := []struct {
		name string
		err  error
	}{
		{"auth action", &javdb.APIError{Action: "Unauthorized", Message: "bad password"}},
		{"HTTP 401", &javdb.HTTPError{StatusCode: 401}},
		{"HTTP 403", &javdb.HTTPError{StatusCode: 403}},
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			store, err := database.Open(t.Context(), t.TempDir())
			if err != nil {
				t.Fatal(err)
			}
			defer store.Close()

			provider := &accountProvider{loginErr: test.err}
			service, err := NewWithClients(t.Context(), store.Client, provider, nil, nil)
			if err != nil {
				t.Fatal(err)
			}
			defer service.Close()

			err = service.UpdateJavDBAccount(t.Context(), "alice", "wrong", "key-1", "1234")
			if err == nil || !domain.IsKind(err, domain.KindInvalid) {
				t.Fatalf("error = %v, want an invalid credentials error", err)
			}
			if got := domain.PublicMessage(err); got != "JavDB 用户名或密码错误，请检查后重试" {
				t.Fatalf("public message = %q", got)
			}
			if !errors.Is(err, test.err) {
				t.Fatalf("error = %v, want preserved cause %v", err, test.err)
			}
			if _, found, err := database.LoadSetting[javdb.Credentials](t.Context(), store.Client, javdbAccountSetting); err != nil || found {
				t.Fatalf("rejected credentials were stored: found = %t, error = %v", found, err)
			}
		})
	}
}

func TestUpdateJavDBAccountSurfacesAPIErrorMessage(t *testing.T) {
	store, err := database.Open(t.Context(), t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer store.Close()

	apiErr := &javdb.APIError{Action: "CaptchaInvalid", Message: "驗證碼錯誤"}
	provider := &accountProvider{loginErr: apiErr}
	service, err := NewWithClients(t.Context(), store.Client, provider, nil, nil)
	if err != nil {
		t.Fatal(err)
	}
	defer service.Close()

	err = service.UpdateJavDBAccount(t.Context(), "alice", "secret", "key-1", "0000")
	if err == nil || !domain.IsKind(err, domain.KindInvalid) {
		t.Fatalf("error = %v, want invalid error", err)
	}
	if got := domain.PublicMessage(err); got != "JavDB 返回了错误：驗證碼錯誤" {
		t.Fatalf("public message = %q", got)
	}
}

func TestUpdateJavDBAccountReportsLoginOutage(t *testing.T) {
	store, err := database.Open(t.Context(), t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer store.Close()

	loginErr := &javdb.HTTPError{StatusCode: 502}
	provider := &accountProvider{loginErr: loginErr}
	service, err := NewWithClients(t.Context(), store.Client, provider, nil, nil)
	if err != nil {
		t.Fatal(err)
	}
	defer service.Close()

	err = service.UpdateJavDBAccount(t.Context(), "alice", "secret", "key-1", "1234")
	if err == nil || !domain.IsKind(err, domain.KindUpstream) {
		t.Fatalf("error = %v, want an upstream error", err)
	}
	if got := domain.PublicMessage(err); got != "连不上 JavDB，请检查网络或代理后重试" {
		t.Fatalf("public message = %q", got)
	}
	if !errors.Is(err, loginErr) {
		t.Fatalf("error = %v, want preserved cause %v", err, loginErr)
	}
}

func TestNewRestoresJavDBAccountOverEnvironmentDefaults(t *testing.T) {
	store, err := database.Open(t.Context(), t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer store.Close()

	stored := javdb.Credentials{Username: "stored", Password: "stored-secret", Token: "persisted-token"}
	if err := database.SaveSetting(t.Context(), store.Client, javdbAccountSetting, stored); err != nil {
		t.Fatal(err)
	}
	service, err := New(t.Context(), store.Client, nil, nil, nil, javdb.Credentials{Username: "env", Password: "env-secret"})
	if err != nil {
		t.Fatal(err)
	}
	defer service.Close()

	account, err := service.JavDBAccount(t.Context())
	if err != nil || !account.Configured || !account.LoggedIn || account.Username != "stored" {
		t.Fatalf("account = %+v, error = %v", account, err)
	}
}
