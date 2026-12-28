import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import * as echarts from "echarts";

/* ------------------------------------------------------------------ Panel */
export function Panel({ title, right, children, className = "", tag }: {
  title: string; right?: ReactNode; children: ReactNode; className?: string; tag?: string;
}) {
  return (
    <section className={`panel ${className}`}>
      <header className="panel-h">
        {tag && <span className="panel-tag">{tag}</span>}
        <span className="panel-title">{title}</span>
        <span className="panel-right">{right}</span>
      </header>
      <div className="panel-b">{children}</div>
    </section>
  );
}

/* ------------------------------------------------------------------ Stat tile */
export function Stat({ label, value, sub, subCls = "" }: {
  label: string; value: ReactNode; sub?: ReactNode; subCls?: string;
}) {
  return (
    <div className="stat">
      <div className="stat-l">{label}</div>
      <div className="stat-v num">{value}</div>
      {sub !== undefined && <div className={`stat-s num ${subCls}`}>{sub}</div>}
    </div>
  );
}

/* ------------------------------------------------------------------ Loading / error */
export function Status({ loading, error }: { loading?: boolean; error?: string }) {
  if (error) return <div className="status err">ERR {error}</div>;
  if (loading) return <div className="status">LOADING…</div>;
  return null;
}

/* ------------------------------------------------------------------ Chart */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function Chart({ option, height = 240, onClick }: { option: any; height?: number; onClick?: (p: any) => void }) {
  const el = useRef<HTMLDivElement>(null);
  const inst = useRef<echarts.ECharts | null>(null);
  useEffect(() => {
    const c = echarts.init(el.current!, undefined, { renderer: "canvas" });
    inst.current = c;
    const ro = new ResizeObserver(() => c.resize());
    ro.observe(el.current!);
    return () => { ro.disconnect(); c.dispose(); inst.current = null; };
  }, []);
  useEffect(() => { inst.current?.setOption(option, true); }, [option]);
  useEffect(() => {
    const c = inst.current;
    if (!c || !onClick) return;
    c.on("click", onClick);
    return () => { c.off("click", onClick); };
  }, [onClick]);
  return <div ref={el} style={{ height, width: "100%" }} />;
}

/* ------------------------------------------------------------------ Dense sortable table */
export type Col<R> = {
  key: string;
  label: string;
  num?: boolean;                               // right-aligned, monospace tabular figures
  fmt?: (v: any, r: R) => ReactNode;           // eslint-disable-line @typescript-eslint/no-explicit-any
  cls?: (v: any, r: R) => string;              // eslint-disable-line @typescript-eslint/no-explicit-any
  sort?: (r: R) => number | string | null;
  title?: string;
};

export function Table<R>({ cols, rows, rowKey, onRow, selected, maxHeight = 360, initialSort }: {
  cols: Col<R>[]; rows: R[]; rowKey: (r: R) => string; onRow?: (r: R) => void;
  selected?: Set<string> | string | null; maxHeight?: number; initialSort?: { key: string; dir: 1 | -1 };
}) {
  const [sort, setSort] = useState(initialSort ?? null);
  const sorted = useMemo(() => {
    if (!sort) return rows;
    const col = cols.find((c) => c.key === sort.key);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const val = (r: R) => (col?.sort ? col.sort(r) : (r as any)[sort.key]);
    return [...rows].sort((a, b) => {
      const x = val(a), y = val(b);
      if (x == null) return 1;
      if (y == null) return -1;
      return (x < y ? -1 : x > y ? 1 : 0) * sort.dir;
    });
  }, [rows, sort, cols]);
  const isSel = (k: string) => (selected instanceof Set ? selected.has(k) : selected === k);
  return (
    <div className="tbl-wrap" style={{ maxHeight }}>
      <table className="tbl">
        <thead>
          <tr>
            {cols.map((c) => (
              <th key={c.key} className={c.num ? "r" : ""} title={c.title}
                  onClick={() => setSort((s) => ({ key: c.key, dir: s?.key === c.key ? (-s.dir as 1 | -1) : -1 }))}>
                {c.label}{sort?.key === c.key ? (sort.dir === 1 ? " ▲" : " ▼") : ""}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {sorted.map((r) => {
            const k = rowKey(r);
            return (
              <tr key={k} className={`${onRow ? "click" : ""} ${isSel(k) ? "sel" : ""}`} onClick={() => onRow?.(r)}>
                {cols.map((c) => {
                  // eslint-disable-next-line @typescript-eslint/no-explicit-any
                  const v = (r as any)[c.key];
                  return (
                    <td key={c.key} className={`${c.num ? "r num" : ""} ${c.cls ? c.cls(v, r) : ""}`}>
                      {c.fmt ? c.fmt(v, r) : (v ?? "—")}
                    </td>
                  );
                })}
              </tr>
            );
          })}
        </tbody>
      </table>
      {!rows.length && <div className="status">NO ROWS</div>}
    </div>
  );
}

/* ------------------------------------------------------------------ Select */
export function Select<V extends string | number>({ value, options, onChange, label }: {
  value: V; options: { v: V; l: string }[]; onChange: (v: V) => void; label?: string;
}) {
  return (
    <label className="sel-l">
      {label && <span>{label}</span>}
      <select className="sel" value={String(value)}
              onChange={(e) => {
                const o = options.find((x) => String(x.v) === e.target.value);
                if (o) onChange(o.v);
              }}>
        {options.map((o) => <option key={String(o.v)} value={String(o.v)}>{o.l}</option>)}
      </select>
    </label>
  );
}
