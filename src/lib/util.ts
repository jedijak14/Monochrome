import { useSyncExternalStore } from "react";

export const PRIVATE_WINDOW = typeof location !== "undefined" && new URLSearchParams(location.search).has("private");

/** Storage that never touches disk in a private window. */
const mem = new Map<string, string>();
export const storage = {
  get<T>(key: string, fallback: T): T {
    try {
      const raw = PRIVATE_WINDOW ? mem.get(key) : localStorage.getItem(key);
      return raw ? (JSON.parse(raw) as T) : fallback;
    } catch {
      return fallback;
    }
  },
  set(key: string, value: unknown) {
    const s = JSON.stringify(value);
    if (PRIVATE_WINDOW) {
      mem.set(key, s);
      return;
    }
    try {
      localStorage.setItem(key, s);
    } catch {
      /* quota: ignore */
    }
  },
  remove(key: string) {
    mem.delete(key);
    if (!PRIVATE_WINDOW) {
      try {
        localStorage.removeItem(key);
      } catch {
        /* ignore */
      }
    }
  },
};

export class Emitter {
  private v = 0;
  private l = new Set<() => void>();
  subscribe = (f: () => void) => {
    this.l.add(f);
    return () => {
      this.l.delete(f);
    };
  };
  getVersion = () => this.v;
  emit() {
    this.v++;
    this.l.forEach((f) => f());
  }
}

export function useEmitter(e: Emitter) {
  return useSyncExternalStore(e.subscribe, e.getVersion);
}

export const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);

export function debounce<A extends unknown[]>(fn: (...a: A) => void, ms: number) {
  let t: ReturnType<typeof setTimeout> | undefined;
  return (...a: A) => {
    if (t) clearTimeout(t);
    t = setTimeout(() => fn(...a), ms);
  };
}

export const clamp = (n: number, a: number, b: number) => Math.min(b, Math.max(a, n));

export function fmtBytes(n: number) {
  if (!isFinite(n) || n <= 0) return "0 B";
  const u = ["B", "KB", "MB", "GB", "TB"];
  const i = Math.min(u.length - 1, Math.floor(Math.log(n) / Math.log(1024)));
  return `${(n / Math.pow(1024, i)).toFixed(i === 0 ? 0 : 1)} ${u[i]}`;
}

export function fmtMs(n: number) {
  return n < 1 ? "<1 ms" : n < 1000 ? `${Math.round(n)} ms` : `${(n / 1000).toFixed(2)} s`;
}

export function fmtTime(t: number) {
  const d = new Date(t);
  return d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false });
}

export function fmtRelative(t: number) {
  const s = Math.round((Date.now() - t) / 1000);
  if (s < 5) return "now";
  if (s < 60) return `${s}s`;
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  if (s < 86400) return `${Math.floor(s / 3600)}h`;
  return `${Math.floor(s / 86400)}d`;
}

export function fmtDay(t: number) {
  const d = new Date(t);
  const today = new Date();
  const y = new Date(Date.now() - 86400000);
  if (d.toDateString() === today.toDateString()) return "Today";
  if (d.toDateString() === y.toDateString()) return "Yesterday";
  return d.toLocaleDateString([], { weekday: "long", month: "long", day: "numeric", year: "numeric" });
}

export const cx = (...a: Array<string | false | null | undefined>) => a.filter(Boolean).join(" ");

export function b64urlEncode(bytes: Uint8Array) {
  let s = "";
  for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function b64Encode(bytes: Uint8Array) {
  let s = "";
  for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
  return btoa(s);
}

export function b64Decode(b64: string) {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export function prefersReducedMotion() {
  return typeof matchMedia !== "undefined" && matchMedia("(prefers-reduced-motion: reduce)").matches;
}
