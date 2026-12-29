from __future__ import annotations

from datetime import datetime
from typing import Literal

from pydantic import Field

from replay4d.models.common import (
    Matrix3x3,
    PixelPoint,
    ProvenanceStatus,
    StrictModel,
    Vec2,
    Vec3,
)


class MediaAssetRef(StrictModel):
    asset_type: Literal["source", "cfr_proxy", "reference_frame", "keyframe"]
    relative_path: str = Field(min_length=1)
    url: str = Field(min_length=1)
    mime_type: str = Field(min_length=1)
    size_bytes: int = Field(ge=0)


class FrameTimestampEntry(StrictModel):
    sample_index: int = Field(ge=0)
    source_frame_index: int = Field(ge=0)
    camera_time_s: float = Field(ge=0)
    scene_time_s: float


class VideoAssets(StrictModel):
    source: MediaAssetRef
    cfr_proxy: MediaAssetRef
    reference_frame: MediaAssetRef


class VideoMetadata(StrictModel):
    camera_id: str = Field(min_length=1)
    original_filename: str = Field(min_length=1)
    width_px: int = Field(ge=1)
    height_px: int = Field(ge=1)
    codec_name: str = Field(min_length=1)
    nominal_fps: float = Field(gt=0)
    average_fps: float = Field(gt=0)
    is_vfr: bool
    duration_s: float = Field(gt=0)
    frame_count: int = Field(ge=1)
    creation_time_iso: datetime | None
    creation_time_provenance: Literal["measured", "unavailable"]
    proxy_fps: float = Field(gt=0)
    sample_fps: float = Field(gt=0)
    assets: VideoAssets
    provenance: Literal["measured"] = "measured"


class CalibrationCorrespondence(StrictModel):
    point_id: str = Field(min_length=1)
    label: str = Field(min_length=1)
    image_point: PixelPoint
    world_point: Vec2
    world_point_provenance: Literal["measured", "estimated"]
    residual_m: float | None = Field(default=None, ge=0)
    residual_px: float | None = Field(default=None, ge=0)
    is_inlier: bool


class CalibrationCorrespondenceInput(StrictModel):
    point_id: str = Field(min_length=1)
    label: str = Field(min_length=1)
    image_point: PixelPoint
    world_point: Vec2
    world_point_provenance: Literal["measured", "estimated"]


class EstimatedCameraPose(StrictModel):
    position_m: Vec3
    rotation_euler_rad: Vec3
    fov_vertical_deg: float = Field(gt=0, le=179)
    intrinsics_calibrated: Literal[False] = False
    provenance: Literal["estimated", "unavailable"]


class CameraSyncConfig(StrictModel):
    is_master: bool
    sync_offset_s: float
    sync_method: Literal[
        "master_reference",
        "manual_event_alignment",
        "metadata_creation_time",
        "trajectory_cross_correlation",
    ]
    anchor_camera_time_s: float | None
    anchor_master_time_s: float | None
    estimated_sync_error_s: float | None = Field(default=None, ge=0)
    provenance: ProvenanceStatus


class CameraCalibration(StrictModel):
    status: Literal["uncalibrated", "calibrated", "invalid"]
    method: Literal["planar_homography_manual"] = "planar_homography_manual"
    correspondences: list[CalibrationCorrespondence]
    homography_img_to_world: Matrix3x3 | None
    homography_world_to_img: Matrix3x3 | None
    reprojection_rmse_m: float | None = Field(default=None, ge=0)
    reprojection_rmse_px: float | None = Field(default=None, ge=0)
    calibration_grade: Literal["good", "fair", "poor", "unavailable"]
    estimated_pose: EstimatedCameraPose | None
    provenance: Literal["estimated", "unavailable"]


class CalibrationUpdateRequest(StrictModel):
    correspondences: list[CalibrationCorrespondenceInput] = Field(min_length=4)
    sync: CameraSyncConfig | None = None


class CameraConfig(StrictModel):
    camera_id: str = Field(min_length=1)
    label: str = Field(min_length=1)
    role: Literal["primary", "secondary"]
    video: VideoMetadata
    calibration: CameraCalibration
    sync: CameraSyncConfig
