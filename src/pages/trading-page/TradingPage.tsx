import type { IChartApi } from "lightweight-charts";
import { useEffect, useState } from "react";
import { useIsFeedConnected } from "../../components/ConnectionIndicator.tsx";
import {
  updateChartPreferences,
  useChartPreferences,
} from "../../hooks/useChartPreferences.ts";
import { useAiTraderEnabled, useSymbols } from "../../services/queries.ts";
import type { Candle } from "../../services/schemas.ts";
import { useTradingStore } from "../../services/store.tsx";
import { LeftSidebar } from "./LeftSidebar.tsx";
import { MobileTradingSection } from "./MobileTradingSection.tsx";
import { TradingCenterView } from "./TradingCenterView.tsx";
import { TradingDialogContainer } from "./TradingDialogContainer.tsx";
import { TradingPageHeader } from "./TradingPageHeader.tsx";
import { useChartViewportController } from "./useChartViewportController.ts";
import { useTradingActions } from "./useTradingActions.ts";
import { useTradingChartControls } from "./useTradingChartControls.ts";
import { useTradingJournal } from "./useTradingJournal.ts";
import { useTradingLayoutResize } from "./useTradingLayoutResize.ts";
import { useTradingPageData } from "./useTradingPageData.ts";
import { useTradingShortcuts } from "./useTradingShortcuts.ts";
import { useWorkspaceMode } from "./useWorkspaceMode.ts";
import type { ChartBacktestOverlay } from "../trading/backtester/types.ts";

export function TradingPage() {
  const selectedSymbol = useTradingStore((s) => s.selectedSymbol);
  const setSelectedSymbol = useTradingStore((s) => s.setSelectedSymbol);
  const updateTick = useTradingStore((s) => s.updateTick);
  const activeAccountId = useTradingStore((s) => s.activeAccountId);
  const replayVersion = useTradingStore((s) => s.replayVersion);
  const isReplaying = useTradingStore((s) => s.isReplaying);

  const isFeedConnected = useIsFeedConnected();
  const { data: symbols = [] } = useSymbols();

  // Layout resize state
  const layout = useTradingLayoutResize();
  // Chart vs full-screen Backtester workspace mode
  const workspace = useWorkspaceMode();

  // Main chart reference & allCandles
  const [mainChart, setMainChart] = useState<IChartApi | null>(null);
  useEffect(() => {
    (window as any).__mainChart = mainChart;
  }, [mainChart]);
  const [allCandles, setAllCandles] = useState<Candle[]>([]);

  // Viewport & timeframe controller
  const { timeframe, onTimeframeChange, candles, candlesLoading, resetToLive } =
    useChartViewportController(
      selectedSymbol,
      mainChart,
      allCandles,
      replayVersion,
    );

  const handleTimeframeChange = (tf: Parameters<typeof onTimeframeChange>[0]) => {
    onTimeframeChange(tf);
    setAllCandles([]);
  };

  useEffect(() => {
    setAllCandles([]);
    resetToLive();
  }, [selectedSymbol, resetToLive]);

  // Trading shortcuts & symbol search
  const {
    isSymbolSearchOpen,
    symbolSearchInitialQuery,
    symbolSearchMode,
    openSymbolSearch,
    closeSymbolSearch,
  } = useTradingShortcuts();

  // Chart preferences & controls
  const chartPrefs = useChartPreferences();
  const chartControls = useTradingChartControls({
    selectedSymbol,
    timeframe,
    chartPrefs,
    onBottomTabToIndicators: () => {
      layout.setBottomTab("indicators");
      layout.setIsBottomCollapsed(false);
      localStorage.setItem("bottomPanelCollapsed", "false");
    },
  });

  // Trading actions & order confirmation
  const tradingActions = useTradingActions({
    selectedSymbol,
    activeAccountId,
    isFeedConnected,
    updateTick,
  });

  // Right panel selector state
  const { data: aiTraderEnabled } = useAiTraderEnabled();
  const [rightPanel, setRightPanel] = useState<
    "watchlist" | "order" | "dom" | "ai-trader"
  >("watchlist");
  const [showRightPanel, setShowRightPanel] = useState(true);
  const [backtestOverlay, setBacktestOverlay] = useState<ChartBacktestOverlay | null>(null);

  // Data pipeline
  const pageData = useTradingPageData({
    activeAccountId,
    selectedSymbol,
    timeframe,
    symbols,
    chartPrefs,
  });

  // Trade journal
  const journal = useTradingJournal(activeAccountId);

  const isDark = !document.documentElement.classList.contains("light");

  return (
    <div className="flex h-full overflow-hidden bg-[#131722] text-neutral-200">
      {/* Full-height left workspace rail — spans the top toolbar and workspace rows */}
      <LeftSidebar mode={workspace.mode} onSelectMode={workspace.setMode} />

      <div className="flex flex-col flex-1 min-w-0 min-h-0 overflow-hidden">
      {workspace.mode === "chart" && (
        <>
      {/* ── Mobile Account Bar (small screens only) ────── */}
      <MobileTradingSection
        account={pageData.account}
        positionPnl={pageData.positionPnl}
        selectedSymbol={selectedSymbol}
        positions={pageData.positions}
        oneClick={tradingActions.oneClick}
        activeAccountId={activeAccountId}
        setConfirmOrder={tradingActions.setConfirmOrder}
      />

      {/* ── Top Toolbar ──────────────────────────────────── */}
      <TradingPageHeader
        selectedSymbol={selectedSymbol}
        symbols={symbols}
        onSymbolChange={setSelectedSymbol}
        onOpenSymbolSearch={() => openSymbolSearch("switch", "")}
        timeframe={timeframe}
        onTimeframeChange={handleTimeframeChange}
        activeIndicators={chartControls.activeIndicators}
        onToggleIndicator={chartControls.handleToggleIndicator}
        showIndicatorMenu={chartControls.showIndicatorMenu}
        onToggleIndicatorMenu={() => chartControls.setShowIndicatorMenu((v) => !v)}
        drawingTool={chartControls.drawingTool}
        onDrawingTool={chartControls.setDrawingTool}
        drawings={chartControls.drawings}
        onClearDrawings={chartControls.clearDrawings}
        rightPanel={rightPanel}
        onRightPanel={(p) => {
          if (showRightPanel && rightPanel === p) {
            setShowRightPanel(false);
          } else {
            setRightPanel(p);
            setShowRightPanel(true);
          }
        }}
        showRightPanel={showRightPanel}
        onToggleRightPanel={() => setShowRightPanel((v) => !v)}
        symbolInfo={pageData.symbolInfo}
        aiTraderEnabled={Boolean(aiTraderEnabled)}
        isReplaying={isReplaying}
        replayAccountId={activeAccountId}
        activePlugins={chartControls.activePlugins}
        onTogglePlugin={chartControls.handleTogglePlugin}
        onSetIndicators={chartControls.setActiveIndicators}
        onSetPlugins={chartControls.handleSetPlugins}
        magnetMode={chartPrefs.magnetMode}
        onCycleMagnet={chartControls.cycleMagnetMode}
        stayInDrawingMode={chartPrefs.stayInDrawingMode}
        onToggleStayInDrawingMode={() =>
          updateChartPreferences({ stayInDrawingMode: !chartPrefs.stayInDrawingMode })
        }
        chartType={chartPrefs.chartType}
        onChartTypeChange={(type) => updateChartPreferences({ chartType: type })}
      />
        </>
      )}

      {/* ── Main Layout ──────────────────────────────────── */}
      <TradingCenterView
        workspaceMode={workspace.mode}
        layout={layout}
        chartControls={chartControls}
        tradingActions={tradingActions}
        pageData={pageData}
        journal={journal}
        selectedSymbol={selectedSymbol}
        setSelectedSymbol={setSelectedSymbol}
        timeframe={timeframe}
        candles={candles}
        candlesLoading={candlesLoading}
        isDark={isDark}
        mainChart={mainChart}
        setMainChart={setMainChart}
        allCandles={allCandles}
        setAllCandles={setAllCandles}
        symbols={symbols}
        openSymbolSearch={openSymbolSearch}
        aiTraderEnabled={Boolean(aiTraderEnabled)}
        isFeedConnected={isFeedConnected}
        activeAccountId={activeAccountId}
        isReplaying={isReplaying}
        rightPanel={rightPanel}
        showRightPanel={showRightPanel}
        magnetMode={chartPrefs.magnetMode}
        stayInDrawingMode={chartPrefs.stayInDrawingMode}
        backtestOverlay={backtestOverlay}
        onBacktestOverlayChange={setBacktestOverlay}
      />
      </div>

      {/* Dialogs */}
      <TradingDialogContainer
        isSymbolSearchOpen={isSymbolSearchOpen}
        onCloseSymbolSearch={closeSymbolSearch}
        selectedSymbol={selectedSymbol}
        onSelectSymbol={setSelectedSymbol}
        symbolSearchInitialQuery={symbolSearchInitialQuery}
        symbolSearchMode={symbolSearchMode}
        modifyingPosition={tradingActions.modifyingPosition}
        onCloseModifyingPosition={() => tradingActions.setModifyingPosition(null)}
        modifyingOrder={tradingActions.modifyingOrder}
        onCloseModifyingOrder={() => tradingActions.setModifyingOrder(null)}
        confirmOrder={tradingActions.confirmOrder}
        onConfirmOrder={tradingActions.handleConfirmOrderSubmit}
        onCancelConfirmOrder={() => tradingActions.setConfirmOrder(null)}
        confirmLoading={tradingActions.confirmLoading}
        symbolInfo={pageData.symbolInfo}
        isFeedConnected={isFeedConnected}
      />
    </div>
  );
}
