"""Comprehensive pytest suite for Yeah!Buddy backend REST API and SQLite integrity."""

from __future__ import annotations

import json
import sqlite3
from datetime import datetime, timedelta, timezone
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from app.database import create_connection, init_db
from app.main import app


@pytest.fixture()
def client(tmp_path: Path, monkeypatch: pytest.MonkeyPatch):
    db_file = tmp_path / "test_gym.db"
    monkeypatch.setenv("DB_PATH", str(db_file))
    init_db(db_file)
    with TestClient(app) as test_client:
        yield test_client, db_file


def test_health_and_pragmas(client):
    test_client, db_file = client
    resp = test_client.get("/api/health")
    assert resp.status_code == 200
    assert resp.json() == {"status": "ok", "db": "connected"}

    conn = create_connection(db_file)
    try:
        fk = conn.execute("PRAGMA foreign_keys;").fetchone()[0]
        jm = conn.execute("PRAGMA journal_mode;").fetchone()[0]
        assert fk == 1
        assert jm.lower() == "wal"
    finally:
        conn.close()


def test_training_days_and_exercises_crud_and_reorder(client):
    test_client, _ = client

    # Create 3 training days
    d1 = test_client.post("/api/days", json={"name": "Day 1 - Chest"}).json()
    d2 = test_client.post("/api/days", json={"name": "Day 2 - Back"}).json()
    d3 = test_client.post("/api/days", json={"name": "Day 3 - Legs"}).json()
    assert [d1["sort_order"], d2["sort_order"], d3["sort_order"]] == [0, 1, 2]

    # Reorder days -> [d3, d1, d2]
    reordered = test_client.put("/api/days/reorder", json={"ordered_ids": [d3["id"], d1["id"], d2["id"]]})
    assert reordered.status_code == 200
    assert [d["id"] for d in reordered.json()] == [d3["id"], d1["id"], d2["id"]]

    # Rename and archive d2
    patched = test_client.patch(f"/api/days/{d2['id']}", json={"name": "Day 2 - Pull", "is_active": False})
    assert patched.status_code == 200
    assert patched.json()["name"] == "Day 2 - Pull"
    assert patched.json()["is_active"] is False

    # Active-only listing hides d2, include_archived=true reveals it
    active_days = test_client.get("/api/days").json()
    assert [d["id"] for d in active_days] == [d3["id"], d1["id"]]
    all_days = test_client.get("/api/days?include_archived=true").json()
    assert len(all_days) == 3

    # Add exercises to d1
    ex1 = test_client.post(
        f"/api/days/{d1['id']}/exercises",
        json={
            "name": "Incline Dumbbell Press",
            "target_sets": 3,
            "target_reps": "8-12",
            "default_weight": 22.5,
            "rest_seconds": 90,
            "notes": "Bench notch 3",
        },
    )
    assert ex1.status_code == 201
    ex1_data = ex1.json()

    ex2 = test_client.post(
        f"/api/days/{d1['id']}/exercises",
        json={
            "name": "Cable Fly",
            "target_sets": 4,
            "target_reps": "12-15",
            "default_weight": 15.0,
            "rest_seconds": 60,
        },
    ).json()

    # Reorder exercises within d1
    ex_reorder = test_client.put(
        f"/api/days/{d1['id']}/exercises/reorder",
        json={"ordered_ids": [ex2["id"], ex1_data["id"]]},
    )
    assert ex_reorder.status_code == 200
    assert [e["id"] for e in ex_reorder.json()] == [ex2["id"], ex1_data["id"]]

    # Partial update including clearing nullable fields and archiving
    ex_patch = test_client.patch(
        f"/api/exercises/{ex1_data['id']}",
        json={"default_weight": None, "notes": None, "is_archived": True},
    )
    assert ex_patch.status_code == 200
    assert ex_patch.json()["default_weight"] is None
    assert ex_patch.json()["notes"] is None
    assert ex_patch.json()["is_archived"] is True

    # Active days view excludes archived exercises
    days_active = test_client.get("/api/days").json()
    d1_active = next(d for d in days_active if d["id"] == d1["id"])
    assert [e["id"] for e in d1_active["exercises"]] == [ex2["id"]]


def test_workout_rotation_prefill_idempotent_upsert_and_historical_integrity(client):
    test_client, _ = client

    # Empty state: no active workout, no recommended day
    assert test_client.get("/api/workouts/active").json() is None
    nxt_empty = test_client.get("/api/workouts/next").json()
    assert nxt_empty["recommended_day"] is None
    assert nxt_empty["days"] == []

    # Create 2 days with exercises
    day1 = test_client.post("/api/days", json={"name": "Day 1 - Push"}).json()
    day2 = test_client.post("/api/days", json={"name": "Day 2 - Pull"}).json()
    ex_bench = test_client.post(
        f"/api/days/{day1['id']}/exercises",
        json={"name": "Bench Press", "target_sets": 2, "target_reps": "8-10", "default_weight": 60.0, "rest_seconds": 120},
    ).json()
    ex_row = test_client.post(
        f"/api/days/{day2['id']}/exercises",
        json={"name": "Barbell Row", "target_sets": 2, "target_reps": "10", "default_weight": 50.0, "rest_seconds": 90},
    ).json()

    # Recommended starts at Day 1
    nxt1 = test_client.get("/api/workouts/next").json()
    assert nxt1["recommended_day"]["id"] == day1["id"]
    assert nxt1["recommended_day"]["exercises"][0]["last_weight"] is None

    # Start Day 1 session -> pre-fills default_weight (60.0) and parsed target_reps (8)
    s1 = test_client.post("/api/workouts/start", json={"training_day_id": day1["id"]})
    assert s1.status_code == 201
    s1_data = s1.json()
    assert s1_data["status"] == "in_progress"
    assert len(s1_data["logs"]) == 2
    assert s1_data["logs"][0]["weight_used"] == 60.0
    assert s1_data["logs"][0]["reps_done"] == 8
    assert s1_data["logs"][0]["is_completed"] is False

    # Cannot start a second session while one is active
    dup = test_client.post("/api/workouts/start", json={"training_day_id": day2["id"]})
    assert dup.status_code == 409

    # GET /api/workouts/active returns s1
    active = test_client.get("/api/workouts/active").json()
    assert active["id"] == s1_data["id"]

    # Idempotent upsert: apply same log patch twice (simulating offline retry queue)
    log_payload = {
        "logs": [
            {
                "exercise_id": ex_bench["id"],
                "set_number": 1,
                "reps_done": 10,
                "weight_used": 65.0,
                "is_completed": True,
                "completed_at": "2026-12-14T20:15:00Z",
            },
            {
                "exercise_id": ex_bench["id"],
                "set_number": 2,
                "reps_done": 9,
                "weight_used": 67.5,
                "is_completed": True,
                "completed_at": "2026-12-14T20:18:00Z",
            },
        ]
    }
    patch_a = test_client.patch(f"/api/workouts/{s1_data['id']}/logs", json=log_payload)
    patch_b = test_client.patch(f"/api/workouts/{s1_data['id']}/logs", json=log_payload)
    assert patch_a.status_code == 200
    assert patch_b.status_code == 200
    assert len(patch_b.json()["logs"]) == 2
    assert patch_b.json()["logs"][1]["weight_used"] == 67.5
    assert patch_b.json()["logs"][1]["reps_done"] == 9

    # Finish session 1
    fin1 = test_client.post(f"/api/workouts/{s1_data['id']}/finish", json={"status": "completed", "notes": "Great pump!"})
    assert fin1.status_code == 200
    fin1_data = fin1.json()
    assert fin1_data["completed_sets"] == 2
    assert fin1_data["total_sets"] == 2
    assert fin1_data["completion_rate"] == 100.0
    # 10*65 + 9*67.5 = 650 + 607.5 = 1257.5
    assert fin1_data["total_volume"] == 1257.5
    assert fin1_data["total_reps"] == 19

    # Idempotent finish retry returns 200 with same summary
    fin1_retry = test_client.post(f"/api/workouts/{s1_data['id']}/finish", json={"status": "completed"})
    assert fin1_retry.status_code == 200
    assert fin1_retry.json()["total_volume"] == 1257.5

    # Next recommended rotates to Day 2
    nxt2 = test_client.get("/api/workouts/next").json()
    assert nxt2["recommended_day"]["id"] == day2["id"]
    day1_enriched = next(d for d in nxt2["days"] if d["id"] == day1["id"])
    assert day1_enriched["exercises"][0]["last_weight"] == 67.5
    assert day1_enriched["exercises"][0]["last_reps"] == 9

    # Complete Day 2 so rotation wraps back around to Day 1
    s2 = test_client.post("/api/workouts/start", json={"training_day_id": day2["id"]}).json()
    test_client.patch(
        f"/api/workouts/{s2['id']}/logs",
        json={"logs": [{"exercise_id": ex_row["id"], "set_number": 1, "reps_done": 10, "weight_used": 52.5, "is_completed": True}]},
    )
    test_client.post(f"/api/workouts/{s2['id']}/finish", json={"status": "completed"})

    nxt3 = test_client.get("/api/workouts/next").json()
    assert nxt3["recommended_day"]["id"] == day1["id"]

    # Starting Day 1 again pre-fills per-set weights/reps from last completed session (65x10, 67.5x9)
    s3 = test_client.post("/api/workouts/start", json={"training_day_id": day1["id"]}).json()
    assert s3["logs"][0]["weight_used"] == 65.0
    assert s3["logs"][0]["reps_done"] == 10
    assert s3["logs"][1]["weight_used"] == 67.5
    assert s3["logs"][1]["reps_done"] == 9

    # Abandon s3 (must NOT affect rotation or stats)
    ab = test_client.post(f"/api/workouts/{s3['id']}/finish", json={"status": "abandoned"})
    assert ab.status_code == 200
    assert ab.json()["status"] == "abandoned"
    assert test_client.get("/api/workouts/active").json() is None
    assert test_client.get("/api/workouts/next").json()["recommended_day"]["id"] == day1["id"]

    # FR-11 Historical Integrity: rename & archive day1 and ex_bench -> snapshots remain untouched in history
    test_client.patch(f"/api/days/{day1['id']}", json={"name": "Day 1 - Renamed", "is_active": False})
    test_client.patch(f"/api/exercises/{ex_bench['id']}", json={"name": "Bench Renamed", "is_archived": True})

    summary = test_client.get("/api/stats/summary").json()
    assert summary["total_sessions"] == 2
    assert any(s["day_name"] == "Day 1 - Push" for s in summary["recent_sessions"])

    prog = test_client.get(f"/api/stats/exercises/{ex_bench['id']}").json()
    assert len(prog) == 1
    assert prog[0]["max_weight"] == 67.5
    assert prog[0]["total_volume"] == 1257.5
    assert prog[0]["total_reps"] == 19
    assert prog[0]["sets_completed"] == 2


def test_stats_streak_and_exports(client):
    test_client, db_file = client

    day = test_client.post("/api/days", json={"name": "Full Body"}).json()
    ex = test_client.post(
        f"/api/days/{day['id']}/exercises",
        json={"name": "Squat", "target_sets": 3, "target_reps": "5", "default_weight": 100.0},
    ).json()

    # Seed 3 consecutive weeks of completed sessions directly so streak = 3
    now = datetime.now(timezone.utc)
    conn = create_connection(db_file)
    try:
        for weeks_ago in (2, 1, 0):
            started = now - timedelta(weeks=weeks_ago, minutes=45)
            ended = now - timedelta(weeks=weeks_ago)
            cur = conn.execute(
                """
                INSERT INTO workout_sessions (training_day_id, day_name_snapshot, started_at, ended_at, status)
                VALUES (?, ?, ?, ?, 'completed')
                """,
                (
                    day["id"],
                    day["name"],
                    started.strftime("%Y-%m-%dT%H:%M:%SZ"),
                    ended.strftime("%Y-%m-%dT%H:%M:%SZ"),
                ),
            )
            sid = int(cur.lastrowid)
            conn.execute(
                """
                INSERT INTO exercise_logs (
                    session_id, exercise_id, exercise_name_snapshot,
                    set_number, reps_done, weight_used, is_completed, completed_at
                )
                VALUES (?, ?, ?, 1, 5, ?, 1, ?)
                """,
                (
                    sid,
                    ex["id"],
                    ex["name"],
                    100.0 + (2 - weeks_ago) * 5.0,
                    ended.strftime("%Y-%m-%dT%H:%M:%SZ"),
                ),
            )
        conn.commit()
    finally:
        conn.close()

    summary = test_client.get("/api/stats/summary").json()
    assert summary["total_sessions"] == 3
    assert summary["sessions_this_week"] == 1
    assert summary["current_streak_weeks"] == 3
    assert summary["avg_duration_by_day"] == [{"day_name": "Full Body", "avg_minutes": 45.0, "count": 3}]

    progression = test_client.get(f"/api/stats/exercises/{ex['id']}").json()
    assert [p["max_weight"] for p in progression] == [100.0, 105.0, 110.0]

    # JSON export
    json_resp = test_client.get("/api/admin/export/json")
    assert json_resp.status_code == 200
    assert "attachment;" in json_resp.headers["content-disposition"]
    exported = json.loads(json_resp.text)
    assert len(exported["training_days"]) == 1
    assert len(exported["workout_sessions"]) == 3
    assert len(exported["exercise_logs"]) == 3

    # SQLite binary backup export (valid SQLite database file!)
    sql_resp = test_client.get("/api/admin/export/sqlite")
    assert sql_resp.status_code == 200
    assert "gym-backup-" in sql_resp.headers["content-disposition"]
    assert sql_resp.content[:16] == b"SQLite format 3\x00"

    backup_path = db_file.parent / "downloaded_backup.db"
    backup_path.write_bytes(sql_resp.content)
    bconn = sqlite3.connect(str(backup_path))
    try:
        cnt = bconn.execute("SELECT COUNT(*) FROM workout_sessions").fetchone()[0]
        assert cnt == 3
    finally:
        bconn.close()


def test_unknown_api_route_returns_json_404(client):
    test_client, _ = client
    resp = test_client.get("/api/does-not-exist")
    assert resp.status_code == 404
    assert resp.headers["content-type"].startswith("application/json")


def test_spa_static_serving_and_manifest_mime(client, tmp_path: Path, monkeypatch: pytest.MonkeyPatch):
    test_client, _ = client
    static_dir = tmp_path / "static"
    static_dir.mkdir()
    (static_dir / "index.html").write_text(
        '<!doctype html><html><head><link rel="manifest" href="/manifest.webmanifest" crossorigin="use-credentials"></head></html>',
        encoding="utf-8",
    )
    (static_dir / "manifest.webmanifest").write_text('{"name":"Yeah!Buddy"}', encoding="utf-8")
    monkeypatch.setenv("STATIC_DIR", str(static_dir))

    # Root serves index.html with X-App-Shell header and no-cache
    root = test_client.get("/")
    assert root.status_code == 200
    assert 'crossorigin="use-credentials"' in root.text
    assert root.headers.get("x-app-shell") == "yeah-buddy"
    assert root.headers.get("cache-control") == "no-cache"

    # /reauth redirects back to / with Cache-Control: no-store
    reauth = test_client.get("/reauth", follow_redirects=False)
    assert reauth.status_code == 302
    assert reauth.headers.get("location") == "/"
    assert reauth.headers.get("cache-control") == "no-store"

    # Arbitrary SPA client route falls back to index.html
    spa = test_client.get("/stats/progress")
    assert spa.status_code == 200
    assert "manifest.webmanifest" in spa.text

    # Manifest served with application/manifest+json and no-cache
    manifest = test_client.get("/manifest.webmanifest")
    assert manifest.status_code == 200
    assert "application/manifest+json" in manifest.headers["content-type"]
    assert manifest.headers.get("cache-control") == "no-cache"

    # Unknown API route still returns 404 JSON even when static dir exists
    api_404 = test_client.get("/api/nonexistent")
    assert api_404.status_code == 404
    assert api_404.headers["content-type"].startswith("application/json")


def test_admin_routine_import_append_and_replace_active(client):
    test_client, _ = client

    # Seed an existing day + completed workout to verify FR-11 historical integrity on replace_active
    old_day = test_client.post("/api/days", json={"name": "Old Split - Day 1"}).json()
    old_ex = test_client.post(
        f"/api/days/{old_day['id']}/exercises",
        json={"name": "Old Bench", "target_sets": 1, "target_reps": "10", "default_weight": 50.0},
    ).json()
    sess = test_client.post("/api/workouts/start", json={"training_day_id": old_day["id"]}).json()
    test_client.patch(
        f"/api/workouts/{sess['id']}/logs",
        json={"logs": [{"exercise_id": old_ex["id"], "set_number": 1, "reps_done": 10, "weight_used": 50.0, "is_completed": True}]},
    )
    test_client.post(f"/api/workouts/{sess['id']}/finish", json={"status": "completed"})

    # Append mode keeps Old Split active and appends new day after it
    append_resp = test_client.post(
        "/api/admin/import/routines",
        json={
            "mode": "append",
            "days": [
                {
                    "name": "Dia 1: Push",
                    "exercises": [
                        {
                            "name": "Supino Inclinado",
                            "target_sets": 4,
                            "target_reps": "6-8",
                            "default_weight": None,
                            "rest_seconds": 150,
                            "notes": "Banco 30-45 graus",
                        }
                    ],
                }
            ],
        },
    )
    assert append_resp.status_code == 201
    append_data = append_resp.json()
    assert append_data["archived_days_count"] == 0
    assert append_data["imported_days_count"] == 1
    assert append_data["imported_exercises_count"] == 1
    assert len(test_client.get("/api/days").json()) == 2

    # replace_active soft-archives both existing active days and activates the new split
    replace_resp = test_client.post(
        "/api/admin/import/routines",
        json={
            "mode": "replace_active",
            "days": [
                {
                    "name": "New Push",
                    "exercises": [
                        {"name": "Bench Press", "target_sets": 3, "target_reps": "8-10", "rest_seconds": 120},
                        {"name": "Lateral Raise", "target_sets": 4, "target_reps": "12-15", "rest_seconds": 90},
                    ],
                },
                {
                    "name": "New Pull",
                    "exercises": [
                        {"name": "Lat Pulldown", "target_sets": 4, "target_reps": "8-10", "rest_seconds": 150},
                    ],
                },
            ],
        },
    )
    assert replace_resp.status_code == 201
    rep = replace_resp.json()
    assert rep["archived_days_count"] == 2
    assert rep["imported_days_count"] == 2
    assert rep["imported_exercises_count"] == 3

    active_days = test_client.get("/api/days").json()
    assert [d["name"] for d in active_days] == ["New Push", "New Pull"]
    assert [d["sort_order"] for d in active_days] == [0, 1]

    # Historical workout logs remain intact
    summary = test_client.get("/api/stats/summary").json()
    assert summary["total_sessions"] == 1
    assert summary["recent_sessions"][0]["day_name"] == "Old Split - Day 1"


def test_mock_cloudflare_access_reauth_flow(tmp_path: Path, monkeypatch: pytest.MonkeyPatch):
    """Simulate a Cloudflare Access proxy in front of FastAPI for expired vs valid sessions."""
    db_file = tmp_path / "auth_flow.db"
    static_dir = tmp_path / "static"
    static_dir.mkdir()
    (static_dir / "index.html").write_text("<!doctype html><html><body>Yeah!Buddy</body></html>", encoding="utf-8")
    monkeypatch.setenv("DB_PATH", str(db_file))
    monkeypatch.setenv("STATIC_DIR", str(static_dir))
    init_db(db_file)

    login_url = "https://team.cloudflareaccess.com/cdn-cgi/access/login/gym.example.com"

    class MockCloudflareAccessMiddleware:
        """Minimal ASGI middleware mimicking Cloudflare Access CF_Authorization enforcement."""

        def __init__(self, inner_app):
            self.inner_app = inner_app

        async def __call__(self, scope, receive, send):
            if scope["type"] != "http":
                await self.inner_app(scope, receive, send)
                return

            headers = {k.lower(): v for k, v in scope.get("headers", [])}
            cookie_header = headers.get(b"cookie", b"").decode("latin-1")
            is_authenticated = "CF_Authorization=valid-session-jwt" in cookie_header

            if not is_authenticated:
                # Expired/missing cookie: Cloudflare redirects navigations and /api/* to Access login
                await send(
                    {
                        "type": "http.response.start",
                        "status": 302,
                        "headers": [
                            (b"location", login_url.encode("utf-8")),
                            (b"cache-control", b"no-store"),
                        ],
                    }
                )
                await send({"type": "http.response.body", "body": b""})
                return

            await self.inner_app(scope, receive, send)

    proxied_app = MockCloudflareAccessMiddleware(app)

    with TestClient(proxied_app) as proxy_client:
        # 1. Expired session: /api/* redirects to Cloudflare Access (no X-App-Shell header)
        api_expired = proxy_client.get("/api/workouts/next", follow_redirects=False)
        assert api_expired.status_code == 302
        assert "cloudflareaccess.com" in api_expired.headers["location"]
        assert "x-app-shell" not in api_expired.headers

        # 2. Expired session: /reauth bypasses SW and hits Cloudflare Access login redirect
        reauth_expired = proxy_client.get("/reauth", follow_redirects=False)
        assert reauth_expired.status_code == 302
        assert "cloudflareaccess.com" in reauth_expired.headers["location"]
        assert "x-app-shell" not in reauth_expired.headers

        # 3. Expired session: / also redirects cleanly to Cloudflare Access (never cacheable as app shell)
        root_expired = proxy_client.get("/", follow_redirects=False)
        assert root_expired.status_code == 302
        assert "cloudflareaccess.com" in root_expired.headers["location"]
        assert "x-app-shell" not in root_expired.headers

        # 4. After user re-authenticates and receives CF_Authorization cookie:
        proxy_client.cookies.set("CF_Authorization", "valid-session-jwt")

        # /reauth now reaches FastAPI and redirects back to /
        reauth_ok = proxy_client.get("/reauth", follow_redirects=False)
        assert reauth_ok.status_code == 302
        assert reauth_ok.headers["location"] == "/"
        assert reauth_ok.headers["cache-control"] == "no-store"

        # / serves the genuine app shell tagged with X-App-Shell: yeah-buddy
        root_ok = proxy_client.get("/", follow_redirects=False)
        assert root_ok.status_code == 200
        assert root_ok.headers.get("x-app-shell") == "yeah-buddy"
        assert "Yeah!Buddy" in root_ok.text

        # /api/health succeeds normally
        health_ok = proxy_client.get("/api/health", follow_redirects=False)
        assert health_ok.status_code == 200
        assert health_ok.json() == {"status": "ok", "db": "connected"}


def test_delete_bonus_set_idempotent_and_protects_target_sets(client):
    test_client, _ = client

    day = test_client.post("/api/days", json={"name": "Day 1 - Arms"}).json()
    ex = test_client.post(
        f"/api/days/{day['id']}/exercises",
        json={"name": "Hammer Curl", "target_sets": 2, "target_reps": "10-12", "default_weight": 14.0},
    ).json()

    sess = test_client.post("/api/workouts/start", json={"training_day_id": day["id"]}).json()
    assert len(sess["logs"]) == 2

    # Add a bonus set (set 3) and mark sets 1 & 2 complete
    patched = test_client.patch(
        f"/api/workouts/{sess['id']}/logs",
        json={
            "logs": [
                {"exercise_id": ex["id"], "set_number": 1, "reps_done": 12, "weight_used": 14.0, "is_completed": True},
                {"exercise_id": ex["id"], "set_number": 2, "reps_done": 12, "weight_used": 14.0, "is_completed": True},
                {"exercise_id": ex["id"], "set_number": 3, "reps_done": 12, "weight_used": 14.0, "is_completed": False},
            ]
        },
    )
    assert patched.status_code == 200
    assert len(patched.json()["logs"]) == 3

    # Cannot delete a planned target set (set 1 or 2)
    blocked = test_client.delete(f"/api/workouts/{sess['id']}/logs/{ex['id']}/2")
    assert blocked.status_code == 400

    # Delete accidental bonus set 3
    deleted = test_client.delete(f"/api/workouts/{sess['id']}/logs/{ex['id']}/3")
    assert deleted.status_code == 200
    assert [l["set_number"] for l in deleted.json()["logs"]] == [1, 2]

    # Idempotent retry of same DELETE still succeeds (safe for offline retry queue)
    deleted_retry = test_client.delete(f"/api/workouts/{sess['id']}/logs/{ex['id']}/3")
    assert deleted_retry.status_code == 200
    assert len(deleted_retry.json()["logs"]) == 2

    # Completing session now reports 2/2 sets (100% completion rate)
    fin = test_client.post(f"/api/workouts/{sess['id']}/finish", json={"status": "completed"}).json()
    assert fin["completed_sets"] == 2
    assert fin["total_sets"] == 2
    assert fin["completion_rate"] == 100.0

    # Deleting from a completed session returns 409 Conflict
    after_finish = test_client.delete(f"/api/workouts/{sess['id']}/logs/{ex['id']}/3")
    assert after_finish.status_code == 409




