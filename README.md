# Replay4D

**Interactive, time-aware 3D semantic and spatial reconstruction from ordinary video footage.**

Built for **Google Gemini 4 Sprint Hyderabad**, Replay4D turns single-camera or dual-camera fixed video clips into an explorable stylized low-poly 3D simulation with synchronized source playback, timeline scrubbing, inspectable object trajectories, and Gemini-powered scene understanding.

---

## What Replay4D Is (and Is Not)

| Replay4D **Is** | Replay4D **Is Not** |
| :--- | :--- |
| Semantic and spatial 3D reconstruction using deterministic computer vision, planar ground calibration, and procedural low-poly assets | Photorealistic reconstruction, Gaussian splatting, NeRF, or generative video synthesis |
| An approximate, uncertainty-aware visualization of tracked vehicles, pedestrians, and urban environments | Forensic-grade accident reconstruction, survey metrology, or skeletal human motion capture |
| A local-first, CPU-viable 3D workstation with optional Docker and Google Cloud Run deployment | A GPU-dependent cloud-only pipeline |

---

## Core Demonstration Scenario

The MVP targets an **urban traffic intersection** observed by one or two fixed cameras:

1. **Upload & Ingest** — One or two fixed-angle video clips are inspected with `ffprobe` and normalized into browser-scrubbable playback proxies.
2. **Ground-Plane Calibration** — Users mark 4+ corresponding ground points on a reference frame (and optionally align Camera B's clock to Camera A) to compute planar homographies with live reprojection RMSE feedback.
3. **Deterministic Tracking & Projection** — Vehicles and pedestrians are detected per frame, linked into temporally consistent tracks (ByteTrack), projected onto a shared metric ground plane (`Y = 0`), and smoothed with physical constraints.
4. **Interactive 3D Workstation** — Explore synchronized source footage beside a stylized Three.js / React Three Fiber 3D intersection with Orbit, Top-Down, Perspective, and Follow-Camera views, multi-track NLE timeline scrubbing, playback speed controls, and bidirectional 2D/3D object selection.
5. **Gemini Scene Intelligence** — Runtime Gemini multimodal and trajectory analysis identifies scene layout, static objects, cross-camera match candidates, structured timeline events, and answers natural-language queries with clickable evidence citations.

The data model separates environment templates from tracking logic so additional domains (parking lots, plazas, warehouses, sports courts) can be added without rewriting the pipeline.

---

## Epistemic Integrity

Replay4D enforces strict separation between four provenance levels across every API payload and UI readout:

- **Measured** — Direct media facts, raw pixel detections, and user-entered calibration points.
- **Estimated** — Mathematically derived quantities with reported error/uncertainty (homography projections, smoothed velocities, bounded occlusion bridges, multi-camera fused positions).
- **Inferred** — Semantic labels, layout interpretations, cross-camera suggestions, and event explanations produced by ML models or Gemini.
- **Unavailable** — Unobservable states (occlusions exceeding interpolation limits, out-of-FOV segments, missing EXIF timestamps).

Replay4D never fabricates trajectories, confidence scores, or calibration values. Synthetic scenes exist solely under explicit `is_synthetic: true` test fixtures.

---

## Proposed Stack

- **Frontend:** Next.js (App Router, TypeScript), Tailwind CSS, Three.js + React Three Fiber + Drei, Zustand, Zod.
- **Backend:** Python 3.12+ (managed via `uv`), FastAPI, Pydantic v2, OpenCV, FFmpeg, NumPy/SciPy, ONNX Runtime (Apache-2.0 detector recommended; Ultralytics YOLO subject to AGPL-3.0 approval), MIT ByteTrack, official `google-genai` SDK.
- **Testing:** Pytest, Vitest, Playwright, Chrome DevTools inspection.
- **Deployment:** Local workstation execution (zero cloud dependency), Docker Compose, optional Google Cloud Run.

---

## Planned Monorepo Layout

```text
Replay4D/
├── README.md
├── AGENTS.md
├── docs/                  # Architecture & engineering specification (Phase 0)
├── packages/
│   └── contracts/         # Canonical JSON Schemas, Zod TS types, labeled synthetic fixtures
├── apps/
│   ├── api/               # FastAPI backend, FFmpeg/CV pipeline, Gemini runtime
│   └── web/               # Next.js + React Three Fiber workstation UI
└── scripts/               # Local dev, schema sync, and verification scripts
```

---

## Documentation Index

| Document | Purpose |
| :--- | :--- |
| [AGENTS.md](AGENTS.md) | Engineering rules, epistemic guardrails, ownership boundaries, and verification gates |
| [docs/PRODUCT_SPEC.md](docs/PRODUCT_SPEC.md) | Product scope, user workflows, requirements, and multi-environment extensibility |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | System architecture, Mermaid diagrams, stack validation, and monorepo boundaries |
| [docs/RECONSTRUCTION_ALGORITHMS.md](docs/RECONSTRUCTION_ALGORITHMS.md) | Coordinate systems, homography math, tracking, smoothing, sync, and multi-cam fusion |
| [docs/DATA_CONTRACTS.md](docs/DATA_CONTRACTS.md) | Canonical schemas, units, provenance tags, interpolation rules, and API payloads |
| [docs/GEMINI_INTEGRATION.md](docs/GEMINI_INTEGRATION.md) | Official `google-genai` runtime design, model discovery, structured schemas, and grounding |
| [docs/UI_SPEC.md](docs/UI_SPEC.md) | Blender & DaVinci Resolve inspired 3D workstation layout, palette, controls, and UX rules |
| [docs/IMPLEMENTATION_PLAN.md](docs/IMPLEMENTATION_PLAN.md) | Phased incremental slices, parallel workstreams, and acceptance criteria |
| [docs/TESTING_STRATEGY.md](docs/TESTING_STRATEGY.md) | Unit, synthetic fixture, API contract, Playwright E2E, and Chrome DevTools verification |
| [docs/DEMO_PLAN.md](docs/DEMO_PLAN.md) | Hackathon demo script, real-footage preparation, fallback safety, and judging narrative |
| [docs/DECISIONS.md](docs/DECISIONS.md) | Architecture Decision Records (ADRs), trade-offs, and open approvals |
| [docs/AI_ATTRIBUTION.md](docs/AI_ATTRIBUTION.md) | Transparent log of AI assistance (kept separate from human-only Git authorship) |

---

## Status

**Phase 0 (Architecture & Engineering Specification) complete.** No application code has been scaffolded yet; awaiting human review and approval before starting Phase 1.
