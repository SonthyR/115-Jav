package subtitle

// AutoFetchSettingKey is the settings table key for automatic online subtitle attachment.
const AutoFetchSettingKey = "subtitle.auto_fetch"

// Settings controls automatic online subtitle attachment on newly imported movies.
type Settings struct {
	AutoFetch bool `json:"auto_fetch"`
}
