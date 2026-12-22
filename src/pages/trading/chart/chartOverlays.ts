import {
  type IPriceLine,
  type ISeriesApi,
  LineStyle,
} from "lightweight-charts";
import type { Order, Position } from "../../../services/schemas.ts";
import type {
  ChartColors,
  OverlayOpts,
  SlTpField,
  SlTpMap,
} from "./types.ts";

export function clearPriceLines(
  series: ISeriesApi<"Candlestick">,
  list: IPriceLine[],
): void {
  for (const pl of list) {
    try {
      series.removePriceLine(pl);
    } catch {
      /* ignore */
    }
  }
}

// One SL or TP line for a position, registered in the drag-to-edit map.
export function addSlTpLine(
  series: ISeriesApi<"Candlestick">,
  pos: Position,
  field: SlTpField,
  price: number,
  pnl: number,
  out: IPriceLine[],
  map: SlTpMap,
  colors: ChartColors,
): void {
  const isTp = field === "takeProfit";
  const line = series.createPriceLine({
    price,
    color: isTp ? colors.tpLine : colors.slLine,
    lineWidth: 2,
    lineStyle: LineStyle.Dashed,
    axisLabelVisible: true,
    title: `${isTp ? "TP" : "SL"}  ${pnl >= 0 ? "+" : ""}$${pnl.toFixed(2)}`,
  });
  out.push(line);
  map.set(`${pos.id}:${isTp ? "tp" : "sl"}`, {
    line,
    price,
    positionId: pos.id,
    field,
    side: pos.side,
    entryPrice: pos.entryPrice,
    quantity: pos.quantity,
  });
}

export function addPositionOverlay(
  series: ISeriesApi<"Candlestick">,
  pos: Position,
  opts: OverlayOpts,
  out: IPriceLine[],
  map: SlTpMap,
): void {
  if (pos.symbolName !== opts.symbol || !Number.isFinite(pos.entryPrice)) return;
  const entryLine = series.createPriceLine({
    price: pos.entryPrice,
    color:
      pos.side === "LONG" ? opts.colors.positionLong : opts.colors.positionShort,
    lineWidth: 1,
    lineStyle: LineStyle.Dotted,
    axisLabelVisible: true,
    title: `${pos.side === "LONG" ? "BUY" : "SELL"} ${pos.quantity.toFixed(2)} (Drag to set SL/TP)`,
  });
  out.push(entryLine);
  map.set(`${pos.id}:entry`, {
    line: entryLine,
    price: pos.entryPrice,
    positionId: pos.id,
    field: "entry",
    side: pos.side,
    entryPrice: pos.entryPrice,
    quantity: pos.quantity,
  });

  const direction = pos.side === "LONG" ? 1 : -1;
  const pnlAt = (target: number) =>
    parseFloat(
      (
        (target - pos.entryPrice) *
        direction *
        pos.quantity *
        opts.contractSize
      ).toFixed(2),
    );
  if (typeof pos.takeProfit === "number" && Number.isFinite(pos.takeProfit)) {
    addSlTpLine(
      series,
      pos,
      "takeProfit",
      pos.takeProfit,
      pnlAt(pos.takeProfit),
      out,
      map,
      opts.colors,
    );
  }
  if (typeof pos.stopLoss === "number" && Number.isFinite(pos.stopLoss)) {
    addSlTpLine(
      series,
      pos,
      "stopLoss",
      pos.stopLoss,
      pnlAt(pos.stopLoss),
      out,
      map,
      opts.colors,
    );
  }
}

export function addOrderOverlay(
  series: ISeriesApi<"Candlestick">,
  ord: Order,
  symbol: string,
  orderColor: string,
  out: IPriceLine[],
): void {
  if (
    ord.symbolName !== symbol ||
    ord.status !== "PENDING" ||
    !Number.isFinite(ord.price as number)
  ) {
    return;
  }
  out.push(
    series.createPriceLine({
      price: ord.price as number,
      color: orderColor,
      lineWidth: 1,
      lineStyle: LineStyle.Dashed,
      axisLabelVisible: true,
      title: `[P] ${ord.side} ${ord.type} ${ord.quantity}`,
    }),
  );
}
