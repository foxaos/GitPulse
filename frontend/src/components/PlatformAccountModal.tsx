import React, { useEffect, useMemo, useState } from "react";
import {
  X,
  KeyRound,
  Plus,
  Pencil,
  Trash2,
  Eye,
  EyeOff,
  Star,
  Check,
  ShieldCheck,
  Globe,
  RotateCcw,
} from "lucide-react";
import type { PlatformAccount, PlatformAccountInput } from "../types/git";
import { gitApi, extractErrorMessage } from "../services/api";
import { useI18n } from "../i18n";
import {
  PLATFORM_CATALOG,
  getPlatformDisplayLabel,
  normalizePlatformKey,
} from "../utils/platformAccounts";

interface PlatformAccountModalProps {
  open: boolean;
  accounts: PlatformAccount[];
  initialPlatform?: string;
  onClose: () => void;
  onAccountsChanged: (next: PlatformAccount[]) => void;
  onToast: (type: "success" | "error" | "info", msg: string) => void;
}

export const PlatformAccountModal: React.FC<PlatformAccountModalProps> = ({
  open,
  accounts,
  initialPlatform = "",
  onClose,
  onAccountsChanged,
  onToast,
}) => {
  const { lang, tr } = useI18n();

  const [filterPlatform, setFilterPlatform] = useState<string>("ALL");
  const [editingId, setEditingId] = useState<string>("");
  const [platform, setPlatform] = useState<string>("GitHub");
  const [host, setHost] = useState<string>("");
  const [label, setLabel] = useState<string>("");
  const [username, setUsername] = useState<string>("");
  const [password, setPassword] = useState<string>("");
  const [isDefault, setIsDefault] = useState<boolean>(true);
  const [showFormPass, setShowFormPass] = useState<boolean>(false);
  const [revealedIds, setRevealedIds] = useState<Record<string, boolean>>({});
  const [saving, setSaving] = useState<boolean>(false);

  useEffect(() => {
    if (open) {
      const normInit = normalizePlatformKey(initialPlatform);
      const targetPlat = normInit || "GitHub";
      setFilterPlatform(normInit ? normInit : "ALL");
      setEditingId("");
      setPlatform(targetPlat);
      setHost("");
      setLabel("");
      setUsername("");
      setPassword("");
      const hasExistingForPlat = accounts.some(
        (a) => normalizePlatformKey(a.platform) === targetPlat
      );
      setIsDefault(!hasExistingForPlat);
      setShowFormPass(false);
      setRevealedIds({});
    }
  }, [open, initialPlatform]);

  const countsByPlatform = useMemo(() => {
    const map: Record<string, number> = {};
    for (const acc of accounts) {
      const k = normalizePlatformKey(acc.platform) || "Custom";
      map[k] = (map[k] || 0) + 1;
    }
    return map;
  }, [accounts]);

  const filteredAccounts = useMemo(() => {
    if (filterPlatform === "ALL") return accounts;
    return accounts.filter(
      (a) => (normalizePlatformKey(a.platform) || "Custom") === filterPlatform
    );
  }, [accounts, filterPlatform]);

  const currentPlatformMeta = useMemo(
    () =>
      PLATFORM_CATALOG.find((p) => p.key === normalizePlatformKey(platform)) ||
      PLATFORM_CATALOG[0],
    [platform]
  );

  if (!open) return null;

  const resetFormToAdd = (nextPlat?: string) => {
    const target =
      nextPlat ||
      (filterPlatform !== "ALL" ? filterPlatform : platform || "GitHub");
    setEditingId("");
    setPlatform(target);
    setHost("");
    setLabel("");
    setUsername("");
    setPassword("");
    const hasExisting = accounts.some(
      (a) => normalizePlatformKey(a.platform) === normalizePlatformKey(target)
    );
    setIsDefault(!hasExisting);
    setShowFormPass(false);
  };

  const startEditAccount = (acc: PlatformAccount) => {
    setEditingId(acc.id);
    setPlatform(normalizePlatformKey(acc.platform) || "Custom");
    setHost(acc.host || "");
    setLabel(acc.label || "");
    setUsername(acc.username || "");
    setPassword(acc.password || "");
    setIsDefault(Boolean(acc.isDefault));
    setShowFormPass(false);
  };

  const handlePlatformChangeInForm = (nextPlat: string) => {
    setPlatform(nextPlat);
    if (!editingId) {
      const hasAny = accounts.some(
        (a) => normalizePlatformKey(a.platform) === normalizePlatformKey(nextPlat)
      );
      setIsDefault(!hasAny);
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanUser = username.trim();
    if (!cleanUser) {
      onToast("error", tr("请填写平台账号（用户名或邮箱）", "Please enter username or email"));
      return;
    }
    if (!editingId && !password) {
      onToast(
        "error",
        tr("新增账号时请填写密码或访问令牌 (Token)", "Please enter password or access token")
      );
      return;
    }

    setSaving(true);
    try {
      const payload: PlatformAccountInput = {
        id: editingId || "",
        platform,
        host: host.trim(),
        label: label.trim(),
        username: cleanUser,
        password,
        isDefault,
      };
      const updated = await gitApi.savePlatformAccount(payload);
      onAccountsChanged(updated);
      onToast(
        "success",
        editingId
          ? tr(
              `已更新 ${getPlatformDisplayLabel(platform, lang)} 账号「${cleanUser}」`,
              `Updated ${platform} account "${cleanUser}"`
            )
          : tr(
              `已添加 ${getPlatformDisplayLabel(platform, lang)} 账号「${cleanUser}」`,
              `Added ${platform} account "${cleanUser}"`
            )
      );
      const nextHasAny = updated.some(
        (a) => normalizePlatformKey(a.platform) === normalizePlatformKey(platform)
      );
      setEditingId("");
      setUsername("");
      setPassword("");
      setLabel("");
      setHost("");
      setIsDefault(!nextHasAny);
      setShowFormPass(false);
    } catch (err) {
      onToast("error", extractErrorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (acc: PlatformAccount) => {
    if (
      !window.confirm(
        tr(
          `确定删除 ${getPlatformDisplayLabel(acc.platform, lang)} 账号「${acc.username}」吗？`,
          `Delete ${acc.platform} account "${acc.username}"?`
        )
      )
    ) {
      return;
    }
    try {
      const updated = await gitApi.deletePlatformAccount(acc.id);
      onAccountsChanged(updated);
      if (editingId === acc.id) {
        resetFormToAdd(acc.platform);
      }
      onToast(
        "info",
        tr(
          `已删除 ${acc.platform} 账号「${acc.username}」`,
          `Deleted ${acc.platform} account "${acc.username}"`
        )
      );
    } catch (err) {
      onToast("error", extractErrorMessage(err));
    }
  };

  const handleSetDefault = async (acc: PlatformAccount) => {
    try {
      const updated = await gitApi.setDefaultPlatformAccount(acc.id);
      onAccountsChanged(updated);
      onToast(
        "success",
        tr(
          `已将「${acc.username}」设为 ${acc.platform} 默认自动填充账号`,
          `Set "${acc.username}" as default ${acc.platform} account`
        )
      );
    } catch (err) {
      onToast("error", extractErrorMessage(err));
    }
  };

  return (
    <div
      className="modal-backdrop"
      style={{ zIndex: 1200 }}
      onClick={onClose}
    >
      <div
        className="modal-card"
        style={{ width: 760, maxHeight: "90vh" }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="modal-header">
          <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
            <KeyRound size={16} color="var(--accent)" />
            <span>
              {tr(
                "远程平台账号统一管理 (GitHub / Gitee / GitLab / 云效等)",
                "Unified Remote Platform Account Manager"
              )}
            </span>
            <span className="badge badge-accent">
              {tr(`共 ${accounts.length} 个账号`, `${accounts.length} Saved`)}
            </span>
          </div>
          <button className="btn-ghost" onClick={onClose}>
            <X size={16} />
          </button>
        </div>

        <div className="modal-body" style={{ gap: 14 }}>
          {/* 顶部提示说明 */}
          <div
            style={{
              padding: "9px 12px",
              borderRadius: 8,
              background: "var(--accent-soft)",
              border: "1px solid rgba(56, 189, 248, 0.3)",
              display: "flex",
              alignItems: "center",
              gap: 8,
              fontSize: 12,
              color: "var(--text-primary)",
            }}
          >
            <ShieldCheck size={15} color="var(--accent)" style={{ flexShrink: 0 }} />
            <span>
              {tr(
                "在此统一添加、修改或删除各代码托管平台的账号与访问令牌（同一平台支持保存多个账号）。添加或克隆远程仓库选择对应平台时，将自动带出默认账号；有多个账号时自动下拉供您选择，也支持随时手动填写。",
                "Manage credentials across Git platforms (supports multiple accounts per platform). Adding or cloning a remote will auto-fill the matched platform account or show a dropdown selector when multiple accounts exist."
              )}
            </span>
          </div>

          {/* 新增 / 编辑平台账号表单卡片 */}
          <form
            onSubmit={handleSave}
            style={{
              padding: 12,
              borderRadius: 8,
              background: editingId ? "var(--bg-elevated)" : "var(--bg-app)",
              border: editingId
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
                flexWrap: "wrap",
              }}
            >
              <div style={{ display: "flex", alignItems: "center", gap: 7, fontWeight: 600, fontSize: 12.5 }}>
                {editingId ? (
                  <>
                    <Pencil size={13} color="var(--accent)" />
                    <span style={{ color: "var(--accent)" }}>
                      {tr("修改已保存的平台账号", "Edit Saved Platform Account")}
                    </span>
                  </>
                ) : (
                  <>
                    <Plus size={14} color="var(--accent)" />
                    <span>
                      {tr("添加新的远程平台账号", "Add New Platform Account")}
                    </span>
                  </>
                )}
              </div>

              {editingId && (
                <button
                  type="button"
                  className="btn btn-xs"
                  onClick={() => resetFormToAdd()}
                >
                  <RotateCcw size={11} />
                  {tr("取消编辑，切回新增", "Cancel Edit")}
                </button>
              )}
            </div>

            {/* 快捷平台选择胶囊 */}
            <div style={{ display: "flex", alignItems: "center", gap: 5, flexWrap: "wrap" }}>
              <span style={{ fontSize: 11.5, color: "var(--text-muted)" }}>
                {tr("选择平台：", "Platform:")}
              </span>
              {PLATFORM_CATALOG.map((p) => {
                const active = normalizePlatformKey(platform) === p.key;
                const cnt = countsByPlatform[p.key] || 0;
                return (
                  <button
                    key={p.key}
                    type="button"
                    className="btn btn-xs"
                    style={{
                      borderColor: active ? "var(--accent)" : undefined,
                      background: active ? "var(--bg-active)" : undefined,
                      color: active ? "var(--accent)" : undefined,
                      fontWeight: active ? 600 : 400,
                    }}
                    onClick={() => handlePlatformChangeInForm(p.key)}
                  >
                    <span>{p.key === "Custom" ? tr("自建/其他", "Custom") : p.key}</span>
                    {cnt > 0 && (
                      <span
                        className="badge badge-neutral"
                        style={{ padding: "0 4px", fontSize: 10 }}
                      >
                        {cnt}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>

            <div
              style={{
                display: "grid",
                gridTemplateColumns: "155px 1fr 1fr",
                gap: 8,
              }}
            >
              <div className="form-field">
                <label>{tr("所属平台", "Platform")}</label>
                <select
                  value={normalizePlatformKey(platform) || "Custom"}
                  onChange={(e) => handlePlatformChangeInForm(e.target.value)}
                >
                  {PLATFORM_CATALOG.map((p) => (
                    <option key={p.key} value={p.key}>
                      {lang === "zh" ? p.labelZh : p.labelEn}
                    </option>
                  ))}
                </select>
              </div>

              <div className="form-field">
                <label>{tr("账号 (用户名 / 邮箱) *", "Username / Email *")}</label>
                <input
                  type="text"
                  required
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder={tr("例如: octocat 或 user@example.com", "e.g. octocat")}
                />
              </div>

              <div className="form-field">
                <label>
                  {tr("密码 / 访问令牌 (Token)", "Password / Access Token")}
                  {editingId ? tr(" (可修改)", " (Editable)") : " *"}
                </label>
                <div style={{ display: "flex", gap: 4 }}>
                  <input
                    type={showFormPass ? "text" : "password"}
                    style={{ flex: 1 }}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder={
                      editingId
                        ? tr("输入新密码/Token覆盖，留空则保留原密码", "Leave blank to keep existing")
                        : tr("密码或个人访问令牌 PAT Token", "Password or PAT token")
                    }
                  />
                  <button
                    type="button"
                    className="btn-ghost"
                    onClick={() => setShowFormPass((s) => !s)}
                    title={showFormPass ? tr("隐藏", "Hide") : tr("显示", "Show")}
                  >
                    {showFormPass ? <EyeOff size={14} /> : <Eye size={14} />}
                  </button>
                </div>
              </div>
            </div>

            <div
              style={{
                display: "grid",
                gridTemplateColumns: "1fr 1fr auto",
                gap: 8,
                alignItems: "end",
              }}
            >
              <div className="form-field">
                <label>{tr("账号备注 / 别名 (选填，便于多账号区分)", "Label / Alias (optional)")}</label>
                <input
                  type="text"
                  value={label}
                  onChange={(e) => setLabel(e.target.value)}
                  placeholder={tr("如：个人主账号 / 公司研发号", "e.g. Personal / Work")}
                />
              </div>

              <div className="form-field">
                <label>{tr("自定义域名 Host (选填，自建 GitLab/Gitea 可填)", "Custom Host (optional)")}</label>
                <input
                  type="text"
                  value={host}
                  onChange={(e) => setHost(e.target.value)}
                  placeholder={
                    currentPlatformMeta.defaultHost || "git.company.com"
                  }
                />
              </div>

              <div style={{ display: "flex", alignItems: "center", gap: 8, paddingBottom: 2 }}>
                <label
                  style={{
                    display: "inline-flex",
                    alignItems: "center",
                    gap: 5,
                    fontSize: 12,
                    cursor: "pointer",
                    whiteSpace: "nowrap",
                  }}
                >
                  <input
                    type="checkbox"
                    checked={isDefault}
                    onChange={(e) => setIsDefault(e.target.checked)}
                    style={{ accentColor: "var(--accent)" }}
                  />
                  {tr("设为该平台默认", "Default for platform")}
                </label>

                <button
                  type="submit"
                  className="btn-primary"
                  disabled={saving || !username.trim() || (!editingId && !password)}
                >
                  {editingId ? (
                    <>
                      <Check size={14} />
                      {saving ? tr("保存中...", "Saving...") : tr("保存修改", "Update Account")}
                    </>
                  ) : (
                    <>
                      <Plus size={14} />
                      {saving ? tr("添加中...", "Adding...") : tr("添加账号", "Add Account")}
                    </>
                  )}
                </button>
              </div>
            </div>
          </form>

          {/* 已保存的平台账号列表 + 平台筛选栏 */}
          <div style={{ display: "flex", flexDirection: "column", gap: 9 }}>
            <div
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 8,
                flexWrap: "wrap",
              }}
            >
              <span style={{ fontSize: 12.5, fontWeight: 600, color: "var(--text-secondary)" }}>
                {tr(
                  `已保存的平台账号列表 (${filteredAccounts.length})`,
                  `Saved Platform Accounts (${filteredAccounts.length})`
                )}
              </span>

              {accounts.length > 0 && (
                <div style={{ display: "flex", alignItems: "center", gap: 4, flexWrap: "wrap" }}>
                  <button
                    type="button"
                    className={`btn btn-xs ${filterPlatform === "ALL" ? "active" : ""}`}
                    style={{
                      borderColor: filterPlatform === "ALL" ? "var(--accent)" : undefined,
                      color: filterPlatform === "ALL" ? "var(--accent)" : undefined,
                    }}
                    onClick={() => setFilterPlatform("ALL")}
                  >
                    {tr("全部", "All")} ({accounts.length})
                  </button>
                  {Object.entries(countsByPlatform).map(([platKey, cnt]) => (
                    <button
                      key={platKey}
                      type="button"
                      className="btn btn-xs"
                      style={{
                        borderColor: filterPlatform === platKey ? "var(--accent)" : undefined,
                        color: filterPlatform === platKey ? "var(--accent)" : undefined,
                      }}
                      onClick={() => setFilterPlatform(platKey)}
                    >
                      {platKey === "Custom" ? tr("自建/其他", "Custom") : platKey} ({cnt})
                    </button>
                  ))}
                </div>
              )}
            </div>

            {filteredAccounts.length === 0 ? (
              <div
                style={{
                  padding: "20px 14px",
                  borderRadius: 8,
                  background: "var(--bg-elevated)",
                  border: "1px dashed var(--border-strong)",
                  textAlign: "center",
                  color: "var(--text-muted)",
                  fontSize: 12.5,
                }}
              >
                {accounts.length === 0
                  ? tr(
                      "暂未保存任何远程平台账号。在上方添加 GitHub / Gitee / GitLab 等账号后，添加远程仓库时即可一键自动填充或下拉切换多账号。",
                      "No platform accounts saved yet. Add your GitHub / Gitee / GitLab accounts above to auto-fill credentials when adding remotes."
                    )
                  : tr("该平台筛选条件下暂无账号记录", "No accounts under this platform filter")}
              </div>
            ) : (
              <div style={{ display: "flex", flexDirection: "column", gap: 7 }}>
                {filteredAccounts.map((acc) => {
                  const isBeingEdited = editingId === acc.id;
                  const platKey = normalizePlatformKey(acc.platform) || "Custom";
                  const samePlatCount = countsByPlatform[platKey] || 1;
                  const isRevealed = Boolean(revealedIds[acc.id]);

                  return (
                    <div
                      key={acc.id}
                      style={{
                        padding: "10px 12px",
                        borderRadius: 8,
                        background: "var(--bg-elevated)",
                        border: isBeingEdited
                          ? "1px solid var(--accent)"
                          : acc.isDefault
                          ? "1px solid rgba(34, 197, 94, 0.35)"
                          : "1px solid var(--border-subtle)",
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "space-between",
                        gap: 10,
                        flexWrap: "wrap",
                      }}
                    >
                      <div style={{ display: "flex", flexDirection: "column", gap: 4, minWidth: 0, flex: "1 1 280px" }}>
                        <div style={{ display: "flex", alignItems: "center", gap: 7, flexWrap: "wrap" }}>
                          <span className="badge badge-accent" style={{ fontWeight: 600 }}>
                            <Globe size={11} />
                            {getPlatformDisplayLabel(acc.platform, lang)}
                          </span>

                          <span className="mono" style={{ fontWeight: 700, fontSize: 13.5 }}>
                            {acc.username}
                          </span>

                          {acc.label && (
                            <span className="badge badge-purple">{acc.label}</span>
                          )}

                          {acc.host && (
                            <span className="badge badge-neutral mono">{acc.host}</span>
                          )}

                          {acc.isDefault && (
                            <span className="badge badge-success">
                              <Star size={10} fill="currentColor" />
                              {tr("默认自动填充", "Default")}
                            </span>
                          )}
                        </div>

                        <div
                          style={{
                            display: "flex",
                            alignItems: "center",
                            gap: 8,
                            fontSize: 11.5,
                            color: "var(--text-secondary)",
                          }}
                        >
                          <span>{tr("令牌/密码：", "Token/Pass:")}</span>
                          <span className="mono">
                            {isRevealed
                              ? acc.password || tr("(空)", "(empty)")
                              : acc.password
                              ? `${"•".repeat(Math.min(14, Math.max(8, acc.password.length)))}`
                              : tr("(未设置)", "(none)")}
                          </span>
                          {acc.password && (
                            <button
                              type="button"
                              className="btn-ghost btn-xs"
                              style={{ padding: "1px 4px" }}
                              onClick={() =>
                                setRevealedIds((prev) => ({
                                  ...prev,
                                  [acc.id]: !prev[acc.id],
                                }))
                              }
                              title={isRevealed ? tr("隐藏密码/令牌", "Hide") : tr("查看密码/令牌", "Reveal")}
                            >
                              {isRevealed ? <EyeOff size={12} /> : <Eye size={12} />}
                            </button>
                          )}
                          {acc.updatedAt && (
                            <span style={{ color: "var(--text-muted)", marginLeft: 4 }}>
                              {tr(`更新于 ${acc.updatedAt}`, `Updated ${acc.updatedAt}`)}
                            </span>
                          )}
                        </div>
                      </div>

                      <div style={{ display: "flex", alignItems: "center", gap: 6, flexShrink: 0 }}>
                        {!acc.isDefault && samePlatCount > 1 && (
                          <button
                            type="button"
                            className="btn btn-xs"
                            onClick={() => handleSetDefault(acc)}
                            title={tr(
                              "设为该平台默认自动填充的首选账号",
                              "Set as default account for this platform"
                            )}
                          >
                            <Star size={11} />
                            {tr("设为默认", "Set Default")}
                          </button>
                        )}

                        <button
                          type="button"
                          className="btn btn-xs"
                          style={{
                            borderColor: isBeingEdited ? "var(--accent)" : undefined,
                            color: isBeingEdited ? "var(--accent)" : undefined,
                          }}
                          onClick={() =>
                            isBeingEdited ? resetFormToAdd() : startEditAccount(acc)
                          }
                        >
                          <Pencil size={11} />
                          {isBeingEdited ? tr("编辑中", "Editing") : tr("修改", "Edit")}
                        </button>

                        <button
                          type="button"
                          className="btn-danger btn-xs"
                          onClick={() => handleDelete(acc)}
                        >
                          <Trash2 size={11} />
                          {tr("删除", "Delete")}
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        <div className="modal-footer">
          <button type="button" className="btn" onClick={onClose}>
            {tr("完成并关闭", "Done & Close")}
          </button>
        </div>
      </div>
    </div>
  );
};
