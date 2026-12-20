import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  GitBranch,
  RefreshCw,
  ArrowDownToLine,
  ArrowUpFromLine,
  Archive,
  Plus,
  Command,
  Sun,
  Moon,
  X,
  GitCommitHorizontal,
  Network,
  FolderTree,
  Tags,
  Wrench,
  PanelLeftClose,
  PanelLeftOpen,
  FilePlus2,
  ChevronDown,
  Globe,
  RotateCcw,
  Check,
  Languages,
  FolderGit2,
  KeyRound,
} from "lucide-react";
import type { BranchInfo, MainTabKey, RemoteInfo, RepoInfo, RepoStatus } from "../types/git";
import { useI18n } from "../i18n";

interface TopToolbarProps {
  reposCount?: number;
  showRepoSidebar?: boolean;
  onToggleRepoSidebar?: () => void;
  openRepos: RepoInfo[];
  activeRepo: RepoInfo | null;
  status: RepoStatus | null;
  branches: BranchInfo[];
  remotes: RemoteInfo[];
  activeTab: MainTabKey;
  pullRebase: boolean;
  showBranchPanel: boolean;
  theme: "dark" | "light";
  busy: boolean;
  onSelectOpenTab: (repo: RepoInfo) => void;
  onCloseOpenTab: (repoId: string) => void;
  onSwitchTab: (tab: MainTabKey) => void;
  onToggleBranchPanel: () => void;
  onQuickSwitchBranch: (branchName: string) => void;
  onOpenNewBranch: () => void;
  onFetch: () => void;
  onPull: () => void;
  onTogglePullRebase: () => void;
  onOpenStageModal: () => void;
  onStageAll: () => void;
  onStageTracked: () => void;
  onUnstageAll: () => void;
  onPush: () => void;
  pushTags: boolean;
  tagsCount: number;
  onTogglePushTags: () => void;
  onPushAllTags: () => void;
  onForcePush: () => void;
  onToggleRemoteSyncPush?: (remoteName: string, enabled: boolean) => void;
  onOpenRemoteConfig: () => void;
  platformAccountsCount?: number;
  onOpenAccountManager?: () => void;
  onOpenStashModal: () => void;
  autoRefresh?: boolean;
  onToggleAutoRefresh?: () => void;
  onRefresh: () => void;
  onOpenCommandPalette: () => void;
  onToggleTheme: () => void;
}

export const TopToolbar: React.FC<TopToolbarProps> = ({
  reposCount = 0,
  showRepoSidebar = true,
  onToggleRepoSidebar,
  openRepos,
  activeRepo,
  status,
  branches,
  remotes,
  activeTab,
  pullRebase,
  showBranchPanel,
  theme,
  busy,
  onSelectOpenTab,
  onCloseOpenTab,
  onSwitchTab,
  onToggleBranchPanel,
  onQuickSwitchBranch,
  onOpenNewBranch,
  onFetch,
  onPull,
  onTogglePullRebase,
  onOpenStageModal,
  onStageAll,
  onStageTracked,
  onUnstageAll,
  onPush,
  pushTags,
  tagsCount,
  onTogglePushTags,
  onPushAllTags,
  onForcePush,
  onToggleRemoteSyncPush,
  onOpenRemoteConfig,
  platformAccountsCount = 0,
  onOpenAccountManager,
  onOpenStashModal,
  autoRefresh = true,
  onToggleAutoRefresh,
  onRefresh,
  onOpenCommandPalette,
  onToggleTheme,
}) => {
  const { lang, toggleLang, tr } = useI18n();
  const [stageMenuOpen, setStageMenuOpen] = useState(false);
  const [stageAlignRight, setStageAlignRight] = useState(false);
  const stageMenuRef = useRef<HTMLDivElement | null>(null);
  const [pushMenuOpen, setPushMenuOpen] = useState(false);
  const [pushAlignRight, setPushAlignRight] = useState(false);
  const pushMenuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!stageMenuOpen && !pushMenuOpen) return;
    const onDocClick = (e: MouseEvent) => {
      if (stageMenuRef.current && !stageMenuRef.current.contains(e.target as Node)) {
        setStageMenuOpen(false);
      }
      if (pushMenuRef.current && !pushMenuRef.current.contains(e.target as Node)) {
        setPushMenuOpen(false);
      }
    };
    window.addEventListener("mousedown", onDocClick);
    return () => window.removeEventListener("mousedown", onDocClick);
  }, [stageMenuOpen, pushMenuOpen]);

  // 动态检测下拉菜单是否靠近窗口右边缘，自动向左对齐，防止小屏下菜单右侧被截断
  useLayoutEffect(() => {
    if (stageMenuOpen && stageMenuRef.current) {
      const rect = stageMenuRef.current.getBoundingClientRect();
      setStageAlignRight(rect.left + 280 > window.innerWidth - 12);
    }
  }, [stageMenuOpen]);

  useLayoutEffect(() => {
    if (pushMenuOpen && pushMenuRef.current) {
      const rect = pushMenuRef.current.getBoundingClientRect();
      setPushAlignRight(rect.left + 300 > window.innerWidth - 12);
    }
  }, [pushMenuOpen]);

  const localBranches = branches.filter((b) => !b.isRemote);
  const boundRemotes = remotes.filter((r) => r.syncPush !== false);
  const boundNamesText = boundRemotes.map((r) => r.name).join(", ");
  const stagedCount = status ? status.staged.length : 0;
  const unstagedCount = status ? status.unstaged.length + status.untracked.length : 0;
  const totalChanges = status
    ? status.staged.length +
      status.unstaged.length +
      status.untracked.length +
      status.conflicted.length
    : 0;

  return (
    <header className="top-header">
      {/* 已打开的多仓库快速标签页 */}
      {openRepos.length > 0 && (
        <div className="open-repo-tabs">
          {openRepos.map((r) => {
            const isActive = activeRepo?.id === r.id;
            return (
              <div
                key={r.id}
                className={`repo-tab ${isActive ? "active" : ""}`}
                onClick={() => onSelectOpenTab(r)}
              >
                <span className="truncate">{r.name}</span>
                {r.changedCount > 0 && (
                  <span className="badge badge-purple">±{r.changedCount}</span>
                )}
                <button
                  className="btn-ghost"
                  style={{ padding: 1, borderRadius: 4 }}
                  onClick={(e) => {
                    e.stopPropagation();
                    onCloseOpenTab(r.id);
                  }}
                  title={tr("关闭此标签页", "Close tab")}
                >
                  <X size={12} />
                </button>
              </div>
            );
          })}
        </div>
      )}

      {/* 第一行：左侧侧边栏开关、分支切换与新分支，右侧中英文切换、刷新、明亮/暗黑主题切换 */}
      <div className="toolbar-row-top">
        <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap", minWidth: 0 }}>
          {onToggleRepoSidebar && !showRepoSidebar && (
            <button
              className="btn"
              onClick={onToggleRepoSidebar}
              title={tr(
                "展开多仓库工作台侧边栏 (Ctrl/Cmd + B)",
                "Expand repository sidebar (Ctrl/Cmd + B)"
              )}
            >
              <FolderGit2 size={14} color="var(--accent)" />
              <span>{tr("仓库栏", "Repos")}</span>
              {reposCount > 0 && <span className="badge badge-neutral">{reposCount}</span>}
            </button>
          )}

          <button
            className="btn"
            onClick={onToggleBranchPanel}
            title={
              showBranchPanel
                ? tr("收起分支/引用树侧栏", "Collapse branch sidebar")
                : tr("展开分支/引用树侧栏", "Expand branch sidebar")
            }
          >
            {showBranchPanel ? <PanelLeftClose size={14} /> : <PanelLeftOpen size={14} />}
          </button>

          {activeRepo && status && (
            <div style={{ display: "inline-flex", alignItems: "center", gap: 6, minWidth: 0 }}>
              <GitBranch size={14} color="var(--accent)" style={{ flexShrink: 0 }} />
              <select
                value={status.detached ? "" : status.currentBranch}
                onChange={(e) => {
                  if (e.target.value) onQuickSwitchBranch(e.target.value);
                }}
                disabled={busy}
                style={{ fontWeight: 600, minWidth: 105, maxWidth: 210 }}
                title={tr("快速切换本地分支", "Quick switch local branch")}
              >
                {status.detached && (
                  <option value="">
                    {status.currentBranch} ({tr("游离状态", "Detached")})
                  </option>
                )}
                {localBranches.map((b) => (
                  <option key={b.fullName} value={b.name}>
                    {b.name}
                  </option>
                ))}
              </select>
              <button
                className="btn"
                onClick={onOpenNewBranch}
                disabled={busy}
                title={tr("基于当前 HEAD 新建分支", "Create branch from HEAD")}
              >
                <Plus size={13} /> {tr("新分支", "New Branch")}
              </button>
            </div>
          )}
        </div>

        {/* 右侧靠右对齐：中英切换、刷新、明亮/暗黑主题切换 */}
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: 5,
            marginLeft: "auto",
            flexShrink: 0,
          }}
        >
          <button
            className="btn"
            onClick={toggleLang}
            title={tr(
              "切换界面语言为英文 (Switch to English)",
              "切换界面语言为中文 (Switch to Chinese)"
            )}
            style={{ padding: "0 9px", fontWeight: 600 }}
          >
            <Languages size={14} color="var(--accent)" />
            <span>{lang === "zh" ? "中文 / EN" : "EN / 中文"}</span>
          </button>

          {onToggleAutoRefresh && (
            <button
              className={`btn auto-refresh-toggle ${autoRefresh ? "is-on" : ""}`}
              onClick={onToggleAutoRefresh}
              title={
                autoRefresh
                  ? tr(
                      "每 5 秒自动刷新已开启（点击暂停）",
                      "Auto-refresh every 5s is ON (click to pause)"
                    )
                  : tr(
                      "每 5 秒自动刷新已暂停（点击开启）",
                      "Auto-refresh every 5s is PAUSED (click to enable)"
                    )
              }
              style={{ padding: "0 8px", fontSize: 11.5 }}
            >
              <span className={`auto-refresh-dot ${autoRefresh ? "is-on" : ""}`} />
              <span>{tr("自动 5s", "Auto 5s")}</span>
            </button>
          )}

          {activeRepo && (
            <button
              className="btn-ghost"
              onClick={onRefresh}
              disabled={busy}
              title={tr("立即刷新当前仓库视图", "Refresh repository status now")}
            >
              <RefreshCw size={14} className={busy ? "spin" : ""} />
            </button>
          )}

          <button
            className="btn-ghost"
            onClick={onToggleTheme}
            title={
              theme === "dark"
                ? tr("切换为明亮主题", "Switch to Light Theme")
                : tr("切换为暗黑主题", "Switch to Dark Theme")
            }
          >
            {theme === "dark" ? <Sun size={15} /> : <Moon size={15} />}
          </button>
        </div>
      </div>

      {/* 第二行：命令面板 + 紧随其后的「抓取 → 拉取 → 暂存(等高组合按钮) → 推送 → 储藏 → 远程源」 */}
      <div className="toolbar-row-actions">
        <button
          className="btn"
          onClick={onOpenCommandPalette}
          title={tr(
            "打开全局命令面板与自定义 Git 命令直通车 (Ctrl/Cmd + K)",
            "Open Global Command Palette & Custom Git Runner (Ctrl/Cmd + K)"
          )}
        >
          <Command size={13} color="var(--accent)" />
          <span>{tr("命令面板", "Commands")}</span>
          <span className="badge badge-neutral mono hide-on-compact">⌘K</span>
        </button>

        {activeRepo && status && (
          <>
            <div
              style={{
                width: 1,
                height: 18,
                background: "var(--border-subtle)",
                margin: "0 1px",
              }}
            />

            <button
              className="btn"
              onClick={onFetch}
              disabled={busy}
              title={tr(
                "抓取所有远程分支与标签并清理过期引用 (git fetch --all --prune --tags)",
                "Fetch all remotes and prune stale refs (git fetch --all --prune --tags)"
              )}
            >
              <RefreshCw size={13} className={busy ? "spin" : ""} />
              {lang === "zh" ? (
                <span>
                  抓取<span className="hide-on-compact"> Fetch</span>
                </span>
              ) : (
                <span>Fetch</span>
              )}
            </button>

            <div className="toolbar-split-group">
              <button
                className="btn"
                onClick={onPull}
                disabled={busy}
                title={
                  pullRebase
                    ? tr(
                        "变基模式拉取并自动暂存未提交修改 (git pull --rebase --autostash)",
                        "Pull with rebase & autostash (git pull --rebase --autostash)"
                      )
                    : tr(
                        "合并模式拉取并自动暂存未提交修改 (git pull --autostash)",
                        "Pull with merge & autostash (git pull --autostash)"
                      )
                }
              >
                <ArrowDownToLine size={13} color="var(--accent)" />
                {lang === "zh" ? (
                  <span>
                    拉取<span className="hide-on-compact"> Pull</span>
                  </span>
                ) : (
                  <span>Pull</span>
                )}
                {status.behind > 0 && (
                  <span className="badge badge-warning">↓{status.behind}</span>
                )}
              </button>
              <button
                className="btn"
                style={{
                  borderLeft: "none",
                  padding: "0 7px",
                  fontSize: 11.5,
                  color: pullRebase ? "var(--accent)" : "var(--text-secondary)",
                }}
                onClick={onTogglePullRebase}
                title={tr(
                  "点击切换拉取策略：普通合并 (Merge) 或 线性变基 (Rebase)",
                  "Toggle pull strategy: Merge or Rebase"
                )}
              >
                {pullRebase ? tr("变基", "Rebase") : tr("合并", "Merge")}
              </button>
            </div>

            {/* 等高对齐的暂存组合按钮 */}
            <div ref={stageMenuRef} className="toolbar-split-group">
              <button
                className="btn-success"
                onClick={onOpenStageModal}
                disabled={busy}
                title={tr(
                  "打开暂存与提交窗口（选择暂存文件、查看修改对比、支持区块/行/行块暂存与丢弃及必填备注提交）",
                  "Open Stage & Commit dialog (select files, stage/discard hunks & lines, commit with required message)"
                )}
              >
                <FilePlus2 size={13} />
                {lang === "zh" ? (
                  <span>
                    暂存<span className="hide-on-compact"> Stage</span>
                  </span>
                ) : (
                  <span>Stage</span>
                )}
                {unstagedCount > 0 ? (
                  <span
                    className="badge"
                    style={{ background: "rgba(22,163,74,0.22)", color: "inherit" }}
                  >
                    +{unstagedCount}
                  </span>
                ) : stagedCount > 0 ? (
                  <span
                    className="badge"
                    style={{ background: "rgba(22,163,74,0.22)", color: "inherit" }}
                  >
                    <Check size={10} /> {stagedCount}
                  </span>
                ) : null}
              </button>
              <button
                className="btn-success"
                style={{
                  borderLeft: "1px solid rgba(34, 197, 94, 0.32)",
                  padding: "0 7px",
                }}
                disabled={busy}
                onClick={() => setStageMenuOpen((o) => !o)}
                title={tr("更多暂存与取消暂存快捷命令", "More stage / unstage options")}
              >
                <ChevronDown size={13} />
              </button>

              {stageMenuOpen && (
                <div
                  className="context-menu"
                  style={{
                    position: "absolute",
                    top: "calc(100% + 5px)",
                    left: stageAlignRight ? "auto" : 0,
                    right: stageAlignRight ? 0 : "auto",
                    minWidth: 265,
                  }}
                >
                  <button
                    className="context-menu-item"
                    onClick={() => {
                      setStageMenuOpen(false);
                      onOpenStageModal();
                    }}
                  >
                    <span>{tr("打开暂存与提交窗口...", "Open Stage & Commit Dialog...")}</span>
                    <span className="badge badge-accent">{tr("推荐", "Dialog")}</span>
                  </button>
                  <div className="context-menu-sep" />
                  <button
                    className="context-menu-item"
                    disabled={unstagedCount === 0}
                    onClick={() => {
                      setStageMenuOpen(false);
                      onStageAll();
                    }}
                  >
                    <span>
                      {tr(
                        "一键暂存全部修改与新文件 (git add -A)",
                        "Stage All Changes (git add -A)"
                      )}
                    </span>
                    <span className="badge badge-success">{unstagedCount}</span>
                  </button>
                  <button
                    className="context-menu-item"
                    disabled={status.unstaged.length === 0}
                    onClick={() => {
                      setStageMenuOpen(false);
                      onStageTracked();
                    }}
                  >
                    <span>
                      {tr(
                        "仅暂存已跟踪文件 (git add -u)",
                        "Stage Tracked Only (git add -u)"
                      )}
                    </span>
                    <span className="badge badge-neutral">{status.unstaged.length}</span>
                  </button>
                  <div className="context-menu-sep" />
                  <button
                    className="context-menu-item"
                    disabled={stagedCount === 0}
                    onClick={() => {
                      setStageMenuOpen(false);
                      onUnstageAll();
                    }}
                  >
                    <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                      <RotateCcw size={12} />{" "}
                      {tr("全部取消暂存 (git reset)", "Unstage All (git reset)")}
                    </span>
                    <span className="badge badge-warning">{stagedCount}</span>
                  </button>
                  <div className="context-menu-sep" />
                  <button
                    className="context-menu-item"
                    onClick={() => {
                      setStageMenuOpen(false);
                      onSwitchTab("changes");
                    }}
                  >
                    <span>
                      {tr("前往工作区查看变更详情", "Go to Working Tree Changes")}
                    </span>
                  </button>
                </div>
              )}
            </div>

            <div ref={pushMenuRef} className="toolbar-split-group">
              <button
                className="btn-primary"
                onClick={onPush}
                disabled={busy}
                title={
                  boundRemotes.length > 1
                    ? tr(
                        `多平台同时推送：将当前分支${pushTags ? "及标签" : ""}并发推送到 ${boundRemotes.length} 个已绑定远程源 (${boundNamesText})`,
                        `Simultaneous multi-remote push to ${boundRemotes.length} bound remotes (${boundNamesText})`
                      )
                    : pushTags
                    ? tr(
                        "推送当前分支并同步所有本地标签到远程仓库 (git push --tags，新分支自动绑定上游 -u)",
                        "Push current branch and all local tags to remote (git push --tags, auto-sets upstream -u)"
                      )
                    : tr(
                        "仅推送当前分支到远程仓库（未勾选同步标签）",
                        "Push current branch only (tag sync disabled)"
                      )
                }
              >
                <ArrowUpFromLine size={13} />
                {lang === "zh" ? (
                  <span>
                    推送<span className="hide-on-compact"> Push</span>
                  </span>
                ) : (
                  <span>Push</span>
                )}
                {boundRemotes.length > 1 && (
                  <span
                    className="badge"
                    style={{ background: "rgba(255,255,255,0.24)", color: "#fff" }}
                    title={tr(
                      `已绑定 ${boundRemotes.length} 个远程平台同时推送: ${boundNamesText}`,
                      `Bound to ${boundRemotes.length} remotes: ${boundNamesText}`
                    )}
                  >
                    {tr(`×${boundRemotes.length}源`, `×${boundRemotes.length}`)}
                  </span>
                )}
                {status.ahead > 0 && (
                  <span
                    className="badge"
                    style={{ background: "rgba(255,255,255,0.22)", color: "#fff" }}
                  >
                    ↑{status.ahead}
                  </span>
                )}
                {pushTags && tagsCount > 0 && (
                  <span
                    className="badge"
                    style={{ background: "rgba(255,255,255,0.18)", color: "#fff" }}
                    title={tr(
                      `将一并同步本地 ${tagsCount} 个标签 (--tags)`,
                      `Will sync ${tagsCount} local tag(s) (--tags)`
                    )}
                  >
                    <Tags size={10} /> {tagsCount}
                  </span>
                )}
              </button>
              <button
                className="btn-primary"
                style={{
                  borderLeft: "1px solid rgba(255, 255, 255, 0.26)",
                  padding: "0 7px",
                }}
                disabled={busy}
                onClick={() => setPushMenuOpen((o) => !o)}
                title={tr("推送选项与标签同步设置", "Push & tag sync options")}
              >
                <ChevronDown size={13} />
              </button>

              {pushMenuOpen && (
                <div
                  className="context-menu"
                  style={{
                    position: "absolute",
                    top: "calc(100% + 5px)",
                    left: pushAlignRight ? "auto" : 0,
                    right: pushAlignRight ? 0 : "auto",
                    minWidth: 285,
                  }}
                >
                  <button
                    className="context-menu-item"
                    onClick={() => {
                      setPushMenuOpen(false);
                      onPush();
                    }}
                  >
                    <span>
                      {boundRemotes.length > 1
                        ? tr(
                            `同时推送到 ${boundRemotes.length} 个已绑定源 (${boundNamesText})`,
                            `Push Simultaneously to ${boundRemotes.length} Remotes (${boundNamesText})`
                          )
                        : pushTags
                        ? tr("推送当前分支及所有标签 (--tags)", "Push Branch & All Tags (--tags)")
                        : tr("仅推送当前分支 (git push)", "Push Current Branch Only")}
                    </span>
                    {status.ahead > 0 && (
                      <span className="badge badge-accent">↑{status.ahead}</span>
                    )}
                  </button>
                  {remotes.length > 1 && (
                    <>
                      <div className="context-menu-sep" />
                      <div
                        style={{
                          padding: "4px 11px",
                          fontSize: 11,
                          fontWeight: 600,
                          color: "var(--text-muted)",
                        }}
                      >
                        {tr(
                          "多平台同步推送绑定目标 (点击可切换)：",
                          "Bound Remotes for Simultaneous Push:"
                        )}
                      </div>
                      {remotes.map((r) => {
                        const isBound = r.syncPush !== false;
                        return (
                          <button
                            key={r.name}
                            className="context-menu-item"
                            onClick={() => {
                              if (onToggleRemoteSyncPush) {
                                onToggleRemoteSyncPush(r.name, !isBound);
                              }
                            }}
                          >
                            <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                              {isBound ? (
                                <Check size={13} color="var(--success)" />
                              ) : (
                                <span style={{ width: 13, display: "inline-block" }} />
                              )}
                              <span>{r.name}</span>
                            </span>
                            <span className="badge badge-neutral">
                              {r.platform || "Git"}
                            </span>
                          </button>
                        );
                      })}
                    </>
                  )}
                  <button
                    className="context-menu-item"
                    onClick={() => {
                      setPushMenuOpen(false);
                      onOpenRemoteConfig();
                    }}
                  >
                    <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                      <Globe size={12} color="var(--accent)" />
                      {tr(
                        "绑定更多远程平台 / 管理同步源...",
                        "Bind Multiple Remotes / Manage Sync..."
                      )}
                    </span>
                    <span className="badge badge-accent">
                      {boundRemotes.length}/{remotes.length}
                    </span>
                  </button>
                  <div className="context-menu-sep" />
                  <button
                    className="context-menu-item"
                    onClick={() => {
                      onTogglePushTags();
                    }}
                  >
                    <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                      {pushTags ? (
                        <Check size={13} color="var(--success)" />
                      ) : (
                        <span style={{ width: 13, display: "inline-block" }} />
                      )}
                      {tr("推送时自动同步所有标签 (--tags)", "Sync all local tags on push (--tags)")}
                    </span>
                    <span className="badge badge-warning">{tagsCount}</span>
                  </button>
                  <div className="context-menu-sep" />
                  <button
                    className="context-menu-item"
                    disabled={tagsCount === 0}
                    onClick={() => {
                      setPushMenuOpen(false);
                      onPushAllTags();
                    }}
                  >
                    <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                      <Tags size={12} color="var(--warning)" />{" "}
                      {tr("仅推送所有本地标签到远程 (git push --tags)", "Push All Local Tags Only (git push --tags)")}
                    </span>
                    <span className="badge badge-neutral">{tagsCount}</span>
                  </button>
                  <div className="context-menu-sep" />
                  <button
                    className="context-menu-item danger"
                    onClick={() => {
                      setPushMenuOpen(false);
                      onForcePush();
                    }}
                  >
                    <span>
                      {tr(
                        "安全强制推送当前分支 (--force-with-lease)",
                        "Force Push Safely (--force-with-lease)"
                      )}
                    </span>
                  </button>
                </div>
              )}
            </div>

            <button
              className="btn"
              onClick={onOpenStashModal}
              disabled={busy}
              title={tr("管理工作区储藏箱 (git stash)", "Manage Git Stashes")}
            >
              <Archive size={13} color="var(--purple)" />
              {lang === "zh" ? (
                <span>
                  储藏<span className="hide-on-compact"> Stash</span>
                </span>
              ) : (
                <span>Stash</span>
              )}
              {status.stashCount > 0 && (
                <span className="badge badge-neutral">{status.stashCount}</span>
              )}
            </button>

            <button
              className="btn"
              onClick={onOpenRemoteConfig}
              disabled={busy}
              title={tr(
                "管理多个远程仓库源绑定、多平台同时推送及私有库账号密码 (git remote)",
                "Bind Multiple Remotes for Simultaneous Push & Manage Credentials (git remote)"
              )}
            >
              <Globe size={13} color="var(--accent)" />
              <span>{tr("远程源", "Remotes")}</span>
              {boundRemotes.length > 1 ? (
                <span className="badge badge-success">
                  {tr(`同步 ${boundRemotes.length}`, `Sync ${boundRemotes.length}`)}
                </span>
              ) : (
                remotes.length > 0 && (
                  <span className="badge badge-neutral">{remotes.length}</span>
                )
              )}
            </button>
          </>
        )}

        {onOpenAccountManager && (
          <button
            className="btn"
            onClick={onOpenAccountManager}
            title={tr(
              "远程平台账号统一管理（添加、修改、删除 GitHub / Gitee / GitLab / 云效等平台账号）",
              "Unified Platform Account Manager (Add / Edit / Delete GitHub, Gitee, GitLab accounts)"
            )}
          >
            <KeyRound size={13} color="var(--accent)" />
            <span>{tr("平台账号", "Accounts")}</span>
            {platformAccountsCount > 0 && (
              <span className="badge badge-accent">{platformAccountsCount}</span>
            )}
          </button>
        )}
      </div>

      {/* 第三行：五大核心图形化工作区模块导航 */}
      {activeRepo && (
        <nav
          className="nav-subtabs"
          style={{
            borderTop: "1px solid var(--border-subtle)",
            paddingTop: 5,
          }}
        >
          <button
            className={`nav-pill ${activeTab === "changes" ? "active" : ""}`}
            onClick={() => onSwitchTab("changes")}
          >
            <GitCommitHorizontal size={14} />
            {tr("工作区与提交", "Changes & Commit")}
            {totalChanges > 0 && (
              <span className="badge badge-purple">{totalChanges}</span>
            )}
          </button>

          <button
            className={`nav-pill ${activeTab === "graph" ? "active" : ""}`}
            onClick={() => onSwitchTab("graph")}
          >
            <Network size={14} />
            {tr("Git 提交拓扑树", "Commit Graph")}
          </button>

          <button
            className={`nav-pill ${activeTab === "files" ? "active" : ""}`}
            onClick={() => onSwitchTab("files")}
          >
            <FolderTree size={14} />
            {tr("文件树与 Blame 溯源", "Files & Blame")}
          </button>

          <button
            className={`nav-pill ${activeTab === "stash-tags" ? "active" : ""}`}
            onClick={() => onSwitchTab("stash-tags")}
          >
            <Tags size={14} />
            {tr("储藏箱与标签发布", "Stashes & Tags")}
            {status && status.stashCount > 0 && (
              <span className="badge badge-neutral">{status.stashCount}</span>
            )}
          </button>

          <button
            className={`nav-pill ${activeTab === "toolbox" ? "active" : ""}`}
            onClick={() => onSwitchTab("toolbox")}
            title={tr(
              "高级工具箱 (时光机 / 工作树 / 子模块 / 二分排错 / 配置)",
              "Toolbox (Reflog / Worktrees / Submodules / Bisect / Settings)"
            )}
          >
            <Wrench size={14} />
            <span>
              {tr("高级工具箱", "Toolbox")}
              <span className="hide-on-compact">
                {tr(
                  " (时光机 / 工作树 / 子模块 / 二分排错 / 配置)",
                  " (Reflog / Worktrees / Submodules / Bisect / Settings)"
                )}
              </span>
            </span>
          </button>
        </nav>
      )}
    </header>
  );
};
