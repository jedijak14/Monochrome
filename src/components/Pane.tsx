import { Component, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { failover, planLoad, probeWithRetries, type LoadPlan } from "../lib/net";
import { createDomFinder, registry, type FindResult } from "../lib/registry";
import { getState, navigate, newTab, patchPane, recordVisit, setActivePane, setSplitRatio, setUI, useStore } from "../lib/store";
import type { Pane, PaneError, Tab } from "../lib/types";
import { hostOf, isInternal, isSource, originOf } from "../lib/url";
import { PRIVATE_WINDOW } from "../lib/util";
import { Interstitial } from "./Interstitial";
import { Omnibox } from "./Omnibox";
import { Icon } from "./Icons";
import { HistoryPage } from "../pages/History";
import { BookmarksPage } from "../pages/Bookmarks";
import { DownloadsPage } from "../pages/Downloads";
import { SettingsPage } from "../pages/Settings";
import { NetworkPage } from "../pages/Network";
import { SearchPage } from "../pages/Search";
import { SourceView } from "../pages/Source";
import { ReaderView } from "../pages/Reader";

const HAS_CREDENTIALLESS = typeof HTMLIFrameElement !== "undefined" && "credentialless" in HTMLIFrameElement.prototype;

function InternalPage({ pane, tab }: { pane: Pane; tab: Tab }) {
  const name = pane.url.replace("about:", "").split(/[?#]/)[0];
  switch (name) {
    case "history": return <HistoryPage />;
    case "bookmarks": return <BookmarksPage />;
    case "downloads": return <DownloadsPage />;
    case "settings": return <SettingsPage hash={pane.url.split("#")[1] || "general"} tab={tab} paneId={pane.id} />;
    case "network": return <NetworkPage tab={tab} />;
    case "search": return <SearchPage url={pane.url} tab={tab} />;
    default: return <div className="newtab" aria-label="Blank tab" />;
  }
}

function WebSurface({ tab, pane, paneIdx }: { tab: Tab; pane: Pane; paneIdx: number }) {
  const settings = useStore((s) => s.settings);
  const [plan, setPlan] = useState<LoadPlan | null>(null);
  const [firstPaint, setFirstPaint] = useState(false);
  const [slow, setSlow] = useState(false);
  const iframe = useRef<HTMLIFrameElement>(null);
  const pendingFind = useRef<((r: FindResult) => void) | null>(null);
  const loaded = useRef(false);
  const container = tab.container;
  const mutedRef = useRef(tab.muted);
  mutedRef.current = tab.muted;
  const urlRef = useRef(pane.url);
  urlRef.current = pane.url;

  // ---- load pipeline ----
  useEffect(() => {
    const ctrl = new AbortController();
    let alive = true;
    let slowT: ReturnType<typeof setTimeout> | undefined;
    let hardT: ReturnType<typeof setTimeout> | undefined;
    loaded.current = false;
    setPlan(null);
    setFirstPaint(false);
    setSlow(false);
    patchPane(tab.id, pane.id, { loading: true, progress: 0.05, phase: "Starting", error: undefined });
    const s = getState().settings;
    const pageUrl = urlRef.current;
    const ctx = {
      container, settings: s, signal: ctrl.signal, muted: mutedRef.current, allowOnce: pane.allowOnce, allowHttp: pane.allowHttp, tryAnyway: pane.tryAnyway,
      phase: (phase: string, progress: number) => alive && patchPane(tab.id, pane.id, { phase, progress }),
    };
    const fail = (error: PaneError) => {
      if (!alive) return;
      patchPane(tab.id, pane.id, { error, loading: false, progress: 0, phase: "", title: error.title });
    };
    const apply = (p: LoadPlan) => {
      if (!alive) return;
      if (p.kind === "error") {
        const upgraded = p.upgraded || pageUrl.startsWith("http:");
        if (p.error?.kind === "connect" && upgraded && s.httpsOnly) {
          return fail({ kind: "https-only", title: "HTTPS-Only blocked this connection", detail: `${p.error.host} didn’t answer on a secure connection, and HTTPS-Only mode never falls back to plain HTTP on its own.`, host: p.error.host, code: "ERR_HTTPS_ONLY_FAILED" });
        }
        return fail(p.error!);
      }
      setPlan(p);
      const res = p.resolution;
      patchPane(tab.id, pane.id, {
        egress: p.egress, ech: !!(res?.https?.ech && s.echEnabled), resolveMs: res?.latency, resolveSource: res?.source, upgraded: p.upgraded,
        progress: p.kind === "srcdoc" ? 0.8 : 0.6, phase: p.kind === "srcdoc" ? "Rendering" : "Waiting for " + hostOf(p.finalUrl),
        blocked: p.processed?.blocked ?? 0, hidden: p.processed?.hidden ?? 0,
        title: p.processed?.title || undefined,
      } as Partial<Pane>);
      if (p.upgraded) {
        const cur = getState().tabs.find((t) => t.id === tab.id)?.panes.find((x) => x.id === pane.id);
        if (cur) patchPane(tab.id, pane.id, { url: p.finalUrl, history: cur.history.map((h, i) => (i === cur.index ? p.finalUrl : h)) });
      }
      if (p.kind === "frame" && p.watch && p.src) {
        probeWithRetries(p.src, s.retryCount, ctrl.signal).then(async (ok) => {
          if (ok || !alive || loaded.current) return;
          patchPane(tab.id, pane.id, { phase: "Retrying through alternate egress", progress: 0.45 });
          const alt = await failover(p.src!, p.resolution, ctx);
          if (!alive || loaded.current) return;
          apply(alt);
        });
      }
    };
    planLoad(pageUrl, ctx).then(apply, () => fail({ kind: "connect", title: "Something went wrong", detail: "The page could not be started.", code: "ERR_UNKNOWN" }));
    slowT = setTimeout(() => alive && !loaded.current && setSlow(true), 8000);
    hardT = setTimeout(() => {
      if (!alive || loaded.current) return;
      fail({ kind: "timeout", title: "The server took too long to respond", detail: `${hostOf(pageUrl)} did not finish loading within 40 seconds. It may be down or your connection may be very slow.`, host: hostOf(pageUrl), code: "ERR_TIMED_OUT" });
    }, 40000);
    return () => {
      alive = false;
      ctrl.abort();
      clearTimeout(slowT);
      clearTimeout(hardT);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pane.nonce, container]);

  const onLoad = useCallback(() => {
    if (loaded.current) return;
    loaded.current = true;
    setFirstPaint(true);
    setSlow(false);
    const p = getState().tabs.find((t) => t.id === tab.id)?.panes.find((x) => x.id === pane.id);
    if (!p) return;
    const title = plan?.processed?.title || p.title;
    patchPane(tab.id, pane.id, { loading: false, progress: 1, phase: "" });
    setTimeout(() => patchPane(tab.id, pane.id, { progress: 0 }), 260);
    recordVisit(plan?.finalUrl || pane.url, title, plan?.processed?.text);
  }, [plan, tab.id, pane.id, pane.url]);

  // show the veil only until first paint, never longer than 1.8s after the frame starts
  useEffect(() => {
    if (!plan || plan.kind !== "frame") return;
    const t = setTimeout(() => setFirstPaint(true), 1800);
    return () => clearTimeout(t);
  }, [plan]);

  // ---- bridge messages from relay-rendered documents ----
  useEffect(() => {
    const onMsg = (e: MessageEvent) => {
      const d = e.data as { bridge?: number; type?: string; url?: string; title?: string; playing?: boolean; count?: number; index?: number; newTab?: boolean };
      if (!d || !d.bridge || !iframe.current || e.source !== iframe.current.contentWindow) return;
      if (d.type === "ready" && d.title) patchPane(tab.id, pane.id, { title: d.title });
      else if (d.type === "hover") setUI({ hover: d.url || "" });
      else if (d.type === "nav" && d.url) {
        if (d.newTab) newTab({ url: d.url, background: false });
        else navigate(tab.id, paneIdx, d.url);
      } else if (d.type === "audio") patchPane(tab.id, pane.id, { audible: !!d.playing && !mutedRef.current });
      else if (d.type === "find") pendingFind.current?.({ count: d.count || 0, index: d.index || 0, supported: true });
    };
    window.addEventListener("message", onMsg);
    return () => window.removeEventListener("message", onMsg);
  }, [tab.id, pane.id, paneIdx]);

  // ---- mute propagation ----
  useEffect(() => {
    iframe.current?.contentWindow?.postMessage({ cmd: "mute", on: tab.muted }, "*");
  }, [tab.muted, plan]);

  // ---- controller ----
  useEffect(() => {
    registry.set(pane.id, {
      async find(q, dir, fresh) {
        const w = iframe.current?.contentWindow;
        if (!w || plan?.kind !== "srcdoc") return { count: 0, index: 0, supported: false };
        return new Promise<FindResult>((resolve) => {
          const t = setTimeout(() => resolve({ count: 0, index: 0, supported: true }), 800);
          pendingFind.current = (r) => {
            clearTimeout(t);
            resolve(r);
          };
          w.postMessage({ cmd: "find", q, dir, fresh }, "*");
        });
      },
      clearFind() {
        iframe.current?.contentWindow?.postMessage({ cmd: "clear" }, "*");
      },
      print() {
        if (plan?.kind === "srcdoc") iframe.current?.contentWindow?.postMessage({ cmd: "print" }, "*");
        else window.print();
      },
    });
    return () => {
      registry.delete(pane.id);
    };
  }, [pane.id, plan]);

  const zoom = settings.zoom[originOf(plan?.finalUrl || pane.url)] ?? 1;
  const frameStyle = useMemo(() => ({ width: `${100 / zoom}%`, height: `${100 / zoom}%`, transform: zoom === 1 ? undefined : `scale(${zoom})` }), [zoom]);
  const extra: Record<string, string> = {};
  if (HAS_CREDENTIALLESS && (container !== "default" || PRIVATE_WINDOW)) extra.credentialless = "";

  if (pane.error) return <Interstitial tab={tab} pane={pane} paneIdx={paneIdx} error={pane.error} />;

  const sandbox =
    plan?.kind === "srcdoc"
      ? "allow-scripts allow-forms allow-popups allow-popups-to-escape-sandbox allow-modals"
      : "allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox allow-downloads allow-modals allow-presentation";

  return (
    <>
      {plan && (
        <iframe
          key={`${pane.id}:${pane.nonce}:${container}:${plan.kind}:${plan.egress}`}
          ref={iframe}
          className="frame"
          title={pane.title || hostOf(pane.url)}
          style={frameStyle}
          sandbox={sandbox}
          allow={tab.muted ? "autoplay 'none'; fullscreen; clipboard-write" : "autoplay; fullscreen; picture-in-picture; clipboard-write"}
          referrerPolicy={settings.trimReferrer ? "strict-origin" : "strict-origin-when-cross-origin"}
          src={plan.kind === "frame" ? plan.src : undefined}
          srcDoc={plan.kind === "srcdoc" ? plan.srcdoc : undefined}
          onLoad={onLoad}
          {...extra}
        />
      )}
      <div className="loading-veil" data-hide={firstPaint || !pane.loading} aria-hidden={firstPaint}>
        <div className="loading-skel">
          <div className="skeleton" style={{ height: 28, width: "55%" }} />
          <div className="skeleton" style={{ height: 12 }} />
          <div className="skeleton" style={{ height: 12, width: "92%" }} />
          <div className="skeleton" style={{ height: 12, width: "78%" }} />
          <div className="skeleton" style={{ height: 160, marginTop: 8 }} />
        </div>
      </div>
      {slow && pane.loading && (
        <div className="slow-note" role="status">
          <Icon name="gauge" size={14} />
          <span>Slow connection — still waiting for {hostOf(pane.url)}</span>
          <button className="btn sm" onClick={() => patchPane(tab.id, pane.id, { loading: false, progress: 0, phase: "" })}>Stop</button>
        </div>
      )}
      {pane.reader && <ReaderView tab={tab} pane={pane} />}
    </>
  );
}

export function PaneView({ tab, paneIdx }: { tab: Tab; paneIdx: number }) {
  const pane = tab.panes[paneIdx];
  const body = useRef<HTMLDivElement>(null);
  const split = tab.panes.length > 1;
  const focused = tab.activePane === paneIdx;
  const internal = isInternal(pane.url);
  const source = isSource(pane.url);

  // DOM-based find for same-document surfaces
  useEffect(() => {
    if (!internal && !source) return;
    const f = createDomFinder(() => body.current);
    registry.set(pane.id, { ...f, print: () => window.print() });
    return () => {
      f.clearFind();
      registry.delete(pane.id);
    };
  }, [pane.id, internal, source, pane.url]);

  // iframes swallow pointer events; detect which pane took focus in split view
  useEffect(() => {
    if (!split) return;
    const onBlur = () => {
      setTimeout(() => {
        const a = document.activeElement;
        if (a && a.tagName === "IFRAME" && body.current?.contains(a)) setActivePane(tab.id, paneIdx);
      }, 0);
    };
    window.addEventListener("blur", onBlur);
    return () => window.removeEventListener("blur", onBlur);
  }, [split, tab.id, paneIdx]);

  return (
    <section className="pane" data-split={split} data-focused={focused} aria-label={split ? `Pane ${paneIdx + 1}` : undefined} onPointerDownCapture={() => split && !focused && setActivePane(tab.id, paneIdx)}>
      {split && (
        <div className="pane-bar">
          <Omnibox tab={tab} paneIdx={paneIdx} compact />
        </div>
      )}
      <div className="pane-body" ref={body}>
        {internal ? <InternalPage pane={pane} tab={tab} /> : source ? <SourceView url={pane.url.slice(12)} /> : <WebSurface tab={tab} pane={pane} paneIdx={paneIdx} />}
      </div>
    </section>
  );
}

class Boundary extends Component<{ children: ReactNode; tab: Tab; onReset: () => void }, { err: boolean }> {
  state = { err: false };
  static getDerivedStateFromError() {
    return { err: true };
  }
  render() {
    if (this.state.err) {
      const pane = this.props.tab.panes[0];
      return (
        <Interstitial
          tab={{ ...this.props.tab }}
          pane={pane}
          paneIdx={0}
          error={{ kind: "crashed", title: "This tab crashed", detail: "Only this tab was affected — every other tab is isolated and still running. Reload to restore it.", code: "ERR_TAB_CRASHED" }}
        />
      );
    }
    return this.props.children;
  }
  componentDidUpdate(prev: { tab: Tab }) {
    if (this.state.err && prev.tab.panes[0].nonce !== this.props.tab.panes[0].nonce) {
      this.setState({ err: false });
      this.props.onReset();
    }
  }
}

export function TabView({ tab, active }: { tab: Tab; active: boolean }) {
  const [drag, setDrag] = useState(false);
  const wrap = useRef<HTMLDivElement>(null);
  const [resetKey, setResetKey] = useState(0);
  const split = tab.panes.length > 1;

  const onDown = (e: React.PointerEvent) => {
    e.preventDefault();
    (e.target as HTMLElement).setPointerCapture(e.pointerId);
    setDrag(true);
  };
  const onMove = (e: React.PointerEvent) => {
    if (!drag || !wrap.current) return;
    const r = wrap.current.getBoundingClientRect();
    setSplitRatio(tab.id, (e.clientX - r.left) / r.width);
  };
  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === "ArrowLeft") setSplitRatio(tab.id, tab.splitRatio - 0.02);
    if (e.key === "ArrowRight") setSplitRatio(tab.id, tab.splitRatio + 0.02);
  };

  return (
    <div className="tabview" data-active={active} ref={wrap} role="tabpanel" aria-label={tab.panes[tab.activePane]?.title}>
      <Boundary tab={tab} onReset={() => setResetKey((k) => k + 1)}>
        <div style={{ display: "flex", width: "100%", height: "100%", position: "relative" }} key={resetKey}>
          <div style={{ display: "flex", flex: split ? `0 0 ${tab.splitRatio * 100}%` : "1 1 100%", minWidth: 0 }}>
            <PaneView tab={tab} paneIdx={0} />
          </div>
          {split && (
            <>
              <div
                className={`divider${drag ? " drag" : ""}`}
                role="separator"
                aria-orientation="vertical"
                aria-label="Resize split panes"
                aria-valuenow={Math.round(tab.splitRatio * 100)}
                aria-valuemin={20}
                aria-valuemax={80}
                tabIndex={0}
                onPointerDown={onDown}
                onPointerMove={onMove}
                onPointerUp={() => setDrag(false)}
                onKeyDown={onKey}
              />
              <div style={{ display: "flex", flex: "1 1 0", minWidth: 0 }}>
                <PaneView tab={tab} paneIdx={1} />
              </div>
            </>
          )}
          {drag && <div className="frame-shield" style={{ cursor: "col-resize" }} />}
        </div>
      </Boundary>
    </div>
  );
}
