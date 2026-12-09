import type { ResolverCfg } from "./dns";
import { DEFAULT_RESOLVERS } from "./dns";

export type Egress = "direct" | "relay" | "tunnel" | "internal";
export type Glyph = "circle" | "square" | "triangle" | "diamond" | "hex";

export interface Container {
  id: string;
  name: string;
  glyph: Glyph;
}

export interface Settings {
  theme: "system" | "light" | "dark";
  startup: "restore" | "blank";
  searchEngine: string;
  showBookmarksBar: boolean;
  railCollapsed: boolean;
  httpsOnly: boolean;
  trimReferrer: boolean;
  blockThirdPartyCookies: boolean;
  webrtcGuard: boolean;
  filtering: boolean;
  discardMinutes: number;
  resolvers: ResolverCfg[];
  hedgeMs: number;
  relayUrl: string;
  tunnelUrl: string;
  egressOrder: Array<"relay" | "tunnel">;
  relayOnly: boolean;
  retryCount: number;
  echEnabled: boolean;
  lists: Record<string, boolean>;
  customRules: string;
  siteExceptions: string[];
  containers: Container[];
  zoom: Record<string, number>;
  readerFont: "serif" | "sans" | "mono";
  readerSize: number;
  readerLine: number;
  readerWidth: number;
  readerTone: "paper" | "dark" | "auto";
}

export const DEFAULT_SETTINGS: Settings = {
  theme: "system",
  startup: "restore",
  searchEngine: "wikipedia",
  showBookmarksBar: false,
  railCollapsed: false,
  httpsOnly: true,
  trimReferrer: true,
  blockThirdPartyCookies: true,
  webrtcGuard: true,
  filtering: true,
  discardMinutes: 20,
  resolvers: DEFAULT_RESOLVERS,
  hedgeMs: 400,
  relayUrl: "",
  tunnelUrl: "",
  egressOrder: ["relay", "tunnel"],
  relayOnly: false,
  retryCount: 3,
  echEnabled: true,
  lists: { easylist: true, easyprivacy: true, firstparty: true, custom: true },
  customRules: "",
  siteExceptions: [],
  containers: [
    { id: "default", name: "Default", glyph: "circle" },
    { id: "personal", name: "Personal", glyph: "square" },
    { id: "work", name: "Work", glyph: "triangle" },
    { id: "shopping", name: "Shopping", glyph: "diamond" },
    { id: "banking", name: "Banking", glyph: "hex" },
  ],
  zoom: {},
  readerFont: "serif",
  readerSize: 19,
  readerLine: 1.65,
  readerWidth: 680,
  readerTone: "auto",
};

export interface PaneError {
  kind: "blocked" | "https-only" | "dns" | "offline" | "connect" | "framing" | "timeout" | "crashed" | "relay-required" | "reader" | "source";
  title: string;
  detail: string;
  rule?: string;
  list?: string;
  host?: string;
  code?: string;
}

export interface Pane {
  id: string;
  url: string;
  history: string[];
  index: number;
  title: string;
  favicon?: string;
  loading: boolean;
  progress: number;
  phase: string;
  error?: PaneError;
  reader: boolean;
  nonce: number;
  blocked: number;
  hidden: number;
  egress: Egress;
  ech: boolean;
  resolveMs?: number;
  resolveSource?: string;
  allowOnce?: boolean;
  allowHttp?: boolean;
  tryAnyway?: boolean;
  audible: boolean;
  upgraded?: boolean;
}

export interface Tab {
  id: string;
  panes: Pane[];
  activePane: number;
  split: boolean;
  splitRatio: number;
  pinned: boolean;
  muted: boolean;
  groupId?: string;
  container: string;
  createdAt: number;
  lastActive: number;
  discarded: boolean;
}

export interface Group {
  id: string;
  name: string;
  collapsed: boolean;
}

export interface BNode {
  id: string;
  type: "bookmark" | "folder";
  title: string;
  url?: string;
  parentId: string | null;
  created: number;
}

export interface HEntry {
  url: string;
  title: string;
  t: number;
  visits: number;
  text?: string;
}
