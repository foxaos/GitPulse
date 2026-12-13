import React, { useEffect, useMemo, useState } from "react";
import {
  Folder,
  FileCode,
  ChevronRight,
  ChevronDown,
  Search,
  History,
  UserCheck,
  Code2,
  Copy,
  PanelLeftClose,
  PanelLeftOpen,
} from "lucide-react";
import type { BlameLine, RepoTreeEntry } from "../types/git";
import { gitApi, extractErrorMessage } from "../services/api";
import { buildPathTree, formatBytes, type TreeFolderNode } from "../utils/tree";
import { useI18n } from "../i18n";

interface FilesBlameViewProps {
  repoPath: string;
  currentRef: string;
  initialFilePath?: string | null;
  onJumpToCommit: (hash: string) => void;
  onShowFileHistoryInGraph: (filePath: string) => void;
  onToast: (type: "success" | "error" | "info", msg: string) => void;
}

export const FilesBlameView: React.FC<FilesBlameViewProps> = ({
  repoPath,
  currentRef,
  initialFilePath,
  onJumpToCommit,
  onShowFileHistoryInGraph,
  onToast,
}) => {
  const { tr } = useI18n();
  const [files, setFiles] = useState<RepoTreeEntry[]>([]);
  const [loadingTree, setLoadingTree] = useState(false);
  const [filterText, setFilterText] = useState("");
  const [collapsedDirs, setCollapsedDirs] = useState<Record<string, boolean>>({});
  const [selectedFile, setSelectedFile] = useState<RepoTreeEntry | null>(null);
  const [mode, setMode] = useState<"content" | "blame">("blame");
  const [content, setContent] = useState("");
  const [blameLines, setBlameLines] = useState<BlameLine[]>([]);
  const [loadingFile, setLoadingFile] = useState(false);
  const [showTree, setShowTree] = useState(true);

  useEffect(() => {
    if (!repoPath) return;
    setLoadingTree(true);
    gitApi
      .listRepoFiles(repoPath, "HEAD")
      .then((res) => {
        const list = res || [];
        setFiles(list);
        if (initialFilePath) {
          const hit = list.find((f) => f.path === initialFilePath) || null;
          setSelectedFile(hit);
          if (hit) setMode("blame");
        } else {
          setSelectedFile(null);
        }
      })
      .catch((err) => onToast("error", extractErrorMessage(err)))
      .finally(() => setLoadingTree(false));
  }, [repoPath, currentRef]);

  useEffect(() => {
    if (!initialFilePath || files.length === 0) return;
    const hit = files.find((f) => f.path === initialFilePath);
    if (hit) {
      setSelectedFile(hit);
      setMode("blame");
    }
  }, [initialFilePath, files]);

  useEffect(() => {
    if (!repoPath || !selectedFile) return;
    setLoadingFile(true);
    if (mode === "content") {
      gitApi
        .getFileContent(repoPath, "HEAD", selectedFile.path)
        .then((txt) => setContent(txt))
        .catch((err) => onToast("error", extractErrorMessage(err)))
        .finally(() => setLoadingFile(false));
    } else {
      gitApi
        .getFileBlame(repoPath, "HEAD", selectedFile.path)
        .then((lines) => setBlameLines(lines || []))
        .catch((err) => onToast("error", extractErrorMessage(err)))
        .finally(() => setLoadingFile(false));
    }
  }, [repoPath, selectedFile, mode]);

  const filteredFiles = useMemo(() => {
    const q = filterText.trim().toLowerCase();
    if (!q) return files;
    return files.filter((f) => f.path.toLowerCase().includes(q));
  }, [files, filterText]);

  const treeNodes = useMemo(
    () => buildPathTree(filteredFiles, (f) => f.path),
    [filteredFiles]
  );

  const renderTree = (
    nodes: TreeFolderNode<RepoTreeEntry>[],
    depth = 0
  ): React.ReactNode =>
    nodes.map((node) => {
      if (node.isDir) {
        const isCollapsed =
          collapsedDirs[node.key] ?? (depth >= 2 && !filterText.trim());
        return (
          <div key={node.key}>
            <div
              className="tree-row"
              style={{ paddingLeft: 8 + depth * 12 }}
              onClick={() =>
                setCollapsedDirs((prev) => ({
                  ...prev,
                  [node.key]: !isCollapsed,
                }))
              }
            >
              <div style={{ display: "flex", alignItems: "center", gap: 5, minWidth: 0 }}>
                {isCollapsed ? <ChevronRight size={12} /> : <ChevronDown size={12} />}
                <Folder size={13} color="var(--accent)" style={{ flexShrink: 0 }} />
                <span className="truncate">{node.name}</span>
              </div>
              <span className="badge badge-neutral">{node.leafItems.length}</span>
            </div>
            {!isCollapsed && renderTree(node.children, depth + 1)}
          </div>
        );
      }

      const item = node.item!;
      const active = selectedFile?.path === item.path;
      return (
        <div
          key={node.key}
          className={`tree-row ${active ? "selected" : ""}`}
          style={{ paddingLeft: 10 + depth * 12 }}
          onClick={() => setSelectedFile(item)}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 6, minWidth: 0 }}>
            <FileCode size={12} color="var(--text-muted)" style={{ flexShrink: 0 }} />
            <span className="truncate" title={item.path}>
              {node.name}
            </span>
          </div>
          <span style={{ fontSize: 11, color: "var(--text-muted)", flexShrink: 0 }}>
            {formatBytes(item.size)}
          </span>
        </div>
      );
    });

  return (
    <div style={{ flex: 1, display: "flex", minHeight: 0, minWidth: 0, overflow: "hidden" }}>
      {/* 左侧可折叠完整仓库目录树 */}
      {showTree && (
        <div
          style={{
            width: "clamp(195px, 24vw, 295px)",
            flexShrink: 0,
            borderRight: "1px solid var(--border-subtle)",
            background: "var(--bg-panel)",
            display: "flex",
            flexDirection: "column",
            minHeight: 0,
            minWidth: 0,
          }}
        >
          <div
            style={{
              padding: "6px 8px",
              borderBottom: "1px solid var(--border-subtle)",
              display: "flex",
              alignItems: "center",
              gap: 6,
            }}
          >
            <div style={{ position: "relative", display: "flex", alignItems: "center", flex: 1, minWidth: 0 }}>
              <Search
                size={13}
                style={{ position: "absolute", left: 8, color: "var(--text-muted)", pointerEvents: "none" }}
              />
              <input
                type="text"
                value={filterText}
                onChange={(e) => setFilterText(e.target.value)}
                placeholder={tr(`搜索文件 (${files.length})...`, `Search files (${files.length})...`)}
                style={{ width: "100%", paddingLeft: 26, paddingTop: 4, paddingBottom: 4 }}
              />
            </div>
            <button
              type="button"
              className="btn-ghost btn-xs"
              style={{ padding: "3px 5px", flexShrink: 0 }}
              onClick={() => setShowTree(false)}
              title={tr("收起文件树侧栏以加宽源码视图", "Collapse file tree")}
            >
              <PanelLeftClose size={13} />
            </button>
          </div>

          <div style={{ flex: 1, overflowY: "auto", padding: 6 }}>
            {loadingTree ? (
              <div style={{ padding: 20, textAlign: "center", color: "var(--text-muted)" }}>
                {tr("正在读取 Git 文件树...", "Loading Git file tree...")}
              </div>
            ) : files.length === 0 ? (
              <div style={{ padding: 20, textAlign: "center", color: "var(--text-muted)" }}>
                {tr("当前仓库尚无已提交的文件树", "No committed files in this repository yet")}
              </div>
            ) : (
              renderTree(treeNodes)
            )}
          </div>
        </div>
      )}

      {/* 右侧：源码阅读 / Git Blame 逐行作者追溯 / 单文件演进历史 */}
      <div
        style={{
          flex: 1,
          display: "flex",
          flexDirection: "column",
          minWidth: 0,
          minHeight: 0,
          overflow: "hidden",
        }}
      >
        {!selectedFile ? (
          <div
            style={{
              flex: 1,
              display: "flex",
              flexDirection: "column",
              alignItems: "center",
              justifyContent: "center",
              gap: 10,
              padding: 20,
              textAlign: "center",
              color: "var(--text-muted)",
            }}
          >
            {!showTree && (
              <button type="button" className="btn btn-xs" onClick={() => setShowTree(true)}>
                <PanelLeftOpen size={13} /> {tr("展开仓库文件树", "Show File Tree")}
              </button>
            )}
            <UserCheck size={34} strokeWidth={1.4} />
            <div>
              {tr(
                "点击左侧任意文件即可查看代码逐行作者溯源 (Git Blame) 或完整演进历史",
                "Select any file on the left to inspect line-by-line Git Blame or file history"
              )}
            </div>
          </div>
        ) : (
          <>
            <div
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                padding: "6px 10px",
                background: "var(--bg-panel)",
                borderBottom: "1px solid var(--border-subtle)",
                gap: 6,
                flexWrap: "wrap",
                minWidth: 0,
              }}
            >
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 7,
                  flex: "1 1 150px",
                  minWidth: 0,
                }}
              >
                {!showTree && (
                  <button
                    type="button"
                    className="btn btn-xs"
                    onClick={() => setShowTree(true)}
                    title={tr("展开文件树侧栏", "Expand file tree")}
                  >
                    <PanelLeftOpen size={12} />
                  </button>
                )}
                <span className="mono truncate" style={{ fontWeight: 600 }} title={selectedFile.path}>
                  {selectedFile.path}
                </span>
                <span className="badge badge-neutral" style={{ flexShrink: 0 }}>
                  {formatBytes(selectedFile.size)}
                </span>
              </div>

              <div style={{ display: "flex", alignItems: "center", gap: 5, flexWrap: "wrap" }}>
                <button
                  className="btn btn-xs"
                  style={{
                    color: mode === "blame" ? "var(--accent)" : "var(--text-secondary)",
                  }}
                  onClick={() => setMode("blame")}
                >
                  <UserCheck size={12} /> {tr("逐行溯源 (Blame)", "Git Blame")}
                </button>
                <button
                  className="btn btn-xs"
                  style={{
                    color: mode === "content" ? "var(--accent)" : "var(--text-secondary)",
                  }}
                  onClick={() => setMode("content")}
                >
                  <Code2 size={12} /> {tr("纯净源码", "Source")}
                </button>
                <button
                  className="btn btn-xs"
                  onClick={() => onShowFileHistoryInGraph(selectedFile.path)}
                  title={tr("在提交拓扑树中追踪该文件的所有历史提交 (git log --follow)", "Track file history")}
                >
                  <History size={12} /> {tr("提交历史", "History")}
                </button>
                <button
                  className="btn-ghost btn-xs"
                  onClick={() => {
                    gitApi.copyToClipboard(selectedFile.path);
                    onToast("info", "已复制文件相对路径");
                  }}
                  title={tr("复制相对路径", "Copy file path")}
                >
                  <Copy size={12} />
                </button>
              </div>
            </div>

            <div style={{ flex: 1, overflow: "auto", minWidth: 0, minHeight: 0 }} className="mono">
              {loadingFile ? (
                <div style={{ padding: 28, textAlign: "center", color: "var(--text-muted)" }}>
                  {tr("正在解析文件数据...", "Loading file data...")}
                </div>
              ) : mode === "content" ? (
                <table className="diff-table">
                  <tbody>
                    {content.split("\n").map((line, idx) => (
                      <tr key={idx}>
                        <td className="diff-line-num">{idx + 1}</td>
                        <td className="diff-line-code">{line || " "}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : (
                <table className="diff-table">
                  <tbody>
                    {blameLines.map((b, idx) => {
                      const prevSame =
                        idx > 0 && blameLines[idx - 1].hash === b.hash;
                      return (
                        <tr
                          key={b.lineNo}
                          style={{
                            borderTop: !prevSame
                              ? "1px solid var(--border-subtle)"
                              : undefined,
                          }}
                        >
                          <td
                            className="blame-meta-cell"
                            title={`${b.shortHash} · ${b.author} (${b.date})\n${b.summary}`}
                          >
                            {!prevSame ? (
                              <div style={{ display: "flex", alignItems: "center", gap: 5, minWidth: 0 }}>
                                <button
                                  className="btn-ghost btn-xs mono"
                                  style={{
                                    padding: "0 3px",
                                    color: "var(--accent)",
                                    flexShrink: 0,
                                  }}
                                  onClick={() => onJumpToCommit(b.hash)}
                                  title={tr("点击跳转到该次提交详情", "Jump to commit")}
                                >
                                  {b.shortHash}
                                </button>
                                <span
                                  className="truncate"
                                  style={{ flex: 1, minWidth: 0, fontWeight: 500 }}
                                >
                                  {b.author}
                                </span>
                                <span
                                  className="hide-on-compact"
                                  style={{
                                    color: "var(--text-muted)",
                                    fontSize: 10.5,
                                    flexShrink: 0,
                                  }}
                                >
                                  {b.date.slice(0, 10)}
                                </span>
                              </div>
                            ) : (
                              <span style={{ color: "var(--text-muted)", paddingLeft: 6 }}>
                                ⋮
                              </span>
                            )}
                          </td>
                          <td className="diff-line-num">{b.lineNo}</td>
                          <td className="diff-line-code">{b.content || " "}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
};
