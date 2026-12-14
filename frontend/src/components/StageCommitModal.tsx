import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  X,
  FilePlus2,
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
  Search,
  Loader2,
} from "lucide-react";
import type {
  CommitOptions,
  FileChange,
  FileDiffResult,
  RepoStatus,
} from "../types/git";
import { gitApi, extractErrorMessage } from "../services/api";
import { buildPathTree, type TreeFolderNode } from "../utils/tree";
import { useI18n } from "../i18n";
import { DiffViewer } from "./DiffViewer";
import {
  ContextMenuTarget,
  CustomPathActionModal,
  FileContextMenu,
  FileStatusIcon,
  IgnorePatternModal,
} from "./FileContextMenu";

interface StageCommitModalProps {
  open: boolean;
  repoPath: string;
  repoName: string;
  status: RepoStatus | null;
  busy: boolean;
  initialSelectedFile?: FileChange | null;
  onClose: () => void;
  onRefreshRepo: () => Promise<void>;
  onShowHistory?: (relPath: string) => void;
  onShowBlame?: (relPath: string) => void;
  onPushRejected?: (errMsg: string) => boolean;
  onToast: (type: "success" | "error" | "info", text: string) => void;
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

export const StageCommitModal: React.FC<StageCommitModalProps> = ({
  open,
  repoPath,
  repoName,
  status,
  busy,
  initialSelectedFile,
  onClose,
  onRefreshRepo,
  onShowHistory,
  onShowBlame,
  onPushRejected,
  onToast,
}) => {
  const { tr } = useI18n();
  const [treeMode, setTreeMode] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [collapsedDirs, setCollapsedDirs] = useState<Record<string, boolean>>({});
  const [stagedRenderLimit, setStagedRenderLimit] = useState(400);
  const [unstagedRenderLimit, setUnstagedRenderLimit] = useState(400);

  // 多选文件/目录（支持单击、复选框、Ctrl多选、Shift连选）驱动「暂存所选」与「取消选定暂存」
  const [selectedStagedPaths, setSelectedStagedPaths] = useState<string[]>([]);
  const [selectedUnstagedPaths, setSelectedUnstagedPaths] = useState<string[]>([]);
  const [lastAnchor, setLastAnchor] = useState<{ area: "staged" | "unstaged"; path: string } | null>(null);

  const [activeFile, setActiveFile] = useState<FileChange | null>(null);
  const [diff, setDiff] = useState<FileDiffResult | null>(null);
  const [diffLoading, setDiffLoading] = useState(false);
  const [ignoreWhitespace, setIgnoreWhitespace] = useState(false);
  const [localBusy, setLocalBusy] = useState(false);
  const [commitProgress, setCommitProgress] = useState<{
    pushAfter: boolean;
    phaseText: string;
    percent: number;
    elapsedSec: number;
  } | null>(null);
  const commitStartAtRef = useRef<number>(0);

  // 右键菜单及配套弹窗
  const [ctxTarget, setCtxTarget] = useState<ContextMenuTarget | null>(null);
  const [ignoreModalState, setIgnoreModalState] = useState<{
    open: boolean;
    path: string;
    isDir: boolean;
  }>({ open: false, path: "", isDir: false });
  const [customModalPath, setCustomModalPath] = useState<string | null>(null);

  // 必填备注内容状态
  const [remarkMsg, setRemarkMsg] = useState("");
  const [remarkError, setRemarkError] = useState("");
  const [amend, setAmend] = useState(false);
  const [allowEmpty, setAllowEmpty] = useState(false);
  const [noVerify, setNoVerify] = useState(false);
  const [signoff, setSignoff] = useState(false);
  const [keepModalOpen, setKeepModalOpen] = useState(false);

  const remarkRef = useRef<HTMLTextAreaElement | null>(null);

  const unstagedAll = useMemo(() => {
    if (!status) return [];
    return [...status.unstaged, ...status.untracked];
  }, [status]);

  const stagedAll = useMemo(() => status?.staged || [], [status]);

  const filterFiles = (list: FileChange[]) => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return list;
    return list.filter((f) => f.path.toLowerCase().includes(q));
  };

  const filteredStaged = useMemo(
    () => filterFiles(stagedAll),
    [stagedAll, searchQuery]
  );
  const filteredUnstaged = useMemo(
    () => filterFiles(unstagedAll),
    [unstagedAll, searchQuery]
  );

  const stagedTree = useMemo(
    () =>
      buildPathTree(
        filteredStaged,
        (f) => f.path,
        (f) => Boolean(f.isDir)
      ),
    [filteredStaged]
  );
  const unstagedTree = useMemo(
    () =>
      buildPathTree(
        filteredUnstaged,
        (f) => f.path,
        (f) => Boolean(f.isDir)
      ),
    [filteredUnstaged]
  );

  useEffect(() => {
    if (!open || !status) return;
    const unSet = new Set(unstagedAll.map((f) => f.path));
    const stSet = new Set(stagedAll.map((f) => f.path));
    setSelectedUnstagedPaths((prev) => prev.filter((p) => unSet.has(p)));
    setSelectedStagedPaths((prev) => prev.filter((p) => stSet.has(p)));

    setActiveFile((prev) => {
      if (prev) {
        if (prev.stageArea === "staged") {
          const same = stagedAll.find((f) => f.path === prev.path);
          if (same) return same;
        } else if (prev.stageArea === "conflicted") {
          const same = status.conflicted.find((f) => f.path === prev.path);
          if (same) return same;
        } else {
          const same = unstagedAll.find((f) => f.path === prev.path);
          if (same) return same;
        }
        if (status.conflicted.length > 0) return status.conflicted[0];
        const moved = stagedAll.find((f) => f.path === prev.path);
        if (moved) return moved;
        if (unstagedAll.length > 0) return unstagedAll[0];
        if (stagedAll.length > 0) return stagedAll[0];
      }

      if (initialSelectedFile) {
        const match =
          [...status.conflicted, ...unstagedAll, ...stagedAll].find(
            (f) =>
              f.path === initialSelectedFile.path &&
              f.stageArea === initialSelectedFile.stageArea
          ) || null;
        if (match) return match;
      }

      if (status.conflicted.length > 0) return status.conflicted[0];
      if (unstagedAll.length > 0) return unstagedAll[0];
      if (stagedAll.length > 0) return stagedAll[0];
      return null;
    });
  }, [open, status, unstagedAll, stagedAll]);

  useEffect(() => {
    if (open) {
      setRemarkError("");
    } else {
      setSearchQuery("");
      setSelectedUnstagedPaths([]);
      setSelectedStagedPaths([]);
      setStagedRenderLimit(400);
      setUnstagedRenderLimit(400);
      setCtxTarget(null);
      setIgnoreModalState({ open: false, path: "", isDir: false });
      setCustomModalPath(null);
      setCommitProgress(null);
    }
  }, [open]);

  // 提交/推送进行中时，每 250ms 更新已耗时和平滑推进进度条，让用户明确感知后台仍在执行
  const isCommitInFlight = Boolean(commitProgress);
  useEffect(() => {
    if (!isCommitInFlight) return;
    const timer = window.setInterval(() => {
      const elapsedSec = (Date.now() - commitStartAtRef.current) / 1000;
      setCommitProgress((prev) => {
        if (!prev) return null;
        // 渐进趋近 82%，等待后端返回后由后续步骤推进到 90%+
        const nextPercent =
          prev.percent < 82
            ? Math.min(82, prev.percent + (prev.pushAfter ? 1.8 : 3.2))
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

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (
        e.key === "Escape" &&
        !ctxTarget &&
        !ignoreModalState.open &&
        !customModalPath &&
        !localBusy &&
        !busy
      ) {
        onClose();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, ctxTarget, ignoreModalState.open, customModalPath, localBusy, busy, onClose]);

  useEffect(() => {
    if (!open || !status) return;
    if (status.state === "MERGING" && status.conflicted.length === 0 && !remarkMsg.trim()) {
      setRemarkMsg(
        `Merge branch into ${status.currentBranch || "HEAD"}`
      );
      setRemarkError("");
    }
  }, [open, status?.state, status?.conflicted.length]);

  useEffect(() => {
    if (!open || !repoPath) return;
    if (amend && !remarkMsg.trim()) {
      gitApi
        .getLastCommitMessage(repoPath)
        .then((msg) => {
          if (msg) {
            setRemarkMsg(msg);
            setRemarkError("");
          }
        })
        .catch(() => {});
    }
  }, [amend, open, repoPath]);

  useEffect(() => {
    if (!open || !repoPath || !activeFile) {
      setDiff(null);
      return;
    }
    let cancelled = false;
    setDiffLoading(true);
    gitApi
      .getFileDiff(repoPath, activeFile.path, activeFile.stageArea, ignoreWhitespace)
      .then((res) => {
        if (!cancelled) setDiff(res);
      })
      .catch(() => {
        if (!cancelled) setDiff(null);
      })
      .finally(() => {
        if (!cancelled) setDiffLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, repoPath, activeFile, ignoreWhitespace, status]);

  if (!open || !status) return null;

  const isWorking = busy || localBusy;

  const runAction = async (fn: () => Promise<void>, successMsg?: string) => {
    if (!repoPath) return;
    setLocalBusy(true);
    try {
      await fn();
      if (successMsg) onToast("success", successMsg);
      await onRefreshRepo();
    } catch (err) {
      onToast("error", extractErrorMessage(err));
      await onRefreshRepo();
    } finally {
      setLocalBusy(false);
    }
  };

  const handleDiscardFiles = (files: FileChange[]) => {
    if (files.length === 0) return;
    const preview =
      files.length === 1
        ? `「${files[0].path}」`
        : tr(`所选 ${files.length} 项`, `${files.length} selected items`);
    if (
      !window.confirm(
        tr(
          `确定永久丢弃 ${preview} 的本地未提交修改吗？此操作无法恢复。`,
          `Permanently discard local changes in ${preview}? This cannot be undone.`
        )
      )
    ) {
      return;
    }
    const tracked = files
      .filter((f) => f.stageArea !== "untracked")
      .map((f) => f.path);
    const untracked = files
      .filter((f) => f.stageArea === "untracked")
      .map((f) => f.path);

    runAction(
      () => gitApi.discardFiles(repoPath, tracked, untracked),
      tr(`已丢弃 ${preview} 的修改`, `Discarded changes in ${preview}`)
    );
  };

  const handleRemovePaths = (paths: string[]) => {
    if (paths.length === 0) return;
    if (
      !window.confirm(
        tr(
          `确定移除所选 ${paths.length} 项文件或目录吗？此操作不可恢复。`,
          `Remove ${paths.length} selected item(s)? This cannot be undone.`
        )
      )
    ) {
      return;
    }
    runAction(
      () => gitApi.removePaths(repoPath, paths),
      tr("已移除所选项目", "Removed selected item(s)")
    );
  };

  const handleStopTracking = (paths: string[]) => {
    if (paths.length === 0) return;
    if (
      !window.confirm(
        tr(
          `确定停止跟踪所选 ${paths.length} 项吗？本地文件将被保留 (git rm --cached)。`,
          `Stop tracking ${paths.length} selected item(s)? Local files will be preserved.`
        )
      )
    ) {
      return;
    }
    runAction(
      () => gitApi.stopTrackingPaths(repoPath, paths),
      tr("已停止跟踪所选项目", "Stopped tracking selected item(s)")
    );
  };

  const applyPrefix = (prefix: string) => {
    const trimmed = remarkMsg.trimStart();
    const existing = COMMIT_PREFIXES.find((p) => trimmed.startsWith(p.prefix));
    const next = existing
      ? prefix + trimmed.slice(existing.prefix.length)
      : prefix + trimmed;
    setRemarkMsg(next);
    if (next.trim()) setRemarkError("");
    remarkRef.current?.focus();
  };

  const handleResolveConflictItem = (fp: string, strategy: string) => {
    const isPartialWrite = strategy.startsWith("write::");
    return runAction(
      () => gitApi.resolveConflict(repoPath, fp, strategy),
      isPartialWrite
        ? tr(
            `已保存 ${fp} 的当前冲突块选择，请继续处理剩余冲突点`,
            `Saved block choice in ${fp} — continue resolving remaining blocks`
          )
        : tr(
            `已解决冲突并移入暂存区: ${fp}`,
            `Resolved conflict and staged: ${fp}`
          )
    );
  };

  const handleSubmitCommit = async (pushAfter: boolean) => {
    if (status.conflicted.length > 0) {
      setActiveFile(status.conflicted[0]);
      onToast(
        "error",
        tr(
          `当前仍有 ${status.conflicted.length} 个冲突文件未解决，请先解决冲突后再提交！`,
          `Please resolve all ${status.conflicted.length} conflicted file(s) before committing!`
        )
      );
      return;
    }
    const cleanMsg = remarkMsg.trim();
    if (!cleanMsg) {
      const errText = tr(
        "请填写备注内容：提交暂存前必须输入备注说明！",
        "Remark / commit message is required before committing staged changes!"
      );
      setRemarkError(errText);
      onToast(
        "error",
        tr("提交暂存前必须填写备注内容！", "Please enter a commit message first!")
      );
      remarkRef.current?.focus();
      return;
    }

    const needAutoStageChecked =
      stagedAll.length === 0 &&
      selectedUnstagedPaths.length > 0 &&
      !amend &&
      !allowEmpty;

    if (
      stagedAll.length === 0 &&
      !needAutoStageChecked &&
      !amend &&
      !allowEmpty
    ) {
      onToast(
        "error",
        tr(
          "当前「已暂存文件」列表为空，请先选择要暂存的文件、代码区块或代码行！",
          "Staged files list is empty. Please stage files, hunks, or lines first!"
        )
      );
      return;
    }

    setLocalBusy(true);
    commitStartAtRef.current = Date.now();
    setCommitProgress({
      pushAfter,
      phaseText: needAutoStageChecked
        ? tr("正在暂存所选文件...", "Staging selected files...")
        : pushAfter
        ? tr("正在提交暂存并推送到远程仓库，请稍候...", "Committing and pushing to remote...")
        : tr("正在提交暂存到本地仓库，请稍候...", "Committing staged changes..."),
      percent: needAutoStageChecked ? 15 : 28,
      elapsedSec: 0,
    });
    try {
      if (needAutoStageChecked) {
        await gitApi.stageFiles(repoPath, selectedUnstagedPaths);
        setCommitProgress((prev) =>
          prev
            ? {
                ...prev,
                phaseText: pushAfter
                  ? tr("正在提交暂存并推送到远程仓库，请稍候...", "Committing and pushing to remote...")
                  : tr("正在提交暂存到本地仓库，请稍候...", "Committing staged changes..."),
                percent: Math.max(prev.percent, 35),
              }
            : null
        );
      }
      const opts: CommitOptions = {
        message: cleanMsg,
        amend,
        allowEmpty,
        noVerify,
        signoff,
        pushAfter,
      };
      await gitApi.commit(repoPath, opts);
      setCommitProgress((prev) =>
        prev
          ? {
              ...prev,
              phaseText: tr("提交完成，正在刷新仓库状态...", "Done! Refreshing repository status..."),
              percent: 90,
            }
          : null
      );
      setRemarkMsg("");
      setRemarkError("");
      setAmend(false);
      setSelectedUnstagedPaths([]);
      setSelectedStagedPaths([]);
      onToast(
        "success",
        pushAfter
          ? tr("已完成暂存提交并推送到远程仓库！", "Committed and pushed successfully!")
          : tr("已完成暂存提交！", "Committed staged changes successfully!")
      );
      await onRefreshRepo();
      if (!keepModalOpen) {
        onClose();
      }
    } catch (err) {
      const errMsg = extractErrorMessage(err);
      if (pushAfter && onPushRejected && onPushRejected(errMsg)) {
        setRemarkMsg("");
        setRemarkError("");
        setAmend(false);
        setSelectedUnstagedPaths([]);
        setSelectedStagedPaths([]);
        onToast(
          "info",
          tr(
            "本地暂存提交已完成！远程分支存在未同步提交，请选择推送同步方案。",
            "Local commit completed! Choose how to sync and push to remote."
          )
        );
        await onRefreshRepo();
        if (!keepModalOpen) {
          onClose();
        }
      } else {
        onToast("error", errMsg);
        await onRefreshRepo();
      }
    } finally {
      setCommitProgress(null);
      setLocalBusy(false);
    }
  };

  const handleRowSelect = (
    e: React.MouseEvent,
    fc: FileChange,
    area: "staged" | "unstaged"
  ) => {
    const list = area === "staged" ? filteredStaged : filteredUnstaged;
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
        setActiveFile(fc);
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
      setActiveFile(fc);
      return;
    }

    setPaths([fc.path]);
    setLastAnchor({ area, path: fc.path });
    setActiveFile(fc);
  };

  const toggleCheckboxPath = (
    pathsToToggle: string[],
    checked: boolean,
    area: "staged" | "unstaged"
  ) => {
    const setPaths =
      area === "staged" ? setSelectedStagedPaths : setSelectedUnstagedPaths;
    setPaths((prev) => {
      const set = new Set(prev);
      pathsToToggle.forEach((p) => {
        if (checked) set.add(p);
        else set.delete(p);
      });
      return Array.from(set);
    });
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
    const sourceList = area === "staged" ? stagedAll : unstagedAll;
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
      setActiveFile(fc);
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
    if (node.item) setActiveFile(node.item);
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

  const renderSectionRows = (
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
        const isChecked = selectedSet.has(fc.path);
        const isSel =
          isChecked ||
          (activeFile?.path === fc.path && activeFile?.stageArea === fc.stageArea);

        return (
          <div
            key={`${fc.stageArea}:${fc.path}`}
            className={`st-file-row ${isSel ? "selected" : ""}`}
            onClick={(e) => handleRowSelect(e, fc, area)}
            onContextMenu={(e) => openFileContextMenu(e, fc, area)}
            onDoubleClick={() =>
              area === "unstaged"
                ? runAction(() => gitApi.stageFiles(repoPath, [fc.path]))
                : runAction(() => gitApi.unstageFiles(repoPath, [fc.path]))
            }
          >
            <div style={{ display: "flex", alignItems: "center", gap: 7, minWidth: 0, flex: 1 }}>
              <input
                type="checkbox"
                checked={isChecked}
                onChange={(e) => toggleCheckboxPath([fc.path], e.target.checked, area)}
                onClick={(e) => e.stopPropagation()}
                style={{ cursor: "pointer", flexShrink: 0, accentColor: "var(--accent)" }}
              />
              <FileStatusIcon item={fc} area={fc.stageArea} isDir={fc.isDir} />
              <span className="truncate" title={`${fc.path} (${fc.statusText})`}>
                {fc.isDir ? `${fc.path}/` : fc.path}
              </span>
              {fc.isDir && (
                <span className="badge badge-neutral" style={{ fontSize: 10.5 }}>
                  {tr("目录", "Dir")}
                </span>
              )}
            </div>

            <div style={{ display: "inline-flex", alignItems: "center", gap: 3 }} onClick={(e) => e.stopPropagation()}>
              {area === "unstaged" ? (
                <button
                  type="button"
                  className="st-row-action-btn"
                  disabled={isWorking}
                  onClick={() =>
                    runAction(
                      () => gitApi.stageFiles(repoPath, [fc.path]),
                      tr(`已暂存: ${fc.path}`, `Staged: ${fc.path}`)
                    )
                  }
                  title={tr("暂存 (+)", "Stage (+)")}
                >
                  <Plus size={14} />
                </button>
              ) : (
                <button
                  type="button"
                  className="st-row-action-btn"
                  disabled={isWorking}
                  onClick={() =>
                    runAction(
                      () => gitApi.unstageFiles(repoPath, [fc.path]),
                      tr(`已取消暂存: ${fc.path}`, `Unstaged: ${fc.path}`)
                    )
                  }
                  title={tr("取消暂存 (-)", "Unstage (-)")}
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
                gap: 8,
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
              <div style={{ display: "flex", gap: 6 }}>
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
          const dKey = `modal:${area}:${n.key}`;
          const hasChildren = n.children.length > 0;
          const collapsed = Boolean(collapsedDirs[dKey]);
          const isStandaloneDir = Boolean(n.item && !hasChildren);
          const allDirChecked =
            n.leafPaths.length > 0 && n.leafPaths.every((p) => selectedSet.has(p));
          const isSel =
            allDirChecked ||
            (n.item &&
              activeFile?.path === n.item.path &&
              activeFile?.stageArea === n.item.stageArea);

          return (
            <div key={dKey}>
              <div
                className={`st-file-row ${isSel ? "selected" : ""}`}
                style={{ paddingLeft: 8 + depth * 14 }}
                onClick={(e) => {
                  if (isStandaloneDir && n.item) {
                    handleRowSelect(e, n.item, area);
                  } else {
                    setCollapsedDirs((prev) => ({ ...prev, [dKey]: !prev[dKey] }));
                    if (n.item) setActiveFile(n.item);
                  }
                }}
                onContextMenu={(e) => openFolderNodeContextMenu(e, n, area)}
              >
                <div style={{ display: "flex", alignItems: "center", gap: 6, minWidth: 0, flex: 1 }}>
                  <input
                    type="checkbox"
                    checked={allDirChecked}
                    onChange={(e) =>
                      toggleCheckboxPath(
                        n.leafPaths.length > 0 ? n.leafPaths : [n.fullPath],
                        e.target.checked,
                        area
                      )
                    }
                    onClick={(e) => e.stopPropagation()}
                    style={{ cursor: "pointer", flexShrink: 0, accentColor: "var(--accent)" }}
                  />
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
                  <span className="truncate" style={{ fontWeight: 500 }}>
                    {n.name}/
                  </span>
                  <span className="badge badge-neutral" style={{ fontSize: 10.5 }}>
                    {isStandaloneDir ? tr("目录", "Dir") : n.leafItems.length}
                  </span>
                </div>

                <div style={{ display: "inline-flex", alignItems: "center", gap: 3 }} onClick={(e) => e.stopPropagation()}>
                  {area === "unstaged" ? (
                    <button
                      type="button"
                      className="st-row-action-btn"
                      disabled={isWorking}
                      onClick={() =>
                        runAction(
                          () => gitApi.stageFiles(repoPath, [n.fullPath]),
                          tr(`已暂存目录: ${n.fullPath}/`, `Staged folder: ${n.fullPath}/`)
                        )
                      }
                    >
                      <Plus size={14} />
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="st-row-action-btn"
                      disabled={isWorking}
                      onClick={() =>
                        runAction(
                          () => gitApi.unstageFiles(repoPath, [n.fullPath]),
                          tr(`已取消暂存目录: ${n.fullPath}/`, `Unstaged folder: ${n.fullPath}/`)
                        )
                      }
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
        const isChecked = selectedSet.has(fc.path);
        const isSel =
          isChecked ||
          (activeFile?.path === fc.path && activeFile?.stageArea === fc.stageArea);

        return (
          <div
            key={`${fc.stageArea}:${fc.path}`}
            className={`st-file-row ${isSel ? "selected" : ""}`}
            style={{ paddingLeft: 22 + depth * 14 }}
            onClick={(e) => handleRowSelect(e, fc, area)}
            onContextMenu={(e) => openFileContextMenu(e, fc, area)}
          >
            <div style={{ display: "flex", alignItems: "center", gap: 7, minWidth: 0, flex: 1 }}>
              <input
                type="checkbox"
                checked={isChecked}
                onChange={(e) => toggleCheckboxPath([fc.path], e.target.checked, area)}
                onClick={(e) => e.stopPropagation()}
                style={{ cursor: "pointer", flexShrink: 0, accentColor: "var(--accent)" }}
              />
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
                  disabled={isWorking}
                  onClick={() =>
                    runAction(() => gitApi.stageFiles(repoPath, [fc.path]))
                  }
                >
                  <Plus size={14} />
                </button>
              ) : (
                <button
                  type="button"
                  className="st-row-action-btn"
                  disabled={isWorking}
                  onClick={() =>
                    runAction(() => gitApi.unstageFiles(repoPath, [fc.path]))
                  }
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

  const effectiveSelectedStaged =
    selectedStagedPaths.length > 0
      ? selectedStagedPaths
      : activeFile?.stageArea === "staged"
      ? [activeFile.path]
      : [];

  const effectiveSelectedUnstaged =
    selectedUnstagedPaths.length > 0
      ? selectedUnstagedPaths
      : activeFile &&
        (activeFile.stageArea === "unstaged" ||
          activeFile.stageArea === "untracked")
      ? [activeFile.path]
      : [];

  const activeFileHeaderActions = activeFile ? (
    <div style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
      {(activeFile.stageArea === "unstaged" ||
        activeFile.stageArea === "untracked") && (
        <>
          <button
            type="button"
            className="btn-success btn-xs"
            disabled={isWorking}
            onClick={() =>
              runAction(
                () => gitApi.stageFiles(repoPath, [activeFile.path]),
                tr(`已暂存: ${activeFile.path}`, `Staged: ${activeFile.path}`)
              )
            }
          >
            <Plus size={12} />{" "}
            {activeFile.isDir
              ? tr("暂存目录", "Stage Folder")
              : tr("暂存文件", "Stage File")}
          </button>
          <button
            type="button"
            className="btn-danger btn-xs"
            disabled={isWorking}
            onClick={() => handleDiscardFiles([activeFile])}
          >
            <RotateCcw size={11} />{" "}
            {activeFile.isDir
              ? tr("丢弃目录", "Discard Folder")
              : tr("丢弃文件", "Discard File")}
          </button>
        </>
      )}
      {activeFile.stageArea === "staged" && (
        <button
          type="button"
          className="btn btn-xs"
          disabled={isWorking}
          onClick={() =>
            runAction(
              () => gitApi.unstageFiles(repoPath, [activeFile.path]),
              tr(`已取消暂存: ${activeFile.path}`, `Unstaged: ${activeFile.path}`)
            )
          }
        >
          <Minus size={12} />{" "}
          {activeFile.isDir
            ? tr("取消暂存目录", "Unstage Folder")
            : tr("取消暂存文件", "Unstage File")}
        </button>
      )}
    </div>
  ) : null;

  return (
    <>
      <div className="modal-backdrop" onClick={() => { if (!isWorking) onClose(); }}>
        <div className="stage-modal-card" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header" style={{ background: "var(--bg-elevated)" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 9, flexWrap: "wrap" }}>
            <FilePlus2 size={17} color="var(--success)" />
            <span>{tr("暂存与提交工作台", "Stage & Commit Workbench")}</span>
            <span className="badge badge-accent mono">{repoName}</span>
            {status.currentBranch && (
              <span className="badge badge-purple mono">
                {tr("分支:", "Branch:")} {status.currentBranch}
              </span>
            )}
          </div>

          <button type="button" className="btn-ghost" onClick={onClose} disabled={isWorking}>
            <X size={16} />
          </button>
        </div>

        {/* 主体：左侧图2 上下分栏（已暂存文件 / 未暂存文件 + 右键菜单），右侧差异对比 + 必填备注提交 */}
        <div style={{ flex: 1, display: "flex", minHeight: 0, minWidth: 0, overflow: "hidden" }}>
          <div className="st-split-left" style={{ width: "clamp(250px, 33vw, 410px)" }}>
            {/* 搜索与平铺/目录树切换条 */}
            <div
              style={{
                padding: "6px 10px",
                borderBottom: "1px solid var(--border-subtle)",
                display: "flex",
                alignItems: "center",
                gap: 6,
              }}
            >
              <div style={{ position: "relative", flex: 1, display: "flex", alignItems: "center" }}>
                <Search
                  size={12}
                  style={{
                    position: "absolute",
                    left: 8,
                    color: "var(--text-muted)",
                    pointerEvents: "none",
                  }}
                />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder={tr("筛选文件或目录...", "Filter files or folders...")}
                  style={{
                    width: "100%",
                    paddingLeft: 25,
                    paddingTop: 4,
                    paddingBottom: 4,
                    fontSize: 12,
                  }}
                />
              </div>

              <button
                type="button"
                className="btn btn-xs"
                style={{ color: !treeMode ? "var(--accent)" : "var(--text-secondary)" }}
                onClick={() => setTreeMode(false)}
              >
                <List size={12} /> {tr("平铺", "Flat")}
              </button>
              <button
                type="button"
                className="btn btn-xs"
                style={{ color: treeMode ? "var(--accent)" : "var(--text-secondary)" }}
                onClick={() => setTreeMode(true)}
              >
                <FolderTree size={12} /> {tr("目录树", "Tree")}
              </button>
            </div>

            {/* 冲突提示区 */}
            {status.conflicted.length > 0 && (
              <div
                style={{
                  padding: "6px 10px",
                  background: "var(--danger-soft)",
                  borderBottom: "1px solid rgba(239,68,68,0.4)",
                  maxHeight: 130,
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
                  {tr(`冲突项目 (${status.conflicted.length})`, `Conflicts (${status.conflicted.length})`)}
                </div>
                {status.conflicted.map((fc) => {
                  const isConfSel =
                    activeFile?.path === fc.path &&
                    activeFile?.stageArea === "conflicted";
                  return (
                    <div
                      key={fc.path}
                      className={`st-file-row ${isConfSel ? "selected" : ""}`}
                      onClick={() => setActiveFile(fc)}
                      onContextMenu={(e) => openFileContextMenu(e, fc, "unstaged")}
                    >
                      <div style={{ display: "flex", alignItems: "center", gap: 6, minWidth: 0, flex: 1 }}>
                        <FileStatusIcon item={fc} area="conflicted" />
                        <span className="truncate mono" title={`${fc.path} (${fc.statusText})`}>
                          {fc.path}
                        </span>
                      </div>
                      <div
                        style={{ display: "flex", gap: 3, flexShrink: 0 }}
                        onClick={(e) => e.stopPropagation()}
                      >
                        <button
                          type="button"
                          className="btn btn-xs"
                          disabled={isWorking}
                          onClick={() => handleResolveConflictItem(fc.path, "ours")}
                          title={tr("整份文件采用我方当前版本", "Accept Ours")}
                        >
                          {tr("我方", "Ours")}
                        </button>
                        <button
                          type="button"
                          className="btn btn-xs"
                          disabled={isWorking}
                          onClick={() => handleResolveConflictItem(fc.path, "theirs")}
                          title={tr("整份文件采用对方传入版本", "Accept Theirs")}
                        >
                          {tr("对方", "Theirs")}
                        </button>
                        <button
                          type="button"
                          className="btn-primary btn-xs"
                          disabled={isWorking}
                          onClick={() => handleResolveConflictItem(fc.path, "mark")}
                          title={tr("标记此冲突文件已解决", "Mark Resolved")}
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
            <div className="st-pane" style={{ flex: "1 1 46%" }}>
              <div className="st-pane-header">
                <div className="st-pane-title">
                  <span>{tr("已暂存文件", "Staged files")}</span>
                  <span className="st-pane-count">
                    ({stagedAll.length} {tr("文件", "files")})
                  </span>
                </div>

                <div className="st-header-actions">
                  <button
                    type="button"
                    className="st-header-btn"
                    disabled={isWorking || stagedAll.length === 0}
                    onClick={() =>
                      runAction(async () => {
                        await gitApi.unstageAll(repoPath);
                        setSelectedStagedPaths([]);
                      })
                    }
                  >
                    {tr("取消所有暂存", "Unstage All")}
                  </button>
                  <button
                    type="button"
                    className="st-header-btn"
                    disabled={isWorking || effectiveSelectedStaged.length === 0}
                    onClick={() =>
                      runAction(async () => {
                        await gitApi.unstageFiles(repoPath, effectiveSelectedStaged);
                        setSelectedStagedPaths([]);
                      })
                    }
                  >
                    {tr("取消选定暂存", "Unstage Selected")}
                  </button>
                </div>
              </div>

              <div className="st-pane-list">
                {renderSectionRows(filteredStaged, stagedTree, "staged")}
              </div>
            </div>

            {/* 下半区：未暂存文件 */}
            <div className="st-pane" style={{ flex: "1 1 54%" }}>
              <div className="st-pane-header">
                <div className="st-pane-title">
                  <span>{tr("未暂存文件", "Unstaged files")}</span>
                  <span className="st-pane-count">
                    ({unstagedAll.length} {tr("文件", "files")})
                  </span>
                </div>

                <div className="st-header-actions">
                  <button
                    type="button"
                    className="st-header-btn"
                    disabled={isWorking || unstagedAll.length === 0}
                    onClick={() =>
                      runAction(async () => {
                        await gitApi.stageAll(repoPath);
                        setSelectedUnstagedPaths([]);
                      })
                    }
                  >
                    {tr("暂存所有", "Stage All")}
                  </button>
                  <button
                    type="button"
                    className="st-header-btn"
                    disabled={isWorking || effectiveSelectedUnstaged.length === 0}
                    onClick={() =>
                      runAction(async () => {
                        await gitApi.stageFiles(repoPath, effectiveSelectedUnstaged);
                        setSelectedUnstagedPaths([]);
                      })
                    }
                  >
                    {tr("暂存所选", "Stage Selected")}
                  </button>
                </div>
              </div>

              <div className="st-pane-list">
                {renderSectionRows(filteredUnstaged, unstagedTree, "unstaged")}
              </div>
            </div>
          </div>

          {/* 右侧：修改内容 Diff + 区块/行/行块操作 + 必填备注内容提交区 */}
          <div
            style={{
              flex: 1,
              display: "flex",
              flexDirection: "column",
              minWidth: 0,
              minHeight: 0,
            }}
          >
            <DiffViewer
              repoPath={repoPath}
              selectedItem={activeFile}
              diff={diff}
              loading={diffLoading}
              stageArea={activeFile?.stageArea || "commit"}
              ignoreWhitespace={ignoreWhitespace}
              onToggleWhitespace={() => setIgnoreWhitespace((w) => !w)}
              onResolveConflict={handleResolveConflictItem}
              fileActions={activeFileHeaderActions}
              onToast={onToast}
              onPatchAction={(rawPatch, action, summaryLabel) =>
                runAction(
                  () => gitApi.applyHunkPatch(repoPath, rawPatch, action),
                  summaryLabel
                )
              }
            />

            <div
              style={{
                padding: "10px 14px",
                borderTop: "1px solid var(--border-strong)",
                background: "var(--bg-elevated)",
                display: "flex",
                flexDirection: "column",
                gap: 8,
              }}
            >
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: 8,
                  flexWrap: "wrap",
                }}
              >
                <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                  <span style={{ fontWeight: 600, fontSize: 12.5 }}>
                    {tr("备注内容 (提交说明)", "Commit Message (Remark)")}
                  </span>
                  <span className="badge badge-danger">{tr("* 必填", "* Required")}</span>
                </div>

                <div style={{ display: "flex", gap: 4, flexWrap: "wrap" }}>
                  {COMMIT_PREFIXES.map((item) => (
                    <button
                      key={item.prefix}
                      type="button"
                      className="btn btn-xs"
                      style={{ padding: "1px 6px", fontSize: 11 }}
                      onClick={() => applyPrefix(item.prefix)}
                    >
                      {tr(item.zh, item.en)}
                    </button>
                  ))}
                </div>
              </div>

              <textarea
                ref={remarkRef}
                rows={3}
                className={remarkError ? "input-invalid" : ""}
                value={remarkMsg}
                onChange={(e) => {
                  setRemarkMsg(e.target.value);
                  if (e.target.value.trim()) setRemarkError("");
                }}
                onKeyDown={(e) => {
                  if ((e.metaKey || e.ctrlKey) && e.key === "Enter" && !isWorking) {
                    e.preventDefault();
                    handleSubmitCommit(false);
                  }
                }}
                placeholder={tr(
                  "请输入本次暂存提交的备注内容（必填，提交暂存前必须填写备注说明；Ctrl/Cmd + Enter 快捷提交）...",
                  "Enter commit message / remark (Required before committing staged changes; Ctrl/Cmd + Enter to commit)..."
                )}
                style={{ width: "100%", resize: "vertical", minHeight: 50 }}
              />

              {remarkError && (
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: 6,
                    color: "var(--danger)",
                    fontSize: 12,
                    fontWeight: 500,
                  }}
                >
                  <AlertCircle size={13} />
                  <span>{remarkError}</span>
                </div>
              )}

              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: 12,
                  flexWrap: "wrap",
                }}
              >
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: 14,
                    flexWrap: "wrap",
                    fontSize: 12,
                    color: "var(--text-secondary)",
                  }}
                >
                  <label style={{ display: "inline-flex", alignItems: "center", gap: 5, cursor: "pointer" }}>
                    <input
                      type="checkbox"
                      checked={amend}
                      onChange={(e) => setAmend(e.target.checked)}
                    />
                    {tr("修订上次提交 (--amend)", "Amend")}
                  </label>
                  <label style={{ display: "inline-flex", alignItems: "center", gap: 5, cursor: "pointer" }}>
                    <input
                      type="checkbox"
                      checked={signoff}
                      onChange={(e) => setSignoff(e.target.checked)}
                    />
                    {tr("附加签名 (-s)", "Sign-off")}
                  </label>
                  <label style={{ display: "inline-flex", alignItems: "center", gap: 5, cursor: "pointer" }}>
                    <input
                      type="checkbox"
                      checked={noVerify}
                      onChange={(e) => setNoVerify(e.target.checked)}
                    />
                    {tr("跳过钩子 (--no-verify)", "No-verify")}
                  </label>
                  <label style={{ display: "inline-flex", alignItems: "center", gap: 5, cursor: "pointer" }}>
                    <input
                      type="checkbox"
                      checked={allowEmpty}
                      onChange={(e) => setAllowEmpty(e.target.checked)}
                    />
                    {tr("允许空提交", "Allow empty")}
                  </label>
                  <label style={{ display: "inline-flex", alignItems: "center", gap: 5, cursor: "pointer" }}>
                    <input
                      type="checkbox"
                      checked={keepModalOpen}
                      onChange={(e) => setKeepModalOpen(e.target.checked)}
                    />
                    {tr("提交后保持窗口打开", "Keep dialog open")}
                  </label>
                </div>

                <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                  <button
                    type="button"
                    className="btn"
                    onClick={onClose}
                    disabled={isWorking}
                  >
                    {tr("关闭窗口", "Close")}
                  </button>

                  <button
                    type="button"
                    className="btn-primary"
                    style={{ padding: "6px 14px" }}
                    disabled={isWorking}
                    onClick={() => handleSubmitCommit(false)}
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
                          ? tr("修订提交暂存", "Amend Commit")
                          : stagedAll.length > 0
                          ? `${tr("提交暂存", "Commit Staged")} (${stagedAll.length})`
                          : selectedUnstagedPaths.length > 0
                          ? `${tr("暂存所选并提交", "Stage & Commit")} (${selectedUnstagedPaths.length})`
                          : tr("提交暂存", "Commit Staged")}
                      </>
                    )}
                  </button>

                  <button
                    type="button"
                    className="btn"
                    style={{
                      padding: "6px 12px",
                      borderColor: "var(--accent)",
                      color: "var(--accent)",
                    }}
                    disabled={isWorking}
                    onClick={() => handleSubmitCommit(true)}
                  >
                    {commitProgress && commitProgress.pushAfter ? (
                      <>
                        <Loader2 size={13} className="spin" />
                        {tr("正在提交并推送...", "Committing & Pushing...")}
                      </>
                    ) : (
                      <>
                        <Send size={13} /> {tr("提交暂存并推送", "Commit & Push")}
                      </>
                    )}
                  </button>
                </div>
              </div>

              {commitProgress && (
                <div className="commit-progress-banner" role="status" aria-live="polite">
                  <div className="commit-progress-header">
                    <div style={{ display: "flex", alignItems: "center", gap: 7, minWidth: 0 }}>
                      <Loader2 size={14} className="spin" color="var(--accent)" style={{ flexShrink: 0 }} />
                      <span className="truncate" style={{ fontWeight: 600 }}>
                        {commitProgress.phaseText}
                      </span>
                    </div>
                    <div className="mono" style={{ fontSize: 11.5, color: "var(--text-secondary)", flexShrink: 0 }}>
                      {Math.round(commitProgress.percent)}% · {tr("已耗时", "Elapsed")} {commitProgress.elapsedSec.toFixed(1)}s
                    </div>
                  </div>
                  <div className="progress-track" style={{ height: 6 }}>
                    <div
                      className="progress-fill commit-progress-fill"
                      style={{ width: `${Math.min(100, Math.max(8, commitProgress.percent))}%` }}
                    />
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
      </div>

      {/* 图2 完整文件与目录右键菜单 */}
      <FileContextMenu
        repoPath={repoPath}
        target={ctxTarget}
        onClose={() => setCtxTarget(null)}
        onStagePaths={(paths) =>
          runAction(() => gitApi.stageFiles(repoPath, paths))
        }
        onUnstagePaths={(paths) =>
          runAction(() => gitApi.unstageFiles(repoPath, paths))
        }
        onDiscardItems={handleDiscardFiles}
        onRemovePaths={handleRemovePaths}
        onStopTrackingPaths={handleStopTracking}
        onOpenIgnoreModal={(path, isDir) =>
          setIgnoreModalState({ open: true, path, isDir })
        }
        onOpenCustomActionModal={(path) => setCustomModalPath(path)}
        onTriggerCommit={() => remarkRef.current?.focus()}
        onResolveConflict={handleResolveConflictItem}
        onShowHistory={
          onShowHistory
            ? (relPath) => {
                onClose();
                onShowHistory(relPath);
              }
            : undefined
        }
        onShowBlame={
          onShowBlame
            ? (relPath) => {
                onClose();
                onShowBlame(relPath);
              }
            : undefined
        }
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
    </>
  );
};
