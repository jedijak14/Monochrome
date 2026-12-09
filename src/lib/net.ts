/**
 * Navigation pipeline: HTTPS-Only → filter check → DoH resolution → egress selection
 * (direct → relay → DoH-tunneled CONNECT proxy) with three-strike transparent failover.
 */
import { resolveHost, type ResolveResult } from "./dns";
import { engine, whenFiltersReady } from "./filters";
import type { Egress, PaneError, Settings } from "./types";
import { Emitter, b64Encode } from "./util";
import { frameRestricted, hostOf, isLocalHost, parseUrl } from "./url";

export interface ReqLog {
  id: number;
  time: number;
  url: string;
  host: string;
  egress: Egress;
  status: string;
  ms: number;
  note: string;
}
export const netEvents = new Emitter();
export const reqLog: ReqLog[] = [];
let reqSeq = 0;
export function logRequest(e: Omit<ReqLog, "id" | "time">) {
  reqLog.unshift({ id: ++reqSeq, time: Date.now(), ...e });
  if (reqLog.length > 300) reqLog.length = 300;
  netEvents.emit();
}
export const egressCounts: Record<Egress, number> = { direct: 0, relay: 0, tunnel: 0, internal: 0 };

export const htmlCache = new Map<string, string>();

/* ------------------------------------------------------------------ */
/* Bridge injected into relay-rendered documents (opaque-origin sandbox) */
/* ------------------------------------------------------------------ */
const BRIDGE = `(function(){
var P=parent,muted=!!window.__m,marks=[],cur=-1;
function post(m){try{P.postMessage(Object.assign({bridge:1},m),'*')}catch(e){}}
function media(){return document.querySelectorAll('video,audio')}
function applyMute(){media().forEach(function(m){m.muted=muted})}
function playing(){var n=0;media().forEach(function(m){if(!m.paused&&!m.ended&&!m.muted&&m.readyState>2)n++});post({type:'audio',playing:n>0})}
['play','pause','ended','volumechange','playing'].forEach(function(ev){document.addEventListener(ev,function(){if(muted)applyMute();playing()},true)});
new MutationObserver(function(){if(muted)applyMute()}).observe(document.documentElement,{childList:true,subtree:true});
document.addEventListener('mouseover',function(e){var a=e.target&&e.target.closest&&e.target.closest('a[href]');post({type:'hover',url:a?a.href:''})});
document.addEventListener('click',function(e){
 var a=e.target&&e.target.closest&&e.target.closest('a[href]');if(!a||e.defaultPrevented)return;
 var h=a.getAttribute('href')||'';if(h.charAt(0)==='#'||/^(javascript|mailto|tel):/i.test(h))return;
 e.preventDefault();post({type:'nav',url:a.href,newTab:e.metaKey||e.ctrlKey||a.target==='_blank'})
},true);
document.addEventListener('submit',function(e){
 var f=e.target;if(!f||(f.method||'get').toLowerCase()!=='get')return;
 e.preventDefault();var u=new URL(f.action||location.href);new FormData(f).forEach(function(v,k){if(typeof v==='string')u.searchParams.set(k,v)});post({type:'nav',url:u.href})
},true);
function clear(){marks.forEach(function(m){var p=m.parentNode;if(!p)return;p.replaceChild(document.createTextNode(m.textContent),m);p.normalize()});marks=[];cur=-1}
function find(q,dir,fresh){
 if(fresh){clear();if(!q){post({type:'find',count:0,index:0});return}
  var re=new RegExp(q.replace(/[.*+?^\${}()|[\\]\\\\]/g,'\\\\$&'),'gi');var w=document.createTreeWalker(document.body,NodeFilter.SHOW_TEXT,{acceptNode:function(n){var t=n.parentNode&&n.parentNode.nodeName;return /^(SCRIPT|STYLE|NOSCRIPT|MARK)$/.test(t)?NodeFilter.FILTER_REJECT:re.test(n.nodeValue)?NodeFilter.FILTER_ACCEPT:NodeFilter.FILTER_REJECT}});
  var nodes=[];while(w.nextNode())nodes.push(w.currentNode);
  nodes.forEach(function(n){var r=new RegExp(re.source,'gi'),t=n.nodeValue,l=0,m,f=document.createDocumentFragment();while((m=r.exec(t))){f.appendChild(document.createTextNode(t.slice(l,m.index)));var k=document.createElement('mark');k.setAttribute('data-f','');k.textContent=m[0];f.appendChild(k);marks.push(k);l=m.index+m[0].length;if(!m[0].length)r.lastIndex++}f.appendChild(document.createTextNode(t.slice(l)));n.parentNode.replaceChild(f,n)});
  cur=marks.length?0:-1}
 else if(marks.length){cur=(cur+dir+marks.length)%marks.length}
 marks.forEach(function(m,i){m.className=i===cur?'__cur':''});
 if(marks[cur])marks[cur].scrollIntoView({block:'center',behavior:'auto'});
 post({type:'find',count:marks.length,index:marks.length?cur+1:0})
}
addEventListener('message',function(e){if(e.source!==P)return;var d=e.data||{};
 if(d.cmd==='mute'){muted=!!d.on;applyMute();playing()}
 else if(d.cmd==='find')find(d.q,d.dir||1,!!d.fresh);
 else if(d.cmd==='clear')clear();
 else if(d.cmd==='print')print();
});
function ready(){if(muted)applyMute();post({type:'ready',title:document.title});playing()}
if(document.readyState==='complete')ready();else addEventListener('load',ready);
})();`;

const BRIDGE_CSS = `mark[data-f]{background:#bdbdbd!important;color:#000!important;outline:1px solid #000}mark[data-f].__cur{background:#000!important;color:#fff!important}`;

export interface Processed {
  srcdoc: string;
  blocked: number;
  hidden: number;
  title: string;
  text: string;
  blockedUrls: string[];
}

const TAG_TYPE: Record<string, string> = { SCRIPT: "script", IMG: "image", IFRAME: "subdocument", FRAME: "subdocument", VIDEO: "media", AUDIO: "media", SOURCE: "media", EMBED: "object", OBJECT: "object", LINK: "stylesheet", TRACK: "media" };

export function processHtml(html: string, baseUrl: string, s: Settings, exempt: boolean, muted: boolean): Processed {
  const doc = new DOMParser().parseFromString(html, "text/html");
  let blocked = 0;
  let hidden = 0;
  const blockedUrls: string[] = [];
  // Disable OS-resolver leak paths: dns-prefetch / preconnect / prefetch / prerender hints
  doc.querySelectorAll("link[rel~=dns-prefetch],link[rel~=preconnect],link[rel~=prefetch],link[rel~=prerender],link[rel~=preload]").forEach((n) => n.remove());
  const host = hostOf(baseUrl);
  if (s.filtering && !exempt && engine.enabledMask) {
    doc.querySelectorAll("[src],link[rel~=stylesheet][href],object[data]").forEach((el) => {
      const raw = el.getAttribute("src") || el.getAttribute("href") || el.getAttribute("data");
      if (!raw) return;
      let abs: string;
      try {
        abs = new URL(raw, baseUrl).href;
      } catch {
        return;
      }
      if (!/^https?:/.test(abs)) return;
      const r = engine.check(abs, { pageUrl: baseUrl, type: TAG_TYPE[el.tagName] || "other" });
      if (r.blocked) {
        el.remove();
        blocked++;
        blockedUrls.push(abs);
      }
    });
    const ids = new Set<string>();
    const classes = new Set<string>();
    doc.querySelectorAll("[id],[class]").forEach((el) => {
      if (el.id) ids.add(el.id);
      el.classList.forEach((c) => classes.add(c));
    });
    const sels = engine.cosmetic(host, ids, classes);
    const valid: string[] = [];
    for (const sel of sels) {
      try {
        const found = doc.querySelectorAll(sel);
        valid.push(sel);
        found.forEach((n) => {
          if (n !== doc.body && n !== doc.documentElement && n.isConnected) {
            n.remove();
            hidden++;
          }
        });
      } catch {
        /* invalid selector in this engine */
      }
    }
    if (valid.length) {
      const st = doc.createElement("style");
      st.textContent = valid.map((v) => `${v}{display:none!important}`).join("\n");
      doc.head.appendChild(st);
    }
  }
  doc.querySelectorAll("base").forEach((b) => b.remove());
  const base = doc.createElement("base");
  base.href = baseUrl;
  const metaRef = doc.createElement("meta");
  metaRef.name = "referrer";
  metaRef.content = s.trimReferrer ? "strict-origin" : "strict-origin-when-cross-origin";
  const style = doc.createElement("style");
  style.textContent = BRIDGE_CSS;
  const guard = doc.createElement("script");
  guard.textContent =
    (s.webrtcGuard
      ? `try{var R=window.RTCPeerConnection;if(R){window.RTCPeerConnection=function(c,o){c=c||{};c.iceTransportPolicy='relay';return new R(c,o)};window.RTCPeerConnection.prototype=R.prototype}}catch(e){}`
      : "") + `window.__m=${muted};` + BRIDGE;
  doc.head.prepend(guard, style, metaRef, base);
  const title = (doc.title || "").trim();
  const text = (doc.body?.textContent || "").replace(/\s+/g, " ").trim().slice(0, 4000);
  return { srcdoc: "<!doctype html>" + doc.documentElement.outerHTML, blocked, hidden, title, text, blockedUrls };
}

/* ------------------------------------------------------------------ */
/* Reader extraction                                                   */
/* ------------------------------------------------------------------ */
export type Block = { t: "h"; l: number; text: string } | { t: "p"; text: string } | { t: "q"; text: string } | { t: "pre"; text: string } | { t: "img"; src: string; alt: string } | { t: "li"; ordered: boolean; items: string[] };
export interface Article {
  title: string;
  byline: string;
  site: string;
  blocks: Block[];
  words: number;
  url: string;
}

export function extractArticle(html: string, url: string): Article | null {
  const doc = new DOMParser().parseFromString(html, "text/html");
  doc.querySelectorAll("script,style,noscript,nav,header,footer,aside,form,iframe,button,svg,[aria-hidden=true],[role=navigation],[role=banner],[role=complementary],.ad,.ads,.advert,.comments,.share,.social").forEach((n) => n.remove());
  const score = (el: Element) => {
    let sc = 0;
    el.querySelectorAll(":scope > p, :scope > div > p").forEach((p) => {
      const len = (p.textContent || "").trim().length;
      if (len > 60) sc += len;
    });
    const linkLen = Array.from(el.querySelectorAll("a")).reduce((n, a) => n + (a.textContent || "").length, 0);
    const total = (el.textContent || "").length || 1;
    return sc * (1 - Math.min(0.9, linkLen / total));
  };
  const cands = Array.from(doc.querySelectorAll("article,main,[role=main],section,div,[itemprop=articleBody]"));
  let best: Element | null = null;
  let bestScore = 0;
  for (const c of cands) {
    const sc = score(c) * (c.tagName === "ARTICLE" || c.getAttribute("itemprop") === "articleBody" ? 1.4 : 1);
    if (sc > bestScore) {
      bestScore = sc;
      best = c;
    }
  }
  if (!best || bestScore < 200) return null;
  const meta = (n: string) => doc.querySelector(`meta[property="${n}"],meta[name="${n}"]`)?.getAttribute("content")?.trim() || "";
  const blocks: Block[] = [];
  let words = 0;
  const abs = (s: string) => {
    try {
      return new URL(s, url).href;
    } catch {
      return "";
    }
  };
  const walk = (el: Element) => {
    for (const ch of Array.from(el.children)) {
      const tag = ch.tagName;
      const text = (ch.textContent || "").replace(/\s+/g, " ").trim();
      if (/^H[1-4]$/.test(tag)) {
        if (text) blocks.push({ t: "h", l: +tag[1], text });
      } else if (tag === "P") {
        if (text) {
          blocks.push({ t: "p", text });
          words += text.split(" ").length;
        }
      } else if (tag === "BLOCKQUOTE") {
        if (text) blocks.push({ t: "q", text });
      } else if (tag === "PRE") {
        blocks.push({ t: "pre", text: ch.textContent || "" });
      } else if (tag === "UL" || tag === "OL") {
        const items = Array.from(ch.querySelectorAll(":scope > li")).map((li) => (li.textContent || "").replace(/\s+/g, " ").trim()).filter(Boolean);
        if (items.length) blocks.push({ t: "li", ordered: tag === "OL", items });
      } else if (tag === "IMG") {
        const src = ch.getAttribute("src") || ch.getAttribute("data-src");
        if (src) blocks.push({ t: "img", src: abs(src), alt: ch.getAttribute("alt") || "" });
      } else if (ch.children.length) walk(ch);
      else if (text.length > 80) {
        blocks.push({ t: "p", text });
        words += text.split(" ").length;
      }
    }
  };
  walk(best);
  if (words < 40) return null;
  return {
    title: meta("og:title") || doc.querySelector("h1")?.textContent?.trim() || doc.title || hostOf(url),
    byline: meta("author") || meta("article:author") || doc.querySelector("[rel=author],.byline,[itemprop=author]")?.textContent?.replace(/\s+/g, " ").trim() || "",
    site: meta("og:site_name") || hostOf(url),
    blocks,
    words,
    url,
  };
}

/* ------------------------------------------------------------------ */
/* Egress                                                              */
/* ------------------------------------------------------------------ */
function timeoutSignal(ms: number, outer?: AbortSignal) {
  const c = new AbortController();
  const t = setTimeout(() => c.abort(new Error("timeout")), ms);
  outer?.addEventListener("abort", () => c.abort(outer.reason));
  return { signal: c.signal, done: () => clearTimeout(t) };
}

/** A transport-level probe: resolves only when TCP+TLS completes (opaque response is fine). */
export async function probe(url: string, signal?: AbortSignal, ms = 8000): Promise<boolean> {
  const t = timeoutSignal(ms, signal);
  try {
    await fetch(url, { method: "HEAD", mode: "no-cors", cache: "no-store", credentials: "omit", referrerPolicy: "no-referrer", signal: t.signal });
    return true;
  } catch {
    return false;
  } finally {
    t.done();
  }
}

export async function probeWithRetries(url: string, tries: number, signal: AbortSignal, onFail?: (n: number) => void): Promise<boolean> {
  for (let i = 1; i <= tries; i++) {
    if (signal.aborted) return true;
    if (await probe(url, signal)) return true;
    if (signal.aborted) return true;
    onFail?.(i);
    await new Promise((r) => setTimeout(r, 120 * i));
  }
  return false;
}

export async function fetchViaRelay(s: Settings, url: string, res: ResolveResult | undefined, signal?: AbortSignal): Promise<{ text: string; finalUrl: string; status: number }> {
  const base = s.relayUrl.trim();
  const target = base.includes("{url}") ? base.replace("{url}", encodeURIComponent(url)) : `${base}${base.includes("?") ? "&" : "?"}url=${encodeURIComponent(url)}`;
  const headers: Record<string, string> = { accept: "text/html,application/xhtml+xml,*/*;q=0.8" };
  if (res) headers["x-resolved-ip"] = [...res.v4, ...res.v6].slice(0, 6).join(",");
  if (res?.https?.ech && s.echEnabled) headers["x-ech-config"] = res.https.ech;
  const t = timeoutSignal(20000, signal);
  try {
    const r = await fetch(target, { headers, credentials: "omit", referrerPolicy: "no-referrer", signal: t.signal });
    return { text: await r.text(), finalUrl: r.headers.get("x-final-url") || url, status: r.status };
  } finally {
    t.done();
  }
}

export async function fetchViaTunnel(s: Settings, url: string, res: ResolveResult | undefined, signal?: AbortSignal): Promise<{ text: string; finalUrl: string; status: number }> {
  const u = new URL(url);
  const body = {
    method: "CONNECT",
    host: u.hostname,
    port: Number(u.port) || (u.protocol === "https:" ? 443 : 80),
    ips: res ? [...res.v4, ...res.v6].slice(0, 6) : [],
    ech: res?.https?.ech && s.echEnabled ? res.https.ech : undefined,
    url,
  };
  const t = timeoutSignal(25000, signal);
  try {
    const r = await fetch(s.tunnelUrl.trim(), { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), credentials: "omit", referrerPolicy: "no-referrer", signal: t.signal });
    return { text: await r.text(), finalUrl: r.headers.get("x-final-url") || url, status: r.status };
  } finally {
    t.done();
  }
}

/** Fetch page source using the best available path (used by view-source and reader mode). */
export async function fetchSource(s: Settings, url: string, signal?: AbortSignal): Promise<{ text: string; egress: Egress; status: number; finalUrl: string }> {
  const cached = htmlCache.get(url);
  if (cached) return { text: cached, egress: "relay", status: 200, finalUrl: url };
  const host = hostOf(url);
  let res: ResolveResult | undefined;
  try {
    res = await resolveHost(host, { reason: "source" });
  } catch {
    /* continue; relays can still resolve */
  }
  const order: Egress[] = s.relayOnly ? [] : ["direct"];
  for (const e of s.egressOrder) order.push(e);
  let lastErr = "No egress available";
  for (const e of order) {
    if (e === "relay" && !s.relayUrl.trim()) continue;
    if (e === "tunnel" && !s.tunnelUrl.trim()) continue;
    const t0 = performance.now();
    try {
      let r: { text: string; finalUrl: string; status: number };
      if (e === "direct") {
        const resp = await fetch(url, { credentials: "omit", referrerPolicy: "no-referrer", signal });
        r = { text: await resp.text(), finalUrl: resp.url, status: resp.status };
      } else if (e === "relay") r = await fetchViaRelay(s, url, res, signal);
      else r = await fetchViaTunnel(s, url, res, signal);
      egressCounts[e]++;
      logRequest({ url, host, egress: e, status: String(r.status), ms: performance.now() - t0, note: "source fetch" });
      htmlCache.set(url, r.text);
      return { ...r, egress: e };
    } catch (err) {
      lastErr = err instanceof Error ? err.message : String(err);
      logRequest({ url, host, egress: e, status: "fail", ms: performance.now() - t0, note: lastErr });
    }
  }
  throw new Error(lastErr);
}

/* ------------------------------------------------------------------ */
/* Load planning                                                       */
/* ------------------------------------------------------------------ */
export interface LoadCtx {
  container: string;
  settings: Settings;
  signal: AbortSignal;
  muted: boolean;
  allowOnce?: boolean;
  allowHttp?: boolean;
  tryAnyway?: boolean;
  phase: (phase: string, progress: number) => void;
}

export interface LoadPlan {
  kind: "frame" | "srcdoc" | "error";
  finalUrl: string;
  upgraded: boolean;
  egress: Egress;
  src?: string;
  srcdoc?: string;
  processed?: Processed;
  error?: PaneError;
  resolution?: ResolveResult;
  /** direct frames are watched by transport probes; on 3 failures call failover() */
  watch?: boolean;
}

const err = (e: PaneError, finalUrl: string, upgraded = false): LoadPlan => ({ kind: "error", error: e, finalUrl, upgraded, egress: "direct" });

export function isExempt(s: Settings, host: string, allowOnce?: boolean) {
  return !!allowOnce || s.siteExceptions.includes(host.replace(/^www\./, ""));
}

async function viaEgress(order: Array<"relay" | "tunnel">, url: string, res: ResolveResult | undefined, ctx: LoadCtx, host: string): Promise<LoadPlan | null> {
  const s = ctx.settings;
  for (const e of order) {
    if (e === "relay" && !s.relayUrl.trim()) continue;
    if (e === "tunnel" && !s.tunnelUrl.trim()) continue;
    ctx.phase(e === "relay" ? "Fetching via relay" : "Fetching via DoH tunnel", 0.55);
    const t0 = performance.now();
    try {
      const r = e === "relay" ? await fetchViaRelay(s, url, res, ctx.signal) : await fetchViaTunnel(s, url, res, ctx.signal);
      if (ctx.signal.aborted) return null;
      egressCounts[e]++;
      logRequest({ url, host, egress: e, status: String(r.status), ms: performance.now() - t0, note: res?.https?.ech && s.echEnabled ? "ECH config forwarded" : "plain SNI" });
      htmlCache.set(url, r.text);
      const pr = processHtml(r.text, r.finalUrl, s, isExempt(s, host, ctx.allowOnce), ctx.muted);
      return { kind: "srcdoc", srcdoc: pr.srcdoc, processed: pr, finalUrl: r.finalUrl, upgraded: false, egress: e, resolution: res };
    } catch (er) {
      logRequest({ url, host, egress: e, status: "fail", ms: performance.now() - t0, note: er instanceof Error ? er.message : String(er) });
    }
  }
  return null;
}

/** Transparent failover after N transport failures: relay, then DoH-tunneled CONNECT. */
export async function failover(url: string, res: ResolveResult | undefined, ctx: LoadCtx): Promise<LoadPlan> {
  const host = hostOf(url);
  const plan = await viaEgress(ctx.settings.egressOrder, url, res, ctx, host);
  if (plan) return plan;
  const configured = ctx.settings.relayUrl.trim() || ctx.settings.tunnelUrl.trim();
  return err(
    {
      kind: "connect",
      title: "Can’t connect to the server",
      detail: configured
        ? `${host} did not complete a TCP/TLS handshake after ${ctx.settings.retryCount} attempts, and the configured relay and tunnel egress paths also failed.`
        : `${host} did not complete a TCP/TLS handshake after ${ctx.settings.retryCount} attempts. No alternate egress is configured — add an HTTPS relay or DoH tunnel in Settings → Network.`,
      host,
      code: "ERR_CONNECTION_FAILED",
    },
    url,
  );
}

export async function planLoad(input: string, ctx: LoadCtx): Promise<LoadPlan> {
  const s = ctx.settings;
  const u = parseUrl(input);
  if (!u || !/^https?:$/.test(u.protocol)) return err({ kind: "blocked", title: "Unsupported address", detail: "Only http and https addresses can be opened.", code: "ERR_UNSUPPORTED_SCHEME" }, input);
  let url = u.href;
  let host = u.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  let upgraded = false;
  const bare = host.replace(/^www\./, "");

  if (!navigator.onLine) return err({ kind: "offline", title: "You’re offline", detail: "This device has no network connection. Pages will load again as soon as you reconnect.", host, code: "ERR_INTERNET_DISCONNECTED" }, url);

  if (u.protocol === "http:" && s.httpsOnly && !isLocalHost(host) && !ctx.allowHttp) {
    u.protocol = "https:";
    url = u.href;
    upgraded = true;
  }

  const exempt = isExempt(s, bare, ctx.allowOnce);
  if (s.filtering && !exempt) {
    await whenFiltersReady(2500);
    const r = engine.check(url, { type: "subdocument" });
    if (r.blocked) {
      logRequest({ url, host, egress: "internal", status: "blocked", ms: 0, note: r.rule || "filter" });
      return err({ kind: "blocked", title: "Blocked by content filters", detail: `${host} matches a rule in ${r.list || "your filter lists"}. The request was stopped before any connection was made.`, rule: r.rule, list: r.list, host, code: "ERR_BLOCKED_BY_FILTER" }, url, upgraded);
    }
  }

  ctx.phase("Resolving " + host, 0.12);
  let res: ResolveResult | undefined;
  const t0 = performance.now();
  try {
    res = await resolveHost(host, { container: ctx.container, reason: "navigation" });
  } catch (e) {
    if (ctx.signal.aborted) return err({ kind: "dns", title: "Cancelled", detail: "", host }, url);
    // all DoH resolvers failed; relay/tunnel can still resolve on our behalf
    const plan = await viaEgress(s.egressOrder, url, undefined, ctx, host);
    if (plan) return { ...plan, upgraded };
    return err({ kind: "dns", title: "Name resolution failed", detail: `Every DNS-over-HTTPS resolver failed or timed out for ${host}. The system resolver was not consulted. ${e instanceof Error ? e.message.slice(0, 220) : ""}`, host, code: "ERR_DOH_UNAVAILABLE" }, url, upgraded);
  }
  if (ctx.signal.aborted) return err({ kind: "dns", title: "Cancelled", detail: "", host }, url);
  if (res.negative) {
    return err({ kind: "dns", title: "Server not found", detail: res.rcode === 3 ? `${host} does not exist (NXDOMAIN, confirmed by ${res.resolver}). Check the spelling or try searching instead.` : `${host} has no address records (NODATA from ${res.resolver}).`, host, code: res.rcode === 3 ? "ERR_NAME_NOT_RESOLVED" : "ERR_NO_ADDRESS" }, url, upgraded);
  }
  logRequest({ url, host, egress: "internal", status: res.source, ms: performance.now() - t0, note: `${[...res.v4, ...res.v6][0] ?? ""} via ${res.resolver}${res.https?.ech ? " · ECH" : ""}` });
  ctx.phase("Connecting to " + host, 0.34);

  const relayReady = !!s.relayUrl.trim();
  if (s.relayOnly) {
    if (!relayReady && !s.tunnelUrl.trim()) {
      return err({ kind: "relay-required", title: "Relay required", detail: "Strict mode is on: every page load must go through your relay so the host browser never resolves or connects to the site itself. Configure a relay or tunnel to continue.", host, code: "ERR_RELAY_REQUIRED" }, url, upgraded);
    }
    const plan = await viaEgress(s.egressOrder, url, res, ctx, host);
    if (plan) return { ...plan, upgraded };
    return failover(url, res, ctx);
  }

  if (!ctx.tryAnyway && frameRestricted(host)) {
    const plan = relayReady || s.tunnelUrl.trim() ? await viaEgress(s.egressOrder, url, res, ctx, host) : null;
    if (plan) return { ...plan, upgraded };
    return err({ kind: "framing", title: "This site can’t be shown in-app", detail: `${host} tells browsers not to embed it (X-Frame-Options / frame-ancestors). Route it through a relay to render it here, open it in a separate browser window, or try anyway.`, host, code: "ERR_FRAME_DENIED" }, url, upgraded);
  }

  logRequest({ url, host, egress: "direct", status: "load", ms: 0, note: upgraded ? "upgraded to HTTPS" : "frame" });
  egressCounts.direct++;
  return { kind: "frame", src: url, finalUrl: url, upgraded, egress: "direct", resolution: res, watch: true };
}

export { b64Encode };
