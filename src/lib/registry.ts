/** Per-pane controllers: lets chrome (find bar, print, mute) talk to whichever surface renders a pane. */
export interface FindResult {
  count: number;
  index: number;
  supported: boolean;
}
export interface PaneController {
  find(q: string, dir: 1 | -1, fresh: boolean): Promise<FindResult>;
  clearFind(): void;
  print(): void;
}
export const registry = new Map<string, PaneController>();

/** DOM-based find for same-document surfaces (internal pages, reader, source). */
export function createDomFinder(getRoot: () => HTMLElement | null): Pick<PaneController, "find" | "clearFind"> {
  let ranges: Range[] = [];
  let cur = -1;
  const hl = (typeof CSS !== "undefined" && (CSS as unknown as { highlights?: Map<string, unknown> }).highlights) || null;
  const HighlightCtor = (globalThis as unknown as { Highlight?: new (...r: Range[]) => unknown }).Highlight;
  const paint = () => {
    if (hl && HighlightCtor) {
      hl.set("find-all", new HighlightCtor(...ranges));
      hl.set("find-cur", new HighlightCtor(...(ranges[cur] ? [ranges[cur]] : [])));
    }
    const r = ranges[cur];
    if (r) {
      const sel = getSelection();
      sel?.removeAllRanges();
      sel?.addRange(r);
      const el = r.startContainer.parentElement;
      el?.scrollIntoView({ block: "center" });
    }
  };
  const clearFind = () => {
    ranges = [];
    cur = -1;
    hl?.delete("find-all");
    hl?.delete("find-cur");
    getSelection()?.removeAllRanges();
  };
  return {
    clearFind,
    async find(q, dir, fresh) {
      const root = getRoot();
      if (!root) return { count: 0, index: 0, supported: true };
      if (fresh) {
        clearFind();
        if (!q) return { count: 0, index: 0, supported: true };
        const needle = q.toLowerCase();
        const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
        while (w.nextNode()) {
          const n = w.currentNode as Text;
          const p = n.parentElement;
          if (!p || /^(SCRIPT|STYLE)$/.test(p.tagName)) continue;
          const text = n.nodeValue!.toLowerCase();
          let i = 0;
          while ((i = text.indexOf(needle, i)) >= 0) {
            const r = document.createRange();
            r.setStart(n, i);
            r.setEnd(n, i + needle.length);
            ranges.push(r);
            i += needle.length;
          }
        }
        cur = ranges.length ? 0 : -1;
      } else if (ranges.length) cur = (cur + dir + ranges.length) % ranges.length;
      paint();
      return { count: ranges.length, index: ranges.length ? cur + 1 : 0, supported: true };
    },
  };
}
