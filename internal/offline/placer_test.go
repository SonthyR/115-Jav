package offline

import (
	"context"
	"errors"
	"strings"
	"testing"

	"github.com/ppxb/miyabi/internal/ent/offlinedownload"
	"github.com/ppxb/miyabi/internal/pan"
)

type placerFunc func(ctx context.Context, fileID, code string) (string, error)

func (f placerFunc) Place(ctx context.Context, fileID, code string) (string, error) {
	return f(ctx, fileID, code)
}

func (placerFunc) Inbox(context.Context) string { return "" }

func TestOfflineCompletionScansThePlacedFolder(t *testing.T) {
	for _, tc := range []struct {
		name   string
		placed string
		err    error
		want   string
	}{
		{"organized", "code-folder", nil, "code-folder"},
		{"left in place", "", errors.New("no rule"), "download-folder"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			service, record, input, _ := offlineFixture(t)
			calls := 0
			service.SetPlacer(placerFunc(func(_ context.Context, fileID, code string) (string, error) {
				calls++
				if fileID != "download-folder" || code != input.Code {
					t.Errorf("Place(%s, %s)", fileID, code)
				}
				return tc.placed, tc.err
			}))
			stubOf(t, service.drive).offlineTasks = func(context.Context, string, int) (pan.OfflinePage, error) {
				return pan.OfflinePage{PageCount: 1, Tasks: []pan.OfflineTask{
					{Hash: input.InfoHash, Status: 2, Progress: 100, FileID: "download-folder"},
				}}, nil
			}
			for range 2 {
				if err := service.Sync(t.Context()); err != nil {
					t.Fatal(err)
				}
			}
			current := service.database.OfflineDownload.GetX(t.Context(), record.ID)
			if current.FileID != tc.want || current.ScanTaskID == 0 || calls != 1 {
				t.Fatalf("file %q, scan %d, calls %d", current.FileID, current.ScanTaskID, calls)
			}
		})
	}
}

type inboxPlacer struct {
	placerFunc
	inbox string
}

func (p inboxPlacer) Inbox(context.Context) string { return p.inbox }

func TestOfflineAddSavesInTheOrganizeInbox(t *testing.T) {
	service, client := offlineAddFixture(t)
	service.SetPlacer(inboxPlacer{inbox: "inbox"})
	var directory string
	client.addOffline = func(_ context.Context, _, uri, dir string) (string, error) {
		directory = dir
		return strings.TrimPrefix(uri, "magnet:?xt=urn:btih:"), nil
	}
	if _, err := service.Add(t.Context(), "fixture-movie", ""); err != nil {
		t.Fatal(err)
	}
	if directory != "inbox" {
		t.Fatalf("saved in %q, want the inbox", directory)
	}
}

func TestOfflineDownloadLeftInTheInboxIsNotScanned(t *testing.T) {
	service, record, input, _ := offlineFixture(t)
	service.SetPlacer(inboxPlacer{inbox: "inbox", placerFunc: func(context.Context, string, string) (string, error) {
		return "", errors.New("scrape failed")
	}})
	stubOf(t, service.drive).offlineTasks = func(context.Context, string, int) (pan.OfflinePage, error) {
		return pan.OfflinePage{PageCount: 1, Tasks: []pan.OfflineTask{
			{Hash: input.InfoHash, Status: 2, Progress: 100, FileID: "download-folder", DirectoryID: "inbox"},
		}}, nil
	}
	if err := service.Sync(t.Context()); err != nil {
		t.Fatal(err)
	}
	current := service.database.OfflineDownload.GetX(t.Context(), record.ID)
	if current.Status != offlinedownload.StatusDone || current.ScanTaskID != 0 || current.FileID != "" || current.AwaitingLocation {
		t.Fatalf("status %s, scan %d, file %q, awaiting %v", current.Status, current.ScanTaskID, current.FileID, current.AwaitingLocation)
	}
}

func TestOfflineCompletionInInboxPlacesEvenWhenFileIDIsEmpty(t *testing.T) {
	service, record, input, _ := offlineFixture(t)
	calls := 0
	service.SetPlacer(inboxPlacer{inbox: "inbox", placerFunc: func(_ context.Context, fileID, code string) (string, error) {
		calls++
		if fileID != "" || code != input.Code {
			t.Errorf("Place(%q, %q)", fileID, code)
		}
		return "code-folder", nil
	}})
	stubOf(t, service.drive).offlineTasks = func(context.Context, string, int) (pan.OfflinePage, error) {
		return pan.OfflinePage{PageCount: 1, Tasks: []pan.OfflineTask{
			{Hash: input.InfoHash, Status: 2, Progress: 100, FileID: "", DirectoryID: "inbox"},
		}}, nil
	}
	if err := service.Sync(t.Context()); err != nil {
		t.Fatal(err)
	}
	current := service.database.OfflineDownload.GetX(t.Context(), record.ID)
	if current.Status != offlinedownload.StatusDone || current.FileID != "code-folder" || current.ScanTaskID == 0 || calls != 1 {
		t.Fatalf("status %s, file %q, scan %d, calls %d", current.Status, current.FileID, current.ScanTaskID, calls)
	}
}

func TestOfflineSubmitReplacesStaleED2KInboxHistory(t *testing.T) {
	service, client := offlineAddFixture(t)
	service.SetPlacer(inboxPlacer{inbox: "inbox"})
	ed2kMD4 := "c16dd0a68b66d1549b3e98d85689e4df"
	ed2kURL := "ed2k://|file|ATID-368.mp4|5000000000|" + ed2kMD4 + "|/"

	addCalls := 0
	removedHash := ""
	client.addOffline = func(_ context.Context, _, uri, dir string) (string, error) {
		addCalls++
		if uri != ed2kURL || dir != "inbox" {
			t.Errorf("AddOffline(%q, %q)", uri, dir)
		}
		if addCalls == 1 {
			return "", pan.ErrOfflineExists
		}
		return ed2kMD4, nil
	}
	client.offlineTasks = func(context.Context, string, int) (pan.OfflinePage, error) {
		return pan.OfflinePage{PageCount: 1, Tasks: []pan.OfflineTask{
			{Hash: ed2kMD4, Status: 2, Progress: 100, FileID: "inbox", DirectoryID: "inbox"},
		}}, nil
	}
	client.removeOffline = func(_ context.Context, _, hash string) error {
		removedHash = hash
		return nil
	}

	sub, err := service.AddDirectURL(t.Context(), "", "ATID-368", ed2kURL)
	if err != nil {
		t.Fatalf("AddDirectURL failed: %v", err)
	}
	if addCalls != 2 || removedHash != ed2kMD4 || sub.Status != string(offlinedownload.StatusRunning) {
		t.Fatalf("addCalls=%d removed=%q status=%q", addCalls, removedHash, sub.Status)
	}
}
