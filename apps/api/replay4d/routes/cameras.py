from __future__ import annotations

from typing import Literal

from fastapi import APIRouter, File, Form, HTTPException, UploadFile, status

from replay4d.contracts_loader import load_synthetic_intersection_fixture
from replay4d.models import (
    ApiErrorResponse,
    CalibrationUpdateRequest,
    CameraCalibration,
    VideoMetadata,
    VideoUploadResponse,
)

router = APIRouter(prefix="/api/v1/projects/{project_id}/cameras", tags=["cameras-and-calibration"])


@router.post(
    "",
    response_model=VideoUploadResponse,
    status_code=status.HTTP_202_ACCEPTED,
    responses={501: {"model": ApiErrorResponse}},
)
async def upload_camera_video(
    project_id: str,
    file: UploadFile = File(...),
    label: str = Form("Camera A"),
    role: Literal["primary", "secondary"] = Form("primary"),
) -> VideoUploadResponse:
    raise HTTPException(
        status_code=status.HTTP_501_NOT_IMPLEMENTED,
        detail=ApiErrorResponse(
            code="NOT_IMPLEMENTED_PHASE_1A",
            message="Video upload and FFprobe/FFmpeg ingest are implemented by Vijay in Phase 2.",
            detail=(
                f"Contract validated for project '{project_id}', role='{role}', "
                f"label='{label}', filename='{file.filename}'."
            ),
        ).model_dump(),
    )


@router.get(
    "/{camera_id}/metadata",
    response_model=VideoMetadata,
    responses={404: {"model": ApiErrorResponse}},
)
def get_camera_metadata(project_id: str, camera_id: str) -> VideoMetadata:
    fixture = load_synthetic_intersection_fixture()
    if project_id == fixture.project.project_id:
        for cam in fixture.cameras:
            if cam.camera_id == camera_id:
                return cam.video
    raise HTTPException(
        status_code=status.HTTP_404_NOT_FOUND,
        detail=ApiErrorResponse(
            code="CAMERA_NOT_FOUND",
            message=f"Camera '{camera_id}' in project '{project_id}' was not found.",
            detail=None,
        ).model_dump(),
    )


@router.get(
    "/{camera_id}/calibration",
    response_model=CameraCalibration,
    responses={404: {"model": ApiErrorResponse}},
)
def get_camera_calibration(project_id: str, camera_id: str) -> CameraCalibration:
    fixture = load_synthetic_intersection_fixture()
    if project_id == fixture.project.project_id:
        for cam in fixture.cameras:
            if cam.camera_id == camera_id:
                return cam.calibration
    raise HTTPException(
        status_code=status.HTTP_404_NOT_FOUND,
        detail=ApiErrorResponse(
            code="CAMERA_NOT_FOUND",
            message=f"Calibration for camera '{camera_id}' in project '{project_id}' was not found.",
            detail=None,
        ).model_dump(),
    )


@router.put(
    "/{camera_id}/calibration",
    response_model=CameraCalibration,
    responses={501: {"model": ApiErrorResponse}},
)
def update_camera_calibration(
    project_id: str,
    camera_id: str,
    payload: CalibrationUpdateRequest,
) -> CameraCalibration:
    raise HTTPException(
        status_code=status.HTTP_501_NOT_IMPLEMENTED,
        detail=ApiErrorResponse(
            code="NOT_IMPLEMENTED_PHASE_1A",
            message="Planar homography calibration solving is implemented by Vijay in Phase 2.",
            detail=(
                f"Validated {len(payload.correspondences)} correspondences for "
                f"camera '{camera_id}' in project '{project_id}'."
            ),
        ).model_dump(),
    )
