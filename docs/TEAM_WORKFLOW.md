# Team Workflow & Parallel Development Guide — Replay4D

Replay4D is developed concurrently by two engineers working on separate Windows machines with independent Antigravity accounts:

- **Sai Srujan Punati** — Technical Lead: shared contracts, frontend workstation, 3D engine, integration, and deployment.
- **Vijay Kumar Amani** — Backend Lead: FastAPI services, media processing, computer vision pipeline, reconstruction algorithms, and Gemini runtime integration.

---

## 1. Exact File Ownership Boundaries

To eliminate merge conflicts during parallel work, every path has a single primary owner:

| Developer | Exclusive Write Ownership | Read-Only Dependencies |
| :--- | :--- | :--- |
| **Sai Srujan Punati** | `apps/web/**`, `packages/contracts/**`, root shared config (`package.json`, `pnpm-workspace.yaml`, `.gitignore`, `.env.example`, `docker-compose.yml`, deployment configs), shared docs (`README.md`, `AGENTS.md`, `docs/PRODUCT_SPEC.md`, `docs/ARCHITECTURE.md`, `docs/DATA_CONTRACTS.md`, `docs/UI_SPEC.md`, `docs/IMPLEMENTATION_PLAN.md`, `docs/DEMO_PLAN.md`, `docs/DECISIONS.md`, `docs/TEAM_WORKFLOW.md`), integration/E2E tests (`tests/**`, `apps/web/tests/**`) | `apps/api/**` (OpenAPI spec & runtime endpoints) |
| **Vijay Kumar Amani** | `apps/api/**` (FastAPI routes, `replay4d/media/**`, `replay4d/cv/**`, `replay4d/scene/**`, `replay4d/gemini/**`, `replay4d/storage/**`, `replay4d/jobs/**`, `replay4d/models/**`), backend dependencies (`apps/api/pyproject.toml`, `apps/api/uv.lock`), backend tests (`apps/api/tests/**`), backend-specific docs (`docs/BACKEND_*.md`, updates to `docs/RECONSTRUCTION_ALGORITHMS.md` and `docs/GEMINI_INTEGRATION.md` coordinated via PR) | `packages/contracts/**` (schemas & canonical fixture — **read-only**) |

### Shared Contract Change Rule (Mandatory)
- **Vijay must NOT modify `packages/contracts/**` directly without coordinating with Srujan.**
- If backend implementation requires a new field, enum, or endpoint change:
  1. Raise the proposed change with Srujan first.
  2. Srujan updates the canonical JSON Schema + Zod contract in `packages/contracts/` on a dedicated contract PR to `develop`.
  3. Once merged to `develop`, Vijay rebases/pulls `develop` and updates matching Pydantic models in `apps/api/replay4d/models/` so `tests/test_contract_parity.py` remains green.

---

## 2. Git Branching & Commit Rules

- `main` — Verified milestone checkpoints only (Phase 0, end-to-end integration milestones, demo release).
- `develop` — Shared integration branch where both developers merge verified feature slices.
- **Developer feature branches (branch off `develop`):**
  - Srujan: `feat/srujan-<slice>` (e.g., `feat/srujan-3d-viewport`, `feat/srujan-timeline`)
  - Vijay: `feat/vijay-<slice>` (e.g., `feat/vijay-media-calib`, `feat/vijay-yolox-bytetrack`, `feat/vijay-gemini-runtime`)
- **Daily sync routine:**
  1. Pull latest `develop` before starting a new slice (`git checkout develop; git pull origin develop`).
  2. Keep slices small and runnable (`incremental-implementation`).
  3. Run contract parity + module tests before opening a PR into `develop`.
- **Human-only Git authorship:** Each developer commits using their own configured Git `user.name` and `user.email`. Never add AI `Co-authored-by:` trailers; record AI assistance in [docs/AI_ATTRIBUTION.md](AI_ATTRIBUTION.md).
- **Never commit:** `.env`, `.env.local`, API keys, uploaded private video clips (`data/`, `*.mp4`), or model weights (`*.onnx`, `*.pt`).

---

## 3. Windows Setup Instructions (PowerShell)

### Prerequisites (Both Developers)
- Git (`git --version`)
- **Srujan (Frontend + Full-Stack Verification):** Node.js 22+ (`node --version`), `pnpm` 11+ (`pnpm --version`), Python 3.12+ & `uv` (`uv --version`)
- **Vijay (Backend + CV + Gemini):** Python 3.12 (`uv` can provision 3.12 automatically), `uv` (`uv --version`), FFmpeg on `PATH` (`ffmpeg -version`), optional Node.js/`pnpm` only if running the frontend locally.

---

### 3.1 Clone & Checkout `develop` (Vijay's First-Time Setup)

```powershell
git clone https://github.com/saiusesgithub/Replay4D.git
cd Replay4D
git checkout -b develop origin/develop
git log -1 --oneline
```

Copy the environment template (never commit `.env`):

```powershell
Copy-Item .env.example .env
```

---

### 3.2 Backend Setup & Run Commands (Vijay & Srujan)

Install base backend + contract parity test dependencies via `uv` (recommended Python 3.12 for future CV wheels):

```powershell
uv sync --directory apps/api --extra dev
```

*(When Vijay begins Phase 2 CV or Phase 4 Gemini work, install optional backend extras inside `apps/api`:)*

```powershell
# Phase 2+ Computer Vision extras (ONNX Runtime, OpenCV, NumPy, SciPy)
uv sync --directory apps/api --python 3.12 --extra dev --extra cv

# Phase 4+ Gemini SDK extra (official google-genai)
uv sync --directory apps/api --python 3.12 --extra dev --extra cv --extra gemini
```

Run backend + cross-stack contract parity tests:

```powershell
uv run --directory apps/api pytest
```

Start the local FastAPI backend (`http://127.0.0.1:8000`, OpenAPI docs at `http://127.0.0.1:8000/docs`):

```powershell
uv run --directory apps/api uvicorn replay4d.main:app --reload --host 127.0.0.1 --port 8000
```

Verify health and canonical synthetic fixture endpoints from another PowerShell tab:

```powershell
Invoke-RestMethod http://127.0.0.1:8000/api/v1/health
Invoke-RestMethod http://127.0.0.1:8000/api/v1/fixtures/synthetic-intersection | Select-Object schema_version, @{N="project_id";E={$_.project.project_id}}, @{N="objects";E={$_.world_objects.Count}}
```

---

### 3.3 Frontend & Contracts Setup & Run Commands (Srujan, Optional for Vijay)

Install workspace packages (`packages/contracts` + `apps/web`):

```powershell
pnpm install
```

Run contract parity tests, TypeScript checks, frontend tests, and production build check:

```powershell
pnpm typecheck
pnpm test:js
pnpm build:web
```

Start the local Next.js workstation (`http://localhost:3000`):

```powershell
pnpm dev:web
```

---

## 4. Single-Source Fixture Architecture

The canonical synthetic intersection fixture lives in exactly one file:

- `packages/contracts/fixtures/synthetic_intersection_v1.json`

Both stacks consume it directly with zero duplication:
- **Frontend (`apps/web`):** `import { loadSyntheticIntersectionFixture } from "@replay4d/contracts/fixtures";`
- **Backend (`apps/api`):** `replay4d.contracts_loader.load_synthetic_intersection_fixture()` resolves `packages/contracts/fixtures/synthetic_intersection_v1.json` (or `$REPLAY4D_CONTRACTS_DIR` in containerized builds).

`tests/test_contract_parity.py` enforces that only one copy of `synthetic_intersection_v1.json` exists in the repository and that it validates identically against Draft 2020-12 JSON Schema, Pydantic v2, and Zod.
