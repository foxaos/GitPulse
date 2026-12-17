import React, { useEffect } from "react";
import { createPortal } from "react-dom";
import { AlertCircle, ArrowUpFromLine, CheckCircle2, Loader2, X } from "lucide-react";
import { useI18n } from "../i18n";

export interface PushProgressState {
  open: boolean;
  title: string;
  repoName: string;
  targetDesc: string;
  phaseText: string;
  percent: number;
  elapsedSec: number;
  status: "running" | "success" | "error";
  detailMessage?: string;
}

export const PushProgressModal: React.FC<{
  state: PushProgressState | null;
  onClose: () => void;
}> = ({ state, onClose }) => {
  const { tr } = useI18n();

  useEffect(() => {
    if (!state || !state.open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && state.status !== "running") {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [state, onClose]);

  if (!state || !state.open) return null;

  const isRunning = state.status === "running";
  const isSuccess = state.status === "success";
  const isError = state.status === "error";

  return createPortal(
    <div
      className="modal-backdrop"
      style={{ zIndex: 1900 }}
      onClick={(e) => {
        e.stopPropagation();
        if (!isRunning) onClose();
      }}
      onMouseDown={(e) => e.stopPropagation()}
    >
      <div
        className="modal-card"
        style={{ width: 440, maxWidth: "94vw" }}
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
      >
        <div className="modal-header" style={{ background: "var(--bg-elevated)" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8, minWidth: 0 }}>
            {isRunning && (
              <Loader2 size={16} className="spin" color="var(--accent)" style={{ flexShrink: 0 }} />
            )}
            {isSuccess && (
              <CheckCircle2 size={16} color="var(--success, #22c55e)" style={{ flexShrink: 0 }} />
            )}
            {isError && (
              <AlertCircle size={16} color="var(--danger, #ef4444)" style={{ flexShrink: 0 }} />
            )}
            <span className="truncate">{state.title}</span>
          </div>
          {!isRunning && (
            <button type="button" className="btn-ghost" onClick={onClose}>
              <X size={15} />
            </button>
          )}
        </div>

        <div className="modal-body" style={{ gap: 12 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
            <span className="badge badge-accent mono">{state.repoName}</span>
            {state.targetDesc && (
              <span className="badge badge-neutral mono" style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
                <ArrowUpFromLine size={11} />
                {state.targetDesc}
              </span>
            )}
          </div>

          <div style={{ display: "flex", flexDirection: "column", gap: 7 }}>
            <div className="commit-progress-header">
              <span style={{ fontWeight: 600, fontSize: 12.5 }}>{state.phaseText}</span>
              <span className="mono" style={{ fontSize: 11.5, color: "var(--text-secondary)", flexShrink: 0 }}>
                {Math.round(state.percent)}% · {tr("已耗时", "Elapsed")} {state.elapsedSec.toFixed(1)}s
              </span>
            </div>

            <div className="progress-track" style={{ height: 8 }}>
              <div
                className={`progress-fill ${isRunning ? "commit-progress-fill" : ""}`}
                style={{
                  width: `${Math.min(100, Math.max(8, state.percent))}%`,
                  background: isError
                    ? "var(--danger, #ef4444)"
                    : isSuccess
                    ? "var(--success, #22c55e)"
                    : undefined,
                }}
              />
            </div>
          </div>

          {state.detailMessage && (
            <div
              style={{
                padding: "8px 10px",
                borderRadius: 6,
                fontSize: 12,
                lineHeight: 1.5,
                whiteSpace: "pre-wrap",
                wordBreak: "break-word",
                maxHeight: 140,
                overflowY: "auto",
                background: isError ? "var(--danger-soft, rgba(239,68,68,0.1))" : "var(--bg-elevated)",
                border: `1px solid ${
                  isError
                    ? "rgba(239, 68, 68, 0.35)"
                    : isSuccess
                    ? "rgba(34, 197, 94, 0.35)"
                    : "var(--border-subtle)"
                }`,
                color: isError ? "var(--danger, #ef4444)" : "var(--text-secondary)",
              }}
            >
              {state.detailMessage}
            </div>
          )}
        </div>

        <div className="modal-footer">
          {isRunning ? (
            <span style={{ fontSize: 11.5, color: "var(--text-muted)", marginRight: "auto" }}>
              {tr("正在与远程仓库通信，请勿关闭程序...", "Communicating with remote repository...")}
            </span>
          ) : (
            <button type="button" className="btn-primary" onClick={onClose}>
              {isSuccess ? tr("完成", "Done") : tr("关闭", "Close")}
            </button>
          )}
        </div>
      </div>
    </div>,
    document.body
  );
};
