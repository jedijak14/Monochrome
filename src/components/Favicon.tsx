import { useState } from "react";
import { faviconFor, hostOf, isInternal } from "../lib/url";
import { ContainerGlyph, Icon } from "./Icons";
import type { Glyph } from "../lib/types";

const failed = new Set<string>();

const INTERNAL_ICON: Record<string, string> = { history: "history", bookmarks: "bookmark", downloads: "download", settings: "settings", network: "network", search: "search", newtab: "plus" };

export function Favicon({ url, loading, src, glyph, size = 16, hold }: { url: string; loading?: boolean; src?: string; glyph?: Glyph; size?: number; hold?: boolean }) {
  const [, force] = useState(0);
  if (isInternal(url)) {
    const name = url.replace("about:", "").split(/[?#]/)[0];
    return (
      <span className="fav" style={{ width: size, height: size }}>
        <Icon name={INTERNAL_ICON[name] || "globe"} size={size} />
      </span>
    );
  }
  const u = src || faviconFor(url);
  const host = hostOf(url.replace(/^view-source:/, ""));
  const show = u && !failed.has(u) && !hold && !loading;
  return (
    <span className="fav" style={{ width: size, height: size }}>
      {show ? (
        <img
          src={u}
          alt=""
          width={size}
          height={size}
          loading="lazy"
          decoding="async"
          referrerPolicy="no-referrer"
          draggable={false}
          onError={() => {
            failed.add(u!);
            force((n) => n + 1);
          }}
        />
      ) : (
        <span className="tile">{host.slice(0, 1) || "·"}</span>
      )}
      {loading && <span className="spin" />}
      {glyph && glyph !== "circle" && (
        <span className="cglyph">
          <ContainerGlyph glyph={glyph} size={7} />
        </span>
      )}
    </span>
  );
}
