import React, { useMemo, useState } from "react";
import {
  FolderPlus,
  FolderSearch,
  GitBranch,
  DownloadCloud,
  PlusSquare,
  Star,
  Search,
  FolderOpen,
  Terminal,
  Trash2,
  RefreshCw,
  AlertTriangle,
  PanelLeftClose,
} from "lucide-react";
import type { RepoInfo } from "../types/git";
import { useI18n } from "../i18n";

interface RepoSidebarProps {
  repos: RepoInfo[];
  activeRepoId: string | null;
  busy: boolean;
  onSelectRepo: (repo: RepoInfo) => void;
  onAddLocal: () => void;
  onScanWorkspace: () => void;
  onOpenClone: () => void;
  onOpenInit: () => void;
  onFetchAll: () => void;
  onToggleStar: (repo: RepoInfo) => void;
  onRemoveRepo: (repo: RepoInfo) => void;
  onOpenDir: (path: string) => void;
  onOpenTerminal: (path: string) => void;
  onCollapse?: () => void;
}

export const RepoSidebar: React.FC<RepoSidebarProps> = ({
  repos,
  activeRepoId,
  busy,
  onSelectRepo,
  onAddLocal,
  onScanWorkspace,
  onOpenClone,
  onOpenInit,
  onFetchAll,
  onToggleStar,
  onRemoveRepo,
  onOpenDir,
  onOpenTerminal,
  onCollapse,
}) => {
  const { tr } = useI18n();
  const [query, setQuery] = useState("");
  const [selectedGroup, setSelectedGroup] = useState<string>("ALL");

  const groups = useMemo(() => {
    const set = new Set<string>();
    repos.forEach((r) => {
      if (r.group) set.add(r.group);
    });
    return Array.from(set);
  }, [repos]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return repos.filter((r) => {
      if (selectedGroup === "STARRED" && !r.starred) return false;
      if (
        selectedGroup !== "ALL" &&
        selectedGroup !== "STARRED" &&
        r.group !== selectedGroup
      ) {
        return false;
      }
      if (!q) return true;
      return (
        r.name.toLowerCase().includes(q) ||
        r.path.toLowerCase().includes(q) ||
        r.currentBranch.toLowerCase().includes(q)
      );
    });
  }, [repos, query, selectedGroup]);

  return (
    <aside className="repo-sidebar">
      {/* 品牌与快捷添加仓库栏 */}
      <div
        style={{
          padding: "9px 10px 8px 10px",
          borderBottom: "1px solid var(--border-subtle)",
          display: "flex",
          flexDirection: "column",
          gap: 8,
          minWidth: 0,
        }}
      >
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 4,
            minWidth: 0,
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 6, minWidth: 0 }}>
            <img
              src="/logo.svg"
              alt="GitPulse"
              style={{ width: 22, height: 22, borderRadius: 6, display: "block", flexShrink: 0 }}
            />
            <span style={{ fontWeight: 700, fontSize: 13.5 }}>GitPulse</span>
            <span className="badge badge-neutral" style={{ flexShrink: 0 }}>
              {repos.length}
            </span>
          </div>

          <div style={{ display: "inline-flex", alignItems: "center", gap: 2, flexShrink: 0 }}>
            <button
              className="btn-ghost btn-xs"
              onClick={onFetchAll}
              disabled={busy || repos.length === 0}
              title={tr(
                "一键抓取所有仓库的远程更新 (Fetch All)",
                "Fetch updates for all repositories"
              )}
              style={{ padding: "2px 5px" }}
            >
              <RefreshCw size={12} />
              <span className="hide-on-narrow">{tr("全部抓取", "Fetch All")}</span>
            </button>
            {onCollapse && (
              <button
                className="btn-ghost btn-xs"
                onClick={onCollapse}
                title={tr(
                  "收起多仓库侧边栏以释放更多横向空间 (Ctrl/Cmd + B)",
                  "Collapse repository sidebar (Ctrl/Cmd + B)"
                )}
                style={{ padding: "2px 5px" }}
              >
                <PanelLeftClose size={13} />
              </button>
            )}
          </div>
        </div>

        {/* 四大添加仓库入口 */}
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 4 }}>
          <button
            className="btn btn-xs"
            style={{ justifyContent: "center", padding: "3px 5px", minWidth: 0 }}
            onClick={onAddLocal}
            title={tr("添加已有本地 Git 仓库", "Add existing local Git repository")}
          >
            <FolderPlus size={12} color="var(--accent)" style={{ flexShrink: 0 }} />
            <span className="truncate">{tr("添加本地", "Add Local")}</span>
          </button>
          <button
            className="btn btn-xs"
            style={{ justifyContent: "center", padding: "3px 5px", minWidth: 0 }}
            onClick={onScanWorkspace}
            title={tr(
              "扫描工作空间文件夹，批量导入内部所有 Git 仓库",
              "Scan workspace folder and import all Git repositories"
            )}
          >
            <FolderSearch size={12} color="var(--purple)" style={{ flexShrink: 0 }} />
            <span className="truncate">{tr("批量扫描", "Scan Dir")}</span>
          </button>
          <button
            className="btn btn-xs"
            style={{ justifyContent: "center", padding: "3px 5px", minWidth: 0 }}
            onClick={onOpenClone}
            title={tr("从远程地址克隆仓库 (git clone)", "Clone remote repository")}
          >
            <DownloadCloud size={12} color="var(--success)" style={{ flexShrink: 0 }} />
            <span className="truncate">{tr("克隆远程", "Clone")}</span>
          </button>
          <button
            className="btn btn-xs"
            style={{ justifyContent: "center", padding: "3px 5px", minWidth: 0 }}
            onClick={onOpenInit}
            title={tr("新建并初始化空白仓库 (git init)", "Initialize new Git repository")}
          >
            <PlusSquare size={12} color="var(--warning)" style={{ flexShrink: 0 }} />
            <span className="truncate">{tr("新建仓库", "Init Repo")}</span>
          </button>
        </div>

        {/* 搜索与分组筛选 */}
        <div style={{ position: "relative", display: "flex", alignItems: "center" }}>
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
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={tr("搜索仓库 / 分支 / 路径...", "Search repo / branch...")}
            style={{ width: "100%", paddingLeft: 25, paddingTop: 4, paddingBottom: 4, fontSize: 12 }}
          />
        </div>

        {groups.length > 0 && (
          <div style={{ display: "flex", gap: 4, overflowX: "auto", paddingBottom: 2 }}>
            <button
              className="btn-xs"
              style={{
                flexShrink: 0,
                background: selectedGroup === "ALL" ? "var(--bg-active)" : "var(--bg-elevated)",
                color: selectedGroup === "ALL" ? "var(--accent)" : "var(--text-secondary)",
              }}
              onClick={() => setSelectedGroup("ALL")}
            >
              {tr("全部", "All")}
            </button>
            <button
              className="btn-xs"
              style={{
                flexShrink: 0,
                background:
                  selectedGroup === "STARRED" ? "var(--bg-active)" : "var(--bg-elevated)",
                color: selectedGroup === "STARRED" ? "var(--warning)" : "var(--text-secondary)",
              }}
              onClick={() => setSelectedGroup("STARRED")}
            >
              {tr("★ 星标", "★ Starred")}
            </button>
            {groups.map((g) => (
              <button
                key={g}
                className="btn-xs"
                style={{
                  flexShrink: 0,
                  background: selectedGroup === g ? "var(--bg-active)" : "var(--bg-elevated)",
                  color: selectedGroup === g ? "var(--accent)" : "var(--text-secondary)",
                }}
                onClick={() => setSelectedGroup(g)}
              >
                {g === "默认分组" ? tr("默认分组", "Default") : g}
              </button>
            ))}
          </div>
        )}
      </div>

      {/* 仓库卡片列表 */}
      <div style={{ flex: 1, overflowY: "auto", padding: 7, display: "flex", flexDirection: "column", gap: 6 }}>
        {filtered.length === 0 ? (
          <div
            style={{
              padding: "24px 12px",
              textAlign: "center",
              color: "var(--text-muted)",
              display: "flex",
              flexDirection: "column",
              gap: 8,
            }}
          >
            <div>{tr("暂无匹配的仓库", "No matching repositories")}</div>
            <div style={{ fontSize: 11.5 }}>
              {tr(
                "点击上方按钮，或直接将文件夹从电脑拖入窗口即可自动导入",
                "Click buttons above or drag & drop folders directly into the window"
              )}
            </div>
          </div>
        ) : (
          filtered.map((repo) => {
            const active = repo.id === activeRepoId;
            return (
              <div
                key={repo.id}
                onClick={() => onSelectRepo(repo)}
                style={{
                  padding: "8px 9px",
                  borderRadius: 8,
                  background: active ? "var(--bg-active)" : "var(--bg-elevated)",
                  border: active
                    ? "1px solid rgba(56, 189, 248, 0.45)"
                    : "1px solid var(--border-subtle)",
                  cursor: "pointer",
                  display: "flex",
                  flexDirection: "column",
                  gap: 4,
                  minWidth: 0,
                  transition: "all 0.12s",
                }}
              >
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: 4,
                    minWidth: 0,
                  }}
                >
                  <div style={{ display: "flex", alignItems: "center", gap: 5, minWidth: 0 }}>
                    <button
                      className="btn-ghost"
                      style={{ padding: 2, flexShrink: 0 }}
                      onClick={(e) => {
                        e.stopPropagation();
                        onToggleStar(repo);
                      }}
                      title={
                        repo.starred
                          ? tr("取消星标置顶", "Unstar")
                          : tr("设为星标置顶", "Star repository")
                      }
                    >
                      <Star
                        size={12}
                        fill={repo.starred ? "#f59e0b" : "none"}
                        color={repo.starred ? "#f59e0b" : "var(--text-muted)"}
                      />
                    </button>
                    <span className="truncate" style={{ fontWeight: 600, fontSize: 12.5 }}>
                      {repo.name}
                    </span>
                  </div>

                  <div
                    style={{ display: "inline-flex", alignItems: "center", gap: 1, flexShrink: 0 }}
                    onClick={(e) => e.stopPropagation()}
                  >
                    <button
                      className="btn-ghost"
                      style={{ padding: 2 }}
                      onClick={() => onOpenDir(repo.path)}
                      title={tr("在系统文件管理器中打开", "Show in File Explorer")}
                    >
                      <FolderOpen size={12} />
                    </button>
                    <button
                      className="btn-ghost"
                      style={{ padding: 2 }}
                      onClick={() => onOpenTerminal(repo.path)}
                      title={tr("在此仓库打开系统终端", "Open Terminal here")}
                    >
                      <Terminal size={12} />
                    </button>
                    <button
                      className="btn-ghost"
                      style={{ padding: 2, color: "var(--danger)" }}
                      onClick={() => onRemoveRepo(repo)}
                      title={tr("从列表移除（不删除本地文件）", "Remove from list (keeps local files)")}
                    >
                      <Trash2 size={12} />
                    </button>
                  </div>
                </div>

                {!repo.exists ? (
                  <div style={{ display: "flex", alignItems: "center", gap: 4, color: "var(--danger)", fontSize: 11.5 }}>
                    <AlertTriangle size={12} />{" "}
                    {tr("目录已移动或不存在", "Folder moved or missing")}
                  </div>
                ) : (
                  <div style={{ display: "flex", alignItems: "center", gap: 4, flexWrap: "wrap" }}>
                    <span className="badge badge-accent" style={{ maxWidth: 118 }}>
                      <GitBranch size={10} style={{ flexShrink: 0 }} />
                      <span className="truncate">
                        {repo.currentBranch || tr("未提交", "Unborn")}
                      </span>
                    </span>
                    {repo.ahead > 0 && (
                      <span className="badge badge-success">↑{repo.ahead}</span>
                    )}
                    {repo.behind > 0 && (
                      <span className="badge badge-warning">↓{repo.behind}</span>
                    )}
                    {repo.changedCount > 0 && (
                      <span className="badge badge-purple">±{repo.changedCount}</span>
                    )}
                    {repo.conflictCount > 0 && (
                      <span className="badge badge-danger">
                        {tr("冲突", "Conflicts")} {repo.conflictCount}
                      </span>
                    )}
                    {repo.state && repo.state !== "NORMAL" && (
                      <span className="badge badge-warning">{repo.state}</span>
                    )}
                  </div>
                )}

                <div
                  className="truncate mono"
                  style={{ fontSize: 10.5, color: "var(--text-muted)" }}
                  title={repo.path}
                >
                  {repo.path}
                </div>
              </div>
            );
          })
        )}
      </div>
    </aside>
  );
};
