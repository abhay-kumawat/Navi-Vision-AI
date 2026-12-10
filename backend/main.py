"""
FastAPI backend for NaviVision AI 2.0 — Personal Visual Intelligence Companion.
Preserves all Live Object Monitor endpoints (/api/models/status, /api/detect, /ws/live-detection)
and adds endpoints for Live AI Companion, Personal Object Memory, Smart Haptic Awareness,
Indian Smart Travel, Ask My Helper, Campus Indoor Guide, and Visual Moments.
"""

from __future__ import annotations

import asyncio
import base64
from collections import Counter, deque
from contextlib import asynccontextmanager
import hashlib
import hmac
import json
import os
import time
from typing import Dict, List, Optional, Tuple

import cv2
from fastapi import FastAPI, File, Form, Header, HTTPException, Query, UploadFile, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import Response
import numpy as np
from pydantic import BaseModel, Field

from backend.database import (
    add_contact,
    authenticate_user,
    clear_memories,
    create_helper_request,
    create_user,
    delete_campus_location,
    delete_contact,
    delete_memory,
    delete_moment,
    get_or_create_auth_secret,
    get_recent_memories,
    get_user_by_id,
    init_db,
    list_campus_locations,
    list_contacts,
    list_helper_requests,
    list_moments,
    save_memory,
    save_moment,
    search_memories,
    upsert_campus_location,
)
from backend.detector import detector
from backend.tracker import ByteTracker, relative_position
from backend.vocabulary import (
    DEFAULT_MODE,
    EVERYDAY_ITEMS,
    classify_label,
    get_modes_metadata,
    is_important_label,
    parse_find_command,
)
from backend.vision_services import (
    analyze_awareness,
    analyze_indian_currency,
    analyze_travel_sign,
    answer_companion_question,
    generate_aruco_png,
    get_companion_session,
    identify_campus_marker,
    ocr_engine,
)

@asynccontextmanager
async def lifespan(_app: FastAPI):
    await asyncio.to_thread(init_db)
    await asyncio.to_thread(detector.ensure_loaded)
    yield


app = FastAPI(title="NaviVision AI 2.0 API", version="2.0.0", lifespan=lifespan)

_raw_cors = os.getenv("NAVIVISION_CORS_ORIGINS", "*").strip()
_cors_origins = [o.strip() for o in _raw_cors.split(",") if o.strip()] if _raw_cors != "*" else ["*"]

app.add_middleware(
    CORSMiddleware,
    allow_origins=_cors_origins,
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
)

MAX_UPLOAD_BYTES = 10 * 1024 * 1024  # 10 MB per uploaded/streamed frame
_rest_trackers: Dict[str, ByteTracker] = {}
_MAX_REST_SESSIONS = 32


def _get_rest_tracker(session_id: str) -> ByteTracker:
    if session_id not in _rest_trackers:
        if len(_rest_trackers) >= _MAX_REST_SESSIONS:
            _rest_trackers.pop(next(iter(_rest_trackers)), None)
        _rest_trackers[session_id] = ByteTracker()
    return _rest_trackers[session_id]


def _clamp_detect_params(conf: float, iou: float, imgsz: int) -> Tuple[float, float, int]:
    return (
        max(0.1, min(0.95, conf)),
        max(0.1, min(0.95, iou)),
        max(320, min(960, (imgsz // 32) * 32)),
    )


def _decode_jpeg_bytes(raw: bytes, max_dim: int = 960) -> np.ndarray:
    if not raw:
        raise ValueError("Empty image payload")
    if len(raw) > MAX_UPLOAD_BYTES:
        raise ValueError("Image payload exceeds 10 MB limit")
    arr = np.frombuffer(raw, dtype=np.uint8)
    img = cv2.imdecode(arr, cv2.IMREAD_COLOR)
    if img is None:
        raise ValueError("Invalid image payload")
    h, w = img.shape[:2]
    if max(h, w) > max_dim:
        scale = max_dim / max(h, w)
        img = cv2.resize(img, (int(w * scale), int(h * scale)), interpolation=cv2.INTER_AREA)
    return img


async def _read_and_decode_upload(file: UploadFile, max_dim: int = 960) -> np.ndarray:
    raw = await file.read(MAX_UPLOAD_BYTES + 1)
    if len(raw) > MAX_UPLOAD_BYTES:
        raise HTTPException(status_code=413, detail="Uploaded image exceeds 10 MB limit")
    try:
        return _decode_jpeg_bytes(raw, max_dim=max_dim)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


def _compute_fps(recent_times: deque[float], inf_ms: float) -> float:
    now = time.time()
    recent_times.append(now)
    if len(recent_times) >= 2:
        span = recent_times[-1] - recent_times[0]
        return round((len(recent_times) - 1) / span, 1) if span > 0 else 0.0
    return round(1000.0 / max(1.0, inf_ms), 1)


# ==============================================================================
# 1. Existing Live Object Monitor & Core Detection Endpoints
# ==============================================================================

@app.get("/")
async def root_status() -> dict:
    status_info = await asyncio.to_thread(detector.get_status)
    return {
        "service": "NaviVision AI 2.0 API",
        "status": status_info["status"],
        "model": status_info["model"],
        "tracker": status_info["tracker"],
        "endpoints": {
            "model_status": "/api/models/status",
            "docs": "/docs",
            "ws_live_detection": "/ws/live-detection",
            "ws_live_companion": "/ws/live-companion",
        },
    }


@app.get("/api/models/status")
async def models_status() -> dict:
    return await asyncio.to_thread(detector.get_status)


@app.get("/api/categories")
async def list_object_categories() -> dict:
    return {
        "default_mode": DEFAULT_MODE,
        "total_everyday_objects": len(EVERYDAY_ITEMS),
        "modes": get_modes_metadata(),
    }


def _parse_custom_queries(raw: Optional[object]) -> List[str]:
    if raw is None:
        return []
    if isinstance(raw, list):
        return [str(q).strip() for q in raw if str(q).strip()]
    text = str(raw).strip()
    if not text:
        return []
    if text.startswith("["):
        try:
            parsed = json.loads(text)
            if isinstance(parsed, list):
                return [str(q).strip() for q in parsed if str(q).strip()]
        except json.JSONDecodeError:
            pass
    return [part.strip() for part in text.split(",") if part.strip()]


def _enrich_detections(
    tracked: List[dict],
    category_map: Optional[Dict[str, str]] = None,
    detection_source: str = "coco",
) -> List[dict]:
    enriched: List[dict] = []
    for d in tracked:
        name = d["class_name"]
        cat = (category_map or {}).get(name) or classify_label(name)
        x1, y1, x2, y2 = d["bbox"]
        enriched.append({
            **d,
            "object_name": name,
            "category": cat,
            "tracking_id": d["track_id"],
            "bounding_box": {"x1": x1, "y1": y1, "x2": x2, "y2": y2},
            "detection_source": detection_source,
            "important": is_important_label(name),
        })
    return enriched


@app.post("/api/detect")
async def detect_image(
    file: UploadFile = File(...),
    conf: float = Form(0.35),
    iou: float = Form(0.45),
    imgsz: int = Form(480),
    track: bool = Form(False),
    session_id: Optional[str] = Form(None),
    mode: Optional[str] = Form(None),
    custom_queries: Optional[str] = Form(None),
) -> dict:
    bgr = await _read_and_decode_upload(file)
    conf, iou, imgsz = _clamp_detect_params(conf, iou, imgsz)
    queries = _parse_custom_queries(custom_queries)
    use_everyday = mode is not None or bool(queries)

    cat_map: Dict[str, str] = {}
    det_meta: Dict[str, object] = {}
    try:
        if use_everyday:
            rich_dets, inf_ms, det_meta = await asyncio.to_thread(
                detector.detect_everyday,
                bgr,
                mode or DEFAULT_MODE,
                queries,
                conf,
                iou,
                imgsz,
                0.14 if track else conf,
            )
            raw_dets = []
            for box, score, cid, label, cat, _src in rich_dets:
                cat_map[label] = cat
                raw_dets.append((box, score, cid, label))
            det_source = str(det_meta.get("detection_source", "coco"))
        else:
            raw_dets, inf_ms = await asyncio.to_thread(
                detector.detect_frame, bgr, conf, iou, imgsz, 0.15 if track else conf
            )
            det_source = "coco"
    except RuntimeError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc

    h, w = bgr.shape[:2]
    if track:
        tracker_key = session_id or "default"
        if use_everyday:
            tracker_key = f"{tracker_key}:{mode or DEFAULT_MODE}:{','.join(queries)}"
        tracker = _get_rest_tracker(tracker_key)
        tracked = tracker.update(raw_dets, w, h, conf_thresh=conf)
    else:
        tracked = []
        for idx, (box, score, cid, cname) in enumerate(raw_dets, start=1):
            if score < conf:
                continue
            x1, y1, x2, y2 = [float(v) for v in box]
            tracked.append({
                "track_id": idx,
                "display_id": f"{cname.upper()} #{idx:02d}",
                "class_id": cid,
                "class_name": cname,
                "confidence": round(score, 4),
                "bbox": [round(x1, 1), round(y1, 1), round(x2, 1), round(y2, 1)],
                "bbox_norm": [
                    round(x1 / max(1, w), 4),
                    round(y1 / max(1, h), 4),
                    round(max(0.0, x2 - x1) / max(1, w), 4),
                    round(max(0.0, y2 - y1) / max(1, h), 4),
                ],
                "position": relative_position(np.array([x1, y1, x2, y2]), w, h),
                "movement": "Stationary",
                "trail": [],
                "status": "detected",
            })

    tracked = _enrich_detections(tracked, cat_map, det_source)
    counts = dict(Counter(d["class_name"] for d in tracked))
    status_info = detector.get_status()
    return {
        "frame_width": w,
        "frame_height": h,
        "inference_ms": round(inf_ms, 1),
        "counts": counts,
        "detections": tracked,
        "model": det_meta.get("model") or status_info["model"],
        "device": status_info["device"],
        "mode": det_meta.get("mode", "coco"),
        "detection_source": det_source,
        "unsupported_requested": det_meta.get("unsupported_requested", []),
        "recognition_message": None if tracked else "Object not confidently recognized.",
    }


@app.websocket("/ws/live-detection")
async def ws_live_detection(websocket: WebSocket) -> None:
    await websocket.accept()
    tracker = ByteTracker()
    conf_thresh = 0.28
    iou_thresh = 0.45
    imgsz = 480
    detect_mode = DEFAULT_MODE
    custom_queries: List[str] = []
    frame_seq = 0
    recent_times: deque[float] = deque(maxlen=15)

    latest_bytes: Optional[bytes] = None
    frame_event = asyncio.Event()
    closed = False

    status_info = await asyncio.to_thread(detector.get_status)
    await websocket.send_json({"type": "status", **status_info})

    async def receiver() -> None:
        nonlocal latest_bytes, conf_thresh, iou_thresh, imgsz, detect_mode, custom_queries, closed
        try:
            while True:
                msg = await websocket.receive()
                if msg["type"] == "websocket.disconnect":
                    break
                if msg.get("bytes") is not None:
                    latest_bytes = msg["bytes"]
                    frame_event.set()
                elif msg.get("text") is not None:
                    try:
                        payload = json.loads(msg["text"])
                    except json.JSONDecodeError:
                        continue
                    mtype = payload.get("type")
                    if mtype == "config":
                        if "conf" in payload:
                            conf_thresh = max(0.1, min(0.95, float(payload["conf"])))
                        if "iou" in payload:
                            iou_thresh = max(0.1, min(0.95, float(payload["iou"])))
                        if "imgsz" in payload:
                            raw_sz = int(payload["imgsz"])
                            imgsz = max(320, min(960, (raw_sz // 32) * 32))
                        if "detect_mode" in payload or "mode" in payload:
                            new_mode = str(payload.get("detect_mode") or payload.get("mode") or DEFAULT_MODE).strip().lower()
                            if new_mode != detect_mode:
                                detect_mode = new_mode
                                tracker.reset()
                        if "custom_queries" in payload:
                            new_queries = _parse_custom_queries(payload["custom_queries"])
                            if new_queries != custom_queries:
                                custom_queries = new_queries
                                if detect_mode == "custom":
                                    tracker.reset()
                        if payload.get("reset_tracker"):
                            tracker.reset()
                    elif mtype == "ping":
                        await websocket.send_json({"type": "pong", "ts": time.time()})
        except WebSocketDisconnect:
            pass
        finally:
            closed = True
            frame_event.set()

    recv_task = asyncio.create_task(receiver())
    try:
        while not closed:
            await frame_event.wait()
            if closed:
                break
            frame_event.clear()
            raw = latest_bytes
            latest_bytes = None
            if raw is None:
                continue

            frame_seq += 1
            try:
                bgr = _decode_jpeg_bytes(raw)
            except ValueError:
                await websocket.send_json({"type": "error", "message": "Invalid JPEG frame"})
                continue

            h, w = bgr.shape[:2]
            try:
                rich_dets, inf_ms, det_meta = await asyncio.to_thread(
                    detector.detect_everyday,
                    bgr,
                    detect_mode,
                    custom_queries,
                    conf_thresh,
                    iou_thresh,
                    imgsz,
                    0.14,
                )
            except RuntimeError as exc:
                await websocket.send_json({"type": "error", "message": str(exc)})
                continue

            cat_map = {label: cat for _b, _s, _c, label, cat, _src in rich_dets}
            raw_dets = [(box, score, cid, label) for box, score, cid, label, _cat, _src in rich_dets]
            det_source = str(det_meta.get("detection_source", "coco"))
            tracked = _enrich_detections(
                tracker.update(raw_dets, w, h, conf_thresh=conf_thresh),
                cat_map,
                det_source,
            )
            proc_fps = _compute_fps(recent_times, inf_ms)

            counts = dict(Counter(d["class_name"] for d in tracked))
            await websocket.send_json({
                "type": "detections",
                "frame_id": frame_seq,
                "timestamp": round(time.time(), 3),
                "frame_width": w,
                "frame_height": h,
                "inference_ms": round(inf_ms, 1),
                "processing_fps": proc_fps,
                "counts": counts,
                "unique_ids": len({d["track_id"] for d in tracked}),
                "detections": tracked,
                "detect_mode": det_meta.get("mode", detect_mode),
                "detection_source": det_source,
                "active_model": det_meta.get("model"),
                "unsupported_requested": det_meta.get("unsupported_requested", []),
                "recognition_message": None if tracked else "Object not confidently recognized.",
            })
    except WebSocketDisconnect:
        pass
    finally:
        closed = True
        recv_task.cancel()


# ==============================================================================
# 2. Proactive AI Vision Companion
# ==============================================================================

class CompanionQuestionBody(BaseModel):
    question: str = Field(..., min_length=1, max_length=500)
    session_id: str = "companion"
    detections: List[dict] = Field(default_factory=list)
    ocr_text: str = ""


@app.post("/api/companion/analyze")
async def companion_analyze(
    file: UploadFile = File(...),
    session_id: str = Form("companion"),
    mode: str = Form("continuous"),
    conf: float = Form(0.32),
    cooldown_sec: float = Form(4.0),
    check_text: bool = Form(False),
) -> dict:
    bgr = await _read_and_decode_upload(file)
    conf, _, _ = _clamp_detect_params(conf, 0.45, 480)

    h, w = bgr.shape[:2]
    try:
        rich_dets, inf_ms, det_meta = await asyncio.to_thread(
            detector.detect_everyday, bgr, DEFAULT_MODE, None, conf, 0.45, 480, 0.14
        )
    except RuntimeError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc

    cat_map = {label: cat for _b, _s, _c, label, cat, _src in rich_dets}
    raw_dets = [(box, score, cid, label) for box, score, cid, label, _cat, _src in rich_dets]
    det_source = str(det_meta.get("detection_source", "coco"))
    tracker = _get_rest_tracker(f"cmp:{session_id}")
    tracked = _enrich_detections(tracker.update(raw_dets, w, h, conf_thresh=conf), cat_map, det_source)

    ocr_text = ""
    if check_text:
        ocr_res = await asyncio.to_thread(ocr_engine.read, bgr)
        ocr_text = ocr_res.get("text", "")

    sess = get_companion_session(session_id)
    narration = sess.evaluate(tracked, ocr_text=ocr_text, mode=mode, cooldown_sec=cooldown_sec)
    return {
        "frame_width": w,
        "frame_height": h,
        "inference_ms": round(inf_ms, 1),
        "detections": tracked,
        "ocr_text": ocr_text,
        **narration,
    }


@app.post("/api/companion/question")
async def companion_question(body: CompanionQuestionBody) -> dict:
    return await asyncio.to_thread(
        answer_companion_question,
        body.question,
        body.detections,
        body.ocr_text,
        body.session_id,
    )


@app.websocket("/ws/live-companion")
async def ws_live_companion(websocket: WebSocket) -> None:
    await websocket.accept()
    session_id = f"ws_{int(time.time() * 1000)}"
    tracker = ByteTracker()
    sess = get_companion_session(session_id)

    conf_thresh = 0.32
    imgsz = 480
    mode = "continuous"  # continuous | quiet | important | new
    cooldown_sec = 4.0
    check_signboard = True
    frame_seq = 0
    recent_times: deque[float] = deque(maxlen=15)

    latest_bytes: Optional[bytes] = None
    frame_event = asyncio.Event()
    closed = False

    status_info = await asyncio.to_thread(detector.get_status)
    await websocket.send_json({"type": "status", **status_info})

    async def receiver() -> None:
        nonlocal latest_bytes, conf_thresh, imgsz, mode, cooldown_sec, check_signboard, closed
        try:
            while True:
                msg = await websocket.receive()
                if msg["type"] == "websocket.disconnect":
                    break
                if msg.get("bytes") is not None:
                    latest_bytes = msg["bytes"]
                    frame_event.set()
                elif msg.get("text") is not None:
                    try:
                        payload = json.loads(msg["text"])
                    except json.JSONDecodeError:
                        continue
                    mtype = payload.get("type")
                    if mtype == "config":
                        if "conf" in payload:
                            conf_thresh = max(0.15, min(0.95, float(payload["conf"])))
                        if "imgsz" in payload:
                            raw_sz = int(payload["imgsz"])
                            imgsz = max(320, min(960, (raw_sz // 32) * 32))
                        if "mode" in payload and payload["mode"] in ("continuous", "quiet", "important", "new"):
                            mode = payload["mode"]
                        if "cooldown_sec" in payload:
                            cooldown_sec = max(1.0, min(30.0, float(payload["cooldown_sec"])))
                        if "check_signboard" in payload:
                            check_signboard = bool(payload["check_signboard"])
                        if payload.get("reset_tracker"):
                            tracker.reset()
                    elif mtype == "question":
                        q = str(payload.get("question", "")).strip()
                        ans = await asyncio.to_thread(
                            answer_companion_question, q, sess.last_detections, sess.last_ocr_text, session_id
                        )
                        await websocket.send_json({"type": "answer", "question": q, **ans})
        except WebSocketDisconnect:
            pass
        finally:
            closed = True
            frame_event.set()

    recv_task = asyncio.create_task(receiver())
    try:
        while not closed:
            await frame_event.wait()
            if closed:
                break
            frame_event.clear()
            raw = latest_bytes
            latest_bytes = None
            if raw is None:
                continue

            frame_seq += 1
            try:
                bgr = _decode_jpeg_bytes(raw)
            except ValueError:
                await websocket.send_json({"type": "error", "message": "Invalid JPEG frame"})
                continue

            h, w = bgr.shape[:2]
            try:
                rich_dets, inf_ms, det_meta = await asyncio.to_thread(
                    detector.detect_everyday, bgr, DEFAULT_MODE, None, conf_thresh, 0.45, imgsz, 0.14
                )
            except RuntimeError as exc:
                await websocket.send_json({"type": "error", "message": str(exc)})
                continue

            cat_map = {label: cat for _b, _s, _c, label, cat, _src in rich_dets}
            raw_dets = [(box, score, cid, label) for box, score, cid, label, _cat, _src in rich_dets]
            det_source = str(det_meta.get("detection_source", "coco"))
            tracked = _enrich_detections(
                tracker.update(raw_dets, w, h, conf_thresh=conf_thresh),
                cat_map,
                det_source,
            )
            ocr_text = ""
            if check_signboard and frame_seq % 6 == 0:
                ocr_res = await asyncio.to_thread(ocr_engine.read, bgr)
                ocr_text = ocr_res.get("text", "")

            narration = sess.evaluate(tracked, ocr_text=ocr_text, mode=mode, cooldown_sec=cooldown_sec)
            proc_fps = _compute_fps(recent_times, inf_ms)

            await websocket.send_json({
                "type": "companion_update",
                "frame_id": frame_seq,
                "frame_width": w,
                "frame_height": h,
                "inference_ms": round(inf_ms, 1),
                "processing_fps": proc_fps,
                "detections": tracked,
                "ocr_text": ocr_text or sess.last_ocr_text,
                **narration,
            })
    except WebSocketDisconnect:
        pass
    finally:
        closed = True
        recv_task.cancel()


# ==============================================================================
# 3. Personal Object Memory (Find My Things)
# ==============================================================================

class MemorySaveBody(BaseModel):
    object: str = Field(..., min_length=1, max_length=120)
    position: str = "Center"
    scene: str = Field(..., min_length=1, max_length=500)
    user_label: str = Field("", max_length=120)
    snapshot_b64: Optional[str] = Field(None, max_length=2_000_000)
    confidence: float = 0.0
    timestamp: Optional[str] = None


@app.post("/api/memory/save")
async def api_memory_save(body: MemorySaveBody) -> dict:
    return await asyncio.to_thread(
        save_memory,
        body.object,
        body.position,
        body.scene,
        body.user_label,
        body.snapshot_b64,
        body.confidence,
        body.timestamp,
    )


@app.get("/api/memory/search")
async def api_memory_search(q: str = Query(..., min_length=1)) -> dict:
    return await asyncio.to_thread(search_memories, q)


@app.get("/api/memory/recent")
async def api_memory_recent(limit: int = Query(30, ge=1, le=200)) -> dict:
    items = await asyncio.to_thread(get_recent_memories, limit)
    return {"items": items}


@app.delete("/api/memory/{mem_id}")
async def api_memory_delete(mem_id: str) -> dict:
    ok = await asyncio.to_thread(delete_memory, mem_id)
    if not ok:
        raise HTTPException(status_code=404, detail="Memory not found")
    return {"deleted": True, "id": mem_id}


@app.delete("/api/memory")
async def api_memory_clear() -> dict:
    removed = await asyncio.to_thread(clear_memories)
    return {"cleared": True, "count": removed}


# ==============================================================================
# 3B. Find Anything — Voice-Controlled Object Search
# ==============================================================================

class FindParseBody(BaseModel):
    command: str = Field(..., min_length=1, max_length=250)


@app.post("/api/find/parse")
async def api_find_parse(body: FindParseBody) -> dict:
    parsed = parse_find_command(body.command)
    status_info = await asyncio.to_thread(detector.get_status)
    open_vocab_avail = status_info.get("open_vocab_status") in ("ready", "available_lazy")
    supported = open_vocab_avail or bool(parsed["coco_supported"])
    return {
        **parsed,
        "supported": supported,
        "runtime_mode": "open_vocabulary" if open_vocab_avail else "coco",
        "unsupported_reason": (
            None
            if supported or not parsed["target_object"]
            else f"'{parsed['display_name']}' is outside the COCO 80 fallback vocabulary and requires YOLO-World weights."
        ),
    }


@app.post("/api/find/search")
async def api_find_search(
    file: Optional[UploadFile] = File(None),
    command: str = Form(...),
    method: Optional[str] = Form(None),
    conf: float = Form(0.28),
    imgsz: int = Form(480),
    session_id: str = Form("find_anything"),
) -> dict:
    parsed = parse_find_command(command)
    effective_method = method if method in ("live", "memory") else parsed["method"]

    if effective_method == "memory":
        search_term = parsed["target_object"] or command.strip()
        mem_res = await asyncio.to_thread(search_memories, search_term)
        return {
            "method": "memory",
            "parsed": parsed,
            "matches": mem_res.get("matches", []),
            "spoken": mem_res.get("answer", "No saved observation found."),
            "state": "Object Found" if mem_res.get("matches") else "Object Not Found",
        }

    if file is None:
        raise HTTPException(status_code=400, detail="Camera image file is required for live search.")
    if not parsed["search_queries"]:
        raise HTTPException(status_code=400, detail="Could not extract an object name from command.")

    bgr = await _read_and_decode_upload(file)
    conf, iou, imgsz = _clamp_detect_params(conf, 0.45, imgsz)
    try:
        rich_dets, inf_ms, det_meta = await asyncio.to_thread(
            detector.detect_everyday,
            bgr,
            "custom",
            parsed["search_queries"],
            conf,
            iou,
            imgsz,
            0.14,
        )
    except RuntimeError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc

    h, w = bgr.shape[:2]
    cat_map = {label: cat for _b, _s, _c, label, cat, _src in rich_dets}
    raw_dets = [(box, score, cid, label) for box, score, cid, label, _cat, _src in rich_dets]
    det_source = str(det_meta.get("detection_source", "coco"))
    tracker = _get_rest_tracker(f"find:{session_id}:{parsed['target_object']}")
    tracked = _enrich_detections(tracker.update(raw_dets, w, h, conf_thresh=conf), cat_map, det_source)

    count = len(tracked)
    target_label = parsed["display_name"] or parsed["target_object"]
    if count == 0:
        state = "Object Not Found"
        spoken = "I cannot see that object in the current view. Try moving the camera."
    elif count == 1:
        state = "Object Found"
        pos = tracked[0]["position"].lower()
        pos_phrase = "near the center" if pos == "center" else f"near the {pos}"
        spoken = f"Your {target_label} is detected {pos_phrase}."
    else:
        state = "Multiple Objects Found"
        spoken = f"{count} matching {target_label} items detected in view."

    return {
        "method": "live",
        "parsed": parsed,
        "state": state,
        "spoken": spoken,
        "frame_width": w,
        "frame_height": h,
        "inference_ms": round(inf_ms, 1),
        "detections": tracked,
        "detection_source": det_source,
        "unsupported_requested": det_meta.get("unsupported_requested", []),
    }


# ==============================================================================
# 4. Smart Haptic Awareness
# ==============================================================================

@app.post("/api/awareness/analyze")
async def api_awareness_analyze(
    file: UploadFile = File(...),
    sensitivity: str = Form("medium"),
    conf: float = Form(0.32),
    imgsz: int = Form(480),
) -> dict:
    bgr = await _read_and_decode_upload(file)
    conf, _, imgsz = _clamp_detect_params(conf, 0.45, imgsz)

    h, w = bgr.shape[:2]
    try:
        rich_dets, inf_ms, det_meta = await asyncio.to_thread(
            detector.detect_everyday, bgr, DEFAULT_MODE, None, conf, 0.45, imgsz, 0.14
        )
    except RuntimeError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc

    cat_map = {label: cat for _b, _s, _c, label, cat, _src in rich_dets}
    raw_dets = [(box, score, cid, label) for box, score, cid, label, _cat, _src in rich_dets]
    det_source = str(det_meta.get("detection_source", "coco"))
    tracker = _get_rest_tracker("awareness")
    tracked = _enrich_detections(tracker.update(raw_dets, w, h, conf_thresh=conf), cat_map, det_source)
    awareness = analyze_awareness(tracked, w, h, sensitivity=sensitivity)
    return {
        "frame_width": w,
        "frame_height": h,
        "inference_ms": round(inf_ms, 1),
        "detections": tracked,
        "detection_source": det_source,
        **awareness,
    }


# ==============================================================================
# 5. Indian Smart Travel Companion
# ==============================================================================

@app.post("/api/ocr/read")
async def api_ocr_read(
    file: UploadFile = File(...),
    enhance: bool = Form(True),
) -> dict:
    bgr = await _read_and_decode_upload(file, max_dim=1280)
    return await asyncio.to_thread(ocr_engine.read, bgr, enhance)


@app.post("/api/travel/read-sign")
async def api_travel_read_sign(
    file: UploadFile = File(...),
    mode: str = Form("signboard"),
    translate: bool = Form(False),
) -> dict:
    bgr = await _read_and_decode_upload(file, max_dim=1280)
    return await asyncio.to_thread(analyze_travel_sign, bgr, mode, translate)


@app.post("/api/travel/read-currency")
async def api_travel_read_currency(file: UploadFile = File(...)) -> dict:
    bgr = await _read_and_decode_upload(file, max_dim=1280)
    return await asyncio.to_thread(analyze_indian_currency, bgr)


# ==============================================================================
# 6. Ask My Helper (Explicit Consent Required)
# ==============================================================================

class TrustedContactBody(BaseModel):
    name: str = Field(..., min_length=1, max_length=100)
    phone: str = ""
    email: str = ""
    channel: str = "whatsapp"


class HelperRequestBody(BaseModel):
    contact_id: Optional[str] = None
    contact_name: str = Field(..., min_length=1, max_length=100)
    message: str = Field(..., min_length=1, max_length=1000)
    location_text: str = ""
    has_snapshot: bool = False
    confirmed: bool = False


@app.get("/api/helper/contacts")
async def api_helper_contacts() -> dict:
    return {"contacts": await asyncio.to_thread(list_contacts)}


@app.post("/api/helper/contacts")
async def api_helper_add_contact(body: TrustedContactBody) -> dict:
    return await asyncio.to_thread(add_contact, body.name, body.phone, body.email, body.channel)


@app.delete("/api/helper/contacts/{contact_id}")
async def api_helper_delete_contact(contact_id: str) -> dict:
    ok = await asyncio.to_thread(delete_contact, contact_id)
    if not ok:
        raise HTTPException(status_code=404, detail="Contact not found")
    return {"deleted": True}


@app.get("/api/helper/requests")
async def api_helper_requests() -> dict:
    return {"requests": await asyncio.to_thread(list_helper_requests)}


@app.post("/api/helper/request")
async def api_helper_request(body: HelperRequestBody) -> dict:
    if not body.confirmed:
        raise HTTPException(
            status_code=400,
            detail="Explicit user confirmation (confirmed=true) is required before sharing an assistance request.",
        )
    req = await asyncio.to_thread(
        create_helper_request,
        body.contact_name,
        body.message,
        body.contact_id,
        body.location_text,
        body.has_snapshot,
        "ready_to_share",
    )
    return {"request": req}


# ==============================================================================
# 7. Campus Indoor Guide (Experimental ArUco + QR + BFS)
# ==============================================================================

class CampusLocationBody(BaseModel):
    id: Optional[str] = None
    marker_id: int = Field(..., ge=0, le=49)
    name: str = Field(..., min_length=1, max_length=100)
    description: str = ""
    qr_code: str = ""
    neighbors: List[Dict[str, str]] = Field(default_factory=list)


@app.get("/api/campus/locations")
async def api_campus_locations() -> dict:
    return {"locations": await asyncio.to_thread(list_campus_locations)}


@app.post("/api/campus/locations")
async def api_campus_upsert_location(body: CampusLocationBody) -> dict:
    loc = await asyncio.to_thread(
        upsert_campus_location,
        body.marker_id,
        body.name,
        body.description,
        body.qr_code,
        body.neighbors,
        body.id,
    )
    return {"location": loc}


@app.delete("/api/campus/locations/{loc_id}")
async def api_campus_delete_location(loc_id: str) -> dict:
    ok = await asyncio.to_thread(delete_campus_location, loc_id)
    if not ok:
        raise HTTPException(status_code=404, detail="Campus location not found")
    return {"deleted": True}


@app.post("/api/campus/identify-marker")
async def api_campus_identify_marker(
    file: UploadFile = File(...),
    destination_id: Optional[str] = Form(None),
) -> dict:
    bgr = await _read_and_decode_upload(file, max_dim=1280)
    return await asyncio.to_thread(identify_campus_marker, bgr, destination_id)


@app.get("/api/campus/marker-image/{marker_id}")
async def api_campus_marker_image(marker_id: int) -> Response:
    if marker_id < 0 or marker_id > 49:
        raise HTTPException(status_code=400, detail="marker_id must be between 0 and 49")
    png_bytes = await asyncio.to_thread(generate_aruco_png, marker_id)
    return Response(content=png_bytes, media_type="image/png")


# ==============================================================================
# 8. My Visual Moments
# ==============================================================================

class VisualMomentBody(BaseModel):
    title: str = Field(..., min_length=1, max_length=140)
    summary: str = Field(..., min_length=1, max_length=1000)
    tags: List[str] = Field(default_factory=list)
    snapshot_b64: Optional[str] = Field(None, max_length=2_000_000)


@app.get("/api/moments")
async def api_list_moments() -> dict:
    return {"moments": await asyncio.to_thread(list_moments)}


@app.post("/api/moments")
async def api_save_moment(body: VisualMomentBody) -> dict:
    return await asyncio.to_thread(save_moment, body.title, body.summary, body.tags, body.snapshot_b64)


@app.delete("/api/moments/{moment_id}")
async def api_delete_moment(moment_id: str) -> dict:
    ok = await asyncio.to_thread(delete_moment, moment_id)
    if not ok:
        raise HTTPException(status_code=404, detail="Visual moment not found")
    return {"deleted": True}


# ==============================================================================
# 9. Local Account Authentication (Fallback when Clerk/Supabase are unset)
# ==============================================================================

_TOKEN_TTL_SEC = 60 * 60 * 24 * 7  # 7 days


def _sign_auth_token(user_id: str) -> str:
    exp = int(time.time()) + _TOKEN_TTL_SEC
    payload_bytes = f"{user_id}:{exp}".encode("utf-8")
    payload_b64 = base64.urlsafe_b64encode(payload_bytes).decode("ascii").rstrip("=")
    secret = get_or_create_auth_secret().encode("utf-8")
    sig = hmac.new(secret, payload_b64.encode("ascii"), hashlib.sha256).hexdigest()
    return f"{payload_b64}.{sig}"


def _verify_auth_token(token: str) -> Optional[str]:
    try:
        payload_b64, sig = token.split(".", 1)
        secret = get_or_create_auth_secret().encode("utf-8")
        expected_sig = hmac.new(secret, payload_b64.encode("ascii"), hashlib.sha256).hexdigest()
        if not hmac.compare_digest(sig, expected_sig):
            return None
        padded = payload_b64 + "=" * (-len(payload_b64) % 4)
        decoded = base64.urlsafe_b64decode(padded.encode("ascii")).decode("utf-8")
        user_id, exp_str = decoded.rsplit(":", 1)
        if int(exp_str) < int(time.time()):
            return None
        return user_id
    except Exception:
        return None


class RegisterBody(BaseModel):
    name: str = Field("", max_length=100)
    email: str = Field(..., min_length=5, max_length=160)
    password: str = Field(..., min_length=6, max_length=128)


class LoginBody(BaseModel):
    email: str = Field(..., min_length=5, max_length=160)
    password: str = Field(..., min_length=6, max_length=128)


@app.post("/api/auth/register")
async def api_auth_register(body: RegisterBody) -> dict:
    user = await asyncio.to_thread(create_user, body.name, body.email, body.password)
    if user is None:
        raise HTTPException(status_code=409, detail="An account with this email already exists.")
    token = await asyncio.to_thread(_sign_auth_token, user["id"])
    return {"user": user, "token": token}


@app.post("/api/auth/login")
async def api_auth_login(body: LoginBody) -> dict:
    user = await asyncio.to_thread(authenticate_user, body.email, body.password)
    if user is None:
        raise HTTPException(status_code=401, detail="Invalid email or password.")
    token = await asyncio.to_thread(_sign_auth_token, user["id"])
    return {"user": user, "token": token}


@app.get("/api/auth/me")
async def api_auth_me(authorization: Optional[str] = Header(None)) -> dict:
    if not authorization or not authorization.startswith("Bearer "):
        raise HTTPException(status_code=401, detail="Missing bearer token.")
    token = authorization.split(" ", 1)[1].strip()
    user_id = await asyncio.to_thread(_verify_auth_token, token)
    if not user_id:
        raise HTTPException(status_code=401, detail="Invalid or expired session token.")
    user = await asyncio.to_thread(get_user_by_id, user_id)
    if not user:
        raise HTTPException(status_code=401, detail="User not found.")
    return {"user": user}
