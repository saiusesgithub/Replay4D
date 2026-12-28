from __future__ import annotations

import math
from typing import Literal

import cv2
import numpy as np
from scipy.spatial.transform import Rotation

from replay4d.models import (
    CalibrationCorrespondence,
    CalibrationCorrespondenceInput,
    CameraCalibration,
    EstimatedCameraPose,
    Matrix3x3,
    Vec3,
)


class CalibrationValidationError(ValueError):
    """Raised when calibration correspondences are degenerate or invalid."""


def _polygon_area(points: np.ndarray) -> float:
    hull = cv2.convexHull(points.astype(np.float32))
    if hull is None or len(hull) < 3:
        return 0.0
    return float(cv2.contourArea(hull))


def _has_collinear_points(points: np.ndarray, tol_ratio: float = 1e-4) -> bool:
    """Return True if any K-1 points are nearly collinear (degenerate homography)."""
    k = points.shape[0]
    if k < 4:
        return True
    bbox_span = float(np.max(np.ptp(points, axis=0)))
    if bbox_span < 1e-6:
        return True
    min_area = (bbox_span ** 2) * tol_ratio
    if k == 4:
        for skip in range(4):
            tri = np.delete(points, skip, axis=0)
            v1 = tri[1] - tri[0]
            v2 = tri[2] - tri[0]
            area = 0.5 * abs(float(v1[0] * v2[1] - v1[1] * v2[0]))
            if area < min_area:
                return True
    return False


def _to_matrix3x3(mat: np.ndarray) -> Matrix3x3:
    rows = []
    for r in range(3):
        rows.append((float(mat[r, 0]), float(mat[r, 1]), float(mat[r, 2])))
    return (rows[0], rows[1], rows[2])


def _project_points(H: np.ndarray, pts: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    ones = np.ones((pts.shape[0], 1), dtype=np.float64)
    homog = np.hstack((pts, ones)) @ H.T
    w = homog[:, 2]
    safe_w = np.where(np.abs(w) < 1e-9, 1e-9, w)
    xy = homog[:, :2] / safe_w[:, None]
    return xy, w


def _estimate_pose(
    src_px: np.ndarray,
    dst_world: np.ndarray,
    width_px: int,
    height_px: int,
) -> EstimatedCameraPose | None:
    if src_px.shape[0] < 4:
        return None
    focal = 0.9 * float(max(width_px, height_px))
    K = np.array(
        [
            [focal, 0.0, width_px * 0.5],
            [0.0, focal, height_px * 0.5],
            [0.0, 0.0, 1.0],
        ],
        dtype=np.float64,
    )
    obj_pts = np.stack(
        (dst_world[:, 0], np.zeros(dst_world.shape[0], dtype=np.float64), dst_world[:, 1]),
        axis=1,
    ).astype(np.float64)
    img_pts = src_px.astype(np.float64)
    dist = np.zeros((4, 1), dtype=np.float64)

    try:
        flag = cv2.SOLVEPNP_EPNP if obj_pts.shape[0] >= 5 else cv2.SOLVEPNP_ITERATIVE
        ok, rvec, tvec = cv2.solvePnP(obj_pts, img_pts, K, dist, flags=flag)
        if not ok:
            return None
        R, _ = cv2.Rodrigues(rvec)
        cam_pos = -(R.T @ tvec).reshape(3)
        if not np.all(np.isfinite(cam_pos)):
            return None
        # Planar PnP can occasionally produce a mirrored underground solution.
        if float(cam_pos[1]) <= 0.5:
            return None

        # OpenCV camera axes (+X right, +Y down, +Z forward) -> Three.js (+X right, +Y up, -Z forward)
        R_cv_to_three = np.diag([1.0, -1.0, -1.0])
        R_cam_world = R.T @ R_cv_to_three
        euler = Rotation.from_matrix(R_cam_world).as_euler("xyz", degrees=False)
        fov_v = math.degrees(2.0 * math.atan((height_px * 0.5) / focal))
        fov_v = max(10.0, min(140.0, fov_v))

        return EstimatedCameraPose(
            position_m=Vec3(
                x=round(float(cam_pos[0]), 3),
                y=round(float(cam_pos[1]), 3),
                z=round(float(cam_pos[2]), 3),
            ),
            rotation_euler_rad=Vec3(
                x=round(float(euler[0]), 4),
                y=round(float(euler[1]), 4),
                z=round(float(euler[2]), 4),
            ),
            fov_vertical_deg=round(fov_v, 2),
            intrinsics_calibrated=False,
            provenance="estimated",
        )
    except Exception:
        return None


def solve_camera_calibration(
    correspondences: list[CalibrationCorrespondenceInput],
    width_px: int,
    height_px: int,
) -> CameraCalibration:
    """Solve planar ground-plane homography H mapping image pixels -> world (x, z) meters."""
    if len(correspondences) < 4:
        raise CalibrationValidationError(
            "At least 4 non-collinear ground-plane correspondences are required."
        )

    src_px = np.array(
        [[c.image_point.u_px, c.image_point.v_px] for c in correspondences],
        dtype=np.float64,
    )
    src_norm = np.array(
        [[c.image_point.u_norm, c.image_point.v_norm] for c in correspondences],
        dtype=np.float64,
    )
    dst_world = np.array(
        [[c.world_point.x, c.world_point.z] for c in correspondences],
        dtype=np.float64,
    )

    if not (np.all(np.isfinite(src_px)) and np.all(np.isfinite(dst_world))):
        raise CalibrationValidationError("Calibration points must contain finite numbers.")

    img_area = _polygon_area(src_norm)
    world_area = _polygon_area(dst_world)
    if img_area < 0.005:
        raise CalibrationValidationError(
            f"Image calibration points cover too small an area ({img_area:.4f} < 0.005 normalized). "
            "Spread points across the visible road plane."
        )
    if world_area < 4.0:
        raise CalibrationValidationError(
            f"World ground-plane points cover too small an area ({world_area:.2f} m^2 < 4.0 m^2). "
            "Select wider spaced landmarks."
        )
    if _has_collinear_points(dst_world) or _has_collinear_points(src_px):
        raise CalibrationValidationError(
            "Calibration points contain collinear or near-collinear subsets. "
            "Select points forming a well-conditioned quadrilateral on the ground plane."
        )

    if len(correspondences) == 4:
        H, inlier_mask = cv2.findHomography(src_px, dst_world, method=0)
        inliers = np.ones(4, dtype=bool)
    else:
        H, inlier_mask = cv2.findHomography(src_px, dst_world, method=cv2.RANSAC, ransacReprojThreshold=0.5)
        if inlier_mask is not None:
            inliers = inlier_mask.reshape(-1).astype(bool)
            if int(np.sum(inliers)) >= 4:
                H_refined, _ = cv2.findHomography(src_px[inliers], dst_world[inliers], method=0)
                if H_refined is not None:
                    H = H_refined
        else:
            inliers = np.ones(len(correspondences), dtype=bool)

    if H is None or not np.all(np.isfinite(H)):
        raise CalibrationValidationError("OpenCV failed to compute a valid planar homography matrix.")

    # Normalize scale while ensuring calibration inliers lie on the positive-w side
    # of the vanishing line (otherwise a negated H makes every valid road point have w < 0).
    if abs(float(H[2, 2])) > 1e-9:
        H = H / float(H[2, 2])
    else:
        norm_h = float(np.linalg.norm(H))
        if norm_h > 1e-9:
            H = H / norm_h

    active_mask_tmp = inliers if np.any(inliers) else np.ones(len(correspondences), dtype=bool)
    _, w_inliers = _project_points(H, src_px[active_mask_tmp])
    if float(np.median(w_inliers)) < 0.0:
        H = -H

    det_h = abs(float(np.linalg.det(H)))
    cond_h = float(np.linalg.cond(H))
    if det_h < 1e-12 or not math.isfinite(cond_h) or cond_h > 1e8:
        raise CalibrationValidationError(
            f"Computed homography is ill-conditioned (det={det_h:.2e}, cond={cond_h:.2e}). "
            "Spread points further apart and avoid near-collinear selections."
        )

    try:
        H_inv = np.linalg.inv(H)
    except np.linalg.LinAlgError as exc:
        raise CalibrationValidationError("Homography matrix is singular and cannot be inverted.") from exc

    proj_world, _ = _project_points(H, src_px)
    proj_img, _ = _project_points(H_inv, dst_world)

    res_m = np.linalg.norm(proj_world - dst_world, axis=1)
    res_px = np.linalg.norm(proj_img - src_px, axis=1)

    active_mask = inliers if np.any(inliers) else np.ones(len(correspondences), dtype=bool)
    rmse_m = float(np.sqrt(np.mean(res_m[active_mask] ** 2)))
    rmse_px = float(np.sqrt(np.mean(res_px[active_mask] ** 2)))

    grade: Literal["good", "fair", "poor", "unavailable"]
    if rmse_m <= 0.50:
        grade = "good"
    elif rmse_m <= 1.50:
        grade = "fair"
    else:
        grade = "poor"

    out_correspondences: list[CalibrationCorrespondence] = []
    for idx, corr in enumerate(correspondences):
        out_correspondences.append(
            CalibrationCorrespondence(
                point_id=corr.point_id,
                label=corr.label,
                image_point=corr.image_point,
                world_point=corr.world_point,
                world_point_provenance=corr.world_point_provenance,
                residual_m=round(float(res_m[idx]), 4),
                residual_px=round(float(res_px[idx]), 3),
                is_inlier=bool(inliers[idx]),
            )
        )

    estimated_pose = _estimate_pose(src_px[active_mask], dst_world[active_mask], width_px, height_px)

    return CameraCalibration(
        status="calibrated",
        method="planar_homography_manual",
        correspondences=out_correspondences,
        homography_img_to_world=_to_matrix3x3(H),
        homography_world_to_img=_to_matrix3x3(H_inv),
        reprojection_rmse_m=round(rmse_m, 4),
        reprojection_rmse_px=round(rmse_px, 3),
        calibration_grade=grade,
        estimated_pose=estimated_pose,
        provenance="estimated",
    )
