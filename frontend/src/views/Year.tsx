import { useMemo, useState } from "react";
import * as echarts from "echarts";
import { ASOFS, imgUrl, SUF, useApi, type AsOf, type ImageMeta, type StateRow, type Step, type YearDoc } from "../api";
import { Chart, Panel, Select, Stat, Status, Table, type Col } from "../components/ui";
import { albers, fmt, missPct, ok, pearson, signCls } from "../format";
import { axis, baseChart, COL, DIVERGE, T } from "../theme";
import { usePublish } from "../screen";
import { isPhone } from "../mobile";

/* eslint-disable @typescript-eslint/no-explicit-any */
type Geo = { type: string; features: { properties: { fips: string; name: string; state: string } }[] };

let mapReady = false;
const countyName = new Map<string, string>();
function registerCounties(geo: Geo) {
  if (mapReady) return;
  echarts.registerMap("corn_counties", geo as any);
  geo.features.forEach((f) => countyName.set(f.properties.fips, f.properties.name));
  mapReady = true;
}

const DRIVERS: { key: keyof Step["push"]; label: string }[] = [
  { key: "normal", label: "Model offset" },
  { key: "images", label: "Satellite" },
  { key: "report", label: "Weekly report" },
  { key: "weather", label: "Weather" },
  { key: "interaction", label: "Combined" },
];

// Approximate USDA release days (Crop Production ~10-12th of the month; Annual ~Jan 12).
const USDA_DAYS: [string, string, string][] = [
  ["usda_aug", "08-11", "USDA Aug"], ["usda_sep", "09-11", "USDA Sep"],
  ["usda_oct", "10-10", "USDA Oct"], ["usda_nov", "11-09", "USDA Nov"],
];
const ASOF_DAY: Record<AsOf, string> = { "Aug 1": "08-01", "Aug 15": "08-15", "Sep 1": "09-01" };

export function Year({ year, years, onYear }: { year: number; years: number[]; onYear: (y: number) => void }) {
  const doc = useApi<YearDoc>(`/api/years/${year}`);
  const geo = useApi<Geo>("/api/geo/counties");
  const imgs = useApi<ImageMeta[]>("/api/images");
  const [asof, setAsof] = useState<AsOf>("Aug 15");
  const [metric, setMetric] = useState<"actual" | "ours" | "images" | "ndvi">("ours");
  usePublish({ asof, metric });
  if (geo.data) registerCounties(geo.data);

  const i = years.indexOf(year);
  const nav = (
    <span className="panel-right">
      <button className="btn" disabled={i <= 0} onClick={() => onYear(years[i - 1])}>◀ {years[i - 1] ?? ""}</button>
      <Select value={year} options={years.map((y) => ({ v: y, l: String(y) }))} onChange={onYear} />
      <button className="btn" disabled={i >= years.length - 1} onClick={() => onYear(years[i + 1])}>{years[i + 1] ?? ""} ▶</button>
    </span>
  );
  const asofPick = (
    <span className="seg">
      {ASOFS.map((a) => <button key={a} className={`btn ${a === asof ? "go" : ""}`} onClick={() => setAsof(a)}>{a.toUpperCase()}</button>)}
    </span>
  );

  if (!doc.data) return <div className="view"><Status loading={doc.loading} error={doc.error} /></div>;
  const d = doc.data;
  const n = d.national;
  const step = d.steps.find((s) => s.asof === asof)!;
  const suf = SUF[asof];
  const final = n.final;

  return (
    <div className="view">
      <section className="panel">
        <header className="panel-h">
          <span className="panel-tag">{year}</span>
          <span className="panel-title">How the {year} corn forecast was made · as of</span>
          {asofPick}
          {nav}
        </header>
      </section>

      <div className="stats">
        <Stat label="USDA final" value={fmt.num(final)} sub={ok(final) ? `bu/ac · ${fmt.bn(n.prod_final)} bu` : "not out yet"} />
        <Stat label={`Ours ${asof}`} value={fmt.num(step.forecast)} sub={`miss ${fmt.signedPct(missPct(step.forecast, final))} · ${fmt.bn(step.prod)} bu`}
              subCls={signCls(-Math.abs(missPct(step.forecast, final) ?? 0))} />
        <Stat label={`Images only ${asof}`} value={fmt.num(step.images_only)} sub={`miss ${fmt.signedPct(missPct(step.images_only, final))} · ${fmt.bn(n[`prod_images_${suf}`])} bu`} />
        <Stat label={step.usda_label} value={fmt.num(step.usda)} sub={`miss ${fmt.signedPct(missPct(step.usda, final))}`} />
        <Stat label="Trend" value={fmt.num(step.trend)} sub={`final ${fmt.signed(ok(final) ? final - step.trend : null)} vs trend`}
              subCls={signCls(ok(final) ? final - step.trend : null)} />
        <Stat label="Harvested acres" value={`${fmt.num(n.harvested_mac, 1)}M`} sub={n.acres_note} />
      </div>

      <div className="grid g-year">
        <Panel tag="WHY" title={`Thought process · ${asof}`}>
          <Thoughts step={step} />
        </Panel>
        <Panel tag="PUSH" title={`What moved the forecast from trend · ${asof} (bu/acre)`}>
          <Waterfall step={step} final={final} />
        </Panel>
        <Panel tag="TIME" title="Forecast through the season vs USDA reports">
          <Timeline doc={d} />
        </Panel>
      </div>

      <div className="grid g-img2">
        {(["ndvi", "anom"] as const).map((k) => {
          const name = d.images[k];
          const m = imgs.data?.find((x) => x.name === name);
          return (
            <Panel key={k} tag="SAT" title={k === "ndvi" ? `Satellite: corn-field greenness, Corn Belt, late July ${year}` : `Satellite: greenness vs earlier years, late July ${year}`}
                   right={m && <span className="hint">MODIS {m.composite.replace(/_/g, "-")} · usable {m.usable_from}</span>}>
              {name && m ? (
                <>
                  <div className="sat"><img src={imgUrl(name)} alt={`${k} ${year}`} /></div>
                  <ImgLegend m={m} />
                </>
              ) : <div className="status">{imgs.loading ? "LOADING…" : "IMAGE NOT DOWNLOADED YET"}</div>}
            </Panel>
          );
        })}
      </div>

      <div className="grid g-map">
        <Panel tag="MAP" title={`Counties · ${metricLabel(metric)} · ${asof}`}
               right={<Select value={metric} onChange={setMetric} options={[
                 { v: "ours", l: "OUR GAP" }, { v: "images", l: "IMAGES GAP" }, { v: "actual", l: "ACTUAL GAP" }, { v: "ndvi", l: "NDVI ANOM" }]} />}>
          {mapReady ? <CountyMap doc={d} asof={asof} metric={metric} /> : <Status loading={geo.loading} error={geo.error} />}
        </Panel>
        <Panel tag="CORR" title={`Each county: predicted vs actual gap from trend · ${asof}`}>
          <CountyScatter doc={d} asof={asof} />
        </Panel>
      </div>

      <div className="grid g-two">
        <Panel tag="IN" title={`Inputs the model saw · ${asof}`}>
          <Inputs step={step} />
        </Panel>
        <Panel tag="ST" title={`States · forecast on Aug 15 vs USDA (bu/acre)`}>
          <States rows={d.states} />
        </Panel>
      </div>
    </div>
  );
}

const metricLabel = (m: string) => ({ actual: "actual yield gap from trend", ours: "our predicted gap", images: "images-only predicted gap", ndvi: "NDVI vs normal" } as Record<string, string>)[m];

/* ------------------------------------------------------------------ thoughts */
function Thoughts({ step }: { step: Step }) {
  return (
    <ol className="thoughts">
      {step.thoughts.map((t, k) => {
        const m = t.match(/^([A-Z ]+?)(\s*\([^)]*\))?:\s*(.*)$/);
        return (
          <li key={k}>
            <span className="th-k">{m ? m[1] + (m[2] ?? "") : `${k + 1}`}</span>
            <span className="th-v">{m ? m[3] : t}</span>
          </li>
        );
      })}
    </ol>
  );
}

/* ------------------------------------------------------------------ driver waterfall */
function Waterfall({ step, final }: { step: Step; final: number | null }) {
  const option = useMemo(() => {
    const cats = ["Trend", ...DRIVERS.map((x) => x.label), "Forecast"];
    let run = step.trend;
    const base: (number | string)[] = [0], up: (number | string)[] = [step.trend], down: (number | string)[] = ["-"];
    DRIVERS.forEach(({ key }) => {
      const v = step.push[key] ?? 0;
      const lo = v >= 0 ? run : run + v;
      base.push(lo);
      up.push(v >= 0 ? v : "-");
      down.push(v < 0 ? -v : "-");
      run += v;
    });
    base.push(0); up.push(step.forecast); down.push("-");
    const vals = [step.trend, ...DRIVERS.map((x) => step.push[x.key] ?? 0), step.forecast];
    const all = [step.trend, step.forecast, ...(ok(final) ? [final] : [])];
    let lo = Math.min(...all), r2 = step.trend;
    DRIVERS.forEach(({ key }) => { r2 += step.push[key] ?? 0; lo = Math.min(lo, r2); });
    const min = Math.floor((lo - 8) / 10) * 10;
    const lbl = (k: number) => (k === 0 || k === cats.length - 1 ? fmt.num(vals[k]) : fmt.signed(vals[k]));
    return {
      ...baseChart(),
      grid: { left: 40, right: 12, top: 16, bottom: isPhone() ? 62 : 34 },
      tooltip: { ...baseChart().tooltip, trigger: "axis", axisPointer: { type: "shadow" },
                 formatter: (ps: any[]) => `${ps[0].name}: ${lbl(ps[0].dataIndex)} bu/ac` },
      xAxis: axis({ type: "category", data: cats, axisLabel: { ...axis().axisLabel, interval: 0, fontSize: 9, rotate: isPhone() ? 40 : 0 } }),
      yAxis: axis({ type: "value", min }),
      series: [
        { type: "bar", stack: "w", data: base.map((b, k) => (k === 0 || k === cats.length - 1 ? min : b)), itemStyle: { color: "transparent" }, silent: true },
        { type: "bar", stack: "w", barWidth: "56%",
          data: up.map((v, k) => (v === "-" ? "-" : k === 0 || k === cats.length - 1 ? (v as number) - min : v)),
          itemStyle: { color: (p: any) => (p.dataIndex === 0 ? T.muted : p.dataIndex === cats.length - 1 ? COL.ours : DIVERGE[4]) },
          label: { show: true, position: "top", color: T.text, fontSize: 10, formatter: (p: any) => lbl(p.dataIndex) } },
        { type: "bar", stack: "w", data: down, itemStyle: { color: DIVERGE[0] },
          label: { show: true, position: "bottom", color: T.text, fontSize: 10, formatter: (p: any) => lbl(p.dataIndex) },
          markLine: ok(final) ? { symbol: "none", silent: true, lineStyle: { color: COL.final, type: "solid", width: 1 },
                                  label: { color: T.text, formatter: `final ${fmt.num(final)}`, position: "insideEndTop", fontSize: 10 },
                                  data: [{ yAxis: final }] } : undefined },
      ],
    };
  }, [step, final]);
  return (
    <>
      <Chart option={option} height={250} />
      <div className="hint pad">
        Each bar is the change in the forecast when that group of inputs is set back to normal (model refit each year on earlier years only).
        "Combined" is what the groups do together beyond their separate effects. Blue = pushed up, red = pushed down.
      </div>
    </>
  );
}

/* ------------------------------------------------------------------ season timeline */
function Timeline({ doc }: { doc: YearDoc }) {
  const option = useMemo(() => {
    const y = doc.year, n = doc.national;
    const t = (md: string) => `${y}-${md}`;
    const pts = (pick: (s: Step) => number) => doc.steps.map((s) => [t(ASOF_DAY[s.asof]), pick(s)]);
    const usda = USDA_DAYS.filter(([k]) => ok(n[k])).map(([k, md]) => [t(md), n[k]]);
    const marks: any[] = [{ yAxis: n.trend, lineStyle: { color: COL.trend, type: "dashed" }, label: { formatter: `trend ${fmt.num(n.trend)}`, color: T.muted } }];
    if (ok(n.final)) marks.push({ yAxis: n.final, lineStyle: { color: COL.final, type: "solid" }, label: { formatter: `final ${fmt.num(n.final)}`, color: T.text } });
    const ser = (name: string, data: any[], color: string, extra: object = {}) => ({
      name, type: "line", data, color, symbol: "circle", symbolSize: 8, lineStyle: { width: 2 }, ...extra });
    return {
      ...baseChart(),
      grid: { left: 40, right: 70, top: 28, bottom: 24 },
      tooltip: { ...baseChart().tooltip, trigger: "item",
                 formatter: (p: any) => `${p.seriesName} · ${String(p.value[0]).slice(5)}<br/>${fmt.num(p.value[1])} bu/ac` },
      legend: { ...baseChart().legend, left: 0, right: "auto" },
      xAxis: axis({ type: "time", min: t("07-25"), max: t("11-15"),
                    splitNumber: 4, axisLabel: { ...axis().axisLabel, formatter: "{MMM} {d}", hideOverlap: true }, splitLine: { show: false } }),
      yAxis: axis({ type: "value", scale: true }),
      series: [
        ser("Ours", pts((s) => s.forecast), COL.ours, { markLine: { symbol: "none", silent: true, label: { position: "end", fontSize: 10 }, data: marks } }),
        ser("Images only", pts((s) => s.images_only), COL.images),
        ser("Report only", pts((s) => s.ratings_only), COL.ratings, { lineStyle: { width: 1 } }),
        ser("USDA reports", usda, COL.usda, { symbol: "rect" }),
      ],
    };
  }, [doc]);
  return (
    <>
      <Chart option={option} height={250} />
      <div className="hint pad">Our dates are when the inputs were available; USDA dates are approximate report days.</div>
    </>
  );
}

/* ------------------------------------------------------------------ satellite legend */
function ImgLegend({ m }: { m: ImageMeta }) {
  const [lo, hi] = m.range;
  const grad = `linear-gradient(90deg, ${m.palette.join(", ")})`;
  return (
    <div className="legend-ndvi">
      <span className="num">{m.kind === "anom" ? fmt.signed(lo, 2) : lo.toFixed(2)}</span>
      <span className="grad" style={{ background: grad }} />
      <span className="num">{m.kind === "anom" ? fmt.signed(hi, 2) : hi.toFixed(2)}</span>
      <span>{m.kind === "anom" ? `NDVI minus ${m.baseline}` : "NDVI (browner = weaker crop, greener = stronger)"}</span>
      <span className="muted" title={m.mask}>· mask: likely-corn fields from earlier-year CDL</span>
    </div>
  );
}

/* ------------------------------------------------------------------ county map */
function CountyMap({ doc, asof, metric }: { doc: YearDoc; asof: AsOf; metric: string }) {
  const option = useMemo(() => {
    const suf = SUF[asof];
    const key = metric === "actual" ? "actual" : `${metric}_${suf}`;
    const isNdvi = metric === "ndvi";
    const data = doc.counties.filter((c) => ok(c[key])).map((c) => ({ name: c.fips, value: c[key] as number }));
    const lim = isNdvi ? 0.1 : 40;
    return {
      ...baseChart(),
      tooltip: { ...baseChart().tooltip, trigger: "item",
                 formatter: (p: any) => {
                   const c = doc.counties.find((x) => x.fips === p.name);
                   if (!c) return `${countyName.get(p.name) ?? p.name}: no data`;
                   return `${countyName.get(p.name) ?? p.name}, ${c.state}<br/>${metricLabel(metric)}: ${isNdvi ? fmt.signed(p.value, 3) : fmt.signed(p.value)}`
                     + `<br/>final yield ${fmt.num(c.yield)} bu/ac`;
                 } },
      visualMap: { type: "continuous", min: -lim, max: lim, calculable: false, orient: "horizontal", left: 8, bottom: 4,
                   itemWidth: 10, itemHeight: 140, inRange: { color: DIVERGE }, textStyle: { color: T.muted, fontSize: 10 },
                   text: [isNdvi ? "greener" : "above trend", isNdvi ? "browner" : "below trend"],
                   formatter: (v: number) => (isNdvi ? fmt.signed(v, 2) : fmt.signed(v, 0)) },
      series: [{
        type: "map", map: "corn_counties", nameProperty: "fips", projection: albers, roam: !isPhone(), showLegendSymbol: false,
        data, itemStyle: { areaColor: "#161b24", borderColor: "#000", borderWidth: 0.3 },
        emphasis: { label: { show: false }, itemStyle: { areaColor: T.amber } }, select: { disabled: true },
        layoutCenter: ["50%", "48%"], layoutSize: "100%",
      }],
    };
  }, [doc, asof, metric]);
  return (
    <>
      <Chart option={option} height={isPhone() ? 300 : 430} />
      <div className="hint pad">Gap = county yield minus its own trend, bu/acre. {isPhone() ? "Tap a county for its numbers." : "Scroll to zoom, drag to pan."}</div>
    </>
  );
}

/* ------------------------------------------------------------------ county scatter */
function CountyScatter({ doc, asof }: { doc: YearDoc; asof: AsOf }) {
  const suf = SUF[asof];
  const { option, rO, rI, rN, n } = useMemo(() => {
    const pairs = (k: string) => doc.counties.filter((c) => ok(c.actual) && ok(c[k])).map((c) => [c[k] as number, c.actual as number, c.fips]);
    const po = pairs(`ours_${suf}`), pi = pairs(`images_${suf}`), pn = pairs(`ndvi_${suf}`);
    const r = (p: any[]) => pearson(p.map((x) => x[0]), p.map((x) => x[1]));
    const opt = {
      ...baseChart(),
      grid: { left: 44, right: 16, top: 26, bottom: 36 },
      legend: { ...baseChart().legend, left: 0, right: "auto" },
      tooltip: { ...baseChart().tooltip, trigger: "item",
                 formatter: (p: any) => `${countyName.get(p.value[2]) ?? p.value[2]}<br/>${p.seriesName}: ${fmt.signed(p.value[0])}<br/>actual: ${fmt.signed(p.value[1])}` },
      xAxis: axis({ type: "value", name: "predicted gap from trend (bu/ac)", nameLocation: "middle", nameGap: 22, min: -80, max: 60 }),
      yAxis: axis({ type: "value", name: "actual gap", min: -100, max: 60 }),
      series: [
        { name: "Images only", type: "scatter", data: pi, color: COL.images, symbolSize: 4, itemStyle: { opacity: 0.55 } },
        { name: "Ours", type: "scatter", data: po, color: COL.ours, symbolSize: 4, itemStyle: { opacity: 0.7 },
          markLine: { symbol: "none", silent: true, lineStyle: { color: T.muted, type: "dashed" }, label: { show: false },
                      data: [[{ coord: [-80, -80] }, { coord: [60, 60] }]] } },
      ],
    };
    return { option: opt, rO: r(po), rI: r(pi), rN: r(pn), n: po.length };
  }, [doc, suf]);
  if (!n) return <div className="status">NO COUNTY ACTUALS YET (USDA county yields for {doc.year} come out in February)</div>;
  return (
    <>
      <Chart option={option} height={360} />
      <table className="kv"><tbody>
        <tr><th>COUNTIES</th><td className="num">{n}</td><th>r OURS</th><td className="num">{fmt.r(rO)}</td></tr>
        <tr><th>r IMAGES</th><td className="num">{fmt.r(rI)}</td><th>r RAW NDVI</th><td className="num">{fmt.r(rN)}</td></tr>
      </tbody></table>
      <div className="hint pad">r = correlation across counties within {doc.year}. Dashed line = perfect forecast.</div>
    </>
  );
}

/* ------------------------------------------------------------------ inputs */
const INPUTS: { key: string; label: string; d: number; unit: string }[] = [
  { key: "ndvi_recent", label: "NDVI, last ~4 weeks", d: 3, unit: "" },
  { key: "ndvi_peak", label: "NDVI, season peak so far", d: 3, unit: "" },
  { key: "ndvi_sd", label: "NDVI patchiness (sd)", d: 3, unit: "" },
  { key: "ge", label: "Weekly report good/excellent", d: 0, unit: "%" },
  { key: "heat_06", label: "June heat >30°C", d: 0, unit: "°C·d" },
  { key: "rain_06", label: "June rain", d: 0, unit: "mm" },
  { key: "heat_07", label: "July heat >30°C", d: 0, unit: "°C·d" },
  { key: "rain_07", label: "July rain", d: 0, unit: "mm" },
  { key: "vpd_07", label: "July dryness (VPD)", d: 2, unit: "kPa" },
  { key: "heat_08", label: "August heat >30°C", d: 0, unit: "°C·d" },
  { key: "rain_08", label: "August rain", d: 0, unit: "mm" },
];
function Inputs({ step }: { step: Step }) {
  const inp = step.inputs;
  const rows = INPUTS.filter((r) => ok(inp[r.key])).map((r) => {
    const anom = r.key === "ge" ? (inp.ge as number) - (inp.ge_normal as number) : inp[`${r.key}_anom`];
    const pct = r.key === "ge" ? inp.ge_pct : inp[`${r.key}_anom_pct`];
    return { ...r, v: inp[r.key] as number, anom: anom as number | null, pct: pct as number | null };
  });
  return (
    <>
      <table className="tbl">
        <thead><tr><th>INPUT</th><th className="r">VALUE</th><th className="r">VS NORMAL</th><th className="r">PCTL</th><th>RANK VS EARLIER YEARS</th></tr></thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.key}>
              <td>{r.label}</td>
              <td className="r num">{fmt.num(r.v, r.d)}{r.unit && <span className="muted"> {r.unit}</span>}</td>
              <td className="r num">{fmt.signed(r.anom, r.d)}</td>
              <td className="r num">{ok(r.pct) ? Math.round(r.pct) : "—"}</td>
              <td><span className="bar"><span style={{ left: `${ok(r.pct) ? r.pct : 50}%` }} /></span></td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="hint pad">
        Acre-weighted over corn counties. Normal = county average of earlier years. Percentile = where this year sits among earlier years (0 = lowest).
        {inp.cond_week ? ` Weekly report used: week ending ${inp.cond_week}.` : ""} Months not over by the as-of date are left out.
      </div>
    </>
  );
}

/* ------------------------------------------------------------------ states */
type SRow = StateRow & { miss_ours: number | null; miss_img: number | null; miss_usda: number | null };
function States({ rows }: { rows: StateRow[] }) {
  const data: SRow[] = rows.map((r) => ({ ...r, miss_ours: missPct(r.ours, r.final), miss_img: missPct(r.images, r.final), miss_usda: missPct(r.usda_sep, r.final) }));
  const big = (v: unknown) => (ok(v) && Math.abs(v) > 5 ? "neg" : "");
  const cols: Col<SRow>[] = [
    { key: "state", label: "STATE" },
    { key: "counties", label: "CTY", num: true },
    { key: "final", label: "FINAL", num: true, fmt: (v) => fmt.num(v) },
    { key: "ours", label: "OURS", num: true, fmt: (v) => fmt.num(v) },
    { key: "miss_ours", label: "MISS", num: true, fmt: (v) => fmt.signedPct(v), cls: big },
    { key: "images", label: "IMAGES", num: true, fmt: (v) => fmt.num(v) },
    { key: "miss_img", label: "MISS", num: true, fmt: (v) => fmt.signedPct(v), cls: big },
    { key: "usda_sep", label: "USDA SEP", num: true, fmt: (v) => fmt.num(v) },
    { key: "miss_usda", label: "MISS", num: true, fmt: (v) => fmt.signedPct(v), cls: big },
  ];
  return <Table cols={cols} rows={data} rowKey={(r) => r.state} maxHeight={330} initialSort={{ key: "counties", dir: -1 }} />;
}
