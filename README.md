# CORN terminal

Early US corn yield forecasts from public satellite images (MODIS), weather (gridMET) and USDA's weekly crop report, for every county where USDA publishes a corn yield (41 states, 2,262 counties), tested walk-forward on 2011–2025. IIM Ahmedabad capstone. Research use, not investment advice.

The terminal is a React app (`frontend/`) on a read-only FastAPI backend (`backend/`) that serves everything from Postgres.

## Layout

The layout follows Vercel's [FastAPI example](https://github.com/vercel/examples/tree/main/python/fastapi).

```
main.py            Vercel entrypoint: exposes the FastAPI `app`
pyproject.toml     Python dependencies (.python-version: 3.12)
backend/app/       API: main.py (routes), auth.py (login), store.py (Postgres), chat.py (Gemini analyst)
frontend/          React + Vite + ECharts source
web/               built frontend, served by the app behind the login (not public/, which Vercel's CDN serves to anyone)
.env.example       the environment variables; copy to .env for local runs
```

## Environment variables

| Name | What it is |
|---|---|
| `POSTGRES_URL` | Postgres connection URL. Vercel's Supabase integration sets it. `DATABASE_URL`, or `PG_HOST` / `PG_PORT` / `PG_USER` / `PG_PASSWORD` / `PG_DB`, also work. |
| `GEMINI_API_KEY` | Google Gemini key for the AI analyst. It never reaches the browser. |
| `GEMINI_MODEL` | Optional. Which Gemini model to use; the default is the newest Flash model. |
| `APP_USERNAME` | The shared username for the login screen. |
| `APP_PASSWORD` | The shared password. Use 16 or more random characters. |
| `GUEST_PASSWORD` | Optional. Turns on a second, guest account for visitors (username `guest`, or `GUEST_USERNAME`). |
| `SESSION_SECRET` | Optional. Mixed into the cookie key. Each account's key also uses its own password, so changing a password signs out only that account. |

There are no secrets in this repository. `.env` is git-ignored.

Until a database is connected, the site loads and reports `DATA MISSING`; `/api/health` says the database is not configured.

## Login

Every page, file and API call needs a signed-in session: one shared username and password, set as `APP_USERNAME` and `APP_PASSWORD`. A session lasts 7 days in an HttpOnly cookie; `LOG OUT` (top right, or type `LOGOUT`) ends it. A wrong password costs a one-second wait. On Vercel the site serves nothing until both variables are set. Locally, with neither set, login is off.

**Guest link.** With `GUEST_PASSWORD` set, a link to `/login?invite=<GUEST_PASSWORD>` opens the sign-in form already filled in with the guest account; the visitor presses Sign in. The link only fills the form, so crawlers that follow it never get a session. Treat the guest password as semi-public (it is in any page that links this way): change `GUEST_PASSWORD` and redeploy to cut guests off without touching the main login.

## Data the API reads

The schema comes from the corn pipeline, which is not part of this repo:

- `app.terminal_files (path text, content jsonb, bytes int, sha256 char(64), updated_at timestamptz)`: one JSON document per screen. Examples: `overview.json`, `national.json`, `years/2012.json`, `map/2012.json`, `counties.geojson`.
- `media.images (name text, kind text, year smallint, width int, height int, bytes int, sha256 char(64), png bytea, meta jsonb)`: late-July satellite pictures.
- `model.runs (run_id text, is_current bool, ...)`: which model run is live.

## Run locally

```bash
python -m venv .venv && . .venv/bin/activate
pip install fastapi "uvicorn[standard]" httpx pydantic "psycopg[binary]"
cp .env.example .env                  # fill in Postgres and, optionally, Gemini
(cd frontend && npm ci && npm run build)   # writes web/
uvicorn main:app --reload --port 8010      # http://127.0.0.1:8010
```

For frontend work, run `cd frontend && npm run dev` (port 5174). It sends `/api` to port 8010.

## Deploy on Vercel

1. In Vercel, import this GitHub repo. Vercel detects FastAPI from `main.py`; no build settings are needed.
2. Add the environment variables: connect Supabase from Vercel's integrations (this sets `POSTGRES_URL`), then add `GEMINI_API_KEY`, `APP_USERNAME` and `APP_PASSWORD`.
3. Load the three tables above into the Supabase database, then redeploy.

`web/` is committed already built, so Vercel needs no Node build step. After changing the frontend, run `npm run build` in `frontend/` and commit `web/`.

The phone layout is built in: the function bar swipes sideways, the AI analyst opens full-screen, and on maps you tap a county to pick it.
