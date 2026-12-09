import { clearDnsCache, resolveHost } from "./dns";
import { filenameFor, saveBlob, startDownload } from "./downloads";
import { htmlCache } from "./net";
import { registry } from "./registry";
import {
  activePaneOf, activeTab, closeBelow, closeOthers, closeTab, cycleTab, discardTab, duplicateTab, exportSettings, focusUrlBar, getState, go, importSettings, moveToWindow,
  newTab, openInternal, openWindow, patchPane, reload, reopenClosed, setContainer, setUI, setZoom, toast, toggleBookmark, toggleMute, togglePin, toggleSiteException,
  toggleSplit, updateSettings,
} from "./store";
import { hostOf, isInternal, isSource, originOf } from "./url";
import { prefersReducedMotion } from "./util";

export function setTheme(theme: "system" | "light" | "dark") {
  const root = document.documentElement;
  if (!prefersReducedMotion()) {
    root.classList.add("theme-anim");
    setTimeout(() => root.classList.remove("theme-anim"), 260);
  }
  updateSettings({ theme });
}
export function toggleTheme() {
  const dark = document.documentElement.getAttribute("data-theme") === "dark";
  setTheme(dark ? "light" : "dark");
}

export const currentPane = () => {
  const t = activeTab();
  return { tab: t, pane: activePaneOf(t), idx: Math.min(t.activePane, t.panes.length - 1) };
};

export function toggleReader() {
  const { tab, pane } = currentPane();
  if (isInternal(pane.url) || isSource(pane.url)) return toast("Reader mode is available on web pages");
  patchPane(tab.id, pane.id, { reader: !pane.reader });
}

export function zoomBy(delta: number | "reset") {
  const { pane } = currentPane();
  const o = originOf(pane.url);
  if (!o) return toast("Zoom applies to web pages");
  const cur = getState().settings.zoom[o] ?? 1;
  setZoom(o, delta === "reset" ? 1 : cur + delta);
}

export function printPage() {
  const { pane } = currentPane();
  const c = registry.get(pane.id);
  if (c) c.print();
  else window.print();
}

export function savePage() {
  const { pane } = currentPane();
  if (isInternal(pane.url)) return toast("Nothing to save on this page");
  const url = isSource(pane.url) ? pane.url.slice(12) : pane.url;
  const cached = htmlCache.get(url);
  const name = filenameFor(url).replace(/(\.html?)?$/, ".html");
  if (cached) {
    saveBlob(new Blob([cached], { type: "text/html" }), name);
    toast(`Saved ${name}`);
  } else {
    startDownload(url, name);
    openInternal("downloads");
  }
}

export function viewSource() {
  const { pane } = currentPane();
  if (isInternal(pane.url)) return toast("No source for built-in pages");
  const url = isSource(pane.url) ? pane.url.slice(12) : pane.url;
  newTab({ url: "view-source:" + url });
}

export function copyUrl() {
  const { pane } = currentPane();
  if (isInternal(pane.url)) return;
  navigator.clipboard?.writeText(pane.url).then(() => toast("Link copied"), () => toast("Couldn’t access the clipboard"));
}

export function openExternal() {
  const { pane } = currentPane();
  if (isInternal(pane.url)) return;
  window.open(pane.url, "_blank", "noopener,noreferrer");
}

export async function reResolve(host?: string) {
  const { tab, pane } = currentPane();
  const h = host || hostOf(pane.url);
  if (!h) return toast("Open a web page first");
  try {
    const r = await resolveHost(h, { container: tab.container, force: true, reason: "manual re-resolve" });
    toast(`${h} → ${[...r.v4, ...r.v6][0] ?? "no address"} · ${Math.round(r.latency)} ms`);
  } catch {
    toast(`Couldn’t resolve ${h}`);
  }
}

export function hardReload() {
  const { tab, pane } = currentPane();
  const h = hostOf(pane.url);
  if (h) resolveHost(h, { container: tab.container, force: true, reason: "hard reload" }).catch(() => undefined);
  reload(tab.id);
}

export function toggleFind() {
  setUI({ find: !getState().ui.find, palette: false });
}

export function toggleSidebar() {
  updateSettings({ railCollapsed: !getState().settings.railCollapsed });
}

export function exportSettingsFile() {
  saveBlob(new Blob([exportSettings()], { type: "application/json" }), "browser-settings.json");
}
export function importSettingsFile() {
  const inp = document.createElement("input");
  inp.type = "file";
  inp.accept = "application/json,.json";
  inp.onchange = async () => {
    const f = inp.files?.[0];
    if (!f) return;
    const msg = importSettings(await f.text());
    toast(msg || "Settings imported");
  };
  inp.click();
}

export interface Command {
  id: string;
  title: string;
  group: "Actions" | "Settings";
  shortcut?: string;
  keywords?: string;
  icon: string;
  run: () => void;
}

const mod = typeof navigator !== "undefined" && /Mac|iPhone|iPad/i.test(navigator.platform || "") ? "⌘" : "Ctrl+";
export const MOD = mod;
const sh = (k: string, shift = false, alt = false) => `${mod}${alt ? (mod === "⌘" ? "⌥" : "Alt+") : ""}${shift ? (mod === "⌘" ? "⇧" : "Shift+") : ""}${k}`;

export function getCommands(): Command[] {
  const s = getState();
  const { tab, pane, idx } = currentPane();
  const web = !isInternal(pane.url);
  const host = hostOf(pane.url);
  const c = (id: string, title: string, icon: string, run: () => void, shortcut?: string, keywords = "", group: Command["group"] = "Actions"): Command => ({ id, title, icon, run, shortcut, keywords, group });
  const cmds: Command[] = [
    c("new-tab", "New tab", "plus", () => newTab(), sh("T")),
    c("close-tab", "Close tab", "x", () => closeTab(tab.id), sh("W")),
    c("reopen", "Reopen closed tab", "history", reopenClosed, sh("T", true)),
    c("new-window", "New window", "window", () => openWindow(), sh("N")),
    c("new-private", "New private window", "mask", () => openWindow({ private: true }), sh("N", true), "incognito"),
    c("focus-url", "Focus address bar", "search", focusUrlBar, sh("L")),
    c("reload", "Reload page", "reload", () => reload(tab.id), sh("R")),
    c("hard-reload", "Hard reload (re-resolve DNS)", "refresh", hardReload, sh("R", true), "bypass cache"),
    c("back", "Back", "back", () => go(tab.id, idx, -1), `${mod === "⌘" ? "⌘[" : "Alt+←"}`),
    c("forward", "Forward", "forward", () => go(tab.id, idx, 1), `${mod === "⌘" ? "⌘]" : "Alt+→"}`),
    c("find", "Find in page", "search", toggleFind, sh("F")),
    c("sidebar", s.settings.railCollapsed ? "Expand tab rail" : "Collapse tab rail", "sidebar", toggleSidebar, sh("B", false, true), "sidebar vertical tabs"),
    c("bmbar", s.settings.showBookmarksBar ? "Hide bookmarks bar" : "Show bookmarks bar", "bookmark", () => updateSettings({ showBookmarksBar: !s.settings.showBookmarksBar }), sh("B", true)),
    c("split", tab.split ? "Close split view" : "Open split view", "split", () => toggleSplit(tab.id), sh("\\"), "two panes side by side"),
    c("pin", tab.pinned ? "Unpin tab" : "Pin tab", "pin", () => togglePin(tab.id)),
    c("mute", tab.muted ? "Unmute tab" : "Mute tab", tab.muted ? "volume" : "mute", () => toggleMute(tab.id), undefined, "audio sound"),
    c("duplicate", "Duplicate tab", "copy", () => duplicateTab(tab.id)),
    c("move-window", "Move tab to new window", "window", () => moveToWindow(tab.id)),
    c("close-others", "Close other tabs", "x", () => closeOthers(tab.id)),
    c("close-below", "Close tabs below", "x", () => closeBelow(tab.id)),
    c("discard-others", "Discard inactive tabs (free memory)", "moon", () => { s.tabs.forEach((t) => t.id !== s.activeId && discardTab(t.id)); toast("Inactive tabs discarded"); }, undefined, "memory sleep"),
    c("next-tab", "Next tab", "chevRight", () => cycleTab(1), sh("]", true)),
    c("prev-tab", "Previous tab", "back", () => cycleTab(-1), sh("[", true)),
    c("bookmark", "Bookmark this page", "star", () => web && toggleBookmark(pane.url, pane.title), sh("D")),
    c("reader", pane.reader ? "Exit reader mode" : "Reader mode", "reader", toggleReader, sh("R", true, true), "article"),
    c("zoom-in", "Zoom in", "plus", () => zoomBy(0.1), sh("=")),
    c("zoom-out", "Zoom out", "minus", () => zoomBy(-0.1), sh("-")),
    c("zoom-reset", "Reset zoom", "search", () => zoomBy("reset"), sh("0")),
    c("print", "Print…", "print", printPage, sh("P")),
    c("save", "Save page as…", "save", savePage, sh("S")),
    c("source", "View source", "code", viewSource, sh("U")),
    c("copy-url", "Copy link", "link", copyUrl, sh("C", true)),
    c("open-external", "Open in a separate browser window", "external", openExternal),
    c("history", "Open history", "history", () => openInternal("history"), sh("Y")),
    c("bookmarks", "Open bookmarks", "bookmark", () => openInternal("bookmarks"), sh("B", true, true)),
    c("downloads", "Open downloads", "download", () => openInternal("downloads"), sh("J")),
    c("network", "Open network panel", "network", () => openInternal("network"), undefined, "dns resolver doh egress"),
    c("rereslove", "Re-resolve current host", "refresh", () => reResolve(), undefined, "dns lookup"),
    c("clear-dns", "Clear DNS cache", "trash", () => { clearDnsCache(); toast("DNS cache cleared"); }),
    c("theme-light", "Theme: Light", "sun", () => setTheme("light"), undefined, "appearance paper"),
    c("theme-dark", "Theme: Dark", "moon", () => setTheme("dark"), undefined, "appearance black"),
    c("theme-system", "Theme: Match system", "settings", () => setTheme("system"), undefined, "appearance"),
    c("toggle-theme", "Toggle theme", "sun", toggleTheme, undefined, "appearance"),
    c("toggle-https", `${s.settings.httpsOnly ? "Disable" : "Enable"} HTTPS-Only mode`, "lock", () => updateSettings({ httpsOnly: !s.settings.httpsOnly }), undefined, "security"),
    c("toggle-filter", `${s.settings.filtering ? "Disable" : "Enable"} content filtering`, "shield", () => updateSettings({ filtering: !s.settings.filtering }), undefined, "ads trackers"),
    c("site-exception", host && s.settings.siteExceptions.includes(host) ? `Enable filtering on ${host}` : `Allow ads and trackers on ${host || "this site"}`, "shield", () => host && toggleSiteException(host), undefined, "exception allowlist"),
    c("relay-only", `${s.settings.relayOnly ? "Disable" : "Enable"} strict relay-only loading`, "network", () => updateSettings({ relayOnly: !s.settings.relayOnly }), undefined, "egress"),
    c("export", "Export settings as JSON", "download", exportSettingsFile, undefined, "backup", "Settings"),
    c("import", "Import settings from JSON", "plus", importSettingsFile, undefined, "restore", "Settings"),
  ];
  for (const k of s.settings.containers) {
    cmds.push(c(`ct-new-${k.id}`, `New tab in container: ${k.name}`, "tab", () => newTab({ container: k.id }), undefined, "container"));
    if (k.id !== tab.container) cmds.push(c(`ct-set-${k.id}`, `Reopen tab in container: ${k.name}`, "tab", () => setContainer(tab.id, k.id), undefined, "container"));
  }
  const sections: Array<[string, string]> = [
    ["general", "General"], ["privacy", "Privacy & security"], ["network", "Network & resolvers"], ["filters", "Content filters"], ["containers", "Containers"], ["shortcuts", "Keyboard shortcuts"], ["about", "Capabilities"],
  ];
  for (const [id, name] of sections) cmds.push(c(`set-${id}`, `Settings: ${name}`, "settings", () => openInternal(`settings#${id}`), undefined, "preferences options", "Settings"));
  return cmds;
}
