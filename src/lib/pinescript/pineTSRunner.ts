import { Indicator } from "pinets";
import type { CandleData } from "../indicators/types";
import type { PineEvaluationResult } from "./types";
import { sanitizePineCode, boostPineHeader } from "./pineSanitizer";
import { migratePineSourceDetailed } from "./pineMigrator";
import {
  applyCustomInputsToIndicator,
  buildPineTSResult,
  createPineTS,
} from "./pineTSResultBuilder";
import type { PineWorkerRequest, PineWorkerResponse } from "./pineWorker";

export { sanitizePineCode, boostPineHeader };

export interface PineRunDetailedResult {
  result: PineEvaluationResult | null;
  error?: string;
  warnings: string[];
  ms: number;
}

const PINE_WORKER_TIMEOUT_MS = 15000;
const PINE_WORKER_IDLE_MS = 30000;
const PINE_CACHE_MAX = 8;
const pineEvaluationCache = new Map<string, PineEvaluationResult>();
let pineWorkerInstance: Worker | null = null;
let pineIdleTimer: ReturnType<typeof setTimeout> | null = null;
const pendingWorkerRequests = new Map<
  string,
  { resolve: (val: PineWorkerResponse) => void; timer: ReturnType<typeof setTimeout> }
>();

function setPineCacheEntry(key: string, val: PineEvaluationResult): void {
  if (pineEvaluationCache.has(key)) pineEvaluationCache.delete(key);
  while (pineEvaluationCache.size >= PINE_CACHE_MAX) {
    const oldest = pineEvaluationCache.keys().next().value;
    if (oldest === undefined) break;
    pineEvaluationCache.delete(oldest);
  }
  pineEvaluationCache.set(key, val);
}

function clearPineIdleTimer(): void {
  if (pineIdleTimer !== null) {
    clearTimeout(pineIdleTimer);
    pineIdleTimer = null;
  }
}

function terminatePineWorker(drainReason?: string): void {
  clearPineIdleTimer();
  if (drainReason !== undefined) {
    for (const [otherId, p] of pendingWorkerRequests) {
      clearTimeout(p.timer);
      pendingWorkerRequests.delete(otherId);
      p.resolve({ id: otherId, result: null, error: drainReason });
    }
  }
  if (!pineWorkerInstance) return;
  try {
    pineWorkerInstance.terminate();
  } catch {}
  pineWorkerInstance = null;
}

function schedulePineIdleCleanup(): void {
  clearPineIdleTimer();
  if (typeof window === "undefined" || pendingWorkerRequests.size > 0 || !pineWorkerInstance) return;
  pineIdleTimer = setTimeout(() => {
    pineIdleTimer = null;
    if (pendingWorkerRequests.size === 0) {
      terminatePineWorker("Worker recycled after idle period");
    }
  }, PINE_WORKER_IDLE_MS);
}

function getPineWorker(): Worker | null {
  if (typeof window === "undefined" || typeof Worker === "undefined") return null;
  clearPineIdleTimer();
  if (!pineWorkerInstance) {
    try {
      pineWorkerInstance = new Worker(new URL("./pineWorker.ts", import.meta.url), { type: "module" });
      pineWorkerInstance.onmessage = (e: MessageEvent<PineWorkerResponse>) => {
        const pending = pendingWorkerRequests.get(e.data.id);
        if (pending) {
          clearTimeout(pending.timer);
          pendingWorkerRequests.delete(e.data.id);
          if (e.data.error) console.warn("[PineWorker] Script error:", e.data.error);
          pending.resolve(e.data);
        }
        schedulePineIdleCleanup();
      };
      pineWorkerInstance.onerror = (err) => {
        console.error("[PineWorker] Uncaught worker error:", err);
        terminatePineWorker(err?.message || "Worker crashed");
      };
    } catch (e) {
      console.warn("[PineWorker] Failed to initialize worker:", e);
      pineWorkerInstance = null;
    }
  }
  return pineWorkerInstance;
}

/** Deterministic synthetic OHLCV candles for offline script validation in the Pine Editor. */
export function generateSampleCandles(count = 150): CandleData[] {
  const out: CandleData[] = [];
  let price = 100;
  const startSec = Math.floor(Date.now() / 1000) - count * 3600;
  for (let i = 0; i < count; i++) {
    const wave = Math.sin(i / 6) * 1.4 + Math.cos(i / 13) * 0.8;
    const open = Math.round(price * 100) / 100;
    const close = Math.round(Math.max(1, open + wave) * 100) / 100;
    out.push({
      time: startSec + i * 3600,
      open,
      high: Math.round((Math.max(open, close) + 0.9) * 100) / 100,
      low: Math.round((Math.min(open, close) - 0.9) * 100) / 100,
      close,
      volume: 1200 + Math.round(Math.abs(wave) * 400),
    });
    price = close;
  }
  return out;
}

export function hashPineCode(code: string): number {
  let h = 2166136261;
  for (let i = 0; i < code.length; i++) {
    h ^= code.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export async function runPineTSDetailed(
  candles: CandleData[],
  code: string,
  customInputs: Record<string, any> = {},
  symbol?: string,
): Promise<PineRunDetailedResult> {
  if (!candles || candles.length === 0 || !code) {
    return { result: null, error: "No candles or script code provided", warnings: [], ms: 0 };
  }

  const started = performance.now();
  const migration = migratePineSourceDetailed(code);
  const warnings = migration.warnings;
  const firstClose = candles[0]?.close ?? 0;
  const firstTime = candles[0]?.time ?? 0;
  const lastTime = candles[candles.length - 1]?.time ?? 0;
  const cacheKey = `${symbol || ""}_${code.length}_${hashPineCode(code)}_${JSON.stringify(customInputs)}_${firstTime}_${firstClose}_${candles.length}_${lastTime}`;
  const cached = pineEvaluationCache.get(cacheKey);
  if (cached) {
    setPineCacheEntry(cacheKey, cached);
    return { result: cached, warnings, ms: 0 };
  }

  const worker = getPineWorker();
  if (worker) {
    const reqId = `p_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    const resp = await new Promise<PineWorkerResponse>((resolve) => {
      const timer = setTimeout(() => {
        pendingWorkerRequests.delete(reqId);
        terminatePineWorker("Worker restarted after script timeout");
        resolve({
          id: reqId,
          result: null,
          error: `Script timed out after ${PINE_WORKER_TIMEOUT_MS / 1000}s and worker was restarted`,
          ms: PINE_WORKER_TIMEOUT_MS,
        });
      }, PINE_WORKER_TIMEOUT_MS);
      pendingWorkerRequests.set(reqId, { resolve, timer });
      worker.postMessage({ id: reqId, candles, code, customInputs, symbol } satisfies PineWorkerRequest);
    });
    if (resp.result) {
      setPineCacheEntry(cacheKey, resp.result);
    }
    return {
      result: resp.result,
      error: resp.error,
      warnings,
      ms: resp.ms ?? Math.round(performance.now() - started),
    };
  }

  // In the real browser with Worker, never execute heavy PineTS AST on the main thread to prevent UI freezing
  if (typeof window !== "undefined" && typeof Worker !== "undefined") {
    return { result: null, error: "Pine Web Worker unavailable", warnings, ms: 0 };
  }

  // Fallback for tests/Node environment without Worker
  try {
    const cleanCode = sanitizePineCode(code);
    const p = await createPineTS(candles, symbol);
    const ind = new Indicator(cleanCode);
    applyCustomInputsToIndicator(ind, customInputs);

    const ctx = await p.run(ind);
    if (!ctx || !ctx.plots) {
      return {
        result: null,
        error: "PineTS produced no plots",
        warnings,
        ms: Math.round(performance.now() - started),
      };
    }

    const result = buildPineTSResult(ctx, candles, code);
    setPineCacheEntry(cacheKey, result);
    return { result, warnings, ms: Math.round(performance.now() - started) };
  } catch (err: any) {
    const msg = err?.message || String(err);
    console.warn("[runPineTS] Evaluation fallback error:", msg);
    return { result: null, error: msg, warnings, ms: Math.round(performance.now() - started) };
  }
}

export async function runPineTS(
  candles: CandleData[],
  code: string,
  customInputs: Record<string, any> = {},
  symbol?: string,
): Promise<PineEvaluationResult | null> {
  const { result } = await runPineTSDetailed(candles, code, customInputs, symbol);
  return result;
}
