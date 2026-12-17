package bridge

import (
	"context"
	"strings"
	"testing"

	"github.com/ppxb/miyabi/internal/database"
	"github.com/ppxb/miyabi/internal/domain"
	"github.com/ppxb/miyabi/internal/ent/subscription"
)

func openTestDB(t *testing.T) *database.Store {
	t.Helper()
	store, err := database.Open(context.Background(), t.TempDir())
	if err != nil {
		t.Fatalf("open test db: %v", err)
	}
	t.Cleanup(func() { _ = store.Close() })
	return store
}

func TestBridgeConfigTokenAndIgnored(t *testing.T) {
	ctx := context.Background()
	store := openTestDB(t)

	svc, err := New(ctx, store.Client, nil, nil)
	if err != nil {
		t.Fatalf("New: %v", err)
	}
	initial := svc.Status()
	if !initial.Enabled || len(initial.Token) != 48 {
		t.Fatalf("unexpected initial status: %+v", initial)
	}
	if !svc.VerifyToken(initial.Token) {
		t.Fatalf("expected initial token to verify")
	}
	if svc.VerifyToken("wrong") {
		t.Fatalf("expected wrong token to fail")
	}

	// Disable should reject even valid token.
	disabled := false
	server := "http://192.168.1.10:20030/"
	prefer := "uncensored"
	updated, err := svc.UpdateConfig(ctx, &disabled, &server, &prefer)
	if err != nil {
		t.Fatalf("UpdateConfig: %v", err)
	}
	if updated.Enabled || updated.ServerURL != "http://192.168.1.10:20030" || updated.MagnetPrefer != "uncensored" {
		t.Fatalf("unexpected updated config: %+v", updated)
	}
	if svc.VerifyToken(initial.Token) {
		t.Fatalf("disabled bridge must reject token")
	}

	// Invalid server URL should be rejected.
	bad := "ftp://example.com"
	if _, err := svc.UpdateConfig(ctx, nil, &bad, nil); err == nil {
		t.Fatalf("expected invalid server_url error")
	}

	// Re-enable and rotate token.
	enabled := true
	if _, err := svc.UpdateConfig(ctx, &enabled, nil, nil); err != nil {
		t.Fatalf("re-enable: %v", err)
	}
	rotated, err := svc.RotateToken(ctx)
	if err != nil {
		t.Fatalf("RotateToken: %v", err)
	}
	if rotated.Token == initial.Token || !svc.VerifyToken(rotated.Token) || svc.VerifyToken(initial.Token) {
		t.Fatalf("token rotation did not invalidate old token")
	}

	// Ignored list persists across service restarts.
	count, err := svc.SetIgnored(ctx, "ssis-001", true)
	if err != nil || count != 1 {
		t.Fatalf("SetIgnored = (%d, %v)", count, err)
	}
	reloaded, err := New(ctx, store.Client, nil, nil)
	if err != nil {
		t.Fatalf("reload New: %v", err)
	}
	if reloaded.Status().IgnoredCount != 1 || reloaded.Status().Token != rotated.Token {
		t.Fatalf("reloaded status mismatch: %+v", reloaded.Status())
	}
	if err := reloaded.ClearIgnored(ctx); err != nil {
		t.Fatalf("ClearIgnored: %v", err)
	}
	if reloaded.Status().IgnoredCount != 0 {
		t.Fatalf("expected 0 ignored after clear")
	}
}

func TestBridgeLookupStatesAndActorStats(t *testing.T) {
	ctx := context.Background()
	store := openTestDB(t)

	actorRec, err := store.Client.Actor.Create().
		SetProvider("javdb").
		SetSourceID("act1").
		SetName("三上悠亜").
		Save(ctx)
	if err != nil {
		t.Fatalf("create actor: %v", err)
	}

	movieRec, err := store.Client.Movie.Create().
		SetCode("SSIS-001").
		SetJavdbID("v001").
		SetTitle("Sample").
		AddActors(actorRec).
		Save(ctx)
	if err != nil {
		t.Fatalf("create movie: %v", err)
	}
	if _, err := store.Client.File.Create().
		SetMovieID(movieRec.ID).
		SetAccountID(domain.LocalAccountID).
		SetRootID("local").
		SetFileID("local-1").
		SetName("SSIS-001-C.mp4").
		SetSize(1024).
		Save(ctx); err != nil {
		t.Fatalf("create file: %v", err)
	}
	if _, err := store.Client.PlaybackProgress.Create().
		SetMovieID(movieRec.ID).
		SetFileID("local-1").
		SetPosition(600).
		SetDuration(1200).
		SetPlayed(false).
		Save(ctx); err != nil {
		t.Fatalf("create progress: %v", err)
	}
	if _, err := store.Client.Subscription.Create().
		SetKind(subscription.KindMovie).
		SetTargetID("v002").
		SetCode("ABP-123").
		SetTitle("ABP-123").
		Save(ctx); err != nil {
		t.Fatalf("create movie sub: %v", err)
	}
	if _, err := store.Client.Subscription.Create().
		SetKind(subscription.KindActor).
		SetTargetID("act1").
		SetCode("act1").
		SetTitle("三上悠亜").
		Save(ctx); err != nil {
		t.Fatalf("create actor sub: %v", err)
	}

	svc, err := New(ctx, store.Client, nil, nil)
	if err != nil {
		t.Fatalf("New: %v", err)
	}
	if _, err := svc.SetIgnored(ctx, "MIDE-999", true); err != nil {
		t.Fatalf("SetIgnored: %v", err)
	}

	states, err := svc.LookupStates(ctx, []LookupItem{
		{ID: "v001", Code: "ssis-001"},
		{ID: "v002", Code: "abp-123"},
		{ID: "v999", Code: "mide-999"},
	})
	if err != nil {
		t.Fatalf("LookupStates: %v", err)
	}
	if len(states) != 3 {
		t.Fatalf("len(states) = %d", len(states))
	}
	if states[0].State != "library" || states[0].LibraryID != movieRec.ID || !states[0].Chinese || states[0].Progress != 0.5 {
		t.Fatalf("unexpected state[0]: %+v", states[0])
	}
	if states[1].State != "none" || !states[1].Subscribed || states[1].SubscriptionID == 0 {
		t.Fatalf("unexpected state[1]: %+v", states[1])
	}
	if states[2].State != "none" || !states[2].Ignored {
		t.Fatalf("unexpected state[2]: %+v", states[2])
	}

	actorStats, err := svc.ActorStats(ctx, "act1", "三上悠亜")
	if err != nil {
		t.Fatalf("ActorStats: %v", err)
	}
	if actorStats.InLibrary != 1 || actorStats.Played != 0 || !actorStats.Subscribed {
		t.Fatalf("unexpected actorStats: %+v", actorStats)
	}
}

func TestRenderUserscriptSubstitutesAllPlaceholders(t *testing.T) {
	ctx := context.Background()
	store := openTestDB(t)
	svc, err := New(ctx, store.Client, nil, nil)
	if err != nil {
		t.Fatalf("New: %v", err)
	}
	script := svc.RenderUserscript("http://192.168.1.10:20030")
	for _, placeholder := range []string{"__SCRIPT_VERSION__", "__SCRIPT_URL__", "__DEFAULT_SERVER_JSON__", "__DEFAULT_TOKEN_JSON__"} {
		if strings.Contains(script, placeholder) {
			t.Fatalf("unreplaced placeholder %s in rendered userscript", placeholder)
		}
	}
	if !strings.Contains(script, "http://192.168.1.10:20030") || !strings.Contains(script, svc.Status().Token) {
		t.Fatalf("rendered userscript missing server URL or token")
	}
}
