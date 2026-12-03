package bridge

import (
	_ "embed"
	"encoding/json"
	"net/url"
	"strings"
)

//go:embed userscript.js
var userscriptTemplate string

// RenderUserscript generates the installable Tampermonkey script with the
// server address and bridge token embedded.
func (s *Service) RenderUserscript(serverURL string) string {
	status := s.Status()
	base := strings.TrimRight(strings.TrimSpace(status.ServerURL), "/")
	if base == "" {
		base = strings.TrimRight(strings.TrimSpace(serverURL), "/")
	}
	scriptURL := ""
	if base != "" && status.Token != "" {
		scriptURL = base + "/api/bridge/115-jav.user.js?token=" + url.QueryEscape(status.Token)
	}
	encodedServer, _ := json.Marshal(base)
	encodedToken, _ := json.Marshal(status.Token)

	replacer := strings.NewReplacer(
		"__SCRIPT_VERSION__", ScriptVersion,
		"__SCRIPT_URL__", scriptURL,
		"__DEFAULT_SERVER_JSON__", string(encodedServer),
		"__DEFAULT_TOKEN_JSON__", string(encodedToken),
	)
	return replacer.Replace(userscriptTemplate)
}
