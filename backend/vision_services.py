"""
Computer Vision, OCR, Event-Based Companion Narration, Haptic Awareness,
Indian Travel Reader, and Campus ArUco/QR Marker Pathfinding services.
All outputs are derived from actual model/algorithm runs — never simulated.
"""

from __future__ import annotations

from collections import Counter, deque
from pathlib import Path
import re
import threading
import time
from typing import Any, Dict, List, Optional, Tuple

import cv2
import numpy as np

from backend.database import list_campus_locations, search_memories

MODELS_DIR = Path(__file__).resolve().parent / "models"

IMPORTANT_OBJECTS = {
    "person", "bicycle", "car", "motorcycle", "bus", "train", "truck",
    "dog", "cat", "chair", "couch", "dining table", "bed", "laptop",
    "cell phone", "bottle", "cup", "backpack", "handbag", "suitcase",
    "traffic light", "stop sign", "bench", "tv", "keyboard", "book",
}

# Lightweight deterministic phrase lookup for common Indian signboard English <-> Hindi terms
SIGN_TRANSLATIONS = {
    "exit": "निकास (Nikaas)",
    "entrance": "प्रवेश (Pravesh)",
    "platform": "प्लेटफ़ॉर्म (Platform)",
    "ticket": "टिकट (Ticket)",
    "waiting room": "प्रतीक्षालय (Pratikshalay)",
    "drinking water": "पेयजल (Peyjal)",
    "toilet": "शौचालय (Shauchalay)",
    "bus stand": "बस स्टैंड (Bus Stand)",
    "railway station": "रेलवे स्टेशन (Railway Station)",
    "stop": "रुकें (Ruken)",
    "danger": "खतरा (Khatra)",
    "no entry": "प्रवेश निषेध (Pravesh Nishedh)",
    "library": "पुस्तकालय (Pustakalaya)",
    "hospital": "अस्पताल (Aspataal)",
    "police": "पुलिस (Police)",
}


class OCREngine:
    """Lazy-loaded singleton RapidOCR engine."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._ocr = None
        self._error: Optional[str] = None

    def _ensure(self) -> None:
        if self._ocr is not None or self._error is not None:
            return
        with self._lock:
            if self._ocr is not None or self._error is not None:
                return
            try:
                from rapidocr_onnxruntime import RapidOCR

                self._ocr = RapidOCR()
            except Exception as exc:
                self._error = str(exc)

    def read(self, bgr_image: np.ndarray, enhance: bool = False) -> Dict[str, Any]:
        self._ensure()
        if self._ocr is None:
            return {
                "ok": False,
                "error": self._error or "OCR engine unavailable",
                "text": "",
                "lines": [],
                "ocr_ms": 0.0,
            }
        target_img = enhance_for_ocr(bgr_image) if enhance else bgr_image
        t0 = time.perf_counter()
        result, _ = self._ocr(target_img)
        ms = round((time.perf_counter() - t0) * 1000, 1)

        # If enhanced pass found nothing, fallback once to raw image
        if enhance and not result:
            result, _ = self._ocr(bgr_image)
            ms = round((time.perf_counter() - t0) * 1000, 1)

        lines: List[Dict[str, Any]] = []
        if result:
            for item in result:
                if len(item) >= 3:
                    box, txt, score = item[0], str(item[1]).strip(), float(item[2])
                    if txt:
                        lines.append({
                            "text": txt,
                            "confidence": round(score, 4),
                            "box": box,
                        })
        full_text = " ".join(line["text"] for line in lines).strip()
        return {
            "ok": True,
            "error": None,
            "text": full_text,
            "lines": lines,
            "ocr_ms": ms,
        }


def enhance_for_ocr(bgr_image: np.ndarray) -> np.ndarray:
    """
    Improve readability for low-light, blurry, or unevenly illuminated documents
    using LAB CLAHE contrast normalization and gentle unsharp masking.
    """
    lab = cv2.cvtColor(bgr_image, cv2.COLOR_BGR2LAB)
    l_chan, a_chan, b_chan = cv2.split(lab)
    clahe = cv2.createCLAHE(clipLimit=2.5, tileGridSize=(8, 8))
    l_eq = clahe.apply(l_chan)
    merged = cv2.merge((l_eq, a_chan, b_chan))
    enhanced = cv2.cvtColor(merged, cv2.COLOR_LAB2BGR)
    blurred = cv2.GaussianBlur(enhanced, (0, 0), sigmaX=1.2)
    sharpened = cv2.addWeighted(enhanced, 1.45, blurred, -0.45, 0)
    return sharpened


ocr_engine = OCREngine()


# ---- Event-Based Companion Narration Engine ----

def _pluralize(word: str, count: int) -> str:
    if count == 1:
        return word
    if word == "person":
        return "people"
    if word.endswith(("s", "ch", "sh", "x")):
        return word + "es"
    return word + "s"


def _article(word: str) -> str:
    return "an" if word[:1].lower() in "aeiou" else "a"


def summarize_scene_from_detections(detections: List[dict]) -> str:
    if not detections:
        return "No recognized objects are visible in the current view."

    if len(detections) == 1:
        d = detections[0]
        pos = d["position"].lower()
        pos_phrase = "in front of you" if pos == "center" else f"on your {pos}"
        return f"There is {_article(d['class_name'])} {d['class_name']} {pos_phrase}."

    # Group by class and mention positions cleanly
    parts: List[str] = []
    seen_classes: List[str] = []
    for d in detections[:4]:
        cls = d["class_name"]
        if cls in seen_classes:
            continue
        seen_classes.append(cls)
        pos = d["position"].lower()
        pos_phrase = "in front of you" if pos == "center" else f"on your {pos}"
        parts.append(f"{_article(cls)} {cls} {pos_phrase}")

    if len(parts) == 1:
        return f"There is {parts[0]}."
    if len(parts) == 2:
        return f"There is {parts[0]} and {parts[1]}."
    return "Visible around you: " + ", ".join(parts[:-1]) + f", and {parts[-1]}."


class CompanionSessionState:
    """Tracks previous observations per companion session to emit only meaningful event narrations."""

    def __init__(self) -> None:
        self.prev_tracks: Dict[int, Tuple[str, str]] = {}
        self.prev_counts: Dict[str, int] = {}
        self.last_detections: List[dict] = []
        self.last_scene: str = ""
        self.last_ocr_text: str = ""
        self.last_narration: str = ""
        self.last_narration_key: str = ""
        self.last_announced_at: float = 0.0
        self.signboard_prompted_at: float = 0.0

    def evaluate(
        self,
        detections: List[dict],
        ocr_text: str = "",
        mode: str = "continuous",
        cooldown_sec: float = 4.0,
    ) -> Dict[str, Any]:
        now = time.time()
        counts = dict(Counter(d["class_name"] for d in detections))
        scene_summary = summarize_scene_from_detections(detections)

        self.last_detections = detections
        self.last_scene = scene_summary
        if ocr_text:
            self.last_ocr_text = ocr_text

        curr_tracks = {d["track_id"]: (d["class_name"], d["position"]) for d in detections}
        new_items = [d for d in detections if d["track_id"] not in self.prev_tracks]
        moved_items = [
            d for d in detections
            if d["track_id"] in self.prev_tracks
            and self.prev_tracks[d["track_id"]][1] != d["position"]
            and d.get("movement", "Stationary") != "Stationary"
        ]

        announcement: Optional[str] = None
        ann_key = ""
        priority = "info"

        def allowed(cls: str) -> bool:
            return mode != "important" or cls in IMPORTANT_OBJECTS

        if mode != "quiet" and (now - self.last_announced_at >= cooldown_sec):
            # Priority 1: Newly entered important/tracked object
            new_match = next((d for d in new_items if allowed(d["class_name"])), None)
            if new_match is not None:
                cls = new_match["class_name"]
                pos = new_match["position"].lower()
                if cls == "person":
                    announcement = f"A person has entered the camera view ({pos})."
                    priority = "high"
                else:
                    pos_phrase = "in front of you" if pos == "center" else f"on your {pos}"
                    announcement = f"{_article(cls).capitalize()} {cls} detected {pos_phrase}."
                ann_key = f"new:{cls}:{pos}"

            # Priority 2: Visible signboard/text prompt when text is detected
            elif ocr_text and len(ocr_text) >= 6 and (now - self.signboard_prompted_at >= max(10.0, cooldown_sec * 2)):
                self.signboard_prompted_at = now
                announcement = "I can see readable text or a signboard. Would you like me to read it?"
                ann_key = f"sign:{ocr_text[:24]}"
                priority = "prompt"

            # Priority 3: Meaningful count change
            elif mode != "new":
                for cls, cnt in counts.items():
                    if not allowed(cls):
                        continue
                    prev_cnt = self.prev_counts.get(cls, 0)
                    if cnt != prev_cnt and cnt >= 2:
                        announcement = f"{cnt} {_pluralize(cls, cnt)} are visible."
                        ann_key = f"count:{cls}:{cnt}"
                        break

                # Priority 4: Position shift of an existing object
                if announcement is None:
                    moved = next((d for d in moved_items if allowed(d["class_name"])), None)
                    if moved is not None:
                        announcement = f"{moved['class_name'].capitalize()} moved to your {moved['position'].lower()}."
                        ann_key = f"move:{moved['track_id']}:{moved['position']}"

        if announcement and ann_key == self.last_narration_key and (now - self.last_announced_at < cooldown_sec * 3):
            announcement = None

        if announcement:
            self.last_narration = announcement
            self.last_narration_key = ann_key
            self.last_announced_at = now

        self.prev_tracks = curr_tracks
        self.prev_counts = counts

        return {
            "scene_summary": scene_summary,
            "announcement": announcement,
            "priority": priority,
            "new_count": len(new_items),
            "counts": counts,
        }


_companion_sessions: Dict[str, CompanionSessionState] = {}


def get_companion_session(session_id: str) -> CompanionSessionState:
    if session_id not in _companion_sessions:
        if len(_companion_sessions) >= 32:
            _companion_sessions.pop(next(iter(_companion_sessions)), None)
        _companion_sessions[session_id] = CompanionSessionState()
    return _companion_sessions[session_id]


def answer_companion_question(
    question: str,
    detections: List[dict],
    ocr_text: str = "",
    session_id: str = "default",
) -> Dict[str, Any]:
    """Answer user questions strictly from actual observed detections, OCR, or saved memories."""
    sess = get_companion_session(session_id)
    active_dets = detections or sess.last_detections
    active_ocr = ocr_text or sess.last_ocr_text
    q = question.strip().lower()

    if not q:
        return {"answer": summarize_scene_from_detections(active_dets), "source": "vision"}

    if any(w in q for w in ("where", "last saw", "last seen", "leave", "remember", "find my")):
        mem_res = search_memories(question)
        if mem_res["matches"]:
            return {"answer": mem_res["answer"], "source": "memory", "matches": mem_res["matches"]}

    if any(w in q for w in ("read", "sign", "text", "say", "written")):
        if active_ocr:
            return {"answer": f"The visible text reads: {active_ocr}", "source": "ocr"}
        return {"answer": "No readable text was detected in the current view. Point closer to the text and try again.", "source": "ocr"}

    if any(w in q for w in ("front", "around", "what", "see", "describe", "room", "table")):
        return {"answer": summarize_scene_from_detections(active_dets), "source": "vision"}

    if any(w in q for w in ("count", "how many")):
        if not active_dets:
            return {"answer": "I do not see any recognized objects right now.", "source": "vision"}
        counts = Counter(d["class_name"] for d in active_dets)
        parts = [f"{cnt} {_pluralize(cls, cnt)}" for cls, cnt in counts.items()]
        return {"answer": f"I currently see {', '.join(parts)}.", "source": "vision"}

    # Check if user asked about a specific object class
    for d in active_dets:
        if d["class_name"].lower() in q:
            return {
                "answer": f"Yes, {d['class_name']} is visible on your {d['position'].lower()} ({round(d['confidence'] * 100)}% confidence).",
                "source": "vision",
            }

    mem_res = search_memories(question)
    if mem_res["matches"]:
        return {"answer": mem_res["answer"], "source": "memory", "matches": mem_res["matches"]}

    return {"answer": summarize_scene_from_detections(active_dets), "source": "vision"}


# ---- Smart Haptic Awareness ----

def analyze_awareness(
    detections: List[dict],
    frame_w: int,
    frame_h: int,
    sensitivity: str = "medium",
) -> Dict[str, Any]:
    """
    Estimate relative horizontal zone (left / center / right) and approximate visual proximity
    from bounding-box area ratios. Does NOT claim physical 3D distance.
    """
    area_thresh_high = {"low": 0.28, "medium": 0.18, "high": 0.10}.get(sensitivity, 0.18)
    area_thresh_mid = area_thresh_high * 0.45
    frame_area = max(1, frame_w * frame_h)

    zones: Dict[str, List[dict]] = {"left": [], "center": [], "right": []}
    alerts: List[dict] = []

    for d in detections:
        x1, y1, x2, y2 = d["bbox"]
        cx = ((x1 + x2) * 0.5) / max(1, frame_w)
        box_area = max(0.0, (x2 - x1) * (y2 - y1))
        ratio = box_area / frame_area

        zone = "left" if cx < 0.33 else "right" if cx > 0.66 else "center"
        proximity = "close" if ratio >= area_thresh_high else "medium" if ratio >= area_thresh_mid else "far"
        priority = "high" if (zone == "center" and proximity == "close") or proximity == "close" else "medium" if proximity == "medium" else "low"

        entry = {
            "track_id": d["track_id"],
            "class_name": d["class_name"],
            "confidence": d["confidence"],
            "zone": zone,
            "proximity": proximity,
            "area_ratio": round(ratio, 4),
            "priority": priority,
        }
        zones[zone].append(entry)
        if priority in ("high", "medium"):
            alerts.append(entry)

    alerts.sort(key=lambda a: (0 if a["priority"] == "high" else 1, -a["area_ratio"]))
    top_alert = alerts[0] if alerts else None
    spoken_alert = None
    haptic_pattern = "none"

    if top_alert:
        cls = top_alert["class_name"]
        zone = top_alert["zone"]
        if zone == "center":
            spoken_alert = f"{cls.capitalize()} detected near the center."
            haptic_pattern = "center_pulse"
        else:
            spoken_alert = f"{cls.capitalize()} detected towards your {zone}."
            haptic_pattern = f"{zone}_pulse"

    return {
        "zones": zones,
        "alerts": alerts,
        "top_alert": top_alert,
        "spoken_alert": spoken_alert,
        "haptic_pattern": haptic_pattern,
        "depth_model": "approximate_bbox_area_heuristic (optional ONNX monocular depth not installed)",
        "disclaimer": (
            "Experimental assistive awareness only. Bounding-box size provides approximate relative proximity "
            "and is not a physical distance measurement or replacement for a white cane or guide dog."
        ),
    }


# ---- Indian Smart Travel Companion ----

def analyze_travel_sign(
    bgr_image: np.ndarray,
    mode: str = "signboard",
    translate: bool = False,
) -> Dict[str, Any]:
    ocr = ocr_engine.read(bgr_image)
    text = ocr["text"]
    lines = ocr["lines"]

    extracted_bus_numbers: List[str] = []
    platform_hints: List[str] = []
    translations: List[Dict[str, str]] = []

    if text:
        if mode == "bus":
            # Look for realistic Indian bus number / route codes actually present in OCR text
            extracted_bus_numbers = re.findall(r"\b(?:[A-Z]{1,3}[- ]?\d{1,4}[A-Z]?|\d{2,4}[A-Z]?)\b", text.upper())
        if mode == "railway":
            platform_hints = re.findall(
                r"(?:PLATFORM\s*\d+|PF\s*\d+|\b\d{5}\b|EXPRESS|MAIL|LOCAL|PASSENGER)",
                text.upper(),
            )
        if translate:
            low = text.lower()
            for eng, hin in SIGN_TRANSLATIONS.items():
                if eng in low:
                    translations.append({"source": eng, "hindi": hin})

    if not text:
        spoken = "No readable text was found. Hold the camera steady and move slightly closer."
    elif mode == "bus":
        if extracted_bus_numbers:
            spoken = f"Detected bus text: {', '.join(extracted_bus_numbers[:3])}. Full text: {text}"
        else:
            spoken = f"Visible bus text reads: {text}"
    elif mode == "railway":
        spoken = f"Station sign reads: {text}"
    elif mode == "product":
        spoken = f"Product label reads: {text}"
    else:
        spoken = f"Signboard reads: {text}"

    if translations:
        hin_terms = ", ".join(f"{t['source']} means {t['hindi']}" for t in translations[:3])
        spoken += f". Hindi terms: {hin_terms}."

    return {
        "mode": mode,
        "text": text,
        "lines": lines,
        "bus_numbers": extracted_bus_numbers,
        "railway_tokens": platform_hints,
        "translations": translations,
        "spoken": spoken,
        "ocr_ms": ocr["ocr_ms"],
        "ok": ocr["ok"],
        "error": ocr["error"],
    }


def analyze_indian_currency(bgr_image: np.ndarray) -> Dict[str, Any]:
    """
    Identify Indian Rupee notes only when clear model/OCR evidence exists.
    Checks for a trained currency classifier in backend/models/; otherwise uses
    RapidOCR denomination text extraction and explicitly reports uncertainty when unclear.
    """
    currency_model_exists = any(MODELS_DIR.glob("*currency*.onnx"))
    ocr = ocr_engine.read(bgr_image)
    text = ocr["text"]

    supported = ["10", "20", "50", "100", "200", "500", "2000"]
    found_denoms = [d for d in supported if re.search(rf"(?:₹|RS\.?|INR|\b){d}\b", text.upper())]
    has_rbi = any(k in text.upper() for k in ("RESERVE BANK", "INDIA", "RUPEES", "BHARTIYA"))

    if found_denoms:
        denom = found_denoms[0]
        confidence_note = "high" if has_rbi else "moderate"
        spoken = (
            f"This appears to be a {denom} Indian Rupee note based on printed text"
            + (" including Reserve Bank text." if has_rbi else ". Please verify carefully as lighting or angle may affect reading.")
        )
        return {
            "denomination": f"₹{denom}",
            "confidence_level": confidence_note,
            "ocr_text": text,
            "has_trained_classifier": currency_model_exists,
            "uncertain": not has_rbi,
            "spoken": spoken,
            "ocr_ms": ocr["ocr_ms"],
        }

    return {
        "denomination": None,
        "confidence_level": "uncertain",
        "ocr_text": text,
        "has_trained_classifier": currency_model_exists,
        "uncertain": True,
        "spoken": (
            "The note denomination is unclear from this angle. Please show the printed number clearly in good light"
            + ("" if currency_model_exists else " (note: no dedicated currency classifier ONNX model is installed, using OCR text verification).")
        ),
        "ocr_ms": ocr["ocr_ms"],
    }


# ---- Campus Indoor Guide (OpenCV ArUco + QR + BFS) ----

_aruco_dict = cv2.aruco.getPredefinedDictionary(cv2.aruco.DICT_4X4_50)
_aruco_detector = cv2.aruco.ArucoDetector(_aruco_dict, cv2.aruco.DetectorParameters())
_qr_detector = cv2.QRCodeDetector()


def generate_aruco_png(marker_id: int, size: int = 240) -> bytes:
    marker = cv2.aruco.generateImageMarker(_aruco_dict, max(0, min(49, marker_id)), size)
    bordered = cv2.copyMakeBorder(marker, 24, 24, 24, 24, cv2.BORDER_CONSTANT, value=255)
    ok, buf = cv2.imencode(".png", bordered)
    if not ok:
        raise RuntimeError("Could not encode ArUco marker PNG")
    return buf.tobytes()


def _bfs_route(locations: List[dict], start_id: str, dest_id: str) -> Optional[List[dict]]:
    if start_id == dest_id:
        return []
    by_id = {loc["id"]: loc for loc in locations}
    if start_id not in by_id or dest_id not in by_id:
        return None

    queue: deque[Tuple[str, List[dict]]] = deque([(start_id, [])])
    visited = {start_id}

    while queue:
        curr, path = queue.popleft()
        for edge in by_id[curr].get("neighbors", []):
            nxt = edge.get("target_id")
            if not nxt or nxt in visited or nxt not in by_id:
                continue
            step = {
                "from_id": curr,
                "from_name": by_id[curr]["name"],
                "to_id": nxt,
                "to_name": by_id[nxt]["name"],
                "instruction": edge.get("instruction") or f"Proceed from {by_id[curr]['name']} towards {by_id[nxt]['name']}.",
            }
            new_path = path + [step]
            if nxt == dest_id:
                return new_path
            visited.add(nxt)
            queue.append((nxt, new_path))
    return None


def identify_campus_marker(
    bgr_image: np.ndarray,
    destination_id: Optional[str] = None,
) -> Dict[str, Any]:
    locations = list_campus_locations()
    by_marker = {int(loc["marker_id"]): loc for loc in locations}
    by_qr = {loc["qr_code"].strip(): loc for loc in locations if loc.get("qr_code")}
    by_id = {loc["id"]: loc for loc in locations}

    gray = cv2.cvtColor(bgr_image, cv2.COLOR_BGR2GRAY)
    corners, ids, _ = _aruco_detector.detectMarkers(gray)

    detected_location: Optional[dict] = None
    marker_type: Optional[str] = None
    raw_value: Optional[str] = None

    if ids is not None and len(ids) > 0:
        for mid in ids.flatten().tolist():
            marker_type = "ArUco"
            raw_value = f"ID {mid}"
            if int(mid) in by_marker:
                detected_location = by_marker[int(mid)]
                break

    if detected_location is None:
        qr_text, _, _ = _qr_detector.detectAndDecode(bgr_image)
        if qr_text:
            marker_type = "QR"
            raw_value = qr_text.strip()
            if raw_value in by_qr:
                detected_location = by_qr[raw_value]
            elif raw_value.isdigit() and int(raw_value) in by_marker:
                detected_location = by_marker[int(raw_value)]

    if detected_location is None:
        return {
            "detected": False,
            "marker_type": marker_type,
            "raw_value": raw_value,
            "location": None,
            "route": [],
            "spoken": (
                f"Detected {marker_type} ({raw_value}), which is not assigned to a campus waypoint yet."
                if marker_type
                else "No ArUco marker or QR waypoint detected in frame."
            ),
            "experimental_notice": "Experimental marker-based indoor guidance. Use only verified campus markers.",
        }

    route: List[dict] = []
    if destination_id and destination_id in by_id:
        found = _bfs_route(locations, detected_location["id"], destination_id)
        if found is None:
            spoken = (
                f"You are near {detected_location['name']}. "
                f"No verified corridor route is configured from {detected_location['name']} to {by_id[destination_id]['name']}."
            )
        elif len(found) == 0:
            spoken = f"You have arrived at {detected_location['name']}."
        else:
            route = found
            steps_text = " ".join(s["instruction"] for s in route)
            spoken = f"You are near {detected_location['name']}. {steps_text}"
    else:
        spoken = f"You are near {detected_location['name']}. {detected_location['description']}"

    return {
        "detected": True,
        "marker_type": marker_type,
        "raw_value": raw_value,
        "location": detected_location,
        "route": route,
        "spoken": spoken,
        "experimental_notice": "Experimental marker-based indoor guidance. Only follows verified configured waypoints.",
    }
