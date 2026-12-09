import { Emitter, storage, uid } from "./util";

export interface DL {
  id: string;
  url: string;
  filename: string;
  total: number;
  received: number;
  state: "active" | "paused" | "done" | "error" | "canceled";
  error?: string;
  started: number;
  speed: number;
  blobUrl?: string;
  resumable: boolean;
}

export const dlEvents = new Emitter();
const KEY = "downloads.v1";
export let downloads: DL[] = storage.get<DL[]>(KEY, []).map((d) => ({ ...d, blobUrl: undefined, speed: 0, state: d.state === "done" ? "done" : "canceled" }));

interface RT {
  chunks: Uint8Array[];
  ctrl: AbortController;
  lastEmit: number;
  lastBytes: number;
  lastT: number;
}
const rt = new Map<string, RT>();

function save() {
  storage.set(KEY, downloads.filter((d) => d.state === "done").slice(0, 100));
}
function commit() {
  downloads = [...downloads];
  dlEvents.emit();
}

export function saveBlob(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

export function filenameFor(url: string) {
  try {
    const u = new URL(url);
    const last = decodeURIComponent(u.pathname.split("/").filter(Boolean).pop() || "");
    return last || u.hostname.replace(/^www\./, "") + ".html";
  } catch {
    return "download";
  }
}

async function run(d: DL) {
  let r = rt.get(d.id);
  if (!r) rt.set(d.id, (r = { chunks: [], ctrl: new AbortController(), lastEmit: 0, lastBytes: 0, lastT: performance.now() }));
  r.ctrl = new AbortController();
  d.state = "active";
  d.error = undefined;
  commit();
  const headers: Record<string, string> = {};
  if (d.received > 0) headers.Range = `bytes=${d.received}-`;
  try {
    const resp = await fetch(d.url, { headers, signal: r.ctrl.signal, credentials: "omit", referrerPolicy: "no-referrer" });
    if (!resp.ok && resp.status !== 206) throw new Error(`Server responded ${resp.status}`);
    if (d.received > 0 && resp.status !== 206) {
      r.chunks = [];
      d.received = 0;
    }
    const len = Number(resp.headers.get("content-length")) || 0;
    const cr = resp.headers.get("content-range")?.match(/\/(\d+)$/);
    d.total = cr ? Number(cr[1]) : d.received + len || d.total;
    d.resumable = resp.status === 206 || resp.headers.get("accept-ranges") === "bytes";
    if (!resp.body) {
      const buf = new Uint8Array(await resp.arrayBuffer());
      r.chunks.push(buf);
      d.received += buf.length;
    } else {
      const reader = resp.body.getReader();
      r.lastBytes = d.received;
      r.lastT = performance.now();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        r.chunks.push(value);
        d.received += value.length;
        const now = performance.now();
        if (now - r.lastEmit > 120) {
          d.speed = ((d.received - r.lastBytes) / Math.max(1, now - r.lastT)) * 1000;
          r.lastBytes = d.received;
          r.lastT = now;
          r.lastEmit = now;
          commit();
        }
      }
    }
    const blob = new Blob(r.chunks as BlobPart[]);
    d.total = d.total || blob.size;
    d.received = blob.size;
    d.speed = 0;
    d.state = "done";
    d.blobUrl = URL.createObjectURL(blob);
    r.chunks = [];
    saveBlobUrl(d);
    save();
    commit();
  } catch (e) {
    const st = d.state as DL["state"];
    if (st === "paused" || st === "canceled") return;
    d.state = "error";
    d.speed = 0;
    d.error = e instanceof TypeError ? "The origin does not allow cross-origin reads (CORS). Use “Open directly” or configure a relay." : e instanceof Error ? e.message : String(e);
    commit();
  }
}

function saveBlobUrl(d: DL) {
  if (!d.blobUrl) return;
  const a = document.createElement("a");
  a.href = d.blobUrl;
  a.download = d.filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
}

export function startDownload(url: string, filename?: string) {
  const d: DL = { id: uid(), url, filename: filename || filenameFor(url), total: 0, received: 0, state: "active", started: Date.now(), speed: 0, resumable: false };
  downloads = [d, ...downloads];
  rt.set(d.id, { chunks: [], ctrl: new AbortController(), lastEmit: 0, lastBytes: 0, lastT: performance.now() });
  void run(d);
  return d.id;
}

export function pauseDownload(id: string) {
  const d = downloads.find((x) => x.id === id);
  if (!d || d.state !== "active") return;
  d.state = "paused";
  d.speed = 0;
  rt.get(id)?.ctrl.abort();
  commit();
}
export function resumeDownload(id: string) {
  const d = downloads.find((x) => x.id === id);
  if (!d || (d.state !== "paused" && d.state !== "error")) return;
  void run(d);
}
export function cancelDownload(id: string) {
  const d = downloads.find((x) => x.id === id);
  if (!d) return;
  d.state = "canceled";
  d.speed = 0;
  rt.get(id)?.ctrl.abort();
  rt.delete(id);
  commit();
}
export function removeDownload(id: string) {
  cancelDownload(id);
  downloads = downloads.filter((x) => x.id !== id);
  save();
  commit();
}
export function clearFinished() {
  downloads = downloads.filter((d) => d.state === "active" || d.state === "paused");
  save();
  commit();
}
export function saveAgain(id: string) {
  const d = downloads.find((x) => x.id === id);
  if (d) saveBlobUrl(d);
}
export function openDirect(url: string) {
  const a = document.createElement("a");
  a.href = url;
  a.target = "_blank";
  a.rel = "noopener noreferrer";
  a.download = "";
  document.body.appendChild(a);
  a.click();
  a.remove();
}
export const activeDownloads = () => downloads.filter((d) => d.state === "active").length;
