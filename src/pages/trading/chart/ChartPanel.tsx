import { useQueryClient } from "@tanstack/react-query";
import type { ISeriesApi } from "lightweight-charts";
import { useCallback, useMemo, useState } from "react";
import { useChartPreferences } from "../../../hooks/useChartPreferences.ts";
import { CHART_COLORS, mergeChartColors } from "../constants.ts";
import { DrawingToolRail } from "../DrawingToolRail.tsx";
import { ChartLegendHeader } from "./ChartLegendHeader.tsx";
import { ChartRealtimeBridge } from "./ChartRealtimeBridge.tsx";
import { PineTablesOverlay } from "./PineTablesOverlay.tsx";
import { PriceAxisCountdown } from "./PriceAxisCountdown.tsx";
import { ChartPanelDialogs } from "./ChartPanelDialogs.tsx";
import { ChartEmptyOverlay } from "./ChartEmptyOverlay.tsx";
import { DragPriceTooltip } from "./DragPriceTooltip.tsx";
import type { ChartPanelProps, OhlcvLegend, RtCtx } from "./types.ts";
import { useCandlesMerge } from "./useCandlesMerge.ts";
import { useChartContextMenuActions } from "./useChartContextMenuActions.ts";
import { useChartIndicatorSettingsState } from "./useChartIndicatorSettingsState.ts";
import { useChartLifecycle } from "./useChartLifecycle.ts";
import { useChartOverlaysIntegration } from "./useChartOverlaysIntegration.ts";
import { useChartPluginAttachment } from "./useChartPluginAttachment.ts";
import { useChartStateRefs } from "./useChartStateRefs.ts";
import { useFootprintAttachment } from "./useFootprintAttachment.ts";
import { useHeatmapAttachment } from "./useHeatmapAttachment.ts";
import { useBacktestMarkers } from "./useBacktestMarkers.ts";
import { useDrawingManagerRefs } from "./useDrawingManagerRefs.ts";
import { useDrawingSelectionState } from "./useDrawingSelectionState.ts";
import { useRealtimeEffects } from "./useRealtimeEffects.ts";

export function ChartPanel({
  candles,
  selectedSymbol,
  timeframe,
  isDark,
  activeIndicators,
  onToggleIndicator,
  drawingTool,
  drawings,
  onAddDrawing,
  onUpdateDrawing,
  onRemoveDrawing,
  onDrawingComplete,
  onDrawingToolSelect,
  onUndoDrawing,
  onRedoDrawing,
  magnetMode = "none",
  stayInDrawingMode = false,
  positions,
  orders,
  tick,
  liveCandle,
  pipDigits,
  symbolInfo,
  onModifyPosition,
  activePlugins = [],
  onTogglePlugin,
  accountEquity = 0,
  accountId,
  onQuickOrder,
  onClearDrawings,
  onClearIndicators,
  onChartReady,
  onAllCandlesChange,
  hideTimeScale = false,
  backtestOverlay,
  candlesLoading = true,
}: ChartPanelProps) {
  const queryClient = useQueryClient();
  const refs = useChartStateRefs(selectedSymbol, timeframe);

  const [legend, setLegend] = useState<OhlcvLegend | null>(null);
  const [countdown, setCountdown] = useState("");

  const indicatorState = useChartIndicatorSettingsState(activeIndicators);

  const chartPrefs = useChartPreferences();
  const volSettings = indicatorState.indicatorSettings?.VOL;
  const volColor = volSettings?.color;
  const volHistUp = volSettings?.histUpColor;
  const volHistDown = volSettings?.histDownColor;
  const colors = useMemo(() => {
    const base = mergeChartColors(isDark ? CHART_COLORS.dark : CHART_COLORS.light, chartPrefs);
    const volUp = volHistUp === "#26a69a" ? undefined : volHistUp || volColor;
    const volDown = volHistDown === "#ef5350" ? undefined : volHistDown;
    return { ...base, volumeUp: volUp || base.volumeUp, volumeDown: volDown || base.volumeDown };
  }, [isDark, chartPrefs, volColor, volHistUp, volHistDown]);

  const selectionState = useDrawingSelectionState(drawings, timeframe);

  const drawingRefs = useDrawingManagerRefs({
    drawingTool,
    visibleDrawings: selectionState.visibleDrawings,
    magnetMode,
    accountEquity,
    stayInDrawingMode,
    drawingManagerRef: refs.drawingManagerRef,
    onAddDrawing,
    onUpdateDrawing,
    onRemoveDrawing,
    onDrawingComplete,
    onDrawingToolSelect,
    onUndoDrawing,
    onRedoDrawing,
  });

  const menuActions = useChartContextMenuActions({
    chartRef: refs.chartRef,
    candleSeriesRef: refs.candleSeriesRef,
    drawingMenuOpenedRef: selectionState.drawingMenuOpenedRef,
    setChartMenu: selectionState.setChartMenu,
    pipDigits,
    timeframe,
    selectedSymbol,
    onAddDrawing,
    drawings,
    onUpdateDrawing,
    selectedDrawing: selectionState.selectedDrawing,
    drawingManagerRef: refs.drawingManagerRef,
    chartPrefs,
  });

  const { allCandlesRef, chartData, volumeData } = useCandlesMerge({
    candles,
    historicalExtra: refs.historicalExtra,
    drawingManagerRef: refs.drawingManagerRef,
    onAllCandlesChange,
    colors,
    timeframe,
    selectedSymbol,
  });

  const { chartEpoch } = useChartLifecycle({
    ...refs,
    allCandlesRef,
    drawingMenuOpenedRef: selectionState.drawingMenuOpenedRef,
    onChartReady,
    setLegend,
    setSelectedDrawingIds: selectionState.setSelectedDrawingIds,
    setShowDrawingSettings: selectionState.setShowDrawingSettings,
    setContextMenu: selectionState.setContextMenu,
    isDark,
    pipDigits,
    colors,
    chartPrefs,
    selectedSymbol,
    timeframe,
    hideTimeScale,
    volumeVisible: indicatorState.indicatorSettings?.VOL?.visible !== false,
    ...drawingRefs,
  });

  const makeRtCtx = useCallback(
    (series: ISeriesApi<"Candlestick">): RtCtx => ({
      series,
      volume: refs.volumeSeriesRef.current,
      lastCandle: refs.lastCandleRef,
      lastLoadKey: refs.lastLoadKeyRef,
      liveCandleTs: refs.liveCandleTsRef,
      legendVol: refs.legendVolRef,
      gapAt: refs.lastGapRefetchAtRef,
      bidLine: refs.bidLineRef,
      askLine: refs.askLineRef,
      midLine: refs.midLineRef,
      colors,
      timeframe,
      symbol: selectedSymbol,
      qc: queryClient,
      setLegend,
      hoveredTime: refs.hoveredTimeRef,
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [colors, timeframe, selectedSymbol, queryClient],
  );

  // Must run BEFORE useChartOverlaysIntegration (useIndicators) so candleSeries
  // sets data, locks logicalRange, and sets isApplyingHistoryRef before EMA/overlays update.
  useRealtimeEffects({
    ...refs, chartData, volumeData, selectedSymbol, timeframe, makeRtCtx, setLegend,
    queryClient, chartPrefs, positions, orders, colors, symbolInfo,
    setCountdown,
  });

  const { dragPrice, pineTables } = useChartOverlaysIntegration({
    containerRef: refs.containerRef, chartRef: refs.chartRef, candleSeriesRef: refs.candleSeriesRef,
    slTpLinesRef: refs.slTpLinesRef, drawingTool, onModifyPosition, pipDigits, symbolInfo,
    chartEpoch, selectedSymbol, chartData, activeIndicators, isDark,
    deferredDataSyncRef: refs.deferredDataSyncRef, deferredSyncSeq: refs.deferredSyncSeq,
  });

  useBacktestMarkers(refs.candleSeriesRef, selectedSymbol, chartEpoch, backtestOverlay);

  useChartPluginAttachment({
    candleSeriesRef: refs.candleSeriesRef,
    chartPluginsRef: refs.chartPluginsRef,
    activePlugins,
    isDark,
    selectedSymbol,
    timeframe,
    symbolCategory: symbolInfo?.category,
    chartEpoch,
  });

  useFootprintAttachment({
    chartRef: refs.chartRef,
    candleSeriesRef: refs.candleSeriesRef,
    allCandlesRef,
    chartType: chartPrefs.chartType,
    colors,
    chartEpoch,
    timeframe,
  });

  useHeatmapAttachment({
    candleSeriesRef: refs.candleSeriesRef,
    allCandlesRef,
    chartType: chartPrefs.chartType,
    colors,
    chartEpoch,
    timeframe,
    chartPrefs,
  });

  return (
    <div className="relative w-full h-full">
      <ChartLegendHeader
        selectedSymbol={selectedSymbol}
        symbolInfo={symbolInfo}
        timeframe={timeframe}
        legend={legend}
        pipDigits={pipDigits}
        showOhlcLegend={chartPrefs.showOhlcLegend}
        overlayIndicators={indicatorState.overlayIndicators}
        indicatorSettings={indicatorState.indicatorSettings}
        onOpenIndicatorSettings={(type) => indicatorState.setIndicatorSettingsModalType(type)}
        onToggleIndicatorVisibility={indicatorState.handleToggleIndicatorVisibility}
        onRemoveIndicator={onToggleIndicator}
      />

      <ChartRealtimeBridge
        candleSeriesRef={refs.candleSeriesRef} latestLiveCandleRef={refs.latestLiveCandleRef}
        lastCandleRef={refs.lastCandleRef} lastLoadKeyRef={refs.lastLoadKeyRef}
        drawingsRef={drawingRefs.drawingsRef} chartData={chartData} selectedSymbol={selectedSymbol}
        timeframe={timeframe} makeRtCtx={makeRtCtx} pipDigits={pipDigits} symbolInfo={symbolInfo}
        showBidLine={chartPrefs.showBidLine} showAskLine={chartPrefs.showAskLine}
        propTick={tick} propLiveCandle={liveCandle} chartEpoch={chartEpoch}
      />
      <DragPriceTooltip dragPrice={dragPrice} pipDigits={pipDigits} />
      <PineTablesOverlay tables={pineTables} />
      <PriceAxisCountdown
        containerRef={refs.containerRef} chartRef={refs.chartRef} candleSeriesRef={refs.candleSeriesRef}
        chartData={chartData} selectedSymbol={selectedSymbol} symbolInfo={symbolInfo}
        pipDigits={pipDigits} countdown={countdown}
        showCountdown={chartPrefs.showCountdown} showBidLine={chartPrefs.showBidLine}
        showAskLine={chartPrefs.showAskLine} chartEpoch={chartEpoch}
      />

      <ChartPanelDialogs
        selection={selectionState}
        indicators={indicatorState}
        menuActions={menuActions}
        timeframe={timeframe}
        pipDigits={pipDigits}
        selectedSymbol={selectedSymbol}
        activeIndicators={activeIndicators}
        chartPrefs={chartPrefs}
        isDark={isDark}
        activePlugins={activePlugins}
        accountId={accountId}
        onUpdateDrawing={onUpdateDrawing}
        onRemoveDrawing={onRemoveDrawing}
        onQuickOrder={onQuickOrder}
        onClearDrawings={onClearDrawings}
        onClearIndicators={onClearIndicators}
        onTogglePlugin={onTogglePlugin}
        drawings={drawings}
      />

      {chartData.length === 0 && (
        <ChartEmptyOverlay candlesLoading={candlesLoading} selectedSymbol={selectedSymbol} />
      )}
      <div ref={refs.containerRef} className="w-full h-full" onContextMenu={menuActions.handleChartContextMenu} />
      <DrawingToolRail drawingTool={drawingTool} onDrawingTool={(t) => onDrawingToolSelect?.(t)} />
    </div>
  );
}
