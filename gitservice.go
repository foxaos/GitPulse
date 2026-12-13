package main

import (
	"context"
	"crypto/sha1"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"sort"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/wailsapp/wails/v3/pkg/application"
)

type storedRepo struct {
	ID           string `json:"id"`
	Name         string `json:"name"`
	Path         string `json:"path"`
	Group        string `json:"group"`
	Starred      bool   `json:"starred"`
	LastOpenedAt string `json:"lastOpenedAt"`
}

type GitService struct {
	app           *application.App
	runner        *GitRunner
	creds         *CredentialStore
	remoteBinds   *RemoteBindingStore
	mu            sync.RWMutex
	storePath     string
	repos         []storedRepo
	testEventHook func(eventName string, data any)
}

func NewGitService() *GitService {
	svc := &GitService{
		repos: make([]storedRepo, 0),
	}
	svc.runner = NewGitRunner(func(eventName string, data any) {
		svc.emitEvent(eventName, data)
	})
	svc.initStore()
	svc.runner.SetAuthResolver(svc.resolveCommandAuth)
	return svc
}

func (s *GitService) setApp(app *application.App) {
	s.app = app
}

func (s *GitService) emitEvent(eventName string, data any) {
	if s.testEventHook != nil {
		s.testEventHook(eventName, data)
	}
	if s.app != nil {
		s.app.Event.Emit(eventName, data)
	}
}

// ServiceStartup Wails v3 服务生命周期启动钩子
func (s *GitService) ServiceStartup(ctx context.Context, options application.ServiceOptions) error {
	return nil
}

func (s *GitService) initStore() {
	home, err := os.UserHomeDir()
	if err != nil {
		home = "."
	}
	cfgDir := filepath.Join(home, ".gitpulse")
	_ = os.MkdirAll(cfgDir, 0755)
	s.storePath = filepath.Join(cfgDir, "repositories.json")
	s.creds = NewCredentialStore(cfgDir)
	s.remoteBinds = NewRemoteBindingStore(cfgDir)

	data, err := os.ReadFile(s.storePath)
	if err == nil && len(data) > 0 {
		var list []storedRepo
		if jErr := json.Unmarshal(data, &list); jErr == nil {
			s.repos = list
		}
	}
}

// resolveCommandAuth 根据即将执行的 Git 网络命令自动推断目标远程源并匹配已保存的账号密码
func (s *GitService) resolveCommandAuth(repoPath string, args []string) *GitAuth {
	if s.creds == nil || len(args) == 0 {
		return nil
	}

	subcmd := args[0]
	remoteArg := ""
	urlArg := ""

	for _, a := range args[1:] {
		if strings.HasPrefix(a, "http://") || strings.HasPrefix(a, "https://") {
			urlArg = a
			break
		}
	}

	switch subcmd {
	case "fetch", "pull", "push", "ls-remote":
		for i := 1; i < len(args); i++ {
			a := args[i]
			if a == "-u" || a == "--set-upstream" || a == "--prune" || a == "--tags" ||
				a == "--all" || a == "--rebase" || a == "--autostash" ||
				a == "--force-with-lease" || a == "--delete" || a == "--heads" {
				continue
			}
			if strings.HasPrefix(a, "-") {
				continue
			}
			remoteArg = a
			break
		}
	}

	if remoteArg == "" && repoPath != "" {
		// 若未显式传 remote（如直接 git pull / git push），尝试读取当前分支绑定的 remote
		if brOut, err := s.runner.RunSilent(repoPath, "symbolic-ref", "--short", "HEAD"); err == nil {
			br := strings.TrimSpace(brOut)
			if br != "" {
				if remOut, rErr := s.runner.RunSilent(repoPath, "config", "--get", "branch."+br+".remote"); rErr == nil {
					remoteArg = strings.TrimSpace(remOut)
				}
			}
		}
		if remoteArg == "" {
			remoteArg = "origin"
		}
	}

	if urlArg == "" && repoPath != "" && remoteArg != "" && !strings.HasPrefix(remoteArg, "http") {
		if subcmd == "push" {
			if uOut, err := s.runner.RunSilent(repoPath, "remote", "get-url", "--push", remoteArg); err == nil {
				urlArg = strings.TrimSpace(uOut)
			}
		}
		if urlArg == "" {
			if uOut, err := s.runner.RunSilent(repoPath, "remote", "get-url", remoteArg); err == nil {
				urlArg = strings.TrimSpace(uOut)
			}
		}
	}

	return s.creds.Resolve(repoPath, remoteArg, urlArg)
}

func (s *GitService) saveStoreLocked() error {
	data, err := json.MarshalIndent(s.repos, "", "  ")
	if err != nil {
		return err
	}
	return os.WriteFile(s.storePath, data, 0644)
}

func makeRepoID(cleanPath string) string {
	h := sha1.Sum([]byte(strings.ToLower(filepath.ToSlash(cleanPath))))
	return hex.EncodeToString(h[:8])
}

// GetGitVersion 检查系统安装的 Git 版本号
func (s *GitService) GetGitVersion() (string, error) {
	out, err := s.runner.RunSilent("", "--version")
	if err != nil {
		return "", fmt.Errorf("未检测到系统 Git 环境，请先安装 Git 并配置到 PATH: %w", err)
	}
	return strings.TrimSpace(out), nil
}

// PickDirectory 调用 Wails v3.1 原生文件夹选择对话框
func (s *GitService) PickDirectory(title string) (string, error) {
	if s.app == nil {
		return "", errors.New("应用尚未完成初始化")
	}
	t := strings.TrimSpace(title)
	if t == "" {
		t = "选择文件夹"
	}
	selected, err := s.app.Dialog.OpenFile().
		SetTitle(t).
		CanChooseDirectories(true).
		CanChooseFiles(false).
		CanCreateDirectories(true).
		PromptForSingleSelection()
	if err != nil {
		return "", nil
	}
	return strings.TrimSpace(selected), nil
}

// ListRepositories 并发探测所有已注册仓库的摘要水位与最新提交信息
func (s *GitService) ListRepositories() ([]RepoInfo, error) {
	s.mu.RLock()
	snapshot := make([]storedRepo, len(s.repos))
	copy(snapshot, s.repos)
	s.mu.RUnlock()

	results := make([]RepoInfo, len(snapshot))
	sem := make(chan struct{}, 6)
	var wg sync.WaitGroup

	for i, item := range snapshot {
		wg.Add(1)
		go func(idx int, sr storedRepo) {
			defer wg.Done()
			sem <- struct{}{}
			defer func() { <-sem }()
			results[idx] = s.inspectRepoSummary(sr)
		}(i, item)
	}
	wg.Wait()

	sort.SliceStable(results, func(i, j int) bool {
		if results[i].Starred != results[j].Starred {
			return results[i].Starred
		}
		return results[i].LastOpenedAt > results[j].LastOpenedAt
	})

	return results, nil
}

func (s *GitService) inspectRepoSummary(sr storedRepo) RepoInfo {
	info := RepoInfo{
		ID:           sr.ID,
		Name:         sr.Name,
		Path:         sr.Path,
		Group:        sr.Group,
		Starred:      sr.Starred,
		LastOpenedAt: sr.LastOpenedAt,
		State:        "NORMAL",
	}

	stat, err := os.Stat(sr.Path)
	if err != nil || !stat.IsDir() {
		info.Exists = false
		return info
	}
	info.Exists = true

	st, err := s.GetRepoStatus(sr.Path)
	if err == nil && st != nil {
		info.CurrentBranch = st.CurrentBranch
		info.Ahead = st.Ahead
		info.Behind = st.Behind
		info.ConflictCount = len(st.Conflicted)
		info.ChangedCount = len(st.Staged) + len(st.Unstaged) + len(st.Untracked) + len(st.Conflicted)
		info.StashCount = st.StashCount
		info.State = st.State
		if st.HasInitialHead {
			if logOut, lErr := s.runner.RunSilent(sr.Path, "log", "-1", "--format=%s"+logFieldSep+"%cr"); lErr == nil {
				parts := strings.Split(strings.TrimSpace(logOut), logFieldSep)
				if len(parts) >= 2 {
					info.LastCommitMsg = parts[0]
					info.LastCommitAt = parts[1]
				}
			}
		}
	}
	return info
}

func (s *GitService) upsertStoredRepoLocked(rootPath string, group string, now string) storedRepo {
	cleanRoot := filepath.Clean(rootPath)
	id := makeRepoID(cleanRoot)
	grp := strings.TrimSpace(group)
	if grp == "" {
		grp = "默认分组"
	}

	for i := range s.repos {
		if s.repos[i].ID == id || strings.EqualFold(filepath.Clean(s.repos[i].Path), cleanRoot) {
			s.repos[i].LastOpenedAt = now
			if strings.TrimSpace(group) != "" {
				s.repos[i].Group = grp
			}
			return s.repos[i]
		}
	}

	target := storedRepo{
		ID:           id,
		Name:         filepath.Base(cleanRoot),
		Path:         cleanRoot,
		Group:        grp,
		Starred:      false,
		LastOpenedAt: now,
	}
	s.repos = append(s.repos, target)
	return target
}

// AddLocalRepository 添加本地已有的 Git 仓库（即使选中子目录也会自动定位到仓库根目录）
func (s *GitService) AddLocalRepository(dirPath string, group string) (*RepoInfo, error) {
	p := strings.TrimSpace(dirPath)
	if p == "" {
		return nil, errors.New("仓库目录路径不能为空")
	}
	absPath, err := filepath.Abs(p)
	if err != nil {
		return nil, err
	}
	if err := validateRepoPath(absPath); err != nil {
		return nil, err
	}

	topOut, err := s.runner.RunSilent(absPath, "rev-parse", "--show-toplevel")
	if err != nil {
		return nil, fmt.Errorf("该目录不是有效的 Git 仓库（可使用「新建初始化仓库」创建）: %s", absPath)
	}
	rootPath := filepath.Clean(strings.TrimSpace(topOut))
	now := time.Now().Format(time.RFC3339)

	s.mu.Lock()
	target := s.upsertStoredRepoLocked(rootPath, group, now)
	_ = s.saveStoreLocked()
	s.mu.Unlock()

	summary := s.inspectRepoSummary(target)
	return &summary, nil
}

func shouldSkipScanDir(name string) bool {
	if strings.HasPrefix(name, ".") {
		return true
	}
	switch strings.ToLower(name) {
	case "node_modules", "vendor", "target", "dist", "build", "bin", "obj", "out", "__pycache__", "venv":
		return true
	}
	return false
}

// ScanDirectoryForRepos 批量扫描工作空间文件夹（向下3层），实时推送扫描与导入进度事件并并发导入所有 Git 仓库
func (s *GitService) ScanDirectoryForRepos(workspaceDir string, group string) ([]RepoInfo, error) {
	if err := validateRepoPath(workspaceDir); err != nil {
		return nil, err
	}
	absWorkspace, err := filepath.Abs(workspaceDir)
	if err == nil {
		workspaceDir = absWorkspace
	}

	s.emitEvent("git:scan-progress", ScanProgressEvent{
		Phase:           "discovering",
		Current:         0,
		Total:           0,
		DiscoveredCount: 0,
		CurrentPath:     workspaceDir,
		Message:         "正在扫描目录结构，检索 Git 仓库...",
	})

	discovered := make([]string, 0)
	seen := make(map[string]bool)
	addDiscovered := func(p string) {
		clean := filepath.Clean(p)
		key := strings.ToLower(filepath.ToSlash(clean))
		if seen[key] {
			return
		}
		seen[key] = true
		discovered = append(discovered, clean)
		s.emitEvent("git:scan-progress", ScanProgressEvent{
			Phase:           "discovering",
			Current:         0,
			Total:           len(discovered),
			DiscoveredCount: len(discovered),
			CurrentPath:     clean,
			RepoName:        filepath.Base(clean),
			Message:         fmt.Sprintf("已发现 %d 个 Git 仓库：%s", len(discovered), filepath.Base(clean)),
		})
	}

	var scanWalk func(dir string, depth int)
	scanWalk = func(dir string, depth int) {
		if _, err := os.Stat(filepath.Join(dir, ".git")); err == nil {
			addDiscovered(dir)
			return
		}
		if depth >= 3 {
			return
		}
		entries, err := os.ReadDir(dir)
		if err != nil {
			return
		}
		for _, entry := range entries {
			if !entry.IsDir() || shouldSkipScanDir(entry.Name()) {
				continue
			}
			subPath := filepath.Join(dir, entry.Name())
			if depth == 0 {
				s.emitEvent("git:scan-progress", ScanProgressEvent{
					Phase:           "discovering",
					Current:         0,
					Total:           len(discovered),
					DiscoveredCount: len(discovered),
					CurrentPath:     subPath,
					Message:         fmt.Sprintf("正在检索子目录: %s（已发现 %d 个仓库）", entry.Name(), len(discovered)),
				})
			}
			scanWalk(subPath, depth+1)
		}
	}

	scanWalk(workspaceDir, 0)

	total := len(discovered)
	if total == 0 {
		s.emitEvent("git:scan-progress", ScanProgressEvent{
			Phase:           "done",
			Current:         0,
			Total:           0,
			DiscoveredCount: 0,
			CurrentPath:     workspaceDir,
			Message:         "扫描完成，该目录下未发现 Git 仓库",
		})
		return []RepoInfo{}, nil
	}

	grp := strings.TrimSpace(group)
	if grp == "" {
		grp = filepath.Base(workspaceDir)
	}
	now := time.Now().Format(time.RFC3339)

	// 一次性批量写入仓库配置表，避免逐个仓库重复写磁盘卡顿
	storedTargets := make([]storedRepo, total)
	s.mu.Lock()
	for i, repoDir := range discovered {
		storedTargets[i] = s.upsertStoredRepoLocked(repoDir, grp, now)
	}
	_ = s.saveStoreLocked()
	s.mu.Unlock()

	s.emitEvent("git:scan-progress", ScanProgressEvent{
		Phase:           "importing",
		Current:         0,
		Total:           total,
		DiscoveredCount: total,
		CurrentPath:     storedTargets[0].Path,
		RepoName:        storedTargets[0].Name,
		Message:         fmt.Sprintf("共发现 %d 个仓库，正在读取分支与变更状态...", total),
	})

	added := make([]RepoInfo, total)
	sem := make(chan struct{}, 5)
	var wg sync.WaitGroup
	var completed atomic.Int32

	for i, sr := range storedTargets {
		wg.Add(1)
		go func(idx int, item storedRepo) {
			defer wg.Done()
			sem <- struct{}{}
			defer func() { <-sem }()

			summary := s.inspectRepoSummary(item)
			added[idx] = summary
			doneNow := int(completed.Add(1))

			s.emitEvent("git:scan-progress", ScanProgressEvent{
				Phase:           "importing",
				Current:         doneNow,
				Total:           total,
				DiscoveredCount: total,
				CurrentPath:     summary.Path,
				RepoName:        summary.Name,
				Message:         fmt.Sprintf("正在导入 (%d/%d): %s", doneNow, total, summary.Name),
			})
		}(i, sr)
	}
	wg.Wait()

	s.emitEvent("git:scan-progress", ScanProgressEvent{
		Phase:           "done",
		Current:         total,
		Total:           total,
		DiscoveredCount: total,
		CurrentPath:     workspaceDir,
		Message:         fmt.Sprintf("扫描导入完成，共导入 %d 个 Git 仓库", total),
	})

	return added, nil
}

// HandleDroppedPaths 处理从操作系统直接拖入窗口的文件夹列表（支持单仓库目录或包含多个仓库的父目录）
func (s *GitService) HandleDroppedPaths(paths []string) ([]RepoInfo, error) {
	imported := make([]RepoInfo, 0)
	for _, p := range paths {
		info, err := os.Stat(p)
		if err != nil {
			continue
		}
		dir := p
		if !info.IsDir() {
			dir = filepath.Dir(p)
		}
		if repo, addErr := s.AddLocalRepository(dir, ""); addErr == nil && repo != nil {
			imported = append(imported, *repo)
			continue
		}
		if batch, scanErr := s.ScanDirectoryForRepos(dir, ""); scanErr == nil && len(batch) > 0 {
			imported = append(imported, batch...)
		}
	}
	return imported, nil
}

// CloneRepository 图形化克隆远程仓库（支持私有库账号密码认证）并自动加入多仓库列表
func (s *GitService) CloneRepository(opts CloneOptions) (*RepoInfo, error) {
	rawURL := strings.TrimSpace(opts.URL)
	target := strings.TrimSpace(opts.TargetDir)
	if rawURL == "" {
		return nil, errors.New("远程仓库地址 (URL) 不能为空")
	}
	if target == "" {
		return nil, errors.New("本地存放目标路径不能为空")
	}

	user := strings.TrimSpace(opts.Username)
	pass := opts.Password
	cloneURL := rawURL
	var explicitAuth *GitAuth
	if user != "" || pass != "" {
		explicitAuth = &GitAuth{
			Username: user,
			Password: pass,
		}
		if user != "" {
			cloneURL = stripEmbeddedUserFromURL(rawURL)
		}
	}

	args := []string{"clone"}
	if strings.TrimSpace(opts.Branch) != "" {
		args = append(args, "--branch", strings.TrimSpace(opts.Branch))
	}
	if opts.Depth > 0 {
		args = append(args, fmt.Sprintf("--depth=%d", opts.Depth))
	}
	if opts.RecurseSubmodules {
		args = append(args, "--recurse-submodules")
	}
	args = append(args, cloneURL, target)

	if _, err := s.runner.RunNetworkWithAuth("", explicitAuth, args...); err != nil {
		return nil, err
	}

	repoInfo, err := s.AddLocalRepository(target, opts.Group)
	if err != nil {
		return nil, err
	}
	// 克隆成功后自动为该仓库的 origin 保存账号密码凭证，后续拉取与推送直接生效
	if explicitAuth != nil && s.creds != nil {
		_ = s.creds.Set(repoInfo.Path, "origin", cloneURL, user, pass)
	}
	return repoInfo, nil
}

// InitRepository 在指定路径新建初始化 Git 仓库（支持预设默认分支、.gitignore 模板、README 与首笔提交）
func (s *GitService) InitRepository(opts InitOptions) (*RepoInfo, error) {
	target := strings.TrimSpace(opts.Path)
	if target == "" {
		return nil, errors.New("初始化目录路径不能为空")
	}
	if err := os.MkdirAll(target, 0755); err != nil {
		return nil, fmt.Errorf("创建目标目录失败: %w", err)
	}

	branch := strings.TrimSpace(opts.DefaultBranch)
	if branch == "" {
		branch = "main"
	}

	if _, err := s.runner.Run(target, "init", "-b", branch); err != nil {
		if _, err2 := s.runner.Run(target, "init"); err2 != nil {
			return nil, err2
		}
		_, _ = s.runner.RunSilent(target, "symbolic-ref", "HEAD", "refs/heads/"+branch)
	}

	if tpl := buildGitignorePreset(opts.GitignoreTemplate); tpl != "" {
		giPath := filepath.Join(target, ".gitignore")
		if _, statErr := os.Stat(giPath); os.IsNotExist(statErr) {
			_ = os.WriteFile(giPath, []byte(tpl), 0644)
		}
	}

	if opts.CreateReadme {
		rmPath := filepath.Join(target, "README.md")
		if _, statErr := os.Stat(rmPath); os.IsNotExist(statErr) {
			content := fmt.Sprintf("# %s\n\nInitialized with GitPulse.\n", filepath.Base(target))
			_ = os.WriteFile(rmPath, []byte(content), 0644)
		}
	}

	if opts.InitialCommit && (opts.CreateReadme || opts.GitignoreTemplate != "") {
		_, _ = s.runner.Run(target, "add", "-A")
		_, _ = s.runner.Run(target, "commit", "-m", "chore: initial commit")
	}

	return s.AddLocalRepository(target, opts.Group)
}

func buildGitignorePreset(kind string) string {
	common := "# OS & Editor\n.DS_Store\nThumbs.db\n.idea/\n.vscode/\n*.swp\n*.log\n"
	switch strings.ToLower(strings.TrimSpace(kind)) {
	case "go":
		return common + "\n# Go\nbin/\ndist/\n*.exe\n*.test\n*.out\nvendor/\n"
	case "node":
		return common + "\n# Node / Frontend\nnode_modules/\ndist/\n.env\n.env.local\nnpm-debug.log*\n"
	case "python":
		return common + "\n# Python\n__pycache__/\n*.py[cod]\n.venv/\nvenv/\ndist/\n*.egg-info/\n"
	case "rust":
		return common + "\n# Rust\ntarget/\nCargo.lock\n"
	case "java":
		return common + "\n# Java / Maven / Gradle\ntarget/\nbuild/\n.gradle/\n*.class\n*.jar\n"
	case "general":
		return common
	default:
		return ""
	}
}

// MarkRepositoryOpened 更新仓库最后访问时间，便于最近使用排序
func (s *GitService) MarkRepositoryOpened(repoID string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	for i := range s.repos {
		if s.repos[i].ID == repoID {
			s.repos[i].LastOpenedAt = time.Now().Format(time.RFC3339)
			return s.saveStoreLocked()
		}
	}
	return nil
}

// UpdateRepositoryMeta 修改仓库别名、分组或星标置顶状态
func (s *GitService) UpdateRepositoryMeta(repoID string, name string, group string, starred bool) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	for i := range s.repos {
		if s.repos[i].ID == repoID {
			if strings.TrimSpace(name) != "" {
				s.repos[i].Name = strings.TrimSpace(name)
			}
			if strings.TrimSpace(group) != "" {
				s.repos[i].Group = strings.TrimSpace(group)
			}
			s.repos[i].Starred = starred
			return s.saveStoreLocked()
		}
	}
	return errors.New("未找到指定的仓库记录")
}

// RemoveRepository 从工作台移除仓库（不会删除本地硬盘上的代码文件）
func (s *GitService) RemoveRepository(repoID string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	filtered := make([]storedRepo, 0, len(s.repos))
	for _, r := range s.repos {
		if r.ID != repoID {
			filtered = append(filtered, r)
		}
	}
	s.repos = filtered
	return s.saveStoreLocked()
}

// FetchAllRepositories 一键并发抓取工作台内所有仓库的远程更新
func (s *GitService) FetchAllRepositories() (string, error) {
	s.mu.RLock()
	snapshot := make([]storedRepo, len(s.repos))
	copy(snapshot, s.repos)
	s.mu.RUnlock()

	if len(snapshot) == 0 {
		return "暂无已添加的仓库", nil
	}

	var wg sync.WaitGroup
	sem := make(chan struct{}, 4)
	var mu sync.Mutex
	okCnt, failCnt := 0, 0

	for _, sr := range snapshot {
		wg.Add(1)
		go func(repo storedRepo) {
			defer wg.Done()
			sem <- struct{}{}
			defer func() { <-sem }()
			if _, err := os.Stat(repo.Path); err != nil {
				return
			}
			_, err := s.Fetch(repo.Path, "--all", true)
			mu.Lock()
			if err == nil {
				okCnt++
			} else {
				failCnt++
			}
			mu.Unlock()
		}(sr)
	}
	wg.Wait()
	return fmt.Sprintf("批量抓取完成：成功 %d 个仓库，跳过/无远程或失败 %d 个", okCnt, failCnt), nil
}

// GetCommandLogs 获取底层 Git 命令执行历史列表
func (s *GitService) GetCommandLogs() []CommandLogEntry {
	return s.runner.GetLogs()
}

// ClearCommandLogs 清空命令执行审计日志
func (s *GitService) ClearCommandLogs() {
	s.runner.ClearLogs()
}

// CopyToClipboard 复制文本到系统剪贴板
func (s *GitService) CopyToClipboard(text string) bool {
	if s.app == nil {
		return false
	}
	return s.app.Clipboard.SetText(text)
}

// OpenURLInBrowser 在系统默认浏览器中打开指定网页地址（用于创建拉取请求等场景）
func (s *GitService) OpenURLInBrowser(targetURL string) error {
	u := strings.TrimSpace(targetURL)
	if u == "" {
		return errors.New("目标网页链接不能为空")
	}
	if !strings.HasPrefix(u, "http://") && !strings.HasPrefix(u, "https://") {
		return errors.New("仅支持打开 HTTP 或 HTTPS 协议的网页地址")
	}
	if s.app != nil && s.app.Browser != nil {
		return s.app.Browser.OpenURL(u)
	}
	var cmd *exec.Cmd
	switch runtime.GOOS {
	case "windows":
		cmd = exec.Command("rundll32", "url.dll,FileProtocolHandler", u)
	case "darwin":
		cmd = exec.Command("open", u)
	default:
		cmd = exec.Command("xdg-open", u)
	}
	return cmd.Start()
}

// OpenInFileManager 在系统文件资源管理器 (Explorer / Finder / 文件管理器) 中打开目录或定位文件（若文件已被删除则自动打开其所在父目录）
func (s *GitService) OpenInFileManager(targetPath string) error {
	clean := filepath.Clean(strings.TrimSpace(targetPath))
	info, err := os.Stat(clean)
	if err != nil {
		parent := filepath.Dir(clean)
		if pInfo, pErr := os.Stat(parent); pErr == nil && pInfo.IsDir() {
			clean = parent
			info = pInfo
		} else {
			return err
		}
	}

	var cmd *exec.Cmd
	switch runtime.GOOS {
	case "windows":
		if info.IsDir() {
			cmd = exec.Command("explorer", clean)
		} else {
			cmd = exec.Command("explorer", "/select,", clean)
		}
	case "darwin":
		if info.IsDir() {
			cmd = exec.Command("open", clean)
		} else {
			cmd = exec.Command("open", "-R", clean)
		}
	default:
		dir := clean
		if !info.IsDir() {
			dir = filepath.Dir(clean)
		}
		cmd = exec.Command("xdg-open", dir)
	}
	return cmd.Start()
}

// OpenInTerminal 在仓库目录下直接拉起系统终端
func (s *GitService) OpenInTerminal(repoPath string) error {
	if err := validateRepoPath(repoPath); err != nil {
		return err
	}

	var cmd *exec.Cmd
	switch runtime.GOOS {
	case "windows":
		if _, err := exec.LookPath("wt.exe"); err == nil {
			cmd = exec.Command("wt.exe", "-d", repoPath)
		} else {
			cmd = exec.Command("cmd", "/c", "start", "", "/d", repoPath, "powershell", "-NoExit")
		}
	case "darwin":
		cmd = exec.Command("open", "-a", "Terminal", repoPath)
	default:
		terminals := []struct {
			bin  string
			args []string
		}{
			{"x-terminal-emulator", []string{"--working-directory=" + repoPath}},
			{"gnome-terminal", []string{"--working-directory=" + repoPath}},
			{"konsole", []string{"--workdir", repoPath}},
			{"xfce4-terminal", []string{"--working-directory=" + repoPath}},
			{"xterm", []string{"-e", fmt.Sprintf("cd %q && exec $SHELL", repoPath)}},
		}
		for _, t := range terminals {
			if _, err := exec.LookPath(t.bin); err == nil {
				cmd = exec.Command(t.bin, t.args...)
				break
			}
		}
		if cmd == nil {
			return errors.New("未找到可用的系统终端程序")
		}
	}
	return cmd.Start()
}
