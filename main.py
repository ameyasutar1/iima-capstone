"""Vercel entrypoint (same layout as vercel/examples python/fastapi): Vercel finds `app` here.

Local:  uvicorn main:app --reload --port 8010
"""
from backend.app.main import app  # noqa: F401
