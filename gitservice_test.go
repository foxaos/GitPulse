package main

import (
	"net/http"
	"net/http/cgi"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"testing"

	"hash/fnv"
	"reflect"
)

func TestGitServiceEndToEnd(t *testing.T) {
	tmpHome := t.TempDir()
	t.Setenv("HOME", tmpHome)
	t.Setenv("USERPROFILE", tmpHome)

	svc := NewGitService()
	ver, err := svc.GetGitVersion()
	if err != nil || ver == "" {
		t.Fatalf("GetGitVersion failed: %v", err)
	}

	// 1. 测试初始化新仓库 (InitRepository)
	repoDir := filepath.Join(t.TempDir(), "demo-repo")
	info, err := svc.InitRepository(InitOptions{
		Path:              repoDir,
		DefaultBranch:     "main",
		GitignoreTemplate: "go",
		CreateReadme:      true,
		InitialCommit:     false,
		Group:             "自测分组",
	})
	if err != nil {
		t.Fatalf("InitRepository failed: %v", err)
	}
	if info.Name != "demo-repo" {
		t.Fatalf("unexpected repo name: %s", info.Name)
	}

	if err := svc.SetGitConfig(repoDir, "local", "user.name", "GitPulse Bot"); err != nil {
		t.Fatalf("SetGitConfig user.name failed: %v", err)
	}
	if err := svc.SetGitConfig(repoDir, "local", "user.email", "bot.gitpulse.local"); err != nil {
		t.Fatalf("SetGitConfig user.email failed: %v", err)
	}

	// 2. 测试状态读取、未提交角标统计、暂存与提交
	st, err := svc.GetRepoStatus(repoDir)
	if err != nil {
		t.Fatalf("GetRepoStatus failed: %v", err)
	}
	if len(st.Untracked) < 2 {
		t.Fatalf("expected untracked README.md & .gitignore, got %d", len(st.Untracked))
	}

	uDiff, err := svc.GetFileDiff(repoDir, "README.md", "untracked", false)
	if err != nil || !uDiff.IsNew || len(uDiff.Hunks) == 0 {
		t.Fatalf("GetFileDiff untracked failed: err=%v diff=%+v", err, uDiff)
	}

	if err := svc.StageAll(repoDir); err != nil {
		t.Fatalf("StageAll failed: %v", err)
	}
	// 验证提交暂存前必须填写备注内容（空备注必须拦截报错）
	if _, err := svc.Commit(repoDir, CommitOptions{Message: "   "}); err == nil {
		t.Fatalf("expected Commit with empty remark message to fail")
	}
	if _, err := svc.Commit(repoDir, CommitOptions{Message: "feat: initial repository files"}); err != nil {
		t.Fatalf("Commit failed: %v", err)
	}

	// 测试 StageTracked (git add -u) 与分支 UncommittedCount 角标
	_ = os.WriteFile(filepath.Join(repoDir, "README.md"), []byte("# Updated\n"), 0644)
	_ = os.WriteFile(filepath.Join(repoDir, "untracked_note.txt"), []byte("draft\n"), 0644)

	branchesDirty, err := svc.ListBranches(repoDir)
	if err != nil || len(branchesDirty) == 0 {
		t.Fatalf("ListBranches failed: %v", err)
	}
	if branchesDirty[0].UncommittedCount != 2 {
		t.Fatalf("expected UncommittedCount=2 on main, got %d", branchesDirty[0].UncommittedCount)
	}

	if err := svc.StageTracked(repoDir); err != nil {
		t.Fatalf("StageTracked failed: %v", err)
	}
	stAfterTracked, err := svc.GetRepoStatus(repoDir)
	if err != nil {
		t.Fatal(err)
	}
	if len(stAfterTracked.Staged) != 1 || len(stAfterTracked.Untracked) != 1 {
		t.Fatalf("StageTracked should stage 1 modified file and leave 1 untracked, got staged=%d untracked=%d",
			len(stAfterTracked.Staged), len(stAfterTracked.Untracked))
	}
	_ = svc.UnstageAll(repoDir)
	_ = svc.DiscardFiles(repoDir, []string{"README.md"}, []string{"untracked_note.txt"})

	// 3. 测试 Windows CRLF 文件的代码块 Hunk 暂存、取消暂存与丢弃
	codeFile := filepath.Join(repoDir, "app.go")
	if err := os.WriteFile(codeFile, []byte("package main\r\n\r\nfunc A() int {\r\n\treturn 1\r\n}\r\n"), 0644); err != nil {
		t.Fatal(err)
	}
	if err := svc.StageFiles(repoDir, []string{"app.go"}); err != nil {
		t.Fatal(err)
	}
	if _, err := svc.Commit(repoDir, CommitOptions{Message: "feat: add app.go"}); err != nil {
		t.Fatal(err)
	}

	if err := os.WriteFile(codeFile, []byte("package main\r\n\r\nfunc A() int {\r\n\treturn 42\r\n}\r\n"), 0644); err != nil {
		t.Fatal(err)
	}
	fDiff, err := svc.GetFileDiff(repoDir, "app.go", "unstaged", false)
	if err != nil || len(fDiff.Hunks) != 1 {
		t.Fatalf("expected 1 hunk on modified app.go, err=%v hunks=%d", err, len(fDiff.Hunks))
	}
	if err := svc.ApplyHunkPatch(repoDir, fDiff.Hunks[0].RawPatch, "stage"); err != nil {
		t.Fatalf("ApplyHunkPatch stage on CRLF failed: %v", err)
	}
	stagedDiff, err := svc.GetFileDiff(repoDir, "app.go", "staged", false)
	if err != nil || len(stagedDiff.Hunks) != 1 {
		t.Fatalf("expected 1 staged hunk, err=%v", err)
	}
	if err := svc.ApplyHunkPatch(repoDir, stagedDiff.Hunks[0].RawPatch, "unstage"); err != nil {
		t.Fatalf("ApplyHunkPatch unstage failed: %v", err)
	}
	if err := svc.ApplyHunkPatch(repoDir, fDiff.Hunks[0].RawPatch, "discard"); err != nil {
		t.Fatalf("ApplyHunkPatch discard failed: %v", err)
	}
	_ = svc.DiscardFiles(repoDir, []string{"app.go"}, nil)

	// 4. 测试分支创建、与当前对比 (CompareBranchWithCurrent)、合并与拓扑提交图谱
	if err := svc.CreateBranch(repoDir, "feature/login", "HEAD", true); err != nil {
		t.Fatalf("CreateBranch failed: %v", err)
	}
	if err := os.WriteFile(filepath.Join(repoDir, "login.go"), []byte("package main\nfunc Login() {}\n"), 0644); err != nil {
		t.Fatal(err)
	}
	_ = svc.StageFiles(repoDir, []string{"login.go"})
	if _, err := svc.Commit(repoDir, CommitOptions{Message: "feat: implement login"}); err != nil {
		t.Fatal(err)
	}

	if err := svc.SwitchBranch(repoDir, "main", false); err != nil {
		t.Fatalf("SwitchBranch failed: %v", err)
	}

	// 测试分支右键菜单：与当前对比
	cmpRes, err := svc.CompareBranchWithCurrent(repoDir, "feature/login")
	if err != nil {
		t.Fatalf("CompareBranchWithCurrent failed: %v", err)
	}
	if cmpRes.AheadCount != 1 || len(cmpRes.Files) != 1 || cmpRes.Files[0].Path != "login.go" {
		t.Fatalf("unexpected CompareBranchWithCurrent result: %+v", cmpRes)
	}
	cmpFileDiff, err := svc.GetBranchCompareFileDiff(repoDir, "feature/login", "login.go")
	if err != nil || len(cmpFileDiff.Hunks) == 0 {
		t.Fatalf("GetBranchCompareFileDiff failed: err=%v diff=%+v", err, cmpFileDiff)
	}

	// 测试创建拉取请求链接推导
	if err := svc.AddRemote(repoDir, "github", "https://github.com/acme/demo-repo.git"); err != nil {
		t.Fatalf("AddRemote failed: %v", err)
	}
	prInfo, err := svc.GetPullRequestInfo(repoDir, "feature/login", "main")
	if err != nil || prInfo.Provider != "GitHub" || !strings.Contains(prInfo.CreateURL, "compare/main...feature%2Flogin") {
		t.Fatalf("GetPullRequestInfo unexpected: err=%v info=%+v", err, prInfo)
	}
	_ = svc.RemoveRemote(repoDir, "github")

	if _, err := svc.MergeBranch(repoDir, "feature/login", true, false, "Merge feature/login"); err != nil {
		t.Fatalf("MergeBranch --no-ff failed: %v", err)
	}

	graph, err := svc.GetCommitGraph(repoDir, LogQueryOptions{AllRefs: true, MaxCount: 50})
	if err != nil || len(graph) < 3 || !graph[0].IsMerge {
		t.Fatalf("GetCommitGraph failed: err=%v count=%d", err, len(graph))
	}

	// 5. 测试储藏箱、标签、文件树、Blame 与时光机
	_ = os.WriteFile(codeFile, []byte("package main\n// temp\n"), 0644)
	if _, err := svc.SaveStash(repoDir, "wip test", true, false); err != nil {
		t.Fatalf("SaveStash failed: %v", err)
	}
	stashes, err := svc.ListStashes(repoDir)
	if err != nil || len(stashes) != 1 {
		t.Fatalf("ListStashes expected 1, got %d (%v)", len(stashes), err)
	}
	if _, err := svc.PopStash(repoDir, stashes[0].Ref); err != nil {
		t.Fatalf("PopStash failed: %v", err)
	}
	_ = svc.DiscardFiles(repoDir, []string{"app.go"}, nil)

	if _, err := svc.CreateTag(repoDir, "v1.0.0", "HEAD", "Release v1.0.0", false); err != nil {
		t.Fatalf("CreateTag failed: %v", err)
	}
	tags, err := svc.ListTags(repoDir)
	if err != nil || len(tags) != 1 || tags[0].Name != "v1.0.0" {
		t.Fatalf("ListTags failed: %v %+v", err, tags)
	}
}

func TestBatchScanProgressEvents(t *testing.T) {
	tmpHome := t.TempDir()
	t.Setenv("HOME", tmpHome)
	t.Setenv("USERPROFILE", tmpHome)

	svc := NewGitService()

	var mu sync.Mutex
	events := make([]ScanProgressEvent, 0)
	svc.testEventHook = func(eventName string, data any) {
		if eventName == "git:scan-progress" {
			if ev, ok := data.(ScanProgressEvent); ok {
				mu.Lock()
				events = append(events, ev)
				mu.Unlock()
			}
		}
	}

	workspace := filepath.Join(t.TempDir(), "big-workspace")
	const repoCount = 8
	for i := 0; i < repoCount; i++ {
		subDir := filepath.Join(workspace, "team", "service-"+string(rune('a'+i)))
		if err := os.MkdirAll(subDir, 0755); err != nil {
			t.Fatal(err)
		}
		cmd := exec.Command("git", "init", "-b", "main")
		cmd.Dir = subDir
		if out, err := cmd.CombinedOutput(); err != nil {
			t.Fatalf("git init failed: %v %s", err, string(out))
		}
	}

	added, err := svc.ScanDirectoryForRepos(workspace, "团队服务")
	if err != nil {
		t.Fatalf("ScanDirectoryForRepos failed: %v", err)
	}
	if len(added) != repoCount {
		t.Fatalf("expected %d imported repos, got %d", repoCount, len(added))
	}

	mu.Lock()
	defer mu.Unlock()
	if len(events) < repoCount+2 {
		t.Fatalf("expected live progress events stream, got only %d events", len(events))
	}
	sawDiscovering := false
	sawImporting := false
	sawDone := false
	for _, ev := range events {
		switch ev.Phase {
		case "discovering":
			sawDiscovering = true
		case "importing":
			sawImporting = true
		case "done":
			sawDone = true
		}
	}
	if !sawDiscovering || !sawImporting || !sawDone {
		t.Fatalf("missing expected phases: discovering=%v importing=%v done=%v", sawDiscovering, sawImporting, sawDone)
	}
}

func TestPrivateRemoteAuthPushPullClone(t *testing.T) {
	tmpHome := t.TempDir()
	t.Setenv("HOME", tmpHome)
	t.Setenv("USERPROFILE", tmpHome)

	execPathOut, err := exec.Command("git", "--exec-path").Output()
	if err != nil {
		t.Skip("git --exec-path unavailable")
	}
	httpBackendBin := filepath.Join(strings.TrimSpace(string(execPathOut)), "git-http-backend")
	if _, statErr := os.Stat(httpBackendBin); statErr != nil {
		t.Skip("git-http-backend binary not present")
	}

	gitRoot := t.TempDir()
	bareRepo := filepath.Join(gitRoot, "private-repo.git")
	if out, err := exec.Command("git", "init", "--bare", "--initial-branch=main", bareRepo).CombinedOutput(); err != nil {
		t.Fatalf("init bare failed: %v %s", err, string(out))
	}
	if out, err := exec.Command("git", "-C", bareRepo, "config", "http.receivepack", "true").CombinedOutput(); err != nil {
		t.Fatalf("enable receivepack failed: %v %s", err, string(out))
	}

	const expectedUser = "gitpulse-admin"
	const expectedPass = "S3cr3t!Pass:Token#2026"

	cgiHandler := &cgi.Handler{
		Path: httpBackendBin,
		Env: []string{
			"GIT_PROJECT_ROOT=" + gitRoot,
			"GIT_HTTP_EXPORT_ALL=1",
		},
	}

	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		u, p, ok := r.BasicAuth()
		if !ok || u != expectedUser || p != expectedPass {
			w.Header().Set("WWW-Authenticate", `Basic realm="Private Git Server"`)
			http.Error(w, "Unauthorized", http.StatusUnauthorized)
			return
		}
		reqCopy := r.Clone(r.Context())
		cgiHandler.Env = []string{
			"GIT_PROJECT_ROOT=" + gitRoot,
			"GIT_HTTP_EXPORT_ALL=1",
			"REMOTE_USER=" + u,
		}
		cgiHandler.ServeHTTP(w, reqCopy)
	}))
	defer server.Close()

	remoteURL := server.URL + "/private-repo.git"
	svc := NewGitService()

	localA := filepath.Join(t.TempDir(), "local-a")
	_, err = svc.InitRepository(InitOptions{
		Path:          localA,
		DefaultBranch: "main",
		CreateReadme:  true,
		InitialCommit: false,
	})
	if err != nil {
		t.Fatal(err)
	}
	_ = svc.SetGitConfig(localA, "local", "user.name", "Alice")
	_ = svc.SetGitConfig(localA, "local", "user.email", "alice.example.local")
	_ = svc.StageAll(localA)
	_, err = svc.Commit(localA, CommitOptions{Message: "feat: private initial commit"})
	if err != nil {
		t.Fatal(err)
	}

	if err := svc.AddRemote(localA, "origin", remoteURL); err != nil {
		t.Fatal(err)
	}
	if _, err := svc.PushBranchTo(localA, "main", "origin", "main", true, false); err == nil {
		t.Fatalf("expected push without credentials to fail against 401 server")
	}

	if err := svc.SaveRemoteAuth(localA, "origin", expectedUser, expectedPass); err != nil {
		t.Fatalf("SaveRemoteAuth failed: %v", err)
	}
	remotes, err := svc.ListRemotes(localA)
	if err != nil || len(remotes) != 1 || remotes[0].Username != expectedUser || !remotes[0].HasPassword {
		t.Fatalf("ListRemotes auth metadata mismatch: %+v", remotes)
	}

	testMsg, err := svc.TestRemoteAuth(localA, "origin", "", "")
	if err != nil || !strings.Contains(testMsg, "成功") {
		t.Fatalf("TestRemoteAuth failed: err=%v msg=%s", err, testMsg)
	}

	if _, err := svc.PushBranchTo(localA, "main", "origin", "main", true, false); err != nil {
		t.Fatalf("PushBranchTo with saved credentials failed: %v", err)
	}

	for _, entry := range svc.GetCommandLogs() {
		if strings.Contains(entry.Command, expectedPass) || strings.Contains(entry.Output, expectedPass) {
			t.Fatalf("SECURITY LEAK: password exposed in command log: %+v", entry)
		}
	}

	localB := filepath.Join(t.TempDir(), "local-b")
	clonedInfo, err := svc.CloneRepository(CloneOptions{
		URL:       remoteURL,
		TargetDir: localB,
		Username:  expectedUser,
		Password:  expectedPass,
	})
	if err != nil || clonedInfo == nil {
		t.Fatalf("CloneRepository private repo failed: %v", err)
	}
	_ = svc.SetGitConfig(localB, "local", "user.name", "Bob")
	_ = svc.SetGitConfig(localB, "local", "user.email", "bob.example.local")
	_ = os.WriteFile(filepath.Join(localB, "collab.txt"), []byte("from bob\n"), 0644)
	_ = svc.StageAll(localB)
	if _, err := svc.Commit(localB, CommitOptions{Message: "feat: bob update"}); err != nil {
		t.Fatal(err)
	}
	if _, err := svc.Push(localB, PushOptions{}); err != nil {
		t.Fatalf("Push from cloned private repo failed: %v", err)
	}

	if _, err := svc.FetchBranch(localA, "main"); err != nil {
		t.Fatalf("FetchBranch failed: %v", err)
	}
	if _, err := svc.PullTrackedBranch(localA, "main", false); err != nil {
		t.Fatalf("PullTrackedBranch failed: %v", err)
	}
	pulledBytes, err := os.ReadFile(filepath.Join(localA, "collab.txt"))
	if err != nil || strings.TrimSpace(string(pulledBytes)) != "from bob" {
		t.Fatalf("expected collab.txt after PullTrackedBranch, err=%v content=%q", err, string(pulledBytes))
	}
}

func TestBindingsParityIgnoreScopesAndLargeBatch(t *testing.T) {
	tmpHome := t.TempDir()
	t.Setenv("HOME", tmpHome)
	t.Setenv("USERPROFILE", tmpHome)

	svc := NewGitService()

	// 1. 校验 frontend/bindings/gitpulse/gitservice.js 中全部 104 个绑定 ID 与 Go 反射方法表 + FNV-1a 哈希 100% 匹配
	ptrType := reflect.TypeOf(svc)
	namedType := ptrType.Elem()
	pkgPath := namedType.PkgPath()
	if pkgPath != "main" {
		pkgPath = "main" // go build 主程序运行时 package main 的 PkgPath 恒为 "main"
	}
	typeName := namedType.Name()
	runtimeByID := make(map[uint32]string)
	for i := 0; i < ptrType.NumMethod(); i++ {
		mName := ptrType.Method(i).Name
		fqn := pkgPath + "." + typeName + "." + mName
		h := fnv.New32a()
		_, _ = h.Write([]byte(fqn))
		runtimeByID[h.Sum32()] = mName
	}

	jsBytes, err := os.ReadFile(filepath.Join("frontend", "bindings", "gitpulse", "gitservice.js"))
	if err != nil {
		t.Fatalf("failed to read generated gitservice.js: %v", err)
	}
	reFunc := regexp.MustCompile(`export function (\w+)\([^)]*\)\s*\{\s*return \$Call\.ByID\((\d+)`)
	matches := reFunc.FindAllStringSubmatch(string(jsBytes), -1)
	if len(matches) < 100 {
		t.Fatalf("expected >= 100 bound methods in gitservice.js, got %d", len(matches))
	}
	foundScopedIgnore := false
	for _, m := range matches {
		fnName := m[1]
		idVal, parseErr := strconv.ParseUint(m[2], 10, 32)
		if parseErr != nil {
			t.Fatalf("invalid method ID %s for %s: %v", m[2], fnName, parseErr)
		}
		gotName, ok := runtimeByID[uint32(idVal)]
		if !ok {
			t.Fatalf("MISSING WAILS BOUND METHOD: %s (id=%d) is nil in runtime bindings!", fnName, idVal)
		}
		if gotName != fnName {
			t.Fatalf("method ID mismatch: id=%d expected %s, got %s", idVal, fnName, gotName)
		}
		if fnName == "AppendIgnoreRuleScoped" && uint32(idVal) == 2961250513 {
			foundScopedIgnore = true
		}
	}
	if !foundScopedIgnore {
		t.Fatalf("AppendIgnoreRuleScoped (2961250513) not verified in gitservice.js")
	}

	// 2. 验证目录检测、三级作用域忽略规则（repo / exclude / global）及批量文件操作
	repoDir := filepath.Join(t.TempDir(), "mygame")
	if _, err := svc.InitRepository(InitOptions{
		Path:          repoDir,
		DefaultBranch: "main",
		CreateReadme:  true,
		InitialCommit: true,
	}); err != nil {
		t.Fatalf("InitRepository failed: %v", err)
	}

	// 复现 city-of-ascent/node_modules/.bin/browserslist.CMD 场景
	nmBin := filepath.Join(repoDir, "city-of-ascent", "node_modules", ".bin")
	srcDir := filepath.Join(repoDir, "city-of-ascent", "src")
	if err := os.MkdirAll(nmBin, 0755); err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(srcDir, 0755); err != nil {
		t.Fatal(err)
	}
	_ = os.WriteFile(filepath.Join(nmBin, "browserslist.CMD"), []byte("@ECHO OFF\r\n"), 0644)
	_ = os.WriteFile(filepath.Join(srcDir, "main.ts"), []byte("export const x = 1;\n"), 0644)
	_ = os.WriteFile(filepath.Join(repoDir, "local_cache.tmp"), []byte("cache"), 0644)
	_ = os.WriteFile(filepath.Join(repoDir, "editor_backup.bak"), []byte("bak"), 0644)

	// 创建嵌套 Git 子仓库验证 IsDir 识别与目录 Diff 摘要
	nestedRepo := filepath.Join(repoDir, "nested-subrepo")
	_ = os.MkdirAll(nestedRepo, 0755)
	_ = exec.Command("git", "-C", nestedRepo, "init", "-b", "main").Run()
	_ = os.WriteFile(filepath.Join(nestedRepo, "hello.txt"), []byte("sub\n"), 0644)
	_ = exec.Command("git", "-C", nestedRepo, "add", ".").Run()
	_ = exec.Command("git", "-C", nestedRepo, "-c", "user.name=Bot", "-c", "user.email=b@e.c", "commit", "-m", "init sub").Run()

	stBefore, err := svc.GetRepoStatus(repoDir)
	if err != nil {
		t.Fatalf("GetRepoStatus failed: %v", err)
	}
	foundNestedDir := false
	foundNodeModulesFile := false
	for _, u := range stBefore.Untracked {
		if u.Path == "nested-subrepo" && u.IsDir {
			foundNestedDir = true
		}
		if strings.HasPrefix(u.Path, "city-of-ascent/node_modules/") {
			foundNodeModulesFile = true
		}
	}
	if !foundNestedDir {
		t.Fatalf("expected nested-subrepo to be detected with IsDir=true, untracked=%+v", stBefore.Untracked)
	}
	if !foundNodeModulesFile {
		t.Fatalf("expected node_modules file before ignore")
	}

	dirDiff, err := svc.GetFileDiff(repoDir, "nested-subrepo", "untracked", false)
	if err != nil || !dirDiff.IsDirectory || !strings.Contains(dirDiff.DirectorySummary, "nested-subrepo") {
		t.Fatalf("GetFileDiff on directory failed: err=%v diff=%+v", err, dirDiff)
	}

	// 测试 repo (.gitignore) 忽略目录
	if err := svc.AppendIgnoreRuleScoped(repoDir, "city-of-ascent/node_modules/", "repo"); err != nil {
		t.Fatalf("AppendIgnoreRuleScoped(repo) failed: %v", err)
	}
	// 测试 exclude (.git/info/exclude) 忽略
	if err := svc.AppendIgnoreRuleScoped(repoDir, "*.tmp", "exclude"); err != nil {
		t.Fatalf("AppendIgnoreRuleScoped(exclude) failed: %v", err)
	}
	// 测试 global (全局忽略列表)
	if err := svc.AppendIgnoreRuleScoped(repoDir, "*.bak", "global"); err != nil {
		t.Fatalf("AppendIgnoreRuleScoped(global) failed: %v", err)
	}

	stAfterIgnore, err := svc.GetRepoStatus(repoDir)
	if err != nil {
		t.Fatal(err)
	}
	for _, u := range stAfterIgnore.Untracked {
		if strings.Contains(u.Path, "node_modules") || strings.HasSuffix(u.Path, ".tmp") || strings.HasSuffix(u.Path, ".bak") {
			t.Fatalf("expected %s to be ignored, but still present in untracked", u.Path)
		}
	}

	// 3. 测试超过单批上限（210 个文件）的分批 StageFiles / UnstageFiles / StopTrackingPaths / RemovePaths
	var batchRelPaths []string
	batchDir := filepath.Join(repoDir, "bulk")
	_ = os.MkdirAll(batchDir, 0755)
	for i := 0; i < 210; i++ {
		name := "file_" + strconv.Itoa(i) + ".txt"
		_ = os.WriteFile(filepath.Join(batchDir, name), []byte("data\n"), 0644)
		batchRelPaths = append(batchRelPaths, "bulk/"+name)
	}
	if err := svc.StageFiles(repoDir, batchRelPaths); err != nil {
		t.Fatalf("chunked StageFiles(210) failed: %v", err)
	}
	if err := svc.UnstageFiles(repoDir, batchRelPaths); err != nil {
		t.Fatalf("chunked UnstageFiles(210) failed: %v", err)
	}
	if err := svc.StageFiles(repoDir, batchRelPaths[:5]); err != nil {
		t.Fatal(err)
	}
	if err := svc.StopTrackingPaths(repoDir, batchRelPaths[:5]); err != nil {
		t.Fatalf("StopTrackingPaths failed: %v", err)
	}
	if err := svc.RemovePaths(repoDir, batchRelPaths); err != nil {
		t.Fatalf("chunked RemovePaths(210) failed: %v", err)
	}
	if _, statErr := os.Stat(filepath.Join(batchDir, "file_0.txt")); !os.IsNotExist(statErr) {
		t.Fatalf("expected bulk/file_0.txt to be removed from disk")
	}
}

func TestPullPushUntrackedUnrelatedAndNonFastForward(t *testing.T) {
	tmpHome := t.TempDir()
	t.Setenv("HOME", tmpHome)
	t.Setenv("USERPROFILE", tmpHome)

	svc := NewGitService()

	// 构造模拟 Gitee 远程仓库（远端自带初始提交 GiteeInit.md，与本地独立 git init 属于异源根历史）
	createSeededBare := func(branch string) string {
		bare := filepath.Join(t.TempDir(), "remote.git")
		seed := filepath.Join(t.TempDir(), "seed")
		if out, err := exec.Command("git", "init", "--bare", "--initial-branch="+branch, bare).CombinedOutput(); err != nil {
			t.Fatalf("init bare failed: %v %s", err, string(out))
		}
		if out, err := exec.Command("git", "init", "-b", branch, seed).CombinedOutput(); err != nil {
			t.Fatalf("init seed failed: %v %s", err, string(out))
		}
		_ = os.WriteFile(filepath.Join(seed, "GiteeInit.md"), []byte("# Remote Init\n"), 0644)
		_ = exec.Command("git", "-C", seed, "add", ".").Run()
		_ = exec.Command("git", "-C", seed, "-c", "user.name=Gitee", "-c", "user.email=g@e.c", "commit", "-m", "remote root commit").Run()
		_ = exec.Command("git", "-C", seed, "remote", "add", "origin", bare).Run()
		if out, err := exec.Command("git", "-C", seed, "push", "-u", "origin", branch).CombinedOutput(); err != nil {
			t.Fatalf("seed push failed: %v %s", err, string(out))
		}
		return bare
	}

	initIndependentLocal := func(branch string, remoteName string, remoteURL string) string {
		dir := filepath.Join(t.TempDir(), "local-"+branch)
		if _, err := svc.InitRepository(InitOptions{
			Path:          dir,
			DefaultBranch: branch,
			CreateReadme:  false,
			InitialCommit: false,
		}); err != nil {
			t.Fatal(err)
		}
		_ = svc.SetGitConfig(dir, "local", "user.name", "Dev")
		_ = svc.SetGitConfig(dir, "local", "user.email", "dev@local.test")
		_ = os.WriteFile(filepath.Join(dir, "app.go"), []byte("package main\n"), 0644)
		_ = svc.StageAll(dir)
		if _, err := svc.Commit(dir, CommitOptions{Message: "feat: local root"}); err != nil {
			t.Fatal(err)
		}
		if err := svc.AddRemote(dir, remoteName, remoteURL); err != nil {
			t.Fatal(err)
		}
		return dir
	}

	// 场景 1：复现先 Push 报 non-fast-forward，再 Pull（无 tracking + 异源历史）后重新 Push 全流程
	bare1 := createSeededBare("master")
	local1 := initIndependentLocal("master", "origin", bare1)

	_, pushErr := svc.Push(local1, PushOptions{})
	if pushErr == nil || !strings.Contains(pushErr.Error(), "[NON_FAST_FORWARD::master::origin::master]") {
		t.Fatalf("expected structured NON_FAST_FORWARD error on divergent push, got: %v", pushErr)
	}
	stAfterReject, err := svc.GetRepoStatus(local1)
	if err != nil || stAfterReject.Upstream != "origin/master" {
		t.Fatalf("expected upstream origin/master auto-bound after rejected push, got: %+v", stAfterReject)
	}
	if _, err := svc.Pull(local1, PullOptions{Rebase: false, Autostash: true}); err != nil {
		t.Fatalf("Pull after non-fast-forward failed: %v", err)
	}
	if _, err := os.Stat(filepath.Join(local1, "GiteeInit.md")); err != nil {
		t.Fatalf("expected GiteeInit.md merged into local1: %v", err)
	}
	if _, err := svc.Push(local1, PushOptions{}); err != nil {
		t.Fatalf("Push after Pull merge failed: %v", err)
	}

	// 场景 2：从未 Fetch/Push 过的未绑定上游分支直接点击 Pull（且工作区含未提交修改 Autostash）
	bare2 := createSeededBare("master")
	local2 := initIndependentLocal("master", "origin", bare2)
	_ = os.WriteFile(filepath.Join(local2, "app.go"), []byte("package main\n// dirty edit\n"), 0644)

	if _, err := svc.Pull(local2, PullOptions{Rebase: false, Autostash: true}); err != nil {
		t.Fatalf("First-click Pull on untracked branch with dirty worktree failed: %v", err)
	}
	appBytes, _ := os.ReadFile(filepath.Join(local2, "app.go"))
	if !strings.Contains(string(appBytes), "dirty edit") {
		t.Fatalf("expected autostash to preserve dirty edit, got: %s", string(appBytes))
	}

	// 场景 3：未曾 Fetch 的新关联仓库直接执行 ForceWithLease 强制覆盖远程（不得报 stale info）
	bare3 := createSeededBare("master")
	local3 := initIndependentLocal("master", "origin", bare3)
	if _, err := svc.PushBranchTo(local3, "master", "origin", "master", true, true); err != nil {
		t.Fatalf("ForceWithLease push on unfetched repo failed: %v", err)
	}

	// 场景 4：自定义远程源名称 (gitee) + 本地 main 与远程唯一主干 master 跨名自动关联拉取与推送
	bare4 := createSeededBare("master")
	local4 := initIndependentLocal("main", "gitee", bare4)
	if _, err := svc.Pull(local4, PullOptions{Rebase: false, Autostash: true}); err != nil {
		t.Fatalf("Pull with custom remote 'gitee' and main->master trunk match failed: %v", err)
	}
	if _, err := svc.Push(local4, PushOptions{}); err != nil {
		t.Fatalf("Push main->gitee/master failed: %v", err)
	}

	// 场景 5：全新空远程仓库（0 分支）点击 Pull 优雅提示，点击 Push 直接上传
	emptyBare := filepath.Join(t.TempDir(), "empty.git")
	_ = exec.Command("git", "init", "--bare", emptyBare).Run()
	local5 := initIndependentLocal("master", "origin", emptyBare)
	msg, err := svc.Pull(local5, PullOptions{Autostash: true})
	if err != nil || !strings.Contains(msg, "为空") {
		t.Fatalf("expected graceful empty-remote message on Pull, got msg=%q err=%v", msg, err)
	}
	if _, err := svc.Push(local5, PushOptions{}); err != nil {
		t.Fatalf("Push to empty remote failed: %v", err)
	}
}

func TestConflictDetectionBlockParsingAndResolution(t *testing.T) {
	tmpHome := t.TempDir()
	t.Setenv("HOME", tmpHome)
	t.Setenv("USERPROFILE", tmpHome)

	svc := NewGitService()

	repoDir := filepath.Join(t.TempDir(), "conflict-demo")
	if _, err := svc.InitRepository(InitOptions{
		Path:          repoDir,
		DefaultBranch: "master",
		CreateReadme:  false,
		InitialCommit: false,
	}); err != nil {
		t.Fatal(err)
	}
	_ = svc.SetGitConfig(repoDir, "local", "user.name", "Tester")
	_ = svc.SetGitConfig(repoDir, "local", "user.email", "tester@gitpulse.local")

	_ = os.WriteFile(filepath.Join(repoDir, ".gitignore"), []byte("# Header\nlineA\n# Mid\nlineB\n# Tail\n"), 0644)
	_ = os.WriteFile(filepath.Join(repoDir, "del_conflict.txt"), []byte("v1\n"), 0644)
	_ = svc.StageAll(repoDir)
	if _, err := svc.Commit(repoDir, CommitOptions{Message: "base commit"}); err != nil {
		t.Fatal(err)
	}

	// 分支 other 修改两处并修改 del_conflict.txt
	if err := svc.CreateBranch(repoDir, "other", "HEAD", true); err != nil {
		t.Fatal(err)
	}
	_ = os.WriteFile(filepath.Join(repoDir, ".gitignore"), []byte("# Header\ntheirs_A\n# Mid\ntheirs_B\n# Tail\n"), 0644)
	_ = os.WriteFile(filepath.Join(repoDir, "del_conflict.txt"), []byte("v2_modified_by_theirs\n"), 0644)
	_ = svc.StageAll(repoDir)
	if _, err := svc.Commit(repoDir, CommitOptions{Message: "other changes"}); err != nil {
		t.Fatal(err)
	}

	// 回到 master 修改两处为不同内容并删除 del_conflict.txt
	if err := svc.SwitchBranch(repoDir, "master", false); err != nil {
		t.Fatal(err)
	}
	_ = os.WriteFile(filepath.Join(repoDir, ".gitignore"), []byte("# Header\nours_A\n# Mid\nours_B\n# Tail\n"), 0644)
	if err := svc.RemovePaths(repoDir, []string{"del_conflict.txt"}); err != nil {
		t.Fatal(err)
	}
	_ = svc.StageAll(repoDir)
	if _, err := svc.Commit(repoDir, CommitOptions{Message: "master changes"}); err != nil {
		t.Fatal(err)
	}

	// 执行合并触发两处文本冲突 + 一处删除/修改冲突
	_, mergeErr := svc.MergeBranch(repoDir, "other", false, false, "")
	if mergeErr == nil {
		t.Fatalf("expected merge conflict error")
	}

	st, err := svc.GetRepoStatus(repoDir)
	if err != nil || len(st.Conflicted) != 2 {
		t.Fatalf("expected 2 conflicted files, got err=%v conflicted=%+v", err, st.Conflicted)
	}

	// 1. 验证 .gitignore 解析出 2 处冲突点
	cDiff, err := svc.GetFileDiff(repoDir, ".gitignore", "conflicted", false)
	if err != nil || !cDiff.IsConflicted || len(cDiff.Conflicts) != 2 {
		t.Fatalf("expected 2 conflict blocks in .gitignore, err=%v diff=%+v", err, cDiff)
	}
	if cDiff.Conflicts[0].OursLines[0] != "ours_A" || cDiff.Conflicts[0].TheirsLines[0] != "theirs_A" {
		t.Fatalf("unexpected block #1 lines: %+v", cDiff.Conflicts[0])
	}

	// 模拟前端先解决第 1 处冲突点（write::），保留第 2 处冲突点
	b2 := cDiff.Conflicts[1]
	partialContent := "# Header\nours_A\ntheirs_A\n# Mid\n<<<<<<< HEAD\n" +
		strings.Join(b2.OursLines, "\n") + "\n=======\n" +
		strings.Join(b2.TheirsLines, "\n") + "\n>>>>>>> other\n# Tail\n"
	if err := svc.ResolveConflict(repoDir, ".gitignore", "write::"+partialContent); err != nil {
		t.Fatalf("ResolveConflict write:: failed: %v", err)
	}
	cDiffAfter1, err := svc.GetFileDiff(repoDir, ".gitignore", "conflicted", false)
	if err != nil || len(cDiffAfter1.Conflicts) != 1 {
		t.Fatalf("expected 1 remaining conflict block after write::, got %d", len(cDiffAfter1.Conflicts))
	}

	// 解决剩余冲突（测试 both 策略自动保留双方并加入暂存区）
	if err := svc.ResolveConflict(repoDir, ".gitignore", "both"); err != nil {
		t.Fatalf("ResolveConflict both failed: %v", err)
	}
	giBytes, _ := os.ReadFile(filepath.Join(repoDir, ".gitignore"))
	if strings.Contains(string(giBytes), "<<<<<<<") || !strings.Contains(string(giBytes), "ours_B") || !strings.Contains(string(giBytes), "theirs_B") {
		t.Fatalf("unexpected resolved .gitignore content: %s", string(giBytes))
	}

	// 2. 验证删除/修改冲突（DU：我方已删除，对方修改）采用 ours 确认删除不会报错
	delDiff, err := svc.GetFileDiff(repoDir, "del_conflict.txt", "conflicted", false)
	if err != nil || delDiff.HasOursStage || !delDiff.HasTheirsStage {
		t.Fatalf("unexpected DU conflict stages: err=%v diff=%+v", err, delDiff)
	}
	if err := svc.ResolveConflict(repoDir, "del_conflict.txt", "ours"); err != nil {
		t.Fatalf("ResolveConflict ours on DU delete-modify conflict failed: %v", err)
	}

	stClean, err := svc.GetRepoStatus(repoDir)
	if err != nil || len(stClean.Conflicted) != 0 {
		t.Fatalf("expected 0 conflicted files after resolution, got %+v", stClean.Conflicted)
	}
	if _, err := svc.Commit(repoDir, CommitOptions{Message: "merge: resolve conflicts"}); err != nil {
		t.Fatalf("Commit after resolving all conflicts failed: %v", err)
	}
}

func TestPushSyncsAllTagsAcrossAllWorkflows(t *testing.T) {
	tmpHome := t.TempDir()
	t.Setenv("HOME", tmpHome)
	t.Setenv("USERPROFILE", tmpHome)

	svc := NewGitService()

	assertRemoteHasTags := func(bareDir string, wantPresent []string, wantAbsent []string) {
		t.Helper()
		out, _ := exec.Command("git", "-C", bareDir, "show-ref", "--tags").CombinedOutput()
		refs := string(out)
		for _, tag := range wantPresent {
			if !strings.Contains(refs, "refs/tags/"+tag) {
				t.Fatalf("expected remote %s to contain refs/tags/%s, got:\n%s", bareDir, tag, refs)
			}
		}
		for _, tag := range wantAbsent {
			if strings.Contains(refs, "refs/tags/"+tag) {
				t.Fatalf("expected remote %s NOT to contain refs/tags/%s, got:\n%s", bareDir, tag, refs)
			}
		}
	}

	// 1. 标准 Push：验证同时推送轻量标签与附注标签，且分支无新增提交仅新建标签时再次 Push 也能同步上传
	bare1 := filepath.Join(t.TempDir(), "remote1.git")
	if out, err := exec.Command("git", "init", "--bare", "--initial-branch=main", bare1).CombinedOutput(); err != nil {
		t.Fatalf("init bare1 failed: %v %s", err, string(out))
	}
	local1 := filepath.Join(t.TempDir(), "local1")
	if _, err := svc.InitRepository(InitOptions{
		Path:          local1,
		DefaultBranch: "main",
		CreateReadme:  true,
		InitialCommit: false,
	}); err != nil {
		t.Fatal(err)
	}
	_ = svc.SetGitConfig(local1, "local", "user.name", "Tester")
	_ = svc.SetGitConfig(local1, "local", "user.email", "tester@gitpulse.local")
	_ = svc.StageAll(local1)
	if _, err := svc.Commit(local1, CommitOptions{Message: "feat: v1.0.0"}); err != nil {
		t.Fatal(err)
	}
	if err := svc.AddRemote(local1, "origin", bare1); err != nil {
		t.Fatal(err)
	}
	// 创建轻量标签 v1.0.0 与附注标签 v1.0.0-rc1
	if _, err := svc.CreateTag(local1, "v1.0.0", "HEAD", "", false); err != nil {
		t.Fatalf("create lightweight tag failed: %v", err)
	}
	if _, err := svc.CreateTag(local1, "v1.0.0-rc1", "HEAD", "Release candidate", false); err != nil {
		t.Fatalf("create annotated tag failed: %v", err)
	}
	if _, err := svc.Push(local1, PushOptions{PushTags: true}); err != nil {
		t.Fatalf("Push with tags failed: %v", err)
	}
	assertRemoteHasTags(bare1, []string{"v1.0.0", "v1.0.0-rc1"}, nil)

	// 分支已处于最新状态（0 ahead），仅在本地新增标签 v1.0.1 后直接执行默认 Push
	if _, err := svc.CreateTag(local1, "v1.0.1", "HEAD", "Hotfix tag on existing commit", false); err != nil {
		t.Fatal(err)
	}
	if _, err := svc.Push(local1, PushOptions{}); err != nil {
		t.Fatalf("Push when branch already up-to-date with new tag failed: %v", err)
	}
	assertRemoteHasTags(bare1, []string{"v1.0.0", "v1.0.0-rc1", "v1.0.1"}, nil)

	// 显式 SkipTags: true 时不推送新标签
	if _, err := svc.CreateTag(local1, "v1.0.2-local-only", "HEAD", "", false); err != nil {
		t.Fatal(err)
	}
	if _, err := svc.Push(local1, PushOptions{PushTags: false, SkipTags: true}); err != nil {
		t.Fatalf("Push with SkipTags failed: %v", err)
	}
	assertRemoteHasTags(bare1, []string{"v1.0.1"}, []string{"v1.0.2-local-only"})

	// Commit(PushAfter: true)「提交并推送」应一并把此前未推送的标签同步到远端
	_ = os.WriteFile(filepath.Join(local1, "next.txt"), []byte("next\n"), 0644)
	_ = svc.StageAll(local1)
	if _, err := svc.Commit(local1, CommitOptions{Message: "feat: commit and push", PushAfter: true}); err != nil {
		t.Fatalf("Commit with PushAfter failed: %v", err)
	}
	assertRemoteHasTags(bare1, []string{"v1.0.2-local-only"}, nil)

	// 2. 自定义非 origin 远程源（如 gitee）：验证 CreateTag(pushToRemote=true)、PushBranchTo、DeleteTag(deleteRemote=true)
	bareGitee := filepath.Join(t.TempDir(), "gitee.git")
	_ = exec.Command("git", "init", "--bare", "--initial-branch=main", bareGitee).Run()
	localGitee := filepath.Join(t.TempDir(), "local-gitee")
	_, _ = svc.InitRepository(InitOptions{Path: localGitee, DefaultBranch: "main", CreateReadme: true})
	_ = svc.SetGitConfig(localGitee, "local", "user.name", "Tester")
	_ = svc.SetGitConfig(localGitee, "local", "user.email", "tester@gitpulse.local")
	_ = svc.StageAll(localGitee)
	_, _ = svc.Commit(localGitee, CommitOptions{Message: "init gitee"})
	_ = svc.AddRemote(localGitee, "gitee", bareGitee)
	_, _ = svc.CreateTag(localGitee, "v2.0.0", "HEAD", "Gitee release", false)
	if _, err := svc.PushBranchTo(localGitee, "main", "gitee", "main", true, false); err != nil {
		t.Fatalf("PushBranchTo on gitee failed: %v", err)
	}
	assertRemoteHasTags(bareGitee, []string{"v2.0.0"}, nil)
	if _, err := svc.CreateTag(localGitee, "v2.1.0", "HEAD", "", true); err != nil {
		t.Fatalf("CreateTag(pushToRemote=true) on non-origin remote 'gitee' failed: %v", err)
	}
	assertRemoteHasTags(bareGitee, []string{"v2.0.0", "v2.1.0"}, nil)
	if _, err := svc.DeleteTag(localGitee, "v2.1.0", true, "origin"); err != nil {
		t.Fatalf("DeleteTag fallback to 'gitee' remote failed: %v", err)
	}
	assertRemoteHasTags(bareGitee, []string{"v2.0.0"}, []string{"v2.1.0"})

	// 3. 分叉拦截原子保护 + Amend 强推 (--force-with-lease) 不因已有标签报 stale info
	_ = os.WriteFile(filepath.Join(localGitee, "amend.txt"), []byte("v1\n"), 0644)
	_ = svc.StageAll(localGitee)
	_, _ = svc.Commit(localGitee, CommitOptions{Message: "before amend"})
	_ = os.WriteFile(filepath.Join(localGitee, "amend.txt"), []byte("v2-amended\n"), 0644)
	_ = svc.StageAll(localGitee)
	_, _ = svc.Commit(localGitee, CommitOptions{Message: "after amend", Amend: true})
	_, _ = svc.CreateTag(localGitee, "v2.2.0", "HEAD", "Post-amend tag", false)
	if _, err := svc.Push(localGitee, PushOptions{ForceWithLease: true, PushTags: true}); err != nil {
		t.Fatalf("ForceWithLease + PushTags failed: %v", err)
	}
	assertRemoteHasTags(bareGitee, []string{"v2.0.0", "v2.2.0"}, nil)

	// 4. 关闭远端 receive.advertiseAtomic 模拟不支持 --atomic 的旧版 Git 服务器，验证自动降级推送分支与标签依然成功
	_ = exec.Command("git", "-C", bareGitee, "config", "receive.advertiseAtomic", "false").Run()
	_, _ = svc.CreateTag(localGitee, "v2.3.0-legacy-server", "HEAD", "No atomic server support", false)
	if _, err := svc.Push(localGitee, PushOptions{PushTags: true}); err != nil {
		t.Fatalf("Push fallback when server disables atomic failed: %v", err)
	}
	assertRemoteHasTags(bareGitee, []string{"v2.3.0-legacy-server"}, nil)
	_ = exec.Command("git", "-C", bareGitee, "config", "receive.advertiseAtomic", "true").Run()

	// 5. 同名标签冲突降级保护：本地重打已推送旧标签 v2.0.0 并新增 v2.4.0，新提交与新标签 v2.4.0 仍成功上传，且支持 +v2.0.0 强制更新
	_ = os.WriteFile(filepath.Join(localGitee, "amend.txt"), []byte("v3\n"), 0644)
	_ = svc.StageAll(localGitee)
	_, _ = svc.Commit(localGitee, CommitOptions{Message: "commit for v2.4.0"})
	_ = exec.Command("git", "-C", localGitee, "tag", "-f", "v2.0.0").Run()
	_, _ = svc.CreateTag(localGitee, "v2.4.0", "HEAD", "", false)
	_, conflictErr := svc.Push(localGitee, PushOptions{PushTags: true})
	if conflictErr == nil || !strings.Contains(conflictErr.Error(), "已存在同名标签") {
		t.Fatalf("expected friendly tag conflict error, got: %v", conflictErr)
	}
	assertRemoteHasTags(bareGitee, []string{"v2.4.0"}, nil)
	if _, err := svc.PushTag(localGitee, "", "+v2.0.0"); err != nil {
		t.Fatalf("force update single tag +v2.0.0 failed: %v", err)
	}
}


func TestExportReleaseNotesFile(t *testing.T) {
	svc := NewGitService()
	repoDir := filepath.Join(t.TempDir(), "release-notes-repo")
	if _, err := svc.InitRepository(InitOptions{Path: repoDir, DefaultBranch: "main", CreateReadme: true}); err != nil {
		t.Fatalf("InitRepository failed: %v", err)
	}
	content := "# Release v1.0.3\n\n## 新增功能\n- 增加版本升级优化清单导出\n"
	savedPath, err := svc.ExportReleaseNotesFile(repoDir, "v1.0.3-release-notes.md", content)
	if err != nil {
		t.Fatalf("ExportReleaseNotesFile failed: %v", err)
	}
	if filepath.Base(savedPath) != "v1.0.3-release-notes.md" {
		t.Fatalf("unexpected saved filename: %s", savedPath)
	}
	raw, err := os.ReadFile(savedPath)
	if err != nil {
		t.Fatalf("ReadFile failed: %v", err)
	}
	if string(raw) != content {
		t.Fatalf("exported content mismatch: got %q", string(raw))
	}
}

func TestMultiRemoteBindAndSimultaneousPush(t *testing.T) {
	tmpHome := t.TempDir()
	t.Setenv("HOME", tmpHome)
	t.Setenv("USERPROFILE", tmpHome)

	execPathOut, err := exec.Command("git", "--exec-path").Output()
	if err != nil {
		t.Skip("git --exec-path unavailable")
	}
	httpBackendBin := filepath.Join(strings.TrimSpace(string(execPathOut)), "git-http-backend")
	if _, statErr := os.Stat(httpBackendBin); statErr != nil {
		t.Skip("git-http-backend binary not present")
	}

	// 启动具有独立账号密码校验的模拟远程平台服务器（平台 A 与平台 B 账号密码完全不同，串发凭证必报 401）
	startPrivateGitPlatform := func(repoSlug string, wantUser string, wantPass string) (*httptest.Server, string) {
		rootDir := t.TempDir()
		bareDir := filepath.Join(rootDir, repoSlug)
		if out, err := exec.Command("git", "init", "--bare", "--initial-branch=main", bareDir).CombinedOutput(); err != nil {
			t.Fatalf("init bare %s failed: %v %s", repoSlug, err, string(out))
		}
		if out, err := exec.Command("git", "-C", bareDir, "config", "http.receivepack", "true").CombinedOutput(); err != nil {
			t.Fatalf("enable receivepack failed: %v %s", err, string(out))
		}
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			u, p, ok := r.BasicAuth()
			if !ok || u != wantUser || p != wantPass {
				w.Header().Set("WWW-Authenticate", `Basic realm="Platform Git"`)
				http.Error(w, "Unauthorized", http.StatusUnauthorized)
				return
			}
			handler := &cgi.Handler{
				Path: httpBackendBin,
				Env: []string{
					"GIT_PROJECT_ROOT=" + rootDir,
					"GIT_HTTP_EXPORT_ALL=1",
					"REMOTE_USER=" + u,
				},
			}
			handler.ServeHTTP(w, r.Clone(r.Context()))
		}))
		t.Cleanup(srv.Close)
		return srv, bareDir
	}

	srvGitHub, bareGitHub := startPrivateGitPlatform("app-github.git", "gh_alice", "ghp_TokenGitHub_111")
	srvGitee, bareGitee := startPrivateGitPlatform("app-gitee.git", "gitee_alice", "gitee_TokenGitee_222")
	bareBackup := filepath.Join(t.TempDir(), "app-backup.git")
	if out, err := exec.Command("git", "init", "--bare", "--initial-branch=main", bareBackup).CombinedOutput(); err != nil {
		t.Fatalf("init bareBackup failed: %v %s", err, string(out))
	}

	svc := NewGitService()
	localRepo := filepath.Join(t.TempDir(), "multi-platform-app")
	if _, err := svc.InitRepository(InitOptions{
		Path:          localRepo,
		DefaultBranch: "main",
		CreateReadme:  true,
		InitialCommit: false,
	}); err != nil {
		t.Fatal(err)
	}
	_ = svc.SetGitConfig(localRepo, "local", "user.name", "Alice")
	_ = svc.SetGitConfig(localRepo, "local", "user.email", "alice@multi.local")
	_ = svc.StageAll(localRepo)
	if _, err := svc.Commit(localRepo, CommitOptions{Message: "feat: initial multi-remote project"}); err != nil {
		t.Fatal(err)
	}
	if _, err := svc.CreateTag(localRepo, "v1.0.0", "HEAD", "Initial release", false); err != nil {
		t.Fatal(err)
	}

	// 1. 批量绑定 2 个不同私有平台 + 单个追加绑定第 3 个备份源
	remotesAfterBatch, err := svc.BatchAddRemotes(localRepo, []RemoteBindInput{
		{
			Name:     "github",
			URL:      srvGitHub.URL + "/app-github.git",
			Username: "gh_alice",
			Password: "ghp_TokenGitHub_111",
			SyncPush: true,
		},
		{
			Name:     "gitee",
			URL:      srvGitee.URL + "/app-gitee.git",
			Username: "gitee_alice",
			Password: "gitee_TokenGitee_222",
			SyncPush: true,
		},
	})
	if err != nil {
		t.Fatalf("BatchAddRemotes failed: %v", err)
	}
	if len(remotesAfterBatch) != 2 {
		t.Fatalf("expected 2 remotes after BatchAddRemotes, got %d", len(remotesAfterBatch))
	}

	remotesAll, err := svc.AddRemoteWithOptions(localRepo, "backup", bareBackup, "", "", true)
	if err != nil || len(remotesAll) != 3 {
		t.Fatalf("AddRemoteWithOptions failed: err=%v remotes=%+v", err, remotesAll)
	}
	boundNames, err := svc.GetBoundPushRemotes(localRepo)
	if err != nil || len(boundNames) != 3 {
		t.Fatalf("expected 3 bound remotes, got %v (err=%v)", boundNames, err)
	}

	// 2. 并发检测全部已绑定源连通性
	probeResults, err := svc.TestBoundRemotes(localRepo)
	if err != nil || len(probeResults) != 3 {
		t.Fatalf("TestBoundRemotes failed: err=%v results=%+v", err, probeResults)
	}
	for _, pr := range probeResults {
		if !pr.Success {
			t.Fatalf("expected bound remote %s connectivity test to succeed, got error: %s", pr.Remote, pr.Error)
		}
	}

	readBareHead := func(dir string, ref string) string {
		out, err := exec.Command("git", "-C", dir, "rev-parse", ref).Output()
		if err != nil {
			return ""
		}
		return strings.TrimSpace(string(out))
	}

	// 3. 默认一键 Push：验证同时并发推送分支及标签到全部 3 个远程源
	pushMsg, err := svc.Push(localRepo, PushOptions{PushTags: true})
	if err != nil {
		t.Fatalf("Multi-remote Push failed: %v (msg=%s)", err, pushMsg)
	}
	if !strings.Contains(pushMsg, "3/3") {
		t.Fatalf("expected 3/3 multi-push summary, got: %s", pushMsg)
	}

	localHeadOut, _ := exec.Command("git", "-C", localRepo, "rev-parse", "HEAD").Output()
	localHead := strings.TrimSpace(string(localHeadOut))
	for name, bare := range map[string]string{"github": bareGitHub, "gitee": bareGitee, "backup": bareBackup} {
		if got := readBareHead(bare, "refs/heads/main"); got != localHead {
			t.Fatalf("remote %s main head mismatch: got %q, want %q", name, got, localHead)
		}
		if gotTag := readBareHead(bare, "refs/tags/v1.0.0^{}"); gotTag != localHead {
			t.Fatalf("remote %s tag v1.0.0 mismatch: got %q, want %q", name, gotTag, localHead)
		}
	}

	// 4. 验证 Commit(PushAfter: true)「提交并推送」及多平台独立凭证 Fetch(--all)
	_ = os.WriteFile(filepath.Join(localRepo, "feature.go"), []byte("package main\n"), 0644)
	_ = svc.StageAll(localRepo)
	if _, err := svc.Commit(localRepo, CommitOptions{Message: "feat: sync across platforms", PushAfter: true}); err != nil {
		t.Fatalf("Commit with PushAfter across 3 bound remotes failed: %v", err)
	}
	if _, err := svc.CreateTag(localRepo, "v1.1.0", "HEAD", "Multi-platform tag", true); err != nil {
		t.Fatalf("CreateTag(pushToRemote=true) across 3 bound remotes failed: %v", err)
	}
	localHeadOut2, _ := exec.Command("git", "-C", localRepo, "rev-parse", "HEAD").Output()
	localHead2 := strings.TrimSpace(string(localHeadOut2))
	for name, bare := range map[string]string{"github": bareGitHub, "gitee": bareGitee, "backup": bareBackup} {
		if got := readBareHead(bare, "refs/heads/main"); got != localHead2 {
			t.Fatalf("after Commit(PushAfter), remote %s head mismatch: got %q, want %q", name, got, localHead2)
		}
		if gotTag := readBareHead(bare, "refs/tags/v1.1.0^{}"); gotTag != localHead2 {
			t.Fatalf("after CreateTag(pushToRemote), remote %s tag v1.1.0 mismatch: got %q, want %q", name, gotTag, localHead2)
		}
	}

	if _, err := svc.Fetch(localRepo, "--all", true); err != nil {
		t.Fatalf("Fetch --all across multiple private auth hosts failed: %v", err)
	}

	// 5. 解绑 backup 后再推送：验证仅推送已绑定的 github 与 gitee，backup 保持旧版本；重命名与持久化校验
	if _, err := svc.SetRemoteSyncPush(localRepo, "backup", false); err != nil {
		t.Fatalf("SetRemoteSyncPush(backup, false) failed: %v", err)
	}
	_ = os.WriteFile(filepath.Join(localRepo, "only_two.txt"), []byte("two remotes\n"), 0644)
	_ = svc.StageAll(localRepo)
	if _, err := svc.Commit(localRepo, CommitOptions{Message: "feat: push to 2 bound remotes", PushAfter: true}); err != nil {
		t.Fatalf("Commit(PushAfter) to 2 bound remotes failed: %v", err)
	}
	localHeadOut3, _ := exec.Command("git", "-C", localRepo, "rev-parse", "HEAD").Output()
	localHead3 := strings.TrimSpace(string(localHeadOut3))
	if readBareHead(bareGitHub, "refs/heads/main") != localHead3 || readBareHead(bareGitee, "refs/heads/main") != localHead3 {
		t.Fatalf("expected github & gitee updated to %s", localHead3)
	}
	if readBareHead(bareBackup, "refs/heads/main") != localHead2 {
		t.Fatalf("expected unbound backup to remain at %s, got %s", localHead2, readBareHead(bareBackup, "refs/heads/main"))
	}

	// 重命名 gitee -> gitee-mirror 并重启新 GitService 实例校验绑定持久化
	if err := svc.RenameRemote(localRepo, "gitee", "gitee-mirror"); err != nil {
		t.Fatalf("RenameRemote failed: %v", err)
	}
	svcReloaded := NewGitService()
	reloadedBound, err := svcReloaded.GetBoundPushRemotes(localRepo)
	if err != nil || strings.Join(reloadedBound, ",") != "gitee-mirror,github" {
		t.Fatalf("expected persisted bound remotes 'github,gitee-mirror', got %v (err=%v)", reloadedBound, err)
	}

	// 安全检查：确保两个平台的密码/Token 均未泄露在审计日志中
	for _, entry := range svc.GetCommandLogs() {
		if strings.Contains(entry.Command, "ghp_TokenGitHub_111") ||
			strings.Contains(entry.Output, "ghp_TokenGitHub_111") ||
			strings.Contains(entry.Command, "gitee_TokenGitee_222") ||
			strings.Contains(entry.Output, "gitee_TokenGitee_222") {
			t.Fatalf("SECURITY LEAK in multi-remote logs: %+v", entry)
		}
	}
}

func TestUnifiedPlatformAccountsCRUDAndAutoResolve(t *testing.T) {
	tmpHome := t.TempDir()
	t.Setenv("HOME", tmpHome)
	t.Setenv("USERPROFILE", tmpHome)

	svc := NewGitService()

	// 1. 添加同一平台 (GitHub) 的 2 个不同账号 + Gitee 1 个账号
	list, err := svc.SavePlatformAccount(PlatformAccountInput{
		Platform: "GitHub",
		Label:    "个人主账号",
		Username: "gh_personal",
		Password: "ghp_personal_token_001",
	})
	if err != nil || len(list) != 1 || !list[0].IsDefault {
		t.Fatalf("expected first GitHub account to become default, err=%v list=%+v", err, list)
	}
	firstGHID := list[0].ID

	list, err = svc.SavePlatformAccount(PlatformAccountInput{
		Platform:  "github",
		Label:     "公司研发账号",
		Username:  "gh_enterprise",
		Password:  "ghp_corp_token_002",
		IsDefault: false,
	})
	if err != nil || len(list) != 2 {
		t.Fatalf("expected 2 GitHub accounts, err=%v list=%+v", err, list)
	}
	var secondGHID string
	for _, acc := range list {
		if acc.Username == "gh_enterprise" {
			secondGHID = acc.ID
			if acc.IsDefault {
				t.Fatalf("expected second GitHub account IsDefault=false initially")
			}
		}
	}

	list, err = svc.SavePlatformAccount(PlatformAccountInput{
		Platform: "Gitee",
		Label:    "码云账号",
		Username: "gitee_dev",
		Password: "gitee_pat_003",
	})
	if err != nil || len(list) != 3 {
		t.Fatalf("expected 3 platform accounts total, err=%v len=%d", err, len(list))
	}

	// 2. 切换 GitHub 默认账号为第二个账号
	list, err = svc.SetDefaultPlatformAccount(secondGHID)
	if err != nil {
		t.Fatalf("SetDefaultPlatformAccount failed: %v", err)
	}
	matchedGH := svc.creds.MatchPlatformAccountForURL("https://github.com/acme/project.git")
	if matchedGH == nil || matchedGH.Username != "gh_enterprise" || matchedGH.Password != "ghp_corp_token_002" {
		t.Fatalf("expected default GitHub account gh_enterprise, got %+v", matchedGH)
	}

	// 3. 修改账号（密码留空时保留原密码；填写新密码时覆盖更新）
	list, err = svc.SavePlatformAccount(PlatformAccountInput{
		ID:        secondGHID,
		Platform:  "GitHub",
		Label:     "公司主研发号",
		Username:  "gh_enterprise_v2",
		Password:  "", // 留空保留原密码
		IsDefault: true,
	})
	if err != nil {
		t.Fatalf("update platform account with blank password failed: %v", err)
	}
	matchedGH2 := svc.creds.MatchPlatformAccountForURL("https://github.com/acme/project.git")
	if matchedGH2 == nil || matchedGH2.Username != "gh_enterprise_v2" || matchedGH2.Password != "ghp_corp_token_002" {
		t.Fatalf("expected updated username & preserved password, got %+v", matchedGH2)
	}

	// 4. 删除当前默认 GitHub 账号后，剩余的第一个 GitHub 账号应自动升为默认账号
	list, err = svc.DeletePlatformAccount(secondGHID)
	if err != nil || len(list) != 2 {
		t.Fatalf("DeletePlatformAccount failed: err=%v len=%d", err, len(list))
	}
	matchedGH3 := svc.creds.MatchPlatformAccountForURL("https://github.com/acme/project.git")
	if matchedGH3 == nil || matchedGH3.Username != "gh_personal" {
		t.Fatalf("expected remaining GitHub account gh_personal to auto-promote to default, got %+v", matchedGH3)
	}

	// 5. 重启新实例验证持久化
	svcReloaded := NewGitService()
	reloaded, err := svcReloaded.ListPlatformAccounts()
	if err != nil || len(reloaded) != 2 {
		t.Fatalf("expected 2 persisted platform accounts after reload, got err=%v list=%+v", err, reloaded)
	}
	_ = firstGHID
}
