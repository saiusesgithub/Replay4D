from __future__ import annotations

import json
from typing import Any, Literal

from pydantic import BaseModel, Field

from replay4d.config import get_settings
from replay4d.gemini.analyzer import (
    _EvidenceRefPayload,
    _build_image_part,
    _to_evidence_refs,
    call_gemini_structured,
    make_genai_client,
)
from replay4d.gemini.context_builder import build_trajectory_digest, extract_keyframes_jpeg
from replay4d.gemini.model_registry import discover_gemini_model
from replay4d.gemini.validator import sanitize_query_response
from replay4d.models import (
    GeminiQueryRequest,
    GeminiQueryResponse,
    SceneReconstructionBundle,
)
from replay4d.storage import ProjectStore, new_id


class _QueryLLMPayload(BaseModel):
    answer: str
    confidence_level: Literal["high", "medium", "low", "unavailable"]
    uncertainty_note: str
    evidence_refs: list[_EvidenceRefPayload] = Field(default_factory=list)
    suggested_focus_timestamp_s: float | None = Field(default=None, ge=0)
    suggested_object_ids: list[str] = Field(default_factory=list)


def query_scene(
    bundle: SceneReconstructionBundle,
    store: ProjectStore,
    request: GeminiQueryRequest,
    client: Any | None = None,
) -> GeminiQueryResponse:
    """Answer natural-language questions grounded strictly in scene trajectories and keyframes."""
    settings = get_settings()
    query_id = new_id("qry")

    if client is None and not settings.gemini_configured:
        return GeminiQueryResponse(
            query_id=query_id,
            question=request.question,
            answer="Gemini scene Q&A is unavailable because GEMINI_API_KEY is not configured.",
            confidence_level="unavailable",
            uncertainty_note="Configure GEMINI_API_KEY in the backend .env file to enable live Q&A.",
            evidence_refs=[],
            suggested_focus_timestamp_s=None,
            suggested_object_ids=[],
            model_info=None,
            provenance="unavailable",
        )

    try:
        active_client = client if client is not None else make_genai_client(settings.gemini_api_key)
        model_info = discover_gemini_model(
            active_client,
            override_model_id=settings.gemini_model,
            tier="interactive",
        )
    except Exception as exc:
        return GeminiQueryResponse(
            query_id=query_id,
            question=request.question,
            answer=f"Unable to reach Gemini model discovery: {exc}",
            confidence_level="unavailable",
            uncertainty_note="Model discovery failed; deterministic reconstruction data remains intact.",
            evidence_refs=[],
            suggested_focus_timestamp_s=None,
            suggested_object_ids=[],
            model_info=None,
            provenance="unavailable",
        )

    digest = build_trajectory_digest(bundle)
    contents: list[Any] = [
        (
            f"USER QUESTION: {request.question}\n"
            f"FOCUS TIMESTAMP: {request.focus_timestamp_s}\n"
            f"SELECTED OBJECT ID: {request.selected_object_id}\n\n"
            f"TRAJECTORY_DIGEST_JSON:\n{json.dumps(digest, indent=2)}"
        )
    ]

    if request.include_keyframes:
        if request.focus_timestamp_s is not None:
            t = request.focus_timestamp_s
            targets = [max(0.0, t - 1.0), t, min(bundle.timeline.duration_s, t + 1.0)]
        else:
            targets = None
        keyframes = extract_keyframes_jpeg(
            store,
            bundle.project.project_id,
            bundle,
            timestamps_s=targets,
            max_frames=3,
        )
        for cam_id, ts, jpg in keyframes:
            contents.append(f"Keyframe from camera_id='{cam_id}' at scene_time_s={ts:.2f}s:")
            contents.append(_build_image_part(jpg))

    system_instruction = (
        "You are Replay4D's evidence-grounded scene analyst. Answer strictly from the provided "
        "TRAJECTORY_DIGEST_JSON and keyframes. Cite real object_ids, camera_ids, and timestamps "
        "in evidence_refs. If the requested fact is not observable (e.g., driver intent, license plates, "
        "off-camera events), state clearly that it is unavailable rather than guessing."
    )

    try:
        parsed = call_gemini_structured(
            client=active_client,
            model_id=model_info.model_id,
            contents=contents,
            response_schema=_QueryLLMPayload,
            system_instruction=system_instruction,
        )
        assert isinstance(parsed, _QueryLLMPayload)
    except Exception as exc:
        return GeminiQueryResponse(
            query_id=query_id,
            question=request.question,
            answer=f"Gemini query failed: {exc}",
            confidence_level="unavailable",
            uncertainty_note="API call failed; deterministic reconstruction data remains intact.",
            evidence_refs=[],
            suggested_focus_timestamp_s=None,
            suggested_object_ids=[],
            model_info=model_info,
            provenance="unavailable",
        )

    raw_response = GeminiQueryResponse(
        query_id=query_id,
        question=request.question,
        answer=parsed.answer,
        confidence_level=parsed.confidence_level,
        uncertainty_note=parsed.uncertainty_note,
        evidence_refs=_to_evidence_refs(parsed.evidence_refs),
        suggested_focus_timestamp_s=parsed.suggested_focus_timestamp_s,
        suggested_object_ids=parsed.suggested_object_ids,
        model_info=model_info,
        provenance="inferred",
    )
    return sanitize_query_response(raw_response, bundle, model_info)
