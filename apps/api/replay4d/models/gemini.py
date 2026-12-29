from __future__ import annotations

from datetime import datetime
from typing import Literal

from pydantic import Field, model_validator

from replay4d.models.common import ConfidenceLevel, StrictModel


class EvidenceReference(StrictModel):
    ref_type: Literal["camera_frame", "world_object", "time_range", "cross_camera_pair"]
    camera_id: str | None
    object_id: str | None
    track_id: str | None
    timestamp_s: float | None = Field(default=None, ge=0)
    end_timestamp_s: float | None = Field(default=None, ge=0)
    note: str = Field(min_length=1)


class GeminiModelInfo(StrictModel):
    model_id: str = Field(min_length=1)
    sdk_version: str = Field(min_length=1)
    discovered_at_iso: datetime


class SceneEventAnnotation(StrictModel):
    event_id: str = Field(min_length=1)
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
    title: str = Field(min_length=1)
    summary: str = Field(min_length=1)
    start_s: float = Field(ge=0)
    end_s: float = Field(ge=0)
    severity: Literal["info", "notable", "caution"]
    involved_object_ids: list[str]
    confidence_level: ConfidenceLevel
    uncertainty_note: str = Field(min_length=1)
    evidence_refs: list[EvidenceReference]
    provenance: Literal["inferred"] = "inferred"

    @model_validator(mode="after")
    def _validate_order(self) -> SceneEventAnnotation:
        if self.end_s < self.start_s:
            raise ValueError("SceneEventAnnotation requires end_s >= start_s")
        return self


class GeminiSceneAnalysis(StrictModel):
    status: Literal["available", "unavailable", "error"]
    unavailable_reason: str | None
    model_info: GeminiModelInfo | None
    scene_summary: str | None
    environment_observations: list[str]
    events: list[SceneEventAnnotation]
    limitations_note: str | None
    generated_at_iso: datetime | None
    cache_key: str | None
    provenance: Literal["inferred", "unavailable"]


class GeminiAnalyzeRequest(StrictModel):
    force_refresh: bool = False
    include_layout_refinement: bool = True
    include_cross_camera_assist: bool = True


class GeminiQueryRequest(StrictModel):
    question: str = Field(min_length=1, max_length=1000)
    focus_timestamp_s: float | None = Field(default=None, ge=0)
    selected_object_id: str | None = None
    include_keyframes: bool = True


class GeminiQueryResponse(StrictModel):
    query_id: str = Field(min_length=1)
    question: str = Field(min_length=1)
    answer: str = Field(min_length=1)
    confidence_level: Literal["high", "medium", "low", "unavailable"]
    uncertainty_note: str = Field(min_length=1)
    evidence_refs: list[EvidenceReference]
    suggested_focus_timestamp_s: float | None = Field(default=None, ge=0)
    suggested_object_ids: list[str]
    model_info: GeminiModelInfo | None
    provenance: Literal["inferred", "unavailable"]
