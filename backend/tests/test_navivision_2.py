"""
Automated test suite for NaviVision AI 2.0 FastAPI backend & CV modules.
Tests actual YOLO inference, event-based narration deduplication, SQLite object memory,
directional awareness, RapidOCR travel reading, helper consent validation,
OpenCV ArUco campus pathfinding, and WebSocket streams.
"""

from __future__ import annotations

import cv2
from fastapi.testclient import TestClient
from huggingface_hub import hf_hub_download
import numpy as np
import pytest

from backend import database
from backend.main import app
from backend.vision_services import CompanionSessionState, generate_aruco_png


@pytest.fixture(autouse=True)
def isolated_db(tmp_path, monkeypatch):
    test_db = tmp_path / "test_navivision.db"
    monkeypatch.setattr(database, "DB_PATH", test_db)
    # Also update bound default in functions by initializing and patching module references
    database.init_db(test_db)

    orig_get_conn = database.get_conn

    def _patched_conn(db_path=test_db):
        return orig_get_conn(test_db)

    monkeypatch.setattr(database, "get_conn", _patched_conn)
    yield test_db


@pytest.fixture
def client():
    with TestClient(app) as c:
        yield c


def _encode_jpg(img: np.ndarray) -> bytes:
    ok, buf = cv2.imencode(".jpg", img)
    assert ok
    return buf.tobytes()


def test_model_status_and_real_detection(client):
    root_res = client.get("/")
    assert root_res.status_code == 200
    assert root_res.json()["service"] == "NaviVision AI 2.0 API"

    res = client.get("/api/models/status")
    assert res.status_code == 200
    body = res.json()
    assert body["status"] == "ready"
    assert body["model"] == "yolov8n.onnx"
    assert body["class_count"] == 80

    cat_path = hf_hub_download("SpotLab/YOLOv8Detection", "test_images/cat.jpg")
    cat_bytes = open(cat_path, "rb").read()
    det_res = client.post(
        "/api/detect",
        files={"file": ("cat.jpg", cat_bytes, "image/jpeg")},
        data={"conf": "0.35", "track": "true", "session_id": "pytest"},
    )
    assert det_res.status_code == 200
    det_json = det_res.json()
    assert det_json["counts"].get("cat", 0) >= 1
    assert det_json["detections"][0]["confidence"] > 0.5


def test_detect_rejects_invalid_image(client):
    res = client.post(
        "/api/detect",
        files={"file": ("bad.jpg", b"not-an-image", "image/jpeg")},
    )
    assert res.status_code == 400


def test_event_based_narration_prevents_duplicates():
    sess = CompanionSessionState()
    dets = [{"track_id": 1, "class_name": "person", "position": "Center", "movement": "Stationary", "confidence": 0.9}]

    first = sess.evaluate(dets, mode="continuous", cooldown_sec=4.0)
    assert first["announcement"] is not None
    assert "person" in first["announcement"].lower()

    # Immediate next identical frame must NOT repeat
    second = sess.evaluate(dets, mode="continuous", cooldown_sec=4.0)
    assert second["announcement"] is None

    # Quiet mode suppresses announcements
    quiet_sess = CompanionSessionState()
    quiet_res = quiet_sess.evaluate(dets, mode="quiet", cooldown_sec=0.0)
    assert quiet_res["announcement"] is None


def test_personal_object_memory_crud_and_nl_search(client):
    save_res = client.post(
        "/api/memory/save",
        json={
            "object": "water bottle",
            "position": "center-right",
            "scene": "water bottle visible on a study table",
            "user_label": "study room",
            "confidence": 0.88,
        },
    )
    assert save_res.status_code == 200
    mem_id = save_res.json()["id"]

    search_res = client.get("/api/memory/search", params={"q": "Where did I leave my water bottle?"})
    assert search_res.status_code == 200
    s_json = search_res.json()
    assert len(s_json["matches"]) == 1
    assert "study room" in s_json["answer"].lower()
    assert "last observed" in s_json["answer"].lower()

    del_res = client.delete(f"/api/memory/{mem_id}")
    assert del_res.status_code == 200
    recent = client.get("/api/memory/recent").json()["items"]
    assert all(m["id"] != mem_id for m in recent)

    client.post(
        "/api/memory/save",
        json={"object": "keys", "position": "Left", "scene": "keys on desk"},
    )
    clr = client.delete("/api/memory")
    assert clr.status_code == 200
    assert client.get("/api/memory/recent").json()["items"] == []


def test_awareness_analysis_and_disclaimer(client):
    cat_path = hf_hub_download("SpotLab/YOLOv8Detection", "test_images/cat.jpg")
    cat_bytes = open(cat_path, "rb").read()
    res = client.post(
        "/api/awareness/analyze",
        files={"file": ("cat.jpg", cat_bytes, "image/jpeg")},
        data={"sensitivity": "medium"},
    )
    assert res.status_code == 200
    data = res.json()
    assert "zones" in data
    assert "not a physical distance measurement" in data["disclaimer"]


def test_travel_ocr_and_currency_uncertainty(client):
    sign_img = np.full((140, 480, 3), 255, dtype=np.uint8)
    cv2.putText(sign_img, "BUS 502 EXIT", (25, 90), cv2.FONT_HERSHEY_SIMPLEX, 1.8, (0, 0, 0), 4)
    res = client.post(
        "/api/travel/read-sign",
        files={"file": ("sign.jpg", _encode_jpg(sign_img), "image/jpeg")},
        data={"mode": "bus", "translate": "true"},
    )
    assert res.status_code == 200
    body = res.json()
    assert "502" in body["text"]
    assert any(t["source"] == "exit" for t in body["translations"])

    blank = np.full((120, 240, 3), 240, dtype=np.uint8)
    cur_res = client.post(
        "/api/travel/read-currency",
        files={"file": ("blank.jpg", _encode_jpg(blank), "image/jpeg")},
    )
    assert cur_res.status_code == 200
    cur_json = cur_res.json()
    assert cur_json["uncertain"] is True
    assert cur_json["denomination"] is None


def test_smart_ocr_endpoint_with_enhancement(client):
    # Low-contrast dark-gray text image to exercise CLAHE enhancement path
    low_light = np.full((140, 460, 3), 42, dtype=np.uint8)
    cv2.putText(low_light, "GATE 4 OPEN", (25, 92), cv2.FONT_HERSHEY_SIMPLEX, 1.7, (125, 125, 125), 4)
    res = client.post(
        "/api/ocr/read",
        files={"file": ("doc.jpg", _encode_jpg(low_light), "image/jpeg")},
        data={"enhance": "true"},
    )
    assert res.status_code == 200
    body = res.json()
    assert body["ok"] is True
    assert "GATE" in body["text"].upper()


def test_helper_requires_explicit_confirmation(client):
    bad = client.post(
        "/api/helper/request",
        json={
            "contact_name": "Alex",
            "message": "Help",
            "confirmed": False,
        },
    )
    assert bad.status_code == 400

    ok = client.post(
        "/api/helper/request",
        json={
            "contact_name": "Alex",
            "message": "Help",
            "confirmed": True,
        },
    )
    assert ok.status_code == 200
    assert ok.json()["request"]["status"] == "ready_to_share"


def test_campus_aruco_marker_identification_and_route(client):
    locs = client.get("/api/campus/locations").json()["locations"]
    assert any(l["name"] == "Library" for l in locs)

    marker_png = generate_aruco_png(1)
    res = client.post(
        "/api/campus/identify-marker",
        files={"file": ("marker1.png", marker_png, "image/png")},
        data={"destination_id": "loc-lab"},
    )
    assert res.status_code == 200
    data = res.json()
    assert data["detected"] is True
    assert data["marker_type"] == "ArUco"
    assert data["location"]["name"] == "Library"
    assert len(data["route"]) >= 1
    assert "Computer Lab" in data["spoken"]


def test_websocket_companion_and_question(client):
    cat_path = hf_hub_download("SpotLab/YOLOv8Detection", "test_images/cat.jpg")
    cat_bytes = open(cat_path, "rb").read()

    with client.websocket_connect("/ws/live-companion") as ws:
        status_msg = ws.receive_json()
        assert status_msg["type"] == "status"
        ws.send_bytes(cat_bytes)
        upd = ws.receive_json()
        assert upd["type"] == "companion_update"
        assert "cat" in upd["scene_summary"].lower()

        ws.send_json({"type": "question", "question": "What is in front of me?"})
        ans = ws.receive_json()
        assert ans["type"] == "answer"
        assert "cat" in ans["answer"].lower()


def test_local_auth_register_login_and_me(client):
    reg = client.post(
        "/api/auth/register",
        json={"name": "Abhay", "email": "abhay@example.com", "password": "secret123"},
    )
    assert reg.status_code == 200
    token = reg.json()["token"]
    assert reg.json()["user"]["email"] == "abhay@example.com"

    dup = client.post(
        "/api/auth/register",
        json={"name": "Abhay", "email": "abhay@example.com", "password": "secret123"},
    )
    assert dup.status_code == 409

    bad_login = client.post(
        "/api/auth/login",
        json={"email": "abhay@example.com", "password": "wrongpass"},
    )
    assert bad_login.status_code == 401

    login = client.post(
        "/api/auth/login",
        json={"email": "abhay@example.com", "password": "secret123"},
    )
    assert login.status_code == 200
    assert login.json()["user"]["name"] == "Abhay"

    me = client.get("/api/auth/me", headers={"Authorization": f"Bearer {token}"})
    assert me.status_code == 200
    assert me.json()["user"]["email"] == "abhay@example.com"
