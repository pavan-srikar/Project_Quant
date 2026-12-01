# Historical Replay Subsystem (`src/pages/trading/useReplay*.ts`)

This document details the architecture, state coordination, and execution mechanics of the bar-by-bar historical market replay feature.

---

## 1. Subsystem Overview

The replay subsystem allows traders to practice paper trading against past market conditions as if the market were unfolding in real time:
- **Timeline Scrubber**: Users select a past start date and time.
- **Slicing**: Historical candle history is sliced up to the selected timestamp cursor.
- **Variable Playback Speeds**: $0.5\times$, $1\times$, $2\times$, $5\times$, $10\times$ speeds driven by a `requestAnimationFrame` loop.
- **Virtual Order Execution**: Limit and stop orders are matched against simulated replay ticks.

---

## 2. Component & Hook Architecture

```
src/pages/trading/
├── ReplayHUD.tsx          # Toolbar status bar showing date picker, play/pause, stop, and speed selector
├── ReplayScrubber.tsx     # Timeline progress bar with trade event markers and throttled seeking
├── useReplayPlayback.ts   # rAF loop advancing replayCursorTimestamp in continuous ms
├── useReplayChartData.ts  # Fetches 1m tickBuffer via useReplaySession and slices up to cursor
└── chart/useReplayMarkers.ts # Renders entry/exit execution arrows for replay trades
```

---

## 3. Replay State (`src/services/store.tsx`)

Replay state is managed in `useTradingStore` (`src/services/stores/useTradingStore.ts`, re-exported by `src/services/store.tsx`):
- `isReplaying: boolean` — Whether replay mode is currently active.
- `replayPaused: boolean` — Whether playback is currently paused.
- `replayCursorTimestamp: number | null` — Epoch millisecond timestamp (`ms`) of the current replay cursor.
- `replaySessionDate: string | null` — Active replay session date (`YYYY-MM-DD`).
- `replaySpeed: number` — Playback multiplier (`0.5`, `1`, `2`, `5`, `10`).

---

## 4. Playback Loop (`useReplayPlayback.ts`)

1. While `isReplaying && !replayPaused`:
   - `requestAnimationFrame` advances `localCursorMsRef` continuously by `Math.min(deltaMs, 100) * replaySpeed`.
   - Store updates (`setReplayCursorTimestamp`) are throttled to `STORE_SYNC_MS` (250ms), and server cursor persistence (`accountsApi.replaySeek`) is throttled to `SERVER_SYNC_MS` (2000ms).
   - Reaching the buffer end calls `finishReplay` (`replayPaused = true` and server seek to `endMs`).
2. `useReplayChartData.ts` calls `useReplaySession(accountId, replaySessionDate)`, slices `tickBuffer` (`{ t, o, h, l, c, v }`) via `sliceBufferToCursor(tickBuffer, replayCursorTimestamp)`, locks `selectedSymbol` to `meta.primarySymbol`, and stops empty sessions with an informational toast.
