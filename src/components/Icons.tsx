import type { Glyph } from "../lib/types";

const P: Record<string, string> = {
  plus: "M12 5v14M5 12h14",
  minus: "M5 12h14",
  x: "M18 6 6 18M6 6l12 12",
  back: "m15 18-6-6 6-6",
  forward: "m9 18 6-6-6-6",
  reload: "M20 12a8 8 0 1 1-2.6-5.9L20 8.5M20 4v4.5h-4.5",
  lock: "M5 13a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v6a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2zM8 11V8a4 4 0 0 1 8 0v3",
  unlock: "M5 13a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v6a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2zM8 11V8a4 4 0 0 1 7.5-2",
  star: "m12 3.5 2.6 5.4 5.9.8-4.3 4.2 1 5.9L12 17l-5.2 2.8 1-5.9-4.3-4.2 5.9-.8z",
  search: "M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14zM21 21l-4.9-4.9",
  shield: "M12 3 4.5 6v5.5c0 4.4 3.1 8.3 7.5 9.5 4.4-1.2 7.5-5.1 7.5-9.5V6z",
  download: "M12 4v11m-4-4 4 4 4-4M5 20h14",
  dots: "M5 12h.01M12 12h.01M19 12h.01",
  sidebar: "M4 5h16v14H4zM9 5v14",
  split: "M4 5h16v14H4zM12 5v14",
  pin: "M12 16v5M8 3h8l-1 6 3.5 4h-13L9 9z",
  volume: "M11 5 6 9H3v6h3l5 4zM16 9a4 4 0 0 1 0 6M19 6a8 8 0 0 1 0 12",
  mute: "M11 5 6 9H3v6h3l5 4zM22 9l-6 6M16 9l6 6",
  history: "M12 21a9 9 0 1 0-8.5-6M3 4v5h5M12 7v5l3 2",
  bookmark: "M6 4h12v17l-6-4-6 4z",
  folder: "M3 6.5A1.5 1.5 0 0 1 4.5 5H9l2 2h8.5A1.5 1.5 0 0 1 21 8.5v9a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 17.5z",
  settings: "M4 7h9M17 7h3M4 17h3M11 17h9M15 5v4M9 15v4",
  globe: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM3 12h18M12 3c2.4 2.6 3.6 5.6 3.6 9s-1.2 6.4-3.6 9c-2.4-2.6-3.6-5.6-3.6-9S9.600 5.600 12 3z",
  network: "M3 12h4l3-7 4 14 3-7h4",
  reader: "M5 4h14v16H5zM8 9h8M8 13h8M8 17h5",
  command: "M9 9V6a3 3 0 1 0-3 3zM9 9h6M9 9v6M15 9V6a3 3 0 1 1 3 3zM15 9v6M9 15v3a3 3 0 1 1-3-3zM15 15h-6M15 15v3a3 3 0 1 0 3-3z",
  chevDown: "m6 9 6 6 6-6",
  chevRight: "m9 6 6 6-6 6",
  print: "M7 9V4h10v5M6 17H4v-7h16v7h-2M7 14h10v6H7z",
  code: "m8 8-5 4 5 4M16 8l5 4-5 4M14 5l-4 14",
  check: "m5 12.5 4.5 4.5L19 7",
  trash: "M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13",
  pause: "M8 5v14M16 5v14",
  play: "M7 4.5v15l12-7.500z",
  external: "M14 4h6v6M20 4l-9 9M18 14v6H4V6h6",
  alert: "M12 3.500 2.500 20h19zM12 10v4M12 17h.01",
  wifioff: "M3 3l18 18M9.500 9.500A9 9 0 0 0 4 12.500M15 13a6 6 0 0 1 3 1.500M12 20h.01M8.500 16.500a4 4 0 0 1 4-1",
  mask: "M3 11h18M5 11l1.600-6h10.800L19 11M7 18a2.500 2.500 0 1 0 0-5 2.500 2.500 0 0 0 0 5zM17 18a2.500 2.500 0 1 0 0-5 2.500 2.500 0 0 0 0 5z",
  window: "M4 5h16v14H4zM4 9h16",
  moon: "M20 14.500A8 8 0 1 1 9.500 4a6.500 6.500 0 0 0 10.500 10.500z",
  sun: "M12 16a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM12 2v2M12 20v2M4.900 4.900l1.400 1.400M17.700 17.700l1.400 1.400M2 12h2M20 12h2M4.900 19.100l1.400-1.400M17.700 6.300l1.400-1.400",
  save: "M5 4h11l3 3v13H5zM8 4v5h7V4M8 20v-6h8v6",
  copy: "M9 9h11v11H9zM5 15V4h11",
  up: "m6 15 6-6 6 6",
  down: "m6 9 6 6 6-6",
  swap: "M7 4 3 8l4 4M3 8h14M17 20l4-4-4-4M21 16H7",
  link: "M10 14a4 4 0 0 0 5.700 0l3-3a4 4 0 0 0-5.700-5.700l-1 1M14 10a4 4 0 0 0-5.700 0l-3 3a4 4 0 0 0 5.700 5.700l1-1",
  refresh: "M4 12a8 8 0 0 1 13.700-5.700L20 8.500M20 4v4.500h-4.500M20 12a8 8 0 0 1-13.700 5.700L4 15.500M4 20v-4.500h4.500",
  edit: "M4 20h4L19 9l-4-4L4 16zM13 7l4 4",
  type: "M5 6V4h14v2M12 4v16M9 20h6",
  gauge: "M4 17a8 8 0 1 1 16 0M12 17l4-5",
  tab: "M3 9a2 2 0 0 1 2-2h5l2 2h7a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z",
};

export function Icon({ name, size = 16, fill, sw = 1.5, className }: { name: string; size?: number; fill?: boolean; sw?: number; className?: string }) {
  const dots = name === "dots";
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill={fill ? "currentColor" : "none"} stroke="currentColor" strokeWidth={dots ? 3 : sw} strokeLinecap={dots ? "round" : "square"} strokeLinejoin="miter" aria-hidden="true" className={className} focusable="false">
      <path d={P[name] || ""} />
    </svg>
  );
}

export function ContainerGlyph({ glyph, size = 10 }: { glyph: Glyph; size?: number }) {
  const common = { fill: "currentColor" } as const;
  return (
    <svg width={size} height={size} viewBox="0 0 10 10" aria-hidden="true" focusable="false">
      {glyph === "circle" && <circle cx="5" cy="5" r="4" {...common} />}
      {glyph === "square" && <rect x="1" y="1" width="8" height="8" {...common} />}
      {glyph === "triangle" && <path d="M5 1 9.500 9h-9z" {...common} />}
      {glyph === "diamond" && <path d="M5 .5 9.500 5 5 9.500.5 5z" {...common} />}
      {glyph === "hex" && <path d="M2.500 1h5L10 5 7.500 9h-5L0 5z" {...common} />}
    </svg>
  );
}
