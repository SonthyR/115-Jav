package providers

import (
	"os"
	"path/filepath"
	"testing"

	"github.com/ppxb/miyabi/internal/domain"
)

func TestParseJavBusFixture(t *testing.T) {
	body, err := os.ReadFile(filepath.Join("..", "..", "javbus", "testdata", "detail_ssis-001.html"))
	if err != nil {
		t.Fatalf("read fixture: %v", err)
	}
	meta, err := parseJavBus(string(body), javbusBaseURL, "SSIS-001")
	if err != nil {
		t.Fatalf("parseJavBus: %v", err)
	}
	d := meta.Detail
	if d.Code != "SSIS-001" {
		t.Fatalf("Code = %q, want SSIS-001", d.Code)
	}
	if d.Title == "" || d.Title == "SSIS-001" {
		t.Fatalf("unexpected Title = %q", d.Title)
	}
	if d.ReleaseDate != "2021-02-18" {
		t.Fatalf("ReleaseDate = %q, want 2021-02-18", d.ReleaseDate)
	}
	if d.Duration != 150 {
		t.Fatalf("Duration = %d, want 150", d.Duration)
	}
	if d.Maker == nil || d.Maker.Name == "" {
		t.Fatalf("expected Maker to be parsed")
	}
	if d.Director == nil || d.Director.Name != "苺原" {
		t.Fatalf("Director = %+v", d.Director)
	}
	if len(d.Actors) != 2 || d.Actors[0].Name != "葵つかさ" || d.Actors[1].Name != "乙白さやか" {
		t.Fatalf("Actors = %+v", d.Actors)
	}
	if len(d.Tags) < 5 {
		t.Fatalf("Tags = %+v", d.Tags)
	}
	if d.Cover != "https://www.javbus.com/pics/cover/83ie_b.jpg" {
		t.Fatalf("Cover = %q", d.Cover)
	}
	if len(d.PreviewImages) != 10 {
		t.Fatalf("PreviewImages = %d, want 10", len(d.PreviewImages))
	}
	if d.Zone != domain.ZoneCensored {
		t.Fatalf("Zone = %q, want censored", d.Zone)
	}
}
