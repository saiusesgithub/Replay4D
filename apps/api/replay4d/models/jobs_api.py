from __future__ import annotations

from datetime import datetime
from typing import Literal

from pydantic import Field

from replay4d.models.camera import CameraConfig
from replay4d.models.common import SchemaVersion, StrictModel
from replay4d.models.tracking import CameraTrack, WorldObject

JobStage = Literal[
    "queued",
    "media_ingest",
    "detect_and_track",
    "project_and_smooth",
    "multi_camera_fusion",
    "scene_geometry",
    "gemini_analysis",
    "completed",
    "failed",
]


class HealthResponse(StrictModel):
    status: Literal["ok", "degraded"]
    service: Literal["replay4d-api"] = "replay4d-api"
    schema_version: SchemaVersion = "1.0.0"
    api_version: str = Field(min_length=1)
    contracts_available: bool
    synthetic_fixture_available: bool
    gemini_status: Literal["configured", "unconfigured", "unavailable"]
    detector_backend_default: str = Field(min_length=1)
    timestamp_iso: datetime


class ProcessingJob(StrictModel):
    job_id: str = Field(min_length=1)
    project_id: str = Field(min_length=1)
    job_type: Literal["ingest", "reconstruct", "gemini_analyze"]
    status: Literal["queued", "running", "completed", "failed"]
    stage: JobStage
    progress_pct: float = Field(ge=0, le=100)
    message: str = Field(min_length=1)
    error_detail: str | None
    created_at_iso: datetime
    updated_at_iso: datetime


class JobProgressEvent(StrictModel):
    job_id: str = Field(min_length=1)
    stage: JobStage
    progress_pct: float = Field(ge=0, le=100)
    message: str = Field(min_length=1)
    timestamp_iso: datetime


class ReconstructRequest(StrictModel):
    sample_fps: float = Field(default=8.0, ge=1, le=30)
    detector_backend: str = "yolox_onnx"
    run_gemini_analysis: bool = False


class VideoUploadResponse(StrictModel):
    project_id: str = Field(min_length=1)
    camera: CameraConfig
    job: ProcessingJob | None


class TrajectoriesResponse(StrictModel):
    schema_version: SchemaVersion = "1.0.0"
    project_id: str = Field(min_length=1)
    is_synthetic: bool
    world_objects: list[WorldObject]
    camera_tracks: list[CameraTrack]


class AssociationDecisionRequest(StrictModel):
    decision_status: Literal["confirmed", "rejected"]


class ApiErrorResponse(StrictModel):
    code: str = Field(min_length=1)
    message: str = Field(min_length=1)
    detail: str | None = None
