import { useSyncExternalStore } from "react";
import { configureDns } from "./dns";
import { engine, filterEvents, reloadCustomRules } from "./filters";
import { DEFAULT_SETTINGS, type BNode, type Group, type HEntry, type Pane, type Settings, type Tab } from "./types";
import { NEW_TAB, faviconFor, inferUrl, isInternal, parseUrl, titleFor } from "./url";
import { PRIVATE_WINDOW, clamp, debounce, storage, uid } from "./util";

export interface MenuItem {
  label?: string;
  shortcut?: string;
  onSelect?: () => void;
  danger?: boolean;
  disabled?: boolean;
  checked?: boolean;
  separator?: boolean;
  heading?: string;
}

export interface UI {
  palette: boolean;
  find: boolean;
  menu: null | "app" | "shield" | "zoom" | "containers";
  ctx: null | { x: number; y: number; items: MenuItem[] };
  toast: null | { id: number; text: string; action?: { label: string; run: () => void } };
  focusUrl: number;
  narrow: boolean;
  hover: string;
  paletteQuery: string;
}

export interface State {
  tabs: Tab[];
  groups: Group[];
  activeId: string;
  settings: Settings;
  bookmarks: BNode[];
  history: HEntry[];
  closed: Tab[];
  ui: UI;
}

const params = typeof location !== "undefined" ? new URLSearchParams(location.search) : new URLSearchParams();
export const SECONDARY = params.has("w") || PRIVATE_WINDOW;
export const WINDOW_KEY = params.get("w") || "";

/* ------------------------------ factories ------------------------------ */
export function makePane(url: string): Pane {
  return {
    id: uid(), url, history: [url], index: 0, title: titleFor(url), loading: false, progress: 0, phase: "", reader: false, nonce: 0,
    blocked: 0, hidden: 0, egress: isInternal(url) ? "internal" : "direct", ech: false, audible: false, favicon: undefined,
  };
}
export function makeTab(url = NEW_TAB, container = "default", extra: Partial<Tab> = {}): Tab {
  const now = Date.now();
  return { id: uid(), panes: [makePane(url)], activePane: 0, split: false, splitRatio: 0.5, pinned: false, muted: false, container, createdAt: now, lastActive: now, discarded: false, ...extra };
}

/* ------------------------------ persistence ---------------------------- */
const SETTINGS_KEY = "settings.v1";
const BOOKMARKS_KEY = "bookmarks.v1";
const HISTORY_KEY = "history.v1";
const SESSION_KEY = "session.v1";

function loadSettings(): Settings {
  const saved = storage.get<Partial<Settings>>(SETTINGS_KEY, {});
  return { ...DEFAULT_SETTINGS, ...saved, lists: { ...DEFAULT_SETTINGS.lists, ...(saved.lists || {}) } };
}

const DEFAULT_BOOKMARKS: BNode[] = [
  { id: "bar", type: "folder", title: "Bookmarks Bar", parentId: null, created: 0 },
  { id: "other", type: "folder", title: "Other Bookmarks", parentId: null, created: 0 },
];

function initialState(): State {
  const settings = loadSettings();
  let tabs: Tab[] = [];
  let groups: Group[] = [];
  let activeId = "";
  if (!SECONDARY && settings.startup === "restore") {
    const sess = storage.get<{ tabs: Tab[]; groups: Group[]; activeId: string } | null>(SESSION_KEY, null);
    if (sess && sess.tabs?.length) {
      tabs = sess.tabs.map((t) => ({
        ...t,
        discarded: t.id !== sess.activeId,
        panes: t.panes.map((p) => ({ ...p, loading: false, progress: 0, phase: "", error: undefined, audible: false, allowOnce: false, tryAnyway: false })),
      }));
      groups = sess.groups || [];
      activeId = tabs.some((t) => t.id === sess.activeId) ? sess.activeId : tabs[0].id;
    }
  }
  if (!tabs.length) {
    const t = makeTab();
    tabs = [t];
    activeId = t.id;
  }
  return {
    tabs, groups, activeId, settings,
    bookmarks: storage.get<BNode[]>(BOOKMARKS_KEY, DEFAULT_BOOKMARKS),
    history: PRIVATE_WINDOW ? [] : storage.get<HEntry[]>(HISTORY_KEY, []),
    closed: [],
    ui: { palette: false, find: false, menu: null, ctx: null, toast: null, focusUrl: 0, narrow: typeof innerWidth !== "undefined" && innerWidth < 900, hover: "", paletteQuery: "" },
  };
}

let state: State = initialState();
const listeners = new Set<() => void>();
export const getState = () => state;
export function setState(fn: (s: State) => Partial<State>) {
  state = { ...state, ...fn(state) };
  listeners.forEach((l) => l());
}
export function useStore<T>(sel: (s: State) => T): T {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => sel(state),
  );
}

const persistSession = debounce(() => {
  if (SECONDARY) return;
  const s = state;
  storage.set(SESSION_KEY, {
    activeId: s.activeId,
    groups: s.groups,
    tabs: s.tabs.map((t) => ({ ...t, panes: t.panes.map((p) => ({ ...p, error: undefined })) })),
  });
}, 350);
const persistBookmarks = debounce(() => storage.set(BOOKMARKS_KEY, state.bookmarks), 300);
const persistHistory = debounce(() => {
  if (PRIVATE_WINDOW) return;
  let withText = 0;
  const slim = state.history.map((h) => (h.text && ++withText > 120 ? { ...h, text: undefined } : h));
  storage.set(HISTORY_KEY, slim);
}, 800);
const persistSettings = debounce(() => storage.set(SETTINGS_KEY, state.settings), 200);

/* ------------------------------ helpers -------------------------------- */
export const getTab = (id: string) => state.tabs.find((t) => t.id === id);
export const activeTab = () => getTab(state.activeId) || state.tabs[0];
export const activePaneOf = (t: Tab) => t.panes[Math.min(t.activePane, t.panes.length - 1)];

function normalize(tabs: Tab[]): Tab[] {
  const sorted = [...tabs.filter((t) => t.pinned), ...tabs.filter((t) => !t.pinned)];
  const out: Tab[] = [];
  const done = new Set<string>();
  for (const t of sorted) {
    if (done.has(t.id)) continue;
    out.push(t);
    done.add(t.id);
    if (t.groupId && !t.pinned) {
      for (const o of sorted) if (!done.has(o.id) && o.groupId === t.groupId && !o.pinned) {
        out.push(o);
        done.add(o.id);
      }
    }
  }
  return out;
}

function mapTab(id: string, fn: (t: Tab) => Tab) {
  setState((s) => ({ tabs: s.tabs.map((t) => (t.id === id ? fn(t) : t)) }));
  persistSession();
}

export function patchPane(tabId: string, paneId: string, patch: Partial<Pane>) {
  mapTab(tabId, (t) => ({ ...t, panes: t.panes.map((p) => (p.id === paneId ? { ...p, ...patch } : p)) }));
}
export function patchTab(tabId: string, patch: Partial<Tab>) {
  mapTab(tabId, (t) => ({ ...t, ...patch }));
}

let toastSeq = 0;
export function toast(text: string, action?: { label: string; run: () => void }) {
  const id = ++toastSeq;
  setState((s) => ({ ui: { ...s.ui, toast: { id, text, action } } }));
  setTimeout(() => {
    if (state.ui.toast?.id === id) setState((s) => ({ ui: { ...s.ui, toast: null } }));
  }, 4200);
}
export const setUI = (patch: Partial<UI>) => setState((s) => ({ ui: { ...s.ui, ...patch } }));
export const openMenu = (x: number, y: number, items: MenuItem[]) => setUI({ ctx: { x, y, items }, menu: null });
export const closeOverlays = () => setUI({ palette: false, find: false, menu: null, ctx: null });
export const focusUrlBar = () => setUI({ focusUrl: state.ui.focusUrl + 1 });

/* ------------------------------ tabs ----------------------------------- */
export function newTab(opts: { url?: string; container?: string; background?: boolean; groupId?: string; afterId?: string; focusUrl?: boolean } = {}) {
  const cur = activeTab();
  const url = opts.url || NEW_TAB;
  const t = makeTab(url, opts.container || (cur && cur.container) || "default", { groupId: opts.groupId });
  setState((s) => {
    const idx = opts.afterId ? s.tabs.findIndex((x) => x.id === opts.afterId) + 1 : s.tabs.length;
    const tabs = [...s.tabs];
    tabs.splice(idx, 0, t);
    return { tabs: normalize(tabs), activeId: opts.background ? s.activeId : t.id };
  });
  if (!opts.background && url === NEW_TAB && opts.focusUrl !== false) setTimeout(focusUrlBar, 0);
  persistSession();
  return t.id;
}

export function activate(id: string) {
  const t = getTab(id);
  if (!t) return;
  setState((s) => ({
    activeId: id,
    tabs: s.tabs.map((x) => (x.id === id ? { ...x, discarded: false, lastActive: Date.now() } : x)),
    ui: { ...s.ui, find: false, hover: "" },
  }));
  persistSession();
}

export function closeTab(id: string, opts: { record?: boolean } = {}) {
  const s = state;
  const idx = s.tabs.findIndex((t) => t.id === id);
  if (idx < 0) return;
  const tab = s.tabs[idx];
  let tabs = s.tabs.filter((t) => t.id !== id);
  let activeId = s.activeId;
  if (!tabs.length) {
    const nt = makeTab();
    tabs = [nt];
    activeId = nt.id;
    setTimeout(focusUrlBar, 0);
  } else if (activeId === id) {
    activeId = (tabs[idx] || tabs[idx - 1]).id;
  }
  const groups = s.groups.filter((g) => tabs.some((t) => t.groupId === g.id));
  const closed = opts.record === false || PRIVATE_WINDOW ? s.closed : [tab, ...s.closed].slice(0, 25);
  setState(() => ({ tabs, activeId, groups, closed }));
  persistSession();
}

export function reopenClosed() {
  const [t, ...rest] = state.closed;
  if (!t) return toast("No recently closed tabs");
  const nt: Tab = { ...t, id: uid(), discarded: false, lastActive: Date.now() };
  setState((s) => ({ tabs: normalize([...s.tabs, nt]), activeId: nt.id, closed: rest }));
  persistSession();
}

export function cycleTab(dir: 1 | -1) {
  const { tabs, activeId } = state;
  const i = tabs.findIndex((t) => t.id === activeId);
  activate(tabs[(i + dir + tabs.length) % tabs.length].id);
}
export function activateIndex(n: number) {
  const { tabs } = state;
  activate(n >= 9 ? tabs[tabs.length - 1].id : (tabs[n - 1] || tabs[tabs.length - 1]).id);
}

export function moveTab(id: string, targetId: string, after: boolean) {
  setState((s) => {
    const tab = s.tabs.find((t) => t.id === id);
    const target = s.tabs.find((t) => t.id === targetId);
    if (!tab || !target || id === targetId) return {};
    const rest = s.tabs.filter((t) => t.id !== id);
    const ti = rest.findIndex((t) => t.id === targetId);
    const moved = { ...tab, pinned: target.pinned, groupId: target.pinned ? undefined : target.groupId };
    rest.splice(ti + (after ? 1 : 0), 0, moved);
    return { tabs: normalize(rest), groups: s.groups.filter((g) => rest.some((t) => t.groupId === g.id)) };
  });
  persistSession();
}

export function togglePin(id: string) {
  setState((s) => ({ tabs: normalize(s.tabs.map((t) => (t.id === id ? { ...t, pinned: !t.pinned, groupId: undefined } : t))) }));
  persistSession();
}
export function toggleMute(id: string) {
  const t = getTab(id);
  if (!t) return;
  mapTab(id, (x) => ({ ...x, muted: !x.muted, panes: x.panes.map((p) => ({ ...p, audible: x.muted ? p.audible : false })) }));
}
export function duplicateTab(id: string) {
  const t = getTab(id);
  if (!t) return;
  const copy: Tab = { ...t, id: uid(), pinned: false, discarded: false, panes: t.panes.map((p) => ({ ...p, id: uid(), loading: false, error: undefined, nonce: 0 })), lastActive: Date.now() };
  setState((s) => {
    const tabs = [...s.tabs];
    tabs.splice(tabs.findIndex((x) => x.id === id) + 1, 0, copy);
    return { tabs: normalize(tabs), activeId: copy.id };
  });
  persistSession();
}
export function closeOthers(id: string) {
  setState((s) => {
    const keep = s.tabs.filter((t) => t.id === id || t.pinned);
    return { tabs: keep, activeId: id, groups: s.groups.filter((g) => keep.some((t) => t.groupId === g.id)), closed: PRIVATE_WINDOW ? s.closed : [...s.tabs.filter((t) => !keep.includes(t)), ...s.closed].slice(0, 25) };
  });
  persistSession();
}
export function closeBelow(id: string) {
  setState((s) => {
    const i = s.tabs.findIndex((t) => t.id === id);
    const keep = s.tabs.slice(0, i + 1);
    return { tabs: keep, activeId: keep.some((t) => t.id === s.activeId) ? s.activeId : id, groups: s.groups.filter((g) => keep.some((t) => t.groupId === g.id)) };
  });
  persistSession();
}

export function setContainer(id: string, container: string) {
  mapTab(id, (t) => ({ ...t, container, panes: t.panes.map((p) => ({ ...p, nonce: p.nonce + 1 })) }));
}

export function discardTab(id: string) {
  if (id === state.activeId) return;
  mapTab(id, (t) => ({ ...t, discarded: true, panes: t.panes.map((p) => ({ ...p, loading: false, progress: 0, phase: "", audible: false })) }));
}

/* groups */
export function newGroup(tabId: string) {
  const g: Group = { id: uid(), name: "Group", collapsed: false };
  setState((s) => ({ groups: [...s.groups, g], tabs: normalize(s.tabs.map((t) => (t.id === tabId ? { ...t, groupId: g.id, pinned: false } : t))) }));
  persistSession();
  return g.id;
}
export function setTabGroup(tabId: string, groupId: string | null) {
  setState((s) => {
    const tabs = normalize(s.tabs.map((t) => (t.id === tabId ? { ...t, groupId: groupId || undefined, pinned: false } : t)));
    return { tabs, groups: s.groups.filter((g) => tabs.some((t) => t.groupId === g.id)) };
  });
  persistSession();
}
export function toggleGroup(id: string) {
  setState((s) => ({ groups: s.groups.map((g) => (g.id === id ? { ...g, collapsed: !g.collapsed } : g)) }));
  persistSession();
}
export function renameGroup(id: string, name: string) {
  setState((s) => ({ groups: s.groups.map((g) => (g.id === id ? { ...g, name: name.trim() || "Group" } : g)) }));
  persistSession();
}
export function ungroup(id: string) {
  setState((s) => ({ groups: s.groups.filter((g) => g.id !== id), tabs: s.tabs.map((t) => (t.groupId === id ? { ...t, groupId: undefined } : t)) }));
  persistSession();
}
export function closeGroup(id: string) {
  const ids = state.tabs.filter((t) => t.groupId === id).map((t) => t.id);
  ids.forEach((i) => closeTab(i));
}

/* ------------------------------ navigation ----------------------------- */
function resetLoadFlags(p: Pane): Partial<Pane> {
  return { loading: !isInternal(p.url), progress: 0, phase: "", error: undefined, reader: false, blocked: 0, hidden: 0, allowOnce: false, allowHttp: false, tryAnyway: false, nonce: p.nonce + 1, audible: false, upgraded: false };
}

export function navigate(tabId: string, paneIdx: number, input: string, opts: { replace?: boolean } = {}) {
  const t = getTab(tabId);
  if (!t) return;
  const { url } = inferUrl(input, state.settings.searchEngine);
  const pane = t.panes[paneIdx] || t.panes[0];
  const hist = opts.replace ? [...pane.history.slice(0, pane.index), url] : [...pane.history.slice(0, pane.index + 1), url];
  const next: Pane = { ...pane, url, history: hist.slice(-100), index: Math.min(hist.length, 100) - 1, title: titleFor(url), favicon: undefined, egress: isInternal(url) ? "internal" : "direct", ech: false, resolveMs: undefined, resolveSource: undefined };
  patchPane(tabId, pane.id, { ...next, ...resetLoadFlags(next) });
  if (t.discarded) patchTab(tabId, { discarded: false });
}

export function go(tabId: string, paneIdx: number, delta: number) {
  const t = getTab(tabId);
  if (!t) return;
  const pane = t.panes[paneIdx] || t.panes[0];
  const i = clamp(pane.index + delta, 0, pane.history.length - 1);
  if (i === pane.index) return;
  const url = pane.history[i];
  const next = { ...pane, url, index: i, title: titleFor(url), favicon: undefined, egress: isInternal(url) ? ("internal" as const) : ("direct" as const) };
  patchPane(tabId, pane.id, { ...next, ...resetLoadFlags(next) });
}

export function reload(tabId: string, paneIdx = -1) {
  const t = getTab(tabId);
  if (!t) return;
  const idxs = paneIdx < 0 ? t.panes.map((_, i) => i) : [paneIdx];
  for (const i of idxs) {
    const p = t.panes[i];
    patchPane(tabId, p.id, resetLoadFlags(p));
  }
}

export function stop(tabId: string, paneIdx: number) {
  const t = getTab(tabId);
  if (!t) return;
  patchPane(tabId, t.panes[paneIdx].id, { loading: false, progress: 0, phase: "" });
}

export function openUrl(url: string, opts: { newTab?: boolean; background?: boolean } = {}) {
  if (opts.newTab) return newTab({ url, background: opts.background });
  const t = activeTab();
  navigate(t.id, t.activePane, url);
}

export function openInternal(page: string, opts: { reuse?: boolean } = {}) {
  const url = `about:${page}`;
  const existing = state.tabs.find((t) => t.panes.some((p) => p.url.split("#")[0] === url.split("#")[0]));
  if (existing && opts.reuse !== false) {
    activate(existing.id);
    if (url.includes("#")) navigate(existing.id, 0, url);
    return;
  }
  const cur = activeTab();
  if (cur && activePaneOf(cur).url === NEW_TAB) navigate(cur.id, cur.activePane, url);
  else newTab({ url });
}

/* split view */
export function toggleSplit(tabId: string) {
  const t = getTab(tabId);
  if (!t) return;
  if (t.split) mapTab(tabId, (x) => ({ ...x, split: false, panes: [x.panes[x.activePane]], activePane: 0 }));
  else mapTab(tabId, (x) => ({ ...x, split: true, panes: [x.panes[0], makePane(NEW_TAB)], activePane: 1 }));
  if (!t.split) setTimeout(focusUrlBar, 30);
}
export function setActivePane(tabId: string, i: number) {
  const t = getTab(tabId);
  if (t && t.activePane !== i) patchTab(tabId, { activePane: i });
}
export function setSplitRatio(tabId: string, r: number) {
  patchTab(tabId, { splitRatio: clamp(r, 0.2, 0.8) });
}

/* ------------------------------ history -------------------------------- */
export function recordVisit(url: string, title: string, text?: string) {
  if (PRIVATE_WINDOW || isInternal(url) || url.startsWith("view-source:")) return;
  setState((s) => {
    const i = s.history.findIndex((h) => h.url === url);
    const now = Date.now();
    let history: HEntry[];
    if (i >= 0) {
      const e = s.history[i];
      history = [{ ...e, title: title || e.title, t: now, visits: e.visits + 1, text: text || e.text }, ...s.history.filter((_, k) => k !== i)];
    } else history = [{ url, title: title || titleFor(url), t: now, visits: 1, text }, ...s.history].slice(0, 5000);
    return { history };
  });
  persistHistory();
}
export function removeHistory(url: string) {
  setState((s) => ({ history: s.history.filter((h) => h.url !== url) }));
  persistHistory();
}
export function clearHistory() {
  setState(() => ({ history: [] }));
  persistHistory();
}

export function searchHistory(q: string, limit = 50): HEntry[] {
  const terms = q.toLowerCase().split(/\s+/).filter(Boolean);
  if (!terms.length) return state.history.slice(0, limit);
  const out: Array<{ e: HEntry; sc: number }> = [];
  for (const e of state.history) {
    const title = e.title.toLowerCase();
    const url = e.url.toLowerCase();
    const text = e.text ? e.text.toLowerCase() : "";
    let sc = 0;
    let ok = true;
    for (const t of terms) {
      let s = 0;
      if (title.includes(t)) s += title.startsWith(t) ? 6 : 4;
      if (url.includes(t)) s += url.replace(/^https?:\/\/(www\.)?/, "").startsWith(t) ? 6 : 3;
      if (text && text.includes(t)) s += 1.5;
      if (!s) {
        ok = false;
        break;
      }
      sc += s;
    }
    if (ok) out.push({ e, sc: sc + Math.log2(e.visits + 1) + e.t / 1e13 });
  }
  return out.sort((a, b) => b.sc - a.sc).slice(0, limit).map((x) => x.e);
}

/* ------------------------------ bookmarks ------------------------------ */
export const isBookmarked = (url: string, s = state) => s.bookmarks.some((b) => b.type === "bookmark" && b.url === url);
export function addBookmark(url: string, title: string, parentId = "bar") {
  setState((s) => ({ bookmarks: [...s.bookmarks, { id: uid(), type: "bookmark", title: title || titleFor(url), url, parentId, created: Date.now() }] }));
  persistBookmarks();
}
export function toggleBookmark(url: string, title: string) {
  if (isInternal(url) && url === NEW_TAB) return;
  if (isBookmarked(url)) {
    const removed = state.bookmarks.filter((b) => b.url === url);
    setState((s) => ({ bookmarks: s.bookmarks.filter((b) => b.url !== url) }));
    persistBookmarks();
    toast("Bookmark removed", { label: "Undo", run: () => { setState((s) => ({ bookmarks: [...s.bookmarks, ...removed] })); persistBookmarks(); } });
  } else {
    addBookmark(url, title);
    toast("Added to Bookmarks Bar");
  }
}
export function addFolder(title: string, parentId = "other") {
  const id = uid();
  setState((s) => ({ bookmarks: [...s.bookmarks, { id, type: "folder", title: title || "New Folder", parentId, created: Date.now() }] }));
  persistBookmarks();
  return id;
}
export function updateNode(id: string, patch: Partial<BNode>) {
  setState((s) => ({ bookmarks: s.bookmarks.map((b) => (b.id === id ? { ...b, ...patch } : b)) }));
  persistBookmarks();
}
export function removeNode(id: string) {
  setState((s) => {
    const kill = new Set([id]);
    let grew = true;
    while (grew) {
      grew = false;
      for (const b of s.bookmarks) if (b.parentId && kill.has(b.parentId) && !kill.has(b.id)) {
        kill.add(b.id);
        grew = true;
      }
    }
    return { bookmarks: s.bookmarks.filter((b) => !kill.has(b.id)) };
  });
  persistBookmarks();
}

/* ------------------------------ settings ------------------------------- */
export function applyEngineSettings(s: Settings) {
  configureDns({ resolvers: s.resolvers, hedgeMs: s.hedgeMs });
  engine.syncEnabled(s.lists);
}

export function updateSettings(patch: Partial<Settings>) {
  const prev = state.settings;
  setState((s) => ({ settings: { ...s.settings, ...patch } }));
  persistSettings();
  const next = state.settings;
  if (patch.resolvers || patch.hedgeMs) configureDns({ resolvers: next.resolvers, hedgeMs: next.hedgeMs });
  if (patch.lists) {
    engine.syncEnabled(next.lists);
  }
  if (patch.customRules !== undefined && patch.customRules !== prev.customRules) void reloadCustomRules(next.customRules).then(() => filterEvents.emit());
}

export function setZoom(origin: string, z: number) {
  if (!origin) return;
  const zoom = { ...state.settings.zoom };
  const v = clamp(Math.round(z * 100) / 100, 0.3, 3);
  if (v === 1) delete zoom[origin];
  else zoom[origin] = v;
  updateSettings({ zoom });
}

export function toggleSiteException(host: string) {
  const h = host.replace(/^www\./, "");
  const list = state.settings.siteExceptions;
  updateSettings({ siteExceptions: list.includes(h) ? list.filter((x) => x !== h) : [...list, h] });
}

export function exportSettings() {
  return JSON.stringify({ format: "monochrome-browser-settings", version: 1, settings: state.settings, bookmarks: state.bookmarks }, null, 2);
}

export function importSettings(text: string): string {
  let j: { format?: string; settings?: Partial<Settings>; bookmarks?: BNode[] };
  try {
    j = JSON.parse(text);
  } catch {
    return "That file is not valid JSON.";
  }
  if (j.format !== "monochrome-browser-settings" || !j.settings || typeof j.settings !== "object") return "Unrecognised settings file.";
  const src = j.settings as Record<string, unknown>;
  const clean: Record<string, unknown> = {};
  for (const k of Object.keys(DEFAULT_SETTINGS) as Array<keyof Settings>) {
    if (!(k in src)) continue;
    const def = DEFAULT_SETTINGS[k];
    if (typeof src[k] === typeof def && Array.isArray(src[k]) === Array.isArray(def)) clean[k] = src[k];
  }
  if (Array.isArray(clean.resolvers)) {
    clean.resolvers = (clean.resolvers as Array<Record<string, unknown>>)
      .filter((r) => typeof r.ip === "string" && (typeof r.jsonUrl === "string" || typeof r.wireUrl === "string"))
      .map((r, i) => ({ id: String(r.id || "r" + i), name: String(r.name || r.ip), ip: String(r.ip), jsonUrl: r.jsonUrl as string | undefined, wireUrl: r.wireUrl as string | undefined, enabled: r.enabled !== false }));
  }
  updateSettings(clean as Partial<Settings>);
  if (Array.isArray(j.bookmarks) && j.bookmarks.every((b) => b && typeof b.id === "string" && (b.type === "bookmark" || b.type === "folder"))) {
    setState(() => ({ bookmarks: j.bookmarks as BNode[] }));
    persistBookmarks();
  }
  return "";
}

/* ------------------------------ windows -------------------------------- */
const handoffs = new Map<string, Tab>();
export function openWindow(opts: { private?: boolean; tabId?: string } = {}) {
  const key = uid();
  const q = `?w=${key}${opts.private || PRIVATE_WINDOW ? "&private=1" : ""}`;
  const w = window.open(location.pathname + q, "_blank");
  if (!w) return toast("Pop-up blocked — allow pop-ups to open another window");
  if (opts.tabId) {
    const t = getTab(opts.tabId);
    if (t) handoffs.set(key, t);
  }
}
export function moveToWindow(id: string) {
  openWindow({ tabId: id });
}
export function adoptTab(tab: Tab) {
  const nt: Tab = { ...tab, id: uid(), discarded: false, lastActive: Date.now(), pinned: false, groupId: undefined };
  setState((s) => {
    const pristine = s.tabs.length === 1 && s.tabs[0].panes.length === 1 && s.tabs[0].panes[0].url === NEW_TAB;
    return { tabs: pristine ? [nt] : [...s.tabs, nt], activeId: nt.id };
  });
}

if (typeof window !== "undefined") {
  window.addEventListener("message", (e) => {
    if (e.origin !== location.origin) return;
    const d = e.data as { type?: string; key?: string; tab?: Tab };
    if (d?.type === "handoff-ready" && d.key && handoffs.has(d.key)) {
      const tab = handoffs.get(d.key)!;
      handoffs.delete(d.key);
      (e.source as Window | null)?.postMessage({ type: "handoff-tab", tab }, location.origin);
      closeTab(tab.id, { record: false });
    } else if (d?.type === "handoff-tab" && d.tab) adoptTab(d.tab);
  });
  if (WINDOW_KEY && window.opener) {
    try {
      window.opener.postMessage({ type: "handoff-ready", key: WINDOW_KEY }, location.origin);
    } catch {
      /* ignore */
    }
  }
}

/* ------------------------------ memory pressure ------------------------ */
export function startDiscardTimer() {
  const tick = () => {
    const s = state;
    const now = Date.now();
    const perf = performance as Performance & { memory?: { usedJSHeapSize: number; jsHeapSizeLimit: number } };
    const pressure = perf.memory ? perf.memory.usedJSHeapSize / perf.memory.jsHeapSizeLimit > 0.8 : false;
    const idle = s.settings.discardMinutes * 60000;
    const live = s.tabs.filter((t) => !t.discarded && t.id !== s.activeId && !t.panes.some((p) => p.audible && !isInternal(p.url)));
    for (const t of live) {
      const web = t.panes.some((p) => !isInternal(p.url));
      if (!web) continue;
      if ((idle > 0 && now - t.lastActive > idle) || (pressure && now - t.lastActive > 30000)) discardTab(t.id);
    }
  };
  return setInterval(tick, 20000);
}

export function paneFavicon(p: Pane) {
  return p.favicon || (p.loading ? undefined : faviconFor(p.url));
}
export { parseUrl };
