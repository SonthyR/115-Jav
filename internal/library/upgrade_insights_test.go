package library

import (
	"context"
	"strings"
	"testing"
	"time"

	"github.com/ppxb/miyabi/internal/domain"
	subtitlemeta "github.com/ppxb/miyabi/internal/domain/subtitle"
	"github.com/ppxb/miyabi/internal/ent/file"
	"github.com/ppxb/miyabi/internal/export"
)

func TestUpgradeLifecycleReconcilesOldFiles(t *testing.T) {
	lib, _, _ := libraryFixture(t)
	ctx := t.Context()

	film := lib.database.Movie.Create().
		SetCode("JUR-642").
		SetTitle("Test Upgrade Movie").
		SetJavdbID("jd-jur642").
		SetRating(4.5).
		SaveX(ctx)
	oldFile := lib.database.File.Create().
		SetFileID("old-file-1").
		SetName("JUR-642.mp4").
		SetSize(1200 * 1024 * 1024).
		SetAccountID(domain.LocalAccountID).
		SetRootID("local").
		SetMovieID(film.ID).
		SaveX(ctx)

	overview, err := lib.UpgradeOverview(ctx, "all", 20)
	if err != nil {
		t.Fatalf("UpgradeOverview error: %v", err)
	}
	if len(overview.Candidates) != 1 || overview.Candidates[0].Code != "JUR-642" {
		t.Fatalf("expected JUR-642 as upgrade candidate, got %+v", overview.Candidates)
	}

	var doneRecords []UpgradeRecord
	lib.SetOnUpgradeDone(func(r UpgradeRecord) {
		doneRecords = append(doneRecords, r)
	})

	ticket, err := lib.RegisterUpgrade(ctx, film.ID, "", "", "unit-test")
	if err != nil {
		t.Fatalf("RegisterUpgrade error: %v", err)
	}
	if !lib.IsPendingUpgrade(ctx, "jur-642") {
		t.Fatalf("expected jur-642 to be pending upgrade")
	}

	// Reconciling before a new video arrives must NOT delete the old file or complete the upgrade.
	lib.ReconcileUpgrades(ctx, "JUR-642")
	if !lib.IsPendingUpgrade(ctx, "JUR-642") {
		t.Fatalf("upgrade should remain pending before new file arrives")
	}
	if count, _ := lib.database.File.Query().Where(file.IDEQ(oldFile.ID)).Count(ctx); count != 1 {
		t.Fatalf("old file should still exist while pending")
	}

	// Now a better version lands in the library.
	lib.database.File.Create().
		SetFileID("new-file-2").
		SetName("JUR-642-UC.mp4").
		SetSize(5 * 1024 * 1024 * 1024).
		SetAccountID(domain.LocalAccountID).
		SetRootID("local").
		SetMovieID(film.ID).
		SaveX(ctx)

	lib.ReconcileUpgrades(ctx, "JUR-642")

	if lib.IsPendingUpgrade(ctx, "JUR-642") {
		t.Fatalf("expected upgrade to be completed after new file arrived")
	}
	if count, _ := lib.database.File.Query().Where(file.IDEQ(oldFile.ID)).Count(ctx); count != 0 {
		t.Fatalf("expected old file record to be removed after reconciliation")
	}
	if len(doneRecords) != 1 || doneRecords[0].ID != ticket.ID || doneRecords[0].Status != "done" {
		t.Fatalf("expected onUpgradeDone callback once, got %+v", doneRecords)
	}
}

func TestLibraryInsightsComputesCoverageAndRankings(t *testing.T) {
	lib, _, _ := libraryFixture(t)
	ctx := t.Context()

	a1 := lib.database.Actor.Create().SetProvider("javdb").SetSourceID("a1").SetName("Alice").SaveX(ctx)
	t1 := lib.database.Tag.Create().SetProvider("javdb").SetSourceID("t1").SetName("剧情").SaveX(ctx)
	y2025 := time.Date(2025, 6, 1, 0, 0, 0, 0, time.UTC)

	m1 := lib.database.Movie.Create().
		SetCode("ABP-101").
		SetTitle("Movie One").
		SetMakerName("S1").
		SetSeriesName("Best Series").
		SetReleaseDate(y2025).
		SetDuration(120).
		SetRating(4.6).
		AddActors(a1).
		AddTags(t1).
		SaveX(ctx)
	lib.database.File.Create().
		SetFileID("f1").
		SetName("ABP-101-UC-4K.mp4").
		SetSize(7 * 1024 * 1024 * 1024).
		SetAccountID(domain.LocalAccountID).
		SetRootID("local").
		SetMovieID(m1.ID).
		SaveX(ctx)
	lib.database.PlaybackProgress.Create().
		SetMovieID(m1.ID).
		SetFileID("f1").
		SetPosition(7200).
		SetDuration(7200).
		SetPlayed(true).
		SaveX(ctx)

	m2 := lib.database.Movie.Create().
		SetCode("ABP-102").
		SetTitle("Movie Two").
		SetMakerName("S1").
		SetReleaseDate(y2025).
		SetDuration(100).
		SetRating(4.0).
		AddActors(a1).
		SaveX(ctx)
	lib.database.File.Create().
		SetFileID("f2").
		SetName("ABP-102.mp4").
		SetSize(1500 * 1024 * 1024).
		SetAccountID(domain.LocalAccountID).
		SetRootID("local").
		SetMovieID(m2.ID).
		SaveX(ctx)

	insights, err := lib.Insights(ctx)
	if err != nil {
		t.Fatalf("Insights error: %v", err)
	}
	if insights.Overview.TotalMovies != 2 || insights.Overview.WatchedCount != 1 || insights.Overview.ChineseCount != 1 || insights.Overview.FourKCount != 1 || insights.Overview.SmallVideoCount != 1 {
		t.Fatalf("unexpected overview: %+v", insights.Overview)
	}
	if len(insights.TopActors) != 1 || insights.TopActors[0].Name != "Alice" || insights.TopActors[0].Count != 2 {
		t.Fatalf("unexpected top actors: %+v", insights.TopActors)
	}
	if len(insights.TopMakers) != 1 || insights.TopMakers[0].Name != "S1" || insights.TopMakers[0].Count != 2 {
		t.Fatalf("unexpected top makers: %+v", insights.TopMakers)
	}
	if len(insights.LargestMovies) != 2 || insights.LargestMovies[0].Code != "ABP-101" {
		t.Fatalf("unexpected largest movies: %+v", insights.LargestMovies)
	}
}

func TestShortOVANotFlaggedAsLowQualityUpgradeCandidate(t *testing.T) {
	lib, _, _ := libraryFixture(t)
	ctx := t.Context()

	ova := lib.database.Movie.Create().
		SetCode("GLOD-265").
		SetTitle("Short OVA").
		SetDuration(25).
		SaveX(ctx)
	lib.database.File.Create().
		SetFileID("ova-1").
		SetName("GLOD-265-C.mp4").
		SetSize(450 * 1024 * 1024).
		SetAccountID(domain.LocalAccountID).
		SetRootID("local").
		SetMovieID(ova.ID).
		SaveX(ctx)

	overview, err := lib.UpgradeOverview(ctx, "small", 20)
	if err != nil {
		t.Fatalf("UpgradeOverview error: %v", err)
	}
	if overview.SmallCount != 0 || len(overview.Candidates) != 0 {
		t.Fatalf("expected 25-min 450MB OVA not to be flagged as low quality, got %+v", overview)
	}
}

type stubUpgradeSubExporter struct {
	calls []subtitlemeta.Target
}

func (s *stubUpgradeSubExporter) Export(_ context.Context, _ int, target subtitlemeta.Target) (int, error) {
	s.calls = append(s.calls, target)
	return 1, nil
}

func TestReconcileUpgradeAutoBackfillsSubtitles(t *testing.T) {
	lib, _, _ := libraryFixture(t)
	ctx := t.Context()

	lib.exportMgr = export.NewManager(export.Config{EmbyDir: t.TempDir()})
	stub := &stubUpgradeSubExporter{}
	lib.SetSubtitleExporter(stub)

	film := lib.database.Movie.Create().
		SetCode("JUR-890").
		SetTitle("Upgrade To Unsubbed LTX").
		SetDuration(120).
		SaveX(ctx)
	lib.database.File.Create().
		SetFileID("old-subbed-1").
		SetName("JUR-890-C.mp4").
		SetSize(5 * 1024 * 1024 * 1024).
		SetAccountID(domain.LocalAccountID).
		SetRootID("local").
		SetMovieID(film.ID).
		SaveX(ctx)

	var doneRecords []UpgradeRecord
	lib.SetOnUpgradeDone(func(r UpgradeRecord) {
		doneRecords = append(doneRecords, r)
	})

	if _, err := lib.RegisterUpgrade(ctx, film.ID, "", "", "upgrade-to-ltx"); err != nil {
		t.Fatalf("RegisterUpgrade error: %v", err)
	}

	// New unsubbed LTX version arrives.
	lib.database.File.Create().
		SetFileID("new-ltx-1").
		SetName("JUR-890-U-LTX.mp4").
		SetSize(7 * 1024 * 1024 * 1024).
		SetAccountID(domain.LocalAccountID).
		SetRootID("local").
		SetMovieID(film.ID).
		SaveX(ctx)

	lib.ReconcileUpgrades(ctx, "JUR-890")

	if len(stub.calls) != 1 {
		t.Fatalf("expected 1 automatic subtitle backfill call, got %d", len(stub.calls))
	}
	gotTarget := stub.calls[0]
	if gotTarget.Code != "JUR-890" || !gotTarget.Uncensored || gotTarget.DurationMinutes != 120 {
		t.Fatalf("unexpected subtitle backfill target: %+v", gotTarget)
	}
	if len(doneRecords) != 1 || !strings.Contains(doneRecords[0].NewSummary, "LTX") || !strings.Contains(doneRecords[0].NewSummary, "中字") {
		t.Fatalf("expected completed upgrade summary to show LTX + 中字, got %+v", doneRecords)
	}
}
