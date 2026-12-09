import { useState } from "react";
import { Favicon } from "../components/Favicon";
import { Icon } from "../components/Icons";
import { Empty } from "../components/ui";
import { addFolder, getState, navigate, newTab, removeNode, updateNode, useStore } from "../lib/store";
import type { BNode } from "../lib/types";

export function BookmarksPage() {
  const nodes = useStore((s) => s.bookmarks);
  const [editing, setEditing] = useState<string | null>(null);
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const folders = nodes.filter((n) => n.type === "folder");
  const count = nodes.filter((n) => n.type === "bookmark").length;

  const open = (url: string, e: React.MouseEvent) => {
    const s = getState();
    if (e.metaKey || e.ctrlKey) newTab({ url, background: true });
    else navigate(s.activeId, s.tabs.find((t) => t.id === s.activeId)!.activePane, url);
  };

  const pathOf = (f: BNode) => {
    const parts: string[] = [];
    let cur: BNode | undefined = f;
    while (cur) {
      parts.unshift(cur.title);
      cur = nodes.find((n) => n.id === cur!.parentId);
    }
    return parts.join(" / ");
  };

  const renderFolder = (f: BNode, depth: number): React.ReactNode => {
    const children = nodes.filter((n) => n.parentId === f.id).sort((a, b) => (a.type === b.type ? a.created - b.created : a.type === "folder" ? -1 : 1));
    const closed = collapsed.has(f.id);
    const root = f.parentId === null;
    return (
      <section key={f.id} style={{ marginLeft: depth * 16 }} aria-label={f.title}>
        <div className="list-row" style={{ minHeight: 36 }}>
          <button className="btn-icon" style={{ width: 20, height: 20 }} aria-label={closed ? "Expand folder" : "Collapse folder"} aria-expanded={!closed} onClick={() => setCollapsed((c) => { const n = new Set(c); n.has(f.id) ? n.delete(f.id) : n.add(f.id); return n; })}>
            <Icon name={closed ? "chevRight" : "chevDown"} size={14} />
          </button>
          <Icon name="folder" size={16} />
          {editing === f.id ? (
            <input className="field" autoFocus defaultValue={f.title} style={{ height: 24 }} aria-label="Folder name" onBlur={(e) => { updateNode(f.id, { title: e.target.value.trim() || f.title }); setEditing(null); }} onKeyDown={(e) => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); if (e.key === "Escape") setEditing(null); }} />
          ) : (
            <span className="grow" style={{ fontWeight: 600 }}>{f.title} <span className="kbd num" style={{ fontWeight: 400 }}>{children.length}</span></span>
          )}
          <div className="actions">
            <button className="btn-icon" aria-label="New subfolder" onClick={() => { const id = addFolder("New Folder", f.id); setEditing(id); setCollapsed((c) => { const n = new Set(c); n.delete(f.id); return n; }); }}><Icon name="plus" size={14} /></button>
            {!root && <button className="btn-icon" aria-label="Rename folder" onClick={() => setEditing(f.id)}><Icon name="edit" size={14} /></button>}
            {!root && <button className="btn-icon" aria-label="Delete folder" onClick={() => removeNode(f.id)}><Icon name="trash" size={14} /></button>}
          </div>
        </div>
        {!closed && (
          <div>
            {children.length === 0 && <div className="bm-empty" style={{ padding: "4px 0 8px 52px" }}>Empty</div>}
            {children.map((n) =>
              n.type === "folder" ? renderFolder(n, depth + 1) : (
                <div className="list-row" key={n.id} style={{ marginLeft: 28 }}>
                  <Favicon url={n.url!} />
                  {editing === n.id ? (
                    <input className="field" autoFocus defaultValue={n.title} style={{ height: 24 }} aria-label="Bookmark title" onBlur={(e) => { updateNode(n.id, { title: e.target.value.trim() || n.title }); setEditing(null); }} onKeyDown={(e) => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); if (e.key === "Escape") setEditing(null); }} />
                  ) : (
                    <button className="grow" style={{ textAlign: "left" }} onClick={(e) => open(n.url!, e)}>
                      <span className="t">{n.title}</span>
                      <span className="u">{n.url!.replace(/^https?:\/\//, "")}</span>
                    </button>
                  )}
                  <div className="actions">
                    <select className="field" style={{ width: 120, height: 24 }} aria-label={`Move ${n.title} to folder`} value={n.parentId || ""} onChange={(e) => updateNode(n.id, { parentId: e.target.value })}>
                      {folders.map((x) => <option key={x.id} value={x.id}>{pathOf(x)}</option>)}
                    </select>
                    <button className="btn-icon" aria-label="Rename bookmark" onClick={() => setEditing(n.id)}><Icon name="edit" size={14} /></button>
                    <button className="btn-icon" aria-label="Delete bookmark" onClick={() => removeNode(n.id)}><Icon name="trash" size={14} /></button>
                  </div>
                </div>
              ),
            )}
          </div>
        )}
      </section>
    );
  };

  return (
    <div className="page">
      <div className="page-inner">
        <div className="page-head">
          <div>
            <h1>Bookmarks</h1>
            <p className="lede" style={{ margin: 0 }}><span className="num">{count}</span> saved · the Bookmarks Bar folder appears under the toolbar (⇧⌘B).</p>
          </div>
          <button className="btn" onClick={() => setEditing(addFolder("New Folder", "other"))}><Icon name="folder" size={14} /> New folder</button>
        </div>
        <div style={{ marginTop: 24 }}>
          {count === 0 && <Empty icon={<Icon name="star" />} title="No bookmarks yet">Press ⌘D on any page to save it. Everything you save lands in the Bookmarks Bar.</Empty>}
          {nodes.filter((n) => n.parentId === null).map((f) => renderFolder(f, 0))}
        </div>
      </div>
    </div>
  );
}
