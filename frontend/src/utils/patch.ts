import type { DiffHunk, DiffLine, FileDiffResult } from "../types/git";

export interface ChangeLineBlock {
  id: number;
  startIdx: number;
  endIdx: number;
  lineIndices: number[];
  addCount: number;
  delCount: number;
}

/**
 * 识别单个 Hunk 内的连续变更行块（例如一组相邻的 - 删除行与 + 新增行，中间允许穿插 \ No newline 元信息行）
 */
export function detectChangeBlocks(lines: DiffLine[]): Map<number, ChangeLineBlock> {
  const byLineIdx = new Map<number, ChangeLineBlock>();
  let blockSeq = 0;
  let i = 0;

  while (i < lines.length) {
    const cur = lines[i];
    if (cur.type !== "add" && cur.type !== "del") {
      i++;
      continue;
    }

    const lineIndices: number[] = [];
    let addCount = 0;
    let delCount = 0;
    const startIdx = i;
    let endIdx = i;

    while (i < lines.length) {
      const t = lines[i].type;
      if (t === "add") {
        lineIndices.push(i);
        addCount++;
        endIdx = i;
        i++;
      } else if (t === "del") {
        lineIndices.push(i);
        delCount++;
        endIdx = i;
        i++;
      } else if (t === "meta") {
        // 允许跨过 "\ No newline at end of file" 连接紧随其后的新增/删除行
        i++;
      } else {
        break;
      }
    }

    const block: ChangeLineBlock = {
      id: blockSeq++,
      startIdx,
      endIdx,
      lineIndices,
      addCount,
      delCount,
    };
    for (const idx of lineIndices) {
      byLineIdx.set(idx, block);
    }
  }

  return byLineIdx;
}

/**
 * 根据用户在单个 Hunk 内选中的行索引集合（单行、连续行块或任意多行），动态合成合法的 Unified Diff 补丁：
 * - stage:   正向应用到暂存区 (git apply --cached)
 * - unstage: 反向从暂存区撤回 (git apply --cached --reverse)
 * - discard: 反向从工作区丢弃 (git apply --reverse)
 */
export function buildPartialHunkPatch(
  diff: FileDiffResult,
  hunk: DiffHunk,
  selectedLineIndices: Set<number>,
  action: "stage" | "unstage" | "discard"
): string {
  const validSelected = new Set<number>();
  selectedLineIndices.forEach((idx) => {
    const l = hunk.lines[idx];
    if (l && (l.type === "add" || l.type === "del")) {
      validSelected.add(idx);
    }
  });

  if (validSelected.size === 0) {
    return "";
  }

  const bodyLines: string[] = [];
  let oldCount = 0;
  let newCount = 0;
  let lastEmittedIncluded = false;

  for (let idx = 0; idx < hunk.lines.length; idx++) {
    const line = hunk.lines[idx];
    const isSelected = validSelected.has(idx);

    if (line.type === "context") {
      bodyLines.push(" " + line.content);
      oldCount++;
      newCount++;
      lastEmittedIncluded = true;
    } else if (line.type === "del") {
      if (isSelected) {
        bodyLines.push("-" + line.content);
        oldCount++;
        lastEmittedIncluded = true;
      } else if (action === "stage") {
        // 未选中暂存的删除行：在当前暂存区中仍然存在，转为上下文行
        bodyLines.push(" " + line.content);
        oldCount++;
        newCount++;
        lastEmittedIncluded = true;
      } else {
        // unstage 或 discard（均采用 --reverse）：未选中的删除行在目标侧不存在，直接省略
        lastEmittedIncluded = false;
      }
    } else if (line.type === "add") {
      if (isSelected) {
        bodyLines.push("+" + line.content);
        newCount++;
        lastEmittedIncluded = true;
      } else if (action === "stage") {
        // 未选中暂存的新增行：在当前暂存区中尚不存在，直接省略
        lastEmittedIncluded = false;
      } else {
        // unstage 或 discard（均采用 --reverse）：未选中的新增行在目标侧已存在，转为上下文保留
        bodyLines.push(" " + line.content);
        oldCount++;
        newCount++;
        lastEmittedIncluded = true;
      }
    } else if (line.type === "meta") {
      if (lastEmittedIncluded) {
        bodyLines.push(line.content);
      }
    }
  }

  if (oldCount === 0 && newCount === 0) {
    return "";
  }

  const aPath = diff.oldPath || diff.filePath;
  const bPath = diff.filePath;

  if (oldCount === 0 && newCount > 0) {
    const header = [
      `diff --git a/${bPath} b/${bPath}`,
      "new file mode 100644",
      "--- /dev/null",
      `+++ b/${bPath}`,
      `@@ -0,0 +1,${newCount} @@`,
    ];
    return [...header, ...bodyLines].join("\n") + "\n";
  }

  if (newCount === 0 && oldCount > 0) {
    const header = [
      `diff --git a/${aPath} b/${aPath}`,
      "deleted file mode 100644",
      `--- a/${aPath}`,
      "+++ /dev/null",
      `@@ -1,${oldCount} +0,0 @@`,
    ];
    return [...header, ...bodyLines].join("\n") + "\n";
  }

  const oStart = Math.max(1, hunk.oldStart);
  const nStart = Math.max(1, hunk.newStart);
  const header = [
    `diff --git a/${aPath} b/${bPath}`,
    `--- a/${aPath}`,
    `+++ b/${bPath}`,
    `@@ -${oStart},${oldCount} +${nStart},${newCount} @@`,
  ];
  return [...header, ...bodyLines].join("\n") + "\n";
}
