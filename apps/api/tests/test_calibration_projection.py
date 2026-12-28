from __future__ import annotations

import math

import numpy as np
import pytest

from replay4d.cv.calibration import CalibrationValidationError, solve_camera_calibration
from replay4d.cv.projection import (
    kalman_rts_smooth,
    project_ground_point_with_uncertainty,
    project_tracks_to_world,
)
from replay4d.cv.tracker import FinishedTrack, TrackObservationRaw
from replay4d.models import (
    BoundingBox2D,
    CalibrationCorrespondenceInput,
    PixelPoint,
    SceneBounds,
    Vec2,
)


def _pixel_pt(u: float, v: float, w: int = 1280, h: int = 720) -> PixelPoint:
    return PixelPoint(u_px=u, v_px=v, u_norm=u / w, v_norm=v / h)


def _perspective_camera_correspondences() -> tuple[list[CalibrationCorrespondenceInput], np.ndarray]:
    """Build exact perspective homography correspondences for testing recovery."""
    # Realistic trapezoid mapping road quad -> 16m x 20m ground rectangle
    src = np.array([[420.0, 260.0], [860.0, 260.0], [1080.0, 620.0], [200.0, 620.0]], dtype=np.float32)
    dst = np.array([[-8.0, -10.0], [8.0, -10.0], [8.0, 10.0], [-8.0, 10.0]], dtype=np.float32)
    import cv2

    H_true = cv2.getPerspectiveTransform(src, dst)
    labels = ["NW", "NE", "SE", "SW"]
    corrs = [
        CalibrationCorrespondenceInput(
            point_id=f"pt_{i}",
            label=labels[i],
            image_point=_pixel_pt(float(src[i, 0]), float(src[i, 1])),
            world_point=Vec2(x=float(dst[i, 0]), z=float(dst[i, 1])),
            world_point_provenance="measured",
        )
        for i in range(4)
    ]
    return corrs, H_true


def test_homography_recovery_and_uncertainty_monotonicity() -> None:
    corrs, _ = _perspective_camera_correspondences()
    calib = solve_camera_calibration(corrs, width_px=1280, height_px=720)

    assert calib.status == "calibrated"
    assert calib.calibration_grade == "good"
    assert calib.reprojection_rmse_m is not None
    assert calib.reprojection_rmse_m < 0.01
    assert calib.homography_img_to_world is not None
    assert calib.homography_world_to_img is not None

    H = np.array(calib.homography_img_to_world, dtype=np.float64)
    bounds = SceneBounds()

    # Near point (bottom of image) vs far point (closer to horizon)
    near_pt, _, near_unc = project_ground_point_with_uncertainty(
        H, 640.0, 600.0, 80.0, 50.0, calib.reprojection_rmse_m, bounds
    )
    far_pt, _, far_unc = project_ground_point_with_uncertainty(
        H, 640.0, 270.0, 80.0, 50.0, calib.reprojection_rmse_m, bounds
    )
    assert near_pt is not None and far_pt is not None
    assert near_unc is not None and far_unc is not None
    assert near_unc >= 0.15
    assert far_unc > near_unc  # Foreshortening increases uncertainty near horizon

    # Point above horizon should be cleanly rejected (None)
    above_pt, _, _ = project_ground_point_with_uncertainty(
        H, 640.0, 20.0, 40.0, 40.0, calib.reprojection_rmse_m, bounds
    )
    assert above_pt is None


def test_collinear_calibration_rejected() -> None:
    bad_corrs = [
        CalibrationCorrespondenceInput(
            point_id=f"c_{i}",
            label=f"Collinear {i}",
            image_point=_pixel_pt(200.0 + i * 200.0, 300.0 + i * 50.0),
            world_point=Vec2(x=float(i * 4), z=0.0),
            world_point_provenance="measured",
        )
        for i in range(4)
    ]
    with pytest.raises(CalibrationValidationError):
        solve_camera_calibration(bad_corrs, width_px=1280, height_px=720)


def test_kalman_rts_and_world_projection_yaw_invariant() -> None:
    corrs, _ = _perspective_camera_correspondences()
    calib = solve_camera_calibration(corrs, width_px=1280, height_px=720)
    H_inv = np.array(calib.homography_world_to_img, dtype=np.float64)

    # Synthetic constant-velocity car moving along (+X, +Z) diagonal
    obs_list: list[TrackObservationRaw] = []
    for k in range(10):
        t = k * 0.2
        wx = -4.0 + 3.0 * t
        wz = -6.0 + 4.0 * t
        hom = H_inv @ np.array([wx, wz, 1.0])
        u = float(hom[0] / hom[2])
        v = float(hom[1] / hom[2])
        obs_list.append(
            TrackObservationRaw(
                sample_index=k,
                camera_time_s=t,
                scene_time_s=t,
                bbox=BoundingBox2D(x1_px=u - 30.0, y1_px=v - 50.0, x2_px=u + 30.0, y2_px=v),
                confidence=0.88,
                class_name="car",
                dominant_color_hex="#3366AA",
            )
        )

    trk = FinishedTrack(
        track_number=1,
        class_name="car",
        observations=obs_list,
        mean_confidence=0.88,
        dominant_color_hex="#3366AA",
    )
    cam_tracks, world_objs = project_tracks_to_world(
        camera_id="cam_test",
        calibration=calib,
        finished_tracks=[trk],
        scene_bounds=SceneBounds(),
    )
    assert len(cam_tracks) == 1
    assert len(world_objs) == 1
    obj = world_objs[0]
    assert obj.first_seen_s == obj.samples[0].scene_time_s
    assert obj.last_seen_s == obj.samples[-1].scene_time_s
    assert obj.dimensions_m.provenance == "inferred"

    for sample in obj.samples:
        assert sample.position.y == 0.0
        assert sample.position_uncertainty_m >= 0.15
        spd = math.hypot(sample.velocity_mps.x, sample.velocity_mps.z)
        assert math.isclose(spd, sample.speed_mps, abs_tol=0.05)
        if spd >= 0.45:
            expected_yaw = math.atan2(sample.velocity_mps.x, sample.velocity_mps.z)
            delta = abs((sample.yaw_rad - expected_yaw + math.pi) % (2 * math.pi) - math.pi)
            assert delta < 0.02

    # Check RTS smoother reduces noise variance
    rng = np.random.default_rng(42)
    ts = [k * 0.1 for k in range(25)]
    noisy = [(k * 0.5 + float(rng.normal(0, 0.3)), 0.0) for k in range(25)]
    covs = [np.diag([0.25, 0.25]) for _ in range(25)]
    smooth_pos, _ = kalman_rts_smooth(ts, noisy, covs, "car")
    raw_err = np.std([noisy[k][0] - k * 0.5 for k in range(25)])
    smooth_err = np.std([smooth_pos[k][0] - k * 0.5 for k in range(25)])
    assert smooth_err < raw_err


def test_homography_inliers_always_positive_w_even_with_steep_vanishing_line() -> None:
    """Regression test: real highway overpass perspective must yield w > 0 on road points."""
    pts = [
        ("p1", 406.0, 300.0, -13.0, -25.0),
        ("p2", 560.0, 300.0, -1.75, -25.0),
        ("p3", 628.0, 300.0, 1.75, -25.0),
        ("p4", 770.0, 300.0, 13.0, -25.0),
        ("p5", 212.0, 540.0, -13.0, 15.0),
        ("p6", 572.0, 540.0, -1.75, 15.0),
    ]
    corrs = [
        CalibrationCorrespondenceInput(
            point_id=pid,
            label=pid,
            image_point=_pixel_pt(u, v),
            world_point=Vec2(x=wx, z=wz),
            world_point_provenance="estimated",
        )
        for pid, u, v, wx, wz in pts
    ]
    calib = solve_camera_calibration(corrs, width_px=1280, height_px=720)
    H = np.array(calib.homography_img_to_world, dtype=np.float64)
    # Test mid-road pixel directly in front of the camera
    pt, _, unc = project_ground_point_with_uncertainty(
        H, 640.0, 460.0, 60.0, 50.0, calib.reprojection_rmse_m or 0.1, SceneBounds(min_x_m=-25, max_x_m=25, min_z_m=-55, max_z_m=45)
    )
    assert pt is not None
    assert unc is not None and unc >= 0.15


def test_family_aware_nms_suppresses_overlapping_car_and_truck() -> None:
    from replay4d.cv.detector import _nms_class_aware

    boxes = np.array(
        [
            [100.0, 100.0, 220.0, 260.0],  # truck (class 7)
            [105.0, 105.0, 218.0, 255.0],  # overlapping car (class 2)
            [500.0, 120.0, 540.0, 240.0],  # separate person (class 0)
        ],
        dtype=np.float64,
    )
    scores = np.array([0.82, 0.71, 0.90], dtype=np.float64)
    class_ids = np.array([7, 2, 0], dtype=np.int32)
    keep = _nms_class_aware(boxes, scores, class_ids, iou_threshold=0.45)
    assert keep == [2, 0]  # Keeps person (2) and higher-scoring truck (0), suppresses duplicate car (1)
