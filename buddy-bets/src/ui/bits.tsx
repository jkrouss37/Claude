import { type ReactNode, useEffect, useId, useRef, useState } from "react";
import { PROVENANCE_LABEL } from "../domain/challenge.ts";
import type { StatDefinition } from "../domain/stats.ts";
import type { Provenance } from "../engine/price.ts";
import { say } from "../state/store.ts";

export const VIEWS = ["home", "quick", "matchups", "builder", "rosters", "challenges", "buddies", "leagues", "inbox", "calculator", "results", "settings", "more"] as const;
export type View = (typeof VIEWS)[number];
export const go = (v: View): void => { if (location.hash === `#${v}`) window.scrollTo(0, 0); else location.hash = v; };

const PATHS: Record<string, string> = {
  matchups: "M4 6h7v5H4zM13 13h7v5h-7zM13 8.5h7M4 15.5h7", builder: "M4 8h9M17 8h3M4 16h3M11 16h9M15 5.5v5M9 13.5v5",
  rosters: "M8.5 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6M3 19c.4-3.4 2.4-5 5.500-5s5.100 1.600 5.500 5M16 11a2.500 2.500 0 1 0-1-4.800M16.500 14c2.600.1 4.100 1.700 4.500 5",
  challenges: "M6 3h12v18l-3-2-3 2-3-2-3 2zM9.500 8h5M9.500 12h5", results: "M8 4h8v6a4 4 0 0 1-8 0zM8 6H4.500c0 3 1.300 4.500 3.800 4.700M16 6h3.500c0 3-1.300 4.500-3.800 4.700M12 14v4M8 20h8",
  buddies: "M8 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6M16 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6M2.500 19c.4-3.300 2.300-5 5.500-5 1.700 0 3 .5 4 1.400 1-.9 2.300-1.400 4-1.400 3.200 0 5.100 1.700 5.500 5",
  calculator: "M6 3h12v18H6zM9 7h6M9 12h.01M12 12h.01M15 12h.01M9 16h.01M12 16h.01M15 16h.01",
  settings: "M4 7h10M18 7h2M4 17h2M10 17h10M16 4.500v5M8 14.500v5", more: "M5 12h.01M12 12h.01M19 12h.01", close: "M6 6l12 12M18 6L6 18", plus: "M12 5v14M5 12h14", swap: "M7 4v14M7 18l-3-3M7 18l3-3M17 20V6M17 6l-3 3M17 6l3 3", minus: "M5 12h14",
};
export const Icon = ({ name }: { name: string }) => (
  <svg className="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={name === "more" ? 3 : 1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={PATHS[name]} /></svg>
);

export const Split = ({ a, push }: { a: number; push: number }) => <div className="split" aria-hidden="true"><i className="a" style={{ flexGrow: a }} />{push > 0 && <i className="p" style={{ flexGrow: push }} />}<i className="b" style={{ flexGrow: Math.max(0, 1 - a - push) }} /></div>;

/** A value once it has stopped changing, for calm screen reader updates. */
export function useSettled(v: string, ms: number): string {
  const [out, setOut] = useState("");
  useEffect(() => { const t = setTimeout(() => setOut(v), ms); return () => clearTimeout(t); }, [v, ms]);
  return out;
}

export const initials = (n: string): string => { const w = n.split(/\s+/).filter((x) => !/^(jr|sr|ii|iii|iv)\.?$/i.test(x)); return ((w[0]?.[0] ?? "") + (w.length > 1 ? w[w.length - 1][0] : "")).toUpperCase(); };
export const Face = ({ name, side }: { name: string; side?: "a" | "b" }) => <span className={`face ${side ?? ""}`} aria-hidden="true">{initials(name)}</span>;

export const Tag = ({ p, demo }: { p: Provenance; demo?: boolean }) => (
  <span className={`tag ${p}`}>{PROVENANCE_LABEL[p]}{demo ? ", demo" : ""}</span>
);

export const fmt = (n: number | null, s?: StatDefinition): string => (n === null ? "n/a" : `${(Math.round(n * 10) / 10 + 0).toFixed(1)}${s ? ` ${s.unit}` : ""}`);
export const when = (iso: string | null): string => (iso ? new Date(iso).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : "no date");

export function Dialog({ title, onClose, children, wide }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDialogElement | null>(null);
  const id = useId();
  useEffect(() => {
    const d = ref.current!;
    const back = document.activeElement as HTMLElement | null;
    if (!d.open) d.showModal();
    return () => { d.close(); back?.focus?.(); };
  }, []);
  return (
    <dialog ref={ref} className={wide ? "wide" : ""} aria-labelledby={id} onCancel={(e) => { e.preventDefault(); onClose(); }} onClick={(e) => { if (e.target === ref.current) onClose(); }}>
      <div className="sheet">
        <header><h2 id={id}>{title}</h2><button type="button" className="round" onClick={onClose} aria-label="Close"><Icon name="close" /></button></header>
        <div className="sheet-body">{children}</div>
      </div>
    </dialog>
  );
}

export function Field({ label, hint, error, children }: { label: string; hint?: string; error?: string | null; children: (id: string, describe: string | undefined) => ReactNode }) {
  const id = useId();
  const d = error || hint ? `${id}-d` : undefined;
  return <div className={`field ${error ? "bad" : ""}`}><label htmlFor={id}>{label}</label>{children(id, d)}{d && <p id={d} className={error ? "err" : "hint"}>{error || hint}</p>}</div>;
}

export const Seg = <T extends string>({ label, value, options, onPick }: { label: string; value: T; options: readonly (readonly [T, string])[]; onPick: (v: T) => void }) => (
  <div className="seg" role="group" aria-label={label}>{options.map(([v, t]) => <button type="button" key={v} aria-pressed={v === value} onClick={() => onPick(v)}>{t}</button>)}</div>
);

export async function copy(text: string, what: string): Promise<void> {
  try { await navigator.clipboard.writeText(text); say(`${what} copied`); } catch { say("Copying is blocked here. Select the text and copy it."); }
}
export function download(name: string, text: string, type = "application/json"): void {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([text], { type }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}
export const fileSlug = (s: string): string => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60) || "export";

/** Shown text with copy and download, so nothing depends on one browser feature. */
export function TextOut({ label, text, name, type }: { label: string; text: string; name: string; type?: string }) {
  return (
    <Field label={label}>{(id) => <>
      <textarea id={id} readOnly rows={Math.min(9, text.split("\n").length)} value={text} className="out" onFocus={(e) => e.target.select()} />
      <div className="row"><button type="button" onClick={() => void copy(text, label)}>Copy</button><button type="button" onClick={() => download(name, text, type)}>Download</button></div>
    </>}</Field>
  );
}

export function Confirm({ title, body, action, onYes, onClose }: { title: string; body: string; action: string; onYes: () => void; onClose: () => void }) {
  return <Dialog title={title} onClose={onClose}><p>{body}</p><div className="row end"><button type="button" onClick={onClose}>Cancel</button><button type="button" className="danger" onClick={() => { onYes(); onClose(); }}>{action}</button></div></Dialog>;
}

export function FileButton({ label, accept, onFile, onFiles, disabled }: { label: string; accept: string; onFile?: (f: File) => void; /** Allows several at once. */ onFiles?: (f: File[]) => void; disabled?: boolean }) {
  const id = useId();
  const [n, setN] = useState(0);
  return <span className="filebtn"><input key={n} id={id} type="file" accept={accept} multiple={!!onFiles} disabled={disabled} onChange={(e) => { const f = [...(e.target.files ?? [])]; if (f.length) { if (onFiles) onFiles(f); else onFile?.(f[0]); } setN(n + 1); }} /><label htmlFor={id} className="btn">{label}</label></span>;
}
