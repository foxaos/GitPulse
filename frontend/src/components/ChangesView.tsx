import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  FolderTree,
  List,
  Plus,
  Minus,
  RotateCcw,
  AlertOctagon,
  AlertCircle,
  Send,
  GitCommitHorizontal,
  Folder,
  ChevronRight,
  ChevronDown,
  FilePlus2,
  Loader2,
} from "lucide-react";
import type {
  CommitOptions,
  DiffHunk,
  FileChange,
  FileDiffResult,
  RepoStatus,
} from "../types/git";
import { buildPathTree, type TreeFolderNode } from "../utils/tree";
import { useI18n } from "../i18n";
import { gitApi, extractErrorMessage } from "../services/api";
import { DiffViewer } from "./DiffViewer";
import {
  ContextMenuTarget,
  CustomPathActionModal,
  FileContextMenu,
  FileStatusIcon,
  IgnorePatternModal,
} from "./FileContextMenu";

interface ChangesViewProps {
  repoPath: string;
  status: RepoStatus | null;
  selectedFile: FileChange | null;
  diff: FileDiffResult | null;
  diffLoading: boolean;
  ignoreWhitespace: boolean;
  busy: boolean;
  onSelectFile: (file: FileChange | null) => void;
  onToggleWhitespace: () => void;
  onStageFiles: (paths: string[]) => void;
  onStageAll: () => void;
  onUnstageFiles: (paths: string[]) => void;
  onUnstageAll: () => void;
  onDiscardFiles: (files: FileChange[]) => void;
  onCleanUntracked: () => void;
  onHunkAction: (
    hunk: DiffHunk,
    action: "stage" | "unstage" | "discard",
    summaryLabel?: string
  ) => void;
  onResolveConflict: (filePath: string, strategy: string) => void;
  onCommit: (opts: CommitOptions) => Promise<boolean>;
  onLoadLastCommitMsg: () => Promise<string>;
  onOpenStageModal?: () => void;
  onShowHistory?: (relPath: string) => void;
  onShowBlame?: (relPath: string) => void;
  onRefreshRepo: () => void;
  onToast: (type: "success" | "error" | "info", msg: string) => void;
}

const COMMIT_PREFIXES = [
  { prefix: "feat: ", zh: "feat 新功能", en: "feat" },
  { prefix: "fix: ", zh: "fix 修缺陷", en: "fix" },
  { prefix: "refactor: ", zh: "refactor 重构", en: "refactor" },
  { prefix: "docs: ", zh: "docs 文档", en: "docs" },
  { prefix: "perf: ", zh: "perf 性能", en: "perf" },
  { prefix: "style: ", zh: "style 格式", en: "style" },
  { prefix: "chore: ", zh: "chore 杂项", en: "chore" },
];

export const ChangesView: React.FC<ChangesViewProps> = ({
  repoPath,
  status,
  selectedFile,
  diff,
  diffLoading,
  ignoreWhitespace,
  busy,
  onSelectFile,
  onToggleWhitespace,
  onStageFiles,
  onStageAll,
  onUnstageFiles,
  onUnstageAll,
  onDiscardFiles,
  onHunkAction,
  onResolveConflict,
  onCommit,
  onLoadLastCommitMsg,
  onOpenStageModal,
  onShowHistory,
  onShowBlame,
  onRefreshRepo,
  onToast,
}) => {
  const { tr } = useI18n();
  const [treeMode, setTreeMode] = useState(false);
  const [collapsedDirs, setCollapsedDirs] = useState<Record<string, boolean>>({});
  const [stagedRenderLimit, setStagedRenderLimit] = useState(400);
  const [unstagedRenderLimit, setUnstagedRenderLimit] = useState(400);

  // 可拖拽左右分栏宽度（未手动拖拽时使用自适应 CSS clamp 宽度）
  const hostRef = useRef<HTMLDivElement | null>(null);
  const [customLeftPct, setCustomLeftPct] = useState<number | null>(null);
  const [draggingResizer, setDraggingResizer] = useState(false);

  const startResizeLeft = (e: React.MouseEvent) => {
    e.preventDefault();
    const host = hostRef.current;
    if (!host) return;
    setDraggingResizer(true);

    const onMove = (ev: MouseEvent) => {
      const rect = host.getBoundingClientRect();
      if (rect.width <= 0) return;
      const pct = ((ev.clientX - rect.left) / rect.width) * 100;
      setCustomLeftPct(Math.max(24, Math.min(62, pct)));
    };
    const onUp = () => {
      setDraggingResizer(false);
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  };

  // 支持多选（单击 / Ctrl多选 / Shift连选），驱动「暂存所选」与「取消选定暂存」
  const [selectedStagedPaths, setSelectedStagedPaths] = useState<string[]>([]);
  const [selectedUnstagedPaths, setSelectedUnstagedPaths] = useState<string[]>([]);
  const [lastAnchor, setLastAnchor] = useState<{ area: "staged" | "unstaged"; path: string } | null>(null);

  // 右键上下文菜单及辅助弹窗状态
  const [ctxTarget, setCtxTarget] = useState<ContextMenuTarget | null>(null);
  const [ignoreModalState, setIgnoreModalState] = useState<{
    open: boolean;
    path: string;
    isDir: boolean;
  }>({ open: false, path: "", isDir: false });
  const [customModalPath, setCustomModalPath] = useState<string | null>(null);

  // 提交备注编辑器
  const [commitMsg, setCommitMsg] = useState("");
  const [commitMsgError, setCommitMsgError] = useState("");
  const [commitProgress, setCommitProgress] = useState<{
    pushAfter: boolean;
    phaseText: string;
    percent: number;
    elapsedSec: number;
  } | null>(null);
  const commitStartAtRef = useRef<number>(0);

  const isCommitInFlight = Boolean(commitProgress);
  useEffect(() => {
    if (!isCommitInFlight) return;
    const timer = window.setInterval(() => {
      const elapsedSec = (Date.now() - commitStartAtRef.current) / 1000;
      setCommitProgress((prev) => {
        if (!prev) return null;
        const nextPercent =
          prev.percent < 84
            ? Math.min(84, prev.percent + (prev.pushAfter ? 1.8 : 3.4))
            : prev.percent;
        return {
          ...prev,
          percent: nextPercent,
          elapsedSec,
        };
      });
    }, 250);
    return () => window.clearInterval(timer);
  }, [isCommitInFlight]);
  const [amend, setAmend] = useState(false);
  const [allowEmpty, setAllowEmpty] = useState(false);
  const [noVerify, setNoVerify] = useState(false);
  const [signoff, setSignoff] = useState(false);
  const commitInputRef = useRef<HTMLTextAreaElement | null>(null);

  const unstagedCombined = useMemo(() => {
    if (!status) return [];
    return [...status.unstaged, ...status.untracked];
  }, [status]);

  const stagedList = useMemo(() => status?.staged || [], [status]);

  const stagedTree = useMemo(
    () =>
      buildPathTree(
        stagedList,
        (f) => f.path,
        (f) => Boolean(f.isDir)
      ),
    [stagedList]
  );

  const unstagedTree = useMemo(
    () =>
      buildPathTree(
        unstagedCombined,
        (f) => f.path,
        (f) => Boolean(f.isDir)
      ),
    [unstagedCombined]
  );

  // 同步清理已移出对应区域的多选路径
  useEffect(() => {
    const stSet = new Set(stagedList.map((f) => f.path));
    const unSet = new Set(unstagedCombined.map((f) => f.path));
    setSelectedStagedPaths((prev) => prev.filter((p) => stSet.has(p)));
    setSelectedUnstagedPaths((prev) => prev.filter((p) => unSet.has(p)));
  }, [stagedList, unstagedCombined]);

  useEffect(() => {
    if (
      status &&
      status.state === "MERGING" &&
      status.conflicted.length === 0 &&
      !commitMsg.trim()
    ) {
      setCommitMsg(`Merge branch into ${status.currentBranch || "HEAD"}`);
      setCommitMsgError("");
    }
  }, [status?.state, status?.conflicted.length]);

  useEffect(() => {
    if (amend && !commitMsg.trim()) {
      onLoadLastCommitMsg().then((msg) => {
        if (msg) {
          setCommitMsg(msg);
          setCommitMsgError("");
        }
      });
    }
  }, [amend]);

  // 支持右键菜单列出的快捷键操作
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (!selectedFile) return;
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA")) {
        return;
      }
      const ctrl = e.ctrlKey || e.metaKey;
      const clean = selectedFile.path.replace(/\/+$/, "");

      if (ctrl && e.shiftKey && e.key.toLowerCase() === "o") {
        e.preventDefault();
        gitApi.openWorkingFile(repoPath, clean, "after").catch((err) =>
          onToast("error", extractErrorMessage(err))
        );
      } else if (ctrl && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "d") {
        e.preventDefault();
        if (!selectedFile.isDir) {
          gitApi
            .launchExternalDiff(repoPath, clean, selectedFile.stageArea === "staged")
            .catch((err) => onToast("error", extractErrorMessage(err)));
        }
      } else if (ctrl && e.shiftKey && (e.key === "+" || e.key === "=")) {
        e.preventDefault();
        if (selectedFile.stageArea !== "staged") {
          const paths =
            selectedUnstagedPaths.length > 0 ? selectedUnstagedPaths : [selectedFile.path];
          onStageFiles(paths);
        }
      } else if (ctrl && e.key === "Delete") {
        e.preventDefault();
        handleRemovePaths([selectedFile.path]);
      } else if (ctrl && e.shiftKey && e.key.toLowerCase() === "r") {
        e.preventDefault();
        onDiscardFiles([selectedFile]);
      } else if (e.shiftKey && e.altKey && e.key.toLowerCase() === "c") {
        e.preventDefault();
        if (onOpenStageModal) onOpenStageModal();
        else commitInputRef.current?.focus();
      } else if (e.shiftKey && e.altKey && e.key.toLowerCase() === "l") {
        e.preventDefault();
        onShowHistory?.(clean);
      } else if (e.shiftKey && e.altKey && e.key.toLowerCase() === "b") {
        e.preventDefault();
        if (!selectedFile.isDir && selectedFile.stageArea !== "untracked") {
          onShowBlame?.(clean);
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [selectedFile, selectedUnstagedPaths, repoPath]);

  const applyPrefix = (prefix: string) => {
    const trimmed = commitMsg.trimStart();
    const existing = COMMIT_PREFIXES.find((p) => trimmed.startsWith(p.prefix));
    const next = existing
      ? prefix + trimmed.slice(existing.prefix.length)
      : prefix + trimmed;
    setCommitMsg(next);
    if (next.trim()) setCommitMsgError("");
    commitInputRef.current?.focus();
  };

  const handleDoCommit = async (pushAfter: boolean) => {
    if (status && status.conflicted.length > 0) {
      onSelectFile(status.conflicted[0]);
      onToast(
        "error",
        tr(
          `当前仍有 ${status.conflicted.length} 个冲突文件未解决，请先解决冲突后再提交！`,
          `Please resolve all ${status.conflicted.length} conflicted file(s) before committing!`
        )
      );
      return;
    }
    if (!commitMsg.trim()) {
      const msg = tr(
        "提交暂存前必须填写备注内容！",
        "Commit remark / message is required before committing!"
      );
      setCommitMsgError(msg);
      onToast("error", msg);
      commitInputRef.current?.focus();
      return;
    }
    commitStartAtRef.current = Date.now();
    setCommitProgress({
      pushAfter,
      phaseText: pushAfter
        ? tr("正在提交暂存并推送到远程仓库...", "Committing and pushing to remote...")
        : tr("正在提交暂存到本地仓库...", "Committing staged changes..."),
      percent: 24,
      elapsedSec: 0,
    });
    try {
      const ok = await onCommit({
        message: commitMsg,
        amend,
        allowEmpty,
        noVerify,
        signoff,
        pushAfter,
      });
      if (ok) {
        setCommitMsg("");
        setCommitMsgError("");
        setAmend(false);
      }
    } finally {
      setCommitProgress(null);
    }
  };

  const handleRemovePaths = async (paths: string[]) => {
    if (paths.length === 0) return;
    if (
      !window.confirm(
        tr(
          `确定从工作区及版本库中移除所选 ${paths.length} 项吗？此操作会删除本地对应文件/目录且不可恢复。`,
          `Remove ${paths.length} selected item(s) from working tree and repository? This cannot be undone.`
        )
      )
    ) {
      return;
    }
    try {
      await gitApi.removePaths(repoPath, paths);
      onToast("success", tr("已移除所选项目", "Removed selected item(s)"));
      onSelectFile(null);
      onRefreshRepo();
    } catch (err) {
      onToast("error", extractErrorMessage(err));
    }
  };

  const handleStopTracking = async (paths: string[]) => {
    if (paths.length === 0) return;
    if (
      !window.confirm(
        tr(
          `确定停止跟踪所选 ${paths.length} 项吗？文件将保留在本地磁盘，但从 Git 索引移除 (git rm --cached)。`,
          `Stop tracking ${paths.length} selected item(s)? Local files will be kept on disk (git rm --cached).`
        )
      )
    ) {
      return;
    }
    try {
      await gitApi.stopTrackingPaths(repoPath, paths);
      onToast("success", tr("已停止跟踪所选项目", "Stopped tracking selected item(s)"));
      onRefreshRepo();
    } catch (err) {
      onToast("error", extractErrorMessage(err));
    }
  };

  const handleRowSelect = (
    e: React.MouseEvent,
    fc: FileChange,
    area: "staged" | "unstaged"
  ) => {
    const list = area === "staged" ? stagedList : unstagedCombined;
    const setPaths =
      area === "staged" ? setSelectedStagedPaths : setSelectedUnstagedPaths;
    const otherSet =
      area === "staged" ? setSelectedUnstagedPaths : setSelectedStagedPaths;

    otherSet([]);

    if (e.shiftKey && lastAnchor && lastAnchor.area === area) {
      const idxA = list.findIndex((i) => i.path === lastAnchor.path);
      const idxB = list.findIndex((i) => i.path === fc.path);
      if (idxA >= 0 && idxB >= 0) {
        const lo = Math.min(idxA, idxB);
        const hi = Math.max(idxA, idxB);
        setPaths(list.slice(lo, hi + 1).map((i) => i.path));
        onSelectFile(fc);
        return;
      }
    }

    if (e.ctrlKey || e.metaKey) {
      setPaths((prev) =>
        prev.includes(fc.path)
          ? prev.filter((p) => p !== fc.path)
          : [...prev, fc.path]
      );
      setLastAnchor({ area, path: fc.path });
      onSelectFile(fc);
      return;
    }

    setPaths([fc.path]);
    setLastAnchor({ area, path: fc.path });
    onSelectFile(fc);
  };

  const openFileContextMenu = (
    e: React.MouseEvent,
    fc: FileChange,
    area: "staged" | "unstaged"
  ) => {
    e.preventDefault();
    e.stopPropagation();
    const selectedPaths =
      area === "staged" ? selectedStagedPaths : selectedUnstagedPaths;
    const sourceList = area === "staged" ? stagedList : unstagedCombined;
    const setPaths =
      area === "staged" ? setSelectedStagedPaths : setSelectedUnstagedPaths;

    let targetItems: FileChange[] = [fc];
    let targetPaths: string[] = [fc.path];

    const selectedSet = new Set(selectedPaths);
    if (selectedSet.has(fc.path) && selectedSet.size > 1) {
      targetItems = sourceList.filter((i) => selectedSet.has(i.path));
      targetPaths = targetItems.map((i) => i.path);
    } else {
      setPaths([fc.path]);
      onSelectFile(fc);
    }

    setCtxTarget({
      rawX: e.clientX,
      rawY: e.clientY,
      area,
      primaryPath: fc.path,
      isDir: Boolean(fc.isDir),
      targetItems,
      targetPaths,
    });
  };

  const openFolderNodeContextMenu = (
    e: React.MouseEvent,
    node: TreeFolderNode<FileChange>,
    area: "staged" | "unstaged"
  ) => {
    e.preventDefault();
    e.stopPropagation();
    const setPaths =
      area === "staged" ? setSelectedStagedPaths : setSelectedUnstagedPaths;
    setPaths(node.leafPaths);
    if (node.item) {
      onSelectFile(node.item);
    }
    setCtxTarget({
      rawX: e.clientX,
      rawY: e.clientY,
      area,
      primaryPath: node.fullPath,
      isDir: true,
      targetItems: node.leafItems,
      targetPaths: node.leafPaths.length > 0 ? node.leafPaths : [node.fullPath],
    });
  };

  const renderRows = (
    items: FileChange[],
    treeNodes: TreeFolderNode<FileChange>[],
    area: "staged" | "unstaged"
  ) => {
    const selectedSet = new Set(
      area === "staged" ? selectedStagedPaths : selectedUnstagedPaths
    );

    if (!treeMode) {
      const limit = area === "staged" ? stagedRenderLimit : unstagedRenderLimit;
      const setLimit =
        area === "staged" ? setStagedRenderLimit : setUnstagedRenderLimit;
      const visibleItems = items.length > limit ? items.slice(0, limit) : items;

      return (
        <>
          {visibleItems.map((fc) => {
            const isSel =
              selectedSet.has(fc.path) ||
              (selectedFile?.path === fc.path && selectedFile?.stageArea === fc.stageArea);

            return (
              <div
                key={`${fc.stageArea}:${fc.path}`}
                className={`st-file-row ${isSel ? "selected" : ""}`}
                onClick={(e) => handleRowSelect(e, fc, area)}
                onContextMenu={(e) => openFileContextMenu(e, fc, area)}
                onDoubleClick={() =>
                  area === "unstaged"
                    ? onStageFiles([fc.path])
                    : onUnstageFiles([fc.path])
                }
              >
                <div style={{ display: "flex", alignItems: "center", gap: 7, minWidth: 0, flex: 1 }}>
                  <FileStatusIcon item={fc} area={fc.stageArea} isDir={fc.isDir} />
                  <span className="truncate" title={`${fc.path} (${fc.statusText})`}>
                    {fc.isDir ? `${fc.path}/` : fc.path}
                  </span>
                  {fc.isDir && (
                    <span className="badge badge-neutral" style={{ fontSize: 10.5, flexShrink: 0 }}>
                      {tr("目录", "Dir")}
                    </span>
                  )}
                </div>

                <div style={{ display: "inline-flex", alignItems: "center", gap: 3 }} onClick={(e) => e.stopPropagation()}>
                  {area === "unstaged" ? (
                    <button
                      type="button"
                      className="st-row-action-btn"
                      disabled={busy}
                      onClick={() => onStageFiles([fc.path])}
                      title={tr("暂存此项 (+)", "Stage item (+)")}
                    >
                      <Plus size={14} />
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="st-row-action-btn"
                      disabled={busy}
                      onClick={() => onUnstageFiles([fc.path])}
                      title={tr("取消暂存 (-)", "Unstage item (-)")}
                    >
                      <Minus size={14} />
                    </button>
                  )}
                </div>
              </div>
            );
          })}
          {items.length > limit && (
            <div
              style={{
                padding: "8px 10px",
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                flexWrap: "wrap",
                gap: 6,
                fontSize: 11.5,
                color: "var(--text-secondary)",
                borderTop: "1px dashed var(--border-subtle)",
                background: "var(--bg-elevated)",
              }}
            >
              <span>
                {tr(
                  `已显示前 ${limit} / ${items.length} 项`,
                  `Showing ${limit} of ${items.length} items`
                )}
              </span>
              <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                <button
                  type="button"
                  className="st-header-btn"
                  onClick={() => setLimit((prev) => prev + 500)}
                >
                  {tr("加载更多 (+500)", "Load More (+500)")}
                </button>
                <button
                  type="button"
                  className="st-header-btn"
                  onClick={() => setTreeMode(true)}
                >
                  {tr("切换目录树", "Folder Tree")}
                </button>
              </div>
            </div>
          )}
        </>
      );
    }

    const walk = (nodes: TreeFolderNode<FileChange>[], depth = 0): React.ReactNode =>
      nodes.map((n) => {
        if (n.isDir) {
          const dKey = `${area}:${n.key}`;
          const hasChildren = n.children.length > 0;
          const collapsed = Boolean(collapsedDirs[dKey]);
          const isStandaloneDir = Boolean(n.item && !hasChildren);
          const isSel =
            (n.item &&
              selectedFile?.path === n.item.path &&
              selectedFile?.stageArea === n.item.stageArea) ||
            (n.leafPaths.length > 0 && n.leafPaths.every((p) => selectedSet.has(p)));

          return (
            <div key={dKey}>
              <div
                className={`st-file-row ${isSel ? "selected" : ""}`}
                style={{ paddingLeft: 10 + depth * 13 }}
                onClick={(e) => {
                  if (isStandaloneDir && n.item) {
                    handleRowSelect(e, n.item, area);
                  } else {
                    const setPaths =
                      area === "staged" ? setSelectedStagedPaths : setSelectedUnstagedPaths;
                    setPaths(n.leafPaths);
                    setCollapsedDirs((prev) => ({ ...prev, [dKey]: !prev[dKey] }));
                    if (n.item) onSelectFile(n.item);
                  }
                }}
                onContextMenu={(e) => openFolderNodeContextMenu(e, n, area)}
              >
                <div style={{ display: "flex", alignItems: "center", gap: 6, minWidth: 0, flex: 1 }}>
                  {hasChildren ? (
                    collapsed ? (
                      <ChevronRight size={12} style={{ flexShrink: 0 }} />
                    ) : (
                      <ChevronDown size={12} style={{ flexShrink: 0 }} />
                    )
                  ) : (
                    <span style={{ width: 12, flexShrink: 0 }} />
                  )}
                  <Folder size={14} color="var(--accent)" style={{ flexShrink: 0 }} />
                  <span className="truncate" style={{ fontWeight: 500 }} title={`${n.fullPath}/`}>
                    {n.name}/
                  </span>
                  <span className="badge badge-neutral" style={{ fontSize: 10.5, flexShrink: 0 }}>
                    {isStandaloneDir ? tr("目录", "Dir") : n.leafItems.length}
                  </span>
                </div>

                <div style={{ display: "inline-flex", alignItems: "center", gap: 3 }} onClick={(e) => e.stopPropagation()}>
                  {area === "unstaged" ? (
                    <button
                      type="button"
                      className="st-row-action-btn"
                      disabled={busy}
                      onClick={() => onStageFiles([n.fullPath])}
                      title={tr(`暂存目录 ${n.fullPath}/`, `Stage folder ${n.fullPath}/`)}
                    >
                      <Plus size={14} />
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="st-row-action-btn"
                      disabled={busy}
                      onClick={() => onUnstageFiles([n.fullPath])}
                      title={tr(`取消暂存目录 ${n.fullPath}/`, `Unstage folder ${n.fullPath}/`)}
                    >
                      <Minus size={14} />
                    </button>
                  )}
                </div>
              </div>
              {hasChildren && !collapsed && walk(n.children, depth + 1)}
            </div>
          );
        }

        const fc = n.item!;
        const isSel =
          selectedSet.has(fc.path) ||
          (selectedFile?.path === fc.path && selectedFile?.stageArea === fc.stageArea);

        return (
          <div
            key={`${fc.stageArea}:${fc.path}`}
            className={`st-file-row ${isSel ? "selected" : ""}`}
            style={{ paddingLeft: 22 + depth * 13 }}
            onClick={(e) => handleRowSelect(e, fc, area)}
            onContextMenu={(e) => openFileContextMenu(e, fc, area)}
            onDoubleClick={() =>
              area === "unstaged"
                ? onStageFiles([fc.path])
                : onUnstageFiles([fc.path])
            }
          >
            <div style={{ display: "flex", alignItems: "center", gap: 7, minWidth: 0, flex: 1 }}>
              <FileStatusIcon item={fc} area={fc.stageArea} isDir={fc.isDir} />
              <span className="truncate" title={fc.path}>
                {n.name}
              </span>
            </div>

            <div style={{ display: "inline-flex", alignItems: "center", gap: 3 }} onClick={(e) => e.stopPropagation()}>
              {area === "unstaged" ? (
                <button
                  type="button"
                  className="st-row-action-btn"
                  disabled={busy}
                  onClick={() => onStageFiles([fc.path])}
                  title={tr("暂存此文件 (+)", "Stage file (+)")}
                >
                  <Plus size={14} />
                </button>
              ) : (
                <button
                  type="button"
                  className="st-row-action-btn"
                  disabled={busy}
                  onClick={() => onUnstageFiles([fc.path])}
                  title={tr("取消暂存 (-)", "Unstage file (-)")}
                >
                  <Minus size={14} />
                </button>
              )}
            </div>
          </div>
        );
      });

    return walk(treeNodes);
  };

  if (!status) return null;

  const hasStagedOrAllowed = stagedList.length > 0 || amend || allowEmpty;
  const canCommit = !busy && hasStagedOrAllowed;

  const effectiveSelectedStaged =
    selectedStagedPaths.length > 0
      ? selectedStagedPaths
      : selectedFile?.stageArea === "staged"
      ? [selectedFile.path]
      : [];

  const effectiveSelectedUnstaged =
    selectedUnstagedPaths.length > 0
      ? selectedUnstagedPaths
      : selectedFile &&
        (selectedFile.stageArea === "unstaged" ||
          selectedFile.stageArea === "untracked")
      ? [selectedFile.path]
      : [];

  return (
    <div
      ref={hostRef}
      style={{
        flex: 1,
        display: "flex",
        minHeight: 0,
        minWidth: 0,
        overflow: "hidden",
      }}
    >
      {/* 左栏：上下分屏（上：已暂存文件 | 下：未暂存文件）+ 底部必填备注提交栏 */}
      <div
        className="st-split-left"
        style={
          customLeftPct !== null
            ? { width: `${customLeftPct}%`, maxWidth: "62%" }
            : undefined
        }
      >
        {/* 极简工具顶栏：弹窗暂存 & 平铺/目录树视图切换 */}
        <div
          style={{
            padding: "4px 8px",
            borderBottom: "1px solid var(--border-subtle)",
            background: "var(--bg-panel)",
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 6,
            flexWrap: "wrap",
          }}
        >
          <div style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
            <button
              type="button"
              className="btn btn-xs"
              style={{ color: !treeMode ? "var(--accent)" : "var(--text-secondary)" }}
              onClick={() => setTreeMode(false)}
              title={tr("按相对路径平铺显示", "Flat path view")}
            >
              <List size={12} /> {tr("平铺列表", "Flat List")}
            </button>
            <button
              type="button"
              className="btn btn-xs"
              style={{ color: treeMode ? "var(--accent)" : "var(--text-secondary)" }}
              onClick={() => setTreeMode(true)}
              title={tr("按文件夹层级树显示", "Folder tree view")}
            >
              <FolderTree size={12} /> {tr("目录树", "Folder Tree")}
            </button>
          </div>

          {onOpenStageModal && (
            <button
              type="button"
              className="btn-success btn-xs"
              onClick={onOpenStageModal}
              title={tr("弹出独立大屏暂存与提交工作台窗口", "Open standalone Stage & Commit window")}
            >
              <FilePlus2 size={12} /> {tr("暂存窗口", "Stage Dialog")}
            </button>
          )}
        </div>

        {/* 合并冲突提示横条 */}
        {status.conflicted.length > 0 && (
          <div
            style={{
              padding: "6px 8px",
              background: "var(--danger-soft)",
              borderBottom: "1px solid rgba(239,68,68,0.4)",
              maxHeight: 120,
              overflowY: "auto",
            }}
          >
            <div
              style={{
                display: "flex",
                alignItems: "center",
                gap: 6,
                fontWeight: 700,
                color: "var(--danger)",
                fontSize: 12,
                marginBottom: 4,
              }}
            >
              <AlertOctagon size={13} />
              {tr(
                `合并冲突 (${status.conflicted.length}) — 右键或点击解决`,
                `Merge Conflicts (${status.conflicted.length})`
              )}
            </div>
            {status.conflicted.map((fc) => {
              const isConfSel =
                selectedFile?.path === fc.path &&
                selectedFile?.stageArea === "conflicted";
              return (
                <div
                  key={fc.path}
                  className={`st-file-row ${isConfSel ? "selected" : ""}`}
                  onClick={() => onSelectFile(fc)}
                  onContextMenu={(e) => openFileContextMenu(e, fc, "unstaged")}
                >
                  <div style={{ display: "flex", alignItems: "center", gap: 6, minWidth: 0, flex: 1 }}>
                    <FileStatusIcon item={fc} area="conflicted" />
                    <span className="truncate mono">{fc.path}</span>
                  </div>
                  <div style={{ display: "flex", gap: 3, flexShrink: 0 }} onClick={(e) => e.stopPropagation()}>
                    <button
                      type="button"
                      className="btn btn-xs"
                      onClick={() => onResolveConflict(fc.path, "ours")}
                    >
                      {tr("我方", "Ours")}
                    </button>
                    <button
                      type="button"
                      className="btn btn-xs"
                      onClick={() => onResolveConflict(fc.path, "theirs")}
                    >
                      {tr("对方", "Theirs")}
                    </button>
                    <button
                      type="button"
                      className="btn-primary btn-xs"
                      onClick={() => onResolveConflict(fc.path, "mark")}
                    >
                      {tr("已解决", "Mark")}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {/* 上半区：已暂存文件 */}
        <div className="st-pane" style={{ flex: "1 1 45%" }}>
          <div className="st-pane-header">
            <div className="st-pane-title">
              <span>{tr("已暂存文件", "Staged")}</span>
              <span className="st-pane-count">({stagedList.length})</span>
            </div>

            <div className="st-header-actions">
              <button
                type="button"
                className="st-header-btn"
                disabled={busy || stagedList.length === 0}
                onClick={onUnstageAll}
              >
                {tr("取消所有暂存", "Unstage All")}
              </button>
              <button
                type="button"
                className="st-header-btn"
                disabled={busy || effectiveSelectedStaged.length === 0}
                onClick={() => onUnstageFiles(effectiveSelectedStaged)}
              >
                {tr("取消选定", "Unstage Sel")}
              </button>
            </div>
          </div>

          <div className="st-pane-list">
            {renderRows(stagedList, stagedTree, "staged")}
          </div>
        </div>

        {/* 下半区：未暂存文件 */}
        <div className="st-pane" style={{ flex: "1 1 55%" }}>
          <div className="st-pane-header">
            <div className="st-pane-title">
              <span>{tr("未暂存文件", "Unstaged")}</span>
              <span className="st-pane-count">({unstagedCombined.length})</span>
            </div>

            <div className="st-header-actions">
              <button
                type="button"
                className="st-header-btn"
                disabled={busy || unstagedCombined.length === 0}
                onClick={onStageAll}
              >
                {tr("暂存所有", "Stage All")}
              </button>
              <button
                type="button"
                className="st-header-btn"
                disabled={busy || effectiveSelectedUnstaged.length === 0}
                onClick={() => onStageFiles(effectiveSelectedUnstaged)}
              >
                {tr("暂存所选", "Stage Sel")}
              </button>
            </div>
          </div>

          <div className="st-pane-list">
            {renderRows(unstagedCombined, unstagedTree, "unstaged")}
          </div>
        </div>

        {/* 底部提交备注编辑器（必填备注内容） */}
        <div
          style={{
            padding: 8,
            borderTop: "1px solid var(--border-strong)",
            background: "var(--bg-elevated)",
            display: "flex",
            flexDirection: "column",
            gap: 6,
            minWidth: 0,
          }}
        >
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 6 }}>
            <span className="truncate" style={{ fontSize: 12, fontWeight: 600 }}>
              {tr("备注内容 (提交说明)", "Commit Message")}
            </span>
            <span className="badge badge-danger" style={{ flexShrink: 0 }}>
              {tr("* 必填", "* Required")}
            </span>
          </div>

          <div style={{ display: "flex", gap: 3, flexWrap: "wrap" }}>
            {COMMIT_PREFIXES.map((item) => (
              <button
                key={item.prefix}
                type="button"
                className="btn btn-xs"
                style={{ padding: "1px 5px", fontSize: 11 }}
                onClick={() => applyPrefix(item.prefix)}
              >
                {tr(item.zh, item.en)}
              </button>
            ))}
          </div>

          <textarea
            ref={commitInputRef}
            rows={2}
            className={commitMsgError ? "input-invalid" : ""}
            value={commitMsg}
            onChange={(e) => {
              setCommitMsg(e.target.value);
              if (e.target.value.trim()) setCommitMsgError("");
            }}
            placeholder={tr(
              "输入备注内容 / 提交说明 (必填，Ctrl/Cmd + Enter 提交)...",
              "Enter commit message (Required; Ctrl/Cmd + Enter)..."
            )}
            onKeyDown={(e) => {
              if ((e.metaKey || e.ctrlKey) && e.key === "Enter" && canCommit) {
                e.preventDefault();
                handleDoCommit(false);
              }
            }}
            style={{ width: "100%", resize: "vertical", minHeight: 50 }}
          />

          {commitMsgError && (
            <div
              style={{
                display: "flex",
                alignItems: "center",
                gap: 5,
                fontSize: 11.5,
                color: "var(--danger)",
                fontWeight: 500,
              }}
            >
              <AlertCircle size={12} style={{ flexShrink: 0 }} />
              <span>{commitMsgError}</span>
            </div>
          )}

          <div
            style={{
              display: "grid",
              gridTemplateColumns: "1fr 1fr",
              gap: "3px 6px",
              fontSize: 11.5,
              color: "var(--text-secondary)",
              minWidth: 0,
            }}
          >
            <label style={{ display: "flex", alignItems: "center", gap: 4, cursor: "pointer", minWidth: 0 }}>
              <input
                type="checkbox"
                checked={amend}
                onChange={(e) => setAmend(e.target.checked)}
              />
              <span className="truncate" title="--amend">{tr("修订上次提交", "Amend")}</span>
            </label>
            <label style={{ display: "flex", alignItems: "center", gap: 4, cursor: "pointer", minWidth: 0 }}>
              <input
                type="checkbox"
                checked={signoff}
                onChange={(e) => setSignoff(e.target.checked)}
              />
              <span className="truncate" title="-s">{tr("附加签名 (-s)", "Sign-off")}</span>
            </label>
            <label style={{ display: "flex", alignItems: "center", gap: 4, cursor: "pointer", minWidth: 0 }}>
              <input
                type="checkbox"
                checked={noVerify}
                onChange={(e) => setNoVerify(e.target.checked)}
              />
              <span className="truncate" title="--no-verify">{tr("跳过钩子", "Bypass hooks")}</span>
            </label>
            <label style={{ display: "flex", alignItems: "center", gap: 4, cursor: "pointer", minWidth: 0 }}>
              <input
                type="checkbox"
                checked={allowEmpty}
                onChange={(e) => setAllowEmpty(e.target.checked)}
              />
              <span className="truncate">{tr("允许空提交", "Allow empty")}</span>
            </label>
          </div>

          {commitProgress && (
            <div className="commit-progress-banner is-compact" role="status" aria-live="polite">
              <div className="commit-progress-header">
                <div style={{ display: "flex", alignItems: "center", gap: 6, minWidth: 0 }}>
                  <Loader2 size={13} className="spin" color="var(--accent)" style={{ flexShrink: 0 }} />
                  <span className="truncate" style={{ fontWeight: 600, fontSize: 11.5 }}>
                    {commitProgress.phaseText}
                  </span>
                </div>
                <span className="mono" style={{ fontSize: 11, color: "var(--text-secondary)", flexShrink: 0 }}>
                  {Math.round(commitProgress.percent)}% · {commitProgress.elapsedSec.toFixed(1)}s
                </span>
              </div>
              <div className="progress-track" style={{ height: 5 }}>
                <div
                  className="progress-fill commit-progress-fill"
                  style={{ width: `${Math.min(100, Math.max(8, commitProgress.percent))}%` }}
                />
              </div>
            </div>
          )}

          <div style={{ display: "flex", gap: 5, flexWrap: "wrap" }}>
            <button
              type="button"
              className="btn-primary"
              style={{ flex: "1 1 110px", justifyContent: "center", padding: "6px 8px" }}
              disabled={!canCommit || isCommitInFlight}
              onClick={() => handleDoCommit(false)}
            >
              {commitProgress && !commitProgress.pushAfter ? (
                <>
                  <Loader2 size={14} className="spin" />
                  {tr("正在提交中...", "Committing...")}
                </>
              ) : (
                <>
                  <GitCommitHorizontal size={14} />
                  {amend
                    ? tr("修订提交", "Amend")
                    : `${tr("提交暂存", "Commit")} (${stagedList.length})`}
                </>
              )}
            </button>
            <button
              type="button"
              className="btn"
              style={{
                flex: "1 1 105px",
                justifyContent: "center",
                padding: "6px 8px",
                borderColor: "var(--accent)",
                color: "var(--accent)",
              }}
              disabled={!canCommit || isCommitInFlight}
              onClick={() => handleDoCommit(true)}
            >
              {commitProgress && commitProgress.pushAfter ? (
                <>
                  <Loader2 size={13} className="spin" />
                  {tr("正在提交并推送...", "Pushing...")}
                </>
              ) : (
                <>
                  <Send size={13} /> {tr("提交并推送", "Commit & Push")}
                </>
              )}
            </button>
          </div>
        </div>
      </div>

      {/* 可拖拽左右分栏线 */}
      <div
        className={`pane-resizer-v ${draggingResizer ? "dragging" : ""}`}
        onMouseDown={startResizeLeft}
        title={tr("按住拖拽调整左栏与右侧 Diff 宽度比例", "Drag to resize file pane width")}
      />

      {/* 右栏：单文件/目录/二进制预览及区块/行级 Diff 查看器 */}
      <DiffViewer
        repoPath={repoPath}
        selectedItem={selectedFile}
        diff={diff}
        loading={diffLoading}
        stageArea={selectedFile?.stageArea || "commit"}
        ignoreWhitespace={ignoreWhitespace}
        onToggleWhitespace={onToggleWhitespace}
        onResolveConflict={onResolveConflict}
        onHunkAction={onHunkAction}
        onPatchAction={(rawPatch, action, summaryLabel) =>
          onHunkAction(
            {
              index: 0,
              header: "",
              oldStart: 0,
              oldLines: 0,
              newStart: 0,
              newLines: 0,
              section: "",
              lines: [],
              rawPatch,
              addedCnt: 0,
              deletedCnt: 0,
            },
            action,
            summaryLabel
          )
        }
        onToast={onToast}
        fileActions={
          selectedFile ? (
            <div style={{ display: "inline-flex", alignItems: "center", gap: 5, flexWrap: "wrap" }}>
              {(selectedFile.stageArea === "unstaged" ||
                selectedFile.stageArea === "untracked") && (
                <>
                  <button
                    type="button"
                    className="btn-success btn-xs"
                    disabled={busy}
                    onClick={() => onStageFiles([selectedFile.path])}
                  >
                    <Plus size={12} />{" "}
                    {selectedFile.isDir
                      ? tr("暂存目录", "Stage Folder")
                      : tr("暂存文件", "Stage File")}
                  </button>
                  <button
                    type="button"
                    className="btn-danger btn-xs"
                    disabled={busy}
                    onClick={() => onDiscardFiles([selectedFile])}
                  >
                    <RotateCcw size={11} />{" "}
                    {selectedFile.isDir
                      ? tr("丢弃目录", "Discard Folder")
                      : tr("丢弃文件", "Discard File")}
                  </button>
                </>
              )}
              {selectedFile.stageArea === "staged" && (
                <button
                  type="button"
                  className="btn btn-xs"
                  disabled={busy}
                  onClick={() => onUnstageFiles([selectedFile.path])}
                >
                  <Minus size={12} />{" "}
                  {selectedFile.isDir
                    ? tr("取消暂存目录", "Unstage Folder")
                    : tr("取消暂存文件", "Unstage File")}
                </button>
              )}
            </div>
          ) : null
        }
      />

      {/* 文件与目录右键菜单 */}
      <FileContextMenu
        repoPath={repoPath}
        target={ctxTarget}
        onClose={() => setCtxTarget(null)}
        onStagePaths={onStageFiles}
        onUnstagePaths={onUnstageFiles}
        onDiscardItems={onDiscardFiles}
        onRemovePaths={handleRemovePaths}
        onStopTrackingPaths={handleStopTracking}
        onOpenIgnoreModal={(path, isDir) =>
          setIgnoreModalState({ open: true, path, isDir })
        }
        onOpenCustomActionModal={(path) => setCustomModalPath(path)}
        onTriggerCommit={() => {
          if (onOpenStageModal) onOpenStageModal();
          else commitInputRef.current?.focus();
        }}
        onResolveConflict={onResolveConflict}
        onShowHistory={onShowHistory}
        onShowBlame={onShowBlame}
        onToast={onToast}
        onRefreshRepo={onRefreshRepo}
      />

      <IgnorePatternModal
        open={ignoreModalState.open}
        repoPath={repoPath}
        targetPath={ignoreModalState.path}
        isDir={ignoreModalState.isDir}
        onClose={() => setIgnoreModalState({ open: false, path: "", isDir: false })}
        onSuccess={onRefreshRepo}
        onToast={onToast}
      />

      <CustomPathActionModal
        open={Boolean(customModalPath)}
        repoPath={repoPath}
        targetPath={customModalPath || ""}
        onClose={() => setCustomModalPath(null)}
        onRefreshRepo={onRefreshRepo}
      />
    </div>
  );
};
