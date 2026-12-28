from __future__ import annotations

from typing import Literal

from pydantic import Field, model_validator

from replay4d.models.common import SemanticObjectClass, StrictModel
from replay4d.models.tracking import InterpolationPolicy


class CameraTimelineClip(StrictModel):
    camera_id: str = Field(min_length=1)
    label: str = Field(min_length=1)
    start_scene_s: float
    end_scene_s: float
    proxy_url: str = Field(min_length=1)

    @model_validator(mode="after")
    def _validate_order(self) -> CameraTimelineClip:
        if self.end_scene_s < self.start_scene_s:
            raise ValueError("CameraTimelineClip requires end_scene_s >= start_scene_s")
        return self


class TimelineSegment(StrictModel):
    start_s: float = Field(ge=0)
    end_s: float = Field(ge=0)
    mode: Literal["observed", "bridged_occlusion"]
    camera_ids: list[str]

    @model_validator(mode="after")
    def _validate_order(self) -> TimelineSegment:
        if self.end_s < self.start_s:
            raise ValueError("TimelineSegment requires end_s >= start_s")
        return self


class TimelineTrackSpan(StrictModel):
    object_id: str = Field(min_length=1)
    display_label: str = Field(min_length=1)
    class_name: SemanticObjectClass
    segments: list[TimelineSegment] = Field(min_length=1)


class TimelineEventMarker(StrictModel):
    event_id: str = Field(min_length=1)
    start_s: float = Field(ge=0)
    end_s: float = Field(ge=0)
    title: str = Field(min_length=1)
    severity: Literal["info", "notable", "caution"]
    object_ids: list[str]
    provenance: Literal["inferred", "estimated"]

    @model_validator(mode="after")
    def _validate_order(self) -> TimelineEventMarker:
        if self.end_s < self.start_s:
            raise ValueError("TimelineEventMarker requires end_s >= start_s")
        return self


class PlaybackTimeline(StrictModel):
    duration_s: float = Field(gt=0)
    default_fps: float = Field(gt=0)
    camera_clips: list[CameraTimelineClip]
    object_spans: list[TimelineTrackSpan]
    event_markers: list[TimelineEventMarker]
    interpolation_policy: InterpolationPolicy
