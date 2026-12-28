"""CORN terminal API: read-only. Every screen is served from Postgres (the golden data source):
JSON from app.terminal_files (written by the corn pipeline), satellite pictures from media.images.

Run locally:  uvicorn main:app --reload --port 8010   (from the repo root; see README)
On Vercel, main.py at the repo root exposes `app`. The built frontend lives in web/ (not public/, which Vercel's
CDN would serve without a login), so every page, asset and API call passes the login check in auth.py.
"""
import re
import time
from pathlib import Path

import psycopg
from fastapi import FastAPI, HTTPException, Request
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.responses import FileResponse, HTMLResponse, JSONResponse, Response
from fastapi.staticfiles import StaticFiles

from . import auth, store
from .chat import router as chat_router

ROOT = Path(__file__).resolve().parents[2]
DIST = ROOT / "web"                          # frontend build output (frontend: npm run build)

app = FastAPI(title="CORN terminal API", version="2.0")
app.add_middleware(GZipMiddleware, minimum_size=2000)
app.include_router(chat_router)              # /api/chat: Gemini analyst (key stays server-side)
app.include_router(auth.router)              # /login, /logout
app.middleware("http")(auth.guard)          # outermost: nothing is served without a session


@app.exception_handler(psycopg.OperationalError)
def db_down(_: Request, exc: psycopg.OperationalError):
    # Never echo the driver message: it can contain the host name.
    return JSONResponse({"detail": "database unavailable"}, status_code=503)


def load(name: str) -> Response:
    body = store.text(name)
    if body is None:
        raise HTTPException(404, f"{name} not built yet: run the corn pipeline (it writes Postgres)")
    return Response(body, media_type="application/json")


@app.get("/api/health")
def health():
    t0 = time.perf_counter()
    if not store.configured():
        return {"ok": False, "source": "postgres", "database": "not configured (set POSTGRES_URL)"}
    need = ["overview.json", "national.json", "correlation.json", "states.json", "inputs.json"]
    try:
        have = set(store.paths(""))
    except psycopg.Error:
        return {"ok": False, "source": "postgres", "database": "unreachable or not loaded yet"}
    h = store.health()
    ov = store.obj("overview.json") or {}
    return {"ok": all(f in have for f in need), "source": "postgres", "login": auth.enabled(),
            "files": {f: f in have for f in need},
            "images": h["images"], "built": ov.get("built"), "current_run": h["current_run"],
            "ms": round((time.perf_counter() - t0) * 1000, 1)}


@app.get("/api/overview")
def overview():
    return load("overview.json")


@app.get("/api/national")
def national():
    return load("national.json")


@app.get("/api/correlation")
def correlation():
    return load("correlation.json")


@app.get("/api/states")
def states():
    return load("states.json")


@app.get("/api/inputs")
def inputs():
    return load("inputs.json")


@app.get("/api/years")
def years():
    return sorted(int(p[len("years/"):-len(".json")]) for p in store.paths("years/"))


@app.get("/api/years/{year}")
def year(year: int):
    return load(f"years/{year}.json")


@app.get("/api/geo/{name}")
def geo(name: str):
    if name not in ("counties", "states", "us_states"):
        raise HTTPException(404, "geo is counties, states or us_states")
    return load(f"{name}.geojson")


@app.get("/api/images")
def images():
    return store.images()


@app.get("/api/map/counties")
def map_counties():
    return load("map/counties.json")


@app.get("/api/map/{year}")
def map_year(year: int):
    return load(f"map/{year}.json")


IMG_NAME = re.compile(r"^(ndvi|anom)_\d{4}\.png$")


@app.get("/api/images/{name}")
def image(name: str):
    png = store.image(name) if IMG_NAME.match(name) else None
    if png is None:
        raise HTTPException(404, "no such image")
    return Response(png, media_type="image/png", headers={"Cache-Control": "public, max-age=86400"})


@app.get("/", include_in_schema=False)
def home():
    index = DIST / "index.html"
    if index.exists():
        return FileResponse(index)
    return HTMLResponse("<h1>CORN terminal API</h1><p>Frontend not built. API docs: <a href='/docs'>/docs</a></p>")


if DIST.exists():                            # served behind the login (see auth.guard)
    app.mount("/", StaticFiles(directory=DIST, html=True), name="frontend")
