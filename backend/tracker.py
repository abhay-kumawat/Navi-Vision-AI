"""
ByteTrack-style persistent multi-object tracker for real-time CCTV monitoring.

Implements ByteTrack's two-stage association:
1. High-confidence detections matched against active + lost tracks via IoU + Hungarian assignment.
2. Low-confidence detections matched against remaining unmatched active tracks so briefly
   occluded objects preserve their persistent tracking IDs.
Also maintains recent bounding-box center trails and computes image-relative movement labels.
"""

from __future__ import annotations

from collections import deque
from dataclasses import dataclass, field
import time
from typing import Dict, List, Tuple

import numpy as np
from scipy.optimize import linear_sum_assignment


def compute_iou_matrix(boxes_a: np.ndarray, boxes_b: np.ndarray) -> np.ndarray:
    """Compute pairwise IoU between two (N, 4) and (M, 4) xyxy box arrays."""
    if len(boxes_a) == 0 or len(boxes_b) == 0:
        return np.zeros((len(boxes_a), len(boxes_b)), dtype=np.float32)

    ax1, ay1, ax2, ay2 = boxes_a[:, 0:1], boxes_a[:, 1:2], boxes_a[:, 2:3], boxes_a[:, 3:4]
    bx1, by1, bx2, by2 = boxes_b[:, 0], boxes_b[:, 1], boxes_b[:, 2], boxes_b[:, 3]

    inter_x1 = np.maximum(ax1, bx1)
    inter_y1 = np.maximum(ay1, by1)
    inter_x2 = np.minimum(ax2, bx2)
    inter_y2 = np.minimum(ay2, by2)

    inter_w = np.maximum(0.0, inter_x2 - inter_x1)
    inter_h = np.maximum(0.0, inter_y2 - inter_y1)
    inter_area = inter_w * inter_h

    area_a = np.maximum(0.0, ax2 - ax1) * np.maximum(0.0, ay2 - ay1)
    area_b = np.maximum(0.0, bx2 - bx1) * np.maximum(0.0, by2 - by1)
    union = area_a + area_b - inter_area + 1e-6
    return inter_area / union


def relative_position(bbox_xyxy: np.ndarray, frame_w: int, frame_h: int) -> str:
    """Return human-readable image-relative position from an xyxy box."""
    x1, y1, x2, y2 = bbox_xyxy
    cx = ((x1 + x2) * 0.5) / max(1, frame_w)
    cy = ((y1 + y2) * 0.5) / max(1, frame_h)

    if cx < 0.28:
        horiz = "Left"
    elif cx < 0.42:
        horiz = "Center-Left"
    elif cx <= 0.58:
        horiz = "Center"
    elif cx <= 0.72:
        horiz = "Center-Right"
    else:
        horiz = "Right"

    if cy < 0.26:
        return "Upper area" if horiz == "Center" else f"Upper area ({horiz})"
    if cy > 0.76:
        return "Lower area" if horiz == "Center" else f"Lower area ({horiz})"
    return horiz


def compute_movement(trail: deque[Tuple[float, float]]) -> str:
    """Compute image-relative movement direction from normalized (0..1) center trail."""
    if len(trail) < 4:
        return "Stationary"
    start_x, start_y = trail[0]
    end_x, end_y = trail[-1]
    dx = end_x - start_x
    dy = end_y - start_y

    # Require noticeable normalized displacement (~3.5% of frame) to avoid bbox jitter
    thresh = 0.035
    if abs(dx) < thresh and abs(dy) < thresh:
        return "Stationary"
    if abs(dx) >= abs(dy):
        return "Moving Right" if dx > 0 else "Moving Left"
    return "Moving Down" if dy > 0 else "Moving Up"


@dataclass
class Track:
    track_id: int
    class_id: int
    class_name: str
    bbox: np.ndarray  # [x1, y1, x2, y2] in pixels
    confidence: float
    first_seen: float
    last_seen: float
    frame_id: int
    velocity: np.ndarray = field(default_factory=lambda: np.zeros(4, dtype=np.float32))
    trail: deque = field(default_factory=lambda: deque(maxlen=18))
    lost_frames: int = 0
    hits: int = 1

    def predict(self) -> np.ndarray:
        """Simple damped constant-velocity box prediction for association."""
        predicted = self.bbox + self.velocity * 0.5
        return predicted

    def update(
        self,
        bbox: np.ndarray,
        confidence: float,
        frame_id: int,
        now: float,
        frame_w: int,
        frame_h: int,
    ) -> None:
        new_vel = bbox - self.bbox
        self.velocity = 0.6 * self.velocity + 0.4 * new_vel
        self.bbox = bbox.astype(np.float32)
        self.confidence = float(confidence)
        self.frame_id = frame_id
        self.last_seen = now
        self.lost_frames = 0
        self.hits += 1
        cx = float(((bbox[0] + bbox[2]) * 0.5) / max(1, frame_w))
        cy = float(((bbox[1] + bbox[3]) * 0.5) / max(1, frame_h))
        self.trail.append((round(cx, 4), round(cy, 4)))


class ByteTracker:
    """Two-stage ByteTrack multi-object tracker."""

    def __init__(
        self,
        track_high_thresh: float = 0.40,
        track_low_thresh: float = 0.15,
        new_track_thresh: float = 0.45,
        match_thresh: float = 0.25,
        track_buffer: int = 30,
    ) -> None:
        self.track_high_thresh = track_high_thresh
        self.track_low_thresh = track_low_thresh
        self.new_track_thresh = new_track_thresh
        self.match_thresh = match_thresh
        self.track_buffer = track_buffer

        self._next_id = 1
        self._frame_id = 0
        self._tracked: Dict[int, Track] = {}
        self._lost: Dict[int, Track] = {}

    def reset(self) -> None:
        self._next_id = 1
        self._frame_id = 0
        self._tracked.clear()
        self._lost.clear()

    def _associate(
        self,
        tracks: List[Track],
        det_boxes: np.ndarray,
        det_names: List[str],
        iou_thresh: float,
    ) -> Tuple[List[Tuple[int, int]], List[int], List[int]]:
        if not tracks or len(det_boxes) == 0:
            return [], list(range(len(tracks))), list(range(len(det_boxes)))

        track_boxes = np.stack([t.predict() for t in tracks], axis=0)
        iou = compute_iou_matrix(track_boxes, det_boxes)

        # Enforce same-label matching (safe even when open-vocab class indices shift)
        track_names = np.array([t.class_name for t in tracks], dtype=object)
        det_name_arr = np.array(det_names, dtype=object)
        iou = np.where(track_names[:, None] == det_name_arr[None, :], iou, 0.0)

        cost = 1.0 - iou
        row_ind, col_ind = linear_sum_assignment(cost)

        matches: List[Tuple[int, int]] = []
        matched_t = set()
        matched_d = set()
        for r, c in zip(row_ind, col_ind):
            if iou[r, c] >= iou_thresh:
                matches.append((int(r), int(c)))
                matched_t.add(int(r))
                matched_d.add(int(c))

        unmatched_t = [i for i in range(len(tracks)) if i not in matched_t]
        unmatched_d = [i for i in range(len(det_boxes)) if i not in matched_d]
        return matches, unmatched_t, unmatched_d

    def update(
        self,
        detections: List[Tuple[np.ndarray, float, int, str]],
        frame_w: int,
        frame_h: int,
        conf_thresh: float = 0.35,
    ) -> List[dict]:
        """
        Update tracker with detections: list of (xyxy_box, score, class_id, class_name).
        Returns structured active tracked objects for the current frame.
        """
        self._frame_id += 1
        now = time.time()

        high_thresh = max(self.track_high_thresh, conf_thresh)

        high_dets = [d for d in detections if d[1] >= high_thresh]
        low_dets = [d for d in detections if self.track_low_thresh <= d[1] < high_thresh]

        pool_tracks = list(self._tracked.values()) + list(self._lost.values())

        # Stage 1: High-confidence detections vs tracked + lost pool
        if high_dets:
            h_boxes = np.stack([d[0] for d in high_dets], axis=0)
            h_names = [d[3] for d in high_dets]
        else:
            h_boxes = np.zeros((0, 4), dtype=np.float32)
            h_names = []

        matches1, unmatched_pool_idx, unmatched_high_idx = self._associate(
            pool_tracks, h_boxes, h_names, self.match_thresh
        )

        updated_ids = set()
        for ti, di in matches1:
            t = pool_tracks[ti]
            box, score, _, _ = high_dets[di]
            t.update(box, score, self._frame_id, now, frame_w, frame_h)
            self._tracked[t.track_id] = t
            self._lost.pop(t.track_id, None)
            updated_ids.add(t.track_id)

        # Stage 2 (ByteTrack): Low-confidence detections vs remaining active tracks only
        remaining_active = [
            pool_tracks[i]
            for i in unmatched_pool_idx
            if pool_tracks[i].track_id in self._tracked
        ]
        if low_dets:
            l_boxes = np.stack([d[0] for d in low_dets], axis=0)
            l_names = [d[3] for d in low_dets]
        else:
            l_boxes = np.zeros((0, 4), dtype=np.float32)
            l_names = []

        matches2, unmatched_active_idx, _ = self._associate(
            remaining_active, l_boxes, l_names, max(0.35, self.match_thresh)
        )

        for ti, di in matches2:
            t = remaining_active[ti]
            box, score, _, _ = low_dets[di]
            t.update(box, score, self._frame_id, now, frame_w, frame_h)
            updated_ids.add(t.track_id)

        # Move still-unmatched active tracks to lost
        for i in unmatched_active_idx:
            t = remaining_active[i]
            t.lost_frames += 1
            self._tracked.pop(t.track_id, None)
            self._lost[t.track_id] = t

        # Increment lost counter and expire stale lost tracks
        for tid in list(self._lost.keys()):
            if tid in updated_ids:
                continue
            t = self._lost[tid]
            if t not in remaining_active:
                t.lost_frames += 1
            if t.lost_frames > self.track_buffer:
                self._lost.pop(tid, None)

        # Initialize new tracks from unmatched high-confidence detections
        new_thresh = max(self.new_track_thresh, conf_thresh)
        for di in unmatched_high_idx:
            box, score, cid, cname = high_dets[di]
            if score < new_thresh:
                continue
            tid = self._next_id
            self._next_id += 1
            cx = float(((box[0] + box[2]) * 0.5) / max(1, frame_w))
            cy = float(((box[1] + box[3]) * 0.5) / max(1, frame_h))
            track = Track(
                track_id=tid,
                class_id=cid,
                class_name=cname,
                bbox=box.astype(np.float32),
                confidence=float(score),
                first_seen=now,
                last_seen=now,
                frame_id=self._frame_id,
            )
            track.trail.append((round(cx, 4), round(cy, 4)))
            self._tracked[tid] = track
            updated_ids.add(tid)

        # Build output sorted by track_id for stable UI ordering
        results: List[dict] = []
        for tid in sorted(updated_ids):
            t = self._tracked.get(tid)
            if t is None:
                continue
            x1, y1, x2, y2 = [float(v) for v in t.bbox]
            x1c = max(0.0, min(float(frame_w), x1))
            y1c = max(0.0, min(float(frame_h), y1))
            x2c = max(0.0, min(float(frame_w), x2))
            y2c = max(0.0, min(float(frame_h), y2))
            bw = max(0.0, x2c - x1c)
            bh = max(0.0, y2c - y1c)

            results.append({
                "track_id": t.track_id,
                "display_id": f"{t.class_name.upper()} #{t.track_id:02d}",
                "class_id": t.class_id,
                "class_name": t.class_name,
                "confidence": round(t.confidence, 4),
                "bbox": [round(x1c, 1), round(y1c, 1), round(x2c, 1), round(y2c, 1)],
                "bbox_norm": [
                    round(x1c / max(1, frame_w), 4),
                    round(y1c / max(1, frame_h), 4),
                    round(bw / max(1, frame_w), 4),
                    round(bh / max(1, frame_h), 4),
                ],
                "position": relative_position(np.array([x1c, y1c, x2c, y2c]), frame_w, frame_h),
                "movement": compute_movement(t.trail),
                "trail": [list(pt) for pt in t.trail],
                "first_seen": round(t.first_seen, 3),
                "last_seen": round(t.last_seen, 3),
                "status": "tracking" if t.hits > 1 else "new",
            })
        return results
