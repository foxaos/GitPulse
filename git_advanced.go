package main

import (
	"bytes"
	"errors"
	"fmt"
	"net/url"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"
)

// ==================== 储藏箱管理 (git stash) ====================

func (s *GitService) ListStashes(repoPath string) ([]StashInfo, error) {
	if err := validateRepoPath(repoPath); err != nil {
		return nil, err
	}
	format := strings.Join([]string{"%gd", "%H", "%cr", "%gs"}, logFieldSep)
	out, err := s.runner.RunSilent(repoPath, "stash", "list", "--format="+format)
	if err != nil {
		return []StashInfo{}, nil
	}

	list := make([]StashInfo, 0)
	for idx, line := range strings.Split(strings.TrimSpace(out), "\n") {
		if strings.TrimSpace(line) == "" {
			continue
		}
		f := strings.Split(line, logFieldSep)
		if len(f) < 4 {
			continue
		}
		rawMsg := f[3]
		branch := ""
		msg := rawMsg
		if colon := strings.Index(rawMsg, ":"); colon > 0 {
			prefix := rawMsg[:colon]
			msg = strings.TrimSpace(rawMsg[colon+1:])
			prefix = strings.TrimPrefix(prefix, "WIP on ")
			prefix = strings.TrimPrefix(prefix, "On ")
			branch = strings.TrimSpace(prefix)
		}
		list = append(list, StashInfo{
			Index:        idx,
			Ref:          strings.TrimSpace(f[0]),
			Hash:         strings.TrimSpace(f[1]),
			RelativeDate: strings.TrimSpace(f[2]),
			Branch:       branch,
			Message:      msg,
		})
	}
	return list, nil
}

func (s *GitService) SaveStash(repoPath string, message string, includeUntracked bool, keepIndex bool) (string, error) {
	if err := validateRepoPath(repoPath); err != nil {
		return "", err
	}
	args := []string{"stash", "push"}
	if includeUntracked {
		args = append(args, "-u")
	}
	if keepIndex {
		args = append(args, "--keep-index")
	}
	if strings.TrimSpace(message) != "" {
		args = append(args, "-m", strings.TrimSpace(message))
	}
	return s.runner.Run(repoPath, args...)
}

func (s *GitService) GetStashDiff(repoPath string, stashRef string) (string, error) {
	if err := validateRepoPath(repoPath); err != nil {
		return "", err
	}
	return s.runner.RunSilent(repoPath, "stash", "show", "-p", "--include-untracked", strings.TrimSpace(stashRef))
}

func (s *GitService) ApplyStash(repoPath string, stashRef string) (string, error) {
	if err := validateRepoPath(repoPath); err != nil {
		return "", err
	}
	return s.runner.Run(repoPath, "stash", "apply", strings.TrimSpace(stashRef))
}

func (s *GitService) PopStash(repoPath string, stashRef string) (string, error) {
	if err := validateRepoPath(repoPath); err != nil {
		return "", err
	}
	return s.runner.Run(repoPath, "stash", "pop", strings.TrimSpace(stashRef))
}

func (s *GitService) DropStash(repoPath string, stashRef string) (string, error) {
	if err := validateRepoPath(repoPath); err != nil {
		return "", err
	}
	return s.runner.Run(repoPath, "stash", "drop", strings.TrimSpace(stashRef))
}

func (s *GitService) ClearStashes(repoPath string) (string, error) {
	if err := validateRepoPath(repoPath); err != nil {
		return "", err
	}
	return s.runner.Run(repoPath, "stash", "clear")
}

func (s *GitService) BranchFromStash(repoPath string, branchName string, stashRef string) (string, error) {
	if err := validateRepoPath(repoPath); err != nil {
		return "", err
	}
	return s.runner.Run(repoPath, "stash", "branch", strings.TrimSpace(branchName), strings.TrimSpace(stashRef))
}

// ==================== 标签与版本管理 (git tag) ====================

func (s *GitService) ListTags(repoPath string) ([]TagInfo, error) {
	if err := validateRepoPath(repoPath); err != nil {
		return nil, err
	}
	format := strings.Join([]string{
		"%(refname:short)",
		"%(objectname:short)",
		"%(*objectname:short)",
		"%(objecttype)",
		"%(contents:subject)",
		"%(taggername)",
		"%(creatordate:iso)",
	}, logFieldSep)

	out, err := s.runner.RunSilent(repoPath, "for-each-ref", "--sort=-creatordate", "--format="+format, "refs/tags")
	if err != nil {
		return nil, err
	}

	tags := make([]TagInfo, 0)
	for _, line := range strings.Split(strings.TrimSpace(out), "\n") {
		if strings.TrimSpace(line) == "" {
			continue
		}
		f := strings.Split(line, logFieldSep)
		if len(f) < 7 {
			continue
		}
		target := f[2]
		if target == "" {
			target = f[1]
		}
		tags = append(tags, TagInfo{
			Name:         f[0],
			Hash:         f[1],
			TargetHash:   target,
			IsAnnotated:  f[3] == "tag",
			Message:      f[4],
			Tagger:       f[5],
			CreationDate: f[6],
		})
	}
	return tags, nil
}

func (s *GitService) CreateTag(repoPath string, tagName string, targetRef string, message string, pushToRemote bool) (string, error) {
	if err := validateRepoPath(repoPath); err != nil {
		return "", err
	}
	name := strings.TrimSpace(tagName)
	if name == "" {
		return "", errors.New("标签名不能为空")
	}
	var args []string
	if strings.TrimSpace(message) != "" {
		args = []string{"tag", "-a", name, "-m", strings.TrimSpace(message)}
	} else {
		args = []string{"tag", name}
	}
	if strings.TrimSpace(targetRef) != "" {
		args = append(args, strings.TrimSpace(targetRef))
	}
	out, err := s.runner.Run(repoPath, args...)
	if err != nil {
		return out, err
	}
	if pushToRemote {
		pOut, pErr := s.PushTag(repoPath, "", name)
		if pErr != nil {
			return out + "\n[本地标签已创建，推送远程失败]: " + pErr.Error(), pErr
		}
		return out + "\n" + pOut, nil
	}
	return out, nil
}

func (s *GitService) resolveTargetRemotesForTagOp(repoPath string, remote string) ([]string, error) {
	trimmed := strings.TrimSpace(remote)
	if trimmed == "" || trimmed == "--bound" {
		bound, err := s.GetBoundPushRemotes(repoPath)
		if err == nil && len(bound) > 0 {
			if len(bound) > 1 || (s.remoteBinds != nil && s.remoteBinds.HasExplicitBinding(repoPath)) {
				return bound, nil
			}
		}
		rem, rErr := s.resolvePreferredRemote(repoPath, "")
		if rErr != nil {
			return nil, rErr
		}
		return []string{rem}, nil
	}
	rem, rErr := s.resolvePreferredRemote(repoPath, trimmed)
	if rErr != nil {
		return nil, rErr
	}
	return []string{rem}, nil
}

func (s *GitService) DeleteTag(repoPath string, tagName string, deleteRemote bool, remote string) (string, error) {
	if err := validateRepoPath(repoPath); err != nil {
		return "", err
	}
	name := strings.TrimSpace(tagName)
	if name == "" {
		return "", errors.New("标签名不能为空")
	}
	out, err := s.runner.Run(repoPath, "tag", "-d", name)
	if err != nil {
		return out, err
	}
	if deleteRemote {
		rems, rErr := s.resolveTargetRemotesForTagOp(repoPath, remote)
		if rErr != nil {
			return out, rErr
		}
		var outs []string
		outs = append(outs, strings.TrimSpace(out))
		var errs []string
		for _, rem := range rems {
			pOut, pErr := s.runner.RunNetwork(repoPath, "push", rem, ":refs/tags/"+name)
			if strings.TrimSpace(pOut) != "" {
				outs = append(outs, fmt.Sprintf("[%s] %s", rem, strings.TrimSpace(pOut)))
			}
			if pErr != nil {
				errs = append(errs, fmt.Sprintf("[%s] %s", rem, formatFriendlyGitSyncError("push", pErr).Error()))
			}
		}
		if len(errs) > 0 {
			return strings.Join(outs, "\n"), errors.New(strings.Join(errs, "\n"))
		}
		return strings.Join(outs, "\n"), nil
	}
	return out, nil
}

func (s *GitService) pushTagToSingleRemote(repoPath string, rem string, t string) (string, error) {
	if t == "--tags" || t == "" {
		out, err := s.runner.RunNetwork(repoPath, "push", rem, "--tags")
		return out, formatFriendlyGitSyncError("push", err)
	}
	if t == "+--tags" || t == "--force-tags" {
		out, err := s.runner.RunNetwork(repoPath, "push", "--force", rem, "--tags")
		return out, formatFriendlyGitSyncError("push", err)
	}
	if strings.HasPrefix(t, "+") {
		cleanName := strings.TrimSpace(strings.TrimPrefix(t, "+"))
		if cleanName == "" {
			return "", errors.New("标签名不能为空")
		}
		out, err := s.runner.RunNetwork(repoPath, "push", rem, "+refs/tags/"+cleanName)
		return out, formatFriendlyGitSyncError("push", err)
	}
	out, err := s.runner.RunNetwork(repoPath, "push", rem, "refs/tags/"+t)
	return out, formatFriendlyGitSyncError("push", err)
}

func (s *GitService) PushTag(repoPath string, remote string, tagName string) (string, error) {
	if err := validateRepoPath(repoPath); err != nil {
		return "", err
	}
	t := strings.TrimSpace(tagName)
	if (t == "--tags" || t == "" || t == "+--tags" || t == "--force-tags") && !s.hasLocalTags(repoPath) {
		return "当前仓库暂无本地标签可推送", nil
	}

	rems, rErr := s.resolveTargetRemotesForTagOp(repoPath, remote)
	if rErr != nil {
		return "", rErr
	}
	if len(rems) == 1 {
		return s.pushTagToSingleRemote(repoPath, rems[0], t)
	}

	var outs []string
	var okRems []string
	var errMsgs []string
	for _, rem := range rems {
		out, pErr := s.pushTagToSingleRemote(repoPath, rem, t)
		if strings.TrimSpace(out) != "" {
			outs = append(outs, fmt.Sprintf("[%s] %s", rem, strings.TrimSpace(out)))
		}
		if pErr == nil {
			okRems = append(okRems, rem)
		} else {
			errMsgs = append(errMsgs, fmt.Sprintf("[%s] %s", rem, pErr.Error()))
		}
	}
	if len(errMsgs) > 0 {
		prefix := ""
		if len(okRems) > 0 {
			prefix = fmt.Sprintf("已推送标签至 [%s]，部分远程源失败：\n", strings.Join(okRems, "、"))
		}
		return strings.Join(outs, "\n"), errors.New(prefix + strings.Join(errMsgs, "\n"))
	}
	summary := fmt.Sprintf("已将标签同步推送到 %d 个绑定远程源 (%s)", len(okRems), strings.Join(okRems, "、"))
	if len(outs) > 0 {
		return summary + "\n" + strings.Join(outs, "\n"), nil
	}
	return summary, nil
}

// ==================== 远程仓库源管理与账号密码配置 (git remote) ====================

func appendUniqueURL(list []string, target string) []string {
	for _, item := range list {
		if item == target {
			return list
		}
	}
	return append(list, target)
}

func (s *GitService) ListRemotes(repoPath string) ([]RemoteInfo, error) {
	if err := validateRepoPath(repoPath); err != nil {
		return nil, err
	}
	out, err := s.runner.RunSilent(repoPath, "remote", "-v")
	if err != nil {
		return nil, err
	}

	remoteMap := make(map[string]*RemoteInfo)
	order := make([]string, 0)

	for _, line := range strings.Split(strings.TrimSpace(out), "\n") {
		if strings.TrimSpace(line) == "" {
			continue
		}
		fields := strings.Fields(line)
		if len(fields) < 2 {
			continue
		}
		name := fields[0]
		u := fields[1]
		kind := ""
		if len(fields) >= 3 {
			kind = strings.Trim(fields[2], "()")
		}
		item, exists := remoteMap[name]
		if !exists {
			item = &RemoteInfo{Name: name}
			remoteMap[name] = item
			order = append(order, name)
		}
		if kind == "push" {
			if len(item.PushURLs) == 0 {
				item.PushURL = u
			}
			item.PushURLs = appendUniqueURL(item.PushURLs, u)
		} else {
			item.FetchURL = u
			if item.PushURL == "" {
				item.PushURL = u
			}
		}
	}

	primaryDefault := s.pickPrimaryDefaultRemoteName(repoPath, order)
	var boundList []string
	if s.remoteBinds != nil {
		boundList = s.remoteBinds.ResolveBoundRemotes(repoPath, order, primaryDefault)
	} else if len(order) > 0 {
		boundList = []string{primaryDefault}
	}
	boundSet := make(map[string]bool, len(boundList))
	for _, bName := range boundList {
		boundSet[bName] = true
	}

	res := make([]RemoteInfo, 0, len(order))
	for _, k := range order {
		item := remoteMap[k]
		if len(item.PushURLs) == 0 && item.PushURL != "" {
			item.PushURLs = []string{item.PushURL}
		}
		targetURL := item.PushURL
		if targetURL == "" {
			targetURL = item.FetchURL
		}
		var auth *GitAuth
		if s.creds != nil {
			auth = s.creds.GetExact(repoPath, item.Name)
			if auth == nil && targetURL != "" {
				auth = s.creds.MatchPlatformAccountForURL(targetURL)
			}
		}
		if auth != nil {
			item.Username = auth.Username
			item.HasPassword = auth.Password != ""
		} else if strings.HasPrefix(item.FetchURL, "http://") || strings.HasPrefix(item.FetchURL, "https://") {
			if parsed, pErr := url.Parse(item.FetchURL); pErr == nil && parsed.User != nil {
				item.Username = parsed.User.Username()
				_, hasPass := parsed.User.Password()
				item.HasPassword = hasPass
			}
		}
		item.AuthMode = detectRemoteAuthMode(targetURL, auth)
		item.Platform = detectRemotePlatform(targetURL)
		item.SyncPush = boundSet[item.Name]
		res = append(res, *item)
	}
	return res, nil
}

func (s *GitService) AddRemote(repoPath string, name string, remoteURL string) error {
	return s.AddRemoteWithAuth(repoPath, name, remoteURL, "", "")
}

// AddRemoteWithAuth 添加远程仓库源并同时配置私有库账号与密码（或访问令牌）
func (s *GitService) AddRemoteWithAuth(repoPath string, name string, remoteURL string, username string, password string) error {
	if err := validateRepoPath(repoPath); err != nil {
		return err
	}
	rName := strings.TrimSpace(name)
	rURL := strings.TrimSpace(remoteURL)
	if rName == "" || rURL == "" {
		return errors.New("远程源名称与地址不能为空")
	}
	user := strings.TrimSpace(username)
	if user != "" {
		rURL = stripEmbeddedUserFromURL(rURL)
	}
	if _, err := s.runner.Run(repoPath, "remote", "add", rName, rURL); err != nil {
		return err
	}
	if (user != "" || password != "") && s.creds != nil {
		_ = s.creds.Set(repoPath, rName, rURL, user, password)
	}
	return nil
}

// SaveRemoteAuth 为已有远程源单独保存或更新账号与密码配置
func (s *GitService) SaveRemoteAuth(repoPath string, remoteName string, username string, password string) error {
	if err := validateRepoPath(repoPath); err != nil {
		return err
	}
	rName := strings.TrimSpace(remoteName)
	if rName == "" {
		return errors.New("远程源名称不能为空")
	}
	if s.creds == nil {
		return errors.New("凭证存储尚未初始化")
	}

	remoteURL := ""
	if uOut, err := s.runner.RunSilent(repoPath, "remote", "get-url", rName); err == nil {
		remoteURL = strings.TrimSpace(uOut)
	}

	user := strings.TrimSpace(username)
	// 若远程 URL 原先硬编码了旧用户名，自动清理 URL 中的内嵌用户信息，确保新账号密码生效且不在配置中明文暴露
	if user != "" && remoteURL != "" {
		cleaned := stripEmbeddedUserFromURL(remoteURL)
		if cleaned != remoteURL {
			_, _ = s.runner.RunSilent(repoPath, "remote", "set-url", rName, cleaned)
			remoteURL = cleaned
		}
	}

	return s.creds.Set(repoPath, rName, remoteURL, user, password)
}

// ClearRemoteAuth 清除指定远程源保存的账号与密码
func (s *GitService) ClearRemoteAuth(repoPath string, remoteName string) error {
	if err := validateRepoPath(repoPath); err != nil {
		return err
	}
	if s.creds == nil {
		return nil
	}
	return s.creds.Delete(repoPath, strings.TrimSpace(remoteName))
}

// TestRemoteAuth 使用配置的账号密码连接远程仓库执行 ls-remote 认证可用性检测
func (s *GitService) TestRemoteAuth(repoPath string, remoteName string, username string, password string) (string, error) {
	if err := validateRepoPath(repoPath); err != nil {
		return "", err
	}
	rName := strings.TrimSpace(remoteName)
	if rName == "" {
		rName = "origin"
	}

	var auth *GitAuth
	user := strings.TrimSpace(username)
	pass := password
	if user != "" || pass != "" {
		if pass == "" && s.creds != nil {
			if stored := s.creds.GetExact(repoPath, rName); stored != nil && stored.Password != "" {
				pass = stored.Password
			}
		}
		auth = &GitAuth{Username: user, Password: pass}
	} else if s.creds != nil {
		auth = s.creds.GetExact(repoPath, rName)
		if auth == nil {
			if uOut, err := s.runner.RunSilent(repoPath, "remote", "get-url", rName); err == nil {
				auth = s.creds.MatchPlatformAccountForURL(strings.TrimSpace(uOut))
			}
		}
	}

	target := rName
	if user != "" {
		if uOut, err := s.runner.RunSilent(repoPath, "remote", "get-url", rName); err == nil {
			target = stripEmbeddedUserFromURL(strings.TrimSpace(uOut))
		}
	}

	out, err := s.runner.RunNetworkWithAuth(repoPath, auth, "ls-remote", "--heads", target)
	if err != nil {
		return "", err
	}
	branchCnt := 0
	for _, line := range strings.Split(strings.TrimSpace(out), "\n") {
		if strings.TrimSpace(line) != "" {
			branchCnt++
		}
	}
	return fmt.Sprintf("连接与身份认证成功！远程源 %s 可正常访问（检测到 %d 个远程分支）", rName, branchCnt), nil
}

func (s *GitService) SetRemoteURL(repoPath string, name string, newURL string) error {
	if err := validateRepoPath(repoPath); err != nil {
		return err
	}
	_, err := s.runner.Run(repoPath, "remote", "set-url", strings.TrimSpace(name), strings.TrimSpace(newURL))
	return err
}

func (s *GitService) RenameRemote(repoPath string, oldName string, newName string) error {
	if err := validateRepoPath(repoPath); err != nil {
		return err
	}
	oldTrim := strings.TrimSpace(oldName)
	newTrim := strings.TrimSpace(newName)
	if _, err := s.runner.Run(repoPath, "remote", "rename", oldTrim, newTrim); err != nil {
		return err
	}
	if s.creds != nil {
		s.creds.RenameRemote(repoPath, oldTrim, newTrim)
	}
	if s.remoteBinds != nil {
		s.remoteBinds.RenameRemote(repoPath, oldTrim, newTrim)
	}
	return nil
}

func (s *GitService) RemoveRemote(repoPath string, name string) error {
	if err := validateRepoPath(repoPath); err != nil {
		return err
	}
	rName := strings.TrimSpace(name)
	if _, err := s.runner.Run(repoPath, "remote", "remove", rName); err != nil {
		return err
	}
	if s.creds != nil {
		_ = s.creds.Delete(repoPath, rName)
	}
	if s.remoteBinds != nil {
		s.remoteBinds.RemoveRemote(repoPath, rName)
	}
	return nil
}

// ==================== 仓库文件树与 Blame 逐行溯源 ====================

func (s *GitService) ListRepoFiles(repoPath string, ref string) ([]RepoTreeEntry, error) {
	if err := validateRepoPath(repoPath); err != nil {
		return nil, err
	}
	if !s.hasHeadCommit(repoPath) {
		return []RepoTreeEntry{}, nil
	}
	targetRef := strings.TrimSpace(ref)
	if targetRef == "" {
		targetRef = "HEAD"
	}

	out, err := s.runner.RunSilent(repoPath, "ls-tree", "-r", "-l", "-z", targetRef)
	if err != nil {
		return nil, err
	}

	entries := make([]RepoTreeEntry, 0)
	for _, rec := range strings.Split(out, "\x00") {
		if strings.TrimSpace(rec) == "" {
			continue
		}
		tabIdx := strings.IndexByte(rec, '\t')
		if tabIdx <= 0 {
			continue
		}
		meta := strings.Fields(rec[:tabIdx])
		filePath := rec[tabIdx+1:]
		if len(meta) < 4 {
			continue
		}
		sz, _ := strconv.ParseInt(meta[3], 10, 64)
		entries = append(entries, RepoTreeEntry{
			Mode: meta[0],
			Type: meta[1],
			Hash: meta[2],
			Size: sz,
			Path: filePath,
			Name: filepath.Base(filePath),
		})
	}
	return entries, nil
}

func (s *GitService) GetFileContent(repoPath string, ref string, filePath string) (string, error) {
	if err := validateRepoPath(repoPath); err != nil {
		return "", err
	}
	targetRef := strings.TrimSpace(ref)
	if targetRef == "" || targetRef == "WORKTREE" {
		data, err := os.ReadFile(filepath.Join(repoPath, filepath.FromSlash(filePath)))
		if err != nil {
			return "", err
		}
		if len(data) > 512*1024 {
			data = data[:512*1024]
		}
		if bytes.IndexByte(data, 0) >= 0 {
			return "[二进制文件，暂不支持纯文本预览]", nil
		}
		return string(data), nil
	}

	out, err := s.runner.RunSilent(repoPath, "show", targetRef+":"+filePath)
	if err != nil {
		return "", err
	}
	if len(out) > 512*1024 {
		out = out[:512*1024] + "\n... (文件超过 512KB，已截断预览)"
	}
	return out, nil
}

func (s *GitService) GetFileBlame(repoPath string, ref string, filePath string) ([]BlameLine, error) {
	if err := validateRepoPath(repoPath); err != nil {
		return nil, err
	}
	args := []string{"blame", "--line-porcelain"}
	if strings.TrimSpace(ref) != "" && ref != "WORKTREE" {
		args = append(args, strings.TrimSpace(ref))
	}
	args = append(args, "--", filePath)

	out, err := s.runner.RunSilent(repoPath, args...)
	if err != nil {
		return nil, err
	}

	res := make([]BlameLine, 0)
	lines := strings.Split(strings.ReplaceAll(out, "\r\n", "\n"), "\n")

	var cur BlameLine
	lineCounter := 0

	for i := 0; i < len(lines); i++ {
		line := lines[i]
		if line == "" && i == len(lines)-1 {
			break
		}

		if len(line) >= 40 && isHexHash(line[:40]) && (len(line) == 40 || line[40] == ' ') {
			fields := strings.Fields(line)
			hash := fields[0]
			finalLine := lineCounter + 1
			if len(fields) >= 3 {
				if parsed, pErr := strconv.Atoi(fields[2]); pErr == nil {
					finalLine = parsed
				}
			}
			short := hash
			if len(short) > 7 {
				short = short[:7]
			}
			cur = BlameLine{
				LineNo:    finalLine,
				Hash:      hash,
				ShortHash: short,
			}
			continue
		}

		switch {
		case strings.HasPrefix(line, "author "):
			cur.Author = strings.TrimPrefix(line, "author ")
		case strings.HasPrefix(line, "author-mail "):
			cur.AuthorEmail = strings.Trim(strings.TrimPrefix(line, "author-mail "), "<>")
		case strings.HasPrefix(line, "author-time "):
			ts, _ := strconv.ParseInt(strings.TrimPrefix(line, "author-time "), 10, 64)
			if ts > 0 {
				cur.Date = time.Unix(ts, 0).Format("2006-01-02 15:04")
			}
		case strings.HasPrefix(line, "summary "):
			cur.Summary = strings.TrimPrefix(line, "summary ")
		case strings.HasPrefix(line, "\t"):
			cur.Content = line[1:]
			lineCounter++
			if cur.LineNo == 0 {
				cur.LineNo = lineCounter
			}
			res = append(res, cur)
		}
	}

	return res, nil
}

func isHexHash(s string) bool {
	if len(s) != 40 {
		return false
	}
	for i := 0; i < len(s); i++ {
		c := s[i]
		if !((c >= '0' && c <= '9') || (c >= 'a' && c <= 'f')) {
			return false
		}
	}
	return true
}

// ==================== 引用时光机 (git reflog) ====================

func (s *GitService) ListReflog(repoPath string, maxCount int) ([]ReflogEntry, error) {
	if err := validateRepoPath(repoPath); err != nil {
		return nil, err
	}
	if !s.hasHeadCommit(repoPath) {
		return []ReflogEntry{}, nil
	}
	if maxCount <= 0 || maxCount > 500 {
		maxCount = 150
	}
	format := strings.Join([]string{"%H", "%h", "%gd", "%gs", "%cr"}, logFieldSep)
	out, err := s.runner.RunSilent(repoPath, "reflog", "show", fmt.Sprintf("-n%d", maxCount), "--format="+format)
	if err != nil {
		return nil, err
	}

	entries := make([]ReflogEntry, 0)
	for idx, line := range strings.Split(strings.TrimSpace(out), "\n") {
		if strings.TrimSpace(line) == "" {
			continue
		}
		f := strings.Split(line, logFieldSep)
		if len(f) < 5 {
			continue
		}
		gs := f[3]
		action := "other"
		msg := gs
		if colon := strings.Index(gs, ":"); colon > 0 {
			action = strings.TrimSpace(gs[:colon])
			msg = strings.TrimSpace(gs[colon+1:])
		}
		entries = append(entries, ReflogEntry{
			Index:        idx,
			Hash:         f[0],
			ShortHash:    f[1],
			Selector:     f[2],
			Action:       action,
			Message:      msg,
			RelativeDate: f[4],
		})
	}
	return entries, nil
}

// ==================== 多工作树管理 (git worktree) ====================

func (s *GitService) ListWorktrees(repoPath string) ([]WorktreeInfo, error) {
	if err := validateRepoPath(repoPath); err != nil {
		return nil, err
	}
	out, err := s.runner.RunSilent(repoPath, "worktree", "list", "--porcelain")
	if err != nil {
		return nil, err
	}

	list := make([]WorktreeInfo, 0)
	blocks := strings.Split(strings.TrimSpace(strings.ReplaceAll(out, "\r\n", "\n")), "\n\n")
	for idx, block := range blocks {
		if strings.TrimSpace(block) == "" {
			continue
		}
		wt := WorktreeInfo{IsMain: idx == 0}
		for _, line := range strings.Split(block, "\n") {
			switch {
			case strings.HasPrefix(line, "worktree "):
				wt.Path = strings.TrimSpace(strings.TrimPrefix(line, "worktree "))
			case strings.HasPrefix(line, "HEAD "):
				h := strings.TrimSpace(strings.TrimPrefix(line, "HEAD "))
				if len(h) > 7 {
					h = h[:7]
				}
				wt.Head = h
			case strings.HasPrefix(line, "branch "):
				b := strings.TrimSpace(strings.TrimPrefix(line, "branch "))
				wt.Branch = strings.TrimPrefix(b, "refs/heads/")
			case line == "bare":
				wt.IsBare = true
			case line == "detached":
				wt.Detached = true
			case strings.HasPrefix(line, "locked"):
				wt.Locked = true
			}
		}
		if wt.Path != "" {
			list = append(list, wt)
		}
	}
	return list, nil
}

func (s *GitService) AddWorktree(repoPath string, targetPath string, branchName string, createNewBranch bool) (string, error) {
	if err := validateRepoPath(repoPath); err != nil {
		return "", err
	}
	if strings.TrimSpace(targetPath) == "" {
		return "", errors.New("新工作树目录路径不能为空")
	}
	var args []string
	if createNewBranch {
		args = []string{"worktree", "add", "-b", strings.TrimSpace(branchName), strings.TrimSpace(targetPath)}
	} else {
		args = []string{"worktree", "add", strings.TrimSpace(targetPath), strings.TrimSpace(branchName)}
	}
	return s.runner.Run(repoPath, args...)
}

func (s *GitService) RemoveWorktree(repoPath string, targetPath string, force bool) (string, error) {
	if err := validateRepoPath(repoPath); err != nil {
		return "", err
	}
	args := []string{"worktree", "remove"}
	if force {
		args = append(args, "--force")
	}
	args = append(args, strings.TrimSpace(targetPath))
	return s.runner.Run(repoPath, args...)
}

func (s *GitService) PruneWorktrees(repoPath string) (string, error) {
	if err := validateRepoPath(repoPath); err != nil {
		return "", err
	}
	return s.runner.Run(repoPath, "worktree", "prune", "-v")
}

// ==================== 子模块管理 (git submodule) ====================

func (s *GitService) ListSubmodules(repoPath string) ([]SubmoduleInfo, error) {
	if err := validateRepoPath(repoPath); err != nil {
		return nil, err
	}
	out, err := s.runner.RunSilent(repoPath, "submodule", "status")
	if err != nil {
		return []SubmoduleInfo{}, nil
	}

	subs := make([]SubmoduleInfo, 0)
	for _, line := range strings.Split(strings.TrimRight(out, "\r\n"), "\n") {
		if strings.TrimSpace(line) == "" {
			continue
		}
		prefix := line[0]
		rest := strings.TrimSpace(line[1:])
		fields := strings.Fields(rest)
		if len(fields) < 2 {
			continue
		}
		st := "initialized"
		switch prefix {
		case '-':
			st = "uninitialized"
		case '+':
			st = "modified"
		case 'U':
			st = "conflict"
		}
		hash := fields[0]
		if len(hash) > 8 {
			hash = hash[:8]
		}
		subPath := fields[1]
		urlOut, _ := s.runner.RunSilent(repoPath, "config", "--file", ".gitmodules", "--get", "submodule."+subPath+".url")
		subs = append(subs, SubmoduleInfo{
			Name:   filepath.Base(subPath),
			Path:   subPath,
			Hash:   hash,
			Status: st,
			URL:    strings.TrimSpace(urlOut),
		})
	}
	return subs, nil
}

func (s *GitService) AddSubmodule(repoPath string, remoteURL string, subPath string) (string, error) {
	if err := validateRepoPath(repoPath); err != nil {
		return "", err
	}
	args := []string{"submodule", "add", strings.TrimSpace(remoteURL)}
	if strings.TrimSpace(subPath) != "" {
		args = append(args, strings.TrimSpace(subPath))
	}
	return s.runner.RunNetwork(repoPath, args...)
}

func (s *GitService) UpdateSubmodules(repoPath string, initRecursive bool) (string, error) {
	if err := validateRepoPath(repoPath); err != nil {
		return "", err
	}
	args := []string{"submodule", "update"}
	if initRecursive {
		args = append(args, "--init", "--recursive")
	}
	return s.runner.RunNetwork(repoPath, args...)
}

func (s *GitService) SyncSubmodules(repoPath string) (string, error) {
	if err := validateRepoPath(repoPath); err != nil {
		return "", err
	}
	return s.runner.Run(repoPath, "submodule", "sync", "--recursive")
}

// ==================== 二分查找排错向导 (git bisect) ====================

func (s *GitService) BisectAction(repoPath string, action string, targetRef string) (string, error) {
	if err := validateRepoPath(repoPath); err != nil {
		return "", err
	}
	switch action {
	case "start":
		return s.runner.Run(repoPath, "bisect", "start")
	case "good", "bad", "skip":
		args := []string{"bisect", action}
		if strings.TrimSpace(targetRef) != "" {
			args = append(args, strings.TrimSpace(targetRef))
		}
		return s.runner.Run(repoPath, args...)
	case "log":
		return s.runner.RunSilent(repoPath, "bisect", "log")
	case "reset":
		return s.runner.Run(repoPath, "bisect", "reset")
	default:
		return "", fmt.Errorf("不支持的 Bisect 操作: %s", action)
	}
}

// ==================== Git 配置、.gitignore、导出归档与维护 ====================

func (s *GitService) GetGitConfigs(repoPath string) ([]GitConfigItem, error) {
	keys := []string{
		"user.name",
		"user.email",
		"init.defaultBranch",
		"pull.rebase",
		"core.autocrlf",
		"core.ignorecase",
		"http.proxy",
		"https.proxy",
	}

	items := make([]GitConfigItem, 0, len(keys)*2)
	for _, k := range keys {
		if gVal, err := s.runner.RunSilent("", "config", "--global", "--get", k); err == nil {
			items = append(items, GitConfigItem{
				Key:   k,
				Value: strings.TrimSpace(gVal),
				Scope: "global",
			})
		} else {
			items = append(items, GitConfigItem{
				Key:   k,
				Value: "",
				Scope: "global",
			})
		}

		if strings.TrimSpace(repoPath) != "" {
			if lVal, err := s.runner.RunSilent(repoPath, "config", "--local", "--get", k); err == nil {
				items = append(items, GitConfigItem{
					Key:   k,
					Value: strings.TrimSpace(lVal),
					Scope: "local",
				})
			} else {
				items = append(items, GitConfigItem{
					Key:   k,
					Value: "",
					Scope: "local",
				})
			}
		}
	}
	return items, nil
}

func (s *GitService) SetGitConfig(repoPath string, scope string, key string, value string) error {
	scopeFlag := "--local"
	dir := repoPath
	if scope == "global" {
		scopeFlag = "--global"
		dir = ""
	} else if err := validateRepoPath(repoPath); err != nil {
		return err
	}

	k := strings.TrimSpace(key)
	v := strings.TrimSpace(value)
	if v == "" {
		_, _ = s.runner.Run(dir, "config", scopeFlag, "--unset", k)
		return nil
	}
	_, err := s.runner.Run(dir, "config", scopeFlag, k, v)
	return err
}

func (s *GitService) GetGitIgnore(repoPath string) (string, error) {
	if err := validateRepoPath(repoPath); err != nil {
		return "", err
	}
	p := filepath.Join(repoPath, ".gitignore")
	data, err := os.ReadFile(p)
	if err != nil {
		if os.IsNotExist(err) {
			return "", nil
		}
		return "", err
	}
	return string(data), nil
}

func (s *GitService) SaveGitIgnore(repoPath string, content string) error {
	if err := validateRepoPath(repoPath); err != nil {
		return err
	}
	p := filepath.Join(repoPath, ".gitignore")
	return os.WriteFile(p, []byte(content), 0644)
}

// ExportArchiveZip 将指定分支/提交/Tag 打包导出为纯净源码压缩包（不含 .git 目录）
func (s *GitService) ExportArchiveZip(repoPath string, ref string) (string, error) {
	if err := validateRepoPath(repoPath); err != nil {
		return "", err
	}
	targetRef := strings.TrimSpace(ref)
	if targetRef == "" {
		targetRef = "HEAD"
	}

	defaultName := fmt.Sprintf("%s-%s.zip", filepath.Base(repoPath), strings.ReplaceAll(targetRef, "/", "-"))
	savePath := ""
	if s.app != nil {
		p, err := s.app.Dialog.SaveFile().
			SetMessage("导出 Git 源码归档压缩包 (.zip)").
			SetFilename(defaultName).
			AddFilter("ZIP 压缩包", "*.zip").
			PromptForSingleSelection()
		if err != nil {
			return "", err
		}
		if strings.TrimSpace(p) == "" {
			return "", nil
		}
		savePath = p
	} else {
		savePath = filepath.Join(repoPath, defaultName)
	}

	if !strings.HasSuffix(strings.ToLower(savePath), ".zip") {
		savePath += ".zip"
	}

	_, err := s.runner.Run(repoPath, "archive", "--format=zip", "--output="+savePath, targetRef)
	if err != nil {
		return "", err
	}
	return savePath, nil
}

// ExportReleaseNotesFile 将版本升级优化清单（Markdown 或纯文本）导出保存为本地文件
func (s *GitService) ExportReleaseNotesFile(repoPath string, defaultFilename string, content string) (string, error) {
	if err := validateRepoPath(repoPath); err != nil {
		return "", err
	}
	cleanName := filepath.Base(strings.TrimSpace(defaultFilename))
	if cleanName == "" || cleanName == "." || cleanName == string(filepath.Separator) {
		cleanName = "release-notes.md"
	}

	savePath := ""
	if s.app != nil {
		p, err := s.app.Dialog.SaveFile().
			SetMessage("导出版本升级优化清单").
			SetFilename(cleanName).
			AddFilter("Markdown 文档 (*.md)", "*.md").
			AddFilter("纯文本文件 (*.txt)", "*.txt").
			AddFilter("所有文件 (*.*)", "*.*").
			PromptForSingleSelection()
		if err != nil {
			return "", err
		}
		if strings.TrimSpace(p) == "" {
			return "", nil
		}
		savePath = p
	} else {
		savePath = filepath.Join(repoPath, cleanName)
	}

	if err := os.MkdirAll(filepath.Dir(savePath), 0755); err != nil {
		return "", err
	}
	if err := os.WriteFile(savePath, []byte(content), 0644); err != nil {
		return "", err
	}
	return savePath, nil
}

// RunMaintenanceGC 执行仓库压缩瘦身与对象完整性检查
func (s *GitService) RunMaintenanceGC(repoPath string, aggressive bool) (string, error) {
	if err := validateRepoPath(repoPath); err != nil {
		return "", err
	}
	args := []string{"gc"}
	if aggressive {
		args = append(args, "--aggressive", "--prune=now")
	}
	return s.runner.Run(repoPath, args...)
}

// RunCustomGitCommand 供命令面板中的高级用户执行任意补充 Git 子命令（带交互参数解析）
func (s *GitService) RunCustomGitCommand(repoPath string, rawArgs string) (string, error) {
	if err := validateRepoPath(repoPath); err != nil {
		return "", err
	}
	trimmed := strings.TrimSpace(rawArgs)
	trimmed = strings.TrimPrefix(trimmed, "git ")
	trimmed = strings.TrimSpace(trimmed)
	if trimmed == "" {
		return "", errors.New("请输入要执行的 Git 子命令参数（例如: status -s 或 log -n 5 --oneline）")
	}
	args := splitCommandLineArgs(trimmed)
	if len(args) == 0 {
		return "", errors.New("无法解析命令参数")
	}
	return s.runner.Run(repoPath, args...)
}

func splitCommandLineArgs(input string) []string {
	var args []string
	var current strings.Builder
	inSingle := false
	inDouble := false
	escaped := false

	for _, r := range input {
		if escaped {
			current.WriteRune(r)
			escaped = false
			continue
		}
		if r == '\\' && !inSingle {
			escaped = true
			continue
		}
		if r == '\'' && !inDouble {
			inSingle = !inSingle
			continue
		}
		if r == '"' && !inSingle {
			inDouble = !inDouble
			continue
		}
		if (r == ' ' || r == '\t') && !inSingle && !inDouble {
			if current.Len() > 0 {
				args = append(args, current.String())
				current.Reset()
			}
			continue
		}
		current.WriteRune(r)
	}
	if current.Len() > 0 {
		args = append(args, current.String())
	}
	return args
}
