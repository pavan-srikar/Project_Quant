import { Indicator } from "pinets";
import { sanitizePineCode } from "./pineSanitizer.ts";
import { parsePineScript } from "./parser.ts";
import { evaluatePineScript } from "./evaluator.ts";
import {
  applyCustomInputsToIndicator,
  buildPineTSResult,
  createPineTS,
} from "./pineTSResultBuilder.ts";
import type { CandleData } from "../indicators/types.ts";
import type { PineEvaluationResult } from "./types.ts";

export interface PineWorkerRequest {
  id: string;
  candles: CandleData[];
  code: string;
  customInputs: Record<string, any>;
  symbol?: string;
}

export interface PineWorkerResponse {
  id: string;
  result: PineEvaluationResult | null;
  error?: string;
  ms?: number;
}

const hasAnyOutput = (res: PineEvaluationResult | null): boolean =>
  Boolean(
    res &&
      (res.plots.length > 0 ||
        res.hlines.length > 0 ||
        (res.boxes && res.boxes.length > 0) ||
        (res.lines && res.lines.length > 0) ||
        (res.labels && res.labels.length > 0) ||
        (res.polylines && res.polylines.length > 0) ||
        (res.tables && res.tables.length > 0)),
  );

self.onmessage = async (e: MessageEvent<PineWorkerRequest>) => {
  const started = performance.now();
  const { id, candles, code, customInputs, symbol } = e.data;
  if (!candles || candles.length === 0 || !code) {
    self.postMessage({ id, result: null, ms: 0 } satisfies PineWorkerResponse);
    return;
  }

  try {
    const cleanCode = sanitizePineCode(code);
    const parsed = parsePineScript(cleanCode);

    // Fast-path specialized LuxAlgo simulation engines in worker thread
    if (
      /method\s+forecast/i.test(cleanCode) ||
      /^macd\s+based\s+price\s+forecasting\b/i.test(parsed.title) ||
      parsed.isLiquiditySwings ||
      parsed.isLiquiditySweeps
    ) {
      const legacyRes = evaluatePineScript(candles, parsed, customInputs);
      self.postMessage({
        id,
        result: legacyRes,
        ms: Math.round(performance.now() - started),
      } satisfies PineWorkerResponse);
      return;
    }

    const p = await createPineTS(candles, symbol);
    const ind = new Indicator(cleanCode);
    applyCustomInputsToIndicator(ind, customInputs);

    const ctx = await p.run(ind);
    if (!ctx || !ctx.plots) {
      const fallback = evaluatePineScript(candles, parsed, customInputs);
      self.postMessage({
        id,
        result: fallback,
        ms: Math.round(performance.now() - started),
      } satisfies PineWorkerResponse);
      return;
    }

    self.postMessage({
      id,
      result: buildPineTSResult(ctx, candles, code),
      ms: Math.round(performance.now() - started),
    } satisfies PineWorkerResponse);
  } catch (err: any) {
    const errMsg = err?.message || String(err);
    try {
      const cleanCode = sanitizePineCode(code);
      const parsed = parsePineScript(cleanCode);
      const fallback = evaluatePineScript(candles, parsed, customInputs);
      self.postMessage({
        id,
        result: hasAnyOutput(fallback) ? fallback : null,
        error: hasAnyOutput(fallback) ? undefined : errMsg,
        ms: Math.round(performance.now() - started),
      } satisfies PineWorkerResponse);
    } catch {
      self.postMessage({
        id,
        result: null,
        error: errMsg,
        ms: Math.round(performance.now() - started),
      } satisfies PineWorkerResponse);
    }
  }
};
