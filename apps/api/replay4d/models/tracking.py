from __future__ import annotations

from typing import Literal

from pydantic import Field, model_validator

from replay4d.models.common import (
    BoundingBox2D,
    PixelPoint,
    SemanticObjectClass,
    StrictModel,
    Vec2,
    Vec3,
)


class Detection2D(StrictModel):
    detection_id: str = Field(min_length=1)
    class_name: SemanticObjectClass
    raw_label: str = Field(min_length=1)
    confidence: float = Field(ge=0, le=1)
    bbox: BoundingBox2D
    ground_contact_px: PixelPoint
    detector_backend: str = Field(min_length=1)
    provenance: Literal["measured"] = "measured"


class FrameDetections(StrictModel):
    camera_id: str = Field(min_length=1)
    sample_index: int = Field(ge=0)
    camera_time_s: float = Field(ge=0)
    scene_time_s: float
    detections: list[Detection2D]


class TrackObservation2D(StrictModel):
    sample_index: int = Field(ge=0)
    camera_time_s: float = Field(ge=0)
    scene_time_s: float
    bbox: BoundingBox2D
    detection_confidence: float = Field(ge=0, le=1)
    projected_ground_raw: Vec2 | None
    position_uncertainty_m: float | None = Field(default=None, ge=0.15)
    outlier_rejected: bool


class CameraTrack(StrictModel):
    track_id: str = Field(min_length=1)
    camera_id: str = Field(min_length=1)
    tracker_algorithm: Literal["bytetrack_v1"] = "bytetrack_v1"
    class_name: SemanticObjectClass
    class_provenance: Literal["inferred"] = "inferred"
    first_seen_scene_s: float = Field(ge=0)
    last_seen_scene_s: float = Field(ge=0)
    observation_count: int = Field(ge=1)
    mean_detection_confidence: float = Field(ge=0, le=1)
    observations: list[TrackObservation2D]
    provenance: Literal["estimated"] = "estimated"

    @model_validator(mode="after")
    def _validate_time_span(self) -> CameraTrack:
        if self.last_seen_scene_s < self.first_seen_scene_s:
            raise ValueError("CameraTrack requires last_seen_scene_s >= first_seen_scene_s")
        return self


class ObjectDimensions3D(StrictModel):
    length_m: float = Field(gt=0)
    width_m: float = Field(gt=0)
    height_m: float = Field(gt=0)
    provenance: Literal["inferred"] = "inferred"


class TrajectorySample(StrictModel):
    scene_time_s: float = Field(ge=0)
    position: Vec3
    velocity_mps: Vec3
    speed_mps: float = Field(ge=0)
    yaw_rad: float = Field(ge=-3.141593, le=3.141593)
    yaw_provenance: Literal["estimated", "inferred"]
    position_uncertainty_m: float = Field(ge=0.15)
    active_camera_ids: list[str]
    interpolation_mode: Literal["observed", "smoothed", "bridged_occlusion"]
    provenance: Literal["estimated"] = "estimated"


class ClassSpeedThresholds(StrictModel):
    vehicle: float = Field(gt=0)
    pedestrian: float = Field(gt=0)


class InterpolationPolicy(StrictModel):
    position_method: Literal["cubic_hermite_observed_linear_bridge"] = (
        "cubic_hermite_observed_linear_bridge"
    )
    heading_method: Literal["shortest_angle_slerp"] = "shortest_angle_slerp"
    min_speed_for_heading_mps: ClassSpeedThresholds
    max_interpolation_gap_s: ClassSpeedThresholds
    extrapolate_beyond_bounds: Literal[False] = False


class WorldObject(StrictModel):
    object_id: str = Field(min_length=1)
    display_label: str = Field(min_length=1)
    class_name: SemanticObjectClass
    subtype: str | None
    dominant_color_hex: str | None = Field(default=None, pattern=r"^#[0-9A-Fa-f]{6}$")
    appearance_provenance: Literal["inferred", "unavailable"]
    dimensions_m: ObjectDimensions3D
    source_track_ids: list[str] = Field(min_length=1)
    association_id: str | None
    first_seen_s: float = Field(ge=0)
    last_seen_s: float = Field(ge=0)
    max_speed_mps: float | None = Field(default=None, ge=0)
    mean_uncertainty_m: float = Field(ge=0.15)
    samples: list[TrajectorySample] = Field(min_length=1)
    provenance: Literal["estimated"] = "estimated"

    @model_validator(mode="after")
    def _validate_time_span(self) -> WorldObject:
        if self.last_seen_s < self.first_seen_s:
            raise ValueError("WorldObject requires last_seen_s >= first_seen_s")
        return self
