# Replay4D Backend Implementation Report

This document records verified Milestone A, B, and C backend implementation details, real-video benchmark measurements, model/footage licensing, API notes for frontend integration, and transparent AI assistance attribution.

---

## Milestone A — Real Single-Camera Video Reconstruction Pipeline

### Architecture Summary (`apps/api/replay4d/`)
- **Storage (`storage/project_store.py`)**: Atomic local filesystem persistence under gitignored `data/projects/<project_id>/` (`manifest.json`, `cameras/<camera_id>/config.json`, `source.*`, `cfr_proxy.mp4`, `reference_frame.jpg`, `jobs/<job_id>.json`, `scene_bundle.json`, `gemini_cache/`). Strict ID validation and filename sanitization prevent path traversal.
- **Media (`media/ffprobe.py`, `media/proxy.py`, `media/range_streaming.py`)**: Real `ffprobe` metadata extraction (resolution, codec, nominal/average FPS, VFR detection, duration, frame count, optional `creation_time`), FFmpeg H.264 CFR faststart proxy transcoding (`-g 15`, `yuv420p`, max width `1280px`), reference frame JPEG extraction, deterministic `sample_fps` frame sampling, and HTTP `Range` (`206 Partial Content`, `HEAD`, `416`) streaming.
- **Detector (`cv/detector.py`, `cv/weights.py`)**: Pluggable `DetectorBackend` protocol with CPU-only `YoloxOnnxDetector` using official Megvii **YOLOX-s ONNX** (`yolox_s.onnx`, **Apache-2.0**, `35,858,002` bytes, SHA-256 `c5c2d13e59ae883e6af3b45daea64af4833a4951c92d116ec270d9ddbe998063`). Weights are downloaded on demand into gitignored `apps/api/weights/`.
- **Tracker (`cv/tracker.py`)**: Lightweight MIT-clean pure NumPy + SciPy `ByteTrackTracker` with 2D constant-velocity Kalman prediction, two-stage high/low-confidence IoU Hungarian matching (including Stage 2 recovery for lost tracks), class-family gating, confidence-weighted majority class stabilization (`inferred`), and median central-crop dominant color estimation (`inferred`).
- **Calibration & Projection (`cv/calibration.py`, `cv/projection.py`)**: Manual `>= 4` non-collinear correspondence validation (image/world polygon area + collinearity checks), OpenCV planar homography (`DLT` for 4 points, `RANSAC` + refinement for 5+ points), per-point residuals and aggregate RMSE (`m`/`px`), approximate `solvePnP` camera pose (`estimated` or `None`), bottom-center ground projection with horizon rejection, first-order Jacobian spatial uncertainty propagation (floor `0.15 m`), physical speed outlier gate, constant-velocity Kalman + RTS backward smoothing, anti-jitter heading (`yaw_rad = atan2(vx, vz)`), and nominal class `ObjectDimensions3D` (`provenance = "inferred"` matching canonical contract).
- **Scene Builder & Jobs (`scene/builder.py`, `jobs/manager.py`)**: Parametric static scene geometry scaled to `scene_bounds`, occlusion-respecting timeline spans (`max_interpolation_gap_s` enforced with zero extrapolation), confidence report with real warnings and non-forensic disclaimer, and background thread job runner with persisted `ProcessingJob` state and SSE progress streaming (`/jobs/{job_id}/events`).

### Verified Real-Video Checkpoints (CPU-only, Windows 11, Python 3.12.10)

| Clip | Source & License | Resolution / FPS / Duration | Timing (Total / Reconstruct) | Sampled Frames | Confirmed Tracks / World Objects | Classes | Calibration RMSE (note) | Mean / P95 Uncertainty | JSON Schema Errors | Endpoint Pattern |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `vtest_12s.mp4` | 12 s H.264 trim from [opencv/opencv `samples/data/vtest.avi`](https://raw.githubusercontent.com/opencv/opencv/master/samples/data/vtest.avi) (`LICENSE`: **Apache-2.0**) | `768×576`, `10.0 FPS`, `12.0 s` (`proxy_fps=10.0`) | `9.42 s` / `8.79 s` | `60` (`5.0 FPS`) | `15` / `15` | `person: 11`, `car: 3`, `truck: 1` | `0.0 m` (exact 4-pt DLT; estimated planar landmarks) | `0.4041 m` / `0.5248 m` (`moderate`) | `0` | `GET /api/v1/projects/{project_id}/scene` |
| `car-detection.mp4` | [intel-iot-devkit/sample-videos `car-detection.mp4`](https://raw.githubusercontent.com/intel-iot-devkit/sample-videos/master/car-detection.mp4) (`LICENSE`: **CC-BY 4.0**) | `768×432`, `12.5 FPS`, `30.16 s` (`proxy_fps=12.0`) | `22.11 s` / `20.78 s` | `152` (`5.0 FPS`) | `5` / `5` | `car: 5` | `0.0 m` (exact 4-pt DLT; estimated planar landmarks) | `0.4898 m` / `0.7704 m` (`moderate`) | `0` | `GET /api/v1/projects/{project_id}/scene` |

Sample tracked object from `vtest_12s.mp4`: `obj_001` (`Pedestrian #1`, `[0.0s..1.6s]`, `9` samples, `max_speed_mps = 2.753 m/s`).
Both clips verified `206 Partial Content` on `cfr_proxy` `Range` requests and `200 OK` on `reference_frame` JPEG.

### Calibration Requirements & New Media Endpoint
- `PUT /api/v1/projects/{project_id}/cameras/{camera_id}/calibration` requires `>= 4` non-collinear correspondences spanning normalized image area `>= 0.005` and world ground area `>= 4.0 m²`. Degenerate/collinear sets return HTTP `422` (`INVALID_CALIBRATION`).
- New media streaming route (compatible with canonical `MediaAssetRef.url` paths):
  - `GET /api/v1/projects/{project_id}/cameras/{camera_id}/media/{asset_type}` (`source` | `cfr_proxy` | `reference_frame`) with `HEAD` and HTTP `Range` (`206`) support.

### Known Limitations
- Planar homography assumes a flat ground surface (`Y = 0`); slopes and oblique tall-vehicle bboxes introduce height-dependent ground contact bias.
- Exact 4-point DLT always yields `0.0 m` residual on the 4 anchor points; use `>= 5` landmarks for non-zero RANSAC validation RMSE.
- Smoke-test world coordinates above are estimated quadrilateral dimensions for automated end-to-end validation, not physically surveyed ground truth.
- `ObjectDimensions3D` keeps canonical contract `provenance = "inferred"` (nominal class prior) to preserve cross-stack schema parity with `packages/contracts/`.
- CPU-only YOLOX-s runs at ~6–7 FPS at `640×640` on this laptop; use `sample_fps = 5–8` for fast hackathon turnaround.
- Demo videos (`data/`) and ONNX weights (`apps/api/weights/`) are gitignored and never committed.

### Contract Notes for Frontend (No Breaking Changes Made)
- No modifications were made to `packages/contracts/`, `apps/web/`, `tests/`, or root config files.
- Canonical `SceneReconstructionBundle` validated with **0 errors** against Draft 2020-12 JSON Schema for both real-video projects.

---

## Milestone B — Gemini Runtime Intelligence (`google-genai`)

### Architecture Summary (`apps/api/replay4d/gemini/`)
- **SDK**: Official `google-genai` (`1.75.0`) installed via `uv sync --extra gemini`. Never uses deprecated `google-generativeai`.
- **Dynamic Model Discovery (`model_registry.py`)**: Calls `client.models.list()` at runtime, filters multimodal `generateContent` Gemini models (excluding embedding/imagen/veo/tts/audio/live/aqa models), selects newest stable Flash (interactive) or Pro (deep) tier, or validates `GEMINI_MODEL` override against the live catalog. Zero hardcoded unverified model IDs.
- **Context Packaging (`context_builder.py`)**: Extracts downsampled JPEG keyframes (`max 1024 px`, quality `82`), renders calibrated metric ground-grid overlay (`4 m` spacing) for spatial layout grounding, and builds a compact deterministic trajectory digest (entry/exit quadrants, turn class, mean/max speed, stop intervals, pairwise close-proximity encounters `<= 6.0 m`).
- **Scene Analysis & Layout Refinement (`analyzer.py`)**: Structured JSON generation via `GenerateContentConfig(response_mime_type="application/json", response_schema=..., temperature=0.2)` with bounded retry/backoff on transient `429`/`5xx` and single schema-repair retry. Produces `SceneEventAnnotation[]`, scene summary, observations, and safe `inferred` static props clamped outside active road lanes (`layout_source="gemini_refined"`). Disk cached by `sha256(prompt_version + revision_hash + model_id + layout_flag)`.
- **Natural-Language Q&A (`qa.py`)**: Grounded Q&A referencing real timestamps, cameras, and `object_id`s with explicit `uncertainty_note`.
- **Referential Integrity Validator (`validator.py`)**: Verifies every cited `object_id`, `track_id`, and `camera_id` exists in the real `SceneReconstructionBundle`, strips ungrounded IDs with audit note, clamps timestamps to `[0.0, duration_s]`, enforces `provenance = "inferred"`, and never mutates deterministic `WorldObject.samples`.
- **Routes (`routes/gemini.py`)**: `GET /api/v1/projects/{id}/gemini/analysis`, `POST /api/v1/projects/{id}/gemini/analyze`, `POST /api/v1/projects/{id}/gemini/query`.
- **Live Key Status**: `GEMINI_API_KEY` is **not** configured in this local machine's `.env` yet; graceful offline degradation (`status="unavailable"`) and all mocked `google-genai` integration tests pass (`20/20`). Drop the workshop key into gitignored `.env` (`GEMINI_API_KEY=...`) to run live inference immediately without code changes.

---

## Milestone C — Synchronized Multi-Camera Reconstruction

### Architecture Summary (`apps/api/replay4d/cv/fusion.py`)
- **Manual Temporal Sync Endpoint (`routes/cameras.py`)**: `PUT /api/v1/projects/{id}/cameras/{camera_id}/sync` (accepting `CameraSyncConfig`) aligns Camera B's local clock into unified `scene_time_s` (`sync_offset_s`). Sync updates are also accepted inline on `PUT .../calibration`.
- **Cross-Camera Track Association (`cv/fusion.py`)**: Class-family gating (`light_vehicle`, `heavy_vehicle`, `two_wheeler`, `pedestrian`), temporal overlap requirement (`>= 0.5 s`), median ground-plane distance and velocity cosine similarity scoring, hard outlier gates (`d_med > 4.5 m` or opposing velocity `cos_v < 0.0`), and Hungarian bipartite matching (`scipy.optimize.linear_sum_assignment`).
- **Inverse-Variance Spatial Fusion**: Confident matches (`d_med <= 1.5 m`, `cos_v >= 0.7`) are fused at overlapping timestamps via `w_c = 1 / σ_c²`, strictly reducing uncertainty vs grazing single-camera views while preserving single-camera observations outside overlap windows (`active_camera_ids` per sample, zero extrapolation across occlusions).
- **Review & Override Endpoint (`routes/reconstruction.py`)**: Ambiguous matches (`1.5 m < d_med <= 4.5 m`) are emitted as `needs_review` with `AMBIGUOUS_CROSS_CAM_MATCH` warning. `PATCH /api/v1/projects/{id}/associations/{association_id}` applies user `confirmed` / `rejected` overrides and updates the persisted bundle, timeline, and `dual_camera_coverage_ratio`.

---

## Verification & Demo Preparation (`feat/vijay-backend-pipeline`)

### Primary Demo Footage Selection & Separate Media Licensing Audit
- **Primary Clip (`data/demo_footage/demo_primary.mp4`, gitignored):** `1280×720` H.264 `25.00 FPS` `21.52 s` downscale of `vehicles.mp4` (`3840×2160` 4K, `35.3 MB`) referenced by [`roboflow/supervision`](https://github.com/roboflow/supervision) (`https://media.roboflow.com/supervision/video-examples/vehicles.mp4`).
  - Camera stillness check (sparse LK optical flow median shift): **`1.03 px`** (fixed elevated overpass view, clear daylight, 6 crisp painted lanes, cars + box trucks).
  - **Media Asset License vs. Repository Code License:** Inspection of `roboflow/supervision` (`docs/assets.md`, `supervision/assets/list.py`, `supervision/assets/downloader.py`) and `ffprobe` container metadata (`major_brand=isom`, `encoder=Lavf58.76.100`, **no embedded copyright/license tags**) confirms that the **MIT License covers only the `roboflow/supervision` source code**, NOT an explicit standalone redistribution license for the externally hosted CDN MP4 binary.
  - **Redistribution & Demo Policy:** Treat `vehicles.mp4` as **ephemeral local download/testing only** via `scripts/prepare_demo.py` into gitignored `data/demo_footage/`. **Never commit or redistribute `vehicles.mp4` in Git or public artifacts.** For public redistribution or commercial use, substitute explicitly licensed footage (e.g., OpenCV `vtest.avi` under **Apache-2.0**, Intel `sample-videos` under **CC-BY 4.0**, or verified CC0/self-recorded clips).
  - Rejected candidates after visual & stillness inspection: `Jane_M._Byrne_Interchange_Traffic.webm` (moving aerial drone, `67.58 px` shift, multi-level highway overpass violating planar `Y=0`), `Tirana_traffic_lights.webm` (eye-level camera, `12.51 px` shift), `car-detection.mp4` (moving camera, `72.53 px` shift).
  - Secondary urban pedestrian + vehicle test clip retained: `vtest_12s.mp4` (OpenCV **Apache-2.0**, `0.04 px` tripod shift).
- **Multi-Camera Open Footage Limitation:** Public synchronized multi-camera intersection datasets investigated (`COSMOS cosmos-intersection-video-v1`, NVIDIA AI City / CityFlow) require portal reCAPTCHA or registration forms. No portal gate was bypassed, and unrelated videos are never paired as synchronized views.

### Reconstruction Accuracy Audit & Fixes Applied
1. **Perspective Homography Sign Fix (`cv/calibration.py`):** Dividing `H` by `H[2,2]` when the vanishing line put the origin opposite the road negated `H`, giving `w < 0` on every real vehicle and dropping all 12 tracks (`world_objects=0`). Fixed by flipping `H = -H` whenever `median(w_inliers) < 0`. Result on `demo_primary.mp4`: **`0 -> 10` clean persistent `WorldObject`s** (`8 car`, `2 truck`).
2. **Family-Aware NMS (`cv/detector.py`):** Grouped `{car, bus, truck}` and `{bicycle, motorcycle}` during NMS suppression so overlapping cross-class boxes cannot spawn duplicate tracks. Result: **`0` duplicate overlapping tracks (`< 2.2 m`)**.
3. **Windows/OneDrive Atomic Write Retry (`storage/project_store.py`):** Added bounded `PermissionError` retry around `os.replace()` to eliminate transient `WinError 5` crashes during concurrent SSE job polling.
4. **Verified Metrics on `demo_primary.mp4` (`sample_fps=6.0`, `yolox_onnx` CPU):**
   - Calibration (`8/8` inliers, sub-pixel painted lane lines): `grade=good`, `rmse_m=0.0637 m`, `rmse_px=0.907 px`, estimated overpass camera `y=8.813 m`.
   - Tracking: `129` sampled frames in `26.56 s` (job wall-clock), `10` world objects, `0` short tracks (`<4` samples), `0` yaw flips (`>45°/step`), `0` duplicate tracks, `mean_jitter_2nd_diff_rms = 0.5211 m`, `mean_unc = 1.37 m`, `p95_unc = 3.6085 m`, `31` SSE events captured, **0 Draft 2020-12 JSON Schema errors**.
   - Longest continuous track: `truck` tracked **`13.68 s` / `82` frames**.

### Gemini Road-Layout Refinement (`replay4d-gemini-v2`) & Live Verification Status
- **RoadArm Layout Refinement (`gemini/analyzer.py`, `gemini/validator.py`):** Upgraded scene analysis schema to include `suggested_road_arms` so Gemini can infer the actual road layout (e.g., a 2-arm divided 6-lane highway corridor, `lanes_inbound=3`, `lanes_outbound=3`, `has_crosswalk=false`) instead of keeping the default 4-way `urban_intersection` parametric cross. `apply_inferred_layout_safely` clamps arm bounds, tags every arm `provenance="inferred"`, places props outside the updated carriageway half-width, sets `layout_source="gemini_refined"`, and never mutates deterministic `WorldObject.samples`. Verified via unit + Draft 2020-12 schema test (`25/25` pytest suite).
- **Live Verification Status (`BLOCKED`):** `GEMINI_API_KEY` is still **empty** in `Replay4D/.env` and environment variables. [verify_live_gemini.py](../apps/api/scripts/verify_live_gemini.py) checks trajectory immutability (`bundle.world_objects == original_objects`), compares before/after `StaticSceneGeometry`, evaluates `highway_6lane_inferred`, and fails closed (non-zero exit) when no key is set. Never treats mocked/offline output as live verification.
- See [BACKEND_INTEGRATION_HANDOFF.md](BACKEND_INTEGRATION_HANDOFF.md) for exact startup commands, captured API/SSE payloads, and reproducible demo instructions.

---

## AI Assistance Attribution

- **Vijay Kumar Amani** directed architecture priorities, branch discipline, ownership boundaries, and milestone verification.
- AI coding assistance (Antigravity) assisted in drafting backend modules, unit/integration tests, and running real-video verification commands on the local Windows workstation. All Git commits preserve human-only authorship (`Vijaykumar5623 <vijay799525@gmail.com>`) without AI `Co-authored-by:` trailers.
