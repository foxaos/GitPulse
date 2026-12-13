import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useI18n } from "../i18n";
import {
  Search,
  GitBranch,
  Tag,
  Copy,
  RotateCcw,
  GitMerge,
  GitPullRequestArrow,
  Cherry,
  Undo2,
  MoreHorizontal,
  Check,
  User,
  Clock,
  FileDiff,
  ListChecks,
  FileOutput,
  CheckSquare,
  Square,
  Columns2,
  Rows2,
  PanelLeftClose,
  PanelLeftOpen,
  ChevronDown,
  ChevronUp,
  X,
} from "lucide-react";
import type {
  BranchInfo,
  CommitDetail,
  CommitNode,
  FileDiffResult,
  LogQueryOptions,
  TagInfo,
} from "../types/git";
import { GRAPH_COLORS } from "../utils/tree";
import { DiffViewer } from "./DiffViewer";
import { ReleaseNotesModal } from "./ReleaseNotesModal";

interface CommitGraphViewProps {
  repoPath: string;
  repoName: string;
  tags: TagInfo[];
  onToast: (type: "success" | "error" | "info", msg: string) => void;
  commits: CommitNode[];
  branches: BranchInfo[];
  loading: boolean;
  filterOptions: LogQueryOptions;
  selectedCommit: CommitDetail | null;
  selectedCommitFile: string | null;
  commitFileDiff: FileDiffResult | null;
  diffLoading: boolean;
  onUpdateFilter: (next: Partial<LogQueryOptions>) => void;
  onLoadMore: () => void;
  onSelectCommit: (hash: string) => void;
  onCloseCommitDetail?: () => void;
  onSelectCommitFile: (commitHash: string, filePath: string) => void;
  onCreateBranchAt: (hash: string) => void;
  onCreateTagAt: (hash: string) => void;
  onCheckoutCommit: (hash: string) => void;
  onCherryPick: (hash: string) => void;
  onRevertCommit: (hash: string) => void;
  onOpenResetModal: (commit: CommitNode) => void;
  onMergeCommit: (hash: string) => void;
  onRebaseOntoCommit: (hash: string) => void;
  onCopyText: (text: string, label: string) => void;
}

const LANE_WIDTH = 16;
const ROW_HEIGHT = 34;

export const CommitGraphView: React.FC<CommitGraphViewProps> = ({
  repoPath,
  repoName,
  tags,
  onToast,
  commits,
  branches,
  loading,
  filterOptions,
  selectedCommit,
  selectedCommitFile,
  commitFileDiff,
  diffLoading,
  onUpdateFilter,
  onLoadMore,
  onSelectCommit,
  onCloseCommitDetail,
  onSelectCommitFile,
  onCreateBranchAt,
  onCreateTagAt,
  onCheckoutCommit,
  onCherryPick,
  onRevertCommit,
  onOpenResetModal,
  onMergeCommit,
  onRebaseOntoCommit,
  onCopyText,
}) => {
  const { tr } = useI18n();
  const [searchInput, setSearchInput] = useState(filterOptions.search || "");
  const [authorInput, setAuthorInput] = useState(filterOptions.author || "");
  const [contextMenu, setContextMenu] = useState<{
    rawX: number;
    rawY: number;
    x: number;
    y: number;
    commit: CommitNode;
  } | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const [batchSelectMode, setBatchSelectMode] = useState(false);
  const [selectedHashes, setSelectedHashes] = useState<string[]>([]);
  const [lastAnchorHash, setLastAnchorHash] = useState<string | null>(null);
  const [showReleaseNotesModal, setShowReleaseNotesModal] = useState(false);
  const [modalInitialHashes, setModalInitialHashes] = useState<string[]>([]);

  // 小屏幕深度响应式状态：实时观测容器尺寸、支持自动/手动切换上下与左右分栏、可拖拽调节分栏比例、可折叠变更文件栏
  const rootRef = useRef<HTMLDivElement | null>(null);
  const splitBodyRef = useRef<HTMLDivElement | null>(null);
  const detailPaneRef = useRef<HTMLDivElement | null>(null);
  const [containerWidth, setContainerWidth] = useState<number>(1100);
  const [detailWidth, setDetailWidth] = useState<number>(600);
  const [splitPref, setSplitPref] = useState<"auto" | "horizontal" | "vertical">(() => {
    const saved = localStorage.getItem("gitpulse.graphSplitMode");
    if (saved === "horizontal" || saved === "vertical" || saved === "auto") {
      return saved;
    }
    return "auto";
  });
  const [splitRatio, setSplitRatio] = useState<number>(46);
  const [draggingSplit, setDraggingSplit] = useState(false);
  const [showChangedFiles, setShowChangedFiles] = useState(true);

  useEffect(() => {
    const el = rootRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        if (entry.contentRect.width > 0) {
          setContainerWidth(entry.contentRect.width);
        }
      }
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    const el = detailPaneRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        if (entry.contentRect.width > 0) {
          setDetailWidth(entry.contentRect.width);
        }
      }
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [selectedCommit, splitPref, containerWidth]);

  // 小屏 (< 960px 可用区宽度) 在 auto 模式下自动采用上下分栏，避免三列挤压导致右侧 Diff 看不见
  const isVerticalSplit =
    splitPref === "vertical" || (splitPref === "auto" && containerWidth < 960);

  const toggleSplitDirection = () => {
    const next = isVerticalSplit ? "horizontal" : "vertical";
    setSplitPref(next);
    localStorage.setItem("gitpulse.graphSplitMode", next);
  };

  // 支持鼠标拖拽调整分栏大小
  const startSplitDrag = (e: React.MouseEvent) => {
    e.preventDefault();
    const host = splitBodyRef.current;
    if (!host) return;
    setDraggingSplit(true);

    const onMove = (ev: MouseEvent) => {
      const rect = host.getBoundingClientRect();
      if (isVerticalSplit) {
        if (rect.height <= 0) return;
        const pct = ((ev.clientY - rect.top) / rect.height) * 100;
        setSplitRatio(Math.max(24, Math.min(74, pct)));
      } else {
        if (rect.width <= 0) return;
        const pct = ((ev.clientX - rect.left) / rect.width) * 100;
        setSplitRatio(Math.max(26, Math.min(72, pct)));
      }
    };

    const onUp = () => {
      setDraggingSplit(false);
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };

    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  };

  const graphPanePixelWidth =
    !selectedCommit || isVerticalSplit
      ? containerWidth
      : (containerWidth * splitRatio) / 100;

  // 当详情面板自身宽度较窄 (< 560px，如小屏强制左右分栏) 时，自动将「变更文件列表」叠放在 Diff 上方，杜绝 Diff 被挤压截断
  const stackFilesAboveDiff = !isVerticalSplit && detailWidth > 0 && detailWidth < 560;
  const isCompactToolbar = containerWidth < 880;

  const selectedSet = useMemo(() => new Set(selectedHashes), [selectedHashes]);

  const toggleCommitSelection = (hash: string, shiftKey = false) => {
    if (shiftKey && lastAnchorHash && lastAnchorHash !== hash) {
      const idxA = commits.findIndex((c) => c.hash === lastAnchorHash);
      const idxB = commits.findIndex((c) => c.hash === hash);
      if (idxA >= 0 && idxB >= 0) {
        const [start, end] = idxA < idxB ? [idxA, idxB] : [idxB, idxA];
        const rangeHashes = commits.slice(start, end + 1).map((c) => c.hash);
        setSelectedHashes((prev) => {
          const next = new Set(prev);
          for (const h of rangeHashes) next.add(h);
          return Array.from(next);
        });
        setLastAnchorHash(hash);
        return;
      }
    }
    setSelectedHashes((prev) =>
      prev.includes(hash) ? prev.filter((h) => h !== hash) : [...prev, hash]
    );
    setLastAnchorHash(hash);
  };

  const openReleaseNotesWith = (hashes: string[]) => {
    setModalInitialHashes(hashes);
    setShowReleaseNotesModal(true);
  };

  const collectCommitsSince = (targetHash: string): string[] => {
    const idx = commits.findIndex((c) => c.hash === targetHash);
    if (idx < 0) return [targetHash];
    return commits.slice(0, idx + 1).map((c) => c.hash);
  };

  useEffect(() => {
    if (!contextMenu) return;
    const onOutside = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setContextMenu(null);
      }
    };
    const onEsc = (e: KeyboardEvent) => {
      if (e.key === "Escape") setContextMenu(null);
    };
    const onResize = () => setContextMenu(null);
    window.addEventListener("mousedown", onOutside);
    window.addEventListener("keydown", onEsc);
    window.addEventListener("resize", onResize);
    return () => {
      window.removeEventListener("mousedown", onOutside);
      window.removeEventListener("keydown", onEsc);
      window.removeEventListener("resize", onResize);
    };
  }, [contextMenu]);

  // 基于菜单真实渲染宽高动态避让窗口右边缘与下边缘，杜绝右侧图标被截断
  useLayoutEffect(() => {
    if (!contextMenu || !menuRef.current) return;
    const rect = menuRef.current.getBoundingClientRect();
    const margin = 12;
    const nextX = Math.max(
      margin,
      Math.min(contextMenu.rawX, window.innerWidth - rect.width - margin)
    );
    const nextY = Math.max(
      margin,
      Math.min(contextMenu.rawY, window.innerHeight - rect.height - margin)
    );
    if (
      Math.abs(nextX - contextMenu.x) > 0.5 ||
      Math.abs(nextY - contextMenu.y) > 0.5
    ) {
      setContextMenu((prev) => (prev ? { ...prev, x: nextX, y: nextY } : null));
    }
  }, [contextMenu]);

  // 计算每行由上一行传入的轨道，使上下 SVG 线段严丝合缝衔接
  const incomingLanesByRow = useMemo(() => {
    const map: Array<Array<{ lane: number; colorIndex: number }>> = [];
    for (let i = 0; i < commits.length; i++) {
      if (i === 0) {
        map.push([]);
      } else {
        const prev = commits[i - 1];
        const incoming: Array<{ lane: number; colorIndex: number }> = [];
        const seen = new Set<number>();
        for (const edge of prev.edges) {
          if (!seen.has(edge.toLane)) {
            seen.add(edge.toLane);
            incoming.push({ lane: edge.toLane, colorIndex: edge.colorIndex });
          }
        }
        map.push(incoming);
      }
    }
    return map;
  }, [commits]);

  const triggerSearch = (e: React.FormEvent) => {
    e.preventDefault();
    onUpdateFilter({ search: searchInput, author: authorInput, skip: 0 });
  };

  const openMenuAt = (e: React.MouseEvent, commit: CommitNode) => {
    e.preventDefault();
    e.stopPropagation();
    const margin = 12;
    const estWidth = 320;
    const estHeight = 395;
    const rawX = e.clientX;
    const rawY = e.clientY;
    const x = Math.max(margin, Math.min(rawX, window.innerWidth - estWidth - margin));
    const y = Math.max(margin, Math.min(rawY, window.innerHeight - estHeight - margin));
    setContextMenu({ rawX, rawY, x, y, commit });
  };

  return (
    <div
      ref={rootRef}
      style={{
        flex: 1,
        display: "flex",
        flexDirection: "column",
        minHeight: 0,
        minWidth: 0,
        overflow: "hidden",
      }}
    >
      {/* 顶部筛选工具条（严格自适应宽度，确保小屏下右侧「导出升级清单」等按钮完整显示绝不裁切） */}
      <form
        onSubmit={triggerSearch}
        style={{
          display: "flex",
          alignItems: "center",
          gap: 6,
          padding: "6px 10px",
          background: "var(--bg-panel)",
          borderBottom: "1px solid var(--border-subtle)",
          flexWrap: "wrap",
          minWidth: 0,
        }}
      >
        <select
          value={filterOptions.allRefs ? "--all" : filterOptions.ref || "HEAD"}
          style={{
            maxWidth: isCompactToolbar ? 132 : 185,
            minWidth: 92,
            flex: "0 1 auto",
          }}
          onChange={(e) => {
            const val = e.target.value;
            if (val === "--all") {
              onUpdateFilter({ allRefs: true, ref: "--all", skip: 0 });
            } else {
              onUpdateFilter({ allRefs: false, ref: val, skip: 0 });
            }
          }}
        >
          <option value="--all">{tr("全部分支与标签 (--all)", "All Branches & Tags (--all)")}</option>
          <option value="HEAD">{tr("仅当前分支 (HEAD)", "Current Branch Only (HEAD)")}</option>
          {branches.map((b) => (
            <option key={b.fullName} value={b.name}>
              {b.isRemote ? `[${tr("远程", "Remote")}] ${b.name}` : b.name}
            </option>
          ))}
        </select>

        <div
          style={{
            position: "relative",
            display: "flex",
            alignItems: "center",
            flex: "1 1 135px",
            minWidth: 110,
          }}
        >
          <Search
            size={13}
            style={{ position: "absolute", left: 8, color: "var(--text-muted)", pointerEvents: "none" }}
          />
          <input
            type="text"
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            placeholder={
              isCompactToolbar
                ? tr("搜索提交关键字...", "Search commits...")
                : tr("搜索提交说明关键字 (回车过滤)...", "Search commit message (Enter to filter)...")
            }
            style={{ width: "100%", paddingLeft: 26 }}
          />
        </div>

        <input
          type="text"
          value={authorInput}
          onChange={(e) => setAuthorInput(e.target.value)}
          placeholder={tr("按作者筛选...", "Author...")}
          style={{
            width: isCompactToolbar ? 98 : 132,
            minWidth: 80,
            flex: "0 1 auto",
          }}
        />

        {filterOptions.filePath && (
          <span className="badge badge-accent" style={{ maxWidth: 200 }}>
            <span className="truncate">
              {tr("路径", "Path")}: {filterOptions.filePath}
            </span>
            <button
              type="button"
              className="btn-ghost"
              style={{ padding: "0 3px" }}
              onClick={() => onUpdateFilter({ filePath: "" })}
            >
              ×
            </button>
          </span>
        )}

        <button type="submit" className="btn" style={{ flexShrink: 0 }}>
          {tr("筛选", "Filter")}
        </button>
        {(searchInput || authorInput || filterOptions.filePath) && (
          <button
            type="button"
            className="btn-ghost"
            style={{ flexShrink: 0 }}
            onClick={() => {
              setSearchInput("");
              setAuthorInput("");
              onUpdateFilter({ search: "", author: "", filePath: "", skip: 0 });
            }}
          >
            {tr("重置", "Reset")}
          </button>
        )}

        <div
          style={{
            marginLeft: "auto",
            display: "flex",
            alignItems: "center",
            gap: 5,
            flexWrap: "wrap",
            minWidth: 0,
          }}
        >
          {selectedCommit && (
            <button
              type="button"
              className="btn"
              onClick={toggleSplitDirection}
              title={
                isVerticalSplit
                  ? tr("当前为上下分栏（小屏推荐），点击切换为左右分栏", "Switch to Left-Right split")
                  : tr("当前为左右分栏，点击切换为上下分栏（小屏推荐）", "Switch to Top-Bottom split")
              }
            >
              {isVerticalSplit ? <Columns2 size={13} /> : <Rows2 size={13} />}
              <span className="hide-on-narrow">
                {isVerticalSplit ? tr("左右分栏", "Side Split") : tr("上下分栏", "Stack Split")}
              </span>
            </button>
          )}

          <button
            type="button"
            className={`btn ${batchSelectMode ? "btn-primary" : ""}`}
            onClick={() => setBatchSelectMode((v) => !v)}
            title={tr(
              "开启后可勾选多条提交（支持 Shift 连续范围多选），用于导出版本升级清单",
              "Toggle multi-select checkboxes (Shift+Click for range)"
            )}
          >
            <ListChecks size={13} />
            {batchSelectMode
              ? tr("退出勾选", "Done")
              : isCompactToolbar
              ? tr("勾选", "Select")
              : tr("批量勾选", "Multi-Select")}
          </button>

          {selectedHashes.length > 0 && (
            <button
              type="button"
              className="btn-ghost btn-xs"
              onClick={() => {
                setSelectedHashes([]);
                setLastAnchorHash(null);
              }}
              title={tr("清空已勾选提交", "Clear selected commits")}
            >
              {tr("清空", "Clear")} ({selectedHashes.length})
            </button>
          )}

          <button
            type="button"
            className={`btn ${selectedHashes.length > 0 ? "btn-primary" : ""}`}
            disabled={commits.length === 0}
            onClick={() => openReleaseNotesWith(selectedHashes)}
            title={tr(
              "按标签范围或勾选记录导出版本发布升级优化清单",
              "Export release notes / upgrade checklist"
            )}
          >
            <FileOutput size={13} />
            {selectedHashes.length > 0
              ? isCompactToolbar
                ? tr(`导出 (${selectedHashes.length})`, `Export (${selectedHashes.length})`)
                : tr(`导出升级清单 (${selectedHashes.length})`, `Export Notes (${selectedHashes.length})`)
              : isCompactToolbar
              ? tr("导出清单", "Export")
              : tr("导出升级清单", "Export Release Notes")}
          </button>
        </div>
      </form>

      {/* 自适应上下或左右分栏：左侧/上方提交拓扑树，右侧/下方选中提交详情 + Diff */}
      <div
        ref={splitBodyRef}
        style={{
          flex: 1,
          display: "flex",
          flexDirection: selectedCommit && isVerticalSplit ? "column" : "row",
          minHeight: 0,
          minWidth: 0,
          overflow: "hidden",
        }}
      >
        {/* 拓扑图谱列表 */}
        <div
          style={{
            width: !selectedCommit || isVerticalSplit ? "100%" : `${splitRatio}%`,
            height: selectedCommit && isVerticalSplit ? `${splitRatio}%` : "100%",
            borderRight:
              selectedCommit && !isVerticalSplit ? "1px solid var(--border-subtle)" : "none",
            borderBottom:
              selectedCommit && isVerticalSplit ? "1px solid var(--border-subtle)" : "none",
            display: "flex",
            flexDirection: "column",
            minHeight: selectedCommit && isVerticalSplit ? 130 : 0,
            minWidth: selectedCommit && !isVerticalSplit ? 235 : 0,
            flexShrink: 0,
            overflow: "hidden",
          }}
        >
          <div style={{ flex: 1, overflowY: "auto", overflowX: "hidden" }}>
            {loading && commits.length === 0 ? (
              <div style={{ padding: 32, textAlign: "center", color: "var(--text-muted)" }}>
                {tr("正在构建拓扑提交树...", "Building commit graph...")}
              </div>
            ) : commits.length === 0 ? (
              <div style={{ padding: 32, textAlign: "center", color: "var(--text-muted)" }}>
                {tr("当前仓库尚无匹配的提交记录", "No matching commits found")}
              </div>
            ) : (
              <>
                {commits.map((c, rowIdx) => {
                  const isSelected = selectedCommit?.hash === c.hash;
                  const isMultiSelected = selectedSet.has(c.hash);
                  const showCheckboxes = batchSelectMode || selectedHashes.length > 0;
                  const lanesCnt = Math.max(c.maxLanes, c.lane + 1, 1);
                  const maxSvgW = graphPanePixelWidth < 460 ? 130 : 220;
                  const svgWidth = Math.min(Math.max(lanesCnt * LANE_WIDTH + 14, 36), maxSvgW);
                  const cx = c.lane * LANE_WIDTH + 14;
                  const cy = ROW_HEIGHT / 2;
                  const nodeColor = GRAPH_COLORS[c.colorIndex % GRAPH_COLORS.length];
                  const incoming = incomingLanesByRow[rowIdx] || [];
                  const showDateCol = graphPanePixelWidth >= 510;
                  const showAuthorCol = graphPanePixelWidth >= 380;

                  return (
                    <div
                      key={c.hash}
                      className={`graph-row ${isSelected ? "selected" : ""}`}
                      style={
                        isMultiSelected
                          ? { background: "rgba(59, 130, 246, 0.14)" }
                          : undefined
                      }
                      title={`${c.shortHash} · ${c.authorName} (${c.relativeDate})\n${c.subject}`}
                      onClick={(e) => {
                        if (batchSelectMode || e.ctrlKey || e.metaKey || e.shiftKey) {
                          toggleCommitSelection(c.hash, e.shiftKey);
                        } else {
                          onSelectCommit(c.hash);
                        }
                      }}
                      onContextMenu={(e) => openMenuAt(e, c)}
                    >
                      {showCheckboxes && (
                        <button
                          type="button"
                          className="btn-ghost"
                          style={{
                            padding: "2px 4px 2px 6px",
                            color: isMultiSelected ? "var(--accent)" : "var(--text-muted)",
                            flexShrink: 0,
                          }}
                          onClick={(e) => {
                            e.stopPropagation();
                            toggleCommitSelection(c.hash, e.shiftKey);
                          }}
                          title={tr("勾选/取消勾选（按住 Shift 可连续多选）", "Toggle selection (Shift+Click for range)")}
                        >
                          {isMultiSelected ? <CheckSquare size={14} /> : <Square size={14} />}
                        </button>
                      )}
                      {/* SVG 多轨道拓扑连线与节点 */}
                      <svg
                        width={svgWidth}
                        height={ROW_HEIGHT}
                        style={{ flexShrink: 0, display: "block" }}
                      >
                        {/* 上半段汇入线 */}
                        {incoming.map((inc, idx) => {
                          const ix = inc.lane * LANE_WIDTH + 14;
                          const col = GRAPH_COLORS[inc.colorIndex % GRAPH_COLORS.length];
                          return (
                            <line
                              key={`in-${idx}`}
                              x1={ix}
                              y1={0}
                              x2={ix}
                              y2={cy}
                              stroke={col}
                              strokeWidth={2}
                            />
                          );
                        })}

                        {/* 下半段直通线、分叉线与合并贝塞尔曲线 */}
                        {c.edges.map((edge, idx) => {
                          const x1 = edge.fromLane * LANE_WIDTH + 14;
                          const x2 = edge.toLane * LANE_WIDTH + 14;
                          const col = GRAPH_COLORS[edge.colorIndex % GRAPH_COLORS.length];
                          if (x1 === x2) {
                            return (
                              <line
                                key={`e-${idx}`}
                                x1={x1}
                                y1={cy}
                                x2={x2}
                                y2={ROW_HEIGHT}
                                stroke={col}
                                strokeWidth={2}
                              />
                            );
                          }
                          const d = `M ${x1} ${cy} C ${x1} ${ROW_HEIGHT - 3}, ${x2} ${cy + 3}, ${x2} ${ROW_HEIGHT}`;
                          return (
                            <path
                              key={`e-${idx}`}
                              d={d}
                              fill="none"
                              stroke={col}
                              strokeWidth={2}
                            />
                          );
                        })}

                        {/* 提交圆点（Merge 提交为空心双环，普通提交为实心点） */}
                        {c.isMerge ? (
                          <circle
                            cx={cx}
                            cy={cy}
                            r={4.8}
                            fill="var(--bg-app)"
                            stroke={nodeColor}
                            strokeWidth={2.4}
                          />
                        ) : (
                          <circle
                            cx={cx}
                            cy={cy}
                            r={4.2}
                            fill={nodeColor}
                            stroke="var(--bg-app)"
                            strokeWidth={1.4}
                          />
                        )}
                      </svg>

                      {/* 引用胶囊 + 提交标题 */}
                      <div
                        style={{
                          flex: 1,
                          display: "flex",
                          alignItems: "center",
                          gap: 5,
                          minWidth: 0,
                          overflow: "hidden",
                        }}
                      >
                        {c.refs.map((ref, rIdx) => {
                          let cls = "badge-accent";
                          if (ref.type === "remote") cls = "badge-purple";
                          if (ref.type === "tag") cls = "badge-warning";
                          if (ref.isCurrent) cls = "badge-success";
                          return (
                            <span
                              key={rIdx}
                              className={`badge ${cls}`}
                              style={{
                                flexShrink: 0,
                                maxWidth: graphPanePixelWidth < 460 ? 88 : 135,
                              }}
                              title={ref.shortName}
                            >
                              {ref.isCurrent && <Check size={10} style={{ flexShrink: 0 }} />}
                              {ref.type === "tag" && <Tag size={10} style={{ flexShrink: 0 }} />}
                              <span className="truncate">{ref.shortName}</span>
                            </span>
                          );
                        })}
                        <span
                          className="truncate"
                          style={{
                            flex: 1,
                            minWidth: 40,
                            fontWeight: c.refs.some((r) => r.isCurrent) ? 600 : 400,
                          }}
                        >
                          {c.subject}
                        </span>
                      </div>

                      {/* 作者、短 Hash 与快捷操作触发器 */}
                      <div
                        style={{
                          display: "flex",
                          alignItems: "center",
                          gap: 7,
                          flexShrink: 0,
                          marginLeft: 6,
                          color: "var(--text-secondary)",
                          fontSize: 11.5,
                        }}
                      >
                        {showAuthorCol && (
                          <span className="truncate" style={{ maxWidth: 82 }}>
                            {c.authorName}
                          </span>
                        )}
                        {showDateCol && (
                          <span style={{ width: 72, textAlign: "right", color: "var(--text-muted)" }}>
                            {c.relativeDate}
                          </span>
                        )}
                        <span className="mono" style={{ color: "var(--accent)", width: 54 }}>
                          {c.shortHash}
                        </span>
                        <button
                          className="btn-ghost"
                          style={{ padding: "2px 4px" }}
                          onClick={(e) => openMenuAt(e, c)}
                          title={tr("对此提交执行 Git 操作 (右键亦可打开)", "Commit Git actions")}
                        >
                          <MoreHorizontal size={14} />
                        </button>
                      </div>
                    </div>
                  );
                })}

                {commits.length >= (filterOptions.maxCount || 250) && (
                  <div style={{ padding: 12, textAlign: "center" }}>
                    <button className="btn" onClick={onLoadMore}>
                      {tr("加载更多历史提交...", "Load more commits...")}
                    </button>
                  </div>
                )}
              </>
            )}
          </div>
        </div>

        {/* 可拖拽分栏手柄 */}
        {selectedCommit && (
          <div
            className={`${isVerticalSplit ? "pane-resizer-h" : "pane-resizer-v"} ${
              draggingSplit ? "dragging" : ""
            }`}
            onMouseDown={startSplitDrag}
            title={tr("按住拖拽调整分栏比例", "Drag to resize split panes")}
          />
        )}

        {/* 右侧 / 下方：选中提交的完整元信息、变更文件列表及单文件 Diff */}
        {selectedCommit && (
          <div
            ref={detailPaneRef}
            style={{
              flex: 1,
              display: "flex",
              flexDirection: "column",
              minWidth: 0,
              minHeight: 0,
              overflow: "hidden",
            }}
          >
            {/* 提交元信息卡片 */}
            <div
              style={{
                padding: "7px 12px",
                background: "var(--bg-panel)",
                borderBottom: "1px solid var(--border-subtle)",
                display: "flex",
                flexDirection: "column",
                gap: 4,
                minWidth: 0,
              }}
            >
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: 8,
                  minWidth: 0,
                }}
              >
                <div
                  className="truncate"
                  style={{ fontWeight: 600, fontSize: 13, flex: 1, minWidth: 0 }}
                  title={selectedCommit.subject}
                >
                  {selectedCommit.subject}
                </div>

                <div style={{ display: "inline-flex", alignItems: "center", gap: 5, flexShrink: 0 }}>
                  <button
                    type="button"
                    className="btn btn-xs"
                    onClick={() => setShowChangedFiles((v) => !v)}
                    title={
                      showChangedFiles
                        ? tr("收起变更文件列表以最大化代码差异视图", "Collapse changed files list")
                        : tr("展开变更文件列表", "Show changed files list")
                    }
                  >
                    {stackFilesAboveDiff ? (
                      showChangedFiles ? (
                        <ChevronUp size={11} />
                      ) : (
                        <ChevronDown size={11} />
                      )
                    ) : showChangedFiles ? (
                      <PanelLeftClose size={11} />
                    ) : (
                      <PanelLeftOpen size={11} />
                    )}
                    {tr("文件", "Files")} ({selectedCommit.files.length})
                  </button>

                  <button
                    type="button"
                    className="btn btn-xs"
                    onClick={() => onCopyText(selectedCommit.hash, "提交 Hash")}
                    title={tr("复制完整 Commit Hash", "Copy full commit hash")}
                  >
                    <Copy size={11} /> {selectedCommit.shortHash}
                  </button>

                  {onCloseCommitDetail && (
                    <button
                      type="button"
                      className="btn-ghost btn-xs"
                      style={{ padding: "2px 4px" }}
                      onClick={onCloseCommitDetail}
                      title={tr("关闭提交详情面板", "Close commit detail")}
                    >
                      <X size={13} />
                    </button>
                  )}
                </div>
              </div>

              {selectedCommit.body && (
                <pre
                  style={{
                    fontSize: 11.5,
                    color: "var(--text-secondary)",
                    whiteSpace: "pre-wrap",
                    wordBreak: "break-word",
                    maxHeight: 64,
                    overflowY: "auto",
                  }}
                >
                  {selectedCommit.body}
                </pre>
              )}

              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: "4px 12px",
                  flexWrap: "wrap",
                  fontSize: 11.5,
                  color: "var(--text-secondary)",
                  minWidth: 0,
                }}
              >
                <span
                  className="truncate"
                  style={{ display: "inline-flex", alignItems: "center", gap: 4, maxWidth: "100%" }}
                >
                  <User size={12} style={{ flexShrink: 0 }} />
                  <span className="truncate">
                    {selectedCommit.authorName} &lt;{selectedCommit.authorEmail}&gt;
                  </span>
                </span>
                <span style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
                  <Clock size={12} /> {selectedCommit.authorDate}
                </span>
                {selectedCommit.parents.length > 0 && (
                  <span>
                    {tr("父提交:", "Parents:")}{" "}
                    {selectedCommit.parents.map((p) => (
                      <button
                        key={p}
                        type="button"
                        className="btn-ghost btn-xs mono"
                        style={{ color: "var(--accent)" }}
                        onClick={() => onSelectCommit(p)}
                      >
                        {p.slice(0, 7)}
                      </button>
                    ))}
                  </span>
                )}
              </div>
            </div>

            {/* 下半部：提交变更文件列表 + Diff（窄面板自动上下堆叠，宽面板左右并排） */}
            <div
              style={{
                flex: 1,
                display: "flex",
                flexDirection: stackFilesAboveDiff ? "column" : "row",
                minHeight: 0,
                minWidth: 0,
                overflow: "hidden",
              }}
            >
              {showChangedFiles && (
                <div
                  style={
                    stackFilesAboveDiff
                      ? {
                          width: "100%",
                          maxHeight: 118,
                          flexShrink: 0,
                          borderBottom: "1px solid var(--border-subtle)",
                          background: "var(--bg-elevated)",
                          overflowY: "auto",
                          padding: "4px 6px",
                        }
                      : {
                          width: "clamp(165px, 26%, 240px)",
                          flexShrink: 0,
                          borderRight: "1px solid var(--border-subtle)",
                          background: "var(--bg-elevated)",
                          overflowY: "auto",
                          padding: 6,
                        }
                  }
                >
                  <div
                    style={{
                      padding: "2px 6px 5px 6px",
                      fontSize: 11.5,
                      fontWeight: 600,
                      color: "var(--text-secondary)",
                      display: "flex",
                      justifyContent: "space-between",
                      gap: 6,
                    }}
                  >
                    <span className="truncate">
                      {tr("变更文件", "Changed Files")} ({selectedCommit.files.length})
                    </span>
                    <span style={{ flexShrink: 0 }}>
                      <span style={{ color: "var(--success)" }}>+{selectedCommit.totalAdded}</span>{" "}
                      <span style={{ color: "var(--danger)" }}>-{selectedCommit.totalDeleted}</span>
                    </span>
                  </div>

                  {selectedCommit.files.map((f) => {
                    const active = selectedCommitFile === f.path;
                    return (
                      <div
                        key={f.path}
                        className={`tree-row ${active ? "selected" : ""}`}
                        onClick={() => onSelectCommitFile(selectedCommit.hash, f.path)}
                      >
                        <div style={{ display: "flex", alignItems: "center", gap: 5, minWidth: 0, flex: 1 }}>
                          <FileDiff size={12} style={{ flexShrink: 0 }} />
                          <span className="truncate" title={f.path}>
                            {f.path}
                          </span>
                        </div>
                        <span className="mono" style={{ fontSize: 11, flexShrink: 0 }}>
                          <span style={{ color: "var(--success)" }}>+{f.additions}</span>{" "}
                          <span style={{ color: "var(--danger)" }}>-{f.deletions}</span>
                        </span>
                      </div>
                    );
                  })}
                </div>
              )}

              <DiffViewer diff={commitFileDiff} loading={diffLoading} stageArea="commit" />
            </div>
          </div>
        )}
      </div>

      {/* 提交节点全图形化右键操作菜单 */}
      {contextMenu && (
        <div
          ref={menuRef}
          className="context-menu"
          style={{ left: contextMenu.x, top: contextMenu.y }}
          onClick={() => setContextMenu(null)}
          onContextMenu={(e) => e.preventDefault()}
        >
          <div
            style={{
              padding: "4px 10px",
              fontSize: 11,
              color: "var(--text-muted)",
              borderBottom: "1px solid var(--border-subtle)",
              marginBottom: 4,
            }}
          >
            {tr("提交", "Commit")} <span className="mono">{contextMenu.commit.shortHash}</span> {tr("操作", "Actions")}
          </div>

          <button
            className="context-menu-item"
            onClick={() => onCreateBranchAt(contextMenu.commit.hash)}
          >
            <span>{tr("基于此提交新建分支...", "Create Branch Here...")}</span>
            <span className="context-menu-icon"><GitBranch size={14} /></span>
          </button>

          <button
            className="context-menu-item"
            onClick={() => onCreateTagAt(contextMenu.commit.hash)}
          >
            <span>{tr("基于此提交打标签 (Tag)...", "Create Tag Here...")}</span>
            <span className="context-menu-icon"><Tag size={14} /></span>
          </button>

          <button
            className="context-menu-item"
            onClick={() => onCheckoutCommit(contextMenu.commit.hash)}
          >
            <span>{tr("检出此提交版本 (Checkout)", "Checkout This Commit")}</span>
            <span className="context-menu-icon"><Check size={14} /></span>
          </button>

          <div className="context-menu-sep" />

          <button
            className="context-menu-item"
            onClick={() => onCherryPick(contextMenu.commit.hash)}
          >
            <span>{tr("遴选此提交到当前分支 (Cherry-pick)", "Cherry-pick Commit")}</span>
            <span className="context-menu-icon"><Cherry size={14} /></span>
          </button>

          <button
            className="context-menu-item"
            onClick={() => onRevertCommit(contextMenu.commit.hash)}
          >
            <span>{tr("生成反向提交撤销此更改 (Revert)", "Revert Commit")}</span>
            <span className="context-menu-icon"><Undo2 size={14} /></span>
          </button>

          <button
            className="context-menu-item"
            onClick={() => onMergeCommit(contextMenu.commit.hash)}
          >
            <span>{tr("合并此提交到当前分支 (Merge)", "Merge into Current Branch")}</span>
            <span className="context-menu-icon"><GitMerge size={14} /></span>
          </button>

          <button
            className="context-menu-item"
            onClick={() => onRebaseOntoCommit(contextMenu.commit.hash)}
          >
            <span>{tr("将当前分支变基到此提交 (Rebase)", "Rebase Current onto Here")}</span>
            <span className="context-menu-icon"><GitPullRequestArrow size={14} /></span>
          </button>

          <div className="context-menu-sep" />

          <button
            className="context-menu-item danger"
            onClick={() => onOpenResetModal(contextMenu.commit)}
          >
            <span>{tr("重置当前分支到此提交 (Reset)...", "Reset Current Branch to Here...")}</span>
            <span className="context-menu-icon"><RotateCcw size={14} /></span>
          </button>

          <div className="context-menu-sep" />

          <button
            className="context-menu-item"
            onClick={() => onCopyText(contextMenu.commit.hash, "Commit Hash")}
          >
            <span>{tr("复制完整 Commit Hash", "Copy Full Commit Hash")}</span>
            <span className="context-menu-icon"><Copy size={14} /></span>
          </button>
          <button
            className="context-menu-item"
            onClick={() => onCopyText(contextMenu.commit.subject, "提交说明")}
          >
            <span>{tr("复制提交说明文本", "Copy Commit Message")}</span>
            <span className="context-menu-icon"><Copy size={14} /></span>
          </button>

          <div className="context-menu-sep" />

          <button
            className="context-menu-item"
            onClick={() => toggleCommitSelection(contextMenu.commit.hash)}
          >
            <span>
              {selectedSet.has(contextMenu.commit.hash)
                ? tr("移出导出清单勾选", "Remove from Export Selection")
                : tr("加入导出清单勾选", "Add to Export Selection")}
            </span>
            <span className="context-menu-icon">
              {selectedSet.has(contextMenu.commit.hash) ? <CheckSquare size={14} /> : <Square size={14} />}
            </span>
          </button>

          <button
            className="context-menu-item"
            onClick={() => openReleaseNotesWith(collectCommitsSince(contextMenu.commit.hash))}
          >
            <span>{tr("导出此提交以来的升级清单...", "Export Release Notes Since Here...")}</span>
            <span className="context-menu-icon"><FileOutput size={14} /></span>
          </button>
        </div>
      )}

      <ReleaseNotesModal
        open={showReleaseNotesModal}
        repoPath={repoPath}
        repoName={repoName}
        commits={commits}
        tags={tags}
        initialSelectedHashes={modalInitialHashes}
        onClose={() => setShowReleaseNotesModal(false)}
        onApplyGraphSelection={(hashes) => setSelectedHashes(hashes)}
        onToast={onToast}
      />
    </div>
  );
};
