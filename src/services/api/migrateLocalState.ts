import type { ChartTemplate } from "./chart-templates";

export const MIGRATION_DONE_KEY = "pq_pg_migrated_v1";

export const DB_BOUND_STORAGE_KEYS = [
  "oc_user_watchlists",
  "oc_active_watchlist_id",
  "oc_flagged_symbols",
  "oc_custom_symbols",
  "oc_chart_templates",
] as const;

export interface LocalMigrationPayload {
  watchlists: Array<{ id: string; name: string; symbols: string[] }>;
  active_watchlist_id: string | null;
  flagged_symbols: string[];
  custom_symbols: Array<{
    name: string;
    displayName?: string | null;
    market?: string;
    tickSize?: number;
    stepSize?: number;
    minNotional?: number;
  }>;
  drawings: Record<string, Array<Record<string, unknown>>>;
  chart_templates: ChartTemplate[];
}

function safeParseJson<T>(raw: string | null, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

/** Collect ONLY the 6 DB-bound localStorage keys; leaves Pine scripts, journal & device prefs local. */
export function collectDbBoundLocalState(storage: Storage = localStorage): LocalMigrationPayload {
  const watchlists = safeParseJson<Array<{ id: string; name: string; symbols: string[] }>>(
    storage.getItem("oc_user_watchlists"),
    [],
  );
  const active_watchlist_id = storage.getItem("oc_active_watchlist_id");
  const flagged_symbols = safeParseJson<string[]>(storage.getItem("oc_flagged_symbols"), []);
  const custom_symbols = safeParseJson<LocalMigrationPayload["custom_symbols"]>(
    storage.getItem("oc_custom_symbols"),
    [],
  );
  const chart_templates = safeParseJson<ChartTemplate[]>(
    storage.getItem("oc_chart_templates"),
    [],
  );

  const drawings: Record<string, Array<Record<string, unknown>>> = {};
  for (let i = 0; i < storage.length; i += 1) {
    const key = storage.key(i);
    if (!key || !key.startsWith("oc_drawings_")) continue;
    const symbol = key.slice("oc_drawings_".length);
    if (!symbol) continue;
    const list = safeParseJson<Array<Record<string, unknown>>>(storage.getItem(key), []);
    if (list.length > 0) drawings[symbol] = list;
  }

  return {
    watchlists,
    active_watchlist_id,
    flagged_symbols,
    custom_symbols,
    drawings,
    chart_templates,
  };
}

let inflightMigration: Promise<void> | null = null;

export async function migrateLocalStorageToBackend(
  postMigrate: (payload: LocalMigrationPayload) => Promise<unknown>,
  storage: Storage = localStorage,
): Promise<void> {
  if (storage.getItem(MIGRATION_DONE_KEY) === "1") return;
  if (inflightMigration) return inflightMigration;

  inflightMigration = (async () => {
    try {
      const payload = collectDbBoundLocalState(storage);
      await postMigrate(payload);
      storage.setItem(MIGRATION_DONE_KEY, "1");
    } finally {
      inflightMigration = null;
    }
  })();

  return inflightMigration;
}
