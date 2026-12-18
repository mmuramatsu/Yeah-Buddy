"""FastAPI entry point for Yeah!Buddy: API routes, DB lifespan init, and SPA static serving."""

from __future__ import annotations

import mimetypes
import os
import sqlite3
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import Depends, FastAPI, HTTPException, status
from fastapi.responses import FileResponse, RedirectResponse

from app.database import get_db, init_db
from app.routers import days, stats, workouts
from app.schemas import HealthResponse

# Ensure .webmanifest has the proper MIME type on all platforms
mimetypes.add_type("application/manifest+json", ".webmanifest")


def _resolve_static_dir() -> Path | None:
    """Locate the built frontend static directory (Docker /app/static or local frontend/dist)."""
    env_dir = os.environ.get("STATIC_DIR")
    candidates: list[Path] = []
    if env_dir:
        candidates.append(Path(env_dir))
    candidates.extend(
        [
            Path("/app/static"),
            Path(__file__).resolve().parents[2] / "static",
            Path(__file__).resolve().parents[2] / "frontend" / "dist",
        ]
    )
    for candidate in candidates:
        if candidate.is_dir() and (candidate / "index.html").is_file():
            return candidate.resolve()
    return None


@asynccontextmanager
async def lifespan(_app: FastAPI):
    init_db()
    yield


app = FastAPI(
    title="Yeah!Buddy API",
    description="Personal Gym Trainer Management & Workout Tracker",
    version="1.0.0",
    lifespan=lifespan,
)


@app.get("/api/health", response_model=HealthResponse, tags=["health"])
def health_check(conn: sqlite3.Connection = Depends(get_db)) -> HealthResponse:
    """Health check endpoint verifying SQLite connectivity."""
    conn.execute("SELECT 1").fetchone()
    return HealthResponse(status="ok", db="connected")


app.include_router(days.router)
app.include_router(workouts.router)
app.include_router(stats.router)


@app.api_route("/api/{path:path}", methods=["GET", "POST", "PUT", "PATCH", "DELETE"], include_in_schema=False)
def api_not_found(path: str):
    """Ensure unknown /api/* paths return 404 JSON rather than SPA index.html."""
    raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=f"API route '/api/{path}' not found.")


@app.get("/reauth", include_in_schema=False)
def reauth_redirect():
    """Service-Worker-bypassed route used to trigger reverse-proxy / Cloudflare Access re-login."""
    return RedirectResponse(
        url="/",
        status_code=status.HTTP_302_FOUND,
        headers={"Cache-Control": "no-store"},
    )


@app.get("/{full_path:path}", include_in_schema=False)
def serve_spa(full_path: str):
    """Serve built frontend static assets and fallback to index.html for SPA routes."""
    static_dir = _resolve_static_dir()
    if static_dir is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Frontend static assets not found. Build the frontend or run the Vite dev server.",
        )

    if full_path:
        requested = (static_dir / full_path).resolve()
        # Prevent path traversal outside static_dir
        try:
            requested.relative_to(static_dir)
        except ValueError as exc:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Not found.") from exc

        if requested.is_file():
            headers: dict[str, str] = {}
            # Never long-cache the Service Worker, manifest, or HTML shell
            if requested.name in {"sw.js", "registerSW.js", "manifest.webmanifest"}:
                headers["Cache-Control"] = "no-cache"
            elif requested.name == "index.html":
                headers["Cache-Control"] = "no-cache"
                headers["X-App-Shell"] = "yeah-buddy"
            return FileResponse(requested, headers=headers)

    index_file = static_dir / "index.html"
    return FileResponse(
        index_file,
        headers={"Cache-Control": "no-cache", "X-App-Shell": "yeah-buddy"},
    )
