"""
SQLite persistence layer for NaviVision AI 2.0.
Stores user-approved Personal Object Memories, Trusted Contacts, Helper Requests,
Campus Indoor Guide locations/routes, and Visual Moments.
"""

from __future__ import annotations

from contextlib import contextmanager
from datetime import datetime, timezone
import hashlib
import hmac
import json
import os
from pathlib import Path
import secrets
import sqlite3
import threading
from typing import Any, Dict, Iterator, List, Optional
import uuid

DB_PATH = Path(__file__).resolve().parent / "navivision.db"
_DB_LOCK = threading.Lock()


def _utc_now_iso() -> str:
    return datetime.now(timezone.utc).replace(microsecond=0).isoformat()


@contextmanager
def get_conn(db_path: Path = DB_PATH) -> Iterator[sqlite3.Connection]:
    with _DB_LOCK:
        conn = sqlite3.connect(str(db_path), check_same_thread=False)
        conn.row_factory = sqlite3.Row
        try:
            yield conn
            conn.commit()
        finally:
            conn.close()


DEFAULT_CAMPUS_LOCATIONS = [
    {
        "id": "loc-reception",
        "marker_id": 0,
        "qr_code": "NAVIVISION:CAMPUS:0",
        "name": "Reception",
        "description": "Main entrance reception desk and help counter.",
        "neighbors": [
            {"target_id": "loc-library", "instruction": "Walk straight down the main corridor for 15 meters to the Library."},
            {"target_id": "loc-office", "instruction": "Turn left past Reception to reach the Main Office."},
        ],
    },
    {
        "id": "loc-library",
        "marker_id": 1,
        "qr_code": "NAVIVISION:CAMPUS:1",
        "name": "Library",
        "description": "Central reading hall and book stacks.",
        "neighbors": [
            {"target_id": "loc-reception", "instruction": "Walk back along the main corridor towards Reception."},
            {"target_id": "loc-lab", "instruction": "Follow the marked corridor right for 20 meters towards the Computer Lab."},
            {"target_id": "loc-classroom", "instruction": "Take the hallway to your left towards Classroom 101."},
        ],
    },
    {
        "id": "loc-office",
        "marker_id": 2,
        "qr_code": "NAVIVISION:CAMPUS:2",
        "name": "Main Office",
        "description": "Administration and student services office.",
        "neighbors": [
            {"target_id": "loc-reception", "instruction": "Exit right towards the Reception desk."},
            {"target_id": "loc-science-lab", "instruction": "Continue straight along the north wing towards the Laboratory."},
        ],
    },
    {
        "id": "loc-lab",
        "marker_id": 3,
        "qr_code": "NAVIVISION:CAMPUS:3",
        "name": "Computer Lab",
        "description": "Workstations and accessible computing terminals.",
        "neighbors": [
            {"target_id": "loc-library", "instruction": "Head back along the east corridor towards the Library."},
            {"target_id": "loc-science-lab", "instruction": "Turn left at the corridor junction towards the Laboratory."},
        ],
    },
    {
        "id": "loc-classroom",
        "marker_id": 4,
        "qr_code": "NAVIVISION:CAMPUS:4",
        "name": "Classroom",
        "description": "Lecture Hall 101.",
        "neighbors": [
            {"target_id": "loc-library", "instruction": "Step out and turn right back to the Library."},
        ],
    },
    {
        "id": "loc-science-lab",
        "marker_id": 5,
        "qr_code": "NAVIVISION:CAMPUS:5",
        "name": "Laboratory",
        "description": "Electronics and hardware testing laboratory.",
        "neighbors": [
            {"target_id": "loc-office", "instruction": "Walk south towards the Main Office."},
            {"target_id": "loc-lab", "instruction": "Turn right along the north corridor towards the Computer Lab."},
        ],
    },
]


def init_db(db_path: Path = DB_PATH) -> None:
    with get_conn(db_path) as conn:
        conn.executescript(
            """
            CREATE TABLE IF NOT EXISTS object_memories (
                id TEXT PRIMARY KEY,
                object_name TEXT NOT NULL,
                timestamp TEXT NOT NULL,
                position TEXT NOT NULL,
                scene TEXT NOT NULL,
                user_label TEXT NOT NULL DEFAULT '',
                snapshot_b64 TEXT,
                confidence REAL DEFAULT 0.0
            );

            CREATE INDEX IF NOT EXISTS idx_memories_object ON object_memories(object_name);
            CREATE INDEX IF NOT EXISTS idx_memories_ts ON object_memories(timestamp DESC);

            CREATE TABLE IF NOT EXISTS trusted_contacts (
                id TEXT PRIMARY KEY,
                name TEXT NOT NULL,
                phone TEXT NOT NULL DEFAULT '',
                email TEXT NOT NULL DEFAULT '',
                channel TEXT NOT NULL DEFAULT 'whatsapp',
                created_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS helper_requests (
                id TEXT PRIMARY KEY,
                contact_id TEXT,
                contact_name TEXT NOT NULL,
                message TEXT NOT NULL,
                location_text TEXT NOT NULL DEFAULT '',
                has_snapshot INTEGER NOT NULL DEFAULT 0,
                status TEXT NOT NULL,
                created_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS campus_locations (
                id TEXT PRIMARY KEY,
                marker_id INTEGER UNIQUE NOT NULL,
                qr_code TEXT NOT NULL DEFAULT '',
                name TEXT NOT NULL,
                description TEXT NOT NULL DEFAULT '',
                neighbors_json TEXT NOT NULL DEFAULT '[]'
            );

            CREATE TABLE IF NOT EXISTS visual_moments (
                id TEXT PRIMARY KEY,
                title TEXT NOT NULL,
                summary TEXT NOT NULL,
                tags_json TEXT NOT NULL DEFAULT '[]',
                snapshot_b64 TEXT,
                created_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS app_users (
                id TEXT PRIMARY KEY,
                name TEXT NOT NULL,
                email TEXT UNIQUE NOT NULL,
                password_hash TEXT NOT NULL,
                created_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS app_settings (
                key TEXT PRIMARY KEY,
                value TEXT NOT NULL
            );
            """
        )

        count = conn.execute("SELECT COUNT(*) FROM campus_locations").fetchone()[0]
        if count == 0:
            for loc in DEFAULT_CAMPUS_LOCATIONS:
                conn.execute(
                    """
                    INSERT INTO campus_locations (id, marker_id, qr_code, name, description, neighbors_json)
                    VALUES (?, ?, ?, ?, ?, ?)
                    """,
                    (
                        loc["id"],
                        loc["marker_id"],
                        loc["qr_code"],
                        loc["name"],
                        loc["description"],
                        json.dumps(loc["neighbors"]),
                    ),
                )


# ---- Personal Object Memory ----

def save_memory(
    object_name: str,
    position: str,
    scene: str,
    user_label: str = "",
    snapshot_b64: Optional[str] = None,
    confidence: float = 0.0,
    timestamp: Optional[str] = None,
    db_path: Path = DB_PATH,
) -> Dict[str, Any]:
    mem_id = f"mem_{uuid.uuid4().hex[:12]}"
    ts = timestamp or _utc_now_iso()
    clean_obj = object_name.strip().lower()
    with get_conn(db_path) as conn:
        conn.execute(
            """
            INSERT INTO object_memories (id, object_name, timestamp, position, scene, user_label, snapshot_b64, confidence)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (mem_id, clean_obj, ts, position, scene, user_label.strip(), snapshot_b64, float(confidence)),
        )
    return {
        "id": mem_id,
        "object": clean_obj,
        "timestamp": ts,
        "position": position,
        "scene": scene,
        "user_label": user_label.strip(),
        "has_snapshot": bool(snapshot_b64),
        "snapshot_b64": snapshot_b64,
        "confidence": float(confidence),
    }


def _row_to_memory(row: sqlite3.Row) -> Dict[str, Any]:
    return {
        "id": row["id"],
        "object": row["object_name"],
        "timestamp": row["timestamp"],
        "position": row["position"],
        "scene": row["scene"],
        "user_label": row["user_label"],
        "has_snapshot": bool(row["snapshot_b64"]),
        "snapshot_b64": row["snapshot_b64"],
        "confidence": row["confidence"],
    }


def get_recent_memories(limit: int = 30, db_path: Path = DB_PATH) -> List[Dict[str, Any]]:
    with get_conn(db_path) as conn:
        rows = conn.execute(
            "SELECT * FROM object_memories ORDER BY timestamp DESC LIMIT ?",
            (max(1, min(200, limit)),),
        ).fetchall()
    return [_row_to_memory(r) for r in rows]


def search_memories(query: str, db_path: Path = DB_PATH) -> Dict[str, Any]:
    q = query.strip().lower()
    # Extract meaningful keywords from natural-language queries like "Where did I leave my water bottle?"
    stop = {
        "where", "did", "i", "leave", "my", "the", "a", "an", "last", "see", "saw",
        "seen", "have", "you", "is", "are", "was", "were", "find", "locate", "on", "in",
    }
    tokens = [t.strip("?!.,'\"") for t in q.split()]
    keywords = [t for t in tokens if t and t not in stop]

    with get_conn(db_path) as conn:
        rows = conn.execute("SELECT * FROM object_memories ORDER BY timestamp DESC LIMIT 200").fetchall()

    memories = [_row_to_memory(r) for r in rows]
    if not keywords:
        matches = memories[:10]
    else:
        phrase = " ".join(keywords)
        scored: List[tuple[int, Dict[str, Any]]] = []
        for m in memories:
            hay = f"{m['object']} {m['scene']} {m['user_label']} {m['position']}".lower()
            score = 0
            if phrase in m["object"].lower():
                score += 10
            elif phrase in hay:
                score += 6
            for kw in keywords:
                if kw in m["object"].lower():
                    score += 4
                elif kw in hay:
                    score += 2
            if score > 0:
                scored.append((score, m))
        scored.sort(key=lambda item: (item[0], item[1]["timestamp"]), reverse=True)
        matches = [item[1] for item in scored]

    if matches:
        top = matches[0]
        place = f" ({top['user_label']})" if top["user_label"] else ""
        answer = (
            f"Your {top['object']} was last observed at {top['position']}{place}: "
            f"{top['scene']}. Note: this is the last recorded observation, not a guarantee of its current location."
        )
    else:
        target = " ".join(keywords) if keywords else query.strip()
        answer = (
            f"I have no saved observation for {target or 'that item'} yet. "
            "Point the camera at it and choose Remember Object to save its location."
        )

    return {"query": query, "answer": answer, "matches": matches}


def delete_memory(mem_id: str, db_path: Path = DB_PATH) -> bool:
    with get_conn(db_path) as conn:
        cur = conn.execute("DELETE FROM object_memories WHERE id = ?", (mem_id,))
        return cur.rowcount > 0


def clear_memories(db_path: Path = DB_PATH) -> int:
    with get_conn(db_path) as conn:
        cur = conn.execute("DELETE FROM object_memories")
        return cur.rowcount


# ---- Ask My Helper ----

def list_contacts(db_path: Path = DB_PATH) -> List[Dict[str, Any]]:
    with get_conn(db_path) as conn:
        rows = conn.execute("SELECT * FROM trusted_contacts ORDER BY created_at DESC").fetchall()
    return [dict(r) for r in rows]


def add_contact(name: str, phone: str = "", email: str = "", channel: str = "whatsapp", db_path: Path = DB_PATH) -> Dict[str, Any]:
    cid = f"cnt_{uuid.uuid4().hex[:10]}"
    ts = _utc_now_iso()
    with get_conn(db_path) as conn:
        conn.execute(
            "INSERT INTO trusted_contacts (id, name, phone, email, channel, created_at) VALUES (?, ?, ?, ?, ?, ?)",
            (cid, name.strip(), phone.strip(), email.strip(), channel.strip() or "whatsapp", ts),
        )
    return {"id": cid, "name": name.strip(), "phone": phone.strip(), "email": email.strip(), "channel": channel, "created_at": ts}


def delete_contact(contact_id: str, db_path: Path = DB_PATH) -> bool:
    with get_conn(db_path) as conn:
        cur = conn.execute("DELETE FROM trusted_contacts WHERE id = ?", (contact_id,))
        return cur.rowcount > 0


def create_helper_request(
    contact_name: str,
    message: str,
    contact_id: Optional[str] = None,
    location_text: str = "",
    has_snapshot: bool = False,
    status: str = "prepared",
    db_path: Path = DB_PATH,
) -> Dict[str, Any]:
    rid = f"hlp_{uuid.uuid4().hex[:10]}"
    ts = _utc_now_iso()
    with get_conn(db_path) as conn:
        conn.execute(
            """
            INSERT INTO helper_requests (id, contact_id, contact_name, message, location_text, has_snapshot, status, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (rid, contact_id, contact_name, message, location_text, int(has_snapshot), status, ts),
        )
    return {
        "id": rid,
        "contact_id": contact_id,
        "contact_name": contact_name,
        "message": message,
        "location_text": location_text,
        "has_snapshot": has_snapshot,
        "status": status,
        "created_at": ts,
    }


def list_helper_requests(limit: int = 20, db_path: Path = DB_PATH) -> List[Dict[str, Any]]:
    bounded_limit = max(1, min(200, limit))
    with get_conn(db_path) as conn:
        rows = conn.execute(
            "SELECT * FROM helper_requests ORDER BY created_at DESC LIMIT ?",
            (bounded_limit,),
        ).fetchall()
    return [
        {**dict(r), "has_snapshot": bool(r["has_snapshot"])}
        for r in rows
    ]


# ---- Campus Indoor Guide ----

def list_campus_locations(db_path: Path = DB_PATH) -> List[Dict[str, Any]]:
    with get_conn(db_path) as conn:
        rows = conn.execute("SELECT * FROM campus_locations ORDER BY marker_id ASC").fetchall()
    out = []
    for r in rows:
        out.append({
            "id": r["id"],
            "marker_id": r["marker_id"],
            "qr_code": r["qr_code"],
            "name": r["name"],
            "description": r["description"],
            "neighbors": json.loads(r["neighbors_json"] or "[]"),
        })
    return out


def upsert_campus_location(
    marker_id: int,
    name: str,
    description: str = "",
    qr_code: str = "",
    neighbors: Optional[List[Dict[str, str]]] = None,
    loc_id: Optional[str] = None,
    db_path: Path = DB_PATH,
) -> Dict[str, Any]:
    lid = loc_id or f"loc_{uuid.uuid4().hex[:8]}"
    qr = qr_code.strip() or f"NAVIVISION:CAMPUS:{marker_id}"
    neigh_json = json.dumps(neighbors or [])
    with get_conn(db_path) as conn:
        existing = conn.execute("SELECT id FROM campus_locations WHERE marker_id = ?", (marker_id,)).fetchone()
        if existing:
            lid = existing["id"]
            conn.execute(
                """
                UPDATE campus_locations
                SET name = ?, description = ?, qr_code = ?, neighbors_json = ?
                WHERE id = ?
                """,
                (name.strip(), description.strip(), qr, neigh_json, lid),
            )
        else:
            conn.execute(
                """
                INSERT INTO campus_locations (id, marker_id, qr_code, name, description, neighbors_json)
                VALUES (?, ?, ?, ?, ?, ?)
                """,
                (lid, int(marker_id), qr, name.strip(), description.strip(), neigh_json),
            )
    return {
        "id": lid,
        "marker_id": int(marker_id),
        "qr_code": qr,
        "name": name.strip(),
        "description": description.strip(),
        "neighbors": neighbors or [],
    }


def delete_campus_location(loc_id: str, db_path: Path = DB_PATH) -> bool:
    with get_conn(db_path) as conn:
        cur = conn.execute("DELETE FROM campus_locations WHERE id = ?", (loc_id,))
        return cur.rowcount > 0


# ---- Visual Moments ----

def list_moments(limit: int = 30, db_path: Path = DB_PATH) -> List[Dict[str, Any]]:
    bounded_limit = max(1, min(200, limit))
    with get_conn(db_path) as conn:
        rows = conn.execute(
            "SELECT * FROM visual_moments ORDER BY created_at DESC LIMIT ?",
            (bounded_limit,),
        ).fetchall()
    return [
        {
            "id": r["id"],
            "title": r["title"],
            "summary": r["summary"],
            "tags": json.loads(r["tags_json"] or "[]"),
            "snapshot_b64": r["snapshot_b64"],
            "created_at": r["created_at"],
        }
        for r in rows
    ]


def save_moment(
    title: str,
    summary: str,
    tags: Optional[List[str]] = None,
    snapshot_b64: Optional[str] = None,
    db_path: Path = DB_PATH,
) -> Dict[str, Any]:
    mid = f"mom_{uuid.uuid4().hex[:10]}"
    ts = _utc_now_iso()
    with get_conn(db_path) as conn:
        conn.execute(
            "INSERT INTO visual_moments (id, title, summary, tags_json, snapshot_b64, created_at) VALUES (?, ?, ?, ?, ?, ?)",
            (mid, title.strip(), summary.strip(), json.dumps(tags or []), snapshot_b64, ts),
        )
    return {
        "id": mid,
        "title": title.strip(),
        "summary": summary.strip(),
        "tags": tags or [],
        "snapshot_b64": snapshot_b64,
        "created_at": ts,
    }


def delete_moment(moment_id: str, db_path: Path = DB_PATH) -> bool:
    with get_conn(db_path) as conn:
        cur = conn.execute("DELETE FROM visual_moments WHERE id = ?", (moment_id,))
        return cur.rowcount > 0


# ---- Local User Authentication ----

def _hash_password(password: str, salt_hex: Optional[str] = None) -> str:
    salt = bytes.fromhex(salt_hex) if salt_hex else os.urandom(16)
    derived = hashlib.scrypt(password.encode("utf-8"), salt=salt, n=16384, r=8, p=1)
    return f"{salt.hex()}:{derived.hex()}"


def _verify_password(password: str, stored_hash: str) -> bool:
    try:
        salt_hex, expected_hex = stored_hash.split(":", 1)
    except ValueError:
        return False
    candidate = _hash_password(password, salt_hex=salt_hex)
    return hmac.compare_digest(candidate.split(":", 1)[1], expected_hex)


def get_or_create_auth_secret(db_path: Path = DB_PATH) -> str:
    env_secret = os.getenv("NAVIVISION_AUTH_SECRET", "").strip()
    if env_secret:
        return env_secret
    with get_conn(db_path) as conn:
        row = conn.execute("SELECT value FROM app_settings WHERE key = 'auth_secret'").fetchone()
        if row:
            return str(row["value"])
        new_secret = secrets.token_hex(32)
        conn.execute(
            "INSERT INTO app_settings (key, value) VALUES ('auth_secret', ?)",
            (new_secret,),
        )
        return new_secret


def create_user(name: str, email: str, password: str, db_path: Path = DB_PATH) -> Optional[Dict[str, Any]]:
    clean_email = email.strip().lower()
    clean_name = name.strip() or clean_email.split("@", 1)[0]
    uid = f"usr_{uuid.uuid4().hex[:12]}"
    ts = _utc_now_iso()
    pw_hash = _hash_password(password)
    with get_conn(db_path) as conn:
        existing = conn.execute("SELECT id FROM app_users WHERE email = ?", (clean_email,)).fetchone()
        if existing:
            return None
        conn.execute(
            "INSERT INTO app_users (id, name, email, password_hash, created_at) VALUES (?, ?, ?, ?, ?)",
            (uid, clean_name, clean_email, pw_hash, ts),
        )
    return {"id": uid, "name": clean_name, "email": clean_email, "created_at": ts}


def authenticate_user(email: str, password: str, db_path: Path = DB_PATH) -> Optional[Dict[str, Any]]:
    clean_email = email.strip().lower()
    with get_conn(db_path) as conn:
        row = conn.execute("SELECT * FROM app_users WHERE email = ?", (clean_email,)).fetchone()
    if not row or not _verify_password(password, row["password_hash"]):
        return None
    return {"id": row["id"], "name": row["name"], "email": row["email"], "created_at": row["created_at"]}


def get_user_by_id(user_id: str, db_path: Path = DB_PATH) -> Optional[Dict[str, Any]]:
    with get_conn(db_path) as conn:
        row = conn.execute(
            "SELECT id, name, email, created_at FROM app_users WHERE id = ?",
            (user_id,),
        ).fetchone()
    return dict(row) if row else None
