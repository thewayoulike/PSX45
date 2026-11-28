import React, { useCallback, useEffect, useMemo, useRef, useState, useId } from 'react';
import { useMediaQuery } from '../hooks/useMediaQuery';
import { fetchOHLCV, fetchIntradayOHLCV, fetchStockHistory, fetchChartAnalysis, OhlcBar, ChartAnalysisPoint } from '../services/psxData';
import { barsWithinLatestDaySpan } from '../utils/chartRange';
import { computeChartAnalysisFromBars } from '../utils/chartAnalysis';
import {
  computeAwaisOverlays,
  DEFAULT_AWAIS_LAYERS,
  AwaisLayers,
  AwaisOverlayData,
  cloneAwaisLayers,
  countAwaisActiveLayers,
  hasAnyBb,
  hasAnyPivot,
  hasAnySupertrend,
  isMaSeriesVisible,
  ChartTimeframe,
  PivotLabel,
} from '../utils/awaisIndicators';
import { AwaisSvgOverlays, AwaisPivotLabels } from './AwaisChartOverlays';
import {
  AutoTrendlineSettings,
  AutoTrendlineSegment,
  DEFAULT_AUTO_TRENDLINES,
  cloneAutoTrendlineSettings,
  computeAutoTrendlines,
  extendTrendlineToIndex,
  findSwingPivots,
} from '../utils/autoTrendlines';
import {
  MomentumMiniChart,
  momentumHoverText,
  MOMENTUM_PANEL_HEIGHT,
  MOMENTUM_MACD_HEIGHT,
  VOLUME_PANEL_HEIGHT,
  CANDLE_CHART_HEIGHT,
} from './MomentumPanel';
import {
  activeMomentumTypes,
  countMomentumEnabled,
  DEFAULT_MOMENTUM_CONFIG,
  MomentumConfig,
  cloneMomentumConfig,
  computeMomentumSeries,
  sliceMomentumSeries,
} from '../utils/momentumIndicators';
import {
  loadChartSettings,
  persistChartSettings,
  CHART_SETTINGS_EVENT,
  type ChartUserSettings,
} from '../services/chartSettingsStorage';
import { ChartSettingsPanel } from './ChartSettingsPanel';
import {
  DEFAULT_CHART_EXTRAS,
  ChartExtras,
  cloneChartExtras,
  computeVwapLine,
  detectCandlePatterns,
  findConsolidationZones,
  type CandlePatternMarker,
  type ConsolidationZone,
  type VwapPoint,
} from '../utils/chartExtras';
import { labelSwingStructure, type StructureLabel } from '../utils/chartStructure';
import { volumeSpikeFlags } from '../utils/chartVolumeSignals';
import { computeChartBreakouts, mapBreakoutsToViewport, type ChartBreakoutMarker } from '../utils/chartBreakouts';
import { computeRsiDivergence } from '../utils/chartRsiDivergence';
import { computeChartAtr } from '../utils/chartAtr';
import { type ChartProjection, type ProjectionHorizon } from '../utils/chartProjection';
import { useChartProjection } from '../hooks/useChartProjection';
import { ProjectionControls, ProjectionFan, ProjectionSummary } from './ChartProjection';
import { SavedChartProjections } from './SavedChartProjections';
import { useChartProjectionAccess } from './ChartProjectionAccess';
import {
  ChartDrawing,
  DrawTool,
  DEFAULT_DRAW_COLOR,
  hitTestDrawings,
  loadDrawings,
  newDrawingId,
  pointFromPixel,
  saveDrawings,
  type DrawRenderCoords,
} from '../utils/chartDrawings';
import { fmtChartAxisDate, pickChartXTickIndices, rechartsSparseTickLabels, type CandleInterval } from '../utils/chartAxis';
import { applyViewport, maxViewStart as maxViewStartFor, canFitAllTime, clampViewOrigin, clampVisibleBars, panOriginByPixels, pricePanByPixels, widenPricePanLimits, viewportSlice, zoomVisibleAtCursor, FIT_ALL_MAX_BARS, DEFAULT_MAX_VISIBLE_BARS } from '../utils/chartViewport';
import { useChartTheme } from '../utils/chartTheme';
import { PaneLegend } from './ChartPaneLegend';
import { ChartAlertDialog } from './ChartAlertDialog';
import { ChartDrawingsLayer, DrawToolsToolbar } from './ChartDrawings';
import {
  AreaChart, Area, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid, Customized,
  ComposedChart, Line, ReferenceLine, Bar, Cell,
} from 'recharts';
import { LineChart as LineIcon, CandlestickChart as CandleIcon, Activity, Loader2, RefreshCw, ZoomIn, ZoomOut, Maximize2 } from 'lucide-react';

interface Props { symbol: string | null; layout?: 'default' | 'focus'; }

const PRICE_SCALE_MIN = 0.06;
const PRICE_SCALE_MAX = 16;

function clampPriceScaleMul(m: number): number {
  return Math.max(PRICE_SCALE_MIN, Math.min(PRICE_SCALE_MAX, m));
}

const ZOOM_STEPS = [1, 1.25, 1.5, 2, 3, 4, 6, 8, 12] as const;
const MIN_WINDOW = 12;
/** Cap SVG candles in default (recent) mode — ALL intraday can be 5k–15k bars. */
const MAX_VISIBLE_BARS = DEFAULT_MAX_VISIBLE_BARS;
const PRICE_ZOOM_MIN = -5;
const PRICE_ZOOM_MAX = 4;

function priceSpanMultiplier(zoomIdx: number): number {
  if (zoomIdx === 0) return 1;
  if (zoomIdx < 0) return Math.pow(0.85, -zoomIdx);
  return Math.pow(1.28, zoomIdx);
}

function clampPanOffset(offset: number, limits: { min: number; max: number }): number {
  const lo = Math.min(limits.min, limits.max);
  const hi = Math.max(limits.min, limits.max);
  return Math.max(lo, Math.min(hi, offset));
}

function collectCandleBounds(bars: OhlcBar[]): { minP: number; maxP: number; span: number } {
  if (!bars.length) return { minP: 0, maxP: 1, span: 1 };
  const minP = Math.min(...bars.map((b) => b.low));
  const maxP = Math.max(...bars.map((b) => b.high));
  const span = maxP - minP || maxP * 0.02 || 1;
  return { minP, maxP, span };
}

function collectPriceBounds(
  bars: OhlcBar[],
  awaisData: AwaisOverlayData | null,
  awaisLayers: AwaisLayers,
  includePivots: boolean
): { minP: number; maxP: number; span: number } {
  const candle = collectCandleBounds(bars);
  if (!awaisData) return candle;

  let minP = candle.minP;
  let maxP = candle.maxP;
  const n = bars.length;
  const push = (v: number | null | undefined) => {
    if (v != null && Number.isFinite(v)) {
      minP = Math.min(minP, v);
      maxP = Math.max(maxP, v);
    }
  };

  if (includePivots && hasAnyPivot(awaisLayers)) {
    awaisData.pivots.forEach((p) => {
      if (awaisLayers.pivot[p.label as PivotLabel]) push(p.value);
    });
    (awaisData.pivotsByPeriod ?? []).forEach((period) => {
      period.levels.forEach((p) => {
        if (awaisLayers.pivot[p.label as PivotLabel]) push(p.value);
      });
    });
  }
  if (hasAnyBb(awaisLayers)) {
    for (let i = 0; i < n; i++) {
      if (awaisLayers.bb.upper) push(awaisData.bb.upper[i]);
      if (awaisLayers.bb.middle) push(awaisData.bb.middle[i]);
      if (awaisLayers.bb.lower) push(awaisData.bb.lower[i]);
    }
  }
  awaisData.maLines.forEach((m) => {
    if (!isMaSeriesVisible(awaisLayers, m.slot)) return;
    for (let i = 0; i < n; i++) push(m.values[i]);
  });
  if (hasAnySupertrend(awaisLayers)) {
    for (let i = 0; i < n; i++) {
      if (awaisLayers.supertrend.up) push(awaisData.supertrend.up[i]);
      if (awaisLayers.supertrend.down) push(awaisData.supertrend.down[i]);
    }
  }

  const span = maxP - minP || maxP * 0.02 || 1;
  return { minP, maxP, span };
}

/** How far the user can pan up/down (in units of visible half-span) to reach pivots etc. */
function computePricePanLimits(
  bars: OhlcBar[],
  awaisData: AwaisOverlayData | null,
  awaisLayers: AwaisLayers,
  zoomIdx: number,
  fitAll: boolean,
  scaleMul = 1
): { min: number; max: number } {
  const scale = Math.max(0.06, scaleMul);
  const candle = collectCandleBounds(bars);
  const center0 = (candle.minP + candle.maxP) / 2;
  const half = ((candle.span / 2) * 1.08 * priceSpanMultiplier(zoomIdx)) / scale;
  if (half <= 0) return { min: -2, max: 2 };

  if (fitAll) {
    const full = collectPriceBounds(bars, awaisData, awaisLayers, true);
    const fullHalf = ((full.span / 2) * 1.1 * priceSpanMultiplier(zoomIdx)) / scale;
    const fullCenter = (full.minP + full.maxP) / 2;
    return widenPricePanLimits({
      min: (full.minP - fullHalf * 0.04 + fullHalf - fullCenter) / fullHalf,
      max: (full.maxP + fullHalf * 0.04 - fullHalf - fullCenter) / fullHalf,
    });
  }

  const extent = collectPriceBounds(bars, awaisData, awaisLayers, true);
  const margin = half * 0.05;
  const panMax = (extent.maxP + margin - half - center0) / half;
  const panMin = (extent.minP - margin + half - center0) / half;

  return widenPricePanLimits({ min: panMin, max: panMax });
}

function formatPriceZoomLabel(zoomIdx: number, fitAll: boolean, scaleMul = 1): string {
  const scale = Math.max(0.06, scaleMul);
  if (zoomIdx === 0 && Math.abs(scale - 1) < 0.02) return fitAll ? 'All' : 'Auto';
  return `${Math.round(priceSpanMultiplier(zoomIdx) * scale * 100)}%`;
}

function computePriceYRange(
  bars: OhlcBar[],
  awaisData: AwaisOverlayData | null,
  awaisLayers: AwaisLayers,
  opts: { zoomIdx: number; panOffset: number; fitAll: boolean; panLimits: { min: number; max: number }; scaleMul?: number }
): { yMin: number; yMax: number } {
  if (!bars.length) return { yMin: 0, yMax: 1 };

  const panOffset = clampPanOffset(opts.panOffset, opts.panLimits);
  const scale = Math.max(0.06, opts.scaleMul ?? 1);

  if (opts.fitAll) {
    const full = collectPriceBounds(bars, awaisData, awaisLayers, true);
    const half = ((full.span / 2) * 1.1 * priceSpanMultiplier(opts.zoomIdx)) / scale;
    const center0 = (full.minP + full.maxP) / 2;
    const center = center0 + panOffset * half;
    return { yMin: center - half, yMax: center + half };
  }

  const candle = collectCandleBounds(bars);
  const half = ((candle.span / 2) * 1.08 * priceSpanMultiplier(opts.zoomIdx)) / scale;
  const center0 = (candle.minP + candle.maxP) / 2;
  const center = center0 + panOffset * half;
  return { yMin: center - half, yMax: center + half };
}

const AxisZoomControls: React.FC<{
  axis: 'H' | 'Y';
  zoomIdx: number;
  minIdx: number;
  maxIdx: number;
  label: string;
  isDefault: boolean;
  onZoomIn: () => void;
  onZoomOut: () => void;
  onReset: () => void;
  onFitAll?: () => void;
  fitAllActive?: boolean;
  fitAllDisabled?: boolean;
}> = ({ axis, zoomIdx, minIdx, maxIdx, label, isDefault, onZoomIn, onZoomOut, onReset, onFitAll, fitAllActive, fitAllDisabled }) => {
  const atMin = zoomIdx <= minIdx;
  const atMax = zoomIdx >= maxIdx;
  return (
    <div
      className="flex items-center bg-slate-100 dark:bg-slate-800 rounded-xl p-1 gap-0.5"
      title={axis === 'H' ? 'Horizontal (time) zoom' : 'Vertical (price) zoom'}
    >
      <span className="px-1.5 text-[9px] font-black text-slate-400 uppercase tracking-wider">{axis}</span>
      <button
        type="button"
        onClick={onZoomOut}
        disabled={atMin}
        className="p-1.5 rounded-lg text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 hover:bg-white dark:hover:bg-slate-900 disabled:opacity-30 disabled:cursor-not-allowed transition-colors"
        title={axis === 'H' ? 'Zoom out (more bars)' : 'Zoom out (wider price range)'}
      >
        <ZoomOut size={14} />
      </button>
      <button
        type="button"
        onClick={onReset}
        disabled={isDefault}
        className="px-2 py-1.5 rounded-lg text-[10px] font-bold tabular-nums text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 hover:bg-white dark:hover:bg-slate-900 disabled:opacity-40 disabled:cursor-not-allowed transition-colors min-w-[44px]"
        title="Reset axis"
      >
        {label}
      </button>
      <button
        type="button"
        onClick={onZoomIn}
        disabled={atMax}
        className="p-1.5 rounded-lg text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 hover:bg-white dark:hover:bg-slate-900 disabled:opacity-30 disabled:cursor-not-allowed transition-colors"
        title={axis === 'H' ? 'Zoom in (fewer bars)' : 'Zoom in (tighter price range)'}
      >
        <ZoomIn size={14} />
      </button>
      {!isDefault && (
        <button
          type="button"
          onClick={onReset}
          className="p-1.5 rounded-lg text-slate-400 hover:text-emerald-600 dark:hover:text-emerald-400 hover:bg-white dark:hover:bg-slate-900 transition-colors"
          title="Reset axis"
        >
          <Maximize2 size={13} />
        </button>
      )}
      {onFitAll && (
        <button
          type="button"
          onClick={onFitAll}
          disabled={fitAllDisabled}
          className={`px-2 py-1.5 rounded-lg text-[9px] font-bold transition-colors disabled:opacity-30 disabled:cursor-not-allowed ${
            fitAllActive
              ? 'bg-white dark:bg-slate-900 text-orange-600 dark:text-orange-400 shadow-sm'
              : 'text-orange-500 hover:bg-white dark:hover:bg-slate-900'
          }`}
          title={
            axis === 'H'
              ? fitAllDisabled
                ? 'Too many bars to fit safely — zoom or pick a shorter range'
                : 'Shrink chart to show all bars in view'
              : 'Fit pivot targets into view'
          }
        >
          {axis === 'H' ? 'All' : 'Targets'}
        </button>
      )}
    </div>
  );
};

const RANGES: { k: string; days: number; period: string }[] = [
  { k: '1M', days: 30, period: '1mo' },
  { k: '3M', days: 90, period: '3mo' },
  { k: '6M', days: 180, period: '6mo' },
  { k: '1Y', days: 365, period: '1y' },
  { k: 'ALL', days: 0, period: 'max' },
];

/** Ranges for pyPSX intraday candles (API: 1d / 5d / 1w / 1mo / all from ~Oct 2025). */
const INTRADAY_RANGES: { k: string; days: number; period: '1d' | '5d' | '1w' | '1mo' | 'all' }[] = [
  { k: '1D', days: 1, period: '1d' },
  { k: '5D', days: 5, period: '5d' },
  { k: '1W', days: 7, period: '1w' },
  { k: '1M', days: 30, period: '1mo' },
  { k: 'ALL', days: 0, period: 'all' },
];

const CHART_INTERVALS: CandleInterval[] = ['1m', '5m', '15m', '1h', 'day', 'week', 'month'];

const isIntradayInterval = (iv: CandleInterval): iv is '1m' | '5m' | '15m' | '1h' =>
  iv === '1m' || iv === '5m' || iv === '15m' || iv === '1h';

function fmtInterval(iv: CandleInterval): string {
  if (iv === 'day') return 'Day';
  if (iv === 'week') return 'Week';
  if (iv === 'month') return 'Month';
  return iv;
}

const rs = (n: number) => n.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const fmtVol = (n: number) =>
  n >= 1e6 ? `${(n / 1e6).toFixed(2)}M` : n >= 1e3 ? `${(n / 1e3).toFixed(1)}K` : `${Math.round(n)}`;

/** Pick a human-friendly tick step (1, 2, 5, 10, 20, …) like TradingView. */
function nicePriceStep(rawStep: number): number {
  if (rawStep <= 0 || !Number.isFinite(rawStep)) return 1;
  const exp = Math.floor(Math.log10(rawStep));
  const mag = Math.pow(10, exp);
  const base = rawStep / mag;
  let nice = 10;
  if (base <= 1) nice = 1;
  else if (base <= 2) nice = 2;
  else if (base <= 2.5) nice = 2.5;
  else if (base <= 5) nice = 5;
  return nice * mag;
}

function formatPriceTick(price: number, step: number): string {
  if (step >= 10) return price.toFixed(0);
  if (step >= 1) return price.toFixed(1);
  if (step >= 0.1) return price.toFixed(2);
  return price.toFixed(3);
}

/** Build Y-axis ticks with spacing that scales with zoom and panel height. */
function computePriceAxisTicks(
  yMin: number,
  yMax: number,
  plotHeight: number,
  minGapPx = 42
): { ticks: number[]; step: number } {
  const span = yMax - yMin;
  if (span <= 0 || plotHeight <= 0) return { ticks: [yMin, yMax], step: span || 1 };

  const maxTicks = Math.max(3, Math.min(14, Math.floor(plotHeight / minGapPx)));
  const step = nicePriceStep(span / maxTicks);
  const start = Math.ceil(yMin / step) * step;
  const ticks: number[] = [];
  for (let p = start; p <= yMax + step * 0.0001; p += step) {
    ticks.push(Number(p.toFixed(8)));
    if (ticks.length > 20) break;
  }
  if (ticks.length < 2) return { ticks: [yMin, yMax], step: span };
  return { ticks, step };
}

/** Close-to-close % change vs the prior candle in the series. */
function candleChangeFromPrev(current: OhlcBar, prev: OhlcBar | null | undefined): number | null {
  if (!prev || prev.close <= 0) return null;
  return ((current.close - prev.close) / prev.close) * 100;
}

function barIndexAtX(
  x: number,
  plotOffset: number,
  slot: number,
  slotCount: number,
  barCount = slotCount
): number | null {
  if (slotCount <= 0 || slot <= 0 || x < plotOffset || x > plotOffset + slotCount * slot) return null;
  const i = Math.min(slotCount - 1, Math.max(0, Math.floor((x - plotOffset) / slot)));
  if (i >= barCount) return null;
  return i;
}

type PlotHoverState = { idx: number | null; x: number | null; y: number | null };

function plotCoordsFromOverlay(
  e: React.PointerEvent<SVGRectElement> | React.MouseEvent<SVGRectElement>,
  padLeft: number,
  padTop: number
) {
  return { x: padLeft + e.nativeEvent.offsetX, y: padTop + e.nativeEvent.offsetY };
}

function plotMouseHandlers(
  plotOffset: number,
  slot: number,
  slotCount: number,
  plotTop: number,
  plotBottom: number,
  setHover: React.Dispatch<React.SetStateAction<PlotHoverState>>,
  panning: boolean,
  trackY = false,
  disabled = false,
  barCount = slotCount
) {
  const plotRight = plotOffset + slotCount * slot;
  return {
    onMouseMove: (e: React.MouseEvent<SVGSVGElement>) => {
      if (panning || disabled) return;
      const x = e.nativeEvent.offsetX;
      const y = e.nativeEvent.offsetY;
      setHover((prev) => {
        const next: PlotHoverState = {
          ...prev,
          idx: barIndexAtX(x, plotOffset, slot, slotCount, barCount),
        };
        if (x >= plotOffset && x <= plotRight) next.x = x;
        if (trackY && y >= plotTop && y <= plotBottom) next.y = y;
        return next;
      });
    },
  };
}

const CrosshairVertical: React.FC<{ x: number; top: number; bottom: number }> = ({ x, top, bottom }) => {
  const theme = useChartTheme();
  return (
    <line
      x1={x}
      x2={x}
      y1={top}
      y2={bottom}
      stroke={theme.crosshair}
      strokeWidth={1}
      strokeDasharray="4 4"
      pointerEvents="none"
    />
  );
};


type ChartMode = 'candle' | 'line' | 'technical';

interface ChartLayers {
  volume: boolean;
  momentum: boolean;
}

const DEFAULT_LAYERS: ChartLayers = {
  volume: true,
  momentum: true,
};

const LayerToggle: React.FC<{
  label: string;
  color: string;
  active: boolean;
  onClick: () => void;
  disabled?: boolean;
}> = ({ label, color, active, onClick, disabled }) => (
  <button
    type="button"
    onClick={onClick}
    disabled={disabled}
    className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[10px] font-bold uppercase tracking-wide border transition-all ${
      disabled
        ? 'opacity-30 cursor-not-allowed border-transparent text-slate-400'
        : active
          ? 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-100 shadow-sm'
          : 'border-transparent text-slate-400 line-through opacity-60 hover:opacity-100'
    }`}
  >
    <span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: active && !disabled ? color : '#94a3b8' }} />
    {label}
  </button>
);

const LayerToggleBar: React.FC<{
  layers: ChartLayers;
  onToggle: (key: keyof ChartLayers) => void;
  hasVolume: boolean;
  momentumLabel: string;
}> = ({ layers, onToggle, hasVolume, momentumLabel }) => (
  <div
    className="chart-layer-toggles flex flex-wrap items-center gap-1.5 mb-1 px-1 relative z-20"
    onPointerDown={(e) => e.stopPropagation()}
  >
    <span className="text-[10px] font-bold uppercase tracking-widest text-slate-400 mr-1">Panels</span>
    <LayerToggle label="Volume" color="#6366f1" active={layers.volume} onClick={() => onToggle('volume')} disabled={!hasVolume} />
    <LayerToggle label={momentumLabel} color="#9333ea" active={layers.momentum} onClick={() => onToggle('momentum')} />
  </div>
);

type AnalysisPointWithVol = ChartAnalysisPoint & { volume?: number; label?: string; volUp?: boolean };

const MacdRechartsPanel: React.FC<{
  data: AnalysisPointWithVol[];
  showXAxis?: boolean;
  xTickLabels?: string[];
}> = ({ data, showXAxis = true, xTickLabels }) => (
  <div className="h-[110px] sm:h-[120px]">
    <div className="text-[10px] font-bold uppercase tracking-widest text-slate-400 mb-1 px-1">MACD (12, 26, 9)</div>
    <ResponsiveContainer width="100%" height="100%">
      <ComposedChart data={data} margin={{ top: 4, right: 8, left: 0, bottom: 0 }}>
        <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" strokeOpacity={0.35} vertical={false} />
        <XAxis
          dataKey="label"
          ticks={xTickLabels}
          hide={!showXAxis}
          tick={{ fontSize: 10, fill: '#94a3b8', fontWeight: 600 }}
          axisLine={false}
          tickLine={false}
          minTickGap={88}
        />
        <YAxis domain={['auto', 'auto']} tick={{ fontSize: 10, fill: '#94a3b8', fontWeight: 600 }} axisLine={false} tickLine={false} width={44} />
        <ReferenceLine y={0} stroke="#0f172a" strokeWidth={0.5} strokeOpacity={0.6} />
        <Tooltip
          contentStyle={{ borderRadius: 12, border: '1px solid #e2e8f0', fontSize: 11 }}
          formatter={(v: any, name: string) => [Number(v).toFixed(3), name]}
          labelFormatter={(l) => l}
        />
        <Bar dataKey="macdHist" name="Histogram" isAnimationActive={false} radius={[1, 1, 0, 0]}>
          {data.map((entry, index) => (
            <Cell
              key={`macd-h-${index}`}
              fill={(entry.macdHist ?? 0) >= 0 ? '#64748b' : '#64748b'}
              fillOpacity={0.4}
            />
          ))}
        </Bar>
        <Line type="monotone" dataKey="macd" name="MACD" stroke="#2563eb" strokeWidth={1} dot={false} isAnimationActive={false} />
        <Line type="monotone" dataKey="macdSignal" name="Signal" stroke="#f97316" strokeWidth={1} dot={false} isAnimationActive={false} />
      </ComposedChart>
    </ResponsiveContainer>
  </div>
);

const BollingerRsiChart: React.FC<{
  points: AnalysisPointWithVol[];
  symbol: string;
  layers: ChartLayers;
  momentumConfig: MomentumConfig;
  hasVolume: boolean;
  hasMacd: boolean;
}> = ({ points, symbol, layers, momentumConfig, hasVolume, hasMacd }) => {
  const data = useMemo(
    () =>
      points.map((p, i, arr) => ({
        ...p,
        label: fmtChartAxisDate(p.time, 'day'),
        volume: p.volume ?? 0,
        volUp: i === 0 ? p.close >= (arr[i]?.close ?? p.close) : p.close >= arr[i - 1].close,
      })),
    [points]
  );

  const xTickLabels = useMemo(() => {
    const times = points.map((p) => p.time);
    const slot = 640 / Math.max(times.length, 1);
    return rechartsSparseTickLabels(times, 'day', slot);
  }, [points]);

  const tip = ({ active, payload, label }: any) => {
    if (!active || !payload?.length) return null;
    const row = payload[0]?.payload as AnalysisPointWithVol;
    if (!row) return null;
    return (
      <div className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white/95 dark:bg-slate-900/95 px-3 py-2 text-[11px] shadow-sm tabular-nums">
        <div className="font-bold text-slate-700 dark:text-slate-200 mb-1">{label}</div>
        <div>Close <span className="font-bold">{rs(row.close)}</span></div>
        <div className="text-rose-500">Upper {rs(row.upper)}</div>
        <div className="text-blue-500">SMA {rs(row.middle)}</div>
        <div className="text-emerald-600">Lower {rs(row.lower)}</div>
        {layers.momentum && momentumConfig.enabled.RSI && (
          <div className="text-purple-600 font-bold mt-1">RSI {row.rsi.toFixed(1)}</div>
        )}
        {layers.momentum && momentumConfig.enabled.MACD && hasMacd && Number.isFinite(row.macd) && (
          <>
            <div className="text-blue-600">MACD {(row.macd ?? 0).toFixed(3)}</div>
            <div className="text-orange-500">Signal {(row.macdSignal ?? 0).toFixed(3)}</div>
            <div className="text-slate-500">Hist {(row.macdHist ?? 0).toFixed(3)}</div>
          </>
        )}
        {layers.volume && hasVolume && (row.volume ?? 0) > 0 && (
          <div className="text-indigo-500 mt-1">Vol {fmtVol(row.volume ?? 0)}</div>
        )}
      </div>
    );
  };

  const showAnyBand = true;

  return (
    <div className="space-y-2">
      <div className="h-[260px] sm:h-[280px]">
        <ResponsiveContainer width="100%" height="100%">
          <ComposedChart data={data} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
            <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" strokeOpacity={0.35} vertical={false} />
            <XAxis dataKey="label" ticks={xTickLabels} tick={{ fontSize: 10, fill: '#94a3b8', fontWeight: 600 }} axisLine={false} tickLine={false} minTickGap={88} />
            <YAxis domain={['auto', 'auto']} tick={{ fontSize: 10, fill: '#94a3b8', fontWeight: 600 }} axisLine={false} tickLine={false} width={44} />
            <Tooltip content={tip} />
            <Line type="monotone" dataKey="close" name="Close" stroke="#0f172a" strokeWidth={1.5} dot={false} isAnimationActive={false} />
            <Line type="monotone" dataKey="upper" name="Upper Band" stroke="#ef4444" strokeWidth={1} strokeDasharray="4 3" dot={false} isAnimationActive={false} />
            <Line type="monotone" dataKey="middle" name="Middle (SMA)" stroke="#3b82f6" strokeWidth={1} strokeDasharray="4 3" dot={false} isAnimationActive={false} />
            <Line type="monotone" dataKey="lower" name="Lower Band" stroke="#10b981" strokeWidth={1} strokeDasharray="4 3" dot={false} isAnimationActive={false} />
          </ComposedChart>
        </ResponsiveContainer>
      </div>
      {layers.momentum && momentumConfig.enabled.RSI && (
      <div className="h-[140px] sm:h-[150px]">
        <div className="text-[10px] font-bold uppercase tracking-widest text-slate-400 mb-1 px-1">RSI ({momentumConfig.rsi.length})</div>
        <ResponsiveContainer width="100%" height="100%">
          <ComposedChart data={data} margin={{ top: 4, right: 8, left: 0, bottom: 0 }}>
            <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" strokeOpacity={0.35} vertical={false} />
            <XAxis dataKey="label" ticks={xTickLabels} tick={{ fontSize: 10, fill: '#94a3b8', fontWeight: 600 }} axisLine={false} tickLine={false} minTickGap={88} />
            <YAxis domain={[0, 100]} ticks={[momentumConfig.rsi.oversold, 50, momentumConfig.rsi.overbought]} tick={{ fontSize: 10, fill: '#94a3b8', fontWeight: 600 }} axisLine={false} tickLine={false} width={44} />
            <ReferenceLine y={momentumConfig.rsi.overbought} stroke="#ef4444" strokeDasharray="4 3" strokeWidth={1} />
            <ReferenceLine y={momentumConfig.rsi.oversold} stroke="#10b981" strokeDasharray="4 3" strokeWidth={1} />
            <Tooltip
              contentStyle={{ borderRadius: 12, border: '1px solid #e2e8f0', fontSize: 11 }}
              formatter={(v: any) => [Number(v).toFixed(1), 'RSI']}
              labelFormatter={(l) => l}
            />
            <Line type="monotone" dataKey="rsi" stroke={momentumConfig.rsi.color} strokeWidth={1.5} dot={false} isAnimationActive={false} />
          </ComposedChart>
        </ResponsiveContainer>
      </div>
      )}
      {layers.momentum && momentumConfig.enabled.MACD && hasMacd && (
        <MacdRechartsPanel data={data} showXAxis xTickLabels={xTickLabels} />
      )}
      {layers.volume && hasVolume && (
      <div className="h-[100px] sm:h-[110px]">
        <div className="text-[10px] font-bold uppercase tracking-widest text-slate-400 mb-1 px-1">Volume</div>
        <ResponsiveContainer width="100%" height="100%">
          <ComposedChart data={data} margin={{ top: 2, right: 8, left: 0, bottom: 0 }}>
            <XAxis dataKey="label" ticks={xTickLabels} tick={{ fontSize: 10, fill: '#94a3b8', fontWeight: 600 }} axisLine={false} tickLine={false} minTickGap={88} />
            <YAxis hide domain={[0, 'auto']} />
            <Tooltip
              contentStyle={{ borderRadius: 12, border: '1px solid #e2e8f0', fontSize: 11 }}
              formatter={(v: any) => [fmtVol(Number(v)), 'Volume']}
              labelFormatter={(l) => l}
            />
            <Bar dataKey="volume" isAnimationActive={false} radius={[1, 1, 0, 0]}>
              {data.map((entry, index) => (
                <Cell key={`vol-${index}`} fill={entry.volUp ? '#10b981' : '#f43f5e'} fillOpacity={0.85} />
              ))}
            </Bar>
          </ComposedChart>
        </ResponsiveContainer>
      </div>
      )}
      {!showAnyBand && !layers.momentum && !(layers.volume && hasVolume) && (
        <p className="text-[10px] text-slate-400 px-1">Enable overlays above to show indicators.</p>
      )}
      <p className="text-[10px] text-slate-400 px-1">{symbol} — indicators from OHLC</p>
    </div>
  );
};

const LineVolumePanel: React.FC<{ bars: OhlcBar[]; candleInterval?: CandleInterval; showVolumeSpike?: boolean }> = ({
  bars,
  candleInterval = 'day',
  showVolumeSpike = false,
}) => {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(640);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const update = () => setWidth(el.clientWidth || 640);
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const slot = Math.max(4, (width - 64) / Math.max(bars.length, 1));
  return (
    <div ref={ref} className="w-full">
      <VolumeMiniChart bars={bars} slot={slot} padL={52} width={width} height={VOLUME_PANEL_HEIGHT} candleInterval={candleInterval} showVolumeSpike={showVolumeSpike} />
    </div>
  );
};

const LineMomentumPanel: React.FC<{
  bars: OhlcBar[];
  config: MomentumConfig;
  momentumSeries: ReturnType<typeof computeMomentumSeries>;
  showVolume: boolean;
  candleInterval?: CandleInterval;
}> = ({ bars, config, momentumSeries, showVolume, candleInterval = 'day' }) => {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(640);
  const active = useMemo(() => activeMomentumTypes(config), [config]);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const update = () => setWidth(el.clientWidth || 640);
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const slot = Math.max(4, (width - 64) / Math.max(bars.length, 1));
  if (!active.length) return null;
  return (
    <div ref={ref} className="w-full space-y-1">
      {active.map((type, idx) => (
        <MomentumMiniChart
          key={type}
          type={type}
          bars={bars}
          config={config}
          series={momentumSeries}
          slot={slot}
          padL={52}
          width={width}
          showXLabels
          candleInterval={candleInterval}
        />
      ))}
    </div>
  );
};

function weekBucketKey(time: number): string {
  const d = new Date(time);
  const monday = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  return `W${monday}`;
}

/** Aggregate daily OHLCV bars into weekly candles (Monday–Sunday). */
function aggregateWeekly(bars: OhlcBar[]): OhlcBar[] {
  if (bars.length < 2) return bars;
  const out: OhlcBar[] = [];
  let bucket: OhlcBar | null = null;
  let weekKey = '';
  for (const b of bars) {
    const wk = weekBucketKey(b.time);
    if (!bucket || wk !== weekKey) {
      if (bucket) out.push(bucket);
      weekKey = wk;
      bucket = { ...b };
    } else {
      bucket.high = Math.max(bucket.high, b.high);
      bucket.low = Math.min(bucket.low, b.low);
      bucket.close = b.close;
      bucket.volume += b.volume;
      bucket.time = b.time;
    }
  }
  if (bucket) out.push(bucket);
  return out;
}

/** Aggregate daily OHLCV bars into monthly candles. */
function aggregateMonthly(bars: OhlcBar[]): OhlcBar[] {
  if (bars.length < 2) return bars;
  const out: OhlcBar[] = [];
  let bucket: OhlcBar | null = null;
  let monthKey = '';
  for (const b of bars) {
    const d = new Date(b.time);
    const mk = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
    if (!bucket || mk !== monthKey) {
      if (bucket) out.push(bucket);
      monthKey = mk;
      bucket = { ...b };
    } else {
      bucket.high = Math.max(bucket.high, b.high);
      bucket.low = Math.min(bucket.low, b.low);
      bucket.close = b.close;
      bucket.volume += b.volume;
      bucket.time = b.time;
    }
  }
  if (bucket) out.push(bucket);
  return out;
}

/** Wider bars when the series is sparse (e.g. weekly/monthly views). */
function chartBarMetrics(slot: number, barCount: number, interval: CandleInterval) {
  const sparse = barCount <= 36 || interval === 'month' || interval === 'week';
  if (sparse) {
    const cap = interval === 'month' ? 52 : interval === 'week' ? 34 : 22;
    const w = Math.max(6, Math.min(slot * 0.74, cap));
    return { bodyW: w, barW: w };
  }
  return {
    bodyW: Math.max(2, Math.min(10, slot * 0.62)),
    barW: Math.max(2, Math.min(8, slot * 0.55)),
  };
}

/** Match analysis points to OHLC bars by exact time or calendar day. */
function alignAnalysisToBars(bars: OhlcBar[], points: ChartAnalysisPoint[]): (ChartAnalysisPoint | null)[] {
  const byTime = new Map<number, ChartAnalysisPoint>();
  const byDay = new Map<string, ChartAnalysisPoint>();
  for (const p of points) {
    byTime.set(p.time, p);
    byDay.set(new Date(p.time).toISOString().slice(0, 10), p);
  }
  return bars.map((b) => byTime.get(b.time) ?? byDay.get(new Date(b.time).toISOString().slice(0, 10)) ?? null);
}

function polylinePath(values: (number | null | undefined)[], xAt: (i: number) => number, yAt: (v: number) => number): string {
  let d = '';
  values.forEach((v, i) => {
    if (v == null || !Number.isFinite(v)) return;
    d += `${d ? ' L' : 'M'} ${xAt(i)} ${yAt(v)}`;
  });
  return d;
}

const RsiMiniChart: React.FC<{
  aligned: (ChartAnalysisPoint | null)[];
  slot: number;
  padL: number;
  width: number;
  height?: number;
  showXLabels?: boolean;
}> = ({ aligned, slot, padL, width, height = 110, showXLabels = false }) => {
  const pad = { t: 8, r: 12, b: 20, l: 52 };
  const innerH = height - pad.t - pad.b;
  const yRsi = (v: number) => pad.t + ((100 - v) / 100) * innerH;
  const xAt = (i: number) => padL + i * slot + slot / 2;

  const rsiPath = polylinePath(
    aligned.map((p) => p?.rsi),
    xAt,
    yRsi
  );

  return (
    <div>
      <div className="text-[10px] font-bold uppercase tracking-widest text-slate-400 mb-1 px-1">RSI (14)</div>
      <svg width={width} height={height} className="overflow-visible">
        {[30, 50, 70].map((lvl) => {
          const y = yRsi(lvl);
          const color = lvl === 70 ? '#ef4444' : lvl === 30 ? '#10b981' : '#e2e8f0';
          return (
            <g key={lvl}>
              <line x1={padL} x2={width - pad.r} y1={y} y2={y} stroke={color} strokeOpacity={lvl === 50 ? 0.35 : 0.8} strokeDasharray={lvl === 50 ? '2 4' : '4 3'} strokeWidth={1} />
              <text x={padL - 6} y={y + 3} textAnchor="end" fontSize={10} fill="#94a3b8" fontWeight={600}>{lvl}</text>
            </g>
          );
        })}
        {rsiPath && (
          <path d={rsiPath} fill="none" stroke="#9333ea" strokeWidth={1.5} strokeLinejoin="round" strokeLinecap="round" />
        )}
        {showXLabels && aligned.length > 0 && pickChartXTickIndices(aligned.length, slot).map((i) => {
          const pt = aligned[i];
          if (!pt) return null;
          const x = xAt(i);
          return (
            <text key={`rsi-x-${i}`} x={x} y={height - 4} textAnchor="middle" fontSize={10} fill="#94a3b8" fontWeight={600}>
              {fmtChartAxisDate(pt.time, 'day')}
            </text>
          );
        })}
      </svg>
    </div>
  );
};

const MacdMiniChart: React.FC<{
  aligned: (ChartAnalysisPoint | null)[];
  slot: number;
  padL: number;
  width: number;
  height?: number;
  showXLabels?: boolean;
}> = ({ aligned, slot, padL, width, height = 120, showXLabels = false }) => {
  const pad = { t: 8, r: 12, b: 20, l: 52 };
  const innerH = height - pad.t - pad.b;
  const xAt = (i: number) => padL + i * slot + slot / 2;
  const barW = Math.max(2, Math.min(8, slot * 0.55));

  const nums: number[] = [0];
  aligned.forEach((p) => {
    if (!p) return;
    if (Number.isFinite(p.macd)) nums.push(p.macd!);
    if (Number.isFinite(p.macdSignal)) nums.push(p.macdSignal!);
    if (Number.isFinite(p.macdHist)) nums.push(p.macdHist!);
  });
  const minV = Math.min(...nums);
  const maxV = Math.max(...nums);
  const span = maxV - minV || 1;
  const yMin = minV - span * 0.08;
  const yMax = maxV + span * 0.08;
  const yScale = (v: number) => pad.t + ((yMax - v) / (yMax - yMin)) * innerH;
  const zeroY = yScale(0);

  const macdPath = polylinePath(aligned.map((p) => p?.macd), xAt, yScale);
  const signalPath = polylinePath(aligned.map((p) => p?.macdSignal), xAt, yScale);

  return (
    <div>
      <div className="text-[10px] font-bold uppercase tracking-widest text-slate-400 mb-1 px-1">MACD (12, 26, 9)</div>
      <svg width={width} height={height} className="overflow-visible">
        <line x1={padL} x2={width - pad.r} y1={zeroY} y2={zeroY} stroke="#0f172a" strokeOpacity={0.5} strokeWidth={0.5} />
        {aligned.map((p, i) => {
          if (!p || !Number.isFinite(p.macdHist)) return null;
          const x = xAt(i);
          const y = yScale(p.macdHist!);
          const top = Math.min(y, zeroY);
          const h = Math.max(1, Math.abs(y - zeroY));
          return (
            <rect
              key={`macd-h-${i}`}
              x={x - barW / 2}
              y={top}
              width={barW}
              height={h}
              fill="#64748b"
              fillOpacity={0.4}
              rx={0.5}
            />
          );
        })}
        {macdPath && (
          <path d={macdPath} fill="none" stroke="#2563eb" strokeWidth={1.25} strokeLinejoin="round" strokeLinecap="round" />
        )}
        {signalPath && (
          <path d={signalPath} fill="none" stroke="#f97316" strokeWidth={1.25} strokeLinejoin="round" strokeLinecap="round" />
        )}
        {showXLabels && aligned.length > 0 && pickChartXTickIndices(aligned.length, slot).map((i) => {
          const pt = aligned[i];
          if (!pt) return null;
          return (
            <text key={`macd-x-${i}`} x={xAt(i)} y={height - 4} textAnchor="middle" fontSize={10} fill="#94a3b8" fontWeight={600}>
              {fmtChartAxisDate(pt.time, 'day')}
            </text>
          );
        })}
      </svg>
    </div>
  );
};

function volumeScaleMax(volumes: number[]): number {
  let max = 0;
  for (const v of volumes) if (v > max) max = v;
  // Small headroom so the tallest bar does not touch the panel edge.
  return max > 0 ? max * 1.06 : 1;
}

const VolumeMiniChart: React.FC<{
  bars: OhlcBar[];
  slot: number;
  padL: number;
  width: number;
  height?: number;
  candleInterval?: CandleInterval;
  barW?: number;
  hoverX?: number | null;
  hoverIdx?: number | null;
  showVolumeSpike?: boolean;
  plotMouseHandlers?: { onMouseMove: (e: React.MouseEvent<SVGSVGElement>) => void; onMouseLeave?: () => void };
}> = ({
  bars,
  slot,
  padL,
  width,
  height = VOLUME_PANEL_HEIGHT,
  candleInterval = 'day',
  barW: barWProp,
  hoverX = null,
  hoverIdx = null,
  showVolumeSpike = false,
  plotMouseHandlers,
}) => {
  const theme = useChartTheme();
  const pad = { t: 8, r: 56, b: 24, l: 52 };
  const innerH = height - pad.t - pad.b;
  const maxV = volumeScaleMax(bars.map((b) => b.volume));
  const peakV = bars.reduce((m, b) => Math.max(m, b.volume), 0);
  const yVol = (v: number) => pad.t + innerH - (v / maxV) * innerH;
  const xAt = (i: number) => padL + i * slot + slot / 2;
  const barW = barWProp ?? chartBarMetrics(slot, bars.length, candleInterval).barW;
  const xTickIndices = useMemo(() => pickChartXTickIndices(bars.length, slot), [bars.length, slot]);
  const hoverBar = hoverIdx != null ? bars[hoverIdx] : null;
  const spikeFlags = useMemo(
    () => (showVolumeSpike ? volumeSpikeFlags(bars.map((b) => b.volume)) : []),
    [bars, showVolumeSpike]
  );

  return (
    <div className="relative">
      <PaneLegend items={[{ label: 'Volume', color: theme.mutedText, value: hoverBar ? fmtVol(hoverBar.volume) : fmtVol(peakV) }]} />
      <svg width={width} height={height} className="overflow-visible" {...plotMouseHandlers}>
        {xTickIndices.map((i) => (
          <line
            key={`vol-grid-${i}`}
            x1={xAt(i)}
            x2={xAt(i)}
            y1={pad.t}
            y2={pad.t + innerH}
            stroke={theme.grid}
          />
        ))}
        <line x1={padL} x2={width - pad.r} y1={pad.t + innerH} y2={pad.t + innerH} stroke={theme.border} />
        <line x1={width - pad.r} x2={width - pad.r} y1={pad.t} y2={pad.t + innerH} stroke={theme.border} />
        <text x={width - 8} y={pad.t + 4} textAnchor="end" fontSize={10} fill={theme.mutedText} fontWeight={600}>{fmtVol(peakV)}</text>
        {bars.map((b, i) => {
          const x = xAt(i);
          const top = yVol(b.volume);
          const h = pad.t + innerH - top;
          const up = b.close >= b.open;
          const isSpike = spikeFlags[i] === true;
          return (
            <rect
              key={`vol-${b.time}`}
              x={x - barW / 2}
              y={top}
              width={barW}
              height={Math.max(1, h)}
              fill={isSpike ? '#f59e0b' : up ? theme.volUp : theme.volDown}
              fillOpacity={isSpike ? 0.95 : 1}
            />
          );
        })}
        {hoverX != null && <CrosshairVertical x={hoverX} top={pad.t} bottom={pad.t + innerH} />}
        {hoverBar && hoverBar.volume > 0 && (
          <>
            <rect x={width - pad.r + 1} y={yVol(hoverBar.volume) - 9} width={pad.r - 2} height={18} fill={theme.badgeBg} />
            <text x={width - 8} y={yVol(hoverBar.volume) + 4} textAnchor="end" fontSize={10} fill={theme.badgeText} fontWeight={600}>
              {fmtVol(hoverBar.volume)}
            </text>
          </>
        )}
        {xTickIndices.map((i) => {
          const b = bars[i];
          if (!b) return null;
          return (
            <text key={`vol-x-${i}`} x={xAt(i)} y={height - 6} textAnchor="middle" fontSize={11} fill={theme.mutedText}>
              {fmtChartAxisDate(b.time, candleInterval)}
            </text>
          );
        })}
      </svg>
    </div>
  );
};

const AtrMiniChart: React.FC<{
  bars: OhlcBar[];
  values: number[];
  slot: number;
  padL: number;
  width: number;
  height?: number;
  candleInterval?: CandleInterval;
  hoverX?: number | null;
  hoverIdx?: number | null;
  plotMouseHandlers?: { onMouseMove: (e: React.MouseEvent<SVGSVGElement>) => void; onMouseLeave?: () => void };
}> = ({
  bars,
  values,
  slot,
  padL,
  width,
  height = 132,
  candleInterval = 'day',
  hoverX = null,
  hoverIdx = null,
  plotMouseHandlers,
}) => {
  const theme = useChartTheme();
  const pad = { t: 16, r: 56, b: 24, l: 52 };
  const innerH = height - pad.t - pad.b;
  const xAt = (i: number) => padL + i * slot + slot / 2;
  const xTickIndices = useMemo(() => pickChartXTickIndices(bars.length, slot), [bars.length, slot]);
  const nums = values.filter((v) => Number.isFinite(v) && v > 0);
  const maxV = nums.length ? Math.max(...nums) * 1.08 : 1;
  const yAtr = (v: number) => pad.t + innerH - (Math.max(0, v) / maxV) * innerH;
  const path = polylinePath(values.map((v) => (v > 0 ? v : null)), xAt, yAtr);
  const hovered = hoverIdx != null ? values[hoverIdx] : undefined;

  return (
    <div className="relative">
      <PaneLegend items={[{ label: 'ATR (14)', color: '#f59e0b', value: hovered && hovered > 0 ? hovered.toFixed(2) : undefined }]} />
      <svg width={width} height={height} className="overflow-visible" {...plotMouseHandlers}>
        {bars.length > 0 && xTickIndices.map((i) => (
          <line key={`atr-vg-${i}`} x1={xAt(i)} x2={xAt(i)} y1={pad.t} y2={pad.t + innerH} stroke={theme.grid} />
        ))}
        <line x1={width - pad.r} x2={width - pad.r} y1={pad.t} y2={pad.t + innerH} stroke={theme.border} />
        <line x1={padL} x2={width - pad.r} y1={pad.t + innerH} y2={pad.t + innerH} stroke={theme.border} />
        <text x={width - 8} y={pad.t + 4} textAnchor="end" fontSize={10} fill={theme.mutedText}>
          {maxV.toFixed(2)}
        </text>
        {path && <path d={path} fill="none" stroke="#f59e0b" strokeWidth={1.5} strokeLinejoin="round" strokeLinecap="round" />}
        {hoverX != null && <CrosshairVertical x={hoverX} top={pad.t} bottom={pad.t + innerH} />}
        {hovered != null && hovered > 0 && (
          <>
            <rect x={width - pad.r + 1} y={yAtr(hovered) - 9} width={pad.r - 2} height={18} fill={theme.badgeBg} />
            <text x={width - 8} y={yAtr(hovered) + 4} textAnchor="end" fontSize={10} fill={theme.badgeText} fontWeight={600}>
              {hovered.toFixed(2)}
            </text>
          </>
        )}
        {bars.length > 0 && xTickIndices.map((i) => (
          <text key={`atr-x-${i}`} x={xAt(i)} y={height - 6} textAnchor="middle" fontSize={11} fill={theme.mutedText}>
            {fmtChartAxisDate(bars[i].time, candleInterval)}
          </text>
        ))}
      </svg>
    </div>
  );
};

function sliceAwaisData(data: AwaisOverlayData, startIdx: number, count: number): AwaisOverlayData {
  const slice = <T,>(arr: T[]) => arr.slice(startIdx, startIdx + count);
  const end = startIdx + count;
  return {
    maLines: data.maLines.map((m) => ({ ...m, values: slice(m.values) })),
    bb: { upper: slice(data.bb.upper), middle: slice(data.bb.middle), lower: slice(data.bb.lower) },
    supertrend: { up: slice(data.supertrend.up), down: slice(data.supertrend.down) },
    supertrendMarkers: (data.supertrendMarkers ?? [])
      .filter((m) => m.index >= startIdx && m.index < end)
      .map((m) => ({ ...m, index: m.index - startIdx })),
    ichimoku: {
      conversion: slice(data.ichimoku.conversion),
      base: slice(data.ichimoku.base),
      spanA: slice(data.ichimoku.spanA),
      spanB: slice(data.ichimoku.spanB),
      laggingSpan: slice(data.ichimoku.laggingSpan ?? []),
      displacement: data.ichimoku.displacement,
    },
    pivots: data.pivots,
    pivotsByPeriod: data.pivotsByPeriod ?? [],
  };
}

/** Awais overlays inside Recharts line mode — uses live axis scales from Customized. */
function LineAwaisRechartsLayer(props: {
  xAxisMap?: Record<string, { scale?: (v: string | number) => number; bandwidth?: () => number }>;
  yAxisMap?: Record<string, { scale?: (v: number) => number }>;
  offset?: { left?: number; right?: number; top?: number; width?: number };
  awaisData: AwaisOverlayData;
  awaisLayers: AwaisLayers;
  points: { t: number; label: string }[];
}) {
  const xAxis = props.xAxisMap ? Object.values(props.xAxisMap)[0] : undefined;
  const yAxis = props.yAxisMap ? Object.values(props.yAxisMap)[0] : undefined;
  if (!xAxis?.scale || !yAxis?.scale || !props.points.length) return null;
  const band = typeof xAxis.bandwidth === 'function' ? xAxis.bandwidth() : 0;
  const xAt = (i: number) => {
    const label = props.points[i]?.label;
    if (label == null) return 0;
    return xAxis.scale!(label) + band / 2;
  };
  const yScale = (v: number) => yAxis.scale!(v);
  const left = props.offset?.left ?? 0;
  const width = (props.offset?.left ?? 0) + (props.offset?.width ?? 0) + (props.offset?.right ?? 0);
  const padRight = props.offset?.right ?? 8;
  return (
    <AwaisSvgOverlays
      data={props.awaisData}
      layers={props.awaisLayers}
      barCount={props.points.length}
      barTimes={props.points.map((p) => p.t)}
      xAt={xAt}
      yScale={yScale}
      plotOffset={left}
      width={width}
      padRight={padRight}
      hidePivotLabels={false}
    />
  );
}

function AutoTrendlinesSvg({
  segments,
  settings,
  lastI,
  xAt,
  yScale,
  plotRight,
}: {
  segments: { support: AutoTrendlineSegment | null; resistance: AutoTrendlineSegment | null };
  settings: AutoTrendlineSettings;
  lastI: number;
  xAt: (i: number) => number;
  yScale: (p: number) => number;
  plotRight: number;
}) {
  const draw = (seg: AutoTrendlineSegment | null, color: string) => {
    if (!seg) return null;
    const x0 = xAt(seg.i0);
    const y0 = yScale(seg.price0);
    let x1 = xAt(seg.i1);
    let y1 = yScale(seg.price1);
    if (settings.extendRight && lastI >= 0) {
      const pLast = extendTrendlineToIndex(seg, lastI);
      x1 = xAt(lastI);
      y1 = yScale(pLast);
      if (Math.abs(x1 - x0) > 1e-6) {
        const m = (y1 - y0) / (x1 - x0);
        y1 = y0 + m * (plotRight - x0);
        x1 = plotRight;
      }
    }
    return (
      <line
        key={seg.kind}
        x1={x0}
        y1={y0}
        x2={x1}
        y2={y1}
        stroke={color}
        strokeWidth={2}
        strokeLinecap="round"
      />
    );
  };

  return (
    <g pointerEvents="none">
      {settings.showResistance && draw(segments.resistance, settings.resistanceColor)}
      {settings.showSupport && draw(segments.support, settings.supportColor)}
    </g>
  );
}

function SwingStructureSvg({
  highs,
  lows,
  highLabels,
  lowLabels,
  viewStart,
  visibleCount,
  xAt,
  yScale,
  showMarkers,
  showLabels,
}: {
  highs: { i: number; price: number }[];
  lows: { i: number; price: number }[];
  highLabels: { i: number; price: number; label: StructureLabel }[];
  lowLabels: { i: number; price: number; label: StructureLabel }[];
  viewStart: number;
  visibleCount: number;
  xAt: (i: number) => number;
  yScale: (p: number) => number;
  showMarkers: boolean;
  showLabels: boolean;
}) {
  const visibleEnd = viewStart + visibleCount;
  const toVisible = (p: { i: number; price: number }) => {
    if (p.i < viewStart || p.i >= visibleEnd) return null;
    return { x: xAt(p.i - viewStart), y: yScale(p.price) };
  };
  const labelColor = (label: StructureLabel) => (label === 'HH' || label === 'HL' ? '#10b981' : '#f43f5e');

  return (
    <g pointerEvents="none">
      {showMarkers && highs.map((p) => {
        const pos = toVisible(p);
        if (!pos) return null;
        return <circle key={`swing-high-${p.i}`} cx={pos.x} cy={pos.y} r={3} fill="#f43f5e" stroke="#fff" strokeWidth={1} />;
      })}
      {showMarkers && lows.map((p) => {
        const pos = toVisible(p);
        if (!pos) return null;
        return <circle key={`swing-low-${p.i}`} cx={pos.x} cy={pos.y} r={3} fill="#10b981" stroke="#fff" strokeWidth={1} />;
      })}
      {showLabels && highLabels.map((p) => {
        const pos = toVisible(p);
        if (!pos) return null;
        return (
          <text
            key={`structure-high-${p.i}`}
            x={pos.x}
            y={pos.y - 8}
            textAnchor="middle"
            fontSize={10}
            fontWeight={800}
            fill={labelColor(p.label)}
          >
            {p.label}
          </text>
        );
      })}
      {showLabels && lowLabels.map((p) => {
        const pos = toVisible(p);
        if (!pos) return null;
        return (
          <text
            key={`structure-low-${p.i}`}
            x={pos.x}
            y={pos.y + 14}
            textAnchor="middle"
            fontSize={10}
            fontWeight={800}
            fill={labelColor(p.label)}
          >
            {p.label}
          </text>
        );
      })}
    </g>
  );
}

function BreakoutMarkersSvg({
  markers,
  bars,
  xAt,
  yScale,
}: {
  markers: ChartBreakoutMarker[];
  bars: OhlcBar[];
  xAt: (i: number) => number;
  yScale: (p: number) => number;
}) {
  return (
    <g>
      {markers.map((m) => {
        const bar = bars[m.i];
        if (!bar) return null;
        const x = xAt(m.i);
        const isBreakout = m.kind === 'breakout';
        const y = yScale(isBreakout ? bar.high : bar.low) + (isBreakout ? -10 : 10);
        const fill = isBreakout ? '#10b981' : '#f43f5e';
        const d = isBreakout
          ? `M ${x} ${y - 12} L ${x - 7} ${y} L ${x + 7} ${y} Z`
          : `M ${x} ${y + 12} L ${x - 7} ${y} L ${x + 7} ${y} Z`;
        const tip = isBreakout
          ? m.confirmed
            ? 'Breakout (volume confirmed)'
            : 'Breakout (weak volume)'
          : m.confirmed
            ? 'Breakdown (volume confirmed)'
            : 'Breakdown (weak volume)';
        return (
          <g key={`${m.kind}-${m.i}`} style={{ pointerEvents: 'auto', cursor: 'help' }}>
            <title>{tip}</title>
            <circle cx={x} cy={y} r={10} fill="transparent" />
            <path
              d={d}
              fill={fill}
              fillOpacity={m.confirmed ? 1 : 0.45}
              stroke="#0f172a"
              strokeOpacity={m.confirmed ? 0.85 : 0.45}
              strokeWidth={1.25}
            />
          </g>
        );
      })}
    </g>
  );
}

function ConsolidationZonesSvg({
  zones,
  xAt,
  yScale,
  slot,
}: {
  zones: ConsolidationZone[];
  xAt: (i: number) => number;
  yScale: (p: number) => number;
  slot: number;
}) {
  return (
    <g pointerEvents="none">
      {zones.map((z) => {
        const x = xAt(z.startIndex) - slot / 2;
        const yTop = yScale(z.high);
        const yBottom = yScale(z.low);
        const width = xAt(z.endIndex) - xAt(z.startIndex) + slot;
        return (
          <rect
            key={`consolidation-${z.startIndex}-${z.endIndex}`}
            x={x}
            y={Math.min(yTop, yBottom)}
            width={width}
            height={Math.max(1, Math.abs(yBottom - yTop))}
            fill="#38bdf8"
            fillOpacity={0.09}
            stroke="#0ea5e9"
            strokeOpacity={0.42}
            strokeDasharray="4 3"
            rx={4}
          />
        );
      })}
    </g>
  );
}

function VwapLineSvg({
  points,
  xAt,
  yScale,
}: {
  points: VwapPoint[];
  xAt: (i: number) => number;
  yScale: (p: number) => number;
}) {
  const path = polylinePath(points.map((p) => p.value), xAt, yScale);
  if (!path) return null;
  return (
    <g pointerEvents="none">
      <path d={path} fill="none" stroke="#f59e0b" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" />
    </g>
  );
}

function candlePatternLabel(type: CandlePatternMarker['type']): string {
  if (type === 'doji') return 'Doji';
  if (type === 'hammer') return 'Hammer';
  if (type === 'bullishEngulfing') return 'Bullish engulfing';
  return 'Bearish engulfing';
}

function CandlePatternsSvg({
  markers,
  xAt,
  yScale,
}: {
  markers: CandlePatternMarker[];
  xAt: (i: number) => number;
  yScale: (p: number) => number;
}) {
  const short = (type: CandlePatternMarker['type']) => {
    if (type === 'doji') return 'D';
    if (type === 'hammer') return 'H';
    if (type === 'bullishEngulfing') return 'E+';
    return 'E-';
  };

  return (
    <g>
      {markers.map((m) => {
        const bullish = m.direction === 'bullish';
        const bearish = m.direction === 'bearish';
        const color = bullish ? '#10b981' : bearish ? '#f43f5e' : '#64748b';
        const y = yScale(m.price) + (bullish ? 14 : -8);
        const x = xAt(m.index);
        return (
          <g key={`pattern-${m.type}-${m.index}`} style={{ pointerEvents: 'auto', cursor: 'help' }}>
            <title>{candlePatternLabel(m.type)}</title>
            <circle cx={x} cy={y - 3} r={9} fill={color} fillOpacity={0.12} stroke={color} strokeWidth={1} />
            <text x={x} y={y + 1} textAnchor="middle" fontSize={8} fontWeight={800} fill={color}>
              {short(m.type)}
            </text>
          </g>
        );
      })}
    </g>
  );
}

export const CandleChart: React.FC<{
  bars: OhlcBar[];
  allBars?: OhlcBar[];
  projection?: ChartProjection | null;
  viewStart?: number;
  /** Full horizontal window size (may exceed bars.length when panned past latest). */
  viewportSlots?: number;
  /** Fractional part of the left edge, in bars. Shifts candles without resizing them. */
  originFrac?: number;
  analysis?: ChartAnalysisPoint[];
  layers: ChartLayers;
  momentumConfig: MomentumConfig;
  momentumSeries: ReturnType<typeof computeMomentumSeries>;
  atrSeries: number[];
  awaisLayers: AwaisLayers;
  awaisData?: AwaisOverlayData | null;
  autoTrendlines?: AutoTrendlineSettings;
  chartExtras?: ChartExtras;
  candleInterval?: CandleInterval;
  height?: number;
  panning?: boolean;
  canPan?: boolean;
  priceZoomIdx?: number;
  pricePanOffset?: number;
  priceFitAll?: boolean;
  priceScaleMul?: number;
  onPriceScaleZoom?: (factor: number) => void;
  onPriceAxisReset?: () => void;
  /** factor > 1 zooms in (fewer bars). cursorRatio is 0 at the left of the plot and 1 at the right. */
  onTimeScaleZoom?: (factor: number, cursorRatio: number) => void;
  onTimeAxisReset?: () => void;
  pricePanLimits?: { min: number; max: number };
  plotRef?: React.RefObject<HTMLDivElement | null>;
  drawTool?: DrawTool;
  drawings?: ChartDrawing[];
  draftDrawing?: ChartDrawing | null;
  selectedDrawingId?: string | null;
  onDrawingsChange?: (next: ChartDrawing[]) => void;
  onDraftChange?: (next: ChartDrawing | null) => void;
  onSelectDrawing?: (id: string | null) => void;
  onAddAlert?: (price: number) => void;
}> = ({
  bars,
  allBars,
  projection = null,
  viewStart = 0,
  viewportSlots,
  originFrac = 0,
  analysis = [],
  layers,
  momentumConfig,
  momentumSeries,
  atrSeries,
  awaisLayers,
  awaisData = null,
  autoTrendlines,
  chartExtras = DEFAULT_CHART_EXTRAS,
  candleInterval = 'day',
  height = 320,
  panning = false,
  canPan = false,
  priceZoomIdx = 0,
  pricePanOffset = 0,
  priceFitAll = false,
  priceScaleMul = 1,
  onPriceScaleZoom,
  onPriceAxisReset,
  onTimeScaleZoom,
  onTimeAxisReset,
  pricePanLimits = { min: -2, max: 2 },
  plotRef,
  drawTool = 'pan',
  drawings = [],
  draftDrawing = null,
  selectedDrawingId = null,
  onDrawingsChange,
  onDraftChange,
  onSelectDrawing,
  onAddAlert,
}) => {
  const theme = useChartTheme();
  const wrapRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(640);
  const [plotHover, setPlotHover] = useState<PlotHoverState>({ idx: null, x: null, y: null });
  const plotClipId = useId().replace(/:/g, '');
  const labelClipId = useId().replace(/:/g, '');

  const trendlineSegments = useMemo(() => {
    if (!autoTrendlines?.enabled || bars.length < 5) {
      return { support: null, resistance: null };
    }
    return computeAutoTrendlines(bars, autoTrendlines);
  }, [bars, autoTrendlines]);

  const breakoutMarkers = useMemo(() => {
    const showBreaks = chartExtras.breakoutMarkers || chartExtras.volumeConfirmBreaks;
    const sourceBars = allBars ?? bars;
    if (!showBreaks || sourceBars.length < 5) return [];
    const settings = autoTrendlines ?? DEFAULT_AUTO_TRENDLINES;
    const spikeFlags = chartExtras.volumeConfirmBreaks
      ? volumeSpikeFlags(sourceBars.map((b) => b.volume))
      : undefined;
    const full = computeChartBreakouts(sourceBars, settings, {
      volumeConfirmBreaks: chartExtras.volumeConfirmBreaks,
      volumeSpikeFlags: spikeFlags,
    });
    return mapBreakoutsToViewport(full, viewStart, bars.length);
  }, [
    allBars,
    bars,
    viewStart,
    autoTrendlines,
    chartExtras.breakoutMarkers,
    chartExtras.volumeConfirmBreaks,
  ]);

  const swingPivots = useMemo(() => {
    if (!chartExtras.swingMarkers && !chartExtras.marketStructure) {
      return { highs: [], lows: [], highLabels: [], lowLabels: [] };
    }
    const sourceBars = allBars ?? bars;
    const { highs, lows } = findSwingPivots(sourceBars, autoTrendlines?.pivotLength ?? 5);
    return {
      highs,
      lows,
      highLabels: labelSwingStructure(highs, 'high'),
      lowLabels: labelSwingStructure(lows, 'low'),
    };
  }, [allBars, bars, autoTrendlines?.pivotLength, chartExtras.swingMarkers, chartExtras.marketStructure]);

  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setWidth(el.clientWidth || 640));
    ro.observe(el);
    setWidth(el.clientWidth || 640);
    return () => ro.disconnect();
  }, []);

  const pad = { t: 16, r: 56, b: 28, l: 52 };
  const w = Math.max(280, width);
  const h = height;
  const innerW = w - pad.l - pad.r;
  const innerH = h - pad.t - pad.b;

  const display = bars;
  const slotCount = Math.max(viewportSlots ?? display.length, 1);
  const showOverlay = analysis.length > 0;
  const aligned = useMemo(
    () => (showOverlay ? alignAnalysisToBars(display, analysis) : []),
    [display, analysis, showOverlay]
  );
  const activeMomentum = useMemo(() => activeMomentumTypes(momentumConfig), [momentumConfig]);
  const hasAwais = awaisData != null;
  const showMomentum = layers.momentum && display.length >= 3 && activeMomentum.length > 0;
  const showVolume = layers.volume && bars.some((b) => b.volume > 0);
  const rsiDivergenceMarkers = useMemo(
    () =>
      chartExtras.rsiDivergence && momentumConfig.enabled.RSI
        ? computeRsiDivergence(display, momentumSeries.map((p) => p.rsi), {
            pivotLength: autoTrendlines?.pivotLength ?? DEFAULT_AUTO_TRENDLINES.pivotLength,
          })
        : [],
    [display, momentumSeries, momentumConfig.enabled.RSI, autoTrendlines?.pivotLength, chartExtras.rsiDivergence]
  );
  const consolidationZones = useMemo(
    () => (chartExtras.consolidationZones ? findConsolidationZones(display) : []),
    [display, chartExtras.consolidationZones]
  );
  const vwapLine = useMemo(
    () =>
      chartExtras.vwap
        ? computeVwapLine(display, { resetBySession: isIntradayInterval(candleInterval) })
        : [],
    [display, candleInterval, chartExtras.vwap]
  );
  const candlePatternMarkers = useMemo(
    () => (chartExtras.candlePatterns ? detectCandlePatterns(display) : []),
    [display, chartExtras.candlePatterns]
  );

  const projectionAnchor = projection ? (allBars ?? bars).findIndex(b => b.time === projection.referenceTime) - (allBars ? viewStart : 0) : -1;
  const projectionVisible = !!projection && projectionAnchor >= 0 && projectionAnchor < slotCount + originFrac;
  const { yMin, yMax } = useMemo(
    () => {
      const bounds = computePriceYRange(bars, awaisData, awaisLayers, {
        zoomIdx: priceZoomIdx,
        panOffset: pricePanOffset,
        fitAll: priceFitAll,
        panLimits: pricePanLimits,
        scaleMul: priceScaleMul,
      });
      // Auto fits the optional range; manual price zoom/pan remains under user control.
      if (projectionVisible && projection && priceZoomIdx === 0 && pricePanOffset === 0 && priceScaleMul === 1) {
        const lo = Math.min(bounds.yMin, ...projection.points.map(p => p.lower));
        const hi = Math.max(bounds.yMax, ...projection.points.map(p => p.upper));
        return { yMin: lo - (hi - lo) * .04, yMax: hi + (hi - lo) * .04 };
      }
      return bounds;
    },
    [bars, awaisData, awaisLayers, priceZoomIdx, pricePanOffset, priceFitAll, pricePanLimits, priceScaleMul, projection, projectionVisible]
  );
  const yScale = (p: number) => pad.t + ((yMax - p) / (yMax - yMin)) * innerH;
  const priceAxis = useMemo(
    () => computePriceAxisTicks(yMin, yMax, innerH),
    [yMin, yMax, innerH]
  );
  const plotInnerW =
    candleInterval === 'month' && slotCount <= 24
      ? Math.min(innerW, slotCount * 44)
      : candleInterval === 'week' && slotCount <= 52
        ? Math.min(innerW, slotCount * 34)
        : innerW;
  const slot = plotInnerW / slotCount;
  const plotOffset = pad.l + (innerW - plotInnerW) / 2;
  const { bodyW, barW } = chartBarMetrics(slot, slotCount, candleInterval);
  const xTickIndices = useMemo(() => pickChartXTickIndices(display.length, slot), [display.length, slot]);

  const hi = plotHover.idx != null ? display[plotHover.idx] : null;

  // TradingView keeps the OHLC legend pinned top-left, falling back to the last bar when idle.
  const legendIdx = plotHover.idx ?? (display.length ? display.length - 1 : null);
  const legendBar = legendIdx != null ? display[legendIdx] : null;
  const legendPrev = legendIdx != null && legendIdx > 0 ? display[legendIdx - 1] : null;
  const legendChangePct = legendBar ? candleChangeFromPrev(legendBar, legendPrev) : null;
  const hiMomentum = plotHover.idx != null ? momentumSeries[plotHover.idx] : null;
  const momentumTip = momentumHoverText(momentumConfig, hiMomentum ?? undefined);
  const hoverPattern =
    plotHover.idx != null
      ? candlePatternMarkers.find((m) => m.index === plotHover.idx) ?? null
      : null;
  const xShift = originFrac * slot;
  const xOrigin = plotOffset - xShift;
  const xAt = (i: number) => xOrigin + i * slot + slot / 2;
  const crosshairX = plotHover.x;
  const crosshairY = plotHover.y;
  const cursorPrice =
    crosshairY != null && innerH > 0 ? yMax - ((crosshairY - pad.t) / innerH) * (yMax - yMin) : null;

  const barTimes = useMemo(() => display.map((b) => b.time), [display]);
  const drawCoords: DrawRenderCoords = useMemo(
    () => ({
      barTimes,
      plotOffset: xOrigin,
      slot,
      plotLeft: pad.l,
      plotRight: w - pad.r,
      plotTop: pad.t,
      plotBottom: pad.t + innerH,
      yMin,
      yMax,
      padTop: pad.t,
      innerH,
    }),
    [barTimes, xOrigin, slot, pad.l, pad.r, pad.t, innerH, w, yMin, yMax]
  );

  const drawingActive = drawTool !== 'pan' && drawTool !== 'crosshair' && drawTool !== 'select';
  const plotOverlayActive = drawTool !== 'pan';
  const trendPendingRef = useRef(false);
  const priceAxisDragRef = useRef<{ y: number } | null>(null);
  const timeAxisDragRef = useRef<{ x: number; ratio: number } | null>(null);

  const handlePriceAxisPointerDown = (e: React.PointerEvent<SVGRectElement>) => {
    if (drawTool !== 'pan' || !onPriceScaleZoom) return;
    e.stopPropagation();
    e.preventDefault();
    priceAxisDragRef.current = { y: e.clientY };
    (e.currentTarget as Element).setPointerCapture(e.pointerId);
  };

  const handlePriceAxisPointerMove = (e: React.PointerEvent<SVGRectElement>) => {
    const drag = priceAxisDragRef.current;
    if (!drag || !onPriceScaleZoom) return;
    const dy = e.clientY - drag.y;
    if (Math.abs(dy) < 0.5) return;
    drag.y = e.clientY;
    // Drag down tightens the price range.
    onPriceScaleZoom(Math.exp(dy * 0.006));
  };

  const handlePriceAxisPointerUp = (e: React.PointerEvent<SVGRectElement>) => {
    priceAxisDragRef.current = null;
    try { (e.currentTarget as Element).releasePointerCapture(e.pointerId); } catch { /* ignore */ }
  };

  const handleTimeAxisPointerDown = (e: React.PointerEvent<SVGRectElement>) => {
    if (drawTool !== 'pan' || !onTimeScaleZoom) return;
    e.stopPropagation();
    e.preventDefault();
    const svg = (e.currentTarget as SVGRectElement).ownerSVGElement;
    const rect = svg?.getBoundingClientRect();
    const plotW = Math.max(innerW, 1);
    const ratio = rect ? Math.max(0, Math.min(1, (e.clientX - rect.left - pad.l) / plotW)) : 0.5;
    timeAxisDragRef.current = { x: e.clientX, ratio };
    (e.currentTarget as Element).setPointerCapture(e.pointerId);
  };

  const handleTimeAxisPointerMove = (e: React.PointerEvent<SVGRectElement>) => {
    const drag = timeAxisDragRef.current;
    if (!drag || !onTimeScaleZoom) return;
    const dx = e.clientX - drag.x;
    if (Math.abs(dx) < 0.5) return;
    drag.x = e.clientX;
    // Drag right widens the candles.
    onTimeScaleZoom(Math.exp(dx * 0.004), drag.ratio);
  };

  const handleTimeAxisPointerUp = (e: React.PointerEvent<SVGRectElement>) => {
    timeAxisDragRef.current = null;
    try { (e.currentTarget as Element).releasePointerCapture(e.pointerId); } catch { /* ignore */ }
  };

  useEffect(() => {
    trendPendingRef.current = false;
  }, [drawTool]);

  const commitDrawing = useCallback(
    (d: ChartDrawing) => {
      onDrawingsChange?.([...drawings, d]);
      onDraftChange?.(null);
      onSelectDrawing?.(d.id);
      trendPendingRef.current = false;
    },
    [drawings, onDrawingsChange, onDraftChange, onSelectDrawing]
  );

  const updatePlotHover = useCallback(
    (x: number, y: number) => {
      const plotRight = plotOffset + slotCount * slot;
      setPlotHover({
        idx: barIndexAtX(x, xOrigin, slot, slotCount + 1, display.length),
        x: x >= plotOffset && x <= plotRight ? x : null,
        y: y >= pad.t && y <= pad.t + innerH ? y : null,
      });
    },
    [plotOffset, xOrigin, slot, slotCount, display.length, pad.t, innerH]
  );

  const handleDrawPointerDown = (e: React.PointerEvent<SVGRectElement>) => {
    e.stopPropagation();
    const { x, y } = plotCoordsFromOverlay(e, pad.l, pad.t);

    if (drawTool === 'crosshair') {
      updatePlotHover(x, y);
      return;
    }

    if (drawTool === 'select') {
      e.preventDefault();
      (e.currentTarget as Element).setPointerCapture(e.pointerId);
      const hit = hitTestDrawings(x, y, drawings, drawCoords, 10);
      onSelectDrawing?.(hit);
      return;
    }

    if (!drawingActive || !onDrawingsChange) return;
    e.preventDefault();
    (e.currentTarget as Element).setPointerCapture(e.pointerId);
    const pt = pointFromPixel(x, y, display, plotOffset, slot, yMin, yMax, pad.t, innerH);
    if (!pt) return;
    if (drawTool === 'hline') {
      commitDrawing({ id: newDrawingId(), type: 'hline', price: pt.price, color: DEFAULT_DRAW_COLOR });
      return;
    }
    if (drawTool === 'vline') {
      commitDrawing({ id: newDrawingId(), type: 'vline', time: pt.time, color: DEFAULT_DRAW_COLOR });
      return;
    }
    if (drawTool === 'trendline' || drawTool === 'fib') {
      if (!trendPendingRef.current || !draftDrawing || draftDrawing.type !== drawTool) {
        trendPendingRef.current = true;
        onDraftChange?.({
          id: newDrawingId(),
          type: drawTool,
          p1: pt,
          p2: pt,
          color: DEFAULT_DRAW_COLOR,
        });
      } else {
        commitDrawing({ ...draftDrawing, p2: pt });
      }
      return;
    }
    if (drawTool === 'rect') {
      onDraftChange?.({ id: newDrawingId(), type: 'rect', p1: pt, p2: pt, color: DEFAULT_DRAW_COLOR });
    }
  };

  const handleDrawPointerMove = (e: React.PointerEvent<SVGRectElement>) => {
    const { x, y } = plotCoordsFromOverlay(e, pad.l, pad.t);

    if (drawTool === 'crosshair') {
      updatePlotHover(x, y);
      return;
    }

    if (!drawingActive) return;
    const pt = pointFromPixel(x, y, display, plotOffset, slot, yMin, yMax, pad.t, innerH);
    if (!pt || !draftDrawing) return;
    if (draftDrawing.type === 'trendline' || draftDrawing.type === 'rect' || draftDrawing.type === 'fib') {
      onDraftChange?.({ ...draftDrawing, p2: pt });
    }
  };

  const handleDrawPointerUp = (e: React.PointerEvent<SVGRectElement>) => {
    try { (e.currentTarget as Element).releasePointerCapture(e.pointerId); } catch { /* ignore */ }
    if (drawTool === 'rect' && draftDrawing?.type === 'rect') {
      commitDrawing(draftDrawing);
    }
  };

  useEffect(() => {
    if (panning) setPlotHover({ idx: null, x: null, y: null });
  }, [panning]);

  const mainMouseHandlers = useMemo(
    () =>
      plotMouseHandlers(
        plotOffset,
        slot,
        slotCount,
        pad.t,
        pad.t + innerH,
        setPlotHover,
        panning,
        true,
        plotOverlayActive,
        display.length
      ),
    [plotOffset, slot, slotCount, pad.t, innerH, panning, plotOverlayActive, display.length]
  );
  const subMouseHandlers = useMemo(
    () =>
      plotMouseHandlers(
        plotOffset,
        slot,
        slotCount,
        pad.t,
        pad.t + innerH,
        setPlotHover,
        panning,
        false,
        plotOverlayActive,
        display.length
      ),
    [plotOffset, slot, slotCount, pad.t, innerH, panning, plotOverlayActive, display.length]
  );

  const wrapCursor =
    drawTool === 'crosshair'
      ? 'cursor-crosshair'
      : drawTool === 'pan'
        ? canPan || panning
          ? panning
            ? 'cursor-grabbing'
            : 'cursor-grab'
          : 'cursor-crosshair'
        : drawTool === 'select'
          ? 'cursor-pointer'
          : 'cursor-crosshair';

  return (
    <div
      ref={wrapRef}
      className={`relative w-full select-none ${wrapCursor}`}
      onMouseLeave={() => setPlotHover({ idx: null, x: null, y: null })}
    >
      {legendBar && (() => {
        const barUp = legendBar.close >= legendBar.open;
        const ohlcColor = barUp ? theme.up : theme.down;
        return (
          <div className="absolute top-0.5 left-2 z-10 pointer-events-none flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] leading-none tabular-nums max-w-[calc(100%-4rem)]">
            <span className="font-semibold text-slate-500 dark:text-slate-400">
              {fmtChartAxisDate(legendBar.time, candleInterval)}
            </span>
            <span className="flex items-center gap-1">
              <span className="text-slate-400">O</span>
              <span className="font-semibold" style={{ color: ohlcColor }}>{rs(legendBar.open)}</span>
            </span>
            <span className="flex items-center gap-1">
              <span className="text-slate-400">H</span>
              <span className="font-semibold" style={{ color: ohlcColor }}>{rs(legendBar.high)}</span>
            </span>
            <span className="flex items-center gap-1">
              <span className="text-slate-400">L</span>
              <span className="font-semibold" style={{ color: ohlcColor }}>{rs(legendBar.low)}</span>
            </span>
            <span className="flex items-center gap-1">
              <span className="text-slate-400">C</span>
              <span className="font-semibold" style={{ color: ohlcColor }}>{rs(legendBar.close)}</span>
            </span>
            {legendChangePct != null && (
              <span className="font-semibold" style={{ color: ohlcColor }}>
                {legendChangePct >= 0 ? '+' : ''}{legendChangePct.toFixed(2)}%
              </span>
            )}
            {legendBar.volume > 0 && (
              <span className="flex items-center gap-1">
                <span className="text-slate-400">V</span>
                <span className="font-semibold" style={{ color: ohlcColor }}>{fmtVol(legendBar.volume)}</span>
              </span>
            )}
            {showMomentum && momentumTip && (
              <span className="font-semibold text-purple-600 dark:text-purple-300">{momentumTip}</span>
            )}
            {hoverPattern && (
              <span className="font-semibold text-sky-600 dark:text-sky-300">
                {candlePatternLabel(hoverPattern.type)}
              </span>
            )}
          </div>
        );
      })()}
      <div ref={plotRef} className="overflow-hidden">
      <svg width={w} height={h} className="overflow-hidden" {...mainMouseHandlers}>
        <defs>
          <clipPath id={plotClipId}>
            <rect x={pad.l} y={pad.t} width={innerW} height={innerH} />
          </clipPath>
          <clipPath id={labelClipId}>
            <rect x={0} y={pad.t - 2} width={w} height={innerH + 4} />
          </clipPath>
        </defs>
        {/* grid — solid hairlines both ways, like TradingView */}
        {display.length > 0 && xTickIndices.map((i) => (
          <line
            key={`vgrid-${i}`}
            x1={xAt(i)}
            x2={xAt(i)}
            y1={pad.t}
            y2={pad.t + innerH}
            stroke={theme.grid}
          />
        ))}
        {priceAxis.ticks.map((price) => {
          const y = yScale(price);
          if (y < pad.t - 2 || y > pad.t + innerH + 2) return null;
          return (
            <g key={price}>
              <line x1={pad.l} x2={w - pad.r} y1={y} y2={y} stroke={theme.grid} />
              <text x={w - 8} y={y + 4} textAnchor="end" fontSize={11} fill={theme.axisText}>
                {formatPriceTick(price, priceAxis.step)}
              </text>
            </g>
          );
        })}
        {/* axis separators */}
        <line x1={w - pad.r} x2={w - pad.r} y1={pad.t} y2={pad.t + innerH} stroke={theme.border} />
        <line x1={pad.l} x2={w - pad.r} y1={pad.t + innerH} y2={pad.t + innerH} stroke={theme.border} />
        <g clipPath={`url(#${plotClipId})`}>
          {projectionVisible && projection && <ProjectionFan data={projection} anchorIndex={projectionAnchor} xAt={xAt} yScale={yScale} top={pad.t} bottom={pad.t + innerH} theme={theme} compact={w < 500} />}
        {hasAwais && awaisData && (
          <AwaisSvgOverlays
            data={awaisData}
            layers={awaisLayers}
            barCount={display.length}
            barTimes={display.map((b) => b.time)}
            xAt={xAt}
            yScale={yScale}
            plotOffset={plotOffset}
            width={w}
            padRight={pad.r}
            hidePivotLabels
          />
        )}
        {autoTrendlines?.enabled && (
          <AutoTrendlinesSvg
            segments={trendlineSegments}
            settings={autoTrendlines}
            lastI={display.length - 1}
            xAt={xAt}
            yScale={yScale}
            plotRight={w - pad.r}
          />
        )}
        {chartExtras.consolidationZones && (
          <ConsolidationZonesSvg zones={consolidationZones} xAt={xAt} yScale={yScale} slot={slot} />
        )}
        {display.map((b, i) => {
          const x = xAt(i);
          const up = b.close >= b.open;
          const color = up ? theme.up : theme.down;
          const yO = yScale(b.open);
          const yC = yScale(b.close);
          const yH = yScale(b.high);
          const yL = yScale(b.low);
          const top = Math.min(yO, yC);
          const bodyH = Math.max(1, Math.abs(yC - yO));
          return (
            <g key={b.time}>
              <rect x={x - slot / 2} y={pad.t} width={slot} height={innerH} fill="transparent" pointerEvents="none" />
              <line x1={x} x2={x} y1={yH} y2={yL} stroke={color} strokeWidth={1} />
              <rect x={x - bodyW / 2} y={top} width={bodyW} height={bodyH} fill={color} stroke={color} strokeWidth={0.5} />
            </g>
          );
        })}
        {chartExtras.vwap && (
          <VwapLineSvg points={vwapLine} xAt={xAt} yScale={yScale} />
        )}
        {chartExtras.candlePatterns && (
          <CandlePatternsSvg markers={candlePatternMarkers} xAt={xAt} yScale={yScale} />
        )}
        {(chartExtras.swingMarkers || chartExtras.marketStructure) && (
          <SwingStructureSvg
            highs={swingPivots.highs}
            lows={swingPivots.lows}
            highLabels={swingPivots.highLabels}
            lowLabels={swingPivots.lowLabels}
            viewStart={viewStart}
            visibleCount={display.length}
            xAt={xAt}
            yScale={yScale}
            showMarkers={chartExtras.swingMarkers}
            showLabels={chartExtras.marketStructure}
          />
        )}
        {(chartExtras.breakoutMarkers || chartExtras.volumeConfirmBreaks) && (
          <BreakoutMarkersSvg
            markers={breakoutMarkers}
            bars={display}
            xAt={xAt}
            yScale={yScale}
          />
        )}
        {(drawings.length > 0 || draftDrawing) && (
          <g pointerEvents="none">
            <ChartDrawingsLayer
              drawings={drawings}
              draft={draftDrawing}
              selectedId={selectedDrawingId}
              coords={drawCoords}
            />
          </g>
        )}
        </g>
        {plotOverlayActive && (
          <rect
            x={pad.l}
            y={pad.t}
            width={innerW}
            height={innerH}
            fill="transparent"
            style={{
              cursor:
                drawTool === 'select' ? 'pointer' : drawTool === 'crosshair' ? 'crosshair' : 'crosshair',
            }}
            onPointerDown={handleDrawPointerDown}
            onPointerMove={handleDrawPointerMove}
            onPointerUp={handleDrawPointerUp}
          />
        )}
        {drawTool === 'pan' && onPriceScaleZoom && (
          <rect
            x={w - pad.r}
            y={pad.t}
            width={pad.r}
            height={innerH}
            fill="transparent"
            className="cursor-ns-resize"
            onPointerDown={handlePriceAxisPointerDown}
            onPointerMove={handlePriceAxisPointerMove}
            onPointerUp={handlePriceAxisPointerUp}
            onPointerLeave={handlePriceAxisPointerUp}
            onDoubleClick={(e) => {
              e.stopPropagation();
              onPriceAxisReset?.();
            }}
          />
        )}
        {crosshairX != null && (drawTool === 'crosshair' || drawTool === 'pan') && (
          <g pointerEvents="none">
            <CrosshairVertical x={crosshairX} top={pad.t} bottom={pad.t + innerH} />
            {crosshairY != null && cursorPrice != null && (
              <>
                <line
                  x1={pad.l}
                  x2={w - pad.r}
                  y1={crosshairY}
                  y2={crosshairY}
                  stroke={theme.crosshair}
                  strokeWidth={1}
                  strokeDasharray="4 4"
                />
                <rect x={w - pad.r + 1} y={crosshairY - 9} width={pad.r - 2} height={18} fill={theme.badgeBg} />
                <text x={w - 8} y={crosshairY + 4} textAnchor="end" fontSize={11} fill={theme.badgeText} fontWeight={600}>
                  {rs(cursorPrice)}
                </text>
              </>
            )}
          </g>
        )}
        {/* add-alert button, TradingView-style, sits just left of the price badge */}
        {onAddAlert && crosshairY != null && cursorPrice != null && (drawTool === 'crosshair' || drawTool === 'pan') && (
          <g
            className="cursor-pointer"
            onPointerDown={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation();
              onAddAlert(cursorPrice);
            }}
          >
            <title>Add price alert at {rs(cursorPrice)}</title>
            <circle cx={w - pad.r - 11} cy={crosshairY} r={8} fill={theme.bg} stroke={theme.crosshair} strokeWidth={1} />
            <line x1={w - pad.r - 15} x2={w - pad.r - 7} y1={crosshairY} y2={crosshairY} stroke={theme.axisText} strokeWidth={1.5} />
            <line x1={w - pad.r - 11} x2={w - pad.r - 11} y1={crosshairY - 4} y2={crosshairY + 4} stroke={theme.axisText} strokeWidth={1.5} />
          </g>
        )}
        {crosshairX != null && (drawTool === 'crosshair' || drawTool === 'pan') && (
          <g pointerEvents="none">
            {hi && (
              <>
                <rect x={crosshairX - 44} y={pad.t + innerH + 1} width={88} height={18} fill={theme.badgeBg} />
                <text x={crosshairX} y={pad.t + innerH + 14} textAnchor="middle" fontSize={11} fill={theme.badgeText} fontWeight={600}>
                  {fmtChartAxisDate(hi.time, candleInterval)}
                </text>
              </>
            )}
          </g>
        )}
        {hasAwais && awaisData && (
          <g clipPath={`url(#${labelClipId})`}>
            <AwaisPivotLabels
              data={awaisData}
              layers={awaisLayers}
              yScale={yScale}
              width={w}
              padRight={pad.r}
              plotOffset={plotOffset}
              plotTop={pad.t}
              plotBottom={pad.t + innerH}
            />
          </g>
        )}
        {/* x labels — each panel gets its own axis; main chart always shows dates */}
        {display.length > 0 && xTickIndices.map((i) => {
          const b = display[i];
          if (!b) return null;
          return (
            <text key={`x-${i}`} x={xAt(i)} y={h - 8} textAnchor="middle" fontSize={11} fill={theme.mutedText}>
              {fmtChartAxisDate(b.time, candleInterval)}
            </text>
          );
        })}
        {drawTool === 'pan' && onTimeScaleZoom && (
          <rect
            x={pad.l}
            y={pad.t + innerH}
            width={innerW}
            height={pad.b}
            fill="transparent"
            className="cursor-ew-resize"
            onPointerDown={handleTimeAxisPointerDown}
            onPointerMove={handleTimeAxisPointerMove}
            onPointerUp={handleTimeAxisPointerUp}
            onPointerLeave={handleTimeAxisPointerUp}
            onDoubleClick={(e) => {
              e.stopPropagation();
              onTimeAxisReset?.();
            }}
          />
        )}
      </svg>
      </div>
      {showMomentum && activeMomentum.map((type, idx) => (
        <div key={type} className="mt-0 border-t" style={{ borderColor: theme.border }}>
        <MomentumMiniChart
          type={type}
          bars={display}
          config={momentumConfig}
          series={momentumSeries}
          slot={slot}
          padL={plotOffset}
          width={w}
          height={type === 'MACD' ? MOMENTUM_MACD_HEIGHT : MOMENTUM_PANEL_HEIGHT}
          showXLabels
          candleInterval={candleInterval}
          hoverX={crosshairX}
          hoverIdx={plotHover.idx}
          rsiDivergenceMarkers={type === 'RSI' ? rsiDivergenceMarkers : []}
          plotMouseHandlers={subMouseHandlers}
        />
        </div>
      ))}
      {showVolume && (
        <div className="mt-0 border-t" style={{ borderColor: theme.border }}>
        <VolumeMiniChart
          bars={display}
          slot={slot}
          padL={plotOffset}
          width={w}
          height={VOLUME_PANEL_HEIGHT}
          candleInterval={candleInterval}
          barW={barW}
          hoverX={crosshairX}
          hoverIdx={plotHover.idx}
          showVolumeSpike={chartExtras.volumeSpike}
          plotMouseHandlers={subMouseHandlers}
        />
        </div>
      )}
      {chartExtras.atrPane && atrSeries.length > 0 && (
        <div className="mt-0 border-t" style={{ borderColor: theme.border }}>
          <AtrMiniChart
            bars={display}
            values={atrSeries}
            slot={slot}
            padL={plotOffset}
            width={w}
            candleInterval={candleInterval}
            hoverX={crosshairX}
            hoverIdx={plotHover.idx}
            plotMouseHandlers={subMouseHandlers}
          />
        </div>
      )}
    </div>
  );
};

export const StockChart: React.FC<Props> = ({ symbol, layout = 'default' }) => {
  const projectionAccess = useChartProjectionAccess();
  const isPhone = useMediaQuery('(max-width: 639px)');
  const [mobileToolsOpen, setMobileToolsOpen] = useState(false);
  const [projectionEnabled, setProjectionEnabled] = useState(false);
  useEffect(() => { if (!projectionAccess) setProjectionEnabled(false); }, [projectionAccess]);
  const [projectionHorizon, setProjectionHorizon] = useState<ProjectionHorizon>(8);
  const centeredProjectionKey = useRef('');
  const maxVisibleBars = isPhone ? 60 : MAX_VISIBLE_BARS;
  const isFocus = layout === 'focus';
  const [ohlc, setOhlc] = useState<OhlcBar[]>([]);
  const [ohlcIdentity, setOhlcIdentity] = useState('');
  const loadSequence = useRef(0);
  const loadBusy = useRef(false);
  const [lineFallback, setLineFallback] = useState<{ time: number; price: number }[]>([]);
  const [analysis, setAnalysis] = useState<ChartAnalysisPoint[]>([]);
  const [loading, setLoading] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [range, setRange] = useState('3M');
  const [mode, setMode] = useState<ChartMode>('candle');
  // Daily prices adjusted for bonuses and splits (on by default), so an ex-date
  // doesn't look like a crash. Raw shows the exchange's prices as traded.
  const [splitAdjusted, setSplitAdjusted] = useState<boolean>(() => {
    try { return localStorage.getItem('psx_chart_split_adjusted') !== 'false'; } catch { return true; }
  });
  const toggleSplitAdjusted = () => setSplitAdjusted(v => {
    try { localStorage.setItem('psx_chart_split_adjusted', String(!v)); } catch { /* storage blocked */ }
    return !v;
  });
  const [candleInterval, setCandleInterval] = useState<CandleInterval>('day');
  const [err, setErr] = useState('');
  const [fitAllTime, setFitAllTime] = useState(false);
  const [visibleBars, setVisibleBars] = useState(0);
  const [viewOrigin, setViewOrigin] = useState(0);
  const [alertToast, setAlertToast] = useState<{ tone: 'ok' | 'err'; text: string } | null>(null);
  const [alertDraftPrice, setAlertDraftPrice] = useState<number | null>(null);
  const [priceZoomIdx, setPriceZoomIdx] = useState(0);
  const [pricePanOffset, setPricePanOffset] = useState(0);
  const [priceFitAll, setPriceFitAll] = useState(false);
  const [priceScaleMul, setPriceScaleMul] = useState(1);
  const [panning, setPanning] = useState(false);
  const [drawTool, setDrawTool] = useState<DrawTool>('pan');
  const [drawings, setDrawings] = useState<ChartDrawing[]>([]);
  const [draftDrawing, setDraftDrawing] = useState<ChartDrawing | null>(null);
  const [selectedDrawingId, setSelectedDrawingId] = useState<string | null>(null);
  const [focusCandleHeight, setFocusCandleHeight] = useState(CANDLE_CHART_HEIGHT);
  const [layers, setLayers] = useState<ChartLayers>(() => loadChartSettings().layers);
  const [awaisLayers, setAwaisLayers] = useState<AwaisLayers>(() => cloneAwaisLayers(loadChartSettings().awaisLayers));
  const [momentumConfig, setMomentumConfig] = useState<MomentumConfig>(() => cloneMomentumConfig(loadChartSettings().momentumConfig));
  const [autoTrendlines, setAutoTrendlines] = useState<AutoTrendlineSettings>(() =>
    cloneAutoTrendlineSettings(loadChartSettings().autoTrendlines)
  );
  const [chartExtras, setChartExtras] = useState<ChartExtras>(() =>
    cloneChartExtras(loadChartSettings().chartExtras ?? DEFAULT_CHART_EXTRAS)
  );
  const chartPanRef = useRef<HTMLDivElement>(null);
  const candlePlotRef = useRef<HTMLDivElement>(null);
  const pricePanOffsetRef = useRef(0);
  pricePanOffsetRef.current = pricePanOffset;
  const pricePanLimitsRef = useRef({ min: -2, max: 2 });
  const panRef = useRef<{
    x: number;
    y: number;
    startOrigin: number;
    startPriceOffset: number;
    vertical?: boolean;
    lastX: number;
    lastT: number;
    v: number;
  } | null>(null);
  const pointersRef = useRef(new Map<number, { x: number; y: number }>());
  const pinchRef = useRef<{ dist: number; origin: number; visible: number; ratio: number } | null>(null);
  const flickRef = useRef(0);
  const inertiaGen = useRef(0);

  const endPan = useCallback(() => {
    panRef.current = null;
    setPanning(false);
  }, []);

  useEffect(() => () => {
    inertiaGen.current += 1;
  }, []);

  useEffect(() => {
    if (!isFocus) {
      setFocusCandleHeight(CANDLE_CHART_HEIGHT);
      return;
    }
    const update = () => {
      setFocusCandleHeight(Math.max(isPhone ? 260 : 440, Math.min(window.innerHeight - 260, 960)));
    };
    update();
    window.addEventListener('resize', update);
    return () => window.removeEventListener('resize', update);
  }, [isFocus, isPhone]);

  const toggleLayer = (key: keyof ChartLayers) => {
    setLayers((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  useEffect(() => {
    persistChartSettings({ layers, awaisLayers, momentumConfig, autoTrendlines, chartExtras });
  }, [layers, awaisLayers, momentumConfig, autoTrendlines, chartExtras]);

  useEffect(() => {
    const onCloudSettings = (e: Event) => {
      const detail = (e as CustomEvent<ChartUserSettings>).detail;
      if (!detail) return;
      setLayers({ ...detail.layers });
      setAwaisLayers(cloneAwaisLayers(detail.awaisLayers));
      setMomentumConfig(cloneMomentumConfig(detail.momentumConfig));
      if (detail.autoTrendlines) {
        setAutoTrendlines(cloneAutoTrendlineSettings(detail.autoTrendlines));
      }
      if (detail.chartExtras) {
        setChartExtras(cloneChartExtras(detail.chartExtras));
      }
    };
    window.addEventListener(CHART_SETTINGS_EVENT, onCloudSettings);
    return () => window.removeEventListener(CHART_SETTINGS_EVENT, onCloudSettings);
  }, []);

  useEffect(() => {
    setFitAllTime(false);
    setVisibleBars(0);
    setViewOrigin(0);
    setPriceZoomIdx(0);
    setPricePanOffset(0);
    setPriceFitAll(false);
    setPriceScaleMul(1);
    setDraftDrawing(null);
    setSelectedDrawingId(null);
  }, [symbol, range, mode, candleInterval]);

  useEffect(() => {
    if (!symbol) {
      setDrawings([]);
      return;
    }
    setDrawings(loadDrawings(symbol));
    setDraftDrawing(null);
    setSelectedDrawingId(null);
  }, [symbol]);

  useEffect(() => {
    if (!symbol) return;
    saveDrawings(symbol, drawings);
  }, [symbol, drawings]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Delete' && e.key !== 'Backspace') return;
      const t = e.target as HTMLElement | null;
      if (t?.closest('input, textarea, select, [contenteditable="true"]')) return;
      if (!selectedDrawingId) return;
      e.preventDefault();
      setDrawings((prev) => prev.filter((d) => d.id !== selectedDrawingId));
      setSelectedDrawingId(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [selectedDrawingId]);

  const rangeMeta = RANGES.find((x) => x.k === range) ?? RANGES[1];
  const onIntraday = isIntradayInterval(candleInterval);

  const load = async (opts?: { silent?: boolean }) => {
    if (!symbol) return;
    if (opts?.silent && loadBusy.current) return;
    loadBusy.current = true;
    const sequence = ++loadSequence.current;
    const identity = `${symbol}/${isIntradayInterval(candleInterval) ? candleInterval : 'day'}`;
    const silent = Boolean(opts?.silent);
    if (!silent) {
      setLoading(true);
      setErr('');
    }
    try {
      if (isIntradayInterval(candleInterval)) {
        const period = (INTRADAY_RANGES.find((x) => x.k === range)?.period
          ?? (range === '1D' ? '1d' : range === 'ALL' ? 'all' : range === '1M' ? '1mo' : range === '1W' ? '1w' : '5d')) as
          '1d' | '5d' | '1w' | '1mo' | 'all';
        const bars = await fetchIntradayOHLCV(symbol, candleInterval, period);
        if (sequence !== loadSequence.current) return;
        setOhlcIdentity(identity);
        if (bars.length >= 2) {
          setOhlc(bars);
          setLineFallback([]);
          if (!silent) setErr('');
        } else if (!silent) {
          setOhlc([]);
          setLineFallback([]);
          setErr(
            bars.length === 0
              ? 'No intraday candles returned. Coverage starts ~Oct 2025; try 5D after market hours, or check PYPSX keys on the server / .env.local for local dev.'
              : 'Not enough intraday bars to chart.'
          );
        }
        return;
      }

      const bars = await fetchOHLCV(symbol, { adjusted: splitAdjusted });
      if (sequence !== loadSequence.current) return;
      if (bars.length >= 5) {
        setOhlc(bars);
        setOhlcIdentity(identity);
        setLineFallback([]);
        if (!silent) setErr('');
      } else {
        const d = await fetchStockHistory(symbol, '1Y', { adjusted: splitAdjusted });
        if (sequence !== loadSequence.current) return;
        setOhlc([]);
        setOhlcIdentity(identity);
        setLineFallback((d || []).filter((p) => p.price > 0));
        if (mode === 'candle') setMode('line');
        if (!(d || []).length && !silent) setErr('No price history available.');
      }
    } catch (e) {
      if (sequence !== loadSequence.current) return;
      console.error('StockChart load failed', e);
      if (!silent) {
        const msg = e instanceof Error ? e.message : String(e);
        setErr(msg && msg !== 'Failed to fetch' ? msg : 'Failed to load chart data.');
      }
    } finally {
      if (sequence === loadSequence.current) {
        loadBusy.current = false;
        if (!silent) setLoading(false);
        setLoaded(true);
      }
    }
  };

  useEffect(() => {
    if (!symbol || import.meta.env.PROD || onIntraday) return;
    fetchChartAnalysis(symbol, rangeMeta.period)
      .then((points) => { if (points.length) setAnalysis(points); })
      .catch(() => setAnalysis([]));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [symbol, range, mode, onIntraday]);

  useEffect(() => {
    load();
    return () => { loadSequence.current++; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [symbol, candleInterval, range, splitAdjusted]);

  // Quiet auto-refresh while the chart is open. Skip ALL — full history refetch is too heavy.
  useEffect(() => {
    if (!symbol || range === 'ALL') return;
    const id = setInterval(() => {
      if (document.visibilityState === 'visible') load({ silent: true });
    }, 60 * 1000);
    return () => clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [symbol, candleInterval, range]);

  const filteredOhlc = useMemo(() => {
    if (onIntraday) {
      const r = INTRADAY_RANGES.find((x) => x.k === range);
      if (!r || r.days === 0) return ohlc;
      return barsWithinLatestDaySpan(ohlc, r.days);
    }
    const r = RANGES.find((x) => x.k === range);
    if (!r || r.days === 0) return ohlc;
    const cutoff = Date.now() - r.days * 86400000;
    return ohlc.filter((p) => p.time >= cutoff);
  }, [ohlc, range, onIntraday]);

  const filteredLine = useMemo(() => {
    const src = ohlc.length
      ? ohlc.map((b) => ({ time: b.time, price: b.close }))
      : lineFallback;
    if (onIntraday) {
      const r = INTRADAY_RANGES.find((x) => x.k === range);
      if (!r || r.days === 0) return src;
      return barsWithinLatestDaySpan(src, r.days);
    }
    const r = RANGES.find((x) => x.k === range);
    if (!r || r.days === 0) return src;
    const cutoff = Date.now() - r.days * 86400000;
    return src.filter((p) => p.time >= cutoff);
  }, [ohlc, lineFallback, range, onIntraday]);

  /** Browser-side BB/RSI/MACD from OHLC — works on production without Python. */
  const clientAnalysis = useMemo(() => {
    if (filteredOhlc.length >= 3) {
      return computeChartAnalysisFromBars(filteredOhlc);
    }
    if (filteredLine.length >= 3) {
      return computeChartAnalysisFromBars(
        filteredLine.map((p) => ({
          time: p.time,
          open: p.price,
          high: p.price,
          low: p.price,
          close: p.price,
          volume: 0,
        }))
      );
    }
    return [];
  }, [filteredOhlc, filteredLine]);

  const filteredAnalysis = useMemo(() => {
    const src = analysis.length > 0 ? analysis : clientAnalysis;
    const r = RANGES.find((x) => x.k === range);
    if (!r || r.days === 0) return src;
    const cutoff = Date.now() - r.days * 86400000;
    return src.filter((p) => p.time >= cutoff);
  }, [analysis, clientAnalysis, range]);

  const chartData = useMemo(
    () => filteredLine.map((p) => ({
      t: p.time,
      price: p.price,
      label: fmtChartAxisDate(p.time, 'day'),
    })),
    [filteredLine]
  );

  const canCandle = onIntraday ? filteredOhlc.length >= 2 : filteredOhlc.length >= 5;
  const showCandle = mode === 'candle' && canCandle;
  const showTechnical = mode === 'technical';
  const projectionSupported = showCandle && candleInterval === 'day';
  const { result: projectionResult, calculating: projectionCalculating } = useChartProjection(ohlc, projectionHorizon,
    projectionAccess && projectionEnabled && projectionSupported && !loading && ohlcIdentity === `${symbol}/day`, `${symbol}/day`);
  const candleOhlc = useMemo(() => {
    if (!showCandle) return filteredOhlc;
    if (onIntraday) return filteredOhlc;
    if (candleInterval === 'month') return aggregateMonthly(filteredOhlc);
    if (candleInterval === 'week') return aggregateWeekly(filteredOhlc);
    return filteredOhlc;
  }, [filteredOhlc, candleInterval, showCandle, onIntraday]);
  const modeLabel = showTechnical
    ? 'BB + RSI'
    : showCandle
      ? candleInterval === 'month'
        ? 'Candles · Monthly'
        : candleInterval === 'week'
          ? 'Candles · Weekly'
          : candleInterval === '1h'
            ? 'Candles · 1h'
            : candleInterval === '15m'
              ? 'Candles · 15m'
              : candleInterval === '5m'
                ? 'Candles · 5m'
                : candleInterval === '1m'
                  ? 'Candles · 1m'
                  : 'Candles · Daily'
      : 'Price';

  const selectInterval = (iv: CandleInterval) => {
    setCandleInterval(iv);
    if (isIntradayInterval(iv)) {
      setMode('candle');
      if (!INTRADAY_RANGES.some((r) => r.k === range)) setRange('5D');
    } else if (INTRADAY_RANGES.some((r) => r.k === range)) {
      setRange('3M');
    }
  };

  const selectRange = (k: string) => {
    setRange(k);
    // ALL + fine intervals = huge payloads; bump to 15m for usable charts.
    if (k === 'ALL' && (candleInterval === '1m' || candleInterval === '5m')) {
      setCandleInterval('15m');
    }
  };

  const primaryLen = showCandle
    ? candleOhlc.length
    : showTechnical
      ? filteredAnalysis.length
      : chartData.length;

  const zoomCap = Math.min(Math.max(primaryLen, 1), FIT_ALL_MAX_BARS);
  const recentWindow = primaryLen === 0 ? 0 : Math.min(primaryLen, maxVisibleBars);
  const viewCount = primaryLen === 0
    ? 0
    : fitAllTime && canFitAllTime(primaryLen)
      ? primaryLen
      : clampVisibleBars(visibleBars > 0 ? visibleBars : recentWindow, primaryLen, zoomCap);
  const slice = viewportSlice(viewOrigin, viewCount);
  const viewStart = slice.start;
  const maxViewStart = maxViewStartFor(primaryLen, viewCount);
  const canZoom = primaryLen >= MIN_WINDOW;
  const canPan = canZoom && maxViewStart > 0;
  const fitAllTimeAllowed = canFitAllTime(primaryLen);

  useEffect(() => {
    setViewOrigin((origin) => {
      const next = clampViewOrigin(origin, viewCount, primaryLen);
      return next === origin ? origin : next;
    });
  }, [viewCount, primaryLen]);

  // Clear fit-all when the series identity changes.
  useEffect(() => {
    setFitAllTime(false);
  }, [symbol, candleInterval, range]);

  // Large series: pin to recent bars (skip while fit-all is active).
  useEffect(() => {
    if (fitAllTime) return;
    if (primaryLen <= maxVisibleBars) return;
    setVisibleBars(0);
    setViewOrigin(Math.max(0, primaryLen - maxVisibleBars));
  }, [symbol, candleInterval, range, primaryLen, fitAllTime, maxVisibleBars]);

  const centerProjection = useCallback(() => {
    if (!projectionResult?.data) return;
    const count = Math.min(primaryLen, isPhone ? 28 : 38);
    const padding = Math.min(Math.floor(count / 2), projectionHorizon + 3);
    setFitAllTime(false);
    setVisibleBars(count);
    setViewOrigin(clampViewOrigin(primaryLen - count + padding, count, primaryLen));
    setPriceZoomIdx(0);
    setPricePanOffset(0);
    setPriceScaleMul(1);
  }, [projectionResult, primaryLen, isPhone, projectionHorizon]);

  useEffect(() => {
    if (!projectionEnabled || !projectionSupported) { centeredProjectionKey.current = ''; return; }
    const time = projectionResult?.data?.referenceTime;
    if (!time) return;
    const key = `${symbol}/${range}/${projectionHorizon}/${time}/${isPhone}`;
    if (centeredProjectionKey.current !== key) {
      centeredProjectionKey.current = key;
      centerProjection();
    }
    // A quiet refresh of the same reference must not interrupt chart panning.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectionEnabled, projectionHorizon, projectionSupported, symbol, range, projectionResult?.data?.referenceTime, isPhone]);

  const zoomAroundRightEdge = (nextVisible: number) => {
    const right = viewOrigin + viewCount;
    setVisibleBars(nextVisible);
    setViewOrigin(clampViewOrigin(right - nextVisible, nextVisible, primaryLen));
  };

  const zoomIn = () => {
    setFitAllTime(false);
    const next = clampVisibleBars(viewCount / 1.25, primaryLen, zoomCap);
    if (next < viewCount - 0.05) zoomAroundRightEdge(next);
  };
  const zoomOut = () => {
    setFitAllTime(false);
    const next = clampVisibleBars(viewCount * 1.25, primaryLen, zoomCap);
    if (next > viewCount + 0.05) zoomAroundRightEdge(next);
  };
  const resetZoom = () => {
    endPan();
    setFitAllTime(false);
    setVisibleBars(0);
    setViewOrigin(primaryLen > maxVisibleBars ? Math.max(0, primaryLen - maxVisibleBars) : 0);
  };
  const fitAllTimeBars = () => {
    if (!canFitAllTime(primaryLen)) return;
    endPan();
    setFitAllTime(true);
    setVisibleBars(0);
    setViewOrigin(0);
  };

  const priceZoomIn = () => setPriceZoomIdx((z) => Math.max(PRICE_ZOOM_MIN, z - 1));
  const priceZoomOut = () => setPriceZoomIdx((z) => Math.min(PRICE_ZOOM_MAX, z + 1));
  const resetPriceZoom = () => {
    endPan();
    setPriceZoomIdx(0);
    setPricePanOffset(0);
    setPriceFitAll(false);
    setPriceScaleMul(1);
  };
  const fitAllPrice = () => {
    endPan();
    setPriceFitAll(true);
    setPriceZoomIdx(0);
    setPricePanOffset(0);
  };

  const priceZoomActive = priceZoomIdx !== 0 || pricePanOffset !== 0 || priceFitAll || Math.abs(priceScaleMul - 1) > 0.02;

  const handlePriceScaleZoom = useCallback((factor: number) => {
    setPriceFitAll(false);
    setPriceScaleMul((m) => clampPriceScaleMul(m * factor));
  }, []);

  const handleAddAlert = useCallback((price: number) => {
    if (!symbol) return;
    setAlertDraftPrice(price);
  }, [symbol]);

  useEffect(() => {
    if (!alertToast) return;
    const t = setTimeout(() => setAlertToast(null), 4000);
    return () => clearTimeout(t);
  }, [alertToast]);

  const visibleOhlc = useMemo(
    () => applyViewport(candleOhlc, viewStart, slice.count),
    [candleOhlc, viewStart, slice.count]
  );
  const visibleChartData = useMemo(
    () => applyViewport(chartData, viewStart, viewCount),
    [chartData, viewStart, viewCount]
  );
  const visibleAnalysis = useMemo(() => {
    if (showTechnical) return applyViewport(filteredAnalysis, viewStart, viewCount);

    let t0: number | undefined;
    let t1: number | undefined;
    if (showCandle && visibleOhlc.length) {
      t0 = visibleOhlc[0].time;
      t1 = visibleOhlc[visibleOhlc.length - 1].time;
    } else if (mode === 'line' && visibleChartData.length) {
      t0 = visibleChartData[0].t;
      t1 = visibleChartData[visibleChartData.length - 1].t;
    } else if (visibleOhlc.length) {
      t0 = visibleOhlc[0].time;
      t1 = visibleOhlc[visibleOhlc.length - 1].time;
    }
    if (t0 == null || t1 == null) return [];
    return filteredAnalysis.filter((p) => p.time >= t0! && p.time <= t1!);
  }, [filteredAnalysis, visibleOhlc, visibleChartData, viewStart, viewCount, showTechnical, showCandle, mode]);

  const volByDay = useMemo(() => {
    const m = new Map<string, number>();
    filteredOhlc.forEach((b) => m.set(new Date(b.time).toISOString().slice(0, 10), b.volume));
    return m;
  }, [filteredOhlc]);

  const visibleAnalysisWithVol = useMemo(
    () =>
      visibleAnalysis.map((p, i, arr) => ({
        ...p,
        label: fmtChartAxisDate(p.time, 'day'),
        volume: volByDay.get(new Date(p.time).toISOString().slice(0, 10)) ?? 0,
        volUp: i === 0 ? p.close >= p.close : p.close >= arr[i - 1].close,
      })),
    [visibleAnalysis, volByDay]
  );

  const hasVolume = visibleOhlc.some((b) => b.volume > 0);

  const sparseCandleAnalysis = useMemo(
    () =>
      showCandle && (candleInterval === 'month' || candleInterval === 'week')
        ? computeChartAnalysisFromBars(candleOhlc, { monthly: true })
        : [],
    [candleOhlc, showCandle, candleInterval]
  );

  const candleAnalysis = useMemo(() => {
    if (!showCandle) return [];
    if (candleInterval === 'month' || candleInterval === 'week') {
      if (!visibleOhlc.length) return [];
      const t0 = visibleOhlc[0].time;
      const t1 = visibleOhlc[visibleOhlc.length - 1].time;
      return sparseCandleAnalysis.filter((p) => p.time >= t0 && p.time <= t1);
    }
    return visibleAnalysis;
  }, [showCandle, candleInterval, visibleOhlc, sparseCandleAnalysis, visibleAnalysis]);

  const analysisForLayers =
    showCandle && (candleInterval === 'month' || candleInterval === 'week')
      ? sparseCandleAnalysis
      : visibleAnalysis;
  const hasMacd = analysisForLayers.some((p) => Number.isFinite(p.macd));

  const pivotTimeframe: ChartTimeframe =
    showCandle && candleInterval === 'month'
      ? 'month'
      : showCandle && candleInterval === 'week'
        ? 'week'
        : 'day';

  /** Pivots need whole anchor periods, so feed them unfiltered history, not the visible range. */
  const pivotBars = useMemo(
    () => (pivotTimeframe === 'month' ? aggregateMonthly(ohlc) : ohlc),
    [ohlc, pivotTimeframe]
  );

  const awaisFull = useMemo(
    () =>
      computeAwaisOverlays(showCandle ? candleOhlc : filteredOhlc, awaisLayers, {
        pivotBars,
        timeframe: pivotTimeframe,
      }),
    [showCandle, candleOhlc, filteredOhlc, awaisLayers, pivotBars, pivotTimeframe]
  );

  const awaisVisible = useMemo(() => {
    if (!awaisFull || !visibleOhlc.length) return null;
    const full = showCandle ? candleOhlc : filteredOhlc;
    const startIdx = full.findIndex((b) => b.time === visibleOhlc[0].time);
    if (startIdx < 0) return awaisFull;
    return sliceAwaisData(awaisFull, startIdx, visibleOhlc.length);
  }, [awaisFull, visibleOhlc, showCandle, candleOhlc, filteredOhlc]);

  const momentumBars = useMemo((): OhlcBar[] => {
    if (candleOhlc.length >= 3) return candleOhlc;
    if (filteredOhlc.length >= 3) return filteredOhlc;
    return filteredLine.map((p) => ({
      time: p.time,
      open: p.price,
      high: p.price,
      low: p.price,
      close: p.price,
      volume: 0,
    }));
  }, [candleOhlc, filteredOhlc, filteredLine]);

  const momentumSeriesFull = useMemo(
    () => (momentumBars.length >= 3 ? computeMomentumSeries(momentumBars, momentumConfig) : []),
    [momentumBars, momentumConfig]
  );

  const momentumVisibleBars = useMemo((): OhlcBar[] => {
    if (visibleOhlc.length >= 3) return visibleOhlc;
    return applyViewport(momentumBars, viewStart, viewCount);
  }, [visibleOhlc, momentumBars, viewStart, viewCount]);

  const momentumSeriesVisible = useMemo(
    () => sliceMomentumSeries(momentumSeriesFull, momentumBars, momentumVisibleBars),
    [momentumSeriesFull, momentumBars, momentumVisibleBars]
  );

  const atrSeriesFull = useMemo(
    () => (candleOhlc.length >= 3 ? computeChartAtr(candleOhlc, 14) : []),
    [candleOhlc]
  );

  const atrSeriesVisible = useMemo(() => {
    if (!visibleOhlc.length || !atrSeriesFull.length) return [];
    const startIdx = candleOhlc.findIndex((b) => b.time === visibleOhlc[0].time);
    if (startIdx < 0) return atrSeriesFull.slice(0, visibleOhlc.length);
    return atrSeriesFull.slice(startIdx, startIdx + visibleOhlc.length);
  }, [atrSeriesFull, candleOhlc, visibleOhlc]);

  const pricePanLimits = useMemo(
    () => computePricePanLimits(visibleOhlc, awaisVisible, awaisLayers, priceZoomIdx, priceFitAll, priceScaleMul),
    [visibleOhlc, awaisVisible, awaisLayers, priceZoomIdx, priceFitAll, priceScaleMul]
  );

  pricePanLimitsRef.current = pricePanLimits;

  useEffect(() => {
    setPricePanOffset((p) => clampPanOffset(p, pricePanLimits));
  }, [priceZoomIdx, pricePanLimits]);

  const visibleRangeLabel = useMemo(() => {
    const pick = showTechnical
      ? visibleAnalysis
      : showCandle
        ? visibleOhlc
        : visibleChartData;
    if (pick.length < 2) return '';
    const t0 = (pick[0] as { time?: number; t?: number }).time ?? (pick[0] as { t: number }).t;
    const t1 = (pick[pick.length - 1] as { time?: number; t?: number }).time ?? (pick[pick.length - 1] as { t: number }).t;
    const iv: CandleInterval = showCandle ? candleInterval : 'day';
    return `${fmtChartAxisDate(t0, iv)} – ${fmtChartAxisDate(t1, iv)}`;
  }, [showTechnical, showCandle, candleInterval, visibleAnalysis, visibleOhlc, visibleChartData]);

  const lineXTickLabels = useMemo(() => {
    const times = visibleChartData.map((d) => d.t);
    const slot = 640 / Math.max(times.length, 1);
    return rechartsSparseTickLabels(times, 'day', slot);
  }, [visibleChartData]);

  const canPanH = canPan;
  const canPanV = showCandle && visibleOhlc.length >= 3;
  const canPanChart = canPanH || canPanV;

  const viewCountRef = useRef(viewCount);
  viewCountRef.current = viewCount;
  const viewOriginRef = useRef(viewOrigin);
  viewOriginRef.current = viewOrigin;
  const primaryLenRef = useRef(primaryLen);
  primaryLenRef.current = primaryLen;
  const showCandleRef = useRef(showCandle);
  showCandleRef.current = showCandle;
  const zoomCapRef = useRef(zoomCap);
  zoomCapRef.current = zoomCap;

  const plotWidthNow = () => {
    const plot = candlePlotRef.current;
    if (plot && showCandleRef.current) return Math.max(plot.clientWidth - 52 - 56, 1);
    return Math.max((chartPanRef.current?.clientWidth ?? 640) - 64, 1);
  };

  const stopInertia = () => {
    inertiaGen.current += 1;
  };

  const beginInertia = (velocityPxPerMs: number) => {
    if (!(Math.abs(velocityPxPerMs) > 0.4)) return;
    const gen = ++inertiaGen.current;
    let velocity = velocityPxPerMs;
    let last = performance.now();
    const step = (now: number) => {
      if (inertiaGen.current !== gen) return;
      const dt = Math.min(32, now - last);
      last = now;
      const visible = viewCountRef.current;
      const spacing = plotWidthNow() / Math.max(visible, 1);
      setViewOrigin((origin) => clampViewOrigin(origin - (velocity * dt) / spacing, visible, primaryLenRef.current));
      velocity *= Math.pow(0.92, dt / 16);
      if (Math.abs(velocity) > 0.02) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  };

  const consumeFlick = () => {
    const velocity = flickRef.current;
    flickRef.current = 0;
    beginInertia(velocity);
  };

  const applyPanMove = useCallback((clientX: number, clientY: number) => {
    const pan = panRef.current;
    if (!pan) return;
    const visible = viewCountRef.current;
    const plotW = plotWidthNow();
    const dx = clientX - pan.x;
    const next = panOriginByPixels(pan.startOrigin, dx, plotW, visible, primaryLenRef.current);
    viewOriginRef.current = next;
    setViewOrigin(next);
    const plot = candlePlotRef.current;
    if (plot && showCandleRef.current && (pan.vertical || Math.abs(clientY - pan.y) >= 4)) {
      pan.vertical = true;
      const plotH = plot.clientHeight - 16 - 28;
      const offset = pricePanByPixels(pan.startPriceOffset, clientY - pan.y, plotH, pricePanLimitsRef.current);
      if (offset !== pricePanOffsetRef.current) {
        pricePanOffsetRef.current = offset;
        setPricePanOffset(offset);
      }
    }
    const now = performance.now();
    const dt = Math.max(8, now - pan.lastT);
    pan.v = (clientX - pan.lastX) / dt;
    flickRef.current = pan.v;
    pan.lastX = clientX;
    pan.lastT = now;
  }, []);

  const applyPinch = (points: { x: number; y: number }[]) => {
    const pinch = pinchRef.current;
    if (!pinch || points.length < 2) return;
    const dist = Math.hypot(points[0].x - points[1].x, points[0].y - points[1].y);
    if (!(dist > 0) || !(pinch.dist > 0)) return;
    const next = zoomVisibleAtCursor(
      pinch.origin,
      pinch.visible,
      pinch.ratio,
      1,
      dist / pinch.dist,
      primaryLenRef.current,
      zoomCapRef.current,
    );
    viewOriginRef.current = next.origin;
    viewCountRef.current = next.visible;
    setFitAllTime(false);
    setVisibleBars(next.visible);
    setViewOrigin(next.origin);
  };

  const onPanStart = (clientX: number, clientY: number) => {
    if (!canPanChart) return;
    const now = performance.now();
    panRef.current = {
      x: clientX,
      y: clientY,
      startOrigin: viewOriginRef.current,
      startPriceOffset: pricePanOffsetRef.current,
      lastX: clientX,
      lastT: now,
      v: 0,
    };
    setPanning(true);
  };

  const onPointerDown = (e: React.PointerEvent) => {
    if (e.button !== 0 || drawTool !== 'pan' || !canPanChart) return;
    stopInertia();
    flickRef.current = 0;
    pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    e.currentTarget.setPointerCapture(e.pointerId);
    if (pointersRef.current.size >= 2) {
      endPan();
      const pts = [...pointersRef.current.values()];
      const midX = (pts[0].x + pts[1].x) / 2;
      const host = candlePlotRef.current ?? chartPanRef.current;
      const rect = host?.getBoundingClientRect();
      const plotW = plotWidthNow();
      const padL = showCandleRef.current ? 52 : 0;
      const ratio = rect ? Math.max(0, Math.min(1, (midX - rect.left - padL) / plotW)) : 0.5;
      pinchRef.current = {
        dist: Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y),
        origin: viewOriginRef.current,
        visible: viewCountRef.current,
        ratio,
      };
      return;
    }
    if (e.pointerType !== 'touch') e.preventDefault();
    onPanStart(e.clientX, e.clientY);
  };

  const onPointerMove = (e: React.PointerEvent) => {
    if (pointersRef.current.has(e.pointerId)) {
      pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    }
    if (pinchRef.current) {
      applyPinch([...pointersRef.current.values()]);
      return;
    }
    if (!panRef.current) return;
    if (!(e.buttons & 1) && e.pointerType !== 'touch') {
      try { e.currentTarget.releasePointerCapture(e.pointerId); } catch { /* ignore */ }
      endPan();
      consumeFlick();
      return;
    }
    applyPanMove(e.clientX, e.clientY);
  };

  const onPointerUp = (e: React.PointerEvent) => {
    pointersRef.current.delete(e.pointerId);
    const wasPan = panRef.current != null;
    if (pointersRef.current.size < 2) pinchRef.current = null;
    endPan();
    try { e.currentTarget.releasePointerCapture(e.pointerId); } catch { /* ignore */ }
    if (wasPan && pointersRef.current.size === 0) consumeFlick();
  };

  const onLostPointerCapture = () => {
    if (pointersRef.current.size > 0) return;
    endPan();
  };

  useEffect(() => {
    if (!panning) return;
    const finish = () => {
      endPan();
      consumeFlick();
    };
    const move = (e: PointerEvent) => {
      if (pinchRef.current) return;
      if (!panRef.current) return;
      if (!(e.buttons & 1) && e.pointerType !== 'touch') {
        finish();
        return;
      }
      applyPanMove(e.clientX, e.clientY);
    };
    window.addEventListener('pointerup', finish);
    window.addEventListener('pointercancel', finish);
    window.addEventListener('blur', finish);
    window.addEventListener('pointermove', move);
    return () => {
      window.removeEventListener('pointerup', finish);
      window.removeEventListener('pointercancel', finish);
      window.removeEventListener('blur', finish);
      window.removeEventListener('pointermove', move);
    };
  }, [panning, endPan, applyPanMove]);

  const handleTimeScaleZoom = useCallback((factor: number, cursorRatio: number) => {
    stopInertia();
    setFitAllTime(false);
    const next = zoomVisibleAtCursor(
      viewOriginRef.current,
      viewCountRef.current,
      cursorRatio,
      1,
      factor,
      primaryLenRef.current,
      zoomCapRef.current,
    );
    viewOriginRef.current = next.origin;
    viewCountRef.current = next.visible;
    setVisibleBars(next.visible);
    setViewOrigin(next.origin);
  }, []);

  useEffect(() => {
    const el = chartPanRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const host = candlePlotRef.current ?? el;
      const rect = host.getBoundingClientRect();
      const candle = showCandleRef.current;
      const padL = candle ? 52 : 0;
      const padR = candle ? 56 : 0;
      const padB = candle ? 28 : 0;
      const plotW = Math.max(rect.width - padL - padR, 1);
      const localX = e.clientX - rect.left - padL;
      const onPrice = candle && e.clientX >= rect.right - padR && e.clientY <= rect.bottom - padB;
      if (onPrice || e.shiftKey) {
        setPriceFitAll(false);
        setPriceScaleMul((m) => clampPriceScaleMul(m * Math.exp(-e.deltaY * 0.0012)));
        return;
      }
      if (Math.abs(e.deltaX) > Math.abs(e.deltaY)) {
        const next = panOriginByPixels(viewOriginRef.current, -e.deltaX, plotW, viewCountRef.current, primaryLenRef.current);
        viewOriginRef.current = next;
        setViewOrigin(next);
        return;
      }
      const factor = Math.exp(-e.deltaY * 0.0015);
      const next = zoomVisibleAtCursor(
        viewOriginRef.current,
        viewCountRef.current,
        Math.max(0, Math.min(plotW, localX)),
        plotW,
        factor,
        primaryLenRef.current,
        zoomCapRef.current,
      );
      setFitAllTime(false);
      viewOriginRef.current = next.origin;
      viewCountRef.current = next.visible;
      setVisibleBars(next.visible);
      setViewOrigin(next.origin);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [symbol]);

  const first = filteredOhlc[0]?.close ?? chartData[0]?.price ?? 0;
  const last = filteredOhlc[filteredOhlc.length - 1]?.close ?? chartData[chartData.length - 1]?.price ?? 0;
  const up = last >= first;
  const changePct = first ? ((last - first) / first) * 100 : 0;
  const stroke = up ? '#10b981' : '#f43f5e';

  const refresh = () => {
    load();
    if (!import.meta.env.PROD && symbol) {
      fetchChartAnalysis(symbol, rangeMeta.period)
        .then((points) => { if (points.length) setAnalysis(points); })
        .catch(() => setAnalysis([]));
    }
  };

  return (
    <div
      className={
        isFocus
          ? 'chart-focus-card bg-white dark:bg-slate-900 rounded-xl border border-slate-200/50 dark:border-slate-800/50 overflow-hidden flex flex-col min-h-0 h-full'
          : 'bg-white dark:bg-slate-900 rounded-3xl border border-slate-200/60 dark:border-slate-800/60 shadow-card dark:shadow-card-dark overflow-hidden'
      }
    >
      <div
        className={
          isFocus
            ? 'px-2 py-2 sm:px-3 border-b border-slate-200/60 dark:border-slate-800 flex items-center justify-between gap-2 flex-wrap shrink-0'
            : 'p-5 border-b border-slate-200/60 dark:border-slate-800 flex items-center justify-between gap-4 flex-wrap'
        }
      >
        <div className={`flex items-center gap-3 ${isFocus ? 'min-w-0' : ''}`}>
          {!isFocus && (
          <div className="w-10 h-10 bg-slate-100 dark:bg-slate-800 rounded-2xl flex items-center justify-center text-slate-500 dark:text-slate-400 shrink-0">
            {showTechnical ? <Activity size={18} /> : showCandle ? <CandleIcon size={18} /> : <LineIcon size={18} />}
          </div>
          )}
          <div className="min-w-0">
            <h3 className={`font-display font-black text-slate-900 dark:text-white tracking-tight ${isFocus ? 'text-sm sm:text-base truncate' : 'text-lg'}`}>
              {symbol} · {modeLabel}
            </h3>
            {(filteredOhlc.length > 1 || chartData.length > 1) && (
              <div className={`text-slate-400 flex items-center gap-2 flex-wrap ${isFocus ? 'text-[10px]' : 'text-xs'}`}>
                Rs. {rs(last)}{' '}
                <span className={`font-bold ${up ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-500'}`}>
                  {up ? '+' : ''}{changePct.toFixed(2)}% · {range}
                </span>
                {!isFocus && canPan && visibleRangeLabel && (
                  <span className="text-[10px] font-medium text-slate-400">{visibleRangeLabel}</span>
                )}
              </div>
            )}
          </div>
        </div>
        <div className={`flex items-center gap-1.5 flex-wrap ${isFocus ? 'justify-end' : 'gap-2'}`}>
          <div className="flex bg-slate-100 dark:bg-slate-800 rounded-xl p-1">
            {canCandle && (
              <button
                type="button"
                onClick={() => setMode('candle')}
                className={`px-2.5 py-1.5 rounded-lg text-[11px] font-bold transition-all ${mode === 'candle' ? 'bg-white dark:bg-slate-900 text-teal-600 dark:text-teal-400 shadow-sm' : 'text-slate-500'}`}
              >
                Candles
              </button>
            )}
            <button
              type="button"
              onClick={() => setMode('line')}
              className={`px-2.5 py-1.5 rounded-lg text-[11px] font-bold transition-all ${mode === 'line' ? 'bg-white dark:bg-slate-900 text-emerald-600 dark:text-emerald-400 shadow-sm' : 'text-slate-500'}`}
            >
              Line
            </button>
            <button
              type="button"
              onClick={() => setMode('technical')}
              className={`px-2.5 py-1.5 rounded-lg text-[11px] font-bold transition-all ${mode === 'technical' ? 'bg-white dark:bg-slate-900 text-purple-600 dark:text-purple-400 shadow-sm' : 'text-slate-500'}`}
            >
              BB + RSI
            </button>
          </div>
          {!isIntradayInterval(candleInterval) && (
            <button
              type="button"
              onClick={toggleSplitAdjusted}
              aria-pressed={splitAdjusted}
              title={splitAdjusted
                ? "Prices before a bonus or split are scaled to today's share count, so the ex-date doesn't look like a crash. Click to see the prices as traded."
                : 'Showing prices as traded. A bonus or split shows as a sudden drop. Click to adjust.'}
              className={`px-2.5 py-1.5 rounded-xl border text-[11px] font-bold shadow-sm ${splitAdjusted ? 'border-emerald-200 dark:border-emerald-500/30 bg-emerald-50 dark:bg-emerald-500/10 text-emerald-700 dark:text-emerald-300' : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-500'}`}
            >
              {splitAdjusted ? 'Split-adjusted' : 'As traded'}
            </button>
          )}
          <div className="flex items-center gap-1.5">
            <label className="sr-only" htmlFor="chart-candle-interval">Candle</label>
            <select
              id="chart-candle-interval"
              value={candleInterval}
              disabled={loading}
              onChange={(e) => selectInterval(e.target.value as CandleInterval)}
              className="px-2 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-[11px] font-bold text-slate-700 dark:text-slate-200 shadow-sm disabled:opacity-40"
              title="Candle size"
            >
              {CHART_INTERVALS.map((iv) => (
                <option key={iv} value={iv}>
                  {fmtInterval(iv)}
                </option>
              ))}
            </select>
            <label className="sr-only" htmlFor="chart-range-length">Length</label>
            <select
              id="chart-range-length"
              value={range}
              disabled={loading}
              onChange={(e) => selectRange(e.target.value)}
              className="px-2 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-[11px] font-bold text-slate-700 dark:text-slate-200 shadow-sm disabled:opacity-40"
              title="Chart length"
            >
              {(onIntraday ? INTRADAY_RANGES : RANGES).map((r) => (
                <option key={r.k} value={r.k}>
                  {r.k}
                </option>
              ))}
            </select>
          </div>
          <button type="button" className="sm:hidden px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-bold"
            aria-expanded={mobileToolsOpen} onClick={() => setMobileToolsOpen(v => !v)}>
            {mobileToolsOpen ? 'Hide tools' : 'Chart tools'}
          </button>
          <div className={`${mobileToolsOpen ? 'flex' : 'hidden sm:flex'} flex-wrap items-center gap-2 w-full sm:w-auto`}>
          {canZoom && (
            <AxisZoomControls
              axis="H"
              zoomIdx={fitAllTime || viewCount >= Math.min(primaryLen, FIT_ALL_MAX_BARS) - 0.5 ? 0 : viewCount <= Math.min(MIN_WINDOW, primaryLen) + 0.25 ? ZOOM_STEPS.length - 1 : 1}
              minIdx={0}
              maxIdx={ZOOM_STEPS.length - 1}
              label={fitAllTime ? 'All' : recentWindow > 0 && Math.abs(viewCount - recentWindow) < 0.75 ? '100%' : String(Math.round(viewCount))}
              isDefault={!fitAllTime && recentWindow > 0 && Math.abs(viewCount - recentWindow) < 0.75}
              onZoomIn={zoomIn}
              onZoomOut={zoomOut}
              onReset={resetZoom}
              onFitAll={fitAllTimeBars}
              fitAllActive={fitAllTime}
              fitAllDisabled={!fitAllTimeAllowed}
            />
          )}
          {showCandle && visibleOhlc.length >= 3 && (
            <AxisZoomControls
              axis="Y"
              zoomIdx={priceZoomIdx}
              minIdx={PRICE_ZOOM_MIN}
              maxIdx={PRICE_ZOOM_MAX}
              label={formatPriceZoomLabel(priceZoomIdx, priceFitAll, priceScaleMul)}
              isDefault={!priceZoomActive}
              onZoomIn={priceZoomIn}
              onZoomOut={priceZoomOut}
              onReset={resetPriceZoom}
              onFitAll={fitAllPrice}
            />
          )}
          {showCandle && visibleOhlc.length >= 3 && (
            <DrawToolsToolbar
              tool={drawTool}
              onToolChange={(t) => {
                setDrawTool(t);
                setDraftDrawing(null);
                if (t !== 'select') setSelectedDrawingId(null);
              }}
              drawingCount={drawings.length}
              hasSelection={!!selectedDrawingId}
              onDeleteSelected={() => {
                if (!selectedDrawingId) return;
                setDrawings((prev) => prev.filter((d) => d.id !== selectedDrawingId));
                setSelectedDrawingId(null);
              }}
              onClearAll={() => {
                setDrawings([]);
                setSelectedDrawingId(null);
                setDraftDrawing(null);
              }}
              disabled={loading}
            />
          )}
          <ChartSettingsPanel
            disabled={loading}
            rangeLabel={`${fmtInterval(candleInterval)} · ${range}`}
            layers={layers}
            awaisLayers={awaisLayers}
            momentumConfig={momentumConfig}
            autoTrendlines={autoTrendlines}
            chartExtras={chartExtras}
            onApply={(next) => {
              setLayers(next.layers);
              setAwaisLayers(next.awaisLayers);
              setMomentumConfig(next.momentumConfig);
              setAutoTrendlines(next.autoTrendlines);
              setChartExtras(next.chartExtras);
            }}
          />
          </div>
          <button onClick={refresh} disabled={loading} className="p-2 rounded-lg text-slate-400 hover:text-emerald-500 hover:bg-emerald-50 dark:hover:bg-emerald-500/10 transition-colors disabled:opacity-40" title="Refresh" aria-label="Refresh chart">
            <RefreshCw size={15} className={loading ? 'animate-spin text-emerald-500' : ''} aria-hidden />
          </button>
        </div>
      </div>

      {projectionAccess && <ProjectionControls enabled={projectionEnabled} onToggle={() => setProjectionEnabled(v => !v)} horizon={projectionHorizon} onHorizon={setProjectionHorizon} onRecenter={centerProjection} supported={projectionSupported} />}
      {projectionCalculating && <p role="status" className="px-3 py-2 text-xs text-slate-500">Checking candle patterns, indicators and historical performance…</p>}
      <div className={isFocus ? 'chart-focus-scroll p-1 sm:p-2 flex-1 min-h-0 overflow-auto' : 'p-4'}>
        {!loading && (showCandle || showTechnical || mode === 'line') && (
          <LayerToggleBar
            layers={layers}
            onToggle={toggleLayer}
            hasVolume={hasVolume}
            momentumLabel={(() => {
              const { active, total } = countMomentumEnabled(momentumConfig);
              if (active === 0) return 'Momentum';
              if (active === 1) return activeMomentumTypes(momentumConfig)[0];
              if (active === total) return 'All';
              return `${active}/${total}`;
            })()}
          />
        )}
        <div
          className={drawTool === 'pan' ? (panning ? 'cursor-grabbing touch-none' : 'cursor-crosshair touch-none') : ''}
          ref={chartPanRef}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
          onLostPointerCapture={onLostPointerCapture}
          onDoubleClick={() => {
            if (drawTool !== 'pan') return;
            resetZoom();
            resetPriceZoom();
          }}
        >
        {alertToast && (
          <div
            className={`absolute top-2 left-1/2 -translate-x-1/2 z-30 px-3 py-1.5 rounded-lg text-[11px] font-bold shadow-lg border ${
              alertToast.tone === 'ok'
                ? 'bg-emerald-50 border-emerald-200 text-emerald-700 dark:bg-emerald-500/15 dark:border-emerald-500/30 dark:text-emerald-300'
                : 'bg-rose-50 border-rose-200 text-rose-700 dark:bg-rose-500/15 dark:border-rose-500/30 dark:text-rose-300'
            }`}
          >
            {alertToast.text}
          </div>
        )}
        {alertDraftPrice != null && symbol && (
          <ChartAlertDialog
            symbol={symbol}
            price={alertDraftPrice}
            currentPrice={last || alertDraftPrice}
            onClose={() => setAlertDraftPrice(null)}
            onSaved={(msg) => setAlertToast({ tone: 'ok', text: msg })}
          />
        )}
        {showTechnical ? (
          loading && filteredAnalysis.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-28 text-slate-400">
              <Loader2 size={22} className="animate-spin mb-2 text-emerald-500" aria-hidden />
              <span className="text-xs font-medium">Loading price history for {symbol}…</span>
            </div>
          ) : filteredAnalysis.length < 2 ? (
            <p className="text-sm text-slate-500 dark:text-slate-400 text-center py-28">Not enough data for technical analysis.</p>
          ) : (
            <BollingerRsiChart
              points={visibleAnalysisWithVol}
              symbol={symbol || ''}
              layers={layers}
              momentumConfig={momentumConfig}
              hasVolume={hasVolume}
              hasMacd={hasMacd}
            />
          )
        ) : loading && filteredOhlc.length === 0 && chartData.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-28 text-slate-400">
            <Loader2 size={22} className="animate-spin mb-2 text-emerald-500" aria-hidden />
            <span className="text-xs font-medium">Loading OHLCV history for {symbol}…</span>
          </div>
        ) : err && loaded ? (
          <p className="text-sm text-slate-500 dark:text-slate-400 text-center py-28">{err}</p>
        ) : showCandle ? (
          <div className="space-y-1">
            <CandleChart
              bars={visibleOhlc}
              projection={projectionResult?.data}
              allBars={candleOhlc}
              viewStart={viewStart}
              viewportSlots={viewCount}
              originFrac={slice.frac}
              analysis={candleAnalysis}
              layers={layers}
              momentumConfig={momentumConfig}
              momentumSeries={momentumSeriesVisible}
              atrSeries={atrSeriesVisible}
              awaisLayers={awaisLayers}
              awaisData={awaisVisible}
              autoTrendlines={autoTrendlines}
              chartExtras={chartExtras}
              candleInterval={candleInterval}
              height={isFocus ? projectionResult?.data ? Math.min(focusCandleHeight, isPhone ? 320 : 480) : focusCandleHeight : isPhone ? 320 : CANDLE_CHART_HEIGHT}
              panning={panning}
              canPan={canPanChart && drawTool === 'pan'}
              priceZoomIdx={priceZoomIdx}
              pricePanOffset={pricePanOffset}
              priceFitAll={priceFitAll}
              priceScaleMul={priceScaleMul}
              onPriceScaleZoom={handlePriceScaleZoom}
              onPriceAxisReset={resetPriceZoom}
              onTimeScaleZoom={handleTimeScaleZoom}
              onTimeAxisReset={resetZoom}
              pricePanLimits={pricePanLimits}
              plotRef={candlePlotRef}
              drawTool={drawTool}
              drawings={drawings}
              draftDrawing={draftDrawing}
              selectedDrawingId={selectedDrawingId}
              onDrawingsChange={setDrawings}
              onDraftChange={setDraftDrawing}
              onSelectDrawing={setSelectedDrawingId}
              onAddAlert={handleAddAlert}
            />
            {!candleAnalysis.length && candleInterval === 'day' && visibleOhlc.length >= 3 && (
              <p className="text-[10px] text-slate-400 px-1">Not enough data for indicator overlays in this range.</p>
            )}
            {!candleAnalysis.length && (candleInterval === 'month' || candleInterval === 'week') && visibleOhlc.length >= 3 && (
              <p className="text-[10px] text-slate-400 px-1">
                Need more {candleInterval === 'week' ? 'weekly' : 'monthly'} bars for indicator overlays.
              </p>
            )}
          </div>
        ) : chartData.length < 2 && loaded ? (
          <p className="text-sm text-slate-500 dark:text-slate-400 text-center py-28">No price history available for {symbol}.</p>
        ) : (
          <div className="space-y-1">
            <div className="h-96 sm:h-[420px]">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={visibleChartData} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                  <defs>
                    <linearGradient id="scg" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor={stroke} stopOpacity={0.28} />
                      <stop offset="100%" stopColor={stroke} stopOpacity={0} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" strokeOpacity={0.4} vertical={false} />
                  <XAxis dataKey="label" ticks={lineXTickLabels} tick={{ fontSize: 10, fill: '#94a3b8', fontWeight: 600 }} axisLine={false} tickLine={false} minTickGap={88} />
                  <YAxis domain={['auto', 'auto']} tickFormatter={(v: number) => `${v}`} tick={{ fontSize: 10, fill: '#94a3b8', fontWeight: 600 }} axisLine={false} tickLine={false} width={44} />
                  <Tooltip
                    contentStyle={{ borderRadius: 12, border: '1px solid #e2e8f0', fontSize: 12, boxShadow: '0 8px 24px rgba(0,0,0,0.08)' }}
                    labelFormatter={(l) => l}
                    formatter={(v: any) => [`Rs. ${rs(Number(v))}`, 'Close']}
                  />
                  <Area type="monotone" dataKey="price" stroke={stroke} strokeWidth={2.5} fill="url(#scg)" dot={false} />
                  {awaisVisible &&
                    filteredOhlc.length >= 3 &&
                    countAwaisActiveLayers(awaisLayers).active > 0 && (
                      <Customized
                        component={(rechartsProps: Record<string, unknown>) => (
                          <LineAwaisRechartsLayer
                            {...(rechartsProps as Parameters<typeof LineAwaisRechartsLayer>[0])}
                            awaisData={awaisVisible}
                            awaisLayers={awaisLayers}
                            points={visibleChartData}
                          />
                        )}
                      />
                    )}
                </AreaChart>
              </ResponsiveContainer>
            </div>
            {layers.momentum && momentumVisibleBars.length >= 3 && (
              <LineMomentumPanel
                bars={momentumVisibleBars}
                config={momentumConfig}
                momentumSeries={momentumSeriesVisible}
                showVolume={layers.volume && hasVolume}
              />
            )}
            {layers.volume && hasVolume && visibleOhlc.length > 0 && (
              <LineVolumePanel bars={visibleOhlc} showVolumeSpike={chartExtras.volumeSpike} />
            )}
            {!filteredAnalysis.length && mode === 'line' && filteredLine.length < 3 && (
              <p className="text-[10px] text-slate-400 px-1">Not enough price history for indicator overlays.</p>
            )}
          </div>
        )}
        </div>
        {projectionAccess && projectionEnabled && projectionSupported && projectionResult && <ProjectionSummary result={projectionResult} />}
        {projectionAccess && symbol && <SavedChartProjections symbol={symbol} projection={projectionResult?.data ?? null} bars={ohlcIdentity === `${symbol}/day` ? ohlc : []} />}
        {!isFocus && !showTechnical && !showCandle && (
        <p className="text-[10px] text-slate-400 mt-2 px-1">
          {canCandle
            ? 'Daily candles with open, high, low, close and volume.'
            : 'Close-only price history for this chart.'}
        </p>
        )}
        {!isFocus && showCandle && canPanChart && (
          <p className="text-[10px] text-slate-400 mt-2 px-1">
            Drag to move through time · Scroll to zoom at the cursor · Drag the dates to zoom time · Drag the prices to zoom price · Shift+scroll zooms price · Double-click the chart to reset · Draw toolbar · Del removes selected
            {hasAnyPivot(awaisLayers) && ' · Y Targets fits pivot levels'}
            {canPanH && visibleRangeLabel ? ` · ${visibleRangeLabel}` : ''}
          </p>
        )}
        {!isFocus && !showCandle && canPan && (
          <p className="text-[10px] text-slate-400 mt-2 px-1">
            Drag to move through time · Scroll to zoom at the cursor · {visibleRangeLabel}
          </p>
        )}
      </div>
    </div>
  );
};
