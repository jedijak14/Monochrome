import { useRef, useState } from "react";
import { activeDownloads, dlEvents } from "../lib/downloads";
import {
  activate, activePaneOf, closeBelow, closeOthers, closeTab, duplicateTab, getState, moveTab, moveToWindow, newGroup, newTab, openInternal, openMenu, openWindow, renameGroup, reload, reopenClosed,
  setContainer, setTabGroup, toggleGroup, toggleMute, togglePin, toggleSplit, ungroup, closeGroup, useStore, type MenuItem,
} from "../lib/store";
import type { Group, Tab } from "../lib/types";
import { PRIVATE_WINDOW, cx, prefersReducedMotion, useEmitter } from "../lib/util";
import { Favicon } from "./Favicon";
import { Icon } from "./Icons";
import { toggleSidebar } from "../lib/actions";

interface DropState {
  id: string;
  after: boolean;
}

function TabItem({ tab, active, closing, onClose, drag, setDrag, drop, setDrop, grouped, narrow }: {
  tab: Tab; active: boolean; closing: boolean; onClose: (id: string) => void; drag: string | null; setDrag: (id: string | null) => void; drop: DropState | null; setDrop: (d: DropState | null) => void; grouped: boolean; narrow: boolean;
}) {
  const pane = activePaneOf(tab);
  const loading = tab.panes.some((p) => p.loading);
  const audible = tab.panes.some((p) => p.audible);
  const containers = useStore((s) => s.settings.containers);
  const glyph = containers.find((c) => c.id === tab.container)?.glyph;
  const title = pane.title || "New Tab";

  const menu = (e: React.MouseEvent) => {
    e.preventDefault();
    const s = getState();
    const items: MenuItem[] = [
      { label: "Reload", onSelect: () => reload(tab.id) },
      { label: "Duplicate", onSelect: () => duplicateTab(tab.id) },
      { label: tab.pinned ? "Unpin tab" : "Pin tab", onSelect: () => togglePin(tab.id) },
      { label: tab.muted ? "Unmute tab" : "Mute tab", onSelect: () => toggleMute(tab.id) },
      { label: tab.split ? "Close split view" : "Open split view", onSelect: () => toggleSplit(tab.id) },
      { separator: true },
      { heading: "Group" },
      { label: "New group with tab", onSelect: () => newGroup(tab.id) },
      ...s.groups.filter((g) => g.id !== tab.groupId).map((g) => ({ label: `Add to “${g.name}”`, onSelect: () => setTabGroup(tab.id, g.id) })),
      ...(tab.groupId ? [{ label: "Remove from group", onSelect: () => setTabGroup(tab.id, null) }] : []),
      { separator: true },
      { heading: "Container" },
      ...s.settings.containers.map((c) => ({ label: c.name, checked: c.id === tab.container, onSelect: () => c.id !== tab.container && setContainer(tab.id, c.id) })),
      { separator: true },
      { label: "Move to new window", onSelect: () => moveToWindow(tab.id) },
      { separator: true },
      { label: "Close tab", shortcut: "⌘W", onSelect: () => onClose(tab.id) },
      { label: "Close other tabs", onSelect: () => closeOthers(tab.id) },
      { label: "Close tabs below", onSelect: () => closeBelow(tab.id) },
      { label: "Reopen closed tab", onSelect: reopenClosed, disabled: s.closed.length === 0 },
    ];
    openMenu(e.clientX, e.clientY, items);
  };

  const over = (e: React.DragEvent) => {
    if (!drag || drag === tab.id) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = "move";
    const r = e.currentTarget.getBoundingClientRect();
    const after = narrow || tab.pinned ? e.clientX > r.left + r.width / 2 : e.clientY > r.top + r.height / 2;
    if (!drop || drop.id !== tab.id || drop.after !== after) setDrop({ id: tab.id, after });
  };

  return (
    <div
      role="tab"
      tabIndex={active ? 0 : -1}
      aria-selected={active}
      aria-label={`${title}${tab.pinned ? ", pinned" : ""}${tab.muted ? ", muted" : audible ? ", playing audio" : ""}`}
      title={pane.url.startsWith("about:") ? title : `${title}\n${pane.url}`}
      className={cx("tab", tab.pinned && "pinned", tab.discarded && "discarded", closing && "closing", drag === tab.id && "dragging", drop?.id === tab.id && (drop.after ? "drop-after" : "drop-before"), grouped && "in-group")}
      draggable
      onDragStart={(e) => {
        e.dataTransfer.setData("text/plain", tab.id);
        e.dataTransfer.effectAllowed = "move";
        setDrag(tab.id);
      }}
      onDragEnd={() => {
        setDrag(null);
        setDrop(null);
      }}
      onDragOver={over}
      onDrop={(e) => {
        e.preventDefault();
        if (drag && drop) moveTab(drag, drop.id, drop.after);
        setDrag(null);
        setDrop(null);
      }}
      onClick={() => activate(tab.id)}
      onAuxClick={(e) => e.button === 1 && onClose(tab.id)}
      onContextMenu={menu}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          activate(tab.id);
        } else if (e.key === "Delete" || e.key === "Backspace") onClose(tab.id);
        else if (e.key === "ContextMenu" || (e.shiftKey && e.key === "F10")) {
          const r = e.currentTarget.getBoundingClientRect();
          menu({ preventDefault() {}, clientX: r.left + 16, clientY: r.bottom } as React.MouseEvent);
        }
      }}
    >
      <Favicon url={pane.url} src={pane.favicon} loading={loading} glyph={glyph} hold={tab.discarded || !!pane.error} />
      {!tab.pinned && <span className="tab-title">{title}</span>}
      {!tab.pinned && (
        <span className="tab-aux">
          {(audible || tab.muted) && (
            <button className="tab-close" style={{ opacity: 1 }} aria-label={tab.muted ? "Unmute tab" : "Mute tab"} onClick={(e) => { e.stopPropagation(); toggleMute(tab.id); }}>
              <Icon name={tab.muted ? "mute" : "volume"} size={14} />
            </button>
          )}
          {tab.split && <Icon name="split" size={14} />}
          {tab.discarded && <span title="Discarded to save memory"><Icon name="moon" size={12} /></span>}
        </span>
      )}
      {!tab.pinned && (
        <button className="tab-close" aria-label={`Close ${title}`} tabIndex={-1} onClick={(e) => { e.stopPropagation(); onClose(tab.id); }}>
          <Icon name="x" size={14} />
        </button>
      )}
    </div>
  );
}

function GroupHeader({ group, count, onDropTab }: { group: Group; count: number; onDropTab: (e: React.DragEvent) => void }) {
  const [edit, setEdit] = useState(false);
  return (
    <button
      className="group-h"
      aria-expanded={!group.collapsed}
      aria-label={`Group ${group.name}, ${count} tabs`}
      onClick={() => !edit && toggleGroup(group.id)}
      onDoubleClick={() => setEdit(true)}
      onDragOver={(e) => e.preventDefault()}
      onDrop={onDropTab}
      onContextMenu={(e) => {
        e.preventDefault();
        openMenu(e.clientX, e.clientY, [
          { label: "Rename group", onSelect: () => setEdit(true) },
          { label: group.collapsed ? "Expand group" : "Collapse group", onSelect: () => toggleGroup(group.id) },
          { label: "Ungroup", onSelect: () => ungroup(group.id) },
          { separator: true },
          { label: "Close group", onSelect: () => closeGroup(group.id) },
        ]);
      }}
    >
      <Icon name="chevDown" size={12} className="chev" />
      {edit ? (
        <input
          autoFocus
          defaultValue={group.name}
          aria-label="Group name"
          onClick={(e) => e.stopPropagation()}
          onBlur={(e) => { renameGroup(group.id, e.target.value); setEdit(false); }}
          onKeyDown={(e) => { e.stopPropagation(); if (e.key === "Enter") (e.target as HTMLInputElement).blur(); if (e.key === "Escape") setEdit(false); }}
        />
      ) : (
        <>
          <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{group.name}</span>
          <span className="n">{count}</span>
        </>
      )}
    </button>
  );
}

export function Rail() {
  const tabs = useStore((s) => s.tabs);
  const groups = useStore((s) => s.groups);
  const activeId = useStore((s) => s.activeId);
  const collapsed = useStore((s) => s.settings.railCollapsed);
  const narrow = useStore((s) => s.ui.narrow);
  const containers = useStore((s) => s.settings.containers);
  useEmitter(dlEvents);
  const [drag, setDrag] = useState<string | null>(null);
  const [drop, setDrop] = useState<DropState | null>(null);
  const [closing, setClosing] = useState<Set<string>>(new Set());
  const list = useRef<HTMLDivElement>(null);

  const onClose = (id: string) => {
    if (tabs.length === 1 || prefersReducedMotion()) return closeTab(id);
    setClosing((c) => new Set(c).add(id));
    setTimeout(() => {
      closeTab(id);
      setClosing((c) => {
        const n = new Set(c);
        n.delete(id);
        return n;
      });
    }, 150);
  };

  const pinned = tabs.filter((t) => t.pinned);
  const rest = tabs.filter((t) => !t.pinned);
  const dl = activeDownloads();

  const rendered: React.ReactNode[] = [];
  const seen = new Set<string>();
  for (const t of rest) {
    if (t.groupId && !seen.has(t.groupId)) {
      seen.add(t.groupId);
      const g = groups.find((x) => x.id === t.groupId);
      const members = rest.filter((x) => x.groupId === t.groupId);
      if (g) {
        rendered.push(
          <div key={"g" + g.id} role="group" aria-label={g.name}>
            <GroupHeader group={g} count={members.length} onDropTab={(e) => { e.preventDefault(); if (drag) setTabGroup(drag, g.id); setDrag(null); setDrop(null); }} />
            <div className="group-body" data-collapsed={g.collapsed}>
              <div>
                {members.map((m) => (
                  <TabItem key={m.id} tab={m} active={m.id === activeId} closing={closing.has(m.id)} onClose={onClose} drag={drag} setDrag={setDrag} drop={drop} setDrop={setDrop} grouped narrow={narrow} />
                ))}
              </div>
            </div>
          </div>,
        );
        continue;
      }
    }
    if (!t.groupId || !groups.some((g) => g.id === t.groupId))
      rendered.push(<TabItem key={t.id} tab={t} active={t.id === activeId} closing={closing.has(t.id)} onClose={onClose} drag={drag} setDrag={setDrag} drop={drop} setDrop={setDrop} grouped={false} narrow={narrow} />);
  }

  const onKeyNav = (e: React.KeyboardEvent) => {
    const keys = narrow ? ["ArrowLeft", "ArrowRight"] : ["ArrowUp", "ArrowDown"];
    if (!keys.includes(e.key)) return;
    const els = Array.from(list.current?.querySelectorAll<HTMLElement>('[role="tab"]') || []);
    const i = els.indexOf(document.activeElement as HTMLElement);
    if (i < 0) return;
    e.preventDefault();
    els[(i + (e.key === keys[1] ? 1 : -1) + els.length) % els.length]?.focus();
  };

  const newTabMenu = (e: React.MouseEvent) => {
    e.preventDefault();
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    openMenu(r.left, r.bottom + 4, [{ heading: "New tab in container" }, ...containers.map((c) => ({ label: c.name, onSelect: () => newTab({ container: c.id }) }))]);
  };

  return (
    <nav className="rail" aria-label="Tabs">
      <div className="rail-head">
        <button className="btn-icon" aria-label="New tab" title="New tab" onClick={() => newTab()} onContextMenu={newTabMenu}><Icon name="plus" size={16} /></button>
        {!collapsed && !narrow && <button className="btn-icon" style={{ width: 20, marginLeft: -4 }} aria-label="New tab in container…" onClick={newTabMenu}><Icon name="chevDown" size={12} /></button>}
        <span className="count num" aria-live="polite" aria-label={`${tabs.length} tabs open`} title={`${tabs.length} tabs open`}>{tabs.length}{!collapsed && !narrow ? (tabs.length === 1 ? " tab" : " tabs") : ""}</span>
        <button className="btn-icon collapse-btn" aria-label={collapsed ? "Expand tab rail" : "Collapse tab rail"} aria-pressed={collapsed} title="Toggle tab rail" onClick={toggleSidebar}><Icon name="sidebar" size={16} /></button>
      </div>
      {PRIVATE_WINDOW && (
        <div className="private-banner" title="Private window: nothing is written to disk"><Icon name="mask" size={14} /><span>Private — nothing is saved</span></div>
      )}
      <div className="rail-scroll" ref={list} role="tablist" aria-orientation={narrow ? "horizontal" : "vertical"} aria-label="Open tabs" onKeyDown={onKeyNav} onDragOver={(e) => drag && e.preventDefault()}>
        {pinned.length > 0 && (
          <>
            <div className="rail-label">Pinned</div>
            <div className="pinned-grid">
              {pinned.map((t) => <TabItem key={t.id} tab={t} active={t.id === activeId} closing={closing.has(t.id)} onClose={onClose} drag={drag} setDrag={setDrag} drop={drop} setDrop={setDrop} grouped={false} narrow={narrow} />)}
            </div>
          </>
        )}
        {rest.length > 0 && pinned.length > 0 && <div className="rail-label">Tabs</div>}
        {rendered}
      </div>
      <div className="rail-foot">
        <button className="btn-icon" aria-label="Bookmarks" title="Bookmarks" onClick={() => openInternal("bookmarks")}><Icon name="bookmark" size={16} /></button>
        <button className="btn-icon" aria-label="History" title="History" onClick={() => openInternal("history")}><Icon name="history" size={16} /></button>
        <button className="btn-icon" aria-label="Downloads" title="Downloads" onClick={() => openInternal("downloads")}><Icon name="download" size={16} />{dl > 0 && <span className="dot-badge">{dl}</span>}</button>
        <button className="btn-icon" aria-label="Network" title="Network" onClick={() => openInternal("network")}><Icon name="network" size={16} /></button>
        <button className="btn-icon" aria-label="Settings" title="Settings" onClick={() => openInternal("settings")}><Icon name="settings" size={16} /></button>
        <button className="btn-icon" aria-label="New private window" title="New private window" onClick={() => openWindow({ private: true })}><Icon name="mask" size={16} /></button>
      </div>
    </nav>
  );
}
