package main

import (
	"encoding/json"
	"errors"
	"fmt"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"
)

type remoteBindingPayload struct {
	ByRepo map[string][]string `json:"byRepo"`
}

// RemoteBindingStore 持久化管理每个本地仓库绑定的多个同步推送远程源列表
type RemoteBindingStore struct {
	mu       sync.RWMutex
	filePath string
	data     remoteBindingPayload
}

func NewRemoteBindingStore(cfgDir string) *RemoteBindingStore {
	s := &RemoteBindingStore{
		filePath: filepath.Join(cfgDir, "remote_bindings.json"),
		data: remoteBindingPayload{
			ByRepo: make(map[string][]string),
		},
	}
	s.load()
	return s
}

func (b *RemoteBindingStore) load() {
	raw, err := os.ReadFile(b.filePath)
	if err != nil || len(raw) == 0 {
		return
	}
	var payload remoteBindingPayload
	if err := json.Unmarshal(raw, &payload); err == nil {
		if payload.ByRepo == nil {
			payload.ByRepo = make(map[string][]string)
		}
		b.data = payload
	}
}

func (b *RemoteBindingStore) saveLocked() error {
	raw, err := json.MarshalIndent(b.data, "", "  ")
	if err != nil {
		return err
	}
	return os.WriteFile(b.filePath, raw, 0644)
}

func normalizeRepoBindKey(repoPath string) string {
	return strings.ToLower(filepath.ToSlash(filepath.Clean(strings.TrimSpace(repoPath))))
}

// HasExplicitBinding 判断指定仓库是否显式配置过多源同步推送列表
func (b *RemoteBindingStore) HasExplicitBinding(repoPath string) bool {
	if b == nil {
		return false
	}
	b.mu.RLock()
	defer b.mu.RUnlock()
	list, ok := b.data.ByRepo[normalizeRepoBindKey(repoPath)]
	return ok && len(list) > 0
}

// ResolveBoundRemotes 根据当前仓库实际存在的远程源与保存的绑定配置，返回参与同步推送的有序远程源名称列表
func (b *RemoteBindingStore) ResolveBoundRemotes(repoPath string, existingOrder []string, primaryDefault string) []string {
	if len(existingOrder) == 0 {
		return []string{}
	}
	if len(existingOrder) == 1 {
		return []string{existingOrder[0]}
	}

	def := strings.TrimSpace(primaryDefault)
	existsSet := make(map[string]bool, len(existingOrder))
	for _, name := range existingOrder {
		existsSet[name] = true
	}
	if def == "" || !existsSet[def] {
		if existsSet["origin"] {
			def = "origin"
		} else {
			def = existingOrder[0]
		}
	}

	if b == nil {
		return []string{def}
	}

	b.mu.RLock()
	saved, hasSaved := b.data.ByRepo[normalizeRepoBindKey(repoPath)]
	b.mu.RUnlock()

	if !hasSaved || len(saved) == 0 {
		return []string{def}
	}

	savedSet := make(map[string]bool, len(saved))
	for _, s := range saved {
		trimmed := strings.TrimSpace(s)
		if existsSet[trimmed] {
			savedSet[trimmed] = true
		}
	}
	if len(savedSet) == 0 {
		return []string{def}
	}

	// 按 git remote 列表顺序返回，保持稳定可预期
	res := make([]string, 0, len(savedSet))
	for _, name := range existingOrder {
		if savedSet[name] {
			res = append(res, name)
		}
	}
	return res
}

// SetRemoteBound 单独开启或关闭某个远程源的同步推送绑定
func (b *RemoteBindingStore) SetRemoteBound(
	repoPath string,
	remoteName string,
	enabled bool,
	existingOrder []string,
	primaryDefault string,
) ([]string, error) {
	if len(existingOrder) == 0 {
		return nil, errors.New("当前仓库尚未配置任何远程源")
	}
	target := strings.TrimSpace(remoteName)
	existsSet := make(map[string]bool, len(existingOrder))
	for _, r := range existingOrder {
		existsSet[r] = true
	}
	if !existsSet[target] {
		return nil, fmt.Errorf("未找到远程源 %q", target)
	}

	cur := b.ResolveBoundRemotes(repoPath, existingOrder, primaryDefault)
	boundSet := make(map[string]bool, len(cur)+1)
	for _, c := range cur {
		boundSet[c] = true
	}

	if enabled {
		boundSet[target] = true
	} else {
		delete(boundSet, target)
		if len(boundSet) == 0 {
			return nil, errors.New("至少需要保留绑定 1 个推送目标远程源")
		}
	}

	next := make([]string, 0, len(boundSet))
	for _, name := range existingOrder {
		if boundSet[name] {
			next = append(next, name)
		}
	}

	b.mu.Lock()
	b.data.ByRepo[normalizeRepoBindKey(repoPath)] = next
	err := b.saveLocked()
	b.mu.Unlock()
	return next, err
}

// SetBoundList 批量设置当前仓库绑定的同步推送远程源列表
func (b *RemoteBindingStore) SetBoundList(repoPath string, remoteNames []string, existingOrder []string) ([]string, error) {
	if len(existingOrder) == 0 {
		return []string{}, nil
	}
	existsSet := make(map[string]bool, len(existingOrder))
	for _, r := range existingOrder {
		existsSet[r] = true
	}

	picked := make(map[string]bool, len(remoteNames))
	for _, n := range remoteNames {
		trimmed := strings.TrimSpace(n)
		if existsSet[trimmed] {
			picked[trimmed] = true
		}
	}
	if len(picked) == 0 {
		return nil, errors.New("请至少选择绑定 1 个远程源")
	}

	next := make([]string, 0, len(picked))
	for _, name := range existingOrder {
		if picked[name] {
			next = append(next, name)
		}
	}

	b.mu.Lock()
	b.data.ByRepo[normalizeRepoBindKey(repoPath)] = next
	err := b.saveLocked()
	b.mu.Unlock()
	return next, err
}

// OnRemoteAdded 在新增远程源时同步更新绑定集合
func (b *RemoteBindingStore) OnRemoteAdded(
	repoPath string,
	newRemote string,
	syncPush bool,
	existingAfterAdd []string,
	primaryBeforeAdd string,
) {
	if b == nil || len(existingAfterAdd) == 0 {
		return
	}
	beforeOrder := make([]string, 0, len(existingAfterAdd))
	for _, r := range existingAfterAdd {
		if r != newRemote {
			beforeOrder = append(beforeOrder, r)
		}
	}
	prevBound := b.ResolveBoundRemotes(repoPath, beforeOrder, primaryBeforeAdd)
	boundSet := make(map[string]bool, len(prevBound)+1)
	for _, name := range prevBound {
		boundSet[name] = true
	}
	if syncPush || len(existingAfterAdd) == 1 {
		boundSet[newRemote] = true
	}

	next := make([]string, 0, len(boundSet))
	for _, name := range existingAfterAdd {
		if boundSet[name] {
			next = append(next, name)
		}
	}
	if len(next) == 0 {
		next = []string{existingAfterAdd[0]}
	}

	b.mu.Lock()
	b.data.ByRepo[normalizeRepoBindKey(repoPath)] = next
	_ = b.saveLocked()
	b.mu.Unlock()
}

// RenameRemote 同步迁移重命名后的远程源绑定关系
func (b *RemoteBindingStore) RenameRemote(repoPath string, oldName string, newName string) {
	if b == nil {
		return
	}
	b.mu.Lock()
	defer b.mu.Unlock()
	key := normalizeRepoBindKey(repoPath)
	list, ok := b.data.ByRepo[key]
	if !ok {
		return
	}
	changed := false
	for i := range list {
		if list[i] == oldName {
			list[i] = newName
			changed = true
		}
	}
	if changed {
		_ = b.saveLocked()
	}
}

// RemoveRemote 清理已删除远程源在绑定列表中的记录
func (b *RemoteBindingStore) RemoveRemote(repoPath string, name string) {
	if b == nil {
		return
	}
	b.mu.Lock()
	defer b.mu.Unlock()
	key := normalizeRepoBindKey(repoPath)
	list, ok := b.data.ByRepo[key]
	if !ok {
		return
	}
	filtered := make([]string, 0, len(list))
	for _, item := range list {
		if item != name {
			filtered = append(filtered, item)
		}
	}
	if len(filtered) == 0 {
		delete(b.data.ByRepo, key)
	} else {
		b.data.ByRepo[key] = filtered
	}
	_ = b.saveLocked()
}

// detectRemotePlatform 根据远程源 URL 智能识别代码托管平台名称
func detectRemotePlatform(rawURL string) string {
	u := strings.TrimSpace(rawURL)
	if u == "" {
		return "Git"
	}

	hostLower := ""
	if strings.HasPrefix(u, "http://") || strings.HasPrefix(u, "https://") || strings.HasPrefix(u, "ssh://") {
		if parsed, err := url.Parse(u); err == nil {
			hostLower = strings.ToLower(parsed.Hostname())
		}
	} else if colon := strings.Index(u, ":"); colon > 0 && !strings.Contains(u[:colon], "/") && !strings.Contains(u[:colon], "\\") {
		// Windows 盘符路径 (如 C:\repo) 属于本地路径而非 SCP 地址
		if colon == 1 && ((u[0] >= 'a' && u[0] <= 'z') || (u[0] >= 'A' && u[0] <= 'Z')) {
			return "Local"
		}
		hostPart := u[:colon]
		if at := strings.Index(hostPart, "@"); at >= 0 {
			hostPart = hostPart[at+1:]
		}
		hostLower = strings.ToLower(hostPart)
	} else {
		return "Local"
	}

	switch {
	case strings.Contains(hostLower, "github"):
		return "GitHub"
	case strings.Contains(hostLower, "gitee"):
		return "Gitee"
	case strings.Contains(hostLower, "gitlab"):
		return "GitLab"
	case strings.Contains(hostLower, "bitbucket"):
		return "Bitbucket"
	case strings.Contains(hostLower, "codeberg"):
		return "Codeberg"
	case strings.Contains(hostLower, "gitea"):
		return "Gitea"
	case strings.Contains(hostLower, "codeup") || strings.Contains(hostLower, "aliyun"):
		return "Codeup"
	case strings.Contains(hostLower, "coding.net"):
		return "Coding"
	case strings.Contains(hostLower, "gitcode"):
		return "GitCode"
	case strings.Contains(hostLower, "cnb.cool"):
		return "CNB"
	default:
		return "Git"
	}
}

func (s *GitService) pickPrimaryDefaultRemoteName(repoPath string, existingOrder []string) string {
	if len(existingOrder) == 0 {
		return ""
	}
	existsSet := make(map[string]bool, len(existingOrder))
	for _, r := range existingOrder {
		existsSet[r] = true
	}
	if brOut, err := s.runner.RunSilent(repoPath, "symbolic-ref", "--short", "HEAD"); err == nil {
		if curBr := strings.TrimSpace(brOut); curBr != "" {
			if trRem, _ := s.resolveBranchTracking(repoPath, curBr); trRem != "" && existsSet[trRem] {
				return trRem
			}
		}
	}
	if existsSet["origin"] {
		return "origin"
	}
	return existingOrder[0]
}

// GetBoundPushRemotes 获取当前仓库已绑定的所有同步推送远程源名称列表
func (s *GitService) GetBoundPushRemotes(repoPath string) ([]string, error) {
	if err := validateRepoPath(repoPath); err != nil {
		return nil, err
	}
	remotes, err := s.ListRemotes(repoPath)
	if err != nil {
		return nil, err
	}
	bound := make([]string, 0, len(remotes))
	for _, r := range remotes {
		if r.SyncPush {
			bound = append(bound, r.Name)
		}
	}
	if len(bound) == 0 && len(remotes) > 0 {
		bound = append(bound, remotes[0].Name)
	}
	return bound, nil
}

// SetRemoteSyncPush 开启或关闭指定远程源的「多源同时推送」绑定状态，并返回最新远程源列表
func (s *GitService) SetRemoteSyncPush(repoPath string, remoteName string, enabled bool) ([]RemoteInfo, error) {
	if err := validateRepoPath(repoPath); err != nil {
		return nil, err
	}
	remotes, err := s.ListRemotes(repoPath)
	if err != nil {
		return nil, err
	}
	order := make([]string, 0, len(remotes))
	for _, r := range remotes {
		order = append(order, r.Name)
	}
	primary := s.pickPrimaryDefaultRemoteName(repoPath, order)
	if _, err := s.remoteBinds.SetRemoteBound(repoPath, remoteName, enabled, order, primary); err != nil {
		return nil, err
	}
	return s.ListRemotes(repoPath)
}

// SetBoundPushRemotes 批量更新当前仓库绑定的同步推送远程源集合，并返回最新远程源列表
func (s *GitService) SetBoundPushRemotes(repoPath string, remoteNames []string) ([]RemoteInfo, error) {
	if err := validateRepoPath(repoPath); err != nil {
		return nil, err
	}
	remotes, err := s.ListRemotes(repoPath)
	if err != nil {
		return nil, err
	}
	order := make([]string, 0, len(remotes))
	for _, r := range remotes {
		order = append(order, r.Name)
	}
	if _, err := s.remoteBinds.SetBoundList(repoPath, remoteNames, order); err != nil {
		return nil, err
	}
	return s.ListRemotes(repoPath)
}

// AddRemoteWithOptions 添加远程源、保存账号密码并设置是否绑定到多源同步推送
func (s *GitService) AddRemoteWithOptions(
	repoPath string,
	name string,
	remoteURL string,
	username string,
	password string,
	syncPush bool,
) ([]RemoteInfo, error) {
	if err := validateRepoPath(repoPath); err != nil {
		return nil, err
	}
	rName := strings.TrimSpace(name)
	rURL := strings.TrimSpace(remoteURL)
	if rName == "" || rURL == "" {
		return nil, errors.New("远程源名称与仓库地址不能为空")
	}

	beforeRemotes, _ := s.ListRemotes(repoPath)
	beforeOrder := make([]string, 0, len(beforeRemotes))
	for _, r := range beforeRemotes {
		beforeOrder = append(beforeOrder, r.Name)
	}
	primaryBefore := s.pickPrimaryDefaultRemoteName(repoPath, beforeOrder)

	if err := s.AddRemoteWithAuth(repoPath, rName, rURL, username, password); err != nil {
		return nil, err
	}

	afterOrder := append(beforeOrder, rName)
	if s.remoteBinds != nil {
		s.remoteBinds.OnRemoteAdded(repoPath, rName, syncPush, afterOrder, primaryBefore)
	}
	return s.ListRemotes(repoPath)
}

// BatchAddRemotes 批量为一个仓库添加或更新多个平台远程源（如同时绑定 GitHub + Gitee + GitLab），并配置各自账号凭证与同步绑定状态
func (s *GitService) BatchAddRemotes(repoPath string, items []RemoteBindInput) ([]RemoteInfo, error) {
	if err := validateRepoPath(repoPath); err != nil {
		return nil, err
	}
	validItems := make([]RemoteBindInput, 0, len(items))
	seenInput := make(map[string]bool)
	for _, it := range items {
		n := strings.TrimSpace(it.Name)
		u := strings.TrimSpace(it.URL)
		if n == "" && u == "" {
			continue
		}
		if n == "" || u == "" {
			return nil, errors.New("批量绑定中每一行的远程源名称和 URL 均不能为空")
		}
		if seenInput[n] {
			return nil, fmt.Errorf("输入列表中存在重复的远程源名称: %s", n)
		}
		seenInput[n] = true
		it.Name = n
		it.URL = u
		validItems = append(validItems, it)
	}
	if len(validItems) == 0 {
		return nil, errors.New("请至少填写一个有效的远程仓库源")
	}

	existing, err := s.ListRemotes(repoPath)
	if err != nil {
		return nil, err
	}
	existingMap := make(map[string]RemoteInfo, len(existing))
	order := make([]string, 0, len(existing)+len(validItems))
	for _, r := range existing {
		existingMap[r.Name] = r
		order = append(order, r.Name)
	}
	primaryBefore := s.pickPrimaryDefaultRemoteName(repoPath, order)
	curBound := s.remoteBinds.ResolveBoundRemotes(repoPath, order, primaryBefore)
	boundSet := make(map[string]bool, len(curBound)+len(validItems))
	for _, bName := range curBound {
		boundSet[bName] = true
	}

	for _, it := range validItems {
		cleanURL := it.URL
		if strings.TrimSpace(it.Username) != "" {
			cleanURL = stripEmbeddedUserFromURL(cleanURL)
		}
		if _, exists := existingMap[it.Name]; exists {
			if err := s.SetRemoteURL(repoPath, it.Name, cleanURL); err != nil {
				return nil, err
			}
			if strings.TrimSpace(it.Username) != "" || it.Password != "" {
				if err := s.SaveRemoteAuth(repoPath, it.Name, it.Username, it.Password); err != nil {
					return nil, err
				}
			}
		} else {
			if err := s.AddRemoteWithAuth(repoPath, it.Name, cleanURL, it.Username, it.Password); err != nil {
				return nil, err
			}
			order = append(order, it.Name)
		}

		if it.SyncPush {
			boundSet[it.Name] = true
		} else {
			delete(boundSet, it.Name)
		}
	}

	finalBound := make([]string, 0, len(boundSet))
	for _, name := range order {
		if boundSet[name] {
			finalBound = append(finalBound, name)
		}
	}
	if len(finalBound) == 0 && len(order) > 0 {
		finalBound = []string{order[0]}
	}
	if s.remoteBinds != nil && len(order) > 0 {
		_, _ = s.remoteBinds.SetBoundList(repoPath, finalBound, order)
	}

	return s.ListRemotes(repoPath)
}

// TestBoundRemotes 并发检测当前仓库所有已绑定远程源的网络连接与身份认证可用性
func (s *GitService) TestBoundRemotes(repoPath string) ([]RemotePushDetail, error) {
	if err := validateRepoPath(repoPath); err != nil {
		return nil, err
	}
	remotes, err := s.ListRemotes(repoPath)
	if err != nil {
		return nil, err
	}
	if len(remotes) == 0 {
		return nil, errors.New("当前仓库尚未配置任何远程源")
	}

	targets := make([]RemoteInfo, 0, len(remotes))
	for _, r := range remotes {
		if r.SyncPush {
			targets = append(targets, r)
		}
	}
	if len(targets) == 0 {
		targets = remotes[:1]
	}

	results := make([]RemotePushDetail, len(targets))
	sem := make(chan struct{}, 4)
	var wg sync.WaitGroup

	for i, rem := range targets {
		wg.Add(1)
		go func(idx int, r RemoteInfo) {
			defer wg.Done()
			sem <- struct{}{}
			defer func() { <-sem }()

			start := time.Now()
			msg, tErr := s.TestRemoteAuth(repoPath, r.Name, "", "")
			dur := time.Since(start).Milliseconds()

			item := RemotePushDetail{
				Remote:     r.Name,
				Platform:   r.Platform,
				PushURL:    r.PushURL,
				Success:    tErr == nil,
				Output:     msg,
				DurationMs: dur,
			}
			if tErr != nil {
				item.Error = formatFriendlyGitSyncError("push", tErr).Error()
			}
			results[idx] = item
		}(i, rem)
	}
	wg.Wait()
	return results, nil
}

// execPushSingleTargetNoConfigLock 对单个远程源执行智能推送（并发安全，不抢占 .git/config.lock）
func (s *GitService) execPushSingleTargetNoConfigLock(
	repoPath string,
	localBranch string,
	remote string,
	remoteBranch string,
	forceWithLease bool,
	expectedOID string,
	hasExpectedOID bool,
	includeTags bool,
) (string, bool, error) {
	forceOpt := ""
	if forceWithLease {
		if hasExpectedOID {
			forceOpt = "--force-with-lease=refs/heads/" + remoteBranch + ":" + expectedOID
		} else {
			forceOpt = "--force-with-lease=refs/heads/" + remoteBranch + ":"
		}
	}

	buildPushArgs := func(forceFlag string, atomic bool) []string {
		a := []string{"push"}
		if atomic {
			a = append(a, "--atomic")
		}
		if forceFlag != "" {
			a = append(a, forceFlag)
		}
		if includeTags {
			a = append(a, "--tags")
		}
		a = append(a, remote, localBranch+":"+remoteBranch)
		return a
	}

	useAtomic := includeTags
	out, err := s.runner.RunNetwork(repoPath, buildPushArgs(forceOpt, useAtomic)...)
	if err != nil && useAtomic {
		lowerErr := strings.ToLower(err.Error())
		atomicUnsupported := strings.Contains(lowerErr, "support --atomic") ||
			strings.Contains(lowerErr, "support atomic") ||
			(strings.Contains(lowerErr, "atomic push") && strings.Contains(lowerErr, "not support"))
		if atomicUnsupported || (!isNonFastForwardPushError(err.Error()) && isTagAlreadyExistsPushError(err.Error())) {
			out, err = s.runner.RunNetwork(repoPath, buildPushArgs(forceOpt, false)...)
		}
	}

	if err != nil && !forceWithLease && isNonFastForwardPushError(err.Error()) {
		return out, true, fmt.Errorf(
			"远程分支 %s/%s 包含本地尚未合并的提交（non-fast-forward），请先拉取整合或选择强制覆盖该远程源",
			remote,
			remoteBranch,
		)
	}

	return out, false, formatFriendlyGitSyncError("push", err)
}

// PushToMultipleRemotes 将本地分支（及可选标签）同时并发推送到多个已绑定或指定的远程源平台
func (s *GitService) PushToMultipleRemotes(
	repoPath string,
	remotes []string,
	localBranch string,
	remoteBranch string,
	forceWithLease bool,
	pushTags bool,
) (*MultiPushResult, error) {
	if err := validateRepoPath(repoPath); err != nil {
		return nil, err
	}
	if !s.hasHeadCommit(repoPath) {
		return nil, errors.New("当前仓库尚无任何提交记录，请先暂存文件并填写备注完成首次提交后再执行推送")
	}

	srcBranch := strings.TrimSpace(localBranch)
	explicitDst := strings.TrimSpace(remoteBranch)
	if colon := strings.Index(srcBranch, ":"); colon >= 0 {
		if explicitDst == "" {
			explicitDst = strings.TrimSpace(srcBranch[colon+1:])
		}
		srcBranch = strings.TrimSpace(srcBranch[:colon])
	}
	if srcBranch == "" {
		st, _ := s.GetRepoStatus(repoPath)
		if st != nil && !st.Detached {
			srcBranch = strings.TrimSpace(st.CurrentBranch)
		}
	}
	if srcBranch == "" {
		return nil, errors.New("当前处于游离 HEAD 状态，请先切换到或新建本地分支后再执行推送")
	}

	allRemotes, err := s.ListRemotes(repoPath)
	if err != nil || len(allRemotes) == 0 {
		return nil, errors.New("当前仓库尚未配置任何远程源，请先点击「远程源」添加并绑定远程仓库地址")
	}
	remoteByName := make(map[string]RemoteInfo, len(allRemotes))
	for _, r := range allRemotes {
		remoteByName[r.Name] = r
	}

	targetList := make([]RemoteInfo, 0, len(allRemotes))
	seenTarget := make(map[string]bool)
	if len(remotes) > 0 {
		for _, rn := range remotes {
			clean := strings.TrimSpace(rn)
			if clean == "" || seenTarget[clean] {
				continue
			}
			rInfo, ok := remoteByName[clean]
			if !ok {
				return nil, fmt.Errorf("未找到名为 %q 的远程源，请检查远程源配置", clean)
			}
			seenTarget[clean] = true
			targetList = append(targetList, rInfo)
		}
	} else {
		for _, r := range allRemotes {
			if r.SyncPush && !seenTarget[r.Name] {
				seenTarget[r.Name] = true
				targetList = append(targetList, r)
			}
		}
		if len(targetList) == 0 {
			targetList = append(targetList, allRemotes[0])
		}
	}

	trackedRem, trackedBr := s.resolveBranchTracking(repoPath, srcBranch)
	includeTags := pushTags && s.hasLocalTags(repoPath)

	type targetPlan struct {
		info           RemoteInfo
		dstBranch      string
		expectedOID    string
		hasExpectedOID bool
	}
	plans := make([]targetPlan, len(targetList))
	for i, r := range targetList {
		dst := srcBranch
		if explicitDst != "" {
			dst = explicitDst
		} else if r.Name == trackedRem && trackedBr != "" {
			dst = trackedBr
		}
		plan := targetPlan{
			info:      r,
			dstBranch: dst,
		}
		// 若启用 forceWithLease，先顺序刷新各远程目标引用快照，避免并发写 FETCH_HEAD 锁冲突并精准锁定分支租约
		if forceWithLease {
			_, _ = s.runner.RunNetwork(repoPath, "fetch", "--prune", r.Name)
			if oidOut, oErr := s.runner.RunSilent(repoPath, "rev-parse", "refs/remotes/"+r.Name+"/"+dst); oErr == nil {
				plan.expectedOID = strings.TrimSpace(oidOut)
				plan.hasExpectedOID = true
			}
		}
		plans[i] = plan
	}

	results := make([]RemotePushDetail, len(plans))
	sem := make(chan struct{}, 4)
	var wg sync.WaitGroup

	for i, pl := range plans {
		wg.Add(1)
		go func(idx int, p targetPlan) {
			defer wg.Done()
			sem <- struct{}{}
			defer func() { <-sem }()

			start := time.Now()
			out, isNFF, pErr := s.execPushSingleTargetNoConfigLock(
				repoPath,
				srcBranch,
				p.info.Name,
				p.dstBranch,
				forceWithLease,
				p.expectedOID,
				p.hasExpectedOID,
				includeTags,
			)
			dur := time.Since(start).Milliseconds()

			detail := RemotePushDetail{
				Remote:         p.info.Name,
				Platform:       p.info.Platform,
				PushURL:        p.info.PushURL,
				LocalBranch:    srcBranch,
				RemoteBranch:   p.dstBranch,
				Success:        pErr == nil,
				Output:         strings.TrimSpace(out),
				NonFastForward: isNFF,
				DurationMs:     dur,
			}
			if pErr != nil {
				detail.Error = pErr.Error()
			}
			results[idx] = detail
		}(i, pl)
	}
	wg.Wait()

	// 汇总统计 + 顺序处理 stale info 重试 / 非快进抓取 / 首次自动绑定主远程上游跟踪分支
	succeeded := 0
	failed := 0
	var okLabels []string
	var failLabels []string
	firstOKRemote := ""
	firstOKBranch := ""

	for i := range results {
		item := &results[i]
		// 若 forceWithLease 偶遇 stale info，顺序抓取最新引用重试一次
		if !item.Success && forceWithLease && strings.Contains(strings.ToLower(item.Error), "stale info") {
			_, _ = s.runner.RunNetwork(repoPath, "fetch", "--prune", item.Remote)
			oid, oErr := s.runner.RunSilent(repoPath, "rev-parse", "refs/remotes/"+item.Remote+"/"+item.RemoteBranch)
			retryOut, retryNFF, retryErr := s.execPushSingleTargetNoConfigLock(
				repoPath,
				srcBranch,
				item.Remote,
				item.RemoteBranch,
				true,
				strings.TrimSpace(oid),
				oErr == nil,
				includeTags,
			)
			item.Output = strings.TrimSpace(retryOut)
			item.NonFastForward = retryNFF
			if retryErr == nil {
				item.Success = true
				item.Error = ""
			} else {
				item.Error = retryErr.Error()
			}
		}

		if item.NonFastForward {
			_, _ = s.runner.RunNetwork(repoPath, "fetch", "--prune", item.Remote)
		}

		label := item.Remote
		if item.Platform != "" && item.Platform != "Git" {
			label = fmt.Sprintf("%s (%s)", item.Remote, item.Platform)
		}

		if item.Success {
			succeeded++
			okLabels = append(okLabels, label)
			if firstOKRemote == "" || item.Remote == "origin" {
				firstOKRemote = item.Remote
				firstOKBranch = item.RemoteBranch
			}
		} else {
			failed++
			failLabels = append(failLabels, fmt.Sprintf("%s: %s", label, firstLineSummary(item.Error)))
		}
	}

	// 若当前分支尚未关联上游远程跟踪分支，自动绑定到优先成功的绑定远程源（优先 origin）
	if trackedRem == "" {
		if firstOKRemote != "" && s.remoteRefExists(repoPath, firstOKRemote, firstOKBranch) {
			_, _ = s.runner.RunSilent(repoPath, "branch", "--set-upstream-to="+firstOKRemote+"/"+firstOKBranch, srcBranch)
		} else {
			for _, item := range results {
				if item.NonFastForward && s.remoteRefExists(repoPath, item.Remote, item.RemoteBranch) {
					_, _ = s.runner.RunSilent(repoPath, "branch", "--set-upstream-to="+item.Remote+"/"+item.RemoteBranch, srcBranch)
					break
				}
			}
		}
	}

	total := len(results)
	var summary string
	switch {
	case failed == 0 && total > 1:
		summary = fmt.Sprintf("多源同步推送成功 (%d/%d)：已将 %s 同时推送到 %s", succeeded, total, srcBranch, strings.Join(okLabels, "、"))
	case failed == 0 && total == 1:
		summary = fmt.Sprintf("推送成功：已将 %s 推送到 %s", srcBranch, strings.Join(okLabels, ""))
	case succeeded > 0 && failed > 0:
		summary = fmt.Sprintf("多源同步推送部分完成 (成功 %d / 失败 %d)：已推送 [%s]；受阻 [%s]", succeeded, failed, strings.Join(okLabels, "、"), strings.Join(failLabels, "；"))
	default:
		summary = fmt.Sprintf("多源同步推送失败 (0/%d)：%s", total, strings.Join(failLabels, "；"))
	}

	return &MultiPushResult{
		LocalBranch: srcBranch,
		Total:       total,
		Succeeded:   succeeded,
		Failed:      failed,
		Summary:     summary,
		Results:     results,
	}, nil
}

func firstLineSummary(msg string) string {
	trimmed := strings.TrimSpace(msg)
	if trimmed == "" {
		return "未知错误"
	}
	line := strings.Split(trimmed, "\n")[0]
	if len(line) > 160 {
		return line[:160] + "..."
	}
	return line
}
