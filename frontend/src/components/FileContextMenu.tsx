import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  Folder,
  Pencil,
  Plus,
  Minus,
  ChevronRight,
  X,
  Terminal,
  Play,
  EyeOff,
} from "lucide-react";
import type { FileChange } from "../types/git";
import { useI18n } from "../i18n";
import { gitApi, extractErrorMessage } from "../services/api";

/**
 * 图2 风格彩色方形文件/目录状态图标
 */
export const FileStatusIcon: React.FC<{
  item?: FileChange | null;
  area?: "staged" | "unstaged" | "untracked" | "conflicted" | "commit";
  isDir?: boolean;
}> = ({ item, area, isDir }) => {
  if (isDir || item?.isDir) {
    return (
      <span className="st-status-square dir" title="Directory">
        <Folder size={11} />
      </span>
    );
  }
  if (!item) {
    return (
      <span className="st-status-square mod">
        <Pencil size={9} />
      </span>
    );
  }

  const effectiveArea = area || item.stageArea;
  if (effectiveArea === "conflicted" || item.stageArea === "conflicted") {
    return (
      <span className="st-status-square conflict" title={item.statusText}>
        !
      </span>
    );
  }
  if (effectiveArea === "untracked" || item.stageArea === "untracked") {
    return (
      <span className="st-status-square untracked" title={item.statusText}>
        ?
      </span>
    );
  }

  const code = effectiveArea === "staged" ? item.indexCode : item.workCode;
  if (code === "A") {
    return (
      <span className="st-status-square add" title={item.statusText}>
        <Plus size={10} strokeWidth={3} />
      </span>
    );
  }
  if (code === "D") {
    return (
      <span className="st-status-square del" title={item.statusText}>
        <Minus size={10} strokeWidth={3} />
      </span>
    );
  }
  if (code === "R" || code === "C") {
    return (
      <span className="st-status-square ren" title={item.statusText}>
        R
      </span>
    );
  }
  return (
    <span className="st-status-square mod" title={item.statusText}>
      <Pencil size={9} />
    </span>
  );
};

export interface ContextMenuTarget {
  rawX: number;
  rawY: number;
  area: "staged" | "unstaged";
  /** 右键选中的路径（文件相对路径或目录相对路径） */
  primaryPath: string;
  /** 是否为文件夹节点或目录条目 */
  isDir: boolean;
  /** 本次右键操作涵盖的所有叶子变更项（支持多选文件或整个目录下的全部变更文件） */
  targetItems: FileChange[];
  /** 本次右键操作涵盖的路径集合 */
  targetPaths: string[];
}

interface FileContextMenuProps {
  repoPath: string;
  target: ContextMenuTarget | null;
  onClose: () => void;
  onStagePaths: (paths: string[]) => void;
  onUnstagePaths: (paths: string[]) => void;
  onDiscardItems: (items: FileChange[]) => void;
  onRemovePaths: (paths: string[]) => void;
  onStopTrackingPaths: (paths: string[]) => void;
  onOpenIgnoreModal: (primaryPath: string, isDir: boolean) => void;
  onOpenCustomActionModal: (primaryPath: string, isDir: boolean) => void;
  onTriggerCommit: (items: FileChange[]) => void;
  onResolveConflict: (filePath: string, strategy: string) => void;
  onShowHistory?: (relPath: string) => void;
  onShowBlame?: (relPath: string) => void;
  onToast: (type: "success" | "error" | "info", text: string) => void;
  onRefreshRepo: () => void;
}

export const FileContextMenu: React.FC<FileContextMenuProps> = ({
  repoPath,
  target,
  onClose,
  onStagePaths,
  onUnstagePaths,
  onDiscardItems,
  onRemovePaths,
  onStopTrackingPaths,
  onOpenIgnoreModal,
  onOpenCustomActionModal,
  onTriggerCommit,
  onResolveConflict,
  onShowHistory,
  onShowBlame,
  onToast,
  onRefreshRepo,
}) => {
  const { tr } = useI18n();
  const menuRef = useRef<HTMLDivElement | null>(null);
  const [pos, setPos] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [conflictSubmenu, setConflictSubmenu] = useState(false);

  useEffect(() => {
    if (!target) {
      setConflictSubmenu(false);
      return;
    }
    setPos({ x: target.rawX, y: target.rawY });
    const onOutside = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        onClose();
      }
    };
    const onEsc = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("mousedown", onOutside);
    window.addEventListener("keydown", onEsc);
    return () => {
      window.removeEventListener("mousedown", onOutside);
      window.removeEventListener("keydown", onEsc);
    };
  }, [target, onClose]);

  useLayoutEffect(() => {
    if (!target || !menuRef.current) return;
    const rect = menuRef.current.getBoundingClientRect();
    const margin = 12;
    const nextX = Math.max(
      margin,
      Math.min(target.rawX, window.innerWidth - rect.width - margin)
    );
    const nextY = Math.max(
      margin,
      Math.min(target.rawY, window.innerHeight - rect.height - margin)
    );
    if (Math.abs(nextX - pos.x) > 0.5 || Math.abs(nextY - pos.y) > 0.5) {
      setPos({ x: nextX, y: nextY });
    }
  }, [target, pos.x, pos.y]);

  if (!target) return null;

  const { primaryPath, isDir, area, targetItems, targetPaths } = target;
  const cleanPrimary = primaryPath.replace(/\/+$/, "");
  const absTarget = `${repoPath.replace(/[\\/]+$/, "")}/${cleanPrimary}`;

  const hasUntracked = targetItems.some((i) => i.stageArea === "untracked");
  const hasTracked = targetItems.some((i) => i.stageArea !== "untracked");
  const hasConflicted = targetItems.some((i) => i.stageArea === "conflicted");

  // 提取文件后缀（供 Git LFS 跟踪文件类型使用）
  const baseName = cleanPrimary.split("/").pop() || "";
  const dotIdx = baseName.lastIndexOf(".");
  const fileExt = !isDir && dotIdx > 0 ? baseName.slice(dotIdx) : "";
  const canTrackLfs = !isDir && Boolean(fileExt) && hasUntracked;
  const canIgnore = hasUntracked || isDir;
  const canStopTracking = hasTracked;
  const canBlame = !isDir && hasTracked && Boolean(onShowBlame);
  const flipSubmenuLeft = pos.x + 280 + 220 > window.innerWidth;

  return createPortal(
    <div
      ref={menuRef}
      className="context-menu"
      style={{ left: pos.x, top: pos.y, minWidth: 268, zIndex: 1750 }}
      onClick={(e) => e.stopPropagation()}
      onMouseDown={(e) => e.stopPropagation()}
      onContextMenu={(e) => e.preventDefault()}
    >
      {/* 1. 打开 */}
      <button
        type="button"
        className="context-menu-item"
        onMouseEnter={() => setConflictSubmenu(false)}
        onClick={async () => {
          onClose();
          try {
            await gitApi.openWorkingFile(repoPath, cleanPrimary, "after");
          } catch (err) {
            onToast("error", extractErrorMessage(err));
          }
        }}
      >
        <span>{tr("打开", "Open")}</span>
        <span className="context-menu-shortcut">Shift+Ctrl+O</span>
      </button>

      {/* 2. 在资源管理器里打开 */}
      <button
        type="button"
        className="context-menu-item"
        onMouseEnter={() => setConflictSubmenu(false)}
        onClick={async () => {
          onClose();
          try {
            await gitApi.openInFileManager(absTarget);
          } catch (err) {
            onToast("error", extractErrorMessage(err));
          }
        }}
      >
        <span>{tr("在资源管理器里打开", "Show in Explorer")}</span>
      </button>

      {/* 3. 复制路径到剪贴板 */}
      <button
        type="button"
        className="context-menu-item"
        onMouseEnter={() => setConflictSubmenu(false)}
        onClick={() => {
          onClose();
          gitApi.copyToClipboard(cleanPrimary);
          onToast(
            "info",
            tr(`已复制路径: ${cleanPrimary}`, `Copied path: ${cleanPrimary}`)
          );
        }}
      >
        <span>{tr("复制路径到剪贴板", "Copy Path to Clipboard")}</span>
      </button>

      <div className="context-menu-sep" />

      {/* 4. 外部差异比对 */}
      <button
        type="button"
        className="context-menu-item"
        disabled={isDir}
        onMouseEnter={() => setConflictSubmenu(false)}
        onClick={async () => {
          onClose();
          try {
            await gitApi.launchExternalDiff(
              repoPath,
              cleanPrimary,
              area === "staged"
            );
          } catch (err) {
            onToast("error", extractErrorMessage(err));
          }
        }}
      >
        <span>{tr("外部差异比对", "External Diff")}</span>
        <span className="context-menu-shortcut">Ctrl+D</span>
      </button>

      <div className="context-menu-sep" />

      {/* 5. 添加 / 取消暂存 */}
      {area === "unstaged" ? (
        <button
          type="button"
          className="context-menu-item"
          onMouseEnter={() => setConflictSubmenu(false)}
          onClick={() => {
            onClose();
            onStagePaths(targetPaths);
          }}
        >
          <span>{tr("添加", "Add / Stage")}</span>
          <span className="context-menu-shortcut">Ctrl+Shift+Plus</span>
        </button>
      ) : (
        <button
          type="button"
          className="context-menu-item"
          onMouseEnter={() => setConflictSubmenu(false)}
          onClick={() => {
            onClose();
            onUnstagePaths(targetPaths);
          }}
        >
          <span>{tr("取消暂存", "Unstage")}</span>
          <span className="context-menu-shortcut">Ctrl+Shift+Minus</span>
        </button>
      )}

      {/* 6. 跟踪 Git LFS 的文件类型 */}
      <button
        type="button"
        className="context-menu-item"
        disabled={!canTrackLfs}
        onMouseEnter={() => setConflictSubmenu(false)}
        onClick={async () => {
          onClose();
          if (!fileExt) return;
          try {
            const out = await gitApi.trackGitLFS(repoPath, `*${fileExt}`);
            onToast(
              "success",
              out?.trim() ||
                tr(
                  `已使用 Git LFS 跟踪 *${fileExt}`,
                  `Tracked *${fileExt} with Git LFS`
                )
            );
            onRefreshRepo();
          } catch (err) {
            onToast("error", extractErrorMessage(err));
          }
        }}
      >
        <span>
          {fileExt
            ? tr(
                `跟踪Git LFS的文件类型 (*${fileExt})`,
                `Track File Type with Git LFS (*${fileExt})`
              )
            : tr("跟踪Git LFS的文件类型", "Track File Type with Git LFS")}
        </span>
      </button>

      {/* 7. 移除 */}
      <button
        type="button"
        className="context-menu-item"
        onMouseEnter={() => setConflictSubmenu(false)}
        onClick={() => {
          onClose();
          onRemovePaths(targetPaths);
        }}
      >
        <span>{tr("移除", "Remove")}</span>
        <span className="context-menu-shortcut">Ctrl+Del</span>
      </button>

      {/* 8. 恢复文件改动 */}
      <button
        type="button"
        className="context-menu-item"
        disabled={area === "staged" && !hasTracked}
        onMouseEnter={() => setConflictSubmenu(false)}
        onClick={() => {
          onClose();
          onDiscardItems(targetItems);
        }}
      >
        <span>
          {isDir
            ? tr("恢复目录改动", "Discard Directory Changes")
            : tr("恢复文件改动", "Discard File Changes")}
        </span>
        <span className="context-menu-shortcut">Shift+Ctrl+R</span>
      </button>

      {/* 9. 忽略... */}
      <button
        type="button"
        className="context-menu-item"
        disabled={!canIgnore}
        onMouseEnter={() => setConflictSubmenu(false)}
        onClick={() => {
          onClose();
          onOpenIgnoreModal(cleanPrimary, isDir);
        }}
      >
        <span>{tr("忽略...", "Ignore...")}</span>
      </button>

      {/* 10. 停止跟踪 */}
      <button
        type="button"
        className="context-menu-item"
        disabled={!canStopTracking}
        onMouseEnter={() => setConflictSubmenu(false)}
        onClick={() => {
          onClose();
          onStopTrackingPaths(targetPaths);
        }}
      >
        <span>{tr("停止跟踪", "Stop Tracking")}</span>
      </button>

      {/* 11. 提交... */}
      <button
        type="button"
        className="context-menu-item"
        onMouseEnter={() => setConflictSubmenu(false)}
        onClick={() => {
          onClose();
          onTriggerCommit(targetItems);
        }}
      >
        <span>{tr("提交...", "Commit...")}</span>
        <span className="context-menu-shortcut">Shift+Alt+C</span>
      </button>

      <div className="context-menu-sep" />

      {/* 12. 解决冲突 > */}
      <div
        className="context-submenu-holder"
        onMouseEnter={() => hasConflicted && setConflictSubmenu(true)}
      >
        <button
          type="button"
          className="context-menu-item"
          disabled={!hasConflicted}
          onClick={() => hasConflicted && setConflictSubmenu((v) => !v)}
        >
          <span>{tr("解决冲突", "Resolve Conflicts")}</span>
          <span className="context-menu-icon">
            <ChevronRight size={14} />
          </span>
        </button>

        {conflictSubmenu && hasConflicted && (
          <div
            className={`context-submenu ${flipSubmenuLeft ? "flip-left" : ""}`}
          >
            <button
              type="button"
              className="context-menu-item"
              onClick={() => {
                onClose();
                targetItems
                  .filter((i) => i.stageArea === "conflicted")
                  .forEach((i) => onResolveConflict(i.path, "ours"));
              }}
            >
              <span>{tr("采用‘我方’版本 (Ours)", "Use 'Ours' Version")}</span>
            </button>
            <button
              type="button"
              className="context-menu-item"
              onClick={() => {
                onClose();
                targetItems
                  .filter((i) => i.stageArea === "conflicted")
                  .forEach((i) => onResolveConflict(i.path, "theirs"));
              }}
            >
              <span>{tr("采用‘对方’版本 (Theirs)", "Use 'Theirs' Version")}</span>
            </button>
            <button
              type="button"
              className="context-menu-item"
              onClick={() => {
                onClose();
                targetItems
                  .filter((i) => i.stageArea === "conflicted")
                  .forEach((i) => onResolveConflict(i.path, "both"));
              }}
            >
              <span>{tr("保留双方全部内容 (Both)", "Keep Both Versions")}</span>
            </button>
            <button
              type="button"
              className="context-menu-item"
              onClick={() => {
                onClose();
                targetItems
                  .filter((i) => i.stageArea === "conflicted")
                  .forEach((i) => onResolveConflict(i.path, "mark"));
              }}
            >
              <span>{tr("标记为已解决", "Mark Resolved")}</span>
            </button>
          </div>
        )}
      </div>

      {/* 13. 自定义操作 */}
      <button
        type="button"
        className="context-menu-item"
        onMouseEnter={() => setConflictSubmenu(false)}
        onClick={() => {
          onClose();
          onOpenCustomActionModal(cleanPrimary, isDir);
        }}
      >
        <span>{tr("自定义操作", "Custom Action...")}</span>
      </button>

      <div className="context-menu-sep" />

      {/* 14. 选定项目的变更历史... */}
      <button
        type="button"
        className="context-menu-item"
        disabled={!onShowHistory}
        onMouseEnter={() => setConflictSubmenu(false)}
        onClick={() => {
          onClose();
          onShowHistory?.(cleanPrimary);
        }}
      >
        <span>{tr("选定项目的变更历史...", "Log Selected...")}</span>
        <span className="context-menu-shortcut">Shift+Alt+L</span>
      </button>

      {/* 15. 按行审阅选定项目... */}
      <button
        type="button"
        className="context-menu-item"
        disabled={!canBlame}
        onMouseEnter={() => setConflictSubmenu(false)}
        onClick={() => {
          onClose();
          onShowBlame?.(cleanPrimary);
        }}
      >
        <span>{tr("按行审阅选定项目...", "Annotate Selected (Blame)...")}</span>
        <span className="context-menu-shortcut">Shift+Alt+B</span>
      </button>
    </div>,
    document.body
  );
};

/**
 * 图1 风格「忽略」分组框弹窗（支持：忽略精确的文件名 / 忽略所有文件的扩展名 / 忽略下列所有目录级联下拉 / 忽略自定义的模式 + 仓库或全局忽略文件范围选择）
 */
export const IgnorePatternModal: React.FC<{
  open: boolean;
  repoPath: string;
  targetPath: string;
  isDir: boolean;
  onClose: () => void;
  onSuccess: () => void;
  onToast: (type: "success" | "error" | "info", msg: string) => void;
}> = ({ open, repoPath, targetPath, isDir, onClose, onSuccess, onToast }) => {
  const { tr } = useI18n();
  const inputRef = useRef<HTMLInputElement | null>(null);

  const clean = targetPath.replace(/\\/g, "/").replace(/\/+$/, "");
  const parts = clean.split("/").filter(Boolean);
  const baseName = parts[parts.length - 1] || clean;
  const dotIdx = baseName.lastIndexOf(".");
  const ext = !isDir && dotIdx > 0 ? baseName.slice(dotIdx) : "";

  // 构建从顶层父目录到直接父目录的完整层级下拉选项（例如 city-of-ascent, city-of-ascent/node_modules, city-of-ascent/node_modules/.bin）
  const ancestorDirs: string[] = [];
  const dirDepth = isDir ? parts.length : parts.length - 1;
  for (let i = 1; i <= dirDepth; i++) {
    ancestorDirs.push(parts.slice(0, i).join("/"));
  }

  const exactRule = isDir ? `${clean}/` : clean;
  const extRule = ext ? `*${ext}` : "";

  const [mode, setMode] = useState<"exact" | "ext" | "beneath" | "custom">("exact");
  const [selectedDir, setSelectedDir] = useState<string>(ancestorDirs[0] || "");
  const [customPattern, setCustomPattern] = useState<string>(exactRule);
  const [ignoreScope, setIgnoreScope] = useState<"repo" | "exclude" | "global">("repo");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (open) {
      const nextClean = targetPath.replace(/\\/g, "/").replace(/\/+$/, "");
      const nextParts = nextClean.split("/").filter(Boolean);
      const nextDepth = isDir ? nextParts.length : nextParts.length - 1;
      const firstDir = nextDepth >= 1 ? nextParts.slice(0, 1).join("/") : "";
      const initExact = isDir ? `${nextClean}/` : nextClean;

      setMode("exact");
      setSelectedDir(firstDir);
      setCustomPattern(initExact);
      setIgnoreScope("repo");
    }
  }, [open, targetPath, isDir]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !saving) {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [open, saving, onClose]);

  if (!open) return null;

  const effectivePattern =
    mode === "exact"
      ? exactRule
      : mode === "ext"
      ? extRule
      : mode === "beneath"
      ? selectedDir
        ? `${selectedDir}/`
        : exactRule
      : customPattern;

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    const rule = effectivePattern.trim();
    if (!rule) return;
    setSaving(true);
    try {
      await gitApi.appendIgnoreRuleScoped(repoPath, rule, ignoreScope);
      const scopeLabel =
        ignoreScope === "global"
          ? tr("全局忽略列表", "global ignore list")
          : ignoreScope === "exclude"
          ? ".git/info/exclude"
          : ".gitignore";
      onToast(
        "success",
        tr(
          `已添加忽略规则 "${rule}" 至 ${scopeLabel}`,
          `Added ignore rule "${rule}" to ${scopeLabel}`
        )
      );
      onSuccess();
      onClose();
    } catch (err) {
      onToast("error", extractErrorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  return createPortal(
    <div
      className="modal-backdrop"
      onClick={(e) => {
        e.stopPropagation();
        onClose();
      }}
      onMouseDown={(e) => e.stopPropagation()}
      style={{ zIndex: 1850 }}
    >
      <div className="ignore-dialog-card" onClick={(e) => e.stopPropagation()}>
        {/* 顶部居中标题条 */}
        <div className="ignore-dialog-titlebar">{tr("忽略", "Ignore")}</div>

        <form onSubmit={handleSave}>
          <div style={{ padding: "8px 14px 14px 14px", display: "flex", flexDirection: "column", gap: 12 }}>
            {/* 分组框：忽略文件名或模式 */}
            <fieldset className="ignore-fieldset">
              <legend>{tr("忽略文件名或模式:", "Ignore filenames or patterns:")}</legend>

              <input
                ref={inputRef}
                type="text"
                className="mono"
                value={effectivePattern}
                readOnly={mode !== "custom"}
                onClick={() => {
                  if (mode !== "custom") {
                    setCustomPattern(effectivePattern);
                  }
                }}
                onChange={(e) => {
                  setMode("custom");
                  setCustomPattern(e.target.value);
                }}
                style={{
                  width: "100%",
                  color: mode === "custom" ? "var(--text-primary)" : "var(--text-secondary)",
                  background: mode === "custom" ? "var(--bg-input)" : "var(--bg-elevated)",
                }}
                required
              />

              {/* 1. 忽略精确的文件名 */}
              <label className="ignore-radio-row">
                <input
                  type="radio"
                  name="ignoreRuleMode"
                  checked={mode === "exact"}
                  onChange={() => setMode("exact")}
                />
                <span>{tr("忽略精确的文件名", "Ignore exact filenames")}</span>
              </label>

              {/* 2. 忽略所有文件的扩展名 */}
              <label className={`ignore-radio-row ${!extRule ? "is-disabled" : ""}`}>
                <input
                  type="radio"
                  name="ignoreRuleMode"
                  disabled={!extRule}
                  checked={mode === "ext"}
                  onChange={() => extRule && setMode("ext")}
                />
                <span>
                  {tr("忽略所有文件的扩展名", "Ignore all files with this extension")}
                  {ext ? ` (*${ext})` : ""}
                </span>
              </label>

              {/* 3. 忽略下列所有: [父目录层级下拉框] */}
              <div
                className={`ignore-radio-row ${ancestorDirs.length === 0 ? "is-disabled" : ""}`}
                onClick={() => {
                  if (ancestorDirs.length > 0) setMode("beneath");
                }}
              >
                <input
                  type="radio"
                  name="ignoreRuleMode"
                  disabled={ancestorDirs.length === 0}
                  checked={mode === "beneath"}
                  onChange={() => ancestorDirs.length > 0 && setMode("beneath")}
                />
                <span style={{ flexShrink: 0 }}>
                  {tr("忽略下列所有:", "Ignore everything beneath:")}
                </span>
                <select
                  disabled={ancestorDirs.length === 0}
                  value={selectedDir}
                  onClick={(e) => e.stopPropagation()}
                  onChange={(e) => {
                    setSelectedDir(e.target.value);
                    setMode("beneath");
                  }}
                  style={{ flex: 1, minWidth: 150, paddingTop: 4, paddingBottom: 4 }}
                >
                  {ancestorDirs.length === 0 ? (
                    <option value="">{tr("(仓库根目录)", "(Repository root)")}</option>
                  ) : (
                    ancestorDirs.map((dir) => (
                      <option key={dir} value={dir}>
                        {dir}
                      </option>
                    ))
                  )}
                </select>
              </div>

              {/* 4. 忽略自定义的模式 */}
              <label
                className="ignore-radio-row"
                onClick={() => {
                  if (mode !== "custom") {
                    setCustomPattern(effectivePattern);
                    setMode("custom");
                    setTimeout(() => inputRef.current?.focus(), 0);
                  }
                }}
              >
                <input
                  type="radio"
                  name="ignoreRuleMode"
                  checked={mode === "custom"}
                  onChange={() => {
                    setCustomPattern(effectivePattern);
                    setMode("custom");
                    setTimeout(() => inputRef.current?.focus(), 0);
                  }}
                />
                <span>{tr("忽略自定义的模式", "Ignore custom pattern")}</span>
              </label>
            </fieldset>

            {/* 底部忽略目标文件作用域选择行 */}
            <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
              <label style={{ fontSize: 12.5, flexShrink: 0 }}>
                {tr("忽略文件:", "Ignore file:")}
              </label>
              <select
                value={ignoreScope}
                onChange={(e) =>
                  setIgnoreScope(e.target.value as "repo" | "exclude" | "global")
                }
                style={{ flex: 1 }}
              >
                <option value="repo">
                  {tr("仅限于这个仓库", "This repository only (.gitignore)")}
                </option>
                <option value="exclude">
                  {tr(
                    "仅限于此仓库的本地配置 (.git/info/exclude)",
                    "Local repository exclude (.git/info/exclude)"
                  )}
                </option>
                <option value="global">
                  {tr("全局忽略列表", "Global ignore list")}
                </option>
              </select>
            </div>

            {/* 底部确定 / 取消按钮组（与图1一致：确定在左，取消在右） */}
            <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 2 }}>
              <button
                type="submit"
                className="btn"
                disabled={saving || !effectivePattern.trim()}
                style={{
                  minWidth: 82,
                  justifyContent: "center",
                  border: "2px solid var(--accent)",
                  fontWeight: 600,
                }}
              >
                {tr("确定", "OK")}
              </button>
              <button
                type="button"
                className="btn"
                disabled={saving}
                onClick={onClose}
                style={{ minWidth: 82, justifyContent: "center" }}
              >
                {tr("取消", "Cancel")}
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>,
    document.body
  );
};

/**
 * 「自定义操作」针对选定文件或目录执行自定义 Git 命令弹窗
 */
export const CustomPathActionModal: React.FC<{
  open: boolean;
  repoPath: string;
  targetPath: string;
  onClose: () => void;
  onRefreshRepo: () => void;
}> = ({ open, repoPath, targetPath, onClose, onRefreshRepo }) => {
  const { tr } = useI18n();
  const [cmdArgs, setCmdArgs] = useState("");
  const [output, setOutput] = useState<string | null>(null);
  const [running, setRunning] = useState(false);

  useEffect(() => {
    if (open) {
      setCmdArgs(`status -s -- "${targetPath}"`);
      setOutput(null);
    }
  }, [open, targetPath]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !running) {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [open, running, onClose]);

  if (!open) return null;

  const handleRun = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!cmdArgs.trim()) return;
    setRunning(true);
    try {
      const res = await gitApi.runCustomGitCommand(repoPath, cmdArgs);
      setOutput(res || tr("(执行成功，无文本输出)", "(Command succeeded with no output)"));
      onRefreshRepo();
    } catch (err) {
      setOutput(`[Error]\n${extractErrorMessage(err)}`);
    } finally {
      setRunning(false);
    }
  };

  return createPortal(
    <div
      className="modal-backdrop"
      onClick={(e) => {
        e.stopPropagation();
        onClose();
      }}
      onMouseDown={(e) => e.stopPropagation()}
      style={{ zIndex: 1850 }}
    >
      <div
        className="modal-card"
        style={{ width: 540 }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="modal-header">
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <Terminal size={15} color="var(--accent)" />
            <span>
              {tr("自定义操作：", "Custom Action: ")}
              <span className="mono">{targetPath}</span>
            </span>
          </div>
          <button type="button" className="btn-ghost" onClick={onClose}>
            <X size={16} />
          </button>
        </div>

        <form onSubmit={handleRun}>
          <div className="modal-body">
            <div className="form-field">
              <label>{tr("针对当前选定项目运行 Git 命令", "Run Git subcommand on selected item")}</label>
              <div style={{ display: "flex", gap: 6 }}>
                <span
                  className="mono"
                  style={{
                    padding: "6px 8px",
                    borderRadius: 6,
                    background: "var(--bg-elevated)",
                    border: "1px solid var(--border-subtle)",
                  }}
                >
                  git
                </span>
                <input
                  type="text"
                  className="mono"
                  style={{ flex: 1 }}
                  value={cmdArgs}
                  onChange={(e) => setCmdArgs(e.target.value)}
                  autoFocus
                />
                <button type="submit" className="btn-primary" disabled={running || !cmdArgs.trim()}>
                  <Play size={13} /> {tr("执行", "Run")}
                </button>
              </div>
            </div>

            {output !== null && (
              <pre
                className="mono"
                style={{
                  maxHeight: 200,
                  overflow: "auto",
                  padding: 10,
                  borderRadius: 6,
                  background: "var(--bg-app)",
                  border: "1px solid var(--border-subtle)",
                  fontSize: 11.5,
                  whiteSpace: "pre-wrap",
                }}
              >
                {output}
              </pre>
            )}
          </div>

          <div className="modal-footer">
            <button type="button" className="btn" onClick={onClose}>
              {tr("关闭", "Close")}
            </button>
          </div>
        </form>
      </div>
    </div>,
    document.body
  );
};
