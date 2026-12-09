import { useEffect, useMemo, useState } from "react";
import { Icon } from "../components/Icons";
import { Empty, Setting, Toggle } from "../components/ui";
import { cacheEntries, clearDnsCache, dnsEvents, dnsLog, dnsStats, resolveHost, testResolvers, type ResolveResult } from "../lib/dns";
import { egressCounts, netEvents, reqLog } from "../lib/net";
import { getState, toast, updateSettings, useStore } from "../lib/store";
import type { Tab } from "../lib/types";
import { fmtMs, fmtTime, useEmitter } from "../lib/util";

type Sec = "overview" | "resolvers" | "lookups" | "requests" | "cache";

export function NetworkPage({ tab }: { tab: Tab }) {
  useEmitter(dnsEvents);
  useEmitter(netEvents);
  const settings = useStore((s) => s.settings);
  const [sec, setSec] = useState<Sec>("overview");
  const [, tick] = useState(0);
  const [host, setHost] = useState("");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<ResolveResult | { error: string } | null>(null);
  const [testing, setTesting] = useState(false);

  useEffect(() => {
    const t = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, []);

  const st = dnsStats();
  const totalLookups = st.hits + st.misses + st.stale + st.negHits;
  const hitRate = totalLookups ? Math.round(((st.hits + st.stale + st.negHits) / totalLookups) * 100) : 0;

  const perHost = useMemo(() => {
    const m = new Map<string, { host: string; n: number; net: number; sum: number; max: number; hits: number; last: number }>();
    for (const l of dnsLog) {
      let e = m.get(l.host);
      if (!e) m.set(l.host, (e = { host: l.host, n: 0, net: 0, sum: 0, max: 0, hits: 0, last: l.time }));
      e.n++;
      if (l.source === "network") {
        e.net++;
        e.sum += l.latency;
        e.max = Math.max(e.max, l.latency);
      } else if (l.source === "cache" || l.source === "stale") e.hits++;
    }
    return [...m.values()].sort((a, b) => b.last - a.last).slice(0, 40);
  }, [dnsLog.length, dnsLog[0]?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const re = async (h: string) => {
    setBusy(true);
    setResult(null);
    try {
      setResult(await resolveHost(h, { container: tab.container, force: true, reason: "manual re-resolve" }));
    } catch (e) {
      setResult({ error: e instanceof Error ? e.message : String(e) });
    }
    setBusy(false);
  };

  const sections: Array<[Sec, string]> = [["overview", "Overview"], ["resolvers", "Resolver pool"], ["lookups", "Lookups"], ["requests", "Requests"], ["cache", "Cache"]];
  const entries = cacheEntries();
  const now = Date.now();

  return (
    <div className="page">
      <div className="page-inner" style={{ maxWidth: 1040 }}>
        <div className="page-head">
          <div>
            <h1>Network</h1>
            <p className="lede" style={{ margin: 0 }}>Every hostname goes through DNS-over-HTTPS. The system resolver is never asked.</p>
          </div>
          <div style={{ display: "flex", gap: 8 }}>
            <button className="btn" disabled={testing} onClick={async () => { setTesting(true); await testResolvers(); setTesting(false); toast("Resolver pool tested"); }}>
              <Icon name="gauge" size={14} /> {testing ? "Testing…" : "Test pool"}
            </button>
            <button className="btn" onClick={() => { clearDnsCache(); toast("DNS cache cleared"); }}><Icon name="trash" size={14} /> Clear cache</button>
          </div>
        </div>

        <form className="card pad" style={{ display: "flex", gap: 8, marginTop: 16 }} onSubmit={(e) => { e.preventDefault(); if (host.trim()) void re(host.trim().toLowerCase()); }}>
          <input className="field" placeholder="Re-resolve a host, e.g. example.com" aria-label="Host to re-resolve" value={host} onChange={(e) => setHost(e.target.value)} spellCheck={false} />
          <button className="btn primary" type="submit" disabled={busy || !host.trim()}><Icon name="refresh" size={14} /> {busy ? "Resolving…" : "Re-resolve"}</button>
        </form>
        {result && (
          <div className="card pad" style={{ marginTop: 8 }} role="status">
            {"error" in result ? (
              <span><Icon name="alert" size={14} /> {result.error}</span>
            ) : (
              <dl style={{ margin: 0, display: "grid", gridTemplateColumns: "96px 1fr", gap: "4px 12px", fontSize: 12 }} className="num">
                <dt style={{ color: "var(--fg-3)" }}>Host</dt><dd style={{ margin: 0 }}>{result.host}{result.chain.length ? ` → ${result.chain.join(" → ")}` : ""}</dd>
                <dt style={{ color: "var(--fg-3)" }}>Answer</dt><dd style={{ margin: 0 }}>{result.negative ? (result.rcode === 3 ? "NXDOMAIN" : "NODATA") : [...result.v4, ...result.v6].join(", ")}</dd>
                <dt style={{ color: "var(--fg-3)" }}>Resolver</dt><dd style={{ margin: 0 }}>{result.resolver} · {result.protocol} · {fmtMs(result.latency)}</dd>
                <dt style={{ color: "var(--fg-3)" }}>TTL</dt><dd style={{ margin: 0 }}>{result.ttl}s</dd>
                <dt style={{ color: "var(--fg-3)" }}>HTTPS RR</dt><dd style={{ margin: 0 }}>{result.https ? `alpn=${result.https.alpn.join(",") || "—"}${result.https.ech ? " · ECH config " + result.https.ech.slice(0, 24) + "…" : " · no ECH"}` : "none (plain SNI)"}</dd>
              </dl>
            )}
          </div>
        )}

        <div className="tabs-h" role="tablist" aria-label="Network sections">
          {sections.map(([id, l]) => <button key={id} role="tab" aria-selected={sec === id} onClick={() => setSec(id)}>{l}</button>)}
        </div>

        {sec === "overview" && (
          <div style={{ marginTop: 24 }}>
            <div className="grid4">
              <div className="stat"><b>{totalLookups}</b><span>Lookups</span></div>
              <div className="stat"><b>{hitRate}%</b><span>Served from cache ({st.hits} fresh · {st.stale} stale)</span></div>
              <div className="stat"><b>{st.cacheSize}</b><span>Cached names</span></div>
              <div className="stat"><b>{st.errors}</b><span>Failed lookups</span></div>
            </div>
            <h2>Egress used</h2>
            <div className="grid4">
              {(["direct", "relay", "tunnel", "internal"] as const).map((e) => (
                <div className="stat" key={e}><b>{egressCounts[e]}</b><span style={{ textTransform: "capitalize" }}>{e === "internal" ? "Blocked / internal" : e}</span></div>
              ))}
            </div>
            <h2>Per-host lookup latency</h2>
            {perHost.length === 0 ? (
              <Empty icon={<Icon name="network" />} title="No lookups yet">Open a page and each hostname will be measured here.</Empty>
            ) : (
              <table className="table">
                <thead><tr><th>Host</th><th>Lookups</th><th>Cache hits</th><th>Avg network</th><th>Max</th><th /></tr></thead>
                <tbody>
                  {perHost.map((h) => (
                    <tr key={h.host}>
                      <td>{h.host}</td><td>{h.n}</td><td>{h.hits}</td>
                      <td>{h.net ? fmtMs(h.sum / h.net) : "—"}</td><td>{h.net ? fmtMs(h.max) : "—"}</td>
                      <td style={{ textAlign: "right" }}><button className="btn sm ghost" onClick={() => void re(h.host)}>Re-resolve</button></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            <h2>Policy</h2>
            <div className="card">
              <Setting title="Encrypted Client Hello" desc="Forward the HTTPS-record ECH config with relayed requests so the hostname stays out of the TLS handshake. Falls back to plain SNI when no HTTPS record exists.">
                <Toggle label="Encrypted Client Hello" checked={settings.echEnabled} onChange={(v) => updateSettings({ echEnabled: v })} />
              </Setting>
              <Setting title="Strict relay-only loading" desc="Never let the host browser connect to a site directly. Requires a relay or tunnel.">
                <Toggle label="Strict relay-only loading" checked={settings.relayOnly} onChange={(v) => updateSettings({ relayOnly: v })} />
              </Setting>
            </div>
          </div>
        )}

        {sec === "resolvers" && (
          <div style={{ marginTop: 24 }}>
            <table className="table">
              <thead><tr><th>Resolver</th><th>Bootstrap IP</th><th>Endpoints</th><th>Avg</th><th>Last</th><th>Queries</th><th>Wins</th><th>Status</th><th>On</th></tr></thead>
              <tbody>
                {st.health.map(({ resolver: r, h }) => (
                  <tr key={r.id}>
                    <td>{r.name}</td>
                    <td>{r.ip}</td>
                    <td>{r.jsonUrl && <span className="tag" style={{ marginRight: 4 }}>JSON</span>}{r.wireUrl && <span className="tag">Wire</span>}</td>
                    <td>{h.queries ? fmtMs(h.ewma) : "—"}</td>
                    <td>{h.last ? fmtMs(h.last) : "—"}</td>
                    <td>{h.queries}</td>
                    <td>{h.wins}</td>
                    <td title={h.lastError}>{!h.queries ? <span className="tag">Idle</span> : h.fails ? <span className="tag solid">Failing</span> : <span className="tag">OK</span>}</td>
                    <td><Toggle label={`Use ${r.name}`} checked={r.enabled} onChange={(v) => updateSettings({ resolvers: getState().settings.resolvers.map((x) => (x.id === r.id ? { ...x, enabled: v } : x)) })} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="kbd" style={{ marginTop: 12, whiteSpace: "normal" }}>
              Hedging: the fastest resolver is asked first; another is added every {settings.hedgeMs} ms (or immediately on failure). First valid answer wins and the rest are cancelled. Edit the pool in Settings → Network.
            </p>
          </div>
        )}

        {sec === "lookups" && (
          <div style={{ marginTop: 16 }}>
            {dnsLog.length === 0 ? <Empty icon={<Icon name="globe" />} title="No lookups yet" /> : (
              <table className="table">
                <thead><tr><th>Time</th><th>Host</th><th>Source</th><th>Latency</th><th>Resolver</th><th>Answer</th><th>ECH</th><th>Why</th><th /></tr></thead>
                <tbody>
                  {dnsLog.slice(0, 120).map((l) => (
                    <tr key={l.id}>
                      <td>{fmtTime(l.time)}</td>
                      <td title={l.chain.length ? "CNAME → " + l.chain.join(" → ") : undefined}>{l.host}{l.chain.length ? " ↪" : ""}</td>
                      <td><span className={`tag${l.source === "error" ? " solid" : ""}`}>{l.source}</span></td>
                      <td>{l.source === "network" ? fmtMs(l.latency) : "—"}</td>
                      <td>{l.resolver}{l.protocol !== "—" ? ` · ${l.protocol}` : ""}</td>
                      <td title={l.error}>{l.error ? l.error.slice(0, 40) : l.rcode === 3 ? "NXDOMAIN" : l.addrs[0] || "NODATA"}</td>
                      <td>{l.ech ? "yes" : "—"}</td>
                      <td>{l.reason}</td>
                      <td style={{ textAlign: "right" }}><button className="btn sm ghost" onClick={() => void re(l.host)}>Re-resolve</button></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        )}

        {sec === "requests" && (
          <div style={{ marginTop: 16 }}>
            {reqLog.length === 0 ? <Empty icon={<Icon name="network" />} title="No requests yet">Navigations and relay fetches are logged with the egress each one took.</Empty> : (
              <table className="table">
                <thead><tr><th>Time</th><th>Host</th><th>Egress</th><th>Status</th><th>Time</th><th>Note</th></tr></thead>
                <tbody>
                  {reqLog.slice(0, 150).map((r) => (
                    <tr key={r.id}>
                      <td>{fmtTime(r.time)}</td>
                      <td title={r.url}>{r.host}</td>
                      <td><span className={`tag${r.egress === "relay" || r.egress === "tunnel" ? " solid" : ""}`}>{r.egress}</span></td>
                      <td>{r.status}</td>
                      <td>{r.ms ? fmtMs(r.ms) : "—"}</td>
                      <td title={r.note}>{r.note}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        )}

        {sec === "cache" && (
          <div style={{ marginTop: 16 }}>
            {entries.length === 0 ? <Empty icon={<Icon name="globe" />} title="Cache is empty">Names are persisted so a cold start never needs a live lookup.</Empty> : (
              <table className="table">
                <thead><tr><th>Container</th><th>Host</th><th>Address</th><th>TTL left</th><th>State</th><th>ECH</th><th /></tr></thead>
                <tbody>
                  {entries.sort((a, b) => b.fetchedAt - a.fetchedAt).slice(0, 200).map((e) => {
                    const left = Math.round((e.expires - now) / 1000);
                    return (
                      <tr key={e.key}>
                        <td>{e.key.split("|")[0]}</td>
                        <td>{e.host}</td>
                        <td>{e.negative ? (e.rcode === 3 ? "NXDOMAIN" : "NODATA") : e.v4[0] || e.v6[0]}</td>
                        <td>{left > 0 ? `${left}s` : `−${-left}s`}</td>
                        <td><span className="tag">{e.negative ? "negative" : left > 0 ? "fresh" : "stale"}</span></td>
                        <td>{e.https?.ech ? "yes" : "—"}</td>
                        <td style={{ textAlign: "right" }}><button className="btn sm ghost" onClick={() => void re(e.host)}>Re-resolve</button></td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
