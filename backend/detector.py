"""
YOLO object detection engine with model caching, CPU/GPU detection,
Ultralytics .pt support (when PyTorch loads) and ONNX Runtime fallback.
"""

from __future__ import annotations

import ast
from pathlib import Path
import threading
import time
from typing import Dict, List, Optional, Tuple

import cv2
import numpy as np
import onnxruntime as ort

MODELS_DIR = Path(__file__).resolve().parent / "models"

COCO_CLASSES = [
    "person", "bicycle", "car", "motorcycle", "airplane", "bus", "train", "truck",
    "boat", "traffic light", "fire hydrant", "stop sign", "parking meter", "bench",
    "bird", "cat", "dog", "horse", "sheep", "cow", "elephant", "bear", "zebra",
    "giraffe", "backpack", "umbrella", "handbag", "tie", "suitcase", "frisbee",
    "skis", "snowboard", "sports ball", "kite", "baseball bat", "baseball glove",
    "skateboard", "surfboard", "tennis racket", "bottle", "wine glass", "cup",
    "fork", "knife", "spoon", "bowl", "banana", "apple", "sandwich", "orange",
    "broccoli", "carrot", "hot dog", "pizza", "donut", "cake", "chair", "couch",
    "potted plant", "bed", "dining table", "toilet", "tv", "laptop", "mouse",
    "remote", "keyboard", "cell phone", "microwave", "oven", "toaster", "sink",
    "refrigerator", "book", "clock", "vase", "scissors", "teddy bear", "hair drier",
    "toothbrush",
]


def _letterbox(
    image: np.ndarray, new_shape: int = 480
) -> Tuple[np.ndarray, float, Tuple[int, int]]:
    """Resize and pad image while maintaining aspect ratio (stride-32 aligned)."""
    h, w = image.shape[:2]
    scale = min(new_shape / max(1, h), new_shape / max(1, w))
    new_w = max(32, int(round(w * scale)))
    new_h = max(32, int(round(h * scale)))

    resized = cv2.resize(image, (new_w, new_h), interpolation=cv2.INTER_LINEAR)

    # Pad to multiple of 32 for dynamic YOLO ONNX models
    pad_w = (32 - (new_w % 32)) % 32
    pad_h = (32 - (new_h % 32)) % 32
    top = pad_h // 2
    bottom = pad_h - top
    left = pad_w // 2
    right = pad_w - left

    padded = cv2.copyMakeBorder(
        resized, top, bottom, left, right, cv2.BORDER_CONSTANT, value=(114, 114, 114)
    )
    return padded, scale, (left, top)


class YOLODetector:
    """Thread-safe singleton YOLO detector supporting ONNX Runtime and Ultralytics."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._loaded = False
        self._status = "idle"
        self._error: Optional[str] = None
        self._runtime: str = "none"
        self._device: str = "CPU"
        self._providers: List[str] = []
        self._model_name: Optional[str] = None
        self._model_path: Optional[Path] = None
        self._class_names: Dict[int, str] = {i: n for i, n in enumerate(COCO_CLASSES)}
        self._session: Optional[ort.InferenceSession] = None
        self._input_name: str = "images"
        self._pt_model = None
        self._load_ms: Optional[float] = None

    def ensure_loaded(self) -> None:
        if self._loaded or self._status == "missing_weights":
            return
        with self._lock:
            if self._loaded or self._status == "missing_weights":
                return
            self._load_locked()

    def _find_model_file(self) -> Tuple[Optional[Path], Optional[Path]]:
        MODELS_DIR.mkdir(parents=True, exist_ok=True)
        pt_candidates = sorted(MODELS_DIR.glob("*.pt"))
        onnx_candidates = sorted(MODELS_DIR.glob("*.onnx"))
        pt_path = pt_candidates[0] if pt_candidates else None
        onnx_path = onnx_candidates[0] if onnx_candidates else None
        return pt_path, onnx_path

    def _load_locked(self) -> None:
        self._status = "loading"
        self._error = None
        t0 = time.perf_counter()
        pt_path, onnx_path = self._find_model_file()

        # 1. Try Ultralytics PyTorch model if .pt exists and torch loads cleanly
        if pt_path is not None:
            try:
                import torch
                from ultralytics import YOLO

                device = "cuda:0" if torch.cuda.is_available() else "cpu"
                model = YOLO(str(pt_path))
                self._pt_model = model
                self._runtime = "ultralytics"
                self._device = "GPU (CUDA)" if device.startswith("cuda") else "CPU"
                self._providers = [device]
                self._model_name = pt_path.name
                self._model_path = pt_path
                if isinstance(model.names, dict):
                    self._class_names = {int(k): str(v) for k, v in model.names.items()}
                self._loaded = True
                self._status = "ready"
                self._load_ms = round((time.perf_counter() - t0) * 1000, 1)
                return
            except Exception as exc:
                # Fall through to ONNX Runtime if torch DLLs are blocked by OS policy
                self._error = f"PyTorch/Ultralytics unavailable ({exc}); checking ONNX Runtime."

        # 2. Load ONNX Runtime model
        if onnx_path is not None:
            try:
                available = ort.get_available_providers()
                preferred = [
                    p
                    for p in ("CUDAExecutionProvider", "DmlExecutionProvider", "CPUExecutionProvider")
                    if p in available
                ]
                if not preferred:
                    preferred = ["CPUExecutionProvider"]

                sess_opts = ort.SessionOptions()
                sess_opts.graph_optimization_level = ort.GraphOptimizationLevel.ORT_ENABLE_ALL
                session = ort.InferenceSession(str(onnx_path), sess_options=sess_opts, providers=preferred)

                active_providers = session.get_providers()
                meta = session.get_modelmeta().custom_metadata_map
                if "names" in meta:
                    try:
                        parsed = ast.literal_eval(meta["names"])
                        if isinstance(parsed, dict):
                            self._class_names = {int(k): str(v) for k, v in parsed.items()}
                    except Exception:
                        pass

                self._session = session
                self._input_name = session.get_inputs()[0].name
                self._runtime = "onnxruntime"
                self._providers = active_providers
                if any("CUDA" in p for p in active_providers):
                    self._device = "GPU (CUDA)"
                elif any("Dml" in p for p in active_providers):
                    self._device = "GPU (DirectML)"
                else:
                    self._device = "CPU"
                self._model_name = onnx_path.name
                self._model_path = onnx_path
                self._loaded = True
                self._status = "ready"
                self._error = None
                self._load_ms = round((time.perf_counter() - t0) * 1000, 1)
                return
            except Exception as exc:
                self._status = "error"
                self._error = f"Failed to load ONNX model {onnx_path.name}: {exc}"
                return

        self._status = "missing_weights"
        self._error = (
            f"No YOLO model weights found in {MODELS_DIR}. "
            "Place a pretrained .onnx (e.g. yolov8n.onnx) or .pt weights file in backend/models/."
        )

    def get_status(self) -> dict:
        self.ensure_loaded()
        return {
            "status": self._status,
            "loaded": self._loaded,
            "model": self._model_name,
            "runtime": self._runtime,
            "device": self._device,
            "providers": self._providers,
            "class_count": len(self._class_names),
            "classes": list(self._class_names.values()),
            "load_ms": self._load_ms,
            "error": self._error,
            "tracker": "ByteTrack",
            "custom_model_note": (
                "Supports COCO 80 pretrained classes. For custom classes, export your custom "
                "Ultralytics YOLO (.pt -> .onnx) or integrate an open-vocabulary model like YOLO-World "
                "into backend/models/."
            ),
        }

    def detect_frame(
        self,
        bgr_image: np.ndarray,
        conf_thresh: float = 0.35,
        iou_thresh: float = 0.45,
        imgsz: int = 480,
        min_raw_conf: float = 0.15,
    ) -> Tuple[List[Tuple[np.ndarray, float, int, str]], float]:
        """
        Run real YOLO inference + NMS on a BGR image.
        Returns (list of (xyxy_box, score, class_id, class_name), inference_ms).
        """
        self.ensure_loaded()
        if not self._loaded:
            raise RuntimeError(self._error or "YOLO model is not loaded")

        t0 = time.perf_counter()
        orig_h, orig_w = bgr_image.shape[:2]

        if self._runtime == "ultralytics" and self._pt_model is not None:
            results = self._pt_model.predict(
                bgr_image,
                conf=min(conf_thresh, min_raw_conf),
                iou=iou_thresh,
                imgsz=imgsz,
                verbose=False,
            )
            detections: List[Tuple[np.ndarray, float, int, str]] = []
            if results:
                boxes = results[0].boxes
                if boxes is not None and len(boxes) > 0:
                    xyxy = boxes.xyxy.cpu().numpy()
                    confs = boxes.conf.cpu().numpy()
                    clss = boxes.cls.cpu().numpy().astype(int)
                    for box, score, cid in zip(xyxy, confs, clss):
                        detections.append(
                            (box.astype(np.float32), float(score), int(cid), self._class_names.get(int(cid), str(cid)))
                        )
            return detections, (time.perf_counter() - t0) * 1000.0

        assert self._session is not None
        padded, scale, (pad_x, pad_y) = _letterbox(bgr_image, new_shape=imgsz)
        rgb = cv2.cvtColor(padded, cv2.COLOR_BGR2RGB)
        blob = rgb.astype(np.float32) / 255.0
        blob = np.transpose(blob, (2, 0, 1))[np.newaxis, ...]  # (1, 3, H, W)

        outputs = self._session.run(None, {self._input_name: blob})
        preds = outputs[0]
        if preds.ndim == 3:
            preds = preds[0]
        # YOLOv8 ONNX output is (4 + num_classes, num_anchors) -> transpose to (num_anchors, 4 + num_classes)
        if preds.shape[0] < preds.shape[1]:
            preds = preds.T

        if preds.shape[0] == 0:
            return [], (time.perf_counter() - t0) * 1000.0

        boxes_cxcywh = preds[:, :4]
        class_scores = preds[:, 4:]
        class_ids = np.argmax(class_scores, axis=1)
        scores = class_scores[np.arange(len(class_ids)), class_ids]

        gate = min(conf_thresh, min_raw_conf)
        keep_mask = scores >= gate
        if not np.any(keep_mask):
            return [], (time.perf_counter() - t0) * 1000.0

        boxes_cxcywh = boxes_cxcywh[keep_mask]
        scores = scores[keep_mask]
        class_ids = class_ids[keep_mask]

        # Convert cx, cy, w, h -> top-left x, y, w, h for cv2.dnn.NMSBoxes
        cx = boxes_cxcywh[:, 0]
        cy = boxes_cxcywh[:, 1]
        bw = boxes_cxcywh[:, 2]
        bh = boxes_cxcywh[:, 3]
        x1 = (cx - bw * 0.5 - pad_x) / scale
        y1 = (cy - bh * 0.5 - pad_y) / scale
        w_orig = bw / scale
        h_orig = bh / scale

        nms_boxes = np.stack([x1, y1, w_orig, h_orig], axis=1).tolist()
        indices = cv2.dnn.NMSBoxes(nms_boxes, scores.tolist(), gate, iou_thresh)

        detections = []
        if len(indices) > 0:
            flat_idx = np.array(indices).flatten().tolist()
            for idx in flat_idx:
                bx, by, bwidth, bheight = nms_boxes[idx]
                box_xyxy = np.array(
                    [
                        max(0.0, bx),
                        max(0.0, by),
                        min(float(orig_w), bx + bwidth),
                        min(float(orig_h), by + bheight),
                    ],
                    dtype=np.float32,
                )
                cid = int(class_ids[idx])
                cname = self._class_names.get(cid, f"class_{cid}")
                detections.append((box_xyxy, float(scores[idx]), cid, cname))

        return detections, (time.perf_counter() - t0) * 1000.0


detector = YOLODetector()
