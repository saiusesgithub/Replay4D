from __future__ import annotations

from typing import Literal

from pydantic import Field

from replay4d.models.common import StrictModel


class AssociationScoreBreakdown(StrictModel):
    overlap_duration_s: float = Field(ge=0)
    median_distance_m: float = Field(ge=0)
    velocity_cosine_similarity: float | None = Field(default=None, ge=-1, le=1)
    geometric_confidence: float = Field(ge=0, le=1)
    gemini_visual_confidence: float | None = Field(default=None, ge=0, le=1)
    gemini_visual_rationale: str | None
    combined_confidence: float = Field(ge=0, le=1)


class CrossCameraAssociation(StrictModel):
    association_id: str = Field(min_length=1)
    world_object_id: str = Field(min_length=1)
    track_ids: list[str] = Field(min_length=2)
    camera_ids: list[str] = Field(min_length=2)
    method: Literal["geometric_auto", "geometric_plus_gemini", "user_confirmed"]
    decision_status: Literal["confirmed", "needs_review", "rejected"]
    scores: AssociationScoreBreakdown
    evidence_timestamps_s: list[float]
    provenance: Literal["estimated", "inferred"]


class CameraQualityMetrics(StrictModel):
    camera_id: str = Field(min_length=1)
    calibration_rmse_m: float | None = Field(default=None, ge=0)
    calibration_grade: Literal["good", "fair", "poor", "unavailable"]
    sampled_frame_count: int = Field(ge=0)
    tracked_object_count: int = Field(ge=0)
    mean_detection_confidence: float | None = Field(default=None, ge=0, le=1)
    vfr_detected: bool


class UncertaintyWarning(StrictModel):
    code: Literal[
        "HIGH_CALIBRATION_RMSE",
        "SINGLE_CAMERA_ONLY",
        "VFR_NORMALIZED",
        "FREQUENT_OCCLUSIONS",
        "AMBIGUOUS_CROSS_CAM_MATCH",
        "GEMINI_UNAVAILABLE",
        "SYNTHETIC_FIXTURE_MODE",
    ]
    severity: Literal["info", "warning", "critical"]
    message: str = Field(min_length=1)
    affected_ids: list[str]


class ReconstructionConfidenceReport(StrictModel):
    overall_grade: Literal["high", "moderate", "low", "unavailable"]
    camera_count: int = Field(ge=0)
    dual_camera_coverage_ratio: float = Field(ge=0, le=1)
    mean_position_uncertainty_m: float | None = Field(default=None, ge=0)
    p95_position_uncertainty_m: float | None = Field(default=None, ge=0)
    occluded_gap_count: int = Field(ge=0)
    camera_metrics: list[CameraQualityMetrics]
    warnings: list[UncertaintyWarning]
    disclaimer: str = Field(min_length=1)
