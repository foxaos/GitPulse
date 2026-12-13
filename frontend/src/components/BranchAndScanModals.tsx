import React, { useEffect, useState } from "react";
import {
  X,
  FolderSearch,
  CheckCircle2,
  Loader2,
  Globe,
  KeyRound,
  Eye,
  EyeOff,
  Wifi,
  Trash2,
  Plus,
  GitBranch,
  GitCompare,
  GitPullRequest,
  ExternalLink,
  Copy,
  ArrowUpFromLine,
  FileCode2,
} from "lucide-react";
import type {
  BranchCompareResult,
  BranchInfo,
  FileDiffResult,
  MultiPushResult,
  PullRequestInfo,
  RemoteBindInput,
  RemoteInfo,
  RemotePushDetail,
  ScanProgressEvent,
} from "../types/git";
import { gitApi, extractErrorMessage } from "../services/api";
import { DiffViewer } from "./DiffViewer";
import { useI18n } from "../i18n";

/* ==================== 1. 批量扫描多仓库实时进度弹窗 ==================== */
export const ScanProgressModal: React.FC<{
  open: boolean;
  progress: ScanProgressEvent | null;
  importedNames: string[];
  onClose: () => void;
}> = ({ open, progress, importedNames, onClose }) => {
  const { tr } = useI18n();
  if (!open || !progress) return null;

  const isDone = progress.phase === "done";
  const isImporting = progress.phase === "importing";
  const pct =
    isDone
      ? 100
      : isImporting && progress.total > 0
      ? Math.min(100, Math.round((progress.current / progress.total) * 100))
      : 0;

  return (
    <div className="modal-backdrop" onClick={isDone ? onClose : undefined}>
      <div
        className="modal-card"
        style={{ width: 520 }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="modal-header">
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            {isDone ? (
              <CheckCircle2 size={18} color="var(--success)" />
            ) : (
              <Loader2 size={18} color="var(--accent)" className="spin" />
            )}
            <span>
              {isDone
                ? "工作空间仓库扫描已完成"
                : progress.phase === "discovering"
                ? "正在扫描目录检索 Git 仓库..."
                : "正在批量读取并导入 Git 仓库..."}
            </span>
          </div>
          {isDone && (
            <button className="btn-ghost" onClick={onClose}>
              <X size={16} />
            </button>
          )}
        </div>

        <div className="modal-body" style={{ gap: 14 }}>
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              fontSize: 12.5,
            }}
          >
            <span style={{ fontWeight: 600, color: "var(--text-primary)" }}>
              {progress.message || "正在处理..."}
            </span>
            <span className="badge badge-accent mono">
              {isImporting || isDone
                ? `${progress.current} / ${progress.total} (${pct}%)`
                : `已发现 ${progress.discoveredCount} 个`}
            </span>
          </div>

          <div className="progress-track">
            {progress.phase === "discovering" ? (
              <div className="progress-fill indeterminate" />
            ) : (
              <div className="progress-fill" style={{ width: `${pct}%` }} />
            )}
          </div>

          {progress.currentPath && (
            <div
              className="mono truncate"
              style={{
                padding: "7px 10px",
                borderRadius: 6,
                background: "var(--bg-elevated)",
                border: "1px solid var(--border-subtle)",
                fontSize: 11.5,
                color: "var(--text-secondary)",
              }}
              title={progress.currentPath}
            >
              <FolderSearch
                size={12}
                style={{ verticalAlign: "middle", marginRight: 6 }}
                color="var(--accent)"
              />
              {progress.currentPath}
            </div>
          )}

          {importedNames.length > 0 && (
            <div>
              <div
                style={{
                  fontSize: 11.5,
                  color: "var(--text-muted)",
                  marginBottom: 6,
                }}
              >
                已识别/导入的仓库 ({importedNames.length})：
              </div>
              <div
                style={{
                  maxHeight: 150,
                  overflowY: "auto",
                  padding: 8,
                  borderRadius: 6,
                  background: "var(--bg-app)",
                  border: "1px solid var(--border-subtle)",
                  display: "flex",
                  flexWrap: "wrap",
                  gap: 6,
                }}
              >
                {importedNames.map((name, idx) => (
                  <span key={`${name}-${idx}`} className="badge badge-neutral">
                    {name}
                  </span>
                ))}
              </div>
            </div>
          )}
        </div>

        <div className="modal-footer">
          <button
            className="btn-primary"
            disabled={!isDone}
            onClick={onClose}
          >
            {isDone ? "完成并查看仓库" : "正在高速扫描导入中，请稍候..."}
          </button>
        </div>
      </div>
    </div>
  );
};

/* ==================== 2. 远程源管理与多平台同步推送绑定弹窗 ==================== */
const REMOTE_NAME_PRESETS = [
  { name: "origin", label: "origin" },
  { name: "github", label: "github (GitHub)" },
  { name: "gitee", label: "gitee (Gitee)" },
  { name: "gitlab", label: "gitlab (GitLab)" },
  { name: "gitea", label: "gitea (Gitea)" },
  { name: "codeup", label: "codeup (云效)" },
  { name: "gitcode", label: "gitcode (GitCode)" },
  { name: "backup", label: "backup (备份源)" },
];

export function inferPlatformLabel(url: string, fallback?: string): string {
  const u = (url || "").trim().toLowerCase();
  if (!u) return fallback || "Git";
  if (u.includes("github")) return "GitHub";
  if (u.includes("gitee")) return "Gitee";
  if (u.includes("gitlab")) return "GitLab";
  if (u.includes("bitbucket")) return "Bitbucket";
  if (u.includes("codeberg")) return "Codeberg";
  if (u.includes("gitea")) return "Gitea";
  if (u.includes("codeup") || u.includes("aliyun")) return "Codeup";
  if (u.includes("coding.net")) return "Coding";
  if (u.includes("gitcode")) return "GitCode";
  if (u.includes("cnb.cool")) return "CNB";
  return fallback || "Git";
}

export const RemoteConfigModal: React.FC<{
  open: boolean;
  repoPath: string;
  remotes: RemoteInfo[];
  currentBranch?: string;
  pushTags?: boolean;
  onPushRejected?: (errMsg: string) => boolean;
  onClose: () => void;
  onRefreshAll: () => void;
  onToast: (type: "success" | "error" | "info", msg: string) => void;
}> = ({
  open,
  repoPath,
  remotes,
  currentBranch = "",
  pushTags = true,
  onPushRejected,
  onClose,
  onRefreshAll,
  onToast,
}) => {
  const { tr } = useI18n();
  const [addMode, setAddMode] = useState<"single" | "batch">("single");

  // 单个新增状态
  const [newName, setNewName] = useState("origin");
  const [newUrl, setNewUrl] = useState("");
  const [newUser, setNewUser] = useState("");
  const [newPass, setNewPass] = useState("");
  const [newSyncPush, setNewSyncPush] = useState(true);
  const [showNewPass, setShowNewPass] = useState(false);

  // 批量绑定多平台状态
  const [batchRows, setBatchRows] = useState<RemoteBindInput[]>([]);
  const [batchSubmitting, setBatchSubmitting] = useState(false);

  // 编辑单个已有远程源状态
  const [editingRemote, setEditingRemote] = useState<string | null>(null);
  const [editName, setEditName] = useState("");
  const [editUrl, setEditUrl] = useState("");
  const [editUser, setEditUser] = useState("");
  const [editPass, setEditPass] = useState("");
  const [showEditPass, setShowEditPass] = useState(false);

  // 连接检测与一键多源同步推送状态
  const [testingRemote, setTestingRemote] = useState<string | null>(null);
  const [testingAll, setTestingAll] = useState(false);
  const [testMap, setTestMap] = useState<
    Record<string, { ok: boolean; msg: string; ms?: number }>
  >({});
  const [syncPushing, setSyncPushing] = useState(false);
  const [lastPushResult, setLastPushResult] = useState<MultiPushResult | null>(null);

  const pickNextUnusedName = (existing: RemoteInfo[]): string => {
    const used = new Set(existing.map((r) => r.name));
    for (const p of ["origin", "gitee", "github", "gitlab", "gitea", "backup"]) {
      if (!used.has(p)) return p;
    }
    return `remote-${existing.length + 1}`;
  };

  const buildDefaultBatchRows = (existing: RemoteInfo[]): RemoteBindInput[] => {
    const used = new Set(existing.map((r) => r.name));
    const candidates = ["origin", "github", "gitee", "gitlab", "gitea"].filter(
      (n) => !used.has(n)
    );
    const first = candidates[0] || "github";
    const second = candidates[1] || "gitee";
    return [
      { name: first, url: "", username: "", password: "", syncPush: true },
      { name: second, url: "", username: "", password: "", syncPush: true },
    ];
  };

  useEffect(() => {
    if (open) {
      setNewName(pickNextUnusedName(remotes));
      setNewSyncPush(true);
      setBatchRows(buildDefaultBatchRows(remotes));
      setTestMap({});
      setLastPushResult(null);
      if (remotes.length === 1) {
        const first = remotes[0];
        setEditingRemote(first.name);
        setEditName(first.name);
        setEditUrl(first.fetchUrl);
        setEditUser(first.username || "");
        setEditPass("");
      } else {
        setEditingRemote(null);
      }
    }
  }, [open]);

  if (!open) return null;

  const boundRemotes = remotes.filter((r) => r.syncPush !== false);
  const allBound = remotes.length > 0 && boundRemotes.length === remotes.length;

  const selectForEdit = (r: RemoteInfo) => {
    setEditingRemote(r.name);
    setEditName(r.name);
    setEditUrl(r.fetchUrl);
    setEditUser(r.username || "");
    setEditPass("");
    setShowEditPass(false);
  };

  const handleToggleSync = async (r: RemoteInfo) => {
    const curBound = r.syncPush !== false;
    try {
      await gitApi.setRemoteSyncPush(repoPath, r.name, !curBound);
      onToast(
        "success",
        !curBound
          ? tr(
              `已将「${r.name}」绑定到多源同步推送列表`,
              `Bound "${r.name}" for simultaneous multi-remote push`
            )
          : tr(
              `已将「${r.name}」移出多源同步推送列表`,
              `Unbound "${r.name}" from simultaneous push`
            )
      );
      onRefreshAll();
    } catch (err) {
      onToast("error", extractErrorMessage(err));
    }
  };

  const handleBindAllOrPrimary = async (bindAll: boolean) => {
    if (remotes.length === 0) return;
    try {
      const names = bindAll
        ? remotes.map((r) => r.name)
        : [remotes.find((r) => r.name === "origin")?.name || remotes[0].name];
      await gitApi.setBoundPushRemotes(repoPath, names);
      onToast(
        "success",
        bindAll
          ? tr(
              `已一键绑定全部 ${names.length} 个远程源，推送时将同时同步所有平台`,
              `Bound all ${names.length} remotes for simultaneous push`
            )
          : tr(
              `已切换为仅推送主远程源 (${names[0]})`,
              `Switched to primary remote only (${names[0]})`
            )
      );
      onRefreshAll();
    } catch (err) {
      onToast("error", extractErrorMessage(err));
    }
  };

  const handleTestAllBound = async () => {
    if (boundRemotes.length === 0) return;
    setTestingAll(true);
    try {
      const details: RemotePushDetail[] = await gitApi.testBoundRemotes(repoPath);
      const nextMap: Record<string, { ok: boolean; msg: string; ms?: number }> = {};
      let okCnt = 0;
      for (const d of details) {
        if (d.success) okCnt++;
        nextMap[d.remote] = {
          ok: d.success,
          msg: d.success ? d.output || "连接正常" : d.error || "连接失败",
          ms: d.durationMs,
        };
      }
      setTestMap((prev) => ({ ...prev, ...nextMap }));
      onToast(
        okCnt === details.length ? "success" : "error",
        tr(
          `绑定源连通性检测完成：${okCnt} / ${details.length} 个平台可正常访问`,
          `Connectivity check complete: ${okCnt} / ${details.length} bound remotes reachable`
        )
      );
    } catch (err) {
      onToast("error", extractErrorMessage(err));
    } finally {
      setTestingAll(false);
    }
  };

  const handleSyncPushAllBound = async () => {
    if (boundRemotes.length === 0) return;
    setSyncPushing(true);
    setLastPushResult(null);
    try {
      const res = await gitApi.pushToMultipleRemotes(
        repoPath,
        boundRemotes.map((r) => r.name),
        currentBranch || "",
        "",
        false,
        pushTags
      );
      setLastPushResult(res);
      onRefreshAll();
      if (res.failed === 0) {
        onToast("success", res.summary);
      } else {
        onToast("error", res.summary);
      }
    } catch (err) {
      onToast("error", extractErrorMessage(err));
    } finally {
      setSyncPushing(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        className="modal-card"
        style={{ width: 720 }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="modal-header">
          <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
            <Globe size={16} color="var(--accent)" />
            <span>
              {tr(
                "远程源管理与多平台同时推送绑定 (git remote)",
                "Multi-Remote Binding & Simultaneous Sync (git remote)"
              )}
            </span>
            {remotes.length > 0 && (
              <span className="badge badge-accent">
                {tr(
                  `已绑定 ${boundRemotes.length} / ${remotes.length} 个推送源`,
                  `${boundRemotes.length} / ${remotes.length} Bound`
                )}
              </span>
            )}
          </div>
          <button className="btn-ghost" onClick={onClose}>
            <X size={16} />
          </button>
        </div>

        <div className="modal-body" style={{ gap: 14 }}>
          {/* 多平台同步推送绑定总控卡片 */}
          {remotes.length > 0 && (
            <div
              style={{
                padding: "11px 13px",
                borderRadius: 8,
                background:
                  boundRemotes.length > 1 ? "var(--accent-soft)" : "var(--bg-elevated)",
                border:
                  boundRemotes.length > 1
                    ? "1px solid var(--accent)"
                    : "1px solid var(--border-subtle)",
                display: "flex",
                flexDirection: "column",
                gap: 9,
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
                <div style={{ fontSize: 12.5, fontWeight: 600 }}>
                  {boundRemotes.length > 1
                    ? tr(
                        `已开启多平台同步推送：每次点击「推送 Push」或「提交并推送」将同时推送到 ${boundRemotes.length} 个远程平台`,
                        `Multi-Remote Sync Active: Pushing will simultaneously push to ${boundRemotes.length} bound platforms`
                      )
                    : tr(
                        "当前绑定 1 个远程推送源（在下方添加或勾选更多远程源，即可一键同时推送到 GitHub / Gitee / GitLab 等多个平台）",
                        "1 remote bound. Add or check multiple remotes below to push to multiple platforms simultaneously."
                      )}
                </div>

                <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                  {remotes.length > 1 && !allBound && (
                    <button
                      type="button"
                      className="btn btn-xs"
                      onClick={() => handleBindAllOrPrimary(true)}
                    >
                      {tr("一键绑定全部源", "Bind All Remotes")}
                    </button>
                  )}
                  {boundRemotes.length > 1 && (
                    <button
                      type="button"
                      className="btn btn-xs"
                      onClick={() => handleBindAllOrPrimary(false)}
                    >
                      {tr("仅保留主源", "Primary Only")}
                    </button>
                  )}
                  <button
                    type="button"
                    className="btn btn-xs"
                    disabled={testingAll || syncPushing}
                    onClick={handleTestAllBound}
                  >
                    <Wifi size={12} />
                    {testingAll
                      ? tr("检测中...", "Testing...")
                      : tr("检测绑定源连通性", "Test Bound")}
                  </button>
                  <button
                    type="button"
                    className="btn-primary btn-xs"
                    disabled={syncPushing || boundRemotes.length === 0}
                    onClick={handleSyncPushAllBound}
                    title={tr(
                      "立即将当前本地分支同时推送到所有已绑定的远程仓库平台",
                      "Immediately push current local branch to all bound remotes simultaneously"
                    )}
                  >
                    <ArrowUpFromLine size={12} />
                    {syncPushing
                      ? tr("正在并发推送...", "Pushing...")
                      : tr(
                          `立即同步推送 (${boundRemotes.length} 源)`,
                          `Sync Push Now (${boundRemotes.length})`
                        )}
                  </button>
                </div>
              </div>

              <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                <span style={{ fontSize: 11.5, color: "var(--text-secondary)" }}>
                  {tr("同步目标：", "Bound targets:")}
                </span>
                {boundRemotes.map((r) => (
                  <span key={r.name} className="badge badge-success">
                    ✓ {r.name} · {inferPlatformLabel(r.pushUrl || r.fetchUrl, r.platform)}
                  </span>
                ))}
              </div>

              {/* 多平台同步推送逐源执行反馈面板 */}
              {lastPushResult && (
                <div
                  style={{
                    marginTop: 2,
                    padding: "9px 11px",
                    borderRadius: 6,
                    background: "var(--bg-panel)",
                    border: "1px solid var(--border-subtle)",
                    display: "flex",
                    flexDirection: "column",
                    gap: 6,
                  }}
                >
                  <div
                    style={{
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      fontSize: 12,
                      fontWeight: 600,
                    }}
                  >
                    <span>
                      {tr("本次多源同步推送报告", "Multi-Remote Push Report")} (
                      {lastPushResult.succeeded}/{lastPushResult.total}{" "}
                      {tr("成功", "succeeded")})
                    </span>
                    <button
                      type="button"
                      className="btn-ghost btn-xs"
                      onClick={() => setLastPushResult(null)}
                    >
                      {tr("收起", "Dismiss")}
                    </button>
                  </div>
                  {lastPushResult.results.map((item) => (
                    <div
                      key={item.remote}
                      style={{
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "space-between",
                        gap: 8,
                        fontSize: 11.5,
                        padding: "5px 8px",
                        borderRadius: 5,
                        background: item.success
                          ? "var(--success-soft)"
                          : "var(--danger-soft)",
                        flexWrap: "wrap",
                      }}
                    >
                      <div style={{ display: "flex", alignItems: "center", gap: 7, minWidth: 0 }}>
                        <span
                          style={{
                            fontWeight: 700,
                            color: item.success ? "var(--success)" : "var(--danger)",
                          }}
                        >
                          {item.success ? "✓" : "✗"} {item.remote} ({item.platform || "Git"})
                        </span>
                        <span className="mono" style={{ color: "var(--text-secondary)" }}>
                          {item.localBranch} → {item.remote}/{item.remoteBranch}
                        </span>
                        <span style={{ color: "var(--text-muted)" }}>
                          {item.durationMs}ms
                        </span>
                      </div>
                      <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                        {item.success ? (
                          <span style={{ color: "var(--success)", fontWeight: 500 }}>
                            {tr("推送成功", "Pushed")}
                          </span>
                        ) : (
                          <>
                            <span
                              style={{
                                color: "var(--danger)",
                                maxWidth: 260,
                              }}
                              className="truncate"
                              title={item.error}
                            >
                              {item.error}
                            </span>
                            {item.nonFastForward && onPushRejected && (
                              <button
                                type="button"
                                className="btn btn-xs"
                                onClick={() => {
                                  const tag = `[NON_FAST_FORWARD::${item.localBranch}::${item.remote}::${item.remoteBranch}] ${item.error || ""}`;
                                  if (onPushRejected(tag)) {
                                    onClose();
                                  }
                                }}
                              >
                                {tr("一键处理同步", "Resolve Sync")}
                              </button>
                            )}
                          </>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* 已有远程源列表及同步绑定开关 */}
          {remotes.length === 0 ? (
            <div
              style={{
                padding: 16,
                borderRadius: 8,
                background: "var(--bg-elevated)",
                border: "1px dashed var(--border-strong)",
                color: "var(--text-secondary)",
                textAlign: "center",
              }}
            >
              {tr(
                "当前仓库尚未绑定任何远程源，请在下方添加单个或多个平台仓库地址（如 GitHub + Gitee + GitLab）。",
                "No remotes configured yet. Add one or batch-bind multiple platform repositories below."
              )}
            </div>
          ) : (
            <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              <div style={{ fontSize: 12, fontWeight: 600, color: "var(--text-secondary)" }}>
                {tr(
                  `已配置的远程源 (${remotes.length}) — 勾选「同步推送」即可将该平台加入同时推送组，每个平台独立保存账号令牌：`,
                  `Configured Remotes (${remotes.length}) — Toggle "Sync Push" to include in simultaneous push:`
                )}
              </div>
              {remotes.map((r) => {
                const isEditing = editingRemote === r.name;
                const isBound = r.syncPush !== false;
                const plat = inferPlatformLabel(r.pushUrl || r.fetchUrl, r.platform);
                const testState = testMap[r.name];

                return (
                  <div
                    key={r.name}
                    style={{
                      padding: 12,
                      borderRadius: 8,
                      background: "var(--bg-elevated)",
                      border: isEditing
                        ? "1px solid var(--accent)"
                        : isBound
                        ? "1px solid rgba(34, 197, 94, 0.38)"
                        : "1px solid var(--border-subtle)",
                      display: "flex",
                      flexDirection: "column",
                      gap: 10,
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
                      <div style={{ minWidth: 0, flex: "1 1 260px" }}>
                        <div
                          style={{
                            display: "flex",
                            alignItems: "center",
                            gap: 7,
                            flexWrap: "wrap",
                          }}
                        >
                          <label
                            onClick={(e) => {
                              e.preventDefault();
                              handleToggleSync(r);
                            }}
                            style={{
                              display: "inline-flex",
                              alignItems: "center",
                              gap: 5,
                              padding: "2px 8px",
                              borderRadius: 999,
                              cursor: "pointer",
                              fontSize: 11.5,
                              fontWeight: 600,
                              background: isBound ? "var(--success-soft)" : "var(--bg-hover)",
                              color: isBound ? "var(--success)" : "var(--text-muted)",
                              border: isBound
                                ? "1px solid rgba(34, 197, 94, 0.4)"
                                : "1px solid var(--border-subtle)",
                            }}
                            title={tr(
                              "点击切换是否将此远程源加入多平台同时推送",
                              "Toggle simultaneous push binding for this remote"
                            )}
                          >
                            <input
                              type="checkbox"
                              checked={isBound}
                              onChange={() => {}}
                              style={{ cursor: "pointer", accentColor: "var(--success)" }}
                            />
                            {isBound
                              ? tr("已绑定同步推送", "Bound for Push")
                              : tr("未绑定推送", "Unbound")}
                          </label>

                          <span style={{ fontWeight: 700, fontSize: 13.5 }}>{r.name}</span>
                          <span className="badge badge-accent">{plat}</span>

                          {r.authMode === "ssh" ? (
                            <span className="badge badge-purple">
                              {tr("SSH 密钥", "SSH Key")}
                            </span>
                          ) : r.username || r.hasPassword ? (
                            <span className="badge badge-success">
                              {tr("账号: ", "Auth: ")}
                              {r.username || tr("令牌认证", "Token")}
                            </span>
                          ) : (
                            <span className="badge badge-warning">
                              {tr("未配账号", "No Auth")}
                            </span>
                          )}

                          {testState && (
                            <span
                              className={`badge ${
                                testState.ok ? "badge-success" : "badge-danger"
                              }`}
                              title={testState.msg}
                            >
                              {testState.ok
                                ? `✓ ${tr("连接正常", "OK")}${
                                    testState.ms ? ` (${testState.ms}ms)` : ""
                                  }`
                                : `✗ ${tr("连接异常", "Failed")}`}
                            </span>
                          )}
                        </div>
                        <div
                          className="mono truncate"
                          style={{
                            fontSize: 11.5,
                            color: "var(--text-secondary)",
                            marginTop: 4,
                          }}
                          title={r.pushUrl || r.fetchUrl}
                        >
                          {r.pushUrl || r.fetchUrl}
                          {r.pushUrls && r.pushUrls.length > 1 && (
                            <span style={{ marginLeft: 6, color: "var(--accent)" }}>
                              (+{r.pushUrls.length - 1} pushUrl)
                            </span>
                          )}
                        </div>
                      </div>

                      <div style={{ display: "flex", gap: 6, flexShrink: 0, flexWrap: "wrap" }}>
                        <button
                          className="btn btn-xs"
                          disabled={testingRemote === r.name}
                          onClick={async () => {
                            setTestingRemote(r.name);
                            try {
                              const t0 = Date.now();
                              const msg = await gitApi.testRemoteAuth(
                                repoPath,
                                r.name,
                                isEditing ? editUser : "",
                                isEditing ? editPass : ""
                              );
                              setTestMap((prev) => ({
                                ...prev,
                                [r.name]: { ok: true, msg, ms: Date.now() - t0 },
                              }));
                              onToast("success", msg);
                            } catch (err) {
                              const em = extractErrorMessage(err);
                              setTestMap((prev) => ({
                                ...prev,
                                [r.name]: { ok: false, msg: em },
                              }));
                              onToast("error", em);
                            } finally {
                              setTestingRemote(null);
                            }
                          }}
                          title={tr(
                            "测试该远程仓库连接与账号密码是否有效",
                            "Test remote connection & credentials"
                          )}
                        >
                          <Wifi size={12} />
                          {testingRemote === r.name
                            ? tr("检测中...", "Testing...")
                            : tr("测试连接", "Test")}
                        </button>
                        <button
                          className="btn btn-xs"
                          onClick={() =>
                            isEditing ? setEditingRemote(null) : selectForEdit(r)
                          }
                        >
                          <KeyRound size={12} />
                          {isEditing
                            ? tr("收起", "Collapse")
                            : tr("编辑与账号", "Edit & Auth")}
                        </button>
                        <button
                          className="btn-danger btn-xs"
                          onClick={async () => {
                            if (
                              !window.confirm(
                                tr(
                                  `确定移除远程源 ${r.name} 吗？`,
                                  `Remove remote "${r.name}"?`
                                )
                              )
                            )
                              return;
                            try {
                              await gitApi.removeRemote(repoPath, r.name);
                              onToast("info", tr(`已移除远程源 ${r.name}`, `Removed remote ${r.name}`));
                              onRefreshAll();
                            } catch (err) {
                              onToast("error", extractErrorMessage(err));
                            }
                          }}
                        >
                          <Trash2 size={12} />
                        </button>
                      </div>
                    </div>

                    {isEditing && (
                      <div
                        style={{
                          paddingTop: 10,
                          borderTop: "1px solid var(--border-subtle)",
                          display: "flex",
                          flexDirection: "column",
                          gap: 10,
                        }}
                      >
                        <div
                          style={{
                            display: "grid",
                            gridTemplateColumns: "140px 1fr",
                            gap: 10,
                          }}
                        >
                          <div className="form-field">
                            <label>{tr("远程源名称", "Remote Name")}</label>
                            <input
                              type="text"
                              value={editName}
                              onChange={(e) => setEditName(e.target.value)}
                              placeholder="origin"
                            />
                          </div>
                          <div className="form-field">
                            <label>{tr("远程仓库地址 (URL)", "Remote URL")}</label>
                            <input
                              type="text"
                              value={editUrl}
                              onChange={(e) => setEditUrl(e.target.value)}
                              placeholder="https://github.com/owner/repo.git"
                            />
                          </div>
                        </div>

                        <div
                          style={{
                            display: "grid",
                            gridTemplateColumns: "1fr 1fr",
                            gap: 10,
                          }}
                        >
                          <div className="form-field">
                            <label>{tr("账号 (用户名 / 邮箱)", "Username / Email")}</label>
                            <input
                              type="text"
                              value={editUser}
                              onChange={(e) => setEditUser(e.target.value)}
                              placeholder={tr("该平台私有仓库账号", "Platform username")}
                            />
                          </div>

                          <div className="form-field">
                            <label>
                              {tr("密码 / 个人访问令牌 (Token)", "Password / Access Token")}
                              {r.hasPassword && tr(" · 已保存", " · Saved")}
                            </label>
                            <div style={{ display: "flex", gap: 4 }}>
                              <input
                                type={showEditPass ? "text" : "password"}
                                style={{ flex: 1 }}
                                value={editPass}
                                onChange={(e) => setEditPass(e.target.value)}
                                placeholder={
                                  r.hasPassword
                                    ? tr("留空保持原密码不变，输入可覆盖", "Leave blank to keep saved token")
                                    : tr("输入密码或该平台 PAT Token", "Password or PAT token")
                                }
                              />
                              <button
                                type="button"
                                className="btn-ghost"
                                onClick={() => setShowEditPass((s) => !s)}
                              >
                                {showEditPass ? <EyeOff size={14} /> : <Eye size={14} />}
                              </button>
                            </div>
                          </div>
                        </div>

                        <div
                          style={{
                            display: "flex",
                            justifyContent: "space-between",
                            alignItems: "center",
                            gap: 8,
                          }}
                        >
                          <span style={{ fontSize: 11.5, color: "var(--text-muted)" }}>
                            {tr(
                              "提示：不同远程平台（如 GitHub、Gitee、GitLab）的账号与 Token 彼此独立加密存储，互不干扰。",
                              "Tip: Each bound remote stores its own credentials independently."
                            )}
                          </span>
                          <div style={{ display: "flex", gap: 6, flexShrink: 0 }}>
                            {(r.username || r.hasPassword) && (
                              <button
                                type="button"
                                className="btn btn-xs"
                                onClick={async () => {
                                  try {
                                    await gitApi.clearRemoteAuth(repoPath, r.name);
                                    setEditUser("");
                                    setEditPass("");
                                    onToast("info", `已清除 ${r.name} 的账号密码`);
                                    onRefreshAll();
                                  } catch (err) {
                                    onToast("error", extractErrorMessage(err));
                                  }
                                }}
                              >
                                {tr("清除凭证", "Clear Auth")}
                              </button>
                            )}
                            <button
                              type="button"
                              className="btn-primary btn-xs"
                              onClick={async () => {
                                try {
                                  let targetName = r.name;
                                  const nextName = editName.trim();
                                  if (nextName && nextName !== r.name) {
                                    await gitApi.renameRemote(repoPath, r.name, nextName);
                                    targetName = nextName;
                                    setEditingRemote(nextName);
                                  }
                                  if (editUrl.trim() && editUrl.trim() !== r.fetchUrl) {
                                    await gitApi.setRemoteURL(
                                      repoPath,
                                      targetName,
                                      editUrl.trim()
                                    );
                                  }
                                  await gitApi.saveRemoteAuth(
                                    repoPath,
                                    targetName,
                                    editUser,
                                    editPass
                                  );
                                  setEditPass("");
                                  onToast(
                                    "success",
                                    tr(
                                      `已保存远程源 ${targetName} 的配置`,
                                      `Saved remote ${targetName}`
                                    )
                                  );
                                  onRefreshAll();
                                } catch (err) {
                                  onToast("error", extractErrorMessage(err));
                                }
                              }}
                            >
                              {tr("保存配置", "Save")}
                            </button>
                          </div>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {/* 新增 / 批量绑定多平台远程源 */}
          <div
            style={{
              padding: 12,
              borderRadius: 8,
              background: "var(--bg-app)",
              border: "1px solid var(--border-subtle)",
              display: "flex",
              flexDirection: "column",
              gap: 10,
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
              <div style={{ fontWeight: 600, fontSize: 12.5 }}>
                {tr(
                  "为当前仓库绑定新的远程平台源",
                  "Bind Additional Remote Platforms to This Repository"
                )}
              </div>
              <div style={{ display: "flex", gap: 4 }}>
                <button
                  type="button"
                  className={`nav-pill ${addMode === "single" ? "active" : ""}`}
                  style={{ padding: "3px 9px", fontSize: 11.5 }}
                  onClick={() => setAddMode("single")}
                >
                  {tr("单个添加", "Single Add")}
                </button>
                <button
                  type="button"
                  className={`nav-pill ${addMode === "batch" ? "active" : ""}`}
                  style={{ padding: "3px 9px", fontSize: 11.5 }}
                  onClick={() => {
                    if (batchRows.length === 0) {
                      setBatchRows(buildDefaultBatchRows(remotes));
                    }
                    setAddMode("batch");
                  }}
                >
                  {tr("批量绑定多个平台仓库", "Batch Bind Multi-Platform")}
                </button>
              </div>
            </div>

            {addMode === "single" ? (
              <>
                {/* 快捷平台命名预设胶囊 */}
                <div style={{ display: "flex", alignItems: "center", gap: 5, flexWrap: "wrap" }}>
                  <span style={{ fontSize: 11.5, color: "var(--text-muted)" }}>
                    {tr("快捷命名：", "Quick name:")}
                  </span>
                  {REMOTE_NAME_PRESETS.map((p) => {
                    const exists = remotes.some((r) => r.name === p.name);
                    return (
                      <button
                        key={p.name}
                        type="button"
                        className="btn btn-xs"
                        style={{
                          opacity: exists ? 0.55 : 1,
                          borderColor:
                            newName.trim() === p.name ? "var(--accent)" : undefined,
                          color:
                            newName.trim() === p.name ? "var(--accent)" : undefined,
                        }}
                        onClick={() =>
                          setNewName(exists ? `${p.name}-2` : p.name)
                        }
                      >
                        {p.label}
                      </button>
                    );
                  })}
                </div>

                <div style={{ display: "grid", gridTemplateColumns: "130px 1fr", gap: 8 }}>
                  <input
                    type="text"
                    value={newName}
                    onChange={(e) => setNewName(e.target.value)}
                    placeholder={tr("名称 (如 gitee)", "Name (e.g. gitee)")}
                  />
                  <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                    <input
                      type="text"
                      style={{ flex: 1 }}
                      value={newUrl}
                      onChange={(e) => setNewUrl(e.target.value)}
                      placeholder="https://github.com/... 或 https://gitee.com/... 或 git@..."
                    />
                    {newUrl.trim() && (
                      <span className="badge badge-accent" style={{ flexShrink: 0 }}>
                        {inferPlatformLabel(newUrl)}
                      </span>
                    )}
                  </div>
                </div>

                <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr auto", gap: 8 }}>
                  <input
                    type="text"
                    value={newUser}
                    onChange={(e) => setNewUser(e.target.value)}
                    placeholder={tr("该平台账号 (私有库选填)", "Username (optional)")}
                  />
                  <div style={{ display: "flex", gap: 4 }}>
                    <input
                      type={showNewPass ? "text" : "password"}
                      style={{ flex: 1 }}
                      value={newPass}
                      onChange={(e) => setNewPass(e.target.value)}
                      placeholder={tr("密码 / 访问令牌 Token (选填)", "Password / PAT (optional)")}
                    />
                    <button
                      type="button"
                      className="btn-ghost"
                      onClick={() => setShowNewPass((s) => !s)}
                    >
                      {showNewPass ? <EyeOff size={14} /> : <Eye size={14} />}
                    </button>
                  </div>
                  <button
                    type="button"
                    className="btn-primary"
                    disabled={!newName.trim() || !newUrl.trim()}
                    onClick={async () => {
                      try {
                        const addedName = newName.trim();
                        const updated = await gitApi.addRemoteWithOptions(
                          repoPath,
                          addedName,
                          newUrl.trim(),
                          newUser,
                          newPass,
                          newSyncPush
                        );
                        setNewUrl("");
                        setNewUser("");
                        setNewPass("");
                        setNewName(pickNextUnusedName(updated));
                        onToast(
                          "success",
                          newSyncPush
                            ? tr(
                                `已添加并绑定远程源 ${addedName}，推送代码时将自动同步至此平台`,
                                `Added & bound remote "${addedName}" for simultaneous push`
                              )
                            : tr(`已添加远程源 ${addedName}`, `Added remote "${addedName}"`)
                        );
                        onRefreshAll();
                      } catch (err) {
                        onToast("error", extractErrorMessage(err));
                      }
                    }}
                  >
                    <Plus size={14} /> {tr("添加远程源", "Add Remote")}
                  </button>
                </div>

                <label
                  style={{
                    display: "inline-flex",
                    alignItems: "center",
                    gap: 6,
                    fontSize: 12,
                    color: "var(--text-secondary)",
                    cursor: "pointer",
                  }}
                >
                  <input
                    type="checkbox"
                    checked={newSyncPush}
                    onChange={(e) => setNewSyncPush(e.target.checked)}
                    style={{ accentColor: "var(--accent)" }}
                  />
                  {tr(
                    "绑定到多源同步推送（本地推送代码时，自动同时推送到此远程平台仓库）",
                    "Bind for simultaneous multi-remote push (push to this platform together with other bound remotes)"
                  )}
                </label>
              </>
            ) : (
              /* 批量绑定多个平台仓库模式 */
              <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                <div style={{ fontSize: 11.5, color: "var(--text-secondary)" }}>
                  {tr(
                    "一次填写多个代码托管平台（例如 GitHub + Gitee + GitLab / 自建 Gitea），点击保存即可全部绑定到当前本地仓库实现多端同时推送：",
                    "Enter multiple remote platform URLs (e.g. GitHub + Gitee + GitLab) to bind them all at once:"
                  )}
                </div>

                {batchRows.map((row, idx) => (
                  <div
                    key={idx}
                    style={{
                      padding: 8,
                      borderRadius: 6,
                      background: "var(--bg-elevated)",
                      border: "1px solid var(--border-subtle)",
                      display: "flex",
                      flexDirection: "column",
                      gap: 6,
                    }}
                  >
                    <div
                      style={{
                        display: "grid",
                        gridTemplateColumns: "110px 1fr auto auto",
                        gap: 6,
                        alignItems: "center",
                      }}
                    >
                      <input
                        type="text"
                        value={row.name}
                        onChange={(e) => {
                          const v = e.target.value;
                          setBatchRows((prev) =>
                            prev.map((r, i) => (i === idx ? { ...r, name: v } : r))
                          );
                        }}
                        placeholder={tr("如 github", "e.g. github")}
                      />
                      <input
                        type="text"
                        value={row.url}
                        onChange={(e) => {
                          const v = e.target.value;
                          setBatchRows((prev) =>
                            prev.map((r, i) => (i === idx ? { ...r, url: v } : r))
                          );
                        }}
                        placeholder="https://... 或 git@..."
                      />
                      <label
                        style={{
                          display: "inline-flex",
                          alignItems: "center",
                          gap: 4,
                          fontSize: 11.5,
                          cursor: "pointer",
                          whiteSpace: "nowrap",
                        }}
                      >
                        <input
                          type="checkbox"
                          checked={row.syncPush}
                          onChange={(e) => {
                            const checked = e.target.checked;
                            setBatchRows((prev) =>
                              prev.map((r, i) =>
                                i === idx ? { ...r, syncPush: checked } : r
                              )
                            );
                          }}
                        />
                        {tr("同步推送", "Sync")}
                      </label>
                      {batchRows.length > 1 && (
                        <button
                          type="button"
                          className="btn-ghost btn-xs"
                          onClick={() =>
                            setBatchRows((prev) => prev.filter((_, i) => i !== idx))
                          }
                          title={tr("移除此行", "Remove row")}
                        >
                          <X size={13} />
                        </button>
                      )}
                    </div>
                    <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 6 }}>
                      <input
                        type="text"
                        value={row.username}
                        onChange={(e) => {
                          const v = e.target.value;
                          setBatchRows((prev) =>
                            prev.map((r, i) => (i === idx ? { ...r, username: v } : r))
                          );
                        }}
                        placeholder={tr("账号 (公开库或 SSH 可留空)", "Username (optional)")}
                      />
                      <input
                        type="password"
                        value={row.password}
                        onChange={(e) => {
                          const v = e.target.value;
                          setBatchRows((prev) =>
                            prev.map((r, i) => (i === idx ? { ...r, password: v } : r))
                          );
                        }}
                        placeholder={tr("密码 / 访问令牌 Token (选填)", "Password / PAT (optional)")}
                      />
                    </div>
                  </div>
                ))}

                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: 8,
                    flexWrap: "wrap",
                  }}
                >
                  <button
                    type="button"
                    className="btn btn-xs"
                    onClick={() => {
                      const used = new Set([
                        ...remotes.map((r) => r.name),
                        ...batchRows.map((r) => r.name.trim()),
                      ]);
                      const suggest =
                        ["github", "gitee", "gitlab", "gitea", "codeup", "backup"].find(
                          (n) => !used.has(n)
                        ) || `remote-${batchRows.length + 1}`;
                      setBatchRows((prev) => [
                        ...prev,
                        {
                          name: suggest,
                          url: "",
                          username: "",
                          password: "",
                          syncPush: true,
                        },
                      ]);
                    }}
                  >
                    <Plus size={12} /> {tr("再添加一行平台仓库", "Add Another Platform Row")}
                  </button>

                  <button
                    type="button"
                    className="btn-primary"
                    disabled={
                      batchSubmitting ||
                      !batchRows.some((r) => r.name.trim() && r.url.trim())
                    }
                    onClick={async () => {
                      const valid = batchRows.filter(
                        (r) => r.name.trim() || r.url.trim()
                      );
                      setBatchSubmitting(true);
                      try {
                        const updated = await gitApi.batchAddRemotes(repoPath, valid);
                        const boundCnt = updated.filter((r) => r.syncPush !== false).length;
                        setBatchRows(buildDefaultBatchRows(updated));
                        setAddMode("single");
                        setNewName(pickNextUnusedName(updated));
                        onToast(
                          "success",
                          tr(
                            `已成功批量添加并绑定远程源（当前共绑定 ${boundCnt} 个同步推送平台）！`,
                            `Batch-added & bound remotes (${boundCnt} platforms bound for simultaneous push)!`
                          )
                        );
                        onRefreshAll();
                      } catch (err) {
                        onToast("error", extractErrorMessage(err));
                      } finally {
                        setBatchSubmitting(false);
                      }
                    }}
                  >
                    <Plus size={14} />{" "}
                    {batchSubmitting
                      ? tr("正在批量绑定...", "Binding...")
                      : tr("一键添加并绑定全部平台", "Bind All Platforms")}
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>

        <div className="modal-footer">
          <button className="btn" onClick={onClose}>
            {tr("关闭", "Close")}
          </button>
        </div>
      </div>
    </div>
  );
};

/* ==================== 3. 分支右键：检出分支弹窗 ==================== */
export const CheckoutBranchModal: React.FC<{
  open: boolean;
  branch: BranchInfo | null;
  uncommittedCount: number;
  onClose: () => void;
  onConfirm: (targetBranch: string, autoStash: boolean) => void;
}> = ({ open, branch, uncommittedCount, onClose, onConfirm }) => {
  const { tr } = useI18n();
  const [autoStash, setAutoStash] = useState(true);

  useEffect(() => {
    setAutoStash(true);
  }, [open, branch]);

  if (!open || !branch) return null;

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        className="modal-card"
        style={{ width: 450 }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="modal-header">
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <GitBranch size={16} color="var(--accent)" />
            <span>{tr(`检出分支：${branch.name}`, `Checkout Branch: ${branch.name}`)}</span>
          </div>
          <button className="btn-ghost" onClick={onClose}>
            <X size={16} />
          </button>
        </div>

        <div className="modal-body">
          <div style={{ fontSize: 13, color: "var(--text-secondary)" }}>
            {branch.isRemote ? (
              <>
                即将检出远程分支 <strong className="mono">{branch.name}</strong>
                （若本地尚无同名分支，将自动创建并绑定上游跟踪）。
              </>
            ) : (
              <>
                即将切换当前工作区到分支{" "}
                <strong className="mono">{branch.name}</strong>。
              </>
            )}
          </div>

          {uncommittedCount > 0 && (
            <div
              style={{
                padding: 10,
                borderRadius: 8,
                background: "var(--warning-soft)",
                border: "1px solid rgba(245, 158, 11, 0.35)",
                display: "flex",
                flexDirection: "column",
                gap: 8,
              }}
            >
              <div style={{ fontSize: 12.5, fontWeight: 600 }}>
                检测到当前分支有 {uncommittedCount} 项未提交修改：
              </div>
              <label
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 6,
                  cursor: "pointer",
                  fontSize: 12.5,
                }}
              >
                <input
                  type="checkbox"
                  checked={autoStash}
                  onChange={(e) => setAutoStash(e.target.checked)}
                />
                自动储藏修改并在检出后恢复到目标分支 (推荐)
              </label>
            </div>
          )}
        </div>

        <div className="modal-footer">
          <button className="btn" onClick={onClose}>
            取消
          </button>
          <button
            className="btn-primary"
            onClick={() => onConfirm(branch.name, autoStash)}
          >
            立即检出
          </button>
        </div>
      </div>
    </div>
  );
};

/* ==================== 4. 分支右键：推送到单个或多个远程源弹窗 ==================== */
export const PushBranchModal: React.FC<{
  open: boolean;
  branch: BranchInfo | null;
  remotes: RemoteInfo[];
  defaultPushTags?: boolean;
  onClose: () => void;
  onSubmit: (
    localBranch: string,
    remote: string,
    remoteBranch: string,
    setUpstream: boolean,
    forceWithLease: boolean,
    pushTags: boolean,
    selectedRemotes?: string[]
  ) => void;
}> = ({ open, branch, remotes, defaultPushTags = true, onClose, onSubmit }) => {
  const { tr } = useI18n();
  const [selectedRemotes, setSelectedRemotes] = useState<string[]>(["origin"]);
  const [customRemoteInput, setCustomRemoteInput] = useState("origin");
  const [remoteBranch, setRemoteBranch] = useState("");
  const [setUpstream, setSetUpstream] = useState(true);
  const [forceWithLease, setForceWithLease] = useState(false);
  const [includeTags, setIncludeTags] = useState(defaultPushTags);

  useEffect(() => {
    if (open && branch) {
      const boundNames = remotes
        .filter((r) => r.syncPush !== false)
        .map((r) => r.name);
      if (boundNames.length > 0) {
        setSelectedRemotes(boundNames);
      } else if (remotes.length > 0) {
        const defRem =
          remotes.find((r) => r.name === "origin")?.name || remotes[0].name;
        setSelectedRemotes([defRem]);
      } else {
        setSelectedRemotes([]);
        setCustomRemoteInput("origin");
      }
      setRemoteBranch(branch.name);
      setSetUpstream(!branch.upstream);
      setForceWithLease(false);
      setIncludeTags(defaultPushTags);
    }
  }, [open, branch, remotes, defaultPushTags]);

  if (!open || !branch) return null;

  const effectiveRemotes =
    remotes.length > 0
      ? selectedRemotes
      : customRemoteInput.trim()
      ? [customRemoteInput.trim()]
      : [];

  const toggleRemoteChoice = (name: string) => {
    setSelectedRemotes((prev) =>
      prev.includes(name) ? prev.filter((x) => x !== name) : [...prev, name]
    );
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        className="modal-card"
        style={{ width: 490 }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="modal-header">
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <ArrowUpFromLine size={16} color="var(--accent)" />
            <span>
              {tr(
                `推送分支 ${branch.name} 到远程仓库`,
                `Push Branch ${branch.name} to Remote(s)`
              )}
            </span>
          </div>
          <button className="btn-ghost" onClick={onClose}>
            <X size={16} />
          </button>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (effectiveRemotes.length === 0 || !remoteBranch.trim()) return;
            onSubmit(
              branch.name,
              effectiveRemotes[0],
              remoteBranch.trim(),
              setUpstream,
              forceWithLease,
              includeTags,
              effectiveRemotes
            );
          }}
        >
          <div className="modal-body">
            <div className="form-field">
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  marginBottom: 4,
                }}
              >
                <label style={{ marginBottom: 0 }}>
                  {tr(
                    `目标远程源 (支持多选同时推送，已选 ${effectiveRemotes.length} 个)`,
                    `Target Remote(s) (${effectiveRemotes.length} selected)`
                  )}
                </label>
                {remotes.length > 1 && (
                  <div style={{ display: "flex", gap: 5 }}>
                    <button
                      type="button"
                      className="btn-ghost btn-xs"
                      onClick={() =>
                        setSelectedRemotes(
                          remotes
                            .filter((r) => r.syncPush !== false)
                            .map((r) => r.name)
                        )
                      }
                    >
                      {tr("选已绑定源", "Bound")}
                    </button>
                    <button
                      type="button"
                      className="btn-ghost btn-xs"
                      onClick={() => setSelectedRemotes(remotes.map((r) => r.name))}
                    >
                      {tr("全选", "All")}
                    </button>
                  </div>
                )}
              </div>

              {remotes.length > 0 ? (
                <div
                  style={{
                    display: "flex",
                    flexDirection: "column",
                    gap: 6,
                    maxHeight: 170,
                    overflowY: "auto",
                    padding: 8,
                    borderRadius: 6,
                    background: "var(--bg-elevated)",
                    border: "1px solid var(--border-subtle)",
                  }}
                >
                  {remotes.map((r) => {
                    const checked = selectedRemotes.includes(r.name);
                    const plat = inferPlatformLabel(
                      r.pushUrl || r.fetchUrl,
                      r.platform
                    );
                    return (
                      <label
                        key={r.name}
                        style={{
                          display: "flex",
                          alignItems: "center",
                          justifyContent: "space-between",
                          gap: 8,
                          padding: "5px 8px",
                          borderRadius: 5,
                          cursor: "pointer",
                          background: checked ? "var(--bg-active)" : "transparent",
                        }}
                      >
                        <div
                          style={{
                            display: "flex",
                            alignItems: "center",
                            gap: 7,
                            minWidth: 0,
                          }}
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggleRemoteChoice(r.name)}
                            style={{ accentColor: "var(--accent)" }}
                          />
                          <span style={{ fontWeight: 600 }}>{r.name}</span>
                          <span className="badge badge-accent">{plat}</span>
                          {r.syncPush !== false && (
                            <span className="badge badge-success">
                              {tr("已绑定", "Bound")}
                            </span>
                          )}
                        </div>
                        <span
                          className="mono truncate"
                          style={{
                            fontSize: 11,
                            color: "var(--text-muted)",
                            maxWidth: 190,
                          }}
                          title={r.pushUrl || r.fetchUrl}
                        >
                          {r.pushUrl || r.fetchUrl}
                        </span>
                      </label>
                    );
                  })}
                </div>
              ) : (
                <input
                  type="text"
                  value={customRemoteInput}
                  onChange={(e) => setCustomRemoteInput(e.target.value)}
                  placeholder="origin"
                />
              )}
            </div>

            <div className="form-field">
              <label>{tr("目标远程分支名称", "Target Remote Branch Name")}</label>
              <input
                type="text"
                required
                value={remoteBranch}
                onChange={(e) => setRemoteBranch(e.target.value)}
                placeholder={branch.name}
              />
            </div>

            <label style={{ display: "flex", alignItems: "center", gap: 6, cursor: "pointer" }}>
              <input
                type="checkbox"
                checked={setUpstream}
                onChange={(e) => setSetUpstream(e.target.checked)}
              />
              {tr("设为上游跟踪分支 (-u / --set-upstream)", "Set upstream tracking (-u / --set-upstream)")}
            </label>

            <label style={{ display: "flex", alignItems: "center", gap: 6, cursor: "pointer" }}>
              <input
                type="checkbox"
                checked={includeTags}
                onChange={(e) => setIncludeTags(e.target.checked)}
              />
              {tr("同时推送所有本地标签 (--tags)", "Push all local tags (--tags)")}
            </label>

            <label
              style={{
                display: "flex",
                alignItems: "center",
                gap: 6,
                cursor: "pointer",
                color: forceWithLease ? "var(--danger)" : "var(--text-secondary)",
              }}
            >
              <input
                type="checkbox"
                checked={forceWithLease}
                onChange={(e) => setForceWithLease(e.target.checked)}
              />
              {tr(
                "安全强制推送 (--force-with-lease，用于变基或修订提交后)",
                "Force push safely (--force-with-lease)"
              )}
            </label>
          </div>

          <div className="modal-footer">
            <button type="button" className="btn" onClick={onClose}>
              {tr("取消", "Cancel")}
            </button>
            <button
              type="submit"
              className={forceWithLease ? "btn-danger" : "btn-primary"}
              disabled={effectiveRemotes.length === 0 || !remoteBranch.trim()}
            >
              {effectiveRemotes.length > 1
                ? tr(
                    `同时推送到 ${effectiveRemotes.length} 个远程源`,
                    `Push to ${effectiveRemotes.length} Remotes`
                  )
                : tr("立即推送", "Push Now")}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

/* ==================== 5. 分支右键：重命名分支弹窗 ==================== */
export const RenameBranchModal: React.FC<{
  open: boolean;
  branchName: string | null;
  onClose: () => void;
  onSubmit: (oldName: string, newName: string) => void;
}> = ({ open, branchName, onClose, onSubmit }) => {
  const { tr } = useI18n();
  const [newName, setNewName] = useState("");

  useEffect(() => {
    setNewName(branchName || "");
  }, [open, branchName]);

  if (!open || !branchName) return null;

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        className="modal-card"
        style={{ width: 420 }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="modal-header">
          <span>{tr(`重命名分支 ${branchName}`, `Rename Branch ${branchName}`)}</span>
          <button className="btn-ghost" onClick={onClose}>
            <X size={16} />
          </button>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!newName.trim() || newName.trim() === branchName) return;
            onSubmit(branchName, newName.trim());
          }}
        >
          <div className="modal-body">
            <div className="form-field">
              <label>新分支名称</label>
              <input
                type="text"
                autoFocus
                required
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
              />
            </div>
          </div>
          <div className="modal-footer">
            <button type="button" className="btn" onClick={onClose}>
              取消
            </button>
            <button
              type="submit"
              className="btn-primary"
              disabled={!newName.trim() || newName.trim() === branchName}
            >
              确认重命名
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

/* ==================== 6. 分支右键：删除分支确认弹窗 ==================== */
export const DeleteBranchModal: React.FC<{
  open: boolean;
  branch: BranchInfo | null;
  onClose: () => void;
  onSubmit: (
    branch: BranchInfo,
    force: boolean,
    alsoDeleteUpstream: boolean
  ) => void;
}> = ({ open, branch, onClose, onSubmit }) => {
  const { tr } = useI18n();
  const [force, setForce] = useState(false);
  const [alsoDeleteUpstream, setAlsoDeleteUpstream] = useState(false);

  useEffect(() => {
    setForce(false);
    setAlsoDeleteUpstream(false);
  }, [open, branch]);

  if (!open || !branch) return null;

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        className="modal-card"
        style={{ width: 450 }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="modal-header">
          <span>
            删除{branch.isRemote ? "远程" : "本地"}分支：{branch.name}
          </span>
          <button className="btn-ghost" onClick={onClose}>
            <X size={16} />
          </button>
        </div>

        <div className="modal-body">
          <div style={{ fontSize: 13 }}>
            确定要删除{branch.isRemote ? "远程服务器上的" : "本地"}分支{" "}
            <strong className="mono">{branch.name}</strong> 吗？
          </div>

          {!branch.isRemote && (
            <>
              <label
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 6,
                  cursor: "pointer",
                }}
              >
                <input
                  type="checkbox"
                  checked={force}
                  onChange={(e) => setForce(e.target.checked)}
                />
                强制删除（即使包含未合并到当前分支的提交 -D）
              </label>

              {branch.upstream && (
                <label
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: 6,
                    cursor: "pointer",
                    color: "var(--danger)",
                  }}
                >
                  <input
                    type="checkbox"
                    checked={alsoDeleteUpstream}
                    onChange={(e) => setAlsoDeleteUpstream(e.target.checked)}
                  />
                  同时删除远程跟踪分支 ({branch.upstream})
                </label>
              )}
            </>
          )}
        </div>

        <div className="modal-footer">
          <button className="btn" onClick={onClose}>
            取消
          </button>
          <button
            className="btn-danger"
            onClick={() => onSubmit(branch, force, alsoDeleteUpstream)}
          >
            确认删除
          </button>
        </div>
      </div>
    </div>
  );
};

/* ==================== 7. 分支右键：与当前分支可视化对比弹窗 ==================== */
export const CompareBranchModal: React.FC<{
  open: boolean;
  repoPath: string;
  targetBranch: string | null;
  onClose: () => void;
  onToast: (type: "success" | "error" | "info", msg: string) => void;
}> = ({ open, repoPath, targetBranch, onClose, onToast }) => {
  const { tr } = useI18n();
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<BranchCompareResult | null>(null);
  const [tab, setTab] = useState<"files" | "commits">("files");
  const [selectedFile, setSelectedFile] = useState<string | null>(null);
  const [fileDiff, setFileDiff] = useState<FileDiffResult | null>(null);
  const [diffLoading, setDiffLoading] = useState(false);

  useEffect(() => {
    if (!open || !repoPath || !targetBranch) return;
    setLoading(true);
    setResult(null);
    setSelectedFile(null);
    setFileDiff(null);
    gitApi
      .compareBranchWithCurrent(repoPath, targetBranch)
      .then((res) => {
        setResult(res);
        if (res.files && res.files.length > 0) {
          handlePickFile(targetBranch, res.files[0].path);
        }
      })
      .catch((err) => onToast("error", extractErrorMessage(err)))
      .finally(() => setLoading(false));
  }, [open, repoPath, targetBranch]);

  const handlePickFile = async (branch: string, fp: string) => {
    setSelectedFile(fp);
    setDiffLoading(true);
    try {
      const d = await gitApi.getBranchCompareFileDiff(repoPath, branch, fp);
      setFileDiff(d);
    } catch {
      setFileDiff(null);
    } finally {
      setDiffLoading(false);
    }
  };

  if (!open || !targetBranch) return null;

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        className="modal-card"
        style={{ width: 980, height: "84vh" }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="modal-header">
          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            <GitCompare size={17} color="var(--accent)" />
            <span>
              分支差异对比：当前分支{" "}
              <span className="badge badge-accent mono">
                {result?.currentBranch || "HEAD"}
              </span>{" "}
              ↔ 目标分支{" "}
              <span className="badge badge-purple mono">{targetBranch}</span>
            </span>
          </div>
          <button className="btn-ghost" onClick={onClose}>
            <X size={16} />
          </button>
        </div>

        {loading ? (
          <div
            style={{
              flex: 1,
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              gap: 8,
              color: "var(--text-secondary)",
            }}
          >
            <Loader2 size={18} className="spin" /> 正在对比两个分支的提交与代码差异...
          </div>
        ) : result ? (
          <div
            style={{
              flex: 1,
              display: "flex",
              flexDirection: "column",
              minHeight: 0,
            }}
          >
            {/* 汇总指标切换条 */}
            <div
              style={{
                padding: "8px 14px",
                background: "var(--bg-elevated)",
                borderBottom: "1px solid var(--border-subtle)",
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 10,
                flexWrap: "wrap",
              }}
            >
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <button
                  className={`nav-pill ${tab === "files" ? "active" : ""}`}
                  onClick={() => setTab("files")}
                >
                  变更文件与代码对比 ({result.files.length})
                </button>
                <button
                  className={`nav-pill ${tab === "commits" ? "active" : ""}`}
                  onClick={() => setTab("commits")}
                >
                  差异提交记录 ({result.commits.length})
                </button>
              </div>

              <div style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 12 }}>
                <span className="badge badge-success">
                  {targetBranch} 领先 +{result.aheadCount} 个提交
                </span>
                <span className="badge badge-warning">
                  {targetBranch} 落后 -{result.behindCount} 个提交
                </span>
                <span className="badge badge-neutral mono">
                  +{result.totalAdded} / -{result.totalDeleted} 行
                </span>
              </div>
            </div>

            {tab === "files" ? (
              <div style={{ flex: 1, display: "flex", minHeight: 0, minWidth: 0, overflow: "hidden" }}>
                <div
                  style={{
                    width: "clamp(185px, 28%, 275px)",
                    flexShrink: 0,
                    borderRight: "1px solid var(--border-subtle)",
                    overflowY: "auto",
                    padding: 6,
                  }}
                >
                  {result.files.length === 0 ? (
                    <div
                      style={{
                        padding: 24,
                        textAlign: "center",
                        color: "var(--text-muted)",
                      }}
                    >
                      两个分支的文件内容完全一致
                    </div>
                  ) : (
                    result.files.map((f) => (
                      <div
                        key={f.path}
                        className={`tree-row ${
                          selectedFile === f.path ? "selected" : ""
                        }`}
                        onClick={() => handlePickFile(targetBranch, f.path)}
                      >
                        <div
                          style={{
                            display: "flex",
                            alignItems: "center",
                            gap: 6,
                            minWidth: 0,
                          }}
                        >
                          <FileCode2 size={13} color="var(--accent)" />
                          <span className="truncate mono" style={{ fontSize: 12 }}>
                            {f.path}
                          </span>
                        </div>
                        <span
                          className="mono"
                          style={{ fontSize: 11, color: "var(--text-muted)", flexShrink: 0 }}
                        >
                          +{f.additions} -{f.deletions}
                        </span>
                      </div>
                    ))
                  )}
                </div>

                <div style={{ flex: 1, display: "flex", minWidth: 0, minHeight: 0 }}>
                  <DiffViewer
                    diff={fileDiff}
                    loading={diffLoading}
                    stageArea="commit"
                  />
                </div>
              </div>
            ) : (
              <div style={{ flex: 1, overflowY: "auto", padding: 14 }}>
                {result.commits.length === 0 ? (
                  <div
                    style={{
                      padding: 32,
                      textAlign: "center",
                      color: "var(--text-muted)",
                    }}
                  >
                    两个分支指向同一提交历史，无差异提交
                  </div>
                ) : (
                  <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                    {result.commits.map((c) => (
                      <div
                        key={c.hash}
                        style={{
                          padding: "9px 12px",
                          borderRadius: 7,
                          background: "var(--bg-elevated)",
                          border: "1px solid var(--border-subtle)",
                          display: "flex",
                          alignItems: "center",
                          justifyContent: "space-between",
                          gap: 10,
                        }}
                      >
                        <div style={{ minWidth: 0 }}>
                          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                            {c.direction === "incoming" ? (
                              <span className="badge badge-purple">
                                仅在 {targetBranch}
                              </span>
                            ) : (
                              <span className="badge badge-accent">
                                仅在 {result.currentBranch}
                              </span>
                            )}
                            <span className="mono" style={{ color: "var(--accent)" }}>
                              {c.shortHash}
                            </span>
                            <span style={{ fontWeight: 600 }} className="truncate">
                              {c.subject}
                            </span>
                          </div>
                        </div>
                        <div
                          style={{
                            fontSize: 11.5,
                            color: "var(--text-muted)",
                            flexShrink: 0,
                          }}
                        >
                          {c.authorName} · {c.relativeDate}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        ) : null}

        <div className="modal-footer">
          <button className="btn" onClick={onClose}>
            关闭
          </button>
        </div>
      </div>
    </div>
  );
};

/* ==================== 8. 分支右键：创建拉取请求 (Pull Request / Merge Request) 向导 ==================== */
export const CreatePullRequestModal: React.FC<{
  open: boolean;
  repoPath: string;
  sourceBranch: string | null;
  branches: BranchInfo[];
  remotes?: RemoteInfo[];
  onClose: () => void;
  onPushFirstAndOpen: (
    sourceBranch: string,
    remoteName: string,
    createUrl: string
  ) => void;
  onToast: (type: "success" | "error" | "info", msg: string) => void;
}> = ({
  open,
  repoPath,
  sourceBranch,
  branches,
  remotes = [],
  onClose,
  onPushFirstAndOpen,
  onToast,
}) => {
  const { tr } = useI18n();
  const [chosenRemote, setChosenRemote] = useState("");
  const [targetBranch, setTargetBranch] = useState("");
  const [prInfo, setPrInfo] = useState<PullRequestInfo | null>(null);
  const [errText, setErrText] = useState("");

  useEffect(() => {
    if (!open || !repoPath || !sourceBranch) return;
    setErrText("");
    const querySrc = chosenRemote ? `${chosenRemote}::${sourceBranch}` : sourceBranch;
    gitApi
      .getPullRequestInfo(repoPath, querySrc, targetBranch)
      .then((info) => {
        setPrInfo(info);
        if (!chosenRemote && info.remoteName) {
          setChosenRemote(info.remoteName);
        }
        if (!targetBranch) {
          setTargetBranch(info.targetBranch);
        }
      })
      .catch((err) => {
        setPrInfo(null);
        setErrText(extractErrorMessage(err));
      });
  }, [open, repoPath, sourceBranch, targetBranch, chosenRemote]);

  useEffect(() => {
    if (!open) {
      setChosenRemote("");
      setTargetBranch("");
      setPrInfo(null);
      setErrText("");
    }
  }, [open]);

  if (!open || !sourceBranch) return null;

  const localNames = Array.from(
    new Set(
      branches.map((b) =>
        b.isRemote && b.name.includes("/")
          ? b.name.slice(b.name.indexOf("/") + 1)
          : b.name
      )
    )
  );

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        className="modal-card"
        style={{ width: 540 }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="modal-header">
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <GitPullRequest size={16} color="var(--accent)" />
            <span>{tr("创建拉取请求 (Pull / Merge Request)", "Create Pull / Merge Request")}</span>
          </div>
          <button className="btn-ghost" onClick={onClose}>
            <X size={16} />
          </button>
        </div>

        <div className="modal-body">
          {errText ? (
            <div
              style={{
                padding: 12,
                borderRadius: 8,
                background: "var(--danger-soft)",
                color: "var(--danger)",
              }}
            >
              {errText}
            </div>
          ) : prInfo ? (
            <>
              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "1fr 1fr",
                  gap: 10,
                }}
              >
                <div className="form-field">
                  <label>来源分支 (Source)</label>
                  <input type="text" value={prInfo.sourceBranch} readOnly />
                </div>

                <div className="form-field">
                  <label>合并至目标基准分支 (Target)</label>
                  <select
                    value={targetBranch}
                    onChange={(e) => setTargetBranch(e.target.value)}
                  >
                    {localNames.map((n) => (
                      <option key={n} value={n}>
                        {n}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {remotes.length > 1 && (
                <div className="form-field">
                  <label>{tr("选择目标代码托管平台远程源", "Target Remote Platform")}</label>
                  <select
                    value={chosenRemote || prInfo.remoteName}
                    onChange={(e) => setChosenRemote(e.target.value)}
                  >
                    {remotes.map((r) => (
                      <option key={r.name} value={r.name}>
                        {r.name} · {inferPlatformLabel(r.pushUrl || r.fetchUrl, r.platform)} ({r.pushUrl || r.fetchUrl})
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div className="form-field">
                <label>
                  已识别托管平台：<strong>{prInfo.provider}</strong> (远程源:{" "}
                  {prInfo.remoteName})
                </label>
                <div style={{ display: "flex", gap: 6 }}>
                  <input
                    type="text"
                    style={{ flex: 1 }}
                    className="mono"
                    value={prInfo.createUrl}
                    readOnly
                  />
                  <button
                    className="btn"
                    onClick={() => {
                      gitApi.copyToClipboard(prInfo.createUrl);
                      onToast("info", "已复制拉取请求创建链接");
                    }}
                    title="复制链接"
                  >
                    <Copy size={13} />
                  </button>
                </div>
              </div>
            </>
          ) : (
            <div style={{ color: "var(--text-secondary)" }}>正在生成拉取请求链接...</div>
          )}
        </div>

        <div className="modal-footer">
          <button className="btn" onClick={onClose}>
            取消
          </button>
          {prInfo && (
            <>
              <button
                className="btn"
                onClick={() =>
                  onPushFirstAndOpen(
                    prInfo.sourceBranch,
                    prInfo.remoteName,
                    prInfo.createUrl
                  )
                }
                title="先将最新提交推送到远程源，随后自动打开浏览器拉取请求页面"
              >
                <ArrowUpFromLine size={13} /> 先推送分支再打开
              </button>
              <button
                className="btn-primary"
                onClick={async () => {
                  try {
                    await gitApi.openURLInBrowser(prInfo.createUrl);
                    onClose();
                  } catch (err) {
                    onToast("error", extractErrorMessage(err));
                  }
                }}
              >
                <ExternalLink size={13} /> 在浏览器中打开创建
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
};

/* ==================== 10. 推送非快进冲突 (non-fast-forward) 智能同步与解决弹窗 ==================== */
export interface NonFastForwardPushInfo {
  localBranch: string;
  remote: string;
  remoteBranch: string;
  rawMessage: string;
}

export function parseNonFastForwardError(
  errMsg: string,
  fallbackBranch = "master"
): NonFastForwardPushInfo | null {
  if (!errMsg) return null;
  const tagMatch = errMsg.match(
    /\[NON_FAST_FORWARD::([^:\]]+)::([^:\]]+)::([^\]]+)\]/
  );
  if (tagMatch) {
    return {
      localBranch: tagMatch[1],
      remote: tagMatch[2],
      remoteBranch: tagMatch[3],
      rawMessage: errMsg.replace(/\[NON_FAST_FORWARD::[^\]]+\]\s*/, ""),
    };
  }
  const lower = errMsg.toLowerCase();
  if (
    lower.includes("non-fast-forward") ||
    lower.includes("(fetch first)") ||
    lower.includes("tip of your current branch is behind") ||
    lower.includes("remote contains work that you do")
  ) {
    const br = fallbackBranch || "master";
    return {
      localBranch: br,
      remote: "origin",
      remoteBranch: br,
      rawMessage: errMsg,
    };
  }
  return null;
}

export const PushRejectedModal: React.FC<{
  open: boolean;
  repoPath: string;
  info: NonFastForwardPushInfo | null;
  pushTags?: boolean;
  onClose: () => void;
  onRefreshAll: () => Promise<void>;
  onJumpToConflicts: () => void;
  onToast: (type: "success" | "error" | "info", msg: string) => void;
}> = ({
  open,
  repoPath,
  info,
  pushTags = true,
  onClose,
  onRefreshAll,
  onJumpToConflicts,
  onToast,
}) => {
  const { tr } = useI18n();
  const [workingMode, setWorkingMode] = useState<
    "merge" | "rebase" | "force" | null
  >(null);

  if (!open || !info) return null;

  const handlePullAndPush = async (useRebase: boolean) => {
    setWorkingMode(useRebase ? "rebase" : "merge");
    try {
      await gitApi.pull(repoPath, {
        remote: info.remote,
        branch: info.remoteBranch,
        rebase: useRebase,
        autostash: true,
      });
    } catch (pullErr) {
      const msg = extractErrorMessage(pullErr);
      await onRefreshAll();
      setWorkingMode(null);
      if (msg.includes("冲突") || msg.toLowerCase().includes("conflict")) {
        onClose();
        onJumpToConflicts();
        onToast("info", msg);
        return;
      }
      onToast("error", msg);
      return;
    }

    try {
      // 拉取合并后本地产生了最新整合提交，若分支同名则一并同步到所有已绑定的多平台远程源，确保多端提交完全一致
      const syncAllBound = info.localBranch === info.remoteBranch;
      await gitApi.push(repoPath, {
        remote: syncAllBound ? "" : info.remote,
        branch: syncAllBound ? info.localBranch : `${info.localBranch}:${info.remoteBranch}`,
        setUpstream: true,
        forceWithLease: false,
        pushTags,
        skipTags: !pushTags,
      });
      await onRefreshAll();
      onToast(
        "success",
        useRebase
          ? tr(
              `已变基同步远程提交并成功推送到 ${info.remote}/${info.remoteBranch}！`,
              `Rebased onto remote and pushed to ${info.remote}/${info.remoteBranch}!`
            )
          : tr(
              `已拉取合并远程提交并成功推送到 ${info.remote}/${info.remoteBranch}！`,
              `Merged remote changes and pushed to ${info.remote}/${info.remoteBranch}!`
            )
      );
      onClose();
    } catch (pushErr) {
      await onRefreshAll();
      onToast("error", extractErrorMessage(pushErr));
    } finally {
      setWorkingMode(null);
    }
  };

  const handleForceOverwrite = async () => {
    if (
      !window.confirm(
        tr(
          `确定以本地分支「${info.localBranch}」为准，强制推送覆盖远程「${info.remote}/${info.remoteBranch}」吗？\n（注意：远程仓库上尚未合并到本地的初始/历史提交将被本地版本替换）`,
          `Overwrite remote "${info.remote}/${info.remoteBranch}" with local branch "${info.localBranch}"? Remote-only commits will be replaced.`
        )
      )
    ) {
      return;
    }
    setWorkingMode("force");
    try {
      await gitApi.push(repoPath, {
        remote: info.remote,
        branch: `${info.localBranch}:${info.remoteBranch}`,
        setUpstream: true,
        forceWithLease: true,
        pushTags,
        skipTags: !pushTags,
      });
      await onRefreshAll();
      onToast(
        "success",
        tr(
          `已以本地为准成功覆盖推送至 ${info.remote}/${info.remoteBranch}！`,
          `Force-pushed ${info.localBranch} to ${info.remote}/${info.remoteBranch}!`
        )
      );
      onClose();
    } catch (err) {
      await onRefreshAll();
      onToast("error", extractErrorMessage(err));
    } finally {
      setWorkingMode(null);
    }
  };

  return (
    <div
      className="modal-backdrop"
      onClick={workingMode ? undefined : onClose}
      style={{ zIndex: 1750 }}
    >
      <div
        className="modal-card"
        style={{ width: 560 }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="modal-header">
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <ArrowUpFromLine size={16} color="var(--warning)" />
            <span>
              {tr(
                "推送受阻：远程分支包含本地未同步的提交",
                "Push Rejected: Remote Contains Unsynced Commits"
              )}
            </span>
          </div>
          <button
            className="btn-ghost"
            disabled={Boolean(workingMode)}
            onClick={onClose}
          >
            <X size={16} />
          </button>
        </div>

        <div className="modal-body" style={{ gap: 12 }}>
          <div
            style={{
              padding: "10px 12px",
              borderRadius: 8,
              background: "var(--bg-elevated)",
              border: "1px solid var(--border-subtle)",
              fontSize: 12.5,
              lineHeight: 1.6,
              color: "var(--text-secondary)",
            }}
          >
            <div>
              {tr("本地分支：", "Local branch: ")}
              <strong className="mono" style={{ color: "var(--text-primary)" }}>
                {info.localBranch}
              </strong>
              {"  →  "}
              {tr("远程分支：", "Remote branch: ")}
              <strong className="mono" style={{ color: "var(--accent)" }}>
                {info.remote}/{info.remoteBranch}
              </strong>
            </div>
            <div style={{ marginTop: 4 }}>
              {tr(
                "原因说明：远程仓库（如 Gitee / GitHub 新建仓库时自动生成的 README / LICENSE，或远端其他提交）存在本地尚未包含的历史记录，Git 默认禁止直接快进覆盖。已为您自动关联上游分支，请选择以下任一方式一键完成同步：",
                "Reason: The remote branch has commits not present locally (such as an auto-generated README/LICENSE on Gitee/GitHub or teammates' commits). Upstream tracking has been linked automatically — choose how to proceed:"
              )}
            </div>
          </div>

          {/* 方案 1：拉取合并并自动推送（推荐） */}
          <div
            style={{
              padding: 12,
              borderRadius: 8,
              background: "var(--bg-panel)",
              border: "1px solid var(--accent)",
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 12,
            }}
          >
            <div style={{ minWidth: 0 }}>
              <div style={{ fontWeight: 600, fontSize: 13 }}>
                {tr(
                  "1. 拉取合并并自动推送（推荐）",
                  "1. Pull (Merge) & Push Automatically (Recommended)"
                )}
              </div>
              <div
                style={{
                  fontSize: 11.5,
                  color: "var(--text-secondary)",
                  marginTop: 3,
                }}
              >
                {tr(
                  "自动拉取并合并远程文件（支持独立初始化的异源历史），无冲突时立即自动推送；若有同名文件冲突则进入可视化冲突面板解决。",
                  "Merges remote commits (including unrelated initial histories) and pushes immediately if clean."
                )}
              </div>
            </div>
            <button
              type="button"
              className="btn-primary"
              style={{ flexShrink: 0 }}
              disabled={Boolean(workingMode)}
              onClick={() => handlePullAndPush(false)}
            >
              {workingMode === "merge"
                ? tr("同步推送中...", "Syncing...")
                : tr("拉取合并并推送", "Pull & Push")}
            </button>
          </div>

          {/* 方案 2：变基拉取并自动推送 */}
          <div
            style={{
              padding: 12,
              borderRadius: 8,
              background: "var(--bg-panel)",
              border: "1px solid var(--border-subtle)",
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 12,
            }}
          >
            <div style={{ minWidth: 0 }}>
              <div style={{ fontWeight: 600, fontSize: 13 }}>
                {tr(
                  "2. 变基拉取并自动推送 (--rebase)",
                  "2. Pull (Rebase) & Push Automatically"
                )}
              </div>
              <div
                style={{
                  fontSize: 11.5,
                  color: "var(--text-secondary)",
                  marginTop: 3,
                }}
              >
                {tr(
                  "将本地提交线性变基接在远程提交之后并自动推送，保持单线整洁提交树。",
                  "Rebases your local commits cleanly on top of the remote branch and pushes."
                )}
              </div>
            </div>
            <button
              type="button"
              className="btn"
              style={{ flexShrink: 0 }}
              disabled={Boolean(workingMode)}
              onClick={() => handlePullAndPush(true)}
            >
              {workingMode === "rebase"
                ? tr("变基推送中...", "Rebasing...")
                : tr("变基并推送", "Rebase & Push")}
            </button>
          </div>

          {/* 方案 3：以本地为准强制覆盖远程 */}
          <div
            style={{
              padding: 12,
              borderRadius: 8,
              background: "var(--bg-panel)",
              border: "1px solid rgba(239, 68, 68, 0.35)",
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 12,
            }}
          >
            <div style={{ minWidth: 0 }}>
              <div style={{ fontWeight: 600, fontSize: 13, color: "var(--danger)" }}>
                {tr(
                  "3. 以本地代码为准强制覆盖远程 (Force Push)",
                  "3. Overwrite Remote with Local Branch (Force Push)"
                )}
              </div>
              <div
                style={{
                  fontSize: 11.5,
                  color: "var(--text-secondary)",
                  marginTop: 3,
                }}
              >
                {tr(
                  "适合刚在 Gitee / GitHub 新建仓库且不需要保留远端默认初始化 README 时，直接将本地工程覆盖到远程。",
                  "Ideal for newly created Gitee/GitHub repos when you want your local project to replace the default remote README."
                )}
              </div>
            </div>
            <button
              type="button"
              className="btn-danger"
              style={{ flexShrink: 0 }}
              disabled={Boolean(workingMode)}
              onClick={handleForceOverwrite}
            >
              {workingMode === "force"
                ? tr("覆盖推送中...", "Pushing...")
                : tr("强制覆盖远程", "Force Push")}
            </button>
          </div>
        </div>

        <div className="modal-footer">
          <button
            type="button"
            className="btn"
            disabled={Boolean(workingMode)}
            onClick={onClose}
          >
            {tr("稍后处理", "Cancel")}
          </button>
        </div>
      </div>
    </div>
  );
};
