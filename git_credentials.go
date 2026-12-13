package main

import (
	"encoding/json"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"sync"
)

// GitAuth 表示远程源认证账号与密码或个人访问令牌
type GitAuth struct {
	Username string `json:"username"`
	Password string `json:"password"`
}

type credentialPayload struct {
	ByRepoRemote map[string]GitAuth `json:"byRepoRemote"`
	ByHost       map[string]GitAuth `json:"byHost"`
}

// CredentialStore 安全管理私有 Git 仓库的账号密码与访问令牌
type CredentialStore struct {
	mu       sync.RWMutex
	filePath string
	data     credentialPayload
}

func NewCredentialStore(cfgDir string) *CredentialStore {
	cs := &CredentialStore{
		filePath: filepath.Join(cfgDir, "credentials.json"),
		data: credentialPayload{
			ByRepoRemote: make(map[string]GitAuth),
			ByHost:       make(map[string]GitAuth),
		},
	}
	cs.load()
	return cs
}

func (c *CredentialStore) load() {
	raw, err := os.ReadFile(c.filePath)
	if err != nil || len(raw) == 0 {
		return
	}
	var payload credentialPayload
	if err := json.Unmarshal(raw, &payload); err == nil {
		if payload.ByRepoRemote == nil {
			payload.ByRepoRemote = make(map[string]GitAuth)
		}
		if payload.ByHost == nil {
			payload.ByHost = make(map[string]GitAuth)
		}
		c.data = payload
	}
}

func (c *CredentialStore) saveLocked() error {
	raw, err := json.MarshalIndent(c.data, "", "  ")
	if err != nil {
		return err
	}
	return os.WriteFile(c.filePath, raw, 0600)
}

func makeRepoRemoteKey(repoPath string, remoteName string) string {
	clean := strings.ToLower(filepath.ToSlash(filepath.Clean(strings.TrimSpace(repoPath))))
	rem := strings.TrimSpace(remoteName)
	if rem == "" {
		rem = "origin"
	}
	return clean + "::" + rem
}

func extractHostKey(remoteURL string) string {
	u := strings.TrimSpace(remoteURL)
	if u == "" {
		return ""
	}
	if strings.HasPrefix(u, "http://") || strings.HasPrefix(u, "https://") {
		parsed, err := url.Parse(u)
		if err == nil && parsed.Host != "" {
			return strings.ToLower(parsed.Scheme + "://" + parsed.Host)
		}
	}
	return ""
}

func detectRemoteAuthMode(remoteURL string, auth *GitAuth) string {
	u := strings.TrimSpace(remoteURL)
	if strings.HasPrefix(u, "git"+string(rune(64))) || strings.HasPrefix(u, "ssh://") {
		return "ssh"
	}
	if auth != nil && (auth.Username != "" || auth.Password != "") {
		return "https-auth"
	}
	// 检查 URL 中是否自带内嵌账号
	if strings.HasPrefix(u, "http://") || strings.HasPrefix(u, "https://") {
		if parsed, err := url.Parse(u); err == nil && parsed.User != nil && parsed.User.Username() != "" {
			return "https-auth"
		}
	}
	return "https-anon"
}

// Set 保存指定仓库远程源的账号与密码（当密码留空且该远程已存有密码时保留原密码）
func (c *CredentialStore) Set(repoPath string, remoteName string, remoteURL string, username string, password string) error {
	c.mu.Lock()
	defer c.mu.Unlock()

	user := strings.TrimSpace(username)
	pass := password
	key := makeRepoRemoteKey(repoPath, remoteName)

	if user == "" && pass == "" {
		delete(c.data.ByRepoRemote, key)
		return c.saveLocked()
	}

	if pass == "" {
		if existing, ok := c.data.ByRepoRemote[key]; ok && existing.Password != "" {
			pass = existing.Password
		}
	}

	entry := GitAuth{
		Username: user,
		Password: pass,
	}
	c.data.ByRepoRemote[key] = entry
	if hostKey := extractHostKey(remoteURL); hostKey != "" && user != "" && pass != "" {
		c.data.ByHost[hostKey] = entry
	}
	return c.saveLocked()
}

// Delete 清除指定仓库远程源的已保存凭证
func (c *CredentialStore) Delete(repoPath string, remoteName string) error {
	c.mu.Lock()
	defer c.mu.Unlock()
	delete(c.data.ByRepoRemote, makeRepoRemoteKey(repoPath, remoteName))
	return c.saveLocked()
}

// RenameRemote 同步迁移远程源重命名后的凭证绑定
func (c *CredentialStore) RenameRemote(repoPath string, oldName string, newName string) {
	c.mu.Lock()
	defer c.mu.Unlock()
	oldKey := makeRepoRemoteKey(repoPath, oldName)
	newKey := makeRepoRemoteKey(repoPath, newName)
	if auth, ok := c.data.ByRepoRemote[oldKey]; ok {
		c.data.ByRepoRemote[newKey] = auth
		delete(c.data.ByRepoRemote, oldKey)
		_ = c.saveLocked()
	}
}

// GetExact 精确查询某个仓库远程源配置的凭证
func (c *CredentialStore) GetExact(repoPath string, remoteName string) *GitAuth {
	c.mu.RLock()
	defer c.mu.RUnlock()
	if auth, ok := c.data.ByRepoRemote[makeRepoRemoteKey(repoPath, remoteName)]; ok {
		if auth.Username != "" || auth.Password != "" {
			cp := auth
			return &cp
		}
	}
	return nil
}

// Resolve 自动解析某次网络命令应使用的认证信息：
// 1. 优先精确匹配 (repoPath + remoteName) 专属凭证（保障多平台绑定如 GitHub + Gitee + GitLab 各自使用独立账号令牌）；
// 2. 若指定了远程 HTTP/HTTPS URL，按同域名 (scheme://host) 匹配已存凭证，严禁将平台 A 的令牌误发给平台 B；
// 3. 仅当未指明具体远程 URL 时（如通用无 URL 上下文），才回退同仓库默认远程凭证。
func (c *CredentialStore) Resolve(repoPath string, remoteName string, remoteURL string) *GitAuth {
	c.mu.RLock()
	defer c.mu.RUnlock()

	if repoPath != "" && remoteName != "" && remoteName != "--all" {
		if auth, ok := c.data.ByRepoRemote[makeRepoRemoteKey(repoPath, remoteName)]; ok {
			if auth.Username != "" || auth.Password != "" {
				cp := auth
				return &cp
			}
		}
	}

	if hostKey := extractHostKey(remoteURL); hostKey != "" {
		if auth, ok := c.data.ByHost[hostKey]; ok {
			if auth.Username != "" || auth.Password != "" {
				cp := auth
				return &cp
			}
		}
		// 已知目标域名但无该域名凭证（例如同仓库下 origin 为私有 Gitee，github 为公开/SSH 或其他平台）：
		// 绝不将其他域名的密码串发过去，避免跨平台凭证泄露与 401 报错
		return nil
	}

	// SSH 或本地路径不需要注入 HTTP Basic 凭证
	trimmedURL := strings.TrimSpace(remoteURL)
	if trimmedURL != "" && !strings.HasPrefix(trimmedURL, "http://") && !strings.HasPrefix(trimmedURL, "https://") {
		return nil
	}

	if repoPath != "" {
		if auth, ok := c.data.ByRepoRemote[makeRepoRemoteKey(repoPath, "origin")]; ok {
			if auth.Username != "" || auth.Password != "" {
				cp := auth
				return &cp
			}
		}
		prefix := strings.ToLower(filepath.ToSlash(filepath.Clean(strings.TrimSpace(repoPath)))) + "::"
		for k, auth := range c.data.ByRepoRemote {
			if strings.HasPrefix(k, prefix) && (auth.Username != "" || auth.Password != "") {
				cp := auth
				return &cp
			}
		}
	}
	return nil
}

// stripEmbeddedUserFromURL 清理远程 URL 中可能内嵌的旧用户名，避免覆盖新配置的账号，同时绝不泄露密码
func stripEmbeddedUserFromURL(rawURL string) string {
	u := strings.TrimSpace(rawURL)
	if !strings.HasPrefix(u, "http://") && !strings.HasPrefix(u, "https://") {
		return u
	}
	parsed, err := url.Parse(u)
	if err != nil || parsed.User == nil {
		return u
	}
	parsed.User = nil
	return parsed.String()
}
