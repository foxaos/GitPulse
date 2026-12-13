import React, { useEffect, useState } from "react";
import { useI18n } from "../i18n";
import {
  Archive,
  Tag,
  Plus,
  Play,
  Download,
  Trash2,
  GitBranch,
  UploadCloud,
  Check,
} from "lucide-react";
import type { RemoteInfo, StashInfo, TagInfo } from "../types/git";
import { gitApi, extractErrorMessage } from "../services/api";

interface StashTagViewProps {
  repoPath: string;
  stashes: StashInfo[];
  tags: TagInfo[];
  remotes?: RemoteInfo[];
  busy: boolean;
  onRefreshAll: () => void;
  onToast: (type: "success" | "error" | "info", msg: string) => void;
}

export const StashTagView: React.FC<StashTagViewProps> = ({
  repoPath,
  stashes,
  tags,
  remotes = [],
  busy,
  onRefreshAll,
  onToast,
}) => {
  const { tr } = useI18n();
  const [section, setSection] = useState<"stash" | "tag">("stash");

  // Stash 状态
  const [stashMsg, setStashMsg] = useState("");
  const [includeUntracked, setIncludeUntracked] = useState(true);
  const [keepIndex, setKeepIndex] = useState(false);
  const [selectedStash, setSelectedStash] = useState<StashInfo | null>(null);
  const [stashDiffText, setStashDiffText] = useState("");
  const [newBranchFromStash, setNewBranchFromStash] = useState("");

  // Tag 状态
  const [tagName, setTagName] = useState("");
  const [tagTarget, setTagTarget] = useState("HEAD");
  const [tagMessage, setTagMessage] = useState("");
  const [pushTagNow, setPushTagNow] = useState(false);
  const boundRemotes = remotes.filter((r) => r.syncPush !== false);
  const defaultRemoteName =
    boundRemotes.length > 1
      ? "--bound"
      : remotes.find((r) => r.name === "origin")?.name || remotes[0]?.name || "";
  const [selectedRemote, setSelectedRemote] = useState(defaultRemoteName);

  useEffect(() => {
    if (remotes.length === 0) {
      setSelectedRemote("");
      return;
    }
    if (selectedRemote === "--bound" && boundRemotes.length > 1) {
      return;
    }
    if (!selectedRemote || !remotes.some((r) => r.name === selectedRemote)) {
      setSelectedRemote(
        boundRemotes.length > 1
          ? "--bound"
          : remotes.find((r) => r.name === "origin")?.name || remotes[0].name
      );
    }
  }, [remotes, selectedRemote, boundRemotes.length]);

  const selectedRemoteDisplay =
    selectedRemote === "--bound"
      ? tr(`全部已绑定源 (${boundRemotes.length} 个平台)`, `all ${boundRemotes.length} bound remotes`)
      : selectedRemote || tr("仓库", "remote");

  useEffect(() => {
    if (!repoPath || !selectedStash) {
      setStashDiffText("");
      return;
    }
    gitApi
      .getStashDiff(repoPath, selectedStash.ref)
      .then((d) => setStashDiffText(d))
      .catch(() => setStashDiffText(""));
  }, [repoPath, selectedStash]);

  const handleSaveStash = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await gitApi.saveStash(repoPath, stashMsg, includeUntracked, keepIndex);
      setStashMsg("");
      onToast("success", "已成功将当前修改存入储藏箱");
      onRefreshAll();
    } catch (err) {
      onToast("error", extractErrorMessage(err));
    }
  };

  const handleCreateTag = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = tagName.trim();
    if (!cleanName) {
      onToast("error", tr("请输入标签名称（例如 v1.0.0）", "Please enter a tag name (e.g. v1.0.0)"));
      return;
    }
    try {
      await gitApi.createTag(repoPath, cleanName, tagTarget, tagMessage, false);
      if (pushTagNow) {
        await gitApi.pushTag(repoPath, selectedRemote, cleanName);
      }
      setTagName("");
      setTagMessage("");
      onToast(
        "success",
        pushTagNow
          ? tr(
              `标签 ${cleanName} 已创建并推送至远程 ${selectedRemoteDisplay}`,
              `Created and pushed tag ${cleanName} to ${selectedRemote || "remote"}`
            )
          : tr(`标签 ${cleanName} 创建成功`, `Tag ${cleanName} created`)
      );
      onRefreshAll();
    } catch (err) {
      onRefreshAll();
      onToast("error", extractErrorMessage(err));
    }
  };

  return (
    <div style={{ flex: 1, display: "flex", flexDirection: "column", minHeight: 0, minWidth: 0, overflow: "hidden" }}>
      {/* 子栏切换 */}
      <div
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
        <button
          className={`nav-pill ${section === "stash" ? "active" : ""}`}
          onClick={() => setSection("stash")}
        >
          <Archive size={14} /> {tr("储藏箱管理 (git stash)", "Stashes (git stash)")} · {stashes.length}
        </button>
        <button
          className={`nav-pill ${section === "tag" ? "active" : ""}`}
          onClick={() => setSection("tag")}
        >
          <Tag size={14} /> {tr("版本标签发布中心 (git tag)", "Release Tags (git tag)")} · {tags.length}
        </button>
      </div>

      {section === "stash" ? (
        <div style={{ flex: 1, display: "flex", minHeight: 0, minWidth: 0, overflow: "hidden" }}>
          {/* 左：新建储藏 + 储藏列表 */}
          <div
            style={{
              width: "clamp(250px, 34vw, 380px)",
              maxWidth: "50%",
              flexShrink: 0,
              borderRight: "1px solid var(--border-subtle)",
              background: "var(--bg-panel)",
              display: "flex",
              flexDirection: "column",
              minHeight: 0,
              minWidth: 0,
            }}
          >
            <form
              onSubmit={handleSaveStash}
              style={{
                padding: 10,
                borderBottom: "1px solid var(--border-subtle)",
                display: "flex",
                flexDirection: "column",
                gap: 8,
              }}
            >
              <div style={{ fontWeight: 600 }}>{tr("新建工作区储藏", "Create New Stash")}</div>
              <input
                type="text"
                value={stashMsg}
                onChange={(e) => setStashMsg(e.target.value)}
                placeholder={tr("输入储藏备注（如：临时切分支修Bug）", "Stash message (e.g. WIP before hotfix)")}
              />
              <div style={{ display: "flex", gap: "6px 12px", flexWrap: "wrap", fontSize: 12, color: "var(--text-secondary)" }}>
                <label style={{ display: "flex", alignItems: "center", gap: 4, cursor: "pointer" }}>
                  <input
                    type="checkbox"
                    checked={includeUntracked}
                    onChange={(e) => setIncludeUntracked(e.target.checked)}
                  />
                  {tr("包含未跟踪新文件 (-u)", "Include untracked (-u)")}
                </label>
                <label style={{ display: "flex", alignItems: "center", gap: 4, cursor: "pointer" }}>
                  <input
                    type="checkbox"
                    checked={keepIndex}
                    onChange={(e) => setKeepIndex(e.target.checked)}
                  />
                  {tr("保留已暂存区 (--keep-index)", "Keep staged (--keep-index)")}
                </label>
              </div>
              <div style={{ display: "flex", justifyContent: "space-between", gap: 8, flexWrap: "wrap" }}>
                <button type="submit" className="btn-primary" disabled={busy}>
                  <Plus size={13} /> {tr("立即储藏当前变更", "Save Stash")}
                </button>
                {stashes.length > 0 && (
                  <button
                    type="button"
                    className="btn-danger btn-xs"
                    onClick={async () => {
                      if (!window.confirm("确定清空所有储藏记录吗？此操作不可撤销。")) return;
                      try {
                        await gitApi.clearStashes(repoPath);
                        setSelectedStash(null);
                        onToast("success", tr("已清空全部储藏记录", "Cleared all stashes"));
                        onRefreshAll();
                      } catch (err) {
                        onToast("error", extractErrorMessage(err));
                      }
                    }}
                  >
                    {tr("清空全部", "Clear All")}
                  </button>
                )}
              </div>
            </form>

            <div style={{ flex: 1, overflowY: "auto", padding: 8, display: "flex", flexDirection: "column", gap: 6 }}>
              {stashes.length === 0 ? (
                <div style={{ padding: 24, textAlign: "center", color: "var(--text-muted)" }}>
                  {tr("储藏箱为空。当您需要临时切换分支但又不想提交半成品代码时，可一键储藏。", "No stashes saved yet. Stash uncommitted changes anytime before switching branches.")}
                </div>
              ) : (
                stashes.map((st) => {
                  const active = selectedStash?.ref === st.ref;
                  return (
                    <div
                      key={st.ref}
                      onClick={() => setSelectedStash(st)}
                      style={{
                        padding: 10,
                        borderRadius: 8,
                        background: active ? "var(--bg-active)" : "var(--bg-elevated)",
                        border: active
                          ? "1px solid var(--accent)"
                          : "1px solid var(--border-subtle)",
                        cursor: "pointer",
                        display: "flex",
                        flexDirection: "column",
                        gap: 6,
                      }}
                    >
                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 6 }}>
                        <span className="badge badge-accent mono">{st.ref}</span>
                        <span style={{ fontSize: 11, color: "var(--text-muted)" }}>
                          {st.relativeDate}
                        </span>
                      </div>
                      <div style={{ fontWeight: 500, wordBreak: "break-word" }}>{st.message}</div>
                      {st.branch && (
                        <div style={{ fontSize: 11.5, color: "var(--text-secondary)" }}>
                          来源分支: <span className="mono">{st.branch}</span>
                        </div>
                      )}

                      <div
                        style={{ display: "flex", gap: 5, flexWrap: "wrap", marginTop: 2 }}
                        onClick={(e) => e.stopPropagation()}
                      >
                        <button
                          className="btn btn-xs"
                          style={{ color: "var(--success)" }}
                          onClick={async () => {
                            try {
                              await gitApi.popStash(repoPath, st.ref);
                              onToast("success", `已弹出并恢复 ${st.ref}`);
                              setSelectedStash(null);
                              onRefreshAll();
                            } catch (err) {
                              onToast("error", extractErrorMessage(err));
                            }
                          }}
                          title="恢复修改到工作区，并从储藏箱移除该条记录 (git stash pop)"
                        >
                          <Play size={11} /> {tr("弹出恢复", "Pop")}
                        </button>

                        <button
                          className="btn btn-xs"
                          onClick={async () => {
                            try {
                              await gitApi.applyStash(repoPath, st.ref);
                              onToast("success", `已应用 ${st.ref}（原记录仍保留）`);
                              onRefreshAll();
                            } catch (err) {
                              onToast("error", extractErrorMessage(err));
                            }
                          }}
                          title="恢复修改到工作区，同时保留该条储藏备份 (git stash apply)"
                        >
                          <Download size={11} /> {tr("应用保留", "Apply")}
                        </button>

                        <button
                          className="btn-danger btn-xs"
                          onClick={async () => {
                            try {
                              await gitApi.dropStash(repoPath, st.ref);
                              if (selectedStash?.ref === st.ref) setSelectedStash(null);
                              onToast("info", `已删除 ${st.ref}`);
                              onRefreshAll();
                            } catch (err) {
                              onToast("error", extractErrorMessage(err));
                            }
                          }}
                        >
                          <Trash2 size={11} /> {tr("删除", "Drop")}
                        </button>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>

          {/* 右：储藏内容差异预览 & 从储藏转新建分支 */}
          <div style={{ flex: 1, display: "flex", flexDirection: "column", minWidth: 0, minHeight: 0, overflow: "hidden" }}>
            {selectedStash ? (
              <>
                <div
                  style={{
                    padding: "8px 12px",
                    background: "var(--bg-panel)",
                    borderBottom: "1px solid var(--border-subtle)",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: 8,
                    flexWrap: "wrap",
                  }}
                >
                  <div>
                    <span className="mono" style={{ fontWeight: 600, color: "var(--accent)" }}>
                      {selectedStash.ref}
                    </span>{" "}
                    {tr("差异补丁预览", "Stash Diff Preview")}
                  </div>
                  <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                    <input
                      type="text"
                      value={newBranchFromStash}
                      onChange={(e) => setNewBranchFromStash(e.target.value)}
                      placeholder={tr("新分支名...", "New branch name...")}
                      style={{ width: 135 }}
                    />
                    <button
                      className="btn btn-xs"
                      onClick={async () => {
                        if (!newBranchFromStash.trim()) {
                          onToast("error", "请输入要从该储藏创建的新分支名");
                          return;
                        }
                        try {
                          await gitApi.branchFromStash(
                            repoPath,
                            newBranchFromStash,
                            selectedStash.ref
                          );
                          setNewBranchFromStash("");
                          onToast("success", "已从储藏创建并切换到新分支");
                          onRefreshAll();
                        } catch (err) {
                          onToast("error", extractErrorMessage(err));
                        }
                      }}
                    >
                      <GitBranch size={12} /> {tr("从此储藏创建分支", "Branch from Stash")}
                    </button>
                  </div>
                </div>
                <pre
                  className="mono"
                  style={{
                    flex: 1,
                    overflow: "auto",
                    padding: 12,
                    fontSize: 12,
                    lineHeight: 1.55,
                  }}
                >
                  {stashDiffText || "(无差异输出)"}
                </pre>
              </>
            ) : (
              <div
                style={{
                  flex: 1,
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  padding: 20,
                  textAlign: "center",
                  color: "var(--text-muted)",
                }}
              >
                {tr("点击左侧任意一条储藏记录即可预览其包含的完整代码变更", "Select any stash on the left to inspect its diff patch")}
              </div>
            )}
          </div>
        </div>
      ) : (
        /* ==================== 版本标签中心 (Tags) ==================== */
        <div style={{ flex: 1, display: "flex", minHeight: 0, minWidth: 0, overflow: "hidden" }}>
          <form
            onSubmit={handleCreateTag}
            style={{
              width: "clamp(245px, 32vw, 340px)",
              maxWidth: "48%",
              flexShrink: 0,
              borderRight: "1px solid var(--border-subtle)",
              background: "var(--bg-panel)",
              padding: 12,
              overflowY: "auto",
              display: "flex",
              flexDirection: "column",
              gap: 10,
            }}
          >
            <div style={{ fontWeight: 600, fontSize: 13.5 }}>{tr("创建新版本标签", "Create New Tag")}</div>
            <div className="form-field">
              <label>{tr("标签版本号 (如 v1.2.0)", "Tag Name (e.g. v1.2.0)")}</label>
              <input
                type="text"
                value={tagName}
                onChange={(e) => setTagName(e.target.value)}
                placeholder="v1.0.0"
              />
            </div>
            <div className="form-field">
              <label>{tr("目标提交或分支 (默认 HEAD)", "Target Commit or Ref (default HEAD)")}</label>
              <input
                type="text"
                value={tagTarget}
                onChange={(e) => setTagTarget(e.target.value)}
                placeholder="HEAD 或 Commit Hash"
              />
            </div>
            <div className="form-field">
              <label>{tr("附注说明 (填写则生成附注标签 -a -m)", "Annotation Message (-a -m)")}</label>
              <textarea
                rows={3}
                value={tagMessage}
                onChange={(e) => setTagMessage(e.target.value)}
                placeholder="选填版本发布说明..."
              />
            </div>
            {remotes.length > 1 && (
              <div className="form-field">
                <label>{tr("目标远程源", "Target Remote")}</label>
                <select
                  value={selectedRemote}
                  onChange={(e) => setSelectedRemote(e.target.value)}
                >
                  {boundRemotes.length > 1 && (
                    <option value="--bound">
                      {tr(
                        `全部已绑定远程源 (同时推送 ${boundRemotes.length} 个平台: ${boundRemotes
                          .map((r) => r.name)
                          .join("、")})`,
                        `All Bound Remotes (${boundRemotes.length} platforms)`
                      )}
                    </option>
                  )}
                  {remotes.map((r) => (
                    <option key={r.name} value={r.name}>
                      {r.name} ({r.pushUrl || r.fetchUrl})
                    </option>
                  ))}
                </select>
              </div>
            )}
            <label
              style={{
                display: "flex",
                alignItems: "center",
                gap: 6,
                fontSize: 12,
                color: "var(--text-secondary)",
                cursor: "pointer",
              }}
            >
              <input
                type="checkbox"
                checked={pushTagNow}
                onChange={(e) => setPushTagNow(e.target.checked)}
              />
              <span>
                {tr(
                  `创建后立即推送到远程 ${selectedRemoteDisplay}`,
                  `Push tag to ${selectedRemote || "remote"} immediately`
                )}
              </span>
            </label>
            <button
              type="submit"
              className="btn-primary"
              disabled={busy}
              style={{ justifyContent: "center" }}
            >
              <Plus size={14} /> {tr("创建标签", "Create Tag")}
            </button>

            {tags.length > 0 && (
              <button
                type="button"
                className="btn"
                disabled={busy}
                style={{ justifyContent: "center", marginTop: 4 }}
                onClick={async () => {
                  try {
                    await gitApi.pushTag(repoPath, selectedRemote, "--tags");
                    onToast(
                      "success",
                      tr(
                        `已将本地全部标签推送到远程 ${selectedRemoteDisplay}`,
                        `Pushed all local tags to ${selectedRemote || "remote"}`
                      )
                    );
                  } catch (err) {
                    const errMsg = extractErrorMessage(err);
                    if (
                      (errMsg.includes("已存在同名标签") ||
                        errMsg.toLowerCase().includes("already exists") ||
                        errMsg.toLowerCase().includes("clobber")) &&
                      window.confirm(
                        tr(
                          `${errMsg}\n\n是否以本地标签为准强制覆盖更新远端所有同名标签 (git push --force --tags)？`,
                          `${errMsg}\n\nForce overwrite existing remote tags with local tags (git push --force --tags)?`
                        )
                      )
                    ) {
                      try {
                        await gitApi.pushTag(repoPath, selectedRemote, "+--tags");
                        onToast(
                          "success",
                          tr("已强制同步并更新远程全部标签", "Force-pushed all tags to remote")
                        );
                        return;
                      } catch (forceErr) {
                        onToast("error", extractErrorMessage(forceErr));
                        return;
                      }
                    }
                    onToast("error", errMsg);
                  }
                }}
              >
                <UploadCloud size={14} />{" "}
                {tr("一键推送所有标签 (--tags)", "Push All Tags (--tags)")}
              </button>
            )}
          </form>

          <div style={{ flex: 1, overflowY: "auto", padding: 12, minWidth: 0 }}>
            {tags.length === 0 ? (
              <div style={{ padding: 32, textAlign: "center", color: "var(--text-muted)" }}>
                {tr("当前仓库尚无任何版本标签", "No tags in this repository")}
              </div>
            ) : (
              <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                {tags.map((t) => (
                  <div
                    key={t.name}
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
                    <div style={{ minWidth: 0, flex: "1 1 180px" }}>
                      <div style={{ display: "flex", alignItems: "center", gap: 7, flexWrap: "wrap" }}>
                        <span className="badge badge-warning" style={{ fontSize: 12.5 }}>
                          <Tag size={11} /> {t.name}
                        </span>
                        <span className="mono" style={{ color: "var(--accent)", fontSize: 12 }}>
                          {t.targetHash}
                        </span>
                        <span className="badge badge-neutral">
                          {t.isAnnotated ? "附注标签" : "轻量标签"}
                        </span>
                        {t.creationDate && (
                          <span style={{ fontSize: 11.5, color: "var(--text-muted)" }}>
                            {t.creationDate.slice(0, 16)}
                          </span>
                        )}
                      </div>
                      {t.message && (
                        <div
                          style={{
                            marginTop: 4,
                            color: "var(--text-secondary)",
                            fontSize: 12,
                            wordBreak: "break-word",
                          }}
                        >
                          {t.message}
                        </div>
                      )}
                    </div>

                    <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                      <button
                        className="btn btn-xs"
                        onClick={async () => {
                          try {
                            await gitApi.checkoutRef(repoPath, t.name);
                            onToast("success", `已检出标签 ${t.name}`);
                            onRefreshAll();
                          } catch (err) {
                            onToast("error", extractErrorMessage(err));
                          }
                        }}
                      >
                        <Check size={12} /> {tr("检出", "Checkout")}
                      </button>
                      <button
                        className="btn btn-xs"
                        disabled={busy}
                        onClick={async () => {
                          try {
                            await gitApi.pushTag(repoPath, selectedRemote, t.name);
                            onToast(
                              "success",
                              tr(
                                `已推送标签 ${t.name} 至远程 ${selectedRemoteDisplay}`,
                                `Pushed tag ${t.name} to ${selectedRemote || "remote"}`
                              )
                            );
                          } catch (err) {
                            const errMsg = extractErrorMessage(err);
                            if (
                              (errMsg.includes("已存在同名标签") ||
                                errMsg.toLowerCase().includes("already exists") ||
                                errMsg.toLowerCase().includes("clobber")) &&
                              window.confirm(
                                tr(
                                  `远程仓库已存在同名标签 "${t.name}" 且指向不同提交。是否强制覆盖更新远端该标签？`,
                                  `Tag "${t.name}" already exists on remote at a different commit. Force overwrite it?`
                                )
                              )
                            ) {
                              try {
                                await gitApi.pushTag(repoPath, selectedRemote, `+${t.name}`);
                                onToast(
                                  "success",
                                  tr(`已强制更新远程标签 ${t.name}`, `Force-updated remote tag ${t.name}`)
                                );
                                return;
                              } catch (forceErr) {
                                onToast("error", extractErrorMessage(forceErr));
                                return;
                              }
                            }
                            onToast("error", errMsg);
                          }
                        }}
                      >
                        <UploadCloud size={12} /> {tr("推送远程", "Push")}
                      </button>
                      <button
                        className="btn-danger btn-xs"
                        disabled={busy}
                        onClick={async () => {
                          const remLabel = selectedRemote || "origin";
                          const delRemote =
                            remotes.length > 0 &&
                            window.confirm(
                              `即将删除本地标签 "${t.name}"。\n是否同时尝试删除远程 ${remLabel} 上的同名标签？（点击“确定”同时删远程，“取消”仅删本地）`
                            );
                          try {
                            await gitApi.deleteTag(repoPath, t.name, delRemote, selectedRemote);
                            onToast("info", `已删除标签 ${t.name}`);
                            onRefreshAll();
                          } catch (err) {
                            onToast("error", extractErrorMessage(err));
                          }
                        }}
                      >
                        <Trash2 size={12} /> {tr("删除", "Delete")}
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
