export interface TreeFolderNode<T> {
  key: string;
  name: string;
  fullPath: string;
  isDir: boolean;
  children: TreeFolderNode<T>[];
  item?: T;
  leafPaths: string[];
  leafItems: T[];
}

/**
 * 将扁平的斜杠路径列表转换为层级折叠目录树。
 * 修复：当条目本身是未跟踪目录、嵌套 Git 仓库或子模块目录（路径以 / 结尾或 getIsDir(item) 为 true）时，
 * 始终识别并渲染为文件夹节点 (isDir: true)，绝不误显示为普通文件。
 */
export function buildPathTree<T>(
  items: T[],
  getPath: (item: T) => string,
  getIsDir?: (item: T) => boolean
): TreeFolderNode<T>[] {
  const root: TreeFolderNode<T> = {
    key: "__root__",
    name: "",
    fullPath: "",
    isDir: true,
    children: [],
    leafPaths: [],
    leafItems: [],
  };

  for (const item of items) {
    const origPath = getPath(item).replace(/\\/g, "/");
    const explicitDir = Boolean(getIsDir?.(item)) || origPath.endsWith("/");
    const cleanPath = origPath.replace(/\/+$/, "");
    const parts = cleanPath.split("/").filter(Boolean);
    if (parts.length === 0) continue;

    let cursor = root;
    let accPath = "";

    for (let i = 0; i < parts.length; i++) {
      const part = parts[i];
      accPath = accPath ? `${accPath}/${part}` : part;
      const isLast = i === parts.length - 1;

      if (isLast && !explicitDir) {
        cursor.children.push({
          key: `file:${accPath}`,
          name: part,
          fullPath: cleanPath,
          isDir: false,
          children: [],
          item,
          leafPaths: [cleanPath],
          leafItems: [item],
        });
      } else {
        let nextDir = cursor.children.find((c) => c.isDir && c.name === part);
        if (!nextDir) {
          nextDir = {
            key: `dir:${accPath}`,
            name: part,
            fullPath: accPath,
            isDir: true,
            children: [],
            leafPaths: [],
            leafItems: [],
          };
          cursor.children.push(nextDir);
        }
        if (isLast && explicitDir) {
          nextDir.item = item;
        }
        if (!nextDir.leafPaths.includes(cleanPath)) {
          nextDir.leafPaths.push(cleanPath);
        }
        nextDir.leafItems.push(item);
        cursor = nextDir;
      }
    }
  }

  const sortRec = (nodes: TreeFolderNode<T>[]) => {
    nodes.sort((a, b) => {
      if (a.isDir !== b.isDir) return a.isDir ? -1 : 1;
      return a.name.localeCompare(b.name, "zh-CN");
    });
    for (const n of nodes) {
      if (n.isDir) sortRec(n.children);
    }
  };

  sortRec(root.children);
  return root.children;
}

export function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return "0 B";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export const GRAPH_COLORS = [
  "#38bdf8", // Sky Blue
  "#34d399", // Emerald
  "#a78bfa", // Violet
  "#fbbf24", // Amber
  "#f472b6", // Pink
  "#fb7185", // Rose
  "#2dd4bf", // Teal
  "#818cf8", // Indigo
];
