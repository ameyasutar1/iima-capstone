import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toLogin, useApi, type Correlation, type Nat, type Overview as Ov, type StateRow } from "./api";
import { Chat } from "./components/Chat";
import { Status } from "./components/ui";
import { isPhone, usePhone } from "./mobile";
import { setScreen } from "./screen";
import { Accuracy } from "./views/Accuracy";
import { Corr } from "./views/Corr";
import { Images } from "./views/Images";
import { MapView } from "./views/MapView";
import { Overview } from "./views/Overview";
import { States } from "./views/States";
import { Year } from "./views/Year";

const VIEWS = [
  { code: "OVR", fkey: "F1", label: "OVERVIEW" },
  { code: "YEAR", fkey: "F2", label: "YEAR STORY" },
  { code: "IMG", fkey: "F3", label: "SATELLITE" },
  { code: "CORR", fkey: "F4", label: "CORRELATION" },
  { code: "ACC", fkey: "F5", label: "ACCURACY" },
  { code: "STATE", fkey: "F6", label: "STATES" },
  { code: "MAP", fkey: "F7", label: "COUNTY MAP / GLOBE" },
  { code: "HELP", fkey: "F8", label: "HELP" },
] as const;
type View = (typeof VIEWS)[number]["code"];

function useClock() {
  const [now, setNow] = useState(new Date());
  useEffect(() => { const t = setInterval(() => setNow(new Date()), 1000); return () => clearInterval(t); }, []);
  return now;
}

function useHealth() {
  const [h, setH] = useState<{ ok: boolean; images?: number; built?: string; login?: boolean }>({ ok: false });
  useEffect(() => {
    const ping = () => fetch("/api/health").then((r) => { if (r.status === 401) toLogin(); return r.json(); })
      .then((j) => setH({ ok: !!j.ok, images: j.images, built: j.built, login: !!j.login }))
      .catch(() => setH({ ok: false }));
    ping();
    const t = setInterval(ping, 30000);
    return () => clearInterval(t);
  }, []);
  return h;
}

function parseHash(): { view: View; year: number | null } {
  const [v, y] = window.location.hash.replace("#", "").toUpperCase().split("/");
  const view = (VIEWS.find((x) => x.code === v)?.code ?? "OVR") as View;
  return { view, year: y && /^\d{4}$/.test(y) ? Number(y) : null };
}

export default function App() {
  const ov = useApi<Ov>("/api/overview");
  const nat = useApi<Nat[]>("/api/national");
  const corr = useApi<Correlation>("/api/correlation");
  const states = useApi<StateRow[]>("/api/states");
  const health = useHealth();
  const now = useClock();

  const init = useMemo(parseHash, []);
  const [view, setView] = useState<View>(init.view);
  const [year, setYear] = useState<number>(init.year ?? 2012);
  useEffect(() => { window.history.replaceState(null, "", `#${view}${view === "YEAR" || view === "IMG" || view === "MAP" ? `/${year}` : ""}`); }, [view, year]);
  useEffect(() => setScreen({ view, year }), [view, year]);
  const phone = usePhone();
  // On a phone the analyst opens full-screen, so it starts closed.
  const [chat, setChat] = useState(() => !isPhone() && localStorage.getItem("corn.chat.open") !== "0");
  useEffect(() => { if (!isPhone()) localStorage.setItem("corn.chat.open", chat ? "1" : "0"); }, [chat]);
  const mainRef = useRef<HTMLElement>(null);
  useEffect(() => { mainRef.current?.scrollTo(0, 0); }, [view]);
  const [cmd, setCmd] = useState("");
  const [msg, setMsg] = useState("TYPE A YEAR (2012) OR A FUNCTION (OVR YEAR IMG CORR ACC STATE MAP), THEN <GO>");
  const input = useRef<HTMLInputElement>(null);

  const years = useMemo(() => (nat.data ?? []).map((r) => r.year), [nat.data]);
  const openYear = useCallback((y: number) => { setYear(y); setView("YEAR"); setMsg(`${y} YEAR <GO>`); }, []);
  const pickYear = useCallback((y: number) => setYear(y), []);

  const execute = (raw: string) => {
    const toks = raw.toUpperCase().replace(/<GO>/g, "").trim().split(/\s+/).filter(Boolean);
    if (!toks.length) return;
    if (toks.length === 1 && (toks[0] === "LOGOUT" || toks[0] === "EXIT")) { window.location.href = "/logout"; return; }
    if (toks.length === 1 && (toks[0] === "AI" || toks[0] === "CHAT")) { setChat((c) => !c); setMsg("AI <GO>"); setCmd(""); return; }
    const v = toks.find((t) => VIEWS.some((x) => x.code === t)) as View | undefined;
    const yTok = toks.find((t) => /^\d{2}$|^\d{4}$/.test(t));
    const y = yTok ? (yTok.length === 2 ? 2000 + Number(yTok) : Number(yTok)) : null;
    const rest = toks.filter((t) => t !== v && t !== yTok);
    if (rest.length) { setMsg(`UNKNOWN: ${rest.join(" ")} — TRY 2012, 2012 MAP, 2012 IMG, CORR`); return; }
    if (y !== null) {
      const okYear = (v === "IMG" ? y >= 2000 && y <= 2026 : years.includes(y));
      if (!okYear) { setMsg(`NO STORY FOR ${y} — TEST YEARS ${years[0]}–${years[years.length - 1]}`); return; }
      setYear(y);
    }
    const target = v ?? (y !== null ? "YEAR" : view);
    setView(target);
    setMsg(`${y ?? ""} ${target} <GO>`.trim());
    setCmd("");
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const v = VIEWS.find((x) => x.fkey === e.key);
      if (v) { e.preventDefault(); setView(v.code); return; }
      if (e.key === "F9") { e.preventDefault(); setChat((c) => !c); return; }
      const tag = (e.target as HTMLElement).tagName;
      if (e.key === "/" && tag !== "INPUT" && tag !== "TEXTAREA") { e.preventDefault(); input.current?.focus(); }
      if (e.key === "Escape") input.current?.focus();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const err = ov.error ?? nat.error ?? corr.error ?? states.error;
  const ready = !!(ov.data && nat.data && corr.data && states.data);

  return (
    <div className="term">
      <header className="top">
        <div className="logo">CORN</div>
        <form className="cmd" onSubmit={(e) => { e.preventDefault(); execute(cmd); }}>
          <span className="cmd-p">&gt;</span>
          <input ref={input} value={cmd} onChange={(e) => setCmd(e.target.value)} autoFocus={!phone} spellCheck={false}
                 placeholder={phone ? "2012 · 2012 MAP · CORR" : "2012 · 2026 · 2012 MAP · 2012 IMG · CORR"} />
          <button className="go-btn" type="submit">&lt;GO&gt;</button>
        </form>
        <div className="clock num">
          <span>{now.toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" }).toUpperCase()}</span>
          <span className="amber">{now.toLocaleTimeString("en-GB")}</span>
          <span className="muted">UTC {now.toISOString().slice(11, 19)}</span>
        </div>
        {health.login && <a className="out-btn" href="/logout" title="Sign out of the CORN terminal">LOG OUT</a>}
      </header>
      <nav className="fkeys">
        {VIEWS.map((v) => (
          <button key={v.code} className={`fk ${view === v.code ? "on" : ""}`} onClick={() => setView(v.code)}>
            <span className="fk-k">{v.fkey}</span><span className="fk-c">{v.code}</span><span className="fk-l">{v.label}</span>
          </button>
        ))}
        <div className="msg">{msg}</div>
        <button className={`fk fk-ai ${chat ? "on" : ""}`} onClick={() => setChat((c) => !c)} title="AI analyst panel (F9 or type AI)">
          <span className="fk-k">F9</span><span className="fk-c">AI</span><span className="fk-l">ANALYST</span>
        </button>
      </nav>

      <div className={`body ${chat ? "with-chat" : ""}`}>
      <main className="main" ref={mainRef}>
        <Status loading={!ready && !err} error={err ? `${err} — is the API running (corn/run.sh) and has corn/pipeline/build.py been run?` : undefined} />
        {ready && view === "OVR" && <Overview ov={ov.data!} nat={nat.data!} onYear={openYear} />}
        {ready && view === "YEAR" && <Year year={year} years={years} onYear={pickYear} />}
        {ready && view === "IMG" && <Images nat={nat.data!} year={year} onYear={pickYear} onOpen={openYear} />}
        {ready && view === "CORR" && <Corr corr={corr.data!} nat={nat.data!} onYear={openYear} />}
        {ready && view === "ACC" && <Accuracy scores={ov.data!.scores} nat={nat.data!} onYear={openYear} />}
        {ready && view === "STATE" && <States rows={states.data!} onYear={openYear} />}
        {ready && view === "MAP" && <MapView year={year} years={years} onYear={pickYear} />}
        {view === "HELP" && <Help />}
      </main>
      {chat && <Chat onClose={() => setChat(false)} />}
      </div>

      <footer className="statusbar num">
        <span className={health.ok ? "pos" : "neg"}>● DATA {health.ok ? "OK" : "MISSING"}</span>
        <span className="m-hide">IMAGES {health.images ?? "—"}</span>
        <span className="m-hide">BUILT {health.built ? health.built.replace("T", " ").slice(0, 16) : "—"}</span>
        <span className="m-hide">TEST 2011–2025 WALK-FORWARD · PRE-REG FAIL</span>
        <span className="amber">YEAR {year}</span>
        <span className="sb-r">{phone ? "RESEARCH USE" : "MODIS · GRIDMET · USDA NASS · CDL — RESEARCH USE"}</span>
      </footer>
    </div>
  );
}

function Help() {
  const rows: [string, string][] = [
    ["F1 / OVR", "US corn yield 2011–2026: our forecast vs USDA, the 2026 as-of replay, every year in one table"],
    ["F2 / YEAR", "One year's story: the thought process at Aug 1 / Aug 15 / Sep 1, what pushed the forecast, satellite pictures, county map"],
    ["F3 / IMG", "Late-July satellite pictures of corn fields for every year, 2000–2026"],
    ["F4 / CORR", "Correlation with the official numbers: national, county by county, and per input"],
    ["F5 / ACC", "How close each model gets: average miss (as in the deck), RMS miss (the pre-registered test), bias, production in billion bushels"],
    ["F6 / STATE", "The 12 Corn Belt states: forecast vs USDA, RMS miss by state"],
    ["F7 / MAP", "Every corn county on a US map or a globe you can rotate: hover for production, forecast, track record and weather; click to pin the county's full story and correlation matrix"],
    ["F9 / AI", "AI analyst on the right (full screen on a phone; Gemini): ask about what is on screen; it can look up any year, county or state. Key: GEMINI_API_KEY on the server"],
    ["LOGOUT", "Sign out (also the LOG OUT button top right); you stay signed in for 7 days otherwise"],
    ["PHONE", "Swipe the function bar sideways for more screens; AI is pinned on its right. On the map, tap a county: its card is below the map."],
    ["2012", "Open the 2012 year story (2-digit works: 12)"],
    ["2012 IMG / 2012 MAP", "Year + function"],
    ["/ or ESC", "Jump to the command line"],
    ["MODEL", "Gradient-boosted trees on county yield gaps from trend; inputs = satellite NDVI, weekly crop-condition report, GRIDMET weather. Trained each year on earlier years only."],
    ["OURS / IMAGES", "Ours = all inputs. Images only = satellite inputs alone. Report only = weekly condition alone."],
    ["PRODUCTION", "Forecast yield × USDA harvested acres (images do not measure acreage)."],
  ];
  return (
    <div className="view">
      <section className="panel" style={{ maxWidth: 980 }}>
        <header className="panel-h"><span className="panel-tag">?</span><span className="panel-title">Commands and terms</span></header>
        <div className="panel-b">
          <table className="kv wide"><tbody>{rows.map(([k, v]) => <tr key={k}><th className="amber">{k}</th><td>{v}</td></tr>)}</tbody></table>
        </div>
      </section>
    </div>
  );
}
