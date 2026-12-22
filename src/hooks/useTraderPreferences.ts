export type TraderPrefs = Record<string, string>;

const LEGACY_TRADER_PREFS_KEY = "trader_prefs";

export function getTraderPrefsStorageKey(userId?: string | null): string {
  return userId ? `${LEGACY_TRADER_PREFS_KEY}:${userId}` : LEGACY_TRADER_PREFS_KEY;
}

function parsePrefs(raw: string | null): TraderPrefs {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw) as TraderPrefs;
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

export function readTraderPrefs(userId?: string | null): TraderPrefs {
  const scoped = parsePrefs(localStorage.getItem(getTraderPrefsStorageKey(userId)));
  if (Object.keys(scoped).length > 0) return scoped;
  return parsePrefs(localStorage.getItem(LEGACY_TRADER_PREFS_KEY));
}

export function writeTraderPrefs(prefs: TraderPrefs, userId?: string | null): void {
  localStorage.setItem(getTraderPrefsStorageKey(userId), JSON.stringify(prefs));
}
