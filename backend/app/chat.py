"""AI analyst for the CORN terminal: Google Gemini, answering only from the terminal's own data (Postgres).

The key never reaches the browser. It is read on every request (so editing .env needs no restart)
from the environment variable GEMINI_API_KEY (on Vercel: a project environment variable), or locally from
`gemini_api_key = ...` in a git-ignored .env at the repo root.
Optional: GEMINI_MODEL / gemini_model (default: the newest "flash" model the key can use).

Each question carries what is on screen (view, year, as-of, selected county ...). The matching data
goes into the prompt; anything else the model can fetch itself through function calls
(get_year_story, get_county, list_counties, get_state, get_correlation, get_national).
What is sent to Google: the question, the chat so far, and corn-terminal data (no personal data).
"""
from __future__ import annotations

import json
import os
import re
import time
from pathlib import Path
from typing import Any, Callable

import httpx
from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field

ROOT = Path(__file__).resolve().parents[2]
ENV_PATH = ROOT / ".env"                       # repo root .env (local only, git-ignored)
API = "https://generativelanguage.googleapis.com/v1beta"
MAX_TOOL_ROUNDS = 6

router = APIRouter()


# ------------------------------------------------------------------ settings (never logged)
def _env(name: str) -> str | None:
    v = os.environ.get(name.upper()) or os.environ.get(name.lower())
    if v:
        return v.strip()
    if ENV_PATH.exists():
        for line in ENV_PATH.read_text().splitlines():
            if "=" in line and line.split("=", 1)[0].strip().lower() == name.lower():
                return line.split("=", 1)[1].strip().strip('"').strip("'") or None
    return None


# Measured 2026-12-27 on this key: 3-flash-preview ~1.6 s, 2.5-flash ~2 s, 3.6-flash ~8 s,
# flash-latest ~45 s, 3.7/3.8-flash timed out (>60 s). So: fast models first, fall back on stalls.
PREFER = ["gemini-3-flash-preview", "gemini-2.5-flash", "gemini-3.6-flash", "gemini-3.5-flash", "gemini-flash-latest"]
CALL_TIMEOUT = 30          # seconds per Gemini call before trying the next model
TOTAL_BUDGET = 100         # seconds per question, all attempts together
_names: dict[str, tuple[list[str], float]] = {}
_good: dict[str, str] = {}  # last model that answered (tried first next time)


def _available(key: str) -> list[str]:
    hit = _names.get(key[-6:])
    if hit and time.time() - hit[1] < 6 * 3600:
        return hit[0]
    names: list[str] = []
    try:
        r = httpx.get(f"{API}/models", params={"pageSize": 1000}, headers={"x-goog-api-key": key}, timeout=20)
        if r.status_code == 200:
            names = [m["name"].removeprefix("models/") for m in r.json().get("models", [])
                     if "generateContent" in m.get("supportedGenerationMethods", [])]
    except httpx.HTTPError:
        pass
    _names[key[-6:]] = (names, time.time())
    return names


def _models(key: str) -> list[str]:
    """Order to try: gemini_model from .env, then the last one that worked, then PREFER (if the key has them)."""
    names = _available(key)
    first = [m.removeprefix("models/") for m in [_env("gemini_model"), _good.get(key[-6:])] if m]
    pref = [m for m in PREFER if not names or m in names]
    out: list[str] = []
    for m in first + pref + ["gemini-2.5-flash"]:
        if m not in out:
            out.append(m)
    return out


def _pick_model(key: str) -> str:
    return _models(key)[0]


# ------------------------------------------------------------------ data helpers
_cache: dict[str, tuple[float, Any]] = {}


def load(name: str):
    """Parsed terminal file from Postgres (database corn, app.terminal_files), or None."""
    from . import store
    return store.obj(name)


def rnd(x, d=2):
    """Round floats so the prompt stays small."""
    if isinstance(x, float):
        return round(x, d if abs(x) < 1000 else 0)
    if isinstance(x, dict):
        return {k: rnd(v, d) for k, v in x.items() if v is not None}
    if isinstance(x, list):
        return [rnd(v, d) for v in x]
    return x


ABBR = {"AL": "Alabama", "AZ": "Arizona", "AR": "Arkansas", "CA": "California", "CO": "Colorado",
        "CT": "Connecticut", "DE": "Delaware", "FL": "Florida", "GA": "Georgia", "ID": "Idaho",
        "IL": "Illinois", "IN": "Indiana", "IA": "Iowa", "KS": "Kansas", "KY": "Kentucky", "LA": "Louisiana",
        "ME": "Maine", "MD": "Maryland", "MA": "Massachusetts", "MI": "Michigan", "MN": "Minnesota",
        "MS": "Mississippi", "MO": "Missouri", "MT": "Montana", "NE": "Nebraska", "NV": "Nevada",
        "NH": "New Hampshire", "NJ": "New Jersey", "NM": "New Mexico", "NY": "New York",
        "NC": "North Carolina", "ND": "North Dakota", "OH": "Ohio", "OK": "Oklahoma", "OR": "Oregon",
        "PA": "Pennsylvania", "RI": "Rhode Island", "SC": "South Carolina", "SD": "South Dakota",
        "TN": "Tennessee", "TX": "Texas", "UT": "Utah", "VT": "Vermont", "VA": "Virginia", "WA": "Washington",
        "WV": "West Virginia", "WI": "Wisconsin", "WY": "Wyoming"}


def _counties() -> dict[str, dict]:
    st = load("map/counties.json") or {"counties": []}
    return {c["fips"]: c for c in st["counties"]}


def find_county(query: str) -> list[dict]:
    q = query.strip()
    cs = _counties()
    if re.fullmatch(r"\d{4,5}", q):
        c = cs.get(q.zfill(5))
        return [c] if c else []
    toks = re.split(r"[,\s]+", q.lower().replace(" county", ""))
    state = None
    for i in range(len(toks)):                               # longest state-name suffix, or a 2-letter code
        tail = " ".join(toks[i:])
        full = next((v for v in ABBR.values() if v.lower() == tail), None) or ABBR.get(tail.upper()) if tail else None
        if full:
            state, toks = full, toks[:i]
            break
    name = " ".join(toks).strip()
    hits = [c for c in cs.values() if (not state or c["state"] == state)
            and (c["name"].lower() == name or (not name and state))]
    if not hits and name:
        hits = [c for c in cs.values() if (not state or c["state"] == state) and c["name"].lower().startswith(name)]
    if not hits and state:                                   # 'Washington' etc.: a county named like a state
        whole = q.lower().replace(" county", "").replace(",", " ").split()
        hits = [c for c in cs.values() if c["name"].lower() == " ".join(whole)]
    return sorted(hits, key=lambda c: -(c.get("prod_5y") or 0))


def county_year(fips: str, year: int) -> dict | None:
    m = load(f"map/{year}.json")
    if not m:
        return None
    return next((c for c in m["counties"] if c["fips"] == fips), None)


def county_detail(c: dict, year: int | None) -> dict:
    out = {k: c.get(k) for k in ("fips", "name", "state", "acres_5y", "share_5y", "scores", "matrix_n")}
    out["prod_5y_mbu"] = c["prod_5y"] / 1e6 if c.get("prod_5y") else None
    out["acres_5y_unit"] = "harvested acres/yr (2021-2025 avg)"
    out["prod_5y_unit"] = "million bushels/yr (2021-2025 avg)"
    out["scores_note"] = ("per as-of over test years 2011-2025: r = correlation of predicted vs actual yield gap "
                          "(ours = full model, img = images only, ndvi = raw NDVI); rmse bu/ac; bias bu/ac")
    out["share_5y_unit"] = "% of the US total from counties with USDA county yields"
    out["yield_history"] = {y: {"yield_bu_ac": v[0], "harvested_acres": v[1]} for y, v in c.get("hist", {}).items()}
    out["test_path"] = {y: dict(zip(["final", "trend", "ours_aug15", "images_aug15"], v)) for y, v in c.get("path", {}).items()}
    st = load("map/counties.json") or {}
    if c.get("matrix"):
        out["correlation_matrix"] = {"vars": st.get("matrix_vars"), "r": c["matrix"],
                                     "note": "Aug 15 inputs vs yield gap 2003-2025 (descriptive)"}
    if year:
        cy = county_year(c["fips"], year)
        if cy:
            out[f"year_{year}"] = {**cy, "units": "trend/yield bu/ac; 'ours'/'images' = predicted gap from trend "
                                   "(bu/ac); push = bu/ac each input group moved the forecast; x = model inputs "
                                   "(_anom = vs county normal; heat = degree-days >30C; rain mm; vpd kPa; "
                                   "cond_anom = weekly-report condition vs normal)"}
    return rnd(out)


# ------------------------------------------------------------------ tools Gemini may call
def t_get_national(**_):
    return {"rows": rnd(load("national.json")),
            "keys": "yield bu/acre; harvested_mac = million acres; ours_/images_/ratings_<asof> = our full model / "
                    "satellite-only / weekly-report-only forecasts; usda_<month> = USDA WASDE/Crop Production estimate"}


def t_get_year_story(year: int, **_):
    y = load(f"years/{int(year)}.json")
    if not y:
        return {"error": f"no year story for {year}; test years are 2011-2026"}
    top = sorted(y["counties"], key=lambda c: -(c.get("w") or 0))[:10]
    return rnd({"year": y["year"], "national": y["national"], "steps": y["steps"], "states": y["states"],
                "county_corr": y["county_corr"], "biggest_counties": top, "images": y.get("images")})


def t_get_county(query: str, year: int | None = None, **_):
    hits = find_county(str(query))
    if not hits:
        return {"error": f"no corn county matches '{query}' (covered: the 41 states where USDA publishes county corn yields)"}
    if len(hits) > 1 and not re.fullmatch(r"\d{4,5}", str(query)):
        exact = [h for h in hits if h["name"].lower() == str(query).split(",")[0].strip().lower()]
        if len(exact) != 1:
            return {"matches": [{"fips": h["fips"], "name": h["name"], "state": h["state"],
                                 "prod_5y_mbu": rnd((h.get("prod_5y") or 0) / 1e6)} for h in hits[:12]],
                    "note": "several counties match: call again with the fips"}
        hits = exact
    return county_detail(hits[0], int(year) if year else None)


def t_list_counties(year: int, sort_by: str = "production", state: str | None = None, n: int = 15,
                    asof: str = "Aug 15", **_):
    m = load(f"map/{int(year)}.json")
    if not m:
        return {"error": f"no county map for {year}"}
    names = _counties()
    st = ABBR.get(state.upper(), state) if state else None
    rows = []
    for c in m["counties"]:
        info = names.get(c["fips"], {})
        if st and info.get("state", "").lower() != st.lower():
            continue
        a = c.get("a", {}).get(asof) or {}
        tr = c.get("trend")
        ours = tr + a["ours"] if tr is not None and a.get("ours") is not None else None
        rows.append({"fips": c["fips"], "name": info.get("name"), "state": info.get("state"),
                     "trend": tr, "final": c.get("yield"), "ours": ours,
                     "images": tr + a["images"] if tr is not None and a.get("images") is not None else None,
                     "acres": c.get("acres"), "actual_gap": c.get("actual_gap"),
                     "miss": (ours - c["yield"]) if ours is not None and c.get("yield") is not None else None,
                     "prod_ours_mbu": ours * c["acres"] / 1e6 if ours is not None and c.get("acres") else None,
                     "push": a.get("push")})
    key = {"production": lambda r: -(r["prod_ours_mbu"] or 0),
           "worst_gap": lambda r: r["actual_gap"] if r["actual_gap"] is not None else 1e9,
           "best_gap": lambda r: -(r["actual_gap"] if r["actual_gap"] is not None else -1e9),
           "biggest_miss": lambda r: -abs(r["miss"]) if r["miss"] is not None else 0,
           "weather_push": lambda r: (r["push"] or {}).get("weather", 0)}.get(sort_by)
    if not key:
        return {"error": "sort_by is production, worst_gap, best_gap, biggest_miss or weather_push"}
    rows.sort(key=key)
    return rnd({"year": year, "asof": asof, "sort_by": sort_by, "total_counties": len(rows),
                "rows": rows[:max(1, min(int(n), 40))]})


def t_get_state(state: str, **_):
    st = ABBR.get(state.upper(), state)
    rows = [r for r in (load("states.json") or []) if r["state"].lower() == st.lower()]
    if not rows:
        return {"error": f"no state rows for {state}; covered: the 41 states where USDA publishes county corn yields"}
    return {"rows": rnd(rows), "units": "bu/acre; ours/images = Sep 1 forecasts"}


def t_get_correlation(**_):
    return rnd(load("correlation.json"))


def t_get_inputs(year: int, **_):
    return {"rows": rnd([r for r in (load("inputs.json") or []) if r["year"] == int(year)]),
            "units": "acre-weighted national inputs; _anom = vs normal; heat = degree-days >30C; rain mm; vpd kPa"}


TOOLS: dict[str, tuple[Callable, dict]] = {
    "get_national": (t_get_national, {
        "description": "US corn yield every year 2011-2026: USDA final and monthly estimates, trend, our "
                       "forecasts at Aug 1/Aug 15/Sep 1, satellite-only and report-only forecasts, acres.",
        "parameters": {"type": "object", "properties": {}}}),
    "get_year_story": (t_get_year_story, {
        "description": "One year's full story: forecast at each as-of date, what pushed it (images/report/weather), "
                       "national inputs, the reasoning lines, state results, county correlations, biggest counties.",
        "parameters": {"type": "object", "properties": {"year": {"type": "integer"}}, "required": ["year"]}}),
    "get_county": (t_get_county, {
        "description": "A county's corn profile: yield history and acres, 5-year production and share, track "
                       "record (r, RMSE), correlation matrix; with year, that year's forecast, pushes and inputs.",
        "parameters": {"type": "object", "properties": {
            "query": {"type": "string", "description": "FIPS code ('19169') or name with state ('Story, Iowa' / 'Story IA')"},
            "year": {"type": "integer", "description": "optional year 2011-2026"}}, "required": ["query"]}}),
    "list_counties": (t_list_counties, {
        "description": "Rank counties in a year: by production (our estimate), worst_gap / best_gap (actual vs "
                       "trend), biggest_miss (ours vs final) or weather_push. Optional state filter.",
        "parameters": {"type": "object", "properties": {
            "year": {"type": "integer"},
            "sort_by": {"type": "string", "enum": ["production", "worst_gap", "best_gap", "biggest_miss", "weather_push"]},
            "state": {"type": "string"}, "n": {"type": "integer"},
            "asof": {"type": "string", "enum": ["Aug 1", "Aug 15", "Sep 1"]}}, "required": ["year"]}}),
    "get_state": (t_get_state, {
        "description": "One state's yields 2011-2026: final, trend, our forecast, images-only, USDA Sep.",
        "parameters": {"type": "object", "properties": {"state": {"type": "string"}}, "required": ["state"]}}),
    "get_correlation": (t_get_correlation, {
        "description": "Correlation results: national, pooled and per-year county r, and per-input r.",
        "parameters": {"type": "object", "properties": {}}}),
    "get_inputs": (t_get_inputs, {
        "description": "National acre-weighted inputs (NDVI, heat, rain, VPD, condition) for a year at each as-of.",
        "parameters": {"type": "object", "properties": {"year": {"type": "integer"}}, "required": ["year"]}}),
}


# ------------------------------------------------------------------ what is on screen
class Screen(BaseModel):
    view: str = "OVR"
    year: int | None = None
    asof: str | None = None
    county: str | None = None
    state: str | None = None
    metric: str | None = None
    metric_label: str | None = None
    mode: str | None = None
    kind: str | None = None


def screen_context(s: Screen) -> tuple[str, Any]:
    """(one-line description, data shown on that screen)."""
    y = s.year
    parts = [f"view {s.view}"] + [f"{k} {v}" for k, v in
                                  [("year", y), ("as-of", s.asof), ("colour", s.metric_label or s.metric),
                                   ("mode", s.mode), ("state", s.state), ("picture", s.kind)] if v]
    v = s.view.upper()
    if v == "OVR":
        data = rnd(load("overview.json"))
    elif v == "YEAR" and y:
        data = t_get_year_story(y)
    elif v == "IMG" and y:
        meta = load("images.json") or {}
        nat = next((r for r in load("national.json") or [] if r["year"] == y), None)
        data = {"pictures": {k: m for k, m in meta.items() if m.get("year") == y},
                "national": rnd(nat), "note": "Pictures: late-July MODIS NDVI over corn fields (ndvi) and its "
                "difference from the 2000-2011 normal (anom; red = browner than normal, blue = greener)."}
    elif v == "CORR":
        data = t_get_correlation()
    elif v == "ACC":
        data = {"scores": rnd((load("overview.json") or {}).get("scores"))}
    elif v == "STATE" and s.state:
        data = t_get_state(s.state)
    elif v == "MAP" and y:
        data = {"selected_county": t_get_county(s.county, y) if s.county else None,
                "biggest_counties_this_year": t_list_counties(y, "production", n=10, asof=s.asof or "Aug 15")}
        if s.county:
            c = _counties().get(s.county)
            if c:
                parts.append(f"selected county {c['name']}, {c['state']} ({s.county})")
    else:
        data = None
    return ", ".join(parts), data


SYSTEM = """You are the analyst inside the CORN terminal, a research dashboard (IIM Ahmedabad capstone) that \
forecasts US corn yield and production from satellite images (MODIS NDVI over corn fields), the USDA weekly \
crop-condition report and GRIDMET weather, judged against official USDA numbers.

HOW THE MODEL WORKS (use this to explain):
- Unit: ~2,300 counties in the 41 states where USDA publishes county corn yields (all lower-48 corn states; \
~89% of US harvested corn acres in the national roll-up). Data source: the Postgres database `corn`.
- Target: county yield gap from its own past-only linear trend. Gradient-boosted trees, refit each year on \
earlier years only. Training data start in 2003 (first year with every input): the 2011 forecast is trained on \
2003-2010, 2012 on 2003-2011, ..., 2026 on 2003-2025. Test years 2011-2025 (graded vs USDA); 2026 is an as-of replay. \
National = US trend + acre-weighted mean county gap.
- Satellite pictures (Corn Belt view) exist for 2000-2026. On the IMG screen "training yr" marks 2000-2010: pictures with no \
graded forecast (2003-2010 are training data; 2000-2002 only help define "normal"). The anomaly picture compares \
late-July NDVI with the 2000-2011 average.
- Inputs as of Aug 1 / Aug 15 / Sep 1, only data available on that date: NDVI recent/peak/variability vs \
normal; rain, heat (degree-days >30C) and VPD by month; weekly-report condition vs normal.
- "Push" = how many bu/acre an input group moved the forecast (images, report, weather, combined interaction); \
"normal" = the forecast with all inputs at normal.
- Production = forecast yield x USDA harvested acres (images do not measure acreage).
- Pre-registered all-states test result: FAIL. Aug 1: ours RMSE 5.53 vs USDA August 4.20 bu/acre; Aug 15: \
5.36 vs USDA September 3.29. Average national miss on Aug 1: ours 2.9%, USDA August 1.9%, trend line ~6%. \
USDA is more accurate; say so plainly when relevant. 2026 is an as-of replay run in Dec 2026, not a live \
test (final due Jan 2027).

RULES:
- Answer from the data supplied or fetched with the tools. Call a tool rather than guess; never invent numbers.
- The question may be about a different year, county or state than the screen: fetch it with the tools.
- 2026: the USDA final is not out yet, so "accuracy" means comparing our 2026 forecasts with USDA's latest estimate (usda_nov) and with each other, plus the 2011-2025 track record. Say it is provisional.
- Claims about USDA only from USDA numbers in the data (national/state usda_* fields).
- If something is not in the data, say so. Do not give trading or investment advice; this is research.
- Units: yield bu/acre, production billion bushels (national) or million bushels (county), acres million (national).
- Be concise: at most ~150 words unless asked for detail. Plain words; explain jargon in a few words.

FORMAT (the panel renders this as a Bloomberg-style terminal; follow it exactly):
- Line 1: the answer in one sentence, with the key number(s).
- Then 1-3 short sections. Each starts with a heading line "### HEADING" (1-3 words, upper case).
- Under a heading, one fact per line as "- **LABEL:** text", LABEL 1-3 words upper case (e.g. "- **OURS:** 187.2 \
bu/ac (Sep 1)"). Keep each line under ~25 words.
- Plain text only: no LaTeX or $ signs, no tables, no emoji, no nested bullets, no bold inside the text.
- Numbers: 1 decimal for bu/ac, 2 for r, signed for gaps (+3.1 / -7.9), always with units.
- The user sees the screen described below; "this", "here", "the selected county" refer to it."""


class Msg(BaseModel):
    role: str = Field(pattern="^(user|model)$")
    text: str = Field(max_length=8000)


class ChatIn(BaseModel):
    messages: list[Msg] = Field(min_length=1, max_length=40)
    screen: Screen = Screen()


class Retry(Exception):
    """This model stalled or is overloaded: try the next one."""


def _gemini(key: str, model: str, body: dict, timeout: float) -> dict:
    try:
        r = httpx.post(f"{API}/models/{model}:generateContent", json=body,
                       headers={"x-goog-api-key": key}, timeout=httpx.Timeout(timeout, connect=10))
    except httpx.TimeoutException:
        raise Retry(f"{model} timed out")
    except httpx.HTTPError as e:
        raise HTTPException(502, f"Could not reach Gemini: {type(e).__name__}")
    if r.status_code != 200:
        try:
            msg = r.json().get("error", {}).get("message", "")
        except ValueError:
            msg = r.text[:200]
        if r.status_code in (400, 401, 403) and "key" in msg.lower():
            raise HTTPException(502, "Gemini rejected the API key (check GEMINI_API_KEY)")
        if r.status_code in (404, 429, 500, 503, 504) or "thinking" in msg.lower():
            raise Retry(f"{model} {r.status_code}")
        raise HTTPException(502, f"Gemini {r.status_code}: {msg[:300]}")
    return r.json()


def _config(model: str) -> dict:
    cfg = {"temperature": 0.3, "maxOutputTokens": 4096}
    if model.startswith("gemini-3"):
        cfg["thinkingConfig"] = {"thinkingLevel": "low"}     # quicker answers; plenty for lookups
    return cfg


@router.get("/api/chat/status")
def chat_status():
    key = _env("gemini_api_key")
    return {"configured": bool(key), "model": _pick_model(key) if key else None,
            "env": "GEMINI_API_KEY (server environment variable)"}


@router.post("/api/chat")
def chat(inp: ChatIn):
    key = _env("gemini_api_key")
    if not key:
        raise HTTPException(503, "No Gemini key yet: set the GEMINI_API_KEY environment variable on the server")
    t0 = time.perf_counter()
    desc, data = screen_context(inp.screen)
    nat = t_get_national()
    system = (SYSTEM + "\n\nUS NATIONAL TABLE, every year (JSON; " + nat["keys"] + "):\n"
              + json.dumps(nat["rows"], separators=(",", ":"))
              + f"\n\nON SCREEN NOW: {desc}.\nDATA ON THIS SCREEN (JSON):\n"
              + json.dumps(data, separators=(",", ":"))[:120_000])
    base = {"systemInstruction": {"parts": [{"text": system}]},
            "tools": [{"functionDeclarations": [{"name": n, **spec} for n, (_, spec) in TOOLS.items()]}]}
    skipped: list[str] = []
    for model in _models(key):
        left = TOTAL_BUDGET - (time.perf_counter() - t0)
        if left < 8:
            break
        try:
            out = _answer(key, model, {**base, "generationConfig": _config(model)}, inp, t0)
        except Retry as e:
            skipped.append(str(e))
            continue
        _good[key[-6:]] = model
        return {**out, "skipped": skipped}
    raise HTTPException(504, "Gemini is not answering right now (" + "; ".join(skipped) + "). Try again in a minute.")


def _answer(key: str, model: str, body: dict, inp: ChatIn, t0: float) -> dict:
    contents = [{"role": m.role, "parts": [{"text": m.text}]} for m in inp.messages]
    used: list[str] = []
    for _ in range(MAX_TOOL_ROUNDS + 1):
        left = TOTAL_BUDGET - (time.perf_counter() - t0)
        if left < 5:
            raise Retry(f"{model} out of time")
        res = _gemini(key, model, {**body, "contents": contents}, min(CALL_TIMEOUT, left))
        cand = (res.get("candidates") or [{}])[0]
        content = cand.get("content") or {"role": "model", "parts": []}
        calls = [p["functionCall"] for p in content.get("parts", []) if "functionCall" in p]
        if not calls:
            text = "".join(p.get("text", "") for p in content.get("parts", []) if not p.get("thought"))
            if not text:
                text = f"(No answer: Gemini stopped with {cand.get('finishReason', 'no candidates')}.)"
            usage = res.get("usageMetadata", {})
            return {"text": text.strip(), "model": model, "tools": used,
                    "tokens": {"in": usage.get("promptTokenCount"), "out": usage.get("candidatesTokenCount")},
                    "ms": round((time.perf_counter() - t0) * 1000)}
        contents.append(content)                     # keep the model turn as-is (thought signatures included)
        replies = []
        for c in calls:
            fn = TOOLS.get(c.get("name", ""), (None,))[0]
            args = c.get("args") or {}
            try:
                out = fn(**args) if fn else {"error": f"unknown tool {c.get('name')}"}
            except Exception as e:                   # noqa: BLE001 - report tool errors back to the model
                out = {"error": f"{type(e).__name__}: {e}"}
            used.append(f"{c.get('name')}({', '.join(f'{k}={v}' for k, v in args.items())})")
            replies.append({"functionResponse": {"name": c.get("name"), "response": {"result": out}}})
        contents.append({"role": "user", "parts": replies})
    raise HTTPException(502, "Gemini kept calling tools without answering; try a narrower question")
