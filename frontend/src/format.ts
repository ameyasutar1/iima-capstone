const DASH = "—";
export const ok = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

export const fmt = {
  num: (v: unknown, d = 1) => (ok(v) ? v.toFixed(d) : DASH),
  signed: (v: unknown, d = 1) => (ok(v) ? `${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(v).toFixed(d)}` : DASH),
  pct: (v: unknown, d = 1) => (ok(v) ? `${v.toFixed(d)}%` : DASH),
  signedPct: (v: unknown, d = 1) => (ok(v) ? `${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(v).toFixed(d)}%` : DASH),
  bn: (v: unknown, d = 2) => (ok(v) ? `${v.toFixed(d)}B` : DASH),
  r: (v: unknown) => (ok(v) ? v.toFixed(2) : DASH),
};

/** +/- class for green/red values; the sign is always printed too (never colour alone). */
export const signCls = (v: unknown) => (ok(v) ? (v > 0 ? "pos" : v < 0 ? "neg" : "") : "");

/** Miss in % of the final: (forecast - final) / final * 100. */
export const missPct = (f: unknown, final: unknown) =>
  ok(f) && ok(final) && final > 0 ? ((f - final) / final) * 100 : null;

export function pearson(xs: number[], ys: number[]) {
  const n = xs.length;
  if (n < 3) return NaN;
  const mx = xs.reduce((a, b) => a + b, 0) / n;
  const my = ys.reduce((a, b) => a + b, 0) / n;
  let sxy = 0, sxx = 0, syy = 0;
  for (let i = 0; i < n; i++) {
    sxy += (xs[i] - mx) * (ys[i] - my);
    sxx += (xs[i] - mx) ** 2;
    syy += (ys[i] - my) ** 2;
  }
  return sxy / Math.sqrt(sxx * syy);
}

/** Feature names in plain words. */
export const FEATURE_LABEL: Record<string, string> = {
  ndvi_recent_anom: "NDVI last 4 wks vs normal",
  ndvi_peak_anom: "NDVI season peak vs normal",
  ndvi_sd_anom: "NDVI patchiness vs normal",
  rain_06_anom: "June rain vs normal",
  heat_06_anom: "June heat >30°C vs normal",
  vpd_06_anom: "June dryness (VPD) vs normal",
  rain_07_anom: "July rain vs normal",
  heat_07_anom: "July heat >30°C vs normal",
  vpd_07_anom: "July dryness (VPD) vs normal",
  rain_08_anom: "August rain vs normal",
  heat_08_anom: "August heat >30°C vs normal",
  cond_anom: "Weekly report good/excellent vs normal",
};

/** Albers equal-area conic, the EPSG:5070 parameters the satellite PNGs use. */
const RAD = Math.PI / 180;
const P1 = 29.5 * RAD, P2 = 45.5 * RAD, P0 = 23 * RAD, L0 = -96 * RAD;
const N = (Math.sin(P1) + Math.sin(P2)) / 2;
const CC = Math.cos(P1) ** 2 + 2 * N * Math.sin(P1);
const R0 = Math.sqrt(CC - 2 * N * Math.sin(P0)) / N;
export const albers = {
  project: ([lon, lat]: number[]) => {
    const r = Math.sqrt(CC - 2 * N * Math.sin(lat * RAD)) / N;
    const t = N * (lon * RAD - L0);
    return [r * Math.sin(t) * 1000, -(R0 - r * Math.cos(t)) * 1000];
  },
  unproject: ([x, y]: number[]) => {
    const xx = x / 1000, yy = -y / 1000;
    const r = Math.sqrt(xx * xx + (R0 - yy) ** 2);
    const t = Math.atan2(xx, R0 - yy);
    return [(L0 + t / N) / RAD, Math.asin((CC - (r * N) ** 2) / (2 * N)) / RAD];
  },
};

/** Orthographic (globe) projection centred on [lon, lat]: a globe you rotate by moving the centre. */
export function ortho(c: [number, number]) {
  const l0 = c[0] * RAD, p0 = c[1] * RAD, sp0 = Math.sin(p0), cp0 = Math.cos(p0);
  return {
    project: ([lon, lat]: number[]) => {
      const l = lon * RAD - l0, p = lat * RAD;
      const x = Math.cos(p) * Math.sin(l);
      const y = cp0 * Math.sin(p) - sp0 * Math.cos(p) * Math.cos(l);
      return [x * 1000, -y * 1000];
    },
    unproject: ([X, Y]: number[]) => {
      const x = X / 1000, y = -Y / 1000, r = Math.hypot(x, y);
      if (r < 1e-12) return [c[0], c[1]];
      const cc = Math.asin(Math.min(1, r)), sc = Math.sin(cc), co = Math.cos(cc);
      const p = Math.asin(co * sp0 + (y * sc * cp0) / r);
      const l = l0 + Math.atan2(x * sc, r * co * cp0 - y * sc * sp0);
      return [l / RAD, p / RAD];
    },
  };
}

/** The globe's horizon (points 90° from the centre), as a lon/lat ring. */
export function horizon(c: [number, number]) {
  const l0 = c[0] * RAD, p0 = c[1] * RAD, pts: number[][] = [];
  for (let b = 0; b <= 360; b += 3) {
    const t = b * RAD, lat = Math.asin(Math.cos(p0) * Math.cos(t));
    const lon = l0 + Math.atan2(Math.sin(t) * Math.cos(p0), -Math.sin(p0) * Math.sin(lat));
    pts.push([lon / RAD, lat / RAD]);
  }
  return pts;
}
