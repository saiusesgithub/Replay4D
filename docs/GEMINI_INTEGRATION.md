# Gemini Runtime Integration — Replay4D

Gemini is a core runtime intelligence layer inside Replay4D—responsible for **semantic understanding, layout inference, visual cross-camera assistance, structured event interpretation, and evidence-grounded Q&A**—while deterministic computer vision and projective geometry own all frame-level coordinates and tracking.

---

## 1. SDK, Credentials & Model Discovery

### 1.1 Official SDK & Security
- **SDK:** Official Python **`google-genai`** package (`from google import genai`, `from google.genai import types`). Never use the deprecated `google-generativeai` package.
- **Credentials:** `GEMINI_API_KEY` is read strictly server-side in `apps/api/replay4d/config.py` via environment variables / local `.env` (gitignored). The frontend **never** holds or receives the API key.

### 1.2 Runtime Model Discovery (Zero Invented Model IDs)
Replay4D **never** hardcodes unverified model strings. At backend startup (and refreshable on demand), `GeminiModelRegistry` runs:

1. Call `client.models.list()`.
2. Filter models that support content generation (`"generateContent"` in `supported_actions` / capabilities) and exclude embedding/audio-only/legacy deprecated entries.
3. Rank discovered multimodal-capable models into two runtime slots:
   - **`interactive_model` (default):** Newest stable Flash-tier multimodal model discovered in the account's live catalog (low latency, cost-efficient for scene analysis, layout, and interactive Q&A).
   - **`deep_reasoning_model` (optional):** Newest stable Pro-tier multimodal model if available and requested for complex dual-camera disambiguation or deep event reasoning (falls back cleanly to `interactive_model`).
4. **Explicit override:** If `GEMINI_MODEL` is set in the environment, validate that the configured ID exists in `client.models.list()` before using it; otherwise report a clear configuration error rather than guessing.
5. **Auditability:** Record the exact discovered `model_id` inside `GeminiModelInfo` on every persisted analysis and Q&A response.

---

## 2. Six Runtime Responsibilities

| # | Capability | Inputs Sent to Gemini | Validated Output Schema | Provenance & Guardrail |
| :--- | :--- | :--- | :--- | :--- |
| **1** | **Scene & Layout Understanding** | 1–2 reference keyframes (768–1024 px JPEG) + camera labels + metric scene bounds | `SceneLayoutInference` (intersection arm count/orientations, lane counts, crosswalk presence, lighting/time-of-day, prose summary) | Tagged `inferred`. Applied as editable static scene geometry; never alters calibrated camera homography `H`. |
| **2** | **Environmental Object Identification** | Reference keyframes + projected world ground-grid overlay image so Gemini sees metric zones (`N/S/E/W`, `10m` grid) | `StaticPropProposal[]` (traffic lights, stop signs, sidewalks, nearby buildings, trees with coarse quadrant/zone placement) | Tagged `inferred`. Mapped onto parametric static geometry outside active drivable lanes so props never block tracked vehicles. |
| **3** | **Cross-Camera Association Assistance** | Only invoked for **ambiguous geometric candidate pairs** (`1.5 m < d_med <= 4.5 m`): side-by-side cropped thumbnails of Track A and Track B at matching timestamps + class/speed summary | `VisualMatchAssessment` (`likely_same_object`, `visual_confidence`, shared visual traits like body style/color, rationale, uncertainty) | Tagged `inferred`. Combined with geometric score; never blindly merges two tracks that violate hard geometric/temporal gates; surfaced in UI for confirmation. |
| **4** | **Trajectory & Event Interpretation** | Compact deterministic trajectory digest (JSON summary per `WorldObject`: entry/exit arm, timestamps, stop intervals, turn direction, min pairwise object clearance, speed profile) + 4–8 uniformly/event-spaced keyframes | `SceneEventAnnotation[]` (turns, stops, pedestrian crossings, close-proximity interactions, queue buildup) with `start_s`, `end_s`, `involved_object_ids`, `confidence_level`, `uncertainty_note`, `evidence_refs` | Tagged `inferred`. Server verifies every cited `object_id` and timestamp exists within the scene timeline. |
| **5** | **Natural-Language Scene Q&A** | User question + optional active playhead timestamp & selected `object_id` + structured scene/trajectory digest + 2–4 targeted keyframes around relevant timestamps | `GeminiQueryResponse` (`answer`, `confidence_level`, `uncertainty_note`, clickable `evidence_refs`, `suggested_focus_timestamp_s`, `suggested_object_ids`) | Tagged `inferred`. System prompt strictly instructs Gemini to state when information is **unavailable** rather than guessing unseen details (e.g., driver intent, license plates, off-camera events). |
| **6** | **Structured Output Validation & Grounding** | Every Gemini call uses `GenerateContentConfig(response_mime_type="application/json", response_schema=PydanticModel, temperature=0.2)` | Re-validated server-side via Pydantic v2 + referential integrity validator | Invalid/hallucinated IDs are stripped or flagged; malformed outputs trigger at most 1 strict repair retry, then fail gracefully with `status: "error"`. |

---

## 3. Grounding & Referential Integrity Pipeline

Before any Gemini payload is persisted or sent to the browser, `apps/api/replay4d/gemini/validator.py` runs deterministic checks:

1. **Schema validation:** Parse response JSON with strict Pydantic v2 model.
2. **Entity grounding:** Verify every `object_id`, `track_id`, and `camera_id` referenced in `involved_object_ids` or `evidence_refs` exists in the current `SceneReconstructionBundle`. Drop ungrounded IDs and append an uncertainty note if any were removed.
3. **Temporal clamping:** Verify every `timestamp_s`, `start_s`, and `end_s` lies within `[0.0, timeline.duration_s]` and `start_s <= end_s`.
4. **Epistemic tagging:** Force `provenance = "inferred"` on all Gemini-derived objects and require non-empty `uncertainty_note` on every event annotation and Q&A answer.
5. **No coordinate overwrite rule:** Gemini outputs cannot mutate `WorldObject.samples` positions/velocities. Gemini may enrich semantic appearance fields (`display_label`, `subtype`, `dominant_color_hex`) tagged `appearance_provenance = "inferred"`.

---

## 4. Context Packaging, Cost & Latency Discipline

Hackathon reliability requires tight token budgets and predictable response times:

- **Image downsampling:** Resize keyframes to `max 1024 px` long edge (`JPEG quality 82`) before sending (~60–120 KB per frame). Send `1–2` keyframes for layout, `4–8` keyframes for event interpretation, and `2–4` targeted frames for Q&A.
- **Compact trajectory digest:** Never send raw 30 FPS per-frame coordinate arrays to Gemini. Summarize each `WorldObject` into a compact deterministic digest (~80–120 tokens/object):
  - `object_id`, `class_name`, `first_seen_s`, `last_seen_s`, `cameras`
  - Entry/exit compass quadrant, net displacement, path curvature/turn classification (`straight`, `left_turn`, `right_turn`, `u_turn`, `stationary`)
  - Mean/max speed (rounded to `0.1 m/s`), stop intervals (`speed < 0.4 m/s` for `>= 1.5 s`)
  - Top pairwise close-proximity encounters (`min_distance_m <= 6.0 m` with exact timestamp & combined uncertainty!)
- **Deterministic caching:** Cache `GeminiSceneAnalysis` on disk inside `data/projects/{id}/gemini_cache/` keyed by `sha256(project.revision_hash + prompt_version + model_id)`. Re-opening a project or scrubbing the timeline makes **zero** Gemini API calls.
- **Explicit triggers:** Gemini analysis runs on explicit user action (**Analyze scene** or checkbox during reconstruction) and Q&A runs only on user submission.

---

## 5. Graceful Degradation & Error Handling

| Failure Condition | System Behavior |
| :--- | :--- |
| `GEMINI_API_KEY` not configured | `/api/v1/health` reports `gemini.status = "unconfigured"`. Entire CV + 3D workstation functions normally; Gemini panel shows concise setup instructions and `unavailable` status. |
| API rate limit (`429`) or transient `5xx` | Bounded exponential backoff (max 2 retries, capped at 6 s total); returns structured `status: "error"` without crashing reconstruction. |
| Invalid JSON / schema failure | Single repair retry with explicit Pydantic error feedback; if still invalid, store `status: "error"` and keep deterministic reconstruction intact. |
| Automated tests (`pytest` / `Playwright`) | Inject deterministic `MockGeminiClient` via dependency override so tests run offline with zero API credit consumption. |
