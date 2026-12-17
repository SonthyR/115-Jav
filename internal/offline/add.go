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
