import { useEffect } from "react";
import { resolveHost } from "../lib/dns";
import { closeTab, getState, go, navigate, openInternal, patchPane, reload, toast, toggleSiteException, updateSettings } from "../lib/store";
import type { Pane, PaneError, Tab } from "../lib/types";
import { hostOf, searchUrl } from "../lib/url";
import { Icon } from "./Icons";

const ICON: Record<PaneError["kind"], string> = {
  blocked: "shield", "https-only": "lock", dns: "globe", offline: "wifioff", connect: "network", framing: "external", timeout: "gauge", crashed: "alert", "relay-required": "network", reader: "reader", source: "code",
};

export function Interstitial({ tab, pane, paneIdx, error }: { tab: Tab; pane: Pane; paneIdx: number; error: PaneError }) {
  const host = error.host || hostOf(pane.url);
  const retry = () => reload(tab.id, paneIdx);
  const back = () => (pane.index > 0 ? go(tab.id, paneIdx, -1) : navigate(tab.id, paneIdx, "about:newtab"));
  const hard = error.kind === "https-only" || error.kind === "blocked" || error.kind === "crashed";

  useEffect(() => {
    if (error.kind !== "offline") return;
    const on = () => reload(tab.id, paneIdx);
    window.addEventListener("online", on);
    return () => window.removeEventListener("online", on);
  }, [error.kind, tab.id, paneIdx]);

  const a: Array<{ label: string; run: () => void; primary?: boolean; icon?: string }> = [];
  switch (error.kind) {
    case "blocked":
      a.push({ label: "Go back", run: back, primary: true, icon: "back" });
      a.push({ label: "Allow once", run: () => { patchPane(tab.id, pane.id, { allowOnce: true }); retry(); }, icon: "play" });
      a.push({ label: `Always allow ${host}`, run: () => { toggleSiteException(host); retry(); toast(`${host} added to exceptions`); } });
      break;
    case "https-only":
      a.push({ label: "Go back to safety", run: back, primary: true, icon: "back" });
      break;
    case "dns":
      a.push({ label: "Try again", run: retry, primary: true, icon: "reload" });
      a.push({ label: "Re-resolve", run: async () => { try { await resolveHost(host, { container: tab.container, force: true, reason: "manual re-resolve" }); } catch { /* shown on retry */ } retry(); }, icon: "refresh" });
      a.push({ label: `Search for “${host}”`, run: () => navigate(tab.id, paneIdx, searchUrl(host, getState().settings.searchEngine)), icon: "search" });
      break;
    case "offline":
      a.push({ label: "Try again", run: retry, primary: true, icon: "reload" });
      break;
    case "connect":
    case "timeout":
      a.push({ label: "Try again", run: retry, primary: true, icon: "reload" });
      a.push({ label: "Network panel", run: () => openInternal("network"), icon: "network" });
      a.push({ label: "Egress settings", run: () => openInternal("settings#network"), icon: "settings" });
      break;
    case "framing":
      a.push({ label: "Open in a separate window", run: () => window.open(pane.url, "_blank", "noopener,noreferrer"), primary: true, icon: "external" });
      a.push({ label: "Try anyway", run: () => { patchPane(tab.id, pane.id, { tryAnyway: true }); retry(); }, icon: "play" });
      a.push({ label: "Configure relay", run: () => openInternal("settings#network"), icon: "settings" });
      break;
    case "relay-required":
      a.push({ label: "Configure relay", run: () => openInternal("settings#network"), primary: true, icon: "settings" });
      a.push({ label: "Turn off strict mode", run: () => { updateSettings({ relayOnly: false }); retry(); }, icon: "network" });
      break;
    case "crashed":
      a.push({ label: "Reload tab", run: retry, primary: true, icon: "reload" });
      a.push({ label: "Close tab", run: () => closeTab(tab.id), icon: "x" });
      break;
    default:
      a.push({ label: "Try again", run: retry, primary: true });
  }

  return (
    <div className={`interstitial${hard ? " hard" : ""}`} role="alert" aria-live="polite">
      <div className="box">
        <div className="badge" aria-hidden="true">
          <Icon name={ICON[error.kind]} size={22} />
        </div>
        <h1>{error.title}</h1>
        <p>{error.detail}</p>
        <dl className="meta">
          <div><dt>Address</dt><dd className="num">{pane.url}</dd></div>
          {error.rule && <div><dt>Rule</dt><dd className="mono">{error.rule}</dd></div>}
          {error.list && <div><dt>List</dt><dd>{error.list}</dd></div>}
          {pane.upgraded && error.kind !== "blocked" && <div><dt>Policy</dt><dd>HTTPS-Only upgraded this request from http:// to https://</dd></div>}
        </dl>
        <div className="actions">
          {a.map((x) => (
            <button key={x.label} className={`btn${x.primary ? " primary" : ""}`} onClick={x.run} autoFocus={x.primary}>
              {x.icon && <Icon name={x.icon} size={14} />}
              {x.label}
            </button>
          ))}
        </div>
        {error.kind === "https-only" && (
          <details>
            <summary><Icon name="chevRight" size={12} /> Advanced</summary>
            <p style={{ fontSize: 12, margin: "8px 0 12px" }}>
              Continuing sends everything you do on this site — including anything you type — in the clear. Anyone on the network can read or change it. This choice only applies to this tab and is forgotten when it closes.
            </p>
            <button className="btn" onClick={() => { patchPane(tab.id, pane.id, { allowHttp: true }); navigate(tab.id, paneIdx, pane.url.replace(/^https:/, "http:")); }}>
              <Icon name="unlock" size={14} /> Continue to {host} over HTTP
            </button>
          </details>
        )}
        {error.kind === "blocked" && (
          <details>
            <summary><Icon name="chevRight" size={12} /> Why was this blocked?</summary>
            <p style={{ fontSize: 12, margin: "8px 0 0" }}>
              The address matched a rule in your content filters, so no DNS lookup or connection was made. “Allow once” loads it this one time; “Always allow” adds {host} to your exceptions in Settings → Content filters.
            </p>
          </details>
        )}
        {error.code && <div className="code">{error.code}</div>}
      </div>
    </div>
  );
}
