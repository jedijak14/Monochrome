import { useEffect, useMemo, useState } from "react";
import { Icon } from "../components/Icons";
import { extractArticle, fetchSource, type Article } from "../lib/net";
import { getState, openInternal, patchPane, updateSettings, useStore } from "../lib/store";
import type { Pane, Tab } from "../lib/types";
import { hostOf } from "../lib/url";

const FONTS = { serif: 'Charter, "Iowan Old Style", "Palatino Linotype", Georgia, serif', sans: "var(--font)", mono: "var(--mono)" } as const;

export function ReaderView({ tab, pane }: { tab: Tab; pane: Pane }) {
  const s = useStore((x) => x.settings);
  const [state, setState] = useState<{ status: "loading" } | { status: "error"; msg: string } | { status: "ok"; article: Article }>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);
  const [dark, setDark] = useState(document.documentElement.getAttribute("data-theme") === "dark");

  useEffect(() => {
    const o = new MutationObserver(() => setDark(document.documentElement.getAttribute("data-theme") === "dark"));
    o.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    return () => o.disconnect();
  }, []);

  useEffect(() => {
    const c = new AbortController();
    setState({ status: "loading" });
    fetchSource(getState().settings, pane.url, c.signal).then(
      (r) => {
        if (c.signal.aborted) return;
        const a = extractArticle(r.text, r.finalUrl || pane.url);
        setState(a ? { status: "ok", article: a } : { status: "error", msg: "No article-like content was found on this page." });
      },
      (e) => !c.signal.aborted && setState({ status: "error", msg: e instanceof Error && e.name !== "TypeError" ? e.message : `${hostOf(pane.url)} doesn’t allow its content to be read cross-origin.` }),
    );
    return () => c.abort();
  }, [pane.url, attempt]);

  const tone = s.readerTone === "auto" ? (dark ? "dark" : "paper") : s.readerTone;
  const exit = () => patchPane(tab.id, pane.id, { reader: false });
  const minutes = state.status === "ok" ? Math.max(1, Math.round(state.article.words / 230)) : 0;
  const rb = tone === "dark" ? "#000" : "#fbfbfa";
  const style = useMemo(() => ({ fontFamily: FONTS[s.readerFont], fontSize: s.readerSize, lineHeight: s.readerLine, maxWidth: s.readerWidth }), [s.readerFont, s.readerSize, s.readerLine, s.readerWidth]);

  return (
    <div className="reader" data-tone={tone} style={{ ["--rb" as string]: rb }} role="region" aria-label="Reader mode">
      <div className="reader-bar">
        <button className="btn-icon" style={{ color: "inherit" }} aria-label="Exit reader mode" onClick={exit}><Icon name="x" size={16} /></button>
        <span className="lbl">Reader</span>
        {state.status === "ok" && <span className="num" style={{ fontSize: 12 }}>{minutes} min · {state.article.words.toLocaleString()} words</span>}
        <span style={{ flex: 1 }} />
        <div className="seg" role="group" aria-label="Typeface">
          {(["serif", "sans", "mono"] as const).map((f) => (
            <button key={f} aria-pressed={s.readerFont === f} onClick={() => updateSettings({ readerFont: f })}><span style={{ fontFamily: FONTS[f] }}>Aa</span></button>
          ))}
        </div>
        <div className="seg" role="group" aria-label="Text size">
          <button aria-label="Smaller text" onClick={() => updateSettings({ readerSize: Math.max(13, s.readerSize - 1) })}><Icon name="minus" size={12} /></button>
          <button aria-label="Larger text" onClick={() => updateSettings({ readerSize: Math.min(32, s.readerSize + 1) })}><Icon name="plus" size={12} /></button>
        </div>
        <div className="seg" role="group" aria-label="Line height">
          {([1.4, 1.65, 1.9] as const).map((l) => (
            <button key={l} aria-pressed={s.readerLine === l} aria-label={`Line height ${l}`} onClick={() => updateSettings({ readerLine: l })}><span className="num" style={{ fontSize: 11 }}>{l}</span></button>
          ))}
        </div>
        <div className="seg" role="group" aria-label="Column width">
          {([[560, "S"], [680, "M"], [820, "L"]] as const).map(([w, l]) => (
            <button key={w} aria-pressed={s.readerWidth === w} aria-label={`Column width ${l}`} onClick={() => updateSettings({ readerWidth: w })}>{l}</button>
          ))}
        </div>
        <div className="seg" role="group" aria-label="Tone">
          {([["auto", "Auto"], ["paper", "Paper"], ["dark", "Black"]] as const).map(([t, l]) => (
            <button key={t} aria-pressed={s.readerTone === t} onClick={() => updateSettings({ readerTone: t })}>{l}</button>
          ))}
        </div>
      </div>
      {state.status === "loading" && (
        <article style={style} aria-busy="true">
          <div className="skeleton" style={{ height: 40, width: "80%", marginBottom: 24 }} />
          {Array.from({ length: 9 }).map((_, i) => <div key={i} className="skeleton" style={{ height: 14, margin: "12px 0", width: `${70 + ((i * 29) % 30)}%` }} />)}
        </article>
      )}
      {state.status === "error" && (
        <article style={{ ...style, fontFamily: "var(--font)", fontSize: 14 }}>
          <h1 style={{ fontSize: 24 }}>Reader can’t read this page</h1>
          <p style={{ color: "var(--r-fg2)" }}>{state.msg} Reader mode fetches the page itself, so it needs either a CORS-enabled origin or a relay/tunnel configured in Settings.</p>
          <div style={{ display: "flex", gap: 8, marginTop: 16 }}>
            <button className="btn" onClick={() => setAttempt((n) => n + 1)}><Icon name="reload" size={14} /> Try again</button>
            <button className="btn" onClick={() => openInternal("settings#network")}><Icon name="settings" size={14} /> Configure relay</button>
            <button className="btn ghost" onClick={exit} style={{ color: "inherit" }}>Back to page</button>
          </div>
        </article>
      )}
      {state.status === "ok" && (
        <article style={style}>
          <h1>{state.article.title}</h1>
          <div className="byline">{[state.article.byline, state.article.site].filter(Boolean).join(" · ")}</div>
          {state.article.blocks.map((b, i) =>
            b.t === "h" ? (b.l <= 2 ? <h2 key={i}>{b.text}</h2> : <h3 key={i}>{b.text}</h3>)
            : b.t === "p" ? <p key={i}>{b.text}</p>
            : b.t === "q" ? <blockquote key={i}>{b.text}</blockquote>
            : b.t === "pre" ? <pre key={i}>{b.text}</pre>
            : b.t === "img" ? <img key={i} src={b.src} alt={b.alt} loading="lazy" referrerPolicy="no-referrer" />
            : b.ordered ? <ol key={i}>{b.items.map((t, k) => <li key={k}>{t}</li>)}</ol>
            : <ul key={i}>{b.items.map((t, k) => <li key={k}>{t}</li>)}</ul>,
          )}
        </article>
      )}
    </div>
  );
}
