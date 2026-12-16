import type { ReactElement } from "react";

const WIDTH = 96;
const HEIGHT = 24;
/** Half the stroke plus a pixel, so the line never clips at the top or bottom edge. */
const PADDING = 2;
const STROKE = 1.5;
const DECIMALS = 2;
const round = (value: number): string => value.toFixed(DECIMALS).replace(/\.?0+$/u, "");

/** "x,y" points of a series scaled into the 96×24 box; all zeros give a flat line along the bottom. */
export function sparklinePoints(series: readonly number[]): string {
  const max = Math.max(0, ...series);
  const step = series.length > 1 ? WIDTH / (series.length - 1) : 0;
  const usable = HEIGHT - PADDING - PADDING;
  return series
    .map((value, index) => {
      const y = max === 0 ? HEIGHT - PADDING : HEIGHT - PADDING - (value / max) * usable;
      return round(index * step) + "," + round(y);
    })
    .join(" ");
}

/**
 * Seven-day sparkline of the Inicio cards (spec 021 FR-016): one muted currentColor polyline, no fill, no axes, hidden from
 * assistive technology (the card's accessible name carries the description) and hidden below 640 px.
 */
export function Sparkline({ series }: { readonly series: readonly number[] }): ReactElement {
  return (
    <svg aria-hidden="true" focusable="false" width={WIDTH} height={HEIGHT} viewBox={"0 0 " + String(WIDTH) + " " + String(HEIGHT)} className="hidden overflow-visible text-muted-foreground sm:block" data-sparkline="">
      <polyline points={sparklinePoints(series)} fill="none" stroke="currentColor" strokeWidth={STROKE} strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
