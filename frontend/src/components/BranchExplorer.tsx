import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useI18n } from "../i18n";
import {
  GitBranch,
  Globe,
  Tag,
  Archive,
  ChevronRight,
  ChevronDown,
  Folder,
  Plus,
  Check,
  CircleDot,
} from "lucide-react";
import type { BranchInfo, RemoteInfo, StashInfo, TagInfo } from "../types/git";
import { buildPathTree, type TreeFolderNode } from "../utils/tree";

interface BranchExplorerProps {
  branches: BranchInfo[];
  remotes: RemoteInfo[];
  tags: TagInfo[];
  stashes: StashInfo[];
  currentBranch: string;
  currentUncommittedCount: number;
  onSwitchBranch: (branchName: string) => void;
  onOpenCheckoutModal: (branch: BranchInfo) => void;
  onCreateBranchFrom: (startPoint: string) => void;
  onMergeBranch: (sourceBranch: string) => void;
  onRebaseOnto: (ontoRef: string) => void;
  onFetchBranch: (branchName: string) => void;
  onPullTrackedBranch: (localBranch: string) => void;
  onPushTrackedBranch: (branch: BranchInfo) => void;
  onPushBranchToRemote: (
    localBranch: string,
    remote: string,
    remoteBranch: string,
    setUpstream: boolean
  ) => void;
  onPushBranchToMultipleRemotes?: (localBranch: string, remotes: string[]) => void;
  onOpenCustomPushModal: (branch: BranchInfo) => void;
  onSetUpstream: (localBranch: string, upstream: string) => void;
  onCompareWithCurrent: (targetBranch: string) => void;
  onRenameBranch: (oldName: string) => void;
  onDeleteBranch: (branch: BranchInfo) => void;
  onCreatePullRequest: (branchName: string) => void;
  onCheckoutTag: (tagName: string) => void;
  onPushTag?: (tagName: string) => void;
  onJumpToHistoryRef: (ref: string) => void;
  onOpenStashTab: () => void;
  onOpenRemotesSettings: () => void;
}

interface BranchContextState {
  rawX: number;
  rawY: number;
  x: number;
  y: number;
  branch: BranchInfo;
}

export const BranchExplorer: React.FC<BranchExplorerProps> = ({
  branches,
  remotes,
  tags,
  stashes,
  currentBranch,
  currentUncommittedCount,
  onSwitchBranch,
  onOpenCheckoutModal,
  onCreateBranchFrom,
  onMergeBranch,
  onRebaseOnto,
  onFetchBranch,
  onPullTrackedBranch,
  onPushTrackedBranch,
  onPushBranchToRemote,
  onPushBranchToMultipleRemotes,
  onOpenCustomPushModal,
  onSetUpstream,
  onCompareWithCurrent,
  onRenameBranch,
  onDeleteBranch,
  onCreatePullRequest,
  onCheckoutTag,
  onPushTag,
  onJumpToHistoryRef,
  onOpenStashTab,
  onOpenRemotesSettings,
}) => {
  const { lang, toggleLang, tr } = useI18n();
  const [openSections, setOpenSections] = useState<Record<string, boolean>>({
    local: true,
    remote: true,
    tags: false,
    stashes: false,
  });
  const [collapsedDirs, setCollapsedDirs] = useState<Record<string, boolean>>({});
  const [autoStashSwitch, setAutoStashSwitch] = useState(true);

  const [ctxMenu, setCtxMenu] = useState<BranchContextState | null>(null);
  const [activeSubmenu, setActiveSubmenu] = useState<"pushTo" | "track" | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!ctxMenu) return;
    const handleOutside = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setCtxMenu(null);
        setActiveSubmenu(null);
      }
    };
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setCtxMenu(null);
        setActiveSubmenu(null);
      }
    };
    window.addEventListener("mousedown", handleOutside);
    window.addEventListener("keydown", handleEsc);
    return () => {
      window.removeEventListener("mousedown", handleOutside);
      window.removeEventListener("keydown", handleEsc);
    };
  }, [ctxMenu]);

  const localBranches = useMemo(
    () => branches.filter((b) => !b.isRemote),
    [branches]
  );
  const remoteBranches = useMemo(
    () => branches.filter((b) => b.isRemote),
    [branches]
  );

  const localTree = useMemo(
    () => buildPathTree(localBranches, (b) => b.name),
    [localBranches]
  );
  const remoteTree = useMemo(
    () => buildPathTree(remoteBranches, (b) => b.name),
    [remoteBranches]
  );

  const toggleSection = (sec: string) =>
    setOpenSections((prev) => ({ ...prev, [sec]: !prev[sec] }));

  const toggleDir = (dirKey: string) =>
    setCollapsedDirs((prev) => ({ ...prev, [dirKey]: !prev[dirKey] }));

  const closeMenu = () => {
    setCtxMenu(null);
    setActiveSubmenu(null);
  };

  const openBranchContextMenu = (e: React.MouseEvent, branch: BranchInfo) => {
    e.preventDefault();
    e.stopPropagation();
    const menuWidth = 280;
    const menuHeight = 410;
    const rawX = e.clientX;
    const rawY = e.clientY;
    const x = Math.min(rawX, Math.max(12, window.innerWidth - menuWidth - 12));
    const y = Math.min(rawY, Math.max(12, window.innerHeight - menuHeight - 12));
    setActiveSubmenu(null);
    setCtxMenu({ rawX, rawY, x, y, branch });
  };

  useLayoutEffect(() => {
    if (!ctxMenu || !menuRef.current) return;
    const rect = menuRef.current.getBoundingClientRect();
    const margin = 12;
    const nextX = Math.max(
      margin,
      Math.min(ctxMenu.rawX, window.innerWidth - rect.width - margin)
    );
    const nextY = Math.max(
      margin,
      Math.min(ctxMenu.rawY, window.innerHeight - rect.height - margin)
    );
    if (
      Math.abs(nextX - ctxMenu.x) > 0.5 ||
      Math.abs(nextY - ctxMenu.y) > 0.5
    ) {
      setCtxMenu((prev) => (prev ? { ...prev, x: nextX, y: nextY } : null));
    }
  }, [ctxMenu]);

  const renderBranchTree = (
    nodes: TreeFolderNode<BranchInfo>[],
    depth = 0
  ): React.ReactNode => {
    return nodes.map((node) => {
      if (node.isDir) {
        const isCollapsed = Boolean(collapsedDirs[node.key]);
        return (
          <div key={node.key}>
            <div
              className="tree-row"
              style={{ paddingLeft: 8 + depth * 12, color: "var(--text-secondary)" }}
              onClick={() => toggleDir(node.key)}
            >
              <div style={{ display: "flex", alignItems: "center", gap: 5, minWidth: 0 }}>
                {isCollapsed ? <ChevronRight size={12} /> : <ChevronDown size={12} />}
                <Folder size={13} color="var(--accent)" />
                <span className="truncate">{node.name}</span>
              </div>
              <span className="badge badge-neutral">{node.leafItems.length}</span>
            </div>
            {!isCollapsed && renderBranchTree(node.children, depth + 1)}
          </div>
        );
      }

      const b = node.item!;
      const dirtyCount = b.isCurrent
        ? currentUncommittedCount
        : b.uncommittedCount || 0;

      return (
        <div
          key={node.key}
          className={`tree-row ${b.isCurrent ? "selected" : ""}`}
          style={{ paddingLeft: 10 + depth * 12 }}
          onDoubleClick={() => {
            if (!b.isCurrent) {
              onSwitchBranch(b.name + (autoStashSwitch ? "::__autostash__" : ""));
            }
          }}
          onClick={() => onJumpToHistoryRef(b.name)}
          onContextMenu={(e) => openBranchContextMenu(e, b)}
          title={`单击查看该分支历史，双击切换到 ${b.name}，右键打开完整分支菜单\n最新提交: ${b.lastHash} ${b.lastSubject}`}
        >
          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: 6,
              minWidth: 0,
              flex: 1,
            }}
          >
            {b.isCurrent ? (
              <CircleDot size={12} color="var(--accent)" style={{ flexShrink: 0 }} />
            ) : b.isRemote ? (
              <Globe size={12} color="var(--text-muted)" style={{ flexShrink: 0 }} />
            ) : (
              <GitBranch size={12} color="var(--text-secondary)" style={{ flexShrink: 0 }} />
            )}
            <span
              className="truncate"
              style={{
                fontWeight: b.isCurrent ? 700 : 400,
                color: b.isCurrent ? "var(--text-primary)" : undefined,
              }}
            >
              {node.name}
            </span>
            {b.ahead > 0 && <span className="badge badge-success">↑{b.ahead}</span>}
            {b.behind > 0 && <span className="badge badge-warning">↓{b.behind}</span>}
          </div>

          {/* 未提交项角标（完全还原参考图 34! 深色胶囊角标） */}
          <div
            style={{ display: "flex", alignItems: "center", gap: 4, flexShrink: 0 }}
            onClick={(e) => e.stopPropagation()}
          >
            {dirtyCount > 0 && (
              <span
                className="branch-dirty-badge"
                title={`该分支有 ${dirtyCount} 项未提交的变更`}
              >
                {dirtyCount}!
              </span>
            )}
          </div>
        </div>
      );
    });
  };

  // 右键菜单渲染计算
  const renderContextMenu = () => {
    if (!ctxMenu) return null;
    const b = ctxMenu.branch;
    const isCurrent = b.isCurrent;
    const isRemote = b.isRemote;
    const hasUpstream = !isRemote && Boolean(b.upstream);
    const flipSubmenuLeft = ctxMenu.x + 260 + 230 > window.innerWidth;

    // 远程分支排序：同名远程分支优先排最前
    const sortedRemoteBranches = [...remoteBranches].sort((a, c) => {
      const aMatch = a.name.endsWith("/" + b.name) ? 0 : 1;
      const cMatch = c.name.endsWith("/" + b.name) ? 0 : 1;
      if (aMatch !== cMatch) return aMatch - cMatch;
      return a.name.localeCompare(c.name);
    });

    return (
      <div
        ref={menuRef}
        className="context-menu"
        style={{ left: ctxMenu.x, top: ctxMenu.y }}
        onContextMenu={(e) => e.preventDefault()}
      >
        {/* 1. 检出 <branch>... */}
        <button
          className="context-menu-item"
          disabled={isCurrent}
          onMouseEnter={() => setActiveSubmenu(null)}
          onClick={() => {
            closeMenu();
            onOpenCheckoutModal(b);
          }}
        >
          <span>{tr(`检出 ${b.name}...`, `Checkout ${b.name}...`)}</span>
        </button>

        {/* 2. 合并 <branch> 至当前分支 */}
        <button
          className="context-menu-item"
          disabled={isCurrent || !currentBranch}
          onMouseEnter={() => setActiveSubmenu(null)}
          onClick={() => {
            closeMenu();
            onMergeBranch(b.name);
          }}
        >
          <span>{tr(`合并 ${b.name} 至当前分支`, `Merge ${b.name} into current`)}</span>
        </button>

        {/* 3. 将当前变更变基到 <branch> */}
        <button
          className="context-menu-item"
          disabled={isCurrent || !currentBranch}
          onMouseEnter={() => setActiveSubmenu(null)}
          onClick={() => {
            closeMenu();
            onRebaseOnto(b.name);
          }}
        >
          <span>{tr(`将当前变更变基到 ${b.name}`, `Rebase current onto ${b.name}`)}</span>
        </button>

        <div className="context-menu-sep" />

        {/* 4. 获取<branch> */}
        <button
          className="context-menu-item"
          disabled={remotes.length === 0}
          onMouseEnter={() => setActiveSubmenu(null)}
          onClick={() => {
            closeMenu();
            onFetchBranch(b.name);
          }}
        >
          <span>{tr(`获取 ${b.name}`, `Fetch ${b.name}`)}</span>
        </button>

        <div className="context-menu-sep" />

        {/* 5. 拉取远程分支（未跟踪时支持自动匹配默认远程同名分支并绑定） */}
        <button
          className="context-menu-item"
          disabled={isRemote || (!hasUpstream && remotes.length === 0)}
          onMouseEnter={() => setActiveSubmenu(null)}
          onClick={() => {
            closeMenu();
            onPullTrackedBranch(b.name);
          }}
        >
          <span>
            {hasUpstream
              ? tr(`拉取 ${b.upstream} (已跟踪)`, `Pull ${b.upstream} (tracked)`)
              : remotes.length > 0
              ? tr(
                  `拉取 ${remotes[0].name}/${b.name} (自动绑定跟踪)`,
                  `Pull ${remotes[0].name}/${b.name} (auto-track)`
                )
              : tr("拉取 (未配置远程源)", "Pull (no remote)")}
          </span>
        </button>

        {/* 6a. 当绑定了多个同步推送远程源时，支持一键同时推送到全部绑定平台 */}
        {!isRemote && remotes.filter((r) => r.syncPush !== false).length > 1 && onPushBranchToMultipleRemotes && (
          <button
            className="context-menu-item"
            onMouseEnter={() => setActiveSubmenu(null)}
            onClick={() => {
              const targets = remotes
                .filter((r) => r.syncPush !== false)
                .map((r) => r.name);
              closeMenu();
              onPushBranchToMultipleRemotes(b.name, targets);
            }}
          >
            <span>
              {tr(
                `同时推送到 ${remotes.filter((r) => r.syncPush !== false).length} 个绑定平台 (${remotes
                  .filter((r) => r.syncPush !== false)
                  .map((r) => r.name)
                  .join("、")})`,
                `Push to ${remotes.filter((r) => r.syncPush !== false).length} Bound Remotes`
              )}
            </span>
          </button>
        )}

        {/* 6. 推送到远程分支（未跟踪时一键推送并自动绑定上游） */}
        <button
          className="context-menu-item"
          disabled={isRemote || (!hasUpstream && remotes.length === 0)}
          onMouseEnter={() => setActiveSubmenu(null)}
          onClick={() => {
            closeMenu();
            if (hasUpstream) {
              onPushTrackedBranch(b);
            } else if (remotes.length > 0) {
              const defRem =
                remotes.find((r) => r.name === "origin")?.name || remotes[0].name;
              onPushBranchToRemote(b.name, defRem, b.name, true);
            }
          }}
        >
          <span>
            {hasUpstream
              ? tr(`推送到 ${b.upstream} (已跟踪)`, `Push to ${b.upstream} (tracked)`)
              : remotes.length > 0
              ? tr(
                  `推送到 ${(remotes.find((r) => r.name === "origin")?.name || remotes[0].name)}/${b.name} (自动跟踪)`,
                  `Push to ${(remotes.find((r) => r.name === "origin")?.name || remotes[0].name)}/${b.name} (set upstream)`
                )
              : tr("推送到 (未配置远程源)", "Push to (no remote)")}
          </span>
        </button>

        {/* 7. 推送到 > (二级飞出菜单) */}
        <div
          className="context-submenu-holder"
          onMouseEnter={() => !isRemote && setActiveSubmenu("pushTo")}
        >
          <button
            className="context-menu-item"
            disabled={isRemote}
            onClick={() => !isRemote && setActiveSubmenu("pushTo")}
          >
            <span>{tr("推送到", "Push to")}</span>
            <ChevronRight size={14} />
          </button>

          {activeSubmenu === "pushTo" && !isRemote && (
            <div
              className={`context-submenu ${flipSubmenuLeft ? "flip-left" : ""}`}
            >
              {remotes.length === 0 ? (
                <button
                  className="context-menu-item"
                  onClick={() => {
                    closeMenu();
                    onOpenRemotesSettings();
                  }}
                >
                  <span>{tr("暂无远程源，点击配置远程源...", "No remotes, click to configure...")}</span>
                </button>
              ) : (
                <>
                  {remotes.map((r) => (
                    <button
                      key={r.name}
                      className="context-menu-item"
                      onClick={() => {
                        closeMenu();
                        onPushBranchToRemote(
                          b.name,
                          r.name,
                          b.name,
                          !b.upstream
                        );
                      }}
                    >
                      <span>
                        {r.name}/{b.name}
                      </span>
                      {b.upstream === `${r.name}/${b.name}` && (
                        <span className="badge badge-accent">{tr("已跟踪", "Tracked")}</span>
                      )}
                    </button>
                  ))}
                  <div className="context-menu-sep" />
                  <button
                    className="context-menu-item"
                    onClick={() => {
                      closeMenu();
                      onOpenCustomPushModal(b);
                    }}
                  >
                    <span>{tr("推送到指定远程分支...", "Push to custom remote branch...")}</span>
                  </button>
                </>
              )}
            </div>
          )}
        </div>

        {/* 8. 跟踪远程分支 > (二级飞出菜单) */}
        <div
          className="context-submenu-holder"
          onMouseEnter={() => !isRemote && setActiveSubmenu("track")}
        >
          <button
            className="context-menu-item"
            disabled={isRemote}
            onClick={() => !isRemote && setActiveSubmenu("track")}
          >
            <span>{tr("跟踪远程分支", "Track remote branch")}</span>
            <ChevronRight size={14} />
          </button>

          {activeSubmenu === "track" && !isRemote && (
            <div
              className={`context-submenu ${flipSubmenuLeft ? "flip-left" : ""}`}
            >
              {sortedRemoteBranches.length === 0 ? (
                <div
                  style={{
                    padding: "6px 10px",
                    fontSize: 12,
                    color: "var(--text-muted)",
                  }}
                >
                  {tr("暂无远程分支（请先抓取或推送）", "No remote branches (fetch or push first)")}
                </div>
              ) : (
                sortedRemoteBranches.map((rb) => {
                  const isTracked = b.upstream === rb.name;
                  return (
                    <button
                      key={rb.fullName}
                      className="context-menu-item"
                      onClick={() => {
                        closeMenu();
                        onSetUpstream(b.name, rb.name);
                      }}
                    >
                      <span className="truncate">{rb.name}</span>
                      {isTracked && <Check size={13} color="var(--success)" />}
                    </button>
                  );
                })
              )}
              {b.upstream && (
                <>
                  <div className="context-menu-sep" />
                  <button
                    className="context-menu-item danger"
                    onClick={() => {
                      closeMenu();
                      onSetUpstream(b.name, "");
                    }}
                  >
                    <span>{tr(`取消跟踪 (${b.upstream})`, `Unset upstream (${b.upstream})`)}</span>
                  </button>
                </>
              )}
            </div>
          )}
        </div>

        <div className="context-menu-sep" />

        {/* 9. 与当前对比 */}
        <button
          className="context-menu-item"
          disabled={isCurrent}
          onMouseEnter={() => setActiveSubmenu(null)}
          onClick={() => {
            closeMenu();
            onCompareWithCurrent(b.name);
          }}
        >
          <span>{tr("与当前对比", "Compare with current")}</span>
        </button>

        <div className="context-menu-sep" />

        {/* 10. 重命名 <branch>... */}
        <button
          className="context-menu-item"
          disabled={isRemote}
          onMouseEnter={() => setActiveSubmenu(null)}
          onClick={() => {
            closeMenu();
            onRenameBranch(b.name);
          }}
        >
          <span>{tr(`重命名 ${b.name}...`, `Rename ${b.name}...`)}</span>
        </button>

        {/* 11. 删除 <branch> */}
        <button
          className="context-menu-item"
          onMouseEnter={() => setActiveSubmenu(null)}
          onClick={() => {
            closeMenu();
            onDeleteBranch(b);
          }}
        >
          <span>{tr(`删除 ${b.name}`, `Delete ${b.name}`)}</span>
        </button>

        <div className="context-menu-sep" />

        {/* 12. 创建拉取请求... */}
        <button
          className="context-menu-item"
          disabled={remotes.length === 0}
          onMouseEnter={() => setActiveSubmenu(null)}
          onClick={() => {
            closeMenu();
            onCreatePullRequest(b.name);
          }}
        >
          <span>{tr("创建拉取请求...", "Create Pull Request...")}</span>
        </button>
      </div>
    );
  };

  return (
    <aside className="branch-sidebar">
      <div
        style={{
          padding: "8px 10px",
          borderBottom: "1px solid var(--border-subtle)",
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          fontSize: 11.5,
        }}
      >
        <label
          style={{
            display: "inline-flex",
            alignItems: "center",
            gap: 5,
            cursor: "pointer",
            color: "var(--text-secondary)",
          }}
          title="双击切换分支时若工作区有未提交修改，自动先储藏并在新分支恢复"
        >
          <input
            type="checkbox"
            checked={autoStashSwitch}
            onChange={(e) => setAutoStashSwitch(e.target.checked)}
          />
          {tr("切分支自动携带修改", "Auto-stash on switch")}
        </label>
        <button
          className="btn-ghost btn-xs"
          onClick={() => onCreateBranchFrom("HEAD")}
          title="新建本地分支"
        >
          <Plus size={12} />
        </button>
      </div>

      <div style={{ flex: 1, overflowY: "auto", padding: "6px 6px 14px 6px" }}>
        {/* 本地分支树 */}
        <div>
          <div
            className="tree-row"
            onClick={() => toggleSection("local")}
            style={{ fontWeight: 600, color: "var(--text-secondary)" }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: 5 }}>
              {openSections.local ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
              <GitBranch size={13} color="var(--accent)" />
              <span>{tr("本地分支", "Local Branches")}</span>
            </div>
            <span className="badge badge-neutral">{localBranches.length}</span>
          </div>
          {openSections.local && (
            <div style={{ marginTop: 2 }}>{renderBranchTree(localTree)}</div>
          )}
        </div>

        {/* 远程分支树 */}
        <div style={{ marginTop: 8 }}>
          <div
            className="tree-row"
            onClick={() => toggleSection("remote")}
            style={{ fontWeight: 600, color: "var(--text-secondary)" }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: 5 }}>
              {openSections.remote ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
              <Globe size={13} color="var(--purple)" />
              <span>{tr(`远程 (${remotes.length} 源)`, `Remotes (${remotes.length})`)}</span>
            </div>
            <div style={{ display: "flex", alignItems: "center", gap: 4 }}>
              <button
                className="btn-ghost btn-xs"
                onClick={(e) => {
                  e.stopPropagation();
                  onOpenRemotesSettings();
                }}
                title="绑定多个远程仓库源实现多平台同时推送，并配置各平台账号令牌 (git remote)"
              >
                {remotes.filter((r) => r.syncPush !== false).length > 1
                  ? tr(
                      `同步 ${remotes.filter((r) => r.syncPush !== false).length} 源`,
                      `Sync ${remotes.filter((r) => r.syncPush !== false).length}`
                    )
                  : tr("多源绑定", "Bind")}
              </button>
              <span className="badge badge-neutral">{remoteBranches.length}</span>
            </div>
          </div>
          {openSections.remote && (
            <div style={{ marginTop: 2 }}>{renderBranchTree(remoteTree)}</div>
          )}
        </div>

        {/* 标签列表 */}
        <div style={{ marginTop: 8 }}>
          <div
            className="tree-row"
            onClick={() => toggleSection("tags")}
            style={{ fontWeight: 600, color: "var(--text-secondary)" }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: 5 }}>
              {openSections.tags ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
              <Tag size={13} color="var(--warning)" />
              <span>{tr("标签 (Tags)", "Tags")}</span>
            </div>
            <span className="badge badge-neutral">{tags.length}</span>
          </div>
          {openSections.tags && (
            <div style={{ marginTop: 2 }}>
              {tags.length === 0 ? (
                <div style={{ padding: "4px 20px", fontSize: 11.5, color: "var(--text-muted)" }}>
                  {tr("暂无标签", "No tags")}
                </div>
              ) : (
                tags.map((t) => (
                  <div
                    key={t.name}
                    className="tree-row"
                    style={{ paddingLeft: 18 }}
                    onClick={() => onJumpToHistoryRef(t.name)}
                  >
                    <div style={{ display: "flex", alignItems: "center", gap: 5, minWidth: 0 }}>
                      <Tag size={11} color="var(--warning)" />
                      <span className="truncate">{t.name}</span>
                    </div>
                    <div className="row-actions" onClick={(e) => e.stopPropagation()}>
                      {onPushTag && remotes.length > 0 && (
                        <button
                          className="btn-ghost btn-xs"
                          onClick={() => onPushTag(t.name)}
                          title={tr(`推送标签 ${t.name} 到远程仓库`, `Push tag ${t.name} to remote`)}
                        >
                          {tr("推送", "Push")}
                        </button>
                      )}
                      <button
                        className="btn-ghost btn-xs"
                        onClick={() => onCheckoutTag(t.name)}
                        title={tr("检出此标签版本", "Checkout this tag")}
                      >
                        {tr("检出", "Checkout")}
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
          )}
        </div>

        {/* 储藏列表 */}
        <div style={{ marginTop: 8 }}>
          <div
            className="tree-row"
            onClick={() => toggleSection("stashes")}
            style={{ fontWeight: 600, color: "var(--text-secondary)" }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: 5 }}>
              {openSections.stashes ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
              <Archive size={13} color="var(--success)" />
              <span>{tr("储藏 (Stashes)", "Stashes")}</span>
            </div>
            <span className="badge badge-neutral">{stashes.length}</span>
          </div>
          {openSections.stashes && (
            <div style={{ marginTop: 2 }}>
              {stashes.length === 0 ? (
                <div style={{ padding: "4px 20px", fontSize: 11.5, color: "var(--text-muted)" }}>
                  {tr("暂无储藏记录", "No stashes")}
                </div>
              ) : (
                stashes.map((st) => (
                  <div
                    key={st.ref}
                    className="tree-row"
                    style={{ paddingLeft: 18 }}
                    onClick={onOpenStashTab}
                    title={`${st.ref}: ${st.message}`}
                  >
                    <span className="truncate" style={{ fontSize: 12 }}>
                      {st.ref}: {st.message}
                    </span>
                  </div>
                ))
              )}
            </div>
          )}
        </div>
      </div>

      {renderContextMenu()}
    </aside>
  );
};
