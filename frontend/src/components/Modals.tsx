import React, { useEffect, useState } from "react";
import {
  X,
  AlertTriangle,
  ShieldCheck,
  ShieldAlert,
  Flame,
  KeyRound,
  Eye,
  EyeOff,
} from "lucide-react";
import type { CloneOptions, CommitNode, InitOptions, PlatformAccount } from "../types/git";
import { gitApi } from "../services/api";
import { useI18n } from "../i18n";
import {
  PLATFORM_CATALOG,
  detectPlatformFromUrlOrName,
  formatPlatformAccountOption,
  getAccountsForPlatform,
  getDefaultAccountForPlatform,
  getPlatformDisplayLabel,
  normalizePlatformKey,
} from "../utils/platformAccounts";

/* ==================== 1. 克隆远程仓库弹窗（支持私有仓库账号与密码/Token 及平台账号自动填充） ==================== */
export const CloneModal: React.FC<{
  open: boolean;
  busy: boolean;
  platformAccounts?: PlatformAccount[];
  onOpenAccountManager?: (initialPlatform?: string) => void;
  onClose: () => void;
  onSubmit: (opts: CloneOptions) => void;
}> = ({
  open,
  busy,
  platformAccounts = [],
  onOpenAccountManager,
  onClose,
  onSubmit,
}) => {
  const { lang, tr } = useI18n();
  const [url, setUrl] = useState("");
  const [selectedPlatform, setSelectedPlatform] = useState("");
  const [selectedAccountId, setSelectedAccountId] = useState("");
  const [isAutoFilled, setIsAutoFilled] = useState(false);
  const [parentDir, setParentDir] = useState("");
  const [folderName, setFolderName] = useState("");
  const [branch, setBranch] = useState("");
  const [shallow, setShallow] = useState(false);
  const [recurseSubmodules, setRecurseSubmodules] = useState(true);
  const [group, setGroup] = useState("默认分组");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [showPass, setShowPass] = useState(false);

  const effectivePlatform =
    normalizePlatformKey(selectedPlatform) ||
    detectPlatformFromUrlOrName(url, "", platformAccounts);

  const matchedAccounts = effectivePlatform
    ? getAccountsForPlatform(platformAccounts, effectivePlatform, url)
    : [];

  useEffect(() => {
    const trimmed = url.trim().replace(/\/+$/, "");
    if (!trimmed) return;
    const seg = trimmed.split("/").pop() || "";
    const derived = seg.replace(/\.git$/i, "");
    if (derived) setFolderName(derived);
  }, [url]);

  useEffect(() => {
    if (!open) return;
    if (selectedAccountId && selectedAccountId !== "__manual__") {
      const found = platformAccounts.find((a) => a.id === selectedAccountId);
      if (found && isAutoFilled) {
        setUsername(found.username);
        setPassword(found.password);
        return;
      }
    }
    if (
      effectivePlatform &&
      selectedAccountId !== "__manual__" &&
      !username.trim() &&
      !password
    ) {
      const def = getDefaultAccountForPlatform(
        platformAccounts,
        effectivePlatform,
        url
      );
      if (def) {
        setUsername(def.username);
        setPassword(def.password);
        setSelectedAccountId(def.id);
        setIsAutoFilled(true);
      }
    }
  }, [platformAccounts, effectivePlatform, open]);

  if (!open) return null;

  const applyPlatformChoice = (plat: string, currentUrl: string) => {
    const norm = normalizePlatformKey(plat);
    const def = norm
      ? getDefaultAccountForPlatform(platformAccounts, norm, currentUrl)
      : null;
    if (def) {
      setUsername(def.username);
      setPassword(def.password);
      setSelectedAccountId(def.id);
      setIsAutoFilled(true);
    } else if (isAutoFilled) {
      setUsername("");
      setPassword("");
      setSelectedAccountId("__manual__");
      setIsAutoFilled(false);
    }
  };

  const targetDir =
    parentDir && folderName
      ? `${parentDir.replace(/[\\/]+$/, "")}/${folderName}`
      : parentDir || folderName;

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card" style={{ width: 560 }} onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <span>{tr("克隆远程 Git 仓库 (git clone)", "Clone Remote Git Repository (git clone)")}</span>
          <button className="btn-ghost" onClick={onClose}>
            <X size={16} />
          </button>
        </div>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            onSubmit({
              url,
              targetDir,
              branch,
              depth: shallow ? 1 : 0,
              recurseSubmodules,
              group,
              username: username.trim(),
              password,
            });
          }}
        >
          <div className="modal-body">
            <div style={{ display: "grid", gridTemplateColumns: "155px 1fr", gap: 8 }}>
              <div className="form-field">
                <label>{tr("所属平台", "Platform")}</label>
                <select
                  value={normalizePlatformKey(selectedPlatform)}
                  onChange={(e) => {
                    const val = e.target.value;
                    setSelectedPlatform(val);
                    const resolved =
                      normalizePlatformKey(val) ||
                      detectPlatformFromUrlOrName(url, "", platformAccounts);
                    applyPlatformChoice(resolved, url);
                  }}
                >
                  <option value="">
                    {effectivePlatform
                      ? tr(`自动: ${effectivePlatform}`, `Auto: ${effectivePlatform}`)
                      : tr("自动识别平台", "Auto Detect")}
                  </option>
                  {PLATFORM_CATALOG.map((p) => (
                    <option key={p.key} value={p.key}>
                      {lang === "zh" ? p.labelZh : p.labelEn}
                    </option>
                  ))}
                </select>
              </div>

              <div className="form-field">
                <label>{tr("远程仓库地址 (HTTPS 或 SSH)", "Remote Repository URL (HTTPS or SSH)")}</label>
                <input
                  type="text"
                  required
                  autoFocus
                  value={url}
                  onChange={(e) => {
                    const v = e.target.value;
                    setUrl(v);
                    const detected = detectPlatformFromUrlOrName(v, "", platformAccounts);
                    if (detected) {
                      setSelectedPlatform(detected);
                      if (isAutoFilled || (!username.trim() && !password)) {
                        applyPlatformChoice(detected, v);
                      }
                    }
                  }}
                  placeholder="https://github.com/wailsapp/wails.git 或 git@..."
                />
              </div>
            </div>

            {/* 私有仓库账号密码认证（自动匹配对应平台账号，支持多账号下拉选择与手动输入） */}
            <div
              style={{
                padding: "10px 12px",
                borderRadius: 8,
                background: "var(--bg-elevated)",
                border:
                  matchedAccounts.length > 1
                    ? "1px solid rgba(56, 189, 248, 0.45)"
                    : "1px solid var(--border-subtle)",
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
                  gap: 6,
                  flexWrap: "wrap",
                }}
              >
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: 6,
                    fontSize: 12,
                    fontWeight: 600,
                    color: "var(--text-secondary)",
                  }}
                >
                  <KeyRound size={13} color="var(--accent)" />
                  <span>
                    {tr(
                      "私有仓库账号与密码 / 访问令牌 (公开仓库可留空)",
                      "Private Repo Username & Password / PAT (optional for public)"
                    )}
                  </span>
                </div>

                {onOpenAccountManager && (
                  <button
                    type="button"
                    className="btn btn-xs"
                    onClick={() => onOpenAccountManager(effectivePlatform)}
                  >
                    <KeyRound size={11} color="var(--accent)" />
                    {tr("平台账号管理", "Manage Accounts")}
                    {platformAccounts.length > 0 ? ` (${platformAccounts.length})` : ""}
                  </button>
                )}
              </div>

              {(matchedAccounts.length > 0 ||
                (!effectivePlatform && platformAccounts.length > 0)) && (
                <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                  <span style={{ fontSize: 11.5, color: "var(--accent)" }}>
                    {matchedAccounts.length > 1
                      ? tr(
                          `${getPlatformDisplayLabel(effectivePlatform, lang)} 已有 ${matchedAccounts.length} 个账号，请下拉选择：`,
                          `Select ${effectivePlatform} account (${matchedAccounts.length}):`
                        )
                      : matchedAccounts.length === 1
                      ? tr(`已匹配 ${effectivePlatform} 账号：`, `${effectivePlatform} account:`)
                      : tr("选择已存平台账号：", "Saved accounts:")}
                  </span>
                  <select
                    style={{ flex: 1, minWidth: 180, padding: "4px 8px", fontSize: 12 }}
                    value={
                      selectedAccountId ||
                      (isAutoFilled && matchedAccounts[0]
                        ? matchedAccounts[0].id
                        : "__manual__")
                    }
                    onChange={(e) => {
                      const val = e.target.value;
                      if (val === "__manual__") {
                        setSelectedAccountId("__manual__");
                        if (isAutoFilled) {
                          setUsername("");
                          setPassword("");
                        }
                        setIsAutoFilled(false);
                        return;
                      }
                      const picked = platformAccounts.find((a) => a.id === val);
                      if (picked) {
                        setSelectedAccountId(picked.id);
                        setUsername(picked.username);
                        setPassword(picked.password);
                        setIsAutoFilled(true);
                      }
                    }}
                  >
                    {(matchedAccounts.length > 0 ? matchedAccounts : platformAccounts).map(
                      (acc) => (
                        <option key={acc.id} value={acc.id}>
                          {formatPlatformAccountOption(
                            acc,
                            tr,
                            matchedAccounts.length === 0
                          )}
                        </option>
                      )
                    )}
                    <option value="__manual__">
                      {tr("✎ 手动输入其他账号...", "✎ Enter manually...")}
                    </option>
                  </select>
                </div>
              )}

              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
                <input
                  type="text"
                  value={username}
                  onChange={(e) => {
                    setUsername(e.target.value);
                    setSelectedAccountId("__manual__");
                    setIsAutoFilled(false);
                  }}
                  placeholder={tr("账号 (用户名 / 邮箱)", "Username / Email")}
                />
                <div style={{ display: "flex", gap: 4 }}>
                  <input
                    type={showPass ? "text" : "password"}
                    style={{ flex: 1 }}
                    value={password}
                    onChange={(e) => {
                      setPassword(e.target.value);
                      setSelectedAccountId("__manual__");
                      setIsAutoFilled(false);
                    }}
                    placeholder={tr("密码或个人访问令牌 Token", "Password or PAT Token")}
                  />
                  <button
                    type="button"
                    className="btn-ghost"
                    onClick={() => setShowPass((s) => !s)}
                    title={showPass ? "隐藏密码" : "显示密码"}
                  >
                    {showPass ? <EyeOff size={14} /> : <Eye size={14} />}
                  </button>
                </div>
              </div>
            </div>

            <div className="form-field">
              <label>{tr("存放父级文件夹", "Parent Directory")}</label>
              <div style={{ display: "flex", gap: 6 }}>
                <input
                  type="text"
                  required
                  style={{ flex: 1 }}
                  value={parentDir}
                  onChange={(e) => setParentDir(e.target.value)}
                  placeholder="选择本地工作空间目录..."
                />
                <button
                  type="button"
                  className="btn"
                  onClick={async () => {
                    const dir = await gitApi.pickDirectory("选择克隆存放父级目录");
                    if (dir) setParentDir(dir);
                  }}
                >
                  {tr("浏览...", "Browse...")}
                </button>
              </div>
            </div>

            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
              <div className="form-field">
                <label>{tr("本地仓库文件夹名 (自动推导)", "Local Folder Name")}</label>
                <input
                  type="text"
                  required
                  value={folderName}
                  onChange={(e) => setFolderName(e.target.value)}
                  placeholder="my-project"
                />
              </div>
              <div className="form-field">
                <label>{tr("工作台分组标签", "Workspace Group")}</label>
                <input
                  type="text"
                  value={group}
                  onChange={(e) => setGroup(e.target.value)}
                  placeholder="默认分组"
                />
              </div>
            </div>

            <div className="form-field">
              <label>{tr("指定分支 (留空则检出远程默认分支)", "Branch (optional, defaults to remote HEAD)")}</label>
              <input
                type="text"
                value={branch}
                onChange={(e) => setBranch(e.target.value)}
                placeholder="例如 main 或 develop"
              />
            </div>

            <div style={{ display: "flex", gap: 16, fontSize: 12.5 }}>
              <label style={{ display: "flex", alignItems: "center", gap: 6, cursor: "pointer" }}>
                <input
                  type="checkbox"
                  checked={shallow}
                  onChange={(e) => setShallow(e.target.checked)}
                />
                {tr("极速浅克隆 (--depth=1)", "Shallow clone (--depth=1)")}
              </label>
              <label style={{ display: "flex", alignItems: "center", gap: 6, cursor: "pointer" }}>
                <input
                  type="checkbox"
                  checked={recurseSubmodules}
                  onChange={(e) => setRecurseSubmodules(e.target.checked)}
                />
                {tr("递归拉取子模块", "Recurse submodules")}
              </label>
            </div>

            {targetDir && (
              <div style={{ fontSize: 11.5, color: "var(--text-muted)" }}>
                目标路径: <span className="mono">{targetDir}</span>
              </div>
            )}
          </div>
          <div className="modal-footer">
            <button type="button" className="btn" onClick={onClose}>
              {tr("取消", "Cancel")}
            </button>
            <button
              type="submit"
              className="btn-primary"
              disabled={busy || !url.trim() || !targetDir}
            >
              {busy ? tr("正在克隆...", "Cloning...") : tr("开始克隆并打开", "Clone & Open")}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

/* ==================== 2. 新建初始化仓库弹窗 ==================== */
export const InitModal: React.FC<{
  open: boolean;
  busy: boolean;
  onClose: () => void;
  onSubmit: (opts: InitOptions) => void;
}> = ({ open, busy, onClose, onSubmit }) => {
  const { tr } = useI18n();
  const [path, setPath] = useState("");
  const [defaultBranch, setDefaultBranch] = useState("main");
  const [gitignoreTemplate, setGitignoreTemplate] = useState("go");
  const [createReadme, setCreateReadme] = useState(true);
  const [initialCommit, setInitialCommit] = useState(true);
  const [group, setGroup] = useState("默认分组");

  if (!open) return null;

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <span>{tr("新建并初始化本地 Git 仓库 (git init)", "Initialize New Local Repository (git init)")}</span>
          <button className="btn-ghost" onClick={onClose}>
            <X size={16} />
          </button>
        </div>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            onSubmit({
              path,
              defaultBranch,
              gitignoreTemplate,
              createReadme,
              initialCommit,
              group,
            });
          }}
        >
          <div className="modal-body">
            <div className="form-field">
              <label>{tr("仓库所在文件夹路径 (不存在将自动创建)", "Target Directory Path")}</label>
              <div style={{ display: "flex", gap: 6 }}>
                <input
                  type="text"
                  required
                  style={{ flex: 1 }}
                  value={path}
                  onChange={(e) => setPath(e.target.value)}
                  placeholder="选择或输入要初始化的目录..."
                />
                <button
                  type="button"
                  className="btn"
                  onClick={async () => {
                    const dir = await gitApi.pickDirectory("选择新建仓库文件夹");
                    if (dir) setPath(dir);
                  }}
                >
                  {tr("浏览...", "Browse...")}
                </button>
              </div>
            </div>

            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
              <div className="form-field">
                <label>{tr("初始默认主分支名", "Default Branch Name")}</label>
                <input
                  type="text"
                  value={defaultBranch}
                  onChange={(e) => setDefaultBranch(e.target.value)}
                  placeholder="main"
                />
              </div>
              <div className="form-field">
                <label>{tr(".gitignore 预设语言模板", ".gitignore Template")}</label>
                <select
                  value={gitignoreTemplate}
                  onChange={(e) => setGitignoreTemplate(e.target.value)}
                >
                  <option value="go">Go 语言项目</option>
                  <option value="node">Node.js / 前端项目</option>
                  <option value="python">Python 项目</option>
                  <option value="rust">Rust 项目</option>
                  <option value="java">Java / Gradle / Maven</option>
                  <option value="general">通用 IDE / 操作系统规则</option>
                  <option value="">不生成 .gitignore</option>
                </select>
              </div>
            </div>

            <div className="form-field">
              <label>{tr("工作台分组标签", "Workspace Group")}</label>
              <input
                type="text"
                value={group}
                onChange={(e) => setGroup(e.target.value)}
                placeholder="默认分组"
              />
            </div>

            <div style={{ display: "flex", gap: 16 }}>
              <label style={{ display: "flex", alignItems: "center", gap: 6, cursor: "pointer" }}>
                <input
                  type="checkbox"
                  checked={createReadme}
                  onChange={(e) => setCreateReadme(e.target.checked)}
                />
                {tr("自动创建 README.md", "Create README.md")}
              </label>
              <label style={{ display: "flex", alignItems: "center", gap: 6, cursor: "pointer" }}>
                <input
                  type="checkbox"
                  checked={initialCommit}
                  onChange={(e) => setInitialCommit(e.target.checked)}
                />
                {tr("立即完成首笔初始提交 (Initial Commit)", "Create Initial Commit")}
              </label>
            </div>
          </div>
          <div className="modal-footer">
            <button type="button" className="btn" onClick={onClose}>
              {tr("取消", "Cancel")}
            </button>
            <button type="submit" className="btn-primary" disabled={busy || !path.trim()}>
              {tr("初始化并打开", "Initialize & Open")}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

/* ==================== 3. 新建分支弹窗 ==================== */
export const CreateBranchModal: React.FC<{
  open: boolean;
  startPoint: string;
  onClose: () => void;
  onSubmit: (branchName: string, startPoint: string, checkout: boolean) => void;
}> = ({ open, startPoint, onClose, onSubmit }) => {
  const { tr } = useI18n();
  const [name, setName] = useState("");
  const [base, setBase] = useState(startPoint || "HEAD");
  const [checkout, setCheckout] = useState(true);

  useEffect(() => {
    setBase(startPoint || "HEAD");
    setName("");
  }, [startPoint, open]);

  if (!open) return null;

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card" style={{ width: 440 }} onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <span>{tr("新建分支 (git branch / checkout -b)", "Create New Branch")}</span>
          <button className="btn-ghost" onClick={onClose}>
            <X size={16} />
          </button>
        </div>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!name.trim()) return;
            onSubmit(name.trim(), base.trim(), checkout);
          }}
        >
          <div className="modal-body">
            <div className="form-field">
              <label>{tr("新分支名称 (支持 feature/xxx 层级命名)", "Branch Name (supports feature/xxx)")}</label>
              <input
                type="text"
                autoFocus
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="例如 feature/user-auth 或 fix/issue-42"
              />
            </div>
            <div className="form-field">
              <label>{tr("基于起点 (分支名 / 标签 / Commit Hash)", "Start Point (branch / tag / commit)")}</label>
              <input
                type="text"
                value={base}
                onChange={(e) => setBase(e.target.value)}
              />
            </div>
            <label style={{ display: "flex", alignItems: "center", gap: 6, cursor: "pointer" }}>
              <input
                type="checkbox"
                checked={checkout}
                onChange={(e) => setCheckout(e.target.checked)}
              />
              {tr("创建后立即切换到该新分支", "Checkout new branch immediately")}
            </label>
          </div>
          <div className="modal-footer">
            <button type="button" className="btn" onClick={onClose}>
              {tr("取消", "Cancel")}
            </button>
            <button type="submit" className="btn-primary" disabled={!name.trim()}>
              {tr("创建分支", "Create Branch")}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

/* ==================== 4. 合并分支可视化策略向导 ==================== */
export const MergeModal: React.FC<{
  open: boolean;
  sourceBranch: string;
  currentBranch: string;
  onClose: () => void;
  onSubmit: (noFF: boolean, squash: boolean, message: string) => void;
}> = ({ open, sourceBranch, currentBranch, onClose, onSubmit }) => {
  const { tr } = useI18n();
  const [strategy, setStrategy] = useState<"default" | "noff" | "squash">("default");
  const [msg, setMsg] = useState("");

  useEffect(() => {
    setStrategy("default");
    setMsg("");
  }, [open, sourceBranch]);

  if (!open) return null;

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <span>
            {tr("合并分支：", "Merge Branch: ")}<span className="mono">{sourceBranch}</span> →{" "}
            <span className="mono">{currentBranch}</span>
          </span>
          <button className="btn-ghost" onClick={onClose}>
            <X size={16} />
          </button>
        </div>
        <div className="modal-body">
          <div
            onClick={() => setStrategy("default")}
            style={{
              padding: 10,
              borderRadius: 8,
              border:
                strategy === "default"
                  ? "1px solid var(--accent)"
                  : "1px solid var(--border-subtle)",
              background: strategy === "default" ? "var(--bg-active)" : "var(--bg-elevated)",
              cursor: "pointer",
            }}
          >
            <div style={{ fontWeight: 600 }}>智能快进合并 (Fast-Forward 优先，推荐)</div>
            <div style={{ fontSize: 12, color: "var(--text-secondary)", marginTop: 2 }}>
              能线性快进则直接推进指针，产生分叉时自动创建合并提交节点。
            </div>
          </div>

          <div
            onClick={() => setStrategy("noff")}
            style={{
              padding: 10,
              borderRadius: 8,
              border:
                strategy === "noff"
                  ? "1px solid var(--accent)"
                  : "1px solid var(--border-subtle)",
              background: strategy === "noff" ? "var(--bg-active)" : "var(--bg-elevated)",
              cursor: "pointer",
            }}
          >
            <div style={{ fontWeight: 600 }}>强制保留合并分叉节点 (--no-ff)</div>
            <div style={{ fontSize: 12, color: "var(--text-secondary)", marginTop: 2 }}>
              始终生成独立的 Merge Commit，在提交拓扑树上清晰保留特性分支的起止轨迹。
            </div>
          </div>

          <div
            onClick={() => setStrategy("squash")}
            style={{
              padding: 10,
              borderRadius: 8,
              border:
                strategy === "squash"
                  ? "1px solid var(--accent)"
                  : "1px solid var(--border-subtle)",
              background: strategy === "squash" ? "var(--bg-active)" : "var(--bg-elevated)",
              cursor: "pointer",
            }}
          >
            <div style={{ fontWeight: 600 }}>压缩合并到暂存区 (--squash)</div>
            <div style={{ fontSize: 12, color: "var(--text-secondary)", marginTop: 2 }}>
              将来源分支的所有零碎提交合并整理进当前暂存区，由您撰写一条干净的总提交。
            </div>
          </div>

          {strategy !== "squash" && (
            <div className="form-field">
              <label>自定义合并提交说明 (选填)</label>
              <input
                type="text"
                value={msg}
                onChange={(e) => setMsg(e.target.value)}
                placeholder={`Merge branch '${sourceBranch}' into ${currentBranch}`}
              />
            </div>
          )}
        </div>
        <div className="modal-footer">
          <button className="btn" onClick={onClose}>
            {tr("取消", "Cancel")}
          </button>
          <button
            className="btn-primary"
            onClick={() =>
              onSubmit(strategy === "noff", strategy === "squash", msg)
            }
          >
            {tr("立即执行合并", "Merge Now")}
          </button>
        </div>
      </div>
    </div>
  );
};

/* ==================== 5. 三模式风险可视化 Reset 重置弹窗 ==================== */
export const ResetModal: React.FC<{
  open: boolean;
  commit: CommitNode | null;
  currentBranch: string;
  onClose: () => void;
  onSubmit: (hash: string, mode: "soft" | "mixed" | "hard") => void;
}> = ({ open, commit, currentBranch, onClose, onSubmit }) => {
  const { tr } = useI18n();
  const [mode, setMode] = useState<"soft" | "mixed" | "hard">("mixed");
  const [confirmHard, setConfirmHard] = useState(false);

  useEffect(() => {
    setMode("mixed");
    setConfirmHard(false);
  }, [open, commit]);

  if (!open || !commit) return null;

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <span>
            重置分支 <span className="mono">{currentBranch}</span> 到{" "}
            <span className="mono">{commit.shortHash}</span>
          </span>
          <button className="btn-ghost" onClick={onClose}>
            <X size={16} />
          </button>
        </div>
        <div className="modal-body">
          <div
            style={{
              padding: "8px 10px",
              borderRadius: 6,
              background: "var(--bg-elevated)",
              fontSize: 12,
            }}
          >
            目标提交：<strong>{commit.subject}</strong> ({commit.relativeDate})
          </div>

          <div
            onClick={() => setMode("soft")}
            style={{
              padding: 11,
              borderRadius: 8,
              border:
                mode === "soft"
                  ? "1px solid var(--success)"
                  : "1px solid var(--border-subtle)",
              background: mode === "soft" ? "var(--success-soft)" : "var(--bg-elevated)",
              cursor: "pointer",
              display: "flex",
              gap: 10,
            }}
          >
            <ShieldCheck size={18} color="var(--success)" style={{ flexShrink: 0, marginTop: 2 }} />
            <div>
              <div style={{ fontWeight: 600 }}>软重置 (Soft Reset · --soft) — 最安全</div>
              <div style={{ fontSize: 12, color: "var(--text-secondary)", marginTop: 2 }}>
                仅回退分支指向，中间所有代码改动全部完好保留在「已暂存区」，非常适合把最近几次零碎提交重新合并成一次提交。
              </div>
            </div>
          </div>

          <div
            onClick={() => setMode("mixed")}
            style={{
              padding: 11,
              borderRadius: 8,
              border:
                mode === "mixed"
                  ? "1px solid var(--accent)"
                  : "1px solid var(--border-subtle)",
              background: mode === "mixed" ? "var(--bg-active)" : "var(--bg-elevated)",
              cursor: "pointer",
              display: "flex",
              gap: 10,
            }}
          >
            <ShieldAlert size={18} color="var(--accent)" style={{ flexShrink: 0, marginTop: 2 }} />
            <div>
              <div style={{ fontWeight: 600 }}>混合重置 (Mixed Reset · --mixed) — 默认推荐</div>
              <div style={{ fontSize: 12, color: "var(--text-secondary)", marginTop: 2 }}>
                回退分支指针并清空暂存区，但您的所有文件代码修改仍完整保留在本地工作区，不会丢代码。
              </div>
            </div>
          </div>

          <div
            onClick={() => setMode("hard")}
            style={{
              padding: 11,
              borderRadius: 8,
              border:
                mode === "hard"
                  ? "1px solid var(--danger)"
                  : "1px solid var(--border-subtle)",
              background: mode === "hard" ? "var(--danger-soft)" : "var(--bg-elevated)",
              cursor: "pointer",
              display: "flex",
              gap: 10,
            }}
          >
            <Flame size={18} color="var(--danger)" style={{ flexShrink: 0, marginTop: 2 }} />
            <div>
              <div style={{ fontWeight: 600, color: "var(--danger)" }}>
                强力重置 (Hard Reset · --hard) — 高风险
              </div>
              <div style={{ fontSize: 12, color: "var(--text-secondary)", marginTop: 2 }}>
                彻底回滚代码树并丢弃工作区所有未提交修改！（注：已提交过的历史记录即使硬重置，仍可在「工具箱 → 时光机 Reflog」找回）
              </div>
            </div>
          </div>

          {mode === "hard" && (
            <label
              style={{
                display: "flex",
                alignItems: "center",
                gap: 6,
                padding: "8px 10px",
                borderRadius: 6,
                background: "var(--danger-soft)",
                color: "var(--danger)",
                fontWeight: 500,
                cursor: "pointer",
              }}
            >
              <input
                type="checkbox"
                checked={confirmHard}
                onChange={(e) => setConfirmHard(e.target.checked)}
              />
              <AlertTriangle size={14} /> 我已知晓强力重置会彻底丢弃当前未提交的本地修改
            </label>
          )}
        </div>
        <div className="modal-footer">
          <button className="btn" onClick={onClose}>
            {tr("取消", "Cancel")}
          </button>
          <button
            className={mode === "hard" ? "btn-danger" : "btn-primary"}
            disabled={mode === "hard" && !confirmHard}
            onClick={() => onSubmit(commit.hash, mode)}
          >
            {tr(`确认执行 ${mode.toUpperCase()} 重置`, `Confirm ${mode.toUpperCase()} Reset`)}
          </button>
        </div>
      </div>
    </div>
  );
};
