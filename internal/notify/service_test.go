package notify

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"sync/atomic"
	"testing"

	"github.com/ppxb/miyabi/internal/database"
)

func TestNotifyUpdateAndTestDispatch(t *testing.T) {
	store, err := database.Open(t.Context(), t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer store.Close()

	var tgCalls, barkCalls, hookCalls atomic.Int32
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var body map[string]any
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
			t.Errorf("decode body: %v", err)
		}
		switch r.URL.Path {
		case "/botsecret/sendMessage":
			tgCalls.Add(1)
		case "/barkkey":
			barkCalls.Add(1)
		case "/hook":
			hookCalls.Add(1)
		default:
			t.Errorf("unexpected path: %s", r.URL.Path)
		}
		w.WriteHeader(http.StatusOK)
	}))
	defer srv.Close()

	svc, err := New(t.Context(), store.Client, nil, nil)
	if err != nil {
		t.Fatal(err)
	}
	svc.telegramURL = srv.URL

	cfg := defaultConfig()
	cfg.Enabled = true
	cfg.TelegramBotToken = "secret"
	cfg.TelegramChatID = "12345"
	cfg.BarkURL = srv.URL + "/barkkey"
	cfg.WebhookURL = srv.URL + "/hook"

	saved, err := svc.Update(t.Context(), cfg)
	if err != nil {
		t.Fatal(err)
	}
	if !saved.Enabled || saved.TelegramChatID != "12345" {
		t.Fatalf("saved = %+v", saved)
	}

	if err := svc.Test(t.Context()); err != nil {
		t.Fatal(err)
	}
	if tgCalls.Load() != 1 || barkCalls.Load() != 1 || hookCalls.Load() != 1 {
		t.Fatalf("calls = tg:%d bark:%d hook:%d", tgCalls.Load(), barkCalls.Load(), hookCalls.Load())
	}
}
