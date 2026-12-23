package magnet

import (
	"testing"

	"github.com/ppxb/miyabi/internal/domain"
)

func TestIsLTXRealWorldSamples(t *testing.T) {
	shouldMatch := []string{
		"JUR-890 七海蒂娜 LTX_restored.mp4",
		"JUR-890-LTX.无码破解.torrent",
		"FNS-278-UC.LTX模型破解.torrent",
		"avfan06.com@FNS-278_restored_wm.mp4 LTX",
		"avfan07.com@SNOS-461_restored_LTX_wm.mp4",
		"SNOS-461-LTX",
		"avfan07.com@MIDA-837-U-LTX_chf3_prob4.mp4",
		"avfan10.com@HMN-911_restored.mp4 LTX",
		"SSIS-001-LTX2.mp4",
		"SSIS-001-Jasna.mp4",
		"LTX-001-LTX.mp4",
	}
	for _, name := range shouldMatch {
		if !IsLTX(name) {
			t.Errorf("expected IsLTX(%q) = true, got false", name)
		}
	}

	shouldNotMatch := []string{
		"PRWF-017-UC.torrent",
		"JUR-890-UC.torrent",
		"HMN-910-UC",
		"HMN-910-U.无码破解.torrent",
		"HMN-911-UC.无码破解.torrent",
		"MIDA-837-UC",
		"MIDA-837-U.无码破解.torrent",
		"avfan07.com@SNOS-461_Restored.mp4",
		"avfan09.com@FNS-278.restored_prob4.mp4",
		"avfan10.com@hmn-911_restored_chf3_iris3.mp4",
		"avfan09.com@JUR-890_restored_apo8_iris2.mp4",
		"LTX-001.mp4",
	}
	for _, name := range shouldNotMatch {
		if IsLTX(name) {
			t.Errorf("expected IsLTX(%q) = false, got true", name)
		}
	}
}

func TestIsCodeMismatchRealWorldSamples(t *testing.T) {
	if !IsCodeMismatch("JUR-897-LTX.无码破解.torrent", "MIDA-837") {
		t.Fatalf("expected JUR-897 on MIDA-837 to be flagged as code mismatch")
	}
	okCases := [][2]string{
		{"avfan07.com@MIDA-837-U-LTX_chf3_prob4.mp4", "MIDA-837"},
		{"MIDA-837-UC", "MIDA-837"},
		{"avfan10.com@hmn-911_restored_chf3_iris3.mp4", "HMN-911"},
		{"avfan07.com@SNOS-461_restored_LTX_wm.mp4", "SNOS-461"},
		{"FNS-278-UC.LTX模型破解.torrent", "FNS-278"},
		{"七海蒂娜 4K无码中字.mp4", "JUR-890"},
	}
	for _, tc := range okCases {
		if IsCodeMismatch(tc[0], tc[1]) {
			t.Errorf("expected IsCodeMismatch(%q, %q) = false, got true", tc[0], tc[1])
		}
	}
}

func gibBytes(v float64) int64 {
	return int64(v * 1024 * 1024 * 1024)
}

func TestPickForPreferLTXRealWorldScenarios(t *testing.T) {
	// Scenario 1: JUR-890 — LTX + Subtitle beats LTX-only beats ordinary -UC beats Topaz restored.
	jurMags := []domain.Magnet{
		{Hash: "topaz", Name: "avfan09.com@JUR-890_restored_apo8_iris2.mp4", Size: gibBytes(20), HD: true, FilesCount: 1},
		{Hash: "uc", Name: "JUR-890-UC.torrent", Size: gibBytes(4.58), HD: true, FilesCount: 1},
		{Hash: "ltx-only", Name: "JUR-890-LTX.无码破解.torrent", Size: gibBytes(7.21), HD: true, FilesCount: 1},
		{Hash: "ltx-sub", Name: "JUR-890 七海蒂娜 LTX_restored.mp4", Size: gibBytes(7.18), HD: true, HasSubtitle: true, FilesCount: 1},
	}
	best, ok := PickForPrefer(jurMags, "JUR-890", "ltx")
	if !ok || best.Hash != "ltx-sub" {
		t.Fatalf("JUR-890 expected ltx-sub, got %+v (ok=%v)", best, ok)
	}

	// Scenario 2: MIDA-837 — bogus JUR-897-LTX must NEVER be selected!
	midaMags := []domain.Magnet{
		{Hash: "wrong-code", Name: "JUR-897-LTX.无码破解.torrent", Size: gibBytes(6.94), HD: true, FilesCount: 1},
		{Hash: "uc", Name: "MIDA-837-UC", Size: gibBytes(3.84), HD: true, FilesCount: 5},
		{Hash: "u", Name: "MIDA-837-U.无码破解.torrent", Size: gibBytes(3.17), HD: true, FilesCount: 1},
		{Hash: "ltx-38g", Name: "avfan07.com@MIDA-837-U-LTX_chf3_prob4.mp4", Size: gibBytes(38), HD: true, FilesCount: 1},
	}
	best, ok = PickForPrefer(midaMags, "MIDA-837", "ltx")
	if !ok || best.Hash == "wrong-code" {
		t.Fatalf("MIDA-837 must reject wrong-code JUR-897-LTX, got %+v", best)
	}
	if best.Hash != "ltx-38g" {
		t.Fatalf("MIDA-837 under ltx mode expected ltx-38g, got %+v", best)
	}

	// Scenario 2b: If a golden-size MIDA-837 LTX exists, it must beat the 38GB Topaz LTX monster!
	midaMags = append(midaMags, domain.Magnet{
		Hash: "ltx-7g", Name: "MIDA-837-LTX.无码破解.torrent", Size: gibBytes(7), HD: true, FilesCount: 1,
	})
	best, ok = PickForPrefer(midaMags, "MIDA-837", "ltx")
	if !ok || best.Hash != "ltx-7g" {
		t.Fatalf("MIDA-837 expected golden-size ltx-7g over 38GB monster, got %+v", best)
	}

	// Scenario 3: FNS-278 — -UC.LTX模型破解 beats LTX without sub beats 21GB prob4.
	fnsMags := []domain.Magnet{
		{Hash: "prob4", Name: "avfan09.com@FNS-278.restored_prob4.mp4", Size: gibBytes(21.25), HD: true, FilesCount: 1},
		{Hash: "ltx-end", Name: "avfan06.com@FNS-278_restored_wm.mp4 LTX", Size: gibBytes(7), HD: true, FilesCount: 1},
		{Hash: "ltx-uc", Name: "FNS-278-UC.LTX模型破解.torrent", Size: gibBytes(5.43), HD: true, FilesCount: 1},
	}
	best, ok = PickForPrefer(fnsMags, "FNS-278", "ltx")
	if !ok || best.Hash != "ltx-uc" {
		t.Fatalf("FNS-278 expected ltx-uc, got %+v", best)
	}

	// Scenario 4: HMN-911 — 8.85GB LTX beats 5.65GB -UC beats 33GB iris3 under LTX-first order.
	hmnMags := []domain.Magnet{
		{Hash: "uc", Name: "HMN-911-UC.无码破解.torrent", Size: gibBytes(5.65), HD: true, FilesCount: 1},
		{Hash: "iris3", Name: "avfan10.com@hmn-911_restored_chf3_iris3.mp4", Size: gibBytes(33.13), HD: true, FilesCount: 1},
		{Hash: "ltx", Name: "avfan10.com@HMN-911_restored.mp4 LTX", Size: gibBytes(8.85), HD: true, FilesCount: 1},
	}
	best, ok = PickForPrefer(hmnMags, "HMN-911", "ltx,sub,hd,uncensored,restored")
	if !ok || best.Hash != "ltx" {
		t.Fatalf("HMN-911 (ltx first) expected ltx, got %+v", best)
	}

	// Scenario 5: Swapping custom priority to sub-first ("sub,ltx,hd,uncensored,restored") picks -UC over unsubbed LTX.
	best, ok = PickForPrefer(hmnMags, "HMN-911", "sub,ltx,hd,uncensored,restored")
	if !ok || best.Hash != "uc" {
		t.Fatalf("HMN-911 (sub first) expected uc, got %+v", best)
	}

	// Scenario 6: NormalizePrefer preserves legacy tokens and canonicalizes custom partial lists.
	if got := NormalizePrefer("uncensored"); got != "uncensored" {
		t.Fatalf("expected legacy preset uncensored preserved, got %q", got)
	}
	if got := NormalizePrefer("ltx,sub"); got != "ltx,sub,hd,uncensored,restored" {
		t.Fatalf("expected custom partial list completed, got %q", got)
	}
}
