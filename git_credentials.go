package main

import (
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"net/url"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"sync"
	"time"
)

// GitAuth 表示远程源认证账号与密码或个人访问令牌
type GitAuth struct {
	Username string `json:"username"`
	Password string `json:"password"`
}

type credentialPayload struct {
	ByRepoRemote     map[string]GitAuth `json:"byRepoRemote"`
	ByHost           map[string]GitAuth `json:"byHost"`
	PlatformAccounts []PlatformAccount  `json:"platformAccounts,omitempty"`
}

// CredentialStore 安全管理私有 Git 仓库的账号密码、访问令牌以及统一平台账号库
type CredentialStore struct {
	mu       sync.RWMutex
	filePath string
	data     credentialPayload
}

func NewCredentialStore(cfgDir string) *CredentialStore {
	cs := &CredentialStore{
		filePath: filepath.Join(cfgDir, "credentials.json"),
		data: credentialPayload{
			ByRepoRemote:     make(map[string]GitAuth),
			ByHost:           make(map[string]GitAuth),
			PlatformAccounts: make([]PlatformAccount, 0),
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
		if payload.PlatformAccounts == nil {
			payload.PlatformAccounts = make([]PlatformAccount, 0)
		}
		c.data = payload
		c.ensurePlatformDefaultsLocked()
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

func extractNormalizedHost(raw string) string {
	s := strings.TrimSpace(raw)
	if s == "" {
		return ""
	}
	if strings.HasPrefix(s, "http://") || strings.HasPrefix(s, "https://") || strings.HasPrefix(s, "ssh://") {
		if parsed, err := url.Parse(s); err == nil && parsed.Host != "" {
			return strings.ToLower(parsed.Host)
		}
	}
	s = strings.TrimPrefix(s, "git@")
	if slash := strings.Index(s, "/"); slash > 0 {
		s = s[:slash]
	}
	s = strings.Trim(s, "/")
	return strings.ToLower(s)
}

func normalizePlatformName(raw string, host string) string {
	key := strings.ToLower(strings.TrimSpace(raw))
	switch {
	case key == "github" || strings.Contains(key, "github"):
		return "GitHub"
	case key == "gitee" || strings.Contains(key, "gitee"):
		return "Gitee"
	case key == "gitlab" || strings.Contains(key, "gitlab"):
		return "GitLab"
	case key == "gitea" || strings.Contains(key, "gitea"):
		return "Gitea"
	case key == "codeup" || strings.Contains(key, "codeup") || strings.Contains(key, "aliyun") || strings.Contains(key, "云效"):
		return "Codeup"
	case key == "gitcode" || strings.Contains(key, "gitcode"):
		return "GitCode"
	case key == "bitbucket" || strings.Contains(key, "bitbucket"):
		return "Bitbucket"
	case key == "coding" || strings.Contains(key, "coding.net"):
		return "Coding"
	case key == "codeberg" || strings.Contains(key, "codeberg"):
		return "Codeberg"
	case key == "cnb" || strings.Contains(key, "cnb.cool"):
		return "CNB"
	case key == "custom" || key == "git" || key == "自建" || key == "其他":
		if host != "" {
			inferred := detectRemotePlatform("https://" + host)
			if inferred != "" && inferred != "Git" && inferred != "Local" {
				return inferred
			}
		}
		return "Custom"
	}
	if host != "" {
		inferred := detectRemotePlatform("https://" + host)
		if inferred != "" && inferred != "Git" && inferred != "Local" {
			return inferred
		}
	}
	if trimmed := strings.TrimSpace(raw); trimmed != "" {
		return trimmed
	}
	return "Custom"
}

func platformSortRank(plat string) int {
	switch plat {
	case "GitHub":
		return 1
	case "Gitee":
		return 2
	case "GitLab":
		return 3
	case "Gitea":
		return 4
	case "Codeup":
		return 5
	case "GitCode":
		return 6
	case "Bitbucket":
		return 7
	case "Coding":
		return 8
	case "Codeberg":
		return 9
	case "CNB":
		return 10
	default:
		return 50
	}
}

func newPlatformAccountID() string {
	buf := make([]byte, 6)
	if _, err := rand.Read(buf); err == nil {
		return fmt.Sprintf("acc_%d_%s", time.Now().UnixMilli(), hex.EncodeToString(buf))
	}
	return fmt.Sprintf("acc_%d", time.Now().UnixNano())
}

// ensurePlatformDefaultsLocked 确保每个已有账号的平台都有且仅有 1 个默认首选账号
func (c *CredentialStore) ensurePlatformDefaultsLocked() {
	if len(c.data.PlatformAccounts) == 0 {
		return
	}
	hasDefault := make(map[string]bool)
	for i := range c.data.PlatformAccounts {
		plat := c.data.PlatformAccounts[i].Platform
		if c.data.PlatformAccounts[i].IsDefault {
			if hasDefault[plat] {
				c.data.PlatformAccounts[i].IsDefault = false
			} else {
				hasDefault[plat] = true
			}
		}
	}
	for i := range c.data.PlatformAccounts {
		plat := c.data.PlatformAccounts[i].Platform
		if !hasDefault[plat] {
			c.data.PlatformAccounts[i].IsDefault = true
			hasDefault[plat] = true
		}
	}
}

func (c *CredentialStore) sortedPlatformAccountsCopyLocked() []PlatformAccount {
	out := make([]PlatformAccount, len(c.data.PlatformAccounts))
	copy(out, c.data.PlatformAccounts)
	sort.SliceStable(out, func(i, j int) bool {
		ri, rj := platformSortRank(out[i].Platform), platformSortRank(out[j].Platform)
		if ri != rj {
			return ri < rj
		}
		if out[i].Platform != out[j].Platform {
			return out[i].Platform < out[j].Platform
		}
		if out[i].IsDefault != out[j].IsDefault {
			return out[i].IsDefault
		}
		return out[i].UpdatedAt > out[j].UpdatedAt
	})
	return out
}

// ListPlatformAccounts 返回所有已保存的统一远程平台账号列表
func (c *CredentialStore) ListPlatformAccounts() []PlatformAccount {
	c.mu.RLock()
	defer c.mu.RUnlock()
	return c.sortedPlatformAccountsCopyLocked()
}

// SavePlatformAccount 新增或修改一个远程平台账号
func (c *CredentialStore) SavePlatformAccount(input PlatformAccountInput) ([]PlatformAccount, error) {
	c.mu.Lock()
	defer c.mu.Unlock()

	user := strings.TrimSpace(input.Username)
	if user == "" {
		return nil, errors.New("平台账号（用户名 / 邮箱）不能为空")
	}
	normHost := extractNormalizedHost(input.Host)
	plat := normalizePlatformName(input.Platform, normHost)
	label := strings.TrimSpace(input.Label)
	now := time.Now().Format("2006-01-02 15:04:05")
	id := strings.TrimSpace(input.ID)

	if id == "" {
		if input.Password == "" {
			return nil, errors.New("密码或访问令牌 (Token) 不能为空")
		}
		// 若该平台尚无任何账号，首个账号自动设为默认账号
		platHasAny := false
		for i := range c.data.PlatformAccounts {
			p := &c.data.PlatformAccounts[i]
			if p.Platform == plat {
				platHasAny = true
			}
			// 完全同平台、同域名、同用户名、同备注时直接更新覆盖，避免误点重复产生完全一样的条目
			if p.Platform == plat && p.Host == normHost && p.Username == user && p.Label == label {
				p.Password = input.Password
				p.UpdatedAt = now
				if input.IsDefault {
					for j := range c.data.PlatformAccounts {
						if c.data.PlatformAccounts[j].Platform == plat {
							c.data.PlatformAccounts[j].IsDefault = (j == i)
						}
					}
				}
				c.ensurePlatformDefaultsLocked()
				if err := c.saveLocked(); err != nil {
					return nil, err
				}
				return c.sortedPlatformAccountsCopyLocked(), nil
			}
		}

		isDef := input.IsDefault || !platHasAny
		if isDef {
			for i := range c.data.PlatformAccounts {
				if c.data.PlatformAccounts[i].Platform == plat {
					c.data.PlatformAccounts[i].IsDefault = false
				}
			}
		}

		entry := PlatformAccount{
			ID:        newPlatformAccountID(),
			Platform:  plat,
			Host:      normHost,
			Label:     label,
			Username:  user,
			Password:  input.Password,
			IsDefault: isDef,
			UpdatedAt: now,
		}
		c.data.PlatformAccounts = append(c.data.PlatformAccounts, entry)
		c.ensurePlatformDefaultsLocked()
		if err := c.saveLocked(); err != nil {
			return nil, err
		}
		return c.sortedPlatformAccountsCopyLocked(), nil
	}

	// 修改已有平台账号
	targetIdx := -1
	for i := range c.data.PlatformAccounts {
		if c.data.PlatformAccounts[i].ID == id {
			targetIdx = i
			break
		}
	}
	if targetIdx < 0 {
		return nil, errors.New("未找到指定的平台账号，可能已被删除")
	}

	prev := c.data.PlatformAccounts[targetIdx]
	nextPass := input.Password
	if nextPass == "" {
		nextPass = prev.Password
	}
	if nextPass == "" {
		return nil, errors.New("密码或访问令牌 (Token) 不能为空")
	}

	if input.IsDefault {
		for i := range c.data.PlatformAccounts {
			if c.data.PlatformAccounts[i].Platform == plat && i != targetIdx {
				c.data.PlatformAccounts[i].IsDefault = false
			}
		}
	}

	c.data.PlatformAccounts[targetIdx] = PlatformAccount{
		ID:        prev.ID,
		Platform:  plat,
		Host:      normHost,
		Label:     label,
		Username:  user,
		Password:  nextPass,
		IsDefault: input.IsDefault || (prev.IsDefault && prev.Platform == plat),
		UpdatedAt: now,
	}

	// 若用户在统一账号管理中轮换更新了该账号的密码/令牌，同步刷新使用完全相同旧凭证的已存记录
	if prev.Username != "" && prev.Password != "" && (prev.Username != user || prev.Password != nextPass) {
		for k, auth := range c.data.ByRepoRemote {
			if auth.Username == prev.Username && auth.Password == prev.Password {
				c.data.ByRepoRemote[k] = GitAuth{Username: user, Password: nextPass}
			}
		}
		for hk, auth := range c.data.ByHost {
			if auth.Username == prev.Username && auth.Password == prev.Password {
				c.data.ByHost[hk] = GitAuth{Username: user, Password: nextPass}
			}
		}
	}

	c.ensurePlatformDefaultsLocked()
	if err := c.saveLocked(); err != nil {
		return nil, err
	}
	return c.sortedPlatformAccountsCopyLocked(), nil
}

// DeletePlatformAccount 删除指定 ID 的统一远程平台账号
func (c *CredentialStore) DeletePlatformAccount(accountID string) ([]PlatformAccount, error) {
	c.mu.Lock()
	defer c.mu.Unlock()

	id := strings.TrimSpace(accountID)
	if id == "" {
		return nil, errors.New("账号 ID 不能为空")
	}

	filtered := make([]PlatformAccount, 0, len(c.data.PlatformAccounts))
	found := false
	for _, item := range c.data.PlatformAccounts {
		if item.ID == id {
			found = true
			continue
		}
		filtered = append(filtered, item)
	}
	if !found {
		return nil, errors.New("未找到要删除的平台账号")
	}

	c.data.PlatformAccounts = filtered
	c.ensurePlatformDefaultsLocked()
	if err := c.saveLocked(); err != nil {
		return nil, err
	}
	return c.sortedPlatformAccountsCopyLocked(), nil
}

// SetDefaultPlatformAccount 将指定账号设为所属平台的默认首选账号
func (c *CredentialStore) SetDefaultPlatformAccount(accountID string) ([]PlatformAccount, error) {
	c.mu.Lock()
	defer c.mu.Unlock()

	id := strings.TrimSpace(accountID)
	targetPlat := ""
	for i := range c.data.PlatformAccounts {
		if c.data.PlatformAccounts[i].ID == id {
			targetPlat = c.data.PlatformAccounts[i].Platform
			break
		}
	}
	if targetPlat == "" {
		return nil, errors.New("未找到指定的平台账号")
	}

	for i := range c.data.PlatformAccounts {
		if c.data.PlatformAccounts[i].Platform == targetPlat {
			c.data.PlatformAccounts[i].IsDefault = (c.data.PlatformAccounts[i].ID == id)
		}
	}
	if err := c.saveLocked(); err != nil {
		return nil, err
	}
	return c.sortedPlatformAccountsCopyLocked(), nil
}

func (c *CredentialStore) matchPlatformAccountLocked(remoteURL string) *GitAuth {
	if len(c.data.PlatformAccounts) == 0 {
		return nil
	}
	u := strings.TrimSpace(remoteURL)
	if !strings.HasPrefix(u, "http://") && !strings.HasPrefix(u, "https://") {
		return nil
	}
	parsed, err := url.Parse(u)
	if err != nil || parsed.Host == "" {
		return nil
	}
	urlHost := strings.ToLower(parsed.Host)
	urlHostname := strings.ToLower(parsed.Hostname())

	// 1. 优先精确匹配显式配置了自定义 Host 的统一平台账号（默认账号优先）
	var hostFallback *GitAuth
	for _, acc := range c.data.PlatformAccounts {
		if acc.Host == "" || (acc.Username == "" && acc.Password == "") {
			continue
		}
		if acc.Host == urlHost || acc.Host == urlHostname {
			auth := GitAuth{Username: acc.Username, Password: acc.Password}
			if acc.IsDefault {
				return &auth
			}
			if hostFallback == nil {
				hostFallback = &auth
			}
		}
	}
	if hostFallback != nil {
		return hostFallback
	}

	// 2. 按平台类型匹配（GitHub / Gitee / GitLab / Gitea / Codeup / GitCode 等标准平台）
	plat := detectRemotePlatform(u)
	if plat == "" || plat == "Git" || plat == "Local" {
		return nil
	}
	var platFallback *GitAuth
	for _, acc := range c.data.PlatformAccounts {
		if acc.Platform != plat || (acc.Username == "" && acc.Password == "") {
			continue
		}
		// 若该账号限定了特定私有域名且与当前 URL 域名不一致，则不跨私有实例混用
		if acc.Host != "" && acc.Host != urlHost && acc.Host != urlHostname {
			continue
		}
		auth := GitAuth{Username: acc.Username, Password: acc.Password}
		if acc.IsDefault {
			return &auth
		}
		if platFallback == nil {
			platFallback = &auth
		}
	}
	return platFallback
}

// MatchPlatformAccountForURL 根据远程 HTTP/HTTPS URL 匹配统一平台账号库中的首选凭证
func (c *CredentialStore) MatchPlatformAccountForURL(remoteURL string) *GitAuth {
	c.mu.RLock()
	defer c.mu.RUnlock()
	return c.matchPlatformAccountLocked(remoteURL)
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
// 1. 优先精确匹配 (repoPath + remoteName) 专属凭证（保障多平台或多账号绑定各自使用所选账号令牌）；
// 2. 若指定了远程 HTTP/HTTPS URL，优先匹配统一平台账号管理中的对应域名/平台默认账号，其次按同域名 (scheme://host) 匹配已存凭证，严禁跨平台串发凭证；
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
		if matched := c.matchPlatformAccountLocked(remoteURL); matched != nil {
			cp := *matched
			return &cp
		}
		if auth, ok := c.data.ByHost[hostKey]; ok {
			if auth.Username != "" || auth.Password != "" {
				cp := auth
				return &cp
			}
		}
		// 已知目标域名但无该域名凭证：绝不将其他域名的密码串发过去，避免跨平台凭证泄露与 401 报错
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

// ==================== Wails 服务公开接口：远程源平台账号统一管理 ====================

// ListPlatformAccounts 获取统一管理的全部远程代码托管平台账号列表
func (s *GitService) ListPlatformAccounts() ([]PlatformAccount, error) {
	if s.creds == nil {
		return []PlatformAccount{}, nil
	}
	return s.creds.ListPlatformAccounts(), nil
}

// SavePlatformAccount 添加或修改远程平台账号（input.ID 为空时新增，非空时修改）
func (s *GitService) SavePlatformAccount(input PlatformAccountInput) ([]PlatformAccount, error) {
	if s.creds == nil {
		return nil, errors.New("凭证存储尚未初始化")
	}
	return s.creds.SavePlatformAccount(input)
}

// DeletePlatformAccount 删除指定 ID 的远程平台账号
func (s *GitService) DeletePlatformAccount(accountID string) ([]PlatformAccount, error) {
	if s.creds == nil {
		return nil, errors.New("凭证存储尚未初始化")
	}
	return s.creds.DeletePlatformAccount(accountID)
}

// SetDefaultPlatformAccount 将指定平台账号设为所属平台的默认首选填充账号
func (s *GitService) SetDefaultPlatformAccount(accountID string) ([]PlatformAccount, error) {
	if s.creds == nil {
		return nil, errors.New("凭证存储尚未初始化")
	}
	return s.creds.SetDefaultPlatformAccount(accountID)
}
