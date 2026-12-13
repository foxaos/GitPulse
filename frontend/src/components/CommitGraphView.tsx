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
  const { lang, toggleLang, tr } = useI18n();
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
    <div style={{ flex: 1, display: "flex", flexDirection: "column", minHeight: 0 }}>
      {/* 顶部筛选工具条 */}
      <form
        onSubmit={triggerSearch}
        style={{
          display: "flex",
          alignItems: "center",
          gap: 8,
          padding: "7px 12px",
          background: "var(--bg-panel)",
          borderBottom: "1px solid var(--border-subtle)",
          flexWrap: "wrap",
        }}
      >
        <select
          value={filterOptions.allRefs ? "--all" : filterOptions.ref || "HEAD"}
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

        <div style={{ position: "relative", display: "flex", alignItems: "center", flex: 1, minWidth: 180 }}>
          <Search
            size={13}
            style={{ position: "absolute", left: 8, color: "var(--text-muted)" }}
          />
          <input
            type="text"
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            placeholder={tr("搜索提交说明关键字 (回车过滤)...", "Search commit message (Enter to filter)...")}
            style={{ width: "100%", paddingLeft: 27 }}
          />
        </div>

        <input
          type="text"
          value={authorInput}
          onChange={(e) => setAuthorInput(e.target.value)}
          placeholder={tr("按作者筛选...", "Filter by author...")}
          style={{ width: 140 }}
        />

        {filterOptions.filePath && (
          <span className="badge badge-accent">
            {tr("路径", "Path")}: {filterOptions.filePath}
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

        <button type="submit" className="btn">
          {tr("筛选", "Filter")}
        </button>
        {(searchInput || authorInput || filterOptions.filePath) && (
          <button
            type="button"
            className="btn-ghost"
            onClick={() => {
              setSearchInput("");
              setAuthorInput("");
              onUpdateFilter({ search: "", author: "", filePath: "", skip: 0 });
            }}
          >
            {tr("重置", "Reset")}
          </button>
        )}

        <div style={{ marginLeft: "auto", display: "flex", alignItems: "center", gap: 6 }}>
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
            {batchSelectMode ? tr("退出勾选", "Done Selecting") : tr("批量勾选", "Multi-Select")}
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
              ? tr(`导出升级清单 (${selectedHashes.length})`, `Export Notes (${selectedHashes.length})`)
              : tr("导出升级清单", "Export Release Notes")}
          </button>
        </div>
      </form>

      {/* 上下或左右分栏：左侧提交拓扑树，右侧选中提交详情 + Diff */}
      <div style={{ flex: 1, display: "flex", minHeight: 0 }}>
        {/* 左侧拓扑图谱列表 */}
        <div
          style={{
            width: selectedCommit ? "50%" : "100%",
            borderRight: selectedCommit ? "1px solid var(--border-subtle)" : "none",
            display: "flex",
            flexDirection: "column",
            minHeight: 0,
            minWidth: 420,
          }}
        >
          <div style={{ flex: 1, overflowY: "auto" }}>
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
                  const svgWidth = Math.min(Math.max(lanesCnt * LANE_WIDTH + 14, 38), 220);
                  const cx = c.lane * LANE_WIDTH + 14;
                  const cy = ROW_HEIGHT / 2;
                  const nodeColor = GRAPH_COLORS[c.colorIndex % GRAPH_COLORS.length];
                  const incoming = incomingLanesByRow[rowIdx] || [];

                  return (
                    <div
                      key={c.hash}
                      className={`graph-row ${isSelected ? "selected" : ""}`}
                      style={
                        isMultiSelected
                          ? { background: "rgba(59, 130, 246, 0.14)" }
                          : undefined
                      }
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
                          gap: 6,
                          minWidth: 0,
                        }}
                      >
                        {c.refs.map((ref, rIdx) => {
                          let cls = "badge-accent";
                          if (ref.type === "remote") cls = "badge-purple";
                          if (ref.type === "tag") cls = "badge-warning";
                          if (ref.isCurrent) cls = "badge-success";
                          return (
                            <span key={rIdx} className={`badge ${cls}`} style={{ flexShrink: 0 }}>
                              {ref.isCurrent && <Check size={10} />}
                              {ref.type === "tag" && <Tag size={10} />}
                              {ref.shortName}
                            </span>
                          );
                        })}
                        <span
                          className="truncate"
                          style={{
                            fontWeight: c.refs.some((r) => r.isCurrent) ? 600 : 400,
                          }}
                          title={c.subject}
                        >
                          {c.subject}
                        </span>
                      </div>

                      {/* 作者、短 Hash 与快捷操作触发器 */}
                      <div
                        style={{
                          display: "flex",
                          alignItems: "center",
                          gap: 10,
                          flexShrink: 0,
                          color: "var(--text-secondary)",
                          fontSize: 11.5,
                        }}
                      >
                        <span className="truncate" style={{ maxWidth: 95 }}>
                          {c.authorName}
                        </span>
                        <span style={{ width: 78, textAlign: "right", color: "var(--text-muted)" }}>
                          {c.relativeDate}
                        </span>
                        <span className="mono" style={{ color: "var(--accent)", width: 56 }}>
                          {c.shortHash}
                        </span>
                        <button
                          className="btn-ghost"
                          style={{ padding: "2px 4px" }}
                          onClick={(e) => openMenuAt(e, c)}
                          title="对此提交执行 Git 操作 (右键亦可打开)"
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

        {/* 右侧：选中提交的完整元信息、变更文件列表及单文件 Diff */}
        {selectedCommit && (
          <div style={{ flex: 1, display: "flex", flexDirection: "column", minWidth: 0, minHeight: 0 }}>
            {/* 提交元信息卡片 */}
            <div
              style={{
                padding: "10px 14px",
                background: "var(--bg-panel)",
                borderBottom: "1px solid var(--border-subtle)",
                display: "flex",
                flexDirection: "column",
                gap: 6,
              }}
            >
              <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 8 }}>
                <div style={{ fontWeight: 600, fontSize: 13.5 }}>{selectedCommit.subject}</div>
                <button
                  className="btn btn-xs"
                  onClick={() => onCopyText(selectedCommit.hash, "提交 Hash")}
                >
                  <Copy size={11} /> {selectedCommit.shortHash}
                </button>
              </div>

              {selectedCommit.body && (
                <pre
                  style={{
                    fontSize: 12,
                    color: "var(--text-secondary)",
                    whiteSpace: "pre-wrap",
                    maxHeight: 80,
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
                  gap: 14,
                  flexWrap: "wrap",
                  fontSize: 11.5,
                  color: "var(--text-secondary)",
                }}
              >
                <span style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
                  <User size={12} /> {selectedCommit.authorName} &lt;{selectedCommit.authorEmail}&gt;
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

            {/* 下半部：提交变更文件列表 + Diff */}
            <div style={{ flex: 1, display: "flex", minHeight: 0 }}>
              <div
                style={{
                  width: 245,
                  flexShrink: 0,
                  borderRight: "1px solid var(--border-subtle)",
                  background: "var(--bg-elevated)",
                  overflowY: "auto",
                  padding: 6,
                }}
              >
                <div
                  style={{
                    padding: "4px 6px 6px 6px",
                    fontSize: 11.5,
                    fontWeight: 600,
                    color: "var(--text-secondary)",
                    display: "flex",
                    justifyContent: "space-between",
                  }}
                >
                  <span>{tr("变更文件", "Changed Files")} ({selectedCommit.files.length})</span>
                  <span>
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
                      <div style={{ display: "flex", alignItems: "center", gap: 5, minWidth: 0 }}>
                        <FileDiff size={12} />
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
