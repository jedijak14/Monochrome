/**
 * Resolver stack: DNS-over-HTTPS only, bootstrapped by hardcoded IP, hedged across a pool,
 * JSON + RFC 8484 wireformat, own CNAME chasing, HTTPS-RR (ECH) discovery,
 * TTL-honoring cache with negative caching, stale-while-revalidate and persistence.
 */
import { Emitter, PRIVATE_WINDOW, b64Encode, b64Decode, b64urlEncode, debounce, storage } from "./util";

export interface ResolverCfg {
  id: string;
  name: string;
  ip: string;
  jsonUrl?: string;
  wireUrl?: string;
  enabled: boolean;
}

export interface HttpsInfo {
  priority: number;
  target: string;
  alpn: string[];
  port?: number;
  ech?: string;
  ipv4: string[];
  ipv6: string[];
}

export interface Resolution {
  host: string;
  v4: string[];
  v6: string[];
  chain: string[];
  https?: HttpsInfo;
  ttl: number;
  fetchedAt: number;
  expires: number;
  rcode: number;
  resolver: string;
  protocol: "json" | "wire" | "literal";
  latency: number;
  negative?: boolean;
}

export type LookupSource = "cache" | "stale" | "network" | "literal" | "error";
export interface LookupLog {
  id: number;
  time: number;
  host: string;
  container: string;
  source: LookupSource;
  latency: number;
  resolver: string;
  protocol: string;
  rcode: number;
  addrs: string[];
  chain: string[];
  ech: boolean;
  reason: string;
  error?: string;
}

export const DEFAULT_RESOLVERS: ResolverCfg[] = [
  { id: "cf1", name: "Cloudflare 1.1.1.1", ip: "1.1.1.1", jsonUrl: "https://1.1.1.1/dns-query", wireUrl: "https://1.1.1.1/dns-query", enabled: true },
  { id: "cf2", name: "Cloudflare 1.0.0.1", ip: "1.0.0.1", jsonUrl: "https://1.0.0.1/dns-query", wireUrl: "https://1.0.0.1/dns-query", enabled: true },
  { id: "q9", name: "Quad9 9.9.9.9", ip: "9.9.9.9", jsonUrl: "https://9.9.9.9:5053/dns-query", wireUrl: "https://9.9.9.9/dns-query", enabled: true },
  { id: "g1", name: "Google 8.8.8.8", ip: "8.8.8.8", jsonUrl: "https://8.8.8.8/resolve", wireUrl: "https://8.8.8.8/dns-query", enabled: true },
  { id: "g2", name: "Google 8.8.4.4", ip: "8.8.4.4", jsonUrl: "https://8.8.4.4/resolve", wireUrl: "https://8.8.4.4/dns-query", enabled: true },
  { id: "q9b", name: "Quad9 alt 149.112.112.112", ip: "149.112.112.112", wireUrl: "https://149.112.112.112/dns-query", jsonUrl: "https://149.112.112.112:5053/dns-query", enabled: true },
  { id: "nx1", name: "NextDNS 45.90.28.0", ip: "45.90.28.0", wireUrl: "https://45.90.28.0/dns-query", enabled: true },
  { id: "nx2", name: "NextDNS 45.90.30.0", ip: "45.90.30.0", wireUrl: "https://45.90.30.0/dns-query", enabled: true },
];

const T = { A: 1, NS: 2, CNAME: 5, SOA: 6, AAAA: 28, OPT: 41, HTTPS: 65 } as const;
type QType = "A" | "AAAA" | "HTTPS";

interface Rec {
  name: string;
  type: number;
  ttl: number;
  data: string;
  https?: HttpsInfo;
}
interface Answer {
  rcode: number;
  answers: Rec[];
  authority: Rec[];
  resolver: string;
  protocol: "json" | "wire";
}

/* ---------------- wire format ---------------- */

export function encodeQuery(name: string, type: QType): Uint8Array {
  const labels = name.replace(/\.$/, "").split(".");
  let len = 12 + 1 + 4 + 11; // header + root + qtype/qclass + OPT
  for (const l of labels) len += l.length + 1;
  const buf = new Uint8Array(len);
  const dv = new DataView(buf.buffer);
  dv.setUint16(0, 0); // id 0 per RFC 8484
  dv.setUint16(2, 0x0100); // RD
  dv.setUint16(4, 1);
  dv.setUint16(10, 1); // ARCOUNT (OPT)
  let o = 12;
  for (const l of labels) {
    buf[o++] = l.length;
    for (let i = 0; i < l.length; i++) buf[o++] = l.charCodeAt(i);
  }
  buf[o++] = 0;
  dv.setUint16(o, T[type]);
  dv.setUint16(o + 2, 1);
  o += 4;
  buf[o++] = 0; // OPT root
  dv.setUint16(o, T.OPT);
  dv.setUint16(o + 2, 1232); // udp payload size
  dv.setUint32(o + 4, 0);
  dv.setUint16(o + 8, 0);
  return buf;
}

function readName(buf: Uint8Array, start: number): [string, number] {
  const labels: string[] = [];
  let o = start;
  let end = -1;
  let hops = 0;
  for (;;) {
    const len = buf[o];
    if (len === undefined) throw new Error("dns: truncated name");
    if (len === 0) {
      o++;
      break;
    }
    if ((len & 0xc0) === 0xc0) {
      if (end < 0) end = o + 2;
      o = ((len & 0x3f) << 8) | buf[o + 1];
      if (++hops > 20) throw new Error("dns: pointer loop");
      continue;
    }
    labels.push(String.fromCharCode(...buf.subarray(o + 1, o + 1 + len)));
    o += len + 1;
  }
  return [labels.join(".").toLowerCase(), end < 0 ? o : end];
}

function ip6(b: Uint8Array) {
  const g: string[] = [];
  for (let i = 0; i < 16; i += 2) g.push(((b[i] << 8) | b[i + 1]).toString(16));
  const s = g.join(":");
  return s.replace(/(^|:)0(:0)+(:|$)/, "::").replace(/:{3,}/, "::");
}

function parseHttpsRdata(buf: Uint8Array, o: number, end: number): HttpsInfo {
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const priority = dv.getUint16(o);
  const [target, n] = readName(buf, o + 2);
  o = n;
  const info: HttpsInfo = { priority, target: target || ".", alpn: [], ipv4: [], ipv6: [] };
  while (o + 4 <= end) {
    const key = dv.getUint16(o);
    const l = dv.getUint16(o + 2);
    const v = buf.subarray(o + 4, o + 4 + l);
    o += 4 + l;
    if (key === 1) {
      let p = 0;
      while (p < v.length) {
        const n2 = v[p++];
        info.alpn.push(String.fromCharCode(...v.subarray(p, p + n2)));
        p += n2;
      }
    } else if (key === 3) info.port = (v[0] << 8) | v[1];
    else if (key === 4) for (let i = 0; i + 4 <= v.length; i += 4) info.ipv4.push(Array.from(v.subarray(i, i + 4)).join("."));
    else if (key === 5) info.ech = b64Encode(v);
    else if (key === 6) for (let i = 0; i + 16 <= v.length; i += 16) info.ipv6.push(ip6(v.subarray(i, i + 16)));
  }
  return info;
}

export function decodeMessage(buf: Uint8Array): { rcode: number; answers: Rec[]; authority: Rec[] } {
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const rcode = dv.getUint16(2) & 0xf;
  const qd = dv.getUint16(4);
  const an = dv.getUint16(6);
  const ns = dv.getUint16(8);
  let o = 12;
  for (let i = 0; i < qd; i++) {
    o = readName(buf, o)[1] + 4;
  }
  const readRecs = (count: number): Rec[] => {
    const out: Rec[] = [];
    for (let i = 0; i < count; i++) {
      const [name, n] = readName(buf, o);
      const type = dv.getUint16(n);
      const ttl = dv.getUint32(n + 4);
      const rdlen = dv.getUint16(n + 8);
      const rd = n + 10;
      o = rd + rdlen;
      let data = "";
      let https: HttpsInfo | undefined;
      if (type === T.A) data = Array.from(buf.subarray(rd, rd + 4)).join(".");
      else if (type === T.AAAA) data = ip6(buf.subarray(rd, rd + 16));
      else if (type === T.CNAME || type === T.NS) data = readName(buf, rd)[0];
      else if (type === T.SOA) {
        const [, a] = readName(buf, rd);
        const [, b] = readName(buf, a);
        data = String(dv.getUint32(b + 16));
      } else if (type === T.HTTPS) {
        https = parseHttpsRdata(buf, rd, rd + rdlen);
        data = `${https.priority} ${https.target}`;
      }
      out.push({ name, type, ttl, data, https });
    }
    return out;
  };
  const answers = readRecs(an);
  const authority = readRecs(ns);
  return { rcode, answers, authority };
}

function parseHttpsPresentation(data: string): HttpsInfo | undefined {
  const hex = data.match(/^\\#\s+(\d+)\s+([0-9a-fA-F\s]+)$/);
  if (hex) {
    const bytes = new Uint8Array(hex[2].replace(/\s+/g, "").match(/../g)!.map((h) => parseInt(h, 16)));
    return parseHttpsRdata(bytes, 0, bytes.length);
  }
  const m = data.match(/^(\d+)\s+(\S+)\s*(.*)$/);
  if (!m) return undefined;
  const info: HttpsInfo = { priority: +m[1], target: m[2].replace(/\.$/, "") || ".", alpn: [], ipv4: [], ipv6: [] };
  const rest = m[3];
  const alpn = rest.match(/alpn="?([^"\s]+)"?/);
  if (alpn) info.alpn = alpn[1].split(",");
  const port = rest.match(/port=(\d+)/);
  if (port) info.port = +port[1];
  const ech = rest.match(/ech="?([A-Za-z0-9+/=]+)"?/);
  if (ech) info.ech = ech[1];
  const v4 = rest.match(/ipv4hint="?([^"\s]+)"?/);
  if (v4) info.ipv4 = v4[1].split(",");
  const v6 = rest.match(/ipv6hint="?([^"\s]+)"?/);
  if (v6) info.ipv6 = v6[1].split(",");
  return info;
}

/* ---------------- health ---------------- */

export interface Health {
  ewma: number;
  fails: number;
  queries: number;
  wins: number;
  last: number;
  lastError: string;
  lastOk: number;
}
const health = new Map<string, Health>();
const H = (id: string): Health => {
  let h = health.get(id);
  if (!h) health.set(id, (h = { ewma: 120, fails: 0, queries: 0, wins: 0, last: 0, lastError: "", lastOk: 0 }));
  return h;
};

export const dnsEvents = new Emitter();
export const dnsLog: LookupLog[] = [];
let logSeq = 0;
const stats = { hits: 0, stale: 0, misses: 0, negHits: 0, errors: 0 };

let cfg = { resolvers: DEFAULT_RESOLVERS, hedgeMs: 400, timeoutMs: 4000 };
export function configureDns(c: Partial<typeof cfg>) {
  cfg = { ...cfg, ...c };
  dnsEvents.emit();
}
export const getDnsConfig = () => cfg;

/* ---------------- single DoH attempt ---------------- */

let protoToggle = 0;

async function doFetch(url: string, init: RequestInit, signal: AbortSignal, timeout: number) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(new Error("timeout")), timeout);
  const onAbort = () => ctrl.abort(signal.reason);
  signal.addEventListener("abort", onAbort);
  try {
    const r = await fetch(url, { ...init, signal: ctrl.signal, credentials: "omit", referrerPolicy: "no-referrer", cache: "no-store" });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return r;
  } finally {
    clearTimeout(t);
    signal.removeEventListener("abort", onAbort);
  }
}

async function queryJson(r: ResolverCfg, name: string, type: QType, signal: AbortSignal): Promise<Answer> {
  const res = await doFetch(`${r.jsonUrl}?name=${encodeURIComponent(name)}&type=${type}`, { headers: { accept: "application/dns-json" } }, signal, cfg.timeoutMs);
  const j = await res.json();
  const map = (arr: Array<{ name: string; type: number; TTL: number; data: string }> | undefined): Rec[] =>
    (arr || []).map((a) => {
      const rec: Rec = { name: a.name.replace(/\.$/, "").toLowerCase(), type: a.type, ttl: a.TTL, data: String(a.data).replace(/\.$/, "") };
      if (a.type === T.HTTPS) rec.https = parseHttpsPresentation(String(a.data));
      if (a.type === T.SOA) rec.data = String(a.data).trim().split(/\s+/).pop() || "60";
      return rec;
    });
  return { rcode: j.Status ?? 0, answers: map(j.Answer), authority: map(j.Authority), resolver: r.name, protocol: "json" };
}

async function queryWire(r: ResolverCfg, name: string, type: QType, signal: AbortSignal): Promise<Answer> {
  const q = b64urlEncode(encodeQuery(name, type));
  const res = await doFetch(`${r.wireUrl}?dns=${q}`, { headers: { accept: "application/dns-message" } }, signal, cfg.timeoutMs);
  const buf = new Uint8Array(await res.arrayBuffer());
  const m = decodeMessage(buf);
  return { ...m, resolver: r.name, protocol: "wire" };
}

async function attempt(r: ResolverCfg, name: string, type: QType, signal: AbortSignal): Promise<Answer> {
  const h = H(r.id);
  h.queries++;
  const start = performance.now();
  const order: Array<"json" | "wire"> = [];
  if (r.wireUrl && r.jsonUrl) order.push(protoToggle++ % 2 === 0 ? "wire" : "json", protoToggle % 2 === 0 ? "wire" : "json");
  else order.push(r.wireUrl ? "wire" : "json");
  // second entry is the opposite protocol of the first
  if (order.length === 2) order[1] = order[0] === "wire" ? "json" : "wire";
  let lastErr: unknown;
  for (const p of order) {
    try {
      const a = p === "wire" ? await queryWire(r, name, type, signal) : await queryJson(r, name, type, signal);
      const ms = performance.now() - start;
      h.ewma = h.ewma * 0.7 + ms * 0.3;
      h.fails = 0;
      h.last = ms;
      h.lastOk = Date.now();
      return a;
    } catch (e) {
      lastErr = e;
      if (signal.aborted) throw e;
    }
  }
  h.fails++;
  h.lastError = lastErr instanceof Error ? lastErr.message : String(lastErr);
  throw lastErr;
}

/** Hedged race: start best resolver now, add another every hedgeMs (or immediately on failure). First answer wins. */
function hedged(name: string, type: QType): Promise<Answer> {
  const pool = cfg.resolvers
    .filter((r) => r.enabled && (r.jsonUrl || r.wireUrl))
    .sort((a, b) => H(a.id).ewma + H(a.id).fails * 600 - (H(b.id).ewma + H(b.id).fails * 600));
  if (!pool.length) return Promise.reject(new Error("No resolvers enabled"));
  return new Promise<Answer>((resolve, reject) => {
    let started = 0;
    let failed = 0;
    let done = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const ctrls: AbortController[] = [];
    const errs: string[] = [];
    const next = () => {
      if (done || started >= pool.length) return;
      if (timer) clearTimeout(timer);
      const r = pool[started++];
      const c = new AbortController();
      ctrls.push(c);
      if (started < pool.length) timer = setTimeout(next, cfg.hedgeMs);
      attempt(r, name, type, c.signal).then(
        (a) => {
          if (done) return;
          done = true;
          if (timer) clearTimeout(timer);
          H(r.id).wins++;
          ctrls.forEach((x) => x !== c && x.abort(new Error("lost race")));
          resolve(a);
        },
        (e) => {
          failed++;
          errs.push(`${r.name}: ${e instanceof Error ? e.message : e}`);
          if (done) return;
          if (failed >= pool.length) {
            done = true;
            if (timer) clearTimeout(timer);
            reject(new Error(errs.join("; ")));
          } else next();
        },
      );
    };
    next();
  });
}

/* ---------------- cache ---------------- */

const STALE_WINDOW = 24 * 3600 * 1000;
const cache = new Map<string, Resolution>();
const inflight = new Map<string, Promise<Resolution>>();
const CACHE_KEY = "dns.cache.v1";

(function load() {
  const saved = storage.get<Array<[string, Resolution]>>(CACHE_KEY, []);
  const now = Date.now();
  for (const [k, v] of saved) if (v.expires + STALE_WINDOW > now) cache.set(k, v);
})();

const persist = debounce(() => {
  if (PRIVATE_WINDOW) return;
  const now = Date.now();
  const entries = [...cache.entries()].filter(([, v]) => v.expires + STALE_WINDOW > now).slice(-600);
  storage.set(CACHE_KEY, entries);
}, 1200);

export function cacheEntries() {
  return [...cache.entries()].map(([k, v]) => ({ key: k, ...v }));
}
export function clearDnsCache() {
  cache.clear();
  storage.remove(CACHE_KEY);
  dnsEvents.emit();
}
export function dnsStats() {
  return {
    ...stats,
    cacheSize: cache.size,
    health: cfg.resolvers.map((r) => ({ resolver: r, h: { ...H(r.id) } })),
  };
}

const IPV4 = /^\d{1,3}(\.\d{1,3}){3}$/;
export const isIp = (h: string) => IPV4.test(h) || h.includes(":");

/* ---------------- resolution ---------------- */

async function collect(name: string, type: QType) {
  const a = await hedged(name, type);
  return a;
}

async function networkResolve(host: string): Promise<Resolution> {
  const start = performance.now();
  let name = host;
  const chain: string[] = [];
  let v4: string[] = [];
  let v6: string[] = [];
  let minTtl = Infinity;
  let rcode = 0;
  let resolver = "";
  let protocol: "json" | "wire" = "json";
  let soaTtl = 60;

  const httpsP = collect(host, "HTTPS").catch(() => undefined);

  for (let depth = 0; depth < 10; depth++) {
    const [a, aaaa] = await Promise.all([collect(name, "A"), collect(name, "AAAA").catch(() => undefined)]);
    resolver = a.resolver;
    protocol = a.protocol;
    rcode = a.rcode;
    const all = [...a.answers, ...(aaaa?.answers ?? [])];
    // follow CNAMEs ourselves
    let cur = name;
    const seen = new Set<string>();
    for (;;) {
      const c = all.find((r) => r.type === T.CNAME && r.name === cur);
      if (!c || seen.has(cur)) break;
      seen.add(cur);
      chain.push(c.data);
      minTtl = Math.min(minTtl, c.ttl);
      cur = c.data;
    }
    const addrs4 = all.filter((r) => r.type === T.A && r.name === cur);
    const addrs6 = all.filter((r) => r.type === T.AAAA && r.name === cur);
    for (const r of [...addrs4, ...addrs6]) minTtl = Math.min(minTtl, r.ttl);
    v4 = addrs4.map((r) => r.data);
    v6 = addrs6.map((r) => r.data);
    const soa = a.authority.find((r) => r.type === T.SOA);
    if (soa) soaTtl = Math.min(soa.ttl, parseInt(soa.data) || 60);
    if (v4.length || v6.length || rcode !== 0 || cur === name) break;
    name = cur; // terminal CNAME not answered inline: resolve it through the same DoH path
  }

  let https: HttpsInfo | undefined;
  try {
    const h = await httpsP;
    const rec = h?.answers.filter((r) => r.type === T.HTTPS && r.https).sort((x, y) => x.https!.priority - y.https!.priority)[0];
    if (rec?.https) {
      https = rec.https;
      if (https.priority === 0 && https.target !== "." && https.target !== host) {
        const alias = await collect(https.target, "HTTPS").catch(() => undefined);
        const r2 = alias?.answers.find((r) => r.type === T.HTTPS && r.https);
        if (r2?.https) https = r2.https;
      }
      minTtl = Math.min(minTtl, rec.ttl);
    }
  } catch {
    /* no HTTPS RR */
  }

  const negative = rcode !== 0 || (!v4.length && !v6.length);
  const ttl = negative ? Math.min(Math.max(soaTtl, 15), 300) : Math.max(5, isFinite(minTtl) ? minTtl : 60);
  const now = Date.now();
  return {
    host, v4, v6, chain, https, ttl, fetchedAt: now, expires: now + ttl * 1000, rcode, resolver, protocol,
    latency: performance.now() - start, negative,
  };
}

function log(e: Omit<LookupLog, "id" | "time">) {
  dnsLog.unshift({ id: ++logSeq, time: Date.now(), ...e });
  if (dnsLog.length > 300) dnsLog.length = 300;
  dnsEvents.emit();
}

function refresh(key: string, host: string, container: string, reason: string): Promise<Resolution> {
  const existing = inflight.get(key);
  if (existing) return existing;
  const p = networkResolve(host).then(
    (res) => {
      cache.set(key, res);
      persist();
      stats.misses++;
      log({ host, container, source: "network", latency: res.latency, resolver: res.resolver, protocol: res.protocol, rcode: res.rcode, addrs: [...res.v4, ...res.v6], chain: res.chain, ech: !!res.https?.ech, reason });
      return res;
    },
    (err) => {
      stats.errors++;
      log({ host, container, source: "error", latency: 0, resolver: "—", protocol: "—", rcode: -1, addrs: [], chain: [], ech: false, reason, error: err instanceof Error ? err.message : String(err) });
      throw err;
    },
  ).finally(() => inflight.delete(key));
  inflight.set(key, p);
  return p;
}

export interface ResolveResult extends Resolution {
  source: LookupSource;
}

/** Resolve a hostname. Never touches the OS resolver. Cache partitioned per container. */
export async function resolveHost(hostRaw: string, opts: { container?: string; force?: boolean; reason?: string } = {}): Promise<ResolveResult> {
  const host = hostRaw.toLowerCase().replace(/^\[|\]$/g, "").replace(/\.$/, "");
  const container = opts.container || "default";
  const reason = opts.reason || "navigation";
  if (isIp(host)) {
    const res: ResolveResult = {
      host, v4: IPV4.test(host) ? [host] : [], v6: IPV4.test(host) ? [] : [host], chain: [], ttl: 3600, fetchedAt: Date.now(), expires: Date.now() + 3600e3,
      rcode: 0, resolver: "literal", protocol: "literal", latency: 0, source: "literal",
    };
    return res;
  }
  if (host === "localhost" || host.endsWith(".localhost")) {
    return { host, v4: ["127.0.0.1"], v6: ["::1"], chain: [], ttl: 3600, fetchedAt: Date.now(), expires: Date.now() + 3600e3, rcode: 0, resolver: "built-in", protocol: "literal", latency: 0, source: "literal" };
  }
  const key = `${container}|${host}`;
  const hit = cache.get(key);
  const now = Date.now();
  if (hit && !opts.force) {
    if (hit.expires > now) {
      if (hit.negative) stats.negHits++;
      else stats.hits++;
      log({ host, container, source: "cache", latency: 0, resolver: hit.resolver, protocol: hit.protocol, rcode: hit.rcode, addrs: [...hit.v4, ...hit.v6], chain: hit.chain, ech: !!hit.https?.ech, reason });
      return { ...hit, source: "cache" };
    }
    if (hit.expires + STALE_WINDOW > now && !hit.negative) {
      stats.stale++;
      log({ host, container, source: "stale", latency: 0, resolver: hit.resolver, protocol: hit.protocol, rcode: hit.rcode, addrs: [...hit.v4, ...hit.v6], chain: hit.chain, ech: !!hit.https?.ech, reason: "stale-while-revalidate" });
      refresh(key, host, container, "revalidate").catch(() => undefined);
      return { ...hit, source: "stale" };
    }
  }
  const res = await refresh(key, host, container, reason);
  return { ...res, source: "network" };
}

/** Warm the cache without surfacing errors (hover, top suggestion). */
export function warm(host: string, container?: string) {
  if (!host || isIp(host)) return;
  resolveHost(host, { container, reason: "speculative" }).catch(() => undefined);
}

/** Test each resolver individually (for the Network panel). */
export async function testResolvers() {
  await Promise.all(
    cfg.resolvers.map(async (r) => {
      const c = new AbortController();
      try {
        await attempt(r, "example.com", "A", c.signal);
      } catch {
        /* recorded in health */
      }
    }),
  );
  dnsEvents.emit();
}

export { b64Decode };
