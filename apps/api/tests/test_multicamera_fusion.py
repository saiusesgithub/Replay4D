from __future__ import annotations

import json
import math
import subprocess
from pathlib import Path

from fastapi.testclient import TestClient
from jsonschema import Draft202012Validator, FormatChecker
from referencing import Registry, Resource

from replay4d.contracts_loader import get_schemas_dir
from replay4d.cv.fusion import fuse_multi_camera_tracks
from replay4d.main import create_app
from replay4d.models import (
    CameraCalibration,
    CameraConfig,
    CameraSyncConfig,
    MediaAssetRef,
    ObjectDimensions3D,
    TrajectorySample,
    Vec3,
    VideoAssets,
    VideoMetadata,
    WorldObject,
)
from replay4d.scene import build_confidence_report, build_playback_timeline, build_static_scene_geometry, default_unavailable_gemini_analysis
from replay4d.models import SceneReconstructionBundle
from replay4d.storage import ProjectStore


def _dummy_camera(cam_id: str, label: str, role: str, is_master: bool, offset_s: float) -> CameraConfig:
    ref = MediaAssetRef(asset_type="source", relative_path="a.mp4", url="/a.mp4", mime_type="video/mp4", size_bytes=10)
    return CameraConfig(
        camera_id=cam_id,
        label=label,
        role=role,  # type: ignore[arg-type]
        video=VideoMetadata(
            camera_id=cam_id,
            original_filename="clip.mp4",
            width_px=1280,
            height_px=720,
            codec_name="h264",
            nominal_fps=10.0,
            average_fps=10.0,
            is_vfr=False,
            duration_s=6.0,
            frame_count=60,
            creation_time_iso=None,
            creation_time_provenance="unavailable",
            proxy_fps=10.0,
            sample_fps=5.0,
            assets=VideoAssets(
                source=ref,
                cfr_proxy=ref.model_copy(update={"asset_type": "cfr_proxy"}),
                reference_frame=ref.model_copy(update={"asset_type": "reference_frame", "mime_type": "image/jpeg"}),
            ),
        ),
        calibration=CameraCalibration(
            status="calibrated",
            correspondences=[],
            homography_img_to_world=None,
            homography_world_to_img=None,
            reprojection_rmse_m=0.35,
            reprojection_rmse_px=3.0,
            calibration_grade="good",
            estimated_pose=None,
            provenance="estimated",
        ),
        sync=CameraSyncConfig(
            is_master=is_master,
            sync_offset_s=offset_s,
            sync_method="master_reference" if is_master else "manual_event_alignment",
            anchor_camera_time_s=0.0,
            anchor_master_time_s=offset_s,
            estimated_sync_error_s=0.05,
            provenance="measured" if is_master else "estimated",
        ),
    )


def _make_straight_car(
    object_id: str,
    track_id: str,
    cam_id: str,
    ts: list[float],
    x_bias: float,
    unc_m: float,
    speed_mps: float = 5.0,
) -> WorldObject:
    samples = []
    for t in ts:
        px = x_bias
        pz = -10.0 + speed_mps * t
        samples.append(
            TrajectorySample(
                scene_time_s=round(t, 4),
                position=Vec3(x=round(px, 4), y=0.0, z=round(pz, 4)),
                velocity_mps=Vec3(x=0.0, y=0.0, z=speed_mps),
                speed_mps=speed_mps,
                yaw_rad=0.0,
                yaw_provenance="estimated",
                position_uncertainty_m=unc_m,
                active_camera_ids=[cam_id],
                interpolation_mode="smoothed",
                provenance="estimated",
            )
        )
    return WorldObject(
        object_id=object_id,
        display_label=f"Car ({cam_id})",
        class_name="car",
        subtype=None,
        dominant_color_hex="#AABBCC",
        appearance_provenance="inferred",
        dimensions_m=ObjectDimensions3D(length_m=4.5, width_m=1.85, height_m=1.5),
        source_track_ids=[track_id],
        association_id=None,
        first_seen_s=samples[0].scene_time_s,
        last_seen_s=samples[-1].scene_time_s,
        max_speed_mps=speed_mps,
        mean_uncertainty_m=unc_m,
        samples=samples,
        provenance="estimated",
    )


def test_inverse_variance_fusion_beats_grazing_camera_and_preserves_occlusion_bounds() -> None:
    cam_a = _dummy_camera("cam_a", "Camera A", "primary", True, 0.0)
    cam_b = _dummy_camera("cam_b", "Camera B", "secondary", False, 1.0)

    # True vehicle path is at x = 0.0; cam_a is accurate (sigma=0.3), cam_b is grazing (sigma=1.2, bias=+0.8)
    ts_a = [round(k * 0.2, 2) for k in range(16)]  # 0.0 .. 3.0
    ts_b = [round(1.0 + k * 0.2, 2) for k in range(16)]  # 1.0 .. 4.0

    obj_a = _make_straight_car("obj_a1", "trk_a_001", "cam_a", ts_a, x_bias=-0.1, unc_m=0.30)
    obj_b = _make_straight_car("obj_b1", "trk_b_001", "cam_b", ts_b, x_bias=+0.8, unc_m=1.20)

    # Add an unrelated opposite-lane car visible only in Camera B
    obj_b_other = _make_straight_car("obj_b2", "trk_b_002", "cam_b", ts_b, x_bias=10.0, unc_m=0.50, speed_mps=4.0)

    fused_objs, assocs = fuse_multi_camera_tracks(
        cameras=[cam_a, cam_b],
        per_camera_objects={"cam_a": [obj_a], "cam_b": [obj_b, obj_b_other]},
    )

    assert len(assocs) == 1
    assert assocs[0].decision_status == "confirmed"
    assert assocs[0].scores.median_distance_m == 0.9

    fused = next(o for o in fused_objs if len(o.source_track_ids) == 2)
    assert set(fused.source_track_ids) == {"trk_a_001", "trk_b_001"}
    # No extrapolation outside [0.0, 4.0]
    assert fused.first_seen_s == 0.0
    assert fused.last_seen_s == 4.0

    overlap_samples = [s for s in fused.samples if len(s.active_camera_ids) == 2]
    assert len(overlap_samples) >= 8
    # Inverse-variance fused X error must be strictly lower than grazing camera B's error (0.8 m)
    fused_x_err = max(abs(s.position.x - 0.0) for s in overlap_samples)
    assert fused_x_err < 0.8
    assert all(s.position_uncertainty_m < 0.30 for s in overlap_samples)

    # Unmatched object remains intact as single-camera track
    unmatched = [o for o in fused_objs if len(o.source_track_ids) == 1]
    assert len(unmatched) == 1
    assert unmatched[0].source_track_ids == ["trk_b_002"]


def test_sync_and_association_decision_endpoints_validate_schema(tmp_path: Path, monkeypatch) -> None:
    store = ProjectStore(tmp_path / "data")
    monkeypatch.setattr("replay4d.routes.projects.get_project_store", lambda: store)
    monkeypatch.setattr("replay4d.routes.cameras.get_project_store", lambda: store)
    monkeypatch.setattr("replay4d.routes.reconstruction.get_project_store", lambda: store)
    monkeypatch.setattr("replay4d.routes.gemini.get_project_store", lambda: store)

    tc = TestClient(create_app())
    p = tc.post("/api/v1/projects", json={"name": "Dual Cam Test", "environment_type": "urban_intersection"})
    assert p.status_code == 201
    pid = p.json()["project_id"]

    # Create tiny clip and upload as Camera A and Camera B
    clip = tmp_path / "cam.mp4"
    res = subprocess.run(
        ["ffmpeg", "-y", "-f", "lavfi", "-i", "testsrc=duration=2:size=320x240:rate=10", "-c:v", "libx264", "-pix_fmt", "yuv420p", str(clip)],
        capture_output=True,
        text=True,
        check=False,
    )
    assert res.returncode == 0, res.stderr

    with clip.open("rb") as fh:
        u1 = tc.post(f"/api/v1/projects/{pid}/cameras", files={"file": ("cam_a.mp4", fh, "video/mp4")}, data={"label": "Cam A", "role": "primary"})
    with clip.open("rb") as fh:
        u2 = tc.post(f"/api/v1/projects/{pid}/cameras", files={"file": ("cam_b.mp4", fh, "video/mp4")}, data={"label": "Cam B", "role": "secondary"})
    assert u1.status_code == 202 and u2.status_code == 202
    cam_a_id = u1.json()["camera"]["camera_id"]
    cam_b_id = u2.json()["camera"]["camera_id"]

    # Manual temporal sync update on Camera B
    sync_resp = tc.put(
        f"/api/v1/projects/{pid}/cameras/{cam_b_id}/sync",
        json={
            "is_master": False,
            "sync_offset_s": 0.5,
            "sync_method": "manual_event_alignment",
            "anchor_camera_time_s": 1.0,
            "anchor_master_time_s": 1.5,
            "estimated_sync_error_s": 0.08,
            "provenance": "measured",
        },
    )
    assert sync_resp.status_code == 200
    assert sync_resp.json()["sync_offset_s"] == 0.5

    # Build ambiguous pair (median distance 2.2m -> needs_review) and persist bundle
    manifest = store.get_project(pid)
    assert manifest is not None
    cams = store.list_cameras(pid)
    ts = [0.0, 0.4, 0.8, 1.2, 1.6]
    oa = _make_straight_car("obj_1", f"trk_{cam_a_id}_001", cam_a_id, ts, x_bias=0.0, unc_m=0.5)
    ob = _make_straight_car("obj_2", f"trk_{cam_b_id}_001", cam_b_id, ts, x_bias=2.2, unc_m=0.8)
    objs, assocs = fuse_multi_camera_tracks(cams, {cam_a_id: [oa], cam_b_id: [ob]})
    assert len(assocs) == 1
    assert assocs[0].decision_status == "needs_review"

    gem = default_unavailable_gemini_analysis("offline test")
    bundle = SceneReconstructionBundle(
        project=manifest.model_copy(update={"status": "reconstructed"}),
        cameras=cams,
        static_scene=build_static_scene_geometry(manifest),
        world_objects=objs,
        camera_tracks=[],
        associations=assocs,
        timeline=build_playback_timeline(cams, objs),
        confidence=build_confidence_report(cams, [], objs, assocs, gem),
        gemini_analysis=gem,
    )
    store.save_bundle(bundle)

    # Confirm ambiguous association via PATCH endpoint
    patch_resp = tc.patch(
        f"/api/v1/projects/{pid}/associations/{assocs[0].association_id}",
        json={"decision_status": "confirmed"},
    )
    assert patch_resp.status_code == 200
    assert patch_resp.json()["decision_status"] == "confirmed"
    assert patch_resp.json()["method"] == "user_confirmed"

    # Verify updated scene validates against Draft 2020-12 JSON Schema
    scene_json = tc.get(f"/api/v1/projects/{pid}/scene").json()
    schemas_dir = get_schemas_dir()
    reg = Registry()
    loaded = {}
    for sf in sorted(schemas_dir.glob("*.schema.json")):
        s = json.loads(sf.read_text(encoding="utf-8"))
        loaded[sf.name] = s
        reg = reg.with_resource(s["$id"], Resource.from_contents(s))
    validator = Draft202012Validator(
        loaded["scene_reconstruction_bundle.schema.json"],
        registry=reg,
        format_checker=FormatChecker(),
    )
    errs = list(validator.iter_errors(scene_json))
    assert not errs, [e.message for e in errs]
    assert scene_json["confidence"]["dual_camera_coverage_ratio"] > 0.0
