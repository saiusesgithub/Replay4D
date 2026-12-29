from __future__ import annotations

import json
from collections.abc import Iterator

from fastapi import APIRouter, HTTPException, status
from fastapi.responses import StreamingResponse

from replay4d.contracts_loader import load_synthetic_intersection_fixture
from replay4d.cv.fusion import rebuild_fusion_with_association_decision
from replay4d.jobs import get_job_manager
from replay4d.models import (
    ApiErrorResponse,
    AssociationDecisionRequest,
    CrossCameraAssociation,
    ProcessingJob,
    ReconstructRequest,
    SceneReconstructionBundle,
    StaticSceneGeometry,
    TrajectoriesResponse,
)
from replay4d.scene import build_confidence_report, build_playback_timeline
from replay4d.storage import get_project_store

router = APIRouter(prefix="/api/v1/projects/{project_id}", tags=["reconstruction-and-jobs"])


@router.post(
    "/reconstruct",
    response_model=ProcessingJob,
    status_code=status.HTTP_202_ACCEPTED,
    responses={
        400: {"model": ApiErrorResponse},
        404: {"model": ApiErrorResponse},
        422: {"model": ApiErrorResponse},
    },
)
def start_reconstruction(project_id: str, payload: ReconstructRequest) -> ProcessingJob:
    fixture = load_synthetic_intersection_fixture()
    if project_id == fixture.project.project_id:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=ApiErrorResponse(
                code="SYNTHETIC_PROJECT_READONLY",
                message="Cannot re-run CV reconstruction on the read-only synthetic test fixture.",
                detail=None,
            ).model_dump(),
        )

    store = get_project_store()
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

    calibrated = [c for c in store.list_cameras(project_id) if c.calibration.status == "calibrated"]
    if not calibrated:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail=ApiErrorResponse(
                code="CALIBRATION_REQUIRED",
                message="At least one calibrated camera is required before running reconstruction.",
                detail="Submit >= 4 ground-plane correspondences via PUT .../cameras/{camera_id}/calibration.",
            ).model_dump(),
        )

    return get_job_manager().start_reconstruction(project_id=project_id, request=payload)


@router.get(
    "/jobs/{job_id}",
    response_model=ProcessingJob,
    responses={404: {"model": ApiErrorResponse}},
)
def get_job_status(project_id: str, job_id: str) -> ProcessingJob:
    job = get_project_store().get_job(project_id, job_id)
    if job is not None:
        return job
    raise HTTPException(
        status_code=status.HTTP_404_NOT_FOUND,
        detail=ApiErrorResponse(
            code="JOB_NOT_FOUND",
            message=f"Job '{job_id}' for project '{project_id}' was not found.",
            detail=None,
        ).model_dump(),
    )


@router.get(
    "/jobs/{job_id}/events",
    responses={404: {"model": ApiErrorResponse}},
)
def stream_job_events(project_id: str, job_id: str) -> StreamingResponse:
    store = get_project_store()
    job = store.get_job(project_id, job_id)
    if job is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=ApiErrorResponse(
                code="JOB_NOT_FOUND",
                message=f"Job '{job_id}' for project '{project_id}' was not found.",
                detail=None,
            ).model_dump(),
        )

    manager = get_job_manager()

    def _event_stream() -> Iterator[str]:
        idx = 0
        snapshot = manager.get_events_snapshot(job_id)
        if not snapshot:
            # Emit current persisted status snapshot for completed/restarted jobs
            payload = {
                "job_id": job.job_id,
                "stage": job.stage,
                "progress_pct": job.progress_pct,
                "message": job.message,
                "timestamp_iso": job.updated_at_iso.isoformat(),
            }
            yield f"data: {json.dumps(payload)}\n\n"
            return

        while True:
            events = manager.wait_for_events(job_id, idx, timeout_s=10.0)
            for evt in events:
                idx += 1
                yield f"data: {evt.model_dump_json()}\n\n"
                if evt.stage in {"completed", "failed"}:
                    return
            latest = store.get_job(project_id, job_id)
            if latest is None or latest.status in {"completed", "failed"}:
                if not events:
                    return

    return StreamingResponse(
        _event_stream(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )


@router.get(
    "/scene",
    response_model=SceneReconstructionBundle,
    responses={404: {"model": ApiErrorResponse}},
)
def get_reconstruction_scene(project_id: str) -> SceneReconstructionBundle:
    fixture = load_synthetic_intersection_fixture()
    if project_id == fixture.project.project_id:
        return fixture
    bundle = get_project_store().get_bundle(project_id)
    if bundle is not None:
        return bundle
    raise HTTPException(
        status_code=status.HTTP_404_NOT_FOUND,
        detail=ApiErrorResponse(
            code="SCENE_NOT_FOUND",
            message=f"Reconstruction bundle for project '{project_id}' was not found.",
            detail=None,
        ).model_dump(),
    )


@router.get(
    "/scene/geometry",
    response_model=StaticSceneGeometry,
    responses={404: {"model": ApiErrorResponse}},
)
def get_scene_geometry(project_id: str) -> StaticSceneGeometry:
    fixture = load_synthetic_intersection_fixture()
    if project_id == fixture.project.project_id:
        return fixture.static_scene
    bundle = get_project_store().get_bundle(project_id)
    if bundle is not None:
        return bundle.static_scene
    raise HTTPException(
        status_code=status.HTTP_404_NOT_FOUND,
        detail=ApiErrorResponse(
            code="SCENE_NOT_FOUND",
            message=f"Static scene geometry for project '{project_id}' was not found.",
            detail=None,
        ).model_dump(),
    )


@router.get(
    "/trajectories",
    response_model=TrajectoriesResponse,
    responses={404: {"model": ApiErrorResponse}},
)
def get_trajectories(project_id: str) -> TrajectoriesResponse:
    fixture = load_synthetic_intersection_fixture()
    if project_id == fixture.project.project_id:
        return TrajectoriesResponse(
            project_id=fixture.project.project_id,
            is_synthetic=fixture.project.is_synthetic,
            world_objects=fixture.world_objects,
            camera_tracks=fixture.camera_tracks,
        )
    bundle = get_project_store().get_bundle(project_id)
    if bundle is not None:
        return TrajectoriesResponse(
            project_id=bundle.project.project_id,
            is_synthetic=bundle.project.is_synthetic,
            world_objects=bundle.world_objects,
            camera_tracks=bundle.camera_tracks,
        )
    raise HTTPException(
        status_code=status.HTTP_404_NOT_FOUND,
        detail=ApiErrorResponse(
            code="TRAJECTORIES_NOT_FOUND",
            message=f"Trajectories for project '{project_id}' were not found.",
            detail=None,
        ).model_dump(),
    )


@router.patch(
    "/associations/{association_id}",
    response_model=CrossCameraAssociation,
    responses={400: {"model": ApiErrorResponse}, 404: {"model": ApiErrorResponse}},
)
def decide_cross_camera_association(
    project_id: str,
    association_id: str,
    payload: AssociationDecisionRequest,
) -> CrossCameraAssociation:
    fixture = load_synthetic_intersection_fixture()
    if project_id == fixture.project.project_id:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=ApiErrorResponse(
                code="SYNTHETIC_PROJECT_READONLY",
                message="Cannot modify cross-camera associations on the read-only synthetic fixture.",
                detail=None,
            ).model_dump(),
        )

    store = get_project_store()
    bundle = store.get_bundle(project_id)
    if bundle is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=ApiErrorResponse(
                code="SCENE_NOT_FOUND",
                message=f"Reconstruction bundle for project '{project_id}' was not found.",
                detail=None,
            ).model_dump(),
        )

    try:
        updated_assoc, updated_objs, updated_assocs = rebuild_fusion_with_association_decision(
            world_objects=bundle.world_objects,
            associations=bundle.associations,
            association_id=association_id,
            decision_status=payload.decision_status,
        )
    except KeyError as exc:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=ApiErrorResponse(
                code="ASSOCIATION_NOT_FOUND",
                message=str(exc),
                detail=None,
            ).model_dump(),
        ) from exc

    sampled_counts = {m.camera_id: m.sampled_frame_count for m in bundle.confidence.camera_metrics}
    updated_timeline = build_playback_timeline(
        cameras=bundle.cameras,
        world_objects=updated_objs,
        events=bundle.gemini_analysis.events,
    )
    updated_confidence = build_confidence_report(
        cameras=bundle.cameras,
        camera_tracks=bundle.camera_tracks,
        world_objects=updated_objs,
        associations=updated_assocs,
        gemini_analysis=bundle.gemini_analysis,
        sampled_frame_counts=sampled_counts,
    )
    store.save_bundle(
        bundle.model_copy(
            update={
                "world_objects": updated_objs,
                "associations": updated_assocs,
                "timeline": updated_timeline,
                "confidence": updated_confidence,
            }
        )
    )
    return updated_assoc
