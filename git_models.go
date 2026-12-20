package main

// RepoInfo 表示工作台中已添加的一个 Git 仓库及其摘要状态
type RepoInfo struct {
	ID            string `json:"id"`
	Name          string `json:"name"`
	Path          string `json:"path"`
	Group         string `json:"group"`
	Starred       bool   `json:"starred"`
	LastOpenedAt  string `json:"lastOpenedAt"`
	Exists        bool   `json:"exists"`
	CurrentBranch string `json:"currentBranch"`
	Ahead         int    `json:"ahead"`
	Behind        int    `json:"behind"`
	ChangedCount  int    `json:"changedCount"`
	ConflictCount int    `json:"conflictCount"`
	StashCount    int    `json:"stashCount"`
	State         string `json:"state"` // NORMAL | MERGING | REBASING | CHERRY_PICKING | REVERTING | BISECTING
	LastCommitMsg string `json:"lastCommitMsg"`
	LastCommitAt  string `json:"lastCommitAt"`
}

// ScanProgressEvent 表示批量扫描工作空间仓库时的实时进度事件
type ScanProgressEvent struct {
	Phase           string `json:"phase"` // discovering | importing | done
	Current         int    `json:"current"`
	Total           int    `json:"total"`
	DiscoveredCount int    `json:"discoveredCount"`
	CurrentPath     string `json:"currentPath"`
	RepoName        string `json:"repoName"`
	Message         string `json:"message"`
}

// FileChange 表示工作区或暂存区中的单个文件变更
type FileChange struct {
	Path       string `json:"path"`
	OldPath    string `json:"oldPath,omitempty"`
	IndexCode  string `json:"indexCode"`
	WorkCode   string `json:"workCode"`
	StageArea  string `json:"stageArea"` // staged | unstaged | untracked | conflicted
	StatusText string `json:"statusText"`
	IsDir      bool   `json:"isDir"`
}

// RepoStatus 表示当前活动仓库的完整实时状态
type RepoStatus struct {
	RepoPath       string       `json:"repoPath"`
	RepoName       string       `json:"repoName"`
	CurrentBranch  string       `json:"currentBranch"`
	HeadHash       string       `json:"headHash"`
	Detached       bool         `json:"detached"`
	Upstream       string       `json:"upstream"`
	Ahead          int          `json:"ahead"`
	Behind         int          `json:"behind"`
	State          string       `json:"state"`
	StateDetail    string       `json:"stateDetail"`
	Staged         []FileChange `json:"staged"`
	Unstaged       []FileChange `json:"unstaged"`
	Untracked      []FileChange `json:"untracked"`
	Conflicted     []FileChange `json:"conflicted"`
	StashCount     int          `json:"stashCount"`
	HasInitialHead bool         `json:"hasInitialHead"`
}

// DiffLine 表示 Diff 代码块中的单行
type DiffLine struct {
	Type    string `json:"type"` // context | add | del | meta
	Content string `json:"content"`
	OldLine int    `json:"oldLine"`
	NewLine int    `json:"newLine"`
}

// DiffHunk 表示可独立暂存、取消暂存或丢弃的单个差异代码块
type DiffHunk struct {
	Index      int        `json:"index"`
	Header     string     `json:"header"`
	OldStart   int        `json:"oldStart"`
	OldLines   int        `json:"oldLines"`
	NewStart   int        `json:"newStart"`
	NewLines   int        `json:"newLines"`
	Section    string     `json:"section"`
	Lines      []DiffLine `json:"lines"`
	RawPatch   string     `json:"rawPatch"`
	AddedCnt   int        `json:"addedCnt"`
	DeletedCnt int        `json:"deletedCnt"`
}

// ConflictBlock 表示冲突文件中的单处冲突点（<<<<<<< ... ======= ... >>>>>>>）
type ConflictBlock struct {
	Index       int      `json:"index"`
	StartLine   int      `json:"startLine"`
	EndLine     int      `json:"endLine"`
	OursLabel   string   `json:"oursLabel"`
	TheirsLabel string   `json:"theirsLabel"`
	OursLines   []string `json:"oursLines"`
	BaseLines   []string `json:"baseLines"`
	TheirsLines []string `json:"theirsLines"`
}

// FileDiffResult 表示单文件的结构化 Diff 结果（含合并冲突块解析详情）
type FileDiffResult struct {
	FilePath         string          `json:"filePath"`
	OldPath          string          `json:"oldPath"`
	IsBinary         bool            `json:"isBinary"`
	IsNew            bool            `json:"isNew"`
	IsDeleted        bool            `json:"isDeleted"`
	IsDirectory      bool            `json:"isDirectory"`
	DirectorySummary string          `json:"directorySummary"`
	IsConflicted     bool            `json:"isConflicted"`
	ConflictSummary  string          `json:"conflictSummary"`
	ConflictContent  string          `json:"conflictContent"`
	OursContent      string          `json:"oursContent"`
	TheirsContent    string          `json:"theirsContent"`
	HasOursStage     bool            `json:"hasOursStage"`
	HasTheirsStage   bool            `json:"hasTheirsStage"`
	Conflicts        []ConflictBlock `json:"conflicts"`
	RawDiff          string          `json:"rawDiff"`
	FileHeader       string          `json:"fileHeader"`
	Hunks            []DiffHunk      `json:"hunks"`
	Additions        int             `json:"additions"`
	Deletions        int             `json:"deletions"`
}

// CommitRefBadge 表示挂载在某个提交上的引用标签（分支、远程分支、Tag、HEAD）
type CommitRefBadge struct {
	Name      string `json:"name"`
	ShortName string `json:"shortName"`
	Type      string `json:"type"` // head | branch | remote | tag | stash
	IsCurrent bool   `json:"isCurrent"`
}

// GraphEdge 表示提交树当前行到下一行的轨道连线
type GraphEdge struct {
	FromLane   int    `json:"fromLane"`
	ToLane     int    `json:"toLane"`
	ColorIndex int    `json:"colorIndex"`
	EdgeType   string `json:"edgeType"` // straight | merge | fork
}

// CommitNode 表示 Git 提交拓扑图谱树中的单个提交节点
type CommitNode struct {
	Hash         string           `json:"hash"`
	ShortHash    string           `json:"shortHash"`
	Parents      []string         `json:"parents"`
	AuthorName   string           `json:"authorName"`
	AuthorEmail  string           `json:"authorEmail"`
	AuthorDate   string           `json:"authorDate"`
	RelativeDate string           `json:"relativeDate"`
	Subject      string           `json:"subject"`
	Body         string           `json:"body"`
	Refs         []CommitRefBadge `json:"refs"`
	Lane         int              `json:"lane"`
	ColorIndex   int              `json:"colorIndex"`
	MaxLanes     int              `json:"maxLanes"`
	Edges        []GraphEdge      `json:"edges"`
	IsMerge      bool             `json:"isMerge"`
}

// CommitFileStat 表示某次提交中变更的文件项
type CommitFileStat struct {
	Path      string `json:"path"`
	OldPath   string `json:"oldPath,omitempty"`
	Status    string `json:"status"` // A | M | D | R | C
	Additions int    `json:"additions"`
	Deletions int    `json:"deletions"`
}

// CommitDetail 表示选中提交后的完整详情与变更文件清单
type CommitDetail struct {
	Hash         string           `json:"hash"`
	ShortHash    string           `json:"shortHash"`
	Parents      []string         `json:"parents"`
	AuthorName   string           `json:"authorName"`
	AuthorEmail  string           `json:"authorEmail"`
	AuthorDate   string           `json:"authorDate"`
	Committer    string           `json:"committer"`
	CommitDate   string           `json:"commitDate"`
	Subject      string           `json:"subject"`
	Body         string           `json:"body"`
	Refs         []CommitRefBadge `json:"refs"`
	Files        []CommitFileStat `json:"files"`
	TotalAdded   int              `json:"totalAdded"`
	TotalDeleted int              `json:"totalDeleted"`
}

// BranchInfo 表示本地或远程分支详情
type BranchInfo struct {
	Name             string `json:"name"`
	FullName         string `json:"fullName"`
	IsRemote         bool   `json:"isRemote"`
	RemoteName       string `json:"remoteName"`
	IsCurrent        bool   `json:"isCurrent"`
	Upstream         string `json:"upstream"`
	Ahead            int    `json:"ahead"`
	Behind           int    `json:"behind"`
	UncommittedCount int    `json:"uncommittedCount"`
	WorktreePath     string `json:"worktreePath,omitempty"`
	LastHash         string `json:"lastHash"`
	LastSubject      string `json:"lastSubject"`
	LastCommitAge    string `json:"lastCommitAge"`
}

// BranchCompareCommit 表示分支对比中的简要提交项
type BranchCompareCommit struct {
	Hash         string `json:"hash"`
	ShortHash    string `json:"shortHash"`
	AuthorName   string `json:"authorName"`
	RelativeDate string `json:"relativeDate"`
	Subject      string `json:"subject"`
	Direction    string `json:"direction"` // incoming (在目标分支) | outgoing (在当前分支)
}

// BranchCompareResult 表示目标分支与当前分支的差异对比结果
type BranchCompareResult struct {
	CurrentBranch string                `json:"currentBranch"`
	TargetBranch  string                `json:"targetBranch"`
	AheadCount    int                   `json:"aheadCount"`  // 目标分支领先当前分支的提交数
	BehindCount   int                   `json:"behindCount"` // 目标分支落后当前分支的提交数
	Commits       []BranchCompareCommit `json:"commits"`
	Files         []CommitFileStat      `json:"files"`
	TotalAdded    int                   `json:"totalAdded"`
	TotalDeleted  int                   `json:"totalDeleted"`
}

// PullRequestInfo 表示从远程源自动推导出的拉取请求创建链接信息
type PullRequestInfo struct {
	Provider     string `json:"provider"` // GitHub | GitLab | Gitee | Bitbucket | Gitea | Custom
	RemoteName   string `json:"remoteName"`
	WebBaseURL   string `json:"webBaseUrl"`
	CreateURL    string `json:"createUrl"`
	SourceBranch string `json:"sourceBranch"`
	TargetBranch string `json:"targetBranch"`
}

// RemoteInfo 表示远程仓库源配置、平台标识、认证摘要及多源同步推送绑定状态
type RemoteInfo struct {
	Name        string   `json:"name"`
	FetchURL    string   `json:"fetchUrl"`
	PushURL     string   `json:"pushUrl"`
	PushURLs    []string `json:"pushUrls,omitempty"`
	Username    string   `json:"username"`
	HasPassword bool     `json:"hasPassword"`
	AuthMode    string   `json:"authMode"` // https-auth | https-anon | ssh
	Platform    string   `json:"platform"` // GitHub | Gitee | GitLab | Bitbucket | Gitea | Codeup | GitCode | Git
	SyncPush    bool     `json:"syncPush"` // 是否已绑定参与多远程源同时推送
}

// RemoteBindInput 表示添加或批量绑定多平台远程源的输入项
type RemoteBindInput struct {
	Name     string `json:"name"`
	URL      string `json:"url"`
	Username string `json:"username"`
	Password string `json:"password"`
	SyncPush bool   `json:"syncPush"`
}

// PlatformAccount 表示统一管理的远程代码托管平台账号（支持同一平台配置多个账号供下拉选择）
type PlatformAccount struct {
	ID        string `json:"id"`
	Platform  string `json:"platform"`  // GitHub | Gitee | GitLab | Gitea | Codeup | GitCode | Bitbucket | Coding | Codeberg | CNB | Custom
	Host      string `json:"host"`      // 可选自定义域名（如 gitlab.company.com）
	Label     string `json:"label"`     // 可选账号备注/别名（如“个人主号”、“公司研发”）
	Username  string `json:"username"`  // 平台账号（用户名 / 邮箱）
	Password  string `json:"password"`  // 密码或个人访问令牌 (PAT Token)
	IsDefault bool   `json:"isDefault"` // 是否为该平台默认填充账号
	UpdatedAt string `json:"updatedAt"` // 最后更新时间
}

// PlatformAccountInput 表示新增或修改统一平台账号的输入结构
type PlatformAccountInput struct {
	ID        string `json:"id"`
	Platform  string `json:"platform"`
	Host      string `json:"host"`
	Label     string `json:"label"`
	Username  string `json:"username"`
	Password  string `json:"password"`
	IsDefault bool   `json:"isDefault"`
}

// RemotePushDetail 表示多远程源同时推送或连通性检测中单个目标远程源的执行详情
type RemotePushDetail struct {
	Remote         string `json:"remote"`
	Platform       string `json:"platform"`
	PushURL        string `json:"pushUrl"`
	LocalBranch    string `json:"localBranch"`
	RemoteBranch   string `json:"remoteBranch"`
	Success        bool   `json:"success"`
	Output         string `json:"output"`
	Error          string `json:"error,omitempty"`
	NonFastForward bool   `json:"nonFastForward,omitempty"`
	DurationMs     int64  `json:"durationMs"`
}

// MultiPushResult 表示一次性同时推送到多个已绑定远程源的汇总结果
type MultiPushResult struct {
	LocalBranch string             `json:"localBranch"`
	Total       int                `json:"total"`
	Succeeded   int                `json:"succeeded"`
	Failed      int                `json:"failed"`
	Summary     string             `json:"summary"`
	Results     []RemotePushDetail `json:"results"`
}

// StashInfo 表示一条 Git 储藏记录
type StashInfo struct {
	Index        int    `json:"index"`
	Ref          string `json:"ref"` // 储藏索引引用名称
	Branch       string `json:"branch"`
	Message      string `json:"message"`
	Hash         string `json:"hash"`
	RelativeDate string `json:"relativeDate"`
}

// TagInfo 表示一个本地标签
type TagInfo struct {
	Name         string `json:"name"`
	Hash         string `json:"hash"`
	TargetHash   string `json:"targetHash"`
	IsAnnotated  bool   `json:"isAnnotated"`
	Message      string `json:"message"`
	Tagger       string `json:"tagger"`
	CreationDate string `json:"creationDate"`
}

// ReflogEntry 表示 Git 引用历史记录（防误删时光机）
type ReflogEntry struct {
	Index        int    `json:"index"`
	Hash         string `json:"hash"`
	ShortHash    string `json:"shortHash"`
	Selector     string `json:"selector"` // 引用日志选择器名称
	Action       string `json:"action"`   // commit, reset, checkout, merge, rebase...
	Message      string `json:"message"`
	RelativeDate string `json:"relativeDate"`
}

// RepoTreeEntry 表示仓库内某个路径的文件或目录项
type RepoTreeEntry struct {
	Path string `json:"path"`
	Name string `json:"name"`
	Type string `json:"type"` // blob | tree | commit(submodule)
	Mode string `json:"mode"`
	Hash string `json:"hash"`
	Size int64  `json:"size"`
}

// BlameLine 表示单行代码溯源信息
type BlameLine struct {
	LineNo      int    `json:"lineNo"`
	Hash        string `json:"hash"`
	ShortHash   string `json:"shortHash"`
	Author      string `json:"author"`
	AuthorEmail string `json:"authorEmail"`
	Date        string `json:"date"`
	Summary     string `json:"summary"`
	Content     string `json:"content"`
}

// WorktreeInfo 表示 Git 多工作树条目
type WorktreeInfo struct {
	Path     string `json:"path"`
	Head     string `json:"head"`
	Branch   string `json:"branch"`
	IsBare   bool   `json:"isBare"`
	Detached bool   `json:"detached"`
	Locked   bool   `json:"locked"`
	IsMain   bool   `json:"isMain"`
}

// SubmoduleInfo 表示子模块信息
type SubmoduleInfo struct {
	Name   string `json:"name"`
	Path   string `json:"path"`
	Hash   string `json:"hash"`
	Status string `json:"status"` // initialized | uninitialized | modified | conflict
	URL    string `json:"url"`
	Branch string `json:"branch"`
}

// GitConfigItem 表示 Git 配置项
type GitConfigItem struct {
	Key   string `json:"key"`
	Value string `json:"value"`
	Scope string `json:"scope"` // local | global
}

// CommandLogEntry 表示执行过的每一条底层 Git 命令审计日志
type CommandLogEntry struct {
	ID         int64  `json:"id"`
	Timestamp  string `json:"timestamp"`
	RepoPath   string `json:"repoPath"`
	Command    string `json:"command"`
	DurationMs int64  `json:"durationMs"`
	ExitCode   int    `json:"exitCode"`
	Output     string `json:"output"`
	Success    bool   `json:"success"`
}

// CommitOptions 提交参数选项
type CommitOptions struct {
	Message    string `json:"message"`
	Amend      bool   `json:"amend"`
	AllowEmpty bool   `json:"allowEmpty"`
	NoVerify   bool   `json:"noVerify"`
	Signoff    bool   `json:"signoff"`
	PushAfter  bool   `json:"pushAfter"`
}

// CloneOptions 克隆仓库参数选项（支持私有仓库账号密码或令牌认证）
type CloneOptions struct {
	URL               string `json:"url"`
	TargetDir         string `json:"targetDir"`
	Branch            string `json:"branch"`
	Depth             int    `json:"depth"`
	RecurseSubmodules bool   `json:"recurseSubmodules"`
	Group             string `json:"group"`
	Username          string `json:"username"`
	Password          string `json:"password"`
}

// InitOptions 初始化新仓库参数选项
type InitOptions struct {
	Path              string `json:"path"`
	DefaultBranch     string `json:"defaultBranch"`
	GitignoreTemplate string `json:"gitignoreTemplate"`
	CreateReadme      bool   `json:"createReadme"`
	InitialCommit     bool   `json:"initialCommit"`
	Group             string `json:"group"`
}

// PullOptions 拉取参数选项
type PullOptions struct {
	Remote    string `json:"remote"`
	Branch    string `json:"branch"`
	Rebase    bool   `json:"rebase"`
	Autostash bool   `json:"autostash"`
}

// PushOptions 推送参数选项（支持单远程源推送与多绑定远程源同时推送）
type PushOptions struct {
	Remote         string   `json:"remote"`
	Remotes        []string `json:"remotes,omitempty"`
	Branch         string   `json:"branch"`
	SetUpstream    bool     `json:"setUpstream"`
	ForceWithLease bool     `json:"forceWithLease"`
	PushTags       bool     `json:"pushTags"`
	SkipTags       bool     `json:"skipTags,omitempty"`
	SingleRemote   bool     `json:"singleRemote,omitempty"`
}

// LogQueryOptions 提交图谱查询筛选条件
type LogQueryOptions struct {
	Ref      string `json:"ref"` // 空字符串或 "--all" 表示所有分支
	MaxCount int    `json:"maxCount"`
	Skip     int    `json:"skip"`
	Search   string `json:"search"`
	Author   string `json:"author"`
	FilePath string `json:"filePath"`
	AllRefs  bool   `json:"allRefs"`
}
