from __future__ import annotations

import math
from typing import Any

import cv2
import numpy as np

from replay4d.media.proxy import read_frame_at_time
from replay4d.models import CameraConfig, SceneBounds, SceneReconstructionBundle, WorldObject
from replay4d.storage import ProjectStore


def _quadrant(x: float, z: float) -> str:
    if abs(x) < 2.5 and abs(z) < 2.5:
        return "center"
    ns = "south" if z >= 0 else "north"
    ew = "east" if x >= 0 else "west"
    if abs(z) > abs(x) * 2.0:
        return ns
    if abs(x) > abs(z) * 2.0:
        return ew
    return f"{ns}_{ew}"


def _classify_turn(obj: WorldObject) -> str:
    if len(obj.samples) < 2:
        return "stationary"
    moving = [s for s in obj.samples if s.speed_mps >= 0.45]
    if len(moving) < 2:
        return "stationary"
    dx = obj.samples[-1].position.x - obj.samples[0].position.x
    dz = obj.samples[-1].position.z - obj.samples[0].position.z
    if math.hypot(dx, dz) < 1.5:
        return "stationary"
    start_yaw = moving[0].yaw_rad
    end_yaw = moving[-1].yaw_rad
    delta = (end_yaw - start_yaw + math.pi) % (2.0 * math.pi) - math.pi
    deg = math.degrees(delta)
    if abs(deg) < 28.0:
        return "straight"
    if abs(deg) >= 135.0:
        return "u_turn"
    return "left_turn" if deg > 0 else "right_turn"


def _stop_intervals(obj: WorldObject, stop_speed_mps: float = 0.40, min_duration_s: float = 1.5) -> list[dict[str, float]]:
    stops: list[dict[str, float]] = []
    start_t: float | None = None
    last_t: float | None = None
    for s in obj.samples:
        if s.speed_mps < stop_speed_mps:
            if start_t is None:
                start_t = s.scene_time_s
            last_t = s.scene_time_s
        else:
            if start_t is not None and last_t is not None and (last_t - start_t) >= min_duration_s:
                stops.append({"start_s": round(start_t, 2), "end_s": round(last_t, 2)})
            start_t = None
            last_t = None
    if start_t is not None and last_t is not None and (last_t - start_t) >= min_duration_s:
        stops.append({"start_s": round(start_t, 2), "end_s": round(last_t, 2)})
    return stops


def _compute_close_proximity_pairs(
    world_objects: list[WorldObject],
    threshold_m: float = 6.0,
    max_pairs: int = 8,
) -> list[dict[str, Any]]:
    pairs: list[dict[str, Any]] = []
    n = len(world_objects)
    for i in range(n):
        a = world_objects[i]
        for j in range(i + 1, n):
            b = world_objects[j]
            overlap_start = max(a.first_seen_s, b.first_seen_s)
            overlap_end = min(a.last_seen_s, b.last_seen_s)
            if overlap_end <= overlap_start:
                continue

            min_d = float("inf")
            min_t = overlap_start
            min_unc = 0.0
            for sa in a.samples:
                if sa.scene_time_s < overlap_start or sa.scene_time_s > overlap_end:
                    continue
                # Find nearest temporal sample in b within 0.35s
                sb = min(b.samples, key=lambda s: abs(s.scene_time_s - sa.scene_time_s))
                if abs(sb.scene_time_s - sa.scene_time_s) > 0.35:
                    continue
                d = math.hypot(sa.position.x - sb.position.x, sa.position.z - sb.position.z)
                if d < min_d:
                    min_d = d
                    min_t = 0.5 * (sa.scene_time_s + sb.scene_time_s)
                    min_unc = math.hypot(sa.position_uncertainty_m, sb.position_uncertainty_m)

            if min_d <= threshold_m:
                pairs.append(
                    {
                        "object_a_id": a.object_id,
                        "object_a_class": a.class_name,
                        "object_b_id": b.object_id,
                        "object_b_class": b.class_name,
                        "min_distance_m": round(min_d, 2),
                        "combined_uncertainty_m": round(min_unc, 2),
                        "timestamp_s": round(min_t, 2),
                    }
                )

    pairs.sort(key=lambda p: p["min_distance_m"])
    return pairs[:max_pairs]


def build_trajectory_digest(bundle: SceneReconstructionBundle) -> dict[str, Any]:
    """Build a compact token-efficient deterministic trajectory summary for Gemini."""
    objects_digest: list[dict[str, Any]] = []
    for obj in bundle.world_objects[:40]:
        p0 = obj.samples[0].position
        p1 = obj.samples[-1].position
        mean_spd = float(np.mean([s.speed_mps for s in obj.samples]))
        cams = sorted({cid for s in obj.samples for cid in s.active_camera_ids})
        disp = math.hypot(p1.x - p0.x, p1.z - p0.z)
        objects_digest.append(
            {
                "object_id": obj.object_id,
                "display_label": obj.display_label,
                "class_name": obj.class_name,
                "first_seen_s": round(obj.first_seen_s, 2),
                "last_seen_s": round(obj.last_seen_s, 2),
                "cameras": cams,
                "entry_quadrant": _quadrant(p0.x, p0.z),
                "exit_quadrant": _quadrant(p1.x, p1.z),
                "displacement_m": round(disp, 2),
                "turn_class": _classify_turn(obj),
                "mean_speed_mps": round(mean_spd, 2),
                "max_speed_mps": round(obj.max_speed_mps or 0.0, 2),
                "mean_uncertainty_m": round(obj.mean_uncertainty_m, 2),
                "dominant_color_hex": obj.dominant_color_hex,
                "stop_intervals": _stop_intervals(obj),
            }
        )

    return {
        "project_id": bundle.project.project_id,
        "environment_type": bundle.project.environment_type,
        "duration_s": round(bundle.timeline.duration_s, 2),
        "scene_bounds": bundle.project.scene_bounds.model_dump(),
        "is_synthetic": bundle.project.is_synthetic,
        "cameras": [
            {
                "camera_id": c.camera_id,
                "label": c.label,
                "role": c.role,
                "calibration_rmse_m": c.calibration.reprojection_rmse_m,
                "sync_offset_s": c.sync.sync_offset_s,
            }
            for c in bundle.cameras
        ],
        "objects": objects_digest,
        "close_proximity_pairs": _compute_close_proximity_pairs(bundle.world_objects),
    }


def _encode_jpeg(frame_bgr: np.ndarray, quality: int = 82) -> bytes | None:
    ok, buf = cv2.imencode(".jpg", frame_bgr, [int(cv2.IMWRITE_JPEG_QUALITY), quality])
    if not ok:
        return None
    return bytes(buf)


def extract_keyframes_jpeg(
    store: ProjectStore,
    project_id: str,
    bundle: SceneReconstructionBundle,
    timestamps_s: list[float] | None = None,
    max_frames: int = 6,
    max_edge_px: int = 1024,
) -> list[tuple[str, float, bytes]]:
    """Extract downsampled JPEG keyframes from camera CFR proxies for multimodal Gemini calls."""
    if not bundle.cameras:
        return []
    duration_s = max(0.2, bundle.timeline.duration_s)
    if timestamps_s is None:
        count = max(1, min(max_frames, 6))
        if count == 1:
            targets = [0.0]
        else:
            targets = [round((duration_s * 0.95) * i / (count - 1), 2) for i in range(count)]
    else:
        targets = [max(0.0, min(duration_s, t)) for t in timestamps_s[:max_frames]]

    results: list[tuple[str, float, bytes]] = []
    primary_cam = bundle.cameras[0]
    asset = store.media_asset_path(project_id, primary_cam.camera_id, "cfr_proxy")
    if asset is None:
        # Fall back to reference frame if proxy isn't on disk
        ref = store.media_asset_path(project_id, primary_cam.camera_id, "reference_frame")
        if ref is None:
            return []
        img = cv2.imread(str(ref[0]))
        if img is None:
            return []
        enc = _encode_jpeg(img)
        return [(primary_cam.camera_id, 0.0, enc)] if enc else []

    proxy_path = asset[0]
    for scene_t in targets:
        cam_t = max(0.0, scene_t - primary_cam.sync.sync_offset_s)
        frame = read_frame_at_time(proxy_path, cam_t, max_edge_px=max_edge_px)
        if frame is None:
            continue
        enc = _encode_jpeg(frame)
        if enc:
            results.append((primary_cam.camera_id, round(scene_t, 2), enc))
    return results


def render_grid_overlay_jpeg(
    store: ProjectStore,
    project_id: str,
    camera: CameraConfig,
    scene_bounds: SceneBounds,
    max_edge_px: int = 1024,
) -> bytes | None:
    """Render a projected metric ground-plane grid overlay onto the camera reference frame."""
    ref = store.media_asset_path(project_id, camera.camera_id, "reference_frame")
    if ref is None or camera.calibration.homography_world_to_img is None:
        return None
    img = cv2.imread(str(ref[0]))
    if img is None:
        return None

    H_inv = np.array(camera.calibration.homography_world_to_img, dtype=np.float64)
    h, w = img.shape[:2]

    def proj_world_pt(x: float, z: float) -> tuple[int, int] | None:
        hom = H_inv @ np.array([x, z, 1.0], dtype=np.float64)
        if abs(hom[2]) < 1e-6:
            return None
        u = hom[0] / hom[2]
        v = hom[1] / hom[2]
        if -w <= u <= 2 * w and -h <= v <= 2 * h:
            return (int(round(u)), int(round(v)))
        return None

    step = 4.0
    xs = np.arange(math.ceil(scene_bounds.min_x_m / step) * step, scene_bounds.max_x_m + 0.1, step)
    zs = np.arange(math.ceil(scene_bounds.min_z_m / step) * step, scene_bounds.max_z_m + 0.1, step)
    for x in xs:
        p1 = proj_world_pt(float(x), scene_bounds.min_z_m)
        p2 = proj_world_pt(float(x), scene_bounds.max_z_m)
        if p1 and p2:
            cv2.line(img, p1, p2, (44, 155, 229), 1, cv2.LINE_AA)
    for z in zs:
        p1 = proj_world_pt(scene_bounds.min_x_m, float(z))
        p2 = proj_world_pt(scene_bounds.max_x_m, float(z))
        if p1 and p2:
            cv2.line(img, p1, p2, (44, 155, 229), 1, cv2.LINE_AA)

    longest = max(h, w)
    if longest > max_edge_px:
        scale = max_edge_px / float(longest)
        img = cv2.resize(img, (max(1, int(round(w * scale))), max(1, int(round(h * scale)))), interpolation=cv2.INTER_AREA)

    return _encode_jpeg(img, quality=82)
