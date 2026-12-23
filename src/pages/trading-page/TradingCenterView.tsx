import type { IChartApi } from "lightweight-charts";
import { cn } from "../../lib/utils.ts";
import type { Candle, Symbol } from "../../services/schemas.ts";
import { BacktesterView } from "../trading/backtester/BacktesterView.tsx";
import { DataManagerView } from "../trading/data-manager/DataManagerView.tsx";
import { TradingMainArea } from "./TradingMainArea.tsx";
import { TradingRightPanel } from "./TradingRightPanel.tsx";
import type { useTradingActions } from "./useTradingActions.ts";
import type { useTradingChartControls } from "./useTradingChartControls.ts";
import type { useTradingLayoutResize } from "./useTradingLayoutResize.ts";
import type { useTradingPageData } from "./useTradingPageData.ts";
import type { WorkspaceMode } from "./useWorkspaceMode.ts";
import type { MagnetMode, Timeframe } from "../trading/constants.ts";
import type { ChartBacktestOverlay } from "../trading/backtester/types.ts";

export interface TradingCenterViewProps {
  layout: ReturnType<typeof useTradingLayoutResize>;
  chartControls: ReturnType<typeof useTradingChartControls>;
  tradingActions: ReturnType<typeof useTradingActions>;
  pageData: ReturnType<typeof useTradingPageData>;
  selectedSymbol: string;
  setSelectedSymbol: (symbol: string) => void;
  timeframe: Timeframe;
  candles: Candle[];
  candlesLoading?: boolean;
  isDark: boolean;
  mainChart: IChartApi | null;
  setMainChart: (chart: IChartApi | null) => void;
  allCandles: Candle[];
  setAllCandles: (candles: Candle[]) => void;
  symbols: Symbol[];
  openSymbolSearch: (mode?: "switch" | "add_to_watchlist", initialQuery?: string) => void;
  isFeedConnected: boolean;
  activeAccountId: string | null;
  rightPanel: "watchlist" | "order" | "dom";
  showRightPanel: boolean;
  magnetMode: MagnetMode;
  stayInDrawingMode: boolean;
  backtestOverlay?: ChartBacktestOverlay | null;
  onBacktestOverlayChange?: (overlay: ChartBacktestOverlay | null) => void;
  workspaceMode: WorkspaceMode;
  onSelectWorkspaceMode?: (mode: WorkspaceMode) => void;
}

export function TradingCenterView({
  layout,
  chartControls,
  tradingActions,
  pageData,
  selectedSymbol,
  setSelectedSymbol,
  timeframe,
  candles,
  candlesLoading,
  isDark,
  mainChart,
  setMainChart,
  allCandles,
  setAllCandles,
  symbols,
  openSymbolSearch,
  isFeedConnected,
  activeAccountId,
  rightPanel,
  showRightPanel,
  magnetMode,
  stayInDrawingMode,
  backtestOverlay,
  onBacktestOverlayChange,
  workspaceMode,
  onSelectWorkspaceMode,
}: TradingCenterViewProps) {
  return (
    <div className="flex flex-col md:flex-row flex-1 overflow-hidden">
      {workspaceMode === "backtest" ? (
        <BacktesterView
          timeframe={timeframe}
          onOverlayChange={onBacktestOverlayChange}
          onOpenDataManager={
            onSelectWorkspaceMode ? () => onSelectWorkspaceMode("data") : undefined
          }
        />
      ) : workspaceMode === "data" ? (
        <DataManagerView
          defaultSymbol={selectedSymbol}
          onOpenInBacktester={(sym) => {
            setSelectedSymbol(sym);
            onSelectWorkspaceMode?.("backtest");
          }}
        />
      ) : (
        <>
          {/* Chart + Bottom Panel */}
          <TradingMainArea
            candles={candles}
            candlesLoading={candlesLoading}
            selectedSymbol={selectedSymbol}
            timeframe={timeframe}
            isDark={isDark}
            activeIndicators={chartControls.activeIndicators}
            onToggleIndicator={chartControls.handleToggleIndicator}
            drawingTool={chartControls.drawingTool}
            drawings={chartControls.drawings}
            onAddDrawing={chartControls.addDrawing}
            onUpdateDrawing={chartControls.updateDrawing}
            onRemoveDrawing={chartControls.removeDrawing}
            onDrawingToolSelect={chartControls.setDrawingTool}
            onUndoDrawing={chartControls.undoDrawing}
            onRedoDrawing={chartControls.redoDrawing}
            magnetMode={magnetMode}
            stayInDrawingMode={stayInDrawingMode}
            chartPositions={pageData.chartPositions}
            chartOrders={pageData.chartOrders}
            pipDigits={pageData.pipDigits}
            symbolInfo={pageData.symbolInfo}
            onModifyPosition={tradingActions.handleChartModifyPosition}
            activePlugins={chartControls.activePlugins}
            onTogglePlugin={chartControls.handleTogglePlugin}
            accountEquity={pageData.account?.equity ?? pageData.account?.balance ?? 0}
            accountId={activeAccountId}
            onQuickOrder={tradingActions.handleQuickOrder}
            onClearDrawings={chartControls.clearDrawings}
            onClearIndicators={chartControls.handleClearIndicators}
            onChartReady={setMainChart}
            onAllCandlesChange={setAllCandles}
            isBottomCollapsed={layout.isBottomCollapsed}
            onResizeStart={layout.handleResizeStart}
            bottomTab={layout.bottomTab}
            onBottomTabChange={layout.handleBottomTabChange}
            onToggleBottomCollapse={layout.handleToggleBottomCollapse}
            positions={pageData.positions}
            orders={pageData.orders}
            onModifyPositionDialog={tradingActions.setModifyingPosition}
            onModifyOrderDialog={tradingActions.setModifyingOrder}
            onSelectPositionSymbol={setSelectedSymbol}
            onSelectOrderSymbol={setSelectedSymbol}
            bottomPanelHeight={layout.bottomPanelHeight}
            isFeedConnected={isFeedConnected}
            allCandles={allCandles}
            mainChart={mainChart}
            backtestOverlay={backtestOverlay}
          />

          {/* ── Vertical Resize Handle (Chart/Bottom vs Right Panel) ── */}
          {showRightPanel && (
            <div
              onMouseDown={layout.handleRightResizeStart}
              onTouchStart={layout.handleRightResizeStart}
              data-testid="right-panel-resize-handle"
              className={cn(
                "hidden md:flex w-1.5 cursor-col-resize items-center justify-center transition-colors group border-l border-border bg-panel touch-none select-none shrink-0",
                layout.isResizingRight
                  ? "bg-accent-soft border-primary"
                  : "hover:bg-accent-soft hover:border-primary/60 active:bg-accent-soft",
              )}
              title="Drag to resize right panel"
            >
              <div
                className={cn(
                  "w-0.5 h-8 rounded-full transition-colors",
                  layout.isResizingRight
                    ? "bg-primary"
                    : "bg-muted group-hover:bg-primary/60",
                )}
              />
            </div>
          )}

          {/* Right Panel */}
          <TradingRightPanel
            showRightPanel={showRightPanel}
            rightPanel={rightPanel}
            rightPanelWidth={layout.rightPanelWidth}
            symbols={symbols}
            selectedSymbol={selectedSymbol}
            onSelectSymbol={setSelectedSymbol}
            onOpenSymbolSearch={() => openSymbolSearch("add_to_watchlist", "")}
            oneClick={tradingActions.oneClick}
            activeAccountId={activeAccountId}
            isFeedConnected={isFeedConnected}
            symbolInfo={pageData.symbolInfo}
            onToggleOneClick={tradingActions.toggleOneClick}
            setConfirmOrder={tradingActions.setConfirmOrder}
            accountBalance={pageData.account?.balance}
            soundMuted={tradingActions.soundMuted}
            onToggleMute={tradingActions.toggleSoundMute}
            onOrderSuccess={() => {
              tradingActions.playTradeSound();
            }}
          />
        </>
      )}
    </div>
  );
}
