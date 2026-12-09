import type { ReactNode } from "react";
import { cx } from "../lib/util";

export function Toggle({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: string }) {
  return <button role="switch" aria-checked={checked} aria-label={label} className="switch" onClick={() => onChange(!checked)} />;
}

export function Setting({ title, desc, children }: { title: string; desc?: ReactNode; children?: ReactNode }) {
  return (
    <div className="setting">
      <div className="l">
        <b>{title}</b>
        {desc && <small>{desc}</small>}
      </div>
      <div className="r">{children}</div>
    </div>
  );
}

export function Seg<T extends string>({ value, options, onChange, label }: { value: T; options: Array<[T, string]>; onChange: (v: T) => void; label: string }) {
  return (
    <div role="radiogroup" aria-label={label} style={{ display: "inline-flex", border: "1px solid var(--line-strong)", borderRadius: 6, overflow: "hidden" }}>
      {options.map(([v, l]) => (
        <button
          key={v}
          role="radio"
          aria-checked={value === v}
          onClick={() => onChange(v)}
          className={cx("seg-btn")}
          style={{ height: 26, padding: "0 12px", background: value === v ? "var(--inv-bg)" : "transparent", color: value === v ? "var(--inv-fg)" : "var(--fg-2)", transition: "background-color var(--dur) var(--ease), color var(--dur) var(--ease)", borderRadius: 0 }}
        >
          {l}
        </button>
      ))}
    </div>
  );
}

export function Empty({ icon, title, children }: { icon: ReactNode; title: string; children?: ReactNode }) {
  return (
    <div className="empty">
      <div className="ico">{icon}</div>
      <b>{title}</b>
      {children && <span style={{ maxWidth: "40ch" }}>{children}</span>}
    </div>
  );
}
