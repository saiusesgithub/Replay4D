# Testing & Verification Strategy — Replay4D

Replay4D combines projective math, computer vision tracking, real-time 3D rendering, video synchronization, and structured LLM reasoning. Every layer is verified deterministically so bugs are caught in thin slices before reaching the demo.

---

## 1. Testing Pyramid & Tooling

| Layer | Tooling | Scope & Speed | External Network / API Credits |
| :--- | :--- | :--- | :--- |
| **1. Backend Math & CV Unit Tests** | `pytest` | Homography, Jacobian uncertainty, ByteTrack, Kalman/RTS, multi-cam fusion, interpolation (`< 5 s`) | None (offline) |
| **2. Contract Parity & API Tests** | `pytest` + `vitest` + FastAPI `TestClient` | JSON Schema ↔ Pydantic ↔ Zod parity, REST/SSE routes, path-traversal safety, Gemini referential validator (`< 10 s`) | None (MockGeminiClient) |
| **3. Frontend Logic Unit Tests** | `vitest` + `@testing-library/react` | Hermite/slerp interpolation, occlusion visibility cutoff, sync clock math, Zustand store (`< 5 s`) | None (offline) |
| **4. End-to-End Browser Tests** | `Playwright` | Real Next.js + FastAPI local stack: fixture load, calibration UI, reconstruction playback, 2D/3D selection, Q&A citation jump (`~30–60 s`) | None (mocked Gemini) |
| **5. Visual, Perf & A11y Audit** | Chrome DevTools plugin (`chrome-devtools`) | WebGL canvas verification, console/network hygiene, frame pacing, WCAG AA contrast, keyboard navigation | Local dev server |
| **6. Live Gemini Smoke Test** *(Manual / Opt-In)* | `pytest -m live_gemini` | Single low-cost smoke test verifying `client.models.list()` + structured schema round-trip against live API | Minimal (manual opt-in only) |

---

## 2. Critical Invariants & Test Cases

### 2.1 Geometric & CV Correctness (`apps/api/tests/cv/`)
- **Exact Homography Recovery:** Given synthetic world points `(x, z)` projected through a known camera matrix onto an image plane, `solve_homography()` recovers ground positions to `< 0.01 m` RMSE without noise and `< 0.35 m` RMSE under `±2 px` Gaussian pixel noise.
- **Degenerate Calibration Rejection:** `< 4` points, collinear points, or degenerate tiny-area point clusters raise structured validation errors (`status = "invalid"`).
- **Jacobian Uncertainty Monotonicity:** Points closer to the simulated camera horizon strictly produce larger `position_uncertainty_m` than near-field points, and floor clamping guarantees `position_uncertainty_m >= 0.15 m`.
- **ByteTrack Occlusion Recovery:** A synthetic crossing scenario with a 3-frame drop/low-confidence dip retains track identity without splitting prematurely.
- **Kalman/RTS Smoother & Zero Lag:** Noisy synthetic trajectory is smoothed with lower RMSE than raw input and exhibits zero causal phase lag (critical so 3D cars do not lag behind the video!).
- **Heading Anti-Spin Rule:** Stationary objects (`speed < 0.45 m/s`) retain constant heading under noisy jitter instead of spinning erratically.
- **Dual-Camera Inverse-Variance Fusion:** Fusing one near-field low-variance camera and one far-field high-variance camera yields lower mean positional error than either single camera alone.

### 2.2 Interpolation & Epistemic Invariants (`apps/api/tests/` & `apps/web/tests/`)
- **No Extrapolation:** Querying an object at `t < first_seen_s` or `t > last_seen_s` returns `visible = false` (`unavailable`).
- **Occlusion Cutoff:** Gaps `<= max_interpolation_gap_s` return `interpolation_mode = "bridged_occlusion"`; gaps `> max_interpolation_gap_s` return `visible = false`.
- **Synthetic Fixture Guard:** Real project creation endpoints always enforce `is_synthetic = false`; only explicit fixture loader sets `is_synthetic = true` with mandatory `synthetic_notice`.

### 2.3 Gemini Grounding & Safety Tests (`apps/api/tests/gemini/`)
- **Referential Integrity Sanitizer:** Inject a mocked Gemini response citing a nonexistent `object_id = "obj_999"` and out-of-range `timestamp_s = 999.0`; verify validator strips invalid references, clamps/rejects bad timestamps, and appends an explicit uncertainty note.
- **No Geometry Overwrite:** Confirm `GeminiSceneAnalysis` never mutates `WorldObject.samples` positions or velocities.
- **Offline / Missing-Key Resilience:** With `GEMINI_API_KEY=""`, `/api/v1/health` reports `gemini: unconfigured`, reconstruction succeeds cleanly, and `/gemini/query` returns structured `unavailable` status (never HTTP 500).
- **Cache Hit Verification:** Calling `/gemini/analyze` twice on the same `revision_hash` invokes the underlying SDK client exactly once.

### 2.4 Frontend & Playwright E2E Scenarios (`apps/web/tests/`)
1. **Workstation Smoke (Synthetic Fixture):** Opens directly into workstation (no marketing hero), displays `Synthetic test fixture` banner, renders non-blank WebGL `<canvas>`, advances playhead smoothly on `Space`, updates timecode in `tabular-nums`.
2. **Calibration Validation Flow:** Upload tiny valid test clip (generated via `ffmpeg` in test setup), pick 4 points on canvas + grid, assert RMSE readout appears and projected grid overlay renders.
3. **Bidirectional Selection & Evidence Jump:** Select object in 3D/Outliner → inspector displays `Measured`/`Estimated`/`Inferred` labels; submit mocked Gemini Q&A → click evidence citation → assert timeline playhead seeks to cited `timestamp_s` and selected `object_id` updates.
4. **Security & Hygiene Audit (Chrome DevTools):** Verify zero console errors, zero failed local asset requests, and zero occurrences of `GEMINI_API_KEY` or server credentials in browser network payloads or JS bundles.

---

## 3. Standard Verification Commands (Phase 1+)

```powershell
# Backend tests (offline, deterministic)
uv run --directory apps/api pytest

# Contracts & Frontend unit tests + typecheck + production build
pnpm --filter @replay4d/contracts test
pnpm --filter @replay4d/web typecheck
pnpm --filter @replay4d/web test
pnpm --filter @replay4d/web build

# End-to-end Playwright suite (against local dev servers)
pnpm --filter @replay4d/web test:e2e
```

Live Gemini API verification runs strictly on explicit developer invocation (`uv run --directory apps/api pytest -m live_gemini`) so routine test runs never spend API credits.
