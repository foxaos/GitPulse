import "@wailsio/runtime";
import { Call, Events } from "@wailsio/runtime";
import { GitService } from "../../bindings/gitpulse";
import type {
  BlameLine,
  BranchCompareResult,
  BranchInfo,
  CloneOptions,
  CommandLogEntry,
  CommitDetail,
  CommitNode,
  CommitOptions,
  FileDiffResult,
  GitConfigItem,
  InitOptions,
  LogQueryOptions,
  MultiPushResult,
  PlatformAccount,
  PlatformAccountInput,
  PullOptions,
  PullRequestInfo,
  PushOptions,
  ReflogEntry,
  RemoteBindInput,
  RemoteInfo,
  RemotePushDetail,
  RepoInfo,
  RepoStatus,
  RepoTreeEntry,
  StashInfo,
  SubmoduleInfo,
  TagInfo,
  WorktreeInfo,
} from "../types/git";

// 类型安全的 Wails v3.1 服务封装层
const rawSvc = GitService as Record<string, (...args: any[]) => Promise<any>>;

function isUnknownBoundMethodError(err: unknown): boolean {
  const msg = extractErrorMessage(err).toLowerCase();
  return (
    msg.includes("unknown bound method") ||
    msg.includes("bound method") ||
    msg.includes("not a function")
  );
}

function quoteGitCliArg(val: string): string {
  return `"${val.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
}

function chunkStringArray(items: string[], maxItems = 60, maxChars = 6000): string[][] {
  const chunks: string[][] = [];
  let cur: string[] = [];
  let chars = 0;
  for (const item of items) {
    const clean = item.replace(/\/+$/, "").trim();
    if (!clean) continue;
    if (cur.length > 0 && (cur.length >= maxItems || chars + clean.length + 4 > maxChars)) {
      chunks.push(cur);
      cur = [];
      chars = 0;
    }
    cur.push(clean);
    chars += clean.length + 4;
  }
  if (cur.length > 0) chunks.push(cur);
  return chunks;
}

async function appendRulesToRepoGitIgnoreFallback(
  repoPath: string,
  patterns: string[]
): Promise<void> {
  const existing: string = (await rawSvc.GetGitIgnore(repoPath)) || "";
  const existingSet = new Set<string>();
  for (const line of existing.replace(/\r\n/g, "\n").split("\n")) {
    const t = line.trim();
    if (t) existingSet.add(t);
  }
  const toAdd: string[] = [];
  for (const p of patterns) {
    const t = p.trim();
    if (t && !existingSet.has(t)) {
      existingSet.add(t);
      toAdd.push(t);
    }
  }
  if (toAdd.length === 0) return;
  let next = existing;
  if (next.length > 0 && !next.endsWith("\n")) {
    next += "\n";
  }
  next += toAdd.map((r) => `${r}\n`).join("");
  await rawSvc.SaveGitIgnore(repoPath, next);
}

const FALLBACK_ACCOUNTS_KEY = "gitpulse.platformAccounts.v1";

function readFallbackPlatformAccounts(): PlatformAccount[] {
  try {
    const raw = localStorage.getItem(FALLBACK_ACCOUNTS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeFallbackPlatformAccounts(list: PlatformAccount[]): PlatformAccount[] {
  const byPlat = new Map<string, boolean>();
  for (const item of list) {
    if (item.isDefault) {
      if (byPlat.get(item.platform)) {
        item.isDefault = false;
      } else {
        byPlat.set(item.platform, true);
      }
    }
  }
  for (const item of list) {
    if (!byPlat.get(item.platform)) {
      item.isDefault = true;
      byPlat.set(item.platform, true);
    }
  }
  try {
    localStorage.setItem(FALLBACK_ACCOUNTS_KEY, JSON.stringify(list));
  } catch {
    // ignore quota errors
  }
  return list;
}

async function callWithFallback<T>(
  methodName: string,
  args: any[],
  fallback: () => Promise<T>
): Promise<T> {
  try {
    if (typeof rawSvc[methodName] === "function") {
      return await rawSvc[methodName](...args);
    }
  } catch (err) {
    if (!isUnknownBoundMethodError(err)) {
      throw err;
    }
  }

  try {
    return (await Call.ByName(`main.GitService.${methodName}`, ...args)) as T;
  } catch (err) {
    if (!isUnknownBoundMethodError(err)) {
      throw err;
    }
  }

  return fallback();
}

export const gitApi = {
  getGitVersion: (): Promise<string> => rawSvc.GetGitVersion(),
  pickDirectory: (title: string): Promise<string> => rawSvc.PickDirectory(title),
  listRepositories: (): Promise<RepoInfo[]> => rawSvc.ListRepositories(),
  addLocalRepository: (dirPath: string, group: string): Promise<RepoInfo> =>
    rawSvc.AddLocalRepository(dirPath, group),
  scanDirectoryForRepos: (workspaceDir: string, group: string): Promise<RepoInfo[]> =>
    rawSvc.ScanDirectoryForRepos(workspaceDir, group),
  handleDroppedPaths: (paths: string[]): Promise<RepoInfo[]> =>
    rawSvc.HandleDroppedPaths(paths),
  cloneRepository: (opts: CloneOptions): Promise<RepoInfo> => rawSvc.CloneRepository(opts),
  initRepository: (opts: InitOptions): Promise<RepoInfo> => rawSvc.InitRepository(opts),
  markRepositoryOpened: (repoId: string): Promise<void> => rawSvc.MarkRepositoryOpened(repoId),
  updateRepositoryMeta: (
    repoId: string,
    name: string,
    group: string,
    starred: boolean
  ): Promise<void> => rawSvc.UpdateRepositoryMeta(repoId, name, group, starred),
  removeRepository: (repoId: string): Promise<void> => rawSvc.RemoveRepository(repoId),
  fetchAllRepositories: (): Promise<string> => rawSvc.FetchAllRepositories(),

  getCommandLogs: (): Promise<CommandLogEntry[]> => rawSvc.GetCommandLogs(),
  clearCommandLogs: (): Promise<void> => rawSvc.ClearCommandLogs(),
  copyToClipboard: (text: string): Promise<boolean> => rawSvc.CopyToClipboard(text),
  openURLInBrowser: (targetUrl: string): Promise<void> => rawSvc.OpenURLInBrowser(targetUrl),
  openInFileManager: (targetPath: string): Promise<void> => rawSvc.OpenInFileManager(targetPath),
  openInTerminal: (repoPath: string): Promise<void> => rawSvc.OpenInTerminal(repoPath),

  getCommitGraph: (repoPath: string, opts: LogQueryOptions): Promise<CommitNode[]> =>
    rawSvc.GetCommitGraph(repoPath, opts),
  getRepoStatus: (repoPath: string): Promise<RepoStatus> => rawSvc.GetRepoStatus(repoPath),
  getFileDiff: (
    repoPath: string,
    filePath: string,
    stageArea: string,
    ignoreWhitespace: boolean
  ): Promise<FileDiffResult> =>
    rawSvc.GetFileDiff(repoPath, filePath, stageArea, ignoreWhitespace),
  getCommitDetail: (repoPath: string, commitHash: string): Promise<CommitDetail> =>
    rawSvc.GetCommitDetail(repoPath, commitHash),
  getCommitFileDiff: (
    repoPath: string,
    commitHash: string,
    filePath: string
  ): Promise<FileDiffResult> => rawSvc.GetCommitFileDiff(repoPath, commitHash, filePath),

  stageFiles: (repoPath: string, paths: string[]): Promise<void> =>
    rawSvc.StageFiles(repoPath, paths),
  stageAll: (repoPath: string): Promise<void> => rawSvc.StageAll(repoPath),
  stageTracked: (repoPath: string): Promise<void> => rawSvc.StageTracked(repoPath),
  unstageFiles: (repoPath: string, paths: string[]): Promise<void> =>
    rawSvc.UnstageFiles(repoPath, paths),
  unstageAll: (repoPath: string): Promise<void> => rawSvc.UnstageAll(repoPath),
  discardFiles: (
    repoPath: string,
    trackedPaths: string[],
    untrackedPaths: string[]
  ): Promise<void> => rawSvc.DiscardFiles(repoPath, trackedPaths, untrackedPaths),
  cleanUntracked: (repoPath: string): Promise<string> => rawSvc.CleanUntracked(repoPath),
  applyHunkPatch: (
    repoPath: string,
    rawPatch: string,
    action: "stage" | "unstage" | "discard"
  ): Promise<void> => rawSvc.ApplyHunkPatch(repoPath, rawPatch, action),
  resolveConflict: (
    repoPath: string,
    filePath: string,
    strategy: string
  ): Promise<void> => rawSvc.ResolveConflict(repoPath, filePath, strategy),

  getLastCommitMessage: (repoPath: string): Promise<string> =>
    rawSvc.GetLastCommitMessage(repoPath),
  commit: (repoPath: string, opts: CommitOptions): Promise<string> =>
    rawSvc.Commit(repoPath, opts),
  fetch: (repoPath: string, remote: string, prune: boolean): Promise<string> =>
    rawSvc.Fetch(repoPath, remote, prune),
  fetchBranch: (repoPath: string, branchName: string): Promise<string> =>
    rawSvc.FetchBranch(repoPath, branchName),
  pull: (repoPath: string, opts: PullOptions): Promise<string> => rawSvc.Pull(repoPath, opts),
  pullTrackedBranch: (
    repoPath: string,
    localBranch: string,
    rebase: boolean
  ): Promise<string> => rawSvc.PullTrackedBranch(repoPath, localBranch, rebase),
  push: (repoPath: string, opts: PushOptions): Promise<string> => rawSvc.Push(repoPath, opts),
  pushBranchTo: (
    repoPath: string,
    localBranch: string,
    remote: string,
    remoteBranch: string,
    setUpstream: boolean,
    forceWithLease: boolean
  ): Promise<string> =>
    rawSvc.PushBranchTo(
      repoPath,
      localBranch,
      remote,
      remoteBranch,
      setUpstream,
      forceWithLease
    ),

  pushToMultipleRemotes: (
    repoPath: string,
    remotes: string[],
    localBranch: string,
    remoteBranch: string,
    forceWithLease: boolean,
    pushTags: boolean
  ): Promise<MultiPushResult> =>
    callWithFallback(
      "PushToMultipleRemotes",
      [repoPath, remotes, localBranch, remoteBranch, forceWithLease, pushTags],
      async () => {
        const all = (await rawSvc.ListRemotes(repoPath)) as RemoteInfo[];
        const targets =
          remotes.length > 0
            ? all.filter((r) => remotes.includes(r.name))
            : all.filter((r) => r.syncPush !== false);
        const results: RemotePushDetail[] = [];
        let succeeded = 0;
        let failed = 0;
        for (const r of targets) {
          const t0 = Date.now();
          try {
            const out = await rawSvc.Push(repoPath, {
              remote: r.name,
              branch: remoteBranch ? `${localBranch}:${remoteBranch}` : localBranch,
              setUpstream: false,
              forceWithLease,
              pushTags,
              skipTags: !pushTags,
              singleRemote: true,
            });
            succeeded++;
            results.push({
              remote: r.name,
              platform: r.platform || "Git",
              pushUrl: r.pushUrl || r.fetchUrl,
              localBranch,
              remoteBranch: remoteBranch || localBranch,
              success: true,
              output: out || "",
              durationMs: Date.now() - t0,
            });
          } catch (err) {
            failed++;
            const msg = extractErrorMessage(err);
            results.push({
              remote: r.name,
              platform: r.platform || "Git",
              pushUrl: r.pushUrl || r.fetchUrl,
              localBranch,
              remoteBranch: remoteBranch || localBranch,
              success: false,
              output: "",
              error: msg,
              nonFastForward: msg.includes("NON_FAST_FORWARD") || msg.toLowerCase().includes("non-fast-forward"),
              durationMs: Date.now() - t0,
            });
          }
        }
        return {
          localBranch,
          total: results.length,
          succeeded,
          failed,
          summary: `同步推送完成 (成功 ${succeeded} / 失败 ${failed})`,
          results,
        };
      }
    ),

  listBranches: (repoPath: string): Promise<BranchInfo[]> => rawSvc.ListBranches(repoPath),
  createBranch: (
    repoPath: string,
    branchName: string,
    startPoint: string,
    checkout: boolean
  ): Promise<void> => rawSvc.CreateBranch(repoPath, branchName, startPoint, checkout),
  switchBranch: (repoPath: string, targetBranch: string, autoStash: boolean): Promise<void> =>
    rawSvc.SwitchBranch(repoPath, targetBranch, autoStash),
  renameBranch: (repoPath: string, oldName: string, newName: string): Promise<void> =>
    rawSvc.RenameBranch(repoPath, oldName, newName),
  deleteBranch: (
    repoPath: string,
    branchName: string,
    isRemote: boolean,
    force: boolean
  ): Promise<void> => rawSvc.DeleteBranch(repoPath, branchName, isRemote, force),
  setUpstreamBranch: (repoPath: string, localBranch: string, upstream: string): Promise<void> =>
    rawSvc.SetUpstreamBranch(repoPath, localBranch, upstream),
  compareBranchWithCurrent: (
    repoPath: string,
    targetBranch: string
  ): Promise<BranchCompareResult> =>
    rawSvc.CompareBranchWithCurrent(repoPath, targetBranch),
  getBranchCompareFileDiff: (
    repoPath: string,
    targetBranch: string,
    filePath: string
  ): Promise<FileDiffResult> =>
    rawSvc.GetBranchCompareFileDiff(repoPath, targetBranch, filePath),
  getPullRequestInfo: (
    repoPath: string,
    sourceBranch: string,
    targetBranch: string
  ): Promise<PullRequestInfo> =>
    rawSvc.GetPullRequestInfo(repoPath, sourceBranch, targetBranch),
  mergeBranch: (
    repoPath: string,
    sourceBranch: string,
    noFastForward: boolean,
    squash: boolean,
    message: string
  ): Promise<string> =>
    rawSvc.MergeBranch(repoPath, sourceBranch, noFastForward, squash, message),
  rebaseBranch: (repoPath: string, ontoRef: string, autostash: boolean): Promise<string> =>
    rawSvc.RebaseBranch(repoPath, ontoRef, autostash),

  checkoutRef: (repoPath: string, ref: string): Promise<void> =>
    rawSvc.CheckoutRef(repoPath, ref),
  cherryPick: (repoPath: string, commitHash: string, noCommit: boolean): Promise<string> =>
    rawSvc.CherryPick(repoPath, commitHash, noCommit),
  revertCommit: (repoPath: string, commitHash: string, noCommit: boolean): Promise<string> =>
    rawSvc.RevertCommit(repoPath, commitHash, noCommit),
  resetToCommit: (
    repoPath: string,
    targetRef: string,
    mode: "soft" | "mixed" | "hard"
  ): Promise<string> => rawSvc.ResetToCommit(repoPath, targetRef, mode),
  continueOrAbortState: (
    repoPath: string,
    action: "continue" | "abort" | "skip" | "reset"
  ): Promise<string> => rawSvc.ContinueOrAbortState(repoPath, action),

  listStashes: (repoPath: string): Promise<StashInfo[]> => rawSvc.ListStashes(repoPath),
  saveStash: (
    repoPath: string,
    message: string,
    includeUntracked: boolean,
    keepIndex: boolean
  ): Promise<string> => rawSvc.SaveStash(repoPath, message, includeUntracked, keepIndex),
  getStashDiff: (repoPath: string, stashRef: string): Promise<string> =>
    rawSvc.GetStashDiff(repoPath, stashRef),
  applyStash: (repoPath: string, stashRef: string): Promise<string> =>
    rawSvc.ApplyStash(repoPath, stashRef),
  popStash: (repoPath: string, stashRef: string): Promise<string> =>
    rawSvc.PopStash(repoPath, stashRef),
  dropStash: (repoPath: string, stashRef: string): Promise<string> =>
    rawSvc.DropStash(repoPath, stashRef),
  clearStashes: (repoPath: string): Promise<string> => rawSvc.ClearStashes(repoPath),
  branchFromStash: (repoPath: string, branchName: string, stashRef: string): Promise<string> =>
    rawSvc.BranchFromStash(repoPath, branchName, stashRef),

  listTags: (repoPath: string): Promise<TagInfo[]> => rawSvc.ListTags(repoPath),
  createTag: (
    repoPath: string,
    tagName: string,
    targetRef: string,
    message: string,
    pushToRemote: boolean
  ): Promise<string> =>
    rawSvc.CreateTag(repoPath, tagName, targetRef, message, pushToRemote),
  deleteTag: (
    repoPath: string,
    tagName: string,
    deleteRemote: boolean,
    remote: string
  ): Promise<string> => rawSvc.DeleteTag(repoPath, tagName, deleteRemote, remote),
  pushTag: (repoPath: string, remote: string, tagName: string): Promise<string> =>
    rawSvc.PushTag(repoPath, remote, tagName),

  listRemotes: (repoPath: string): Promise<RemoteInfo[]> => rawSvc.ListRemotes(repoPath),
  addRemote: (repoPath: string, name: string, url: string): Promise<void> =>
    rawSvc.AddRemote(repoPath, name, url),
  addRemoteWithAuth: (
    repoPath: string,
    name: string,
    remoteUrl: string,
    username: string,
    password: string
  ): Promise<void> =>
    rawSvc.AddRemoteWithAuth(repoPath, name, remoteUrl, username, password),
  addRemoteWithOptions: (
    repoPath: string,
    name: string,
    remoteUrl: string,
    username: string,
    password: string,
    syncPush: boolean
  ): Promise<RemoteInfo[]> =>
    callWithFallback(
      "AddRemoteWithOptions",
      [repoPath, name, remoteUrl, username, password, syncPush],
      async () => {
        await rawSvc.AddRemoteWithAuth(repoPath, name, remoteUrl, username, password);
        return rawSvc.ListRemotes(repoPath);
      }
    ),
  batchAddRemotes: (
    repoPath: string,
    items: RemoteBindInput[]
  ): Promise<RemoteInfo[]> =>
    callWithFallback("BatchAddRemotes", [repoPath, items], async () => {
      for (const it of items) {
        if (it.name.trim() && it.url.trim()) {
          await rawSvc.AddRemoteWithAuth(
            repoPath,
            it.name.trim(),
            it.url.trim(),
            it.username,
            it.password
          );
        }
      }
      return rawSvc.ListRemotes(repoPath);
    }),
  getBoundPushRemotes: (repoPath: string): Promise<string[]> =>
    callWithFallback("GetBoundPushRemotes", [repoPath], async () => {
      const list = (await rawSvc.ListRemotes(repoPath)) as RemoteInfo[];
      return list.filter((r) => r.syncPush !== false).map((r) => r.name);
    }),
  setRemoteSyncPush: (
    repoPath: string,
    remoteName: string,
    enabled: boolean
  ): Promise<RemoteInfo[]> =>
    callWithFallback("SetRemoteSyncPush", [repoPath, remoteName, enabled], async () =>
      rawSvc.ListRemotes(repoPath)
    ),
  setBoundPushRemotes: (
    repoPath: string,
    remoteNames: string[]
  ): Promise<RemoteInfo[]> =>
    callWithFallback("SetBoundPushRemotes", [repoPath, remoteNames], async () =>
      rawSvc.ListRemotes(repoPath)
    ),
  testBoundRemotes: (repoPath: string): Promise<RemotePushDetail[]> =>
    callWithFallback("TestBoundRemotes", [repoPath], async () => {
      const list = (await rawSvc.ListRemotes(repoPath)) as RemoteInfo[];
      const bound = list.filter((r) => r.syncPush !== false);
      const out: RemotePushDetail[] = [];
      for (const r of bound) {
        const t0 = Date.now();
        try {
          const msg = await rawSvc.TestRemoteAuth(repoPath, r.name, "", "");
          out.push({
            remote: r.name,
            platform: r.platform || "Git",
            pushUrl: r.pushUrl || r.fetchUrl,
            localBranch: "",
            remoteBranch: "",
            success: true,
            output: msg,
            durationMs: Date.now() - t0,
          });
        } catch (err) {
          out.push({
            remote: r.name,
            platform: r.platform || "Git",
            pushUrl: r.pushUrl || r.fetchUrl,
            localBranch: "",
            remoteBranch: "",
            success: false,
            output: "",
            error: extractErrorMessage(err),
            durationMs: Date.now() - t0,
          });
        }
      }
      return out;
    }),
  saveRemoteAuth: (
    repoPath: string,
    remoteName: string,
    username: string,
    password: string
  ): Promise<void> => rawSvc.SaveRemoteAuth(repoPath, remoteName, username, password),
  clearRemoteAuth: (repoPath: string, remoteName: string): Promise<void> =>
    rawSvc.ClearRemoteAuth(repoPath, remoteName),
  testRemoteAuth: (
    repoPath: string,
    remoteName: string,
    username: string,
    password: string
  ): Promise<string> =>
    rawSvc.TestRemoteAuth(repoPath, remoteName, username, password),
  setRemoteURL: (repoPath: string, name: string, newUrl: string): Promise<void> =>
    rawSvc.SetRemoteURL(repoPath, name, newUrl),
  renameRemote: (repoPath: string, oldName: string, newName: string): Promise<void> =>
    rawSvc.RenameRemote(repoPath, oldName, newName),
  removeRemote: (repoPath: string, name: string): Promise<void> =>
    rawSvc.RemoveRemote(repoPath, name),

  listPlatformAccounts: (): Promise<PlatformAccount[]> =>
    callWithFallback("ListPlatformAccounts", [], async () =>
      readFallbackPlatformAccounts()
    ),
  savePlatformAccount: (input: PlatformAccountInput): Promise<PlatformAccount[]> =>
    callWithFallback(
      "SavePlatformAccount",
      [
        {
          id: input.id || "",
          platform: input.platform || "GitHub",
          host: input.host || "",
          label: input.label || "",
          username: input.username || "",
          password: input.password || "",
          isDefault: Boolean(input.isDefault),
        },
      ],
      async () => {
        const user = (input.username || "").trim();
        if (!user) throw new Error("平台账号不能为空");
        const list = readFallbackPlatformAccounts();
        const plat = (input.platform || "GitHub").trim() || "GitHub";
        const host = (input.host || "").trim().toLowerCase();
        const label = (input.label || "").trim();
        const now = new Date().toISOString().slice(0, 19).replace("T", " ");
        if (!input.id) {
          if (!input.password) throw new Error("密码或访问令牌不能为空");
          const hasPlat = list.some((a) => a.platform === plat);
          const isDef = Boolean(input.isDefault) || !hasPlat;
          if (isDef) {
            list.forEach((a) => {
              if (a.platform === plat) a.isDefault = false;
            });
          }
          list.push({
            id: `acc_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
            platform: plat,
            host,
            label,
            username: user,
            password: input.password,
            isDefault: isDef,
            updatedAt: now,
          });
          return writeFallbackPlatformAccounts(list);
        }
        const idx = list.findIndex((a) => a.id === input.id);
        if (idx < 0) throw new Error("未找到要修改的平台账号");
        const prev = list[idx];
        const nextPass = input.password || prev.password;
        if (input.isDefault) {
          list.forEach((a, i) => {
            if (a.platform === plat && i !== idx) a.isDefault = false;
          });
        }
        list[idx] = {
          id: prev.id,
          platform: plat,
          host,
          label,
          username: user,
          password: nextPass,
          isDefault: Boolean(input.isDefault) || (prev.isDefault && prev.platform === plat),
          updatedAt: now,
        };
        return writeFallbackPlatformAccounts(list);
      }
    ),
  deletePlatformAccount: (accountId: string): Promise<PlatformAccount[]> =>
    callWithFallback("DeletePlatformAccount", [accountId], async () => {
      const list = readFallbackPlatformAccounts().filter((a) => a.id !== accountId);
      return writeFallbackPlatformAccounts(list);
    }),
  setDefaultPlatformAccount: (accountId: string): Promise<PlatformAccount[]> =>
    callWithFallback("SetDefaultPlatformAccount", [accountId], async () => {
      const list = readFallbackPlatformAccounts();
      const target = list.find((a) => a.id === accountId);
      if (target) {
        list.forEach((a) => {
          if (a.platform === target.platform) {
            a.isDefault = a.id === accountId;
          }
        });
      }
      return writeFallbackPlatformAccounts(list);
    }),

  listRepoFiles: (repoPath: string, ref: string): Promise<RepoTreeEntry[]> =>
    rawSvc.ListRepoFiles(repoPath, ref),
  getFileContent: (repoPath: string, ref: string, filePath: string): Promise<string> =>
    rawSvc.GetFileContent(repoPath, ref, filePath),
  getFileBlame: (repoPath: string, ref: string, filePath: string): Promise<BlameLine[]> =>
    rawSvc.GetFileBlame(repoPath, ref, filePath),

  listReflog: (repoPath: string, maxCount: number): Promise<ReflogEntry[]> =>
    rawSvc.ListReflog(repoPath, maxCount),
  listWorktrees: (repoPath: string): Promise<WorktreeInfo[]> => rawSvc.ListWorktrees(repoPath),
  addWorktree: (
    repoPath: string,
    targetPath: string,
    branchName: string,
    createNewBranch: boolean
  ): Promise<string> =>
    rawSvc.AddWorktree(repoPath, targetPath, branchName, createNewBranch),
  removeWorktree: (repoPath: string, targetPath: string, force: boolean): Promise<string> =>
    rawSvc.RemoveWorktree(repoPath, targetPath, force),
  pruneWorktrees: (repoPath: string): Promise<string> => rawSvc.PruneWorktrees(repoPath),

  listSubmodules: (repoPath: string): Promise<SubmoduleInfo[]> =>
    rawSvc.ListSubmodules(repoPath),
  addSubmodule: (repoPath: string, url: string, subPath: string): Promise<string> =>
    rawSvc.AddSubmodule(repoPath, url, subPath),
  updateSubmodules: (repoPath: string, initRecursive: boolean): Promise<string> =>
    rawSvc.UpdateSubmodules(repoPath, initRecursive),
  syncSubmodules: (repoPath: string): Promise<string> => rawSvc.SyncSubmodules(repoPath),

  bisectAction: (
    repoPath: string,
    action: "start" | "good" | "bad" | "skip" | "log" | "reset",
    targetRef: string
  ): Promise<string> => rawSvc.BisectAction(repoPath, action, targetRef),
  getGitConfigs: (repoPath: string): Promise<GitConfigItem[]> =>
    rawSvc.GetGitConfigs(repoPath),
  setGitConfig: (
    repoPath: string,
    scope: "local" | "global",
    key: string,
    value: string
  ): Promise<void> => rawSvc.SetGitConfig(repoPath, scope, key, value),
  getGitIgnore: (repoPath: string): Promise<string> => rawSvc.GetGitIgnore(repoPath),
  saveGitIgnore: (repoPath: string, content: string): Promise<void> =>
    rawSvc.SaveGitIgnore(repoPath, content),
  exportArchiveZip: (repoPath: string, ref: string): Promise<string> =>
    rawSvc.ExportArchiveZip(repoPath, ref),
  runMaintenanceGC: (repoPath: string, aggressive: boolean): Promise<string> =>
    rawSvc.RunMaintenanceGC(repoPath, aggressive),
  runCustomGitCommand: (repoPath: string, rawArgs: string): Promise<string> =>
    rawSvc.RunCustomGitCommand(repoPath, rawArgs),

  openWorkingFile: (
    repoPath: string,
    relPath: string,
    version: "before" | "after" | "ours" | "theirs" = "after"
  ): Promise<void> =>
    callWithFallback("OpenWorkingFile", [repoPath, relPath, version], async () => {
      const clean = relPath.replace(/\/+$/, "");
      await rawSvc.OpenInFileManager(`${repoPath.replace(/[\\/]+$/, "")}/${clean}`);
    }),

  launchExternalDiff: (
    repoPath: string,
    relPath: string,
    staged: boolean
  ): Promise<void> =>
    callWithFallback("LaunchExternalDiff", [repoPath, relPath, staged], async () => {
      const clean = relPath.replace(/\/+$/, "");
      const flag = staged ? "--cached " : "";
      await rawSvc.RunCustomGitCommand(
        repoPath,
        `difftool --no-prompt ${flag}-- ${quoteGitCliArg(clean)}`
      );
    }),

  stopTrackingPaths: (repoPath: string, paths: string[]): Promise<void> =>
    callWithFallback("StopTrackingPaths", [repoPath, paths], async () => {
      for (const batch of chunkStringArray(paths)) {
        const quoted = batch.map(quoteGitCliArg).join(" ");
        await rawSvc.RunCustomGitCommand(
          repoPath,
          `rm --cached -r --ignore-unmatch -- ${quoted}`
        );
      }
    }),

  removePaths: (repoPath: string, paths: string[]): Promise<void> =>
    callWithFallback("RemovePaths", [repoPath, paths], async () => {
      for (const batch of chunkStringArray(paths)) {
        const quoted = batch.map(quoteGitCliArg).join(" ");
        await rawSvc.RunCustomGitCommand(
          repoPath,
          `rm -rf --ignore-unmatch -- ${quoted}`
        );
      }
      await rawSvc.DiscardFiles(repoPath, [], paths);
    }),

  appendGitIgnoreRules: (repoPath: string, patterns: string[]): Promise<void> =>
    callWithFallback("AppendGitIgnoreRules", [repoPath, patterns], () =>
      appendRulesToRepoGitIgnoreFallback(repoPath, patterns)
    ),

  appendIgnoreRuleScoped: (
    repoPath: string,
    pattern: string,
    scope: "repo" | "exclude" | "global"
  ): Promise<void> =>
    callWithFallback("AppendIgnoreRuleScoped", [repoPath, pattern, scope], async () => {
      if (scope === "repo") {
        await appendRulesToRepoGitIgnoreFallback(repoPath, [pattern]);
        return;
      }
      throw new Error(
        "当前运行中的后端程序尚未重新编译以支持本地 exclude / 全局忽略写入，请关闭旧进程并重新执行 wails3 build 或 go build（选择「仅限于这个仓库」可直接写入 .gitignore）"
      );
    }),

  trackGitLFS: (repoPath: string, pattern: string): Promise<string> =>
    callWithFallback("TrackGitLFS", [repoPath, pattern], () =>
      rawSvc.RunCustomGitCommand(repoPath, `lfs track ${quoteGitCliArg(pattern.trim())}`)
    ),

  exportReleaseNotesFile: (
    repoPath: string,
    defaultFilename: string,
    content: string
  ): Promise<string> =>
    callWithFallback(
      "ExportReleaseNotesFile",
      [repoPath, defaultFilename, content],
      async () => {
        const cleanName =
          (defaultFilename || "release-notes.md").trim() || "release-notes.md";
        const blob = new Blob([content], { type: "text/markdown;charset=utf-8" });
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = cleanName;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
        return cleanName;
      }
    ),
};

export function onWailsEvent<T = any>(
  eventName: string,
  handler: (payload: T) => void
): () => void {
  try {
    return Events.On(eventName, (ev: any) => {
      if (ev && typeof ev === "object" && "data" in ev) {
        handler(ev.data as T);
      } else {
        handler(ev as T);
      }
    });
  } catch {
    return () => {};
  }
}

export function extractErrorMessage(err: unknown): string {
  if (!err) return "未知错误";
  if (typeof err === "string") return err;
  if (err instanceof Error) return err.message;
  if (typeof err === "object" && "message" in err && typeof (err as any).message === "string") {
    return (err as any).message;
  }
  try {
    return JSON.stringify(err);
  } catch {
    return String(err);
  }
}
