import { seasonOf, weekOf } from "../domain/rivalry.ts";
import { useSyncExternalStore } from "react";
import { load, save, STORAGE_KEY, type StorageLike } from "../domain/persist.ts";
import { type AppState, emptyState } from "../domain/types.ts";

let storage: StorageLike | null = null;
try {
  const probe = "buddy-bets.probe";
  window.localStorage.setItem(probe, "1");
  window.localStorage.removeItem(probe);
  storage = window.localStorage;
} catch { storage = null; }

const boot = load(storage);
let state: AppState = boot.state;
let problem: string | null =
  boot.status === "unavailable" ? "This browser isn't letting Buddy Bets save. Export a backup before you leave."
    : boot.status === "recovered" ? `Saved data couldn't be read (${boot.note}). A copy was set aside. You can download it in Settings.` : null;
type Toast = { id: number; text: string } | null;
let toast = null as Toast;
let snap = { state, problem, toast };
const subs = new Set<() => void>();
let timer: ReturnType<typeof setTimeout> | undefined;
let dirty = false;

function emit(): void { snap = { state, problem, toast }; subs.forEach((f) => f()); }
function flush(): void {
  clearTimeout(timer);
  if (!dirty) return;
  dirty = false;
  const e = save(storage, state);
  if (e !== problem && (e || problem?.startsWith("Storage is full"))) { problem = e; emit(); }
}
window.addEventListener("pagehide", flush);
document.addEventListener("visibilitychange", () => { if (document.hidden) flush(); });
window.addEventListener("storage", (e) => {
  if (e.key !== STORAGE_KEY || !e.newValue || dirty) return;
  const r = load(storage);
  if (r.status === "ok") { state = r.state; emit(); }
});

export function update(f: (s: AppState) => AppState): void {
  const next = f(state);
  if (next === state) return;
  state = next;
  dirty = true;
  clearTimeout(timer);
  timer = setTimeout(flush, 200);
  emit();
}
export const getState = (): AppState => state;
export function say(text: string): void {
  const id = Date.now();
  toast = { id, text };
  emit();
  setTimeout(() => { if (toast?.id === id) { toast = null; emit(); } }, 3500);
}
export function dismissProblem(): void { problem = null; emit(); }
export function eraseAll(): void {
  clearTimeout(timer);
  try { for (const k of ["buddy-bets.state", "buddy-bets.recovered"]) storage?.removeItem(k); } catch { /* nothing saved */ }
  state = emptyState(seasonOf(Date.now()), weekOf(Date.now()));
  dirty = false;
  problem = null;
  emit();
}
export const recoveredCopy = (): string | null => { try { return storage?.getItem("buddy-bets.recovered") ?? null; } catch { return null; } };

const subscribe = (f: () => void) => { subs.add(f); return () => { subs.delete(f); }; };
export const onChange = subscribe;
export const useStore = () => useSyncExternalStore(subscribe, () => snap);
export const useApp = (): AppState => useStore().state;
