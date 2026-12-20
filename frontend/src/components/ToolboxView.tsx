import React, { useEffect, useState } from "react";
import { useI18n } from "../i18n";
import {
  History,
  Layers,
  Boxes,
  Bug,
  Settings,
  Plus,
  Trash2,
  RefreshCw,
  FolderArchive,
  Sparkles,
  Globe,
  Save,
  GitBranch,
  RotateCcw,
  KeyRound,
  Eye,
  EyeOff,
  Wifi,
  ArrowUpFromLine,
} from "lucide-react";
import { inferPlatformLabel } from "./BranchAndScanModals";
import {
  PLATFORM_CATALOG,
  detectPlatformFromUrlOrName,
  formatPlatformAccountOption,
  getAccountsForPlatform,
  getDefaultAccountForPlatform,
  normalizePlatformKey,
} from "../utils/platformAccounts";
import type {
  BranchInfo,
  GitConfigItem,
  PlatformAccount,
  ReflogEntry,
  RemoteInfo,
  SubmoduleInfo,
  WorktreeInfo,
} from "../types/git";
import { gitApi, extractErrorMessage } from "../services/api";

interface ToolboxViewProps {
  repoPath: string;
  repoState: string;
  branches: BranchInfo[];
  remotes: RemoteInfo[];
  platformAccounts?: PlatformAccount[];
  currentBranch?: string;
  pushTags?: boolean;
  initialSection?: "reflog" | "worktrees" | "submodules" | "bisect" | "settings";
  onOpenRemoteModal?: () => void;
  onOpenAccountManager?: (initialPlatform?: string) => void;
  onRefreshAll: () => void;
  onImportWorktreeAsRepo: (dirPath: string) => void;
  onToast: (type: "success" | "error" | "info", msg: string) => void;
}

export const ToolboxView: React.FC<ToolboxViewProps> = ({
  repoPath,
  repoState,
  branches,
  remotes,
  platformAccounts = [],
  currentBranch = "",
  pushTags = true,
  initialSection = "reflog",
  onOpenRemoteModal,
  onOpenAccountManager,
  onRefreshAll,
  onImportWorktreeAsRepo,
  onToast,
}) => {
  const { tr } = useI18n();
  const [tab, setTab] = useState<
    "reflog" | "worktrees" | "submodules" | "bisect" | "settings"
  >(initialSection);

  useEffect(() => {
    setTab(initialSection);
  }, [initialSection]);

  // 1. Reflog
  const [reflogs, setReflogs] = useState<ReflogEntry[]>([]);
  // 2. Worktrees
  const [worktrees, setWorktrees] = useState<WorktreeInfo[]>([]);
  const [wtPath, setWtPath] = useState("");
  const [wtBranch, setWtBranch] = useState("");
  const [wtNewBranch, setWtNewBranch] = useState(true);
  // 3. Submodules
  const [submodules, setSubmodules] = useState<SubmoduleInfo[]>([]);
  const [subUrl, setSubUrl] = useState("");
  const [subPath, setSubPath] = useState("");
  // 4. Bisect
  const [bisectOutput, setBisectOutput] = useState("");
  const [bisectRef, setBisectRef] = useState("");
  // 5. Remotes (with Username & Password/Token) & Config & Gitignore
  const [newRemoteName, setNewRemoteName] = useState("origin");
  const [newRemotePlatform, setNewRemotePlatform] = useState("");
  const [newRemoteUrl, setNewRemoteUrl] = useState("");
  const [newRemoteUser, setNewRemoteUser] = useState("");
  const [newRemotePass, setNewRemotePass] = useState("");
  const [newRemoteAccId, setNewRemoteAccId] = useState("");
  const [newRemoteAutoFilled, setNewRemoteAutoFilled] = useState(false);
  const [newRemoteSyncPush, setNewRemoteSyncPush] = useState(true);
  const [showNewPass, setShowNewPass] = useState(false);

  const effectiveTbPlat =
    normalizePlatformKey(newRemotePlatform) ||
    detectPlatformFromUrlOrName(newRemoteUrl, newRemoteName, platformAccounts);
  const tbMatchedAccounts = effectiveTbPlat
    ? getAccountsForPlatform(platformAccounts, effectiveTbPlat, newRemoteUrl)
    : [];

  const applyTbPlatformAutoFill = (plat: string, currentUrl: string) => {
    const norm = normalizePlatformKey(plat);
    const def = norm
      ? getDefaultAccountForPlatform(platformAccounts, norm, currentUrl)
      : null;
    if (def) {
      setNewRemoteUser(def.username);
      setNewRemotePass(def.password);
      setNewRemoteAccId(def.id);
      setNewRemoteAutoFilled(true);
    } else if (newRemoteAutoFilled) {
      setNewRemoteUser("");
      setNewRemotePass("");
      setNewRemoteAccId("__manual__");
      setNewRemoteAutoFilled(false);
    }
  };
  const [syncPushingNow, setSyncPushingNow] = useState(false);

  const boundRemotes = remotes.filter((r) => r.syncPush !== false);

  const [editingRemote, setEditingRemote] = useState<string | null>(null);
  const [editRemoteUrl, setEditRemoteUrl] = useState("");
  const [editRemoteUser, setEditRemoteUser] = useState("");
  const [editRemotePass, setEditRemotePass] = useState("");
  const [showEditPass, setShowEditPass] = useState(false);
  const [testingRemote, setTestingRemote] = useState<string | null>(null);

  const [configs, setConfigs] = useState<GitConfigItem[]>([]);
  const [gitignoreContent, setGitignoreContent] = useState("");

  const loadSectionData = async () => {
    if (!repoPath) return;
    try {
      if (tab === "reflog") {
        setReflogs(await gitApi.listReflog(repoPath, 150));
      } else if (tab === "worktrees") {
        setWorktrees(await gitApi.listWorktrees(repoPath));
      } else if (tab === "submodules") {
        setSubmodules(await gitApi.listSubmodules(repoPath));
      } else if (tab === "bisect" && repoState === "BISECTING") {
        const log = await gitApi.bisectAction(repoPath, "log", "");
        setBisectOutput(log);
      } else if (tab === "settings") {
        const [cfg, gi] = await Promise.all([
          gitApi.getGitConfigs(repoPath),
          gitApi.getGitIgnore(repoPath),
        ]);
        setConfigs(cfg || []);
        setGitignoreContent(gi || "");
      }
    } catch (err) {
      onToast("error", extractErrorMessage(err));
    }
  };

  useEffect(() => {
    loadSectionData();
  }, [repoPath, tab]);

  return (
    <div style={{ flex: 1, display: "flex", flexDirection: "column", minHeight: 0, minWidth: 0, overflow: "hidden" }}>
      {/* 子工具导航栏 */}
      <div
        style={{
          display: "flex",
          alignItems: "center",
          gap: 6,
          padding: "7px 12px",
          background: "var(--bg-panel)",
          borderBottom: "1px solid var(--border-subtle)",
          flexWrap: "wrap",
          minWidth: 0,
        }}
      >
        <button
          className={`nav-pill ${tab === "reflog" ? "active" : ""}`}
          onClick={() => setTab("reflog")}
        >
          <History size={14} /> {tr("时光机恢复 (Reflog)", "Reflog Time Machine")}
        </button>
        <button
          className={`nav-pill ${tab === "worktrees" ? "active" : ""}`}
          onClick={() => setTab("worktrees")}
        >
          <Layers size={14} /> {tr("并行多工作树 (Worktree)", "Worktrees")}
        </button>
        <button
          className={`nav-pill ${tab === "submodules" ? "active" : ""}`}
          onClick={() => setTab("submodules")}
        >
          <Boxes size={14} /> {tr("子模块管理 (Submodule)", "Submodules")}
        </button>
        <button
          className={`nav-pill ${tab === "bisect" ? "active" : ""}`}
          onClick={() => setTab("bisect")}
        >
          <Bug size={14} /> {tr("二分查找排错 (Bisect)", "Git Bisect")}
        </button>
        <button
          className={`nav-pill ${tab === "settings" ? "active" : ""}`}
          onClick={() => setTab("settings")}
        >
          <Settings size={14} /> {tr("远程源账号配置 / 参数 / 归档维护", "Remotes / Git Config / Maintenance")}
        </button>
      </div>

      {/* 内容展示区 */}
      <div style={{ flex: 1, overflowY: "auto", overflowX: "hidden", padding: 14, minWidth: 0 }}>
        {/* ==================== 1. REFLOG 时光机 ==================== */}
        {tab === "reflog" && (
          <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            <div
              style={{
                padding: "10px 14px",
                borderRadius: 8,
                background: "var(--accent-soft)",
                color: "var(--text-primary)",
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                gap: 10,
                flexWrap: "wrap",
              }}
            >
              <span style={{ flex: "1 1 240px" }}>
                <strong>防丢代码时光机 (git reflog)：</strong>{" "}
                即使误删了分支或误执行了强力重置 (Hard Reset)，只要本地发生过引用移动，都可以在下方一键找回！
              </span>
              <button className="btn btn-xs" onClick={loadSectionData}>
                <RefreshCw size={12} /> 刷新
              </button>
            </div>

            {reflogs.map((item) => (
              <div
                key={`${item.selector}-${item.index}`}
                style={{
                  padding: "10px 12px",
                  borderRadius: 8,
                  background: "var(--bg-panel)",
                  border: "1px solid var(--border-subtle)",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: 10,
                  flexWrap: "wrap",
                }}
              >
                <div style={{ minWidth: 0, flex: "1 1 220px" }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 7, flexWrap: "wrap" }}>
                    <span className="badge badge-accent mono">{item.selector}</span>
                    <span className="mono" style={{ color: "var(--accent)" }}>
                      {item.shortHash}
                    </span>
                    <span className="badge badge-purple">{item.action}</span>
                    <span style={{ fontSize: 11.5, color: "var(--text-muted)" }}>
                      {item.relativeDate}
                    </span>
                  </div>
                  <div style={{ marginTop: 4, wordBreak: "break-word" }}>{item.message}</div>
                </div>

                <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                  <button
                    className="btn btn-xs"
                    onClick={async () => {
                      const bName = window.prompt(
                        `基于历史状态 ${item.shortHash} 恢复并创建新分支，请输入分支名:`,
                        `recover-${item.shortHash}`
                      );
                      if (!bName) return;
                      try {
                        await gitApi.createBranch(repoPath, bName, item.hash, true);
                        onToast("success", `已成功恢复至新分支 ${bName}`);
                        onRefreshAll();
                      } catch (err) {
                        onToast("error", extractErrorMessage(err));
                      }
                    }}
                  >
                    <GitBranch size={12} /> 恢复为新分支
                  </button>
                  <button
                    className="btn btn-xs"
                    onClick={async () => {
                      if (
                        !window.confirm(
                          `确定将当前分支重置 (Mixed Reset) 回历史快照 ${item.selector} (${item.shortHash}) 吗？工作区文件修改将会保留。`
                        )
                      )
                        return;
                      try {
                        await gitApi.resetToCommit(repoPath, item.hash, "mixed");
                        onToast("success", `已重置回 ${item.shortHash}`);
                        onRefreshAll();
                        loadSectionData();
                      } catch (err) {
                        onToast("error", extractErrorMessage(err));
                      }
                    }}
                  >
                    <RotateCcw size={12} /> 重置回此状态
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}

        {/* ==================== 2. 多工作树 WORKTREES ==================== */}
        {tab === "worktrees" && (
          <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
            <div
              style={{
                padding: 14,
                borderRadius: 8,
                background: "var(--bg-panel)",
                border: "1px solid var(--border-subtle)",
                display: "flex",
                flexDirection: "column",
                gap: 10,
              }}
            >
              <div style={{ fontWeight: 600 }}>
                新增并行工作树 (在同一仓库下免切分支同时开发多个任务)
              </div>
              <div className="toolbox-form-grid">
                <div style={{ display: "flex", gap: 6, minWidth: 0 }}>
                  <input
                    type="text"
                    style={{ flex: 1, minWidth: 0 }}
                    value={wtPath}
                    onChange={(e) => setWtPath(e.target.value)}
                    placeholder="选择或输入新工作树存放目录路径..."
                  />
                  <button
                    className="btn"
                    onClick={async () => {
                      const dir = await gitApi.pickDirectory("选择新工作树存放文件夹");
                      if (dir) setWtPath(dir);
                    }}
                  >
                    浏览...
                  </button>
                </div>
                {wtNewBranch ? (
                  <input
                    type="text"
                    value={wtBranch}
                    onChange={(e) => setWtBranch(e.target.value)}
                    placeholder="要创建的新分支名称..."
                  />
                ) : (
                  <select value={wtBranch} onChange={(e) => setWtBranch(e.target.value)}>
                    <option value="">选择已有分支...</option>
                    {branches
                      .filter((b) => !b.isRemote)
                      .map((b) => (
                        <option key={b.name} value={b.name}>
                          {b.name}
                        </option>
                      ))}
                  </select>
                )}
                <button
                  className="btn-primary"
                  style={{ justifyContent: "center" }}
                  onClick={async () => {
                    if (!wtPath.trim() || !wtBranch.trim()) {
                      onToast("error", "请填写新工作树目录与分支名称");
                      return;
                    }
                    try {
                      await gitApi.addWorktree(repoPath, wtPath, wtBranch, wtNewBranch);
                      onImportWorktreeAsRepo(wtPath);
                      setWtPath("");
                      setWtBranch("");
                      onToast("success", "已创建工作树并自动加入左侧多仓库列表");
                      loadSectionData();
                    } catch (err) {
                      onToast("error", extractErrorMessage(err));
                    }
                  }}
                >
                  <Plus size={14} /> 创建工作树
                </button>
              </div>

              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
                <label style={{ display: "flex", alignItems: "center", gap: 6, cursor: "pointer" }}>
                  <input
                    type="checkbox"
                    checked={wtNewBranch}
                    onChange={(e) => setWtNewBranch(e.target.checked)}
                  />
                  创建全新的分支 (-b)
                </label>
                <button
                  className="btn btn-xs"
                  onClick={async () => {
                    await gitApi.pruneWorktrees(repoPath);
                    onToast("info", "已清理失效的工作树记录");
                    loadSectionData();
                  }}
                >
                  清理失效记录 (prune)
                </button>
              </div>
            </div>

            <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              {worktrees.map((wt) => (
                <div
                  key={wt.path}
                  style={{
                    padding: "10px 12px",
                    borderRadius: 8,
                    background: "var(--bg-panel)",
                    border: "1px solid var(--border-subtle)",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: 10,
                    flexWrap: "wrap",
                  }}
                >
                  <div style={{ minWidth: 0, flex: "1 1 220px" }}>
                    <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                      <span className="mono" style={{ fontWeight: 600, wordBreak: "break-all" }}>
                        {wt.path}
                      </span>
                      {wt.isMain && <span className="badge badge-success">主工作树</span>}
                      <span className="badge badge-accent">
                        {wt.branch || (wt.detached ? "游离 HEAD" : "bare")}
                      </span>
                      <span className="mono" style={{ fontSize: 12, color: "var(--text-muted)" }}>
                        {wt.head}
                      </span>
                    </div>
                  </div>
                  <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                    <button
                      className="btn btn-xs"
                      onClick={() => onImportWorktreeAsRepo(wt.path)}
                    >
                      在多仓库栏打开
                    </button>
                    {!wt.isMain && (
                      <button
                        className="btn-danger btn-xs"
                        onClick={async () => {
                          if (!window.confirm(`确定移除工作树 ${wt.path} 吗？`)) return;
                          try {
                            await gitApi.removeWorktree(repoPath, wt.path, true);
                            onToast("info", "工作树已移除");
                            loadSectionData();
                          } catch (err) {
                            onToast("error", extractErrorMessage(err));
                          }
                        }}
                      >
                        <Trash2 size={12} /> 移除
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* ==================== 3. 子模块 SUBMODULES ==================== */}
        {tab === "submodules" && (
          <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
            <div
              style={{
                padding: 14,
                borderRadius: 8,
                background: "var(--bg-panel)",
                border: "1px solid var(--border-subtle)",
                display: "flex",
                flexDirection: "column",
                gap: 10,
              }}
            >
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
                <span style={{ fontWeight: 600 }}>子模块管理 (git submodule)</span>
                <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                  <button
                    className="btn btn-xs"
                    onClick={async () => {
                      try {
                        await gitApi.updateSubmodules(repoPath, true);
                        onToast("success", "已完成所有子模块递归初始化与更新");
                        loadSectionData();
                      } catch (err) {
                        onToast("error", extractErrorMessage(err));
                      }
                    }}
                  >
                    <RefreshCw size={12} /> 一键初始化并递归更新 (--init --recursive)
                  </button>
                  <button
                    className="btn btn-xs"
                    onClick={async () => {
                      try {
                        await gitApi.syncSubmodules(repoPath);
                        onToast("success", "已同步子模块远程 URL");
                        loadSectionData();
                      } catch (err) {
                        onToast("error", extractErrorMessage(err));
                      }
                    }}
                  >
                    同步 URL (sync)
                  </button>
                </div>
              </div>

              <div className="toolbox-form-grid">
                <input
                  type="text"
                  value={subUrl}
                  onChange={(e) => setSubUrl(e.target.value)}
                  placeholder="子模块远程 Git URL..."
                />
                <input
                  type="text"
                  value={subPath}
                  onChange={(e) => setSubPath(e.target.value)}
                  placeholder="存放相对路径 (如 libs/core)"
                />
                <button
                  className="btn-primary"
                  style={{ justifyContent: "center" }}
                  onClick={async () => {
                    if (!subUrl.trim()) {
                      onToast("error", "请输入子模块仓库地址");
                      return;
                    }
                    try {
                      await gitApi.addSubmodule(repoPath, subUrl, subPath);
                      setSubUrl("");
                      setSubPath("");
                      onToast("success", "子模块添加成功");
                      loadSectionData();
                      onRefreshAll();
                    } catch (err) {
                      onToast("error", extractErrorMessage(err));
                    }
                  }}
                >
                  <Plus size={14} /> 添加子模块
                </button>
              </div>
            </div>

            {submodules.length === 0 ? (
              <div style={{ padding: 26, textAlign: "center", color: "var(--text-muted)" }}>
                当前仓库未包含任何子模块
              </div>
            ) : (
              submodules.map((sm) => (
                <div
                  key={sm.path}
                  style={{
                    padding: "10px 12px",
                    borderRadius: 8,
                    background: "var(--bg-panel)",
                    border: "1px solid var(--border-subtle)",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: 10,
                    flexWrap: "wrap",
                  }}
                >
                  <div style={{ minWidth: 0, flex: "1 1 200px" }}>
                    <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                      <span style={{ fontWeight: 600 }}>{sm.path}</span>
                      <span className="badge badge-accent mono">{sm.hash}</span>
                      <span className="badge badge-neutral">{sm.status}</span>
                    </div>
                    {sm.url && (
                      <div className="mono truncate" style={{ fontSize: 11.5, color: "var(--text-muted)", marginTop: 3 }}>
                        {sm.url}
                      </div>
                    )}
                  </div>
                  <button
                    className="btn btn-xs"
                    onClick={() => onImportWorktreeAsRepo(`${repoPath}/${sm.path}`)}
                  >
                    作为独立仓库打开
                  </button>
                </div>
              ))
            )}
          </div>
        )}

        {/* ==================== 4. 二分排错向导 BISECT ==================== */}
        {tab === "bisect" && (
          <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
            <div
              style={{
                padding: 14,
                borderRadius: 8,
                background: "var(--bg-panel)",
                border: "1px solid var(--border-subtle)",
                display: "flex",
                flexDirection: "column",
                gap: 12,
              }}
            >
              <div style={{ fontWeight: 600, fontSize: 14 }}>
                可视化二分查找排错向导 (git bisect)
              </div>
              <div style={{ color: "var(--text-secondary)" }}>
                当代码库在几十上百次提交后突然出现某个隐蔽 Bug 时，二分查找只需约 log₂(N) 步即可自动检出中间提交，帮您精准揪出引入 Bug 的那一次提交！
              </div>

              <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
                <button
                  className="btn-primary"
                  onClick={async () => {
                    try {
                      const out = await gitApi.bisectAction(repoPath, "start", "");
                      setBisectOutput(
                        out ||
                          "已启动二分查找模式！请先标记一个已知有 Bug 的版本和已知正常的旧版本。"
                      );
                      onRefreshAll();
                    } catch (err) {
                      onToast("error", extractErrorMessage(err));
                    }
                  }}
                >
                  1. 启动二分排错 (bisect start)
                </button>

                <input
                  type="text"
                  value={bisectRef}
                  onChange={(e) => setBisectRef(e.target.value)}
                  placeholder="可选指定 Hash/Tag (留空表示当前检出版本)"
                  style={{ flex: "1 1 200px", maxWidth: 280, minWidth: 140 }}
                />

                <button
                  className="btn"
                  style={{ color: "var(--success)", borderColor: "var(--success)" }}
                  onClick={async () => {
                    try {
                      const out = await gitApi.bisectAction(repoPath, "good", bisectRef);
                      setBisectRef("");
                      setBisectOutput(out);
                      onRefreshAll();
                    } catch (err) {
                      onToast("error", extractErrorMessage(err));
                    }
                  }}
                >
                  标记为正常 (Good)
                </button>

                <button
                  className="btn-danger"
                  onClick={async () => {
                    try {
                      const out = await gitApi.bisectAction(repoPath, "bad", bisectRef);
                      setBisectRef("");
                      setBisectOutput(out);
                      onRefreshAll();
                    } catch (err) {
                      onToast("error", extractErrorMessage(err));
                    }
                  }}
                >
                  标记为有缺陷 (Bad)
                </button>

                <button
                  className="btn"
                  onClick={async () => {
                    try {
                      const out = await gitApi.bisectAction(repoPath, "skip", bisectRef);
                      setBisectOutput(out);
                      onRefreshAll();
                    } catch (err) {
                      onToast("error", extractErrorMessage(err));
                    }
                  }}
                >
                  跳过此版本 (Skip)
                </button>

                <button
                  className="btn"
                  onClick={async () => {
                    try {
                      const out = await gitApi.bisectAction(repoPath, "reset", "");
                      setBisectOutput(out || "已结束二分查找并恢复原分支。");
                      onRefreshAll();
                    } catch (err) {
                      onToast("error", extractErrorMessage(err));
                    }
                  }}
                >
                  结束排错并复位 (Bisect Reset)
                </button>
              </div>

              {bisectOutput && (
                <pre
                  className="mono"
                  style={{
                    padding: 12,
                    borderRadius: 6,
                    background: "var(--bg-app)",
                    border: "1px solid var(--border-subtle)",
                    whiteSpace: "pre-wrap",
                    wordBreak: "break-word",
                    fontSize: 12,
                  }}
                >
                  {bisectOutput}
                </pre>
              )}
            </div>
          </div>
        )}

        {/* ==================== 5. 远程源(含账号密码) / 配置 / .GITIGNORE / 归档与维护 ==================== */}
        {tab === "settings" && (
          <div className="toolbox-settings-grid">
            {/* 左列：远程仓库源及账号密码配置 + 仓库归档瘦身 */}
            <div style={{ display: "flex", flexDirection: "column", gap: 14, minWidth: 0 }}>
              <div
                style={{
                  padding: 14,
                  borderRadius: 8,
                  background: "var(--bg-panel)",
                  border: "1px solid var(--border-subtle)",
                  display: "flex",
                  flexDirection: "column",
                  gap: 10,
                  minWidth: 0,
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
                  <div style={{ display: "flex", alignItems: "center", gap: 6, fontWeight: 600 }}>
                    <Globe size={15} color="var(--accent)" />
                    <span>
                      {tr(
                        "远程源管理与多平台同步推送绑定 (git remote)",
                        "Multi-Remote Binding & Auth (git remote)"
                      )}
                    </span>
                    {remotes.length > 0 && (
                      <span className="badge badge-accent">
                        {tr(
                          `已绑定 ${boundRemotes.length}/${remotes.length} 源`,
                          `${boundRemotes.length}/${remotes.length} Bound`
                        )}
                      </span>
                    )}
                  </div>
                  <div style={{ display: "flex", gap: 5, flexWrap: "wrap" }}>
                    {onOpenAccountManager && (
                      <button
                        type="button"
                        className="btn btn-xs"
                        onClick={() => onOpenAccountManager(effectiveTbPlat)}
                      >
                        <KeyRound size={12} color="var(--accent)" />
                        {tr("平台账号统一管理", "Platform Accounts")}
                        {platformAccounts.length > 0 ? ` (${platformAccounts.length})` : ""}
                      </button>
                    )}
                    {onOpenRemoteModal && (
                      <button className="btn btn-xs" onClick={onOpenRemoteModal}>
                        <Plus size={12} /> {tr("批量绑定多平台...", "Batch Bind...")}
                      </button>
                    )}
                  </div>
                </div>

                {remotes.length > 0 && (
                  <div
                    style={{
                      padding: "8px 10px",
                      borderRadius: 6,
                      background:
                        boundRemotes.length > 1 ? "var(--accent-soft)" : "var(--bg-app)",
                      border:
                        boundRemotes.length > 1
                          ? "1px solid var(--accent)"
                          : "1px solid var(--border-subtle)",
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      gap: 8,
                      flexWrap: "wrap",
                      fontSize: 12,
                    }}
                  >
                    <span>
                      {boundRemotes.length > 1
                        ? tr(
                            `已绑定 ${boundRemotes.length} 个同步推送平台：${boundRemotes
                              .map((r) => r.name)
                              .join("、")}`,
                            `Simultaneous push bound to: ${boundRemotes
                              .map((r) => r.name)
                              .join(", ")}`
                          )
                        : tr(
                            "可为当前仓库绑定多个远程平台，点击推送时自动多端同步",
                            "Bind multiple remotes to push to multiple platforms simultaneously"
                          )}
                    </span>
                    <div style={{ display: "flex", gap: 5, flexWrap: "wrap" }}>
                      {remotes.length > 1 && boundRemotes.length < remotes.length && (
                        <button
                          type="button"
                          className="btn btn-xs"
                          onClick={async () => {
                            try {
                              await gitApi.setBoundPushRemotes(
                                repoPath,
                                remotes.map((r) => r.name)
                              );
                              onToast("success", "已绑定全部远程源参与同时推送");
                              onRefreshAll();
                            } catch (err) {
                              onToast("error", extractErrorMessage(err));
                            }
                          }}
                        >
                          {tr("全部绑定", "Bind All")}
                        </button>
                      )}
                      <button
                        type="button"
                        className="btn-primary btn-xs"
                        disabled={syncPushingNow || boundRemotes.length === 0}
                        onClick={async () => {
                          setSyncPushingNow(true);
                          try {
                            const res = await gitApi.pushToMultipleRemotes(
                              repoPath,
                              boundRemotes.map((r) => r.name),
                              currentBranch || "",
                              "",
                              false,
                              pushTags
                            );
                            onRefreshAll();
                            onToast(res.failed === 0 ? "success" : "error", res.summary);
                          } catch (err) {
                            onToast("error", extractErrorMessage(err));
                          } finally {
                            setSyncPushingNow(false);
                          }
                        }}
                      >
                        <ArrowUpFromLine size={11} />
                        {syncPushingNow
                          ? tr("同步推送中...", "Pushing...")
                          : tr(
                              `立即同步推送 (${boundRemotes.length} 源)`,
                              `Sync Push (${boundRemotes.length})`
                            )}
                      </button>
                    </div>
                  </div>
                )}

                {/* 新增远程源（支持选择平台自动带出账号、多账号下拉选择与手动输入） */}
                <div
                  style={{
                    padding: 10,
                    borderRadius: 6,
                    background: "var(--bg-app)",
                    border: "1px solid var(--border-subtle)",
                    display: "flex",
                    flexDirection: "column",
                    gap: 8,
                    minWidth: 0,
                  }}
                >
                  <div style={{ display: "flex", alignItems: "center", gap: 4, flexWrap: "wrap" }}>
                    <span style={{ fontSize: 11, color: "var(--text-muted)" }}>
                      {tr("快捷平台：", "Presets:")}
                    </span>
                    {["origin", "github", "gitee", "gitlab", "gitea", "codeup", "gitcode", "backup"].map((preset) => {
                      const used = remotes.some((r) => r.name === preset);
                      return (
                        <button
                          key={preset}
                          type="button"
                          className="btn btn-xs"
                          style={{ opacity: used ? 0.55 : 1 }}
                          onClick={() => {
                            const nextName = used ? `${preset}-2` : preset;
                            setNewRemoteName(nextName);
                            const plat = detectPlatformFromUrlOrName(
                              newRemoteUrl,
                              preset,
                              platformAccounts
                            );
                            setNewRemotePlatform(plat);
                            applyTbPlatformAutoFill(plat, newRemoteUrl);
                          }}
                        >
                          {preset}
                        </button>
                      );
                    })}
                  </div>
                  <div style={{ display: "grid", gridTemplateColumns: "86px 128px minmax(0, 1fr)", gap: 6 }}>
                    <input
                      type="text"
                      value={newRemoteName}
                      onChange={(e) => {
                        const v = e.target.value;
                        setNewRemoteName(v);
                        const plat = detectPlatformFromUrlOrName(newRemoteUrl, v, platformAccounts);
                        if (plat && (newRemoteAutoFilled || (!newRemoteUser.trim() && !newRemotePass))) {
                          setNewRemotePlatform(plat);
                          applyTbPlatformAutoFill(plat, newRemoteUrl);
                        }
                      }}
                      placeholder="如 gitee"
                    />
                    <select
                      value={normalizePlatformKey(newRemotePlatform)}
                      onChange={(e) => {
                        const val = e.target.value;
                        setNewRemotePlatform(val);
                        const resolved =
                          normalizePlatformKey(val) ||
                          detectPlatformFromUrlOrName(newRemoteUrl, newRemoteName, platformAccounts);
                        applyTbPlatformAutoFill(resolved, newRemoteUrl);
                      }}
                    >
                      <option value="">
                        {effectiveTbPlat ? tr(`自动: ${effectiveTbPlat}`, `Auto: ${effectiveTbPlat}`) : tr("选择平台", "Platform")}
                      </option>
                      {PLATFORM_CATALOG.map((p) => (
                        <option key={p.key} value={p.key}>
                          {p.key === "Custom" ? tr("自建/其他", "Custom") : p.key}
                        </option>
                      ))}
                    </select>
                    <input
                      type="text"
                      value={newRemoteUrl}
                      onChange={(e) => {
                        const v = e.target.value;
                        setNewRemoteUrl(v);
                        const urlPlat = detectPlatformFromUrlOrName(v, "", platformAccounts);
                        if (urlPlat) {
                          setNewRemotePlatform(urlPlat);
                          if (newRemoteAutoFilled || (!newRemoteUser.trim() && !newRemotePass)) {
                            applyTbPlatformAutoFill(urlPlat, v);
                          }
                        }
                      }}
                      placeholder="https://... 或 git@github.com:..."
                    />
                  </div>

                  {tbMatchedAccounts.length > 0 && (
                    <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                      <span style={{ fontSize: 11.5, color: "var(--accent)" }}>
                        {tbMatchedAccounts.length > 1
                          ? tr(
                              `${effectiveTbPlat} 已存 ${tbMatchedAccounts.length} 个账号，请选择：`,
                              `Select ${effectiveTbPlat} account:`
                            )
                          : tr(`已匹配 ${effectiveTbPlat} 账号：`, `${effectiveTbPlat} account:`)}
                      </span>
                      <select
                        style={{ flex: 1, minWidth: 150, padding: "3px 7px", fontSize: 11.5 }}
                        value={
                          newRemoteAccId ||
                          (newRemoteAutoFilled && tbMatchedAccounts[0]
                            ? tbMatchedAccounts[0].id
                            : "__manual__")
                        }
                        onChange={(e) => {
                          const val = e.target.value;
                          if (val === "__manual__") {
                            setNewRemoteAccId("__manual__");
                            if (newRemoteAutoFilled) {
                              setNewRemoteUser("");
                              setNewRemotePass("");
                            }
                            setNewRemoteAutoFilled(false);
                            return;
                          }
                          const picked = platformAccounts.find((a) => a.id === val);
                          if (picked) {
                            setNewRemoteAccId(picked.id);
                            setNewRemoteUser(picked.username);
                            setNewRemotePass(picked.password);
                            setNewRemoteAutoFilled(true);
                          }
                        }}
                      >
                        {tbMatchedAccounts.map((acc) => (
                          <option key={acc.id} value={acc.id}>
                            {formatPlatformAccountOption(acc, tr)}
                          </option>
                        ))}
                        <option value="__manual__">
                          {tr("✎ 手动输入新账号...", "✎ Enter manually...")}
                        </option>
                      </select>
                    </div>
                  )}

                  <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr) minmax(0, 1fr) auto", gap: 6 }}>
                    <input
                      type="text"
                      value={newRemoteUser}
                      onChange={(e) => {
                        setNewRemoteUser(e.target.value);
                        setNewRemoteAccId("__manual__");
                        setNewRemoteAutoFilled(false);
                      }}
                      placeholder="账号 (私有库选填)"
                    />
                    <div style={{ display: "flex", gap: 4, minWidth: 0 }}>
                      <input
                        type={showNewPass ? "text" : "password"}
                        style={{ flex: 1, minWidth: 0 }}
                        value={newRemotePass}
                        onChange={(e) => {
                          setNewRemotePass(e.target.value);
                          setNewRemoteAccId("__manual__");
                          setNewRemoteAutoFilled(false);
                        }}
                        placeholder="密码 / Token"
                      />
                      <button
                        type="button"
                        className="btn-ghost"
                        style={{ padding: "2px 5px" }}
                        onClick={() => setShowNewPass((s) => !s)}
                      >
                        {showNewPass ? <EyeOff size={13} /> : <Eye size={13} />}
                      </button>
                    </div>
                    <button
                      className="btn-primary"
                      onClick={async () => {
                        if (!newRemoteName.trim() || !newRemoteUrl.trim()) return;
                        try {
                          const targetName = newRemoteName.trim();
                          await gitApi.addRemoteWithOptions(
                            repoPath,
                            targetName,
                            newRemoteUrl.trim(),
                            newRemoteUser,
                            newRemotePass,
                            newRemoteSyncPush
                          );
                          setNewRemoteUrl("");
                          setNewRemoteUser("");
                          setNewRemotePass("");
                          setNewRemoteAccId("");
                          setNewRemoteAutoFilled(false);
                          onToast(
                            "success",
                            newRemoteSyncPush
                              ? `已添加并绑定同步推送远程源 ${targetName}`
                              : `已添加远程源 ${targetName}`
                          );
                          onRefreshAll();
                        } catch (err) {
                          onToast("error", extractErrorMessage(err));
                        }
                      }}
                    >
                      添加
                    </button>
                  </div>
                  <label
                    style={{
                      display: "inline-flex",
                      alignItems: "center",
                      gap: 6,
                      fontSize: 11.5,
                      color: "var(--text-secondary)",
                      cursor: "pointer",
                    }}
                  >
                    <input
                      type="checkbox"
                      checked={newRemoteSyncPush}
                      onChange={(e) => setNewRemoteSyncPush(e.target.checked)}
                    />
                    {tr(
                      "绑定到多源同步推送（推送代码时同时推送到该平台）",
                      "Bind for simultaneous multi-remote push"
                    )}
                  </label>
                </div>

                {remotes.map((r) => {
                  const isEditing = editingRemote === r.name;
                  return (
                    <div
                      key={r.name}
                      style={{
                        padding: "10px 12px",
                        borderRadius: 6,
                        background: "var(--bg-elevated)",
                        border: isEditing
                          ? "1px solid var(--accent)"
                          : "1px solid var(--border-subtle)",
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
                          gap: 8,
                          flexWrap: "wrap",
                        }}
                      >
                        <div style={{ minWidth: 0, flex: "1 1 160px" }}>
                          <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                            <label
                              onClick={async (e) => {
                                e.preventDefault();
                                const curBound = r.syncPush !== false;
                                try {
                                  await gitApi.setRemoteSyncPush(repoPath, r.name, !curBound);
                                  onToast(
                                    "success",
                                    !curBound
                                      ? `已将 ${r.name} 绑定到同时推送列表`
                                      : `已将 ${r.name} 移出同时推送列表`
                                  );
                                  onRefreshAll();
                                } catch (err) {
                                  onToast("error", extractErrorMessage(err));
                                }
                              }}
                              style={{
                                display: "inline-flex",
                                alignItems: "center",
                                gap: 4,
                                padding: "1px 7px",
                                borderRadius: 999,
                                cursor: "pointer",
                                fontSize: 11,
                                fontWeight: 600,
                                background:
                                  r.syncPush !== false
                                    ? "var(--success-soft)"
                                    : "var(--bg-hover)",
                                color:
                                  r.syncPush !== false
                                    ? "var(--success)"
                                    : "var(--text-muted)",
                              }}
                              title="点击切换是否绑定参与多远程源同时推送"
                            >
                              <input
                                type="checkbox"
                                checked={r.syncPush !== false}
                                onChange={() => {}}
                                style={{ accentColor: "var(--success)" }}
                              />
                              {r.syncPush !== false ? tr("同步推送", "Sync") : tr("未绑定", "Off")}
                            </label>
                            <span style={{ fontWeight: 600 }}>{r.name}</span>
                            <span className="badge badge-accent">
                              {inferPlatformLabel(r.pushUrl || r.fetchUrl, r.platform)}
                            </span>
                            {r.authMode === "ssh" ? (
                              <span className="badge badge-purple">SSH</span>
                            ) : r.username || r.hasPassword ? (
                              <span className="badge badge-success">
                                账号: {r.username || "已存令牌"}
                              </span>
                            ) : (
                              <span className="badge badge-warning">未配账号</span>
                            )}
                          </div>
                          <div
                            className="mono truncate"
                            style={{ fontSize: 11.5, color: "var(--text-secondary)" }}
                            title={r.fetchUrl}
                          >
                            {r.fetchUrl}
                          </div>
                        </div>

                        <div style={{ display: "flex", gap: 5, flexWrap: "wrap" }}>
                          <button
                            className="btn btn-xs"
                            disabled={testingRemote === r.name}
                            onClick={async () => {
                              setTestingRemote(r.name);
                              try {
                                const msg = await gitApi.testRemoteAuth(
                                  repoPath,
                                  r.name,
                                  isEditing ? editRemoteUser : "",
                                  isEditing ? editRemotePass : ""
                                );
                                onToast("success", msg);
                              } catch (err) {
                                onToast("error", extractErrorMessage(err));
                              } finally {
                                setTestingRemote(null);
                              }
                            }}
                            title="测试远程仓库连接与账号密码认证"
                          >
                            <Wifi size={11} />
                            {testingRemote === r.name ? "检测中" : "测试"}
                          </button>

                          <button
                            className="btn btn-xs"
                            onClick={() => {
                              if (isEditing) {
                                setEditingRemote(null);
                              } else {
                                setEditingRemote(r.name);
                                setEditRemoteUrl(r.fetchUrl);
                                setEditRemoteUser(r.username || "");
                                setEditRemotePass("");
                                setShowEditPass(false);
                              }
                            }}
                          >
                            <KeyRound size={11} />
                            {isEditing ? "收起" : "账号与地址"}
                          </button>

                          <button
                            className="btn-danger btn-xs"
                            onClick={async () => {
                              if (!window.confirm(`确定移除远程源 ${r.name} 吗？`)) return;
                              try {
                                await gitApi.removeRemote(repoPath, r.name);
                                onToast("info", "远程源已移除");
                                onRefreshAll();
                              } catch (err) {
                                onToast("error", extractErrorMessage(err));
                              }
                            }}
                          >
                            删除
                          </button>
                        </div>
                      </div>

                      {isEditing && (
                        <div
                          style={{
                            paddingTop: 8,
                            borderTop: "1px solid var(--border-subtle)",
                            display: "flex",
                            flexDirection: "column",
                            gap: 8,
                          }}
                        >
                          <div className="form-field">
                            <label>远程地址 (URL)</label>
                            <input
                              type="text"
                              value={editRemoteUrl}
                              onChange={(e) => setEditRemoteUrl(e.target.value)}
                            />
                          </div>

                          <div
                            style={{
                              display: "grid",
                              gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))",
                              gap: 8,
                            }}
                          >
                            <div className="form-field">
                              <label>账号 (用户名 / 邮箱)</label>
                              <input
                                type="text"
                                value={editRemoteUser}
                                onChange={(e) => setEditRemoteUser(e.target.value)}
                                placeholder="私有仓库账号"
                              />
                            </div>
                            <div className="form-field">
                              <label>
                                密码 / 访问令牌{r.hasPassword ? " (已保存)" : ""}
                              </label>
                              <div style={{ display: "flex", gap: 4, minWidth: 0 }}>
                                <input
                                  type={showEditPass ? "text" : "password"}
                                  style={{ flex: 1, minWidth: 0 }}
                                  value={editRemotePass}
                                  onChange={(e) => setEditRemotePass(e.target.value)}
                                  placeholder={
                                    r.hasPassword
                                      ? "留空保持原密码，输入可覆盖"
                                      : "密码或个人访问令牌 Token"
                                  }
                                />
                                <button
                                  type="button"
                                  className="btn-ghost"
                                  onClick={() => setShowEditPass((s) => !s)}
                                >
                                  {showEditPass ? <EyeOff size={13} /> : <Eye size={13} />}
                                </button>
                              </div>
                            </div>
                          </div>

                          <div
                            style={{
                              display: "flex",
                              justifyContent: "flex-end",
                              gap: 6,
                              flexWrap: "wrap",
                            }}
                          >
                            {(r.username || r.hasPassword) && (
                              <button
                                className="btn btn-xs"
                                onClick={async () => {
                                  try {
                                    await gitApi.clearRemoteAuth(repoPath, r.name);
                                    setEditRemoteUser("");
                                    setEditRemotePass("");
                                    onToast("info", `已清除 ${r.name} 的账号密码`);
                                    onRefreshAll();
                                  } catch (err) {
                                    onToast("error", extractErrorMessage(err));
                                  }
                                }}
                              >
                                清除凭证
                              </button>
                            )}
                            <button
                              className="btn-primary btn-xs"
                              onClick={async () => {
                                try {
                                  if (
                                    editRemoteUrl.trim() &&
                                    editRemoteUrl.trim() !== r.fetchUrl
                                  ) {
                                    await gitApi.setRemoteURL(
                                      repoPath,
                                      r.name,
                                      editRemoteUrl.trim()
                                    );
                                  }
                                  await gitApi.saveRemoteAuth(
                                    repoPath,
                                    r.name,
                                    editRemoteUser,
                                    editRemotePass
                                  );
                                  setEditRemotePass("");
                                  onToast("success", `已保存远程源 ${r.name} 配置`);
                                  onRefreshAll();
                                } catch (err) {
                                  onToast("error", extractErrorMessage(err));
                                }
                              }}
                            >
                              保存地址与账号密码
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>

              {/* 导出源码包与仓库瘦身 */}
              <div
                style={{
                  padding: 14,
                  borderRadius: 8,
                  background: "var(--bg-panel)",
                  border: "1px solid var(--border-subtle)",
                  display: "flex",
                  flexDirection: "column",
                  gap: 10,
                }}
              >
                <div style={{ fontWeight: 600 }}>归档导出与仓库压缩维护</div>
                <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                  <button
                    className="btn"
                    onClick={async () => {
                      try {
                        const saved = await gitApi.exportArchiveZip(repoPath, "HEAD");
                        if (saved) {
                          onToast("success", `源码压缩包已导出至: ${saved}`);
                        }
                      } catch (err) {
                        onToast("error", extractErrorMessage(err));
                      }
                    }}
                  >
                    <FolderArchive size={14} color="var(--accent)" /> 导出纯净源码 ZIP (git archive)
                  </button>

                  <button
                    className="btn"
                    onClick={async () => {
                      try {
                        await gitApi.runMaintenanceGC(repoPath, false);
                        onToast("success", "仓库对象垃圾回收与压缩优化完成 (git gc)");
                      } catch (err) {
                        onToast("error", extractErrorMessage(err));
                      }
                    }}
                  >
                    <Sparkles size={14} color="var(--success)" /> 仓库垃圾回收瘦身 (git gc)
                  </button>
                </div>
              </div>

              {/* .gitignore 在线编辑器 */}
              <div
                style={{
                  padding: 14,
                  borderRadius: 8,
                  background: "var(--bg-panel)",
                  border: "1px solid var(--border-subtle)",
                  display: "flex",
                  flexDirection: "column",
                  gap: 8,
                }}
              >
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                  <span style={{ fontWeight: 600 }}>.gitignore 忽略规则可视化编辑</span>
                  <button
                    className="btn-primary btn-xs"
                    onClick={async () => {
                      try {
                        await gitApi.saveGitIgnore(repoPath, gitignoreContent);
                        onToast("success", ".gitignore 已保存");
                        onRefreshAll();
                      } catch (err) {
                        onToast("error", extractErrorMessage(err));
                      }
                    }}
                  >
                    <Save size={12} /> 保存 .gitignore
                  </button>
                </div>
                <textarea
                  className="mono"
                  rows={8}
                  value={gitignoreContent}
                  onChange={(e) => setGitignoreContent(e.target.value)}
                  placeholder="# 每行一条忽略规则，例如 node_modules/ 或 bin/"
                />
              </div>
            </div>

            {/* 右列：本地与全局 Git Config 表单 */}
            <div
              style={{
                padding: 14,
                borderRadius: 8,
                background: "var(--bg-panel)",
                border: "1px solid var(--border-subtle)",
                display: "flex",
                flexDirection: "column",
                gap: 10,
                minWidth: 0,
              }}
            >
              <div style={{ fontWeight: 600 }}>Git 参数可视化配置 (当前仓库 Local / 全局 Global)</div>
              {configs.map((cfg, idx) => (
                <div
                  key={`${cfg.scope}-${cfg.key}`}
                  className="toolbox-config-row"
                >
                  <span
                    className={`badge ${
                      cfg.scope === "local" ? "badge-accent" : "badge-purple"
                    }`}
                    style={{ justifyContent: "center" }}
                  >
                    {cfg.scope === "local" ? "当前库" : "全局"}
                  </span>
                  <span className="mono truncate" style={{ fontSize: 12 }} title={cfg.key}>
                    {cfg.key}
                  </span>
                  <input
                    type="text"
                    style={{ width: "100%", minWidth: 0 }}
                    value={cfg.value}
                    onChange={(e) => {
                      const val = e.target.value;
                      setConfigs((prev) =>
                        prev.map((c, i) => (i === idx ? { ...c, value: val } : c))
                      );
                    }}
                    placeholder="未设置"
                  />
                  <button
                    className="btn btn-xs"
                    onClick={async () => {
                      try {
                        await gitApi.setGitConfig(repoPath, cfg.scope, cfg.key, cfg.value);
                        onToast("success", `已保存 [${cfg.scope}] ${cfg.key}`);
                      } catch (err) {
                        onToast("error", extractErrorMessage(err));
                      }
                    }}
                  >
                    保存
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
