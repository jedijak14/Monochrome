import { memo, useEffect } from "react";
import { BookmarksBar, ContextMenu, FindBar, StatusStrip, Toast } from "./components/Overlays";
import { Palette } from "./components/Palette";
import { TabView } from "./components/Pane";
import { Rail } from "./components/Rail";
import { Toolbar } from "./components/Toolbar";
import { copyUrl, hardReload, printPage, savePage, toggleFind, toggleReader, toggleSidebar, viewSource, zoomBy } from "./lib/actions";
import { configureDns } from "./lib/dns";
import { initFilters } from "./lib/filters";
import {
  activateIndex, activePaneOf, activeTab, applyEngineSettings, closeOverlays, closeTab, cycleTab, focusUrlBar, getState, go, newTab, openInternal, openWindow, reload, reopenClosed, setUI,
  startDiscardTimer, toast, toggleBookmark, toggleSplit, updateSettings, useStore,
} from "./lib/store";
import { cx } from "./lib/util";

const TabViewM = memo(TabView);

export default function App() {
  const tabs = useStore((s) => s.tabs);
  const activeId = useStore((s) => s.activeId);
  const theme = useStore((s) => s.settings.theme);
  const collapsed = useStore((s) => s.settings.railCollapsed);
  const showBar = useStore((s) => s.settings.showBookmarksBar);
  const narrow = useStore((s) => s.ui.narrow);
  const webrtc = useStore((s) => s.settings.webrtcGuard);
  const title = useStore((s) => {
    const t = s.tabs.find((x) => x.id === s.activeId);
    return t ? activePaneOf(t).title : "";
  });

  // theme: follow the setting, and the OS when set to "system"
  useEffect(() => {
    const mq = matchMedia("(prefers-color-scheme: dark)");
    const apply = () => {
      const dark = theme === "dark" || (theme === "system" && mq.matches);
      document.documentElement.setAttribute("data-theme", dark ? "dark" : "light");
    };
    apply();
    mq.addEventListener("change", apply);
    return () => mq.removeEventListener("change", apply);
  }, [theme]);

  // responsive: vertical rail ↔ horizontal tab strip at 900px
  useEffect(() => {
    const mq = matchMedia("(max-width: 899px)");
    const apply = () => setUI({ narrow: mq.matches });
    apply();
    mq.addEventListener("change", apply);
    return () => mq.removeEventListener("change", apply);
  }, []);

  // engines: resolver pool + filter lists, compiled off the critical path
  useEffect(() => {
    const s = getState().settings;
    configureDns({ resolvers: s.resolvers, hedgeMs: s.hedgeMs });
    const kick = () => void initFilters(s.lists, s.customRules).then(() => applyEngineSettings(getState().settings));
    setTimeout(kick, 30); // after first paint; compilation is sliced so input stays responsive
    const timer = startDiscardTimer();
    return () => clearInterval(timer);
  }, []);

  // connectivity
  useEffect(() => {
    const off = () => toast("You’re offline");
    const on = () => toast("Back online");
    window.addEventListener("offline", off);
    window.addEventListener("online", on);
    return () => {
      window.removeEventListener("offline", off);
      window.removeEventListener("online", on);
    };
  }, []);

  // WebRTC IP-leak guard for the app realm itself
  useEffect(() => {
    const w = window as unknown as { RTCPeerConnection?: typeof RTCPeerConnection; __origRTC?: typeof RTCPeerConnection };
    if (!w.RTCPeerConnection) return;
    if (!w.__origRTC) w.__origRTC = w.RTCPeerConnection;
    const Orig = w.__origRTC;
    if (webrtc) {
      const Guarded = function (this: unknown, cfg?: RTCConfiguration) {
        return new Orig({ ...(cfg || {}), iceTransportPolicy: "relay" });
      } as unknown as typeof RTCPeerConnection;
      Guarded.prototype = Orig.prototype;
      w.RTCPeerConnection = Guarded;
    } else w.RTCPeerConnection = Orig;
  }, [webrtc]);

  useEffect(() => {
    document.title = title ? `${title} — Monochrome` : "Monochrome";
  }, [title]);

  // keyboard
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey;
      const k = e.key.toLowerCase();
      const ui = getState().ui;
      if (e.key === "Escape") {
        if (ui.palette || ui.find || ui.menu || ui.ctx) {
          e.preventDefault();
          closeOverlays();
        }
        return;
      }
      if (e.ctrlKey && e.key === "Tab") {
        e.preventDefault();
        cycleTab(e.shiftKey ? -1 : 1);
        return;
      }
      const t = activeTab();
      const idx = Math.min(t.activePane, t.panes.length - 1);
      if (e.altKey && !mod && (e.key === "ArrowLeft" || e.key === "ArrowRight")) {
        e.preventDefault();
        go(t.id, idx, e.key === "ArrowLeft" ? -1 : 1);
        return;
      }
      if (!mod) return;
      if (e.shiftKey && (e.code === "BracketLeft" || e.code === "BracketRight")) {
        e.preventDefault();
        cycleTab(e.code === "BracketLeft" ? -1 : 1);
        return;
      }
      if (!e.shiftKey && !e.altKey && (e.code === "BracketLeft" || e.code === "BracketRight")) {
        e.preventDefault();
        go(t.id, idx, e.code === "BracketLeft" ? -1 : 1);
        return;
      }
      if (/^[1-9]$/.test(e.key) && !e.shiftKey && !e.altKey) {
        e.preventDefault();
        activateIndex(Number(e.key));
        return;
      }
      const stop = () => e.preventDefault();
      if (e.altKey && e.shiftKey && k === "r") { stop(); toggleReader(); return; }
      if (e.altKey && e.shiftKey && k === "b") { stop(); openInternal("bookmarks"); return; }
      if (e.altKey && k === "b") { stop(); toggleSidebar(); return; }
      switch (k) {
        case "t": stop(); e.shiftKey ? reopenClosed() : newTab(); break;
        case "w": stop(); closeTab(t.id); break;
        case "l": stop(); focusUrlBar(); break;
        case "r": stop(); e.shiftKey ? hardReload() : reload(t.id, e.altKey ? idx : -1); break;
        case "f": stop(); toggleFind(); break;
        case "k": stop(); setUI({ palette: !ui.palette, find: false }); break;
        case "d": stop(); { const p = activePaneOf(t); toggleBookmark(p.url, p.title); } break;
        case "y": stop(); openInternal("history"); break;
        case "j": stop(); openInternal("downloads"); break;
        case "p": stop(); printPage(); break;
        case "s": stop(); savePage(); break;
        case "u": stop(); viewSource(); break;
        case "n": stop(); openWindow({ private: e.shiftKey }); break;
        case "c": if (e.shiftKey) { stop(); copyUrl(); } break;
        case "b": if (e.shiftKey) { stop(); updateSettings({ showBookmarksBar: !getState().settings.showBookmarksBar }); } break;
        case "\\": stop(); toggleSplit(t.id); break;
        case "=": case "+": stop(); zoomBy(0.1); break;
        case "-": case "_": stop(); zoomBy(-0.1); break;
        case "0": stop(); zoomBy("reset"); break;
        default: break;
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);

  return (
    <div className={cx("app", narrow && "narrow")} data-collapsed={collapsed && !narrow}>
      <Rail />
      <div className="main">
        <Toolbar />
        {showBar && <BookmarksBar />}
        <main className="content" aria-label="Page">
          <div className="panes">
            {tabs.map((t) => (t.discarded && t.id !== activeId ? null : <TabViewM key={t.id} tab={t} active={t.id === activeId} />))}
          </div>
          <FindBar />
          <StatusStrip />
        </main>
      </div>
      <Palette />
      <ContextMenu />
      <Toast />
    </div>
  );
}
