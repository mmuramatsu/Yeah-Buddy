# Yeah!Buddy — Personal Gym Trainer Management App

A lightweight, single-user Progressive Web App (PWA) for managing personal workout splits, executing gym sessions one-handed on mobile, and tracking workout adherence & lift progression. Runs as a single Docker container with SQLite persistence.

## Features

- **Unified Tabbed Shell (User | Admin):** Instant tab switching via bottom nav (mobile) or top nav (desktop) while preserving active workout state, edited sets, and running rest timers.
- **Today's Workout:** Automatic sequential split rotation with wrap-around, quick manual day switcher, pre-filled weights/reps from the most recent completed session (falling back to default weight), ≥ 44×44 px steppers and one-tap set check-offs, optional auto-starting non-blocking rest timer (`-15s` / `+15s` / `Skip` + audio & haptic cue), and post-workout summary modal.
- **Statistics & History:** Total sessions, weekly count, consecutive weekly streak, 12-week adherence calendar heatmap, average duration per training day, recent 20 sessions log, and per-exercise progression charts (max weight, total volume, total reps).
- **Routine & Exercise Admin:** Create, rename, drag-and-drop or arrow reorder, and soft-archive training days and exercises without ever breaking historical logs; one-click routine JSON import (append or replace active split with preview), full JSON export, and SQLite online `.db` backup download.
- **PWA, Offline Buffering & Reverse-Proxy Auth Ready:** Installable standalone PWA (`manifest.webmanifest` with `crossorigin="use-credentials"`), Workbox service worker excluding `/api/*` and `/cdn-cgi/*`, `localStorage` workout buffering with automatic idempotent retry queue, and expired proxy-auth session detection.

> **Security Note:** Yeah!Buddy is designed for personal, single-user self-hosting and intentionally has **no built-in authentication**. If hosting beyond `localhost`, place it behind a private network/VPN (e.g., Tailscale, WireGuard) or a reverse-proxy authentication layer (e.g., Cloudflare Access, Authelia, Authentik, Caddy/Nginx basic auth).

## Project Structure

```text
Yeah!Buddy/
├── backend/
│   ├── app/
│   │   ├── main.py           # FastAPI app, static SPA serving, lifespan DB init
│   │   ├── database.py       # SQLite connection helper, WAL + FK pragmas, schema DDL
│   │   ├── schemas.py        # Pydantic v2 models
│   │   └── routers/
│   │       ├── days.py       # Training days & exercises CRUD + reorder
│   │       ├── workouts.py   # Active session, rotation, start, idempotent upsert, finish
│   │       └── stats.py      # Stats summary, exercise progression, JSON/SQLite export & import
│   ├── tests/
│   │   └── test_api.py       # Pytest API & SQLite reliability suite
│   ├── requirements.txt
│   └── requirements-dev.txt
├── frontend/
│   ├── public/icons/         # PWA icons (192x192, 512x512, maskable, apple-touch-icon)
│   ├── src/
│   │   ├── api/              # Fetch wrapper with proxy-auth redirect detection
│   │   ├── components/
│   │   │   ├── UserTab/      # TodayWorkout, ExerciseCard, RestTimer, StatsView, Summary
│   │   │   └── AdminTab/     # DayManager, ExerciseForm, ExportControls (Import/Export)
│   │   ├── hooks/            # useActiveWorkout, useRestTimer, useTheme
│   │   ├── App.tsx
│   │   └── main.tsx
│   ├── index.html
│   ├── vite.config.ts        # vite-plugin-pwa config (useCredentials + /api/* & /cdn-cgi/* denylist)
│   └── package.json
├── Dockerfile                            # Multi-stage build (node:20-alpine -> python:3.15-slim)
├── docker-compose.yml                    # Standalone deployment (port 3002)
└── docker-compose.cloudflare.example.yml # Optional Cloudflare Tunnel deployment (no host ports)
```

## Quick Start (Docker)

```bash
docker compose up -d --build
```

Open `http://localhost:3002`. SQLite data is persisted in `./data/gym.db`.

Optional environment variables (e.g., via `.env`):
- `PORT` — host port to bind (default `3002`)
- `TZ` — timezone used for weekly stats and adherence calendar (default `UTC`, e.g. `America/Sao_Paulo`)

## Optional: Cloudflare Tunnel + Zero Trust Deployment

To expose Yeah!Buddy privately over an existing `cloudflared` Docker network with **no exposed host ports**:

1. Copy the example compose file (the copy is gitignored):

   ```bash
   cp docker-compose.cloudflare.example.yml docker-compose.cloudflare.yml
   ```

2. Edit `docker-compose.cloudflare.yml` and set `networks.cloudflared_net.name` to your existing `cloudflared` Docker network name.
3. Build and start the container:

   ```bash
   docker compose -f docker-compose.cloudflare.yml up -d --build
   ```

4. In Cloudflare Zero Trust:
   - Add a Public Hostname (e.g., `gym.yourdomain.com`) pointing to `http://gym-app:3002`.
   - Attach your Cloudflare Access Self-Hosted Application policy (recommended session duration: 1 month).

## Local Development

### 1. Backend

```bash
cd backend
python -m venv .venv
# Linux/macOS: source .venv/bin/activate
# Windows PowerShell: .venv\Scripts\Activate.ps1
pip install -r requirements-dev.txt
uvicorn app.main:app --reload --port 3002
```

Run backend tests:

```bash
PYTHONPATH=backend pytest backend/tests -v
```

### 2. Frontend

```bash
cd frontend
npm install
npm run dev
```

For a single-origin production preview (FastAPI serving the built frontend):

```bash
cd frontend && npm run build
cd ../backend && uvicorn app.main:app --host 0.0.0.0 --port 3002
```
