package api

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/ppxb/miyabi/internal/catalogue"
	"github.com/ppxb/miyabi/internal/domain"
	"github.com/ppxb/miyabi/internal/javdb"
)

type stubJavDBAccount struct {
	account    catalogue.JavDBAccount
	captcha    javdb.Captcha
	err        error
	loginUser  string
	loginPass  string
	captchaKey string
	captchaVal string
}

func (stub *stubJavDBAccount) JavDBAccount(context.Context) (catalogue.JavDBAccount, error) {
	return stub.account, stub.err
}

func (stub *stubJavDBAccount) FetchJavDBCaptcha(context.Context) (javdb.Captcha, error) {
	if stub.err != nil {
		return javdb.Captcha{}, stub.err
	}
	return stub.captcha, nil
}

func (stub *stubJavDBAccount) UpdateJavDBAccount(_ context.Context, username, password, captchaKey, captcha string) error {
	if stub.err != nil {
		return stub.err
	}
	stub.loginUser, stub.loginPass = username, password
	stub.captchaKey, stub.captchaVal = captchaKey, captcha
	stub.account = catalogue.JavDBAccount{Configured: true, LoggedIn: true, Username: username}
	return nil
}

func javdbTestRouter(manager JavDBAccountManager) http.Handler {
	return NewRouter(Dependencies{
		Access: NewAccessGateService("", ""),
		JavDB:  manager,
		Logger: slog.New(slog.NewTextHandler(io.Discard, nil)),
	})
}

func TestJavDBAccountEndpoints(t *testing.T) {
	stub := &stubJavDBAccount{
		account: catalogue.JavDBAccount{Configured: true, Username: "alice"},
		captcha: javdb.Captcha{CaptchaKey: "key-1", Image: "R0lGODlh", ExpiresIn: 300},
	}
	router := javdbTestRouter(stub)

	rec := httptest.NewRecorder()
	router.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/api/settings/javdb", nil))
	if rec.Code != http.StatusOK {
		t.Fatalf("GET status = %d", rec.Code)
	}
	var account catalogue.JavDBAccount
	if err := json.Unmarshal(rec.Body.Bytes(), &account); err != nil {
		t.Fatal(err)
	}
	if !account.Configured || account.LoggedIn || account.Username != "alice" {
		t.Fatalf("GET account = %+v", account)
	}

	rec = httptest.NewRecorder()
	router.ServeHTTP(rec, httptest.NewRequest(http.MethodPost, "/api/settings/javdb/captcha", nil))
	if rec.Code != http.StatusOK {
		t.Fatalf("captcha status = %d, body = %s", rec.Code, rec.Body)
	}
	var captcha javdb.Captcha
	if err := json.Unmarshal(rec.Body.Bytes(), &captcha); err != nil {
		t.Fatal(err)
	}
	if captcha.CaptchaKey != "key-1" || captcha.Image != "R0lGODlh" {
		t.Fatalf("captcha = %+v", captcha)
	}

	body, _ := json.Marshal(javdbAccountInput{
		Username:   "alice",
		Password:   "secret",
		CaptchaKey: "key-1",
		Captcha:    "1234",
	})
	rec = httptest.NewRecorder()
	request := httptest.NewRequest(http.MethodPost, "/api/settings/javdb", bytes.NewReader(body))
	request.Header.Set("Content-Type", "application/json")
	router.ServeHTTP(rec, request)
	if rec.Code != http.StatusOK {
		t.Fatalf("POST status = %d, body = %s", rec.Code, rec.Body)
	}
	if stub.loginUser != "alice" || stub.loginPass != "secret" || stub.captchaKey != "key-1" || stub.captchaVal != "1234" {
		t.Fatalf("login = %q / %q / %q / %q", stub.loginUser, stub.loginPass, stub.captchaKey, stub.captchaVal)
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &account); err != nil {
		t.Fatal(err)
	}
	if !account.Configured || !account.LoggedIn {
		t.Fatalf("POST account = %+v", account)
	}
}

func TestJavDBAccountRejectsEmptyCredentials(t *testing.T) {
	router := javdbTestRouter(&stubJavDBAccount{})
	for _, body := range []string{
		`{}`,
		`{"username":"alice"}`,
		`{"password":"secret"}`,
		`{"username":"alice","password":"secret"}`,
		`{"username":"","password":"secret","captcha_key":"k","captcha":"1234"}`,
	} {
		rec := httptest.NewRecorder()
		request := httptest.NewRequest(http.MethodPost, "/api/settings/javdb", bytes.NewReader([]byte(body)))
		request.Header.Set("Content-Type", "application/json")
		router.ServeHTTP(rec, request)
		if rec.Code != http.StatusBadRequest {
			t.Fatalf("body %s: status = %d", body, rec.Code)
		}
	}
}

func TestJavDBAccountReportsLoginFailure(t *testing.T) {
	stub := &stubJavDBAccount{err: domain.E(domain.KindUpstream, "JavDB 登录失败", nil)}
	router := javdbTestRouter(stub)
	body, _ := json.Marshal(javdbAccountInput{Username: "alice", Password: "wrong", CaptchaKey: "k", Captcha: "1234"})
	rec := httptest.NewRecorder()
	request := httptest.NewRequest(http.MethodPost, "/api/settings/javdb", bytes.NewReader(body))
	request.Header.Set("Content-Type", "application/json")
	router.ServeHTTP(rec, request)
	if rec.Code != http.StatusBadGateway {
		t.Fatalf("status = %d, body = %s", rec.Code, rec.Body)
	}
}
