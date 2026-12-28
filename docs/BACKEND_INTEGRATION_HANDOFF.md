# Replay4D — Backend Integration Handoff (Frontend Team)

- **Branch:** `feat/vijay-backend-pipeline`
- **API Base URL:** `http://127.0.0.1:8000`
- **OpenAPI Docs:** `http://127.0.0.1:8000/docs`
- **Contract Status:** Zero breaking changes to `packages/contracts/`, `apps/web/`, or `tests/`. Every captured payload below was produced by the live FastAPI pipeline on real footage (`demo_primary.mp4`) and validated with **0 errors** against Draft 2020-12 `scene_reconstruction_bundle.schema.json`.

---

## 1. Exact Startup Commands (Windows PowerShell)

```powershell
# From repository root (Replay4D/)
Copy-Item .env.example .env   # once; NEVER commit .env

# Install backend + CV + Gemini extras on Python 3.12
uv sync --directory apps/api --python 3.12 --extra dev --extra cv --extra gemini

# Run backend + cross-stack contract parity tests (24/24)
uv run --directory apps/api pytest -v

# Start local FastAPI server
uv run --directory apps/api uvicorn replay4d.main:app --reload --host 127.0.0.1 --port 8000
```

Health check:
```powershell
Invoke-RestMethod http://127.0.0.1:8000/api/v1/health
```

Actual response:
```json
{
  "status": "ok",
  "service": "replay4d-api",
  "schema_version": "1.0.0",
  "api_version": "0.1.0",
  "contracts_available": true,
  "synthetic_fixture_available": true,
  "gemini_status": "unconfigured",
  "detector_backend_default": "yolox_onnx",
  "timestamp_iso": "2026-12-28T09:21:28.035270Z"
}
```

---

## 2. Environment Variable Requirements (`.env` at Repo Root)

| Variable | Required | Default | Notes |
| :--- | :--- | :--- | :--- |
| `API_HOST` | No | `127.0.0.1` | Bind host |
| `API_PORT` | No | `8000` | Bind port |
| `CORS_ORIGINS` | No | `http://localhost:3000,http://127.0.0.1:3000` | Comma-separated frontend origins |
| `DATA_DIR` | No | `./data` | Gitignored runtime project store |
| `DETECTOR_BACKEND_DEFAULT` | No | `yolox_onnx` | Apache-2.0 Megvii YOLOX-s ONNX (`apps/api/weights/`, auto-downloaded) |
| `GEMINI_API_KEY` | For live Gemini | *(empty)* | Backend-only. Leave empty for offline mode (`gemini_status: "unconfigured"`). |
| `GEMINI_MODEL` | No | *(empty)* | Optional override validated against `client.models.list()` |
| `NEXT_PUBLIC_API_BASE_URL` | Frontend | `http://127.0.0.1:8000` | Consumed by `apps/web` |

`apps/api/replay4d/config.py` loads both repo-root `.env` and CWD `.env` automatically.

---

## 3. Complete Endpoint Sequence (Project Creation → Reconstruction → Gemini)

| Step | Method & Path | Expected Status | Purpose |
| :--- | :--- | :--- | :--- |
| 1 | `GET /api/v1/health` | `200` | Confirm API, contracts, fixture, and Gemini configuration status |
| 2 | `POST /api/v1/projects` | `201` | Create real project manifest (`is_synthetic: false`) |
| 3 | `POST /api/v1/projects/{project_id}/cameras` | `202` | Multipart upload video → `ffprobe`, H.264 CFR proxy, reference frame JPEG |
| 4 | `GET /api/v1/projects/{project_id}/cameras/{camera_id}/media/{asset_type}` | `200` / `206` | Serve `source`, `cfr_proxy`, or `reference_frame` (`GET` & `HEAD`, HTTP `Range`) |
| 5 | `PUT /api/v1/projects/{project_id}/cameras/{camera_id}/calibration` | `200` (`422` if degenerate) | Solve planar homography `H` & `H⁻¹` from `>= 4` points (optional inline `sync`) |
| 5b | `PUT /api/v1/projects/{project_id}/cameras/{camera_id}/sync` *(additive)* | `200` | Update Camera B `CameraSyncConfig` offset independently |
| 6 | `POST /api/v1/projects/{project_id}/reconstruct` | `202` (`422` if uncalibrated) | Enqueue background CV job, returns `ProcessingJob` |
| 7 | `GET /api/v1/projects/{project_id}/jobs/{job_id}/events` | `200` (`text/event-stream`) | Stream real `JobProgressEvent` frames until `completed` or `failed` |
| 7b | `GET /api/v1/projects/{project_id}/jobs/{job_id}` | `200` | Poll persisted `ProcessingJob` status |
| 8 | `GET /api/v1/projects/{project_id}/scene` | `200` | Full `SceneReconstructionBundle` (also `/scene/geometry`, `/trajectories`) |
| 8b | `PATCH /api/v1/projects/{project_id}/associations/{association_id}` | `200` | Confirm/reject dual-camera match and re-fuse persisted bundle |
| 9 | `POST /api/v1/projects/{project_id}/gemini/analyze` / `GET .../analysis` / `POST .../query` | `200` | Scene layout/events analysis and evidence-grounded Q&A |

Synthetic fixture (`proj_synthetic_intersection_v1`) remains read-only and active alongside persisted projects on `GET /api/v1/projects` and `GET /api/v1/fixtures/synthetic-intersection`.

---

## 4. Actual Validated Request & Response Examples (`demo_primary.mp4`)

### 4.1 Create Project (`POST /api/v1/projects` → `201`)
Request:
```json
{
  "name": "Highway Traffic Demo (Roboflow Supervision)",
  "description": "Fixed elevated overpass camera (1280x720, 25 FPS, 21.52s) calibrated with 8 painted lane-edge landmarks.",
  "environment_type": "urban_intersection",
  "scene_bounds": {
    "min_x_m": -25.0,
    "max_x_m": 25.0,
    "min_z_m": -65.0,
    "max_z_m": 45.0
  }
}
```
Response:
```json
{
  "schema_version": "1.0.0",
  "project_id": "proj_b54708f6f333",
  "name": "Highway Traffic Demo (Roboflow Supervision)",
  "description": "Fixed elevated overpass camera (1280x720, 25 FPS, 21.52s) calibrated with 8 painted lane-edge landmarks.",
  "environment_type": "urban_intersection",
  "coordinate_system": "world_enu_y_up",
  "units": "meters",
  "scene_bounds": {
    "min_x_m": -25.0,
    "max_x_m": 25.0,
    "min_z_m": -65.0,
    "max_z_m": 45.0
  },
  "is_synthetic": false,
  "synthetic_notice": null,
  "status": "created",
  "camera_ids": [],
  "active_job_id": null,
  "revision_hash": "8bb92e85fc33feb1",
  "created_at_iso": "2026-12-28T09:21:28.045265Z",
  "updated_at_iso": "2026-12-28T09:21:28.045265Z"
}
```

### 4.2 Upload Video (`POST /api/v1/projects/{project_id}/cameras` → `202`)

`curl.exe`:
```powershell
curl.exe -X POST "http://127.0.0.1:8000/api/v1/projects/proj_b54708f6f333/cameras" `
  -F "file=@data/demo_footage/demo_primary.mp4" `
  -F "label=Overpass Camera A" `
  -F "role=primary"
```

Browser `fetch` (`FormData`):
```ts
const form = new FormData();
form.append("file", file);
form.append("label", "Overpass Camera A");
form.append("role", "primary");
const res = await fetch(`${apiBase}/api/v1/projects/${projectId}/cameras`, {
  method: "POST",
  body: form,
});
```

Actual response:
```json
{
  "project_id": "proj_b54708f6f333",
  "camera": {
    "camera_id": "cam_03dfd168eb8d",
    "label": "Overpass Camera A",
    "role": "primary",
    "video": {
      "camera_id": "cam_03dfd168eb8d",
      "original_filename": "demo_primary.mp4",
      "width_px": 1280,
      "height_px": 720,
      "codec_name": "h264",
      "nominal_fps": 25.0,
      "average_fps": 25.0,
      "is_vfr": false,
      "duration_s": 21.52,
      "frame_count": 538,
      "creation_time_iso": null,
      "creation_time_provenance": "unavailable",
      "proxy_fps": 25.0,
      "sample_fps": 8.0,
      "assets": {
        "source": {
          "asset_type": "source",
          "relative_path": "cameras/cam_03dfd168eb8d/source.mp4",
          "url": "/api/v1/projects/proj_b54708f6f333/cameras/cam_03dfd168eb8d/media/source",
          "mime_type": "video/mp4",
          "size_bytes": 3364075
        },
        "cfr_proxy": {
          "asset_type": "cfr_proxy",
          "relative_path": "cameras/cam_03dfd168eb8d/cfr_proxy.mp4",
          "url": "/api/v1/projects/proj_b54708f6f333/cameras/cam_03dfd168eb8d/media/cfr_proxy",
          "mime_type": "video/mp4",
          "size_bytes": 5812029
        },
        "reference_frame": {
          "asset_type": "reference_frame",
          "relative_path": "cameras/cam_03dfd168eb8d/reference_frame.jpg",
          "url": "/api/v1/projects/proj_b54708f6f333/cameras/cam_03dfd168eb8d/media/reference_frame",
          "mime_type": "image/jpeg",
          "size_bytes": 174724
        }
      },
      "provenance": "measured"
    },
    "calibration": {
      "status": "uncalibrated",
      "method": "planar_homography_manual",
      "correspondences": [],
      "homography_img_to_world": null,
      "homography_world_to_img": null,
      "reprojection_rmse_m": null,
      "reprojection_rmse_px": null,
      "calibration_grade": "unavailable",
      "estimated_pose": null,
      "provenance": "unavailable"
    },
    "sync": {
      "is_master": true,
      "sync_offset_s": 0.0,
      "sync_method": "master_reference",
      "anchor_camera_time_s": 0.0,
      "anchor_master_time_s": 0.0,
      "estimated_sync_error_s": 0.0,
      "provenance": "measured"
    }
  },
  "job": {
    "job_id": "job_40f8e69952b1",
    "project_id": "proj_b54708f6f333",
    "job_type": "ingest",
    "status": "completed",
    "stage": "completed",
    "progress_pct": 100.0,
    "message": "Ingested 'demo_primary.mp4' (1280x720, 21.52s, proxy 25 FPS).",
    "error_detail": null,
    "created_at_iso": "2026-12-28T09:21:28.103553Z",
    "updated_at_iso": "2026-12-28T09:21:30.400091Z"
  }
}
```

### 4.3 Calibration (`PUT /api/v1/projects/{project_id}/cameras/{camera_id}/calibration` → `200`)
Actual 8-point request (sub-pixel painted road-line landmarks on `1280×720` frame):
```json
{
  "correspondences": [
    { "point_id": "pt_1", "label": "Far-left outer edge",   "image_point": { "u_px": 433.5,  "v_px": 300.0, "u_norm": 0.33867, "v_norm": 0.41667 }, "world_point": { "x": -15.1, "z": -35.0 }, "world_point_provenance": "estimated" },
    { "point_id": "pt_2", "label": "Far-left median edge",  "image_point": { "u_px": 560.5,  "v_px": 300.0, "u_norm": 0.43789, "v_norm": 0.41667 }, "world_point": { "x": -3.9,  "z": -35.0 }, "world_point_provenance": "estimated" },
    { "point_id": "pt_3", "label": "Far-right median edge", "image_point": { "u_px": 649.5,  "v_px": 300.0, "u_norm": 0.50742, "v_norm": 0.41667 }, "world_point": { "x": 3.9,   "z": -35.0 }, "world_point_provenance": "estimated" },
    { "point_id": "pt_4", "label": "Far-right outer edge",  "image_point": { "u_px": 773.0,  "v_px": 300.0, "u_norm": 0.60391, "v_norm": 0.41667 }, "world_point": { "x": 15.1,  "z": -35.0 }, "world_point_provenance": "estimated" },
    { "point_id": "pt_5", "label": "Near-left outer edge",  "image_point": { "u_px": 215.5,  "v_px": 540.0, "u_norm": 0.16836, "v_norm": 0.75    }, "world_point": { "x": -15.1, "z": 15.0  }, "world_point_provenance": "estimated" },
    { "point_id": "pt_6", "label": "Near-left median edge", "image_point": { "u_px": 572.5,  "v_px": 540.0, "u_norm": 0.44727, "v_norm": 0.75    }, "world_point": { "x": -3.9,  "z": 15.0  }, "world_point_provenance": "estimated" },
    { "point_id": "pt_7", "label": "Near-right median edge","image_point": { "u_px": 822.5,  "v_px": 540.0, "u_norm": 0.64258, "v_norm": 0.75    }, "world_point": { "x": 3.9,   "z": 15.0  }, "world_point_provenance": "estimated" },
    { "point_id": "pt_8", "label": "Near-right outer edge", "image_point": { "u_px": 1176.0, "v_px": 540.0, "u_norm": 0.91875, "v_norm": 0.75    }, "world_point": { "x": 15.1,  "z": 15.0  }, "world_point_provenance": "estimated" }
  ]
}
```
Actual key response fields (`8/8` inliers):
```json
{
  "status": "calibrated",
  "method": "planar_homography_manual",
  "reprojection_rmse_m": 0.0637,
  "reprojection_rmse_px": 0.907,
  "calibration_grade": "good",
  "homography_img_to_world": [
    [0.06932197272361183, -0.02676389259037461, -33.856015277077454],
    [4.4182837002043146e-05, 0.25160712430292764, -102.81105063493963],
    [-4.418515853989044e-06, 0.005942444515550515, -1.0]
  ],
  "homography_world_to_img": [
    [14.460193653844742, -9.172940095509873, 453.51507137666766],
    [0.020058218648435162, -2.795589569007977, 286.73840937679586],
    [5.5302256487841864e-05, -0.016572105120841982, 0.7019232246659184]
  ],
  "estimated_pose": {
    "position_m": { "x": -2.993, "y": 8.813, "z": 42.357 },
    "rotation_euler_rad": { "x": -0.1644, "y": -0.0665, "z": 0.0028 },
    "fov_vertical_deg": 34.71,
    "intrinsics_calibrated": false,
    "provenance": "estimated"
  },
  "provenance": "estimated"
}
```
> **Note:** Always normalize/project using the full `3×3` matrix (`w = H[2,0]*x + H[2,1]*y + H[2,2]`). `H[2,2]` can legitimately be `-1.0` because the backend guarantees positive `w` on the road-plane inliers rather than forcing `H[2,2] = +1.0`.

### 4.4 Start Reconstruction & SSE Stream (`POST .../reconstruct` → `202`, `GET .../events`)
Request:
```json
{ "sample_fps": 6.0, "detector_backend": "yolox_onnx", "run_gemini_analysis": false }
```
Actual SSE `data:` frames captured from `GET /api/v1/projects/proj_b54708f6f333/jobs/job_54090f53ac0f/events` (`31` total events emitted):
```text
data: {"job_id":"job_54090f53ac0f","stage":"queued","progress_pct":0.0,"message":"Reconstruction job queued.","timestamp_iso":"2026-12-28T09:21:30.555120Z"}
data: {"job_id":"job_54090f53ac0f","stage":"media_ingest","progress_pct":5.0,"message":"Loading 1 calibrated camera(s)...","timestamp_iso":"2026-12-28T09:21:30.594138Z"}
data: {"job_id":"job_54090f53ac0f","stage":"detect_and_track","progress_pct":10.0,"message":"Detecting and tracking objects in Overpass Camera A (yolox_onnx)...","timestamp_iso":"2026-12-28T09:21:30.993718Z"}
data: {"job_id":"job_54090f53ac0f","stage":"detect_and_track","progress_pct":35.6,"message":"Overpass Camera A: processed 60 sampled frames...","timestamp_iso":"2026-12-28T09:21:43.710346Z"}
data: {"job_id":"job_54090f53ac0f","stage":"project_and_smooth","progress_pct":80.0,"message":"Projecting 10 track(s) from Overpass Camera A onto ground plane...","timestamp_iso":"2026-12-28T09:21:56.894482Z"}
data: {"job_id":"job_54090f53ac0f","stage":"scene_geometry","progress_pct":88.0,"message":"Building parametric static scene geometry and timeline...","timestamp_iso":"2026-12-28T09:21:57.023785Z"}
data: {"job_id":"job_54090f53ac0f","stage":"completed","progress_pct":100.0,"message":"Reconstruction completed: 10 tracked object(s) across 129 sampled frame(s).","timestamp_iso":"2026-12-28T09:21:57.114832Z"}
```

### 4.5 Sample Real Reconstructed `WorldObject` (`GET .../scene`)
```json
{
  "object_id": "obj_001",
  "display_label": "Car #1",
  "class_name": "car",
  "subtype": null,
  "dominant_color_hex": "#4A434F",
  "appearance_provenance": "inferred",
  "dimensions_m": { "length_m": 4.5, "width_m": 1.85, "height_m": 1.5, "provenance": "inferred" },
  "source_track_ids": ["trk_cam_03dfd168eb8d_001"],
  "association_id": null,
  "first_seen_s": 0.0,
  "last_seen_s": 7.52,
  "max_speed_mps": 12.1575,
  "mean_uncertainty_m": 1.9672,
  "samples": [
    {
      "scene_time_s": 0.0,
      "position": { "x": 12.3001, "y": 0.0, "z": 11.5472 },
      "velocity_mps": { "x": 0.0397, "y": 0.0, "z": -11.7541 },
      "speed_mps": 11.7542,
      "yaw_rad": 3.13822,
      "yaw_provenance": "estimated",
      "position_uncertainty_m": 0.3326,
      "active_camera_ids": ["cam_03dfd168eb8d"],
      "interpolation_mode": "smoothed",
      "provenance": "estimated"
    },
    {
      "scene_time_s": 0.2,
      "position": { "x": 12.3084, "y": 0.0, "z": 9.1857 },
      "velocity_mps": { "x": 0.0432, "y": 0.0, "z": -11.8608 },
      "speed_mps": 11.8609,
      "yaw_rad": 3.13795,
      "yaw_provenance": "estimated",
      "position_uncertainty_m": 0.3755,
      "active_camera_ids": ["cam_03dfd168eb8d"],
      "interpolation_mode": "smoothed",
      "provenance": "estimated"
    }
  ],
  "provenance": "estimated"
}
```

### 4.6 Gemini Analysis & Query (Actual Captured Offline/Unconfigured Responses)
> **Live verification status:** `GEMINI_API_KEY` is currently unset in this workstation's `.env`, so the payloads below are the **exact offline/unavailable responses** returned by the live FastAPI routes. Live Gemini testing is NOT claimed complete; run `apps/api/scripts/verify_live_gemini.py` after adding `GEMINI_API_KEY` to `.env`.

`GET /api/v1/projects/proj_b54708f6f333/gemini/analysis`:
```json
{
  "status": "unavailable",
  "unavailable_reason": "GEMINI_API_KEY is not configured; deterministic reconstruction completed offline.",
  "model_info": null,
  "scene_summary": null,
  "environment_observations": [],
  "events": [],
  "limitations_note": null,
  "generated_at_iso": null,
  "cache_key": null,
  "provenance": "unavailable"
}
```

`POST /api/v1/projects/proj_b54708f6f333/gemini/query` request / response:
```json
{
  "query_id": "qry_1e87dda24e7e",
  "question": "Which vehicles moved through the scene and what are the limitations?",
  "answer": "Gemini scene Q&A is unavailable because GEMINI_API_KEY is not configured.",
  "confidence_level": "unavailable",
  "uncertainty_note": "Configure GEMINI_API_KEY in the backend .env file to enable live Q&A.",
  "evidence_refs": [],
  "suggested_focus_timestamp_s": null,
  "suggested_object_ids": [],
  "model_info": null,
  "provenance": "unavailable"
}
```

---

## 5. Coordinate System, Sync & Media URL Conventions

- **World coordinates (`world_enu_y_up`):** Right-handed meters. `+X` right, `+Y` up (road surface `Y = 0.0`), `+Z` forward-depth.
- **Heading (`yaw_rad`):** `atan2(vx, vz)` matching Three.js `Object3D.rotation.y` directly (`0` faces `+Z`, `±π` faces `-Z`).
- **Image coordinates:** Top-left `(0, 0)`, `+u` right, `+v` down. Always submit both pixel (`u_px, v_px`) and normalized (`u_norm, v_norm` in `[0, 1]`) coordinates.
- **Temporal sync:** `scene_time_s = camera_time_s + sync_offset_s`. First uploaded camera defaults to `is_master: true`, `sync_offset_s: 0.0`. Update Camera B offset via `PUT /api/v1/projects/{id}/cameras/{cam_b}/sync` or inline in `PUT .../calibration`.
- **Media URLs:** All `VideoAssets.*.url` values are backend-relative paths (`/api/v1/projects/{pid}/cameras/{cid}/media/{asset_type}`). Prefix with `NEXT_PUBLIC_API_BASE_URL`. Verified `cfr_proxy` returns `206 Partial Content` (`Content-Range: bytes 0-1023/5812029`) and `reference_frame` returns `200 image/jpeg`.

---

## 6. Known Limitations & Media Licensing

1. **Live Gemini verification blocked on missing API key:** `GEMINI_API_KEY` is unset in `.env`. Mocked `google-genai` tests (including `replay4d-gemini-v2` six-lane highway `RoadArm` layout refinement) pass (`25/25` total pytest suite), and `apps/api/scripts/verify_live_gemini.py` fails closed (non-zero exit) until a real key is supplied.
2. **Source video redistribution license (`vehicles.mp4`) vs. MIT repo license:** While `roboflow/supervision` code is **MIT-licensed**, `docs/assets.md`, `supervision/assets/list.py`, `downloader.py`, and `ffprobe` metadata (`encoder=Lavf58.76.100`, no copyright/license tags) do **not** declare a standalone redistribution license for the externally hosted CDN file `https://media.roboflow.com/supervision/video-examples/vehicles.mp4`. Use it for **ephemeral local testing/demo only** (gitignored `data/demo_footage/`); **do not commit or redistribute** the MP4. For public redistribution or commercial use, swap in explicitly licensed footage (e.g., OpenCV `vtest.avi` **Apache-2.0**, Intel `sample-videos` **CC-BY 4.0**, or verified CC0/self-recorded clips).
3. **Synchronized dual-camera open footage unavailable without portal gating:** Open synchronized multi-camera intersection datasets checked (COSMOS `cosmos-intersection-video-v1`, NVIDIA AI City / CityFlow) sit behind portal reCAPTCHA or registration forms. Unrelated clips are **never** misrepresented as synchronized dual-camera views. Multi-camera fusion (`cv/fusion.py`) is verified via synthetic ground-truth + live API endpoint tests (`test_multicamera_fusion.py`).
4. **Parametric road width vs highway scene:** `urban_intersection` defaults to `9.0 m` wide cross-arms centered in `scene_bounds`, so highway vehicles at `x = ±12.3 m` appear outside the narrow default intersection cross until Gemini layout refinement (`suggested_road_arms`, `layout_source="gemini_refined"`) or custom lane geometry replaces them.
5. **Estimated metric scale on demo clip:** The 8 painted lane-edge landmarks use standard estimated carriageway dimensions (`50 m` longitudinal span), not physical tape/survey ground truth. Reprojection RMSE (`0.0637 m`) reflects planar self-consistency of those landmarks.
6. **CPU inference speed:** YOLOX-s ONNX runs at ~4.5–6.5 FPS on CPU (`129` frames in ~`26.6 s` for `demo_primary.mp4`).

---

## 7. Reproducible Demo Instructions

```powershell
# 1. Download demo footage (MIT repo asset) + run full API & SSE capture into data/
uv run --directory apps/api python scripts/prepare_demo.py

# 2. (Once GEMINI_API_KEY is added to Replay4D/.env) Verify live Gemini end-to-end
uv run --directory apps/api python scripts/verify_live_gemini.py `
  --data-dir data `
  --project-id <printed_project_id> `
  --out data/demo_footage/live_gemini_verified.json

# 3. Serve backend so apps/web can immediately load the reconstructed real project
uv run --directory apps/api uvicorn replay4d.main:app --reload --host 127.0.0.1 --port 8000
```
