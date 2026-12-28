import { useState } from "react";
import { imgUrl, useApi, type ImageMeta, type Nat } from "../api";
import { Panel, Status } from "../components/ui";
import { fmt, missPct, ok, signCls } from "../format";
import { usePublish } from "../screen";

export function Images({ nat, year, onYear, onOpen }: {
  nat: Nat[]; year: number; onYear: (y: number) => void; onOpen: (y: number) => void;
}) {
  const list = useApi<ImageMeta[]>("/api/images");
  const [kind, setKind] = useState<"ndvi" | "anom">("anom");
  usePublish({ kind });
  if (!list.data) return <div className="view"><Status loading={list.loading} error={list.error} /></div>;
  const imgs = list.data.filter((m) => m.kind === kind);
  const sel = imgs.find((m) => m.year === year) ?? imgs[imgs.length - 1];
  const n = nat.find((r) => r.year === sel?.year);
  const gap = n && ok(n.final) && ok(n.trend) ? n.final - n.trend : null;

  return (
    <div className="view">
      <div className="grid g-gal">
        <Panel tag="IMG" title={`Late-July corn greenness, every year · ${kind === "anom" ? "vs earlier years" : "raw NDVI"}`}
               right={<span className="seg">
                 <button className={`btn ${kind === "anom" ? "go" : ""}`} onClick={() => setKind("anom")}>VS NORMAL</button>
                 <button className={`btn ${kind === "ndvi" ? "go" : ""}`} onClick={() => setKind("ndvi")}>RAW NDVI</button>
               </span>}>
          <div className="thumbs">
            {imgs.map((m) => {
              const r = nat.find((x) => x.year === m.year);
              const g = r && ok(r.final) && ok(r.trend) ? r.final - r.trend : null;
              return (
                <figure key={m.name} className={`thumb ${m.year === sel?.year ? "on" : ""}`} onClick={() => onYear(m.year)}>
                  <img src={imgUrl(m.name)} alt={m.name} loading="lazy" />
                  <figcaption>
                    {m.year}{g !== null && <span className={`${signCls(g)}`}> {fmt.signed(g)} bu</span>}
                    {!r && <span className="muted"> · training yr</span>}
                  </figcaption>
                </figure>
              );
            })}
          </div>
          <div className="hint pad">Caption = final US yield minus trend (only for test years 2011–2025). {list.data.length} pictures downloaded.</div>
        </Panel>

        {sel && (
          <Panel tag={String(sel.year)} title={`${sel.year} · ${kind === "anom" ? "NDVI minus earlier-year average" : "NDVI"}`}
                 right={n && <button className="btn go" onClick={() => onOpen(sel.year)}>OPEN {sel.year} STORY ▶</button>}>
            <div className="sat big"><img src={imgUrl(sel.name)} alt={sel.name} /></div>
            <div className="legend-ndvi">
              <span className="num">{sel.range[0]}</span>
              <span className="grad" style={{ background: `linear-gradient(90deg, ${sel.palette.join(", ")})` }} />
              <span className="num">{sel.range[1]}</span>
            </div>
            <table className="kv">
              <tbody>
                <tr><th>COMPOSITE</th><td className="num">MODIS MOD09Q1 8-day, starts {sel.composite.replace(/_/g, "-")}</td></tr>
                <tr><th>USABLE FROM</th><td className="num">{sel.usable_from} (start + 12 days)</td></tr>
                <tr><th>MASK</th><td>{sel.mask}</td></tr>
                {sel.baseline && <tr><th>BASELINE</th><td>{sel.baseline}</td></tr>}
                {n && <>
                  <tr><th>USDA FINAL</th><td className="num">{fmt.num(n.final)} bu/ac · trend {fmt.num(n.trend)} · gap <span className={signCls(gap)}>{fmt.signed(gap)}</span></td></tr>
                  <tr><th>IMAGES ONLY</th><td className="num">Aug 15: {fmt.num(n.images_aug15)} (miss {fmt.signedPct(missPct(n.images_aug15, n.final))})</td></tr>
                  <tr><th>OURS</th><td className="num">Aug 15: {fmt.num(n.ours_aug15)} (miss {fmt.signedPct(missPct(n.ours_aug15, n.final))})</td></tr>
                </>}
              </tbody>
            </table>
          </Panel>
        )}
      </div>
    </div>
  );
}
