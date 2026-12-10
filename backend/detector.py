"""
YOLO object detection engine with:
1. Fast cached COCO 80-class baseline detector (ONNX Runtime / Ultralytics).
2. Lazy-loaded Open-Vocabulary YOLO-World v2 detector with precomputed CLIP
   embeddings for Everyday Object Intelligence (8 category modes + custom query).
3. Cross-class duplicate suppression, CPU/GPU detection, and graceful fallback.
"""

from __future__ import annotations

import ast
from pathlib import Path
import threading
import time
from typing import Any, Dict, List, Optional, Tuple

import cv2
import numpy as np
import onnxruntime as ort

from backend.vocabulary import (
    DEFAULT_MODE,
    DETECTION_LIMITATIONS,
    EVERYDAY_ITEMS,
    VocabularyItem,
    get_modes_metadata,
    normalize_coco_label,
    resolve_mode_items,
)

MODELS_DIR = Path(__file__).resolve().parent / "models"
EMBEDDINGS_PATH = MODELS_DIR / "everyday_clip_embeddings.npz"
CLIP_MODEL_ID = "openai/clip-vit-base-patch32"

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


def _box_iou_xyxy(box_a: np.ndarray, box_b: np.ndarray) -> float:
    x1 = max(float(box_a[0]), float(box_b[0]))
    y1 = max(float(box_a[1]), float(box_b[1]))
    x2 = min(float(box_a[2]), float(box_b[2]))
    y2 = min(float(box_a[3]), float(box_b[3]))
    inter = max(0.0, x2 - x1) * max(0.0, y2 - y1)
    if inter <= 0.0:
        return 0.0
    area_a = max(0.0, float(box_a[2] - box_a[0])) * max(0.0, float(box_a[3] - box_a[1]))
    area_b = max(0.0, float(box_b[2] - box_b[0])) * max(0.0, float(box_b[3] - box_b[1]))
    return inter / (area_a + area_b - inter + 1e-6)


def _suppress_cross_class_duplicates(
    detections: List[Tuple[np.ndarray, float, int, str, str, str]],
    iou_thresh: float = 0.72,
) -> List[Tuple[np.ndarray, float, int, str, str, str]]:
    """Keep the highest-confidence label when near-identical boxes fire across similar text prompts."""
    if len(detections) <= 1:
        return detections
    ordered = sorted(detections, key=lambda d: d[1], reverse=True)
    kept: List[Tuple[np.ndarray, float, int, str, str, str]] = []
    for cand in ordered:
        duplicate = False
        for existing in kept:
            if _box_iou_xyxy(cand[0], existing[0]) >= iou_thresh:
                duplicate = True
                break
        if not duplicate:
            kept.append(cand)
    return kept


class YOLODetector:
    """Thread-safe singleton YOLO + Open-Vocabulary Everyday Object detector."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._world_lock = threading.Lock()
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

        # Open-Vocabulary YOLO-World v2 state (lazy loaded on first everyday request)
        self._world_attempted = False
        self._world_loaded = False
        self._world_status = "standby"
        self._world_error: Optional[str] = None
        self._world_model_name: Optional[str] = None
        self._world_path: Optional[Path] = None
        self._world_model = None
        self._world_load_ms: Optional[float] = None
        self._active_world_sig: Optional[Tuple[str, ...]] = None

        # CLIP text embeddings: precomputed .npz + lazy CLIP model for custom search prompts
        self._precomputed_embeddings: Dict[str, np.ndarray] = {}
        self._clip_lock = threading.Lock()
        self._clip_tokenizer = None
        self._clip_text_model = None
        self._clip_error: Optional[str] = None

    def ensure_loaded(self) -> None:
        if self._loaded or self._status == "missing_weights":
            return
        with self._lock:
            if self._loaded or self._status == "missing_weights":
                return
            self._load_locked()

    def _find_model_files(self) -> Tuple[Optional[Path], Optional[Path], Optional[Path]]:
        MODELS_DIR.mkdir(parents=True, exist_ok=True)
        world_candidates = sorted(MODELS_DIR.glob("*world*.pt"))
        pt_candidates = [p for p in sorted(MODELS_DIR.glob("*.pt")) if p not in world_candidates]
        onnx_candidates = sorted(MODELS_DIR.glob("*.onnx"))
        return (
            pt_candidates[0] if pt_candidates else None,
            onnx_candidates[0] if onnx_candidates else None,
            world_candidates[0] if world_candidates else None,
        )

    def _load_locked(self) -> None:
        self._status = "loading"
        self._error = None
        t0 = time.perf_counter()
        pt_path, onnx_path, world_path = self._find_model_files()
        if world_path is not None:
            self._world_path = world_path
            self._world_model_name = world_path.name

        # 1. Try Ultralytics base COCO model only if a non-world .pt is explicitly supplied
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
                self._error = f"PyTorch/Ultralytics unavailable ({exc}); checking ONNX Runtime."

        # 2. Load ONNX Runtime COCO baseline model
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

    def _load_precomputed_embeddings(self) -> None:
        if self._precomputed_embeddings or not EMBEDDINGS_PATH.exists():
            return
        try:
            data = np.load(str(EMBEDDINGS_PATH), allow_pickle=False)
            prompts = data["prompts"].tolist()
            embs = data["embeddings"].astype(np.float32)
            for prompt, vec in zip(prompts, embs):
                self._precomputed_embeddings[str(prompt).strip().lower()] = vec
        except Exception as exc:
            self._world_error = f"Failed to read everyday CLIP cache: {exc}"

    def _encode_prompts(self, prompts: List[str]) -> Optional[np.ndarray]:
        """Return (1, len(prompts), 512) L2-normalized CLIP text embeddings or None."""
        self._load_precomputed_embeddings()
        missing = [p for p in prompts if p.lower() not in self._precomputed_embeddings]
        if missing:
            with self._clip_lock:
                still_missing = [p for p in missing if p.lower() not in self._precomputed_embeddings]
                if still_missing:
                    try:
                        import torch
                        from transformers import CLIPTextModelWithProjection, CLIPTokenizer

                        if self._clip_tokenizer is None or self._clip_text_model is None:
                            try:
                                self._clip_tokenizer = CLIPTokenizer.from_pretrained(
                                    CLIP_MODEL_ID, local_files_only=True
                                )
                                self._clip_text_model = CLIPTextModelWithProjection.from_pretrained(
                                    CLIP_MODEL_ID, local_files_only=True
                                ).eval()
                            except Exception:
                                self._clip_tokenizer = CLIPTokenizer.from_pretrained(CLIP_MODEL_ID)
                                self._clip_text_model = CLIPTextModelWithProjection.from_pretrained(
                                    CLIP_MODEL_ID
                                ).eval()

                        with torch.no_grad():
                            inputs = self._clip_tokenizer(
                                text=still_missing,
                                return_tensors="pt",
                                padding=True,
                                truncation=True,
                            )
                            emb = self._clip_text_model(**inputs).text_embeds
                            emb = (emb / emb.norm(p=2, dim=-1, keepdim=True)).cpu().numpy().astype(np.float32)

                        if len(self._precomputed_embeddings) > 512:
                            # Keep precomputed baseline, evict dynamic custom entries if huge
                            base_keys = {item.prompt.lower() for item in EVERYDAY_ITEMS}
                            for k in list(self._precomputed_embeddings.keys()):
                                if k not in base_keys:
                                    self._precomputed_embeddings.pop(k, None)

                        for p, vec in zip(still_missing, emb):
                            self._precomputed_embeddings[p.lower()] = vec
                    except Exception as exc:
                        self._clip_error = str(exc)
                        return None

        vectors = [self._precomputed_embeddings[p.lower()] for p in prompts]
        return np.stack(vectors, axis=0)[np.newaxis, ...].astype(np.float32)

    def ensure_open_vocab_loaded(self) -> bool:
        """Lazy-load YOLO-World v2 + precomputed CLIP embeddings when supported."""
        if self._world_loaded:
            return True
        if self._world_attempted and self._world_status in ("unavailable", "missing_weights"):
            return False

        with self._world_lock:
            if self._world_loaded:
                return True
            if self._world_attempted and self._world_status in ("unavailable", "missing_weights"):
                return False

            self._world_attempted = True
            _, _, world_path = self._find_model_files()
            if world_path is None:
                self._world_status = "missing_weights"
                self._world_error = "yolov8s-worldv2.pt not present in backend/models/; using COCO 80 baseline."
                return False

            t0 = time.perf_counter()
            self._world_model_name = world_path.name
            self._world_path = world_path
            self._load_precomputed_embeddings()
            try:
                import torch
                from ultralytics import YOLOWorld

                device = "cuda:0" if torch.cuda.is_available() else "cpu"
                model = YOLOWorld(str(world_path))
                model.to(device)
                self._world_model = model
                self._world_loaded = True
                self._world_status = "ready"
                self._world_error = None
                self._world_load_ms = round((time.perf_counter() - t0) * 1000, 1)
                return True
            except Exception as exc:
                self._world_loaded = False
                self._world_status = "unavailable"
                self._world_error = f"Open-vocabulary runtime unavailable ({exc}); using COCO 80 fallback."
                return False

    def get_status(self) -> dict:
        self.ensure_loaded()
        _, _, world_path = self._find_model_files()
        if world_path is not None and not self._world_attempted:
            self._world_model_name = world_path.name
            self._world_status = "available_lazy"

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
            "open_vocab_model": self._world_model_name,
            "open_vocab_loaded": self._world_loaded,
            "open_vocab_status": self._world_status,
            "open_vocab_load_ms": self._world_load_ms,
            "open_vocab_error": self._world_error,
            "supported_everyday_count": len(EVERYDAY_ITEMS),
            "modes": get_modes_metadata(),
            "limitations": DETECTION_LIMITATIONS,
            "custom_model_note": (
                "Everyday Object Intelligence uses YOLO-World v2 open-vocabulary detection + ByteTrack when PyTorch loads, "
                "with automatic COCO 80 ONNX fallback on CPU-only/lightweight hosts."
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
        Run baseline COCO YOLO inference + NMS on a BGR image.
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
        blob = np.transpose(blob, (2, 0, 1))[np.newaxis, ...]

        outputs = self._session.run(None, {self._input_name: blob})
        preds = outputs[0]
        if preds.ndim == 3:
            preds = preds[0]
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

    def detect_everyday(
        self,
        bgr_image: np.ndarray,
        mode: str = DEFAULT_MODE,
        custom_queries: Optional[List[str]] = None,
        conf_thresh: float = 0.25,
        iou_thresh: float = 0.45,
        imgsz: int = 480,
        min_raw_conf: float = 0.14,
    ) -> Tuple[List[Tuple[np.ndarray, float, int, str, str, str]], float, Dict[str, Any]]:
        """
        Run Everyday Object Intelligence inference configured by category mode or custom queries.
        Returns (detections, inference_ms, metadata) where each detection is:
            (xyxy_box, score, class_id, object_name, category, detection_source)
        """
        resolved_mode, items = resolve_mode_items(mode, custom_queries)
        if resolved_mode == "custom" and not items:
            return [], 0.0, {
                "mode": "custom",
                "detection_source": "open_vocabulary" if self._world_loaded else "coco",
                "active_classes": [],
                "unsupported_requested": [],
                "message": "Enter one or more object names to search.",
            }

        # Path A: Open-Vocabulary YOLO-World v2
        if self.ensure_open_vocab_loaded() and self._world_model is not None:
            prompts = [item.prompt for item in items]
            embs = self._encode_prompts(prompts)
            if embs is not None:
                t0 = time.perf_counter()
                sig = tuple(prompts)
                with self._world_lock:
                    if self._active_world_sig != sig:
                        import torch

                        tensor_emb = torch.from_numpy(embs).to(self._world_model.device)
                        self._world_model.model.txt_feats = tensor_emb
                        self._world_model.model.model[-1].nc = len(items)
                        self._world_model.model.names = {i: item.label for i, item in enumerate(items)}
                        # Force AutoBackend predictor rebind so txt_feats & names update cleanly
                        self._world_model.predictor = None
                        self._active_world_sig = sig

                    results = self._world_model.predict(
                        bgr_image,
                        conf=min(conf_thresh, min_raw_conf),
                        iou=iou_thresh,
                        imgsz=imgsz,
                        verbose=False,
                    )

                rich: List[Tuple[np.ndarray, float, int, str, str, str]] = []
                if results:
                    boxes = results[0].boxes
                    if boxes is not None and len(boxes) > 0:
                        xyxy = boxes.xyxy.cpu().numpy()
                        confs = boxes.conf.cpu().numpy()
                        clss = boxes.cls.cpu().numpy().astype(int)
                        for box, score, cid in zip(xyxy, confs, clss):
                            if 0 <= cid < len(items):
                                item: VocabularyItem = items[cid]
                                rich.append((
                                    box.astype(np.float32),
                                    float(score),
                                    int(cid),
                                    item.label,
                                    item.category,
                                    "open_vocabulary",
                                ))
                rich = _suppress_cross_class_duplicates(rich, iou_thresh=0.72)
                inf_ms = (time.perf_counter() - t0) * 1000.0
                return rich, inf_ms, {
                    "mode": resolved_mode,
                    "detection_source": "open_vocabulary",
                    "model": self._world_model_name,
                    "active_classes": [item.label for item in items],
                    "unsupported_requested": [],
                }

        # Path B: Honest COCO 80 ONNX fallback (filter strictly to requested mode / queries)
        raw_dets, inf_ms = self.detect_frame(
            bgr_image, conf_thresh=conf_thresh, iou_thresh=iou_thresh, imgsz=imgsz, min_raw_conf=min_raw_conf
        )
        allowed_labels = {item.label.lower() for item in items}
        coco_supported = {normalize_coco_label(c)[0] for c in COCO_CLASSES}
        unsupported_in_mode = [item.label for item in items if item.label.lower() not in coco_supported]

        fallback_rich: List[Tuple[np.ndarray, float, int, str, str, str]] = []
        for box, score, cid, raw_name in raw_dets:
            norm_label, cat = normalize_coco_label(raw_name)
            if resolved_mode == "custom":
                # Match either normalized alias or raw COCO class against custom queries
                if not any(
                    q in (norm_label, raw_name.lower()) or norm_label in q or q in norm_label
                    for q in allowed_labels
                ):
                    continue
            elif resolved_mode != "everyday":
                if norm_label not in allowed_labels and raw_name.lower() not in allowed_labels:
                    continue
            fallback_rich.append((box, score, cid, norm_label, cat, "coco"))

        fallback_rich = _suppress_cross_class_duplicates(fallback_rich, iou_thresh=0.72)
        return fallback_rich, inf_ms, {
            "mode": resolved_mode,
            "detection_source": "coco",
            "model": self._model_name,
            "active_classes": [item.label for item in items if item.label.lower() in coco_supported],
            "unsupported_requested": unsupported_in_mode,
        }


detector = YOLODetector()
