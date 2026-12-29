# Replay4D

**Interactive, time-aware 3D semantic and spatial reconstruction from ordinary video footage.**

Built for **Google Gemini 4 Sprint Hyderabad**, Replay4D turns fixed-camera traffic video into an explorable stylized low-poly 3D simulation with synchronized source playback, multi-track timeline scrubbing, inspectable object trajectories, uncertainty reporting, and live Gemini scene intelligence.

- **Live Deployed Demo (Google Cloud Run, `asia-south1`):** https://replay4d-web-pnjwdjce3a-el.a.run.app
- **Live Backend API & Health Check:** https://replay4d-api-pnjwdjce3a-el.a.run.app/api/v1/health
- **Public Repository:** https://github.com/saiusesgithub/Replay4D

> **Judge Quick-Start:** Opening the live URL loads the interactive **Synthetic Test Fixture** (`is_synthetic: true`) immediately—explore Orbit/Top/Persp/Follow cameras, click vehicles/pedestrians for telemetry, scrub the timeline, or ask live questions in the **Gemini** tab (`gemini-3.8-flash`). Open **Ingest & Jobs** to upload and calibrate your own fixed-camera traffic clip. Note that Cloud Run stores newly uploaded projects in instance-local temporary storage (`/tmp/replay4d-data`, `--max-instances=1`), which resets if the instance scales down or restarts.

![Replay4D Workstation — 3D Highway Replay and Live Gemini Scene Analysis](docs/screenshots/replay4d-highway-gemini.png)

---

## What Replay4D Is (and Is Not)

| Replay4D **Is** | Replay4D **Is Not** |
| :--- | :--- |
| Semantic and spatial 3D reconstruction using deterministic computer vision, planar homography calibration, and procedural low-poly assets | Photorealistic reconstruction, Gaussian splatting, NeRF, or generative video synthesis |
| An approximate, uncertainty-aware visualization of tracked vehicles, pedestrians, and roadways with explicit provenance tags | Forensic-grade accident reconstruction, survey metrology, or skeletal human motion capture |
| A local-first, CPU-viable 3D workstation (`apps/api` + `apps/web`) with zero mandatory cloud dependency | A GPU-only or cloud-locked pipeline |

Every derived value carries explicit provenance across canonical JSON Schemas, Pydantic v2, Zod, and UI readouts: **`measured`**, **`estimated`**, **`inferred`**, or **`unavailable`**.

---

## Architecture

Deterministic computer vision owns all frame-level coordinates, headings, velocities, and uncertainty bounds. Gemini owns multimodal semantic reasoning, road-layout refinement, timeline event annotations, and evidence-grounded Q&A—never mutating deterministic trajectories.

```mermaid
flowchart LR
  V["Fixed-Camera Video"] --> M["FFmpeg / FFprobe<br/>CFR Proxy + Reference Frame"]
  M --> C["Manual Ground Calibration<br/>Planar Homography + RMSE"]
  M --> D["YOLOX-s ONNX (CPU)<br/>+ ByteTrack"]
  C --> P["World-Plane Projection<br/>+ Kalman RTS Smoothing"]
  D --> P
  P --> B["Canonical Scene Bundle<br/>(Draft 2020-12 JSON Schema)"]
  B --> W["Next.js + Three.js / R3F<br/>3D Reconstruction Workstation"]
  M --> G["Gemini Runtime (google-genai)<br/>Dynamic Model Discovery"]
  B --> G
  G -->|"Inferred Layout, Events & Q&A<br/>(Schema-Validated, Trajectories Immutable)"| B
```

### Technology Stack
- **Frontend (`apps/web`):** Next.js 15 (App Router, TypeScript), Tailwind CSS, Three.js, React Three Fiber, Drei, Zustand, Zod.
- **Backend (`apps/api`):** Python 3.12 (`uv`), FastAPI, Pydantic v2, OpenCV, FFmpeg/FFprobe, NumPy/SciPy, ONNX Runtime (YOLOX-s), ByteTrack, official `google-genai` SDK (`1.75.0`).
- **Contracts (`packages/contracts`):** Shared Draft 2020-12 JSON Schemas, Zod types, and single-source synthetic intersection fixture (`is_synthetic: true`).

---

## Gemini Runtime Integration

Replay4D uses the official **`google-genai`** Python SDK server-side in `apps/api/replay4d/gemini/`:
- **Dynamic model discovery:** Calls `client.models.list()` at runtime rather than hardcoding model IDs (discovered 33 eligible multimodal models and selected **`gemini-3.8-flash`**; overridable via `GEMINI_MODEL`).
- **Multimodal road-layout refinement (`replay4d-gemini-v2`):** Inspects keyframes overlaid with the calibrated 4 m ground grid plus the trajectory digest to infer actual road geometry (`layout_source: "gemini_refined"`), replacing narrow default cross-arm layouts with an inferred highway corridor while applying geometric plausibility checks and keeping calibrated fallback geometry when Gemini is unavailable or implausible.
- **Grounded event annotations & Scene Q&A:** Emits strict JSON-schema-validated timeline events and answers natural-language questions with clickable evidence citations (`object_id`, `camera_id`, `timestamp_s`) that jump the 3D playhead and select the referenced object.
- **Immutable deterministic trajectories:** Automated checks assert `bundle.world_objects` is byte-for-byte unchanged before and after Gemini analysis.

---

## Workstation Screenshots

| Top-Down View & Object Telemetry | Live Gemini Scene Q&A & Evidence Citations |
| :---: | :---: |
| ![Top-down 3D highway replay with selected Truck #2 telemetry and uncertainty](docs/screenshots/replay4d-topdown-telemetry.png) | ![Live Gemini 3.8 Flash Scene Q&A with clickable evidence citations](docs/screenshots/replay4d-live-qa.png) |

---

## Verified Results

### Real-Video Highway Demo (`proj_59c3e7362e7e`, local CPU-only run)
- **Source clip:** `1280×720`, `25.0 FPS`, `21.52 s` fixed overpass highway footage (`6 FPS` reconstruction sampling, `129` sampled frames; downloaded ephemerally via `prepare_demo.py`, gitignored).
- **Calibration:** 8/8 inliers on painted lane edges, **`0.0637 m`** (`0.907 px`) planar reprojection RMSE (`good`).
- **Tracking & geometry:** **`10`** tracked vehicles (**`8` cars, `2` trucks**), mean positional uncertainty `±1.37 m`, P95 `±3.61 m`, `31` SSE job progress events, **`0`** Draft 2020-12 JSON Schema errors, HTTP `206 Partial Content` byte-range video streaming.
- **Live Gemini (`gemini-3.8-flash`):**
  - Model discovery: `33` eligible models (`10.66 s`).
  - Multimodal scene analysis: `status: "available"`, `provenance: "inferred"` (`43.99 s`), refined layout `4` default arms → `2` opposing highway arms (`layout_source: "gemini_refined"`), `2` grounded `close_proximity` events, `0` invalid references, `trajectories_unchanged: true`.
  - Live Scene Q&A: grounded `high`-confidence answers (`9.5–12.4 s`) with clickable evidence citations verified in the browser UI.

### Automated Verification Suite
- **Backend (`pytest`):** `28 passed` (CV calibration, ByteTrack, Kalman RTS, multi-camera fusion, media range streaming, config path resolution, Gemini schema/grounding, Draft 2020-12 contract parity).
- **Frontend & Contracts (`pnpm test:js` / `pnpm typecheck` / `pnpm build:web`):** `@replay4d/contracts` `4 passed`, `@replay4d/web` `17 passed`, `tsc --noEmit` `0` errors, Next.js production build succeeded (`Route / 54.2 kB`, `First Load JS 157 kB`).
- **Live browser E2E (`1440×900`):** Synchronized H.264 CFR proxy video + 2D boxes + 3D replay, `Persp`/`Top` presets, timeline scrubbing, live Gemini Q&A + evidence jump, and repeated synthetic/real project switching verified with **`0` console errors**.

---

## Local Setup & Quick Start

### Prerequisites
- **Node.js 20+** and **pnpm 10+**
- **Python 3.12** and **uv**
- **FFmpeg** and **FFprobe** on `PATH`
- Optional: **`GEMINI_API_KEY`** in `.env` (app runs deterministic reconstruction cleanly offline without it)

### 1. Install Dependencies & Configure Environment
```powershell
# Copy environment template and add your GEMINI_API_KEY (never commit .env)
Copy-Item .env.example .env

# Install workspace JS dependencies
pnpm install

# Install Python API, CPU CV, Gemini, and test dependencies
uv sync --directory apps/api --python 3.12 --extra dev --extra cv --extra gemini
```

If port `8000` is occupied locally, set `NEXT_PUBLIC_API_BASE_URL=http://127.0.0.1:8010` in gitignored `apps/web/.env.local` and pass `--port 8010` to Uvicorn.

### 2. (Optional) Generate the Local Real-Video Demo Project
```powershell
uv run --directory apps/api python scripts/prepare_demo.py
```
Downloads the sample highway clip into gitignored `data/demo_footage/`, fetches YOLOX-s ONNX weights into gitignored `apps/api/weights/`, runs calibration and reconstruction, and writes the validated project bundle into gitignored `data/projects/`.

### 3. Start Backend & Frontend
```powershell
# Terminal 1 — FastAPI backend (port 8010 or 8000)
uv run --directory apps/api uvicorn replay4d.main:app --host 127.0.0.1 --port 8010

# Terminal 2 — Next.js workstation (http://localhost:3000)
pnpm --filter @replay4d/web dev
```

Open `http://localhost:3000`. The workstation loads the labeled **Synthetic Test Fixture** immediately for zero-setup exploration; open **Ingest & Jobs** to load reconstructed real projects or upload and calibrate new footage.

### 4. Run Tests
```powershell
uv run --directory apps/api pytest -v
pnpm typecheck
pnpm test:js
pnpm build:web
```

---

## Honest Limitations & Licensing Notes

- **Approximate monocular geometry:** Single-camera planar homography degrades near the horizon (far-field positional uncertainty reaches `±2.5–3.6 m`, explicitly surfaced in the UI) and cannot resolve occluded objects behind large vehicles. Outputs are **not** forensic-grade measurements.
- **Single-camera live demo:** Multi-camera inverse-variance fusion and cross-camera association APIs (`apps/api/replay4d/cv/fusion.py`) are verified by unit and API tests; public synchronized dual-camera intersection datasets investigated were gated behind portal reCAPTCHA/registration, and unrelated clips are never misrepresented as synchronized views.
- **Gemini lane-count inference:** On the highway demo clip, `gemini-3.8-flash` inferred `2` running lanes + paved shoulder per direction (`4` total lanes, `26 m`) rather than `6` total lanes; Replay4D labels this honestly as `inferred` and keeps deterministic trajectories unmodified.
- **Sample video licensing:** The external Roboflow Supervision sample clip (`vehicles.mp4`) is referenced by an MIT-licensed code repository but carries no standalone redistribution license in its metadata. It is used strictly for ephemeral local demo generation into gitignored `data/` and is **never committed or redistributed**.
- **Cloud Run deployment & ephemeral storage disclosure:** Both `replay4d-web` and `replay4d-api` (with FFmpeg, ONNX Runtime, `google-genai`, baked Apache-2.0 `yolox_s.onnx` weights, and server-side `GEMINI_API_KEY`) are deployed live on Google Cloud Run (`asia-south1`, project `gdp-event-cz6uay`). For hackathon demonstration simplicity, uploaded user videos and generated project bundles are stored in instance-local `/tmp/replay4d-data` (`--max-instances=1` for single-instance consistency) and do not persist across container restarts or scale-to-zero; production persistence would mount a Google Cloud Storage (GCS) bucket.

---

## Team & Attribution

Built for **Google Gemini 4 Sprint Hyderabad** by:
- **Sai Srujan Punati** — Tech Lead, Shared Contracts, Frontend & 3D Workstation, Full-Stack Integration
- **Vijay Kumar Amani** — Backend Pipeline, Computer Vision & Reconstruction Algorithms, Gemini Runtime

AI-assisted contributions are documented transparently (separate from human-only Git authorship) in [docs/AI_ATTRIBUTION.md](docs/AI_ATTRIBUTION.md), [docs/FRONTEND_AI_ATTRIBUTION.md](docs/FRONTEND_AI_ATTRIBUTION.md), and [docs/INTEGRATION_AI_ATTRIBUTION.md](docs/INTEGRATION_AI_ATTRIBUTION.md).

---

## Documentation Index

| Document | Purpose |
| :--- | :--- |
| [AGENTS.md](AGENTS.md) | Engineering guardrails, epistemic rules, ownership boundaries, and verification gates |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | System architecture, stack decisions, and monorepo boundaries |
| [docs/DATA_CONTRACTS.md](docs/DATA_CONTRACTS.md) | Canonical schemas, units, provenance levels, and interpolation rules |
| [docs/RECONSTRUCTION_ALGORITHMS.md](docs/RECONSTRUCTION_ALGORITHMS.md) | Homography calibration, ByteTrack, Kalman smoothing, and multi-camera fusion |
| [docs/GEMINI_INTEGRATION.md](docs/GEMINI_INTEGRATION.md) | Official `google-genai` design, model discovery, validation, and grounding |
| [docs/UI_SPEC.md](docs/UI_SPEC.md) | Blender & DaVinci Resolve inspired workstation layout and visual design |
| [docs/BACKEND_IMPLEMENTATION.md](docs/BACKEND_IMPLEMENTATION.md) | Backend CV/Gemini implementation details and media licensing audit |
| [docs/TEAM_WORKFLOW.md](docs/TEAM_WORKFLOW.md) | Two-developer ownership boundaries, branching, and Windows setup |
