import { useEffect, useState } from "react";
import { Icon } from "../components/Icons";
import { Empty } from "../components/ui";
import { navigate, openInternal } from "../lib/store";
import type { Tab } from "../lib/types";
import { SEARCH_ENGINES } from "../lib/url";

interface Hit {
  title: string;
  snippet: string;
  words: number;
}

export function SearchPage({ url, tab }: { url: string; tab: Tab }) {
  const q = new URLSearchParams(url.split("?")[1] || "").get("q") || "";
  const [state, setState] = useState<{ s: "loading" } | { s: "ok"; hits: Hit[] } | { s: "error"; msg: string }>({ s: "loading" });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!q) return;
    const c = new AbortController();
    setState({ s: "loading" });
    fetch(`https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(q)}&srlimit=20&srprop=snippet|wordcount&format=json&origin=*`, { signal: c.signal, credentials: "omit", referrerPolicy: "no-referrer" })
      .then((r) => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return r.json();
      })
      .then((j) => {
        const hits: Hit[] = (j.query?.search || []).map((h: { title: string; snippet: string; wordcount: number }) => ({
          title: h.title,
          snippet: new DOMParser().parseFromString(h.snippet, "text/html").body.textContent || "",
          words: h.wordcount,
        }));
        setState({ s: "ok", hits });
      })
      .catch((e) => !c.signal.aborted && setState({ s: "error", msg: navigator.onLine ? (e instanceof Error ? e.message : "Request failed") : "You’re offline" }));
    return () => c.abort();
  }, [q, attempt]);

  const others = SEARCH_ENGINES.filter((e) => e.id !== "wikipedia");

  return (
    <div className="page">
      <div className="page-inner">
        <h1>{q ? <>Results for “{q}”</> : "Search"}</h1>
        <p className="lede">Encyclopedia results, fetched in-app from Wikipedia. Pick another engine in Settings, or send this query to one below.</p>
        {!q && <Empty icon={<Icon name="search" />} title="Nothing to search for">Type in the address bar and press Enter.</Empty>}
        {q && state.s === "loading" && (
          <div aria-busy="true">
            {Array.from({ length: 6 }).map((_, i) => (
              <div key={i} style={{ padding: "12px 0" }}>
                <div className="skeleton" style={{ height: 16, width: "40%", marginBottom: 8 }} />
                <div className="skeleton" style={{ height: 12, width: "90%" }} />
              </div>
            ))}
          </div>
        )}
        {q && state.s === "error" && (
          <Empty icon={<Icon name="wifioff" />} title="Couldn’t load results">
            {state.msg}. <button className="btn sm" style={{ marginLeft: 8 }} onClick={() => setAttempt((n) => n + 1)}>Try again</button>
          </Empty>
        )}
        {q && state.s === "ok" && state.hits.length === 0 && <Empty icon={<Icon name="search" />} title={`No results for “${q}”`}>Check the spelling or try a broader query.</Empty>}
        {q && state.s === "ok" && state.hits.map((h) => (
          <button key={h.title} className="search-hit" onClick={() => navigate(tab.id, tab.activePane, `https://en.wikipedia.org/wiki/${encodeURIComponent(h.title.replace(/ /g, "_"))}`)}>
            <b>{h.title}</b>
            <small className="num">en.wikipedia.org · {h.words.toLocaleString()} words</small>
            <p>{h.snippet}…</p>
          </button>
        ))}
        {q && (
          <>
            <h2>Search elsewhere</h2>
            <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
              {others.map((e) => (
                <button key={e.id} className="btn" onClick={() => navigate(tab.id, tab.activePane, e.url.replace("%s", encodeURIComponent(q)))}>{e.name}</button>
              ))}
              <button className="btn ghost" onClick={() => openInternal("settings#general")}><Icon name="settings" size={14} /> Change default</button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
