# System Architecture — Replay4D

## 1. Architectural Principles

1. **Deterministic Geometry, Semantic AI:** OpenCV, NumPy, SciPy, and object tracking produce every spatial coordinate, velocity, and trajectory. Gemini operates strictly on visual keyframes and structured trajectory summaries to produce semantic layout, cross-camera match suggestions, event annotations, and natural-language answers—all tagged `inferred` with evidence citations.
2. **Contract-First Monorepo:** Canonical JSON Schemas in `packages/contracts/` serve as the single source of truth shared across FastAPI Pydantic models (`apps/api`) and Next.js Zod validators (`apps/web`).
3. **Single-Camera First, Multi-Camera Additive:** Every stage (ingest, calibration, tracking, world projection, rendering, Gemini analysis) succeeds cleanly with `N = 1` camera. Multi-camera synchronization and cross-camera fusion compose cleanly on top for `N = 2` (and `N >= 2` structurally).
4. **Local-First & CPU-Viable:** All core processing runs locally on CPU with disk-backed project workspaces (`data/projects/<project_id>/`). Docker Compose and Google Cloud Run are optional deployment wrappers, never hard dependencies.
5. **High-Frequency 3D Decoupling:** Timeline playback runs on a transient Zustand clock (`60 FPS`) driving Three.js `useFrame` directly, avoiding React reconciliation bottlenecks during scrubbing or playback.

---

## 2. High-Level System Architecture

```mermaid
flowchart TD
    subgraph Client["Frontend Workstation (Next.js + TypeScript + R3F)"]
        Shell["Workstation Shell & Mode Switcher"]
        CalibUI["Calibration & Sync Canvas (2D Overlay + Grid)"]
        Viewport3D["3D Viewport (Three.js + R3F + Drei)"]
        VideoMon["Synced Source Video Monitor (HTML5 + 2D Track Overlay)"]
        Timeline["Multi-Track NLE Timeline & Transport"]
        Inspector["Outliner, Telemetry & Provenance Inspector"]
        AnalystUI["Gemini Scene Analyst & Q&A Panel"]
        Store["Zustand Store (UI State + Transient 60 FPS Clock)"]
    end

    subgraph Contracts["Shared Contracts (packages/contracts)"]
        Schemas["Canonical JSON Schemas + Zod + Labeled Synthetic Fixtures"]
    end

    subgraph Backend["Backend Service (Python + FastAPI + Pydantic v2)"]
        Routes["REST API & SSE Job Progress Routes"]
        JobRunner["Bounded Async Worker Pool"]
        Media["Media Service (FFprobe + FFmpeg CFR Proxy)"]
        CV["CV Reconstruction Pipeline (Detector + ByteTrack + Homography + Fusion)"]
        SceneGen["Parametric Static Scene Builder"]
        GeminiSvc["Gemini Runtime Service (google-genai SDK)"]
        Storage["Storage Adapter (Local Disk MVP / Optional GCS)"]
    end

    subgraph External["External Runtime (Optional / Key-Gated)"]
        GeminiAPI["Google Gemini API (Dynamic Model Discovery)"]
    end

    Shell --> Store
    CalibUI --> Store
    Viewport3D --> Store
    VideoMon --> Store
    Timeline --> Store
    Inspector --> Store
    AnalystUI --> Store

    Store <-->|"REST JSON + SSE + Media Streams"| Routes
    Schemas -.->|"Validates"| Store
    Schemas -.->|"Mirrors"| Routes

    Routes --> Storage
    Routes --> JobRunner
    Routes --> GeminiSvc

    JobRunner --> Media
    JobRunner --> CV
    JobRunner --> SceneGen
    CV --> Storage
    Media --> Storage
    SceneGen --> Storage
    GeminiSvc --> Storage
    GeminiSvc <-->|"HTTPS (Server-Side Key Only)"| GeminiAPI
```

---

## 3. End-to-End Reconstruction & Analysis Data Flow

```mermaid
flowchart LR
    V1["Raw Video Clip(s) (Cam A, optional Cam B)"] --> Probe["FFprobe Metadata & CFR Proxy Transcode"]
    Probe -->|"VideoMetadata (measured)"| Store1[("Project Workspace")]
    Probe --> RefFrame["Reference Keyframe Extraction"]

    RefFrame --> Calib["Manual 4+ Point Calibration & Cam Sync"]
    Calib -->|"Homography H + RMSE (estimated)"| Store1

    Probe --> Frames["Sampled Frames (5-10 FPS configurable)"]
    Frames --> Det["Object Detector (ONNX CPU / Optional YOLO)"]
    Det -->|"FrameDetections (measured)"| Track["ByteTrack Multi-Object Tracker"]
    Track -->|"2D ObjectTracks (estimated)"| Proj["Bottom-Center Projection via H + Outlier Filter"]
    Proj --> Smooth["Kalman Smoother & Heading Estimator"]

    Smooth -->|"Single-Cam Trajectories"| Fusion{"Cameras >= 2?"}
    Fusion -->|"No (N=1)"| WorldTraj["WorldTrajectories (estimated)"]
    Fusion -->|"Yes (N=2)"| Assoc["Geometric + Optional Gemini Visual Association"]
    Assoc --> FusePos["Inverse-Variance Position Fusion"]
    FusePos --> WorldTraj

    RefFrame --> GemLayout["Gemini Semantic Scene & Object Analysis"]
    WorldTraj --> GemEvent["Gemini Trajectory Event Interpretation"]
    RefFrame --> GemEvent

    GemLayout -->|"StaticSceneGeometry (inferred)"| Bundle["Canonical Scene Reconstruction Bundle"]
    WorldTraj --> Bundle
    GemEvent -->|"GeminiAnalysis & Events (inferred)"| Bundle

    Bundle --> UI["Workstation: Synced 3D Viewport + Video + Timeline + Q&A"]
```

---

## 4. Runtime Interaction Sequence (Reconstruct & Query)

```mermaid
sequenceDiagram
    actor User
    participant Web as Next.js Workstation
    participant API as FastAPI Backend
    participant Pipe as CV & Media Worker
    participant Gem as Gemini Service (google-genai)

    User->>Web: Upload Cam A (+ optional Cam B)
    Web->>API: POST /api/projects/{id}/cameras
    API->>Pipe: ffprobe + CFR proxy transcode + reference frame
    Pipe-->>API: VideoMetadata + proxy URL + frame_0.jpg
    API-->>Web: CameraRecord (status: awaiting_calibration)

    User->>Web: Pick 4+ ground points (+ optional Cam B sync offset)
    Web->>API: PUT /api/projects/{id}/cameras/{camId}/calibration
    API-->>Web: Homography H + reprojection RMSE (m) + grid overlay points

    User->>Web: Click "Run reconstruction"
    Web->>API: POST /api/projects/{id}/reconstruct
    API->>Pipe: Start background reconstruction job
    API-->>Web: 202 Accepted (job_id)
    Web->>API: GET /api/projects/{id}/jobs/{job_id}/events (SSE)
    Pipe-->>Web: Progress events (detect -> track -> project -> fuse -> layout)
    Pipe->>Gem: Optional semantic scene layout & event analysis
    Gem-->>Pipe: Schema-validated JSON (inferred + evidence_refs)
    Pipe-->>Web: Job complete -> SceneReconstruction ready

    User->>Web: Scrub timeline & ask NL question in Analyst panel
    Web->>API: POST /api/projects/{id}/gemini/query
    API->>Gem: Context (scene summary + trajectory digest + cited keyframes)
    Gem-->>API: Validated answer + uncertainty + evidence_refs
    API-->>Web: GeminiQueryResponse
    User->>Web: Click evidence citation (t=12.4s, obj_03)
    Web->>Web: Seek playhead to 12.4s, select obj_03, focus 3D camera
```

---

## 5. Validated Technology Stack

| Layer | Chosen Stack | Validation & Pragmatic Adjustments |
| :--- | :--- | :--- |
| **Frontend Framework** | Next.js 15 (App Router), TypeScript 5, Tailwind CSS v4 | Strong productivity, clean routing, CSS `@theme` tokens. Use `pnpm` workspaces (verified v11.25.0 locally). |
| **3D Engine** | Three.js, React Three Fiber (`@react-three/fiber`), Drei (`@react-three/drei`) | Ideal for declarative stylized low-poly meshes, OrbitControls, camera rigs, and instanced markings. Pin React + R3F compatible major versions (React 19 + R3F v9, or React 18 + R3F v8 if peer conflicts arise in Phase 1). |
| **Client State & Validation** | Zustand + Zod | **Addition justified:** Zustand transient subscriptions prevent 60 FPS timeline updates from triggering React re-renders. Zod validates every API response against canonical contracts. |
| **Backend Framework** | Python 3.12 (via `uv` venv; host has Python 3.13.3 + `uv` 0.12.3), FastAPI, Pydantic v2, Uvicorn | Pinning Python 3.12 inside `uv` avoids missing cp313 wheels for CV libraries while running cleanly on the host and in `python:3.12-slim` Docker images. |
| **Video Processing** | FFmpeg / FFprobe + `opencv-python-headless` | FFmpeg produces browser-safe H.264 CFR proxies with frequent keyframes (`-g 15`) so HTML5 `<video>` scrubbing is responsive and synchronized; OpenCV handles frame decoding and homography math. |
| **Detection & Tracking** | Pluggable `DetectorBackend` (ONNX Runtime recommended default) + MIT ByteTrack (`supervision` or internal NumPy/SciPy implementation) | **Critical license & CPU finding:** `ultralytics` (YOLOv8/11) is **AGPL-3.0** and pulls PyTorch (~2.5 GB). An **Apache-2.0 ONNX detector (YOLOX-s or RT-DETR via `onnxruntime`, MIT)** runs fast on CPU with permissive licensing and tiny container footprint. Ultralytics remains supported as an optional adapter pending human license approval (see [docs/DECISIONS.md](docs/DECISIONS.md)). Avoid upstream `ifzhang/ByteTrack` Cython/lap build failures on Windows by using MIT `supervision.ByteTrack` or an internal NumPy+SciPy Hungarian/Kalman ByteTrack. |
| **Gemini SDK** | Official `google-genai` Python SDK | Supports `client.models.list()` dynamic discovery, multimodal image/video inputs, and Pydantic-backed structured JSON outputs. |
| **Storage & Jobs** | Local filesystem JSON/media workspace + SQLite index + FastAPI `ThreadPoolExecutor` / `ProcessPoolExecutor` + SSE | Zero external broker/DB setup for hackathon speed; storage sits behind a clean `ProjectStore` protocol so GCS/Cloud Run can plug in optionally. |
| **Testing** | Pytest, Vitest, Playwright, Chrome DevTools inspection | Covers math accuracy, contract parity, UI state, E2E flows, and WebGL console/perf audits. |

---

## 6. Monorepo Structure & Ownership Boundaries

```text
Replay4D/
├── README.md
├── AGENTS.md
├── docker-compose.yml                # Phase 1+ local multi-container setup
├── .env.example                      # Documented env vars (never real secrets)
├── docs/                             # Phase 0 specifications
├── packages/
│   └── contracts/                    # [Owner: Contracts Agent]
│       ├── schemas/                  # Canonical JSON Schemas (v1/*.schema.json)
│       ├── ts/                       # @replay4d/contracts (TypeScript + Zod)
│       └── fixtures/                 # Labeled synthetic intersection scenes
├── apps/
│   ├── api/                          # Python FastAPI backend
│   │   ├── pyproject.toml
│   │   ├── Dockerfile
│   │   ├── replay4d/
│   │   │   ├── main.py               # [Owner: API/Gemini Agent]
│   │   │   ├── config.py             # [Owner: API/Gemini Agent]
│   │   │   ├── models/               # [Owner: API/Gemini Agent] Pydantic v2 schemas
│   │   │   ├── storage/              # [Owner: API/Gemini Agent] Local disk + optional GCS
│   │   │   ├── jobs/                 # [Owner: API/Gemini Agent] Job queue + SSE progress
│   │   │   ├── routes/               # [Owner: API/Gemini Agent] projects, cameras, reconstruct, gemini
│   │   │   ├── gemini/               # [Owner: API/Gemini Agent] SDK wrapper, model discovery, prompts
│   │   │   ├── media/                # [Owner: Media/CV Agent] ffprobe, CFR proxy, frame sampler
│   │   │   ├── cv/                   # [Owner: Media/CV Agent] detector, bytetrack, homography, smoother, fusion
│   │   │   └── scene/                # [Owner: Media/CV Agent] parametric intersection layout builder
│   │   └── tests/                    # [Owner: QA Agent]
│   └── web/                          # Next.js + R3F workstation
│       ├── package.json
│       ├── Dockerfile
│       ├── src/
│       │   ├── app/                  # [Owner: UI/Timeline Agent] App Router entry
│       │   ├── store/                # [Owner: UI/Timeline Agent] Zustand stores
│       │   ├── lib/
│       │   │   ├── api.ts            # [Owner: UI/Timeline Agent] Typed REST + SSE client
│       │   │   ├── coordinates.ts    # [Owner: 3D Engine Agent] World/screen math helpers
│       │   │   └── interpolation.ts  # [Owner: 3D Engine Agent] Trajectory sampling & slerp
│       │   └── components/
│       │       ├── viewport3d/       # [Owner: 3D Engine Agent] R3F Canvas, vehicles, roads, trails, cams
│       │       ├── shell/            # [Owner: UI/Timeline Agent] Top bar, split workspace
│       │       ├── video/            # [Owner: UI/Timeline Agent] Synced video monitor + 2D overlay + calibration
│       │       ├── timeline/         # [Owner: UI/Timeline Agent] NLE scrubber, tracks, transport
│       │       ├── inspector/        # [Owner: UI/Timeline Agent] Outliner, telemetry, provenance
│       │       └── gemini/           # [Owner: UI/Timeline Agent] Scene summary, events, Q&A
│       └── tests/                    # [Owner: QA Agent] Vitest + Playwright E2E
└── scripts/                          # Dev startup, schema check, demo packaging
```

---

## 7. API Surface Overview

All endpoints live under `/api/v1` and return JSON conforming to `packages/contracts`.

| Endpoint | Method | Responsibility |
| :--- | :--- | :--- |
| `/api/v1/health` | `GET` | Service health, FFmpeg/detector availability, discovered Gemini model status |
| `/api/v1/projects` | `GET`, `POST` | List projects; create new project (`environment_type`) or load labeled synthetic fixture |
| `/api/v1/projects/{id}` | `GET`, `DELETE` | Fetch full project manifest & reconstruction status; delete project workspace |
| `/api/v1/projects/{id}/cameras` | `POST` | Upload camera video, run `ffprobe`, generate CFR proxy & reference frame |
| `/api/v1/projects/{id}/cameras/{camId}/media/{asset}` | `GET` | Stream CFR proxy video (HTTP Range supported for scrubbing) or reference image |
| `/api/v1/projects/{id}/cameras/{camId}/calibration` | `PUT` | Save 4+ image-to-ground correspondences & `sync_offset_s`, compute & return `H` + RMSE |
| `/api/v1/projects/{id}/reconstruct` | `POST` | Enqueue deterministic CV + projection (+ optional fusion & Gemini layout/events) job |
| `/api/v1/projects/{id}/jobs/{jobId}` | `GET` | Poll job status / error details |
| `/api/v1/projects/{id}/jobs/{jobId}/events` | `GET` | Server-Sent Events (SSE) progress stream |
| `/api/v1/projects/{id}/scene` | `GET` | Retrieve canonical `SceneReconstruction` bundle (trajectories, static geometry, confidence, timeline) |
| `/api/v1/projects/{id}/gemini/analyze` | `POST` | Run/refresh Gemini semantic layout, cross-camera candidate hints, and event annotations |
| `/api/v1/projects/{id}/gemini/query` | `POST` | Answer a natural-language question grounded in reconstructed scene + keyframes |
| `/api/v1/projects/{id}/associations/{assocId}` | `PATCH` | User confirm or reject a cross-camera association candidate |

---

## 8. Deployment & Local Fallback Strategy

- **Primary Mode (Local Workstation):**
  - Backend: `uv run uvicorn replay4d.main:app --port 8000`
  - Frontend: `pnpm --filter @replay4d/web dev` (port `3000`, proxies `/api/v1` to `localhost:8000`)
  - Storage: `./data/projects/` (gitignored).
- **Containerized Mode (Docker Compose):**
  - Two containers (`api` built from `python:3.12-slim` with `ffmpeg` installed; `web` built from `node:22-alpine`), sharing a local named volume for `./data`.
- **Optional Cloud Mode (Google Cloud Run):**
  - Stateless `web` service + `api` service with GCS bucket adapter (`STORAGE_BACKEND=gcs`) for uploaded clips and artifacts; `GEMINI_API_KEY` injected via Secret Manager / env config.
  - Note: Cloud Run deployment requires explicit human approval for GCP project selection, resource limits (CPU/RAM for FFmpeg + ONNX), and public/private access policy. Local mode never depends on GCP availability.
