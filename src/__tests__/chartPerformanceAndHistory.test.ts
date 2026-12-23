import { describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { makeResolveCtx } from "../lib/chart-plugins/drawing-tools/coords.ts";
import {
  FORWARD_LOAD_WINDOW,
  fetchNewerRange,
  getSeriesOldestMs,
  isLoadForwardEligible,
  isLoadMoreEligible,
  makeHistoryLoader,
} from "../pages/trading/chart/chartHistoryLoader.ts";
import { syncSeriesDataWithLocks } from "../pages/trading/chart/chartDataSync.ts";
import { useCandlesMerge } from "../pages/trading/chart/useCandlesMerge.ts";
import { useChartStateRefs } from "../pages/trading/chart/useChartStateRefs.ts";
import { resolveCountdownAnchorPrice } from "../pages/trading/chart/useCandleCountdown.ts";
import { CHART_COLORS } from "../pages/trading/constants.ts";
import { api } from "../services/api.ts";
import {
  findClosestCandleIndex,
  frameHistoricalViewport,
  frameLatestCandles,
  getChartPriceRange,
  getChartTimeScaleState,
  setChartPriceRange,
} from "../pages/trading/chart/chartFraming.ts";
import { getChartPreferencesFromStorage } from "../hooks/useChartPreferences.ts";
import { areCandlesConnecting, hasDiscontinuity } from "../services/market-data/candleContiguity.ts";
import { handlePriceScaleWheel } from "../pages/trading/chart/chartWheelHandler.ts";
import { resolvePreservedTimeScale } from "../pages/trading/chart/useChartStateRefs.ts";
import { renderBuiltinOverlays, upsertIndicatorLineSeries } from "../pages/trading/useIndicatorsBuiltins.ts";
import { useIndicators } from "../pages/trading/useIndicators.ts";
import { hasForwardExtendedToLive } from "../pages/trading-page/useChartViewportController.ts";

describe("Chart Performance & History Preserving Tests", () => {
  it("makeResolveCtx avoids calling series.data() when candles are provided", () => {
    const seriesDataSpy = vi.fn().mockReturnValue([]);
    const mockSeries: any = { data: seriesDataSpy };
    const mockChart: any = {};
    const candles = [
      { time: 1700000000, open: 100, high: 110, low: 90, close: 105 },
    ];

    const ctx = makeResolveCtx(mockChart, mockSeries, 60, () => candles);
    expect(seriesDataSpy).not.toHaveBeenCalled();
    expect(ctx.data).toBe(candles);
  });

  it("getSeriesOldestMs avoids calling series.data() when getCandles is provided", () => {
    const seriesDataSpy = vi.fn().mockReturnValue([]);
    const mockSeries: any = { data: seriesDataSpy };
    const candles = [
      { time: 1700000000, open: 100, high: 110, low: 90, close: 105 },
    ];

    const oldestMs = getSeriesOldestMs(mockSeries, () => candles);
    expect(seriesDataSpy).not.toHaveBeenCalled();
    expect(oldestMs).toBe(1700000000 * 1000);
  });

  it("isLoadMoreEligible checks oldestMs without series.data() when getCandles is provided", () => {
    const seriesDataSpy = vi.fn().mockReturnValue([]);
    const mockSeries: any = {
      data: seriesDataSpy,
      barsInLogicalRange: () => ({ barsBefore: 5, barsAfter: 10 }),
    };
    const candles = [
      { time: 1700000000, open: 100, high: 110, low: 90, close: 105 },
    ];
    const state: any = {
      loading: false,
      noMoreData: false,
      lastFetchedBeforeMs: 0,
      fetchFromMs: 0,
    };

    const eligible = isLoadMoreEligible(state, mockSeries, { from: 0, to: 10 } as any, () => candles);
    expect(seriesDataSpy).not.toHaveBeenCalled();
    expect(eligible).toBe(true);
  });

  it("findClosestCandleIndex locates the closest bar timestamp", () => {
    const data = [
      { time: 100 },
      { time: 200 },
      { time: 300 },
      { time: 400 },
      { time: 500 },
    ];
    expect(findClosestCandleIndex(data, 290)).toBe(2);
    expect(findClosestCandleIndex(data, 310)).toBe(2);
    expect(findClosestCandleIndex(data, 450)).toBe(3); // or 4
    expect(findClosestCandleIndex(data, 50)).toBe(0);
    expect(findClosestCandleIndex(data, 900)).toBe(4);
  });

  it("frameHistoricalViewport frames center timestamp with consistent barCount and fits price scale", () => {
    const applyOptionsSpy = vi.fn();
    const setVisibleLogicalRangeSpy = vi.fn();
    const mockChart: any = {
      timeScale: () => ({ setVisibleLogicalRange: setVisibleLogicalRangeSpy }),
      priceScale: () => ({ applyOptions: applyOptionsSpy }),
    };

    const data = Array.from({ length: 200 }, (_, i) => ({ time: 1000 + i * 60 }));
    // Target timestamp is at index 100
    frameHistoricalViewport(mockChart, data, 1000 + 100 * 60, 80, false);

    expect(setVisibleLogicalRangeSpy).toHaveBeenCalledWith({ from: 60, to: 140 });
    expect(applyOptionsSpy).toHaveBeenCalledWith({ autoScale: true });
  });

  it("frameLatestCandles sets logical range and fits vertical scale", () => {
    const applyOptionsSpy = vi.fn();
    const setVisibleLogicalRangeSpy = vi.fn();
    const mockChart: any = {
      timeScale: () => ({ setVisibleLogicalRange: setVisibleLogicalRangeSpy }),
      priceScale: () => ({ applyOptions: applyOptionsSpy }),
    };

    frameLatestCandles(mockChart, 100, false);
    expect(setVisibleLogicalRangeSpy).toHaveBeenCalledWith({ from: 20, to: 108 });
    expect(applyOptionsSpy).toHaveBeenCalledWith({ autoScale: true });
  });

  it("getChartPriceRange returns null on empty/mock chart and returns range when present", () => {
    expect(getChartPriceRange(null)).toBeNull();
    expect(getChartPriceRange({} as any)).toBeNull();

    const mockPriceRange = {
      _internal_isEmpty: () => false,
      _internal_minValue: () => 56000,
      _internal_maxValue: () => 100000,
    };
    const mockChart: any = {
      _private__chartWidget: {
        _internal_model: () => ({
          _internal_panes: () => [
            {
              _internal_rightPriceScale: () => ({
                _internal_priceRange: () => mockPriceRange,
              }),
            },
          ],
        }),
      },
    };
    expect(getChartPriceRange(mockChart)).toEqual({ min: 56000, max: 100000 });
  });

  it("setChartPriceRange sets price range and disables autoScale", () => {
    const setModeSpy = vi.fn();
    const setPriceRangeSpy = vi.fn();
    const applyOptionsSpy = vi.fn();
    const updateSourcesSpy = vi.fn();
    const lightUpdateSpy = vi.fn();

    const mockPriceRange = {
      _internal_clone: () => ({ _private__minValue: 0, _private__maxValue: 0 }),
    };
    const mockChart: any = {
      _private__chartWidget: {
        _internal_model: () => ({
          _internal_panes: () => [
            {
              _internal_rightPriceScale: () => ({
                _internal_priceRange: () => mockPriceRange,
                _internal_setMode: setModeSpy,
                _internal_setPriceRange: setPriceRangeSpy,
              }),
              _internal_updateAllSources: updateSourcesSpy,
            },
          ],
          _internal_lightUpdate: lightUpdateSpy,
        }),
      },
      priceScale: () => ({ applyOptions: applyOptionsSpy }),
    };

    const result = setChartPriceRange(mockChart, { min: 56000, max: 100000 });
    expect(result).toBe(true);
    expect(setModeSpy).toHaveBeenCalledWith({ _internal_autoScale: false });
    expect(setPriceRangeSpy).toHaveBeenCalledWith(
      expect.objectContaining({ _private__minValue: 56000, _private__maxValue: 100000 }),
    );
    expect(applyOptionsSpy).toHaveBeenCalledWith({ autoScale: false });
  });

  it("handlePriceScaleWheel supports both zooming in and zooming out", () => {
    let currentMin = 50000;
    let currentMax = 60000;
    const setPriceRangeSpy = vi.fn((newPr) => {
      currentMin = newPr._private__minValue;
      currentMax = newPr._private__maxValue;
    });

    const mockPriceRange = {
      _internal_minValue: () => currentMin,
      _internal_maxValue: () => currentMax,
      _internal_isEmpty: () => false,
      _internal_clone: () => ({ _private__minValue: currentMin, _private__maxValue: currentMax }),
    };

    const mockChart: any = {
      priceScale: () => ({
        width: () => 80,
        applyOptions: vi.fn(),
      }),
      _private__chartWidget: {
        _internal_model: () => ({
          _internal_panes: () => [
            {
              _internal_rightPriceScale: () => ({
                _internal_priceRange: () => mockPriceRange,
                _internal_setMode: vi.fn(),
                _internal_setPriceRange: setPriceRangeSpy,
              }),
              _internal_updateAllSources: vi.fn(),
            },
          ],
          _internal_lightUpdate: vi.fn(),
        }),
      },
    };

    const container = document.createElement("div");
    vi.spyOn(container, "getBoundingClientRect").mockReturnValue({
      left: 0,
      top: 0,
      right: 1000,
      bottom: 600,
      width: 1000,
      height: 600,
      x: 0,
      y: 0,
      toJSON: () => {},
    });

    const seriesRef = {
      current: {
        coordinateToPrice: vi.fn((_y: number) => 55000),
      } as any,
    };

    // Zoom IN (deltaY < 0, scroll up)
    const zoomInEvent = new WheelEvent("wheel", {
      clientX: 950,
      clientY: 300,
      deltaY: -100,
    });
    handlePriceScaleWheel(zoomInEvent, container, mockChart, seriesRef, 2);

    expect(setPriceRangeSpy).toHaveBeenCalled();
    const rangeAfterZoomIn = currentMax - currentMin;
    expect(rangeAfterZoomIn).toBeLessThan(10000); // Contracted vertically (zoomed in)

    // Zoom OUT (deltaY > 0, scroll down)
    const zoomOutEvent = new WheelEvent("wheel", {
      clientX: 950,
      clientY: 300,
      deltaY: 100,
    });
    handlePriceScaleWheel(zoomOutEvent, container, mockChart, seriesRef, 2);

    const rangeAfterZoomOut = currentMax - currentMin;
    expect(rangeAfterZoomOut).toBeGreaterThan(rangeAfterZoomIn); // Expanded vertically (zoomed out)
  });

  it("frameHistoricalViewport preserves price range when preservedPriceRange is provided", () => {
    const applyOptionsSpy = vi.fn();
    const setVisibleLogicalRangeSpy = vi.fn();
    const setModeSpy = vi.fn();
    const setPriceRangeSpy = vi.fn();

    const mockPriceRange = {
      _internal_clone: () => ({ _private__minValue: 0, _private__maxValue: 0 }),
    };
    const mockChart: any = {
      timeScale: () => ({ setVisibleLogicalRange: setVisibleLogicalRangeSpy }),
      priceScale: () => ({ applyOptions: applyOptionsSpy }),
      _private__chartWidget: {
        _internal_model: () => ({
          _internal_panes: () => [
            {
              _internal_rightPriceScale: () => ({
                _internal_priceRange: () => mockPriceRange,
                _internal_setMode: setModeSpy,
                _internal_setPriceRange: setPriceRangeSpy,
              }),
              _internal_updateAllSources: vi.fn(),
            },
          ],
          _internal_lightUpdate: vi.fn(),
        }),
      },
    };

    const data = Array.from({ length: 200 }, (_, i) => ({ time: 1000 + i * 60 }));
    frameHistoricalViewport(
      mockChart, data, 1000 + 100 * 60, 80, false, null, { min: 56000, max: 100000 },
    );

    expect(setVisibleLogicalRangeSpy).toHaveBeenCalledWith({ from: 60, to: 140 });
    expect(applyOptionsSpy).not.toHaveBeenCalledWith({ autoScale: true });
    expect(setModeSpy).toHaveBeenCalledWith({ _internal_autoScale: false });
    expect(setPriceRangeSpy).toHaveBeenCalledWith(
      expect.objectContaining({ _private__minValue: 56000, _private__maxValue: 100000 }),
    );
  });

  it("frameLatestCandles preserves price range when preservedPriceRange is provided", () => {
    const applyOptionsSpy = vi.fn();
    const setVisibleLogicalRangeSpy = vi.fn();
    const setModeSpy = vi.fn();
    const setPriceRangeSpy = vi.fn();

    const mockPriceRange = {
      _internal_clone: () => ({ _private__minValue: 0, _private__maxValue: 0 }),
    };
    const mockChart: any = {
      timeScale: () => ({ setVisibleLogicalRange: setVisibleLogicalRangeSpy }),
      priceScale: () => ({ applyOptions: applyOptionsSpy }),
      _private__chartWidget: {
        _internal_model: () => ({
          _internal_panes: () => [
            {
              _internal_rightPriceScale: () => ({
                _internal_priceRange: () => mockPriceRange,
                _internal_setMode: setModeSpy,
                _internal_setPriceRange: setPriceRangeSpy,
              }),
              _internal_updateAllSources: vi.fn(),
            },
          ],
          _internal_lightUpdate: vi.fn(),
        }),
      },
    };

    frameLatestCandles(mockChart, 100, false, { min: 56000, max: 100000 });
    expect(setVisibleLogicalRangeSpy).toHaveBeenCalledWith({ from: 20, to: 108 });
    expect(applyOptionsSpy).not.toHaveBeenCalledWith({ autoScale: true });
    expect(setModeSpy).toHaveBeenCalledWith({ _internal_autoScale: false });
    expect(setPriceRangeSpy).toHaveBeenCalledWith(
      expect.objectContaining({ _private__minValue: 56000, _private__maxValue: 100000 }),
    );
  });

  it("getChartTimeScaleState extracts time scale metrics", () => {
    expect(getChartTimeScaleState(null)).toBeNull();
    const mockChart: any = {
      timeScale: () => ({
        options: () => ({ barSpacing: 14.5, rightOffset: 6 }),
        scrollPosition: () => 5,
        getVisibleLogicalRange: () => ({ from: 120, to: 165 }),
        getVisibleRange: () => ({ from: 1700000000, to: 1700010000 }),
      }),
    };
    const state = getChartTimeScaleState(mockChart);
    expect(state).toEqual({
      barSpacing: 14.5,
      rightOffset: 6,
      visibleBars: 45,
      scrollPosition: 5,
      lastVisibleTime: 1700010000,
    });
  });

  it("frameLatestCandles locks rightmost candle and preserves zoom ratio when preservedTimeScale is provided", () => {
    const applyOptionsSpy = vi.fn();
    const setVisibleLogicalRangeSpy = vi.fn();
    const scrollToPositionSpy = vi.fn();
    const mockChart: any = {
      timeScale: () => ({
        applyOptions: applyOptionsSpy,
        setVisibleLogicalRange: setVisibleLogicalRangeSpy,
        scrollToPosition: scrollToPositionSpy,
      }),
      priceScale: () => ({ applyOptions: vi.fn() }),
    };

    const preservedTimeScale = {
      barSpacing: 12,
      rightOffset: 4,
      visibleBars: 35,
      scrollPosition: 4,
    };

    frameLatestCandles(mockChart, 500, false, null, preservedTimeScale);

    expect(applyOptionsSpy).toHaveBeenCalledWith({
      barSpacing: 12,
      rightOffset: 4,
    });
    // to = 500 + 4 = 504, from = 504 - 35 = 469
    expect(setVisibleLogicalRangeSpy).toHaveBeenCalledWith({ from: 469, to: 504 });
    expect(scrollToPositionSpy).toHaveBeenCalledWith(4, false);
  });

  it("frameLatestCandles anchors to lastVisibleTime and preserves barSpacing when data is provided", () => {
    const applyOptionsSpy = vi.fn();
    const setVisibleLogicalRangeSpy = vi.fn();
    const scrollToPositionSpy = vi.fn();
    const mockChart: any = {
      timeScale: () => ({
        applyOptions: applyOptionsSpy,
        setVisibleLogicalRange: setVisibleLogicalRangeSpy,
        scrollToPosition: scrollToPositionSpy,
      }),
      priceScale: () => ({ applyOptions: vi.fn() }),
    };

    const data = Array.from({ length: 500 }, (_, i) => ({ time: 1000 + i * 60 }));
    const preservedTimeScale = {
      barSpacing: 14,
      rightOffset: 6,
      visibleBars: 40,
      scrollPosition: 2,
      lastVisibleTime: 1000 + 300 * 60,
      rightMarginBars: 3,
    };

    frameLatestCandles(mockChart, 500, false, null, preservedTimeScale, data);

    expect(applyOptionsSpy).toHaveBeenCalledWith({
      barSpacing: 14,
      rightOffset: 6,
    });
    // rightIdx = 300, to = 300 + 1 + 3 = 304, from = 304 - 40 = 264
    expect(setVisibleLogicalRangeSpy).toHaveBeenCalledWith({ from: 264, to: 304 });
  });

  it("frameHistoricalViewport locks rightmost candle and preserves zoom ratio when preservedTimeScale is provided", () => {
    const applyOptionsSpy = vi.fn();
    const setVisibleLogicalRangeSpy = vi.fn();
    const mockChart: any = {
      timeScale: () => ({
        applyOptions: applyOptionsSpy,
        setVisibleLogicalRange: setVisibleLogicalRangeSpy,
      }),
      priceScale: () => ({ applyOptions: vi.fn() }),
    };

    const data = Array.from({ length: 300 }, (_, i) => ({ time: 1000 + i * 60 }));
    const preservedTimeScale = {
      barSpacing: 18,
      rightOffset: 0,
      visibleBars: 25,
      scrollPosition: 0,
      lastVisibleTime: 1000 + 150 * 60,
    };

    frameHistoricalViewport(mockChart, data, 1000 + 150 * 60, 80, false, null, null, preservedTimeScale);

    expect(applyOptionsSpy).toHaveBeenCalledWith({
      barSpacing: 18,
      rightOffset: 0,
    });
    // rightIdx = 150, to = 150 + 1 = 151, from = 151 - 25 = 126
    expect(setVisibleLogicalRangeSpy).toHaveBeenCalledWith({ from: 126, to: 151 });
  });

  it("autoScale is disabled (false) by default in chart preferences", () => {
    const prefs = getChartPreferencesFromStorage();
    expect(prefs.autoScale).toBe(false);
  });

  it("isLoadMoreEligible suppresses fetch when user has not panned or zoomed", () => {
    const mockSeries: any = {
      barsInLogicalRange: () => ({ barsBefore: 5, barsAfter: 10 }),
    };
    const candles = [{ time: 1700000000, open: 100, high: 110, low: 90, close: 105 }];
    const state: any = {
      loading: false,
      noMoreData: false,
      lastFetchedBeforeMs: 0,
      fetchFromMs: 0,
    };

    // User has not touched chart -> should be false
    const notPannedRef = { current: false };
    expect(
      isLoadMoreEligible(state, mockSeries, { from: 0, to: 10 } as any, () => candles, notPannedRef),
    ).toBe(false);

    // User actively panned chart -> should be true
    const pannedRef = { current: true };
    expect(
      isLoadMoreEligible(state, mockSeries, { from: 0, to: 10 } as any, () => candles, pannedRef),
    ).toBe(true);
  });

  it("frameHistoricalViewport sets visible time range when visibleTimeRange is provided", () => {
    const applyOptionsSpy = vi.fn();
    const setVisibleRangeSpy = vi.fn();
    const setVisibleLogicalRangeSpy = vi.fn();
    const mockChart: any = {
      timeScale: () => ({
        setVisibleRange: setVisibleRangeSpy,
        setVisibleLogicalRange: setVisibleLogicalRangeSpy,
      }),
      priceScale: () => ({ applyOptions: applyOptionsSpy }),
    };

    const data = Array.from({ length: 200 }, (_, i) => ({ time: 1000 + i * 60 }));
    frameHistoricalViewport(mockChart, data, 1000 + 100 * 60, 80, false, {
      from: 1000,
      to: 5000,
    });

    expect(setVisibleRangeSpy).toHaveBeenCalledWith({ from: 1000, to: 5000 });
    expect(applyOptionsSpy).toHaveBeenCalledWith({ autoScale: true });
    expect(setVisibleLogicalRangeSpy).not.toHaveBeenCalled();
  });

  it("areCandlesConnecting correctly detects continuous vs disconnected candle chunks", () => {
    const febCandles: any[] = [
      { time: 1770000000, open: 66000, high: 66500, low: 65800, close: 66200 },
      { time: 1770000900, open: 66200, high: 66400, low: 66100, close: 66300 },
    ];
    // Gap of ~8 months (~20,000,000 seconds)
    const octCandles: any[] = [
      { time: 1790000000, open: 84000, high: 84500, low: 83900, close: 84200 },
      { time: 1790000900, open: 84200, high: 84600, low: 84100, close: 84500 },
    ];
    // Overlapping chunk
    const touchingCandles: any[] = [
      { time: 1770001800, open: 66300, high: 66600, low: 66200, close: 66500 },
    ];

    expect(areCandlesConnecting(febCandles, octCandles, "15m")).toBe(false);
    expect(areCandlesConnecting(febCandles, touchingCandles, "15m")).toBe(true);
  });

  it("hasDiscontinuity detects gaps between adjacent candles", () => {
    const continuous: any[] = [
      { time: 1000, close: 10 },
      { time: 1900, close: 11 },
      { time: 2800, close: 12 },
    ];
    const withGap: any[] = [
      { time: 1000, close: 10 },
      { time: 10000000, close: 11 },
    ];

    expect(hasDiscontinuity(continuous, "15m")).toBe(false);
    expect(hasDiscontinuity(withGap, "15m")).toBe(true);
  });

  it("isLoadMoreEligible blocks history loading when user is not actively interacting", () => {
    const mockSeries: any = {
      barsInLogicalRange: () => ({ barsBefore: 5 }),
    };
    const state: any = {
      loading: false,
      noMoreData: false,
      lastFetchedBeforeMs: 0,
      fetchFromMs: 0,
    };
    const candles = [{ time: 1000 }];

    // User touched chart in past, but is NOT actively dragging or wheeling right now
    const hasPannedRef = { current: true };
    const notInteractingRef = { current: false };
    expect(
      isLoadMoreEligible(state, mockSeries, { from: 0, to: 10 } as any, () => candles, hasPannedRef, notInteractingRef),
    ).toBe(false);

    // User is actively dragging or wheeling right now
    const interactingRef = { current: true };
    expect(
      isLoadMoreEligible(state, mockSeries, { from: 0, to: 10 } as any, () => candles, hasPannedRef, interactingRef),
    ).toBe(true);

    // Timeframe switch cooldown active (Date.now() < tfCooldownUntilRef.current)
    const activeCooldownRef = { current: Date.now() + 5000 };
    expect(
      isLoadMoreEligible(state, mockSeries, { from: 0, to: 10 } as any, () => candles, hasPannedRef, interactingRef, activeCooldownRef),
    ).toBe(false);
  });

  it("makeHistoryLoader skips execution when isApplyingHistoryRef is true", () => {
    const onLoaded = vi.fn();
    const seriesRef = { current: { barsInLogicalRange: () => ({ barsBefore: 5 }) } as any };
    const stateRef = { current: { loading: false, noMoreData: false, lastFetchedBeforeMs: 0, fetchFromMs: 0 } as any };
    const timeframeRef = { current: "15m" };
    const isApplyingHistoryRef = { current: true };

    const loader = makeHistoryLoader(
      "BTCUSD",
      timeframeRef,
      seriesRef,
      stateRef,
      onLoaded,
      () => [{ time: 1000 }],
      { current: true },
      { current: false },
      { current: true },
      isApplyingHistoryRef,
    );

    loader({ from: 0, to: 10 } as any);
    expect(stateRef.current.loading).toBe(false);
    expect(onLoaded).not.toHaveBeenCalled();
  });

  it("makeHistoryLoader skips execution during timeframe switch cooldown", () => {
    const onLoaded = vi.fn();
    const seriesRef = { current: { barsInLogicalRange: () => ({ barsBefore: 5 }) } as any };
    const stateRef = { current: { loading: false, noMoreData: false, lastFetchedBeforeMs: 0, fetchFromMs: 0 } as any };
    const timeframeRef = { current: "15m" };
    const isApplyingHistoryRef = { current: false };
    const tfCooldownUntilRef = { current: Date.now() + 5000 };

    const loader = makeHistoryLoader(
      "BTCUSD",
      timeframeRef,
      seriesRef,
      stateRef,
      onLoaded,
      () => [{ time: 1000 }],
      { current: true },
      { current: false },
      { current: true },
      isApplyingHistoryRef,
      tfCooldownUntilRef,
    );

    loader({ from: 0, to: 10 } as any);
    expect(stateRef.current.loading).toBe(false);
    expect(onLoaded).not.toHaveBeenCalled();
  });

  it("frameHistoricalViewport accurately aligns rightmost historical candle across timeframe switch without jumping to latest", () => {
    const setVisibleLogicalRangeSpy = vi.fn();
    const applyOptionsSpy = vi.fn();
    const mockChart: any = {
      timeScale: () => ({
        setVisibleLogicalRange: setVisibleLogicalRangeSpy,
        applyOptions: applyOptionsSpy,
      }),
    };

    // User is viewing 4h candles from last year (e.g. 1700000000)
    // 4h bar duration is 14,400s; bar starts at 1700000000, ends at 1700014400
    const historical4hEndTime = 1700014400;
    const preservedTimeScale = {
      barSpacing: 12,
      rightOffset: 0,
      visibleBars: 60,
      scrollPosition: 0,
      lastVisibleTime: 1700000000,
      lastVisibleEndTime: historical4hEndTime,
      rightMarginBars: 0,
    };

    // Switched to 30m timeframe (1800s per candle)
    // In 30m, the candle aligning to 1700014400 starts at 1700014400 - 1800 = 1700012600
    const candles30m = [
      { time: 1700009000, open: 10, high: 12, low: 9, close: 11 },
      { time: 1700010800, open: 11, high: 13, low: 10, close: 12 },
      { time: 1700012600, open: 12, high: 14, low: 11, close: 13 }, // index 2: exact 30m candle
      { time: 1700014400, open: 13, high: 15, low: 12, close: 14 },
      // Latest candles (today - e.g. 1730000000)
      { time: 1730000000, open: 50, high: 55, low: 48, close: 52 },
    ];

    frameHistoricalViewport(
      mockChart,
      candles30m,
      1700000000,
      60,
      false,
      null,
      null,
      preservedTimeScale,
      null,
      "30m",
    );

    // Target right index should be 2 (1700012600), NOT index 4 (1730000000 / today)
    // to = rightIdx + 1 + rightMargin = 2 + 1 + 0 = 3
    // from = Math.max(0, 3 - 60) = 0
    expect(setVisibleLogicalRangeSpy).toHaveBeenCalledWith({ from: 0, to: 3 });
    expect(applyOptionsSpy).toHaveBeenCalledWith({ barSpacing: 12, rightOffset: 0 });
  });

  it("frameLatestCandles and frameHistoricalViewport turn off autoScale when keepAutoScale is false", async () => {
    const applyOptionsSpy = vi.fn();
    const mockChart: any = {
      timeScale: () => ({
        setVisibleLogicalRange: vi.fn(),
        applyOptions: vi.fn(),
      }),
      priceScale: () => ({ applyOptions: applyOptionsSpy }),
    };

    frameLatestCandles(mockChart, 100, false);
    expect(applyOptionsSpy).toHaveBeenCalledWith({ autoScale: true });

    // Wait for requestAnimationFrame to disable autoScale
    await new Promise((resolve) => requestAnimationFrame(resolve));
    expect(applyOptionsSpy).toHaveBeenCalledWith({ autoScale: false });
  });

  it("resolvePreservedTimeScale carries zoom ratio across symbol switches without leaking historical scroll", () => {
    const prevEntry = {
      symbol: "BTCUSDT",
      state: {
        barSpacing: 1.5,
        rightOffset: 6,
        visibleBars: 1100,
        scrollPosition: -250,
        lastVisibleTime: 1700000000,
      },
    };

    const resolved = resolvePreservedTimeScale(
      prevEntry,
      "ETHUSDT",
      null,
      false,
      false,
      true,
    );

    expect(resolved).toEqual({
      barSpacing: 1.5,
      rightOffset: 6,
      visibleBars: 1100,
      scrollPosition: 6,
    });

    const applyOptionsSpy = vi.fn();
    const setVisibleLogicalRangeSpy = vi.fn();
    const mockChart: any = {
      timeScale: () => ({
        applyOptions: applyOptionsSpy,
        setVisibleLogicalRange: setVisibleLogicalRangeSpy,
        scrollToPosition: vi.fn(),
      }),
      priceScale: () => ({ applyOptions: vi.fn() }),
    };

    // Even when zoomed out wider than barCount (1000 < 1100), from is not clamped to 0
    frameLatestCandles(mockChart, 1000, false, null, resolved);
    expect(applyOptionsSpy).toHaveBeenCalledWith({ barSpacing: 1.5, rightOffset: 6 });
    expect(setVisibleLogicalRangeSpy).toHaveBeenCalledWith({ from: -94, to: 1006 });
  });

  it("isLoadForwardEligible streams missing forward gaps with 1000-bar deduplicated requests", async () => {
    expect(FORWARD_LOAD_WINDOW).toBe(1000);
    const mockSeries: any = {
      barsInLogicalRange: () => ({ barsAfter: 3 }),
    };
    const state: any = {
      loading: false,
      loadingForward: false,
      noMoreData: false,
      lastFetchedBeforeMs: 0,
      fetchFromMs: 0,
      lastFetchedAfterMs: 0,
      lastForwardAttemptAt: 0,
    };
    const newestSec = Math.floor(Date.now() / 1000) - 86400 * 30;
    const oldCandles = [{ time: newestSec }];
    const hasPannedRef = { current: true };
    const pointerReleasedRef = { current: false };

    expect(
      isLoadForwardEligible(
        state,
        mockSeries,
        { from: 0, to: 20 } as any,
        "30m",
        () => oldCandles,
        hasPannedRef,
        pointerReleasedRef,
      ),
    ).toBe(true);

    // fetchNewerRange requests strictly newestMs + 1, passes limit=1000, ignores same-bar echoes, and blocks duplicate attempts during cooldown
    const getCandlesSpy = vi
      .spyOn(api, "getCandles")
      .mockResolvedValueOnce([{ time: newestSec, open: 1, high: 1, low: 1, close: 1, volume: 1 }] as any)
      .mockResolvedValueOnce([
        { time: newestSec, open: 1, high: 1, low: 1, close: 1, volume: 1 },
        { time: newestSec + 1800, open: 2, high: 2, low: 2, close: 2, volume: 2 },
      ] as any);
    const onLoaded = vi.fn();

    fetchNewerRange("BTCUSD", "30m", newestSec * 1000, state, onLoaded);
    await Promise.resolve();
    await Promise.resolve();

    expect(getCandlesSpy).toHaveBeenCalledWith(
      "BTCUSD",
      "30m",
      1000,
      expect.objectContaining({ fromMs: newestSec * 1000 + 1 }),
    );
    // Same-bar echo must NOT trigger onLoaded or re-arm forwardTimer
    expect(onLoaded).not.toHaveBeenCalled();
    // Immediate duplicate call with same newestMs is blocked by cooldown
    expect(
      isLoadForwardEligible(
        state,
        mockSeries,
        { from: 0, to: 20 } as any,
        "30m",
        () => oldCandles,
        hasPannedRef,
        pointerReleasedRef,
      ),
    ).toBe(false);

    // Once cooldown expires and strictly newer bar arrives, onLoaded receives only strictly newer bars
    state.lastForwardAttemptAt = 0;
    fetchNewerRange("BTCUSD", "30m", newestSec * 1000, state, onLoaded);
    await Promise.resolve();
    await Promise.resolve();
    expect(onLoaded).toHaveBeenCalledTimes(1);
    expect(onLoaded.mock.calls[0]?.[0].map((b: any) => b.time)).toEqual([newestSec + 1800]);
    getCandlesSpy.mockRestore();
  });

  it("hasForwardExtendedToLive never resets historicalTargetTime on stale 4h allCandles when switching to 30m", () => {
    const nowSec = 1797489300; // Dec 2026
    const mar5End = 1741161600; // 2025-03-05 08:00 UTC

    // Stale 4h allCandles spanning Oct 2024 .. Dec 2026
    const stale4h: any[] = Array.from({ length: 1200 }, (_, i) => ({
      time: mar5End - 400 * 14400 + i * 14400,
      open: 0.4,
      high: 0.5,
      low: 0.35,
      close: 0.45,
      volume: 1000,
    }));
    stale4h[stale4h.length - 1] = {
      time: nowSec - 3600,
      open: 0.1,
      high: 0.11,
      low: 0.09,
      close: 0.1,
      volume: 1000,
    };

    // Newly fetched 30m candles ending at Mar 5 2025 08:00
    const candles30m: any[] = Array.from({ length: 1000 }, (_, i) => ({
      time: mar5End - (999 - i) * 1800,
      open: 0.4,
      high: 0.5,
      low: 0.35,
      close: 0.45,
      volume: 500,
    }));

    expect(hasForwardExtendedToLive(stale4h, candles30m, "30m", nowSec)).toBe(false);

    // Genuine 30m forward extension reaching live edge SHOULD reset historicalTargetTime
    const extended30m: any[] = [
      ...candles30m,
      ...Array.from({ length: 20 }, (_, i) => ({
        time: mar5End + (i + 1) * 1800,
        open: 0.4,
        high: 0.5,
        low: 0.35,
        close: 0.45,
        volume: 500,
      })),
    ];
    // Still historical -> false
    expect(hasForwardExtendedToLive(extended30m, candles30m, "30m", nowSec)).toBe(false);

    // Once forward pagination reaches live edge at 30m cadence -> true
    const live30mTail: any[] = Array.from({ length: 10 }, (_, i) => ({
      time: nowSec - (9 - i) * 1800,
      open: 0.1,
      high: 0.11,
      low: 0.09,
      close: 0.1,
      volume: 500,
    }));
    expect(
      hasForwardExtendedToLive([...candles30m, ...live30mTail], candles30m, "30m", nowSec),
    ).toBe(true);
  });

  it("frameHistoricalViewport locks last visible X-axis date, expands leftwards without clamping >=100 bars, and locks high/low price + zoom ratio", () => {
    const setVisibleLogicalRangeSpy = vi.fn();
    const applyTimeOptionsSpy = vi.fn();
    const applyPriceOptionsSpy = vi.fn();
    const mockChart: any = {
      timeScale: () => ({
        setVisibleLogicalRange: setVisibleLogicalRangeSpy,
        applyOptions: applyTimeOptionsSpy,
      }),
      priceScale: () => ({ applyOptions: applyPriceOptionsSpy }),
    };

    const mar5End = 1741161600;
    const candles30m = Array.from({ length: 1000 }, (_, i) => ({
      time: mar5End - (999 - i) * 1800,
    }));
    const preservedTimeScale = {
      barSpacing: 3.5,
      rightOffset: 0,
      visibleBars: 1100,
      scrollPosition: 0,
      lastVisibleTime: mar5End - 14400,
      lastVisibleEndTime: mar5End,
      rightMarginBars: 0,
    };
    const preservedPriceRange = { min: 0.05, max: 0.9 };

    frameHistoricalViewport(
      mockChart,
      candles30m,
      mar5End - 14400,
      80,
      false,
      null,
      preservedPriceRange,
      preservedTimeScale,
      null,
      "30m",
    );

    // 30m bar ending at mar5End starts at mar5End - 1800 (index 998)
    // to = 998 + 1 = 999; from = 999 - 1100 = -101 (unclamped leftward expansion)
    expect(applyTimeOptionsSpy).toHaveBeenCalledWith({ barSpacing: 3.5, rightOffset: 0 });
    expect(setVisibleLogicalRangeSpy).toHaveBeenCalledWith({ from: -101, to: 999 });
    expect(applyPriceOptionsSpy).toHaveBeenCalledWith({ autoScale: false });
  });

  it("syncSeriesDataWithLocks shifts logicalRange synchronously on backward prepends and locks price range across pagination", () => {
    const callOrder: string[] = [];
    let currentRange = { from: 10, to: 90 };
    const setVisibleLogicalRangeSpy = vi.fn((r) => {
      callOrder.push(`range:${r.from}:${r.to}`);
      currentRange = r;
    });
    const priceScaleApplySpy = vi.fn(() => {
      callOrder.push("priceLock");
    });
    const setDataSpy = vi.fn(() => {
      callOrder.push("setData");
    });
    const mockChart: any = {
      timeScale: () => ({
        getVisibleLogicalRange: () => currentRange,
        setVisibleLogicalRange: setVisibleLogicalRangeSpy,
      }),
      priceScale: () => ({ applyOptions: priceScaleApplySpy }),
      paneSize: () => ({ height: 500 }),
    };
    const mockSeries: any = {
      setData: setDataSpy,
      coordinateToPrice: (y: number) => (y < 250 ? 95000 : 85000),
    };
    const lastSetDataKeyRef = { current: "BTCUSD:1h:2:1000:4600" };
    const prevFirstTimeRef = { current: { key: "BTCUSD:1h", time: 10000 } };
    const isApplyingHistoryRef = { current: false };
    const historyApplySeqRef = { current: 0 };

    const prependedData: any[] = [
      { time: 6400, open: 1, high: 2, low: 1, close: 2 },
      { time: 8200, open: 1, high: 2, low: 1, close: 2 },
      { time: 10000, open: 1, high: 2, low: 1, close: 2 },
      { time: 13600, open: 1, high: 2, low: 1, close: 2 },
    ];

    syncSeriesDataWithLocks({
      chart: mockChart,
      series: mockSeries,
      volumeSeries: null,
      chartData: prependedData,
      volumeData: [],
      loadKey: "BTCUSD:1h",
      chartDataKey: "BTCUSD:1h:4:6400:13600",
      isNewChart: false,
      shouldReframe: false,
      autoScalePref: false,
      lastSetDataKeyRef,
      prevFirstTimeRef,
      isApplyingHistoryRef,
      historyApplySeqRef,
      setLegend: vi.fn(),
    });

    expect(isApplyingHistoryRef.current).toBe(true);
    expect(callOrder).toEqual(["setData", "range:12:92", "priceLock"]);
    expect(setVisibleLogicalRangeSpy).toHaveBeenCalledWith({ from: 12, to: 92 });
  });

  it("syncSeriesDataWithLocks locks logicalRange in place on forward history appends to prevent right-edge teleport loops", () => {
    const callOrder: string[] = [];
    let currentRange = { from: 937, to: 1050 };
    const setVisibleLogicalRangeSpy = vi.fn((r) => {
      callOrder.push(`range:${r.from}:${r.to}`);
      currentRange = r;
    });
    const setDataSpy = vi.fn(() => {
      callOrder.push("setData");
      // Simulate lightweight-charts shifting lr to stay anchored to array tail when bars are appended
      currentRange = { from: 1936, to: 2049 };
    });
    const mockChart: any = {
      timeScale: () => ({
        getVisibleLogicalRange: () => currentRange,
        setVisibleLogicalRange: setVisibleLogicalRangeSpy,
      }),
      priceScale: () => ({ applyOptions: vi.fn() }),
      paneSize: () => ({ height: 500 }),
    };
    const mockSeries: any = {
      setData: setDataSpy,
      coordinateToPrice: (y: number) => (y < 250 ? 95000 : 85000),
    };
    const lastSetDataKeyRef = { current: "BTCUSD:30m:1000:1762317000:1764115200" };
    const prevFirstTimeRef = {
      current: { key: "BTCUSD:30m", time: 1762317000, lastTime: 1764115200, length: 1000 },
    };
    const isApplyingHistoryRef = { current: false };
    const historyApplySeqRef = { current: 0 };

    const appendedData: any[] = Array.from({ length: 2000 }, (_, i) => ({
      time: 1762317000 + i * 1800,
      open: 1,
      high: 2,
      low: 1,
      close: 2,
    }));

    syncSeriesDataWithLocks({
      chart: mockChart,
      series: mockSeries,
      volumeSeries: null,
      chartData: appendedData,
      volumeData: [],
      loadKey: "BTCUSD:30m",
      chartDataKey: "BTCUSD:30m:2000:1762317000:1765913400",
      timeframe: "30m",
      isNewChart: false,
      shouldReframe: false,
      autoScalePref: false,
      lastSetDataKeyRef,
      prevFirstTimeRef,
      isApplyingHistoryRef,
      historyApplySeqRef,
      setLegend: vi.fn(),
    });

    expect(isApplyingHistoryRef.current).toBe(true);
    expect(callOrder).toEqual(["setData", "range:937:1050"]);
    expect(setVisibleLogicalRangeSpy).toHaveBeenCalledWith({ from: 937, to: 1050 });
  });

  it("isLoadForwardEligible blocks duplicate forward fetches while series data sync is deferred behind allCandles", () => {
    const state = {
      loading: false,
      noMoreData: false,
      lastFetchedBeforeMs: 0,
      fetchFromMs: 0,
      loadingForward: false,
      lastFetchedAfterMs: 0,
      lastForwardAttemptAt: 0,
    };
    const mockSeries: any = {
      data: () => [{ time: 1762317000 }, { time: 1764115200 }],
      barsInLogicalRange: () => ({ barsBefore: 0, barsAfter: 0 }),
    };
    const deferredAllCandles = () => [
      { time: 1762317000 },
      { time: 1764115200 },
      { time: 1765913400 },
    ];
    expect(
      isLoadForwardEligible(
        state,
        mockSeries,
        { from: 0, to: 5 } as any,
        "30m",
        deferredAllCandles,
        { current: true },
        undefined,
        undefined,
        { current: true },
      ),
    ).toBe(false);
  });

  it("useCandlesMerge retains left-side historical candles when switching from historicalTargetTime to live, and clears across TF switches", () => {
    const tfSec = 3600;
    const baseTime = 1765584000; // Dec 2025
    const histCandles: any[] = Array.from({ length: 10 }, (_, i) => ({
      time: baseTime + i * tfSec,
      open: 100,
      high: 105,
      low: 95,
      close: 102,
      volume: 10,
    }));
    const forwardExtra: any[] = Array.from({ length: 10 }, (_, i) => ({
      time: baseTime + (10 + i) * tfSec,
      open: 102,
      high: 108,
      low: 99,
      close: 105,
      volume: 12,
    }));
    const liveCandles: any[] = Array.from({ length: 10 }, (_, i) => ({
      time: baseTime + (15 + i) * tfSec,
      open: 105,
      high: 112,
      low: 101,
      close: 110,
      volume: 15,
    }));

    const dmRef = { current: null };
    const { result, rerender } = renderHook(
      (props: { candles: any[]; extra: any[]; tf: any }) =>
        useCandlesMerge({
          candles: props.candles,
          historicalExtra: props.extra,
          drawingManagerRef: dmRef,
          colors: CHART_COLORS.dark,
          timeframe: props.tf,
          selectedSymbol: "BTCUSD",
        }),
      { initialProps: { candles: histCandles, extra: forwardExtra, tf: "1h" as const } },
    );

    expect(result.current.allCandles).toHaveLength(20);
    expect(result.current.allCandles[0]?.time).toBe(baseTime);

    // Clearing historicalTargetTime swaps candles -> liveCandles; left-side histCandles must NOT vanish
    rerender({ candles: liveCandles, extra: forwardExtra, tf: "1h" });
    expect(result.current.allCandles).toHaveLength(25);
    expect(result.current.allCandles[0]?.time).toBe(baseTime);
    expect(result.current.allCandles[24]?.time).toBe(baseTime + 24 * tfSec);

    // Switching timeframe (1h -> 30m) must reset preserved bars so stale 1h bars never leak
    const candles30m: any[] = [{ time: baseTime, open: 100, high: 101, low: 99, close: 100, volume: 1 }];
    rerender({ candles: candles30m, extra: [], tf: "30m" as any });
    expect(result.current.allCandles).toHaveLength(1);
  });

  it("resolveCountdownAnchorPrice anchors countdown below active price line (mid, bid, ask, or lastClose)", () => {
    const data: any[] = [{ time: 1765584000, open: 100, high: 105, low: 95, close: 102 }];
    const tick = { bid: 101.5, ask: 102.5, timestamp: 1765584100 };
    expect(resolveCountdownAnchorPrice(tick, data, false, false)).toBe(102);
    expect(resolveCountdownAnchorPrice(tick, data, true, false)).toBe(101.5);
    expect(resolveCountdownAnchorPrice(tick, data, false, true)).toBe(102.5);
    expect(resolveCountdownAnchorPrice(tick, data, true, true)).toBe(101.5);
    expect(resolveCountdownAnchorPrice(undefined, data, false, false)).toBe(102);
    expect(resolveCountdownAnchorPrice({ bid: 10, ask: 11, timestamp: 1765584100 }, data, false, false)).toBe(102);
  });

  it("useCandlesMerge drops stale historicalExtra synchronously when switching symbols even if candles is still empty", () => {
    const btcExtra: any[] = [
      { time: 1765584000, open: 95000, high: 96000, low: 94000, close: 95500, volume: 10 },
    ];
    const btcCandles: any[] = [
      { time: 1765598400, open: 95500, high: 96200, low: 95000, close: 96000, volume: 12 },
    ];
    const dmRef = { current: null };
    const { result, rerender } = renderHook(
      (props: { symbol: string; candles: any[]; extra: any[] }) =>
        useCandlesMerge({
          candles: props.candles,
          historicalExtra: props.extra,
          drawingManagerRef: dmRef,
          colors: CHART_COLORS.dark,
          timeframe: "4h",
          selectedSymbol: props.symbol,
        }),
      { initialProps: { symbol: "BTCUSD", candles: btcCandles, extra: btcExtra } },
    );

    expect(result.current.allCandles).toHaveLength(2);

    // Switch symbol to TATACOMM.NS while historicalExtra still holds BTC bars on render #1
    rerender({ symbol: "TATACOMM.NS", candles: [], extra: btcExtra });
    expect(result.current.allCandles).toHaveLength(0);
    expect(result.current.chartData).toHaveLength(0);
  });

  it("syncSeriesDataWithLocks never freezes a stale price range when prevFirstTimeRef belongs to a different loadKey", () => {
    const applyPriceScaleSpy = vi.fn();
    const mockChart: any = {
      timeScale: () => ({
        getVisibleLogicalRange: () => ({ from: 0, to: 10 }),
        setVisibleLogicalRange: vi.fn(),
      }),
      priceScale: () => ({ applyOptions: applyPriceScaleSpy }),
      paneSize: () => ({ height: 500 }),
    };
    const mockSeries: any = {
      setData: vi.fn(),
      coordinateToPrice: (y: number) => (y < 250 ? 100000 : 45000),
    };
    const lastSetDataKeyRef = { current: "" };
    const prevFirstTimeRef = { current: { key: "BTCUSD:4h", time: 1000, lastTime: 2000, length: 10 } };
    const historyApplySeqRef = { current: 0 };

    syncSeriesDataWithLocks({
      chart: mockChart,
      series: mockSeries,
      volumeSeries: null,
      chartData: [{ time: 1765584000 as any, open: 1800, high: 1820, low: 1790, close: 1810 }],
      volumeData: [],
      loadKey: "TATACOMM.NS:4h",
      chartDataKey: "TATACOMM.NS:4h:1:1765584000:1765584000",
      isNewChart: false,
      shouldReframe: false,
      autoScalePref: false,
      lastSetDataKeyRef,
      prevFirstTimeRef,
      historyApplySeqRef,
      setLegend: vi.fn(),
    });

    expect(applyPriceScaleSpy).not.toHaveBeenCalled();
  });

  it("useChartStateRefs keeps setHistoricalExtra working across multiple timeframe changes via captured closure", () => {
    const { result, rerender } = renderHook(
      (props: { symbol: string; tf: any }) => useChartStateRefs(props.symbol, props.tf),
      { initialProps: { symbol: "ETHUSD", tf: "4h" as const } },
    );

    // Simulate useChartLifecycle capturing setHistoricalExtra once at mount on 4h
    const capturedSetExtra = result.current.setHistoricalExtra;

    // Switch timeframes multiple times (4h -> 1h -> 1d) without remounting lifecycle
    rerender({ symbol: "ETHUSD", tf: "1h" as any });
    rerender({ symbol: "ETHUSD", tf: "1d" as any });
    expect(result.current.historicalExtra).toEqual([]);

    // Captured setter must write into the active "ETHUSD:1d" key, not stale "ETHUSD:4h"
    const forwardBars = [{ time: 1728345600, open: 2400, high: 2450, low: 2380, close: 2430, volume: 100 }];
    act(() => {
      capturedSetExtra(forwardBars);
    });
    expect(result.current.historicalExtra).toEqual(forwardBars);

    // Switching symbol to TATACOMM.NS clears historicalExtra synchronously during render #1
    rerender({ symbol: "TATACOMM.NS", tf: "1d" as any });
    expect(result.current.historicalExtra).toEqual([]);
  });

  it("upsertIndicatorLineSeries never calls setVisibleLogicalRange (preserves pending InvalidateMask locks)", () => {
    const setVisibleLogicalRange = vi.fn();
    const lineSeries: any = {
      applyOptions: vi.fn(),
      setData: vi.fn(),
      update: vi.fn(),
    };
    const mockChart: any = {
      timeScale: () => ({
        getVisibleLogicalRange: () => ({ from: 1910, to: 2005 }),
        setVisibleLogicalRange,
      }),
      addLineSeries: vi.fn(() => lineSeries),
    };
    const seriesMap = new Map<string, any>([["EMA_1", lineSeries]]);
    const lastKeyMap = new Map<string, string>([["EMA_1", "old_key"]]);
    const activeKeys = new Set<string>();

    upsertIndicatorLineSeries({
      chart: mockChart,
      seriesMap,
      lastKeyMap,
      activeKeys,
      key: "EMA_1",
      values: [
        { time: 100, value: 50 },
        { time: 200, value: 51 },
      ],
      opts: { color: "#fff" },
      dataKey: "new_key",
      isLiveTick: false,
    });

    expect(lineSeries.setData).toHaveBeenCalledTimes(1);
    expect(setVisibleLogicalRange).not.toHaveBeenCalled();
  });

  it("useIndicators defers EMA setData while deferredDataSyncRef is true and flushes after deferredSyncSeq increments", () => {
    const lineSetDataSpy = vi.fn();
    const mockLineSeries: any = {
      applyOptions: vi.fn(),
      setData: lineSetDataSpy,
      update: vi.fn(),
    };
    const mockChart: any = {
      timeScale: () => ({
        getVisibleLogicalRange: () => ({ from: 0, to: 40 }),
        setVisibleLogicalRange: vi.fn(),
        applyOptions: vi.fn(),
      }),
      addLineSeries: vi.fn(() => mockLineSeries),
      removeSeries: vi.fn(),
    };
    const chartRef = { current: mockChart };
    const candleSeriesRef = { current: { detachPrimitive: vi.fn() } as any };
    const deferredDataSyncRef = { current: false };

    const makeBars = (count: number) =>
      Array.from({ length: count }, (_, i) => ({
        time: (1700000000 + i * 3600) as any,
        open: 50000 + i,
        high: 50010 + i,
        low: 49990 + i,
        close: 50005 + i,
      }));

    const initialBars = makeBars(30);
    const { rerender } = renderHook(
      (props: { data: any[]; seq: number }) =>
        useIndicators(
          chartRef,
          candleSeriesRef,
          props.data,
          ["EMA"],
          true,
          "BTCUSD",
          1,
          deferredDataSyncRef,
          props.seq,
        ),
      { initialProps: { data: initialBars, seq: 0 } },
    );

    expect(lineSetDataSpy).toHaveBeenCalledTimes(1);

    // Simulate active pointerdown: useRealtimeEffects sets deferredDataSyncRef = true
    deferredDataSyncRef.current = true;
    const extendedBars = makeBars(60);
    rerender({ data: extendedBars, seq: 0 });
    expect(lineSetDataSpy).toHaveBeenCalledTimes(1);

    // Simulate pointerup flush: deferredDataSyncRef = false and deferredSyncSeq increments
    deferredDataSyncRef.current = false;
    rerender({ data: extendedBars, seq: 1 });
    expect(lineSetDataSpy).toHaveBeenCalledTimes(2);
    expect(renderBuiltinOverlays).toBeTypeOf("function");
  });
});
