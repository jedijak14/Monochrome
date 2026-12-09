import { useState } from "react";
import { Icon } from "../components/Icons";
import { Empty } from "../components/ui";
import { cancelDownload, clearFinished, dlEvents, downloads, openDirect, pauseDownload, removeDownload, resumeDownload, saveAgain, startDownload, type DL } from "../lib/downloads";
import { inferUrl } from "../lib/url";
import { getState, toast } from "../lib/store";
import { fmtBytes, fmtRelative, useEmitter } from "../lib/util";

function Row({ d }: { d: DL }) {
  const pct = d.total ? Math.min(1, d.received / d.total) : 0;
  const eta = d.speed > 0 && d.total ? Math.ceil((d.total - d.received) / d.speed) : 0;
  const status =
    d.state === "active" ? `${fmtBytes(d.received)}${d.total ? ` of ${fmtBytes(d.total)}` : ""} · ${fmtBytes(d.speed)}/s${eta ? ` · ${eta}s left` : ""}`
    : d.state === "paused" ? `Paused · ${fmtBytes(d.received)}${d.total ? ` of ${fmtBytes(d.total)}` : ""}`
    : d.state === "done" ? `${fmtBytes(d.total || d.received)} · ${fmtRelative(d.started)} ago`
    : d.state === "canceled" ? "Canceled"
    : d.error || "Failed";
  return (
    <div className="list-row" style={{ alignItems: "flex-start", padding: "10px 12px" }}>
      <span style={{ marginTop: 2, color: "var(--fg-2)" }}><Icon name={d.state === "error" ? "alert" : d.state === "done" ? "check" : "download"} size={16} /></span>
      <div className="grow">
        <span className="t" style={{ fontWeight: 500 }}>{d.filename}</span>
        <span className="u" style={{ whiteSpace: "normal" }}>{d.url}</span>
        {(d.state === "active" || d.state === "paused") && (
          <div className="bar-meter" style={{ marginTop: 8 }} role="progressbar" aria-label={`Download progress for ${d.filename}`} aria-valuenow={Math.round(pct * 100)} aria-valuemin={0} aria-valuemax={100}>
            <i style={{ transform: `scaleX(${d.total ? pct : 0.15})`, opacity: d.total ? 1 : 0.5 }} />
          </div>
        )}
        <span className="u num" style={{ marginTop: 4, whiteSpace: "normal", color: d.state === "error" ? "var(--fg)" : undefined }}>{status}</span>
      </div>
      <div style={{ display: "flex", gap: 2 }}>
        {d.state === "active" && <button className="btn-icon" aria-label={`Pause ${d.filename}`} onClick={() => pauseDownload(d.id)}><Icon name="pause" size={14} /></button>}
        {(d.state === "paused" || d.state === "error") && <button className="btn-icon" aria-label={`Resume ${d.filename}`} onClick={() => resumeDownload(d.id)}><Icon name="play" size={14} /></button>}
        {d.state === "error" && <button className="btn sm" onClick={() => openDirect(d.url)}><Icon name="external" size={12} /> Open directly</button>}
        {d.state === "done" && d.blobUrl && <button className="btn-icon" aria-label={`Save ${d.filename} again`} onClick={() => saveAgain(d.id)}><Icon name="save" size={14} /></button>}
        {(d.state === "active" || d.state === "paused") && <button className="btn-icon" aria-label={`Cancel ${d.filename}`} onClick={() => cancelDownload(d.id)}><Icon name="x" size={14} /></button>}
        {(d.state === "done" || d.state === "canceled" || d.state === "error") && <button className="btn-icon" aria-label={`Remove ${d.filename} from list`} onClick={() => removeDownload(d.id)}><Icon name="trash" size={14} /></button>}
      </div>
    </div>
  );
}

export function DownloadsPage() {
  useEmitter(dlEvents);
  const [url, setUrl] = useState("");
  const start = () => {
    const t = url.trim();
    if (!t) return;
    const r = inferUrl(t, getState().settings.searchEngine);
    if (r.kind !== "url") return toast("Enter a full web address to download");
    startDownload(r.url);
    setUrl("");
  };
  const active = downloads.filter((d) => d.state === "active" || d.state === "paused");
  const rest = downloads.filter((d) => d.state !== "active" && d.state !== "paused");
  return (
    <div className="page">
      <div className="page-inner">
        <div className="page-head">
          <div>
            <h1>Downloads</h1>
            <p className="lede" style={{ margin: 0 }}>Streamed in-app with byte-range resume. Pause keeps what’s received; resume continues from the same byte.</p>
          </div>
          <button className="btn" disabled={!rest.length} onClick={clearFinished}>Clear finished</button>
        </div>
        <form style={{ display: "flex", gap: 8, margin: "16px 0 24px" }} onSubmit={(e) => { e.preventDefault(); start(); }}>
          <input className="field" placeholder="Download a file from an address" aria-label="Download address" value={url} onChange={(e) => setUrl(e.target.value)} spellCheck={false} />
          <button className="btn primary" type="submit" disabled={!url.trim()}><Icon name="download" size={14} /> Download</button>
        </form>
        {downloads.length === 0 && <Empty icon={<Icon name="download" />} title="No downloads">Files you download appear here with live progress. Paste an address above to start one.</Empty>}
        {active.length > 0 && <h2 style={{ marginTop: 8 }}>In progress</h2>}
        {active.map((d) => <Row key={d.id} d={d} />)}
        {rest.length > 0 && <h2>Finished</h2>}
        {rest.map((d) => <Row key={d.id} d={d} />)}
      </div>
    </div>
  );
}
