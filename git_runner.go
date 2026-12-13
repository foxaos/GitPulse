package main

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"strings"
	"sync"
	"sync/atomic"
	"time"
)

type GitRunner struct {
	mu           sync.RWMutex
	logs         []CommandLogEntry
	maxLogs      int
	seq          atomic.Int64
	onEmit       func(eventName string, data any)
	authResolver func(repoPath string, args []string) *GitAuth
}

func NewGitRunner(onEmit func(eventName string, data any)) *GitRunner {
	return &GitRunner{
		logs:    make([]CommandLogEntry, 0, 200),
		maxLogs: 300,
		onEmit:  onEmit,
	}
}

func (r *GitRunner) SetAuthResolver(resolver func(repoPath string, args []string) *GitAuth) {
	r.mu.Lock()
	r.authResolver = resolver
	r.mu.Unlock()
}

type runOpts struct {
	stdin   string
	timeout time.Duration
	silent  bool
	auth    *GitAuth
	network bool
}

// Run 执行标准本地 Git 命令并记录审计日志
func (r *GitRunner) Run(repoPath string, args ...string) (string, error) {
	return r.execGit(repoPath, runOpts{timeout: 45 * time.Second}, args...)
}

// RunSilent 执行后台状态探针命令（不刷屏命令审计面板，失败时仍可捕获错误）
func (r *GitRunner) RunSilent(repoPath string, args ...string) (string, error) {
	return r.execGit(repoPath, runOpts{timeout: 20 * time.Second, silent: true}, args...)
}

// RunNetwork 执行涉及远程网络传输的 Git 命令，自动注入已配置的远程源账号密码
func (r *GitRunner) RunNetwork(repoPath string, args ...string) (string, error) {
	return r.execGit(repoPath, runOpts{timeout: 5 * time.Minute, network: true}, args...)
}

// RunNetworkWithAuth 使用显式指定的账号密码执行远程网络 Git 命令（如私有库首次克隆或连接测试）
func (r *GitRunner) RunNetworkWithAuth(repoPath string, auth *GitAuth, args ...string) (string, error) {
	return r.execGit(repoPath, runOpts{timeout: 5 * time.Minute, network: true, auth: auth}, args...)
}

// RunWithStdin 执行需要通过标准输入传入补丁内容的命令（如 git apply --cached 代码块/行级暂存）
func (r *GitRunner) RunWithStdin(repoPath string, stdinContent string, args ...string) (string, error) {
	return r.execGit(repoPath, runOpts{stdin: stdinContent, timeout: 30 * time.Second}, args...)
}

// RunWithStdinSilent 静默预检带标准输入的命令（如 git apply --check），不刷屏审计面板
func (r *GitRunner) RunWithStdinSilent(repoPath string, stdinContent string, args ...string) (string, error) {
	return r.execGit(repoPath, runOpts{stdin: stdinContent, timeout: 15 * time.Second, silent: true}, args...)
}

func (r *GitRunner) resolveEffectiveAuth(repoPath string, opts runOpts, args []string) *GitAuth {
	if opts.auth != nil && (opts.auth.Username != "" || opts.auth.Password != "") {
		return opts.auth
	}
	if !opts.network {
		return nil
	}
	r.mu.RLock()
	resolver := r.authResolver
	r.mu.RUnlock()
	if resolver == nil {
		return nil
	}
	return resolver(repoPath, args)
}

func (r *GitRunner) execGit(repoPath string, opts runOpts, args ...string) (string, error) {
	timeout := opts.timeout
	if timeout <= 0 {
		timeout = 45 * time.Second
	}
	ctx, cancel := context.WithTimeout(context.Background(), timeout)
	defer cancel()

	auth := r.resolveEffectiveAuth(repoPath, opts, args)

	// 统一关闭中文路径八进制转义与彩色控制符，确保跨平台 UTF-8 文件名解析准确
	baseConfigs := []string{
		"-c", "core.quotepath=false",
		"-c", "color.ui=false",
	}

	// 当配置了远程源账号或密码时，通过临时内存级 credential.helper 安全注入，不污染系统或明文命令行日志
	if auth != nil && (auth.Username != "" || auth.Password != "") {
		helperCmd := `!f() { printf "username=%s\npassword=%s\n" "$GITPULSE_AUTH_USER" "$GITPULSE_AUTH_PASS"; }; f`
		baseConfigs = append(baseConfigs,
			"-c", "credential.helper=",
			"-c", "credential.helper="+helperCmd,
		)
	}

	fullArgs := append(baseConfigs, args...)

	cmd := exec.CommandContext(ctx, "git", fullArgs...)
	if repoPath != "" {
		cmd.Dir = repoPath
	}
	configureCmdPlatform(cmd)

	// 防止无交互窗口卡死在终端密码提示上，并固定英文底层输出以便稳定解析
	env := os.Environ()
	env = append(env,
		"GIT_TERMINAL_PROMPT=0",
		"GCM_INTERACTIVE=never",
		"GIT_EDITOR=true",
		"LC_ALL=C",
		"LANG=C",
	)
	if auth != nil && (auth.Username != "" || auth.Password != "") {
		env = append(env,
			"GITPULSE_AUTH_USER="+auth.Username,
			"GITPULSE_AUTH_PASS="+auth.Password,
		)
	}
	cmd.Env = env

	if opts.stdin != "" {
		cmd.Stdin = strings.NewReader(opts.stdin)
	}

	var stdout, stderr bytes.Buffer
	cmd.Stdout = &stdout
	cmd.Stderr = &stderr

	start := time.Now()
	err := cmd.Run()
	duration := time.Since(start).Milliseconds()

	exitCode := 0
	if err != nil {
		var exitErr *exec.ExitError
		if errors.As(err, &exitErr) {
			exitCode = exitErr.ExitCode()
		} else {
			exitCode = -1
		}
	}

	outStr := stdout.String()
	errStr := strings.TrimSpace(stderr.String())
	combined := strings.TrimSpace(outStr)
	if errStr != "" {
		if combined != "" {
			combined = combined + "\n" + errStr
		} else {
			combined = errStr
		}
	}

	if !opts.silent {
		displayCmd := "git " + formatArgsForDisplay(args)
		if auth != nil && auth.Username != "" {
			displayCmd += fmt.Sprintf(" [账号: %s]", auth.Username)
		}
		entry := CommandLogEntry{
			ID:         r.seq.Add(1),
			Timestamp:  start.Format("15:04:05"),
			RepoPath:   repoPath,
			Command:    displayCmd,
			DurationMs: duration,
			ExitCode:   exitCode,
			Output:     truncateLogOutput(combined, 4000),
			Success:    err == nil,
		}
		r.appendLog(entry)
		if r.onEmit != nil {
			r.onEmit("git:command-log", entry)
		}
	}

	if ctx.Err() == context.DeadlineExceeded {
		return outStr, fmt.Errorf("Git 命令执行超时 (%v): git %s", timeout, strings.Join(args, " "))
	}
	if err != nil {
		detail := combined
		if detail != "" {
			if isGitAuthFailure(detail) {
				return outStr, fmt.Errorf("%s\n提示：远程仓库需要身份认证，请在顶部「远程源」中配置该仓库的账号与密码（或个人访问令牌 Token）", detail)
			}
			return outStr, fmt.Errorf("%s", detail)
		}
		return outStr, err
	}
	return outStr, nil
}

func isGitAuthFailure(errStr string) bool {
	lower := strings.ToLower(errStr)
	return strings.Contains(lower, "authentication failed") ||
		strings.Contains(lower, "could not read username") ||
		strings.Contains(lower, "terminal prompts disabled") ||
		strings.Contains(lower, "http basic: access denied") ||
		strings.Contains(lower, "requested url returned error: 401") ||
		strings.Contains(lower, "requested url returned error: 403")
}

func (r *GitRunner) appendLog(entry CommandLogEntry) {
	r.mu.Lock()
	defer r.mu.Unlock()
	r.logs = append(r.logs, entry)
	if len(r.logs) > r.maxLogs {
		r.logs = append([]CommandLogEntry(nil), r.logs[len(r.logs)-r.maxLogs:]...)
	}
}

func (r *GitRunner) GetLogs() []CommandLogEntry {
	r.mu.RLock()
	defer r.mu.RUnlock()
	res := make([]CommandLogEntry, len(r.logs))
	// 倒序返回最新执行的命令在前
	for i := range r.logs {
		res[len(r.logs)-1-i] = r.logs[i]
	}
	return res
}

func (r *GitRunner) ClearLogs() {
	r.mu.Lock()
	r.logs = r.logs[:0]
	r.mu.Unlock()
}

func formatArgsForDisplay(args []string) string {
	parts := make([]string, 0, len(args))
	for _, a := range args {
		if strings.ContainsAny(a, " \t\n\"'") {
			escaped := strings.ReplaceAll(a, "\"", "\\\"")
			escaped = strings.ReplaceAll(escaped, "\n", "\\n")
			parts = append(parts, `"`+escaped+`"`)
		} else {
			parts = append(parts, a)
		}
	}
	return strings.Join(parts, " ")
}

func truncateLogOutput(s string, maxLen int) string {
	if len(s) <= maxLen {
		return s
	}
	return s[:maxLen] + "\n... (输出较长，已截断显示)"
}
