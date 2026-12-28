import { useEffect, useMemo, useRef, useState } from "react";
import * as echarts from "echarts";
import { ASOFS, useApi, type AsOf } from "../api";
import { Chart, Panel, Select, Status, Table, type Col } from "../components/ui";
import { albers, fmt, horizon, ok, ortho } from "../format";
import { axis, baseChart, COL, DIVERGE, RAMP, T } from "../theme";
import { usePublish } from "../screen";
import { usePhone } from "../mobile";

/* eslint-disable @typescript-eslint/no-explicit-any */
type Score = { n: number; r_ours: number; r_img: number; r_ndvi: number; rmse_ours: number; rmse_img: number; bias_ours: number };
type MapCounty = {
  fips: string; name: string; state: string; hist: Record<string, [number, number]>;
  acres_5y?: number; prod_5y?: number; share_5y?: number; scores: Partial<Record<AsOf, Score>>;
  matrix?: (number | null)[][]; matrix_n?: number; path: Record<string, [number | null, number, number, number | null]>;
};
type MapStatic = { matrix_vars: string[]; counties: MapCounty[]; note: string };
type AsofData = { ours: number; images?: number; push: Record<string, number>; x: Record<string, number> };
type YearCounty = { fips: string; trend: number; yield?: number; acres?: number; acres_src: "year" | "prior"; actual_gap?: number; a: Partial<Record<AsOf, AsofData>> };
type MapYear = { year: number; counties: YearCounty[] };
type Geo = { type: string; features: { properties: Record<string, string>; geometry: any }[] };

type Metric = { key: string; label: string; kind: "div" | "seq" | "divrev"; lim: number; unit: string; d: number; hint: string };
const METRICS: Metric[] = [
  { key: "r_ours", label: "TRACK RECORD r · OURS", kind: "div", lim: 1, unit: "", d: 2, hint: "Correlation of our predicted vs actual yield gap in this county, 15 test years" },
  { key: "r_img", label: "TRACK RECORD r · IMAGES", kind: "div", lim: 1, unit: "", d: 2, hint: "Same, images-only model" },
  { key: "prod_ours", label: "PRODUCTION · OUR ESTIMATE", kind: "seq", lim: 0, unit: "M bu", d: 1, hint: "Our yield forecast × harvested acres" },
  { key: "prod_img", label: "PRODUCTION · IMAGES ONLY", kind: "seq", lim: 0, unit: "M bu", d: 1, hint: "Images-only yield × harvested acres" },
  { key: "prod_actual", label: "PRODUCTION · USDA FINAL", kind: "seq", lim: 0, unit: "M bu", d: 1, hint: "USDA county yield × harvested acres" },
  { key: "capacity", label: "CAPACITY · 5-YR AVG PRODUCTION", kind: "seq", lim: 0, unit: "M bu", d: 1, hint: "Average production 2021–2025" },
  { key: "gap_ours", label: "OUR FORECAST VS TREND", kind: "div", lim: 40, unit: "bu/ac", d: 1, hint: "Predicted yield minus the county's trend" },
  { key: "gap_actual", label: "ACTUAL VS TREND", kind: "div", lim: 40, unit: "bu/ac", d: 1, hint: "Final yield minus the county's trend" },
  { key: "ndvi", label: "SATELLITE NDVI VS NORMAL", kind: "div", lim: 0.1, unit: "", d: 3, hint: "Last ~4 weeks of NDVI minus this county's normal" },
  { key: "heat", label: "JULY HEAT VS NORMAL", kind: "divrev", lim: 150, unit: "°C·d", d: 0, hint: "Degree-days above 30°C in July minus normal" },
  { key: "rain", label: "JULY RAIN VS NORMAL", kind: "div", lim: 80, unit: "mm", d: 0, hint: "July rain minus normal" },
  { key: "push_weather", label: "WEATHER PUSH", kind: "div", lim: 20, unit: "bu/ac", d: 1, hint: "How much weather moved our forecast" },
  { key: "push_images", label: "SATELLITE PUSH", kind: "div", lim: 20, unit: "bu/ac", d: 1, hint: "How much the images moved our forecast" },
];

const S = (v: unknown, d = 1) => fmt.signed(v, d);
const M_ = (v: number | null | undefined) => (ok(v) ? v / 1e6 : null);

function value(m: string, c: MapCounty | undefined, y: YearCounty | undefined, asof: AsOf): number | null {
  const a = y?.a[asof];
  const acres = y?.acres;
  switch (m) {
    case "r_ours": return c?.scores[asof]?.r_ours ?? null;
    case "r_img": return c?.scores[asof]?.r_img ?? null;
    case "prod_ours": return a && ok(acres) ? ((y!.trend + a.ours) * acres) / 1e6 : null;
    case "prod_img": return a && ok(a.images) && ok(acres) ? ((y!.trend + a.images) * acres) / 1e6 : null;
    case "prod_actual": return ok(y?.yield) && ok(acres) && y!.acres_src === "year" ? (y!.yield * acres) / 1e6 : null;
    case "capacity": return M_(c?.prod_5y);
    case "gap_ours": return a?.ours ?? null;
    case "gap_actual": return y?.actual_gap ?? null;
    case "ndvi": return a?.x.ndvi_recent_anom ?? null;
    case "heat": return a?.x.heat_07_anom ?? null;
    case "rain": return a?.x.rain_07_anom ?? null;
    case "push_weather": return a?.push.weather ?? null;
    case "push_images": return a?.push.images ?? null;
  }
  return null;
}

/* ------------------------------------------------------------------ geometry helpers */
let mapReady = false;
let stateLines: number[][][] = [];
let stateKeys: string[] = [];
function register(counties: Geo, states: Geo) {
  if (mapReady) return;
  const feats = [
    ...states.features.map((f) => ({ ...f, properties: { key: `S:${f.properties.name}`, name: f.properties.name } })),
    ...counties.features.map((f) => ({ ...f, properties: { key: f.properties.fips, name: f.properties.name } })),
  ];
  echarts.registerMap("corn_us", { type: "FeatureCollection", features: feats } as any);
  const rings: number[][][] = [];
  states.features.forEach((f) => {
    const g = f.geometry;
    const polys = g.type === "Polygon" ? [g.coordinates] : g.coordinates;
    polys.forEach((p: number[][][]) => p.forEach((ring) => rings.push(ring)));
  });
  stateLines = rings;
  stateKeys = feats.map((f) => f.properties.key);
  mapReady = true;
}

const GRATICULE = (() => {
  const out: number[][][] = [];
  for (let lon = -130; lon <= -60; lon += 10) { const l: number[][] = []; for (let lat = 20; lat <= 55; lat++) l.push([lon, lat]); out.push(l); }
  for (let lat = 20; lat <= 55; lat += 5) { const l: number[][] = []; for (let lon = -130; lon <= -60; lon++) l.push([lon, lat]); out.push(l); }
  return out;
})();

const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));

/* ------------------------------------------------------------------ main view */
export function MapView({ year, years, onYear }: { year: number; years: number[]; onYear: (y: number) => void }) {
  const st = useApi<MapStatic>("/api/map/counties");
  const yr = useApi<MapYear>(`/api/map/${year}`);
  const gc = useApi<Geo>("/api/geo/counties");
  const gs = useApi<Geo>("/api/geo/us_states");
  const [asof, setAsof] = useState<AsOf>("Aug 15");
  const [metric, setMetric] = useState("prod_ours");
  const [mode, setMode] = useState<"flat" | "globe">(() => (window.location.search.includes("globe") ? "globe" : "flat"));
  const [sel, setSel] = useState<string | null>("19169");
  const phone = usePhone();
  if (gc.data && gs.data) register(gc.data, gs.data);

  const byFips = useMemo(() => new Map((st.data?.counties ?? []).map((c) => [c.fips, c])), [st.data]);
  const yByFips = useMemo(() => new Map((yr.data?.counties ?? []).map((c) => [c.fips, c])), [yr.data]);
  const ready = mapReady && st.data && yr.data;

  const m = METRICS.find((x) => x.key === metric)!;
  usePublish({ asof, county: sel, metric, metric_label: m.label, mode });
  const header = (
    <section className="panel">
      <header className="panel-h">
        <span className="panel-tag">MAP</span>
        <span className="panel-title">US corn counties · {year} · as of</span>
        <span className="seg">{ASOFS.map((a) => <button key={a} className={`btn ${a === asof ? "go" : ""}`} onClick={() => setAsof(a)}>{a.toUpperCase()}</button>)}</span>
        <span className="panel-right">
          <Select value={metric} onChange={setMetric} options={METRICS.map((x) => ({ v: x.key, l: x.label }))} label="COLOUR BY" />
          <span className="seg">
            <button className={`btn ${mode === "flat" ? "go" : ""}`} onClick={() => setMode("flat")}>MAP</button>
            <button className={`btn ${mode === "globe" ? "go" : ""}`} onClick={() => setMode("globe")}>GLOBE</button>
          </span>
          <Select value={year} options={years.map((y) => ({ v: y, l: String(y) }))} onChange={onYear} label="YEAR" />
        </span>
      </header>
    </section>
  );

  if (!ready) return <div className="view">{header}<Status loading={!(st.error || yr.error || gc.error || gs.error)} error={st.error ?? yr.error ?? gc.error ?? gs.error} /></div>;
  const c = sel ? byFips.get(sel) : undefined;
  const y = sel ? yByFips.get(sel) : undefined;

  return (
    <div className="view">
      {header}
      <div className="grid g-mapv">
        <Panel tag="US" title={`${m.label}${m.unit ? ` (${m.unit})` : ""} · hover a county for details, click to pin`}
               right={<span className="hint">{phone ? "tap a county · card below" : mode === "globe" ? "drag to rotate · scroll to zoom" : "drag to pan · scroll to zoom"}</span>}>
          <UsMap st={st.data!} byFips={byFips} yByFips={yByFips} year={year} asof={asof} m={m} mode={mode} sel={sel} onPick={setSel} phone={phone} />
          <div className="hint pad">{m.hint}. Counties are the finest level USDA publishes yields for; the field-level pixels are on the SATELLITE screen (F3). Grey = no data.</div>
        </Panel>
        <Panel tag="CTY" title={c ? `${c.name}, ${c.state} · ${year} · ${asof}` : "Click a county"}
               right={c && <span className="hint">FIPS {c.fips}</span>}>
          {c && y ? <CountyCard c={c} y={y} year={year} asof={asof} vars={st.data!.matrix_vars} note={st.data!.note} />
                  : c ? <div className="status">NO {year} DATA FOR THIS COUNTY</div> : <div className="status">CLICK A COUNTY ON THE MAP</div>}
        </Panel>
      </div>
      <Panel tag="TOP" title={`Biggest corn counties (5-yr average production) · ${year} ${asof} · click to pin`}>
        <TopTable st={st.data!} yByFips={yByFips} asof={asof} sel={sel} onPick={setSel} />
      </Panel>
    </div>
  );
}

/* ------------------------------------------------------------------ the map / globe */
function UsMap({ st, byFips, yByFips, year, asof, m, mode, sel, onPick, phone }: {
  st: MapStatic; byFips: Map<string, MapCounty>; yByFips: Map<string, YearCounty>; year: number; asof: AsOf;
  m: Metric; mode: "flat" | "globe"; sel: string | null; onPick: (f: string) => void; phone: boolean;
}) {
  const el = useRef<HTMLDivElement>(null);
  const inst = useRef<echarts.ECharts | null>(null);
  const center = useRef<[number, number]>([-94, 40]);
  const pick = useRef(onPick);
  pick.current = onPick;

  const data = useMemo(() => st.counties.map((c) => {
    const v = value(m.key, c, yByFips.get(c.fips), asof);
    return { name: c.fips, value: v ?? NaN };
  }), [st, yByFips, m, asof]);
  // States outside the model: explicit dark background (otherwise ECharts paints them in its series colour).
  const background = useMemo(() => { const have = new Set(st.counties.map((c) => c.fips)); return stateKeys.filter((k) => !have.has(k)).map((k) => ({ name: k, value: NaN, itemStyle: { areaColor: "#121821", color: "#121821" },
                                                            emphasis: { itemStyle: { areaColor: "#1b2230" } } })); }, [st]);

  const seqMax = useMemo(() => {
    if (m.kind !== "seq") return m.lim;
    const v = data.map((d) => d.value).filter(ok).sort((a, b) => a - b);
    return v.length ? v[Math.floor(v.length * 0.98)] : 1;
  }, [data, m]);

  const option = useMemo(() => {
    const proj = mode === "globe" ? ortho(center.current) : albers;
    const colors = m.kind === "seq" ? ["#1d1608", ...RAMP] : m.kind === "divrev" ? [...DIVERGE].reverse() : DIVERGE;
    const text = m.kind === "seq" ? ["high", "low"] : m.kind === "divrev" ? ["hotter", "cooler"] : m.key.startsWith("r_") ? ["tracks well", "poorly"] : ["above", "below"];
    return {
      ...baseChart(),
      tooltip: { ...baseChart().tooltip, trigger: "item", enterable: false, confine: true,
                 formatter: (p: any) => tip(p.name, byFips, yByFips, year, asof) },
      visualMap: { type: "continuous", seriesIndex: 0, min: m.kind === "seq" ? 0 : -m.lim, max: m.kind === "seq" ? seqMax : m.lim,
                   calculable: true, orient: "horizontal", left: 10, bottom: 8, itemWidth: 10, itemHeight: phone ? 120 : 180, precision: m.d,
                   inRange: { color: colors }, outOfRange: { color: "#161b24" }, text, textStyle: { color: T.muted, fontSize: 10 } },
      geo: {
        map: "corn_us", nameProperty: "key", projection: proj, roam: phone ? false : mode === "globe" ? "scale" : true, scaleLimit: { min: 0.6, max: 14 },
        layoutCenter: ["50%", "50%"], layoutSize: mode === "globe" ? "88%" : "112%",
        itemStyle: { areaColor: "#141a24", borderColor: "#262f3d", borderWidth: 0.4 },
        emphasis: { label: { show: false }, itemStyle: { areaColor: T.amber } }, select: { disabled: true },
        label: { show: false }, tooltip: { show: false }, silent: false,
        regions: sel ? [{ name: sel, itemStyle: { borderColor: T.amber, borderWidth: 2 } }] : [],
      },
      series: [
        { type: "map", geoIndex: 0, data: [...background, ...data] },
        { id: "grat", type: "lines", coordinateSystem: "geo", polyline: true, silent: true, z: 1,
          lineStyle: { color: "#1f2733", width: 0.6, opacity: 1 }, data: GRATICULE.map((coords) => ({ coords })) },
        { id: "states", type: "lines", coordinateSystem: "geo", polyline: true, silent: true, z: 3,
          lineStyle: { color: "#6b7689", width: 0.8, opacity: 1 }, data: stateLines.map((coords) => ({ coords })) },
        { id: "limb", type: "lines", coordinateSystem: "geo", polyline: true, silent: true, z: 3,
          lineStyle: { color: T.amber, width: 1, opacity: 0.6 }, data: mode === "globe" ? [{ coords: horizon(center.current) }] : [] },
      ],
    };
  }, [byFips, yByFips, year, asof, m, mode, data, background, seqMax, sel, phone]);

  useEffect(() => {
    const c = echarts.init(el.current!, undefined, { renderer: "canvas" });
    inst.current = c;
    const ro = new ResizeObserver(() => c.resize());
    ro.observe(el.current!);
    let down: { x: number; y: number } | null = null, moved = false, raf = 0;
    c.on("click", (p: any) => { if (!moved && p.name && !String(p.name).startsWith("S:")) pick.current(p.name); });
    const zr = c.getZr();
    zr.on("mousedown", (e: any) => { down = { x: e.offsetX, y: e.offsetY }; moved = false; });
    zr.on("mouseup", () => { down = null; });
    zr.on("globalout", () => { down = null; });
    zr.on("mousemove", (e: any) => {
      if (!down) return;
      const dx = e.offsetX - down.x, dy = e.offsetY - down.y;
      if (Math.abs(dx) + Math.abs(dy) > 3) moved = true;
      if ((c as any).__cornMode !== "globe") return;
      down = { x: e.offsetX, y: e.offsetY };
      const zoom = ((c.getOption() as any).geo?.[0]?.zoom ?? 1) as number;
      const k = 70 / (el.current!.clientWidth * zoom);
      center.current = [clamp(center.current[0] - dx * k, -125, -67), clamp(center.current[1] + dy * k, 25, 50)];
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => c.setOption({ geo: { projection: ortho(center.current) },
                                                      series: [{ id: "limb", data: [{ coords: horizon(center.current) }] }] }));
    });
    return () => { ro.disconnect(); cancelAnimationFrame(raf); c.dispose(); inst.current = null; };
  }, []);

  useEffect(() => {
    const c = inst.current;
    if (!c) return;
    (c as any).__cornMode = mode;
    c.setOption(option, true);
  }, [option, mode]);

  return <div ref={el} className="map-canvas" style={{ width: "100%", background: "#000" }} />;
}

function tip(f: string, byFips: Map<string, MapCounty>, yByFips: Map<string, YearCounty>, year: number, asof: AsOf) {
  if (String(f).startsWith("S:")) return `${String(f).slice(2)}<br/><span style="color:${T.muted}">not a corn-model state</span>`;
  const c = byFips.get(f), y = yByFips.get(f), a = y?.a[asof];
  if (!c) return f;
  const L = (k: string, v: string) => `<tr><td style="color:${T.muted};padding-right:10px">${k}</td><td style="text-align:right">${v}</td></tr>`;
  const sc = c.scores[asof];
  const rows: string[] = [];
  rows.push(L("5-yr avg production", `${fmt.num(M_(c.prod_5y))} M bu · ${fmt.num(c.share_5y, 2)}% of all counties with USDA yields`));
  if (y) {
    rows.push(L(`Harvested acres${y.acres_src === "prior" ? " (prior yr)" : ""}`, ok(y.acres) ? Math.round(y.acres).toLocaleString() : "—"));
    rows.push(L("Trend yield", `${fmt.num(y.trend)} bu/ac`));
    if (a) {
      const oy = y.trend + a.ours;
      rows.push(L("Our forecast", `<b style="color:${COL.ours}">${fmt.num(oy)}</b> bu/ac → ${fmt.num(ok(y.acres) ? (oy * y.acres) / 1e6 : null)} M bu`));
      if (ok(a.images)) { const iy = y.trend + a.images; rows.push(L("Images only", `<span style="color:${COL.images}">${fmt.num(iy)}</span> bu/ac → ${fmt.num(ok(y.acres) ? (iy * y.acres) / 1e6 : null)} M bu`)); }
    }
    rows.push(L("USDA final", ok(y.yield) ? `${fmt.num(y.yield)} bu/ac → ${fmt.num(ok(y.acres) ? (y.yield * y.acres) / 1e6 : null)} M bu` : "not out yet"));
  }
  if (sc) rows.push(L("Track record 2011–25", `r ours ${fmt.r(sc.r_ours)} · images ${fmt.r(sc.r_img)} · miss ${fmt.num(sc.rmse_ours)} bu`));
  if (a) {
    rows.push(L("Satellite", `NDVI ${S(a.x.ndvi_recent_anom, 3)} vs normal → ${S(a.push.images)} bu`));
    rows.push(L("Weather", `July heat ${S(a.x.heat_07_anom, 0)} °C·d, rain ${S(a.x.rain_07_anom, 0)} mm → ${S(a.push.weather)} bu`));
    rows.push(L("Weekly report (state)", `${S(a.x.cond_anom, 0)} pts G/E → ${S(a.push.report)} bu`));
  }
  return `<b style="color:${T.amber}">${c.name}, ${c.state}</b> <span style="color:${T.muted}">${year} · ${asof}</span><table style="font-size:11px">${rows.join("")}</table>`;
}

/* ------------------------------------------------------------------ county card */
function reasoning(c: MapCounty, y: YearCounty, year: number, asof: AsOf): [string, string][] {
  const a = y.a[asof];
  if (!a) return [];
  const x = a.x, p = a.push, out: [string, string][] = [];
  if (ok(x.ndvi_recent_anom)) {
    const w = x.ndvi_recent_anom > 0.01 ? "greener" : x.ndvi_recent_anom < -0.01 ? "browner" : "about as green";
    out.push(["SATELLITE", `Corn fields read NDVI ${fmt.num(x.ndvi_recent, 3)} over the last ~4 weeks, ${S(x.ndvi_recent_anom, 3)} vs this county's normal (${w} than usual); season peak ${S(x.ndvi_peak_anom, 3)}. Images pushed the forecast ${S(p.images)} bu/ac.`]);
  }
  if (ok(x.cond_anom)) out.push([`WEEKLY REPORT (${c.state})`, `State crop rated ${S(x.cond_anom, 0)} pts good/excellent vs normal for the week. Pushed ${S(p.report)} bu/ac.`]);
  const wx: string[] = [];
  if (ok(x.heat_06_anom)) wx.push(`June heat ${S(x.heat_06_anom, 0)} °C·d and rain ${S(x.rain_06_anom, 0)} mm vs normal`);
  if (ok(x.heat_07)) wx.push(`July heat ${fmt.num(x.heat_07, 0)} degree-days above 30°C (${S(x.heat_07_anom, 0)}), rain ${fmt.num(x.rain_07, 0)} mm (${S(x.rain_07_anom, 0)}), dryness VPD ${fmt.num(x.vpd_07, 2)} kPa (${S(x.vpd_07_anom, 2)})`);
  if (ok(x.heat_08)) wx.push(`August heat ${S(x.heat_08_anom, 0)} °C·d, rain ${S(x.rain_08_anom, 0)} mm vs normal`);
  if (wx.length) {
    const verdict = p.weather < -3 ? "Weather hurt the crop" : p.weather > 3 ? "Weather helped the crop" : "Weather close to neutral";
    out.push(["WEATHER", `${wx.join("; ")}. ${verdict}: pushed ${S(p.weather)} bu/ac.`]);
  }
  out.push(["TOGETHER", `Effects the inputs have only in combination ${S(p.combined)} bu/ac; model offset in a normal year ${S(p.normal)}.`]);
  const oy = y.trend + a.ours, iy = ok(a.images) ? y.trend + a.images : null;
  const ac = ok(y.acres) ? y.acres : null;
  out.push(["FORECAST", `Trend ${fmt.num(y.trend)} → ${fmt.num(oy)} bu/ac (${S(a.ours)}).` + (ac ? ` × ${Math.round(ac).toLocaleString()} harvested acres${y.acres_src === "prior" ? " (last year's; this year's come out in February)" : ""} = ${fmt.num((oy * ac) / 1e6)} M bu. Images only: ${fmt.num(iy)} bu/ac = ${fmt.num(iy && (iy * ac) / 1e6)} M bu.` : "")]);
  if (ok(y.yield)) {
    const e = ((oy - y.yield) / y.yield) * 100, ei = iy ? ((iy - y.yield) / y.yield) * 100 : null;
    out.push(["OUTCOME", `USDA final ${fmt.num(y.yield)} bu/ac${ac ? ` = ${fmt.num((y.yield * ac) / 1e6)} M bu` : ""}. Our miss ${fmt.signedPct(e)}, images only ${fmt.signedPct(ei)}.`]);
  } else out.push(["OUTCOME", `County final not out yet (USDA county estimates, February ${year + 1}).`]);
  return out;
}

function CountyCard({ c, y, year, asof, vars, note }: { c: MapCounty; y: YearCounty; year: number; asof: AsOf; vars: string[]; note: string }) {
  const a = y.a[asof];
  const sc = c.scores[asof];
  const hist = useMemo(() => {
    const yrs = Object.keys(c.path).sort();
    const s = (name: string, i: number, color: string, extra: object = {}) => ({
      name, type: "line", data: yrs.map((k) => c.path[k][i]), color, symbol: "circle", symbolSize: 5, lineStyle: { width: 2 }, ...extra });
    return {
      ...baseChart(), grid: { left: 36, right: 8, top: 24, bottom: 20 },
      legend: { ...baseChart().legend, left: 0, right: "auto" },
      tooltip: { ...baseChart().tooltip, trigger: "axis", valueFormatter: (v: number) => fmt.num(v) },
      xAxis: axis({ type: "category", data: yrs.map((k) => k.slice(2)), boundaryGap: false }),
      yAxis: axis({ type: "value", scale: true }),
      series: [s("USDA final", 0, COL.final, { symbolSize: 7 }), s("Ours Aug 15", 2, COL.ours), s("Images", 3, COL.images),
               { name: "Trend", type: "line", data: yrs.map((k) => c.path[k][1]), color: COL.trend, symbol: "none", lineStyle: { width: 1, type: "dashed" } }],
    };
  }, [c]);
  const matrix = useMemo(() => {
    if (!c.matrix) return null;
    const data: any[] = [];
    c.matrix.forEach((row, i) => row.forEach((v, j) => data.push([j, i, ok(v) ? Number(v.toFixed(2)) : "-"])));
    return {
      ...baseChart(), grid: { left: 92, right: 6, top: 6, bottom: 56 },
      tooltip: { ...baseChart().tooltip, formatter: (p: any) => `${vars[p.value[1]]} × ${vars[p.value[0]]}: r ${fmt.r(p.value[2])}` },
      xAxis: axis({ type: "category", data: vars, axisLabel: { ...axis().axisLabel, rotate: 40, fontSize: 9, interval: 0 }, splitLine: { show: false } }),
      yAxis: axis({ type: "category", data: vars, inverse: true, axisLabel: { ...axis().axisLabel, fontSize: 9, interval: 0, color: T.text }, splitLine: { show: false } }),
      visualMap: { show: false, min: -1, max: 1, inRange: { color: DIVERGE } },
      series: [{ type: "heatmap", data, itemStyle: { borderColor: T.panel, borderWidth: 2 },
                 label: { show: true, color: T.text, fontSize: 9, formatter: (p: any) => (ok(p.value[2]) ? p.value[2].toFixed(2).replace("0.", ".") : "") } }],
    };
  }, [c, vars]);

  const oy = a ? y.trend + a.ours : null, iy = a && ok(a.images) ? y.trend + a.images : null, ac = y.acres;
  const pr = (v: number | null) => (ok(v) && ok(ac) ? fmt.num((v * ac) / 1e6) : "—");
  return (
    <div className="card">
      <div className="mini">
        <div><span>HARVESTED{y.acres_src === "prior" ? "*" : ""}</span><b>{ok(ac) ? `${(ac / 1e3).toFixed(1)}K ac` : "—"}</b></div>
        <div><span>5-YR AVG PROD</span><b>{fmt.num(M_(c.prod_5y))}M bu</b><i>{fmt.num(c.share_5y, 2)}% of US county total</i></div>
        <div><span>USDA FINAL</span><b>{fmt.num(y.yield)}</b><i>{pr(y.yield ?? null)}M bu</i></div>
        <div><span style={{ color: COL.ours }}>OURS</span><b>{fmt.num(oy)}</b><i>{pr(oy)}M bu</i></div>
        <div><span style={{ color: COL.images }}>IMAGES ONLY</span><b>{fmt.num(iy)}</b><i>{pr(iy)}M bu</i></div>
        <div><span>TREND</span><b>{fmt.num(y.trend)}</b><i>bu/acre</i></div>
      </div>
      <ol className="thoughts">
        {reasoning(c, y, year, asof).map(([k, v]) => <li key={k}><span className="th-k">{k}</span><span className="th-v">{v}</span></li>)}
      </ol>
      {a && <Pushes p={a.push} />}
      <div className="sub-h">YIELD HISTORY · BU/ACRE (forecast as of Aug 15, walk-forward)</div>
      <Chart option={hist} height={190} />
      <div className="sub-h">TRACK RECORD IN THIS COUNTY · 2011–2025</div>
      <table className="tbl">
        <thead><tr><th>AS OF</th><th className="r">YRS</th><th className="r">r OURS</th><th className="r">r IMAGES</th><th className="r">r RAW NDVI</th><th className="r">MISS bu</th><th className="r">MISS IMG</th><th className="r">BIAS</th></tr></thead>
        <tbody>{ASOFS.map((k) => { const s = c.scores[k]; return s ? (
          <tr key={k} className={k === asof ? "sel" : ""}><td>{k}</td><td className="r num">{s.n}</td><td className="r num">{fmt.r(s.r_ours)}</td><td className="r num">{fmt.r(s.r_img)}</td>
            <td className="r num">{fmt.r(s.r_ndvi)}</td><td className="r num">{fmt.num(s.rmse_ours)}</td><td className="r num">{fmt.num(s.rmse_img)}</td><td className="r num">{S(s.bias_ours)}</td></tr>) : null; })}</tbody>
      </table>
      {!sc && <div className="hint pad">Fewer than 5 test years with a USDA county yield.</div>}
      {matrix && <>
        <div className="sub-h">CORRELATION MATRIX · AUG 15 INPUTS VS YIELD GAP · {c.matrix_n} YEARS 2003–2025</div>
        <Chart option={matrix} height={250} />
      </>}
      <div className="hint pad">{note} With ~15–23 years per county, single-county correlations are noisy: |r| below ~0.4 can be chance. * acres from the previous year.</div>
    </div>
  );
}

function Pushes({ p }: { p: Record<string, number> }) {
  const items: [string, number][] = [["Satellite", p.images], ["Weekly report", p.report], ["Weather", p.weather], ["Together", p.combined], ["Model offset", p.normal]];
  const max = Math.max(5, ...items.map(([, v]) => Math.abs(v ?? 0)));
  return (
    <div className="pushes">
      {items.map(([k, v]) => (
        <div key={k} className="push">
          <span className="push-k">{k}</span>
          <span className="push-bar"><span className={v >= 0 ? "up" : "dn"} style={{ width: `${(Math.abs(v ?? 0) / max) * 50}%`, [v >= 0 ? "left" : "right"]: "50%" } as any} /></span>
          <span className="push-v num">{S(v)} bu</span>
        </div>
      ))}
    </div>
  );
}

/* ------------------------------------------------------------------ top counties */
type TRow = { fips: string; name: string; state: string; prod_5y: number | null; share: number | null; r_ours: number | null; r_img: number | null;
              ours: number | null; images: number | null; final: number | null; prod_ours: number | null; push_w: number | null };
function TopTable({ st, yByFips, asof, sel, onPick }: { st: MapStatic; yByFips: Map<string, YearCounty>; asof: AsOf; sel: string | null; onPick: (f: string) => void }) {
  const rows: TRow[] = useMemo(() => st.counties.filter((c) => ok(c.prod_5y)).sort((a, b) => (b.prod_5y ?? 0) - (a.prod_5y ?? 0)).slice(0, 60).map((c) => {
    const y = yByFips.get(c.fips), a = y?.a[asof];
    return { fips: c.fips, name: c.name, state: c.state, prod_5y: M_(c.prod_5y), share: c.share_5y ?? null,
             r_ours: c.scores[asof]?.r_ours ?? null, r_img: c.scores[asof]?.r_img ?? null,
             ours: a && y ? y.trend + a.ours : null, images: a && y && ok(a.images) ? y.trend + a.images : null, final: y?.yield ?? null,
             prod_ours: value("prod_ours", c, y, asof), push_w: a?.push.weather ?? null };
  }), [st, yByFips, asof]);
  const cols: Col<TRow>[] = [
    { key: "name", label: "COUNTY", fmt: (v, r) => <span className="amber">{v}, {r.state}</span> },
    { key: "prod_5y", label: "5Y PROD M bu", num: true, fmt: (v) => fmt.num(v) },
    { key: "share", label: "SHARE %", num: true, fmt: (v) => fmt.num(v, 2) },
    { key: "r_ours", label: "r OURS", num: true, fmt: (v) => fmt.r(v) },
    { key: "r_img", label: "r IMAGES", num: true, fmt: (v) => fmt.r(v) },
    { key: "ours", label: "OURS bu/ac", num: true, fmt: (v) => fmt.num(v) },
    { key: "images", label: "IMAGES", num: true, fmt: (v) => fmt.num(v) },
    { key: "final", label: "FINAL", num: true, fmt: (v) => fmt.num(v) },
    { key: "prod_ours", label: "OUR PROD M bu", num: true, fmt: (v) => fmt.num(v) },
    { key: "push_w", label: "WEATHER PUSH", num: true, fmt: (v) => S(v), cls: (v) => (ok(v) ? (v < -3 ? "neg" : v > 3 ? "pos" : "") : "") },
  ];
  return <Table cols={cols} rows={rows} rowKey={(r) => r.fips} onRow={(r) => onPick(r.fips)} selected={sel} maxHeight={330} />;
}
