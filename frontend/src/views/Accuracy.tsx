import { useMemo, useState } from "react";
import { ASOFS, SUF, USDA_FOR, type AsOf, type Nat, type Score } from "../api";
import { Chart, Panel, Table, type Col } from "../components/ui";
import { fmt, missPct, ok } from "../format";
import { axis, baseChart, COL, T } from "../theme";
import { usePublish } from "../screen";

/* eslint-disable @typescript-eslint/no-explicit-any */
type PRow = { year: number; final: number | null; ours: number | null; images: number | null; usda: number | null;
              e_ours: number | null; e_img: number | null; e_usda: number | null };

export function Accuracy({ scores, nat, onYear }: { scores: Score[]; nat: Nat[]; onYear: (y: number) => void }) {
  const [asof, setAsof] = useState<AsOf>("Aug 15");
  usePublish({ asof });
  const suf = SUF[asof];
  const u = USDA_FOR[asof];

  const rows: PRow[] = useMemo(() => nat.map((r) => {
    const p = (k: string) => (ok(r[k]) ? (r[k] as number) : null);
    const final = p("prod_final");
    const ours = p(`prod_ours_${suf}`), images = p(`prod_images_${suf}`), usda = p(`prod_${u.key}`);
    return { year: r.year, final, ours, images, usda, e_ours: missPct(ours, final), e_img: missPct(images, final), e_usda: missPct(usda, final) };
  }), [nat, suf, u.key]);

  const bars = useMemo(() => {
    const t = rows.filter((r) => ok(r.final));
    const b = (name: string, k: keyof PRow, color: string) => ({ name, type: "bar", data: t.map((r) => r[k]), color, barGap: "10%" });
    return {
      ...baseChart(),
      grid: { left: 44, right: 16, top: 26, bottom: 24 },
      legend: { ...baseChart().legend, left: 0, right: "auto" },
      tooltip: { ...baseChart().tooltip, trigger: "axis", axisPointer: { type: "shadow" }, valueFormatter: (v: number) => fmt.signedPct(v) },
      xAxis: axis({ type: "category", data: t.map((r) => String(r.year)) }),
      yAxis: axis({ type: "value", axisLabel: { ...axis().axisLabel, formatter: (v: number) => `${v}%` } }),
      series: [b("Ours", "e_ours", COL.ours), b("Images only", "e_img", COL.images), b(u.label, "e_usda", COL.usda),
               { type: "line", data: [], markLine: { symbol: "none", silent: true, lineStyle: { color: T.muted, type: "dashed" }, label: { color: T.muted, formatter: "±5%" }, data: [{ yAxis: 5 }, { yAxis: -5 }] } }],
    };
  }, [rows, u.label]);

  const scoreRows = scores.filter((s) => s.asof === asof);
  const sCols: Col<Score>[] = [
    { key: "model", label: "MODEL", fmt: (v) => (v === "USDA" ? u.label : v) },
    { key: "mape_pct", label: "AVERAGE MISS %", num: true, fmt: (v) => fmt.pct(v), title: "Mean absolute % error vs USDA final (as in the deck)" },
    { key: "rmse_bu", label: "RMS MISS bu/ac", num: true, fmt: (v) => fmt.num(v, 2), title: "Root-mean-square error: the pre-registered test metric" },
    { key: "rmse_pct", label: "RMS MISS %", num: true, fmt: (v) => fmt.pct(v) },
    { key: "bias_pct", label: "BIAS %", num: true, fmt: (v) => fmt.signedPct(v) },
    { key: "within5", label: "WITHIN 5%", num: true, fmt: (v, r) => `${v}/${r.years}` },
    { key: "direction", label: "RIGHT DIRECTION", num: true, fmt: (v, r) => `${v}/${r.years}`, title: "Called above vs below trend correctly" },
    { key: "r_gap", label: "r (GAP)", num: true, fmt: (v) => fmt.r(v) },
  ];
  const pCols: Col<PRow>[] = [
    { key: "year", label: "YEAR", fmt: (v) => <span className="amber">{v}</span> },
    { key: "final", label: "FINAL bn bu", num: true, fmt: (v) => fmt.num(v, 2) },
    { key: "ours", label: "OURS", num: true, fmt: (v) => fmt.num(v, 2) },
    { key: "e_ours", label: "MISS", num: true, fmt: (v) => fmt.signedPct(v), cls: (v) => (ok(v) && Math.abs(v) > 5 ? "neg" : "") },
    { key: "images", label: "IMAGES", num: true, fmt: (v) => fmt.num(v, 2) },
    { key: "e_img", label: "MISS", num: true, fmt: (v) => fmt.signedPct(v), cls: (v) => (ok(v) && Math.abs(v) > 5 ? "neg" : "") },
    { key: "usda", label: u.label.toUpperCase(), num: true, fmt: (v) => fmt.num(v, 2) },
    { key: "e_usda", label: "MISS", num: true, fmt: (v) => fmt.signedPct(v), cls: (v) => (ok(v) && Math.abs(v) > 5 ? "neg" : "") },
  ];

  return (
    <div className="view">
      <section className="panel">
        <header className="panel-h">
          <span className="panel-tag">ACC</span><span className="panel-title">How close to the official numbers · as of</span>
          <span className="seg">{ASOFS.map((a) => <button key={a} className={`btn ${a === asof ? "go" : ""}`} onClick={() => setAsof(a)}>{a.toUpperCase()}</button>)}</span>
        </header>
      </section>
      <Panel tag="SCORE" title={`Scores 2011–2025, walk-forward · ${asof} vs ${u.label}`}>
        <Table cols={sCols} rows={scoreRows} rowKey={(r) => r.model} maxHeight={160} />
        <div className="hint pad">Average miss = mean absolute % error vs USDA final (the deck's headline). RMS miss = root-mean-square error, the pre-registered test metric. Production misses equal yield misses in %, since all use the same USDA harvested acres.</div>
      </Panel>
      <div className="grid g-two">
        <Panel tag="ERR" title="Production miss vs USDA final, each year">
          <Chart option={bars} height={320} onClick={(p) => p?.name && onYear(Number(p.name))} />
        </Panel>
        <Panel tag="PROD" title={`US corn production, billion bushels · ${asof} (click a row)`}>
          <Table cols={pCols} rows={rows} rowKey={(r) => String(r.year)} onRow={(r) => onYear(r.year)} maxHeight={340} />
        </Panel>
      </div>
    </div>
  );
}
