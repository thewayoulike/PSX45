import { formatDatePK } from './dates';

/** [ex-date YYYY-MM-DD, shares after per share before], oldest first. */
export type AdjustmentEvent = [string, number];
export type AdjustmentFactors = Record<string, AdjustmentEvent[]>;

type Ohlc = { time: number; open: number; high: number; low: number; close: number; volume?: number | null };
type Point = { time: number; price: number };

const dayOf = (time: number) => formatDatePK(new Date(time > 1e12 ? time : time * 1000));
/** PSX moves are capped near 10% a day (Rs 1 minimum), with some room for the open. */
const withinBand = (price: number, reference: number) => Math.abs(price - reference) <= Math.max(reference * 0.105, 1.05);

/**
 * Factor to divide each bar's prices by, so prices before a bonus or split line up
 * with today's share count. An event counts only when the raw prices actually drop
 * by about the event's ratio on the ex-date (so already-adjusted data is left alone).
 */
export function adjustmentMultipliers(days: string[], ex: number[][], events: AdjustmentEvent[]): number[] {
  const mult = days.map(() => 1);
  for (const [exDate, factor] of events) {
    if (!(factor > 1)) continue;
    const i = days.findIndex(d => d >= exDate);
    if (i <= 0) continue; // event before the data starts, or after it ends
    const prevClose = ex[i - 1][1];
    const firstPrices = [ex[i][0], ex[i][1]].filter(p => p > 0);
    const looksRaw = firstPrices.some(p => withinBand(p, prevClose / factor));
    const looksAdjusted = firstPrices.some(p => withinBand(p, prevClose));
    // Small bonuses fit both readings; PSX's own history is raw, so adjust then too.
    if (!looksRaw && looksAdjusted) continue;
    if (!looksRaw && !looksAdjusted) continue;
    for (let j = 0; j < i; j++) mult[j] *= factor;
  }
  return mult;
}

/** Daily candles divided by bonus and split factors; volume scaled the other way. */
export function adjustBars<T extends Ohlc>(bars: T[], events: AdjustmentEvent[] | undefined): T[] {
  if (!events?.length || bars.length < 2) return bars;
  const days = bars.map(b => dayOf(b.time));
  const mult = adjustmentMultipliers(days, bars.map(b => [b.open, b.close]), events);
  if (mult.every(m => m === 1)) return bars;
  return bars.map((b, i) => mult[i] === 1 ? b : {
    ...b,
    open: b.open / mult[i], high: b.high / mult[i], low: b.low / mult[i], close: b.close / mult[i],
    ...(typeof b.volume === 'number' ? { volume: b.volume * mult[i] } : {}),
  });
}

/** Closing-price series divided by bonus and split factors. */
export function adjustPoints<T extends Point>(points: T[], events: AdjustmentEvent[] | undefined): T[] {
  if (!events?.length || points.length < 2) return points;
  const days = points.map(p => dayOf(p.time));
  const mult = adjustmentMultipliers(days, points.map(p => [p.price, p.price]), events);
  if (mult.every(m => m === 1)) return points;
  return points.map((p, i) => mult[i] === 1 ? p : { ...p, price: p.price / mult[i] });
}
