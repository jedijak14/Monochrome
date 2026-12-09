import { useEffect, useRef } from "react";
import { copyUrl, hardReload, openExternal, printPage, savePage, toggleFind, toggleReader, viewSource, zoomBy, MOD } from "../lib/actions";
import { go, newTab, openInternal, openMenu, openWindow, reload, setUI, stop, toggleSiteException, toggleSplit, useStore, type MenuItem } from "../lib/store";
import { hostOf, isInternal, originOf } from "../lib/url";
import { Icon } from "./Icons";
import { Omnibox } from "./Omnibox";
import { Toggle } from "./ui";
import { engine } from "../lib/filters";

function Shield() {
  const tab = useStore((s) => s.tabs.find((t) => t.id === s.activeId)!);
  const settings = useStore((s) => s.settings);
  const open = useStore((s) => s.ui.menu === "shield");
  const pane = tab.panes[Math.min(tab.activePane, tab.panes.length - 1)];
  const host = hostOf(pane.url);
  const exempt = settings.siteExceptions.includes(host);
  const total = tab.panes.reduce((n, p) => n + p.blocked + p.hidden, 0);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setUI({ menu: null });
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setUI({ menu: null });
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", esc);
    };
  }, [open]);
  const internal = isInternal(pane.url);
  return (
    <div ref={ref} style={{ position: "relative" }}>
      <button className="btn-icon" aria-label={`Content filtering: ${total} blocked on this page`} aria-expanded={open} aria-haspopup="dialog" disabled={internal} onClick={() => setUI({ menu: open ? null : "shield" })} title="Content filtering">
        <Icon name="shield" size={16} fill={settings.filtering && !exempt && !internal && total > 0} />
        {total > 0 && !internal && <span className="dot-badge">{total > 99 ? "99+" : total}</span>}
      </button>
      {open && (
        <div className="popover" style={{ right: 0, top: "calc(100% + 8px)" }} role="dialog" aria-label="Content filtering for this site">
          <div className="big">{total}</div>
          <p style={{ marginBottom: 12 }}>{pane.blocked} requests blocked · {pane.hidden} elements hidden on this page</p>
          <div className="row">
            <span>Filter {host || "this site"}</span>
            <Toggle label={`Filter ${host}`} checked={!exempt} onChange={() => { toggleSiteException(host); reload(tab.id); }} />
          </div>
          <div className="row" style={{ borderTop: "1px solid var(--line)" }}>
            <span style={{ color: "var(--fg-2)" }}>Rules loaded</span>
            <span className="num">{engine.loading ? `compiling ${Math.round(engine.progress * 100)}%` : engine.total.toLocaleString()}</span>
          </div>
          {pane.egress === "direct" && !pane.error && pane.url.startsWith("http") && (
            <p style={{ borderTop: "1px solid var(--line)", paddingTop: 8, fontSize: 11, color: "var(--fg-3)" }}>
              This page loads in a direct frame, so only navigations are filtered. Pages fetched via relay get full request and cosmetic filtering.
            </p>
          )}
          <div style={{ display: "flex", gap: 8, marginTop: 8 }}>
            <button className="btn sm" onClick={() => { setUI({ menu: null }); openInternal("settings#filters"); }}>Filter settings</button>
          </div>
        </div>
      )}
    </div>
  );
}

export function Toolbar() {
  const tab = useStore((s) => s.tabs.find((t) => t.id === s.activeId)!);
  const zoomMap = useStore((s) => s.settings.zoom);
  const idx = Math.min(tab.activePane, tab.panes.length - 1);
  const pane = tab.panes[idx];
  const internal = isInternal(pane.url);
  const zoom = zoomMap[originOf(pane.url)] ?? 1;
  const appBtn = useRef<HTMLButtonElement>(null);

  const appMenu = () => {
    const r = appBtn.current!.getBoundingClientRect();
    const items: MenuItem[] = [
      { label: "New tab", shortcut: `${MOD}T`, onSelect: () => newTab() },
      { label: "New window", shortcut: `${MOD}N`, onSelect: () => openWindow() },
      { label: "New private window", shortcut: `${MOD}⇧N`, onSelect: () => openWindow({ private: true }) },
      { separator: true },
      { label: "Bookmarks", onSelect: () => openInternal("bookmarks") },
      { label: "History", shortcut: `${MOD}Y`, onSelect: () => openInternal("history") },
      { label: "Downloads", shortcut: `${MOD}J`, onSelect: () => openInternal("downloads") },
      { label: "Network", onSelect: () => openInternal("network") },
      { separator: true },
      { label: "Find in page…", shortcut: `${MOD}F`, onSelect: toggleFind },
      { label: "Reader mode", onSelect: toggleReader, disabled: internal },
      { label: pane.url && tab.split ? "Close split view" : "Split view", shortcut: `${MOD}\\`, onSelect: () => toggleSplit(tab.id) },
      { label: "Zoom in", shortcut: `${MOD}+`, onSelect: () => zoomBy(0.1), disabled: internal },
      { label: "Zoom out", shortcut: `${MOD}−`, onSelect: () => zoomBy(-0.1), disabled: internal },
      { label: "Reset zoom", shortcut: `${MOD}0`, onSelect: () => zoomBy("reset"), disabled: internal },
      { separator: true },
      { label: "Save page as…", shortcut: `${MOD}S`, onSelect: savePage, disabled: internal },
      { label: "Print…", shortcut: `${MOD}P`, onSelect: printPage },
      { label: "View source", shortcut: `${MOD}U`, onSelect: viewSource, disabled: internal },
      { label: "Copy link", onSelect: copyUrl, disabled: internal },
      { label: "Hard reload (re-resolve DNS)", onSelect: hardReload, disabled: internal },
      { label: "Open in separate window", onSelect: openExternal, disabled: internal },
      { separator: true },
      { label: "Command palette", shortcut: `${MOD}K`, onSelect: () => setUI({ palette: true }) },
      { label: "Settings", onSelect: () => openInternal("settings") },
    ];
    openMenu(r.right - 240, r.bottom + 4, items);
  };

  const loading = pane.loading;
  const p = loading ? Math.max(pane.progress, 0.05) : pane.progress;

  return (
    <>
      <header className="toolbar" role="toolbar" aria-label="Browser toolbar">
        <button className="btn-icon" aria-label="Back" title={`Back (${MOD === "⌘" ? "⌘[" : "Alt+←"})`} disabled={pane.index === 0} onClick={() => go(tab.id, idx, -1)}><Icon name="back" size={16} /></button>
        <button className="btn-icon" aria-label="Forward" title={`Forward (${MOD === "⌘" ? "⌘]" : "Alt+→"})`} disabled={pane.index >= pane.history.length - 1} onClick={() => go(tab.id, idx, 1)}><Icon name="forward" size={16} /></button>
        <button className="btn-icon" aria-label={loading ? "Stop loading" : "Reload"} title={loading ? "Stop" : `Reload (${MOD}R)`} onClick={() => (loading ? stop(tab.id, idx) : reload(tab.id, idx))}><Icon name={loading ? "x" : "reload"} size={16} /></button>
        <Omnibox tab={tab} paneIdx={idx} />
        {zoom !== 1 && !internal && (
          <button className="btn sm ghost num" aria-label={`Zoom ${Math.round(zoom * 100)} percent. Reset`} title="Reset zoom" onClick={() => zoomBy("reset")} style={{ padding: "0 6px" }}>{Math.round(zoom * 100)}%</button>
        )}
        <button className="btn-icon" aria-label="Reader mode" aria-pressed={pane.reader} title="Reader mode" disabled={internal} onClick={toggleReader}><Icon name="reader" size={16} /></button>
        <button className="btn-icon" aria-label="Split view" aria-pressed={tab.split} title={`Split view (${MOD}\\)`} onClick={() => toggleSplit(tab.id)}><Icon name="split" size={16} /></button>
        <Shield />
        <button className="btn-icon" aria-label="Command palette" title={`Command palette (${MOD}K)`} onClick={() => setUI({ palette: true })}><Icon name="command" size={16} /></button>
        <button className="btn-icon" ref={appBtn} aria-label="Menu" aria-haspopup="menu" title="Menu" onClick={appMenu}><Icon name="dots" size={16} /></button>
      </header>
      <div className="progress" role="progressbar" aria-label="Page load progress" aria-hidden={!loading} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(p * 100)}>
        <i style={{ ["--p" as string]: p, ["--o" as string]: p > 0 ? 1 : 0, transition: p === 0 ? "opacity var(--dur) var(--ease)" : undefined }} />
      </div>
    </>
  );
}
