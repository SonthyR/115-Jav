package organize

import "testing"

func TestParseMarksAndVideoNamePreservesLTX(t *testing.T) {
	cases := []struct {
		file string
		code string
		want string
	}{
		{"JUR-890 七海蒂娜 LTX_restored.mp4", "JUR-890", "JUR-890-U-LTX.mp4"},
		{"FNS-278-UC.LTX模型破解.mp4", "FNS-278", "FNS-278-UC-LTX.mp4"},
		{"avfan07.com@SNOS-461_restored_LTX_wm.mp4", "SNOS-461", "SNOS-461-U-LTX.mp4"},
		{"avfan10.com@HMN-911_restored.mp4 LTX.mp4", "HMN-911", "HMN-911-U-LTX.mp4"},
	}
	for _, tc := range cases {
		marks := ParseMarks(tc.file, tc.code)
		if !marks.LTX || !marks.Uncensored {
			t.Fatalf("ParseMarks(%q, %q) expected LTX+Uncensored, got %+v", tc.file, tc.code, marks)
		}
		got := VideoNameWithMarks(tc.code, marks, 1, 1, ".mp4")
		if got != tc.want {
			t.Errorf("VideoNameWithMarks(%q) = %q, want %q", tc.file, got, tc.want)
		}
	}
}
