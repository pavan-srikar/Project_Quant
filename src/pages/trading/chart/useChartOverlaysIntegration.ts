import type { CandlestickData, IChartApi, ISeriesApi, Time } from "lightweight-charts";
import type { RefObject } from "react";
import type { IndicatorType } from "../../../lib/indicators.ts";
import type { Symbol } from "../../../services/schemas.ts";
import type { DrawingTool } from "../constants.ts";
import { useIndicators } from "../useIndicators.ts";
import { useSlTpDrag } from "../useSlTpDrag.ts";
import type { SlTpMap } from "./types.ts";

export interface ChartOverlaysIntegrationParams {
  containerRef: RefObject<HTMLDivElement | null>;
  chartRef: RefObject<IChartApi | null>;
  candleSeriesRef: RefObject<ISeriesApi<"Candlestick"> | null>;
  slTpLinesRef: RefObject<SlTpMap>;
  drawingTool: DrawingTool;
  onModifyPosition?: (
    positionId: string,
    mods: { takeProfit?: number | null; stopLoss?: number | null },
  ) => void;
  pipDigits: number;
  symbolInfo?: Symbol;
  chartEpoch: number;
  selectedSymbol: string;
  chartData: CandlestickData<Time>[];
  activeIndicators: IndicatorType[];
  isDark: boolean;
  deferredDataSyncRef?: RefObject<boolean>;
  deferredSyncSeq?: number;
}

export function useChartOverlaysIntegration(params: ChartOverlaysIntegrationParams) {
  const {
    containerRef,
    chartRef,
    candleSeriesRef,
    slTpLinesRef,
    drawingTool,
    onModifyPosition,
    pipDigits,
    symbolInfo,
    chartEpoch,
    selectedSymbol,
    chartData,
    activeIndicators,
    isDark,
    deferredDataSyncRef,
    deferredSyncSeq,
  } = params;

  const dragPrice = useSlTpDrag(
    containerRef,
    chartRef,
    candleSeriesRef,
    slTpLinesRef,
    drawingTool,
    onModifyPosition,
    pipDigits,
    symbolInfo,
    chartEpoch,
  );

  const { pineTables } = useIndicators(
    chartRef,
    candleSeriesRef,
    chartData,
    activeIndicators,
    isDark,
    selectedSymbol,
    chartEpoch,
    deferredDataSyncRef,
    deferredSyncSeq,
  );

  return { dragPrice, pineTables };
}
