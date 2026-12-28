# Architecture Decision Records (ADRs) — Replay4D

This document tracks key technical decisions, trade-offs, and items explicitly awaiting human approval before Phase 1+ execution.

---

## ADR-001: Semantic Low-Poly Reconstruction vs. Photorealistic 3D (NeRF / Gaussian Splatting)
- **Status:** Accepted
- **Context:** Converting 1–2 fixed ordinary videos into photorealistic dynamic 4D scenes requires heavy GPU clusters, dense multi-view overlap, and produces unstructured point/splat clouds that cannot be queried semantically or edited cleanly.
- **Decision:** Build a stylized, semi-realistic low-poly 3D simulation driven by deterministic 2D-to-ground tracking and procedural Three.js assets.
- **Trade-offs:** Sacrifices photorealistic textures and exact vehicle/body meshes in exchange for CPU-only execution, clean object identity, inspectable uncertainty, interactive 60 FPS exploration, and structured Gemini reasoning.

---

## ADR-002: Manual 4+ Point Planar Homography Calibration for MVP
- **Status:** Accepted
- **Context:** Automatic camera calibration / Structure-from-Motion (SfM) from 1–2 static surveillance angles with unknown intrinsics is notoriously brittle and can silently produce wrong metric scale.
- **Decision:** Use manual user-selected correspondences (`>= 4` points between reference video frame and metric ground grid) solved via OpenCV `findHomography` (DLT / RANSAC + LM), validated with live projected grid overlay and RMSE in meters.
- **Trade-offs:** Requires ~30 seconds of human setup per camera, but guarantees verifiable, transparent ground alignment with quantifiable error. Assumes nominally planar road surface (`Y = 0`).

---

## ADR-003: Object Detection Backend & Open-Source Licensing
- **Status:** **Needs Human Approval**
- **Context:** The initial proposed stack mentions YOLO and ByteTrack "subject to dependency and license review."
  - **`ultralytics` (YOLOv8 / YOLO11):** Fast setup and strong accuracy, but licensed under **AGPL-3.0** (strong copyleft requiring source release under AGPL if served over a network unless a commercial license is purchased) and pulls PyTorch (~2.5 GB, heavy for Docker/Cloud Run).
  - **ONNX Runtime (`onnxruntime`, MIT) + Apache-2.0 Detector (e.g., YOLOX-s ONNX or RT-DETRv2 ONNX):** Permissively licensed (**Apache-2.0 / MIT**), tiny install (~60–100 MB), fast CPU-only inference (~10–20 FPS at 640×640 on laptop CPUs), zero PyTorch bloat.
- **Recommendation:** Implement a clean pluggable `DetectorBackend` interface and default to **ONNX Runtime + YOLOX-s (Apache-2.0)** (or RT-DETR ONNX) for permissive licensing and lean CPU execution. Retain an optional Ultralytics adapter *only* if the team approves AGPL-3.0 compliance.
- **Trade-offs:** Requires hosting/downloading an open Apache-2.0 ONNX checkpoint on first run (automated download script with SHA-256 verification), vs one-line `pip install ultralytics`.

---

## ADR-004: MIT ByteTrack Without Legacy Cython/LAP Build Dependencies
- **Status:** Accepted
- **Context:** Installing the original `ifzhang/ByteTrack` repository directly on Windows / Python 3.12+ routinely fails compiling legacy `cython_bbox` and `lap` C extensions.
- **Decision:** Use MIT-licensed `supervision.ByteTrack` (Roboflow `supervision`) or a clean internal ~200-line NumPy + SciPy (`linear_sum_assignment`) constant-velocity Kalman ByteTrack implementation.
- **Trade-offs:** Zero C/C++ compiler toolchain required on Windows or Linux Docker images; identical two-stage high/low-confidence ByteTrack association math.

---

## ADR-005: Official `google-genai` SDK + Runtime Model Discovery
- **Status:** Accepted
- **Context:** Hardcoding unverified or outdated Gemini model identifiers leads to runtime `404` failures or stale model choices.
- **Decision:** Use strictly the official `google-genai` Python SDK and query `client.models.list()` at runtime to discover valid multimodal `generateContent` models (with validated `GEMINI_MODEL` env override). Persist exact `model_id` in every analysis output.
- **Trade-offs:** Adds one fast metadata call at startup (cached in memory); eliminates hardcoded model drift and ensures complete auditability.

---

## ADR-006: Shared Right-Handed `world_enu_y_up` Coordinate System
- **Status:** Accepted
- **Context:** Mismatches between CV Z-up and Three.js Y-up coordinate frames are a frequent source of mirrored scenes and inverted vehicle rotations.
- **Decision:** Standardize backend world output and frontend rendering on one right-handed `Y-up` metric frame (`+X` right, `+Y` up with ground `Y = 0`, `+Z` forward-depth, `yaw_rad = atan2(vx, vz)` matching Three.js `Object3D.rotation.y`).
- **Trade-offs:** Eliminates axis-swapping bugs between API and 3D renderer.

---

## ADR-007: Local Filesystem Project Workspace + Optional GCS Adapter
- **Status:** Accepted
- **Context:** Requiring PostgreSQL, Redis, or cloud buckets blocks rapid local hackathon development and fails if venue internet or GCP billing is unavailable.
- **Decision:** Store project manifests, calibrated media proxies, trajectory JSONs, and Gemini response caches under `./data/projects/<project_id>/` via a clean `ProjectStore` protocol, with optional GCS adapter for Cloud Run.
- **Trade-offs:** Single-node local concurrency is plenty for hackathon single-user/demo workloads; multi-user horizontal scaling would later plug in GCS + managed DB without changing domain code.

---

## ADR-008: Python 3.12 Virtualenv via `uv` (Local Host & Docker)
- **Status:** Accepted
- **Context:** The local workstation has Python `3.13.3` globally and `uv 0.12.3` installed. Several CV/ML wheel ecosystems (`onnxruntime`, `opencv`, `scipy`, optional `torch`) have far broader prebuilt binary coverage on Python 3.12 than 3.13.
- **Decision:** Pin Python `3.12` in `apps/api/pyproject.toml` (`requires-python = ">=3.12,<3.13"`) managed transparently by `uv` and match `python:3.12-slim` in Docker.
- **Trade-offs:** Zero impact on system Python; avoids compiling C extensions from source during hackathon setup.

---

## ADR-009: Zustand Transient Store for 60 FPS 3D & Timeline Playback
- **Status:** Accepted
- **Context:** Driving React state at 60 FPS for timeline scrubbing and 3D object transforms causes excessive React reconciliation and stutters.
- **Decision:** Add `zustand` (MIT, ~1 KB) alongside Next.js + R3F so R3F `useFrame` and the timeline playhead read transient clock state directly without re-rendering React component trees.
- **Trade-offs:** Minimal dependency; industry-standard companion for React Three Fiber.

---

## ADR-010: Optional Google Cloud Run Deployment Policy
- **Status:** **Needs Human Approval**
- **Context:** Local execution is the primary guaranteed mode. Cloud Run deployment is optional if a GCP project, quota, and public/private access model are approved.
- **Decision Pending:** Whether to deploy Phase 5 containers to Google Cloud Run (and if so, confirm GCP project ID, region, memory/CPU sizing for FFmpeg+ONNX, and `--allow-unauthenticated` vs IAM-protected access). Note: local `gcloud` CLI also showed a bundled-Python path error during Phase 0 inspection and would need local fix or Cloud Shell if Cloud Run deployment is chosen.

---

## ADR-011: Demo Source Footage Selection & Licensing
- **Status:** **Needs Human Approval**
- **Context:** Replay4D strictly prohibits presenting synthetic fixtures as real camera footage. Real single-camera (and optional dual-camera) urban intersection footage is needed by Phase 2 / Phase 5.
- **Decision Pending:** Confirm preferred source of real urban intersection test clip(s) (e.g., locally recorded fixed-angle clip, permissive Creative Commons traffic video, or open academic intersection dataset sample) and whether footage may be stored locally only (gitignored) vs bundled.
