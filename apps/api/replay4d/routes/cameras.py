from __future__ import annotations

from pathlib import Path
from typing import Literal

from fastapi import APIRouter, File, Form, HTTPException, Request, Response, UploadFile, status

from replay4d.contracts_loader import load_synthetic_intersection_fixture
from replay4d.cv.calibration import CalibrationValidationError, solve_camera_calibration
from replay4d.media import (
    build_media_response,
    extract_reference_frame,
    probe_video,
    transcode_cfr_proxy,
)
from replay4d.models import (
    ApiErrorResponse,
    CalibrationUpdateRequest,
    CameraCalibration,
    CameraConfig,
    CameraSyncConfig,
    MediaAssetRef,
    ProcessingJob,
    VideoAssets,
    VideoMetadata,
    VideoUploadResponse,
)
from replay4d.storage import get_project_store, new_id, sanitize_filename, utc_now

router = APIRouter(prefix="/api/v1/projects/{project_id}/cameras", tags=["cameras-and-calibration"])

_ALLOWED_VIDEO_EXTS = {".mp4", ".mov", ".avi", ".mkv", ".webm", ".m4v"}
_UPLOAD_CHUNK_SIZE = 1024 * 1024


def _resolve_camera_mime(suffix: str) -> str:
    return {
        ".mp4": "video/mp4",
        ".m4v": "video/mp4",
        ".mov": "video/quicktime",
        ".avi": "video/x-msvideo",
        ".mkv": "video/x-matroska",
        ".webm": "video/webm",
    }.get(suffix.lower(), "application/octet-stream")


@router.post(
    "",
    response_model=VideoUploadResponse,
    status_code=status.HTTP_202_ACCEPTED,
    responses={
        400: {"model": ApiErrorResponse},
        404: {"model": ApiErrorResponse},
        422: {"model": ApiErrorResponse},
    },
)
async def upload_camera_video(
    project_id: str,
    file: UploadFile = File(...),
    label: str = Form("Camera A"),
    role: Literal["primary", "secondary"] = Form("primary"),
) -> VideoUploadResponse:
    store = get_project_store()
    fixture = load_synthetic_intersection_fixture()
    if project_id == fixture.project.project_id:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=ApiErrorResponse(
                code="SYNTHETIC_PROJECT_READONLY",
                message="Cannot upload video footage to the read-only synthetic test fixture.",
                detail="Create a real project via POST /api/v1/projects first.",
            ).model_dump(),
        )

    manifest = store.get_project(project_id)
    if manifest is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=ApiErrorResponse(
                code="PROJECT_NOT_FOUND",
                message=f"Project '{project_id}' was not found.",
                detail=None,
            ).model_dump(),
        )

    safe_filename = sanitize_filename(file.filename, default="upload.mp4")
    ext = Path(safe_filename).suffix.lower() or ".mp4"
    if ext not in _ALLOWED_VIDEO_EXTS:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail=ApiErrorResponse(
                code="UNSUPPORTED_VIDEO_FORMAT",
                message=f"Unsupported video extension '{ext}'.",
                detail=f"Supported extensions: {sorted(_ALLOWED_VIDEO_EXTS)}",
            ).model_dump(),
        )

    existing_cameras = store.list_cameras(project_id)
    camera_id = new_id("cam")
    cam_dir = store.camera_dir(project_id, camera_id)
    cam_dir.mkdir(parents=True, exist_ok=True)

    source_filename = f"source{ext}"
    proxy_filename = "cfr_proxy.mp4"
    ref_filename = "reference_frame.jpg"

    source_path = cam_dir / source_filename
    proxy_path = cam_dir / proxy_filename
    ref_path = cam_dir / ref_filename

    total_written = 0
    try:
        with source_path.open("wb") as out:
            while True:
                chunk = await file.read(_UPLOAD_CHUNK_SIZE)
                if not chunk:
                    break
                out.write(chunk)
                total_written += len(chunk)
    finally:
        await file.close()

    if total_written == 0:
        source_path.unlink(missing_ok=True)
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail=ApiErrorResponse(
                code="EMPTY_VIDEO_UPLOAD",
                message="Uploaded video file is empty.",
                detail=None,
            ).model_dump(),
        )

    started_at = utc_now()
    try:
        probed = probe_video(source_path)
        proxy_fps = transcode_cfr_proxy(
            source_path=source_path,
            proxy_path=proxy_path,
            target_fps=probed.average_fps,
        )
        extract_reference_frame(source_path=source_path, ref_path=ref_path, timestamp_s=0.0)
    except Exception as exc:
        source_path.unlink(missing_ok=True)
        proxy_path.unlink(missing_ok=True)
        ref_path.unlink(missing_ok=True)
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail=ApiErrorResponse(
                code="MEDIA_INGEST_FAILED",
                message="Failed to inspect or transcode uploaded video.",
                detail=str(exc),
            ).model_dump(),
        ) from exc

    media_prefix = f"/api/v1/projects/{project_id}/cameras/{camera_id}/media"
    rel_prefix = f"cameras/{camera_id}"

    assets = VideoAssets(
        source=MediaAssetRef(
            asset_type="source",
            relative_path=f"{rel_prefix}/{source_filename}",
            url=f"{media_prefix}/source",
            mime_type=_resolve_camera_mime(ext),
            size_bytes=source_path.stat().st_size,
        ),
        cfr_proxy=MediaAssetRef(
            asset_type="cfr_proxy",
            relative_path=f"{rel_prefix}/{proxy_filename}",
            url=f"{media_prefix}/cfr_proxy",
            mime_type="video/mp4",
            size_bytes=proxy_path.stat().st_size,
        ),
        reference_frame=MediaAssetRef(
            asset_type="reference_frame",
            relative_path=f"{rel_prefix}/{ref_filename}",
            url=f"{media_prefix}/reference_frame",
            mime_type="image/jpeg",
            size_bytes=ref_path.stat().st_size,
        ),
    )

    video_meta = VideoMetadata(
        camera_id=camera_id,
        original_filename=safe_filename,
        width_px=probed.width_px,
        height_px=probed.height_px,
        codec_name=probed.codec_name,
        nominal_fps=probed.nominal_fps,
        average_fps=probed.average_fps,
        is_vfr=probed.is_vfr,
        duration_s=probed.duration_s,
        frame_count=probed.frame_count,
        creation_time_iso=probed.creation_time_iso,
        creation_time_provenance=probed.creation_time_provenance,
        proxy_fps=proxy_fps,
        sample_fps=8.0,
        assets=assets,
        provenance="measured",
    )

    is_master = len(existing_cameras) == 0
    sync_cfg = CameraSyncConfig(
        is_master=is_master,
        sync_offset_s=0.0,
        sync_method="master_reference" if is_master else "manual_event_alignment",
        anchor_camera_time_s=0.0 if is_master else None,
        anchor_master_time_s=0.0 if is_master else None,
        estimated_sync_error_s=0.0 if is_master else None,
        provenance="measured" if is_master else "unavailable",
    )

    calibration = CameraCalibration(
        status="uncalibrated",
        method="planar_homography_manual",
        correspondences=[],
        homography_img_to_world=None,
        homography_world_to_img=None,
        reprojection_rmse_m=None,
        reprojection_rmse_px=None,
        calibration_grade="unavailable",
        estimated_pose=None,
        provenance="unavailable",
    )

    camera = CameraConfig(
        camera_id=camera_id,
        label=label.strip() or ("Camera A" if is_master else f"Camera {len(existing_cameras) + 1}"),
        role=role,
        video=video_meta,
        calibration=calibration,
        sync=sync_cfg,
    )
    store.save_camera(project_id, camera)

    finished_at = utc_now()
    ingest_job = ProcessingJob(
        job_id=new_id("job"),
        project_id=project_id,
        job_type="ingest",
        status="completed",
        stage="completed",
        progress_pct=100.0,
        message=(
            f"Ingested '{safe_filename}' ({probed.width_px}x{probed.height_px}, "
            f"{probed.duration_s:.2f}s, proxy {proxy_fps:.0f} FPS)."
        ),
        error_detail=None,
        created_at_iso=started_at,
        updated_at_iso=finished_at,
    )
    store.save_job(ingest_job)

    all_cams = store.list_cameras(project_id)
    new_status = "ingested" if manifest.status == "created" else manifest.status
    rev_hash = store.compute_revision_hash(project_id, cameras=all_cams)
    store.save_project(
        manifest.model_copy(
            update={
                "camera_ids": [c.camera_id for c in all_cams],
                "status": new_status,
                "revision_hash": rev_hash,
                "updated_at_iso": finished_at,
            }
        )
    )

    return VideoUploadResponse(project_id=project_id, camera=camera, job=ingest_job)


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
    cam = get_project_store().get_camera(project_id, camera_id)
    if cam is not None:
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
    cam = get_project_store().get_camera(project_id, camera_id)
    if cam is not None:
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
    responses={
        404: {"model": ApiErrorResponse},
        422: {"model": ApiErrorResponse},
    },
)
def update_camera_calibration(
    project_id: str,
    camera_id: str,
    payload: CalibrationUpdateRequest,
) -> CameraCalibration:
    store = get_project_store()
    manifest = store.get_project(project_id)
    cam = store.get_camera(project_id, camera_id)
    if manifest is None or cam is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=ApiErrorResponse(
                code="CAMERA_NOT_FOUND",
                message=f"Camera '{camera_id}' in project '{project_id}' was not found.",
                detail=None,
            ).model_dump(),
        )

    try:
        solved = solve_camera_calibration(
            correspondences=payload.correspondences,
            width_px=cam.video.width_px,
            height_px=cam.video.height_px,
        )
    except CalibrationValidationError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail=ApiErrorResponse(
                code="INVALID_CALIBRATION",
                message=str(exc),
                detail=None,
            ).model_dump(),
        ) from exc

    updated_sync = payload.sync if payload.sync is not None else cam.sync
    updated_cam = cam.model_copy(update={"calibration": solved, "sync": updated_sync})
    store.save_camera(project_id, updated_cam)

    all_cams = store.list_cameras(project_id)
    next_status = manifest.status
    if manifest.status in {"created", "ingested"} and any(
        c.calibration.status == "calibrated" for c in all_cams
    ):
        next_status = "calibrated"
    rev_hash = store.compute_revision_hash(project_id, cameras=all_cams)
    store.save_project(
        manifest.model_copy(
            update={
                "status": next_status,
                "revision_hash": rev_hash,
                "updated_at_iso": utc_now(),
            }
        )
    )
    return solved


@router.put(
    "/{camera_id}/sync",
    response_model=CameraSyncConfig,
    responses={404: {"model": ApiErrorResponse}},
)
def update_camera_sync(
    project_id: str,
    camera_id: str,
    payload: CameraSyncConfig,
) -> CameraSyncConfig:
    store = get_project_store()
    manifest = store.get_project(project_id)
    cam = store.get_camera(project_id, camera_id)
    if manifest is None or cam is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=ApiErrorResponse(
                code="CAMERA_NOT_FOUND",
                message=f"Camera '{camera_id}' in project '{project_id}' was not found.",
                detail=None,
            ).model_dump(),
        )
    updated_cam = cam.model_copy(update={"sync": payload})
    store.save_camera(project_id, updated_cam)
    rev_hash = store.compute_revision_hash(project_id, cameras=store.list_cameras(project_id))
    store.save_project(
        manifest.model_copy(update={"revision_hash": rev_hash, "updated_at_iso": utc_now()})
    )
    return payload


def _serve_camera_media(
    project_id: str,
    camera_id: str,
    asset_type: Literal["source", "cfr_proxy", "reference_frame"],
    request: Request,
) -> Response:
    resolved = get_project_store().media_asset_path(project_id, camera_id, asset_type)
    if resolved is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=ApiErrorResponse(
                code="MEDIA_ASSET_NOT_FOUND",
                message=f"Media asset '{asset_type}' for camera '{camera_id}' was not found.",
                detail=None,
            ).model_dump(),
        )
    file_path, media_type = resolved
    return build_media_response(
        file_path=file_path,
        media_type=media_type,
        range_header=request.headers.get("range"),
        method=request.method,
    )


@router.get(
    "/{camera_id}/media/{asset_type}",
    responses={404: {"model": ApiErrorResponse}, 416: {"model": ApiErrorResponse}},
)
def get_camera_media(
    project_id: str,
    camera_id: str,
    asset_type: Literal["source", "cfr_proxy", "reference_frame"],
    request: Request,
) -> Response:
    return _serve_camera_media(project_id, camera_id, asset_type, request)


@router.head(
    "/{camera_id}/media/{asset_type}",
    include_in_schema=False,
    responses={404: {"model": ApiErrorResponse}, 416: {"model": ApiErrorResponse}},
)
def head_camera_media(
    project_id: str,
    camera_id: str,
    asset_type: Literal["source", "cfr_proxy", "reference_frame"],
    request: Request,
) -> Response:
    return _serve_camera_media(project_id, camera_id, asset_type, request)
