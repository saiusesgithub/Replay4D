from __future__ import annotations

import threading
from dataclasses import dataclass
from pathlib import Path
from typing import Protocol

import cv2
import numpy as np

from replay4d.cv.weights import ensure_weights
from replay4d.models import SemanticObjectClass

# COCO-80 index -> Replay4D canonical taxonomy
COCO_TO_REPLAY4D_CLASS: dict[int, tuple[SemanticObjectClass, str]] = {
    0: ("person", "person"),
    1: ("bicycle", "bicycle"),
    2: ("car", "car"),
    3: ("motorcycle", "motorcycle"),
    5: ("bus", "bus"),
    7: ("truck", "truck"),
    9: ("traffic_light", "traffic_light"),
    11: ("stop_sign", "stop_sign"),
}

DYNAMIC_CLASSES: frozenset[SemanticObjectClass] = frozenset(
    {"car", "truck", "bus", "motorcycle", "bicycle", "person"}
)
STATIC_CUE_CLASSES: frozenset[SemanticObjectClass] = frozenset({"traffic_light", "stop_sign"})


@dataclass(frozen=True)
class RawDetection:
    class_name: SemanticObjectClass
    raw_label: str
    confidence: float
    x1_px: float
    y1_px: float
    x2_px: float
    y2_px: float
    detector_backend: str


class DetectorBackend(Protocol):
    name: str

    def detect(
        self,
        frame_bgr: np.ndarray,
        src_width_px: int,
        src_height_px: int,
        conf_threshold: float = 0.15,
    ) -> list[RawDetection]:
        ...


def _letterbox(image: np.ndarray, input_size: tuple[int, int]) -> tuple[np.ndarray, float]:
    """Resize preserving aspect ratio with pad value 114 (YOLOX convention)."""
    in_h, in_w = input_size
    padded = np.full((in_h, in_w, 3), 114, dtype=np.uint8)
    ratio = min(in_h / image.shape[0], in_w / image.shape[1])
    new_w = max(1, int(image.shape[1] * ratio))
    new_h = max(1, int(image.shape[0] * ratio))
    resized = cv2.resize(image, (new_w, new_h), interpolation=cv2.INTER_LINEAR)
    padded[:new_h, :new_w] = resized
    chw = padded.transpose((2, 0, 1))
    return np.ascontiguousarray(chw, dtype=np.float32), ratio


def _build_yolox_grids(
    input_size: tuple[int, int],
    strides: tuple[int, ...] = (8, 16, 32),
) -> tuple[np.ndarray, np.ndarray]:
    grids: list[np.ndarray] = []
    expanded_strides: list[np.ndarray] = []
    in_h, in_w = input_size
    for stride in strides:
        hsize = in_h // stride
        wsize = in_w // stride
        xv, yv = np.meshgrid(np.arange(wsize), np.arange(hsize))
        grid = np.stack((xv, yv), axis=2).reshape(1, -1, 2)
        grids.append(grid)
        shape = grid.shape[:2]
        expanded_strides.append(np.full((*shape, 1), stride, dtype=np.float32))
    return (
        np.concatenate(grids, axis=1).astype(np.float32),
        np.concatenate(expanded_strides, axis=1).astype(np.float32),
    )


def _nms_family_id(cls_id: int) -> int:
    # Group overlapping four-wheel vehicle classes and two-wheel classes so a single
    # truck/van/SUV never emits duplicate car + truck boxes into ByteTrack.
    if cls_id in (2, 5, 7):  # car, bus, truck
        return 100
    if cls_id in (1, 3):  # bicycle, motorcycle
        return 101
    return cls_id


def _nms_class_aware(
    boxes: np.ndarray,
    scores: np.ndarray,
    class_ids: np.ndarray,
    iou_threshold: float = 0.45,
) -> list[int]:
    keep: list[int] = []
    family_ids = np.array([_nms_family_id(int(cid)) for cid in class_ids], dtype=np.int32)
    for fam_id in np.unique(family_ids):
        cls_mask = np.where(family_ids == fam_id)[0]
        cls_boxes = boxes[cls_mask]
        cls_scores = scores[cls_mask]
        order = cls_scores.argsort()[::-1]

        x1 = cls_boxes[:, 0]
        y1 = cls_boxes[:, 1]
        x2 = cls_boxes[:, 2]
        y2 = cls_boxes[:, 3]
        areas = np.maximum(0.0, x2 - x1) * np.maximum(0.0, y2 - y1)

        while order.size > 0:
            i = int(order[0])
            keep.append(int(cls_mask[i]))
            if order.size == 1:
                break
            xx1 = np.maximum(x1[i], x1[order[1:]])
            yy1 = np.maximum(y1[i], y1[order[1:]])
            xx2 = np.minimum(x2[i], x2[order[1:]])
            yy2 = np.minimum(y2[i], y2[order[1:]])
            inter = np.maximum(0.0, xx2 - xx1) * np.maximum(0.0, yy2 - yy1)
            union = areas[i] + areas[order[1:]] - inter
            iou = np.where(union > 0.0, inter / union, 0.0)
            inds = np.where(iou <= iou_threshold)[0]
            order = order[inds + 1]

    keep.sort(key=lambda idx: float(scores[idx]), reverse=True)
    return keep


class YoloxOnnxDetector:
    """CPU-viable ONNX Runtime detector using Apache-2.0 Megvii YOLOX-s weights."""

    name = "yolox_onnx"

    def __init__(
        self,
        weights_path: Path | None = None,
        nms_iou_threshold: float = 0.45,
        min_box_side_px: float = 8.0,
    ) -> None:
        import onnxruntime as ort

        resolved = weights_path if weights_path is not None else ensure_weights("yolox_onnx")
        self.weights_path = resolved
        self.nms_iou_threshold = nms_iou_threshold
        self.min_box_side_px = min_box_side_px

        opts = ort.SessionOptions()
        opts.graph_optimization_level = ort.GraphOptimizationLevel.ORT_ENABLE_ALL
        self.session = ort.InferenceSession(
            str(resolved),
            sess_options=opts,
            providers=["CPUExecutionProvider"],
        )
        inp = self.session.get_inputs()[0]
        self.input_name = inp.name
        shape = inp.shape
        in_h = int(shape[2]) if isinstance(shape[2], int) and shape[2] > 0 else 640
        in_w = int(shape[3]) if isinstance(shape[3], int) and shape[3] > 0 else 640
        self.input_size = (in_h, in_w)
        self._grids, self._strides = _build_yolox_grids(self.input_size)
        self._expected_anchors = int(self._grids.shape[1])

    def _decode_outputs(self, raw_out: np.ndarray) -> np.ndarray:
        preds = raw_out.copy()
        if preds.ndim == 3:
            preds = preds[0]
        if preds.shape[0] != self._expected_anchors:
            raise RuntimeError(
                f"Unexpected YOLOX output anchor count {preds.shape[0]} "
                f"(expected {self._expected_anchors} for input {self.input_size})."
            )
        # Official Megvii YOLOX ONNX exports grid-encoded (tx, ty, tw, th, obj, cls...)
        # Detect whether outputs are already decoded by checking max w/h magnitude.
        w_median = float(np.median(np.abs(preds[:, 2])))
        looks_encoded = w_median < 8.0
        if looks_encoded:
            preds[:, :2] = (preds[:, :2] + self._grids[0]) * self._strides[0]
            preds[:, 2:4] = np.exp(np.clip(preds[:, 2:4], -10.0, 10.0)) * self._strides[0]
        return preds

    def detect(
        self,
        frame_bgr: np.ndarray,
        src_width_px: int,
        src_height_px: int,
        conf_threshold: float = 0.15,
    ) -> list[RawDetection]:
        if frame_bgr.size == 0:
            return []

        blob, ratio = _letterbox(frame_bgr, self.input_size)
        raw_out = self.session.run(None, {self.input_name: blob[None, :, :, :]})[0]
        preds = self._decode_outputs(raw_out)

        boxes_cxcywh = preds[:, :4]
        obj_conf = preds[:, 4:5]
        cls_probs = preds[:, 5:]
        scores_matrix = obj_conf * cls_probs

        class_ids = np.argmax(scores_matrix, axis=1)
        scores = scores_matrix[np.arange(scores_matrix.shape[0]), class_ids]

        valid_classes = np.array(
            [int(cid) in COCO_TO_REPLAY4D_CLASS for cid in class_ids],
            dtype=bool,
        )
        mask = valid_classes & (scores >= conf_threshold)
        if not np.any(mask):
            return []

        boxes_sel = boxes_cxcywh[mask]
        scores_sel = scores[mask]
        classes_sel = class_ids[mask]

        # Convert cx, cy, w, h -> x1, y1, x2, y2 in frame_bgr pixel coords
        cx = boxes_sel[:, 0]
        cy = boxes_sel[:, 1]
        bw = boxes_sel[:, 2]
        bh = boxes_sel[:, 3]
        x1 = (cx - bw * 0.5) / ratio
        y1 = (cy - bh * 0.5) / ratio
        x2 = (cx + bw * 0.5) / ratio
        y2 = (cy + bh * 0.5) / ratio

        # Rescale from proxy frame coords -> original source reference frame coords
        frame_h, frame_w = frame_bgr.shape[:2]
        sx = float(src_width_px) / max(1.0, float(frame_w))
        sy = float(src_height_px) / max(1.0, float(frame_h))

        x1 = np.clip(x1 * sx, 0.0, float(src_width_px))
        y1 = np.clip(y1 * sy, 0.0, float(src_height_px))
        x2 = np.clip(x2 * sx, 0.0, float(src_width_px))
        y2 = np.clip(y2 * sy, 0.0, float(src_height_px))

        boxes_xyxy = np.stack((x1, y1, x2, y2), axis=1)
        keep_indices = _nms_class_aware(
            boxes_xyxy,
            scores_sel,
            classes_sel,
            iou_threshold=self.nms_iou_threshold,
        )

        detections: list[RawDetection] = []
        for idx in keep_indices:
            bx1, by1, bx2, by2 = (float(v) for v in boxes_xyxy[idx])
            if (bx2 - bx1) < self.min_box_side_px or (by2 - by1) < self.min_box_side_px:
                continue
            cls_id = int(classes_sel[idx])
            mapped_class, raw_label = COCO_TO_REPLAY4D_CLASS[cls_id]
            conf = float(np.clip(scores_sel[idx], 0.0, 1.0))
            detections.append(
                RawDetection(
                    class_name=mapped_class,
                    raw_label=raw_label,
                    confidence=round(conf, 4),
                    x1_px=round(bx1, 2),
                    y1_px=round(by1, 2),
                    x2_px=round(bx2, 2),
                    y2_px=round(by2, 2),
                    detector_backend=self.name,
                )
            )
        return detections


_DETECTOR_CACHE: dict[str, DetectorBackend] = {}
_DETECTOR_LOCK = threading.Lock()


def get_detector(backend_name: str = "yolox_onnx") -> DetectorBackend:
    """Return a cached DetectorBackend instance for the requested backend name."""
    with _DETECTOR_LOCK:
        cached = _DETECTOR_CACHE.get(backend_name)
        if cached is not None:
            return cached
        if backend_name == "yolox_onnx":
            detector: DetectorBackend = YoloxOnnxDetector()
        else:
            raise ValueError(
                f"Unsupported detector backend '{backend_name}'. Supported: ['yolox_onnx']."
            )
        _DETECTOR_CACHE[backend_name] = detector
        return detector
