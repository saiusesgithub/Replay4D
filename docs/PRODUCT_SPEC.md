# Product Specification — Replay4D

## 1. Product Vision

Replay4D converts ordinary video footage from one or multiple fixed cameras into an interactive, time-aware 3D semantic and spatial reconstruction of the observed scene.

Instead of attempting fragile, GPU-heavy photorealistic neural rendering, Replay4D builds a **clean, inspectable, semi-realistic low-poly 3D simulation** grounded in deterministic computer vision and enriched by **Google Gemini** for semantic scene understanding, event interpretation, and natural-language exploration.

### Target Audience & Use Cases
- **Urban traffic & mobility analysts** reviewing intersection flow, conflicts, red-light behavior, and pedestrian crossings from arbitrary viewpoints.
- **Operations & safety reviewers** needing rapid spatial comprehension across 1–2 fixed cameras without specialist photogrammetry hardware.
- **Hackathon judges & technical evaluators** validating genuine end-to-end multimodal AI + spatial computing running reliably on commodity hardware.

---

## 2. Scope & Explicit Non-Goals

| Category | Specification |
| :--- | :--- |
| **MVP In-Scope (Urban Intersection)** | Single-camera full pipeline; optional second fixed camera with manual/assisted time sync and cross-camera track association; manual 4+ point planar homography calibration; vehicle (car, truck, bus, motorcycle, bicycle) & pedestrian detection/tracking; ground-plane world projection & smoothing; stylized low-poly 3D intersection scene (roads, lanes, crosswalks, curbs, sidewalks, buildings, traffic signals, foliage) + animated low-poly vehicles and pedestrians; Orbit/Top-Down/Perspective/Follow cameras; synced HTML5 video monitor with 2D overlays; multi-track NLE timeline scrubbing & speed control; bidirectional 2D/3D object selection; Gemini scene layout understanding, environmental object extraction, cross-camera candidate assistance, structured event timeline annotations, and evidence-cited natural-language Q&A; strict provenance badges (`measured` / `estimated` / `inferred` / `unavailable`). |
| **Post-MVP / Extensible Architecture** | Additional scene templates (parking lot, warehouse aisle, plaza, sports court); 3+ cameras; automated calibration refinement via vanishing points; custom GLTF asset packs; interactive annotation export (PDF/video clip); cloud-backed multi-user storage. |
| **Explicit Non-Goals** | Photorealistic rendering, NeRF, 3D Gaussian splatting, generative video synthesis, moving/handheld camera SLAM, exact 3D skeletal human pose/motion capture, license plate/facial recognition (privacy non-goal), forensic/legal certification of distance or speed measurements. |

---

## 3. Core User Journey (Urban Traffic Intersection)

1. **Create Project & Upload Footage**
   - User creates a project (`environment_type = "urban_intersection"`) and uploads 1 video (Camera A) or 2 fixed-camera videos (Camera A + Camera B) in MP4/MOV/WebM format.
   - Backend inspects media via `ffprobe`, extracts real FPS/duration/resolution/VFR metadata, generates a fast-seeking CFR playback proxy and reference frame image.
2. **Calibrate Ground Plane (and Optional Sync)**
   - User opens the **Calibrate** view displaying Camera A's reference frame alongside a metric top-down intersection ground grid (default 40 m x 40 m intersection template, customizable road/lane widths).
   - User places at least 4 non-collinear correspondence points (e.g., crosswalk corners, lane-marking intersections, stop lines).
   - Backend immediately computes planar homography `H`, returns per-point residual error and aggregate reprojection RMSE in meters, and previews the projected ground wireframe overlaid on the camera frame so calibration accuracy is visually obvious before running tracking.
   - If Camera B is present, user calibrates Camera B onto the **same** world ground-plane coordinate frame and aligns Camera B's timeline offset (`sync_offset_s`) by scrubbing both clips to a shared observable moment (e.g., a vehicle crossing a stop bar or signal change).
3. **Run Deterministic Reconstruction**
   - User triggers **Run reconstruction**.
   - Pipeline runs CPU-viable object detection + ByteTrack multi-object tracking, projects bottom-center ground contact points via `H`, filters outliers, smooths trajectories, computes approximate velocities/headings, and (if 2 cameras exist) runs geometric + Gemini-assisted cross-camera track association.
   - Real-time job progress streams to the workstation; completed scene artifacts persist to disk as versioned canonical JSON.
4. **Explore Synchronized 3D Scene**
   - Workstation opens the interactive 3D viewport synchronized with the source video monitor(s) and bottom NLE timeline.
   - User scrubs the timeline, adjusts playback speed (`0.25x`, `0.5x`, `1x`, `2x`), steps frame-by-frame, toggles camera presets (`Orbit`, `Top-Down`, `Perspective`, `Follow Selected`, `Camera A POV`, `Camera B POV`), toggles trajectory trails and uncertainty rings, and clicks any object in 3D or 2D to inspect its track history, speed estimate, active cameras, and provenance.
5. **Analyze & Query with Gemini**
   - User triggers **Analyze scene** (or runs automatically after reconstruction if enabled and `GEMINI_API_KEY` is configured):
     - Gemini inspects keyframes + static template to refine semantic environmental layout (road arm count, crosswalk placement, traffic light locations, nearby building massing, lane directions) as `inferred` static scene elements.
     - Gemini inspects compact trajectory summaries + keyframes to emit structured **timeline event annotations** (e.g., turns, stops, pedestrian crossings, close-proximity interactions) with explicit uncertainty and evidence references.
     - For 2-camera scenes, Gemini provides visual-attribute disambiguation (`silver SUV turning left`) on ambiguous geometric track pairs.
   - User asks natural-language questions (e.g., *"Which vehicles passed close to the pedestrian near the north crosswalk?"*, *"Summarize what happens between 00:08 and 00:18"*).
   - Answers stream or return as structured evidence-backed cards; clicking any citation jumps the timeline playhead to `timestamp_s`, highlights `object_id`, and focuses the 3D camera.
6. **Review Uncertainty & Export**
   - User inspects the Reconstruction Confidence summary (camera RMSE, tracked frame coverage, occluded gaps, single- vs dual-camera coverage) and can export the canonical reconstruction JSON bundle and Gemini scene report.

---

## 4. Functional Requirements

- **FR-1 Single-Camera Autonomy:** A single calibrated camera must produce a complete, compelling 3D reconstruction, timeline, synced video playback, and Gemini analysis with zero multi-camera prerequisites.
- **FR-2 Multi-Camera Extension:** Adding Camera B projects both cameras into one shared metric coordinate space, visualizes both frustums, aligns playback clocks via `sync_offset_s`, fuses matched trajectories with inverse-variance weighting, and preserves per-camera source track lineage.
- **FR-3 Calibration Transparency:** Calibration rejects degenerate/collinear points, reports RMSE in meters, and visually overlays the projected ground grid back onto the source video frame.
- **FR-4 Bidirectional Selection & Sync:** Selecting an object in the 3D viewport, 2D video overlay, Scene Outliner, Timeline track, or Gemini evidence citation highlights it everywhere simultaneously; video playback stays synchronized within `<= 80 ms` of the 3D clock during playback and exact frame alignment on pause/scrub.
- **FR-5 Provenance Visibility:** Every inspected attribute (position, speed, object class, environmental layout, event interpretation) visually indicates whether it is `measured`, `estimated`, `inferred`, or `unavailable`.
- **FR-6 Graceful Offline / No-Key Degradation:** If `GEMINI_API_KEY` is absent or API calls fail/quota-limit, the entire upload, calibration, CV tracking, 3D playback, and inspection workflow continues working cleanly with explicit `unavailable` status for Gemini features.
- **FR-7 Labeled Synthetic Fixtures:** A built-in dev/test synthetic intersection fixture allows deterministic testing and UI verification without external media, always visibly flagged `Synthetic Test Fixture` (`is_synthetic: true`) and never presented as real camera analysis.

---

## 5. Non-Functional Requirements

- **CPU-Only Viability:** On a modern laptop CPU (no GPU), processing a 20-second 1080p clip sampled at 6–10 FPS must complete within ~30–90 seconds so live hackathon iteration and demos remain smooth.
- **Viewport Responsiveness:** 3D viewport sustains `>= 45–60 FPS` on integrated laptop GPUs with up to 40 simultaneous low-poly tracked objects, trajectory trails, and stylized urban environment geometry.
- **Local-First Reliability:** Zero external database or cloud infrastructure required to run full-stack locally (`uvicorn` + `next dev`).
- **Security & Privacy:** Uploaded footage stays local by default; API keys live only in backend environment variables (`.env`, gitignored); input filenames and project IDs are sanitized against path traversal; no biometric/PII extraction (no face/plate recognition).

---

## 6. Multi-Environment Extensibility

While Phase 1–5 deliver a polished `urban_intersection` profile, the architecture isolates environment-specific assumptions behind an `EnvironmentProfile` contract:

- **Shared Core (Domain-Agnostic):** Video ingest, planar ground-plane homography, 2D detection/tracking, Kalman smoothing, multi-camera fusion, timeline engine, provenance model, Gemini structured prompting framework.
- **Environment Profile (`urban_intersection` first; future `parking_lot`, `warehouse`, `plaza`, `sports_court`):**
  - Default coordinate bounds & reference grid geometry.
  - Relevant semantic object class taxonomy & nominal 3D bounding dimensions (e.g., sedan vs forklift vs player).
  - Procedural 3D static geometry builder & low-poly asset registry.
  - Gemini domain prompt templates & event taxonomy (e.g., `"crosswalk_yield"` vs `"aisle_congestion"`).
