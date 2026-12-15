import type { Symbol } from "../schemas.ts";

export type TickEntry = {
  bid: number;
  ask: number;
  timestamp: number;
  /** Pre-formatted with symbol-correct decimal places — avoids toFixed() during renders */
  bidFmt: string;
  askFmt: string;
};

// RAF tick buffers — batch all WS ticks arriving in one frame into a single set()
export const _pendingTicks = new Map<string, TickEntry>();
export const _pendingLiveTicks = new Map<string, TickEntry>();

/** Per-symbol decimal precision cache — populated on first tick, avoids O(n) symbol lookup per tick */
export const _symbolDecimals = new Map<string, number>();

export function _pipDecimals(tickSize?: number | null): number {
  if (!tickSize || !Number.isFinite(tickSize) || tickSize <= 0) return 5;
  const s = String(tickSize);
  if (s.includes("e-") || s.includes("E-")) {
    const exp = parseInt(s.split(/e-/i)[1] || "2", 10);
    return Number.isFinite(exp) ? Math.min(10, Math.max(0, exp)) : 5;
  }
  const dot = s.indexOf(".");
  return dot >= 0 ? s.length - dot - 1 : 2;
}

export function enqueueRafTick(
  buffer: Map<string, TickEntry>,
  committedMap: Record<string, TickEntry>,
  symbols: Symbol[],
  symbolName: string,
  bid: number,
  ask: number,
  timestamp: number,
  rafId: number | null,
  setRafId: (id: number | null) => void,
  commitUpdates: (updates: Record<string, TickEntry>) => void,
): void {
  const pending = buffer.get(symbolName);
  if (pending && pending.bid === bid && pending.ask === ask && pending.timestamp >= timestamp) return;
  if (!pending) {
    const committed = committedMap[symbolName];
    if (committed && committed.bid === bid && committed.ask === ask && committed.timestamp >= timestamp) return;
  }
  if (!_symbolDecimals.has(symbolName)) {
    const sym = symbols.find((s) => s.name === symbolName);
    if (sym) _symbolDecimals.set(symbolName, _pipDecimals(sym.tickSize));
  }
  const decimals = _symbolDecimals.get(symbolName) ?? 5;
  buffer.set(symbolName, {
    bid,
    ask,
    timestamp,
    bidFmt: bid.toFixed(decimals),
    askFmt: ask.toFixed(decimals),
  });
  if (rafId === null) {
    setRafId(
      requestAnimationFrame(() => {
        const updates = Object.fromEntries(buffer);
        buffer.clear();
        setRafId(null);
        commitUpdates(updates);
      }),
    );
  }
}
