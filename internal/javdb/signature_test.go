package javdb

import "testing"

func TestJD2Signature(t *testing.T) {
	canonical := jd2Canonical("GET", "/api/v2/search", "q=SSIS-589", nil, 1784134914, "nonce123", "dev-1")
	wantCanonical := "JD2\nGET\n/api/v2/search\nq=SSIS-589\ne3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855\n1784134914\nnonce123\ndev-1"
	if canonical != wantCanonical {
		t.Fatalf("canonical = %q, want %q", canonical, wantCanonical)
	}
	sig := jd2Sign([]byte("secret"), canonical)
	if len(sig) != 64 {
		t.Fatalf("signature length = %d, want 64", len(sig))
	}
	if sig != jd2Sign([]byte("secret"), canonical) {
		t.Fatal("jd2Sign is not deterministic")
	}
}
