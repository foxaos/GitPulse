import React, { useMemo, useState } from "react";
import { useI18n } from "../i18n";
import { Command, Terminal, Play, X } from "lucide-react";
import type { BranchInfo, RepoInfo } from "../types/git";
import { gitApi, extractErrorMessage } from "../services/api";

export interface PaletteAction {
  id: string;
  title: string;
  category: string;
  run: () => void;
}

interface CommandPaletteProps {
  open: boolean;
  repoPath: string;
  repos: RepoInfo[];
  branches: BranchInfo[];
  actions: PaletteAction[];
  onSelectRepo: (repo: RepoInfo) => void;
  onSwitchBranch: (name: string) => void;
  onRefreshAll: () => void;
  onClose: () => void;
}

export const CommandPalette: React.FC<CommandPaletteProps> = ({
  open,
  repoPath,
  repos,
  branches,
  actions,
  onSelectRepo,
  onSwitchBranch,
  onRefreshAll,
  onClose,
}) => {
  const { lang, toggleLang, tr } = useI18n();
  const [query, setQuery] = useState("");
  const [rawCmd, setRawCmd] = useState("");
  const [rawOutput, setRawOutput] = useState<string | null>(null);
  const [runningRaw, setRunningRaw] = useState(false);

  const allItems = useMemo<PaletteAction[]>(() => {
    const repoItems: PaletteAction[] = repos.map((r) => ({
      id: `repo:${r.id}`,
      title: tr(`切换仓库 → ${r.name} (${r.path})`, `Switch Repo → ${r.name} (${r.path})`),
      category: tr("多仓库", "Repositories"),
      run: () => {
        onSelectRepo(r);
        onClose();
      },
    }));

    const branchItems: PaletteAction[] = branches
      .filter((b) => !b.isCurrent)
      .map((b) => ({
        id: `branch:${b.fullName}`,
        title: tr(`切换分支 → ${b.name}`, `Switch Branch → ${b.name}`),
        category: b.isRemote ? tr("远程分支", "Remote Branch") : tr("本地分支", "Local Branch"),
        run: () => {
          onSwitchBranch(b.name + "::__autostash__");
          onClose();
        },
      }));

    return [...actions, ...repoItems, ...branchItems];
  }, [actions, repos, branches, lang]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return allItems.slice(0, 24);
    return allItems
      .filter(
        (a) =>
          a.title.toLowerCase().includes(q) || a.category.toLowerCase().includes(q)
      )
      .slice(0, 30);
  }, [allItems, query]);

  if (!open) return null;

  const handleRunCustomGit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!repoPath || !rawCmd.trim()) return;
    setRunningRaw(true);
    try {
      const out = await gitApi.runCustomGitCommand(repoPath, rawCmd);
      setRawOutput(out || "(执行成功，无文本输出)");
      onRefreshAll();
    } catch (err) {
      setRawOutput("[执行出错]\n" + extractErrorMessage(err));
    } finally {
      setRunningRaw(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        className="modal-card"
        style={{ width: 620, maxHeight: "82vh" }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="modal-header">
          <div style={{ display: "flex", alignItems: "center", gap: 7 }}>
            <Command size={15} color="var(--accent)" />
            <span>{tr("全局快捷命令面板 & Git 命令直通车", "Global Command Palette & Custom Git Runner")}</span>
          </div>
          <button className="btn-ghost" onClick={onClose}>
            <X size={16} />
          </button>
        </div>

        <div className="modal-body" style={{ gap: 10 }}>
          <input
            type="text"
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={tr("输入关键字搜索任意图形操作、切换仓库或切换分支...", "Search actions, switch repositories or branches...")}
            style={{ width: "100%", padding: "8px 11px", fontSize: 13.5 }}
          />

          <div
            style={{
              maxHeight: 260,
              overflowY: "auto",
              border: "1px solid var(--border-subtle)",
              borderRadius: 7,
              padding: 4,
            }}
          >
            {filtered.length === 0 ? (
              <div style={{ padding: 16, textAlign: "center", color: "var(--text-muted)" }}>
                {tr("无匹配项，您也可使用下方直通车直接运行任意 Git 子命令", "No matches found. You can also run any custom Git command below.")}
              </div>
            ) : (
              filtered.map((item) => (
                <div
                  key={item.id}
                  className="tree-row"
                  style={{ padding: "7px 10px" }}
                  onClick={() => item.run()}
                >
                  <span>{item.title}</span>
                  <span className="badge badge-neutral">{item.category}</span>
                </div>
              ))
            )}
          </div>

          {/* 任意补充 Git 命令直通车 */}
          {repoPath && (
            <form
              onSubmit={handleRunCustomGit}
              style={{
                borderTop: "1px solid var(--border-subtle)",
                paddingTop: 10,
                display: "flex",
                flexDirection: "column",
                gap: 8,
              }}
            >
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 6,
                  fontSize: 12,
                  color: "var(--text-secondary)",
                }}
              >
                <Terminal size={13} color="var(--accent)" />
                <span>{tr("高级补充命令直通车（支持任意冷门 Git 参数组合，自动记录审计）", "Custom Git Command Runner (logged to audit console)")}</span>
              </div>
              <div style={{ display: "flex", gap: 6 }}>
                <span
                  className="mono"
                  style={{
                    padding: "6px 8px",
                    background: "var(--bg-elevated)",
                    borderRadius: 6,
                    border: "1px solid var(--border-subtle)",
                  }}
                >
                  git
                </span>
                <input
                  type="text"
                  className="mono"
                  style={{ flex: 1 }}
                  value={rawCmd}
                  onChange={(e) => setRawCmd(e.target.value)}
                  placeholder={tr("例如: shortlog -sn 或 describe --tags --always 或 fsck", "e.g. shortlog -sn or describe --tags --always or fsck")}
                />
                <button
                  type="submit"
                  className="btn-primary"
                  disabled={runningRaw || !rawCmd.trim()}
                >
                  <Play size={13} /> {tr("执行", "Run")}
                </button>
              </div>

              {rawOutput !== null && (
                <pre
                  className="mono"
                  style={{
                    maxHeight: 160,
                    overflow: "auto",
                    padding: 10,
                    borderRadius: 6,
                    background: "var(--bg-app)",
                    border: "1px solid var(--border-subtle)",
                    fontSize: 11.5,
                    whiteSpace: "pre-wrap",
                  }}
                >
                  {rawOutput}
                </pre>
              )}
            </form>
          )}
        </div>
      </div>
    </div>
  );
};
