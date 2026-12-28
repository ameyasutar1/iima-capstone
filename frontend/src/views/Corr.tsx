import { useMemo, useState } from "react";
import { ASOFS, SUF, USDA_FOR, type AsOf, type Correlation, type Nat } from "../api";
import { Chart, Panel, Stat } from "../components/ui";
import { FEATURE_LABEL, fmt, ok, pearson } from "../format";
import { axis, baseChart, COL, DIVERGE, endLabel, labelLayout, T } from "../theme";
import { usePublish } from "../screen";
import { isPhone } from "../mobile";

/* eslint-disable @typescript-eslint/no-explicit-any */
export function Corr({ corr, nat, onYear }: { corr: Correlation; nat: Nat[]; onYear: (y: number) => void }) {
  const [asof, setAsof] = useState<AsOf>("Aug 15");
  usePublish({ asof });
  const suf = SUF[asof];
  const tested = nat.filter((r) => ok(r.final));
  const sc = (m: string) => corr.national.find((s) => s.asof === asof && s.model === m);
  const pooled = corr.pooled_county.find((p) => p.asof === asof);

  const perYear = useMemo(() => {
    const rows = corr.per_year.filter((r) => r.asof === asof).sort((a, b) => a.year - b.year);
    const s = (name: string, key: "full" | "images" | "ratings" | "raw_ndvi", color: string, w = 2) => ({
      name, type: "line", data: rows.map((r) => r[key]), color, symbol: "circle", symbolSize: 6,
      lineStyle: { width: w }, endLabel: endLabel(name), labelLayout });
    return {
      ...baseChart(),
      grid: { left: 40, right: 90, top: 26, bottom: 24 },
      tooltip: { ...baseChart().tooltip, trigger: "axis", valueFormatter: (v: number) => fmt.r(v) },
      legend: { ...baseChart().legend, left: 0, right: "auto" },
      xAxis: axis({ type: "category", data: rows.map((r) => String(r.year)), boundaryGap: false }),
      yAxis: axis({ type: "value", min: -0.2, max: 1 }),
      series: [s("Ours", "full", COL.ours), s("Images only", "images", COL.images),
               s("Report only", "ratings", COL.ratings), s("Raw NDVI", "raw_ndvi", T.text, 1)],
    };
  }, [corr, asof]);

  const feats = useMemo(() => {
    const rows = corr.features.filter((f) => f.asof === asof).sort((a, b) => a.r - b.r);
    return {
      ...baseChart(),
      grid: { left: isPhone() ? 150 : 210, right: 40, top: 8, bottom: 24 },
      tooltip: { ...baseChart().tooltip, trigger: "item", formatter: (p: any) => `${p.name}<br/>r = ${fmt.r(p.value)} (n ${rows[p.dataIndex].n.toLocaleString()})` },
      xAxis: axis({ type: "value", min: -0.7, max: 0.7 }),
      yAxis: axis({ type: "category", data: rows.map((f) => FEATURE_LABEL[f.feature] ?? f.feature), axisLabel: { ...axis().axisLabel, color: T.text, width: isPhone() ? 140 : 200, overflow: "truncate" } }),
      series: [{ type: "bar", barWidth: "58%", data: rows.map((f) => ({ value: f.r, itemStyle: { color: f.r >= 0 ? DIVERGE[4] : DIVERGE[0] } })),
                 label: { show: true, position: "right", color: T.text, fontSize: 10, formatter: (p: any) => fmt.r(p.value) } }],
    };
  }, [corr, asof]);

  const scatter = useMemo(() => {
    const u = USDA_FOR[asof].key;
    const pts = (k: string) => tested.filter((r) => ok(r[k])).map((r) => [(r[k] as number) - (r.trend as number), (r.final as number) - (r.trend as number), r.year]);
    const s = (name: string, k: string, color: string, symbol = "circle") => ({ name, type: "scatter", data: pts(k), color, symbol, symbolSize: 9 });
    return {
      ...baseChart(),
      grid: { left: 44, right: 16, top: 26, bottom: 36 },
      legend: { ...baseChart().legend, left: 0, right: "auto" },
      tooltip: { ...baseChart().tooltip, trigger: "item", formatter: (p: any) => `${p.value[2]} · ${p.seriesName}<br/>predicted ${fmt.signed(p.value[0])} · actual ${fmt.signed(p.value[1])}` },
      xAxis: axis({ type: "value", name: "predicted gap from trend (bu/ac)", nameLocation: "middle", nameGap: 22, min: -40, max: 20 }),
      yAxis: axis({ type: "value", name: "actual gap", min: -40, max: 20 }),
      series: [
        s("Ours", `ours_${suf}`, COL.ours), s("Images only", `images_${suf}`, COL.images),
        { ...s(USDA_FOR[asof].label, u, COL.usda, "rect"),
          markLine: { symbol: "none", silent: true, lineStyle: { color: T.muted, type: "dashed" }, label: { show: false }, data: [[{ coord: [-40, -40] }, { coord: [20, 20] }]] } },
      ],
    };
  }, [tested, asof, suf]);

  const rImgYield = pearson(tested.map((r) => r[`images_${suf}`] as number), tested.map((r) => r.final as number));

  return (
    <div className="view">
      <section className="panel">
        <header className="panel-h">
          <span className="panel-tag">CORR</span><span className="panel-title">Correlation with the official numbers · as of</span>
          <span className="seg">{ASOFS.map((a) => <button key={a} className={`btn ${a === asof ? "go" : ""}`} onClick={() => setAsof(a)}>{a.toUpperCase()}</button>)}</span>
        </header>
      </section>
      <div className="stats">
        <Stat label="National r · ours" value={fmt.r(sc("Full model")?.r_gap)} sub="gap from trend, 15 yrs" />
        <Stat label="National r · images only" value={fmt.r(sc("Images only")?.r_gap)} sub={`r on yield level ${fmt.r(rImgYield)}`} />
        <Stat label={`National r · ${USDA_FOR[asof].label}`} value={fmt.r(sc("USDA")?.r_gap)} sub="the bar to beat" />
        <Stat label="US county r · ours" value={fmt.r(pooled?.full)} sub="≈900 US counties × 15 yrs" />
        <Stat label="US county r · images only" value={fmt.r(pooled?.images)} sub={`raw NDVI ${fmt.r(pooled?.raw_ndvi)}`} />
        <Stat label="Report only r" value={fmt.r(sc("Ratings only")?.r_gap)} sub="weekly condition only" />
      </div>
      <div className="grid g-two">
        <Panel tag="NAT" title={`Each year: predicted vs actual US gap from trend · ${asof}`}>
          <Chart option={scatter} height={330} onClick={(p) => p?.value && onYear(p.value[2])} />
          <div className="hint pad">Correlation is on the gap from trend; the yield level alone would flatter everything (r on level for images: {fmt.r(rImgYield)}). Click a point to open that year.</div>
        </Panel>
        <Panel tag="YR" title={`US county correlation within each year (all counties with USDA county yields, 41 states) · ${asof}`}>
          <Chart option={perYear} height={330} onClick={(p) => p?.name && onYear(Number(p.name))} />
          <div className="hint pad">How well each model ranks counties within a year (≈900 counties). 2012-type years with big spatial damage score highest.</div>
        </Panel>
      </div>
      <Panel tag="FEAT" title={`Which inputs line up with county yield gaps · ${asof} (pooled 2003–2025, descriptive)`}>
        <Chart option={feats} height={300} />
        <div className="hint pad">{corr.note}</div>
      </Panel>
    </div>
  );
}
