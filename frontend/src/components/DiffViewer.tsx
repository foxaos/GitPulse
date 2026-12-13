import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  Columns2,
  Rows3,
  Plus,
  Minus,
  RotateCcw,
  FileCode2,
  EyeOff,
  Eye,
  X,
  Settings,
  ChevronDown,
  FolderOpen,
  ExternalLink,
  Folder,
} from "lucide-react";
import type { DiffHunk, DiffLine, FileChange, FileDiffResult } from "../types/git";
import {
  buildPartialHunkPatch,
  detectChangeBlocks,
  type ChangeLineBlock,
} from "../utils/patch";
import { useI18n } from "../i18n";
import { FileStatusIcon } from "./FileContextMenu";
import { ConflictResolverPanel } from "./ConflictResolverPanel";
import { gitApi, extractErrorMessage } from "../services/api";

interface DiffViewerProps {
  repoPath?: string;
  selectedItem?: FileChange | null;
  diff: FileDiffResult | null;
  loading?: boolean;
  stageArea?: "staged" | "unstaged" | "untracked" | "conflicted" | "commit";
  ignoreWhitespace?: boolean;
  onToggleWhitespace?: () => void;
  onHunkAction?: (hunk: DiffHunk, action: "stage" | "unstage" | "discard") => void;
  onPatchAction?: (
    rawPatch: string,
    action: "stage" | "unstage" | "discard",
    summaryLabel?: string
  ) => void;
  onResolveConflict?: (filePath: string, strategy: string) => void | Promise<void>;
  fileActions?: React.ReactNode;
  onToast?: (type: "success" | "error" | "info", msg: string) => void;
}

interface SplitPair {
  left: DiffLine | null;
  leftIdx: number;
  right: DiffLine | null;
  rightIdx: number;
}

function buildSplitRows(lines: DiffLine[]): SplitPair[] {
  const pairs: SplitPair[] = [];
  let i = 0;
  while (i < lines.length) {
    const cur = lines[i];
    if (cur.type === "context" || cur.type === "meta") {
      pairs.push({ left: cur, leftIdx: i, right: cur, rightIdx: i });
      i++;
      continue;
    }
    const dels: Array<{ line: DiffLine; idx: number }> = [];
    const adds: Array<{ line: DiffLine; idx: number }> = [];
    while (i < lines.length && (lines[i].type === "del" || lines[i].type === "meta")) {
      if (lines[i].type === "del") {
        dels.push({ line: lines[i], idx: i });
      }
      i++;
    }
    while (i < lines.length && (lines[i].type === "add" || lines[i].type === "meta")) {
      if (lines[i].type === "add") {
        adds.push({ line: lines[i], idx: i });
      }
      i++;
    }
    const maxLen = Math.max(dels.length, adds.length);
    for (let k = 0; k < maxLen; k++) {
      pairs.push({
        left: k < dels.length ? dels[k].line : null,
        leftIdx: k < dels.length ? dels[k].idx : -1,
        right: k < adds.length ? adds[k].line : null,
        rightIdx: k < adds.length ? adds[k].idx : -1,
      });
    }
  }
  return pairs;
}

export const DiffViewer: React.FC<DiffViewerProps> = ({
  repoPath,
  selectedItem,
  diff,
  loading,
  stageArea = "commit",
  ignoreWhitespace = false,
  onToggleWhitespace,
  onHunkAction,
  onPatchAction,
  onResolveConflict,
  fileActions,
  onToast,
}) => {
  const { tr } = useI18n();
  const [viewMode, setViewMode] = useState<"unified" | "split">("unified");
  const [gearOpen, setGearOpen] = useState(false);
  const gearRef = useRef<HTMLDivElement | null>(null);

  const [selectedLinesByHunk, setSelectedLinesByHunk] = useState<Record<number, number[]>>({});
  const [lastClickedByHunk, setLastClickedByHunk] = useState<Record<number, number>>({});

  useEffect(() => {
    setSelectedLinesByHunk({});
    setLastClickedByHunk({});
  }, [diff?.filePath, diff?.rawDiff, stageArea]);

  useEffect(() => {
    if (!gearOpen) return;
    const onDoc = (e: MouseEvent) => {
      if (gearRef.current && !gearRef.current.contains(e.target as Node)) {
        setGearOpen(false);
      }
    };
    window.addEventListener("mousedown", onDoc);
    return () => window.removeEventListener("mousedown", onDoc);
  }, [gearOpen]);

  const hasActionHandler = Boolean(onPatchAction || onHunkAction);
  const isUnstagedArea = stageArea === "unstaged" || stageArea === "untracked";
  const canStage = isUnstagedArea && hasActionHandler;
  const canUnstage = stageArea === "staged" && hasActionHandler;
  const canDiscard = isUnstagedArea && hasActionHandler;
  const interactiveLines = canStage || canUnstage || canDiscard;

  const changeBlocksByHunk = useMemo(() => {
    if (!diff) return [];
    return diff.hunks.map((h) => detectChangeBlocks(h.lines));
  }, [diff]);

  const splitByHunk = useMemo(() => {
    if (!diff || viewMode !== "split") return [];
    return diff.hunks.map((h) => buildSplitRows(h.lines));
  }, [diff, viewMode]);

  const dispatchRawPatch = (
    hunk: DiffHunk,
    rawPatch: string,
    action: "stage" | "unstage" | "discard",
    label: string
  ) => {
    if (!rawPatch.trim()) return;
    if (onPatchAction) {
      onPatchAction(rawPatch, action, label);
    } else if (onHunkAction) {
      onHunkAction({ ...hunk, rawPatch }, action);
    }
  };

  const handleHunkWholeAction = (
    hunk: DiffHunk,
    action: "stage" | "unstage" | "discard"
  ) => {
    if (
      action === "discard" &&
      !window.confirm(
        tr(
          "确定丢弃该代码区块的所有本地修改吗？此操作无法恢复。",
          "Discard all local changes in this hunk? This cannot be undone."
        )
      )
    ) {
      return;
    }
    setSelectedLinesByHunk((prev) => ({ ...prev, [hunk.index]: [] }));
    if (onHunkAction && !onPatchAction) {
      onHunkAction(hunk, action);
      return;
    }
    const label =
      action === "stage"
        ? tr("已暂存所选代码区块", "Staged selected hunk")
        : action === "unstage"
        ? tr("已取消暂存所选代码区块", "Unstaged selected hunk")
        : tr("已丢弃所选代码区块修改", "Discarded selected hunk");
    dispatchRawPatch(hunk, hunk.rawPatch, action, label);
  };

  const handlePartialLinesAction = (
    hunk: DiffHunk,
    indices: number[],
    action: "stage" | "unstage" | "discard",
    label: string
  ) => {
    if (!diff || indices.length === 0) return;
    if (
      action === "discard" &&
      !window.confirm(
        tr(
          `确定丢弃所选 ${indices.length} 行修改吗？此操作会还原本地工作区对应代码且不可恢复。`,
          `Discard ${indices.length} selected line(s)? This cannot be undone.`
        )
      )
    ) {
      return;
    }
    const patch = buildPartialHunkPatch(diff, hunk, new Set(indices), action);
    if (!patch) return;
    setSelectedLinesByHunk((prev) => ({ ...prev, [hunk.index]: [] }));
    dispatchRawPatch(hunk, patch, action, label);
  };

  const toggleLineSelection = (
    hunk: DiffHunk,
    lineIdx: number,
    shiftKey: boolean
  ) => {
    const line = hunk.lines[lineIdx];
    if (!line || (line.type !== "add" && line.type !== "del")) return;

    setSelectedLinesByHunk((prev) => {
      const current = new Set(prev[hunk.index] || []);
      const anchor = lastClickedByHunk[hunk.index];

      if (shiftKey && anchor !== undefined && anchor !== lineIdx) {
        const lo = Math.min(anchor, lineIdx);
        const hi = Math.max(anchor, lineIdx);
        const shouldSelect = !current.has(lineIdx);
        for (let k = lo; k <= hi; k++) {
          const item = hunk.lines[k];
          if (item && (item.type === "add" || item.type === "del")) {
            if (shouldSelect) current.add(k);
            else current.delete(k);
          }
        }
      } else {
        if (current.has(lineIdx)) current.delete(lineIdx);
        else current.add(lineIdx);
      }

      return {
        ...prev,
        [hunk.index]: Array.from(current).sort((a, b) => a - b),
      };
    });
    setLastClickedByHunk((prev) => ({ ...prev, [hunk.index]: lineIdx }));
  };

  const renderInlineLineActions = (
    hunk: DiffHunk,
    lIdx: number,
    block: ChangeLineBlock | undefined
  ) => {
    if (!interactiveLines || lIdx < 0) return null;
    const line = hunk.lines[lIdx];
    if (!line || (line.type !== "add" && line.type !== "del")) return null;

    const isMultiLineBlock = Boolean(block && block.lineIndices.length > 1);
    const showBlockBtns = Boolean(isMultiLineBlock && block && block.startIdx === lIdx);

    return (
      <div className="diff-line-actions" onClick={(e) => e.stopPropagation()}>
        {canStage && (
          <>
            <button
              type="button"
              className="diff-line-btn stage"
              onClick={() =>
                handlePartialLinesAction(
                  hunk,
                  [lIdx],
                  "stage",
                  tr("已暂存所选单行修改", "Staged selected line")
                )
              }
              title={tr("仅暂存当前这一行变更", "Stage this single line")}
            >
              {tr("+暂存行", "+Line")}
            </button>
            {showBlockBtns && block && (
              <button
                type="button"
                className="diff-line-btn stage"
                onClick={() =>
                  handlePartialLinesAction(
                    hunk,
                    block.lineIndices,
                    "stage",
                    tr(
                      `已暂存连续变更行块 (${block.lineIndices.length} 行)`,
                      `Staged change block (${block.lineIndices.length} lines)`
                    )
                  )
                }
                title={tr(
                  `一键暂存该处连续变更行块（共 ${block.lineIndices.length} 行）`,
                  `Stage this contiguous change block (${block.lineIndices.length} lines)`
                )}
              >
                {tr(`+暂存行块(${block.lineIndices.length})`, `+Block(${block.lineIndices.length})`)}
              </button>
            )}
          </>
        )}

        {canUnstage && (
          <>
            <button
              type="button"
              className="diff-line-btn unstage"
              onClick={() =>
                handlePartialLinesAction(
                  hunk,
                  [lIdx],
                  "unstage",
                  tr("已取消暂存所选单行", "Unstaged selected line")
                )
              }
              title={tr("仅将当前这一行移出暂存区", "Unstage this single line")}
            >
              {tr("-取消行", "-Line")}
            </button>
            {showBlockBtns && block && (
              <button
                type="button"
                className="diff-line-btn unstage"
                onClick={() =>
                  handlePartialLinesAction(
                    hunk,
                    block.lineIndices,
                    "unstage",
                    tr(
                      `已取消暂存连续行块 (${block.lineIndices.length} 行)`,
                      `Unstaged change block (${block.lineIndices.length} lines)`
                    )
                  )
                }
                title={tr(
                  `将此处连续变更行块（共 ${block.lineIndices.length} 行）移出暂存区`,
                  `Unstage this contiguous block (${block.lineIndices.length} lines)`
                )}
              >
                {tr(`-取消行块(${block.lineIndices.length})`, `-Block(${block.lineIndices.length})`)}
              </button>
            )}
          </>
        )}

        {canDiscard && (
          <>
            <button
              type="button"
              className="diff-line-btn discard"
              onClick={() =>
                handlePartialLinesAction(
                  hunk,
                  [lIdx],
                  "discard",
                  tr("已丢弃所选单行修改", "Discarded selected line")
                )
              }
              title={tr("丢弃并还原当前这一行修改", "Discard this single line")}
            >
              {tr("↺丢弃行", "↺Line")}
            </button>
            {showBlockBtns && block && (
              <button
                type="button"
                className="diff-line-btn discard"
                onClick={() =>
                  handlePartialLinesAction(
                    hunk,
                    block.lineIndices,
                    "discard",
                    tr(
                      `已丢弃连续变更行块 (${block.lineIndices.length} 行)`,
                      `Discarded change block (${block.lineIndices.length} lines)`
                    )
                  )
                }
                title={tr(
                  `丢弃该处连续变更行块（共 ${block.lineIndices.length} 行）`,
                  `Discard this contiguous block (${block.lineIndices.length} lines)`
                )}
              >
                {tr(`↺丢弃行块(${block.lineIndices.length})`, `↺Block(${block.lineIndices.length})`)}
              </button>
            )}
          </>
        )}
      </div>
    );
  };

  if (loading) {
    return (
      <div
        style={{
          flex: 1,
          minWidth: 0,
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          color: "var(--text-muted)",
          padding: 16,
        }}
      >
        {tr("正在加载差异对比...", "Loading diff...")}
      </div>
    );
  }

  if (!diff) {
    return (
      <div
        style={{
          flex: 1,
          minWidth: 0,
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          justifyContent: "center",
          gap: 8,
          padding: "16px 20px",
          textAlign: "center",
          color: "var(--text-muted)",
        }}
      >
        <FileCode2 size={34} strokeWidth={1.4} />
        <div>
          {tr(
            "选择左侧任意文件或目录即可查看修改内容，支持文件/区块/行级暂存与右键操作",
            "Select any file or folder on the left to inspect changes, stage hunks/lines, or right-click for actions"
          )}
        </div>
      </div>
    );
  }

  const handleOpenVersion = async (ver: "before" | "after") => {
    if (!repoPath) return;
    try {
      await gitApi.openWorkingFile(repoPath, diff.filePath, ver);
    } catch (err) {
      onToast?.("error", extractErrorMessage(err));
    }
  };

  return (
    <div
      style={{
        flex: 1,
        display: "flex",
        flexDirection: "column",
        minHeight: 0,
        minWidth: 0,
        overflow: "hidden",
      }}
    >
      {/* 顶部文件名栏：左侧彩色状态方标 + 弹性截断路径，右侧文件操作 + 单双栏 + 齿轮菜单 */}
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          padding: "5px 10px",
          background: "var(--bg-elevated)",
          borderBottom: "1px solid var(--border-subtle)",
          gap: 6,
          flexWrap: "wrap",
          minHeight: 33,
          minWidth: 0,
        }}
      >
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: 6,
            flex: "1 1 140px",
            minWidth: 0,
            overflow: "hidden",
          }}
        >
          {stageArea === "commit" ? (
            <FileCode2 size={15} color="var(--accent)" style={{ flexShrink: 0 }} />
          ) : (
            <FileStatusIcon
              item={selectedItem}
              area={stageArea}
              isDir={Boolean(diff.isDirectory || selectedItem?.isDir)}
            />
          )}
          <span
            className="mono truncate"
            style={{ fontWeight: 700, minWidth: 0, flex: "0 1 auto" }}
            title={diff.oldPath ? `${diff.oldPath} → ${diff.filePath}` : diff.filePath}
          >
            {diff.oldPath ? `${diff.oldPath} → ${diff.filePath}` : diff.filePath}
          </span>
          {!diff.isDirectory && !diff.isBinary && (diff.additions > 0 || diff.deletions > 0) && (
            <span style={{ display: "inline-flex", alignItems: "center", gap: 4, flexShrink: 0 }}>
              <span className="badge badge-success">+{diff.additions}</span>
              <span className="badge badge-danger">-{diff.deletions}</span>
            </span>
          )}
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: 5, flexWrap: "wrap", flexShrink: 0 }}>
          {fileActions}

          {/* 视图切换 + 齿轮下拉菜单 */}
          <div
            style={{
              display: "inline-flex",
              background: "var(--bg-panel)",
              border: "1px solid var(--border-subtle)",
              borderRadius: 5,
              padding: 1,
            }}
          >
            <button
              type="button"
              className="btn-xs"
              style={{
                background: viewMode === "unified" ? "var(--bg-active)" : "transparent",
                color: viewMode === "unified" ? "var(--accent)" : "var(--text-secondary)",
              }}
              onClick={() => setViewMode("unified")}
            >
              <Rows3 size={12} /> {tr("单栏", "Unified")}
            </button>
            <button
              type="button"
              className="btn-xs"
              style={{
                background: viewMode === "split" ? "var(--bg-active)" : "transparent",
                color: viewMode === "split" ? "var(--accent)" : "var(--text-secondary)",
              }}
              onClick={() => setViewMode("split")}
            >
              <Columns2 size={12} /> {tr("双栏", "Split")}
            </button>
          </div>

          <div ref={gearRef} style={{ position: "relative" }}>
            <button
              type="button"
              className="st-header-btn"
              style={{ display: "inline-flex", alignItems: "center", gap: 3, padding: "3px 7px" }}
              onClick={() => setGearOpen((v) => !v)}
              title={tr("差异视图选项", "Diff View Settings")}
            >
              <Settings size={12} />
              <ChevronDown size={11} />
            </button>

            {gearOpen && (
              <div
                className="context-menu"
                style={{
                  position: "absolute",
                  top: "calc(100% + 4px)",
                  right: 0,
                  minWidth: 210,
                }}
              >
                {onToggleWhitespace && (
                  <button
                    type="button"
                    className="context-menu-item"
                    onClick={() => {
                      setGearOpen(false);
                      onToggleWhitespace();
                    }}
                  >
                    <span>
                      {ignoreWhitespace
                        ? tr("显示空白字符改动", "Show Whitespace Changes")
                        : tr("忽略空白字符改动 (-w)", "Ignore Whitespace (-w)")}
                    </span>
                    {ignoreWhitespace ? <Eye size={13} /> : <EyeOff size={13} />}
                  </button>
                )}
                <button
                  type="button"
                  className="context-menu-item"
                  onClick={() => {
                    setGearOpen(false);
                    setViewMode(viewMode === "unified" ? "split" : "unified");
                  }}
                >
                  <span>
                    {viewMode === "unified"
                      ? tr("切换为双栏对比视图", "Switch to Side-by-Side Diff")
                      : tr("切换为统一单栏视图", "Switch to Unified Inline Diff")}
                  </span>
                </button>
                {repoPath && !diff.isDirectory && (
                  <>
                    <div className="context-menu-sep" />
                    <button
                      type="button"
                      className="context-menu-item"
                      onClick={async () => {
                        setGearOpen(false);
                        try {
                          await gitApi.launchExternalDiff(
                            repoPath,
                            diff.filePath,
                            stageArea === "staged"
                          );
                        } catch (err) {
                          onToast?.("error", extractErrorMessage(err));
                        }
                      }}
                    >
                      <span>{tr("使用外部工具比对", "Launch External Diff")}</span>
                      <ExternalLink size={13} />
                    </button>
                  </>
                )}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* 操作提示条 */}
      {interactiveLines && !diff.isConflicted && !diff.isBinary && !diff.isDirectory && diff.hunks.length > 0 && (
        <div
          style={{
            padding: "4px 10px",
            fontSize: 11.5,
            color: "var(--text-secondary)",
            background: "var(--bg-panel)",
            borderBottom: "1px solid var(--border-subtle)",
          }}
        >
          {tr(
            "提示：悬停变更行可单行「暂存行 / 丢弃行」或「暂存行块 / 丢弃行块」；勾选行号左侧复选框（支持 Shift 连选）可批量操作所选行块。",
            "Tip: Hover changed lines to stage/discard single lines or contiguous blocks; check boxes (Shift+Click for range) for batch line actions."
          )}
        </div>
      )}

      {/* Diff 主体：目录预览 / 二进制与无文本变化面板 / 行级代码块表格 */}
      <div className="diff-container mono">
        {diff.isConflicted || stageArea === "conflicted" ? (
          <ConflictResolverPanel
            repoPath={repoPath}
            diff={diff}
            viewMode={viewMode}
            onResolveConflict={onResolveConflict}
            onToast={onToast}
          />
        ) : diff.isDirectory ? (
          <div
            style={{
              padding: "32px 20px",
              display: "flex",
              flexDirection: "column",
              alignItems: "center",
              gap: 14,
              fontFamily: "inherit",
            }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 14, fontWeight: 700, flexWrap: "wrap", justifyContent: "center" }}>
              <Folder size={22} color="var(--accent)" />
              <span>
                {tr("目录 / 嵌套子仓库：", "Directory / Nested Repository: ")}
                <span className="mono">{diff.filePath}/</span>
              </span>
            </div>

            {repoPath && (
              <div style={{ display: "flex", gap: 8 }}>
                <button
                  type="button"
                  className="st-header-btn"
                  onClick={() =>
                    gitApi
                      .openInFileManager(`${repoPath.replace(/[\\/]+$/, "")}/${diff.filePath}`)
                      .catch((e) => onToast?.("error", extractErrorMessage(e)))
                  }
                >
                  <FolderOpen size={12} />{" "}
                  {tr("在资源管理器里打开目录", "Open Folder in Explorer")}
                </button>
              </div>
            )}

            {diff.directorySummary && (
              <pre
                className="mono"
                style={{
                  width: "100%",
                  maxWidth: 620,
                  padding: 14,
                  borderRadius: 8,
                  background: "var(--bg-panel)",
                  border: "1px solid var(--border-subtle)",
                  fontSize: 12,
                  lineHeight: 1.6,
                  color: "var(--text-secondary)",
                  whiteSpace: "pre-wrap",
                  wordBreak: "break-word",
                }}
              >
                {diff.directorySummary}
              </pre>
            )}
          </div>
        ) : diff.isBinary || diff.hunks.length === 0 ? (
          <div
            style={{
              padding: "40px 20px",
              display: "flex",
              flexDirection: "column",
              alignItems: "center",
              justifyContent: "center",
              gap: 14,
              textAlign: "center",
              fontFamily:
                '-apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif',
            }}
          >
            {repoPath && (
              <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap", justifyContent: "center" }}>
                {!diff.isNew && stageArea !== "untracked" && (
                  <button
                    type="button"
                    className="st-header-btn"
                    style={{ padding: "4px 12px" }}
                    onClick={() => handleOpenVersion("before")}
                  >
                    {tr("打开 '之前'", "Open 'Before'")}
                  </button>
                )}
                {!diff.isDeleted && (
                  <button
                    type="button"
                    className="st-header-btn"
                    style={{ padding: "4px 12px" }}
                    onClick={() => handleOpenVersion("after")}
                  >
                    {tr("打开 '之后'", "Open 'After'")}
                  </button>
                )}
              </div>
            )}
            <div style={{ fontWeight: 700, fontSize: 13, color: "var(--text-primary)" }}>
              {tr(
                "未检测到此文件的改变，或者这是一个二进制文件。",
                "No text changes detected in this file, or this is a binary file."
              )}
            </div>
          </div>
        ) : (
          diff.hunks.map((hunk, hIdx) => {
            const selectedInHunk = selectedLinesByHunk[hunk.index] || [];
            const selectedSet = new Set(selectedInHunk);
            const blockMap = changeBlocksByHunk[hIdx];

            return (
              <div key={hunk.index} className="diff-hunk-block">
                <div className="diff-hunk-bar" style={{ flexWrap: "wrap", gap: 6 }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 8, flex: "1 1 130px", minWidth: 0 }}>
                    <span style={{ color: "var(--accent)", fontWeight: 600, flexShrink: 0 }}>
                      @@ -{hunk.oldStart},{hunk.oldLines} +{hunk.newStart},{hunk.newLines} @@
                    </span>
                    {hunk.section && (
                      <span className="truncate" style={{ color: "var(--text-secondary)", minWidth: 0 }}>
                        {hunk.section}
                      </span>
                    )}
                  </div>

                  <div style={{ display: "flex", alignItems: "center", gap: 5, flexWrap: "wrap" }}>
                    {selectedInHunk.length > 0 && (
                      <>
                        <span className="badge badge-accent">
                          {tr(
                            `已选 ${selectedInHunk.length} 行`,
                            `${selectedInHunk.length} selected`
                          )}
                        </span>
                        {canStage && (
                          <button
                            type="button"
                            className="btn-success btn-xs"
                            onClick={() =>
                              handlePartialLinesAction(
                                hunk,
                                selectedInHunk,
                                "stage",
                                tr(
                                  `已暂存选中的 ${selectedInHunk.length} 行修改`,
                                  `Staged ${selectedInHunk.length} selected line(s)`
                                )
                              )
                            }
                          >
                            <Plus size={12} />{" "}
                            {tr(
                              `暂存选中行 (${selectedInHunk.length})`,
                              `Stage Lines (${selectedInHunk.length})`
                            )}
                          </button>
                        )}
                        {canUnstage && (
                          <button
                            type="button"
                            className="btn btn-xs"
                            style={{ color: "var(--warning)", borderColor: "rgba(245,158,11,0.4)" }}
                            onClick={() =>
                              handlePartialLinesAction(
                                hunk,
                                selectedInHunk,
                                "unstage",
                                tr(
                                  `已取消暂存选中的 ${selectedInHunk.length} 行`,
                                  `Unstaged ${selectedInHunk.length} selected line(s)`
                                )
                              )
                            }
                          >
                            <Minus size={12} />{" "}
                            {tr(
                              `取消暂存行 (${selectedInHunk.length})`,
                              `Unstage Lines (${selectedInHunk.length})`
                            )}
                          </button>
                        )}
                        {canDiscard && (
                          <button
                            type="button"
                            className="btn-danger btn-xs"
                            onClick={() =>
                              handlePartialLinesAction(
                                hunk,
                                selectedInHunk,
                                "discard",
                                tr(
                                  `已丢弃选中的 ${selectedInHunk.length} 行修改`,
                                  `Discarded ${selectedInHunk.length} selected line(s)`
                                )
                              )
                            }
                          >
                            <RotateCcw size={11} />{" "}
                            {tr(
                              `丢弃选中行块 (${selectedInHunk.length})`,
                              `Discard Lines (${selectedInHunk.length})`
                            )}
                          </button>
                        )}
                        <button
                          type="button"
                          className="btn-ghost btn-xs"
                          onClick={() =>
                            setSelectedLinesByHunk((prev) => ({ ...prev, [hunk.index]: [] }))
                          }
                        >
                          <X size={11} /> {tr("取消选行", "Clear")}
                        </button>
                        <span
                          style={{
                            width: 1,
                            height: 14,
                            background: "var(--border-strong)",
                            margin: "0 2px",
                          }}
                        />
                      </>
                    )}

                    {canStage && (
                      <button
                        type="button"
                        className="btn btn-xs"
                        style={{ color: "var(--success)", borderColor: "rgba(34,197,94,0.35)" }}
                        onClick={() => handleHunkWholeAction(hunk, "stage")}
                      >
                        <Plus size={12} /> {tr("暂存区块", "Stage Hunk")}
                      </button>
                    )}
                    {canUnstage && (
                      <button
                        type="button"
                        className="btn btn-xs"
                        onClick={() => handleHunkWholeAction(hunk, "unstage")}
                      >
                        <Minus size={12} /> {tr("取消暂存区块", "Unstage Hunk")}
                      </button>
                    )}
                    {canDiscard && (
                      <button
                        type="button"
                        className="btn-danger btn-xs"
                        onClick={() => handleHunkWholeAction(hunk, "discard")}
                      >
                        <RotateCcw size={11} /> {tr("丢弃区块", "Discard Hunk")}
                      </button>
                    )}
                  </div>
                </div>

                {viewMode === "unified" ? (
                  <table className="diff-table">
                    <tbody>
                      {hunk.lines.map((line, lIdx) => {
                        const isChanged = line.type === "add" || line.type === "del";
                        const isChecked = selectedSet.has(lIdx);
                        const rowCls = [
                          line.type === "add"
                            ? "diff-row-add"
                            : line.type === "del"
                            ? "diff-row-del"
                            : "",
                          isChecked ? "diff-row-selected" : "",
                        ]
                          .filter(Boolean)
                          .join(" ");
                        const sign =
                          line.type === "add" ? "+" : line.type === "del" ? "-" : " ";
                        const block = blockMap?.get(lIdx);

                        return (
                          <tr
                            key={lIdx}
                            className={rowCls}
                            onClick={(e) => {
                              if (interactiveLines && isChanged && (e.altKey || e.shiftKey)) {
                                toggleLineSelection(hunk, lIdx, e.shiftKey);
                              }
                            }}
                          >
                            {interactiveLines && (
                              <td className="diff-line-check">
                                {isChanged ? (
                                  <input
                                    type="checkbox"
                                    checked={isChecked}
                                    onChange={() => {}}
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      toggleLineSelection(hunk, lIdx, e.shiftKey);
                                    }}
                                  />
                                ) : null}
                              </td>
                            )}
                            <td className="diff-line-num">
                              {line.oldLine > 0 ? line.oldLine : ""}
                            </td>
                            <td className="diff-line-num">
                              {line.newLine > 0 ? line.newLine : ""}
                            </td>
                            <td className="diff-line-sign">{sign}</td>
                            <td className="diff-line-code diff-code-wrap">
                              <span>{line.content || " "}</span>
                              {renderInlineLineActions(hunk, lIdx, block)}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                ) : (
                  <table className="diff-table">
                    <tbody>
                      {(splitByHunk[hIdx] || []).map((pair, pIdx) => {
                        const leftChanged = pair.left?.type === "del";
                        const rightChanged = pair.right?.type === "add";
                        const leftChecked = leftChanged && selectedSet.has(pair.leftIdx);
                        const rightChecked = rightChanged && selectedSet.has(pair.rightIdx);

                        const leftCls = [
                          leftChanged ? "diff-row-del" : "",
                          leftChecked ? "diff-row-selected" : "",
                        ]
                          .filter(Boolean)
                          .join(" ");
                        const rightCls = [
                          rightChanged ? "diff-row-add" : "",
                          rightChecked ? "diff-row-selected" : "",
                        ]
                          .filter(Boolean)
                          .join(" ");

                        return (
                          <tr key={pIdx}>
                            {interactiveLines && (
                              <td className={`diff-line-check ${leftCls}`}>
                                {leftChanged ? (
                                  <input
                                    type="checkbox"
                                    checked={leftChecked}
                                    onChange={() => {}}
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      toggleLineSelection(hunk, pair.leftIdx, e.shiftKey);
                                    }}
                                  />
                                ) : null}
                              </td>
                            )}
                            <td className={`diff-line-num ${leftCls}`}>
                              {pair.left && pair.left.oldLine > 0 ? pair.left.oldLine : ""}
                            </td>
                            <td
                              className={`diff-line-code diff-code-wrap ${leftCls}`}
                              style={{
                                width: "50%",
                                borderRight: "1px solid var(--border-subtle)",
                                background: !pair.left ? "rgba(128,128,128,0.05)" : undefined,
                              }}
                            >
                              <span>{pair.left ? pair.left.content || " " : ""}</span>
                              {leftChanged &&
                                renderInlineLineActions(
                                  hunk,
                                  pair.leftIdx,
                                  blockMap?.get(pair.leftIdx)
                                )}
                            </td>

                            {interactiveLines && (
                              <td className={`diff-line-check ${rightCls}`}>
                                {rightChanged ? (
                                  <input
                                    type="checkbox"
                                    checked={rightChecked}
                                    onChange={() => {}}
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      toggleLineSelection(hunk, pair.rightIdx, e.shiftKey);
                                    }}
                                  />
                                ) : null}
                              </td>
                            )}
                            <td className={`diff-line-num ${rightCls}`}>
                              {pair.right && pair.right.newLine > 0 ? pair.right.newLine : ""}
                            </td>
                            <td
                              className={`diff-line-code diff-code-wrap ${rightCls}`}
                              style={{
                                width: "50%",
                                background: !pair.right ? "rgba(128,128,128,0.05)" : undefined,
                              }}
                            >
                              <span>{pair.right ? pair.right.content || " " : ""}</span>
                              {rightChanged &&
                                renderInlineLineActions(
                                  hunk,
                                  pair.rightIdx,
                                  blockMap?.get(pair.rightIdx)
                                )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                )}
              </div>
            );
          })
        )}
      </div>
    </div>
  );
};
