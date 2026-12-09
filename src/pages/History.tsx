import { useMemo, useState } from "react";
import { warm } from "../lib/dns";
import { Favicon } from "../components/Favicon";
import { Icon } from "../components/Icons";
import { Empty } from "../components/ui";
import { clearHistory, navigate, newTab, getState, removeHistory, searchHistory, toast, useStore } from "../lib/store";
import { PRIVATE_WINDOW, fmtDay, fmtTime } from "../lib/util";
import { hostOf } from "../lib/url";

export function HistoryPage() {
  const history = useStore((s) => s.history);
  const [q, setQ] = useState("");
  const rows = useMemo(() => searchHistory(q, 400), [q, history]); // eslint-disable-line react-hooks/exhaustive-deps
  const groups = useMemo(() => {
    const out: Array<{ day: string; items: typeof rows }> = [];
    for (const h of rows) {
      const d = fmtDay(h.t);
      const last = out[out.length - 1];
      if (last && last.day === d) last.items.push(h);
      else out.push({ day: d, items: [h] });
    }
    return out;
  }, [rows]);

  const open = (url: string, e: React.MouseEvent) => {
    const s = getState();
    if (e.metaKey || e.ctrlKey) newTab({ url, background: true });
    else navigate(s.activeId, s.tabs.find((t) => t.id === s.activeId)!.activePane, url);
  };

  return (
    <div className="page">
      <div className="page-inner">
        <div className="page-head">
          <div>
            <h1>History</h1>
            <p className="lede" style={{ margin: 0 }}>
              {PRIVATE_WINDOW ? "Private window: nothing you visit is written to disk." : <><span className="num">{history.length.toLocaleString()}</span> pages · search matches titles, addresses and page text.</>}
            </p>
          </div>
          <button className="btn" disabled={!history.length} onClick={() => { const prev = getState().history; clearHistory(); toast("History cleared"); void prev; }}>
            <Icon name="trash" size={14} /> Clear all
          </button>
        </div>
        <div style={{ position: "relative", margin: "16px 0 8px" }}>
          <span style={{ position: "absolute", left: 10, top: 6, color: "var(--fg-3)" }}><Icon name="search" size={14} /></span>
          <input className="field" style={{ paddingLeft: 30 }} placeholder="Search history" aria-label="Search history" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        {rows.length === 0 && (
          q ? <Empty icon={<Icon name="search" />} title={`No matches for “${q}”`}>Try fewer or shorter words.</Empty>
            : <Empty icon={<Icon name="history" />} title="No history yet">Pages you visit will appear here.</Empty>
        )}
        {groups.map((g) => (
          <section key={g.day} aria-label={g.day}>
            <div className="day-h">{g.day}</div>
            {g.items.map((h) => (
              <div className="list-row" key={h.url} onMouseEnter={() => warm(hostOf(h.url))}>
                <span className="kbd num" style={{ width: 56 }}>{fmtTime(h.t).slice(0, 5)}</span>
                <Favicon url={h.url} />
                <button className="grow" style={{ textAlign: "left", minWidth: 0 }} onClick={(e) => open(h.url, e)} aria-label={`Open ${h.title}`}>
                  <span className="t">{h.title}</span>
                  <span className="u">{h.url.replace(/^https?:\/\//, "")}{h.visits > 1 ? ` · ${h.visits} visits` : ""}</span>
                </button>
                <div className="actions">
                  <button className="btn-icon" aria-label="Open in new tab" onClick={() => newTab({ url: h.url })}><Icon name="plus" size={14} /></button>
                  <button className="btn-icon" aria-label="Remove from history" onClick={() => removeHistory(h.url)}><Icon name="x" size={14} /></button>
                </div>
              </div>
            ))}
          </section>
        ))}
      </div>
    </div>
  );
}
