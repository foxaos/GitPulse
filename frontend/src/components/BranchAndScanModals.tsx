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
  PullRequestInfo,
  RemoteInfo,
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

/* ==================== 2. 远程源与私有仓库账号密码配置弹窗 ==================== */
export const RemoteConfigModal: React.FC<{
  open: boolean;
  repoPath: string;
  remotes: RemoteInfo[];
  onClose: () => void;
  onRefreshAll: () => void;
  onToast: (type: "success" | "error" | "info", msg: string) => void;
}> = ({ open, repoPath, remotes, onClose, onRefreshAll, onToast }) => {
  const { tr } = useI18n();
  const [newName, setNewName] = useState("origin");
  const [newUrl, setNewUrl] = useState("");
  const [newUser, setNewUser] = useState("");
  const [newPass, setNewPass] = useState("");
  const [showNewPass, setShowNewPass] = useState(false);

  const [editingRemote, setEditingRemote] = useState<string | null>(null);
  const [editUrl, setEditUrl] = useState("");
  const [editUser, setEditUser] = useState("");
  const [editPass, setEditPass] = useState("");
  const [showEditPass, setShowEditPass] = useState(false);
  const [testingRemote, setTestingRemote] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      if (remotes.length > 0) {
        setNewName(remotes.some((r) => r.name === "origin") ? "upstream" : "origin");
        const first = remotes[0];
        setEditingRemote(first.name);
        setEditUrl(first.fetchUrl);
        setEditUser(first.username || "");
        setEditPass("");
      } else {
        setNewName("origin");
        setEditingRemote(null);
      }
    }
  }, [open]);

  if (!open) return null;

  const selectForEdit = (r: RemoteInfo) => {
    setEditingRemote(r.name);
    setEditUrl(r.fetchUrl);
    setEditUser(r.username || "");
    setEditPass("");
    setShowEditPass(false);
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        className="modal-card"
        style={{ width: 640 }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="modal-header">
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <Globe size={16} color="var(--accent)" />
            <span>{tr("远程源与私有仓库账号密码配置 (git remote)", "Remotes & Private Credentials (git remote)")}</span>
          </div>
          <button className="btn-ghost" onClick={onClose}>
            <X size={16} />
          </button>
        </div>

        <div className="modal-body" style={{ gap: 14 }}>
          {/* 已有远程源列表及账号密码编辑器 */}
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
              当前仓库尚未配置任何远程源，请在下方添加远程地址及账号密码。
            </div>
          ) : (
            <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              <div style={{ fontSize: 12, fontWeight: 600, color: "var(--text-secondary)" }}>
                已配置的远程源 ({remotes.length}) — 点击可配置账号与密码/访问令牌：
              </div>
              {remotes.map((r) => {
                const isEditing = editingRemote === r.name;
                return (
                  <div
                    key={r.name}
                    style={{
                      padding: 12,
                      borderRadius: 8,
                      background: "var(--bg-elevated)",
                      border: isEditing
                        ? "1px solid var(--accent)"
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
                      }}
                    >
                      <div style={{ minWidth: 0 }}>
                        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                          <span style={{ fontWeight: 700, fontSize: 13.5 }}>{r.name}</span>
                          {r.authMode === "ssh" ? (
                            <span className="badge badge-purple">SSH 密钥认证</span>
                          ) : r.username || r.hasPassword ? (
                            <span className="badge badge-success">
                              已配置账号: {r.username || "令牌认证"}
                            </span>
                          ) : (
                            <span className="badge badge-warning">未配置账号密码</span>
                          )}
                        </div>
                        <div
                          className="mono truncate"
                          style={{
                            fontSize: 11.5,
                            color: "var(--text-secondary)",
                            marginTop: 3,
                          }}
                        >
                          {r.fetchUrl}
                        </div>
                      </div>

                      <div style={{ display: "flex", gap: 6, flexShrink: 0 }}>
                        <button
                          className="btn btn-xs"
                          disabled={testingRemote === r.name}
                          onClick={async () => {
                            setTestingRemote(r.name);
                            try {
                              const msg = await gitApi.testRemoteAuth(
                                repoPath,
                                r.name,
                                isEditing ? editUser : "",
                                isEditing ? editPass : ""
                              );
                              onToast("success", msg);
                            } catch (err) {
                              onToast("error", extractErrorMessage(err));
                            } finally {
                              setTestingRemote(null);
                            }
                          }}
                          title="测试远程仓库连接与账号密码是否有效"
                        >
                          <Wifi size={12} />
                          {testingRemote === r.name ? "检测中..." : "测试连接"}
                        </button>
                        <button
                          className="btn btn-xs"
                          onClick={() =>
                            isEditing ? setEditingRemote(null) : selectForEdit(r)
                          }
                        >
                          <KeyRound size={12} />
                          {isEditing ? "收起" : "配置账号密码"}
                        </button>
                        <button
                          className="btn-danger btn-xs"
                          onClick={async () => {
                            if (!window.confirm(`确定移除远程源 ${r.name} 吗？`)) return;
                            try {
                              await gitApi.removeRemote(repoPath, r.name);
                              onToast("info", `已移除远程源 ${r.name}`);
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
                        <div className="form-field">
                          <label>远程仓库地址 (URL)</label>
                          <input
                            type="text"
                            value={editUrl}
                            onChange={(e) => setEditUrl(e.target.value)}
                            placeholder="https://github.com/owner/repo.git"
                          />
                        </div>

                        <div
                          style={{
                            display: "grid",
                            gridTemplateColumns: "1fr 1fr",
                            gap: 10,
                          }}
                        >
                          <div className="form-field">
                            <label>账号 (用户名 / 邮箱)</label>
                            <input
                              type="text"
                              value={editUser}
                              onChange={(e) => setEditUser(e.target.value)}
                              placeholder="私有仓库登录账号"
                            />
                          </div>

                          <div className="form-field">
                            <label>
                              密码 / 个人访问令牌 (Token)
                              {r.hasPassword && " · 已保存"}
                            </label>
                            <div style={{ display: "flex", gap: 4 }}>
                              <input
                                type={showEditPass ? "text" : "password"}
                                style={{ flex: 1 }}
                                value={editPass}
                                onChange={(e) => setEditPass(e.target.value)}
                                placeholder={
                                  r.hasPassword
                                    ? "留空则保持原密码不变，输入新密码可覆盖"
                                    : "输入密码或 GitHub/GitLab/Gitee Token"
                                }
                              />
                              <button
                                type="button"
                                className="btn-ghost"
                                onClick={() => setShowEditPass((s) => !s)}
                                title={showEditPass ? "隐藏密码" : "显示密码"}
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
                            提示：GitHub / GitLab 若开启了双重验证，密码栏请填写个人访问令牌 (PAT)。凭证仅加密级权限保存在本机，不会写入代码库。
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
                                清除凭证
                              </button>
                            )}
                            <button
                              type="button"
                              className="btn-primary btn-xs"
                              onClick={async () => {
                                try {
                                  if (editUrl.trim() && editUrl.trim() !== r.fetchUrl) {
                                    await gitApi.setRemoteURL(
                                      repoPath,
                                      r.name,
                                      editUrl.trim()
                                    );
                                  }
                                  await gitApi.saveRemoteAuth(
                                    repoPath,
                                    r.name,
                                    editUser,
                                    editPass
                                  );
                                  setEditPass("");
                                  onToast(
                                    "success",
                                    `已保存远程源 ${r.name} 的地址与账号密码配置`
                                  );
                                  onRefreshAll();
                                } catch (err) {
                                  onToast("error", extractErrorMessage(err));
                                }
                              }}
                            >
                              保存配置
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

          {/* 新增远程源（含账号密码） */}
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
            <div style={{ fontWeight: 600, fontSize: 12.5 }}>添加新的远程仓库源</div>
            <div style={{ display: "grid", gridTemplateColumns: "120px 1fr", gap: 8 }}>
              <input
                type="text"
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder="名称 (如 origin)"
              />
              <input
                type="text"
                value={newUrl}
                onChange={(e) => setNewUrl(e.target.value)}
                placeholder="远程地址 https://... 或 git@..."
              />
            </div>

            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr auto", gap: 8 }}>
              <input
                type="text"
                value={newUser}
                onChange={(e) => setNewUser(e.target.value)}
                placeholder="账号 (私有库选填)"
              />
              <div style={{ display: "flex", gap: 4 }}>
                <input
                  type={showNewPass ? "text" : "password"}
                  style={{ flex: 1 }}
                  value={newPass}
                  onChange={(e) => setNewPass(e.target.value)}
                  placeholder="密码 / 访问令牌 Token (选填)"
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
                    await gitApi.addRemoteWithAuth(
                      repoPath,
                      newName.trim(),
                      newUrl.trim(),
                      newUser,
                      newPass
                    );
                    setNewUrl("");
                    setNewUser("");
                    setNewPass("");
                    onToast("success", `已添加远程源 ${newName.trim()}`);
                    onRefreshAll();
                  } catch (err) {
                    onToast("error", extractErrorMessage(err));
                  }
                }}
              >
                <Plus size={14} /> 添加远程源
              </button>
            </div>
          </div>
        </div>

        <div className="modal-footer">
          <button className="btn" onClick={onClose}>
            关闭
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

/* ==================== 4. 分支右键：推送到自定义远程分支弹窗 ==================== */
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
    pushTags: boolean
  ) => void;
}> = ({ open, branch, remotes, defaultPushTags = true, onClose, onSubmit }) => {
  const { tr } = useI18n();
  const [remote, setRemote] = useState("origin");
  const [remoteBranch, setRemoteBranch] = useState("");
  const [setUpstream, setSetUpstream] = useState(true);
  const [forceWithLease, setForceWithLease] = useState(false);
  const [includeTags, setIncludeTags] = useState(defaultPushTags);

  useEffect(() => {
    if (open && branch) {
      const defRem =
        remotes.find((r) => r.name === "origin")?.name ||
        remotes[0]?.name ||
        "origin";
      setRemote(defRem);
      setRemoteBranch(branch.name);
      setSetUpstream(!branch.upstream);
      setForceWithLease(false);
      setIncludeTags(defaultPushTags);
    }
  }, [open, branch, remotes, defaultPushTags]);

  if (!open || !branch) return null;

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        className="modal-card"
        style={{ width: 460 }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="modal-header">
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <ArrowUpFromLine size={16} color="var(--accent)" />
            <span>{tr(`推送分支 ${branch.name} 到远程`, `Push Branch ${branch.name} to Remote`)}</span>
          </div>
          <button className="btn-ghost" onClick={onClose}>
            <X size={16} />
          </button>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!remote.trim() || !remoteBranch.trim()) return;
            onSubmit(
              branch.name,
              remote.trim(),
              remoteBranch.trim(),
              setUpstream,
              forceWithLease,
              includeTags
            );
          }}
        >
          <div className="modal-body">
            <div className="form-field">
              <label>目标远程源</label>
              {remotes.length > 0 ? (
                <select value={remote} onChange={(e) => setRemote(e.target.value)}>
                  {remotes.map((r) => (
                    <option key={r.name} value={r.name}>
                      {r.name} ({r.fetchUrl})
                    </option>
                  ))}
                </select>
              ) : (
                <input
                  type="text"
                  value={remote}
                  onChange={(e) => setRemote(e.target.value)}
                  placeholder="origin"
                />
              )}
            </div>

            <div className="form-field">
              <label>目标远程分支名称</label>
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
              安全强制推送 (--force-with-lease，用于变基或修订提交后)
            </label>
          </div>

          <div className="modal-footer">
            <button type="button" className="btn" onClick={onClose}>
              取消
            </button>
            <button
              type="submit"
              className={forceWithLease ? "btn-danger" : "btn-primary"}
              disabled={!remote.trim() || !remoteBranch.trim()}
            >
              立即推送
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
  onClose,
  onPushFirstAndOpen,
  onToast,
}) => {
  const { tr } = useI18n();
  const [targetBranch, setTargetBranch] = useState("");
  const [prInfo, setPrInfo] = useState<PullRequestInfo | null>(null);
  const [errText, setErrText] = useState("");

  useEffect(() => {
    if (!open || !repoPath || !sourceBranch) return;
    setErrText("");
    gitApi
      .getPullRequestInfo(repoPath, sourceBranch, targetBranch)
      .then((info) => {
        setPrInfo(info);
        if (!targetBranch) {
          setTargetBranch(info.targetBranch);
        }
      })
      .catch((err) => {
        setPrInfo(null);
        setErrText(extractErrorMessage(err));
      });
  }, [open, repoPath, sourceBranch, targetBranch]);

  useEffect(() => {
    if (!open) {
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
      await gitApi.push(repoPath, {
        remote: info.remote,
        branch: `${info.localBranch}:${info.remoteBranch}`,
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
