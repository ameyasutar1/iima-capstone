import { useEffect, useState } from "react";

export const ASOFS = ["Aug 1", "Aug 15", "Sep 1"] as const;
export type AsOf = (typeof ASOFS)[number];
/** as-of label -> key suffix used in national.json ("Aug 15" -> "aug15"). */
export const SUF: Record<AsOf, string> = { "Aug 1": "aug1", "Aug 15": "aug15", "Sep 1": "sep1" };
/** The USDA report each as-of is compared with (the one already out, or due next). */
export const USDA_FOR: Record<AsOf, { key: string; label: string }> = {
  "Aug 1": { key: "usda_aug", label: "USDA Aug" },
  "Aug 15": { key: "usda_sep", label: "USDA Sep" },
  "Sep 1": { key: "usda_sep", label: "USDA Sep" },
};

export type Nat = { year: number; acres_note: string } & Record<string, number | null>;

export type Score = {
  asof: AsOf; model: string; r_gap: number; rmse_bu: number; rmse_pct: number; mape_pct: number;
  bias_pct: number; within5: number; years: number; direction: number;
};

export type Overview = {
  years: { year: number; final: number | null; forecast_sep1: number; usda_sep: number | null;
           gap_from_trend: number | null; headline: string }[];
  live: Nat;
  scores: Score[];
  built: string;
  notes: string[];
};

export type CountyCorr = { year: number; asof: AsOf; n: number; full: number; images: number;
                           ratings: number; raw_ndvi: number };
export type Correlation = {
  per_year: CountyCorr[];
  features: { asof: AsOf; feature: string; r: number; n: number }[];
  national: Score[];
  pooled_county: { asof: AsOf; full: number; images: number; raw_ndvi: number }[];
  note: string;
};

export type StateRow = { state: string; year: number; final: number | null; trend: number; ours: number;
                         images: number; usda_sep: number | null; counties: number };

export type Push = { images: number; report: number; weather: number; interaction: number; normal: number };
export type Step = {
  asof: AsOf; trend: number; forecast: number; prod: number; images_only: number; ratings_only: number;
  usda: number | null; usda_label: string; push: Push;
  inputs: Record<string, number | string | null>; thoughts: string[];
};
export type County = { fips: string; state: string; w: number; actual: number | null; yield: number | null }
  & Record<string, number | string | null>;
export type YearDoc = {
  year: number; national: Nat; steps: Step[]; counties: County[]; county_corr: CountyCorr[];
  states: StateRow[]; images: { ndvi?: string; anom?: string };
};

export type ImageMeta = {
  name: string; year: number; kind: "ndvi" | "anom"; composite: string; composite_start: string;
  usable_from: string; mask: string; range: [number, number]; palette: string[];
  baseline: string | null; bytes: number;
};

/** Session expired or never signed in: back to the server's login page, then here again. */
export function toLogin() {
  window.location.href = `/login?next=${encodeURIComponent(location.pathname + location.search)}`;
}

async function parse<T>(r: Response): Promise<T> {
  if (r.status === 401) { toLogin(); throw new Error("login required"); }
  if (!r.ok) {
    const body = await r.json().catch(() => ({ detail: r.statusText }));
    throw new Error(typeof body.detail === "string" ? body.detail : JSON.stringify(body.detail));
  }
  return r.json();
}

export const get = <T,>(path: string) => fetch(path).then((r) => parse<T>(r));

const cache = new Map<string, unknown>();

/** Fetch once per path and keep it for the session (switching views never refetches). */
export function useApi<T>(path: string | null) {
  const [state, set] = useState<{ data?: T; error?: string; loading: boolean }>(() =>
    path && cache.has(path) ? { data: cache.get(path) as T, loading: false } : { loading: !!path });
  useEffect(() => {
    if (!path) return;
    if (cache.has(path)) { set({ data: cache.get(path) as T, loading: false }); return; }
    let live = true;
    set((s) => ({ ...s, data: undefined, loading: true }));
    get<T>(path)
      .then((d) => { cache.set(path, d); if (live) set({ data: d, loading: false }); })
      .catch((e: Error) => live && set({ error: e.message, loading: false }));
    return () => { live = false; };
  }, [path]);
  return state;
}

export const imgUrl = (name: string) => `/api/images/${name}`;
