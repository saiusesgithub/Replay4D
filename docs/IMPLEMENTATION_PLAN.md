# Incremental Implementation Plan — Replay4D

Following the `incremental-implementation` workflow, Replay4D is built in **5 thin, verifiable phases**. Every phase leaves the monorepo compilable, tested, and demonstrable, with **single-camera reconstruction working end-to-end before multi-camera fusion is added**.

---

## Phase Overview & Timeline Discipline

| Phase | Core Deliverable | Parallelizable Workstreams |
| :--- | :--- | :--- |
| **Phase 0** *(Done)* | Architecture, algorithms, canonical data contracts, UI spec, ADR log, Git checkpoint | Documentation only |
| **Phase 1** | Monorepo scaffold, canonical contracts (`packages/contracts`), labeled synthetic fixture, FastAPI skeleton, Next.js + R3F workstation playing synthetic intersection scene | Contracts + Backend Skeleton + 3D Workstation Shell |
| **Phase 2** | **Single-camera end-to-end real video pipeline:** FFmpeg ingest, manual 4+ point calibration UI + homography RMSE + grid overlay, CPU detector + MIT ByteTrack, world projection/smoothing, synced HTML5 video monitor + 2D/3D selection | Media/CV Pipeline + Calibration UI + Synced Video Monitor |
| **Phase 3** | **Multi-camera extension (2 fixed cameras):** Camera B ingest/calibration, manual clock sync UI (+ cross-correlation suggestion), geometric Hungarian association, inverse-variance fusion, dual-cam monitor & frustums | Fusion Engine + Sync UI + Dual-Cam Viewport |
| **Phase 4** | **Gemini runtime integration (`google-genai`):** dynamic `models.list()` discovery, semantic layout/props, ambiguous cross-cam visual assist, event annotations, evidence-cited NL Q&A, referential integrity validator, caching | Backend Gemini Service + Analyst Panel UI |
| **Phase 5** | Visual & low-poly polish, comprehensive Pytest/Vitest/Playwright/DevTools QA pass, Docker Compose verification, real-footage demo packaging, optional Cloud Run deployment (if approved) | Asset Polish + E2E QA + Packaging |

---

## Phase 1: Monorepo Scaffold, Contracts & Synthetic Vertical Slice

### Scope
1. Create monorepo structure (`packages/contracts`, `apps/api`, `apps/web`, `.gitignore`, `.env.example`, `scripts/`).
2. Implement all 11 canonical schemas in `packages/contracts/schemas/` and `@replay4d/contracts` (TypeScript + Zod) plus mirrored Pydantic v2 models in `apps/api/replay4d/models/`.
3. Author one deterministic labeled synthetic intersection fixture (`synthetic_intersection_single_cam.json`, `is_synthetic: true`) with realistic turns, stops, and pedestrian crossing.
4. Implement FastAPI base server (`GET /api/v1/health`, `GET/POST /api/v1/projects`, `GET /api/v1/projects/{id}/scene`) with local disk `ProjectStore`.
5. Implement Next.js + Tailwind + R3F workstation shell (dark graphite Resolve/Blender theme, 3D low-poly intersection + animated vehicles/pedestrians via deterministic Hermite/slerp interpolation, bottom NLE timeline with Play/Pause/Scrub/Speed, Camera presets `Orbit/Top/Persp/Follow`, Scene Outliner + Inspector with provenance tags, and synthetic-fixture banner).

### Acceptance Criteria (Phase 1)
- [ ] `packages/contracts` JSON Schemas, Zod types, and Pydantic v2 models pass round-trip parity tests (`pytest` + `vitest`).
- [ ] Starting FastAPI (`uvicorn`) and Next.js (`pnpm dev`) locally opens the workstation directly with zero console errors.
- [ ] Loading the labeled synthetic intersection fixture renders low-poly intersection roads, crosswalks, vehicles, and pedestrians animating smoothly at `>= 45 FPS`, displaying the mandatory `Synthetic test fixture` banner.
- [ ] Timeline scrubbing, Play/Pause (`Space`), playback speed (`0.25x–2x`), camera presets (`Orbit/Top/Persp/Follow`), and object selection in 3D/Outliner all synchronize accurately.
- [ ] `tsc --noEmit`, `vitest`, `next build`, and `pytest` all pass cleanly.

---

## Phase 2: Single-Camera End-to-End Real Video Pipeline

### Scope
1. **Media Service (`apps/api/replay4d/media/`):** `ffprobe` metadata inspector, VFR detection, FFmpeg CFR H.264 proxy transcode (`-g 15`, HTTP Range streaming), reference frame extraction, configurable `sample_fps` frame sampler.
2. **Calibration Engine & UI:**
   - Backend `PUT /api/v1/projects/{id}/cameras/{camId}/calibration`: collinearity validation, OpenCV homography (`DLT`/`RANSAC+LM`), per-point residual & aggregate RMSE (`m` and `px`), approximate `solvePnP` pose (`estimated` / `unavailable`).
   - Frontend **Setup & Calibrate** view: click 4+ points on reference image & top-down metric grid, inspect live projected wireframe grid overlaid on camera frame, view RMSE grade.
3. **CPU-Viable CV Pipeline (`apps/api/replay4d/cv/`):**
   - Pluggable `DetectorBackend` (ONNX Runtime Apache-2.0 detector default, optional Ultralytics adapter per ADR-003).
   - MIT ByteTrack tracker (`min_hits`, `track_buffer_s`, class stabilization).
   - Bottom-center homography projection, horizon rejection, Jacobian `position_uncertainty_m`, physical speed outlier gate, Kalman + RTS backward smoother, anti-jitter heading estimator.
4. **Background Job & SSE Progress:** `POST /reconstruct` + `GET /jobs/{jobId}/events` streaming stage progress to workstation.
5. **Synced Video Monitor & Bidirectional Selection:** HTML5 `<video>` synced (`<= 80 ms`) to 3D playback clock with synchronized 2D bounding-box/track overlay; clicking any object in 2D or 3D highlights it across viewport, monitor, timeline, and inspector.

### Acceptance Criteria (Phase 2)
- [ ] A real single-camera fixed urban intersection MP4 clip (15–30 s) can be uploaded, inspected (`ffprobe`), transcoded into a scrubbable CFR proxy, calibrated manually with `>= 4` points, and reconstructed end-to-end on **CPU-only hardware** with zero GPU dependency.
- [ ] Degenerate/collinear calibration inputs are cleanly rejected with actionable error messages; valid calibrations render an accurate projected ground grid back onto the reference image with honest RMSE in meters.
- [ ] Reconstructed 3D trajectories stay visually aligned with source video playback during play, pause, speed change, and timeline scrub; occluded gaps beyond `max_interpolation_gap_s` disappear (`unavailable`) rather than extrapolating wildly.
- [ ] Clicking any tracked object in either the 3D viewport or 2D video overlay selects the same `object_id` and displays its provenance-tagged telemetry (`measured` detections, `estimated` world position/speed/uncertainty, `inferred` class).
- [ ] Unit tests verify homography recovery (`< 0.01 m` synthetic ground truth), Jacobian monotonicity, ByteTrack ID retention, Kalman/RTS smoothing, and no-extrapolation invariants.

---

## Phase 3: Multi-Camera Support, Sync & Cross-Camera Fusion

### Scope
1. Allow uploading and calibrating a second fixed camera (`Camera B`) onto the same world ground plane (`ProjectManifest.camera_ids`).
2. Implement **Multi-Cam Sync** mode: side-by-side Camera A / Camera B scrubbers + **Align clocks at current frames** (`manual_event_alignment`) + optional trajectory cross-correlation offset suggestion (`estimated`).
3. Implement geometric cross-camera track association (`apps/api/replay4d/cv/fusion.py`): class-family gating, temporal overlap, median ground distance + velocity cosine similarity, Hungarian assignment, and inverse-variance weighted spatial fusion (`1 / σ^2`).
4. Update 3D Viewport & Monitor: display both camera frustums, support `Cam A | Cam B | Dual Split` video monitor modes, show per-sample `active_camera_ids` and `dual_camera_coverage_ratio` in the Confidence Report, and allow user `Confirm` / `Reject` overrides on associations.

### Acceptance Criteria (Phase 3)
- [ ] Single-camera projects continue working identically with zero regressions.
- [ ] A dual-camera scene (validated first on a synthetic dual-camera fixture, then on paired camera footage) synchronizes both video monitors smoothly to unified `scene_time_s`.
- [ ] Cross-camera fusion merges matching objects seen by both cameras into unified `WorldObject` trajectories whose fused spatial error is strictly lower than either individual grazing camera on synthetic ground-truth tests.
- [ ] Switching monitor angles and inspecting fused objects clearly shows `source_track_ids`, per-timestamp `active_camera_ids`, and association scores (`geometric_confidence`, `median_distance_m`).

---

## Phase 4: Gemini Runtime Integration

### Scope
1. Implement `apps/api/replay4d/gemini/` using the official `google-genai` Python SDK:
   - `model_registry.py`: runtime `client.models.list()` discovery, capability filtering, env override validation, zero hardcoded unverified model IDs.
   - `context_builder.py`: downsampled JPEG keyframe extractor (`max 1024 px`) + compact deterministic trajectory digest builder (turns, stops, speeds, close-proximity pairs).
   - `analyzer.py`: (1) semantic scene layout & environmental object extraction (`StaticSceneGeometry` refinement), (2) ambiguous cross-camera pair visual disambiguation, (3) structured timeline `SceneEventAnnotation[]` generation.
   - `qa.py`: natural-language Q&A (`POST /gemini/query`) with targeted keyframes and evidence citations.
   - `validator.py`: strict Pydantic validation + referential integrity checks ensuring every cited `object_id`, `camera_id`, and `timestamp_s` exists, plus disk response caching keyed by `revision_hash`.
2. Wire Frontend **Gemini Analyst** drawer tab: model ID badge, scene summary, clickable timeline event pins & event feed, cross-camera visual match cards, and NL Q&A interface where clicking any evidence reference jumps the timeline playhead, highlights the object, and frames the 3D camera.

### Acceptance Criteria (Phase 4)
- [ ] Runtime model discovery queries `client.models.list()` and logs/persists the actual discovered `model_id`; when `GEMINI_API_KEY` is absent, `/health` reports `unconfigured` and the entire CV + 3D workstation remains fully functional.
- [ ] All Gemini outputs validate strictly against Pydantic/Zod schemas, carry `provenance: "inferred"` and non-empty `uncertainty_note`, and never overwrite deterministic `WorldObject.samples` geometry.
- [ ] Referential integrity tests confirm ungrounded/hallucinated `object_id`s or out-of-range timestamps are caught and sanitized server-side.
- [ ] Clicking an event marker or Q&A evidence citation seeks the 3D viewport + synced video monitor to `timestamp_s` and selects the cited `object_id`.
- [ ] Repeated project loads and timeline scrubbing trigger **zero** redundant Gemini API calls due to revision-hash caching.

---

## Phase 5: Polish, Comprehensive QA, Docker & Demo Readiness

### Scope
1. **3D Visual & UX Polish:** Refine low-poly vehicle/pedestrian proportions, road/crosswalk/building aesthetics, shadows, responsive resizing, and keyboard shortcuts.
2. **Full Automated Verification:** Run full `pytest`, `vitest`, Playwright E2E suite (covering synthetic + real clip flows + mocked Gemini), and Chrome DevTools inspection (console errors, WebGL rendering, accessibility, network key hygiene).
3. **Containerization & Local Runbook:** Finalize `docker-compose.yml`, backend/frontend `Dockerfile`s, one-command local launch scripts, and verify clean startup from scratch.
4. **Demo Packaging & Optional Cloud Run:** Prepare curated real urban intersection clip(s) (with license/source attribution), verify cached + live Gemini walkthrough, and deploy to Google Cloud Run **only if explicitly approved**.

### Acceptance Criteria (Phase 5)
- [ ] All automated suites (`pytest`, `vitest`, `next build`, Playwright E2E) pass green with zero skipped critical assertions.
- [ ] Chrome DevTools audit confirms zero console errors, zero uncaught exceptions, clean WebGL frame stability, WCAG AA contrast, and zero API key leakage in client bundles/network traffic.
- [ ] `docker compose up --build` (and local non-Docker runbook) starts both services cleanly and reconstructs a real intersection clip end-to-end on CPU.
- [ ] End-to-end 3–5 minute live hackathon demo rehearsed with verified offline/rate-limit fallback.
