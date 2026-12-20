import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  FolderPlus,
  FolderSearch,
  DownloadCloud,
  PlusSquare,
  AlertTriangle,
  Play,
  SkipForward,
  XOctagon,
  Loader2,
} from "lucide-react";
import type {
  BranchInfo,
  CommandLogEntry,
  CommitDetail,
  CommitNode,
  CommitOptions,
  DiffHunk,
  FileChange,
  FileDiffResult,
  LogQueryOptions,
  MainTabKey,
  PlatformAccount,
  RemoteInfo,
  RepoInfo,
  RepoStatus,
  ScanProgressEvent,
  StashInfo,
  TagInfo,
} from "./types/git";
import { gitApi, onWailsEvent, extractErrorMessage } from "./services/api";
import { RepoSidebar } from "./components/RepoSidebar";
import { TopToolbar } from "./components/TopToolbar";
import { BranchExplorer } from "./components/BranchExplorer";
import { ChangesView } from "./components/ChangesView";
import { CommitGraphView } from "./components/CommitGraphView";
import { FilesBlameView } from "./components/FilesBlameView";
import { StashTagView } from "./components/StashTagView";
import { ToolboxView } from "./components/ToolboxView";
import {
  CloneModal,
  CreateBranchModal,
  InitModal,
  MergeModal,
  ResetModal,
} from "./components/Modals";
import {
  CheckoutBranchModal,
  CompareBranchModal,
  CreatePullRequestModal,
  DeleteBranchModal,
  PushBranchModal,
  PushRejectedModal,
  RemoteConfigModal,
  RenameBranchModal,
  ScanProgressModal,
  parseNonFastForwardError,
  type NonFastForwardPushInfo,
} from "./components/BranchAndScanModals";
import { CommandPalette, type PaletteAction } from "./components/CommandPalette";
import { CommandLogDrawer } from "./components/CommandLogDrawer";
import { StageCommitModal } from "./components/StageCommitModal";
import { PlatformAccountModal } from "./components/PlatformAccountModal";
import {
  PushProgressModal,
  type PushProgressState,
} from "./components/PushProgressModal";
import { useI18n } from "./i18n";

interface ToastMsg {
  id: number;
  type: "success" | "error" | "info";
  text: string;
}

export const App: React.FC = () => {
  const { lang, toggleLang, tr } = useI18n();
  const [theme, setTheme] = useState<"dark" | "light">(() => {
    const saved = localStorage.getItem("gitpulse-theme");
    return saved === "light" ? "light" : "dark";
  });

  const [gitVersion, setGitVersion] = useState("");
  const [repos, setRepos] = useState<RepoInfo[]>([]);
  const [openRepoIds, setOpenRepoIds] = useState<string[]>([]);
  const [activeRepoId, setActiveRepoId] = useState<string | null>(null);

  const [activeTab, setActiveTab] = useState<MainTabKey>("changes");
  const [toolboxSection, setToolboxSection] = useState<
    "reflog" | "worktrees" | "submodules" | "bisect" | "settings"
  >("reflog");
  const [showRepoSidebar, setShowRepoSidebar] = useState(true);
  // 小屏笔记本 (< 1160px) 默认自动收起二级分支侧栏以保证主工作区与 Diff 宽敞清晰，随时可在顶栏一键展开
  const [showBranchPanel, setShowBranchPanel] = useState<boolean>(() =>
    typeof window !== "undefined" ? window.innerWidth >= 1160 : true
  );
  const [pullRebase, setPullRebase] = useState(false);
  const [pushTags, setPushTags] = useState<boolean>(() => {
    const saved = localStorage.getItem("gitpulse.pushTags");
    return saved === null ? true : saved === "1";
  });
  // 每 5 秒自动静默刷新仓库状态（默认开启，持久化到 localStorage）
  const [autoRefresh, setAutoRefresh] = useState<boolean>(() => {
    const saved = localStorage.getItem("gitpulse.autoRefresh");
    return saved === null ? true : saved === "1";
  });
  const autoRefreshInFlightRef = useRef(false);
  const [busy, setBusy] = useState(false);
  // 启动进入界面时的全局加载进度提示（防止长耗时加载期间空白/闪现空状态）
  const [initialLoading, setInitialLoading] = useState(true);
  const [startupProgress, setStartupProgress] = useState<{
    phaseText: string;
    percent: number;
    elapsedSec: number;
  }>({
    phaseText: "正在初始化 GitPulse 并读取本地仓库列表...",
    percent: 12,
    elapsedSec: 0,
  });
  const startupStartAtRef = useRef<number>(Date.now());

  // 批量扫描仓库实时进度状态
  const [showScanModal, setShowScanModal] = useState(false);
  const [scanProgress, setScanProgress] = useState<ScanProgressEvent | null>(null);
  const [scanImportedNames, setScanImportedNames] = useState<string[]>([]);

  // 当前活动仓库详细状态
  const [status, setStatus] = useState<RepoStatus | null>(null);
  const [branches, setBranches] = useState<BranchInfo[]>([]);
  const [remotes, setRemotes] = useState<RemoteInfo[]>([]);
  const [tags, setTags] = useState<TagInfo[]>([]);
  const [stashes, setStashes] = useState<StashInfo[]>([]);

  // 工作区选中文件 Diff
  const [selectedFile, setSelectedFile] = useState<FileChange | null>(null);
  const [fileDiff, setFileDiff] = useState<FileDiffResult | null>(null);
  const [diffLoading, setDiffLoading] = useState(false);
  const [ignoreWhitespace, setIgnoreWhitespace] = useState(false);

  // 提交图谱树状态
  const [commits, setCommits] = useState<CommitNode[]>([]);
  const [graphLoading, setGraphLoading] = useState(false);
  const [logFilter, setLogFilter] = useState<LogQueryOptions>({
    ref: "--all",
    maxCount: 250,
    skip: 0,
    search: "",
    author: "",
    filePath: "",
    allRefs: true,
  });
  const [selectedCommit, setSelectedCommit] = useState<CommitDetail | null>(null);
  const [selectedCommitFile, setSelectedCommitFile] = useState<string | null>(null);
  const [commitFileDiff, setCommitFileDiff] = useState<FileDiffResult | null>(null);
  const [commitDiffLoading, setCommitDiffLoading] = useState(false);

  // 弹窗状态与命令审计日志
  const [showCloneModal, setShowCloneModal] = useState(false);
  const [showInitModal, setShowInitModal] = useState(false);
  const [showRemoteConfigModal, setShowRemoteConfigModal] = useState(false);
  const [platformAccounts, setPlatformAccounts] = useState<PlatformAccount[]>([]);
  const [showAccountManagerModal, setShowAccountManagerModal] = useState(false);
  const [accountManagerInitialPlatform, setAccountManagerInitialPlatform] =
    useState<string>("");

  const openAccountManager = useCallback((initialPlatform = "") => {
    setAccountManagerInitialPlatform(initialPlatform || "");
    setShowAccountManagerModal(true);
  }, []);
  const [showStageModal, setShowStageModal] = useState(false);
  const [blameTargetFile, setBlameTargetFile] = useState<string | null>(null);
  const [newBranchStart, setNewBranchStart] = useState<string | null>(null);
  const [mergeSourceBranch, setMergeSourceBranch] = useState<string | null>(null);
  const [resetTargetCommit, setResetTargetCommit] = useState<CommitNode | null>(null);

  // 分支右键菜单专属弹窗状态
  const [checkoutModalBranch, setCheckoutModalBranch] = useState<BranchInfo | null>(null);
  const [customPushBranch, setCustomPushBranch] = useState<BranchInfo | null>(null);
  const [renameTargetBranch, setRenameTargetBranch] = useState<string | null>(null);
  const [deleteTargetBranch, setDeleteTargetBranch] = useState<BranchInfo | null>(null);
  const [compareTargetBranch, setCompareTargetBranch] = useState<string | null>(null);
  const [prSourceBranch, setPrSourceBranch] = useState<string | null>(null);
  const [pushRejectedInfo, setPushRejectedInfo] =
    useState<NonFastForwardPushInfo | null>(null);
  const [pushProgress, setPushProgress] = useState<PushProgressState | null>(null);
  const pushStartAtRef = useRef<number>(0);
  const pushAutoCloseTimerRef = useRef<number | null>(null);

  const [showPalette, setShowPalette] = useState(false);
  const [logExpanded, setLogExpanded] = useState(false);
  const [commandLogs, setCommandLogs] = useState<CommandLogEntry[]>([]);
  const [toasts, setToasts] = useState<ToastMsg[]>([]);

  useEffect(() => {
    document.documentElement.setAttribute("data-theme", theme);
    localStorage.setItem("gitpulse-theme", theme);
  }, [theme]);

  useEffect(() => {
    localStorage.setItem("gitpulse.pushTags", pushTags ? "1" : "0");
  }, [pushTags]);

  useEffect(() => {
    localStorage.setItem("gitpulse.autoRefresh", autoRefresh ? "1" : "0");
  }, [autoRefresh]);

  const addToast = useCallback((type: "success" | "error" | "info", text: string) => {
    const id = Date.now() + Math.floor(Math.random() * 1000);
    setToasts((prev) => [...prev.slice(-3), { id, type, text }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4500);
  }, []);

  const activeRepo = useMemo(
    () => repos.find((r) => r.id === activeRepoId) || null,
    [repos, activeRepoId]
  );

  const openRepos = useMemo(
    () =>
      openRepoIds
        .map((id) => repos.find((r) => r.id === id))
        .filter((r): r is RepoInfo => Boolean(r)),
    [openRepoIds, repos]
  );

  const currentUncommittedCount = useMemo(() => {
    if (!status) return 0;
    return (
      status.staged.length +
      status.unstaged.length +
      status.untracked.length +
      status.conflicted.length
    );
  }, [status]);

  const refreshRepoList = useCallback(
    async (autoSelectFirst = false, silent = false) => {
      try {
        const list = (await gitApi.listRepositories()) || [];
        if (silent) {
          setRepos((prev) =>
            JSON.stringify(prev) === JSON.stringify(list) ? prev : list
          );
        } else {
          setRepos(list);
        }
        if (autoSelectFirst && list.length > 0) {
          setActiveRepoId((cur) => cur || list[0].id);
          setOpenRepoIds((cur) => (cur.length > 0 ? cur : [list[0].id]));
        }
        return list;
      } catch (err) {
        if (!silent) {
          addToast("error", extractErrorMessage(err));
        }
        return [];
      }
    },
    [addToast]
  );

  const loadCommitGraph = useCallback(
    async (repoPath: string, filter: LogQueryOptions, silent = false) => {
      if (!silent) setGraphLoading(true);
      try {
        const nodes = (await gitApi.getCommitGraph(repoPath, filter)) || [];
        if (silent) {
          setCommits((prev) =>
            JSON.stringify(prev) === JSON.stringify(nodes) ? prev : nodes
          );
        } else {
          setCommits(nodes);
        }
      } catch (err) {
        if (!silent) {
          addToast("error", extractErrorMessage(err));
        }
      } finally {
        if (!silent) setGraphLoading(false);
      }
    },
    [addToast]
  );

  const refreshActiveRepo = useCallback(async (silent = false) => {
    const isSilent = silent === true;
    if (!activeRepo || !activeRepo.exists) {
      if (!isSilent) {
        setStatus(null);
        setBranches([]);
        setRemotes([]);
        setTags([]);
        setStashes([]);
        setCommits([]);
      }
      return;
    }
    const p = activeRepo.path;
    try {
      const [st, br, rm, tg, sh] = await Promise.all([
        gitApi.getRepoStatus(p),
        gitApi.listBranches(p),
        gitApi.listRemotes(p),
        gitApi.listTags(p),
        gitApi.listStashes(p),
      ]);
      const nextBr = br || [];
      const nextRm = rm || [];
      const nextTg = tg || [];
      const nextSh = sh || [];
      if (isSilent) {
        setStatus((prev) =>
          JSON.stringify(prev) === JSON.stringify(st) ? prev : st
        );
        setBranches((prev) =>
          JSON.stringify(prev) === JSON.stringify(nextBr) ? prev : nextBr
        );
        setRemotes((prev) =>
          JSON.stringify(prev) === JSON.stringify(nextRm) ? prev : nextRm
        );
        setTags((prev) =>
          JSON.stringify(prev) === JSON.stringify(nextTg) ? prev : nextTg
        );
        setStashes((prev) =>
          JSON.stringify(prev) === JSON.stringify(nextSh) ? prev : nextSh
        );
      } else {
        setStatus(st);
        setBranches(nextBr);
        setRemotes(nextRm);
        setTags(nextTg);
        setStashes(nextSh);
      }
      await loadCommitGraph(p, logFilter, isSilent);
      await refreshRepoList(false, isSilent);
    } catch (err) {
      if (!isSilent) {
        addToast("error", extractErrorMessage(err));
      }
    }
  }, [activeRepo, logFilter, loadCommitGraph, refreshRepoList, addToast]);

  // 启动加载期间每 250ms 推进进度条与实时已耗时秒数
  useEffect(() => {
    if (!initialLoading) return;
    const timer = window.setInterval(() => {
      const elapsedSec = (Date.now() - startupStartAtRef.current) / 1000;
      setStartupProgress((prev) => ({
        ...prev,
        percent: prev.percent < 86 ? Math.min(86, prev.percent + 1.4) : prev.percent,
        elapsedSec,
      }));
    }, 250);
    return () => window.clearInterval(timer);
  }, [initialLoading]);

  // 初始化启动加载
  useEffect(() => {
    startupStartAtRef.current = Date.now();
    setStartupProgress({
      phaseText: tr(
        "正在检测 Git 环境并读取本地仓库列表...",
        "Checking Git environment and loading repository list..."
      ),
      percent: 14,
      elapsedSec: 0,
    });

    gitApi
      .getGitVersion()
      .then((v) => {
        setGitVersion(v);
        setStartupProgress((prev) => ({
          ...prev,
          percent: Math.max(prev.percent, 28),
        }));
      })
      .catch((err) => addToast("error", extractErrorMessage(err)));

    gitApi
      .getCommandLogs()
      .then((logs) => setCommandLogs(logs || []))
      .catch(() => {});

    gitApi
      .listPlatformAccounts()
      .then((accs) => setPlatformAccounts(accs || []))
      .catch(() => {});

    refreshRepoList(true)
      .then((list) => {
        if (!list || list.length === 0) {
          setInitialLoading(false);
        } else {
          setStartupProgress((prev) => ({
            ...prev,
            phaseText: tr(
              `已读取 ${list.length} 个仓库，正在加载「${list[0].name}」状态与提交历史...`,
              `Found ${list.length} repositories, loading "${list[0].name}" status and history...`
            ),
            percent: Math.max(prev.percent, 62),
          }));
        }
      })
      .catch(() => {
        setInitialLoading(false);
      });
  }, []);

  // 切换活动仓库时加载完整数据
  useEffect(() => {
    if (!activeRepoId) return;
    setSelectedFile(null);
    setFileDiff(null);
    setSelectedCommit(null);
    setSelectedCommitFile(null);
    setCommitFileDiff(null);
    refreshActiveRepo().finally(() => {
      setStartupProgress((prev) => ({
        ...prev,
        phaseText: tr("加载完成", "Ready"),
        percent: 100,
      }));
      setInitialLoading(false);
    });
  }, [activeRepoId]);

  // 当存在冲突文件且当前未选中有效冲突/变更项时，自动定位首个冲突文件以便立即展示冲突点
  useEffect(() => {
    if (!status) return;
    if (status.conflicted.length > 0) {
      setSelectedFile((prev) => {
        if (prev) {
          const all = [
            ...status.conflicted,
            ...status.unstaged,
            ...status.untracked,
            ...status.staged,
          ];
          const found = all.find(
            (f) => f.path === prev.path && f.stageArea === prev.stageArea
          );
          if (found) return found;
        }
        return status.conflicted[0];
      });
    }
  }, [status]);

  // 选中工作区变更文件时自动刷新 Diff
  useEffect(() => {
    if (!activeRepo || !selectedFile) {
      setFileDiff(null);
      return;
    }
    setDiffLoading(true);
    gitApi
      .getFileDiff(
        activeRepo.path,
        selectedFile.path,
        selectedFile.stageArea,
        ignoreWhitespace
      )
      .then((d) => setFileDiff(d))
      .catch(() => setFileDiff(null))
      .finally(() => setDiffLoading(false));
  }, [activeRepo, selectedFile, ignoreWhitespace, status]);

  // 每隔 5 秒自动静默刷新当前仓库与侧边栏变更计数，切回窗口时也即时同步一次
  const latestAutoRefreshRef = useRef<() => Promise<void>>(async () => {});
  latestAutoRefreshRef.current = async () => {
    if (autoRefreshInFlightRef.current || busy) return;
    if (typeof document !== "undefined" && document.hidden) return;
    autoRefreshInFlightRef.current = true;
    try {
      if (activeRepo && activeRepo.exists) {
        await refreshActiveRepo(true);
        // 若当前选中了工作区文件，顺带静默检查其 Diff 内容是否被外部编辑器改动（不闪烁加载态）
        if (selectedFile) {
          try {
            const latestDiff = await gitApi.getFileDiff(
              activeRepo.path,
              selectedFile.path,
              selectedFile.stageArea,
              ignoreWhitespace
            );
            setFileDiff((prev) =>
              JSON.stringify(prev) === JSON.stringify(latestDiff)
                ? prev
                : latestDiff
            );
          } catch {
            // 静默忽略瞬时读取错误
          }
        }
      } else {
        await refreshRepoList(false, true);
      }
    } finally {
      autoRefreshInFlightRef.current = false;
    }
  };

  useEffect(() => {
    if (!autoRefresh) return;
    const timer = window.setInterval(() => {
      void latestAutoRefreshRef.current();
    }, 5000);
    const onFocusOrVisible = () => {
      if (!document.hidden) {
        void latestAutoRefreshRef.current();
      }
    };
    window.addEventListener("focus", onFocusOrVisible);
    document.addEventListener("visibilitychange", onFocusOrVisible);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", onFocusOrVisible);
      document.removeEventListener("visibilitychange", onFocusOrVisible);
    };
  }, [autoRefresh]);

  // 绑定 Wails v3 实时后台事件与原生菜单事件
  useEffect(() => {
    const offLog = onWailsEvent<CommandLogEntry>("git:command-log", (entry) => {
      if (entry && entry.command) {
        setCommandLogs((prev) => [entry, ...prev].slice(0, 300));
      }
    });

    const offScan = onWailsEvent<ScanProgressEvent>("git:scan-progress", (ev) => {
      if (!ev) return;
      setShowScanModal(true);
      setScanProgress(ev);
      if (ev.repoName) {
        setScanImportedNames((prev) =>
          prev.includes(ev.repoName) ? prev : [...prev, ev.repoName]
        );
      }
    });

    const offDrop = onWailsEvent<RepoInfo[]>("git:repos-dropped", (imported) => {
      if (imported && imported.length > 0) {
        addToast("success", `成功拖入导入 ${imported.length} 个 Git 仓库`);
        refreshRepoList(false).then(() => {
          const first = imported[0];
          setActiveRepoId(first.id);
          setOpenRepoIds((prev) =>
            prev.includes(first.id) ? prev : [...prev, first.id]
          );
        });
      }
    });

    const offMenu = onWailsEvent<string>("ui:action", (action) => {
      switch (action) {
        case "add-local-repo":
          handleAddLocalRepo();
          break;
        case "scan-repos":
          handleScanWorkspace();
          break;
        case "clone-repo":
          setShowCloneModal(true);
          break;
        case "init-repo":
          setShowInitModal(true);
          break;
        case "fetch-all":
          handleFetchAll();
          break;
        case "refresh":
          refreshActiveRepo();
          break;
        case "command-palette":
          setShowPalette(true);
          break;
        case "toggle-theme":
          setTheme((t) => (t === "dark" ? "light" : "dark"));
          break;
        case "toggle-log-drawer":
          setLogExpanded((e) => !e);
          break;
      }
    });

    return () => {
      offLog();
      offScan();
      offDrop();
      offMenu();
    };
  }, [activeRepo]);

  // 全局键盘快捷键 (Ctrl/Cmd + K 命令面板, Ctrl/Cmd + J 审计控制台, Ctrl/Cmd + B 切换仓库侧边栏)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const inEditable =
        target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA");
      if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey) {
        const key = e.key.toLowerCase();
        if (key === "k") {
          e.preventDefault();
          setShowPalette((p) => !p);
        } else if (key === "j") {
          e.preventDefault();
          setLogExpanded((p) => !p);
        } else if (key === "b" && !inEditable) {
          e.preventDefault();
          setShowRepoSidebar((p) => !p);
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  /* ==================== 多仓库管理操作 ==================== */
  const activateRepo = (repo: RepoInfo) => {
    setActiveRepoId(repo.id);
    setOpenRepoIds((prev) => (prev.includes(repo.id) ? prev : [...prev, repo.id]));
    gitApi.markRepositoryOpened(repo.id).catch(() => {});
  };

  const handleAddLocalRepo = async () => {
    const dir = await gitApi.pickDirectory("选择本地已有 Git 仓库目录");
    if (!dir) return;
    try {
      const info = await gitApi.addLocalRepository(dir, "默认分组");
      await refreshRepoList(false);
      activateRepo(info);
      addToast("success", `已添加仓库: ${info.name}`);
    } catch (err) {
      addToast("error", extractErrorMessage(err));
    }
  };

  const handleScanWorkspace = async () => {
    const dir = await gitApi.pickDirectory("选择包含多个项目的工作空间父文件夹");
    if (!dir) return;

    setScanImportedNames([]);
    setScanProgress({
      phase: "discovering",
      current: 0,
      total: 0,
      discoveredCount: 0,
      currentPath: dir,
      repoName: "",
      message: "正在初始化工作空间目录扫描...",
    });
    setShowScanModal(true);
    setBusy(true);

    try {
      const added = await gitApi.scanDirectoryForRepos(dir, "");
      if (added && added.length > 0) {
        setRepos((prev) => {
          const byId = new Map<string, RepoInfo>();
          prev.forEach((r) => byId.set(r.id, r));
          added.forEach((r) => byId.set(r.id, r));
          return Array.from(byId.values()).sort((a, b) => {
            if (a.starred !== b.starred) return a.starred ? -1 : 1;
            return b.lastOpenedAt.localeCompare(a.lastOpenedAt);
          });
        });
        activateRepo(added[0]);
        addToast("success", `扫描完成，批量导入了 ${added.length} 个 Git 仓库`);
      } else {
        setShowScanModal(false);
        addToast("info", "该目录及子目录下未发现 Git 仓库");
      }
    } catch (err) {
      setShowScanModal(false);
      addToast("error", extractErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const handleFetchAll = async () => {
    setBusy(true);
    try {
      const msg = await gitApi.fetchAllRepositories();
      addToast("success", msg);
      await refreshActiveRepo();
    } catch (err) {
      addToast("error", extractErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  /* ==================== 当前仓库 Git 操作处理器 ==================== */
  const tryHandlePushRejected = useCallback(
    (errMsg: string): boolean => {
      const parsed = parseNonFastForwardError(
        errMsg,
        status && !status.detached ? status.currentBranch : "master"
      );
      if (!parsed) return false;
      setPushRejectedInfo(parsed);
      return true;
    },
    [status]
  );

  const runRepoTask = async (fn: () => Promise<void>, okToast?: string) => {
    if (!activeRepo) return;
    setBusy(true);
    try {
      await fn();
      if (okToast) addToast("success", okToast);
      await refreshActiveRepo();
    } catch (err) {
      const msg = extractErrorMessage(err);
      await refreshActiveRepo();
      if (!tryHandlePushRejected(msg)) {
        if (msg.includes("冲突") || msg.toLowerCase().includes("conflict")) {
          setActiveTab("changes");
        }
        addToast("error", msg);
      }
    } finally {
      setBusy(false);
    }
  };

  // 推送进度小窗口：运行期间每 250ms 更新已耗时与平滑进度
  const isPushRunning = pushProgress?.open && pushProgress?.status === "running";
  useEffect(() => {
    if (!isPushRunning) return;
    const timer = window.setInterval(() => {
      const elapsedSec = (Date.now() - pushStartAtRef.current) / 1000;
      setPushProgress((prev) => {
        if (!prev || prev.status !== "running") return prev;
        const nextPercent =
          prev.percent < 84 ? Math.min(84, prev.percent + 2.0) : prev.percent;
        return {
          ...prev,
          percent: nextPercent,
          elapsedSec,
        };
      });
    }, 250);
    return () => window.clearInterval(timer);
  }, [isPushRunning]);

  const runPushWithProgress = async (
    opts: {
      title: string;
      targetDesc: string;
      phaseText?: string;
    },
    fn: () => Promise<string | void>,
    fallbackOkMsg: string
  ) => {
    if (pushAutoCloseTimerRef.current !== null) {
      window.clearTimeout(pushAutoCloseTimerRef.current);
      pushAutoCloseTimerRef.current = null;
    }
    pushStartAtRef.current = Date.now();
    setBusy(true);
    setPushProgress({
      open: true,
      title: opts.title,
      repoName: activeRepo?.name || "",
      targetDesc: opts.targetDesc,
      phaseText:
        opts.phaseText ||
        tr("正在连接远程仓库并推送提交，请稍候...", "Connecting to remote and pushing..."),
      percent: 18,
      elapsedSec: 0,
      status: "running",
    });
    try {
      const customOut = await fn();
      const finalMsg =
        typeof customOut === "string" && customOut.trim()
          ? customOut.trim()
          : fallbackOkMsg;
      setPushProgress((prev) =>
        prev
          ? {
              ...prev,
              phaseText: tr("推送完成，正在同步仓库状态...", "Push done, refreshing status..."),
              percent: 92,
              elapsedSec: (Date.now() - pushStartAtRef.current) / 1000,
            }
          : prev
      );
      await refreshActiveRepo();
      addToast("success", finalMsg);
      setPushProgress((prev) =>
        prev
          ? {
              ...prev,
              status: "success",
              phaseText: tr("推送成功！", "Push completed!"),
              percent: 100,
              elapsedSec: (Date.now() - pushStartAtRef.current) / 1000,
              detailMessage: finalMsg,
            }
          : prev
      );
      pushAutoCloseTimerRef.current = window.setTimeout(() => {
        setPushProgress((cur) => (cur?.status === "success" ? null : cur));
        pushAutoCloseTimerRef.current = null;
      }, 1000);
    } catch (err) {
      const msg = extractErrorMessage(err);
      await refreshActiveRepo();
      if (tryHandlePushRejected(msg)) {
        setPushProgress(null);
      } else {
        addToast("error", msg);
        setPushProgress((prev) =>
          prev
            ? {
                ...prev,
                status: "error",
                phaseText: tr("推送失败", "Push failed"),
                percent: 100,
                elapsedSec: (Date.now() - pushStartAtRef.current) / 1000,
                detailMessage: msg,
              }
            : prev
        );
      }
    } finally {
      setBusy(false);
    }
  };

  const handleSwitchBranchRaw = (encoded: string) => {
    if (!activeRepo) return;
    const autoStash = encoded.endsWith("::__autostash__");
    const target = encoded.replace("::__autostash__", "");
    runRepoTask(
      () => gitApi.switchBranch(activeRepo.path, target, autoStash),
      `已切换到分支 ${target}`
    );
  };

  const handleSelectCommit = async (hash: string) => {
    if (!activeRepo) return;
    try {
      const detail = await gitApi.getCommitDetail(activeRepo.path, hash);
      setSelectedCommit(detail);
      if (detail.files.length > 0) {
        handleSelectCommitFile(hash, detail.files[0].path);
      } else {
        setSelectedCommitFile(null);
        setCommitFileDiff(null);
      }
    } catch (err) {
      addToast("error", extractErrorMessage(err));
    }
  };

  const handleSelectCommitFile = async (hash: string, filePath: string) => {
    if (!activeRepo) return;
    setSelectedCommitFile(filePath);
    setCommitDiffLoading(true);
    try {
      const d = await gitApi.getCommitFileDiff(activeRepo.path, hash, filePath);
      setCommitFileDiff(d);
    } catch {
      setCommitFileDiff(null);
    } finally {
      setCommitDiffLoading(false);
    }
  };

  const paletteActions = useMemo<PaletteAction[]>(() => {
    const list: PaletteAction[] = [
      {
        id: "act:toggle-repo-sidebar",
        title: tr(
          "展开 / 收起左侧多仓库侧边栏 (Ctrl/Cmd + B)",
          "Toggle Left Repository Sidebar (Ctrl/Cmd + B)"
        ),
        category: tr("界面与偏好", "Preferences"),
        run: () => {
          setShowPalette(false);
          setShowRepoSidebar((s) => !s);
        },
      },
      {
        id: "act:toggle-branch-sidebar",
        title: tr(
          "展开 / 收起分支引用树侧边栏",
          "Toggle Branch & Refs Sidebar"
        ),
        category: tr("界面与偏好", "Preferences"),
        run: () => {
          setShowPalette(false);
          setShowBranchPanel((s) => !s);
        },
      },
      {
        id: "act:toggle-lang",
        title: tr("切换界面语言 → English", "Switch UI Language → 中文"),
        category: tr("界面与偏好", "Preferences"),
        run: () => {
          setShowPalette(false);
          toggleLang();
        },
      },
      {
        id: "act:add-local",
        title: "添加本地已有 Git 仓库...",
        category: "仓库管理",
        run: () => {
          setShowPalette(false);
          handleAddLocalRepo();
        },
      },
      {
        id: "act:scan",
        title: "批量扫描工作空间导入多个仓库 (带实时进度)...",
        category: "仓库管理",
        run: () => {
          setShowPalette(false);
          handleScanWorkspace();
        },
      },
      {
        id: "act:clone",
        title: "克隆远程仓库 (支持私有库账号密码)...",
        category: "仓库管理",
        run: () => {
          setShowPalette(false);
          setShowCloneModal(true);
        },
      },
      {
        id: "act:platform-accounts",
        title: tr(
          "远程源平台账号统一管理 (GitHub / Gitee / GitLab / 云效等)...",
          "Unified Remote Platform Account Manager..."
        ),
        category: tr("远程同步", "Remote"),
        run: () => {
          setShowPalette(false);
          openAccountManager("");
        },
      },
      {
        id: "act:init",
        title: "新建并初始化本地仓库 (git init)...",
        category: "仓库管理",
        run: () => {
          setShowPalette(false);
          setShowInitModal(true);
        },
      },
    ];

    if (activeRepo) {
      list.push(
        {
          id: "act:stage-modal",
          title: "打开暂存与提交窗口 (选择文件 / 区块 / 行级暂存与必填备注提交)...",
          category: "暂存与提交",
          run: () => {
            setShowPalette(false);
            setShowStageModal(true);
          },
        },
        {
          id: "act:stage-all",
          title: "暂存全部变更 (git add -A)",
          category: "暂存与提交",
          run: () => {
            setShowPalette(false);
            runRepoTask(
              () => gitApi.stageAll(activeRepo.path),
              "已暂存当前全部修改"
            );
          },
        },
        {
          id: "act:remote-auth",
          title: tr(
            "多远程源绑定与多平台同步推送配置 (同时推送到 GitHub / Gitee / GitLab)...",
            "Bind Multiple Remotes & Multi-Platform Simultaneous Push..."
          ),
          category: "远程同步",
          run: () => {
            setShowPalette(false);
            setShowRemoteConfigModal(true);
          },
        },
        {
          id: "act:fetch",
          title: "抓取所有远程更新 (git fetch --all --prune)",
          category: "远程同步",
          run: () => {
            setShowPalette(false);
            runRepoTask(
              async () => {
                await gitApi.fetch(activeRepo.path, "--all", true);
              },
              "远程分支与标签已抓取更新"
            );
          },
        },
        {
          id: "act:pull",
          title: "拉取当前分支更新 (git pull --autostash)",
          category: "远程同步",
          run: () => {
            setShowPalette(false);
            runRepoTask(
              async () => {
                await gitApi.pull(activeRepo.path, {
                  remote: "",
                  branch: "",
                  rebase: pullRebase,
                  autostash: true,
                });
              },
              "已拉取最新代码"
            );
          },
        },
        {
          id: "act:push",
          title: pushTags
            ? "推送当前分支及所有标签到远程 (git push --tags)"
            : "推送当前分支到远程 (git push)",
          category: "远程同步",
          run: () => {
            setShowPalette(false);
            const boundNames = remotes
              .filter((r) => r.syncPush !== false)
              .map((r) => r.name)
              .join(", ");
            runPushWithProgress(
              {
                title: tr("正在推送到远程", "Pushing to Remote"),
                targetDesc: `${status?.currentBranch || "HEAD"}${boundNames ? ` → ${boundNames}` : ""}`,
              },
              async () => {
                const out = await gitApi.push(activeRepo.path, {
                  remote: "",
                  branch: "",
                  setUpstream: false,
                  forceWithLease: false,
                  pushTags,
                  skipTags: !pushTags,
                });
                return out;
              },
              pushTags && tags.length > 0
                ? "已成功推送分支及本地标签到远程仓库"
                : "已成功推送到远程仓库"
            );
          },
        },
        {
          id: "act:push-tags",
          title: "推送所有本地标签到远程 (git push --tags)",
          category: "远程同步",
          run: () => {
            setShowPalette(false);
            runPushWithProgress(
              {
                title: tr("正在推送全部标签", "Pushing All Tags"),
                targetDesc: "--tags",
                phaseText: tr("正在推送所有本地标签到远程仓库，请稍候...", "Pushing all local tags to remote..."),
              },
              async () => {
                await gitApi.pushTag(activeRepo.path, "", "--tags");
              },
              "已将所有本地标签推送到远程仓库"
            );
          },
        },
        {
          id: "act:force-push",
          title: "安全强推当前分支 (git push --force-with-lease)",
          category: "远程同步",
          run: () => {
            setShowPalette(false);
            if (
              !window.confirm(
                "确定执行带租约保护的强制推送 (--force-with-lease) 吗？通常用于本地变基或 Amend 修订后更新个人远程分支。"
              )
            )
              return;
            runPushWithProgress(
              {
                title: tr("正在执行安全强推", "Force Pushing (--force-with-lease)"),
                targetDesc: `${status?.currentBranch || "HEAD"} (--force-with-lease)`,
              },
              async () => {
                await gitApi.push(activeRepo.path, {
                  remote: "",
                  branch: "",
                  setUpstream: false,
                  forceWithLease: true,
                  pushTags,
                  skipTags: !pushTags,
                });
              },
              "安全强推完成"
            );
          },
        },
        {
          id: "act:new-branch",
          title: "新建本地分支...",
          category: "分支操作",
          run: () => {
            setShowPalette(false);
            setNewBranchStart("HEAD");
          },
        },
        {
          id: "act:create-pr",
          title: "为当前分支创建拉取请求 (Pull / Merge Request)...",
          category: "分支操作",
          run: () => {
            setShowPalette(false);
            if (status?.currentBranch) {
              setPrSourceBranch(status.currentBranch);
            }
          },
        },
        {
          id: "act:reflog",
          title: "打开时光机恢复误删提交或分支 (git reflog)",
          category: "高级工具",
          run: () => {
            setShowPalette(false);
            setToolboxSection("reflog");
            setActiveTab("toolbox");
          },
        },
        {
          id: "act:archive",
          title: "导出当前版本为纯净源码 ZIP 包 (git archive)",
          category: "高级工具",
          run: async () => {
            setShowPalette(false);
            try {
              const p = await gitApi.exportArchiveZip(activeRepo.path, "HEAD");
              if (p) addToast("success", `已导出源码包: ${p}`);
            } catch (err) {
              addToast("error", extractErrorMessage(err));
            }
          },
        }
      );
    }

    return list;
  }, [activeRepo, pullRebase, pushTags, tags.length, status?.currentBranch, lang]);

  return (
    <div className="app-shell" data-file-drop-target>
      <div className="workspace-body">
        {/* 最左侧：可折叠的多仓库工作台侧边栏 */}
        {showRepoSidebar && (
          <RepoSidebar
            repos={repos}
            activeRepoId={activeRepoId}
            busy={busy}
            onSelectRepo={activateRepo}
            onAddLocal={handleAddLocalRepo}
            onScanWorkspace={handleScanWorkspace}
            onOpenClone={() => setShowCloneModal(true)}
            onOpenInit={() => setShowInitModal(true)}
            onFetchAll={handleFetchAll}
            onCollapse={() => setShowRepoSidebar(false)}
            onToggleStar={async (repo) => {
              await gitApi.updateRepositoryMeta(
                repo.id,
                repo.name,
                repo.group,
                !repo.starred
              );
              refreshRepoList(false);
            }}
            onRemoveRepo={async (repo) => {
              if (!window.confirm(`从工作台列表移除「${repo.name}」？（不会删除本地代码文件）`))
                return;
              await gitApi.removeRepository(repo.id);
              setOpenRepoIds((prev) => prev.filter((id) => id !== repo.id));
              const rest = await refreshRepoList(false);
              if (activeRepoId === repo.id) {
                setActiveRepoId(rest.length > 0 ? rest[0].id : null);
              }
            }}
            onOpenDir={(p) =>
              gitApi.openInFileManager(p).catch((e) => addToast("error", extractErrorMessage(e)))
            }
            onOpenTerminal={(p) =>
              gitApi.openInTerminal(p).catch((e) => addToast("error", extractErrorMessage(e)))
            }
          />
        )}

        {/* 右侧主区域 */}
        <main className="main-stage">
          <TopToolbar
            reposCount={repos.length}
            showRepoSidebar={showRepoSidebar}
            onToggleRepoSidebar={() => setShowRepoSidebar((s) => !s)}
            openRepos={openRepos}
            activeRepo={activeRepo}
            status={status}
            branches={branches}
            remotes={remotes}
            activeTab={activeTab}
            pullRebase={pullRebase}
            showBranchPanel={showBranchPanel}
            theme={theme}
            busy={busy}
            onSelectOpenTab={activateRepo}
            onCloseOpenTab={(id) => {
              const next = openRepoIds.filter((x) => x !== id);
              setOpenRepoIds(next);
              if (activeRepoId === id) {
                setActiveRepoId(next.length > 0 ? next[next.length - 1] : null);
              }
            }}
            onSwitchTab={setActiveTab}
            onToggleBranchPanel={() => setShowBranchPanel((s) => !s)}
            onQuickSwitchBranch={(b) => handleSwitchBranchRaw(b + "::__autostash__")}
            onOpenNewBranch={() => setNewBranchStart("HEAD")}
            onFetch={() =>
              runRepoTask(
                async () => {
                  if (activeRepo) await gitApi.fetch(activeRepo.path, "--all", true);
                },
                "已完成远程抓取更新 (Fetch --all --prune)"
              )
            }
            onPull={() =>
              runRepoTask(
                async () => {
                  if (activeRepo)
                    await gitApi.pull(activeRepo.path, {
                      remote: "",
                      branch: "",
                      rebase: pullRebase,
                      autostash: true,
                    });
                },
                pullRebase ? "已完成变基拉取 (Pull --rebase)" : "已完成合并拉取 (Pull)"
              )
            }
            onTogglePullRebase={() => setPullRebase((r) => !r)}
            onOpenStageModal={() => setShowStageModal(true)}
            onStageAll={() =>
              runRepoTask(
                async () => {
                  if (activeRepo) await gitApi.stageAll(activeRepo.path);
                },
                "已暂存当前全部修改 (git add -A)"
              )
            }
            onStageTracked={() =>
              runRepoTask(
                async () => {
                  if (activeRepo) await gitApi.stageTracked(activeRepo.path);
                },
                "已暂存所有已跟踪文件的修改 (git add -u)"
              )
            }
            onUnstageAll={() =>
              runRepoTask(
                async () => {
                  if (activeRepo) await gitApi.unstageAll(activeRepo.path);
                },
                "已取消全部已暂存文件"
              )
            }
            onPush={() => {
              if (!activeRepo) return;
              const boundList = remotes.filter((r) => r.syncPush !== false);
              const boundNames = boundList.map((r) => r.name).join(", ");
              const defaultOk =
                pushTags && tags.length > 0
                  ? tr("推送成功（已同步所有本地标签）！", "Pushed branch and tags successfully!")
                  : tr("推送成功！", "Pushed successfully!");
              runPushWithProgress(
                {
                  title: tr("正在推送到远程仓库", "Pushing to Remote"),
                  targetDesc: `${status?.currentBranch || "HEAD"}${boundNames ? ` → ${boundNames}` : ""}`,
                },
                async () => {
                  const out = await gitApi.push(activeRepo.path, {
                    remote: "",
                    branch: "",
                    setUpstream: false,
                    forceWithLease: false,
                    pushTags,
                    skipTags: !pushTags,
                  });
                  return boundList.length > 1 && out ? out : defaultOk;
                },
                defaultOk
              );
            }}
            pushTags={pushTags}
            tagsCount={tags.length}
            onTogglePushTags={() => setPushTags((v) => !v)}
            onPushAllTags={() => {
              if (!activeRepo) return;
              runPushWithProgress(
                {
                  title: tr("正在推送所有本地标签", "Pushing All Local Tags"),
                  targetDesc: "--tags",
                  phaseText: tr(
                    "正在推送所有本地标签到远程仓库，请稍候...",
                    "Pushing all local tags to remote..."
                  ),
                },
                async () => {
                  await gitApi.pushTag(activeRepo.path, "", "--tags");
                },
                tr("已将所有本地标签推送到远程仓库！", "Pushed all local tags to remote!")
              );
            }}
            onForcePush={() => {
              if (!activeRepo) return;
              if (
                !window.confirm(
                  tr(
                    "确定执行带租约保护的强制推送 (--force-with-lease) 吗？通常用于本地变基或 Amend 修订后更新个人远程分支。",
                    "Execute safe force push (--force-with-lease)? Typically used after rebasing or amending commits."
                  )
                )
              )
                return;
              runPushWithProgress(
                {
                  title: tr("正在执行安全强推", "Force Pushing (--force-with-lease)"),
                  targetDesc: `${status?.currentBranch || "HEAD"} (--force-with-lease)`,
                },
                async () => {
                  await gitApi.push(activeRepo.path, {
                    remote: "",
                    branch: "",
                    setUpstream: false,
                    forceWithLease: true,
                    pushTags,
                    skipTags: !pushTags,
                  });
                },
                tr("安全强推完成！", "Force-pushed with lease successfully!")
              );
            }}
            onToggleRemoteSyncPush={async (remoteName, enabled) => {
              if (!activeRepo) return;
              try {
                await gitApi.setRemoteSyncPush(activeRepo.path, remoteName, enabled);
                addToast(
                  "success",
                  enabled
                    ? tr(
                        `已绑定远程源 ${remoteName} 参与多源同时推送`,
                        `Bound "${remoteName}" for simultaneous push`
                      )
                    : tr(
                        `已取消远程源 ${remoteName} 的多源同时推送绑定`,
                        `Unbound "${remoteName}" from simultaneous push`
                      )
                );
                await refreshActiveRepo();
              } catch (err) {
                addToast("error", extractErrorMessage(err));
              }
            }}
            onOpenRemoteConfig={() => setShowRemoteConfigModal(true)}
            platformAccountsCount={platformAccounts.length}
            onOpenAccountManager={() => openAccountManager("")}
            onOpenStashModal={() => {
              setActiveTab("stash-tags");
            }}
            autoRefresh={autoRefresh}
            onToggleAutoRefresh={() => setAutoRefresh((v) => !v)}
            onRefresh={() => refreshActiveRepo(false)}
            onOpenCommandPalette={() => setShowPalette(true)}
            onToggleTheme={() => setTheme((t) => (t === "dark" ? "light" : "dark"))}
          />

          {/* 合并/变基/遴选/回滚/二分排错 异常中间态可视化引导横幅 */}
          {activeRepo && status && status.state !== "NORMAL" && (
            <div className="state-banner">
              <div style={{ display: "flex", alignItems: "center", gap: 8, minWidth: 0 }}>
                <AlertTriangle size={16} color="var(--warning)" style={{ flexShrink: 0 }} />
                <span>
                  <strong>[{status.state}]</strong> {status.stateDetail}
                </span>
              </div>
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                {status.state !== "BISECTING" && (
                  <button
                    className="btn-primary btn-xs"
                    disabled={status.conflicted.length > 0 || busy}
                    onClick={() =>
                      runRepoTask(
                        async () => {
                          await gitApi.continueOrAbortState(activeRepo.path, "continue");
                        },
                        `已完成 ${status.state} 继续操作`
                      )
                    }
                    title={
                      status.conflicted.length > 0
                        ? "请先解决全部冲突文件后再点击继续"
                        : "继续完成当前操作 (--continue)"
                    }
                  >
                    <Play size={12} /> 继续完成 (Continue)
                  </button>
                )}

                {(status.state === "REBASING" ||
                  status.state === "CHERRY_PICKING" ||
                  status.state === "REVERTING") && (
                  <button
                    className="btn btn-xs"
                    disabled={busy}
                    onClick={() =>
                      runRepoTask(
                        async () => {
                          await gitApi.continueOrAbortState(activeRepo.path, "skip");
                        },
                        "已跳过当前补丁步骤"
                      )
                    }
                  >
                    <SkipForward size={12} /> 跳过此步 (Skip)
                  </button>
                )}

                <button
                  className="btn-danger btn-xs"
                  disabled={busy}
                  onClick={() =>
                    runRepoTask(
                      async () => {
                        await gitApi.continueOrAbortState(activeRepo.path, "abort");
                      },
                      "已安全中止并还原到操作前状态"
                    )
                  }
                >
                  <XOctagon size={12} /> 安全中止并回滚 (Abort)
                </button>
              </div>
            </div>
          )}

          {/* 启动加载中进度视图 vs 空状态引导首页 vs 活动仓库工作区 */}
          {initialLoading && !status ? (
            <div className="startup-loading-shell" role="status" aria-live="polite">
              <div className="startup-loading-card">
                <img
                  src="/logo.svg"
                  alt="GitPulse"
                  style={{ width: 58, height: 58, borderRadius: 14, flexShrink: 0 }}
                />
                <div style={{ textAlign: "center" }}>
                  <h2 style={{ fontSize: 18, marginBottom: 6 }}>
                    {tr("正在加载仓库数据…", "Loading Repository Data…")}
                  </h2>
                  <p style={{ color: "var(--text-secondary)", fontSize: 12.5 }}>
                    {startupProgress.phaseText}
                  </p>
                </div>

                <div style={{ width: "100%", display: "flex", flexDirection: "column", gap: 8 }}>
                  <div className="commit-progress-header">
                    <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                      <Loader2 size={14} className="spin" color="var(--accent)" />
                      <span style={{ fontSize: 12, color: "var(--text-secondary)" }}>
                        {tr("正在扫描本地 Git 仓库状态", "Scanning local Git repositories")}
                      </span>
                    </div>
                    <span className="mono" style={{ fontSize: 11.5, color: "var(--text-secondary)" }}>
                      {Math.round(startupProgress.percent)}% · {startupProgress.elapsedSec.toFixed(1)}s
                    </span>
                  </div>
                  <div className="progress-track" style={{ height: 8 }}>
                    <div
                      className="progress-fill commit-progress-fill"
                      style={{
                        width: `${Math.min(100, Math.max(8, startupProgress.percent))}%`,
                      }}
                    />
                  </div>
                </div>

                <div style={{ fontSize: 11.5, color: "var(--text-muted)", textAlign: "center" }}>
                  {tr(
                    "仓库较多时首次读取分支、变更与提交图谱可能需要数秒，请稍候…",
                    "Reading branches, changes, and commit graphs may take a few seconds with many repos…"
                  )}
                </div>
              </div>
            </div>
          ) : !activeRepo ? (
            <div
              style={{
                flex: 1,
                overflowY: "auto",
                display: "flex",
                flexDirection: "column",
                alignItems: "center",
                justifyContent: "center",
                padding: 24,
                gap: 20,
              }}
            >
              <img
                src="/logo.svg"
                alt="GitPulse"
                style={{ width: 68, height: 68, borderRadius: 16, flexShrink: 0 }}
              />
              <div style={{ textAlign: "center", maxWidth: 520 }}>
                <h2 style={{ fontSize: 20, marginBottom: 8 }}>
                  {tr("欢迎使用 GitPulse 多仓库全图形化管理工作台", "Welcome to GitPulse Multi-Repository Visual Workbench")}
                </h2>
                <p style={{ color: "var(--text-secondary)", fontSize: 13 }}>
                  {tr("无需记忆繁琐命令行，从日常暂存提交、代码块级筛选、多轨道拓扑提交树到冲突解决、时光机恢复一应俱全。支持直接将电脑上的项目文件夹拖入窗口导入！", "Manage multiple Git repositories visually: stage files, hunks, or lines, explore commit graphs, resolve conflicts, and recover via reflog. Drag & drop project folders to import!")}
                </p>
              </div>

              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "repeat(auto-fit, minmax(210px, 1fr))",
                  gap: 12,
                  width: "100%",
                  maxWidth: 480,
                }}
              >
                <button
                  className="btn"
                  style={{
                    padding: "14px 16px",
                    flexDirection: "column",
                    alignItems: "flex-start",
                    gap: 8,
                  }}
                  onClick={handleAddLocalRepo}
                >
                  <FolderPlus size={22} color="var(--accent)" />
                  <div style={{ fontWeight: 600, fontSize: 14 }}>{tr("添加本地已有仓库", "Add Local Repository")}</div>
                  <div
                    style={{
                      fontSize: 12,
                      color: "var(--text-secondary)",
                      whiteSpace: "normal",
                      textAlign: "left",
                    }}
                  >
                    {tr("选择硬盘上的项目目录加入多仓库侧边栏", "Pick an existing Git project folder from disk")}
                  </div>
                </button>

                <button
                  className="btn"
                  style={{
                    padding: "14px 16px",
                    flexDirection: "column",
                    alignItems: "flex-start",
                    gap: 8,
                  }}
                  onClick={handleScanWorkspace}
                >
                  <FolderSearch size={22} color="var(--purple)" />
                  <div style={{ fontWeight: 600, fontSize: 14 }}>{tr("批量扫描工作空间", "Scan Workspace Folder")}</div>
                  <div
                    style={{
                      fontSize: 12,
                      color: "var(--text-secondary)",
                      whiteSpace: "normal",
                      textAlign: "left",
                    }}
                  >
                    {tr("选择父文件夹实时显示进度并导入全部 Git 仓库", "Scan a parent directory and batch-import all Git repositories")}
                  </div>
                </button>

                <button
                  className="btn"
                  style={{
                    padding: "14px 16px",
                    flexDirection: "column",
                    alignItems: "flex-start",
                    gap: 8,
                  }}
                  onClick={() => setShowCloneModal(true)}
                >
                  <DownloadCloud size={22} color="var(--success)" />
                  <div style={{ fontWeight: 600, fontSize: 14 }}>{tr("克隆远程仓库 (Clone)", "Clone Remote Repository")}</div>
                  <div
                    style={{
                      fontSize: 12,
                      color: "var(--text-secondary)",
                      whiteSpace: "normal",
                      textAlign: "left",
                    }}
                  >
                    {tr("支持公开与私有仓库账号密码认证克隆", "Clone public or private repositories with credentials")}
                  </div>
                </button>

                <button
                  className="btn"
                  style={{
                    padding: "14px 16px",
                    flexDirection: "column",
                    alignItems: "flex-start",
                    gap: 8,
                  }}
                  onClick={() => setShowInitModal(true)}
                >
                  <PlusSquare size={22} color="var(--warning)" />
                  <div style={{ fontWeight: 600, fontSize: 14 }}>{tr("新建空白仓库 (Init)", "Initialize New Repository")}</div>
                  <div
                    style={{
                      fontSize: 12,
                      color: "var(--text-secondary)",
                      whiteSpace: "normal",
                      textAlign: "left",
                    }}
                  >
                    {tr("初始化新项目并自动生成 .gitignore 与首笔提交", "Initialize a new Git repo with .gitignore & initial commit")}
                  </div>
                </button>
              </div>
            </div>
          ) : (
            <div className="workspace-content-row">
              {/* 可折叠的分支/远程/标签树导航栏（含未提交角标与完整右键菜单） */}
              {showBranchPanel && (
                <BranchExplorer
                  branches={branches}
                  remotes={remotes}
                  tags={tags}
                  stashes={stashes}
                  currentBranch={status?.currentBranch || ""}
                  currentUncommittedCount={currentUncommittedCount}
                  onSwitchBranch={handleSwitchBranchRaw}
                  onOpenCheckoutModal={(b) => setCheckoutModalBranch(b)}
                  onCreateBranchFrom={(base) => setNewBranchStart(base)}
                  onMergeBranch={(src) => setMergeSourceBranch(src)}
                  onRebaseOnto={(onto) => {
                    if (
                      !window.confirm(
                        `确定将当前变更 (${status?.currentBranch}) 变基到 ${onto} 之上吗？(将启用 --autostash 自动保护未提交修改)`
                      )
                    )
                      return;
                    runRepoTask(
                      async () => {
                        await gitApi.rebaseBranch(activeRepo.path, onto, true);
                      },
                      `已将当前变更变基到 ${onto}`
                    );
                  }}
                  onFetchBranch={(bName) =>
                    runRepoTask(
                      async () => {
                        await gitApi.fetchBranch(activeRepo.path, bName);
                      },
                      `已获取 ${bName} 的最新远程引用`
                    )
                  }
                  onPullTrackedBranch={(localBranch) =>
                    runRepoTask(
                      async () => {
                        await gitApi.pullTrackedBranch(
                          activeRepo.path,
                          localBranch,
                          pullRebase
                        );
                      },
                      `已拉取 ${localBranch} 的远程跟踪分支更新`
                    )
                  }
                  onPushTrackedBranch={(b) => {
                    if (!b.upstream) return;
                    const slash = b.upstream.indexOf("/");
                    const rem = slash > 0 ? b.upstream.slice(0, slash) : "origin";
                    const rBr = slash > 0 ? b.upstream.slice(slash + 1) : b.name;
                    runPushWithProgress(
                      {
                        title: tr("正在推送分支", "Pushing Branch"),
                        targetDesc: `${b.name} → ${b.upstream}`,
                      },
                      async () => {
                        await gitApi.push(activeRepo.path, {
                          remote: rem,
                          branch: `${b.name}:${rBr}`,
                          setUpstream: false,
                          forceWithLease: false,
                          pushTags,
                          skipTags: !pushTags,
                        });
                      },
                      `已推送到 ${b.upstream}`
                    );
                  }}
                  onPushBranchToRemote={(localBranch, rem, rBr, setUp) =>
                    runPushWithProgress(
                      {
                        title: tr("正在推送分支", "Pushing Branch"),
                        targetDesc: `${localBranch} → ${rem}/${rBr}`,
                      },
                      async () => {
                        await gitApi.push(activeRepo.path, {
                          remote: rem,
                          branch: `${localBranch}:${rBr}`,
                          setUpstream: setUp,
                          forceWithLease: false,
                          pushTags,
                          skipTags: !pushTags,
                          singleRemote: true,
                        });
                      },
                      `已推送到 ${rem}/${rBr}`
                    )
                  }
                  onPushBranchToMultipleRemotes={(localBranch, targetRemotes) =>
                    runPushWithProgress(
                      {
                        title: tr("正在多源同步推送", "Pushing to Multiple Remotes"),
                        targetDesc: `${localBranch} → ${targetRemotes.join(", ")}`,
                      },
                      async () => {
                        const out = await gitApi.push(activeRepo.path, {
                          remote: "",
                          remotes: targetRemotes,
                          branch: localBranch,
                          setUpstream: true,
                          forceWithLease: false,
                          pushTags,
                          skipTags: !pushTags,
                        });
                        return out;
                      },
                      `已将 ${localBranch} 同时推送到 ${targetRemotes.join("、")}`
                    )
                  }
                  onOpenCustomPushModal={(b) => setCustomPushBranch(b)}
                  onSetUpstream={(localBranch, upstream) =>
                    runRepoTask(
                      () =>
                        gitApi.setUpstreamBranch(
                          activeRepo.path,
                          localBranch,
                          upstream
                        ),
                      upstream
                        ? `已将 ${localBranch} 跟踪到 ${upstream}`
                        : `已取消 ${localBranch} 的远程跟踪`
                    )
                  }
                  onCompareWithCurrent={(targetBranch) =>
                    setCompareTargetBranch(targetBranch)
                  }
                  onRenameBranch={(oldName) => setRenameTargetBranch(oldName)}
                  onDeleteBranch={(b) => {
                    if (b.isCurrent) {
                      addToast(
                        "info",
                        `分支 "${b.name}" 是当前正在检出使用的分支，请先检出其他分支后再删除`
                      );
                      return;
                    }
                    setDeleteTargetBranch(b);
                  }}
                  onCreatePullRequest={(bName) => setPrSourceBranch(bName)}
                  onCheckoutTag={(tagName) =>
                    runRepoTask(
                      () => gitApi.checkoutRef(activeRepo.path, tagName),
                      `已检出标签 ${tagName}`
                    )
                  }
                  onPushTag={(tagName) =>
                    runRepoTask(
                      async () => {
                        await gitApi.pushTag(activeRepo.path, "", tagName);
                      },
                      tr(`已推送标签 ${tagName} 至远程`, `Pushed tag ${tagName} to remote`)
                    )
                  }
                  onJumpToHistoryRef={(ref) => {
                    const nextFilter = { ...logFilter, allRefs: false, ref, skip: 0 };
                    setLogFilter(nextFilter);
                    setActiveTab("graph");
                    loadCommitGraph(activeRepo.path, nextFilter);
                  }}
                  onOpenStashTab={() => setActiveTab("stash-tags")}
                  onOpenRemotesSettings={() => setShowRemoteConfigModal(true)}
                />
              )}

              {/* 五大主模块视图 */}
              {activeTab === "changes" && (
                <ChangesView
                  repoPath={activeRepo.path}
                  status={status}
                  selectedFile={selectedFile}
                  diff={fileDiff}
                  diffLoading={diffLoading}
                  ignoreWhitespace={ignoreWhitespace}
                  busy={busy}
                  onSelectFile={setSelectedFile}
                  onToggleWhitespace={() => setIgnoreWhitespace((w) => !w)}
                  onStageFiles={(paths) =>
                    runRepoTask(() => gitApi.stageFiles(activeRepo.path, paths))
                  }
                  onStageAll={() =>
                    runRepoTask(() => gitApi.stageAll(activeRepo.path))
                  }
                  onUnstageFiles={(paths) =>
                    runRepoTask(() => gitApi.unstageFiles(activeRepo.path, paths))
                  }
                  onUnstageAll={() =>
                    runRepoTask(() => gitApi.unstageAll(activeRepo.path))
                  }
                  onDiscardFiles={(files) => {
                    if (
                      !window.confirm(
                        `确定永久放弃所选 ${files.length} 个文件的本地未提交修改吗？此操作无法恢复。`
                      )
                    )
                      return;
                    const tracked = files
                      .filter((f) => f.stageArea !== "untracked")
                      .map((f) => f.path);
                    const untracked = files
                      .filter((f) => f.stageArea === "untracked")
                      .map((f) => f.path);
                    runRepoTask(
                      () => gitApi.discardFiles(activeRepo.path, tracked, untracked),
                      "已放弃所选文件的本地修改"
                    );
                    setSelectedFile(null);
                  }}
                  onCleanUntracked={() => {
                    if (
                      !window.confirm(
                        "确定清理删除所有未跟踪的新文件与目录 (git clean -fd) 吗？"
                      )
                    )
                      return;
                    runRepoTask(
                      async () => {
                        await gitApi.cleanUntracked(activeRepo.path);
                      },
                      "已清理未跟踪新文件"
                    );
                  }}
                  onHunkAction={(hunk: DiffHunk, action, customLabel?: string) =>
                    runRepoTask(
                      () =>
                        gitApi.applyHunkPatch(activeRepo.path, hunk.rawPatch, action),
                      customLabel ||
                        (action === "stage"
                          ? "已暂存所选代码块"
                          : action === "unstage"
                          ? "已取消暂存所选代码块"
                          : "已丢弃该代码块修改")
                    )
                  }
                  onResolveConflict={(fp, strategy) =>
                    runRepoTask(
                      () => gitApi.resolveConflict(activeRepo.path, fp, strategy),
                      strategy.startsWith("write::")
                        ? tr(
                            `已保存 ${fp} 的冲突块选择，请继续处理剩余冲突点`,
                            `Saved block resolution in ${fp}`
                          )
                        : tr(
                            `已解决冲突并移入暂存区: ${fp}`,
                            `Resolved conflict and staged: ${fp}`
                          )
                    )
                  }
                  onCommit={async (opts: CommitOptions) => {
                    setBusy(true);
                    try {
                      await gitApi.commit(activeRepo.path, opts);
                      addToast(
                        "success",
                        opts.pushAfter ? "已完成提交并推送至远程！" : "提交成功！"
                      );
                      setSelectedFile(null);
                      await refreshActiveRepo();
                      return true;
                    } catch (err) {
                      const errMsg = extractErrorMessage(err);
                      if (opts.pushAfter && tryHandlePushRejected(errMsg)) {
                        setSelectedFile(null);
                        await refreshActiveRepo();
                        addToast(
                          "info",
                          tr(
                            "本地提交已完成！远程分支包含未同步提交，请选择推送同步方案。",
                            "Local commit completed! Choose how to sync and push to remote."
                          )
                        );
                        return true;
                      }
                      addToast("error", errMsg);
                      return false;
                    } finally {
                      setBusy(false);
                    }
                  }}
                  onLoadLastCommitMsg={() =>
                    gitApi.getLastCommitMessage(activeRepo.path)
                  }
                  onOpenStageModal={() => setShowStageModal(true)}
                  onShowHistory={(relPath) => {
                    const next = {
                      ...logFilter,
                      filePath: relPath,
                      allRefs: false,
                      ref: "HEAD",
                      skip: 0,
                    };
                    setLogFilter(next);
                    setActiveTab("graph");
                    loadCommitGraph(activeRepo.path, next);
                  }}
                  onShowBlame={(relPath) => {
                    setBlameTargetFile(relPath);
                    setActiveTab("files");
                  }}
                  onRefreshRepo={refreshActiveRepo}
                  onToast={addToast}
                />
              )}

              {activeTab === "graph" && (
                <CommitGraphView
                  repoPath={activeRepo.path}
                  repoName={activeRepo.name}
                  tags={tags}
                  onToast={addToast}
                  commits={commits}
                  branches={branches}
                  loading={graphLoading}
                  filterOptions={logFilter}
                  selectedCommit={selectedCommit}
                  selectedCommitFile={selectedCommitFile}
                  commitFileDiff={commitFileDiff}
                  diffLoading={commitDiffLoading}
                  onUpdateFilter={(patch) => {
                    const next = { ...logFilter, ...patch };
                    setLogFilter(next);
                    loadCommitGraph(activeRepo.path, next);
                  }}
                  onLoadMore={() => {
                    const next = {
                      ...logFilter,
                      maxCount: (logFilter.maxCount || 250) + 250,
                    };
                    setLogFilter(next);
                    loadCommitGraph(activeRepo.path, next);
                  }}
                  onSelectCommit={handleSelectCommit}
                  onCloseCommitDetail={() => {
                    setSelectedCommit(null);
                    setSelectedCommitFile(null);
                    setCommitFileDiff(null);
                  }}
                  onSelectCommitFile={handleSelectCommitFile}
                  onCreateBranchAt={(hash) => setNewBranchStart(hash)}
                  onCreateTagAt={async (hash) => {
                    const tName = window.prompt(
                      `基于提交 ${hash.slice(0, 7)} 创建标签，请输入标签名 (如 v1.0.1):`
                    );
                    if (!tName) return;
                    const tMsg = window.prompt("附注说明 (可留空创建轻量标签):", "") || "";
                    runRepoTask(
                      async () => {
                        await gitApi.createTag(
                          activeRepo.path,
                          tName,
                          hash,
                          tMsg,
                          false
                        );
                      },
                      `已创建标签 ${tName}`
                    );
                  }}
                  onCheckoutCommit={(hash) =>
                    runRepoTask(
                      () => gitApi.checkoutRef(activeRepo.path, hash),
                      `已检出提交 ${hash.slice(0, 7)}`
                    )
                  }
                  onCherryPick={(hash) =>
                    runRepoTask(
                      async () => {
                        await gitApi.cherryPick(activeRepo.path, hash, false);
                      },
                      `已遴选提交 ${hash.slice(0, 7)} 到当前分支`
                    )
                  }
                  onRevertCommit={(hash) =>
                    runRepoTask(
                      async () => {
                        await gitApi.revertCommit(activeRepo.path, hash, false);
                      },
                      `已生成反向提交回滚 ${hash.slice(0, 7)}`
                    )
                  }
                  onOpenResetModal={(c) => setResetTargetCommit(c)}
                  onMergeCommit={(hash) =>
                    runRepoTask(
                      async () => {
                        await gitApi.mergeBranch(
                          activeRepo.path,
                          hash,
                          false,
                          false,
                          ""
                        );
                      },
                      `已合并提交 ${hash.slice(0, 7)}`
                    )
                  }
                  onRebaseOntoCommit={(hash) =>
                    runRepoTask(
                      async () => {
                        await gitApi.rebaseBranch(activeRepo.path, hash, true);
                      },
                      `已将当前分支变基到 ${hash.slice(0, 7)}`
                    )
                  }
                  onCopyText={(txt, label) => {
                    gitApi.copyToClipboard(txt);
                    addToast("info", `已复制${label}`);
                  }}
                />
              )}

              {activeTab === "files" && (
                <FilesBlameView
                  repoPath={activeRepo.path}
                  currentRef={status?.headHash || ""}
                  initialFilePath={blameTargetFile}
                  onJumpToCommit={(hash) => {
                    setActiveTab("graph");
                    handleSelectCommit(hash);
                  }}
                  onShowFileHistoryInGraph={(filePath) => {
                    const next = {
                      ...logFilter,
                      filePath,
                      allRefs: false,
                      ref: "HEAD",
                      skip: 0,
                    };
                    setLogFilter(next);
                    setActiveTab("graph");
                    loadCommitGraph(activeRepo.path, next);
                  }}
                  onToast={addToast}
                />
              )}

              {activeTab === "stash-tags" && (
                <StashTagView
                  repoPath={activeRepo.path}
                  stashes={stashes}
                  tags={tags}
                  remotes={remotes}
                  busy={busy}
                  onRefreshAll={refreshActiveRepo}
                  onToast={addToast}
                />
              )}

              {activeTab === "toolbox" && (
                <ToolboxView
                  repoPath={activeRepo.path}
                  repoState={status?.state || "NORMAL"}
                  branches={branches}
                  remotes={remotes}
                  platformAccounts={platformAccounts}
                  currentBranch={status?.currentBranch || ""}
                  pushTags={pushTags}
                  initialSection={toolboxSection}
                  onOpenRemoteModal={() => setShowRemoteConfigModal(true)}
                  onOpenAccountManager={openAccountManager}
                  onRefreshAll={refreshActiveRepo}
                  onImportWorktreeAsRepo={async (dirPath) => {
                    try {
                      const info = await gitApi.addLocalRepository(dirPath, "工作树/子模块");
                      await refreshRepoList(false);
                      activateRepo(info);
                    } catch (err) {
                      addToast("error", extractErrorMessage(err));
                    }
                  }}
                  onToast={addToast}
                />
              )}
            </div>
          )}
        </main>
      </div>

      {/* 底部常驻状态栏与可折叠 Git 命令审计控制台 */}
      <CommandLogDrawer
        gitVersion={gitVersion}
        activeRepoPath={activeRepo?.path || ""}
        logs={commandLogs}
        expanded={logExpanded}
        onToggleExpand={() => setLogExpanded((e) => !e)}
        onClearLogs={() => {
          gitApi.clearCommandLogs();
          setCommandLogs([]);
        }}
      />

      {/* 批量扫描仓库实时进度弹窗 */}
      <ScanProgressModal
        open={showScanModal}
        progress={scanProgress}
        importedNames={scanImportedNames}
        onClose={() => setShowScanModal(false)}
      />

      {/* 暂存与提交专属工作台弹窗 */}
      {activeRepo && (
        <StageCommitModal
          open={showStageModal}
          repoPath={activeRepo.path}
          repoName={activeRepo.name}
          status={status}
          busy={busy}
          initialSelectedFile={selectedFile}
          onClose={() => setShowStageModal(false)}
          onRefreshRepo={refreshActiveRepo}
          onShowHistory={(relPath) => {
            const next = {
              ...logFilter,
              filePath: relPath,
              allRefs: false,
              ref: "HEAD",
              skip: 0,
            };
            setLogFilter(next);
            setActiveTab("graph");
            loadCommitGraph(activeRepo.path, next);
          }}
          onShowBlame={(relPath) => {
            setBlameTargetFile(relPath);
            setActiveTab("files");
          }}
          onPushRejected={tryHandlePushRejected}
          onToast={addToast}
        />
      )}

      {/* 推送受阻 (non-fast-forward) 一键拉取合并/变基/强制覆盖弹窗 */}
      {activeRepo && (
        <PushRejectedModal
          open={Boolean(pushRejectedInfo)}
          repoPath={activeRepo.path}
          info={pushRejectedInfo}
          pushTags={pushTags}
          onClose={() => setPushRejectedInfo(null)}
          onRefreshAll={refreshActiveRepo}
          onJumpToConflicts={() => setActiveTab("changes")}
          onToast={addToast}
        />
      )}

      {/* 远程源管理、多平台同时推送绑定与账号密码配置弹窗 */}
      {activeRepo && (
        <RemoteConfigModal
          open={showRemoteConfigModal}
          repoPath={activeRepo.path}
          remotes={remotes}
          platformAccounts={platformAccounts}
          currentBranch={status?.currentBranch || ""}
          pushTags={pushTags}
          onPushRejected={tryHandlePushRejected}
          onOpenAccountManager={openAccountManager}
          onPlatformAccountsChanged={setPlatformAccounts}
          onClose={() => setShowRemoteConfigModal(false)}
          onRefreshAll={refreshActiveRepo}
          onToast={addToast}
        />
      )}

      {/* 分支右键菜单配套弹窗组 */}
      <CheckoutBranchModal
        open={Boolean(checkoutModalBranch)}
        branch={checkoutModalBranch}
        uncommittedCount={currentUncommittedCount}
        onClose={() => setCheckoutModalBranch(null)}
        onConfirm={(targetBranch, autoStash) => {
          setCheckoutModalBranch(null);
          if (!activeRepo) return;
          runRepoTask(
            () => gitApi.switchBranch(activeRepo.path, targetBranch, autoStash),
            `已检出分支 ${targetBranch}`
          );
        }}
      />

      <PushBranchModal
        open={Boolean(customPushBranch)}
        branch={customPushBranch}
        remotes={remotes}
        defaultPushTags={pushTags}
        onClose={() => setCustomPushBranch(null)}
        onSubmit={(
          localBr,
          rem,
          remBr,
          setUp,
          forceLease,
          includeTags,
          selectedRemotes
        ) => {
          setCustomPushBranch(null);
          if (!activeRepo) return;
          const multiTargets =
            selectedRemotes && selectedRemotes.length > 1 ? selectedRemotes : undefined;
          runPushWithProgress(
            {
              title: tr("正在推送分支", "Pushing Branch"),
              targetDesc: multiTargets
                ? `${localBr} → ${multiTargets.join(", ")}`
                : `${localBr} → ${rem}/${remBr}`,
            },
            async () => {
              const out = await gitApi.push(activeRepo.path, {
                remote: multiTargets ? "" : rem,
                remotes: multiTargets,
                branch: `${localBr}:${remBr}`,
                setUpstream: setUp,
                forceWithLease: forceLease,
                pushTags: includeTags,
                skipTags: !includeTags,
                singleRemote: !multiTargets,
              });
              return multiTargets ? out : undefined;
            },
            multiTargets
              ? `已同时推送 ${localBr} 到 ${multiTargets.join("、")}`
              : `已推送 ${localBr} 到 ${rem}/${remBr}`
          );
        }}
      />

      <RenameBranchModal
        open={Boolean(renameTargetBranch)}
        branchName={renameTargetBranch}
        onClose={() => setRenameTargetBranch(null)}
        onSubmit={(oldName, newName) => {
          setRenameTargetBranch(null);
          if (!activeRepo) return;
          runRepoTask(
            () => gitApi.renameBranch(activeRepo.path, oldName, newName),
            `分支已重命名为 ${newName}`
          );
        }}
      />

      <DeleteBranchModal
        open={Boolean(deleteTargetBranch)}
        branch={deleteTargetBranch}
        onClose={() => setDeleteTargetBranch(null)}
        onSubmit={(b, force, alsoDeleteUpstream) => {
          setDeleteTargetBranch(null);
          if (!activeRepo) return;
          runRepoTask(
            async () => {
              await gitApi.deleteBranch(activeRepo.path, b.name, b.isRemote, force);
              if (!b.isRemote && alsoDeleteUpstream && b.upstream) {
                await gitApi.deleteBranch(activeRepo.path, b.upstream, true, true);
              }
            },
            alsoDeleteUpstream && b.upstream
              ? `已删除分支 ${b.name} 及其远程跟踪分支 ${b.upstream}`
              : `已删除分支 ${b.name}`
          );
        }}
      />

      {activeRepo && (
        <CompareBranchModal
          open={Boolean(compareTargetBranch)}
          repoPath={activeRepo.path}
          targetBranch={compareTargetBranch}
          onClose={() => setCompareTargetBranch(null)}
          onToast={addToast}
        />
      )}

      {activeRepo && (
        <CreatePullRequestModal
          open={Boolean(prSourceBranch)}
          repoPath={activeRepo.path}
          sourceBranch={prSourceBranch}
          branches={branches}
          remotes={remotes}
          onClose={() => setPrSourceBranch(null)}
          onPushFirstAndOpen={(srcBranch, remName, createUrl) => {
            setPrSourceBranch(null);
            runRepoTask(
              async () => {
                await gitApi.push(activeRepo.path, {
                  remote: remName,
                  branch: `${srcBranch}:${srcBranch}`,
                  setUpstream: true,
                  forceWithLease: false,
                  pushTags,
                  skipTags: !pushTags,
                });
                await gitApi.openURLInBrowser(createUrl);
              },
              `已推送分支 ${srcBranch} 并打开创建拉取请求页面`
            );
          }}
          onToast={addToast}
        />
      )}

      {/* 各类人性化向导弹窗 */}
      <PlatformAccountModal
        open={showAccountManagerModal}
        accounts={platformAccounts}
        initialPlatform={accountManagerInitialPlatform}
        onClose={() => setShowAccountManagerModal(false)}
        onAccountsChanged={(next) => {
          setPlatformAccounts(next);
          if (activeRepo) {
            void refreshActiveRepo(true);
          }
        }}
        onToast={addToast}
      />

      <CloneModal
        open={showCloneModal}
        busy={busy}
        platformAccounts={platformAccounts}
        onOpenAccountManager={openAccountManager}
        onClose={() => setShowCloneModal(false)}
        onSubmit={async (opts) => {
          setBusy(true);
          try {
            const info = await gitApi.cloneRepository(opts);
            setShowCloneModal(false);
            await refreshRepoList(false);
            activateRepo(info);
            addToast("success", `克隆成功并已打开: ${info.name}`);
          } catch (err) {
            addToast("error", extractErrorMessage(err));
          } finally {
            setBusy(false);
          }
        }}
      />

      <InitModal
        open={showInitModal}
        busy={busy}
        onClose={() => setShowInitModal(false)}
        onSubmit={async (opts) => {
          setBusy(true);
          try {
            const info = await gitApi.initRepository(opts);
            setShowInitModal(false);
            await refreshRepoList(false);
            activateRepo(info);
            addToast("success", `仓库初始化完成: ${info.name}`);
          } catch (err) {
            addToast("error", extractErrorMessage(err));
          } finally {
            setBusy(false);
          }
        }}
      />

      <CreateBranchModal
        open={Boolean(newBranchStart)}
        startPoint={newBranchStart || "HEAD"}
        onClose={() => setNewBranchStart(null)}
        onSubmit={(bName, base, checkout) => {
          setNewBranchStart(null);
          if (!activeRepo) return;
          runRepoTask(
            () => gitApi.createBranch(activeRepo.path, bName, base, checkout),
            `分支 ${bName} 创建成功`
          );
        }}
      />

      <MergeModal
        open={Boolean(mergeSourceBranch)}
        sourceBranch={mergeSourceBranch || ""}
        currentBranch={status?.currentBranch || ""}
        onClose={() => setMergeSourceBranch(null)}
        onSubmit={(noFF, squash, msg) => {
          const src = mergeSourceBranch;
          setMergeSourceBranch(null);
          if (!activeRepo || !src) return;
          runRepoTask(
            async () => {
              await gitApi.mergeBranch(activeRepo.path, src, noFF, squash, msg);
            },
            squash
              ? `已将 ${src} 压缩合并至暂存区，请撰写提交说明完成提交`
              : `已成功将 ${src} 合并到当前分支`
          );
        }}
      />

      <ResetModal
        open={Boolean(resetTargetCommit)}
        commit={resetTargetCommit}
        currentBranch={status?.currentBranch || "HEAD"}
        onClose={() => setResetTargetCommit(null)}
        onSubmit={(hash, mode) => {
          setResetTargetCommit(null);
          if (!activeRepo) return;
          runRepoTask(
            async () => {
              await gitApi.resetToCommit(activeRepo.path, hash, mode);
            },
            `已执行 ${mode.toUpperCase()} 重置至 ${hash.slice(0, 7)}`
          );
        }}
      />

      <CommandPalette
        open={showPalette}
        repoPath={activeRepo?.path || ""}
        repos={repos}
        branches={branches}
        actions={paletteActions}
        onSelectRepo={activateRepo}
        onSwitchBranch={handleSwitchBranchRaw}
        onRefreshAll={refreshActiveRepo}
        onClose={() => setShowPalette(false)}
      />

      {/* 推送进度提示小窗口 */}
      <PushProgressModal
        state={pushProgress}
        onClose={() => setPushProgress(null)}
      />

      {/* 右下角轻提示通知栈 */}
      {toasts.length > 0 && (
        <div className="toast-stack">
          {toasts.map((t) => (
            <div key={t.id} className={`toast-item ${t.type}`}>
              <div style={{ flex: 1, wordBreak: "break-word" }}>{t.text}</div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
