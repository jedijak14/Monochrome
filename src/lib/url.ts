export interface SearchEngine {
  id: string;
  name: string;
  url: string;
  note?: string;
}

export const SEARCH_ENGINES: SearchEngine[] = [
  { id: "wikipedia", name: "Wikipedia (in-app results)", url: "about:search?q=%s", note: "Runs in-app via the Wikipedia API; no framing restrictions." },
  { id: "ddg", name: "DuckDuckGo", url: "https://duckduckgo.com/?q=%s" },
  { id: "brave", name: "Brave Search", url: "https://search.brave.com/search?q=%s" },
  { id: "startpage", name: "Startpage", url: "https://www.startpage.com/do/search?q=%s" },
  { id: "mojeek", name: "Mojeek", url: "https://www.mojeek.com/search?q=%s" },
  { id: "google", name: "Google", url: "https://www.google.com/search?q=%s" },
  { id: "bing", name: "Bing", url: "https://www.bing.com/search?q=%s" },
];

export const NEW_TAB = "about:newtab";
export const isInternal = (u: string) => u.startsWith("about:");
export const isSource = (u: string) => u.startsWith("view-source:");

export function isLocalHost(h: string) {
  return (
    h === "localhost" || h.endsWith(".localhost") || h.endsWith(".local") || h.endsWith(".test") || h.endsWith(".internal") ||
    /^(127|10)\.\d+\.\d+\.\d+$/.test(h) || /^192\.168\.\d+\.\d+$/.test(h) || /^172\.(1[6-9]|2\d|3[01])\.\d+\.\d+$/.test(h) || h === "[::1]" || h === "::1"
  );
}

const HOSTLIKE = /^(?:localhost|(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}|\d{1,3}(?:\.\d{1,3}){3}|\[[0-9a-f:]+\])(?::\d{1,5})?(?:[/?#].*)?$/i;

export function searchUrl(q: string, engineId: string) {
  const e = SEARCH_ENGINES.find((x) => x.id === engineId) || SEARCH_ENGINES[0];
  return e.url.replace("%s", encodeURIComponent(q));
}

/** Scheme inference: URL, host[:port], or search. Never branches on user agent. */
export function inferUrl(input: string, engineId: string): { url: string; kind: "internal" | "url" | "search" | "source" } {
  const s = input.trim();
  if (!s) return { url: NEW_TAB, kind: "internal" };
  if (/^about:/i.test(s)) return { url: s.toLowerCase().startsWith("about:search") ? s : s.toLowerCase(), kind: "internal" };
  if (/^view-source:/i.test(s)) return { url: s, kind: "source" };
  if (/^https?:\/\//i.test(s)) {
    try {
      return { url: new URL(s).href, kind: "url" };
    } catch {
      return { url: searchUrl(s, engineId), kind: "search" };
    }
  }
  if (/^[a-z][a-z0-9+.-]*:/i.test(s) && !/^[^\s/:]+:\d+/.test(s)) return { url: searchUrl(s, engineId), kind: "search" };
  if (!/\s/.test(s) && HOSTLIKE.test(s)) {
    const host = s.replace(/^\[?([^\]/:?#]+|[0-9a-f:]+)\]?.*/i, "$1");
    const scheme = isLocalHost(host) ? "http" : "https";
    try {
      return { url: new URL(`${scheme}://${s}`).href, kind: "url" };
    } catch {
      /* fallthrough */
    }
  }
  return { url: searchUrl(s, engineId), kind: "search" };
}

export function parseUrl(u: string): URL | null {
  try {
    return new URL(u);
  } catch {
    return null;
  }
}

export const hostOf = (u: string) => parseUrl(u)?.hostname.replace(/^www\./, "") || "";
export const originOf = (u: string) => parseUrl(u)?.origin || "";

export function internalTitle(u: string) {
  const name = u.replace("about:", "").split(/[?#]/)[0];
  const map: Record<string, string> = {
    newtab: "New Tab", history: "History", bookmarks: "Bookmarks", downloads: "Downloads", settings: "Settings", network: "Network", search: "Search",
  };
  if (name === "search") {
    const q = new URLSearchParams(u.split("?")[1] || "").get("q");
    return q ? `${q} — Search` : "Search";
  }
  return map[name] || name;
}

export function titleFor(u: string) {
  if (isInternal(u)) return internalTitle(u);
  if (isSource(u)) return "Source: " + hostOf(u.slice(12));
  const p = parseUrl(u);
  if (!p) return u;
  const path = p.pathname === "/" ? "" : p.pathname;
  return p.hostname.replace(/^www\./, "") + (path.length > 1 ? path.slice(0, 40) : "");
}

export function faviconFor(u: string) {
  const p = parseUrl(u);
  return p && /^https?:$/.test(p.protocol) ? `${p.origin}/favicon.ico` : undefined;
}

export function shortLabel(u: string) {
  if (isInternal(u)) return internalTitle(u);
  const p = parseUrl(u);
  return p ? p.host.replace(/^www\./, "") : u;
}

/** Hosts that are known to send X-Frame-Options / frame-ancestors denial; used to skip a doomed iframe load. */
const FRAME_DENY = [
  "google.com", "youtube.com", "facebook.com", "instagram.com", "x.com", "twitter.com", "github.com", "duckduckgo.com", "bing.com",
  "linkedin.com", "reddit.com", "amazon.com", "netflix.com", "paypal.com", "apple.com", "microsoft.com", "live.com", "office.com",
  "stackoverflow.com", "twitch.tv", "tiktok.com", "pinterest.com", "whatsapp.com", "discord.com", "slack.com", "dropbox.com",
  "openai.com", "chatgpt.com", "notion.so", "ebay.com", "search.brave.com", "startpage.com", "cloudflare.com", "medium.com",
  "nytimes.com", "wsj.com", "bbc.com", "bbc.co.uk", "cnn.com", "yahoo.com", "gitlab.com", "zoom.us", "spotify.com",
];
export function frameRestricted(host: string) {
  const h = host.replace(/^www\./, "");
  return FRAME_DENY.some((d) => h === d || h.endsWith("." + d));
}
