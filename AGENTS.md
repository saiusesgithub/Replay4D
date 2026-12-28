# AGENTS.md — Engineering Rules & Collaboration Contract

This file governs all human and AI engineering work inside the `Replay4D` workspace. Every contributor and subagent must read this file before modifying code.

---

## 1. Non-Negotiable Engineering Guardrails

### Epistemic Truthfulness
- **Never fabricate data.** Do not synthesize fake detections, trajectories, confidence values, camera intrinsics, GPS coordinates, or event timestamps for real user projects.
- **Tag every derived value with provenance:** `measured`, `estimated`, `inferred`, or `unavailable` (see [docs/DATA_CONTRACTS.md](docs/DATA_CONTRACTS.md)).
- **Do not claim forensic accuracy.** Replay4D provides approximate semantic and spatial visualization with explicitly surfaced error bounds (e.g., homography reprojection RMSE in meters, occlusion gap indicators).
- **Isolate synthetic fixtures.** Synthetic trajectory/video fixtures belong strictly in `packages/contracts/fixtures/` or test directories, must carry `"is_synthetic": true`, and must display an unmistakable synthetic-fixture indicator if loaded in dev mode.

### Deterministic Math vs. LLM Responsibilities
- **Computer vision and geometry own numbers:** Bounding boxes, ByteTrack IDs, planar homography projection, ground-plane coordinates, velocities, and temporal interpolation are computed deterministically in Python/NumPy/OpenCV and TypeScript.
- **Gemini owns semantics and reasoning:** Scene layout interpretation, environmental object identification, cross-camera candidate assistance, structured event summaries, and evidence-grounded Q&A.
- **Never treat LLM-generated coordinates as unquestioned ground truth.** If Gemini suggests an object location or cross-camera link, store it as `inferred` with confidence and evidence references, requiring either geometric validation or user confirmation before altering trajectory geometry.

### Gemini API Discipline
- Use only the official **`google-genai`** Python SDK (`from google import genai`). Never use the legacy `google-generativeai` library.
- **Never invent or hardcode unverified model IDs.** Discover available models at runtime via `client.models.list()`, select according to capability policy in [docs/GEMINI_INTEGRATION.md](docs/GEMINI_INTEGRATION.md), and allow explicit override via environment variables (`GEMINI_MODEL`).
- **Never expose API keys in frontend bundles, logs, or Git commits.** All Gemini calls run server-side inside `apps/api`.
- **Avoid wasteful API spending.** Cache results by content hash / project revision, downsample keyframes cleanly, and never invoke Gemini automatically during scrubbing, frame renders, or unit tests (mock Gemini in automated tests).

### Infrastructure & Cost Constraints
- Single-camera reconstruction must work end-to-end before enabling multi-camera fusion.
- Basic reconstruction must run on **CPU-only** hardware without requiring CUDA/GPU.
- Keep the entire app functional **locally** (`apps/api` + `apps/web` + local disk storage) with zero cloud dependency.
- Do not introduce paid third-party services, SaaS APIs, or copyleft dependencies without documented approval in [docs/DECISIONS.md](docs/DECISIONS.md).

---

## 2. Incremental Implementation Workflow

All coding phases follow thin, verifiable vertical slices:
1. **Contract first:** Update canonical schemas in `packages/contracts/` before changing API payloads or UI consumers.
2. **One logical slice at a time:** Keep changes small, focused, and independently testable.
3. **Keep the build green:** After each slice, run the affected test, typecheck, and lint commands before committing or moving on.
4. **No drive-by refactors:** Touch only files within the active task scope. Record out-of-scope observations instead of altering unrelated modules.
5. **Simplicity first:** Prefer straightforward functions and explicit data structures over premature abstractions or plugin frameworks.

---

## 3. Frontend Workstation Craft Standards

The web frontend (`apps/web`) must follow [docs/UI_SPEC.md](docs/UI_SPEC.md):
- Open directly into the **3D reconstruction workstation** (no marketing hero banner or generic SaaS dashboard).
- Use the defined neutral dark graphite studio palette inspired by **Blender** and **DaVinci Resolve**, with Signal Amber (`#E59B2C`) as the primary selection/playhead accent and WCAG AA (`>= 4.5:1`) text contrast.
- Use at most **2 font families** (`Inter` / `IBM Plex Sans` + `JetBrains Mono` with `tabular-nums` for coordinates and timecodes) and a disciplined compact typography scale in sentence case.
- Avoid decorative clutter: no eyebrow kickers, no decorative badges/chips, no nested card-in-card borders, no fake `"LIVE"` indicators, and no `transition: all`.
- High-frequency playback updates (`60 FPS` scrubbing/playback) must flow through transient Zustand refs/subscriptions rather than re-rendering the full React component tree every frame.
- Visually verify UI changes on desktop viewports using Playwright and Chrome DevTools checks.

---

## 4. Monorepo Ownership Boundaries

To enable parallel multi-agent execution in Phases 1–5 without merge conflicts, each directory has a single primary owner:

| Workstream / Role | Owned Paths (Write Access) | Read-Only Dependencies |
| :--- | :--- | :--- |
| **Contracts & Fixtures** | `packages/contracts/**` | `docs/DATA_CONTRACTS.md` |
| **Media & CV Pipeline** | `apps/api/replay4d/media/**`, `apps/api/replay4d/cv/**`, `apps/api/replay4d/scene/**` | `packages/contracts/**`, `apps/api/replay4d/models/**` |
| **API, Storage & Gemini** | `apps/api/replay4d/main.py`, `config.py`, `models/**`, `storage/**`, `jobs/**`, `routes/**`, `gemini/**` | `packages/contracts/**`, CV pipeline interfaces |
| **3D Engine & Assets** | `apps/web/src/components/viewport3d/**`, `apps/web/src/lib/interpolation.ts`, `apps/web/src/lib/coordinates.ts` | `packages/contracts/**`, `apps/web/src/store/**` |
| **Workstation UI & Timeline** | `apps/web/src/app/**`, `apps/web/src/store/**`, `apps/web/src/lib/api.ts`, `apps/web/src/components/{shell,video,timeline,inspector,gemini}/**` | `packages/contracts/**`, viewport3d props |
| **QA & Verification** | `apps/api/tests/**`, `apps/web/tests/**`, `scripts/verify*` | All source directories (read-only during test authoring) |

**Cross-boundary rule:** Any change to shared contracts (`packages/contracts/**`), Zustand store interfaces (`apps/web/src/store/**`), or Python Pydantic models (`apps/api/replay4d/models/**`) must land in a dedicated contract commit before dependent agents integrate against it.

---

## 5. Git Authorship & Attribution Policy

- **Preserve human-only Git authorship.** Never invent author names/emails, never override the user's configured `user.name` / `user.email`, and never add AI `Co-authored-by:` trailers.
- Record AI-assisted contributions transparently in [docs/AI_ATTRIBUTION.md](docs/AI_ATTRIBUTION.md).
- Run `git status --short` and `git diff --check` before every commit; never stage secrets, `.env` files, video binaries, or temporary scratch files.

---

## 6. Verification Gates

Before declaring any implementation phase done:
- Backend: `pytest` passes, Pydantic/JSON schema validation passes, no untracked artifacts left in workspace.
- Frontend: `tsc --noEmit`, lint, `vitest`, and production build (`next build`) pass cleanly.
- End-to-End: Playwright smoke flows pass against local backend + frontend; Chrome DevTools check confirms zero console errors and stable WebGL rendering.
