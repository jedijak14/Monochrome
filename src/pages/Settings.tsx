import { useState } from "react";
import { Icon, ContainerGlyph } from "../components/Icons";
import { Seg, Setting, Toggle } from "../components/ui";
import { exportSettingsFile, getCommands, importSettingsFile, setTheme } from "../lib/actions";
import { DEFAULT_RESOLVERS, clearDnsCache, type ResolverCfg } from "../lib/dns";
import { filterEvents, engine } from "../lib/filters";
import { clearHistory, navigate, toast, toggleSiteException, updateSettings, useStore } from "../lib/store";
import { DEFAULT_SETTINGS, type Container, type Glyph, type Tab } from "../lib/types";
import { SEARCH_ENGINES } from "../lib/url";
import { PRIVATE_WINDOW, uid, useEmitter } from "../lib/util";

const SECTIONS: Array<[string, string]> = [
  ["general", "General"], ["privacy", "Privacy"], ["network", "Network"], ["filters", "Filters"], ["containers", "Containers"], ["shortcuts", "Shortcuts"], ["about", "Capabilities"],
];

const WORKER = `export default {
  async fetch(req) {
    const target = new URL(req.url).searchParams.get("url");
    if (!target) return new Response("missing ?url=", { status: 400 });
    const r = await fetch(target, {
      redirect: "follow",
      headers: { accept: req.headers.get("accept") || "text/html,*/*" },
    });
    const h = new Headers(r.headers);
    h.set("access-control-allow-origin", "*");
    h.set("access-control-expose-headers", "x-final-url");
    h.set("x-final-url", r.url);
    for (const k of ["content-security-policy", "x-frame-options", "set-cookie"]) h.delete(k);
    return new Response(r.body, { status: r.status, headers: h });
  },
};`;

const isIpHost = (u: string) => {
  try {
    const h = new URL(u).hostname.replace(/^\[|\]$/g, "");
    return /^\d{1,3}(\.\d{1,3}){3}$/.test(h) || h.includes(":");
  } catch {
    return false;
  }
};

function Resolvers() {
  const s = useStore((x) => x.settings);
  const [name, setName] = useState("");
  const [wire, setWire] = useState("");
  const [json, setJson] = useState("");
  const set = (resolvers: ResolverCfg[]) => updateSettings({ resolvers });
  const add = () => {
    const w = wire.trim();
    const j = json.trim();
    if (!w && !j) return toast("Enter a wireformat or JSON endpoint");
    if ((w && !isIpHost(w)) || (j && !isIpHost(j))) return toast("Endpoints must use an IP address — resolvers are bootstrapped by IP, never by hostname");
    const host = new URL(w || j).hostname.replace(/^\[|\]$/g, "");
    set([...s.resolvers, { id: uid(), name: name.trim() || host, ip: host, wireUrl: w || undefined, jsonUrl: j || undefined, enabled: true }]);
    setName(""); setWire(""); setJson("");
  };
  return (
    <>
      <div className="card" style={{ padding: 0 }}>
        {s.resolvers.map((r) => (
          <div key={r.id} className="setting" style={{ padding: "8px 16px", alignItems: "flex-start" }}>
            <div className="l" style={{ minWidth: 0 }}>
              <b>{r.name}</b>
              <small className="mono" style={{ wordBreak: "break-all" }}>
                {r.wireUrl && <>wire {r.wireUrl}<br /></>}{r.jsonUrl && <>json {r.jsonUrl}</>}
              </small>
            </div>
            <div className="r">
              <Toggle label={`Use ${r.name}`} checked={r.enabled} onChange={(v) => set(s.resolvers.map((x) => (x.id === r.id ? { ...x, enabled: v } : x)))} />
              <button className="btn-icon" aria-label={`Remove ${r.name}`} onClick={() => set(s.resolvers.filter((x) => x.id !== r.id))}><Icon name="trash" size={14} /></button>
            </div>
          </div>
        ))}
        {s.resolvers.length === 0 && <div className="bm-empty" style={{ padding: 16 }}>No resolvers — every lookup will fail. Add one below or restore defaults.</div>}
      </div>
      <div className="card pad" style={{ marginTop: 8, display: "grid", gap: 8 }}>
        <b style={{ fontWeight: 500 }}>Add resolver</b>
        <input className="field" placeholder="Name (optional)" aria-label="Resolver name" value={name} onChange={(e) => setName(e.target.value)} />
        <input className="field mono" placeholder="Wireformat endpoint, e.g. https://94.140.14.14/dns-query" aria-label="Wireformat endpoint" value={wire} onChange={(e) => setWire(e.target.value)} spellCheck={false} />
        <input className="field mono" placeholder="JSON endpoint (optional), e.g. https://94.140.14.14/resolve" aria-label="JSON endpoint" value={json} onChange={(e) => setJson(e.target.value)} spellCheck={false} />
        <div style={{ display: "flex", gap: 8 }}>
          <button className="btn primary" onClick={add}><Icon name="plus" size={14} /> Add</button>
          <button className="btn" onClick={() => set(DEFAULT_RESOLVERS)}>Restore defaults</button>
        </div>
      </div>
    </>
  );
}

function General() {
  const s = useStore((x) => x.settings);
  const eng = SEARCH_ENGINES.find((e) => e.id === s.searchEngine);
  return (
    <div className="card">
      <Setting title="Theme" desc="Paper-white or true-black. “System” follows your OS."><Seg label="Theme" value={s.theme} options={[["system", "System"], ["light", "Light"], ["dark", "Dark"]]} onChange={setTheme} /></Setting>
      <Setting title="On startup" desc="Restore reopens your last session, loading only the active tab until you visit the rest.">
        <Seg label="On startup" value={s.startup} options={[["restore", "Last session"], ["blank", "Blank tab"]]} onChange={(startup) => updateSettings({ startup })} />
      </Setting>
      <Setting title="Search engine" desc={eng?.note || "Used when the address bar input isn’t a web address."}>
        <select className="field" style={{ width: 220 }} aria-label="Search engine" value={s.searchEngine} onChange={(e) => updateSettings({ searchEngine: e.target.value })}>
          {SEARCH_ENGINES.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}
        </select>
      </Setting>
      <Setting title="Bookmarks bar"><Toggle label="Bookmarks bar" checked={s.showBookmarksBar} onChange={(v) => updateSettings({ showBookmarksBar: v })} /></Setting>
      <Setting title="Collapse tab rail to icons"><Toggle label="Collapse tab rail" checked={s.railCollapsed} onChange={(v) => updateSettings({ railCollapsed: v })} /></Setting>
      <Setting title="Discard idle tabs" desc="Free a tab’s page after it has been in the background this long, or sooner under memory pressure. 0 turns idle discard off.">
        <input className="field num" type="number" min={0} max={240} style={{ width: 72 }} aria-label="Minutes before discarding idle tabs" value={s.discardMinutes} onChange={(e) => updateSettings({ discardMinutes: Math.max(0, Math.min(240, Number(e.target.value) || 0)) })} />
        <span className="kbd">min</span>
      </Setting>
      <Setting title="Settings file" desc="Everything on these pages, plus bookmarks, as JSON.">
        <button className="btn" onClick={exportSettingsFile}><Icon name="download" size={14} /> Export</button>
        <button className="btn" onClick={importSettingsFile}><Icon name="plus" size={14} /> Import</button>
      </Setting>
      <Setting title="Reset settings" desc="Restores defaults. Bookmarks and history are kept.">
        <button className="btn" onClick={() => { updateSettings({ ...DEFAULT_SETTINGS }); toast("Settings reset"); }}>Reset</button>
      </Setting>
    </div>
  );
}

function Privacy() {
  const s = useStore((x) => x.settings);
  const t = (k: keyof typeof s, label: string) => <Toggle label={label} checked={s[k] as boolean} onChange={(v) => updateSettings({ [k]: v })} />;
  return (
    <>
      <div className="card">
        <Setting title="HTTPS-Only" desc="Upgrade every http:// address. If the secure connection fails, you get a hard-fail page — never a silent downgrade. Local addresses are exempt.">{t("httpsOnly", "HTTPS-Only")}</Setting>
        <Setting title="Trim referrers to origin" desc="Sites only learn your origin, never the full path you came from. Applied to frames and relay-rendered pages.">{t("trimReferrer", "Trim referrers")}</Setting>
        <Setting title="Block third-party cookies" desc="Container tabs load in credentialless frames where the engine supports them, and relay pages are fetched with credentials omitted.">{t("blockThirdPartyCookies", "Block third-party cookies")}</Setting>
        <Setting title="WebRTC IP-leak guard" desc="Forces relay-only ICE candidates in documents this browser renders itself.">{t("webrtcGuard", "WebRTC guard")}</Setting>
        <Setting title="Content filtering" desc="EasyList, EasyPrivacy and the first-party cosmetic ruleset. Manage lists in Filters.">{t("filtering", "Content filtering")}</Setting>
      </div>
      <h2>Data</h2>
      <div className="card">
        <Setting title="Browsing history" desc={PRIVATE_WINDOW ? "This is a private window; nothing is stored." : "Stored on this device only."}>
          <button className="btn" disabled={PRIVATE_WINDOW} onClick={() => { clearHistory(); toast("History cleared"); }}>Clear</button>
        </Setting>
        <Setting title="DNS cache" desc="Forget every resolved name, including the persisted copy."><button className="btn" onClick={() => { clearDnsCache(); toast("DNS cache cleared"); }}>Clear</button></Setting>
      </div>
    </>
  );
}

function Network() {
  const s = useStore((x) => x.settings);
  const move = (i: number, d: number) => {
    const o = [...s.egressOrder];
    const j = i + d;
    if (j < 0 || j >= o.length) return;
    [o[i], o[j]] = [o[j], o[i]];
    updateSettings({ egressOrder: o });
  };
  const bad = (u: string) => u.trim() && !/^https:\/\//i.test(u.trim());
  return (
    <>
      <h2 style={{ marginTop: 0 }}>Resolver pool</h2>
      <Resolvers />
      <div className="card" style={{ marginTop: 8 }}>
        <Setting title="Hedge delay" desc="Wait this long for the fastest resolver before also asking the next one. First answer wins.">
          <input className="field num" type="number" min={50} max={2000} step={50} style={{ width: 88 }} aria-label="Hedge delay in milliseconds" value={s.hedgeMs} onChange={(e) => updateSettings({ hedgeMs: Math.max(50, Math.min(2000, Number(e.target.value) || 400)) })} /><span className="kbd">ms</span>
        </Setting>
        <Setting title="Encrypted Client Hello" desc="Use the HTTPS record’s ECH config for relayed requests."><Toggle label="ECH" checked={s.echEnabled} onChange={(v) => updateSettings({ echEnabled: v })} /></Setting>
      </div>
      <h2>Alternate egress</h2>
      <div className="card pad" style={{ display: "grid", gap: 12 }}>
        <label style={{ display: "grid", gap: 4 }}>
          <b style={{ fontWeight: 500 }}>HTTPS relay endpoint</b>
          <input className="field mono" placeholder="https://relay.example.com/fetch  (receives ?url=…)" value={s.relayUrl} onChange={(e) => updateSettings({ relayUrl: e.target.value })} spellCheck={false} aria-invalid={!!bad(s.relayUrl)} />
          {bad(s.relayUrl) && <small style={{ color: "var(--fg)" }}>The relay must use https://</small>}
          <small style={{ color: "var(--fg-2)" }}>Used after {s.retryCount} failed TCP/TLS attempts. The relay receives the resolved IPs and ECH config as X-Resolved-IP and X-ECH-Config headers.</small>
        </label>
        <label style={{ display: "grid", gap: 4 }}>
          <b style={{ fontWeight: 500 }}>DoH-tunneled CONNECT proxy</b>
          <input className="field mono" placeholder="https://proxy.example.com/connect  (receives a JSON CONNECT request)" value={s.tunnelUrl} onChange={(e) => updateSettings({ tunnelUrl: e.target.value })} spellCheck={false} aria-invalid={!!bad(s.tunnelUrl)} />
          {bad(s.tunnelUrl) && <small>The proxy must use https://</small>}
          <small style={{ color: "var(--fg-2)" }}>Second fallback. Receives host, port and our DoH-resolved addresses so it never resolves the name itself.</small>
        </label>
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <b style={{ fontWeight: 500 }}>Fallback order</b>
          {s.egressOrder.map((e, i) => (
            <span key={e} className="tag" style={{ display: "inline-flex", alignItems: "center", gap: 4, height: 24 }}>
              {i + 1}. {e}
              <button className="btn-icon" style={{ width: 18, height: 18 }} aria-label={`Move ${e} earlier`} disabled={i === 0} onClick={() => move(i, -1)}><Icon name="up" size={12} /></button>
              <button className="btn-icon" style={{ width: 18, height: 18 }} aria-label={`Move ${e} later`} disabled={i === s.egressOrder.length - 1} onClick={() => move(i, 1)}><Icon name="down" size={12} /></button>
            </span>
          ))}
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <b style={{ fontWeight: 500 }}>Attempts before failover</b>
          <input className="field num" type="number" min={1} max={6} style={{ width: 64 }} aria-label="Attempts before failover" value={s.retryCount} onChange={(e) => updateSettings({ retryCount: Math.max(1, Math.min(6, Number(e.target.value) || 3)) })} />
        </div>
        <Setting title="Strict relay-only loading" desc="Never let the host browser connect to a site on its own. Every page is fetched through the relay or tunnel."><Toggle label="Strict relay-only" checked={s.relayOnly} onChange={(v) => updateSettings({ relayOnly: v })} /></Setting>
        <details>
          <summary style={{ height: 28, display: "flex", alignItems: "center" }}>Sample relay (Cloudflare Worker)</summary>
          <pre className="mono" style={{ margin: "8px 0", padding: 12, border: "1px solid var(--line)", borderRadius: 8, overflow: "auto", userSelect: "text" }}>{WORKER}</pre>
          <button className="btn sm" onClick={() => navigator.clipboard?.writeText(WORKER).then(() => toast("Worker code copied"), () => toast("Couldn’t access the clipboard"))}><Icon name="copy" size={12} /> Copy</button>
        </details>
      </div>
    </>
  );
}

function Filters() {
  useEmitter(filterEvents);
  const s = useStore((x) => x.settings);
  const [custom, setCustom] = useState(s.customRules);
  const [ex, setEx] = useState("");
  const [testUrl, setTestUrl] = useState("");
  const [testPage, setTestPage] = useState("");
  const res = testUrl.trim() ? engine.check(testUrl.trim(), { pageUrl: testPage.trim() || undefined, type: "script" }) : null;
  return (
    <>
      <div className="card">
        {engine.lists.length === 0 && <div className="bm-empty" style={{ padding: 16 }}>Filter engine is starting…</div>}
        {engine.lists.map((l) => (
          <Setting key={l.id} title={l.name} desc={<span className="num">{l.network.toLocaleString()} network rules · {l.cosmetic.toLocaleString()} cosmetic rules{l.id === "easylist" || l.id === "easyprivacy" ? (engine.loading ? ` · compiling ${Math.round(engine.progress * 100)}%` : "") : ""}</span>}>
            <Toggle label={`Use ${l.name}`} checked={s.lists[l.id] !== false} onChange={(v) => updateSettings({ lists: { ...s.lists, [l.id]: v } })} />
          </Setting>
        ))}
      </div>
      <h2>Custom rules</h2>
      <div className="card pad" style={{ display: "grid", gap: 8 }}>
        <textarea className="field" rows={5} placeholder={"! one rule per line, Adblock syntax\n||tracker.example^$third-party\nexample.com##.promo"} aria-label="Custom filter rules" value={custom} onChange={(e) => setCustom(e.target.value)} spellCheck={false} />
        <div><button className="btn primary" disabled={custom === s.customRules} onClick={() => { updateSettings({ customRules: custom }); toast("Custom rules applied"); }}>Apply rules</button></div>
      </div>
      <h2>Per-site exceptions</h2>
      <div className="card pad">
        <form style={{ display: "flex", gap: 8, marginBottom: s.siteExceptions.length ? 12 : 0 }} onSubmit={(e) => { e.preventDefault(); const h = ex.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/\/.*$/, ""); if (h && !s.siteExceptions.includes(h)) toggleSiteException(h); setEx(""); }}>
          <input className="field" placeholder="example.com" aria-label="Add site exception" value={ex} onChange={(e) => setEx(e.target.value)} spellCheck={false} />
          <button className="btn" type="submit" disabled={!ex.trim()}>Add</button>
        </form>
        {s.siteExceptions.length === 0 && <div className="bm-empty" style={{ padding: "8px 0 0" }}>No exceptions. Filtering applies everywhere.</div>}
        {s.siteExceptions.map((h) => (
          <div className="list-row" key={h} style={{ minHeight: 32 }}>
            <span className="grow num">{h}</span>
            <button className="btn-icon" aria-label={`Remove exception for ${h}`} onClick={() => toggleSiteException(h)}><Icon name="x" size={14} /></button>
          </div>
        ))}
      </div>
      <h2>Rule tester</h2>
      <div className="card pad" style={{ display: "grid", gap: 8 }}>
        <input className="field mono" placeholder="Request URL, e.g. https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js" aria-label="Request URL to test" value={testUrl} onChange={(e) => setTestUrl(e.target.value)} spellCheck={false} />
        <input className="field mono" placeholder="Page URL (optional)" aria-label="Page URL" value={testPage} onChange={(e) => setTestPage(e.target.value)} spellCheck={false} />
        {res && (
          <div role="status" style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
            <span className={`tag${res.blocked ? " solid" : ""}`}>{res.blocked ? "Blocked" : res.exception ? "Allowed by exception" : "Allowed"}</span>
            {res.rule && <span className="mono" style={{ wordBreak: "break-all" }}>{res.rule}</span>}
            {res.list && <span className="kbd">{res.list}</span>}
          </div>
        )}
      </div>
    </>
  );
}

const GLYPHS: Glyph[] = ["circle", "square", "triangle", "diamond", "hex"];
function Containers() {
  const s = useStore((x) => x.settings);
  const set = (containers: Container[]) => updateSettings({ containers });
  return (
    <>
      <p className="lede">Each container has its own DNS cache partition, and loads pages in credentialless frames where the engine supports them, so one site can’t correlate you with another.</p>
      <div className="card" style={{ padding: 0 }}>
        {s.containers.map((c) => (
          <div key={c.id} className="setting" style={{ padding: "8px 16px" }}>
            <div className="l" style={{ display: "flex", alignItems: "center", gap: 12, flex: 1 }}>
              <span style={{ color: "var(--fg)", display: "grid", placeItems: "center", width: 16 }}><ContainerGlyph glyph={c.glyph} size={12} /></span>
              <input className="field" style={{ maxWidth: 220 }} aria-label={`Name of ${c.name} container`} value={c.name} onChange={(e) => set(s.containers.map((x) => (x.id === c.id ? { ...x, name: e.target.value } : x)))} />
            </div>
            <div className="r">
              <select className="field" style={{ width: 112 }} aria-label={`Marker for ${c.name}`} value={c.glyph} onChange={(e) => set(s.containers.map((x) => (x.id === c.id ? { ...x, glyph: e.target.value as Glyph } : x)))}>
                {GLYPHS.map((g) => <option key={g} value={g}>{g}</option>)}
              </select>
              <button className="btn-icon" disabled={c.id === "default"} aria-label={`Delete ${c.name}`} onClick={() => set(s.containers.filter((x) => x.id !== c.id))}><Icon name="trash" size={14} /></button>
            </div>
          </div>
        ))}
      </div>
      <button className="btn" style={{ marginTop: 8 }} onClick={() => set([...s.containers, { id: uid(), name: "New container", glyph: GLYPHS[s.containers.length % GLYPHS.length] }])}><Icon name="plus" size={14} /> Add container</button>
    </>
  );
}

function Shortcuts() {
  const rows = getCommands().filter((c) => c.shortcut);
  const extra: Array<[string, string]> = [["Command palette", "⌘K"], ["Switch to tab 1–8 / last", "⌘1 – ⌘9"], ["Cycle tabs", "Ctrl+Tab"], ["Dismiss any overlay", "Esc"]];
  return (
    <div className="card">
      {[...extra.map(([title, shortcut]) => ({ id: title, title, shortcut })), ...rows].map((r) => (
        <div className="setting" key={r.id} style={{ minHeight: 36, padding: "4px 0" }}>
          <span>{r.title}</span><span className="kbd">{r.shortcut}</span>
        </div>
      ))}
    </div>
  );
}

function About() {
  const has = (b: boolean) => <span className={`tag${b ? "" : " solid"}`}>{b ? "Available" : "Unavailable"}</span>;
  const rows: Array<[string, boolean, string]> = [
    ["fetch + AbortController", typeof fetch === "function" && typeof AbortController === "function", "DNS-over-HTTPS (JSON and wireformat) in every engine, including WebKit."],
    ["Direct Sockets (raw TCP)", "TCPSocket" in globalThis, "Not needed: TCP/TLS failures are detected with transport probes and routed to the relay/tunnel path instead."],
    ["Custom ECH configuration", false, "No engine exposes this to web content. The HTTPS-record ECH config is fetched and forwarded to your relay."],
    ["Credentialless iframes", typeof HTMLIFrameElement !== "undefined" && "credentialless" in HTMLIFrameElement.prototype, "Container tabs get an ephemeral storage partition. Elsewhere containers still partition the DNS cache."],
    ["Compression streams", typeof DecompressionStream !== "undefined", "Unpacks the bundled EasyList / EasyPrivacy. Without it only the first-party cosmetic ruleset is active."],
    ["CSS Custom Highlight API", typeof CSS !== "undefined" && "highlights" in CSS, "Find-in-page highlights on built-in pages; falls back to selection."],
    ["Streaming response bodies", typeof Response !== "undefined" && "body" in Response.prototype, "Downloads with progress, pause and byte-range resume."],
    ["WebRTC", typeof RTCPeerConnection !== "undefined", "Relay-only ICE policy is forced in documents rendered by this browser."],
    ["Heap pressure API", "memory" in performance, "Discards background tabs under memory pressure; otherwise only the idle timer applies."],
    ["Clipboard API", !!navigator.clipboard, "Copy link and sample relay."],
  ];
  return (
    <>
      <p className="lede">Capabilities are feature-detected at runtime — never by user-agent. Where an engine can’t do something natively, the same behaviour is routed through fetch-based DoH and the relay path, so semantics stay identical in Chromium, Gecko and WebKit.</p>
      <div className="card" style={{ padding: "0 16px" }}>
        {rows.map(([n, ok, d]) => (
          <Setting key={n} title={n} desc={d}>{has(ok)}</Setting>
        ))}
      </div>
    </>
  );
}

export function SettingsPage({ hash, tab, paneId }: { hash: string; tab: Tab; paneId: string }) {
  const sec = SECTIONS.some(([id]) => id === hash) ? hash : "general";
  const idx = Math.max(0, tab.panes.findIndex((p) => p.id === paneId));
  return (
    <div className="page">
      <div className="page-inner">
        <h1>Settings</h1>
        <p className="lede" style={{ margin: 0 }}>Changes apply immediately.</p>
        <div className="tabs-h" role="tablist" aria-label="Settings sections">
          {SECTIONS.map(([id, l]) => (
            <button key={id} role="tab" aria-selected={sec === id} onClick={() => navigate(tab.id, idx, `about:settings#${id}`, { replace: true })}>{l}</button>
          ))}
        </div>
        <div style={{ marginTop: 24 }} key={sec}>
          {sec === "general" && <General />}
          {sec === "privacy" && <Privacy />}
          {sec === "network" && <Network />}
          {sec === "filters" && <Filters />}
          {sec === "containers" && <Containers />}
          {sec === "shortcuts" && <Shortcuts />}
          {sec === "about" && <About />}
        </div>
      </div>
    </div>
  );
}

