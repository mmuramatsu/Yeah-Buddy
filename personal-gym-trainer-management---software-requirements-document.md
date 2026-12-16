# Software Requirements Document (SRD): Personal Gym Trainer Management App

## 1. Project Overview & Scope

**Goal:** Build a lightweight, single-user Progressive Web App (PWA) for managing personal gym workout splits, executing daily training sessions on mobile at the gym, and tracking historical workout statistics.

**Target Users & Access Model:**

* Strictly single-user (personal use).
* **No built-in authentication or multi-user management** is required in the application code. Access control and HTTPS termination are handled externally by an existing **Cloudflare Zero Trust** (Cloudflare Tunnel + Cloudflare Access) setup.
* Both operational modes—**User** (daily workout execution & stats) and **Admin** (routine & exercise configuration)—live in the same web application, separated by a top-level tab switcher.

**Target Environment:**

* Responsive web application (mobile-first for the User tab, desktop-friendly for the Admin tab).
* Installable as a **PWA** on Android and iOS home screens.
* Deployed on a VPS as a **single Docker container** attached to an existing `cloudflared` Docker network, using a mounted **SQLite** database file for persistence.

---

## 2. Architecture & Tech Stack

| Layer | Technology | Notes |
| :--- | :--- | :--- |
| **Backend** | Python 3.15+ / **FastAPI** / Uvicorn | Serves `/api/*` REST endpoints and static frontend assets from the same origin (no CORS needed). |
| **Database** | **SQLite** (built-in `sqlite3` or `aiosqlite`) | Single file persisted via Docker volume (`/app/data/gym.db`). WAL mode and foreign keys enabled. |
| **Frontend** | **React 18+ (TypeScript)** + **Vite** + **Tailwind CSS** | Single-Page Application (SPA) with optimistic UI updates and `localStorage` workout buffering. |
| **PWA** | `vite-plugin-pwa` (Workbox) | Generates Service Worker and Web App Manifest for installability and offline app-shell caching. |
| **Charts** | Recharts or Chart.js (lightweight) | For exercise progression and adherence statistics. |
| **Deployment** | Multi-stage **Docker** container | Stage 1 builds React/Vite bundle; Stage 2 runs FastAPI serving both API and built static files. |

---

## 3. Functional Requirements

### 3.1 Navigation & Layout

* **FR-01 (Unified Tabbed View):** Provide a persistent navigation bar (bottom bar on mobile, top bar on desktop) to switch instantly between:
  * **User Tab** (Today's Workout & Statistics)
  * **Admin Tab** (Training Days, Exercises & Data Export)
* **FR-02 (Active Session Guard):** Switching between the **User Tab** and **Admin Tab** during an active workout must preserve the in-progress workout state (checked sets, edited weights/reps, active timers) without data loss.

### 3.2 User Tab (Daily Workout & Statistics)

* **FR-03 (Today's Routine Selection):**
  * On load, automatically recommend the next training day in sequential rotation based on the most recently completed workout session (wrapping around from the last day back to Day 1).
  * Provide a quick selector/dropdown to manually switch to any other active training day.
* **FR-04 (Start Workout Session):**
  * Display a prominent **Start Workout** button.
  * Clicking it creates an `in_progress` session (`started_at` timestamp) and unlocks set check-off and weight/rep inputs.
* **FR-05 (Exercise Execution & Check-off):**
  * Display each exercise with its target sets, target rep range, notes (e.g., seat height/grip), and **pre-filled weight/reps** from the last completed session for that exercise (falling back to `default_weight`).
  * Allow the user to mark individual sets (or all sets of an exercise) as **Done**.
  * Allow quick inline adjustment of actual `weight_used` and `reps_done` per set with minimal typing (numeric input with steppers `+`/`-`).
* **FR-06 (Rest Timer):**
  * Checking off a set optionally triggers a non-blocking countdown timer initialized to the exercise's `rest_seconds` (with quick `+15s` / `-15s` / `Skip` controls and vibration/audio cue where supported).
* **FR-07 (Finish & Save Session):**
  * Clicking **Finish Workout** records `ended_at`, sets status to `completed`, calculates total duration and completion rate, persists all set logs to SQLite, and displays a concise summary modal/card.
  * Provide an option to **Abandon/Discard** an accidentally started session.
* **FR-08 (Statistics & History):**
  * Include a **Stats / History** sub-view within the User Tab showing:
    * Workout adherence calendar / weekly streak and total completed sessions.
    * Average workout duration per training day.
    * Exercise progression chart (max weight, total volume `sets * reps * weight`, and rep history over time) selectable by exercise.

### 3.3 Admin Tab (Routine & Exercise Management)

* **FR-09 (Training Day CRUD):** Create, rename, reorder (up/down or drag-and-drop), and archive/deactivate training days (e.g., *Day 1 - Chest*, *Day 2 - Back*, *Day 3 - Legs*).
* **FR-10 (Exercise CRUD):** Within any training day, add, edit, reorder, and archive exercises with:
  * `name` (required)
  * `target_sets` (integer, default `3`)
  * `target_reps` (string, e.g., `"8-12"`, `"10"`, `"AMRAP"`)
  * `default_weight` (float, nullable, kg)
  * `rest_seconds` (integer, default `90`)
  * `notes` (text, optional setup/execution cues)
* **FR-11 (Historical Integrity):** Editing or archiving a training day or exercise must **never** break or delete historical workout logs. Use soft-deletes (`is_active = 0` / `is_archived = 1`) and snapshot names (`day_name_snapshot`, `exercise_name_snapshot`) into session/log tables.
* **FR-12 (Data Backup & Export):** Provide one-click buttons in the Admin Tab to:
  * Download a JSON export of all routines and workout history.
  * Download a consistent snapshot of the raw SQLite `.db` file (using SQLite's online backup API).

### 3.4 PWA, Offline Resilience & Cloudflare Access

* **FR-13 (Installable PWA):** Include a valid `manifest.webmanifest` (`display: "standalone"`, theme/background colors, 192×192 and 512×512 maskable icons) and iOS meta tags (`apple-mobile-web-app-capable`).
* **FR-14 (Offline Buffering & Sync):**
  * Precache static app-shell assets via Service Worker (`vite-plugin-pwa`).
  * Persist active workout state in `localStorage` on every tap/edit.
  * Apply optimistic UI updates when checking off sets; if an API sync fails due to poor gym reception, queue/retry the idempotent sync automatically when connectivity returns and show a subtle sync-status indicator.
* **FR-15 (Cloudflare Access Compatibility):**
  * The `<link rel="manifest">` tag in `index.html` **MUST** include `crossorigin="use-credentials"` so browsers send the `CF_Authorization` cookie when fetching the manifest behind Cloudflare Access:

    ```html
    <link rel="manifest" href="/manifest.webmanifest" crossorigin="use-credentials" />
    ```
  * The Service Worker **MUST** exclude `/cdn-cgi/*` from caching and navigation fallbacks.
  * The frontend API client must detect expired Cloudflare Access sessions (e.g., opaque redirects or HTML responses on `/api/*`), preserve active workout data in `localStorage`, and prompt or trigger a full-page reload to re-authenticate cleanly.

---

## 4. Non-Functional Requirements

| ID | Category | Requirement |
| :--- | :--- | :--- |
| **NFR-01** | **Mobile-First UX** | Touch targets in the User Tab must be ≥ 44×44 px, operable one-handed during rest periods, with dark-mode support (default dark theme recommended for gym visibility). |
| **NFR-02** | **Performance** | Initial load < 1s on mobile; set check-offs must reflect instantaneously in the UI. |
| **NFR-03** | **Database Reliability** | SQLite must run with `PRAGMA foreign_keys = ON;` and `PRAGMA journal_mode = WAL;` on every connection. Schema migrations/initialization must run automatically on backend startup. |
| **NFR-04** | **Container Security** | The Docker container must expose **no host ports** (`ports:` omitted in `docker-compose.yml`) and listen on internal port `8000` over the shared `cloudflared` Docker network. |
| **NFR-05** | **Single-Container Build** | FastAPI serves the compiled Vite `dist/` directory on `/` (with SPA fallback to `index.html` for non-API routes) and API routes on `/api/*`. |

---

## 5. SQLite Database Schema

Initialize automatically on application startup if tables do not exist.

```sql
PRAGMA foreign_keys = ON;
PRAGMA journal_mode = WAL;

CREATE TABLE IF NOT EXISTS training_days (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    name        TEXT    NOT NULL,                 -- e.g., "Day 1 - Chest"
    sort_order  INTEGER NOT NULL DEFAULT 0,
    is_active   INTEGER NOT NULL DEFAULT 1,       -- 1 = active, 0 = archived
    created_at  TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);

CREATE TABLE IF NOT EXISTS exercises (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    training_day_id INTEGER NOT NULL REFERENCES training_days(id) ON DELETE RESTRICT,
    name            TEXT    NOT NULL,             -- e.g., "Incline Dumbbell Press"
    target_sets     INTEGER NOT NULL DEFAULT 3,
    target_reps     TEXT    NOT NULL DEFAULT '8-12',
    default_weight  REAL,                         -- kg (nullable for bodyweight)
    rest_seconds    INTEGER NOT NULL DEFAULT 90,
    notes           TEXT,                         -- seat pin, grip, cues
    sort_order      INTEGER NOT NULL DEFAULT 0,
    is_archived     INTEGER NOT NULL DEFAULT 0    -- 0 = active, 1 = archived
);

CREATE TABLE IF NOT EXISTS workout_sessions (
    id                  INTEGER PRIMARY KEY AUTOINCREMENT,
    training_day_id     INTEGER NOT NULL REFERENCES training_days(id) ON DELETE RESTRICT,
    day_name_snapshot   TEXT    NOT NULL,
    started_at          TEXT    NOT NULL,         -- ISO-8601 UTC
    ended_at            TEXT,                     -- ISO-8601 UTC
    status              TEXT    NOT NULL CHECK (status IN ('in_progress', 'completed', 'abandoned')),
    notes               TEXT
);

CREATE TABLE IF NOT EXISTS exercise_logs (
    id                      INTEGER PRIMARY KEY AUTOINCREMENT,
    session_id              INTEGER NOT NULL REFERENCES workout_sessions(id) ON DELETE CASCADE,
    exercise_id             INTEGER REFERENCES exercises(id) ON DELETE SET NULL,
    exercise_name_snapshot  TEXT    NOT NULL,
    set_number              INTEGER NOT NULL,
    reps_done               INTEGER,
    weight_used             REAL,
    is_completed            INTEGER NOT NULL DEFAULT 0,
    completed_at            TEXT,                 -- ISO-8601 UTC
    UNIQUE(session_id, exercise_id, set_number)
);

CREATE INDEX IF NOT EXISTS idx_exercises_day ON exercises(training_day_id, sort_order);
CREATE INDEX IF NOT EXISTS idx_sessions_started ON workout_sessions(started_at DESC);
CREATE INDEX IF NOT EXISTS idx_logs_session ON exercise_logs(session_id);
CREATE INDEX IF NOT EXISTS idx_logs_exercise ON exercise_logs(exercise_id, completed_at DESC);
```

---

## 6. REST API Specification

All endpoints are prefixed with `/api` and return `application/json` (except binary/file downloads). Use Pydantic models for request/response validation.

### 6.1 Health Check

* `GET /api/health` → `200 OK` `{ "status": "ok", "db": "connected" }`

### 6.2 Admin: Training Days

* `GET /api/days?include_archived=false`
  * Returns ordered list of training days, each including its ordered list of active exercises.
* `POST /api/days`
  * Body: `{ "name": "Day 1 - Chest", "sort_order": 0 }`
  * Returns created day (`201 Created`).
* `PATCH /api/days/{day_id}`
  * Body: `{ "name"?: string, "sort_order"?: int, "is_active"?: bool }`
  * Returns updated day.
* `PUT /api/days/reorder`
  * Body: `{ "ordered_ids": [3, 1, 2] }`
  * Updates `sort_order` in a single transaction.

### 6.3 Admin: Exercises

* `POST /api/days/{day_id}/exercises`
  * Body: `{ "name": string, "target_sets": int, "target_reps": string, "default_weight"?: float, "rest_seconds"?: int, "notes"?: string }`
  * Returns created exercise (`201 Created`).
* `PATCH /api/exercises/{exercise_id}`
  * Body: partial update of any exercise field including `is_archived`.
* `PUT /api/days/{day_id}/exercises/reorder`
  * Body: `{ "ordered_ids": [5, 2, 8] }`
  * Updates `sort_order` for exercises within that day.

### 6.4 User: Workouts & Active Session

* `GET /api/workouts/active`
  * Returns the current `in_progress` session (with its `exercise_logs`), or `null` if none is active.
* `GET /api/workouts/next`
  * Determines the next recommended `training_day` based on the last `completed` session (or the first active day if no history exists).
  * Enriches each exercise with `last_weight` and `last_reps` from the most recent completed log for that exercise.
* `POST /api/workouts/start`
  * Body: `{ "training_day_id": int }`
  * Creates a `workout_sessions` row with `status = 'in_progress'`, snapshots `day_name_snapshot`, and pre-populates `exercise_logs` rows for each target set of every active exercise in that day (pre-filled with last used weight/reps or `default_weight`).
  * Returns the full session object with its logs (`201 Created`).
* `PATCH /api/workouts/{session_id}/logs`
  * **Idempotent upsert** (safe for offline retry queues).
  * Body:

    ```json
    {
      "logs": [
        {
          "exercise_id": 4,
          "set_number": 1,
          "reps_done": 10,
          "weight_used": 22.5,
          "is_completed": true,
          "completed_at": "2026-12-14T20:15:00Z"
        }
      ]
    }
    ```
  * Returns updated logs.
* `POST /api/workouts/{session_id}/finish`
  * Body: `{ "status": "completed" | "abandoned", "notes"?: string }`
  * Sets `ended_at` to current UTC timestamp, updates status, and returns a session summary (duration in minutes, completed sets vs. total sets, total volume lifted).

### 6.5 Statistics & Data Export

* `GET /api/stats/summary`
  * Returns:
    * `total_sessions`
    * `sessions_this_week`
    * `current_streak_weeks`
    * `avg_duration_by_day`: `[{ "day_name": string, "avg_minutes": float, "count": int }]`
    * `recent_sessions`: last 20 completed sessions (id, day name, date, duration, completion rate)
* `GET /api/stats/exercises/{exercise_id}`
  * Returns time-series data points per session: `[{ "date": string, "max_weight": float, "total_volume": float, "total_reps": int, "sets_completed": int }]`.
* `GET /api/admin/export/json`
  * Downloads a JSON file containing all tables (`training_days`, `exercises`, `workout_sessions`, `exercise_logs`).
* `GET /api/admin/export/sqlite`
  * Creates a consistent temporary backup via `sqlite3.Connection.backup()` and streams it as `gym-backup-YYYY-MM-DD.db`.

---

## 7. Deployment & Docker Configuration

### 7.1 Multi-Stage `Dockerfile` Requirements

* **Stage 1 (`node:20-alpine`):** Install frontend dependencies and run `npm run build` to produce `/frontend/dist`.
* **Stage 2 (`python:3.12-slim`):** Install Python dependencies (`fastapi`, `uvicorn[standard]`, `pydantic`), copy backend source, copy `/frontend/dist` into `/app/static`, and run:

  ```bash
  uvicorn app.main:app --host 0.0.0.0 --port 8000
  ```

### 7.2 `docker-compose.yml`

```yaml
services:
  gym-app:
    build: .
    container_name: gym-app
    restart: unless-stopped
    environment:
      - DB_PATH=/app/data/gym.db
      - TZ=America/Sao_Paulo
    volumes:
      - ./data:/app/data
    networks:
      - cloudflared_net

networks:
  cloudflared_net:
    external: true
    name: your_existing_tunnel_network  # Update to match existing cloudflared Docker network
```

### 7.3 Cloudflare Zero Trust Routing (External Setup)

* Add a Public Hostname in the existing Cloudflare Tunnel (e.g., `gym.yourdomain.com`) pointing to `http://gym-app:8000`.
* Attach the existing Cloudflare Access Self-Hosted Application policy.
* Recommended: set Access session duration to 1 month for seamless PWA usage at the gym.

---

## 8. Suggested Project Structure

```text
gym-tracker/
├── backend/
│   ├── app/
│   │   ├── main.py           # FastAPI app, static SPA mount, lifespan DB init
│   │   ├── database.py       # SQLite connection helper, WAL pragma, schema init
│   │   ├── schemas.py        # Pydantic request/response models
│   │   └── routers/
│   │       ├── days.py       # Training days & exercises CRUD
│   │       ├── workouts.py   # Active session, start, log upsert, finish
│   │       └── stats.py      # Summary, exercise progression, JSON/SQLite export
│   └── requirements.txt
├── frontend/
│   ├── public/
│   │   └── icons/            # PWA icons (192x192, 512x512, maskable)
│   ├── src/
│   │   ├── api/              # Fetch wrapper with Cloudflare Access redirect handling
│   │   ├── components/
│   │   │   ├── UserTab/      # TodayWorkout, ExerciseCard, RestTimer, StatsView
│   │   │   └── AdminTab/     # DayManager, ExerciseForm, ExportControls
│   │   ├── hooks/            # useActiveWorkout (localStorage + offline sync queue)
│   │   ├── App.tsx           # Tabbed shell (User | Admin)
│   │   └── main.tsx
│   ├── index.html            # Includes manifest with crossorigin="use-credentials"
│   ├── vite.config.ts        # Includes vite-plugin-pwa config (exclude /cdn-cgi/*)
│   └── package.json
├── Dockerfile
├── docker-compose.yml
└── REQUIREMENTS.md
```

---

## 9. Implementation Milestones (For Coding Agent)

1. **Milestone 1 — Backend & Database:** Implement SQLite initialization, schema, all REST API endpoints, and basic `pytest` tests for workout flow and idempotent log upserts.
2. **Milestone 2 — Frontend Core & Tabs:** Build the React + Tailwind tabbed shell, Admin Tab (days & exercises CRUD + reorder + export), and User Tab (start workout, set check-off, weight/rep editing, rest timer, finish summary).
3. **Milestone 3 — Stats & Charts:** Implement the Stats/History sub-view with adherence metrics and per-exercise progression charts.
4. **Milestone 4 — PWA, Offline Sync & Docker:** Configure `vite-plugin-pwa`, `localStorage` workout buffering/retry queue, Cloudflare Access redirect detection, multi-stage `Dockerfile`, and `docker-compose.yml`.