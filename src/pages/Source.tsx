import { useEffect, useState } from "react";
import { Icon } from "../components/Icons";
import { fetchSource } from "../lib/net";
import { getState, openInternal } from "../lib/store";
import { hostOf } from "../lib/url";

export function SourceView({ url }: { url: string }) {
  const [state, setState] = useState<{ status: "loading" } | { status: "error"; msg: string } | { status: "ok"; lines: string[]; via: string }>({ status: "loading" });
  const [limit, setLimit] = useState(2500);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const c = new AbortController();
    setState({ status: "loading" });
    fetchSource(getState().settings, url, c.signal).then(
      (r) => !c.signal.aborted && setState({ status: "ok", lines: r.text.split(/\r?\n/), via: r.egress }),
      (e) => !c.signal.aborted && setState({ status: "error", msg: e instanceof Error ? e.message : String(e) }),
    );
    return () => c.abort();
  }, [url, attempt]);

  if (state.status === "loading")
    return (
      <div className="page"><div className="page-inner">
        <div className="skeleton" style={{ height: 14, width: "40%", marginBottom: 16 }} />
        {Array.from({ length: 14 }).map((_, i) => <div key={i} className="skeleton" style={{ height: 12, margin: "8px 0", width: `${55 + ((i * 37) % 40)}%` }} />)}
      </div></div>
    );

  if (state.status === "error")
    return (
      <div className="interstitial" role="alert">
        <div className="box">
          <div className="badge"><Icon name="code" size={22} /></div>
          <h1>Source isn’t readable</h1>
          <p>{hostOf(url)} doesn’t allow its HTML to be read cross-origin, and no relay or tunnel is configured to fetch it on your behalf. Direct frames render fine; reading their source needs an egress path.</p>
          <dl className="meta"><div><dt>Address</dt><dd className="num">{url}</dd></div><div><dt>Reason</dt><dd>{state.msg}</dd></div></dl>
          <div className="actions">
            <button className="btn primary" onClick={() => setAttempt((n) => n + 1)}><Icon name="reload" size={14} /> Try again</button>
            <button className="btn" onClick={() => openInternal("settings#network")}><Icon name="settings" size={14} /> Configure relay</button>
          </div>
        </div>
      </div>
    );

  const shown = state.lines.slice(0, limit);
  return (
    <div className="source" role="region" aria-label={`Source of ${url}`}>
      <pre>
        {shown.map((l, i) => (
          <div className="ln" key={i}><span>{i + 1}</span><span>{l || " "}</span></div>
        ))}
      </pre>
      {state.lines.length > limit && (
        <div style={{ padding: 16 }}>
          <button className="btn" onClick={() => setLimit((n) => n + 5000)}>Show {Math.min(5000, state.lines.length - limit).toLocaleString()} more lines of {state.lines.length.toLocaleString()}</button>
        </div>
      )}
    </div>
  );
}
