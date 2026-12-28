import { useEffect, useSyncExternalStore } from "react";

/** What is on screen right now: views publish their selections here, the AI panel reads them. */
export type Screen = {
  view: string; year?: number | null; asof?: string | null; county?: string | null; state?: string | null;
  metric?: string | null; metric_label?: string | null; mode?: string | null; kind?: string | null;
};

let cur: Screen = { view: "OVR" };
const subs = new Set<() => void>();

export function setScreen(patch: Partial<Screen>) {
  const next = { ...cur, ...patch };
  if (Object.keys(next).every((k) => next[k as keyof Screen] === cur[k as keyof Screen])) return;
  cur = next;
  subs.forEach((f) => f());
}

/** Which selections belong to which view (stale ones from another view are not sent). */
const OWN: Record<string, (keyof Screen)[]> = {
  YEAR: ["year", "asof", "metric"], IMG: ["year", "kind"], CORR: ["asof"], ACC: ["asof"], STATE: ["state"],
  MAP: ["year", "asof", "county", "metric", "metric_label", "mode"],
};
export function forView(s: Screen): Screen {
  const out: Screen = { view: s.view };
  for (const k of OWN[s.view] ?? []) (out as Record<string, unknown>)[k] = s[k];
  return out;
}

export function useScreen(): Screen {
  return useSyncExternalStore((f) => { subs.add(f); return () => subs.delete(f); }, () => cur);
}

/** Publish a view's selections (call in the view; re-runs when any value changes). */
export function usePublish(patch: Partial<Screen>) {
  const key = JSON.stringify(patch);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => setScreen(patch), [key]);
}
