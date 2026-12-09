/**
 * Filter engine: parses Adblock-syntax lists (EasyList, EasyPrivacy, first-party cosmetics)
 * and compiles them into token / host-suffix indexes for sub-millisecond matching.
 */
import { Emitter } from "./util";

export const TYPE_BITS: Record<string, number> = {
  script: 1, image: 2, stylesheet: 4, css: 4, object: 8, xmlhttprequest: 16, xhr: 16, subdocument: 32, frame: 32,
  document: 64, doc: 64, other: 128, media: 256, font: 512, ping: 1024, websocket: 2048,
};
const ALL_TYPES = 0xfff & ~64;

interface NetRule {
  l: number; // list bit
  ex: boolean;
  imp: boolean;
  pat: string;
  tp: number; // 1 = third-party only, -1 = first-party only
  types: number;
  inc?: string[];
  exc?: string[];
  host?: string; // host-anchored
  pure?: boolean; // pure domain rule
  re?: RegExp | null;
  isRe?: boolean;
  src: string;
}

interface CosRule {
  l: number;
  sel: string;
  inc?: string[];
  exc?: string[];
}

export interface ListInfo {
  id: string;
  name: string;
  bit: number;
  network: number;
  cosmetic: number;
  builtin: boolean;
  enabled: boolean;
}

export interface BlockResult {
  blocked: boolean;
  rule?: string;
  list?: string;
  exception?: boolean;
}

const SEP = "(?:[^\\w\\d_.%-]|$)";
const TWO_LEVEL = new Set(["co.uk", "org.uk", "ac.uk", "gov.uk", "com.au", "net.au", "org.au", "co.jp", "co.nz", "com.br", "com.cn", "co.in", "co.za", "com.mx", "com.tr", "com.hk", "com.sg", "co.kr", "com.tw", "com.ar"]);

export function etld1(host: string) {
  const p = host.split(".");
  if (p.length <= 2 || /^\d+(\.\d+){3}$/.test(host)) return host;
  const two = p.slice(-2).join(".");
  return TWO_LEVEL.has(two) ? p.slice(-3).join(".") : two;
}

function hostSuffixes(host: string) {
  const out: string[] = [];
  let h = host;
  for (;;) {
    out.push(h);
    const i = h.indexOf(".");
    if (i < 0) break;
    h = h.slice(i + 1);
  }
  return out;
}

function patToRegex(pat: string, anchoredHost: boolean) {
  let p = pat;
  let pre = "";
  let post = "";
  if (anchoredHost) {
    p = p.slice(2);
    pre = "^[\\w-]+:\\/\\/(?:[^/?#]*\\.)?";
  } else if (p.startsWith("|")) {
    p = p.slice(1);
    pre = "^";
  }
  if (p.endsWith("|")) {
    p = p.slice(0, -1);
    post = "$";
  }
  const body = p.replace(/[.+?${}()[\]\\]/g, "\\$&").replace(/\*+/g, ".*").replace(/\^/g, SEP).replace(/\|/g, "\\|");
  return new RegExp(pre + body + post, "i");
}

function matchesDomains(pageHost: string, inc?: string[], exc?: string[]) {
  if (!inc && !exc) return true;
  const suf = hostSuffixes(pageHost);
  if (exc && exc.some((d) => suf.includes(d))) return false;
  if (inc && !inc.some((d) => suf.includes(d))) return false;
  return true;
}

function parseDomains(s: string, sep: string) {
  const inc: string[] = [];
  const exc: string[] = [];
  for (const d of s.split(sep)) {
    if (!d) continue;
    if (d[0] === "~") exc.push(d.slice(1).toLowerCase());
    else inc.push(d.toLowerCase());
  }
  return { inc: inc.length ? inc : undefined, exc: exc.length ? exc : undefined };
}

function tokenOf(pat: string): string | null {
  // pick longest bounded token not adjacent to wildcards
  let best: string | null = null;
  const re = /[a-z0-9]{3,}/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(pat))) {
    const s = m.index;
    const e = s + m[0].length;
    const before = s === 0 ? "|" : pat[s - 1];
    const after = e === pat.length ? "|" : pat[e];
    if (before === "*" || after === "*") continue;
    if (s === 0 && !pat.startsWith("|")) continue; // unanchored start: token may be partial
    if (e === pat.length && !pat.endsWith("|")) continue;
    if (!best || m[0].length > best.length) best = m[0];
  }
  return best ? best.toLowerCase() : null;
}

function keyOfSelector(sel: string): string | null {
  const s = sel.replace(/\[[^\]]*\]/g, "").replace(/\([^)]*\)/g, "");
  const parts = s.split(/[\s>+~]+/).filter(Boolean);
  const last = parts[parts.length - 1];
  if (!last) return null;
  const id = last.match(/#([\w-]+)/);
  if (id) return "#" + id[1];
  const cl = last.match(/\.([\w-]+)/);
  if (cl) return "." + cl[1];
  return null;
}

/** First-party cosmetic ruleset: consent walls, newsletter modals, sticky promos, chat nags. */
export const FIRST_PARTY_COSMETIC = `
###onetrust-consent-sdk
###onetrust-banner-sdk
###CybotCookiebotDialog
###cookie-law-info-bar
###cookiebanner
###cookie-banner
###cookie-notice
###gdpr-cookie-notice
###gdpr-consent-tool-wrapper
###truste-consent-track
###sp_message_container_
##.fc-consent-root
##.cc-window
##.cc-banner
##.cookie-banner
##.cookie-consent
##.cookie-notice
##.cookieconsent
##.cookiebar
##.js-cookie-consent
##.qc-cmp2-container
##div[id^="sp_message_container_"]
##div[class*="cookie-banner"]
##div[class*="CookieBanner"]
##div[id*="cookie-consent"]
##.newsletter-popup
##.newsletter-modal
##.email-signup-popup
##.modal-newsletter
##div[class*="newsletter-popup"]
##.popup-overlay[data-popup="newsletter"]
##.sticky-promo-bar
##.promo-banner-sticky
##.app-download-banner
##.smartbanner
##.smart-banner
##.open-in-app-banner
##.paywall-promo
##.subscribe-overlay
##.intercom-lightweight-app
##.drift-frame-controller
###hubspot-messages-iframe-container
##.zsiq_floatmain
##.fb_dialog
##.adsbygoogle
##.ad-slot
##.ad-container
##.advert
##.sponsored-content
##.taboola-container
##.outbrain-widget
##div[id^="taboola-"]
##div[id^="google_ads_iframe"]
`;

export const filterEvents = new Emitter();

class Engine {
  lists: ListInfo[] = [];
  enabledMask = 0;
  private byHost = new Map<string, NetRule[]>();
  private byToken = new Map<string, NetRule[]>();
  private rest: NetRule[] = [];
  private genericKey = new Map<string, CosRule[]>();
  private genericOther: CosRule[] = [];
  private genericEx = new Set<string>();
  private byDomain = new Map<string, CosRule[]>();
  total = 0;
  loading = false;
  ready = false;
  progress = 0;

  addList(info: Omit<ListInfo, "bit" | "network" | "cosmetic">) {
    const existing = this.lists.find((l) => l.id === info.id);
    if (existing) return existing;
    const li: ListInfo = { ...info, bit: 1 << this.lists.length, network: 0, cosmetic: 0 };
    this.lists.push(li);
    this.recomputeMask();
    return li;
  }
  setEnabled(id: string, on: boolean) {
    const l = this.lists.find((x) => x.id === id);
    if (l) l.enabled = on;
    this.recomputeMask();
    filterEvents.emit();
  }
  syncEnabled(map: Record<string, boolean>) {
    for (const l of this.lists) l.enabled = map[l.id] !== false;
    this.recomputeMask();
    filterEvents.emit();
  }
  private recomputeMask() {
    this.enabledMask = this.lists.reduce((m, l) => (l.enabled ? m | l.bit : m), 0);
  }

  parseLine(raw: string, li: ListInfo) {
    const line = raw.trim();
    if (!line || line[0] === "!" || line[0] === "[") return;
    const cs = line.indexOf("##");
    const ce = line.indexOf("#@#");
    if (cs >= 0 || ce >= 0) {
      const ex = ce >= 0 && (cs < 0 || ce < cs);
      const i = ex ? ce : cs;
      const sel = line.slice(i + (ex ? 3 : 2));
      if (!sel || /^\s/.test(sel)) return;
      const { inc, exc } = parseDomains(line.slice(0, i), ",");
      if (ex) {
        if (!inc) this.genericEx.add(sel);
        return;
      }
      const rule: CosRule = { l: li.bit, sel, inc, exc };
      li.cosmetic++;
      if (inc) {
        for (const d of inc) {
          const arr = this.byDomain.get(d);
          if (arr) arr.push(rule);
          else this.byDomain.set(d, [rule]);
        }
      } else {
        const k = keyOfSelector(sel);
        if (k) {
          const arr = this.genericKey.get(k);
          if (arr) arr.push(rule);
          else this.genericKey.set(k, [rule]);
        } else this.genericOther.push(rule);
      }
      this.total++;
      return;
    }
    this.parseNetwork(line, li);
  }

  private parseNetwork(line0: string, li: ListInfo) {
    let line = line0;
    let ex = false;
    if (line.startsWith("@@")) {
      ex = true;
      line = line.slice(2);
    }
    let tp = 0;
    let types = 0;
    let negTypes = 0;
    let imp = false;
    let inc: string[] | undefined;
    let exc: string[] | undefined;
    const di = line.lastIndexOf("$");
    if (di >= 0) {
      const tail = line.slice(di + 1);
      if (/^~?[a-z0-9_-]+(=[^,]*)?(,~?[a-z0-9_-]+(=[^,]*)?)*$/i.test(tail)) {
        line = line.slice(0, di);
        for (const o of tail.split(",")) {
          const eq = o.indexOf("=");
          const name = (eq < 0 ? o : o.slice(0, eq)).toLowerCase();
          const val = eq < 0 ? "" : o.slice(eq + 1);
          if (name === "third-party" || name === "3p") tp = 1;
          else if (name === "~third-party" || name === "~3p" || name === "first-party" || name === "1p") tp = -1;
          else if (name === "domain") ({ inc, exc } = parseDomains(val, "|"));
          else if (name === "important") imp = true;
          else if (name === "match-case") continue;
          else if (name[0] === "~" && TYPE_BITS[name.slice(1)]) negTypes |= TYPE_BITS[name.slice(1)];
          else if (TYPE_BITS[name]) types |= TYPE_BITS[name];
          else return; // unsupported option: drop rule rather than mis-apply it
        }
      }
    }
    if (!line) return;
    const rule: NetRule = { l: li.bit, ex, imp, pat: line, tp, types: types ? types : ALL_TYPES & ~negTypes, inc, exc, src: line0 };
    if (types === 0 && negTypes) rule.types = ALL_TYPES & ~negTypes;
    if (line.length > 2 && line[0] === "/" && line[line.length - 1] === "/") {
      try {
        rule.re = new RegExp(line.slice(1, -1), "i");
        rule.isRe = true;
      } catch {
        return;
      }
      this.rest.push(rule);
    } else {
      let indexed = false;
      if (line.startsWith("||")) {
        const m = line.match(/^\|\|([a-z0-9.-]+)/i);
        if (m) {
          const rest = line.slice(2 + m[1].length);
          if (rest === "" || rest === "^" || rest === "^|") rule.pure = true;
          if (rest === "" || /^[\^/:?|]/.test(rest)) {
            rule.host = m[1].toLowerCase();
            const arr = this.byHost.get(rule.host);
            if (arr) arr.push(rule);
            else this.byHost.set(rule.host, [rule]);
            indexed = true;
          }
        }
      }
      if (!indexed) {
        const tok = tokenOf(line.startsWith("||") ? line.slice(2) : line);
        if (tok && !line.startsWith("||")) {
          const arr = this.byToken.get(tok);
          if (arr) arr.push(rule);
          else this.byToken.set(tok, [rule]);
        } else this.rest.push(rule);
      }
    }
    li.network++;
    this.total++;
  }

  private test(r: NetRule, url: string, _host: string, pageHost: string, third: boolean, type: number): boolean {
    if (!(r.l & this.enabledMask)) return false;
    if (!(r.types & type)) return false;
    if (r.tp === 1 && !third) return false;
    if (r.tp === -1 && third) return false;
    if ((r.inc || r.exc) && !matchesDomains(pageHost, r.inc, r.exc)) return false;
    if (r.pure) return true;
    if (r.re === undefined) r.re = patToRegex(r.pat, !!r.host);
    return r.re!.test(url);
  }

  private find(url: string, host: string, pageHost: string, third: boolean, type: number, wantEx: boolean): NetRule | null {
    for (const s of hostSuffixes(host)) {
      const arr = this.byHost.get(s);
      if (arr) for (const r of arr) if (r.ex === wantEx && this.test(r, url, host, pageHost, third, type)) return r;
    }
    const lower = url.toLowerCase();
    const seen = new Set<string>();
    const re = /[a-z0-9]{3,}/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(lower))) {
      const t = m[0];
      if (seen.has(t)) continue;
      seen.add(t);
      const arr = this.byToken.get(t);
      if (arr) for (const r of arr) if (r.ex === wantEx && this.test(r, url, host, pageHost, third, type)) return r;
    }
    for (const r of this.rest) if (r.ex === wantEx && this.test(r, url, host, pageHost, third, type)) return r;
    return null;
  }

  check(url: string, opts: { pageUrl?: string; type?: string } = {}): BlockResult {
    if (!this.enabledMask) return { blocked: false };
    let host: string;
    try {
      host = new URL(url).hostname.toLowerCase();
    } catch {
      return { blocked: false };
    }
    let pageHost = host;
    if (opts.pageUrl) {
      try {
        pageHost = new URL(opts.pageUrl).hostname.toLowerCase();
      } catch {
        /* keep */
      }
    }
    const third = etld1(host) !== etld1(pageHost);
    const type = TYPE_BITS[opts.type || "subdocument"] || 128;
    const hit = this.find(url, host, pageHost, third, type, false);
    if (!hit) return { blocked: false };
    const list = this.lists.find((l) => l.bit === hit.l)?.name;
    if (!hit.imp) {
      const ex = this.find(url, host, pageHost, third, type, true);
      if (ex) return { blocked: false, rule: ex.src, list: this.lists.find((l) => l.bit === ex.l)?.name, exception: true };
    }
    return { blocked: true, rule: hit.src, list };
  }

  /** Candidate cosmetic selectors for a document, given the ids/classes it contains. */
  cosmetic(host: string, ids: Iterable<string>, classes: Iterable<string>): string[] {
    const out = new Set<string>();
    const mask = this.enabledMask;
    const push = (r: CosRule) => {
      if ((r.l & mask) && !this.genericEx.has(r.sel) && matchesDomains(host, r.inc, r.exc)) out.add(r.sel);
    };
    for (const id of ids) this.genericKey.get("#" + id)?.forEach(push);
    for (const c of classes) this.genericKey.get("." + c)?.forEach(push);
    this.genericOther.forEach(push);
    for (const s of hostSuffixes(host)) this.byDomain.get(s)?.forEach(push);
    return [...out];
  }

  removeRules(bit: number) {
    const strip = <K,>(m: Map<K, Array<{ l: number }>>) => {
      for (const [k, arr] of m) {
        const f = arr.filter((r) => r.l !== bit);
        if (f.length) m.set(k, f);
        else m.delete(k);
      }
    };
    strip(this.byHost as Map<string, NetRule[]>);
    strip(this.byToken as Map<string, NetRule[]>);
    strip(this.genericKey as Map<string, CosRule[]>);
    strip(this.byDomain as Map<string, CosRule[]>);
    this.rest = this.rest.filter((r) => r.l !== bit);
    this.genericOther = this.genericOther.filter((r) => r.l !== bit);
  }

  async loadText(text: string, li: ListInfo, onProgress?: (p: number) => void) {
    const lines = text.split("\n");
    const CH = 5000;
    for (let i = 0; i < lines.length; i += CH) {
      const end = Math.min(lines.length, i + CH);
      for (let j = i; j < end; j++) this.parseLine(lines[j], li);
      onProgress?.(end / lines.length);
      await new Promise((r) => setTimeout(r, 0));
    }
    filterEvents.emit();
  }
}

export const engine = new Engine();

async function gunzipB64(b64: string): Promise<string> {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"));
  return new Response(stream).text();
}

let started = false;

/** Resolves once the lists finish compiling (or after `ms`), so early navigations are never unfiltered. */
export function whenFiltersReady(ms: number): Promise<void> {
  if (engine.ready || !started) return Promise.resolve();
  return new Promise((resolve) => {
    const t = setTimeout(done, ms);
    const off = filterEvents.subscribe(() => engine.ready && done());
    function done() {
      clearTimeout(t);
      off();
      resolve();
    }
  });
}
export async function initFilters(enabled: Record<string, boolean>, customRules: string) {
  if (started) return;
  started = true;
  engine.loading = true;
  const fp = engine.addList({ id: "firstparty", name: "First-party cosmetic ruleset", builtin: true, enabled: enabled.firstparty !== false });
  const custom = engine.addList({ id: "custom", name: "Custom rules", builtin: false, enabled: enabled.custom !== false });
  const el = engine.addList({ id: "easylist", name: "EasyList", builtin: true, enabled: enabled.easylist !== false });
  const ep = engine.addList({ id: "easyprivacy", name: "EasyPrivacy", builtin: true, enabled: enabled.easyprivacy !== false });
  await engine.loadText(FIRST_PARTY_COSMETIC, fp);
  await engine.loadText(customRules, custom);
  try {
    if (typeof DecompressionStream === "undefined") throw new Error("DecompressionStream unavailable");
    const data = await import("./listdata");
    const [a, b] = await Promise.all([gunzipB64(data.EASYLIST_GZ), gunzipB64(data.EASYPRIVACY_GZ)]);
    await engine.loadText(a, el, (p) => {
      engine.progress = p * 0.6;
      filterEvents.emit();
    });
    await engine.loadText(b, ep, (p) => {
      engine.progress = 0.6 + p * 0.4;
      filterEvents.emit();
    });
  } catch {
    /* lists unavailable: built-in cosmetic rules remain active */
  }
  engine.progress = 1;
  engine.loading = false;
  engine.ready = true;
  filterEvents.emit();
}

export async function reloadCustomRules(text: string) {
  const li = engine.lists.find((l) => l.id === "custom");
  if (!li) return;
  engine.removeRules(li.bit);
  li.network = 0;
  li.cosmetic = 0;
  await engine.loadText(text, li);
}

export function shouldBlockNavigation(url: string) {
  return engine.check(url, { type: "subdocument" });
}
