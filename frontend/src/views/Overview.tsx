import { useMemo } from "react";
import { type Nat, type Overview as Ov } from "../api";
import { Chart, Panel, Stat, Table, type Col } from "../components/ui";
import { fmt, missPct, ok, signCls } from "../format";
import { axis, baseChart, COL, endLabel, labelLayout, T } from "../theme";

type Row = Nat & { miss_ours: number | null; miss_img: number | null; miss_usda: number | null };

export function Overview({ ov, nat, onYear }: { ov: Ov; nat: Nat[]; onYear: (y: number) => void }) {
  const live = ov.live;
  const lastFinal = [...nat].reverse().find((r) => ok(r.final));
  const sc = (asof: string, model: string) => ov.scores.find((s) => s.asof === asof && s.model === model);
  const ours = sc("Aug 15", "Full model"), img = sc("Aug 15", "Images only"), usda = sc("Aug 15", "USDA");

  const rows: Row[] = useMemo(() => nat.map((r) => ({
    ...r,
    miss_ours: missPct(r.ours_aug15, r.final),
    miss_img: missPct(r.images_aug15, r.final),
    miss_usda: missPct(r.usda_sep, r.final),
  }) as Row), [nat]);

  const chart = useMemo(() => {
    const yrs = nat.map((r) => String(r.year));
    const line = (name: string, key: string, color: string, extra: object = {}) => ({
      name, type: "line", data: nat.map((r) => r[key]), color, symbol: "circle", symbolSize: 6,
      lineStyle: { width: 2 }, connectNulls: false, endLabel: endLabel(name), labelLayout, ...extra,
    });
    return {
      ...baseChart(),
      grid: { left: 44, right: 96, top: 26, bottom: 24 },
      tooltip: { ...baseChart().tooltip, trigger: "axis", axisPointer: { type: "line", lineStyle: { color: T.border } },
                 valueFormatter: (v: number) => fmt.num(v) },
      legend: { ...baseChart().legend, left: 0, right: "auto" },
      xAxis: axis({ type: "category", data: yrs, boundaryGap: false }),
      yAxis: axis({ type: "value", min: 110 }),
      series: [
        line("USDA final", "final", COL.final, { symbolSize: 8 }),
        line("Ours Aug 15", "ours_aug15", COL.ours),
        line("Images only", "images_aug15", COL.images),
        line("USDA Sep", "usda_sep", COL.usda),
        { name: "Trend", type: "line", data: nat.map((r) => r.trend), color: COL.trend, symbol: "none",
          lineStyle: { width: 1, type: "dashed" } },
      ],
    };
  }, [nat]);

  const cols: Col<Row>[] = [
    { key: "year", label: "YEAR", fmt: (v) => <span className="amber">{v}</span> },
    { key: "final", label: "USDA FINAL", num: true, fmt: (v) => fmt.num(v) },
    { key: "trend", label: "TREND", num: true, fmt: (v) => fmt.num(v) },
    { key: "ours_aug15", label: "OURS AUG15", num: true, fmt: (v) => fmt.num(v) },
    { key: "miss_ours", label: "MISS", num: true, fmt: (v) => fmt.signedPct(v), cls: (v) => (ok(v) && Math.abs(v) > 5 ? "neg" : "") },
    { key: "images_aug15", label: "IMAGES AUG15", num: true, fmt: (v) => fmt.num(v) },
    { key: "miss_img", label: "MISS", num: true, fmt: (v) => fmt.signedPct(v), cls: (v) => (ok(v) && Math.abs(v) > 5 ? "neg" : "") },
    { key: "usda_sep", label: "USDA SEP", num: true, fmt: (v) => fmt.num(v) },
    { key: "miss_usda", label: "MISS", num: true, fmt: (v) => fmt.signedPct(v), cls: (v) => (ok(v) && Math.abs(v) > 5 ? "neg" : "") },
    { key: "prod_final", label: "PROD FINAL", num: true, fmt: (v) => fmt.bn(v) },
    { key: "prod_ours_aug15", label: "PROD OURS", num: true, fmt: (v) => fmt.bn(v) },
  ];

  return (
    <div className="view">
      <div className="stats">
        <Stat label={`${live.year} ours (Sep 1)`} value={fmt.num(live.ours_sep1)}
              sub={`bu/ac · ${fmt.bn(live.prod_ours_sep1)} bu`} />
        <Stat label={`${live.year} images only`} value={fmt.num(live.images_sep1)}
              sub={`bu/ac · ${fmt.bn(live.prod_images_sep1)} bu`} />
        <Stat label={`${live.year} USDA Nov`} value={fmt.num(live.usda_nov)}
              sub={`bu/ac · ${fmt.bn(live.prod_usda_nov)} bu`} />
        <Stat label={`${live.year} trend`} value={fmt.num(live.trend)}
              sub={`ours ${fmt.signed((live.ours_sep1 ?? 0) - (live.trend ?? 0))} vs trend`}
              subCls={signCls((live.ours_sep1 ?? 0) - (live.trend ?? 0))} />
        <Stat label="Average miss Aug 15" value={fmt.pct(ours?.mape_pct)}
              sub={`images ${fmt.pct(img?.mape_pct)} · USDA Sep ${fmt.pct(usda?.mape_pct)}`} />
        <Stat label="Last final" value={fmt.num(lastFinal?.final)} sub={`${lastFinal?.year} · ${fmt.bn(lastFinal?.prod_final)} bu`} />
      </div>

      <div className="grid g-ovr">
        <Panel tag="NAT" title="US corn yield: our forecast vs USDA, 2011–2026 (bu/acre)" className="span-2"
               right={<span className="hint">walk-forward: each year trained only on earlier years</span>}>
          <Chart option={chart} height={300} onClick={(p) => p?.name && onYear(Number(p.name))} />
        </Panel>
        <Panel tag="NB" title="Read this first">
          <ul className="notes">
            {ov.notes.map((n) => <li key={n}>{n}</li>)}
            <li>Images only = the same model with only the satellite inputs. It is a rough guide: average miss {fmt.pct(img?.mape_pct)}, too high by {fmt.pct(img?.bias_pct)} on average.</li>
            <li>{live.year} final is not out yet (USDA Annual, Jan {live.year + 1}). {live.acres_note}.</li>
            <li>Click a year (chart or table) or type it in the command line to see how that forecast was made.</li>
          </ul>
          <div className="hint pad">BUILT {ov.built.replace("T", " ").slice(0, 16)} UTC</div>
        </Panel>
      </div>

      <Panel tag="YRS" title="Every year: forecast on Aug 15 vs the official numbers (click a row)">
        <Table cols={cols} rows={rows} rowKey={(r) => String(r.year)} onRow={(r) => onYear(r.year)} maxHeight={420} />
      </Panel>
    </div>
  );
}
