export type RepoStateType =
  | "NORMAL"
  | "MERGING"
  | "REBASING"
  | "CHERRY_PICKING"
  | "REVERTING"
  | "BISECTING";

export interface RepoInfo {
  id: string;
  name: string;
  path: string;
  group: string;
  starred: boolean;
  lastOpenedAt: string;
  exists: boolean;
  currentBranch: string;
  ahead: number;
  behind: number;
  changedCount: number;
  conflictCount: number;
  stashCount: number;
  state: RepoStateType | string;
  lastCommitMsg: string;
  lastCommitAt: string;
}

export interface ScanProgressEvent {
  phase: "discovering" | "importing" | "done" | string;
  current: number;
  total: number;
  discoveredCount: number;
  currentPath: string;
  repoName: string;
  message: string;
}

export interface FileChange {
  path: string;
  oldPath?: string;
  indexCode: string;
  workCode: string;
  stageArea: "staged" | "unstaged" | "untracked" | "conflicted";
  statusText: string;
  isDir?: boolean;
}

export interface RepoStatus {
  repoPath: string;
  repoName: string;
  currentBranch: string;
  headHash: string;
  detached: boolean;
  upstream: string;
  ahead: number;
  behind: number;
  state: RepoStateType | string;
  stateDetail: string;
  staged: FileChange[];
  unstaged: FileChange[];
  untracked: FileChange[];
  conflicted: FileChange[];
  stashCount: number;
  hasInitialHead: boolean;
}

export interface DiffLine {
  type: "context" | "add" | "del" | "meta";
  content: string;
  oldLine: number;
  newLine: number;
}

export interface DiffHunk {
  index: number;
  header: string;
  oldStart: number;
  oldLines: number;
  newStart: number;
  newLines: number;
  section: string;
  lines: DiffLine[];
  rawPatch: string;
  addedCnt: number;
  deletedCnt: number;
}

export interface ConflictBlock {
  index: number;
  startLine: number;
  endLine: number;
  oursLabel: string;
  theirsLabel: string;
  oursLines: string[];
  baseLines: string[];
  theirsLines: string[];
}

export interface FileDiffResult {
  filePath: string;
  oldPath: string;
  isBinary: boolean;
  isNew: boolean;
  isDeleted: boolean;
  isDirectory?: boolean;
  directorySummary?: string;
  isConflicted?: boolean;
  conflictSummary?: string;
  conflictContent?: string;
  oursContent?: string;
  theirsContent?: string;
  hasOursStage?: boolean;
  hasTheirsStage?: boolean;
  conflicts?: ConflictBlock[];
  rawDiff: string;
  fileHeader: string;
  hunks: DiffHunk[];
  additions: number;
  deletions: number;
}

export interface CommitRefBadge {
  name: string;
  shortName: string;
  type: "head" | "branch" | "remote" | "tag" | "stash";
  isCurrent: boolean;
}

export interface GraphEdge {
  fromLane: number;
  toLane: number;
  colorIndex: number;
  edgeType: "straight" | "merge" | "fork";
}

export interface CommitNode {
  hash: string;
  shortHash: string;
  parents: string[];
  authorName: string;
  authorEmail: string;
  authorDate: string;
  relativeDate: string;
  subject: string;
  body: string;
  refs: CommitRefBadge[];
  lane: number;
  colorIndex: number;
  maxLanes: number;
  edges: GraphEdge[];
  isMerge: boolean;
}

export interface CommitFileStat {
  path: string;
  oldPath?: string;
  status: string;
  additions: number;
  deletions: number;
}

export interface CommitDetail {
  hash: string;
  shortHash: string;
  parents: string[];
  authorName: string;
  authorEmail: string;
  authorDate: string;
  committer: string;
  commitDate: string;
  subject: string;
  body: string;
  refs: CommitRefBadge[];
  files: CommitFileStat[];
  totalAdded: number;
  totalDeleted: number;
}

export interface BranchInfo {
  name: string;
  fullName: string;
  isRemote: boolean;
  remoteName: string;
  isCurrent: boolean;
  upstream: string;
  ahead: number;
  behind: number;
  uncommittedCount: number;
  worktreePath?: string;
  lastHash: string;
  lastSubject: string;
  lastCommitAge: string;
}

export interface BranchCompareCommit {
  hash: string;
  shortHash: string;
  authorName: string;
  relativeDate: string;
  subject: string;
  direction: "incoming" | "outgoing" | string;
}

export interface BranchCompareResult {
  currentBranch: string;
  targetBranch: string;
  aheadCount: number;
  behindCount: number;
  commits: BranchCompareCommit[];
  files: CommitFileStat[];
  totalAdded: number;
  totalDeleted: number;
}

export interface PullRequestInfo {
  provider: string;
  remoteName: string;
  webBaseUrl: string;
  createUrl: string;
  sourceBranch: string;
  targetBranch: string;
}

export interface RemoteInfo {
  name: string;
  fetchUrl: string;
  pushUrl: string;
  pushUrls?: string[];
  username: string;
  hasPassword: boolean;
  authMode: "https-auth" | "https-anon" | "ssh" | string;
  platform?: string;
  syncPush?: boolean;
}

export interface RemoteBindInput {
  name: string;
  url: string;
  username: string;
  password: string;
  syncPush: boolean;
}

export interface PlatformAccount {
  id: string;
  platform: string;
  host: string;
  label: string;
  username: string;
  password: string;
  isDefault: boolean;
  updatedAt: string;
}

export interface PlatformAccountInput {
  id?: string;
  platform: string;
  host?: string;
  label?: string;
  username: string;
  password: string;
  isDefault?: boolean;
}

export interface RemotePushDetail {
  remote: string;
  platform: string;
  pushUrl: string;
  localBranch: string;
  remoteBranch: string;
  success: boolean;
  output: string;
  error?: string;
  nonFastForward?: boolean;
  durationMs: number;
}

export interface MultiPushResult {
  localBranch: string;
  total: number;
  succeeded: number;
  failed: number;
  summary: string;
  results: RemotePushDetail[];
}

export interface StashInfo {
  index: number;
  ref: string;
  branch: string;
  message: string;
  hash: string;
  relativeDate: string;
}

export interface TagInfo {
  name: string;
  hash: string;
  targetHash: string;
  isAnnotated: boolean;
  message: string;
  tagger: string;
  creationDate: string;
}

export interface ReflogEntry {
  index: number;
  hash: string;
  shortHash: string;
  selector: string;
  action: string;
  message: string;
  relativeDate: string;
}

export interface RepoTreeEntry {
  path: string;
  name: string;
  type: "blob" | "tree" | "commit" | string;
  mode: string;
  hash: string;
  size: number;
}

export interface BlameLine {
  lineNo: number;
  hash: string;
  shortHash: string;
  author: string;
  authorEmail: string;
  date: string;
  summary: string;
  content: string;
}

export interface WorktreeInfo {
  path: string;
  head: string;
  branch: string;
  isBare: boolean;
  detached: boolean;
  locked: boolean;
  isMain: boolean;
}

export interface SubmoduleInfo {
  name: string;
  path: string;
  hash: string;
  status: string;
  url: string;
  branch: string;
}

export interface GitConfigItem {
  key: string;
  value: string;
  scope: "local" | "global";
}

export interface CommandLogEntry {
  id: number;
  timestamp: string;
  repoPath: string;
  command: string;
  durationMs: number;
  exitCode: number;
  output: string;
  success: boolean;
}

export interface CommitOptions {
  message: string;
  amend: boolean;
  allowEmpty: boolean;
  noVerify: boolean;
  signoff: boolean;
  pushAfter: boolean;
}

export interface CloneOptions {
  url: string;
  targetDir: string;
  branch: string;
  depth: number;
  recurseSubmodules: boolean;
  group: string;
  username: string;
  password: string;
}

export interface InitOptions {
  path: string;
  defaultBranch: string;
  gitignoreTemplate: string;
  createReadme: boolean;
  initialCommit: boolean;
  group: string;
}

export interface PullOptions {
  remote: string;
  branch: string;
  rebase: boolean;
  autostash: boolean;
}

export interface PushOptions {
  remote: string;
  remotes?: string[];
  branch: string;
  setUpstream: boolean;
  forceWithLease: boolean;
  pushTags: boolean;
  skipTags?: boolean;
  singleRemote?: boolean;
}

export interface LogQueryOptions {
  ref: string;
  maxCount: number;
  skip: number;
  search: string;
  author: string;
  filePath: string;
  allRefs: boolean;
}

export type MainTabKey =
  | "changes"
  | "graph"
  | "files"
  | "stash-tags"
  | "toolbox";
