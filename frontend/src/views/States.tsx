import { useMemo, useState } from "react";
import { type StateRow } from "../api";
import { Chart, Panel, Select, Table, type Col } from "../components/ui";
import { fmt, ok } from "../format";
import { axis, baseChart, COL, endLabel, labelLayout } from "../theme";
import { usePublish } from "../screen";

type Score = { state: string; n: number; ours: number; images: number; usda: number; bias: number };
const rmse = (e: number[]) => Math.sqrt(e.reduce((a, b) => a + b * b, 0) / e.length);

export function States({ rows, onYear }: { rows: StateRow[]; onYear: (y: number) => void }) {
  const names = useMemo(() => [...new Set(rows.map((r) => r.state))].sort(), [rows]);
  const [state, setState] = useState("Iowa");
  usePublish({ state });

  const scores: Score[] = useMemo(() => names.map((s) => {
    const t = rows.filter((r) => r.state === s && ok(r.final));
    const e = (k: "ours" | "images" | "usda_sep") => t.filter((r) => ok(r[k])).map((r) => (r[k] as number) - (r.final as number));
    const eo = e("ours");
    return { state: s, n: t.length, ours: rmse(eo), images: rmse(e("images")), usda: rmse(e("usda_sep")), bias: eo.reduce((a, b) => a + b, 0) / eo.length };
  }), [rows, names]);

  const chart = useMemo(() => {
    const t = rows.filter((r) => r.state === state).sort((a, b) => a.year - b.year);
    const l = (name: string, k: keyof StateRow, color: string, extra: object = {}) => ({
      name, type: "line", data: t.map((r) => r[k]), color, symbol: "circle", symbolSize: 6, lineStyle: { width: 2 },
      endLabel: endLabel(name), labelLayout, ...extra });
    return {
      ...baseChart(),
      grid: { left: 44, right: 96, top: 26, bottom: 24 },
      legend: { ...baseChart().legend, left: 0, right: "auto" },
      tooltip: { ...baseChart().tooltip, trigger: "axis", valueFormatter: (v: number) => fmt.num(v) },
      xAxis: axis({ type: "category", data: t.map((r) => String(r.year)), boundaryGap: false }),
      yAxis: axis({ type: "value", scale: true }),
      series: [l("USDA final", "final", COL.final, { symbolSize: 8 }), l("Ours Aug 15", "ours", COL.ours),
               l("Images only", "images", COL.images), l("USDA Sep", "usda_sep", COL.usda),
               { name: "Trend", type: "line", data: t.map((r) => r.trend), color: COL.trend, symbol: "none", lineStyle: { width: 1, type: "dashed" } }],
    };
  }, [rows, state]);

  const cols: Col<Score>[] = [
    { key: "state", label: "STATE", fmt: (v) => <span className={v === state ? "amber" : ""}>{v}</span> },
    { key: "n", label: "YRS", num: true },
    { key: "ours", label: "OURS RMSE", num: true, fmt: (v) => fmt.num(v) },
    { key: "images", label: "IMAGES RMSE", num: true, fmt: (v) => fmt.num(v) },
    { key: "usda", label: "USDA SEP RMSE", num: true, fmt: (v) => fmt.num(v) },
    { key: "bias", label: "OUR BIAS", num: true, fmt: (v) => fmt.signed(v), title: "average (ours − final), bu/acre" },
  ];

  return (
    <div className="view">
      <div className="grid g-two">
        <Panel tag="ST" title={`${state}: corn yield, forecast on Aug 15 vs USDA (bu/acre)`}
               right={<Select value={state} options={names.map((s) => ({ v: s, l: s.toUpperCase() }))} onChange={setState} />}>
          <Chart option={chart} height={340} onClick={(p) => p?.name && onYear(Number(p.name))} />
        </Panel>
        <Panel tag="RMSE" title="RMS miss by state, 2011–2025 (bu/acre, click a row)">
          <Table cols={cols} rows={scores} rowKey={(r) => r.state} onRow={(r) => setState(r.state)} selected={state} maxHeight={340}
                 initialSort={{ key: "ours", dir: 1 }} />
          <div className="hint pad">State forecast = acre-weighted mean of its counties' predicted gaps + the state trend.</div>
        </Panel>
      </div>
    </div>
  );
}
