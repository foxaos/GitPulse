import React, { useEffect, useMemo, useState } from "react";
import {
  AlertOctagon,
  ArrowDown,
  ArrowUp,
  Check,
  CheckCircle2,
  Edit3,
  Eye,
  GitMerge,
  Save,
  Trash2,
} from "lucide-react";
import type { ConflictBlock, FileDiffResult } from "../types/git";
import { useI18n } from "../i18n";
import { gitApi, extractErrorMessage } from "../services/api";

interface ConflictResolverPanelProps {
  repoPath?: string;
  diff: FileDiffResult;
  viewMode: "unified" | "split";
  onResolveConflict?: (filePath: string, strategy: string) => void | Promise<void>;
  onToast?: (type: "success" | "error" | "info", msg: string) => void;
}

interface ContentSegment {
  kind: "context" | "conflict";
  startLine: number;
  lines?: string[];
  block?: ConflictBlock;
}

function splitFileLinesPreserveEOF(raw: string): {
  lines: string[];
  useCRLF: boolean;
  hasTrailingNL: boolean;
} {
  const useCRLF = raw.includes("\r\n");
  const norm = raw.replace(/\r\n/g, "\n");
  const hasTrailingNL = norm.endsWith("\n");
  if (norm === "") {
    return { lines: [], useCRLF, hasTrailingNL: false };
  }
  const body = hasTrailingNL ? norm.slice(0, -1) : norm;
  if (body === "" && hasTrailingNL) {
    return { lines: [""], useCRLF, hasTrailingNL: false };
  }
  return { lines: body.split("\n"), useCRLF, hasTrailingNL };
}

function joinLinesPreserveEOF(
  lines: string[],
  useCRLF: boolean,
  hasTrailingNL: boolean
): string {
  if (lines.length === 0) return "";
  const eol = useCRLF ? "\r\n" : "\n";
  return lines.join(eol) + (hasTrailingNL ? eol : "");
}

function countRemainingMarkers(text: string): number {
  if (!text) return 0;
  let cnt = 0;
  for (const line of text.replace(/\r\n/g, "\n").split("\n")) {
    if (line.startsWith("<<<<<<<")) cnt++;
  }
  return cnt;
}

export const ConflictResolverPanel: React.FC<ConflictResolverPanelProps> = ({
  repoPath,
  diff,
  viewMode,
  onResolveConflict,
  onToast,
}) => {
  const { tr } = useI18n();
  const [editingRaw, setEditingRaw] = useState(false);
  const [draftText, setDraftText] = useState("");
  const [expandedContextKeys, setExpandedContextKeys] = useState<
    Record<string, boolean>
  >({});
  const [activeConflictIdx, setActiveConflictIdx] = useState(1);

  const conflicts = diff.conflicts || [];
  const hasOurs = diff.hasOursStage !== false;
  const hasTheirs = diff.hasTheirsStage !== false;
  const isDeleteModifyConflict = !diff.isBinary && (!hasOurs || !hasTheirs) && conflicts.length === 0;

  useEffect(() => {
    setEditingRaw(false);
    setDraftText(
      diff.conflictContent ||
        (hasOurs ? diff.oursContent || "" : diff.theirsContent || "")
    );
    setExpandedContextKeys({});
    setActiveConflictIdx(1);
  }, [diff.filePath, diff.conflictContent, diff.oursContent, diff.theirsContent]);

  const parsedSource = useMemo(
    () => splitFileLinesPreserveEOF(diff.conflictContent || ""),
    [diff.conflictContent]
  );

  const segments = useMemo<ContentSegment[]>(() => {
    if (conflicts.length === 0) {
      return [
        {
          kind: "context",
          startLine: 1,
          lines: parsedSource.lines,
        },
      ];
    }
    const segs: ContentSegment[] = [];
    let cursor = 0; // 0-based index into parsedSource.lines
    for (const b of conflicts) {
      const bStart0 = Math.max(cursor, b.startLine - 1);
      if (bStart0 > cursor) {
        segs.push({
          kind: "context",
          startLine: cursor + 1,
          lines: parsedSource.lines.slice(cursor, bStart0),
        });
      }
      segs.push({
        kind: "conflict",
        startLine: b.startLine,
        block: b,
      });
      cursor = Math.min(parsedSource.lines.length, b.endLine);
    }
    if (cursor < parsedSource.lines.length) {
      segs.push({
        kind: "context",
        startLine: cursor + 1,
        lines: parsedSource.lines.slice(cursor),
      });
    }
    return segs;
  }, [conflicts, parsedSource.lines]);

  const jumpToConflict = (targetIndex: number) => {
    if (conflicts.length === 0) return;
    const clamped =
      targetIndex < 1
        ? conflicts.length
        : targetIndex > conflicts.length
        ? 1
        : targetIndex;
    setActiveConflictIdx(clamped);
    const el = document.getElementById(`conflict-point-${clamped}`);
    if (el) {
      el.scrollIntoView({ behavior: "smooth", block: "center" });
    }
  };

  const handleResolveSingleBlock = (
    block: ConflictBlock,
    choice: "ours" | "theirs" | "both-ours-first" | "both-theirs-first"
  ) => {
    if (!onResolveConflict) return;
    let replacement: string[] = [];
    if (choice === "ours") {
      replacement = block.oursLines || [];
    } else if (choice === "theirs") {
      replacement = block.theirsLines || [];
    } else if (choice === "both-ours-first") {
      replacement = [...(block.oursLines || []), ...(block.theirsLines || [])];
    } else {
      replacement = [...(block.theirsLines || []), ...(block.oursLines || [])];
    }

    const before = parsedSource.lines.slice(0, Math.max(0, block.startLine - 1));
    const after = parsedSource.lines.slice(block.endLine);
    const nextLines = [...before, ...replacement, ...after];
    const nextContent = joinLinesPreserveEOF(
      nextLines,
      parsedSource.useCRLF,
      parsedSource.hasTrailingNL || nextLines.length > 0
    );

    const remaining = countRemainingMarkers(nextContent);
    if (remaining === 0) {
      onResolveConflict(diff.filePath, `resolve-content::${nextContent}`);
    } else {
      onResolveConflict(diff.filePath, `write::${nextContent}`);
    }
  };

  const handleOpenStageFile = async (ver: "ours" | "theirs") => {
    if (!repoPath) return;
    try {
      await gitApi.openWorkingFile(repoPath, diff.filePath, ver);
    } catch (err) {
      onToast?.("error", extractErrorMessage(err));
    }
  };

  const draftRemainingMarkers = useMemo(
    () => countRemainingMarkers(draftText),
    [draftText]
  );

  const renderContextRows = (
    lines: string[],
    startLine: number,
    segIdx: number
  ) => {
    if (lines.length === 0) return null;
    const key = `ctx-${segIdx}`;
    const expanded = Boolean(expandedContextKeys[key]);
    const shouldFold = conflicts.length > 0 && !expanded && lines.length > 14;

    if (!shouldFold) {
      return (
        <table className="diff-table">
          <tbody>
            {lines.map((ln, idx) => (
              <tr key={idx}>
                <td className="diff-line-num" style={{ width: 52 }}>
                  {startLine + idx}
                </td>
                <td className="diff-line-sign"> </td>
                <td className="diff-line-code">{ln || " "}</td>
              </tr>
            ))}
          </tbody>
        </table>
      );
    }

    const headCount = segIdx === 0 ? 0 : 4;
    const tailCount = segIdx === segments.length - 1 ? 0 : 4;
    const headLines = headCount > 0 ? lines.slice(0, headCount) : [];
    const tailLines = tailCount > 0 ? lines.slice(lines.length - tailCount) : [];
    const hiddenCount = lines.length - headLines.length - tailLines.length;

    return (
      <table className="diff-table">
        <tbody>
          {headLines.map((ln, idx) => (
            <tr key={`h-${idx}`}>
              <td className="diff-line-num" style={{ width: 52 }}>
                {startLine + idx}
              </td>
              <td className="diff-line-sign"> </td>
              <td className="diff-line-code">{ln || " "}</td>
            </tr>
          ))}
          <tr>
            <td
              colSpan={3}
              style={{
                padding: "4px 12px",
                textAlign: "center",
                background: "var(--bg-elevated)",
                borderTop: "1px dashed var(--border-subtle)",
                borderBottom: "1px dashed var(--border-subtle)",
              }}
            >
              <button
                type="button"
                className="btn-ghost btn-xs"
                style={{ color: "var(--accent)" }}
                onClick={() =>
                  setExpandedContextKeys((prev) => ({ ...prev, [key]: true }))
                }
              >
                {tr(
                  `⋯ 展开中间未冲突的 ${hiddenCount} 行代码 ⋯`,
                  `⋯ Expand ${hiddenCount} unchanged lines ⋯`
                )}
              </button>
            </td>
          </tr>
          {tailLines.map((ln, idx) => {
            const offset = lines.length - tailLines.length + idx;
            return (
              <tr key={`t-${idx}`}>
                <td className="diff-line-num" style={{ width: 52 }}>
                  {startLine + offset}
                </td>
                <td className="diff-line-sign"> </td>
                <td className="diff-line-code">{ln || " "}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    );
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", minHeight: "100%" }}>
      {/* 顶部冲突状态总控栏 */}
      <div
        style={{
          position: "sticky",
          top: 0,
          zIndex: 8,
          padding: "8px 12px",
          background:
            conflicts.length === 0 && !diff.isBinary && !isDeleteModifyConflict
              ? "var(--bg-panel)"
              : "var(--danger-soft)",
          borderBottom: "1px solid rgba(239, 68, 68, 0.35)",
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 10,
          flexWrap: "wrap",
          fontFamily:
            '-apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif',
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
          {conflicts.length > 0 || diff.isBinary || isDeleteModifyConflict ? (
            <span className="badge badge-danger" style={{ fontSize: 12, padding: "2px 8px" }}>
              <AlertOctagon size={12} />{" "}
              {conflicts.length > 0
                ? tr(
                    `共 ${conflicts.length} 处冲突点`,
                    `${conflicts.length} Conflict Point(s)`
                  )
                : diff.isBinary
                ? tr("二进制冲突", "Binary Conflict")
                : tr("删除 / 修改冲突", "Delete / Modify Conflict")}
            </span>
          ) : (
            <span className="badge badge-success" style={{ fontSize: 12, padding: "2px 8px" }}>
              <CheckCircle2 size={12} />{" "}
              {tr("冲突标记已清空", "No Conflict Markers Left")}
            </span>
          )}

          {conflicts.length > 1 && !editingRaw && (
            <div style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
              <button
                type="button"
                className="btn btn-xs"
                onClick={() => jumpToConflict(activeConflictIdx - 1)}
                title={tr("跳转到上一处冲突点", "Previous conflict")}
              >
                <ArrowUp size={11} /> {tr("上一处", "Prev")}
              </button>
              <button
                type="button"
                className="btn btn-xs"
                onClick={() => jumpToConflict(activeConflictIdx + 1)}
                title={tr("跳转到下一处冲突点", "Next conflict")}
              >
                <ArrowDown size={11} /> {tr("下一处", "Next")}
              </button>
            </div>
          )}

          <span style={{ fontSize: 12, color: "var(--text-secondary)" }}>
            {diff.conflictSummary}
          </span>
        </div>

        {onResolveConflict && (
          <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
            <button
              type="button"
              className="btn btn-xs"
              style={{
                borderColor: "var(--success)",
                color: "var(--success)",
                fontWeight: 600,
              }}
              onClick={() => onResolveConflict(diff.filePath, "ours")}
              title={tr(
                "整份文件全部采用我方当前分支版本并标记已解决",
                "Accept all Current (Ours) changes for this file"
              )}
            >
              {!hasOurs && hasTheirs ? (
                <>
                  <Trash2 size={11} /> {tr("采用我方 (删除文件)", "Accept Ours (Delete)")}
                </>
              ) : (
                <>
                  <Check size={11} /> {tr("全部采用我方 (Ours)", "Accept All Ours")}
                </>
              )}
            </button>

            <button
              type="button"
              className="btn btn-xs"
              style={{
                borderColor: "var(--accent)",
                color: "var(--accent)",
                fontWeight: 600,
              }}
              onClick={() => onResolveConflict(diff.filePath, "theirs")}
              title={tr(
                "整份文件全部采用对方传入分支版本并标记已解决",
                "Accept all Incoming (Theirs) changes for this file"
              )}
            >
              {hasOurs && !hasTheirs ? (
                <>
                  <Trash2 size={11} /> {tr("采用对方 (删除文件)", "Accept Theirs (Delete)")}
                </>
              ) : (
                <>
                  <Check size={11} /> {tr("全部采用对方 (Theirs)", "Accept All Theirs")}
                </>
              )}
            </button>

            {conflicts.length > 0 && (
              <button
                type="button"
                className="btn btn-xs"
                style={{
                  borderColor: "var(--purple)",
                  color: "var(--purple)",
                  fontWeight: 600,
                }}
                onClick={() => onResolveConflict(diff.filePath, "both")}
                title={tr(
                  "保留所有冲突点中我方与对方的双方内容，并标记为已解决",
                  "Keep both Ours and Theirs in all conflict blocks"
                )}
              >
                <GitMerge size={11} /> {tr("全部保留双方 (Both)", "Accept All Both")}
              </button>
            )}

            {!diff.isBinary && (hasOurs || hasTheirs) && (
              <button
                type="button"
                className="btn btn-xs"
                onClick={() => {
                  if (!editingRaw) {
                    setDraftText(
                      diff.conflictContent ||
                        (hasOurs ? diff.oursContent || "" : diff.theirsContent || "")
                    );
                  }
                  setEditingRaw((v) => !v);
                }}
              >
                {editingRaw ? (
                  <>
                    <Eye size={11} /> {tr("返回冲突点视图", "Conflict Blocks View")}
                  </>
                ) : (
                  <>
                    <Edit3 size={11} /> {tr("在线编辑全文", "Edit Raw File")}
                  </>
                )}
              </button>
            )}

            <button
              type="button"
              className="btn-primary btn-xs"
              onClick={() => {
                if (
                  conflicts.length > 0 &&
                  !window.confirm(
                    tr(
                      `当前文件仍包含 ${conflicts.length} 处未清理的 <<<<<<< 冲突标记，确定直接原样标记为已解决吗？`,
                      `File still contains ${conflicts.length} unresolved conflict markers. Mark as resolved anyway?`
                    )
                  )
                ) {
                  return;
                }
                onResolveConflict(diff.filePath, "mark");
              }}
            >
              <CheckCircle2 size={11} /> {tr("标记为已解决", "Mark Resolved")}
            </button>
          </div>
        )}
      </div>

      {/* 主体区：在线全文编辑器 / 二进制冲突 / 删除修改冲突 / 可视化冲突点卡片 */}
      {editingRaw ? (
        <div
          style={{
            padding: 12,
            display: "flex",
            flexDirection: "column",
            gap: 10,
            flex: 1,
            fontFamily:
              '-apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif',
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
            <span style={{ fontSize: 12, color: "var(--text-secondary)" }}>
              {draftRemainingMarkers === 0 ? (
                <span style={{ color: "var(--success)", fontWeight: 600 }}>
                  {tr(
                    "✓ 编辑区中已无冲突标记，可直接保存并标记为已解决",
                    "✓ All conflict markers cleared — ready to save & mark resolved"
                  )}
                </span>
              ) : (
                <span style={{ color: "var(--warning)", fontWeight: 600 }}>
                  {tr(
                    `提示：编辑区仍检测到 ${draftRemainingMarkers} 处 <<<<<<< 冲突标记，请删除冲突分隔行后再标记已解决`,
                    `Note: ${draftRemainingMarkers} conflict marker(s) (<<<<<<<) still remain in text`
                  )}
                </span>
              )}
            </span>

            {onResolveConflict && (
              <div style={{ display: "flex", gap: 6 }}>
                <button
                  type="button"
                  className="btn btn-xs"
                  onClick={() => setEditingRaw(false)}
                >
                  {tr("取消编辑", "Cancel")}
                </button>
                <button
                  type="button"
                  className="btn btn-xs"
                  onClick={() => {
                    onResolveConflict(diff.filePath, `write::${draftText}`);
                    setEditingRaw(false);
                  }}
                >
                  <Save size={11} /> {tr("仅保存到文件", "Save Only")}
                </button>
                <button
                  type="button"
                  className="btn-success btn-xs"
                  onClick={() => {
                    if (
                      draftRemainingMarkers > 0 &&
                      !window.confirm(
                        tr(
                          `文本中仍有 ${draftRemainingMarkers} 处 <<<<<<< 冲突标记，确定保存并直接标记为已解决吗？`,
                          `${draftRemainingMarkers} conflict marker(s) still remain. Save and mark resolved anyway?`
                        )
                      )
                    ) {
                      return;
                    }
                    onResolveConflict(diff.filePath, `resolve-content::${draftText}`);
                    setEditingRaw(false);
                  }}
                >
                  <CheckCircle2 size={11} />{" "}
                  {tr("保存并标记为已解决", "Save & Mark Resolved")}
                </button>
              </div>
            )}
          </div>

          <textarea
            className="mono"
            value={draftText}
            onChange={(e) => setDraftText(e.target.value)}
            style={{
              flex: 1,
              minHeight: 340,
              width: "100%",
              padding: 10,
              lineHeight: 1.55,
              fontSize: 12.5,
              resize: "vertical",
            }}
          />
        </div>
      ) : diff.isBinary ? (
        <div
          style={{
            padding: "46px 24px",
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            justifyContent: "center",
            gap: 14,
            fontFamily:
              '-apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif',
          }}
        >
          {repoPath && (
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              {hasOurs && (
                <button
                  type="button"
                  className="st-header-btn"
                  style={{ padding: "5px 12px" }}
                  onClick={() => handleOpenStageFile("ours")}
                >
                  {tr("打开 '我方版本 (Ours)'", "Open 'Ours' Version")}
                </button>
              )}
              {hasTheirs && (
                <button
                  type="button"
                  className="st-header-btn"
                  style={{ padding: "5px 12px" }}
                  onClick={() => handleOpenStageFile("theirs")}
                >
                  {tr("打开 '对方版本 (Theirs)'", "Open 'Theirs' Version")}
                </button>
              )}
            </div>
          )}
          <div style={{ fontWeight: 700, fontSize: 13 }}>
            {tr(
              "此冲突文件为二进制文件，请使用上方按钮选择保留「我方版本」或「对方版本」。",
              "Binary file conflict — choose 'Accept All Ours' or 'Accept All Theirs' above."
            )}
          </div>
        </div>
      ) : isDeleteModifyConflict ? (
        <div style={{ padding: 12 }}>
          <div
            style={{
              padding: "8px 12px",
              marginBottom: 10,
              borderRadius: 6,
              background: "var(--bg-elevated)",
              border: "1px solid var(--border-subtle)",
              fontSize: 12,
              fontFamily:
                '-apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif',
            }}
          >
            {hasOurs
              ? tr(
                  "以下为「我方修改后」的文件内容预览（对方分支已将此文件删除）：",
                  "Preview of 'Ours (Modified)' content (deleted in Incoming branch):"
                )
              : tr(
                  "以下为「对方修改后」的文件内容预览（我方分支已将此文件删除）：",
                  "Preview of 'Theirs (Modified)' content (deleted in Current branch):"
                )}
          </div>
          <table className="diff-table">
            <tbody>
              {(hasOurs ? diff.oursContent || "" : diff.theirsContent || "")
                .replace(/\r\n/g, "\n")
                .split("\n")
                .map((ln, idx) => (
                  <tr key={idx} className={hasOurs ? "diff-row-add" : "diff-row-del"}>
                    <td className="diff-line-num" style={{ width: 52 }}>
                      {idx + 1}
                    </td>
                    <td className="diff-line-code">{ln || " "}</td>
                  </tr>
                ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div>
          {segments.map((seg, segIdx) => {
            if (seg.kind === "context") {
              return (
                <React.Fragment key={`seg-${segIdx}`}>
                  {renderContextRows(seg.lines || [], seg.startLine, segIdx)}
                </React.Fragment>
              );
            }

            const b = seg.block!;
            const maxSplitLen = Math.max(b.oursLines.length, b.theirsLines.length, 1);

            return (
              <div
                key={`conflict-${b.index}`}
                id={`conflict-point-${b.index}`}
                style={{
                  margin: "8px 10px",
                  border: "1px solid rgba(239, 68, 68, 0.55)",
                  borderRadius: 7,
                  overflow: "hidden",
                  boxShadow: "0 2px 10px rgba(0, 0, 0, 0.16)",
                }}
              >
                {/* 单个冲突点操作头 */}
                <div
                  style={{
                    padding: "6px 10px",
                    background: "var(--bg-elevated)",
                    borderBottom: "1px solid var(--border-strong)",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: 8,
                    flexWrap: "wrap",
                    fontFamily:
                      '-apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif',
                  }}
                >
                  <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                    <span className="badge badge-danger" style={{ fontWeight: 700 }}>
                      ⚡ {tr(`冲突点 #${b.index}`, `Conflict #${b.index}`)}
                    </span>
                    <span className="mono" style={{ fontSize: 11.5, color: "var(--text-muted)" }}>
                      {tr(`第 ${b.startLine}–${b.endLine} 行`, `Lines ${b.startLine}–${b.endLine}`)}
                    </span>
                    <span style={{ fontSize: 11.5, color: "var(--text-secondary)" }}>
                      <strong style={{ color: "var(--success)" }}>
                        {tr("我方", "Current")}: {b.oursLabel}
                      </strong>
                      {"  vs  "}
                      <strong style={{ color: "var(--accent)" }}>
                        {tr("对方", "Incoming")}: {b.theirsLabel}
                      </strong>
                    </span>
                  </div>

                  {onResolveConflict && (
                    <div style={{ display: "flex", alignItems: "center", gap: 5, flexWrap: "wrap" }}>
                      <button
                        type="button"
                        className="btn-success btn-xs"
                        onClick={() => handleResolveSingleBlock(b, "ours")}
                        title={tr("此冲突点采用我方当前内容", "Accept Current (Ours) for this block")}
                      >
                        <Check size={11} /> {tr("采用我方", "Accept Current")}
                      </button>
                      <button
                        type="button"
                        className="btn-primary btn-xs"
                        onClick={() => handleResolveSingleBlock(b, "theirs")}
                        title={tr("此冲突点采用对方传入内容", "Accept Incoming (Theirs) for this block")}
                      >
                        <Check size={11} /> {tr("采用对方", "Accept Incoming")}
                      </button>
                      <button
                        type="button"
                        className="btn btn-xs"
                        onClick={() => handleResolveSingleBlock(b, "both-ours-first")}
                        title={tr("保留双方内容（我方内容排在前面）", "Accept Both (Current first)")}
                      >
                        {tr("保留双方 (我方在前)", "Accept Both (Ours First)")}
                      </button>
                      <button
                        type="button"
                        className="btn btn-xs"
                        onClick={() => handleResolveSingleBlock(b, "both-theirs-first")}
                        title={tr("保留双方内容（对方内容排在前面）", "Accept Both (Incoming first)")}
                      >
                        {tr("保留双方 (对方在前)", "Accept Both (Theirs First)")}
                      </button>
                    </div>
                  )}
                </div>

                {/* 冲突点双侧内容展示：支持单栏上下对比与双栏左右对比 */}
                {viewMode === "unified" ? (
                  <div>
                    {/* 我方区块 */}
                    <div
                      style={{
                        padding: "3px 10px",
                        fontSize: 11.5,
                        fontWeight: 600,
                        color: "var(--success)",
                        background: "rgba(34, 197, 94, 0.16)",
                        borderBottom: "1px solid rgba(34, 197, 94, 0.22)",
                      }}
                    >
                      {`<<<<<<< ${b.oursLabel}  (${tr("我方当前更改", "Current Change")} · ${b.oursLines.length} ${tr("行", "lines")})`}
                    </div>
                    <table className="diff-table">
                      <tbody>
                        {b.oursLines.length === 0 ? (
                          <tr className="diff-row-add">
                            <td className="diff-line-num" style={{ width: 52 }}>
                              -
                            </td>
                            <td
                              className="diff-line-code"
                              style={{ color: "var(--text-muted)", fontStyle: "italic" }}
                            >
                              {tr("(我方在此处无内容 / 空块)", "(Empty on Current / Ours side)")}
                            </td>
                          </tr>
                        ) : (
                          b.oursLines.map((ln, idx) => (
                            <tr key={`o-${idx}`} className="diff-row-add">
                              <td className="diff-line-num" style={{ width: 52 }}>
                                {b.startLine + 1 + idx}
                              </td>
                              <td className="diff-line-code">{ln || " "}</td>
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>

                    {/* 若含 diff3 共同祖先块 */}
                    {b.baseLines && b.baseLines.length > 0 && (
                      <>
                        <div
                          style={{
                            padding: "2px 10px",
                            fontSize: 11,
                            color: "var(--text-muted)",
                            background: "var(--bg-elevated)",
                          }}
                        >
                          {`||||||| ${tr("共同祖先基准 (Base)", "Common Ancestor (Base)")}`}
                        </div>
                        <table className="diff-table">
                          <tbody>
                            {b.baseLines.map((ln, idx) => (
                              <tr key={`base-${idx}`}>
                                <td className="diff-line-num" style={{ width: 52 }}>
                                  ·
                                </td>
                                <td
                                  className="diff-line-code"
                                  style={{ color: "var(--text-muted)" }}
                                >
                                  {ln || " "}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </>
                    )}

                    {/* ======= 分隔线 */}
                    <div
                      style={{
                        padding: "2px 10px",
                        fontSize: 11,
                        fontWeight: 700,
                        color: "var(--warning)",
                        background: "var(--bg-panel)",
                        borderTop: "1px dashed var(--border-strong)",
                        borderBottom: "1px dashed var(--border-strong)",
                      }}
                    >
                      =======
                    </div>

                    {/* 对方区块 */}
                    <table className="diff-table">
                      <tbody>
                        {b.theirsLines.length === 0 ? (
                          <tr
                            style={{
                              background: "rgba(59, 130, 246, 0.11)",
                            }}
                          >
                            <td className="diff-line-num" style={{ width: 52 }}>
                              -
                            </td>
                            <td
                              className="diff-line-code"
                              style={{ color: "var(--text-muted)", fontStyle: "italic" }}
                            >
                              {tr("(对方在此处无内容 / 空块)", "(Empty on Incoming / Theirs side)")}
                            </td>
                          </tr>
                        ) : (
                          b.theirsLines.map((ln, idx) => (
                            <tr
                              key={`t-${idx}`}
                              style={{
                                background: "rgba(59, 130, 246, 0.11)",
                              }}
                            >
                              <td className="diff-line-num" style={{ width: 52 }}>
                                {b.endLine - b.theirsLines.length + idx}
                              </td>
                              <td className="diff-line-code">{ln || " "}</td>
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                    <div
                      style={{
                        padding: "3px 10px",
                        fontSize: 11.5,
                        fontWeight: 600,
                        color: "var(--accent)",
                        background: "rgba(59, 130, 246, 0.18)",
                        borderTop: "1px solid rgba(59, 130, 246, 0.25)",
                      }}
                    >
                      {`>>>>>>> ${b.theirsLabel}  (${tr("对方传入更改", "Incoming Change")} · ${b.theirsLines.length} ${tr("行", "lines")})`}
                    </div>
                  </div>
                ) : (
                  /* 双栏左右对比视图 */
                  <table className="diff-table">
                    <thead>
                      <tr>
                        <th
                          colSpan={2}
                          style={{
                            width: "50%",
                            padding: "4px 10px",
                            textAlign: "left",
                            fontSize: 11.5,
                            color: "var(--success)",
                            background: "rgba(34, 197, 94, 0.15)",
                            borderRight: "1px solid var(--border-strong)",
                            borderBottom: "1px solid var(--border-subtle)",
                          }}
                        >
                          {`${tr("我方当前更改", "Current (Ours)")} — ${b.oursLabel}`}
                        </th>
                        <th
                          colSpan={2}
                          style={{
                            width: "50%",
                            padding: "4px 10px",
                            textAlign: "left",
                            fontSize: 11.5,
                            color: "var(--accent)",
                            background: "rgba(59, 130, 246, 0.16)",
                            borderBottom: "1px solid var(--border-subtle)",
                          }}
                        >
                          {`${tr("对方传入更改", "Incoming (Theirs)")} — ${b.theirsLabel}`}
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {Array.from({ length: maxSplitLen }).map((_, rIdx) => {
                        const hasL = rIdx < b.oursLines.length;
                        const hasR = rIdx < b.theirsLines.length;
                        return (
                          <tr key={rIdx}>
                            <td
                              className="diff-line-num"
                              style={{
                                width: 42,
                                background: hasL
                                  ? "rgba(34, 197, 94, 0.1)"
                                  : "rgba(128,128,128,0.05)",
                              }}
                            >
                              {hasL ? rIdx + 1 : ""}
                            </td>
                            <td
                              className="diff-line-code"
                              style={{
                                width: "50%",
                                borderRight: "1px solid var(--border-strong)",
                                background: hasL
                                  ? "rgba(34, 197, 94, 0.1)"
                                  : "rgba(128,128,128,0.05)",
                              }}
                            >
                              {hasL ? b.oursLines[rIdx] || " " : ""}
                            </td>
                            <td
                              className="diff-line-num"
                              style={{
                                width: 42,
                                background: hasR
                                  ? "rgba(59, 130, 246, 0.11)"
                                  : "rgba(128,128,128,0.05)",
                              }}
                            >
                              {hasR ? rIdx + 1 : ""}
                            </td>
                            <td
                              className="diff-line-code"
                              style={{
                                width: "50%",
                                background: hasR
                                  ? "rgba(59, 130, 246, 0.11)"
                                  : "rgba(128,128,128,0.05)",
                              }}
                            >
                              {hasR ? b.theirsLines[rIdx] || " " : ""}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
