import type { PlatformAccount } from "../types/git";

export interface PlatformOptionMeta {
  key: string;
  labelZh: string;
  labelEn: string;
  defaultHost: string;
  presetName: string;
  sampleUrl: string;
}

export const PLATFORM_CATALOG: PlatformOptionMeta[] = [
  {
    key: "GitHub",
    labelZh: "GitHub",
    labelEn: "GitHub",
    defaultHost: "github.com",
    presetName: "github",
    sampleUrl: "https://github.com/owner/repo.git",
  },
  {
    key: "Gitee",
    labelZh: "Gitee (码云)",
    labelEn: "Gitee",
    defaultHost: "gitee.com",
    presetName: "gitee",
    sampleUrl: "https://gitee.com/owner/repo.git",
  },
  {
    key: "GitLab",
    labelZh: "GitLab",
    labelEn: "GitLab",
    defaultHost: "gitlab.com",
    presetName: "gitlab",
    sampleUrl: "https://gitlab.com/owner/repo.git",
  },
  {
    key: "Gitea",
    labelZh: "Gitea",
    labelEn: "Gitea",
    defaultHost: "gitea.com",
    presetName: "gitea",
    sampleUrl: "https://gitea.com/owner/repo.git",
  },
  {
    key: "Codeup",
    labelZh: "Codeup (阿里云效)",
    labelEn: "Codeup (Aliyun)",
    defaultHost: "codeup.aliyun.com",
    presetName: "codeup",
    sampleUrl: "https://codeup.aliyun.com/org/repo.git",
  },
  {
    key: "GitCode",
    labelZh: "GitCode",
    labelEn: "GitCode",
    defaultHost: "gitcode.com",
    presetName: "gitcode",
    sampleUrl: "https://gitcode.com/owner/repo.git",
  },
  {
    key: "Bitbucket",
    labelZh: "Bitbucket",
    labelEn: "Bitbucket",
    defaultHost: "bitbucket.org",
    presetName: "bitbucket",
    sampleUrl: "https://bitbucket.org/owner/repo.git",
  },
  {
    key: "Coding",
    labelZh: "Coding",
    labelEn: "Coding",
    defaultHost: "coding.net",
    presetName: "coding",
    sampleUrl: "https://e.coding.net/team/repo.git",
  },
  {
    key: "Codeberg",
    labelZh: "Codeberg",
    labelEn: "Codeberg",
    defaultHost: "codeberg.org",
    presetName: "codeberg",
    sampleUrl: "https://codeberg.org/owner/repo.git",
  },
  {
    key: "CNB",
    labelZh: "CNB (云原生构建)",
    labelEn: "CNB",
    defaultHost: "cnb.cool",
    presetName: "cnb",
    sampleUrl: "https://cnb.cool/owner/repo.git",
  },
  {
    key: "Custom",
    labelZh: "自建 / 其他 Git 平台",
    labelEn: "Self-Hosted / Custom",
    defaultHost: "",
    presetName: "origin",
    sampleUrl: "https://git.company.com/owner/repo.git",
  },
];

export function normalizePlatformKey(raw?: string): string {
  const s = (raw || "").trim().toLowerCase();
  if (!s) return "";
  if (s.includes("github")) return "GitHub";
  if (s.includes("gitee") || s.includes("码云")) return "Gitee";
  if (s.includes("gitlab")) return "GitLab";
  if (s.includes("gitea")) return "Gitea";
  if (s.includes("codeup") || s.includes("aliyun") || s.includes("云效")) return "Codeup";
  if (s.includes("gitcode")) return "GitCode";
  if (s.includes("bitbucket")) return "Bitbucket";
  if (s.includes("coding")) return "Coding";
  if (s.includes("codeberg")) return "Codeberg";
  if (s.includes("cnb")) return "CNB";
  if (s === "custom" || s === "git" || s.includes("自建") || s.includes("其他")) {
    return "Custom";
  }
  return (raw || "").trim();
}

export function extractUrlHost(rawUrl?: string): string {
  const u = (rawUrl || "").trim();
  if (!u) return "";
  if (u.startsWith("http://") || u.startsWith("https://") || u.startsWith("ssh://")) {
    try {
      const parsed = new URL(u);
      return parsed.host.toLowerCase();
    } catch {
      // ignore invalid partial URL while typing
    }
  }
  if (u.startsWith("git@")) {
    const rest = u.slice(4);
    const colon = rest.indexOf(":");
    const slash = rest.indexOf("/");
    const cut = colon > 0 ? colon : slash > 0 ? slash : rest.length;
    return rest.slice(0, cut).toLowerCase();
  }
  return "";
}

/**
 * 根据 URL 或远程源名称智能推导所属平台标识（URL 优先级高于远程源名称）
 */
export function detectPlatformFromUrlOrName(
  url: string,
  remoteName = "",
  accounts: PlatformAccount[] = []
): string {
  const trimmedUrl = (url || "").trim();
  if (trimmedUrl) {
    const host = extractUrlHost(trimmedUrl);
    const hostNoPort = host.split(":")[0];
    if (host && accounts.length > 0) {
      const exactHostAcc = accounts.find((a) => {
        const ah = (a.host || "").trim().toLowerCase();
        return ah && (ah === host || ah === hostNoPort);
      });
      if (exactHostAcc) {
        return normalizePlatformKey(exactHostAcc.platform) || "Custom";
      }
    }

    const lowerUrl = trimmedUrl.toLowerCase();
    if (lowerUrl.includes("github")) return "GitHub";
    if (lowerUrl.includes("gitee")) return "Gitee";
    if (lowerUrl.includes("gitlab")) return "GitLab";
    if (lowerUrl.includes("gitea")) return "Gitea";
    if (lowerUrl.includes("codeup") || lowerUrl.includes("aliyun")) return "Codeup";
    if (lowerUrl.includes("gitcode")) return "GitCode";
    if (lowerUrl.includes("bitbucket")) return "Bitbucket";
    if (lowerUrl.includes("coding.net")) return "Coding";
    if (lowerUrl.includes("codeberg")) return "Codeberg";
    if (lowerUrl.includes("cnb.cool")) return "CNB";
  }

  const cleanName = (remoteName || "")
    .trim()
    .toLowerCase()
    .replace(/[-_]\d+$/, "");
  if (!cleanName || cleanName === "origin" || cleanName === "backup" || cleanName === "upstream") {
    return "";
  }
  if (cleanName.includes("github")) return "GitHub";
  if (cleanName.includes("gitee")) return "Gitee";
  if (cleanName.includes("gitlab")) return "GitLab";
  if (cleanName.includes("gitea")) return "Gitea";
  if (cleanName.includes("codeup")) return "Codeup";
  if (cleanName.includes("gitcode")) return "GitCode";
  if (cleanName.includes("bitbucket")) return "Bitbucket";
  if (cleanName.includes("coding")) return "Coding";
  if (cleanName.includes("codeberg")) return "Codeberg";
  if (cleanName.includes("cnb")) return "CNB";
  return "";
}

/**
 * 获取指定平台下的所有已存账号（优先匹配同域名账号，其次默认账号排最前）
 */
export function getAccountsForPlatform(
  accounts: PlatformAccount[],
  platform: string,
  remoteUrl = ""
): PlatformAccount[] {
  const targetPlat = normalizePlatformKey(platform);
  if (!targetPlat) return [];
  const urlHost = extractUrlHost(remoteUrl);
  const urlHostNoPort = urlHost.split(":")[0];

  const matched = accounts.filter(
    (a) => normalizePlatformKey(a.platform) === targetPlat
  );

  return [...matched].sort((a, b) => {
    if (urlHost) {
      const aHost = (a.host || "").trim().toLowerCase();
      const bHost = (b.host || "").trim().toLowerCase();
      const aExact = Boolean(aHost && (aHost === urlHost || aHost === urlHostNoPort));
      const bExact = Boolean(bHost && (bHost === urlHost || bHost === urlHostNoPort));
      if (aExact !== bExact) return aExact ? -1 : 1;
    }
    if (a.isDefault !== b.isDefault) return a.isDefault ? -1 : 1;
    return (b.updatedAt || "").localeCompare(a.updatedAt || "");
  });
}

export function getDefaultAccountForPlatform(
  accounts: PlatformAccount[],
  platform: string,
  remoteUrl = ""
): PlatformAccount | null {
  const list = getAccountsForPlatform(accounts, platform, remoteUrl);
  return list.length > 0 ? list[0] : null;
}

export function getPlatformDisplayLabel(
  platformKey: string,
  lang: "zh" | "en" = "zh"
): string {
  const norm = normalizePlatformKey(platformKey);
  const found = PLATFORM_CATALOG.find((p) => p.key === norm);
  if (found) {
    return lang === "zh" ? found.labelZh : found.labelEn;
  }
  return platformKey || (lang === "zh" ? "自建 / 其他" : "Custom");
}

export function formatPlatformAccountOption(
  acc: PlatformAccount,
  tr: (zh: string, en: string) => string,
  includePlatform = false
): string {
  const prefix = acc.isDefault ? "★ " : "";
  const platPart = includePlatform ? `[${acc.platform}] ` : "";
  const labelPart = acc.label ? ` (${acc.label})` : "";
  const hostPart = acc.host ? ` @ ${acc.host}` : "";
  const defSuffix = acc.isDefault ? tr(" · 默认", " · Default") : "";
  return `${prefix}${platPart}${acc.username}${labelPart}${hostPart}${defSuffix}`;
}
