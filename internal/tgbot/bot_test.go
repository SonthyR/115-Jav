package tgbot

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/ppxb/miyabi/internal/catalogue"
	"github.com/ppxb/miyabi/internal/database"
	"github.com/ppxb/miyabi/internal/notify"
)

func TestExtractorsAndParseCommand(t *testing.T) {
	links := extractDirectLinks("推这两条\nmagnet:?xt=urn:btih:0123456789abcdef0123456789abcdef01234567\ned2k://|file|SSIS-001.mp4|12345|abcdef|/")
	if len(links) != 2 {
		t.Fatalf("extractDirectLinks = %v, want 2", links)
	}
	if id := extractJavDBID("看看这个 https://javdb.com/v/Rk6nEK 怎么样"); id != "Rk6nEK" {
		t.Fatalf("extractJavDBID = %q, want Rk6nEK", id)
	}
	codes := extractCodes("帮我查 ssis-001 和 MIDA-241")
	if len(codes) != 2 || codes[0] != "SSIS-001" || codes[1] != "MIDA-241" {
		t.Fatalf("extractCodes = %v", codes)
	}
	cmd, arg := parseCommand("/random@my_jav_bot 未看 中字")
	if cmd != "random" || arg != "未看 中字" {
		t.Fatalf("parseCommand = (%q, %q)", cmd, arg)
	}
}

func TestAuthorizationAndActionStore(t *testing.T) {
	b := New(Deps{})
	cfg := notify.Config{
		TelegramChatID:       "10001",
		TelegramAllowedUsers: "20002, 30003",
	}
	if !b.isAuthorized(cfg, 10001, 99999) {
		t.Fatal("primary chat_id must be authorized")
	}
	if !b.isAuthorized(cfg, -100999, 20002) {
		t.Fatal("allowed user_id must be authorized")
	}
	if b.isAuthorized(cfg, 88888, 77777) {
		t.Fatal("unknown chat/user must not be authorized")
	}

	store := newActionStore()
	k := store.put(botAction{Kind: actOfflineBest, Code: "SSIS-001"})
	if len(k) >= 64 {
		t.Fatalf("callback key too long: %d", len(k))
	}
	got, ok := store.get(k)
	if !ok || got.Code != "SSIS-001" || got.Kind != actOfflineBest {
		t.Fatalf("store.get = (%+v, %v)", got, ok)
	}
}

func TestScoreMagnetRespectsPreference(t *testing.T) {
	hdSub := catalogue.Magnet{Name: "SSIS-001-C.1080p.mp4", Size: 5 << 30, HD: true, HasSubtitle: true, FilesCount: 1}
	uncensored := catalogue.Magnet{Name: "SSIS-001-UC.mp4", Size: 6 << 30, HD: true, HasSubtitle: true, FilesCount: 1}
	restored := catalogue.Magnet{Name: "SSIS-001.restored_prob4.mp4", Size: 8 << 30, HD: true, FilesCount: 1}

	if scoreMagnet(uncensored, "uncensored") <= scoreMagnet(hdSub, "uncensored") {
		t.Fatal("uncensored preference should rank -UC higher")
	}
	if scoreMagnet(restored, "restored") <= scoreMagnet(hdSub, "restored") {
		t.Fatal("restored preference should rank restored higher")
	}
}

func TestBotPollingAndIDCommandRoundTrip(t *testing.T) {
	var (
		mu       sync.Mutex
		sentMsgs []string
		polled   bool
	)
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		switch {
		case strings.HasSuffix(r.URL.Path, "/getMe"):
			_, _ = w.Write([]byte(`{"ok":true,"result":{"id":1,"is_bot":true,"username":"test_115jav_bot"}}`))
		case strings.HasSuffix(r.URL.Path, "/setMyCommands"):
			_, _ = w.Write([]byte(`{"ok":true,"result":true}`))
		case strings.HasSuffix(r.URL.Path, "/getUpdates"):
			mu.Lock()
			first := !polled
			polled = true
			mu.Unlock()
			if first {
				_, _ = w.Write([]byte(`{"ok":true,"result":[{"update_id":10,"message":{"message_id":1,"from":{"id":555},"chat":{"id":555,"type":"private"},"text":"/id"}}]}`))
				return
			}
			time.Sleep(50 * time.Millisecond)
			_, _ = w.Write([]byte(`{"ok":true,"result":[]}`))
		case strings.HasSuffix(r.URL.Path, "/sendMessage"):
			var payload map[string]any
			_ = json.NewDecoder(r.Body).Decode(&payload)
			mu.Lock()
			if txt, ok := payload["text"].(string); ok {
				sentMsgs = append(sentMsgs, txt)
			}
			mu.Unlock()
			_, _ = w.Write([]byte(`{"ok":true,"result":{"message_id":2,"chat":{"id":555}}}`))
		default:
			_, _ = w.Write([]byte(`{"ok":true,"result":true}`))
		}
	}))
	defer srv.Close()

	store, err := database.Open(t.Context(), t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = store.Close() }()

	notifySvc, err := notify.New(t.Context(), store.Client, nil, nil)
	if err != nil {
		t.Fatal(err)
	}
	_, err = notifySvc.Update(t.Context(), notify.Config{
		TelegramBotToken:   "12345:TEST_TOKEN",
		TelegramChatID:     "555",
		TelegramBotEnabled: true,
	})
	if err != nil {
		t.Fatal(err)
	}

	bot := New(Deps{
		Notify:  notifySvc,
		BaseURL: srv.URL,
	})

	ctx, cancel := context.WithCancel(t.Context())
	done := make(chan struct{})
	go func() {
		bot.Run(ctx)
		close(done)
	}()

	deadline := time.Now().Add(3 * time.Second)
	for time.Now().Before(deadline) {
		mu.Lock()
		n := len(sentMsgs)
		mu.Unlock()
		if n > 0 {
			break
		}
		time.Sleep(25 * time.Millisecond)
	}
	cancel()
	<-done

	st := bot.Status()
	if st.BotUsername != "test_115jav_bot" {
		t.Fatalf("BotUsername = %q, want test_115jav_bot", st.BotUsername)
	}
	mu.Lock()
	defer mu.Unlock()
	if len(sentMsgs) == 0 || !strings.Contains(sentMsgs[0], "555") || !strings.Contains(sentMsgs[0], "已授权") {
		t.Fatalf("sentMsgs = %v", sentMsgs)
	}
}
