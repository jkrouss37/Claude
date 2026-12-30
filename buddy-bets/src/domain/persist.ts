import { type AppState, appState, emptyState, SCHEMA_VERSION } from "./types.ts";

export const STORAGE_KEY = "buddy-bets.state";
export const BACKUP_KEY = "buddy-bets.recovered";
export const MAX_IMPORT_BYTES = 5_000_000;

type Raw = Record<string, unknown>;
const isRaw = (v: unknown): v is Raw => typeof v === "object" && v !== null && !Array.isArray(v);

/** version n -> n + 1 */
const MIGRATIONS: Record<number, (s: Raw) => Raw> = {
  // v1 kept numeric lines and had no audit trail, revisions or bench switch.
  1: (s) => ({
    ...s, version: 2, bench: s.bench ?? false,
    challenges: (Array.isArray(s.challenges) ? s.challenges : []).filter(isRaw).map((c) => ({
      ...c, line: String(c.line), revision: c.revision ?? 1, revisionOf: c.revisionOf ?? null, voidReason: c.voidReason ?? null,
      audit: c.audit ?? [{ at: c.updatedAt, type: "migrated", note: "Carried over from an earlier version." }],
    })),
  }),
};

export function migrate(raw: unknown): AppState {
  if (!isRaw(raw) || typeof raw.version !== "number") throw new Error("This isn't Buddy Bets data.");
  let s = raw;
  if ((s.version as number) > SCHEMA_VERSION) throw new Error("This data comes from a newer version of Buddy Bets.");
  while ((s.version as number) < SCHEMA_VERSION) {
    const step = MIGRATIONS[s.version as number];
    if (!step) throw new Error(`No upgrade path from version ${String(s.version)}.`);
    s = step(s);
  }
  return appState(s);
}

export interface StorageLike { getItem(k: string): string | null; setItem(k: string, v: string): void; removeItem(k: string): void }
export type LoadResult = { state: AppState; status: "ok" | "new" | "recovered" | "unavailable"; note?: string };

/** Never throws. Corrupt data is set aside under BACKUP_KEY, not destroyed. */
export function load(store: StorageLike | null): LoadResult {
  if (!store) return { state: emptyState(), status: "unavailable" };
  let text: string | null;
  try { text = store.getItem(STORAGE_KEY); } catch { return { state: emptyState(), status: "unavailable" }; }
  if (!text) return { state: emptyState(), status: "new" };
  try { return { state: migrate(JSON.parse(text)), status: "ok" }; } catch (e) {
    try { store.setItem(BACKUP_KEY, text); } catch { /* storage full: the original stays until the next save */ }
    return { state: emptyState(), status: "recovered", note: (e as Error).message };
  }
}

export function save(store: StorageLike | null, s: AppState): string | null {
  if (!store) return "This browser isn't letting Buddy Bets save. Export a backup before you leave.";
  try { store.setItem(STORAGE_KEY, JSON.stringify(s)); return null; } catch {
    return "Storage is full or blocked, so your last change isn't saved. Export a backup, then remove old challenges or rosters.";
  }
}

export function parseBackup(text: string): AppState {
  if (text.length > MAX_IMPORT_BYTES) throw new Error("That file is over 5 MB.");
  let j: unknown;
  try { j = JSON.parse(text); } catch { throw new Error("That file isn't valid JSON."); }
  return migrate(isRaw(j) && j.kind === "buddy-bets-backup" ? j.state : j);
}
export const exportBackup = (s: AppState): string => JSON.stringify({ kind: "buddy-bets-backup", exportedAt: new Date().toISOString(), state: s }, null, 2);
