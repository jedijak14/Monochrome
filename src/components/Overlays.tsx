import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { warm } from "../lib/dns";
import { registry, type FindResult } from "../lib/registry";
import { activePaneOf, getState, navigate, newTab, openMenu, setUI, useStore, type MenuItem } from "../lib/store";
import { hostOf, isInternal } from "../lib/url";
import { prefersReducedMotion } from "../lib/util";
import { Favicon } from "./Favicon";
import { Icon } from "./Icons";

/** Keeps an element mounted for one animation after `open` flips to false. */
export function useLeaving(open: boolean) {
  const [mounted, setMounted] = useState(open);
  const [leaving, setLeaving] = useState(false);
  useEffect(() => {
    if (open) {
      setMounted(true);
      setLeaving(false);
      return;
    }
    if (!mounted) return;
    if (prefersReducedMotion()) {
      setMounted(false);
      return;
    }
    setLeaving(true);
    const t = setTimeout(() => {
      setMounted(false);
      setLeaving(false);
    }, 150);
    return () => clearTimeout(t);
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  return { mounted: mounted || open, leaving };
}

export function ContextMenu() {
  const ctx = useStore((s) => s.ui.ctx);
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ x: 0, y: 0 });
  const prev = useRef<HTMLElement | null>(null);

  useLayoutEffect(() => {
    if (!ctx || !ref.current) return;
    const r = ref.current.getBoundingClientRect();
    setPos({ x: Math.max(8, Math.min(ctx.x, innerWidth - r.width - 8)), y: Math.max(8, Math.min(ctx.y, innerHeight - r.height - 8)) });
  }, [ctx]);

  useEffect(() => {
    if (!ctx) return;
    prev.current = document.activeElement as HTMLElement;
    const items = () => Array.from(ref.current?.querySelectorAll<HTMLButtonElement>("button.item:not(:disabled)") || []);
    setTimeout(() => items()[0]?.focus(), 0);
    const close = (e: Event) => {
      if (e.type === "mousedown" && ref.current?.contains(e.target as Node)) return;
      setUI({ ctx: null });
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        setUI({ ctx: null });
      } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        const els = items();
        const i = els.indexOf(document.activeElement as HTMLButtonElement);
        els[(i + (e.key === "ArrowDown" ? 1 : -1) + els.length) % els.length]?.focus();
      }
    };
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", key, true);
    window.addEventListener("blur", close);
    window.addEventListener("resize", close);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", key, true);
      window.removeEventListener("blur", close);
      window.removeEventListener("resize", close);
      prev.current?.focus?.();
    };
  }, [ctx]);

  if (!ctx) return null;
  return (
    <div ref={ref} className="menu" role="menu" style={{ left: pos.x, top: pos.y }} onContextMenu={(e) => e.preventDefault()}>
      {ctx.items.map((it: MenuItem, i) =>
        it.separator ? <div className="sep" key={i} role="separator" /> : it.heading ? <div className="head" key={i}>{it.heading}</div> : (
          <button key={i} role={it.checked !== undefined ? "menuitemcheckbox" : "menuitem"} aria-checked={it.checked} className={`item${it.danger ? " danger" : ""}`} disabled={it.disabled} onClick={() => { setUI({ ctx: null }); it.onSelect?.(); }}>
            <span className="check">{it.checked && <Icon name="check" size={14} />}</span>
            <span>{it.label}</span>
            {it.shortcut && <span className="kbd">{it.shortcut}</span>}
          </button>
        ),
      )}
    </div>
  );
}

export function Toast() {
  const t = useStore((s) => s.ui.toast);
  if (!t) return null;
  return (
    <div className="toast" role="status" aria-live="polite" key={t.id}>
      <span>{t.text}</span>
      {t.action && <button onClick={() => { t.action!.run(); setUI({ toast: null }); }}>{t.action.label}</button>}
    </div>
  );
}

export function FindBar() {
  const open = useStore((s) => s.ui.find);
  const { mounted, leaving } = useLeaving(open);
  const tab = useStore((s) => s.tabs.find((t) => t.id === s.activeId)!);
  const pane = activePaneOf(tab);
  const [q, setQ] = useState("");
  const [res, setRes] = useState<FindResult>({ count: 0, index: 0, supported: true });
  const input = useRef<HTMLInputElement>(null);
  const seq = useRef(0);

  const run = async (query: string, dir: 1 | -1, fresh: boolean) => {
    const c = registry.get(pane.id);
    const n = ++seq.current;
    if (!c) return setRes({ count: 0, index: 0, supported: false });
    const r = await c.find(query, dir, fresh);
    if (n === seq.current) setRes(r);
  };

  useEffect(() => {
    if (open) {
      setTimeout(() => {
        input.current?.focus();
        input.current?.select();
      }, 0);
      if (q) void run(q, 1, true);
    } else {
      registry.get(pane.id)?.clearFind();
      setRes({ count: 0, index: 0, supported: true });
    }
  }, [open, pane.id]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!open) return;
    const t = setTimeout(() => void run(q, 1, true), 60);
    return () => clearTimeout(t);
  }, [q]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!mounted) return null;
  return (
    <div className={`find${leaving ? " leaving" : ""}`} role="search" aria-label="Find in page">
      <Icon name="search" size={14} />
      <input
        ref={input}
        value={q}
        placeholder="Find in page"
        aria-label="Find in page"
        onChange={(e) => setQ(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            void run(q, e.shiftKey ? -1 : 1, false);
          } else if (e.key === "Escape") {
            e.preventDefault();
            e.stopPropagation();
            setUI({ find: false });
          }
        }}
      />
      <span className="cnt num" aria-live="polite">
        {!res.supported ? "Not available in this frame" : q ? (res.count ? `${res.index} / ${res.count}` : "No matches") : ""}
      </span>
      <button className="btn-icon" aria-label="Previous match" disabled={!res.count} onClick={() => void run(q, -1, false)}><Icon name="up" size={14} /></button>
      <button className="btn-icon" aria-label="Next match" disabled={!res.count} onClick={() => void run(q, 1, false)}><Icon name="down" size={14} /></button>
      <button className="btn-icon" aria-label="Close find bar" onClick={() => setUI({ find: false })}><Icon name="x" size={14} /></button>
    </div>
  );
}

export function StatusStrip() {
  const hover = useStore((s) => s.ui.hover);
  const tab = useStore((s) => s.tabs.find((t) => t.id === s.activeId)!);
  const pane = activePaneOf(tab);
  const text = hover || (pane.loading ? pane.phase : "");
  const show = !!text;
  const [last, setLast] = useState("");
  useEffect(() => {
    if (text) setLast(text);
  }, [text]);
  return (
    <div className="status" data-show={show} role="status" aria-live="off">
      {!hover && pane.loading && <span className="bar" style={{ ["--p" as string]: pane.progress }}><i /></span>}
      <span>{text || last}</span>
    </div>
  );
}

export function BookmarksBar() {
  const nodes = useStore((s) => s.bookmarks);
  const items = nodes.filter((n) => n.parentId === "bar");
  const open = (url: string, e: React.MouseEvent) => {
    if (e.metaKey || e.ctrlKey || e.button === 1) newTab({ url, background: true });
    else {
      const s = getState();
      navigate(s.activeId, s.tabs.find((t) => t.id === s.activeId)!.activePane, url);
    }
  };
  const folderItems = (id: string): MenuItem[] => {
    const kids = nodes.filter((n) => n.parentId === id);
    if (!kids.length) return [{ label: "Empty", disabled: true }];
    return kids.map((k) => (k.type === "folder" ? { label: k.title + " ▸", onSelect: () => { const r = { x: innerWidth / 2, y: 120 }; openMenu(r.x, r.y, folderItems(k.id)); } } : { label: k.title, onSelect: () => navigate(getState().activeId, 0, k.url!) }));
  };
  return (
    <div className="bmbar" role="toolbar" aria-label="Bookmarks bar">
      {items.length === 0 && <span className="bm-empty">Bookmarks you add with ⌘D appear here.</span>}
      {items.map((b) =>
        b.type === "folder" ? (
          <button key={b.id} className="bm" onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); openMenu(r.left, r.bottom + 4, folderItems(b.id)); }}>
            <Icon name="folder" size={14} /><span>{b.title}</span>
          </button>
        ) : (
          <button key={b.id} className="bm" title={b.url} onClick={(e) => open(b.url!, e)} onAuxClick={(e) => e.button === 1 && open(b.url!, e)} onMouseEnter={() => !isInternal(b.url!) && warm(hostOf(b.url!), getState().tabs.find((t) => t.id === getState().activeId)?.container)}>
            <Favicon url={b.url!} size={14} /><span>{b.title}</span>
          </button>
        ),
      )}
    </div>
  );
}
