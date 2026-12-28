// Bloomberg-style tokens. UI accents use the brand values; chart series use steps validated
// (dataviz validate_palette.js, dark mode, surface #11161F) for lightness band, chroma and
// colour-blind separation: benchmark + 4 series all pass; amber/benchmark also pass all-pairs.
export const T = {
  bg: "#000000",
  bg2: "#0A0E14",
  panel: "#11161F",
  border: "#262F3D",
  grid: "#1A212C",
  text: "#D7DEE8",
  muted: "#7D8796",
  amber: "#FF8000",
  green: "#00D26A",
  red: "#FF3B30",
  cyan: "#38BDF8",
};

export const SERIES = ["#E87400", "#EC4899", "#A3A300", "#8B5CF6"]; // max 4 series per chart
export const BENCH = "#0EA5E9"; // benchmark / secondary series (cyan, stepped into the dark band)
export const RAMP = ["#7A4300", "#9E5700", "#C26B00", "#E68000", "#FFA64D"]; // sequential, low -> high
export const NDVI_IMG = ["#8c510a", "#d8b365", "#f6e8c3", "#c7eae5", "#5ab4ac", "#01665e"]; // image palette

import { isPhone } from "./mobile";

export const MONO = '"JetBrains Mono", "IBM Plex Mono", ui-monospace, Menlo, monospace';

/* eslint-disable @typescript-eslint/no-explicit-any */
export const baseChart = (): any => ({
  animation: false,
  backgroundColor: "transparent",
  textStyle: { fontFamily: MONO, color: T.muted, fontSize: 10 },
  grid: { left: 56, right: 18, top: 26, bottom: 30 },
  tooltip: {
    backgroundColor: T.bg2,
    borderColor: T.border,
    borderWidth: 1,
    padding: [4, 6],
    textStyle: { color: T.text, fontFamily: MONO, fontSize: 11 },
    extraCssText: "border-radius:0;box-shadow:none;",
  },
  legend: {
    top: 0,
    right: 8,
    itemWidth: 14,
    itemHeight: 2,
    textStyle: { color: T.text, fontFamily: MONO, fontSize: 10 },
    ...(isPhone() ? { type: "scroll", left: 4, right: 4, width: "94%", pageIconColor: T.amber, pageIconInactiveColor: T.border, pageIconSize: 10,
                      pageTextStyle: { color: T.muted, fontFamily: MONO, fontSize: 9 } } : {}),
  },
});

export const axis = (extra: any = {}): any => ({
  axisLine: { lineStyle: { color: T.border } },
  axisTick: { show: false },
  axisLabel: { color: T.muted, fontFamily: MONO, fontSize: 10 },
  splitLine: { lineStyle: { color: T.grid } },
  nameTextStyle: { color: T.muted, fontFamily: MONO, fontSize: 10 },
  ...extra,
});

/** Line-end label in text ink (never the series colour). */
export const endLabel = (text: string) => ({
  show: true,
  formatter: text,
  color: T.text,
  fontFamily: MONO,
  fontSize: 10,
  distance: 4,
});

/** Spread overlapping line-end labels vertically. */
export const labelLayout = { moveOverlap: "shiftY" };

/** Fixed identity per series across every CORN view (colour follows the entity, never its rank). */
export const COL = {
  final: T.text,       // USDA final (the yardstick)
  ours: SERIES[0],     // full model: images + weekly report + weather
  images: SERIES[1],   // satellite images only
  ratings: SERIES[2],  // weekly crop-condition report only
  usda: BENCH,         // USDA monthly report
  trend: T.muted,      // trend line, dashed
};
/** Diverging, dark neutral midpoint: below normal (warm) <- 0 -> above normal (cool). */
export const DIVERGE = ["#ff6a4d", "#b8513f", "#2a303b", "#3f7fb0", "#5ab0f0"];
