from __future__ import annotations

import hashlib
import json
import time
from typing import Any, Literal

from pydantic import BaseModel, Field

from replay4d.config import get_settings
from replay4d.gemini.context_builder import (
    build_trajectory_digest,
    extract_keyframes_jpeg,
    render_grid_overlay_jpeg,
)
from replay4d.gemini.model_registry import discover_gemini_model
from replay4d.gemini.validator import (
    apply_inferred_layout_safely,
    build_validated_scene_analysis,
)
from replay4d.models import (
    EvidenceReference,
    GeminiAnalyzeRequest,
    GeminiModelInfo,
    GeminiSceneAnalysis,
    SceneEventAnnotation,
    SceneReconstructionBundle,
    StaticSceneGeometry,
)
from replay4d.scene.builder import default_unavailable_gemini_analysis
from replay4d.storage import ProjectStore

PROMPT_VERSION = "replay4d-gemini-v2"


class _SuggestedRoadArmPayload(BaseModel):
    arm_id: str
    direction_deg: float = Field(ge=0.0, le=359.99)
    length_m: float = Field(ge=1.0)
    width_m: float = Field(ge=1.0)
    lanes_inbound: int = Field(ge=0)
    lanes_outbound: int = Field(ge=0)
    has_crosswalk: bool = False
    has_sidewalk: bool = False


class _SuggestedPropPayload(BaseModel):
    prop_type: Literal[
        "traffic_light",
        "stop_sign",
        "street_lamp",
        "tree",
        "bollard",
        "median",
        "building_block",
    ]
    x_m: float
    z_m: float
    label: str | None = None


class _EvidenceRefPayload(BaseModel):
    ref_type: Literal["camera_frame", "world_object", "time_range", "cross_camera_pair"]
    camera_id: str | None = None
    object_id: str | None = None
    track_id: str | None = None
    timestamp_s: float | None = Field(default=None, ge=0)
    end_timestamp_s: float | None = Field(default=None, ge=0)
    note: str = Field(min_length=1)


def _to_evidence_refs(refs: list[_EvidenceRefPayload]) -> list[EvidenceReference]:
    return [
        EvidenceReference(
            ref_type=r.ref_type,
            camera_id=r.camera_id,
            object_id=r.object_id,
            track_id=r.track_id,
            timestamp_s=r.timestamp_s,
            end_timestamp_s=r.end_timestamp_s,
            note=r.note.strip() or "Observed in scene evidence.",
        )
        for r in refs
    ]


class _EventPayload(BaseModel):
    event_id: str
    event_type: Literal[
        "vehicle_turn",
        "vehicle_stop",
        "pedestrian_crossing",
        "close_proximity",
        "lane_change",
        "queue_buildup",
        "signal_change",
        "other",
    ]
    title: str
    summary: str
    start_s: float = Field(ge=0)
    end_s: float = Field(ge=0)
    severity: Literal["info", "notable", "caution"]
    involved_object_ids: list[str] = Field(default_factory=list)
    confidence_level: Literal["high", "medium", "low"]
    uncertainty_note: str
    evidence_refs: list[_EvidenceRefPayload] = Field(default_factory=list)


class _SceneAnalysisLLMPayload(BaseModel):
    scene_summary: str
    lighting_preset: Literal["daylight", "overcast", "dusk", "night"] = "daylight"
    environment_observations: list[str] = Field(default_factory=list)
    suggested_road_arms: list[_SuggestedRoadArmPayload] = Field(default_factory=list)
    suggested_props: list[_SuggestedPropPayload] = Field(default_factory=list)
    events: list[_EventPayload] = Field(default_factory=list)
    limitations_note: str


def make_genai_client(api_key: str | None = None) -> Any:
    from google import genai

    key = api_key if api_key is not None else get_settings().gemini_api_key
    if not key or not key.strip():
        raise RuntimeError("GEMINI_API_KEY is not configured.")
    return genai.Client(api_key=key.strip())


def compute_analysis_cache_key(
    revision_hash: str,
    model_id: str,
    include_layout_refinement: bool,
) -> str:
    h = hashlib.sha256()
    h.update(f"{PROMPT_VERSION}|{revision_hash}|{model_id}|layout={include_layout_refinement}".encode("utf-8"))
    return h.hexdigest()[:24]


def call_gemini_structured(
    client: Any,
    model_id: str,
    contents: list[Any],
    response_schema: type[BaseModel],
    system_instruction: str,
    max_retries: int = 2,
) -> BaseModel:
    from google.genai import types

    config = types.GenerateContentConfig(
        response_mime_type="application/json",
        response_schema=response_schema,
        system_instruction=system_instruction,
        temperature=0.2,
    )

    last_err: Exception | None = None
    for attempt in range(max_retries + 1):
        try:
            response = client.models.generate_content(
                model=model_id,
                contents=contents,
                config=config,
            )
            text = getattr(response, "text", None)
            if not text:
                raise RuntimeError("Gemini returned an empty response body.")
            return response_schema.model_validate_json(text)
        except Exception as exc:
            last_err = exc
            msg = str(exc).lower()
            is_transient = any(tok in msg for tok in ("429", "500", "502", "503", "504", "rate", "quota", "timeout"))
            if attempt < max_retries and is_transient:
                time.sleep(min(4.0, 1.0 * (2 ** attempt)))
                continue
            # Single repair retry on JSON/schema error
            if attempt == 0 and any(tok in msg for tok in ("validation", "json", "parse")):
                repair_prompt = (
                    f"Your previous output failed strict schema validation with: {exc}. "
                    "Return ONLY valid JSON matching the exact requested schema."
                )
                contents = [*contents, repair_prompt]
                continue
            break

    assert last_err is not None
    raise last_err


def _build_image_part(jpeg_bytes: bytes) -> Any:
    try:
        from google.genai import types

        return types.Part.from_bytes(data=jpeg_bytes, mime_type="image/jpeg")
    except Exception:
        return {"mime_type": "image/jpeg", "data": jpeg_bytes}


def _to_scene_events(events: list[_EventPayload]) -> list[SceneEventAnnotation]:
    out: list[SceneEventAnnotation] = []
    for evt in events:
        out.append(
            SceneEventAnnotation(
                event_id=evt.event_id,
                event_type=evt.event_type,
                title=evt.title,
                summary=evt.summary,
                start_s=evt.start_s,
                end_s=max(evt.start_s, evt.end_s),
                severity=evt.severity,
                involved_object_ids=evt.involved_object_ids,
                confidence_level=evt.confidence_level,
                uncertainty_note=evt.uncertainty_note,
                evidence_refs=_to_evidence_refs(evt.evidence_refs),
                provenance="inferred",
            )
        )
    return out


def analyze_scene(
    bundle: SceneReconstructionBundle,
    store: ProjectStore,
    request: GeminiAnalyzeRequest,
    client: Any | None = None,
) -> tuple[GeminiSceneAnalysis, StaticSceneGeometry]:
    """Run Gemini runtime scene understanding, prop suggestions, and event detection."""
    settings = get_settings()
    if client is None and not settings.gemini_configured:
        return (
            default_unavailable_gemini_analysis(
                "GEMINI_API_KEY is not configured. Add it to .env to enable Gemini scene intelligence."
            ),
            bundle.static_scene,
        )

    try:
        active_client = client if client is not None else make_genai_client(settings.gemini_api_key)
        model_info: GeminiModelInfo = discover_gemini_model(
            active_client,
            override_model_id=settings.gemini_model,
            tier="interactive",
        )
    except Exception as exc:
        return (
            GeminiSceneAnalysis(
                status="error",
                unavailable_reason=f"Gemini model discovery failed: {exc}",
                model_info=None,
                scene_summary=None,
                environment_observations=[],
                events=[],
                limitations_note=None,
                generated_at_iso=None,
                cache_key=None,
                provenance="unavailable",
            ),
            bundle.static_scene,
        )

    cache_key = compute_analysis_cache_key(
        revision_hash=bundle.project.revision_hash,
        model_id=model_info.model_id,
        include_layout_refinement=request.include_layout_refinement,
    )
    if not request.force_refresh:
        cached = store.get_cached_gemini_analysis(bundle.project.project_id, cache_key)
        if cached is not None and cached.status == "available":
            return cached, bundle.static_scene

    digest = build_trajectory_digest(bundle)
    keyframes = extract_keyframes_jpeg(store, bundle.project.project_id, bundle, max_frames=5)

    contents: list[Any] = [
        (
            "Analyze this fixed-camera traffic scene using the deterministic trajectory digest "
            "and representative keyframes. Carefully inspect the actual road geometry — do NOT "
            "assume it is a 4-way urban intersection! Populate `suggested_road_arms` to match "
            "the actual visible road layout using the 4m calibrated ground grid (e.g., if it is a "
            "divided straight highway/motorway corridor, emit 2 opposing arms along 0 and 180 deg "
            "with accurate total carriageway width_m and actual lanes_inbound / lanes_outbound counts, "
            "with has_crosswalk=false and has_sidewalk=false; if it is a 4-way intersection, emit 4 arms "
            "with crosswalks/sidewalks as visible). Also identify lighting observations, suggest safe "
            "static environmental props outside active drivable lanes, and detect meaningful traffic "
            "events grounded strictly in the provided object_ids, camera_ids, and timeline timestamps.\n\n"
            f"TRAJECTORY_DIGEST_JSON:\n{json.dumps(digest, indent=2)}"
        )
    ]

    if request.include_layout_refinement and bundle.cameras:
        grid_jpg = render_grid_overlay_jpeg(
            store,
            bundle.project.project_id,
            bundle.cameras[0],
            bundle.project.scene_bounds,
        )
        if grid_jpg is not None:
            contents.append("Reference frame with calibrated metric ground-plane grid (4m spacing):")
            contents.append(_build_image_part(grid_jpg))

    for cam_id, ts, jpg in keyframes:
        contents.append(f"Keyframe from camera_id='{cam_id}' at scene_time_s={ts:.2f}s:")
        contents.append(_build_image_part(jpg))

    system_instruction = (
        "You are Replay4D's spatial scene reasoning engine. "
        "Deterministic CV owns all positions and speeds; NEVER invent new object IDs, camera IDs, "
        "or out-of-range timestamps. Only reference IDs present in TRAJECTORY_DIGEST_JSON. "
        "Explicitly state uncertainty notes and limitations (monocular occlusion, approximate homography, "
        "no license plate or facial identification)."
    )

    try:
        parsed = call_gemini_structured(
            client=active_client,
            model_id=model_info.model_id,
            contents=contents,
            response_schema=_SceneAnalysisLLMPayload,
            system_instruction=system_instruction,
        )
        assert isinstance(parsed, _SceneAnalysisLLMPayload)
    except Exception as exc:
        return (
            GeminiSceneAnalysis(
                status="error",
                unavailable_reason=f"Gemini scene analysis failed: {exc}",
                model_info=model_info,
                scene_summary=None,
                environment_observations=[],
                events=[],
                limitations_note=None,
                generated_at_iso=None,
                cache_key=cache_key,
                provenance="unavailable",
            ),
            bundle.static_scene,
        )

    analysis = build_validated_scene_analysis(
        scene_summary=parsed.scene_summary,
        environment_observations=parsed.environment_observations,
        raw_events=_to_scene_events(parsed.events),
        limitations_note=parsed.limitations_note,
        model_info=model_info,
        cache_key=cache_key,
        bundle=bundle,
    )

    updated_scene = bundle.static_scene
    if request.include_layout_refinement:
        updated_scene = apply_inferred_layout_safely(
            static_scene=bundle.static_scene,
            suggested_road_arms=[a.model_dump() for a in parsed.suggested_road_arms],
            suggested_props=[p.model_dump() for p in parsed.suggested_props],
            lighting_preset=parsed.lighting_preset,
        )

    store.save_cached_gemini_analysis(bundle.project.project_id, cache_key, analysis)
    return analysis, updated_scene
