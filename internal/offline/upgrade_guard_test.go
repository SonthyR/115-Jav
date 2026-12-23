package offline

import (
	"testing"

	"github.com/ppxb/miyabi/internal/domain"
)

func TestDowngradeReason(t *testing.T) {
	const gib = 1024 * 1024 * 1024

	// Upgrading ordinary -UC to LTX should be allowed.
	if reason := downgradeReason(
		domain.Magnet{Name: "FNS-278-UC.LTX模型破解.torrent", Size: 6 * gib, HD: true},
		UpgradeBaseline{Code: "FNS-278", Summary: "5.00 GB · 无码 · 中字", SizeBytes: 5 * gib, Chinese: true, Uncensored: true},
		"ltx",
	); reason != "" {
		t.Fatalf("expected upgrading ordinary -UC to LTX to be allowed, got reason=%q", reason)
	}

	// Upgrading censored Chinese sub to LTX (without embedded sub) should be allowed under ltx mode.
	if reason := downgradeReason(
		domain.Magnet{Name: "JUR-890-LTX.无码破解.torrent", Size: 7 * gib, HD: true},
		UpgradeBaseline{Code: "JUR-890", Summary: "5.00 GB · 中字", SizeBytes: 5 * gib, Chinese: true},
		"ltx",
	); reason != "" {
		t.Fatalf("expected upgrading censored subbed movie to LTX to be allowed, got reason=%q", reason)
	}

	// Already LTX in library -> non-LTX candidate must be blocked!
	if reason := downgradeReason(
		domain.Magnet{Name: "JUR-890-UC.torrent", Size: 8 * gib, HD: true, HasSubtitle: true},
		UpgradeBaseline{Code: "JUR-890", Summary: "7.18 GB · LTX · 中字", SizeBytes: 7 * gib, Chinese: true, Uncensored: true, LTX: true},
		"ltx",
	); reason == "" {
		t.Fatalf("expected non-LTX candidate to be blocked when library already has LTX")
	}

	// Already Chinese HD 5GB -> same-tier 5.2GB without LTX/4K/uncensored gain must be blocked!
	if reason := downgradeReason(
		domain.Magnet{Name: "PRWF-017-C.torrent", Size: 52 * gib / 10, HD: true, HasSubtitle: true},
		UpgradeBaseline{Code: "PRWF-017", Summary: "5.00 GB · 中字", SizeBytes: 5 * gib, Chinese: true},
		"hd_sub",
	); reason == "" {
		t.Fatalf("expected lateral non-improving candidate to be blocked")
	}
}
