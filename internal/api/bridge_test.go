package api

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/ppxb/miyabi/internal/bridge"
	"github.com/ppxb/miyabi/internal/database"
	"github.com/ppxb/miyabi/internal/domain"
	"github.com/ppxb/miyabi/internal/offline"
)

type stubBridgeOffline struct {
	addMovieID    string
	addHash       string
	directMovieID string
	directCode    string
	directHash    string
	directURL     string
}

func (s *stubBridgeOffline) Add(_ context.Context, movieID, hash string) (domain.OfflineSubmission, error) {
	s.addMovieID, s.addHash = movieID, hash
	return domain.OfflineSubmission{TaskID: 1, JavDBID: movieID, Hash: hash, Status: "running"}, nil
}

func (s *stubBridgeOffline) AddDirect(_ context.Context, movieID, code, hash string) (domain.OfflineSubmission, error) {
	s.directMovieID, s.directCode, s.directHash = movieID, code, hash
	return domain.OfflineSubmission{TaskID: 2, JavDBID: movieID, Code: code, Hash: hash, Status: "running"}, nil
}

func (s *stubBridgeOffline) AddDirectURL(_ context.Context, movieID, code, rawURL string) (domain.OfflineSubmission, error) {
	s.directMovieID, s.directCode, s.directURL = movieID, code, rawURL
	return domain.OfflineSubmission{TaskID: 3, JavDBID: movieID, Code: code, Status: "running"}, nil
}

func (s *stubBridgeOffline) Activity(context.Context) (offline.Activity, error) {
	return offline.Activity{Tasks: []domain.OfflineSubmission{}}, nil
}

func (s *stubBridgeOffline) Cancel(context.Context, int) (domain.OfflineSubmission, error) {
	return domain.OfflineSubmission{}, nil
}

func (s *stubBridgeOffline) TryNext(context.Context, int) (domain.OfflineSubmission, error) {
	return domain.OfflineSubmission{}, nil
}

func TestBridgeRoutesAuthCORSAndDirectOffline(t *testing.T) {
	ctx := context.Background()
	store, err := database.Open(ctx, t.TempDir())
	if err != nil {
		t.Fatalf("open db: %v", err)
	}
	defer store.Close()

	bridgeSvc, err := bridge.New(ctx, store.Client, nil, nil)
	if err != nil {
		t.Fatalf("bridge.New: %v", err)
	}
	offlineStub := &stubBridgeOffline{}
	gate := NewAccessGateService("secret-pass", "jwt-secret")
	router := NewRouter(Dependencies{
		Logger:    slog.New(slog.NewTextHandler(io.Discard, nil)),
		Access:    gate,
		Bridge:    bridgeSvc,
		Offline:   offlineStub,
		PublicURL: "http://192.168.1.10:20030",
	})

	token := bridgeSvc.Status().Token

	// Unauthorized bridge call must return 401.
	rec := httptest.NewRecorder()
	router.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/api/bridge/ping", nil))
	if rec.Code != http.StatusUnauthorized {
		t.Fatalf("unauthed ping status = %d", rec.Code)
	}

	// Userscript download with bridge token succeeds even when web access gate is enabled.
	rec = httptest.NewRecorder()
	router.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/api/bridge/115-jav.user.js?token="+token, nil))
	if rec.Code != http.StatusOK {
		t.Fatalf("userscript status = %d", rec.Code)
	}
	if !strings.Contains(rec.Body.String(), "==UserScript==") {
		t.Fatalf("userscript body missing header")
	}

	// Cross-origin POST with Bearer token succeeds (bypasses sameOriginMiddleware).
	hash := "0123456789abcdef0123456789abcdef01234567"
	payload, _ := json.Marshal(map[string]string{
		"javdb_id": "v100",
		"code":     "SSIS-100",
		"hash":     hash,
	})
	req := httptest.NewRequest(http.MethodPost, "/api/bridge/offline", bytes.NewReader(payload))
	req.Header.Set("Origin", "https://javdb.com")
	req.Header.Set("Sec-Fetch-Site", "cross-site")
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Authorization", "Bearer "+token)
	rec = httptest.NewRecorder()
	router.ServeHTTP(rec, req)
	if rec.Code != http.StatusAccepted {
		t.Fatalf("direct offline status = %d, body = %s", rec.Code, rec.Body.String())
	}
	if offlineStub.directMovieID != "v100" || offlineStub.directCode != "SSIS-100" || offlineStub.directHash != hash {
		t.Fatalf("AddDirect not invoked as expected: %+v", offlineStub)
	}
	if rec.Header().Get("Access-Control-Allow-Origin") != "https://javdb.com" {
		t.Fatalf("missing CORS header: %q", rec.Header().Get("Access-Control-Allow-Origin"))
	}

	// Smart pick (empty hash) delegates to normal Offline.Add.
	smartPayload, _ := json.Marshal(map[string]string{"javdb_id": "v200", "code": "SSIS-200"})
	req = httptest.NewRequest(http.MethodPost, "/api/bridge/offline", bytes.NewReader(smartPayload))
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Authorization", "Bearer "+token)
	rec = httptest.NewRecorder()
	router.ServeHTTP(rec, req)
	if rec.Code != http.StatusAccepted || offlineStub.addMovieID != "v200" {
		t.Fatalf("smart offline failed: status=%d stub=%+v", rec.Code, offlineStub)
	}

	// ED2K link delegates to AddDirectURL.
	ed2k := "ed2k://|file|DLDSS-573.mp4|7451768832|0123456789ABCDEF0123456789ABCDEF|/"
	ed2kPayload, _ := json.Marshal(map[string]string{"javdb_id": "v300", "code": "DLDSS-573", "url": ed2k})
	req = httptest.NewRequest(http.MethodPost, "/api/bridge/offline", bytes.NewReader(ed2kPayload))
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Authorization", "Bearer "+token)
	rec = httptest.NewRecorder()
	router.ServeHTTP(rec, req)
	if rec.Code != http.StatusAccepted || offlineStub.directURL != ed2k {
		t.Fatalf("ed2k offline failed: status=%d stub=%+v", rec.Code, offlineStub)
	}

	// Ignored list round-trip via bridge API.
	ignPayload, _ := json.Marshal(map[string]any{"code": "ssis-999", "ignored": true})
	req = httptest.NewRequest(http.MethodPost, "/api/bridge/ignored", bytes.NewReader(ignPayload))
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Authorization", "Bearer "+token)
	rec = httptest.NewRecorder()
	router.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("POST ignored status = %d", rec.Code)
	}
	req = httptest.NewRequest(http.MethodGet, "/api/bridge/ignored", nil)
	req.Header.Set("Authorization", "Bearer "+token)
	rec = httptest.NewRecorder()
	router.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), "SSIS-999") {
		t.Fatalf("GET ignored = %d %s", rec.Code, rec.Body.String())
	}

	// Search endpoint works cleanly even when library is nil in minimal test router.
	req = httptest.NewRequest(http.MethodGet, "/api/bridge/search?q=SSIS", nil)
	req.Header.Set("Authorization", "Bearer "+token)
	rec = httptest.NewRecorder()
	router.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("GET search status = %d", rec.Code)
	}
}
