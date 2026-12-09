import { useEffect, useMemo, useRef, useState } from "react";
import { cacheEntries, warm } from "../lib/dns";
import { getState, navigate, newTab, searchHistory, activate, useStore, toggleBookmark, isBookmarked } from "../lib/store";
import { NEW_TAB, SEARCH_ENGINES, hostOf, inferUrl, isInternal, parseUrl, shortLabel } from "../lib/url";
import { cx } from "../lib/util";
import { Favicon } from "./Favicon";
import { Icon } from "./Icons";
import type { Pane, Tab } from "../lib/types";

interface Row {
  kind: "go" | "search" | "tab" | "bookmark" | "history";
  url: string;
  title: string;
  tabId?: string;
}

const strip = (u: string) => u.replace(/^https?:\/\/(www\.)?/i, "");

function useRows(value: string, focused: boolean, tabId: string) {
  const history = useStore((s) => s.history);
  const bookmarks = useStore((s) => s.bookmarks);
  const tabs = useStore((s) => s.tabs);
  const engine = useStore((s) => s.settings.searchEngine);
  return useMemo(() => {
    if (!focused) return { rows: [] as Row[], completion: "" };
    const q = value.trim();
    const rows: Row[] = [];
    const seen = new Set<string>();
    const add = (r: Row) => {
      const k = r.kind + r.url;
      if (seen.has(k) || seen.has(r.url)) return;
      seen.add(k);
      if (r.kind !== "go" && r.kind !== "search") seen.add(r.url);
      rows.push(r);
    };
    // inline completion: first history/bookmark whose scheme-less URL starts with the typed text
    let completion = "";
    if (q && !/\s/.test(q)) {
      const ql = strip(q).toLowerCase();
      const pool = [...bookmarks.filter((b) => b.url).map((b) => b.url!), ...history.slice(0, 600).map((h) => h.url)];
      for (const u of pool) {
        const s = strip(u);
        if (s.toLowerCase().startsWith(ql) && s.length > ql.length) {
          const host = s.split("/")[0];
          completion = ql.includes("/") ? s : host.toLowerCase().startsWith(ql) ? host + "/" : s;
          break;
        }
      }
    }
    if (q) {
      const target = completion ? inferUrl(completion, engine) : inferUrl(q, engine);
      if (target.kind === "search") {
        const e = SEARCH_ENGINES.find((x) => x.id === engine) || SEARCH_ENGINES[0];
        add({ kind: "search", url: target.url, title: q + " — " + e.name.replace(/ \(.*\)/, "") });
      } else add({ kind: "go", url: target.url, title: completion ? strip(completion) : q });
      const ql = q.toLowerCase();
      tabs.filter((t) => t.id !== tabId).forEach((t) => {
        const p = t.panes[t.activePane] || t.panes[0];
        if (p.url !== NEW_TAB && (p.title.toLowerCase().includes(ql) || p.url.toLowerCase().includes(ql))) add({ kind: "tab", url: p.url, title: p.title, tabId: t.id });
      });
      bookmarks.filter((b) => b.type === "bookmark" && (b.title.toLowerCase().includes(ql) || b.url!.toLowerCase().includes(ql))).slice(0, 3).forEach((b) => add({ kind: "bookmark", url: b.url!, title: b.title }));
      searchHistory(q, 6).forEach((h) => add({ kind: "history", url: h.url, title: h.title }));
    } else {
      history.slice(0, 7).forEach((h) => add({ kind: "history", url: h.url, title: h.title }));
    }
    return { rows: rows.slice(0, 9), completion };
  }, [value, focused, history, bookmarks, tabs, engine, tabId]);
}

export function SiteInfo({ tab, pane }: { tab: Tab; pane: Pane }) {
  const host = hostOf(pane.url);
  const entry = cacheEntries().find((e) => e.host === host.toLowerCase() && e.key.startsWith(tab.container + "|"));
  const rows: Array<[string, string]> = [
    ["Host", host],
    ["Connection", pane.url.startsWith("https:") ? "HTTPS" + (pane.upgraded ? " (upgraded from HTTP)" : "") : "Not encrypted"],
    ["Egress", pane.egress === "direct" ? "Direct" : pane.egress === "relay" ? "HTTPS relay" : pane.egress === "tunnel" ? "DoH tunnel" : "Built-in"],
    ["Resolved", entry ? [...entry.v4, ...entry.v6].slice(0, 2).join(", ") || "—" : "—"],
    ["Resolver", entry ? `${entry.resolver} · ${entry.protocol}` : "—"],
    ["ECH", entry?.https?.ech ? "Config available" : entry ? "No HTTPS record" : "—"],
    ["Container", getState().settings.containers.find((c) => c.id === tab.container)?.name || "Default"],
  ];
  return (
    <div className="popover" style={{ left: 0, top: "calc(100% + 8px)", transformOrigin: "top left" }} role="dialog" aria-label="Connection details">
      <h4>{host}</h4>
      <p style={{ marginBottom: 8 }}>Name resolved over DNS-over-HTTPS only.</p>
      <dl style={{ margin: 0, fontSize: 12 }}>
        {rows.map(([k, v]) => (
          <div key={k} style={{ display: "flex", gap: 12, padding: "4px 0", borderTop: "1px solid var(--line)" }}>
            <dt style={{ width: 72, color: "var(--fg-3)", flex: "none" }}>{k}</dt>
            <dd className="num" style={{ margin: 0, overflowWrap: "anywhere" }}>{v}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

export function Omnibox({ tab, paneIdx, compact }: { tab: Tab; paneIdx: number; compact?: boolean }) {
  const pane = tab.panes[paneIdx] || tab.panes[0];
  const isActive = useStore((s) => s.activeId === tab.id && (s.tabs.find((t) => t.id === tab.id)?.activePane ?? 0) === paneIdx);
  const focusTick = useStore((s) => s.ui.focusUrl);
  const bookmarked = useStore((s) => isBookmarked(pane.url, s));
  const [focused, setFocused] = useState(false);
  const [value, setValue] = useState("");
  const [sel, setSel] = useState(0);
  const [info, setInfo] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const lastLen = useRef(0);
  const wrap = useRef<HTMLDivElement>(null);
  const res = useRows(value, focused, tab.id);

  const display = pane.url === NEW_TAB ? "" : pane.url;

  useEffect(() => {
    if (!focused) setValue(display);
  }, [display, focused]);

  useEffect(() => {
    if (focusTick && isActive) {
      setFocused(true);
      lastLen.current = display.length;
      setTimeout(() => {
        input.current?.focus();
        input.current?.select();
      }, 0);
    }
  }, [focusTick]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!info) return;
    const close = (e: MouseEvent) => {
      if (!wrap.current?.contains(e.target as Node)) setInfo(false);
    };
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setInfo(false);
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", esc);
    };
  }, [info]);

  // speculative: warm the resolver cache for the top suggestion
  const top = res.rows[0]?.url;
  useEffect(() => {
    if (!top || !focused) return;
    const t = setTimeout(() => {
      const p = parseUrl(top);
      if (p && /^https?:$/.test(p.protocol)) warm(p.hostname, tab.container);
    }, 120);
    return () => clearTimeout(t);
  }, [top, focused, tab.container]);

  useEffect(() => setSel(0), [value]);

  const open = (r: Row | null, newT = false) => {
    setFocused(false);
    input.current?.blur();
    if (r?.kind === "tab" && r.tabId) return activate(r.tabId);
    const target = r ? r.url : inferUrl(value, getState().settings.searchEngine).url;
    if (newT) newTab({ url: target });
    else navigate(tab.id, paneIdx, target);
  };

  const onChange = (v: string, inputType?: string) => {
    setValue(v);
    const grew = v.length > lastLen.current && inputType !== "deleteContentBackward";
    lastLen.current = v.length;
    if (grew && !/\s/.test(v) && v) {
      // inline autocomplete is applied after rows recompute (see effect below)
      pendingComplete.current = v;
    } else pendingComplete.current = "";
  };
  const pendingComplete = useRef("");
  useEffect(() => {
    const typed = pendingComplete.current;
    const el = input.current;
    if (!typed || !el || !res.completion || document.activeElement !== el) return;
    if (el.value !== typed) return;
    const stripped = strip(typed);
    if (!res.completion.toLowerCase().startsWith(stripped.toLowerCase())) return;
    // only complete when the user typed from the start of the host (no scheme) or with scheme
    const full = typed.replace(stripped, "") + res.completion;
    el.value = full;
    el.setSelectionRange(typed.length, full.length);
    pendingComplete.current = "";
  }, [res.completion, value]);

  const onKey = (e: React.KeyboardEvent<HTMLInputElement>) => {
    const n = res.rows.length;
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setSel((i) => (i + 1) % Math.max(n, 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setSel((i) => (i - 1 + Math.max(n, 1)) % Math.max(n, 1));
    } else if (e.key === "Enter") {
      e.preventDefault();
      const typedMatches = input.current && input.current.selectionStart !== input.current.selectionEnd;
      open(res.rows[typedMatches ? 0 : sel] || null, e.altKey || e.metaKey || e.ctrlKey ? true : false);
    } else if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      if (input.current && input.current.value !== display) {
        setValue(display);
      }
      input.current?.blur();
    } else if (e.key === "Backspace") lastLen.current = 0;
  };

  const p = parseUrl(pane.url.replace(/^view-source:/, ""));
  const secure = p?.protocol === "https:";
  const internal = isInternal(pane.url);
  const egressPill = pane.egress === "relay" ? "Relay" : pane.egress === "tunnel" ? "Tunnel" : "";

  const rest = p ? (p.pathname === "/" ? "" : p.pathname) + p.search + p.hash : "";

  return (
    <div className="omni-wrap" ref={wrap}>
      <div className="omni" role="search">
        {(
          <button
            className="site-btn"
            aria-label={internal ? "Built-in page" : `Connection details for ${hostOf(pane.url)}`}
            aria-expanded={info}
            onClick={() => !internal && setInfo((v) => !v)}
            tabIndex={compact ? -1 : 0}
          >
            <Icon name={focused ? "search" : internal ? "globe" : secure ? "lock" : "unlock"} size={14} />
            {!focused && egressPill && <span className="pill">{egressPill}</span>}
            {!focused && pane.ech && <span className="pill" title="Encrypted Client Hello config available">ECH</span>}
          </button>
        )}
        {focused ? (
          <input
            ref={input}
            value={value}
            aria-label={compact ? "Address for this pane" : "Address and search"}
            aria-autocomplete="both"
            aria-expanded={res.rows.length > 0}
            aria-controls="omni-list"
            role="combobox"
            autoComplete="off"
            autoCorrect="off"
            autoCapitalize="off"
            spellCheck={false}
            placeholder="Search or enter address"
            onChange={(e) => onChange(e.target.value, (e.nativeEvent as InputEvent).inputType)}
            onKeyDown={onKey}
            onBlur={() => setTimeout(() => setFocused(false), 120)}
          />
        ) : (
          <button
            className={cx("display", !display && "empty")}
            aria-label={`Address: ${display || "empty"}. Press to edit`}
            onClick={() => {
              setFocused(true);
              lastLen.current = display.length;
              setTimeout(() => {
                input.current?.focus();
                input.current?.select();
              }, 0);
            }}
            onFocus={() => {
              setFocused(true);
              setTimeout(() => {
                input.current?.focus();
                input.current?.select();
              }, 0);
            }}
          >
            {!display ? (
              "Search or enter address"
            ) : p && !internal ? (
              <>
                {!secure && <span className="scheme">{p.protocol}//</span>}
                <span className="host">{p.host.replace(/^www\./, "")}</span>
                <span className="rest">{rest}</span>
              </>
            ) : (
              <span className="host">{shortLabel(pane.url)}</span>
            )}
          </button>
        )}
        {!compact && !internal && !focused && (
          <button
            className="btn-icon"
            style={{ width: 24, height: 24 }}
            aria-label={bookmarked ? "Remove bookmark" : "Bookmark this page"}
            aria-pressed={bookmarked}
            onClick={() => toggleBookmark(pane.url, pane.title)}
          >
            <Icon name="star" size={14} fill={bookmarked} />
          </button>
        )}
      </div>
      {info && !internal && <SiteInfo tab={tab} pane={pane} />}
      {focused && res.rows.length > 0 && (
        <div className="omni-pop" id="omni-list" role="listbox" aria-label="Suggestions">
          {res.rows.map((r, i) => (
            <button
              key={r.kind + r.url + i}
              role="option"
              aria-selected={i === sel}
              className="omni-row"
              onMouseDown={(e) => e.preventDefault()}
              onMouseEnter={() => {
                setSel(i);
                const h = parseUrl(r.url);
                if (h && /^https?:$/.test(h.protocol)) warm(h.hostname, tab.container);
              }}
              onClick={() => open(r)}
            >
              {r.kind === "search" ? <Icon name="search" size={14} /> : r.kind === "tab" ? <Icon name="tab" size={14} /> : r.kind === "bookmark" ? <Icon name="star" size={14} /> : <Favicon url={r.url} size={14} />}
              <span className="t">{r.kind === "go" || r.kind === "search" ? r.title : r.title || r.url}</span>
              {(r.kind === "history" || r.kind === "bookmark" || r.kind === "tab") && <span className="u">{strip(r.url)}</span>}
              {(r.kind === "go" || r.kind === "search") && <span className="u" />}
              <span className="k">{r.kind === "go" ? "Open" : r.kind === "search" ? "Search" : r.kind === "tab" ? "Switch to tab" : r.kind === "bookmark" ? "Bookmark" : ""}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
