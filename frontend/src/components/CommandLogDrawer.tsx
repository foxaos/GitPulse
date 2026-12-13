import React from "react";
import { useI18n } from "../i18n";
import {
  TerminalSquare,
  ChevronUp,
  ChevronDown,
  Trash2,
  CheckCircle2,
  XCircle,
} from "lucide-react";
import type { CommandLogEntry } from "../types/git";

interface CommandLogDrawerProps {
  gitVersion: string;
  activeRepoPath: string;
  logs: CommandLogEntry[];
  expanded: boolean;
  onToggleExpand: () => void;
  onClearLogs: () => void;
}

export const CommandLogDrawer: React.FC<CommandLogDrawerProps> = ({
  gitVersion,
  activeRepoPath,
  logs,
  expanded,
  onToggleExpand,
  onClearLogs,
}) => {
  const { lang, toggleLang, tr } = useI18n();
  const latest = logs[0] || null;

  return (
    <footer
      style={{
        background: "var(--bg-panel)",
        borderTop: "1px solid var(--border-subtle)",
        display: "flex",
        flexDirection: "column",
        flexShrink: 0,
      }}
    >
      {/* 展开的底层 Git 命令执行审计详情抽屉 */}
      {expanded && (
        <div
          style={{
            height: 210,
            borderBottom: "1px solid var(--border-subtle)",
            display: "flex",
            flexDirection: "column",
            background: "var(--bg-app)",
          }}
        >
          <div
            style={{
              padding: "5px 12px",
              background: "var(--bg-elevated)",
              borderBottom: "1px solid var(--border-subtle)",
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              fontSize: 12,
            }}
          >
            <span style={{ fontWeight: 600 }}>
              {tr(`Git 底层命令实时审计控制台 (${logs.length} 条记录 — 每一次点击执行的真实 Git 命令完全透明)`, `Git Command Audit Console (${logs.length} records — full transparency of underlying Git commands)`)}
            </span>
            <div style={{ display: "flex", gap: 6 }}>
              <button className="btn-ghost btn-xs" onClick={onClearLogs}>
                <Trash2 size={12} /> {tr("清空日志", "Clear")}
              </button>
              <button className="btn-ghost btn-xs" onClick={onToggleExpand}>
                {tr("收起", "Collapse")}
              </button>
            </div>
          </div>

          <div
            className="mono"
            style={{
              flex: 1,
              overflowY: "auto",
              padding: "6px 12px",
              fontSize: 11.5,
              display: "flex",
              flexDirection: "column",
              gap: 6,
            }}
          >
            {logs.length === 0 ? (
              <div style={{ color: "var(--text-muted)", padding: 12 }}>
                {tr("尚未执行任何写操作或同步命令", "No Git write or sync commands executed yet")}
              </div>
            ) : (
              logs.map((entry) => (
                <div
                  key={entry.id}
                  style={{
                    padding: "6px 8px",
                    borderRadius: 6,
                    background: "var(--bg-panel)",
                    border: "1px solid var(--border-subtle)",
                  }}
                >
                  <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                    {entry.success ? (
                      <CheckCircle2 size={12} color="var(--success)" />
                    ) : (
                      <XCircle size={12} color="var(--danger)" />
                    )}
                    <span style={{ color: "var(--text-muted)" }}>[{entry.timestamp}]</span>
                    <span style={{ color: "var(--accent)", fontWeight: 600 }}>
                      {entry.command}
                    </span>
                    <span style={{ color: "var(--text-muted)", marginLeft: "auto" }}>
                      {entry.durationMs} ms · exit {entry.exitCode}
                    </span>
                  </div>
                  {entry.output && (
                    <pre
                      style={{
                        marginTop: 4,
                        color: entry.success ? "var(--text-secondary)" : "var(--danger)",
                        whiteSpace: "pre-wrap",
                        maxHeight: 90,
                        overflowY: "auto",
                      }}
                    >
                      {entry.output}
                    </pre>
                  )}
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* 底部常驻状态栏 */}
      <div
        style={{
          height: 28,
          padding: "0 12px",
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          fontSize: 11.5,
          color: "var(--text-secondary)",
          gap: 12,
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 10, minWidth: 0 }}>
          <button
            className="btn-ghost btn-xs"
            onClick={onToggleExpand}
            style={{ padding: "1px 6px" }}
          >
            <TerminalSquare size={12} color="var(--accent)" />
            <span>{tr("命令审计台", "Git Console")}</span>
            {expanded ? <ChevronDown size={12} /> : <ChevronUp size={12} />}
          </button>

          {latest && (
            <span className="mono truncate" style={{ maxWidth: 460 }}>
              {tr("最近执行:", "Latest:")}{" "}
              <span style={{ color: latest.success ? "var(--accent)" : "var(--danger)" }}>
                {latest.command}
              </span>{" "}
              ({latest.durationMs}ms)
            </span>
          )}
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: 12, flexShrink: 0 }}>
          {activeRepoPath && (
            <span className="mono truncate" style={{ maxWidth: 320, color: "var(--text-muted)" }}>
              {activeRepoPath}
            </span>
          )}
          <span className="mono" style={{ color: "var(--text-muted)" }}>
            {gitVersion || "Git Engine Ready"} · Wails v3.1.0
          </span>
        </div>
      </div>
    </footer>
  );
};
