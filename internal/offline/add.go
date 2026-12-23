package offline

import (
	"context"
	"crypto/sha1"
	"encoding/base32"
	"encoding/hex"
	"fmt"
	"regexp"
	"strings"

	"github.com/ppxb/miyabi/internal/codeid"
	"github.com/ppxb/miyabi/internal/domain"
	"github.com/ppxb/miyabi/internal/domain/download"
	"github.com/ppxb/miyabi/internal/ent"
	"github.com/ppxb/miyabi/internal/ent/offlinedownload"
	"github.com/ppxb/miyabi/internal/magnet"
)

var (
	magnetHexPattern    = regexp.MustCompile(`(?i)btih:([0-9a-f]{40})`)
	magnetBase32Pattern = regexp.MustCompile(`(?i)btih:([A-Z2-7]{32})`)
	ed2kHashPattern     = regexp.MustCompile(`(?i)^ed2k://\|file\|[^|]+\|\d+\|([0-9a-f]{32})\|`)
)

// Add validates and records a new offline download for the given movie ID and
// magnet hash. An empty hash picks the best magnet by the subscription preferences.
func (service *Service) Add(ctx context.Context, movieID, hash string) (domain.OfflineSubmission, error) {
	_, prefs, err := service.config(ctx)
	if err != nil {
		return domain.OfflineSubmission{}, err
	}
	if hash == "" {
		magnets, err := service.catalogue.CatalogueMagnets(ctx, movieID)
		if err != nil {
			return domain.OfflineSubmission{}, err
		}
		if blocked := service.blacklistSet(ctx); len(blocked) > 0 {
			filtered := make([]domain.Magnet, 0, len(magnets))
			for _, candidate := range magnets {
				if !blocked[strings.ToLower(candidate.Hash)] {
					filtered = append(filtered, candidate)
				}
			}
			magnets = filtered
		}
		best, found := magnet.NewPicker(prefs).Pick(magnets)
		if !found {
			return domain.OfflineSubmission{}, ErrNoPreferredMagnet
		}
		hash = best.Hash
	}
	hash = strings.ToLower(hash)
	has, err := service.catalogue.HasMagnet(ctx, movieID, hash)
	if err != nil {
		return domain.OfflineSubmission{}, err
	}
	if !has {
		return domain.OfflineSubmission{}, ErrMagnetNotFound
	}
	rawCode, err := service.catalogue.MovieCode(ctx, movieID)
	if err != nil {
		return domain.OfflineSubmission{}, err
	}
	return service.addResolved(ctx, movieID, codeid.Normalize(rawCode), hash, prefs)
}

// UpgradeBaseline describes the movie's current library version for anti-downgrade verification.
type UpgradeBaseline struct {
	Code       string
	Summary    string
	SizeBytes  int64
	Chinese    bool
	Uncensored bool
	LTX        bool
	Is4K       bool
}

// AddForUpgrade selects the best non-mismatched magnet according to the synced preference
// ("ltx" | "hd_sub" | "uncensored" | "restored") and rejects candidates that would downgrade
// or fail to improve upon the movie's existing library version.
func (service *Service) AddForUpgrade(ctx context.Context, movieID, prefer string, base UpgradeBaseline) (domain.OfflineSubmission, error) {
	_, prefs, err := service.config(ctx)
	if err != nil {
		return domain.OfflineSubmission{}, err
	}
	magnets, err := service.catalogue.CatalogueMagnets(ctx, movieID)
	if err != nil {
		return domain.OfflineSubmission{}, err
	}
	if blocked := service.blacklistSet(ctx); len(blocked) > 0 {
		filtered := make([]domain.Magnet, 0, len(magnets))
		for _, candidate := range magnets {
			if !blocked[strings.ToLower(candidate.Hash)] {
				filtered = append(filtered, candidate)
			}
		}
		magnets = filtered
	}
	expectedCode := codeid.Normalize(strings.TrimSpace(base.Code))
	if expectedCode == "" {
		if rawCode, codeErr := service.catalogue.MovieCode(ctx, movieID); codeErr == nil {
			expectedCode = codeid.Normalize(rawCode)
		}
	}
	best, found := magnet.PickForPrefer(magnets, expectedCode, prefer)
	if !found {
		return domain.OfflineSubmission{}, domain.E(domain.KindNotFound, "未找到匹配该番号的可用磁力源（已自动过滤串番或失效源）", ErrNoPreferredMagnet)
	}
	if reason := downgradeReason(best, base, prefer); reason != "" {
		return domain.OfflineSubmission{}, domain.E(domain.KindInvalid, reason, nil)
	}
	return service.addResolved(ctx, movieID, expectedCode, strings.ToLower(best.Hash), prefs)
}

func downgradeReason(cand domain.Magnet, base UpgradeBaseline, prefer string) string {
	inf := magnet.Infer(cand.Name)
	candLTX := magnet.IsLTXMagnet(cand) || inf.HasLTX
	candUncensored := candLTX || magnet.IsUncensored(cand) || inf.HasUncensored || inf.HasCracked
	candChinese := magnet.HasSubtitle(cand) || inf.HasSubtitle
	cand4K := inf.Has4K
	candSize := cand.Size

	const twoGiB = 2 * 1024 * 1024 * 1024
	summary := strings.TrimSpace(base.Summary)
	if summary == "" {
		summary = "现有版本"
	}

	// Hard anti-downgrade rules: never silently trade down from LTX, and never trade away Chinese subtitles
	// unless upgrading to LTX (where external Chinese subtitles can be attached automatically).
	if base.LTX && !candLTX {
		return fmt.Sprintf("库内已是 LTX 破解版（%s），当前未找到更优 LTX 源，已防降级拦截；如需替换请在详情页手动选磁力", summary)
	}
	if base.Chinese && !candChinese && !candLTX {
		return fmt.Sprintf("最佳候选磁力缺少中字，相比库内现有版本（%s）属于降级，已自动拦截；如需替换请在详情页手动选磁力", summary)
	}

	// Must bring at least one meaningful improvement.
	gainedLTX := !base.LTX && candLTX
	gainedUncensored := !base.Uncensored && candUncensored
	gainedChinese := !base.Chinese && candChinese
	gained4K := !base.Is4K && cand4K
	biggerLowQuality := base.SizeBytes > 0 && base.SizeBytes < twoGiB && candSize >= base.SizeBytes*12/10
	significantlyBigger := base.SizeBytes > 0 && candSize >= base.SizeBytes*13/10

	order := magnet.ParsePriorityOrder(prefer)
	if len(order) > 0 && order[0] == "ltx" && gainedLTX {
		return ""
	}
	if gainedLTX || gainedChinese || gainedUncensored || gained4K || biggerLowQuality || significantlyBigger {
		return ""
	}
	return fmt.Sprintf("全网暂无明显优于库内版本（%s）的磁力源，已跳过防降级；如需强制洗版请在详情页手动选磁力", summary)
}

// AddDirect submits a specific 40-char infohash chosen by the user on a
// catalogue page without requiring it to appear in the cached magnet list.
func (service *Service) AddDirect(ctx context.Context, movieID, rawCode, hash string) (domain.OfflineSubmission, error) {
	hash = strings.ToLower(strings.TrimSpace(hash))
	if !isHex40(hash) {
		return domain.OfflineSubmission{}, domain.E(domain.KindInvalid, "磁力哈希格式不正确", nil)
	}
	return service.AddDirectURL(ctx, movieID, rawCode, "magnet:?xt=urn:btih:"+hash)
}

// AddDirectURL submits a magnet (hex or base32) or ed2k:// link directly to 115.
func (service *Service) AddDirectURL(ctx context.Context, movieID, rawCode, rawURL string) (domain.OfflineSubmission, error) {
	_, prefs, err := service.config(ctx)
	if err != nil {
		return domain.OfflineSubmission{}, err
	}
	uri, keyHash, altHashes, err := parseDirectOfflineURL(rawURL)
	if err != nil {
		return domain.OfflineSubmission{}, err
	}
	code := codeid.Normalize(strings.TrimSpace(rawCode))
	if code == "" && movieID != "" {
		resolved, err := service.catalogue.MovieCode(ctx, movieID)
		if err != nil {
			return domain.OfflineSubmission{}, err
		}
		code = codeid.Normalize(resolved)
	}
	if code == "" {
		return domain.OfflineSubmission{}, domain.E(domain.KindInvalid, "缺少影片番号", nil)
	}
	return service.addResolvedURL(ctx, movieID, code, uri, keyHash, altHashes, prefs)
}

func parseDirectOfflineURL(raw string) (uri, keyHash string, lookupHashes []string, err error) {
	trimmed := strings.TrimSpace(raw)
	lower := strings.ToLower(trimmed)
	switch {
	case strings.HasPrefix(lower, "magnet:"):
		if m := magnetHexPattern.FindStringSubmatch(trimmed); m != nil {
			h := strings.ToLower(m[1])
			return "magnet:?xt=urn:btih:" + h, h, []string{h}, nil
		}
		if m := magnetBase32Pattern.FindStringSubmatch(trimmed); m != nil {
			decoded, decErr := base32.StdEncoding.DecodeString(strings.ToUpper(m[1]))
			if decErr == nil && len(decoded) == 20 {
				h := hex.EncodeToString(decoded)
				return "magnet:?xt=urn:btih:" + h, h, []string{h}, nil
			}
		}
		return "", "", nil, domain.E(domain.KindInvalid, "磁力链接格式不正确", nil)
	case strings.HasPrefix(lower, "ed2k://"):
		sum := sha1.Sum([]byte(trimmed))
		shaHash := hex.EncodeToString(sum[:])
		hashes := []string{shaHash}
		if m := ed2kHashPattern.FindStringSubmatch(trimmed); m != nil {
			hashes = append(hashes, strings.ToLower(m[1]))
		}
		return trimmed, shaHash, hashes, nil
	default:
		return "", "", nil, domain.E(domain.KindInvalid, "仅支持 magnet 或 ed2k 离线链接", nil)
	}
}

func isHex40(s string) bool {
	if len(s) != 40 {
		return false
	}
	for _, r := range s {
		if (r < '0' || r > '9') && (r < 'a' || r > 'f') {
			return false
		}
	}
	return true
}

func (service *Service) addResolved(ctx context.Context, movieID, code, hash string, prefs magnet.Preferences) (domain.OfflineSubmission, error) {
	return service.addResolvedURL(ctx, movieID, code, "magnet:?xt=urn:btih:"+hash, hash, []string{hash}, prefs)
}

func (service *Service) addResolvedURL(ctx context.Context, movieID, code, uri, hash string, lookupHashes []string, prefs magnet.Preferences) (domain.OfflineSubmission, error) {

	sess, err := service.drive.Open(ctx)
	if err != nil {
		return domain.OfflineSubmission{}, fmt.Errorf("get 115 account for offline download: %w", err)
	}
	source := sess.Source()
	directory := source.Directory

	unlock, err := service.operations.Lock(ctx, source.AccountID, hash)
	if err != nil {
		return domain.OfflineSubmission{}, err
	}
	defer unlock()

	existing, err := service.database.OfflineDownload.Query().Where(
		offlinedownload.AccountIDEQ(source.AccountID), candidateHash(hash),
		offlinedownload.StatusEQ(offlinedownload.StatusRunning)).First(ctx)
	if err == nil {
		if existing.DirectoryID != directory.ID {
			return domain.OfflineSubmission{}, domain.E(domain.KindConflict, "该磁力正在下载到另一个目录，请先在 115 中处理该任务", nil)
		}
		if code != "" && existing.Code != "" && !codeid.IsEquivalent(existing.Code, code) {
			return domain.OfflineSubmission{}, domain.E(domain.KindConflict, fmt.Sprintf("该链接已在下载 %s，请勿重复用于 %s", existing.Code, code), nil)
		}
		return service.submission(ctx, existing, &source)
	}
	if !ent.IsNotFound(err) {
		return domain.OfflineSubmission{}, fmt.Errorf("find active offline task: %w", err)
	}

	previous, err := service.database.OfflineDownload.Query().Where(
		offlinedownload.AccountIDEQ(source.AccountID), offlinedownload.DirectoryIDEQ(directory.ID),
		candidateHash(hash), offlinedownload.StatusEQ(offlinedownload.StatusDone)).
		Order(ent.Desc(offlinedownload.FieldID)).First(ctx)
	if err == nil {
		state, err := service.submission(ctx, previous, &source)
		if err != nil {
			return domain.OfflineSubmission{}, err
		}
		if state.Processing {
			return state, nil
		}
	} else if !ent.IsNotFound(err) {
		return domain.OfflineSubmission{}, fmt.Errorf("find download workflow: %w", err)
	}

	if err := ctx.Err(); err != nil {
		return domain.OfflineSubmission{}, err
	}
	done, ok := service.drive.StartWork()
	if !ok {
		return domain.OfflineSubmission{}, context.Canceled
	}
	defer done()

	// Once a remote mutation starts, finish recording it even if the tab closes.
	submitContext, cancel := context.WithTimeout(context.WithoutCancel(ctx), service.submitTimeout)
	defer cancel()
	state := &download.Recovery{Preferences: prefs, CurrentHash: hash, Action: actionSubmit, SubmissionStarted: true,
		Attempts: []download.Attempt{{Hash: hash, StartedAt: service.now()}}}
	var created *ent.OfflineDownload
	if err := service.drive.Commit(submitContext, func(tx *ent.Tx) error {
		var err error
		created, err = tx.OfflineDownload.Create().
			SetCode(code).SetJavdbID(movieID).SetHash(hash).SetInfoHash(hash).SetRecovery(state).
			SetAccountID(source.AccountID).SetDirectoryID(directory.ID).
			Save(submitContext)
		if err != nil {
			return err
		}
		return nil
	}); err != nil {
		return domain.OfflineSubmission{}, fmt.Errorf("record 115 offline download: %w", err)
	}
	remote, err := service.submitURL(submitContext, sess, uri, lookupHashes...)
	if err != nil {
		if strings.HasPrefix(strings.ToLower(uri), "ed2k://") {
			// Recovery retries rebuild a magnet URI from hash, which cannot replay ed2k:// links.
			state.Action = ""
			_ = service.database.OfflineDownload.UpdateOneID(created.ID).
				SetStatus(offlinedownload.StatusFailed).SetRecovery(state).SetError(domain.PublicMessage(err)).
				Exec(submitContext)
			service.tasks.NotifyOfflineChanged()
			return domain.OfflineSubmission{}, fmt.Errorf("submit 115 offline download: %w", err)
		}
		return domain.OfflineSubmission{}, service.deferAction(submitContext, created, state, fmt.Errorf("submit 115 offline download: %w", err))
	}
	if err := service.recordSubmission(submitContext, created, state, remote); err != nil {
		return domain.OfflineSubmission{}, service.deferAction(submitContext, created, state, err)
	}

	service.tasks.NotifyOfflineChanged()
	created, err = service.database.OfflineDownload.Get(submitContext, created.ID)
	if err != nil {
		return domain.OfflineSubmission{}, err
	}
	return service.submission(submitContext, created, &source)
}

// ManualResult summarizes submitting one user-pasted magnet or ED2K link.
type ManualResult struct {
	URL   string `json:"url"`
	OK    bool   `json:"ok"`
	Hash  string `json:"hash,omitempty"`
	Error string `json:"error,omitempty"`
}

// SubmitManualURLs sends user-pasted magnet or ED2K links directly to the 115
// organizer inbox (or library root if organizing is not configured).
func (service *Service) SubmitManualURLs(ctx context.Context, rawURLs []string) ([]ManualResult, error) {
	if len(rawURLs) == 0 {
		return nil, domain.E(domain.KindInvalid, "请至少输入一条 magnet 或 ed2k 链接", nil)
	}
	if len(rawURLs) > 50 {
		return nil, domain.E(domain.KindInvalid, "单次最多提交 50 条链接", nil)
	}
	sess, err := service.drive.Open(ctx)
	if err != nil {
		return nil, fmt.Errorf("get 115 account for manual offline: %w", err)
	}
	inbox := service.inbox(ctx)
	results := make([]ManualResult, 0, len(rawURLs))
	succeeded := 0
	for _, raw := range rawURLs {
		trimmed := strings.TrimSpace(raw)
		if trimmed == "" {
			continue
		}
		uri, _, _, parseErr := parseDirectOfflineURL(trimmed)
		if parseErr != nil {
			results = append(results, ManualResult{URL: trimmed, Error: parseErr.Error()})
			continue
		}
		hash, err := sess.AddOffline(ctx, uri, inbox)
		if err != nil {
			results = append(results, ManualResult{URL: trimmed, Error: err.Error()})
			continue
		}
		succeeded++
		results = append(results, ManualResult{URL: trimmed, OK: true, Hash: hash})
	}
	if len(results) == 0 {
		return nil, domain.E(domain.KindInvalid, "请至少输入一条有效链接", nil)
	}
	if succeeded > 0 && service.tasks != nil {
		service.tasks.NotifyOfflineChanged()
	}
	return results, nil
}
