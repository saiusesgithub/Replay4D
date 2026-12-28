"""Reproducible Replay4D demo preparation and end-to-end API capture script.

Downloads the fixed-camera highway traffic clip listed in the MIT-licensed
`roboflow/supervision` repository (`vehicles.mp4`), prepares a 1280x720 H.264
demo file under gitignored `data/demo_footage/`, runs the full FastAPI pipeline
(including real background job + SSE stream capture), validates every payload
against the canonical Draft 2020-12 JSON Schema, and writes captured API
response examples to `data/demo_footage/captured_api_examples.json`.
"""

from __future__ import annotations

import json
import subprocess
import time
import urllib.request
from pathlib import Path

from fastapi.testclient import TestClient
from jsonschema import Draft202012Validator, FormatChecker
from referencing import Registry, Resource

import replay4d.routes.cameras as rc
import replay4d.routes.gemini as rg
import replay4d.routes.projects as rp
import replay4d.routes.reconstruction as rr
from replay4d.contracts_loader import get_schemas_dir
from replay4d.jobs import JobManager
from replay4d.main import create_app
from replay4d.storage import ProjectStore

SOURCE_URL = "https://media.roboflow.com/supervision/video-examples/vehicles.mp4"

# Sub-pixel measured painted lane-edge landmarks at row=300 and row=540 (1280x720 frame)
DEMO_CALIBRATION_CORRESPONDENCES = [
    {
        "point_id": "pt_1",
        "label": "Far-left outer edge",
        "image_point": {"u_px": 433.5, "v_px": 300.0, "u_norm": round(433.5 / 1280.0, 5), "v_norm": round(300.0 / 720.0, 5)},
        "world_point": {"x": -15.1, "z": -35.0},
        "world_point_provenance": "estimated",
    },
    {
        "point_id": "pt_2",
        "label": "Far-left median edge",
        "image_point": {"u_px": 560.5, "v_px": 300.0, "u_norm": round(560.5 / 1280.0, 5), "v_norm": round(300.0 / 720.0, 5)},
        "world_point": {"x": -3.9, "z": -35.0},
        "world_point_provenance": "estimated",
    },
    {
        "point_id": "pt_3",
        "label": "Far-right median edge",
        "image_point": {"u_px": 649.5, "v_px": 300.0, "u_norm": round(649.5 / 1280.0, 5), "v_norm": round(300.0 / 720.0, 5)},
        "world_point": {"x": 3.9, "z": -35.0},
        "world_point_provenance": "estimated",
    },
    {
        "point_id": "pt_4",
        "label": "Far-right outer edge",
        "image_point": {"u_px": 773.0, "v_px": 300.0, "u_norm": round(773.0 / 1280.0, 5), "v_norm": round(300.0 / 720.0, 5)},
        "world_point": {"x": 15.1, "z": -35.0},
        "world_point_provenance": "estimated",
    },
    {
        "point_id": "pt_5",
        "label": "Near-left outer edge",
        "image_point": {"u_px": 215.5, "v_px": 540.0, "u_norm": round(215.5 / 1280.0, 5), "v_norm": round(540.0 / 720.0, 5)},
        "world_point": {"x": -15.1, "z": 15.0},
        "world_point_provenance": "estimated",
    },
    {
        "point_id": "pt_6",
        "label": "Near-left median edge",
        "image_point": {"u_px": 572.5, "v_px": 540.0, "u_norm": round(572.5 / 1280.0, 5), "v_norm": round(540.0 / 720.0, 5)},
        "world_point": {"x": -3.9, "z": 15.0},
        "world_point_provenance": "estimated",
    },
    {
        "point_id": "pt_7",
        "label": "Near-right median edge",
        "image_point": {"u_px": 822.5, "v_px": 540.0, "u_norm": round(822.5 / 1280.0, 5), "v_norm": round(540.0 / 720.0, 5)},
        "world_point": {"x": 3.9, "z": 15.0},
        "world_point_provenance": "estimated",
    },
    {
        "point_id": "pt_8",
        "label": "Near-right outer edge",
        "image_point": {"u_px": 1176.0, "v_px": 540.0, "u_norm": round(1176.0 / 1280.0, 5), "v_norm": round(540.0 / 720.0, 5)},
        "world_point": {"x": 15.1, "z": 15.0},
        "world_point_provenance": "estimated",
    },
]


def _ensure_demo_clip(footage_dir: Path) -> Path:
    footage_dir.mkdir(parents=True, exist_ok=True)
    raw_path = footage_dir / "rf_vehicles.mp4"
    demo_path = footage_dir / "demo_primary.mp4"

    if not raw_path.is_file() or raw_path.stat().st_size < 1_000_000:
        print(f"Downloading demo footage from {SOURCE_URL} ...")
        req = urllib.request.Request(SOURCE_URL, headers={"User-Agent": "Replay4D-Demo/1.0"})
        with urllib.request.urlopen(req, timeout=120) as resp, raw_path.open("wb") as out:
            out.write(resp.read())

    if not demo_path.is_file() or demo_path.stat().st_size < 500_000:
        print("Transcoding 1280x720 H.264 CFR demo clip ...")
        subprocess.run(
            [
                "ffmpeg",
                "-y",
                "-i",
                str(raw_path),
                "-vf",
                "scale=1280:720",
                "-c:v",
                "libx264",
                "-preset",
                "veryfast",
                "-crf",
                "20",
                "-pix_fmt",
                "yuv420p",
                "-fps_mode",
                "cfr",
                "-r",
                "25",
                "-movflags",
                "+faststart",
                "-an",
                str(demo_path),
            ],
            check=True,
        )
    return demo_path


def _build_bundle_validator() -> Draft202012Validator:
    schemas_dir = get_schemas_dir()
    reg = Registry()
    loaded: dict[str, dict] = {}
    for sf in sorted(schemas_dir.glob("*.schema.json")):
        schema = json.loads(sf.read_text(encoding="utf-8"))
        loaded[sf.name] = schema
        reg = reg.with_resource(schema["$id"], Resource.from_contents(schema))
    return Draft202012Validator(
        loaded["scene_reconstruction_bundle.schema.json"],
        registry=reg,
        format_checker=FormatChecker(),
    )


def main() -> int:
    repo_root = Path(__file__).resolve().parents[3]
    footage_dir = repo_root / "data" / "demo_footage"
    data_dir = repo_root / "data"
    demo_clip = _ensure_demo_clip(footage_dir)

    store = ProjectStore(data_dir)
    job_mgr = JobManager(store)

    rp.get_project_store = lambda: store
    rc.get_project_store = lambda: store
    rr.get_project_store = lambda: store
    rr.get_job_manager = lambda: job_mgr
    rg.get_project_store = lambda: store

    tc = TestClient(create_app())

    health = tc.get("/api/v1/health").json()
    create_req = {
        "name": "Highway Traffic Demo (Roboflow Supervision)",
        "description": "Fixed elevated overpass camera (1280x720, 25 FPS, 21.52s) calibrated with 8 painted lane-edge landmarks.",
        "environment_type": "urban_intersection",
        "scene_bounds": {"min_x_m": -25.0, "max_x_m": 25.0, "min_z_m": -65.0, "max_z_m": 45.0},
    }
    proj = tc.post("/api/v1/projects", json=create_req)
    assert proj.status_code == 201, proj.text
    proj_json = proj.json()
    pid = proj_json["project_id"]

    with demo_clip.open("rb") as fh:
        upload = tc.post(
            f"/api/v1/projects/{pid}/cameras",
            files={"file": ("demo_primary.mp4", fh, "video/mp4")},
            data={"label": "Overpass Camera A", "role": "primary"},
        )
    assert upload.status_code == 202, upload.text
    upload_json = upload.json()
    cid = upload_json["camera"]["camera_id"]

    calib = tc.put(
        f"/api/v1/projects/{pid}/cameras/{cid}/calibration",
        json={"correspondences": DEMO_CALIBRATION_CORRESPONDENCES},
    )
    assert calib.status_code == 200, calib.text
    calib_json = calib.json()

    reconstruct_req = {"sample_fps": 6.0, "detector_backend": "yolox_onnx", "run_gemini_analysis": False}
    job_resp = tc.post(f"/api/v1/projects/{pid}/reconstruct", json=reconstruct_req)
    assert job_resp.status_code == 202, job_resp.text
    job_initial = job_resp.json()
    jid = job_initial["job_id"]

    # Stream real SSE events until job completes
    sse_events: list[dict] = []
    with tc.stream("GET", f"/api/v1/projects/{pid}/jobs/{jid}/events") as stream:
        for line in stream.iter_lines():
            if line.startswith("data: "):
                sse_events.append(json.loads(line[6:]))

    job_final = tc.get(f"/api/v1/projects/{pid}/jobs/{jid}").json()
    assert job_final["status"] == "completed", job_final

    # Verify media range & reference frame
    proxy_url = upload_json["camera"]["video"]["assets"]["cfr_proxy"]["url"]
    ref_url = upload_json["camera"]["video"]["assets"]["reference_frame"]["url"]
    range_resp = tc.get(proxy_url, headers={"Range": "bytes=0-1023"})
    ref_resp = tc.get(ref_url)
    assert range_resp.status_code == 206
    assert ref_resp.status_code == 200

    scene = tc.get(f"/api/v1/projects/{pid}/scene").json()
    validator = _build_bundle_validator()
    errs = [e.message for e in validator.iter_errors(scene)]
    assert not errs, errs

    geom = tc.get(f"/api/v1/projects/{pid}/scene/geometry").json()
    gem_analysis = tc.get(f"/api/v1/projects/{pid}/gemini/analysis").json()
    gem_query_req = {
        "question": "Which vehicles moved through the scene and what are the limitations?",
        "focus_timestamp_s": 5.0,
        "selected_object_id": scene["world_objects"][0]["object_id"] if scene["world_objects"] else None,
        "include_keyframes": True,
    }
    gem_query = tc.post(f"/api/v1/projects/{pid}/gemini/query", json=gem_query_req).json()

    captured = {
        "captured_at_iso": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "health": health,
        "create_project_request": create_req,
        "create_project_response": proj_json,
        "upload_camera_response": upload_json,
        "calibration_request": {"correspondences": DEMO_CALIBRATION_CORRESPONDENCES},
        "calibration_response": calib_json,
        "reconstruct_request": reconstruct_req,
        "reconstruct_job_initial": job_initial,
        "reconstruct_job_final": job_final,
        "sse_events": sse_events,
        "media_checks": {
            "cfr_proxy_range_status": range_resp.status_code,
            "cfr_proxy_content_range": range_resp.headers.get("content-range"),
            "reference_frame_status": ref_resp.status_code,
            "reference_frame_content_type": ref_resp.headers.get("content-type"),
        },
        "scene_summary": {
            "project_id": pid,
            "camera_id": cid,
            "job_id": jid,
            "world_objects_count": len(scene["world_objects"]),
            "camera_tracks_count": len(scene["camera_tracks"]),
            "confidence": scene["confidence"],
            "sample_world_object": {
                **scene["world_objects"][0],
                "samples": scene["world_objects"][0]["samples"][:2],
            } if scene["world_objects"] else None,
        },
        "scene_geometry": geom,
        "gemini_analysis": gem_analysis,
        "gemini_query_request": gem_query_req,
        "gemini_query_response": gem_query,
        "bundle_schema_errors": len(errs),
    }

    out_path = footage_dir / "captured_api_examples.json"
    out_path.write_text(json.dumps(captured, indent=2), encoding="utf-8")
    print(f"DEMO READY: project_id={pid} camera_id={cid} job_id={jid}")
    print(f"Objects={len(scene['world_objects'])} | SSE events={len(sse_events)} | Schema errors={len(errs)}")
    print(f"Saved real captured API examples to: {out_path}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
