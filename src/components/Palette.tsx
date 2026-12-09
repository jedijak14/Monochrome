import { useEffect, useMemo, useRef, useState } from "react";
import { getCommands } from "../lib/actions";
import { activate, getState, navigate, newTab, searchHistory, setUI, useStore } from "../lib/store";
import { inferUrl, isInternal, shortLabel } from "../lib/url";
import { Favicon } from "./Favicon";
import { Icon } from "./Icons";
import { useLeaving } from "./Overlays";

interface Item {
  id: string;
  group: string;
  title: string;
  sub?: string;
  icon?: string;
  url?: string;
  shortcut?: string;
  score: number;
  run: () => void;
}

function fuzzy(q: string, text: string): number {
  if (!q) return 1;
  const t = text.toLowerCase();
  const i = t.indexOf(q);
  if (i >= 0) return 100 - Math.min(i, 50) + (i === 0 || t[i - 1] === " " ? 20 : 0) - (t.length - q.length) * 0.05;
  let ti = 0;
  let gaps = 0;
  let last = -1;
  for (const ch of q) {
    const f = t.indexOf(ch, ti);
    if (f < 0) return 0;
    if (last >= 0 && f !== last + 1) gaps++;
    last = f;
    ti = f + 1;
  }
  return Math.max(1, 40 - gaps * 4);
}

const GROUP_ORDER = ["Go", "Tabs", "Actions", "Bookmarks", "History", "Settings"];
const LIMITS: Record<string, number> = { Go: 1, Tabs: 6, Actions: 9, Bookmarks: 5, History: 6, Settings: 5 };

export function Palette() {
  const open = useStore((s) => s.ui.palette);
  const { mounted, leaving } = useLeaving(open);
  const [raw, setRaw] = useState("");
  const [sel, setSel] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const prev = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (open) {
      prev.current = document.activeElement as HTMLElement;
      setRaw("");
      setSel(0);
      setTimeout(() => input.current?.focus(), 0);
    } else prev.current?.focus?.();
  }, [open]);

  const items = useMemo<Item[]>(() => {
    if (!open) return [];
    const s = getState();
    let q = raw.trim().toLowerCase();
    let only: string | null = null;
    if (q.startsWith(">")) { only = "Actions"; q = q.slice(1).trim(); }
    else if (q.startsWith("%")) { only = "Tabs"; q = q.slice(1).trim(); }
    else if (q.startsWith("@")) { only = "Bookmarks"; q = q.slice(1).trim(); }
    else if (q.startsWith("#")) { only = "History"; q = q.slice(1).trim(); }
    const out: Item[] = [];
    let goKind = "";
    const cur = s.activeId;
    if (!only || only === "Tabs")
      for (const t of s.tabs) {
        const p = t.panes[t.activePane] || t.panes[0];
        const sc = Math.max(fuzzy(q, p.title), fuzzy(q, p.url) * 0.8);
        if (sc > 0) out.push({ id: "t" + t.id, group: "Tabs", title: p.title || "New Tab", sub: isInternal(p.url) ? "Built-in page" : shortLabel(p.url), url: p.url, score: sc + (t.id === cur ? -5 : 0), run: () => activate(t.id) });
      }
    if (!only || only === "Actions" || only === null)
      for (const c of getCommands()) {
        if (only !== "Actions" && !q) {
          if (c.group === "Settings") continue;
        }
        const sc = Math.max(fuzzy(q, c.title), c.keywords ? fuzzy(q, c.keywords) * 0.7 : 0);
        if (sc > 0) out.push({ id: "c" + c.id, group: c.group, title: c.title, icon: c.icon, shortcut: c.shortcut, score: sc, run: c.run });
      }
    if (!only || only === "Bookmarks")
      for (const b of s.bookmarks) {
        if (b.type !== "bookmark") continue;
        const sc = Math.max(fuzzy(q, b.title), fuzzy(q, b.url!) * 0.8);
        if (q ? sc > 0 : false) out.push({ id: "b" + b.id, group: "Bookmarks", title: b.title, sub: b.url!.replace(/^https?:\/\//, ""), url: b.url, score: sc, run: () => navigate(s.activeId, s.tabs.find((t) => t.id === s.activeId)!.activePane, b.url!) });
      }
    if (!only || only === "History") {
      const hs = q ? searchHistory(q, 12) : only ? s.history.slice(0, 12) : [];
      hs.forEach((h, i) => out.push({ id: "h" + h.url, group: "History", title: h.title, sub: h.url.replace(/^https?:\/\//, ""), url: h.url, score: 50 - i, run: () => navigate(s.activeId, s.tabs.find((t) => t.id === s.activeId)!.activePane, h.url) }));
    }
    if (!only && raw.trim() && !raw.trim().startsWith(">")) {
      const g = inferUrl(raw.trim(), s.settings.searchEngine);
      goKind = g.kind;
      out.push({ id: "go", group: "Go", title: g.kind === "search" ? `Search for “${raw.trim()}”` : `Go to ${raw.trim()}`, icon: g.kind === "search" ? "search" : "globe", score: 1e3, run: () => newTab({ url: g.url }) });
    }
    const by: Record<string, Item[]> = {};
    for (const it of out) (by[it.group] ||= []).push(it);
    const list: Item[] = [];
    const order = goKind === "url" ? GROUP_ORDER : [...GROUP_ORDER.slice(1), "Go"];
    for (const g of order) {
      const arr = (by[g] || []).sort((a, b) => b.score - a.score).slice(0, only ? 40 : LIMITS[g]);
      list.push(...arr);
    }
    return list;
  }, [open, raw]);

  useEffect(() => setSel(0), [raw]);
  useEffect(() => {
    listRef.current?.querySelector<HTMLElement>(`[data-i="${sel}"]`)?.scrollIntoView({ block: "nearest" });
  }, [sel]);

  if (!mounted) return null;

  const run = (it: Item | undefined) => {
    if (!it) return;
    setUI({ palette: false });
    setTimeout(it.run, 0);
  };

  let lastGroup = "";
  return (
    <div className={`scrim${leaving ? " leaving" : ""}`} onMouseDown={(e) => e.target === e.currentTarget && setUI({ palette: false })}>
      <div
        className="palette"
        role="dialog"
        aria-modal="true"
        aria-label="Command palette"
        onKeyDown={(e) => {
          if (e.key === "ArrowDown") { e.preventDefault(); setSel((i) => (i + 1) % Math.max(1, items.length)); }
          else if (e.key === "ArrowUp") { e.preventDefault(); setSel((i) => (i - 1 + Math.max(1, items.length)) % Math.max(1, items.length)); }
          else if (e.key === "Enter") { e.preventDefault(); run(items[sel]); }
          else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); setUI({ palette: false }); }
          else if (e.key === "Tab") e.preventDefault();
        }}
      >
        <div className="palette-input">
          <Icon name="search" size={16} />
          <input
            ref={input}
            value={raw}
            onChange={(e) => setRaw(e.target.value)}
            placeholder="Search tabs, history, bookmarks, actions and settings"
            aria-label="Command palette search"
            role="combobox"
            aria-expanded="true"
            aria-controls="palette-list"
            aria-activedescendant={items[sel] ? `pi-${sel}` : undefined}
            autoComplete="off"
            spellCheck={false}
          />
        </div>
        <div className="palette-list" id="palette-list" role="listbox" ref={listRef} aria-label="Results">
          {items.length === 0 && <div className="palette-empty">No results for “{raw}”</div>}
          {items.map((it, i) => {
            const head = it.group !== lastGroup ? it.group : null;
            lastGroup = it.group;
            return (
              <div key={it.id}>
                {head && head !== "Go" && <div className="p-head" role="presentation">{head}</div>}
                <button id={`pi-${i}`} data-i={i} role="option" aria-selected={i === sel} className="p-row" tabIndex={-1} onMouseMove={() => i !== sel && setSel(i)} onClick={() => run(it)}>
                  <span className="ic">{it.url ? <Favicon url={it.url} size={16} /> : <Icon name={it.icon || "command"} size={16} />}</span>
                  <span className="main">{it.title}</span>
                  {it.sub && <span className="sub">{it.sub}</span>}
                  {it.shortcut && <span className="kbd">{it.shortcut}</span>}
                </button>
              </div>
            );
          })}
        </div>
        <div className="palette-foot" aria-hidden="true">
          <span>↑↓ navigate</span><span>↵ run</span><span>esc close</span>
          <span style={{ marginLeft: "auto" }}>&gt; actions · % tabs · @ bookmarks · # history</span>
        </div>
      </div>
    </div>
  );
}
