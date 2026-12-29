from __future__ import annotations

from collections import defaultdict
from dataclasses import dataclass, field

import numpy as np
from scipy.optimize import linear_sum_assignment

from replay4d.cv.detector import DYNAMIC_CLASSES, RawDetection
from replay4d.models import BoundingBox2D, SemanticObjectClass


@dataclass
class TrackObservationRaw:
    sample_index: int
    camera_time_s: float
    scene_time_s: float
    bbox: BoundingBox2D
    confidence: float
    class_name: SemanticObjectClass
    dominant_color_hex: str | None = None


@dataclass
class FinishedTrack:
    track_number: int
    class_name: SemanticObjectClass
    observations: list[TrackObservationRaw]
    mean_confidence: float
    dominant_color_hex: str | None


def _xyxy_to_cxcywh(x1: float, y1: float, x2: float, y2: float) -> np.ndarray:
    w = max(1.0, x2 - x1)
    h = max(1.0, y2 - y1)
    return np.array([x1 + w * 0.5, y1 + h * 0.5, w, h], dtype=np.float64)


def _cxcywh_to_xyxy(state: np.ndarray) -> tuple[float, float, float, float]:
    cx, cy, w, h = (float(state[0]), float(state[1]), max(1.0, float(state[2])), max(1.0, float(state[3])))
    return (cx - w * 0.5, cy - h * 0.5, cx + w * 0.5, cy + h * 0.5)


def compute_iou_matrix(boxes_a: np.ndarray, boxes_b: np.ndarray) -> np.ndarray:
    if boxes_a.size == 0 or boxes_b.size == 0:
        return np.zeros((boxes_a.shape[0], boxes_b.shape[0]), dtype=np.float64)
    ax1 = boxes_a[:, 0:1]
    ay1 = boxes_a[:, 1:2]
    ax2 = boxes_a[:, 2:3]
    ay2 = boxes_a[:, 3:4]

    bx1 = boxes_b[None, :, 0]
    by1 = boxes_b[None, :, 1]
    bx2 = boxes_b[None, :, 2]
    by2 = boxes_b[None, :, 3]

    xx1 = np.maximum(ax1, bx1)
    yy1 = np.maximum(ay1, by1)
    xx2 = np.minimum(ax2, bx2)
    yy2 = np.minimum(ay2, by2)
    inter = np.maximum(0.0, xx2 - xx1) * np.maximum(0.0, yy2 - yy1)
    area_a = np.maximum(0.0, ax2 - ax1) * np.maximum(0.0, ay2 - ay1)
    area_b = np.maximum(0.0, bx2 - bx1) * np.maximum(0.0, by2 - by1)
    union = area_a + area_b - inter
    return np.where(union > 0.0, inter / union, 0.0)


def extract_dominant_color_hex(
    frame_bgr: np.ndarray | None,
    det: RawDetection,
    src_width_px: int,
    src_height_px: int,
) -> str | None:
    if frame_bgr is None or frame_bgr.size == 0:
        return None
    fh, fw = frame_bgr.shape[:2]
    sx = fw / max(1.0, float(src_width_px))
    sy = fh / max(1.0, float(src_height_px))

    bw = det.x2_px - det.x1_px
    bh = det.y2_px - det.y1_px
    cx1 = int(round((det.x1_px + bw * 0.30) * sx))
    cx2 = int(round((det.x1_px + bw * 0.70) * sx))
    cy1 = int(round((det.y1_px + bh * 0.30) * sy))
    cy2 = int(round((det.y1_px + bh * 0.70) * sy))

    cx1 = max(0, min(fw - 1, cx1))
    cy1 = max(0, min(fh - 1, cy1))
    cx2 = max(cx1 + 1, min(fw, cx2))
    cy2 = max(cy1 + 1, min(fh, cy2))

    crop = frame_bgr[cy1:cy2, cx1:cx2]
    if crop.size == 0:
        return None
    med_bgr = np.median(crop.reshape(-1, 3), axis=0)
    b, g, r = (int(np.clip(round(v), 0, 255)) for v in med_bgr)
    return f"#{r:02X}{g:02X}{b:02X}"


def _class_family(cls: SemanticObjectClass) -> str:
    if cls == "person":
        return "person"
    if cls in {"bicycle", "motorcycle"}:
        return "two_wheeler"
    return "vehicle"


def _aggregate_color(colors: list[str]) -> str | None:
    if not colors:
        return None
    rgb = np.array(
        [[int(c[1:3], 16), int(c[3:5], 16), int(c[5:7], 16)] for c in colors],
        dtype=np.float64,
    )
    med = np.median(rgb, axis=0)
    r, g, b = (int(np.clip(round(v), 0, 255)) for v in med)
    return f"#{r:02X}{g:02X}{b:02X}"


@dataclass
class _KalmanTrack:
    track_number: int
    mean: np.ndarray  # [cx, cy, w, h, vx, vy, vw, vh]
    cov: np.ndarray
    last_time_s: float
    hits: int = 1
    lost_frames: int = 0
    is_confirmed: bool = False
    class_scores: dict[SemanticObjectClass, float] = field(default_factory=lambda: defaultdict(float))
    observations: list[TrackObservationRaw] = field(default_factory=list)
    color_samples: list[str] = field(default_factory=list)

    @property
    def dominant_class(self) -> SemanticObjectClass:
        return max(self.class_scores.items(), key=lambda kv: kv[1])[0]

    @property
    def predicted_xyxy(self) -> np.ndarray:
        return np.array(_cxcywh_to_xyxy(self.mean[:4]), dtype=np.float64)

    def predict(self, current_time_s: float) -> None:
        dt = max(1e-3, min(1.0, current_time_s - self.last_time_s))
        F = np.eye(8, dtype=np.float64)
        for i in range(4):
            F[i, i + 4] = dt
        q_pos = max(4.0, (0.04 * max(self.mean[2], self.mean[3])) ** 2)
        q_vel = max(16.0, (0.12 * max(self.mean[2], self.mean[3])) ** 2)
        Q = np.diag([q_pos, q_pos, q_pos * 0.5, q_pos * 0.5, q_vel, q_vel, q_vel * 0.25, q_vel * 0.25])
        self.mean = F @ self.mean
        self.mean[2] = max(4.0, self.mean[2])
        self.mean[3] = max(4.0, self.mean[3])
        self.cov = F @ self.cov @ F.T + Q
        self.last_time_s = current_time_s

    def update(self, obs: TrackObservationRaw, det: RawDetection) -> None:
        meas = _xyxy_to_cxcywh(det.x1_px, det.y1_px, det.x2_px, det.y2_px)
        H = np.zeros((4, 8), dtype=np.float64)
        H[:4, :4] = np.eye(4, dtype=np.float64)
        r_var = max(9.0, (0.05 * max(meas[2], meas[3])) ** 2)
        R = np.diag([r_var, r_var, r_var, r_var])
        y = meas - H @ self.mean
        S = H @ self.cov @ H.T + R
        K = self.cov @ H.T @ np.linalg.inv(S)
        self.mean = self.mean + K @ y
        self.cov = (np.eye(8) - K @ H) @ self.cov
        self.mean[2] = max(4.0, self.mean[2])
        self.mean[3] = max(4.0, self.mean[3])

        self.hits += 1
        self.lost_frames = 0
        self.class_scores[det.class_name] += det.confidence
        self.observations.append(obs)
        if obs.dominant_color_hex is not None and det.confidence >= 0.35:
            self.color_samples.append(obs.dominant_color_hex)


class ByteTrackTracker:
    """Lightweight MIT-clean ByteTrack implementation using NumPy + SciPy Hungarian matching."""

    def __init__(
        self,
        sample_fps: float = 8.0,
        high_conf_threshold: float = 0.40,
        low_conf_threshold: float = 0.15,
        iou_threshold_high: float = 0.20,
        iou_threshold_low: float = 0.35,
        min_hits: int = 2,
        track_buffer_s: float = 1.2,
    ) -> None:
        self.high_conf_threshold = high_conf_threshold
        self.low_conf_threshold = low_conf_threshold
        self.iou_threshold_high = iou_threshold_high
        self.iou_threshold_low = iou_threshold_low
        self.min_hits = max(1, min_hits)
        self.max_lost_frames = max(3, int(round(track_buffer_s * max(1.0, sample_fps))))

        self._next_track_num = 1
        self._active: list[_KalmanTrack] = []
        self._lost: list[_KalmanTrack] = []
        self._finished: list[FinishedTrack] = []

    def _spawn_track(self, obs: TrackObservationRaw, det: RawDetection) -> _KalmanTrack:
        cxcywh = _xyxy_to_cxcywh(det.x1_px, det.y1_px, det.x2_px, det.y2_px)
        mean = np.zeros(8, dtype=np.float64)
        mean[:4] = cxcywh
        cov = np.diag([25.0, 25.0, 25.0, 25.0, 2500.0, 2500.0, 400.0, 400.0])
        trk = _KalmanTrack(
            track_number=self._next_track_num,
            mean=mean,
            cov=cov,
            last_time_s=obs.camera_time_s,
            hits=1,
            is_confirmed=(self.min_hits <= 1),
        )
        self._next_track_num += 1
        trk.class_scores[det.class_name] += det.confidence
        trk.observations.append(obs)
        if obs.dominant_color_hex is not None and det.confidence >= 0.35:
            trk.color_samples.append(obs.dominant_color_hex)
        return trk

    def _match(
        self,
        tracks: list[_KalmanTrack],
        dets: list[tuple[RawDetection, TrackObservationRaw]],
        iou_threshold: float,
    ) -> tuple[list[tuple[int, int]], list[int], list[int]]:
        if not tracks or not dets:
            return [], list(range(len(tracks))), list(range(len(dets)))

        trk_boxes = np.stack([t.predicted_xyxy for t in tracks], axis=0)
        det_boxes = np.stack(
            [np.array([d.x1_px, d.y1_px, d.x2_px, d.y2_px], dtype=np.float64) for d, _ in dets],
            axis=0,
        )
        iou = compute_iou_matrix(trk_boxes, det_boxes)

        # Penalize cross-family matches strongly (person vs vehicle)
        cost = 1.0 - iou
        for ti, trk in enumerate(tracks):
            t_fam = _class_family(trk.dominant_class)
            for di, (det, _) in enumerate(dets):
                if _class_family(det.class_name) != t_fam:
                    cost[ti, di] = 1e3

        row_ind, col_ind = linear_sum_assignment(cost)
        matched: list[tuple[int, int]] = []
        unmatched_t = set(range(len(tracks)))
        unmatched_d = set(range(len(dets)))

        for r, c in zip(row_ind, col_ind):
            if iou[r, c] >= iou_threshold and cost[r, c] < 10.0:
                matched.append((int(r), int(c)))
                unmatched_t.discard(int(r))
                unmatched_d.discard(int(c))

        return matched, sorted(unmatched_t), sorted(unmatched_d)

    def _finalize(self, trk: _KalmanTrack) -> None:
        if trk.is_confirmed and len(trk.observations) >= self.min_hits:
            mean_conf = float(np.mean([o.confidence for o in trk.observations]))
            self._finished.append(
                FinishedTrack(
                    track_number=trk.track_number,
                    class_name=trk.dominant_class,
                    observations=trk.observations,
                    mean_confidence=round(mean_conf, 4),
                    dominant_color_hex=_aggregate_color(trk.color_samples),
                )
            )

    def update(
        self,
        sample_index: int,
        camera_time_s: float,
        scene_time_s: float,
        detections: list[RawDetection],
        frame_bgr: np.ndarray | None = None,
        src_width_px: int = 1280,
        src_height_px: int = 720,
    ) -> None:
        for trk in self._active:
            trk.predict(camera_time_s)
        for trk in self._lost:
            trk.predict(camera_time_s)

        high_dets: list[tuple[RawDetection, TrackObservationRaw]] = []
        low_dets: list[tuple[RawDetection, TrackObservationRaw]] = []

        for det in detections:
            if det.class_name not in DYNAMIC_CLASSES:
                continue
            if det.confidence < self.low_conf_threshold:
                continue
            color_hex = (
                extract_dominant_color_hex(frame_bgr, det, src_width_px, src_height_px)
                if frame_bgr is not None and det.confidence >= 0.35
                else None
            )
            obs = TrackObservationRaw(
                sample_index=sample_index,
                camera_time_s=camera_time_s,
                scene_time_s=scene_time_s,
                bbox=BoundingBox2D(
                    x1_px=det.x1_px,
                    y1_px=det.y1_px,
                    x2_px=det.x2_px,
                    y2_px=det.y2_px,
                ),
                confidence=det.confidence,
                class_name=det.class_name,
                dominant_color_hex=color_hex,
            )
            if det.confidence >= self.high_conf_threshold:
                high_dets.append((det, obs))
            else:
                low_dets.append((det, obs))

        confirmed_active = [t for t in self._active if t.is_confirmed]
        unconfirmed_active = [t for t in self._active if not t.is_confirmed]

        # Stage 1: match confirmed + lost tracks against high-confidence detections
        pool = confirmed_active + self._lost
        matched_1, unmatched_pool_idx, unmatched_high_idx = self._match(
            pool, high_dets, self.iou_threshold_high
        )

        new_active: list[_KalmanTrack] = []
        for ti, di in matched_1:
            trk = pool[ti]
            det, obs = high_dets[di]
            trk.update(obs, det)
            trk.is_confirmed = True
            new_active.append(trk)

        remaining_active = [pool[i] for i in unmatched_pool_idx if i < len(confirmed_active)]
        remaining_lost = [pool[i] for i in unmatched_pool_idx if i >= len(confirmed_active)]

        # Stage 2: match remaining active + lost tracks against low-confidence detections
        stage2_pool = remaining_active + remaining_lost
        matched_2, unmatched_stage2_idx, _ = self._match(
            stage2_pool, low_dets, self.iou_threshold_low
        )
        for ti, di in matched_2:
            trk = stage2_pool[ti]
            det, obs = low_dets[di]
            trk.update(obs, det)
            trk.is_confirmed = True
            new_active.append(trk)

        new_lost: list[_KalmanTrack] = []
        for i in unmatched_stage2_idx:
            trk = stage2_pool[i]
            trk.lost_frames += 1
            if trk.lost_frames <= self.max_lost_frames:
                new_lost.append(trk)
            else:
                self._finalize(trk)

        # Stage 3: match unconfirmed tracks against remaining high-confidence detections
        rem_high = [high_dets[i] for i in unmatched_high_idx]
        matched_3, unmatched_unconf_idx, unmatched_rem_high_idx = self._match(
            unconfirmed_active, rem_high, self.iou_threshold_high
        )
        for ti, di in matched_3:
            trk = unconfirmed_active[ti]
            det, obs = rem_high[di]
            trk.update(obs, det)
            if trk.hits >= self.min_hits:
                trk.is_confirmed = True
            new_active.append(trk)

        for i in unmatched_unconf_idx:
            trk = unconfirmed_active[i]
            self._finalize(trk)

        # Spawn new tracks for remaining unmatched high-confidence detections
        for i in unmatched_rem_high_idx:
            det, obs = rem_high[i]
            new_active.append(self._spawn_track(obs, det))

        self._active = new_active
        self._lost = new_lost

    def flush(self) -> list[FinishedTrack]:
        for trk in self._active:
            self._finalize(trk)
        for trk in self._lost:
            self._finalize(trk)
        self._active.clear()
        self._lost.clear()
        result = sorted(self._finished, key=lambda t: t.track_number)
        self._finished = []
        return result
