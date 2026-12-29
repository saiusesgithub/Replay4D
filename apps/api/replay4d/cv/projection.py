from __future__ import annotations

import math
from typing import Literal

import numpy as np

from replay4d.cv.tracker import FinishedTrack
from replay4d.models import (
    CameraCalibration,
    CameraTrack,
    ObjectDimensions3D,
    SceneBounds,
    SemanticObjectClass,
    TrackObservation2D,
    TrajectorySample,
    Vec2,
    Vec3,
    WorldObject,
)

MIN_UNCERTAINTY_M = 0.15
MAX_YAW_CLAMP = 3.141592

# Nominal approximate class priors (meters): length (Z forward), width (X), height (Y).
CLASS_DIMENSIONS_M: dict[SemanticObjectClass, tuple[float, float, float]] = {
    "car": (4.50, 1.85, 1.50),
    "truck": (7.50, 2.45, 3.00),
    "bus": (11.50, 2.55, 3.20),
    "motorcycle": (2.10, 0.80, 1.20),
    "bicycle": (1.80, 0.65, 1.15),
    "person": (0.55, 0.55, 1.72),
    "traffic_light": (0.45, 0.45, 3.60),
    "stop_sign": (0.75, 0.10, 2.40),
    "unknown_dynamic": (2.00, 1.20, 1.40),
}

CLASS_DISPLAY_NAMES: dict[SemanticObjectClass, str] = {
    "car": "Car",
    "truck": "Truck",
    "bus": "Bus",
    "motorcycle": "Motorcycle",
    "bicycle": "Bicycle",
    "person": "Pedestrian",
    "traffic_light": "Traffic Light",
    "stop_sign": "Stop Sign",
    "unknown_dynamic": "Object",
}


def clamp_yaw(yaw_rad: float) -> float:
    wrapped = (yaw_rad + math.pi) % (2.0 * math.pi) - math.pi
    return max(-MAX_YAW_CLAMP, min(MAX_YAW_CLAMP, wrapped))


def max_speed_for_class(cls: SemanticObjectClass) -> float:
    return 8.0 if cls == "person" else (18.0 if cls == "bicycle" else 40.0)


def min_speed_for_heading(cls: SemanticObjectClass) -> float:
    return 0.25 if cls == "person" else 0.45


def nominal_dimensions(cls: SemanticObjectClass) -> ObjectDimensions3D:
    length_m, width_m, height_m = CLASS_DIMENSIONS_M.get(cls, CLASS_DIMENSIONS_M["unknown_dynamic"])
    return ObjectDimensions3D(
        length_m=length_m,
        width_m=width_m,
        height_m=height_m,
        provenance="inferred",
    )


def project_ground_point_with_uncertainty(
    H: np.ndarray,
    u_px: float,
    v_px: float,
    bbox_w_px: float,
    bbox_h_px: float,
    calibration_rmse_m: float,
    scene_bounds: SceneBounds,
    bounds_margin_m: float = 15.0,
) -> tuple[Vec2 | None, np.ndarray | None, float | None]:
    """Project image bottom-center pixel via H and propagate Jacobian spatial uncertainty."""
    pt = np.array([u_px, v_px, 1.0], dtype=np.float64)
    num = H @ pt
    w = float(num[2])
    if abs(w) <= 1e-4 or w <= 1e-4:
        # Near or behind camera horizon singularity
        return None, None, None

    x = float(num[0] / w)
    z = float(num[1] / w)
    if not (math.isfinite(x) and math.isfinite(z)):
        return None, None, None

    if (
        x < scene_bounds.min_x_m - bounds_margin_m
        or x > scene_bounds.max_x_m + bounds_margin_m
        or z < scene_bounds.min_z_m - bounds_margin_m
        or z > scene_bounds.max_z_m + bounds_margin_m
    ):
        return None, None, None

    # First-order Jacobian J_H(u, v) of (x'/w', z'/w') with respect to (u, v)
    j00 = (H[0, 0] - x * H[2, 0]) / w
    j01 = (H[0, 1] - x * H[2, 1]) / w
    j10 = (H[1, 0] - z * H[2, 0]) / w
    j11 = (H[1, 1] - z * H[2, 1]) / w
    J = np.array([[j00, j01], [j10, j11]], dtype=np.float64)

    sigma_u = max(3.0, 0.04 * max(1.0, bbox_w_px))
    sigma_v = max(3.0, 0.04 * max(1.0, bbox_h_px))
    cov_px = np.diag([sigma_u ** 2, sigma_v ** 2])
    rmse_sq = max(0.0, calibration_rmse_m) ** 2
    cov_world = J @ cov_px @ J.T + rmse_sq * np.eye(2, dtype=np.float64)

    eigvals = np.linalg.eigvalsh(cov_world)
    max_eig = max(0.0, float(np.max(eigvals)))
    uncertainty_m = max(MIN_UNCERTAINTY_M, math.sqrt(max_eig))
    if not math.isfinite(uncertainty_m):
        return None, None, None

    return Vec2(x=round(x, 4), z=round(z, 4)), cov_world, round(uncertainty_m, 4)


def kalman_rts_smooth(
    times: list[float],
    positions: list[tuple[float, float]],
    covariances: list[np.ndarray],
    class_name: SemanticObjectClass,
) -> tuple[list[tuple[float, float]], list[tuple[float, float]]]:
    """Constant-velocity Kalman filter + RTS backward smoother eliminating causal lag."""
    n = len(times)
    if n == 0:
        return [], []
    if n == 1:
        return [(positions[0][0], positions[0][1])], [(0.0, 0.0)]

    accel_sigma = 1.8 if class_name == "person" else (2.5 if class_name in {"bicycle", "motorcycle"} else 2.0)

    H_meas = np.array([[1.0, 0.0, 0.0, 0.0], [0.0, 1.0, 0.0, 0.0]], dtype=np.float64)

    x_pred: list[np.ndarray] = []
    P_pred: list[np.ndarray] = []
    x_filt: list[np.ndarray] = []
    P_filt: list[np.ndarray] = []
    Fs: list[np.ndarray] = []

    x0 = np.array([positions[0][0], positions[0][1], 0.0, 0.0], dtype=np.float64)
    P0 = np.diag([max(0.25, float(covariances[0][0, 0])), max(0.25, float(covariances[0][1, 1])), 16.0, 16.0])

    for k in range(n):
        if k == 0:
            xp = x0
            Pp = P0
        else:
            dt = max(1e-3, times[k] - times[k - 1])
            F = np.array(
                [
                    [1.0, 0.0, dt, 0.0],
                    [0.0, 1.0, 0.0, dt],
                    [0.0, 0.0, 1.0, 0.0],
                    [0.0, 0.0, 0.0, 1.0],
                ],
                dtype=np.float64,
            )
            dt2 = dt * dt
            dt3 = dt2 * dt
            dt4 = dt3 * dt
            q = accel_sigma ** 2
            Q = q * np.array(
                [
                    [0.25 * dt4, 0.0, 0.5 * dt3, 0.0],
                    [0.0, 0.25 * dt4, 0.0, 0.5 * dt3],
                    [0.5 * dt3, 0.0, dt2, 0.0],
                    [0.0, 0.5 * dt3, 0.0, dt2],
                ],
                dtype=np.float64,
            )
            Fs.append(F)
            xp = F @ x_filt[k - 1]
            Pp = F @ P_filt[k - 1] @ F.T + Q

        x_pred.append(xp)
        P_pred.append(Pp)

        R = covariances[k].astype(np.float64) + 0.02 * np.eye(2, dtype=np.float64)
        z_meas = np.array([positions[k][0], positions[k][1]], dtype=np.float64)
        y = z_meas - H_meas @ xp
        S = H_meas @ Pp @ H_meas.T + R
        K = Pp @ H_meas.T @ np.linalg.inv(S)
        xf = xp + K @ y
        Pf = (np.eye(4) - K @ H_meas) @ Pp
        x_filt.append(xf)
        P_filt.append(Pf)

    # Rauch-Tung-Striebel backward pass
    x_smooth = [arr.copy() for arr in x_filt]
    for k in range(n - 2, -1, -1):
        F = Fs[k]
        try:
            G = P_filt[k] @ F.T @ np.linalg.inv(P_pred[k + 1])
        except np.linalg.LinAlgError:
            G = P_filt[k] @ F.T @ np.linalg.pinv(P_pred[k + 1])
        x_smooth[k] = x_filt[k] + G @ (x_smooth[k + 1] - x_pred[k + 1])

    smoothed_pos = [(float(s[0]), float(s[1])) for s in x_smooth]
    smoothed_vel = [(float(s[2]), float(s[3])) for s in x_smooth]
    return smoothed_pos, smoothed_vel


def project_tracks_to_world(
    camera_id: str,
    calibration: CameraCalibration,
    finished_tracks: list[FinishedTrack],
    scene_bounds: SceneBounds,
    object_id_start: int = 1,
) -> tuple[list[CameraTrack], list[WorldObject]]:
    """Project ByteTrack camera tracks to ground-plane CameraTrack + WorldObject trajectories."""
    if calibration.status != "calibrated" or calibration.homography_img_to_world is None:
        raise ValueError(f"Camera '{camera_id}' must be calibrated before world projection.")

    H = np.array(calibration.homography_img_to_world, dtype=np.float64)
    rmse_m = calibration.reprojection_rmse_m if calibration.reprojection_rmse_m is not None else 0.5

    camera_tracks: list[CameraTrack] = []
    world_objects: list[WorldObject] = []
    obj_counter = object_id_start
    class_counts: dict[SemanticObjectClass, int] = {}

    for trk in finished_tracks:
        track_id = f"trk_{camera_id}_{trk.track_number:03d}"
        max_spd = max_speed_for_class(trk.class_name)

        obs_2d: list[TrackObservation2D] = []
        valid_times: list[float] = []
        valid_positions: list[tuple[float, float]] = []
        valid_covs: list[np.ndarray] = []
        valid_unc: list[float] = []

        prev_valid_pos: tuple[float, float] | None = None
        prev_valid_time: float | None = None

        for raw_obs in trk.observations:
            u_c = 0.5 * (raw_obs.bbox.x1_px + raw_obs.bbox.x2_px)
            v_c = raw_obs.bbox.y2_px
            bw = raw_obs.bbox.x2_px - raw_obs.bbox.x1_px
            bh = raw_obs.bbox.y2_px - raw_obs.bbox.y1_px

            proj_vec, cov_world, unc_m = project_ground_point_with_uncertainty(
                H=H,
                u_px=u_c,
                v_px=v_c,
                bbox_w_px=bw,
                bbox_h_px=bh,
                calibration_rmse_m=rmse_m,
                scene_bounds=scene_bounds,
            )

            outlier_rejected = False
            if proj_vec is not None and prev_valid_pos is not None and prev_valid_time is not None:
                dt = raw_obs.scene_time_s - prev_valid_time
                if dt > 1e-4:
                    dist = math.hypot(proj_vec.x - prev_valid_pos[0], proj_vec.z - prev_valid_pos[1])
                    if (dist / dt) > max_spd:
                        outlier_rejected = True

            obs_2d.append(
                TrackObservation2D(
                    sample_index=raw_obs.sample_index,
                    camera_time_s=round(max(0.0, raw_obs.camera_time_s), 4),
                    scene_time_s=round(max(0.0, raw_obs.scene_time_s), 4),
                    bbox=raw_obs.bbox,
                    detection_confidence=raw_obs.confidence,
                    projected_ground_raw=proj_vec,
                    position_uncertainty_m=unc_m,
                    outlier_rejected=outlier_rejected,
                )
            )

            if proj_vec is not None and cov_world is not None and unc_m is not None and not outlier_rejected:
                # Ensure strictly increasing timestamps for Kalman smoother
                t_s = round(max(0.0, raw_obs.scene_time_s), 4)
                if not valid_times or t_s > valid_times[-1] + 1e-5:
                    valid_times.append(t_s)
                    valid_positions.append((proj_vec.x, proj_vec.z))
                    valid_covs.append(cov_world)
                    valid_unc.append(unc_m)
                    prev_valid_pos = (proj_vec.x, proj_vec.z)
                    prev_valid_time = t_s

        if not obs_2d:
            continue

        camera_tracks.append(
            CameraTrack(
                track_id=track_id,
                camera_id=camera_id,
                tracker_algorithm="bytetrack_v1",
                class_name=trk.class_name,
                class_provenance="inferred",
                first_seen_scene_s=obs_2d[0].scene_time_s,
                last_seen_scene_s=obs_2d[-1].scene_time_s,
                observation_count=len(obs_2d),
                mean_detection_confidence=trk.mean_confidence,
                observations=obs_2d,
                provenance="estimated",
            )
        )

        if not valid_positions:
            continue

        smoothed_pos, smoothed_vel = kalman_rts_smooth(
            valid_times, valid_positions, valid_covs, trk.class_name
        )

        v_min_head = min_speed_for_heading(trk.class_name)
        last_yaw: float | None = None
        first_moving_yaw: float | None = None
        for vx, vz in smoothed_vel:
            if math.hypot(vx, vz) >= v_min_head:
                first_moving_yaw = clamp_yaw(math.atan2(vx, vz))
                break

        samples: list[TrajectorySample] = []
        max_seen_speed = 0.0
        for idx in range(len(valid_times)):
            sx, sz = smoothed_pos[idx]
            vx, vz = smoothed_vel[idx]
            speed = math.hypot(vx, vz)
            max_seen_speed = max(max_seen_speed, speed)
            yaw_prov: Literal["estimated", "inferred"]
            if speed >= v_min_head:
                yaw_rad = clamp_yaw(math.atan2(vx, vz))
                last_yaw = yaw_rad
                yaw_prov = "estimated"
            elif last_yaw is not None:
                yaw_rad = last_yaw
                yaw_prov = "estimated"
            elif first_moving_yaw is not None:
                yaw_rad = first_moving_yaw
                last_yaw = first_moving_yaw
                yaw_prov = "estimated"
            else:
                yaw_rad = 0.0
                yaw_prov = "inferred"

            samples.append(
                TrajectorySample(
                    scene_time_s=valid_times[idx],
                    position=Vec3(x=round(sx, 4), y=0.0, z=round(sz, 4)),
                    velocity_mps=Vec3(x=round(vx, 4), y=0.0, z=round(vz, 4)),
                    speed_mps=round(speed, 4),
                    yaw_rad=round(yaw_rad, 5),
                    yaw_provenance=yaw_prov,
                    position_uncertainty_m=max(MIN_UNCERTAINTY_M, valid_unc[idx]),
                    active_camera_ids=[camera_id],
                    interpolation_mode="smoothed",
                    provenance="estimated",
                )
            )

        class_counts[trk.class_name] = class_counts.get(trk.class_name, 0) + 1
        base_label = CLASS_DISPLAY_NAMES.get(trk.class_name, "Object")
        object_id = f"obj_{obj_counter:03d}"
        obj_counter += 1

        world_objects.append(
            WorldObject(
                object_id=object_id,
                display_label=f"{base_label} #{class_counts[trk.class_name]}",
                class_name=trk.class_name,
                subtype=None,
                dominant_color_hex=trk.dominant_color_hex,
                appearance_provenance="inferred" if trk.dominant_color_hex else "unavailable",
                dimensions_m=nominal_dimensions(trk.class_name),
                source_track_ids=[track_id],
                association_id=None,
                first_seen_s=samples[0].scene_time_s,
                last_seen_s=samples[-1].scene_time_s,
                max_speed_mps=round(max_seen_speed, 4),
                mean_uncertainty_m=round(
                    max(MIN_UNCERTAINTY_M, float(np.mean([s.position_uncertainty_m for s in samples]))),
                    4,
                ),
                samples=samples,
                provenance="estimated",
            )
        )

    return camera_tracks, world_objects
