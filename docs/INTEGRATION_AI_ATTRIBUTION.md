# Phase 2 Integration AI Attribution — Replay4D

This file records AI assistance on the `integration/phase-2` branch separately from developer-specific attribution files to preserve clean concurrent merge history.

Git commits preserve human-only authorship (`saiusesgithub`).

## Log

| Date | Phase / Checkpoint | Scope of AI Assistance | Tool |
| :--- | :--- | :--- | :--- |
| 2026-12-28 | Phase 2 Integration | Created `integration/phase-2` from `origin/develop` (`375fd43`), merged exact verified checkpoints `a291042` (frontend) and `32e68c3` (backend) with `--no-ff`; configured port `8010` override avoiding unrelated process on `8000`; reproduced `prepare_demo.py` real-video highway reconstruction; wired frontend end-to-end (`resolveMediaUrl`, `updateCameraSync`, `workingProject`/`workingCameras`, live SSE + fallback polling, real `reference_frame.jpg` + dynamic `scene_bounds` calibration grid, synced H.264 `cfr_proxy` `<video>` + tight 2D bbox overlay); built calibrated divided-highway static geometry renderer (`sceneLayout.ts`, `CalibratedHighwayEnvironment.tsx`) preserving synthetic 4-way intersection verbatim; verified full test suites, production build, and live browser screenshots. | Antigravity (Gemini coding assistant) |
| 2026-12-28 | Phase 3 Live Gemini & Stabilization | Merged exact backend checkpoint `12d4629` (`--no-ff`); resolved relative `DATA_DIR`/`WEIGHTS_DIR` CWD sensitivity in `apps/api/replay4d/config.py` with unit tests; fixed two live `google-genai` `response_schema` incompatibilities in `analyzer.py`/`qa.py` (`lt`/`gt` -> `ge`/`le`, `_EvidenceRefPayload` without `extra="forbid"`) and verified live `gemini-3.8-flash` analysis, layout refinement, events, and Q&A on `proj_59c3e7362e7e`; updated frontend (`sceneLayout.ts`, `CalibratedHighwayEnvironment.tsx`, `SceneRig.tsx`, `Viewport3D.tsx`, `LeftOutlinerPanel.tsx`, `GeminiInsightsPanel.tsx`) to consume valid `gemini_refined` layouts safely with calibrated fallback; replaced Drei `<Html>` with single-root `ProjectedLabels.tsx` eliminating React 19 `removeChild` errors; kept `VideoEvidenceMonitor` mounted with `MEDIA_ERR_ABORTED` handling; completed read-only `gcloud` deployment audit, full test suites, production build, and live browser E2E verification. | Antigravity (Gemini coding assistant) |
