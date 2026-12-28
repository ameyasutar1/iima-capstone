import { Fragment, useEffect, useRef, useState, type ReactNode } from "react";
import { useApi } from "../api";
import { forView, useScreen, type Screen } from "../screen";

/** Right-hand AI analyst: Gemini via /api/chat (the key stays on the server). It sees what is on screen. */
type Msg = { role: "user" | "model"; text: string; tools?: string[]; ms?: number; err?: boolean; sees?: string; model?: string; skipped?: string[] };
type Status = { configured: boolean; model: string | null; env: string };
const KEY = "corn.chat.v1";

const SUGGEST: Record<string, string[]> = {
  OVR: ["How good is our forecast compared with USDA?", "What do we expect for 2026, and why?", "Which year did we miss most?"],
  YEAR: ["Walk me through this year's thought process", "What pushed the forecast most this year?", "Did the images see it coming?"],
  IMG: ["What does this picture show?", "Where were fields browner than normal?", "How did this year end up?"],
  CORR: ["Explain these correlations in plain words", "Which input matters most?", "Why is county r lower than national?"],
  ACC: ["Summarise the accuracy table", "Is images-only better than trend?", "Why did the pre-registered test fail?"],
  STATE: ["How did this state do vs USDA?", "Which years did we miss most here?"],
  MAP: ["Tell me this county's story", "How much corn does this county produce?", "Which counties were hit hardest this year?"],
  HELP: ["What can you answer?", "How does the model work?"],
};

function seesLine(s: Screen, countyName?: string): string {
  const f = forView(s);
  const bits = [f.view, f.year, f.asof, f.state, countyName ?? f.county, f.metric_label, f.mode === "globe" ? "GLOBE" : null, f.kind]
    .filter((x) => x !== undefined && x !== null && x !== "");
  return bits.join(" · ").toUpperCase();
}

/* ---------- terminal renderer: headline, ### HEADINGS, "- **LABEL:** text" rows (no HTML injection) */
const clean = (t: string) => t.replace(/\$([^$]*)\$/g, "$1").replace(/\\(?:text|mathrm)\{([^}]*)\}/g, "$1").replace(/\\times/g, "×");
function inline(t: string): ReactNode[] {
  return t.split(/(\*\*[^*]+\*\*|`[^`]+`|(?<![\w.])[+\-−]\d+(?:,\d{3})*(?:\.\d+)?%?|\d+(?:,\d{3})*(?:\.\d+)?%?)/g).map((p, i) => {
    if (p.startsWith("**") && p.endsWith("**") && p.length > 4) return <b key={i}>{p.slice(2, -2)}</b>;
    if (p.startsWith("`") && p.endsWith("`") && p.length > 2) return <code key={i}>{p.slice(1, -1)}</code>;
    if (/^[+\-−]\d/.test(p)) return <span key={i} className={p.startsWith("+") ? "pos" : "neg"}>{p}</span>;
    if (/^\d/.test(p)) return <span key={i} className="ch-n">{p}</span>;
    return <Fragment key={i}>{p.replace(/\*\*/g, "")}</Fragment>;
  });
}
function Md({ text }: { text: string }) {
  const out: ReactNode[] = [];
  let rows: ReactNode[] = [];
  let first = true;
  const flush = () => { if (rows.length) { out.push(<div key={`r${out.length}`} className="ch-rows">{rows}</div>); rows = []; } };
  clean(text).split("\n").forEach((raw, i) => {
    const l = raw.trim();
    const b = l.match(/^(?:[-*•]|\d+[.)])\s+(.*)$/);
    if (b) {
      const kv = b[1].match(/^\*\*([^*]{1,40}?):?\*\*:?\s*(.*)$/) ?? b[1].match(/^([A-Z][A-Za-z0-9 &/.()-]{0,30}):\s+(.*)$/);
      rows.push(kv
        ? <div key={i} className="ch-row"><span className="ch-k">{kv[1].replace(/:$/, "")}</span><span className="ch-v">{inline(kv[2])}</span></div>
        : <div key={i} className="ch-row nok"><span className="ch-k">▸</span><span className="ch-v">{inline(b[1])}</span></div>);
      return;
    }
    flush();
    if (!l) return;
    const h = l.match(/^#{1,4}\s+(.*)$/) ?? l.match(/^\*\*([^*]+?):?\*\*:?$/);
    if (h) { out.push(<div key={i} className="ch-h">{h[1].replace(/\*\*/g, "").replace(/:$/, "")}</div>); first = false; return; }
    out.push(<p key={i} className={first ? "ch-lead" : ""}>{inline(l)}</p>);
    first = false;
  });
  flush();
  return <>{out}</>;
}

export function Chat({ onClose }: { onClose: () => void }) {
  const screen = useScreen();
  const [st, setSt] = useState<Status | null>(null);
  useEffect(() => {        // re-check until a key is configured (no reload needed)
    let live = true;
    const ping = () => fetch("/api/chat/status").then((r) => r.json()).then((j) => live && setSt(j)).catch(() => {});
    ping();
    const t = setInterval(() => { if (!st?.configured) ping(); }, 15000);
    return () => { live = false; clearInterval(t); };
  }, [st?.configured]);
  const counties = useApi<{ counties: { fips: string; name: string; state: string }[] }>(screen.view === "MAP" && screen.county ? "/api/map/counties" : null);
  const cty = counties.data?.counties.find((c) => c.fips === screen.county);
  const sees = seesLine(screen, cty ? `${cty.name}, ${cty.state}` : undefined);

  const [msgs, setMsgs] = useState<Msg[]>(() => { try { return JSON.parse(sessionStorage.getItem(KEY) ?? "[]"); } catch { return []; } });
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const log = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLTextAreaElement>(null);
  useEffect(() => { sessionStorage.setItem(KEY, JSON.stringify(msgs.slice(-40))); }, [msgs]);
  useEffect(() => { log.current?.scrollTo({ top: log.current.scrollHeight, behavior: "smooth" }); }, [msgs, busy]);

  const send = async (text: string) => {
    const q = text.trim();
    if (!q || busy) return;
    const history = [...msgs.filter((m) => !m.err), { role: "user" as const, text: q }];
    setMsgs((m) => [...m, { role: "user", text: q, sees }]);
    setDraft("");
    setBusy(true);
    try {
      const r = await fetch("/api/chat", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ messages: history.slice(-20).map(({ role, text }) => ({ role, text })), screen: forView(screen) }),
      });
      const j = await r.json().catch(() => ({ detail: r.statusText }));
      if (!r.ok) throw new Error(typeof j.detail === "string" ? j.detail : JSON.stringify(j.detail));
      setMsgs((m) => [...m, { role: "model", text: j.text, tools: j.tools, ms: j.ms, model: j.model, skipped: j.skipped }]);
    } catch (e) {
      setMsgs((m) => [...m, { role: "model", text: (e as Error).message, err: true }]);
    } finally {
      setBusy(false);
      box.current?.focus();
    }
  };

  return (
    <aside className="chat">
      <header className="ch-top">
        <span className="ch-tag">AI</span>
        <span className="ch-title">ANALYST</span>
        <span className="ch-model num">{st?.model ? `GEMINI · ${st.model}` : st ? "NOT CONNECTED" : "…"}</span>
        <button className="btn" onClick={() => setMsgs([])} disabled={!msgs.length || busy} title="Clear the conversation">CLEAR</button>
        <button className="btn" onClick={onClose} title="Hide (F9)">×</button>
      </header>
      <div className="ch-sees num" title="What the analyst is shown with each question">SEES ▸ <span className="amber">{sees}</span></div>

      <div className="ch-log" ref={log}>
        {st && !st.configured && (
          <div className="ch-setup">
            <div className="ch-h">Connect Gemini</div>
            <p>Set a server environment variable (on Vercel: Project → Settings → Environment Variables; locally: a git-ignored <code>.env</code> at the repo root):</p>
            <pre>GEMINI_API_KEY = YOUR_KEY</pre>
            <p>Then redeploy (Vercel) or just ask again (local). Optional: <code>GEMINI_MODEL</code> (default: newest Flash model).</p>
            <p className="muted">The key stays on the server. Each question sends Google the chat and the corn data for this screen.</p>
          </div>
        )}
        {!msgs.length && st?.configured && (
          <div className="ch-empty">
            <p className="muted">Ask about anything on screen. The analyst can also look up any year, county or state itself.</p>
            {(SUGGEST[screen.view] ?? SUGGEST.OVR).map((s) => <button key={s} className="ch-sug" onClick={() => send(s)}>{s}</button>)}
          </div>
        )}
        {msgs.map((m, i) => (
          <div key={i} className={`ch-msg ${m.role} ${m.err ? "err" : ""}`}>
            {m.role === "user"
              ? <><div className="ch-q"><span className="amber">&gt;</span> {m.text}</div>{m.sees && <div className="ch-meta num">ON {m.sees}</div>}</>
              : <>
                  <div className="ch-a">{m.err ? <p className="neg">{m.text}</p> : <Md text={m.text} />}</div>
                  {!!(m.tools?.length || m.ms) && (
                    <div className="ch-meta num">{m.tools?.length ? `LOOKED UP ${m.tools.join(" · ")}` : ""}{m.ms ? `  ${(m.ms / 1000).toFixed(1)}s` : ""}{m.model ? `  ${m.model}` : ""}{m.skipped?.length ? `  (skipped: ${m.skipped.join(", ")})` : ""}</div>
                  )}
                </>}
          </div>
        ))}
        {busy && <div className="ch-msg model"><div className="ch-a ch-think num">THINKING<span className="dots" /></div></div>}
      </div>

      <form className="ch-in" onSubmit={(e) => { e.preventDefault(); send(draft); }}>
        <textarea ref={box} value={draft} rows={2} placeholder={st?.configured === false ? "Add the key first (see above)" : "Ask about this screen…  (Enter to send)"}
                  onChange={(e) => setDraft(e.target.value)} disabled={busy}
                  onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); send(draft); } }} />
        <button className="go-btn" type="submit" disabled={busy || !draft.trim()}>ASK</button>
      </form>
    </aside>
  );
}
