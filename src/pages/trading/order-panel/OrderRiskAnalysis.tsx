import { AlertTriangle } from "lucide-react";
import { cn, formatCurrency } from "@/lib/utils";
import type { SymbolInfo } from "./types";

export interface OrderRiskAnalysisProps {
  symbolInfo?: SymbolInfo;
  tick?: { bid: number; ask: number; timestamp: number };
  side: "BUY" | "SELL";
  quantity: string;
  stopLoss: string;
  takeProfit: string;
  accountBalance?: number;
}

export function OrderRiskAnalysis({
  symbolInfo,
  tick,
  side,
  quantity,
  stopLoss,
  takeProfit,
  accountBalance,
}: OrderRiskAnalysisProps) {
  const slVal = parseFloat(stopLoss);
  const tpVal = parseFloat(takeProfit);
  const qtyVal = parseFloat(quantity) || 0;
  const contractSize = symbolInfo?.contractSize || 1;
  const currentPrice = tick ? (side === "BUY" ? tick.ask : tick.bid) : null;
  const notional = currentPrice ? qtyVal * contractSize * currentPrice : 0;
  const feeRate = symbolInfo?.commission && symbolInfo.commission > 0 ? symbolInfo.commission : 0.001;
  const estFee = notional * feeRate;

  const showRisk = Boolean(currentPrice && slVal && qtyVal > 0);

  const slDistance = currentPrice && slVal ? Math.abs(currentPrice - slVal) : 0;
  const riskDollar = slDistance * qtyVal * contractSize;
  const balance = accountBalance || 0;
  const riskPct = balance > 0 ? (riskDollar / balance) * 100 : 0;
  const tpDollar =
    tpVal && currentPrice ? Math.abs(tpVal - currentPrice) * qtyVal * contractSize : null;
  const rrRatio = tpDollar && riskDollar > 0 ? tpDollar / riskDollar : null;

  const riskColor =
    riskPct > 5 ? "text-[#f6465d]" : riskPct > 2 ? "text-amber-400" : "text-[#0ecb81]";

  return (
    <>
      {/* Risk-per-trade display */}
      {showRisk && (
        <div className="bg-[#1e222d] rounded-xl p-3 text-xs space-y-1.5 border border-[#2a2e39]">
          <div className="flex items-center gap-1.5 mb-1">
            <AlertTriangle className={cn("h-3.5 w-3.5", riskColor)} />
            <span className="font-bold text-[10px] uppercase tracking-wider text-neutral-300">
              Risk Analysis
            </span>
          </div>
          <div className="flex justify-between">
            <span className="text-neutral-400">Risk Amount</span>
            <span className={cn("font-mono font-semibold", riskColor)}>
              {formatCurrency(riskDollar)}
            </span>
          </div>
          <div className="flex justify-between">
            <span className="text-neutral-400">Risk % of Balance</span>
            <span className={cn("font-mono font-semibold", riskColor)}>
              {riskPct.toFixed(2)}%
            </span>
          </div>
          {tpDollar != null && (
            <div className="flex justify-between">
              <span className="text-neutral-400">Reward</span>
              <span className="font-mono font-semibold text-[#0ecb81]">{formatCurrency(tpDollar)}</span>
            </div>
          )}
          {rrRatio != null && (
            <div className="flex justify-between">
              <span className="text-neutral-400">R:R Ratio</span>
              <span
                className={cn(
                  "font-mono font-semibold",
                  rrRatio >= 2 ? "text-[#0ecb81]" : rrRatio >= 1 ? "text-neutral-100" : "text-[#f6465d]",
                )}
              >
                1:{rrRatio.toFixed(2)}
              </span>
            </div>
          )}
          {riskPct > 5 && (
            <div className="text-[#f6465d] text-[10px] flex items-center gap-1 mt-1">
              <AlertTriangle className="h-3 w-3" />
              High risk — exceeds 5% of balance
            </div>
          )}
        </div>
      )}

      {/* Spot 1x Notional & Fee info */}
      {symbolInfo && tick && (
        <div className="bg-[#1e222d] rounded-xl p-3 text-xs space-y-1.5 border border-[#2a2e39]">
          <div className="flex justify-between">
            <span className="text-neutral-400">Spot Notional (1×)</span>
            <span className="font-mono text-neutral-200">{formatCurrency(notional)}</span>
          </div>
          <div className="flex justify-between">
            <span className="text-neutral-400">Est. Taker Fee ({(feeRate * 100).toFixed(2)}%)</span>
            <span className="font-mono text-neutral-200">{formatCurrency(estFee)}</span>
          </div>
        </div>
      )}
    </>
  );
}
