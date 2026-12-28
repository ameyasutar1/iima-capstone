"""Shared login for the whole site: every page, asset and API call needs a signed session cookie.

Credentials come from the server environment (Vercel secrets), never from the repo:
  APP_USERNAME    the shared username
  APP_PASSWORD    the shared password (use 16+ random characters)
  SESSION_SECRET  optional; signs the cookie. If unset, a key is derived from the username and
                  password, so changing the password logs everyone out.

On Vercel (VERCEL=1) the site refuses to serve anything until APP_USERNAME and APP_PASSWORD are set.
Locally, with neither set, login is off so `uvicorn main:app --reload` works as before.
"""
import asyncio
import base64
import hashlib
import hmac
import html
import os
import time
from urllib.parse import parse_qs, quote

from fastapi import APIRouter, Request
from fastapi.responses import HTMLResponse, JSONResponse, RedirectResponse

COOKIE = "corn_session"
MAX_AGE = 7 * 24 * 3600                      # stay signed in for a week
OPEN_PATHS = {"/login", "/logout", "/favicon.ico"}

router = APIRouter()


def _creds() -> tuple[str, str] | None:
    user, pw = os.getenv("APP_USERNAME", ""), os.getenv("APP_PASSWORD", "")
    return (user, pw) if user and pw else None


def enabled() -> bool:
    return _creds() is not None


def _on_vercel() -> bool:
    return bool(os.getenv("VERCEL"))


def _key(user: str, pw: str) -> bytes:
    secret = os.getenv("SESSION_SECRET")
    if secret:
        return hashlib.sha256(secret.encode()).digest()
    return hashlib.sha256(f"corn-session|{user}|{pw}".encode()).digest()


def _sign(payload: str, key: bytes) -> str:
    return hmac.new(key, payload.encode(), hashlib.sha256).hexdigest()


def make_cookie(user: str, pw: str) -> str:
    payload = base64.urlsafe_b64encode(f"{user}|{int(time.time()) + MAX_AGE}".encode()).decode()
    return f"{payload}.{_sign(payload, _key(user, pw))}"


def valid_cookie(value: str | None) -> bool:
    creds = _creds()
    if not creds or not value or "." not in value:
        return False
    payload, sig = value.rsplit(".", 1)
    if not hmac.compare_digest(sig, _sign(payload, _key(*creds))):
        return False
    try:
        user, exp = base64.urlsafe_b64decode(payload.encode()).decode().rsplit("|", 1)
        return user == creds[0] and int(exp) > time.time()
    except (ValueError, UnicodeDecodeError):
        return False


def _same(a: str, b: str) -> bool:
    return hmac.compare_digest(hashlib.sha256(a.encode()).digest(), hashlib.sha256(b.encode()).digest())


def _safe_next(path: str | None) -> str:
    # Only same-site paths: blocks open redirects such as //evil.com or https://evil.com.
    if not path or not path.startswith("/") or path.startswith("//") or "\\" in path:
        return "/"
    return path


async def guard(request: Request, call_next):
    """HTTP middleware: lets a request through only with a valid session (or when login is off)."""
    path = request.url.path
    creds = _creds()
    if creds is None:
        if not _on_vercel():
            return await call_next(request)              # local development: login off
        if path.startswith("/api/"):
            return JSONResponse({"detail": "login not configured"}, status_code=503)
        return HTMLResponse(_page(error="Login is not configured on the server yet (APP_USERNAME / APP_PASSWORD).",
                                  form=False), status_code=503)
    if path in OPEN_PATHS or valid_cookie(request.cookies.get(COOKIE)):
        return await call_next(request)
    if path.startswith("/api/") or path in ("/docs", "/redoc", "/openapi.json"):
        return JSONResponse({"detail": "login required"}, status_code=401)
    target = path + (f"?{request.url.query}" if request.url.query else "")
    return RedirectResponse(f"/login?next={quote(target, safe='')}", status_code=303)


@router.get("/login", include_in_schema=False)
def login_page(request: Request, next: str = "/"):
    if valid_cookie(request.cookies.get(COOKIE)):
        return RedirectResponse(_safe_next(next), status_code=303)
    return HTMLResponse(_page(next_path=_safe_next(next)), headers={"Cache-Control": "no-store"})


@router.post("/login", include_in_schema=False)
async def login(request: Request):
    form = {k: v[0] for k, v in parse_qs((await request.body()).decode("utf-8", "replace")).items()}
    nxt = _safe_next(form.get("next"))
    creds = _creds()
    user, pw = form.get("username", ""), form.get("password", "")
    if not creds or not (_same(user, creds[0]) & _same(pw, creds[1])):
        await asyncio.sleep(1.0)                         # slows down password guessing
        return HTMLResponse(_page(next_path=nxt, error="Wrong username or password.", user=user),
                            status_code=401, headers={"Cache-Control": "no-store"})
    resp = RedirectResponse(nxt, status_code=303)
    resp.set_cookie(COOKIE, make_cookie(*creds), max_age=MAX_AGE, httponly=True, samesite="lax",
                    secure=request.url.scheme == "https" or _on_vercel(), path="/")
    return resp


@router.get("/logout", include_in_schema=False)
def logout():
    resp = RedirectResponse("/login", status_code=303)
    resp.delete_cookie(COOKIE, path="/")
    return resp


def _page(next_path: str = "/", error: str = "", user: str = "", form: bool = True) -> str:
    err = f'<p class="err">{html.escape(error)}</p>' if error else ""
    body = f"""
      <form method="post" action="/login" autocomplete="on">
        <input type="hidden" name="next" value="{html.escape(next_path)}">
        <label>USERNAME<input name="username" value="{html.escape(user)}" autocomplete="username"
               autocapitalize="none" spellcheck="false" required autofocus></label>
        <label>PASSWORD<input name="password" type="password" autocomplete="current-password" required></label>
        <button type="submit">SIGN IN &lt;GO&gt;</button>
      </form>""" if form else ""
    return f"""<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<title>CORN terminal: sign in</title>
<style>
  :root {{ --bg:#000; --bg2:#0a0e14; --panel:#11161f; --border:#262f3d; --text:#d7dee8; --muted:#7d8796;
           --amber:#ff8000; --red:#ff3b30; --mono:"JetBrains Mono",ui-monospace,Menlo,monospace; color-scheme:dark; }}
  * {{ box-sizing:border-box; }}
  body {{ margin:0; min-height:100vh; display:flex; align-items:center; justify-content:center; padding:16px;
          background:var(--bg); color:var(--text); font:13px/1.4 var(--mono); }}
  .box {{ width:100%; max-width:360px; background:var(--panel); border:1px solid var(--border); }}
  .head {{ display:flex; align-items:stretch; background:var(--bg2); border-bottom:1px solid var(--border); }}
  .logo {{ background:var(--amber); color:#000; font-weight:700; letter-spacing:.12em; padding:10px 12px; }}
  .sub {{ padding:10px 12px; color:var(--muted); letter-spacing:.06em; }}
  form, .msg {{ padding:18px 16px 20px; display:flex; flex-direction:column; gap:14px; }}
  label {{ display:flex; flex-direction:column; gap:6px; color:var(--muted); font-size:11px; letter-spacing:.08em; }}
  input {{ background:#000; border:1px solid var(--border); color:var(--amber); font:15px var(--mono);
           padding:10px; outline:0; caret-color:var(--amber); }}
  input:focus {{ border-color:var(--amber); }}
  button {{ background:#1b1206; color:var(--amber); border:1px solid var(--amber); font:700 13px var(--mono);
            padding:11px; cursor:pointer; letter-spacing:.06em; }}
  button:hover {{ background:var(--amber); color:#000; }}
  .err {{ margin:0; padding:10px 16px 0; color:var(--red); }}
  .foot {{ padding:0 16px 14px; color:var(--muted); font-size:11px; }}
</style></head>
<body><main class="box">
  <div class="head"><div class="logo">CORN</div><div class="sub">US CORN YIELD TERMINAL</div></div>
  {err}{body}
  <div class="foot">Private: access by invitation.</div>
</main></body></html>"""
