import React, { useEffect, useMemo, useState } from "react";
import {
  Copy,
  Download,
  FileText,
  Search,
  Sparkles,
  Tag,
  X,
  RotateCcw,
} from "lucide-react";
import type { CommitNode, TagInfo } from "../types/git";
import { extractErrorMessage, gitApi } from "../services/api";
import { useI18n } from "../i18n";

export type ReleaseExportFormat = "markdown" | "plain" | "numbered";

interface ReleaseNotesModalProps {
  open: boolean;
  repoPath: string;
  repoName: string;
  commits: CommitNode[];
  tags: TagInfo[];
  initialSelectedHashes: string[];
  onClose: () => void;
  onApplyGraphSelection?: (hashes: string[]) => void;
  onToast: (type: "success" | "error" | "info", msg: string) => void;
}

type CategoryKey = "feat" | "fix" | "perf" | "other";

function classifyCommit(subject: string): CategoryKey {
  const s = subject.trim();
  const lower = s.toLowerCase();

  if (
    /^(fix|bugfix|hotfix)(\(.+\))?[:：]/.test(lower) ||
    /(修复|解决|修正|处理|避免|兜底|防止|bug|crash|deadlock|死锁|失败|异常|报错)/.test(
      lower
    )
  ) {
    return "fix";
  }

  if (
    /^(feat|feature|add)(\(.+\))?[:：]/.test(lower) ||
    /(新增|增加|添加|支持|实现|引入|上线|开发|创建|导出|新建)/.test(lower)
  ) {
    return "feat";
  }

  if (
    /^(perf|refactor|style|chore|docs|build|ci)(\(.+\))?[:：]/.test(lower) ||
    /(优化|改进|完善|提升|增强|重构|调整|升级|美化|清理|适配|兼容)/.test(lower)
  ) {
    return "perf";
  }

  return "other";
}

function collectRangeHashes(
  commits: CommitNode[],
  fromExclusiveHash: string,
  toInclusiveHash: string
): string[] {
  if (commits.length === 0) return [];
  const startIdx = toInclusiveHash
    ? commits.findIndex((c) => c.hash === toInclusiveHash)
    : 0;
  if (startIdx < 0) return [];

  const byHash = new Map<string, CommitNode>();
  for (const c of commits) byHash.set(c.hash, c);

  // 计算从基线提交可达的所有祖先集合（用于精确排除 fromExclusiveHash 及其历史）
  const excludedAncestors = new Set<string>();
  if (fromExclusiveHash) {
    const queue: string[] = [fromExclusiveHash];
    while (queue.length > 0) {
      const cur = queue.shift()!;
      if (excludedAncestors.has(cur)) continue;
      excludedAncestors.add(cur);
      const node = byHash.get(cur);
      if (node) {
        for (const p of node.parents || []) {
          if (!excludedAncestors.has(p)) queue.push(p);
        }
      }
    }
  }

  // 从结束版本向下遍历可达父节点，保持拓扑展示顺序
  const reachableFromTo = new Set<string>();
  const startHash = commits[startIdx].hash;
  const walkQueue: string[] = [startHash];
  while (walkQueue.length > 0) {
    const cur = walkQueue.shift()!;
    if (reachableFromTo.has(cur) || excludedAncestors.has(cur)) continue;
    reachableFromTo.add(cur);
    const node = byHash.get(cur);
    if (node) {
      for (const p of node.parents || []) {
        if (!reachableFromTo.has(p) && !excludedAncestors.has(p)) {
          walkQueue.push(p);
        }
      }
    }
  }

  return commits.filter((c) => reachableFromTo.has(c.hash)).map((c) => c.hash);
}

export const ReleaseNotesModal: React.FC<ReleaseNotesModalProps> = ({
  open,
  repoPath,
  repoName,
  commits,
  tags,
  initialSelectedHashes,
  onClose,
  onApplyGraphSelection,
  onToast,
}) => {
  const { tr } = useI18n();

  const [selectedSet, setSelectedSet] = useState<Set<string>>(new Set());
  const [modalSearch, setModalSearch] = useState("");
  const [excludeMerges, setExcludeMerges] = useState(true);

  const [rangeFromHash, setRangeFromHash] = useState("");
  const [rangeToHash, setRangeToHash] = useState("");

  const [title, setTitle] = useState("");
  const [format, setFormat] = useState<ReleaseExportFormat>("markdown");
  const [groupByType, setGroupByType] = useState(true);
  const [includeBody, setIncludeBody] = useState(true);
  const [includeHash, setIncludeHash] = useState(false);
  const [includeAuthorDate, setIncludeAuthorDate] = useState(false);

  const [customEdited, setCustomEdited] = useState(false);
  const [previewText, setPreviewText] = useState("");
  const [exporting, setExporting] = useState(false);

  // 收集当前图谱中带 Tag 的提交选项（用于版本区间快捷筛选）
  const tagNodes = useMemo(() => {
    const res: Array<{ tagName: string; hash: string; subject: string }> = [];
    const seenTag = new Set<string>();
    for (const c of commits) {
      for (const r of c.refs || []) {
        if (r.type === "tag" && !seenTag.has(r.shortName)) {
          seenTag.add(r.shortName);
          res.push({ tagName: r.shortName, hash: c.hash, subject: c.subject });
        }
      }
    }
    // 补充 ListTags 中存在且能匹配到提交的标签
    for (const t of tags) {
      if (seenTag.has(t.name)) continue;
      const matched = commits.find(
        (c) =>
          c.shortHash === t.targetHash ||
          c.hash.startsWith(t.targetHash) ||
          c.shortHash === t.hash
      );
      if (matched) {
        seenTag.add(t.name);
        res.push({ tagName: t.name, hash: matched.hash, subject: matched.subject });
      }
    }
    return res;
  }, [commits, tags]);

  // 每次打开弹窗时初始化默认勾选与标题
  useEffect(() => {
    if (!open) return;

    const latestTagName = tagNodes[0]?.tagName || tags[0]?.name || "";
    setTitle(
      latestTagName
        ? `${latestTagName} 升级优化清单`
        : `${repoName || "项目"} 版本升级优化清单`
    );
    setModalSearch("");
    setCustomEdited(false);

    if (initialSelectedHashes.length > 0) {
      setSelectedSet(new Set(initialSelectedHashes));
      setRangeFromHash("");
      setRangeToHash("");
      return;
    }

    // 若用户未预先勾选：若存在 >=2 个标签，默认选中「上一版本标签之后到最新提交」的记录；否则默认选中非 Merge 提交（上限 30 条）
    if (tagNodes.length >= 2) {
      const fromH = tagNodes[1].hash;
      const toH = commits[0]?.hash || "";
      setRangeFromHash(fromH);
      setRangeToHash(toH);
      const inRange = collectRangeHashes(commits, fromH, toH);
      const filtered = inRange.filter((h) => {
        const node = commits.find((c) => c.hash === h);
        return node ? !node.isMerge : true;
      });
      setSelectedSet(new Set(filtered.length > 0 ? filtered : inRange));
    } else {
      setRangeFromHash("");
      setRangeToHash(commits[0]?.hash || "");
      const defaults = commits
        .filter((c) => !c.isMerge)
        .slice(0, 30)
        .map((c) => c.hash);
      setSelectedSet(
        new Set(defaults.length > 0 ? defaults : commits.slice(0, 30).map((c) => c.hash))
      );
    }
  }, [open]);

  const filteredCommits = useMemo(() => {
    const q = modalSearch.trim().toLowerCase();
    return commits.filter((c) => {
      if (excludeMerges && c.isMerge) return false;
      if (!q) return true;
      const tagMatch = (c.refs || []).some((r) =>
        r.shortName.toLowerCase().includes(q)
      );
      return (
        c.subject.toLowerCase().includes(q) ||
        c.body.toLowerCase().includes(q) ||
        c.authorName.toLowerCase().includes(q) ||
        c.shortHash.toLowerCase().includes(q) ||
        tagMatch
      );
    });
  }, [commits, modalSearch, excludeMerges]);

  const selectedCommits = useMemo(
    () => commits.filter((c) => selectedSet.has(c.hash)),
    [commits, selectedSet]
  );

  // 自动生成结构化升级优化清单文本
  const generatedText = useMemo(() => {
    const headerTitle = title.trim() || tr("版本升级优化清单", "Release Upgrade Checklist");
    if (selectedCommits.length === 0) {
      return format === "markdown"
        ? `## ${headerTitle}\n\n（请在左侧勾选至少一条提交备注）`
        : `${headerTitle}\n\n（请在左侧勾选至少一条提交备注）`;
    }

    const formatLine = (c: CommitNode, indexNum?: number): string => {
      const prefix =
        format === "numbered"
          ? `${indexNum ?? 1}. `
          : format === "markdown"
          ? "- "
          : "• ";

      const metaParts: string[] = [];
      if (includeHash) {
        metaParts.push(format === "markdown" ? `\`${c.shortHash}\`` : `[${c.shortHash}]`);
      }
      if (includeAuthorDate) {
        const dateShort = (c.authorDate || "").slice(0, 10);
        metaParts.push(`${c.authorName}${dateShort ? " · " + dateShort : ""}`);
      }
      const metaSuffix = metaParts.length > 0 ? ` (${metaParts.join(", ")})` : "";
      let line = `${prefix}${c.subject.trim()}${metaSuffix}`;

      if (includeBody && c.body.trim()) {
        const bodyLines = c.body
          .trim()
          .split(/\r?\n/)
          .map((l) => l.trim())
          .filter(Boolean);
        if (bodyLines.length > 0) {
          const indent = format === "numbered" ? "   " : "  ";
          line += "\n" + bodyLines.map((l) => `${indent}${l}`).join("\n");
        }
      }
      return line;
    };

    const out: string[] = [];
    if (format === "markdown") {
      out.push(`## ${headerTitle}`);
      out.push("");
    } else {
      out.push(headerTitle);
      out.push("=".repeat(Math.min(Math.max(headerTitle.length * 2, 16), 44)));
      out.push("");
    }

    if (groupByType) {
      const buckets: Record<CategoryKey, CommitNode[]> = {
        feat: [],
        fix: [],
        perf: [],
        other: [],
      };
      for (const c of selectedCommits) {
        buckets[classifyCommit(c.subject)].push(c);
      }

      const sections: Array<{ key: CategoryKey; mdTitle: string; txtTitle: string }> = [
        {
          key: "feat",
          mdTitle: "### ✨ 新增功能",
          txtTitle: "【新增功能】",
        },
        {
          key: "fix",
          mdTitle: "### 🐛 问题修复",
          txtTitle: "【问题修复】",
        },
        {
          key: "perf",
          mdTitle: "### ⚡ 优化改进",
          txtTitle: "【优化改进】",
        },
        {
          key: "other",
          mdTitle: "### 📝 其他变更",
          txtTitle: "【其他变更】",
        },
      ];

      let counter = 1;
      for (const sec of sections) {
        const items = buckets[sec.key];
        if (items.length === 0) continue;
        out.push(format === "markdown" ? sec.mdTitle : sec.txtTitle);
        for (const item of items) {
          out.push(formatLine(item, counter++));
        }
        out.push("");
      }
    } else {
      selectedCommits.forEach((c, idx) => {
        out.push(formatLine(c, idx + 1));
      });
      out.push("");
    }

    return out.join("\n").trimEnd() + "\n";
  }, [
    selectedCommits,
    title,
    format,
    groupByType,
    includeBody,
    includeHash,
    includeAuthorDate,
    tr,
  ]);

  useEffect(() => {
    if (!customEdited) {
      setPreviewText(generatedText);
    }
  }, [generatedText, customEdited]);

  if (!open) return null;

  const toggleOne = (hash: string) => {
    setSelectedSet((prev) => {
      const next = new Set(prev);
      if (next.has(hash)) next.delete(hash);
      else next.add(hash);
      return next;
    });
  };

  const handleApplyRange = () => {
    const inRange = collectRangeHashes(commits, rangeFromHash, rangeToHash);
    const next = excludeMerges
      ? inRange.filter((h) => {
          const node = commits.find((c) => c.hash === h);
          return node ? !node.isMerge : true;
        })
      : inRange;
    setSelectedSet(new Set(next));
    onToast(
      "info",
      tr(`已按版本区间选中 ${next.length} 条提交备注`, `Selected ${next.length} commits in range`)
    );
  };

  const handleCopy = async () => {
    if (!previewText.trim()) return;
    try {
      await gitApi.copyToClipboard(previewText);
      if (onApplyGraphSelection) {
        onApplyGraphSelection(Array.from(selectedSet));
      }
      onToast(
        "success",
        tr(
          `已复制 ${selectedCommits.length} 条升级优化清单到剪贴板！`,
          `Copied ${selectedCommits.length} release notes to clipboard!`
        )
      );
    } catch (err) {
      onToast("error", extractErrorMessage(err));
    }
  };

  const handleExportFile = async () => {
    if (!previewText.trim()) return;
    setExporting(true);
    try {
      const ext = format === "markdown" ? "md" : "txt";
      const safeTitle = (title.trim() || `${repoName}-release-notes`)
        .replace(/[\\/:*?"<>|\s]+/g, "-")
        .replace(/^-+|-+$/g, "");
      const defaultName = `${safeTitle || "release-notes"}.${ext}`;
      const savedPath = await gitApi.exportReleaseNotesFile(
        repoPath,
        defaultName,
        previewText
      );
      if (savedPath) {
        if (onApplyGraphSelection) {
          onApplyGraphSelection(Array.from(selectedSet));
        }
        onToast(
          "success",
          tr(`已成功导出升级优化清单至: ${savedPath}`, `Exported release notes to: ${savedPath}`)
        );
        onClose();
      }
    } catch (err) {
      onToast("error", extractErrorMessage(err));
    } finally {
      setExporting(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose} style={{ zIndex: 1700 }}>
      <div
        className="modal-card"
        style={{
          width: 980,
          maxWidth: "95vw",
          height: "88vh",
          maxHeight: "94vh",
          display: "flex",
          flexDirection: "column",
        }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* 头部 */}
        <div className="modal-header">
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <FileText size={16} color="var(--accent)" />
            <span>
              {tr("导出版本升级优化清单 (Release Notes)", "Export Release Notes & Changelog")}
            </span>
            <span className="badge badge-accent">
              {tr(`已选 ${selectedCommits.length} 条`, `${selectedCommits.length} selected`)}
            </span>
          </div>
          <button className="btn-ghost" onClick={onClose}>
            <X size={16} />
          </button>
        </div>

        {/* 主体双栏 */}
        <div
          style={{
            flex: 1,
            display: "flex",
            minHeight: 0,
            overflow: "hidden",
          }}
        >
          {/* 左栏：区间筛选与勾选列表 */}
          <div
            style={{
              width: "48%",
              minWidth: 0,
              borderRight: "1px solid var(--border-subtle)",
              display: "flex",
              flexDirection: "column",
              minHeight: 0,
              background: "var(--bg-app)",
            }}
          >
            {/* 按标签/提交区间快捷勾选 */}
            <div
              style={{
                padding: "10px 12px",
                background: "var(--bg-panel)",
                borderBottom: "1px solid var(--border-subtle)",
                display: "flex",
                flexDirection: "column",
                gap: 8,
              }}
            >
              <div style={{ fontSize: 11.5, fontWeight: 600, color: "var(--text-secondary)" }}>
                {tr("按版本/标签区间快速选择（可选）", "Quick Select by Tag / Commit Range")}
              </div>
              <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                <select
                  value={rangeFromHash}
                  onChange={(e) => setRangeFromHash(e.target.value)}
                  style={{ flex: 1, minWidth: 120 }}
                  title={tr("起始基线（不包含此提交本身）", "Start baseline (exclusive)")}
                >
                  <option value="">{tr("起始: 不限 (含最早)", "From: Beginning")}</option>
                  {tagNodes.map((tn) => (
                    <option key={`from-${tn.hash}-${tn.tagName}`} value={tn.hash}>
                      {tr(`自 ${tn.tagName} 之后`, `After ${tn.tagName}`)} ({tn.hash.slice(0, 7)})
                    </option>
                  ))}
                </select>
                <span style={{ color: "var(--text-muted)", fontSize: 12 }}>→</span>
                <select
                  value={rangeToHash}
                  onChange={(e) => setRangeToHash(e.target.value)}
                  style={{ flex: 1, minWidth: 120 }}
                  title={tr("结束版本（包含此提交）", "End version (inclusive)")}
                >
                  <option value="">{tr("结束: 最新提交", "To: Latest Commit")}</option>
                  {tagNodes.map((tn) => (
                    <option key={`to-${tn.hash}-${tn.tagName}`} value={tn.hash}>
                      {tn.tagName} ({tn.hash.slice(0, 7)})
                    </option>
                  ))}
                </select>
                <button type="button" className="btn btn-xs" onClick={handleApplyRange}>
                  {tr("按区间勾选", "Select Range")}
                </button>
              </div>

              {/* 搜索 + 全选/清空 */}
              <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                <div style={{ position: "relative", flex: 1, display: "flex", alignItems: "center" }}>
                  <Search
                    size={12}
                    style={{ position: "absolute", left: 8, color: "var(--text-muted)" }}
                  />
                  <input
                    type="text"
                    value={modalSearch}
                    onChange={(e) => setModalSearch(e.target.value)}
                    placeholder={tr("搜索备注、标签或作者...", "Search message, tag, author...")}
                    style={{ width: "100%", paddingLeft: 25, paddingTop: 4, paddingBottom: 4 }}
                  />
                </div>
                <button
                  type="button"
                  className="btn btn-xs"
                  onClick={() => {
                    const next = new Set(selectedSet);
                    for (const c of filteredCommits) next.add(c.hash);
                    setSelectedSet(next);
                  }}
                >
                  {tr("全选", "All")}
                </button>
                <button
                  type="button"
                  className="btn btn-xs"
                  onClick={() => setSelectedSet(new Set())}
                >
                  {tr("清空", "Clear")}
                </button>
              </div>

              <label
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 6,
                  fontSize: 11.5,
                  color: "var(--text-secondary)",
                  cursor: "pointer",
                }}
              >
                <input
                  type="checkbox"
                  checked={excludeMerges}
                  onChange={(e) => {
                    const nextVal = e.target.checked;
                    setExcludeMerges(nextVal);
                    if (nextVal) {
                      setSelectedSet((prev) => {
                        const next = new Set(prev);
                        for (const c of commits) {
                          if (c.isMerge) next.delete(c.hash);
                        }
                        return next;
                      });
                    }
                  }}
                />
                {tr("自动过滤 Merge 合并节点", "Exclude merge commits")}
              </label>
            </div>

            {/* 可勾选提交列表 */}
            <div style={{ flex: 1, overflowY: "auto", padding: 6 }}>
              {filteredCommits.length === 0 ? (
                <div style={{ padding: 28, textAlign: "center", color: "var(--text-muted)" }}>
                  {tr("没有匹配的提交记录", "No matching commits")}
                </div>
              ) : (
                filteredCommits.map((c) => {
                  const checked = selectedSet.has(c.hash);
                  const commitTags = (c.refs || []).filter((r) => r.type === "tag");
                  return (
                    <div
                      key={c.hash}
                      onClick={() => toggleOne(c.hash)}
                      style={{
                        display: "flex",
                        alignItems: "flex-start",
                        gap: 8,
                        padding: "7px 9px",
                        marginBottom: 4,
                        borderRadius: 6,
                        cursor: "pointer",
                        background: checked ? "var(--bg-active)" : "var(--bg-panel)",
                        border: checked
                          ? "1px solid var(--accent)"
                          : "1px solid var(--border-subtle)",
                      }}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => {}}
                        style={{ marginTop: 3, cursor: "pointer" }}
                      />
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div
                          style={{
                            display: "flex",
                            alignItems: "center",
                            gap: 5,
                            flexWrap: "wrap",
                          }}
                        >
                          {commitTags.map((tg) => (
                            <span key={tg.shortName} className="badge badge-warning">
                              <Tag size={9} /> {tg.shortName}
                            </span>
                          ))}
                          <span
                            style={{
                              fontWeight: checked ? 600 : 400,
                              color: "var(--text-primary)",
                              wordBreak: "break-word",
                            }}
                          >
                            {c.subject}
                          </span>
                        </div>
                        {c.body && (
                          <div
                            className="truncate"
                            style={{
                              fontSize: 11,
                              color: "var(--text-secondary)",
                              marginTop: 2,
                            }}
                            title={c.body}
                          >
                            {c.body}
                          </div>
                        )}
                        <div
                          style={{
                            display: "flex",
                            alignItems: "center",
                            gap: 10,
                            marginTop: 3,
                            fontSize: 11,
                            color: "var(--text-muted)",
                          }}
                        >
                          <span className="mono" style={{ color: "var(--accent)" }}>
                            {c.shortHash}
                          </span>
                          <span>{c.authorName}</span>
                          <span>{c.relativeDate}</span>
                        </div>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>

          {/* 右栏：格式配置与实时预览 */}
          <div
            style={{
              width: "52%",
              minWidth: 0,
              display: "flex",
              flexDirection: "column",
              minHeight: 0,
              padding: 12,
              gap: 10,
              background: "var(--bg-panel)",
            }}
          >
            <div className="form-field">
              <label>{tr("发布清单标题 / 版本号", "Checklist Title / Version")}</label>
              <input
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder={tr("例如：v1.0.2 升级优化清单", "e.g. v1.0.2 Release Notes")}
              />
            </div>

            <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
              <span style={{ fontSize: 12, color: "var(--text-secondary)" }}>
                {tr("格式：", "Format:")}
              </span>
              {(
                [
                  { id: "markdown", label: "Markdown (.md)" },
                  { id: "plain", label: tr("纯文本 (.txt)", "Plain Text (.txt)") },
                  { id: "numbered", label: tr("序号清单 (1. 2. 3.)", "Numbered List") },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  className={`nav-pill ${format === opt.id ? "active" : ""}`}
                  style={{ padding: "3px 9px", fontSize: 11.5 }}
                  onClick={() => setFormat(opt.id)}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            <div
              style={{
                display: "flex",
                flexWrap: "wrap",
                gap: "6px 14px",
                fontSize: 12,
                color: "var(--text-secondary)",
              }}
            >
              <label style={{ display: "inline-flex", alignItems: "center", gap: 5, cursor: "pointer" }}>
                <input
                  type="checkbox"
                  checked={groupByType}
                  onChange={(e) => setGroupByType(e.target.checked)}
                />
                <Sparkles size={12} color="var(--warning)" />
                {tr("按类型分组 (新增 / 修复 / 优化)", "Group by type (Feat / Fix / Perf)")}
              </label>
              <label style={{ display: "inline-flex", alignItems: "center", gap: 5, cursor: "pointer" }}>
                <input
                  type="checkbox"
                  checked={includeBody}
                  onChange={(e) => setIncludeBody(e.target.checked)}
                />
                {tr("包含详细备注正文", "Include commit body")}
              </label>
              <label style={{ display: "inline-flex", alignItems: "center", gap: 5, cursor: "pointer" }}>
                <input
                  type="checkbox"
                  checked={includeHash}
                  onChange={(e) => setIncludeHash(e.target.checked)}
                />
                {tr("包含 Hash", "Include Hash")}
              </label>
              <label style={{ display: "inline-flex", alignItems: "center", gap: 5, cursor: "pointer" }}>
                <input
                  type="checkbox"
                  checked={includeAuthorDate}
                  onChange={(e) => setIncludeAuthorDate(e.target.checked)}
                />
                {tr("包含作者与日期", "Include author & date")}
              </label>
            </div>

            <div
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                fontSize: 11.5,
                color: "var(--text-secondary)",
              }}
            >
              <span>
                {tr("清单预览（支持直接手动微调编辑）", "Preview (editable before export)")}
              </span>
              {customEdited && (
                <button
                  type="button"
                  className="btn-ghost btn-xs"
                  onClick={() => {
                    setCustomEdited(false);
                    setPreviewText(generatedText);
                  }}
                >
                  <RotateCcw size={11} /> {tr("恢复自动生成", "Reset to generated")}
                </button>
              )}
            </div>

            <textarea
              className="mono"
              value={previewText}
              onChange={(e) => {
                setCustomEdited(true);
                setPreviewText(e.target.value);
              }}
              style={{
                flex: 1,
                resize: "none",
                lineHeight: 1.6,
                fontSize: 12,
                padding: 10,
              }}
            />
          </div>
        </div>

        {/* 底部操作栏 */}
        <div className="modal-footer" style={{ justifyContent: "space-between", flexWrap: "wrap" }}>
          <span style={{ fontSize: 11.5, color: "var(--text-muted)" }}>
            {tr(
              "提示：也可先在提交拓扑树中开启「批量勾选」或使用 Ctrl / Shift 点击快速多选提交。",
              "Tip: You can also multi-select commits directly in the Commit Graph using checkboxes or Ctrl/Shift+Click."
            )}
          </span>
          <div style={{ display: "flex", gap: 8 }}>
            <button type="button" className="btn" onClick={onClose}>
              {tr("关闭", "Close")}
            </button>
            <button
              type="button"
              className="btn"
              disabled={selectedCommits.length === 0 || exporting}
              onClick={handleCopy}
            >
              <Copy size={13} /> {tr("复制清单", "Copy List")}
            </button>
            <button
              type="button"
              className="btn-primary"
              disabled={selectedCommits.length === 0 || exporting}
              onClick={handleExportFile}
            >
              <Download size={13} />{" "}
              {exporting
                ? tr("导出中...", "Exporting...")
                : tr("导出为文件 (.md / .txt)", "Export File (.md / .txt)")}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
