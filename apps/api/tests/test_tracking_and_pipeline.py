from __future__ import annotations

import json
import subprocess
from pathlib import Path

from fastapi.testclient import TestClient
from jsonschema import Draft202012Validator, FormatChecker
from referencing import Registry, Resource

from replay4d.contracts_loader import get_schemas_dir
from replay4d.cv.detector import RawDetection
from replay4d.cv.tracker import ByteTrackTracker
from replay4d.jobs import run_reconstruction_pipeline
from replay4d.main import create_app
from replay4d.models import ReconstructRequest
from replay4d.storage import ProjectStore


def _build_bundle_validator() -> Draft202012Validator:
    schemas_dir = get_schemas_dir()
    registry = Registry()
    loaded: dict[str, dict] = {}
    for sf in sorted(schemas_dir.glob("*.schema.json")):
        schema = json.loads(sf.read_text(encoding="utf-8"))
        loaded[sf.name] = schema
        registry = registry.with_resource(schema["$id"], Resource.from_contents(schema))
    return Draft202012Validator(
        loaded["scene_reconstruction_bundle.schema.json"],
        registry=registry,
        format_checker=FormatChecker(),
    )


def test_bytetrack_retains_id_across_brief_occlusion() -> None:
    tracker = ByteTrackTracker(sample_fps=5.0, min_hits=2, track_buffer_s=1.2)
    for k in range(8):
        t = k * 0.2
        if k == 3:
            # Brief 1-frame occlusion
            tracker.update(k, t, t, [])
            continue
        conf = 0.25 if k == 4 else 0.85  # Low-confidence recovery on frame 4
        x = 100.0 + k * 8.0
        det = RawDetection(
            class_name="car",
            raw_label="car",
            confidence=conf,
            x1_px=x,
            y1_px=200.0,
            x2_px=x + 80.0,
            y2_px=260.0,
            detector_backend="unit_test_stub",
        )
        tracker.update(k, t, t, [det])

    tracks = tracker.flush()
    assert len(tracks) == 1
    assert tracks[0].class_name == "car"
    assert len(tracks[0].observations) == 7


class _StubMovingCarDetector:
    name = "unit_test_stub"

    def detect(self, frame_bgr, src_width_px: int, src_height_px: int, conf_threshold: float = 0.15):
        # Use frame index encoded in blue channel of pixel (0,0) if set, else monotonic call counter
        idx = getattr(self, "_i", 0)
        self._i = idx + 1
        x1 = 100.0 + idx * 10.0
        return [
            RawDetection(
                class_name="car",
                raw_label="car",
                confidence=0.9,
                x1_px=min(x1, src_width_px - 60.0),
                y1_px=150.0,
                x2_px=min(x1 + 50.0, src_width_px - 10.0),
                y2_px=200.0,
                detector_backend=self.name,
            )
        ]


def test_end_to_end_single_camera_api_and_schema_validation(tmp_path: Path, monkeypatch) -> None:
    store = ProjectStore(tmp_path / "data")
    monkeypatch.setattr("replay4d.routes.projects.get_project_store", lambda: store)
    monkeypatch.setattr("replay4d.routes.cameras.get_project_store", lambda: store)
    monkeypatch.setattr("replay4d.routes.reconstruction.get_project_store", lambda: store)
    monkeypatch.setattr("replay4d.routes.gemini.get_project_store", lambda: store)

    # Create tiny valid video
    vid = tmp_path / "clip.mp4"
    res = subprocess.run(
        [
            "ffmpeg",
            "-y",
            "-f",
            "lavfi",
            "-i",
            "testsrc=duration=2:size=640x360:rate=15",
            "-c:v",
            "libx264",
            "-pix_fmt",
            "yuv420p",
            str(vid),
        ],
        capture_output=True,
        text=True,
        check=False,
    )
    assert res.returncode == 0, res.stderr

    tc = TestClient(create_app())

    # 1. Create project
    p_resp = tc.post(
        "/api/v1/projects",
        json={"name": "API E2E Test", "environment_type": "urban_intersection"},
    )
    assert p_resp.status_code == 201
    project_id = p_resp.json()["project_id"]

    # 2. Upload camera video
    with vid.open("rb") as fh:
        u_resp = tc.post(
            f"/api/v1/projects/{project_id}/cameras",
            files={"file": ("clip.mp4", fh, "video/mp4")},
            data={"label": "Camera A", "role": "primary"},
        )
    assert u_resp.status_code == 202, u_resp.text
    cam = u_resp.json()["camera"]
    camera_id = cam["camera_id"]
    assert cam["video"]["width_px"] == 640
    assert cam["video"]["height_px"] == 360

    # 3. Verify media range request works
    media_resp = tc.get(cam["video"]["assets"]["cfr_proxy"]["url"], headers={"Range": "bytes=0-127"})
    assert media_resp.status_code == 206
    assert len(media_resp.content) == 128

    ref_resp = tc.get(cam["video"]["assets"]["reference_frame"]["url"])
    assert ref_resp.status_code == 200
    assert ref_resp.headers["content-type"] == "image/jpeg"

    # 4. Reconstruct before calibration should fail cleanly with 422
    uncal_resp = tc.post(f"/api/v1/projects/{project_id}/reconstruct", json={"sample_fps": 5.0})
    assert uncal_resp.status_code == 422

    # 5. Calibrate camera
    calib_payload = {
        "correspondences": [
            {
                "point_id": "p1",
                "label": "NW",
                "image_point": {"u_px": 100.0, "v_px": 120.0, "u_norm": 100.0 / 640, "v_norm": 120.0 / 360},
                "world_point": {"x": -10.0, "z": -10.0},
                "world_point_provenance": "measured",
            },
            {
                "point_id": "p2",
                "label": "NE",
                "image_point": {"u_px": 540.0, "v_px": 120.0, "u_norm": 540.0 / 640, "v_norm": 120.0 / 360},
                "world_point": {"x": 10.0, "z": -10.0},
                "world_point_provenance": "measured",
            },
            {
                "point_id": "p3",
                "label": "SE",
                "image_point": {"u_px": 580.0, "v_px": 320.0, "u_norm": 580.0 / 640, "v_norm": 320.0 / 360},
                "world_point": {"x": 10.0, "z": 10.0},
                "world_point_provenance": "measured",
            },
            {
                "point_id": "p4",
                "label": "SW",
                "image_point": {"u_px": 60.0, "v_px": 320.0, "u_norm": 60.0 / 640, "v_norm": 320.0 / 360},
                "world_point": {"x": -10.0, "z": 10.0},
                "world_point_provenance": "measured",
            },
        ]
    }
    c_resp = tc.put(f"/api/v1/projects/{project_id}/cameras/{camera_id}/calibration", json=calib_payload)
    assert c_resp.status_code == 200, c_resp.text
    assert c_resp.json()["status"] == "calibrated"

    # 6. Run deterministic reconstruction pipeline with stub detector (no external weight needed in unit test)
    bundle = run_reconstruction_pipeline(
        project_id=project_id,
        request=ReconstructRequest(sample_fps=5.0),
        store=store,
        detector=_StubMovingCarDetector(),
    )
    assert bundle.project.is_synthetic is False
    assert len(bundle.world_objects) == 1

    # 7. Fetch via live API routes and validate against Draft 2020-12 JSON Schema
    scene_resp = tc.get(f"/api/v1/projects/{project_id}/scene")
    assert scene_resp.status_code == 200
    scene_json = scene_resp.json()

    validator = _build_bundle_validator()
    errors = list(validator.iter_errors(scene_json))
    assert not errors, f"Generated bundle failed JSON Schema: {[e.message for e in errors]}"

    assert tc.get(f"/api/v1/projects/{project_id}/scene/geometry").status_code == 200
    traj_resp = tc.get(f"/api/v1/projects/{project_id}/trajectories")
    assert traj_resp.status_code == 200
    assert len(traj_resp.json()["world_objects"]) == 1
    assert tc.get(f"/api/v1/projects/{project_id}/gemini/analysis").status_code == 200
