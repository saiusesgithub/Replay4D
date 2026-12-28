from __future__ import annotations

from fastapi import APIRouter, HTTPException, status

from replay4d.contracts_loader import load_synthetic_intersection_fixture
from replay4d.models import (
    ApiErrorResponse,
    AssociationDecisionRequest,
    CrossCameraAssociation,
    JobProgressEvent,
    ProcessingJob,
    ReconstructRequest,
    SceneReconstructionBundle,
    StaticSceneGeometry,
    TrajectoriesResponse,
)

router = APIRouter(prefix="/api/v1/projects/{project_id}", tags=["reconstruction-and-jobs"])


@router.post(
    "/reconstruct",
    response_model=ProcessingJob,
    status_code=status.HTTP_202_ACCEPTED,
    responses={501: {"model": ApiErrorResponse}},
)
def start_reconstruction(project_id: str, payload: ReconstructRequest) -> ProcessingJob:
    raise HTTPException(
        status_code=status.HTTP_501_NOT_IMPLEMENTED,
        detail=ApiErrorResponse(
            code="NOT_IMPLEMENTED_PHASE_1A",
            message="CV reconstruction job execution is implemented by Vijay in Phase 2.",
            detail=(
                f"Validated reconstruct request for '{project_id}' "
                f"(sample_fps={payload.sample_fps}, detector={payload.detector_backend})."
            ),
        ).model_dump(),
    )


@router.get(
    "/jobs/{job_id}",
    response_model=ProcessingJob,
    responses={501: {"model": ApiErrorResponse}},
)
def get_job_status(project_id: str, job_id: str) -> ProcessingJob:
    raise HTTPException(
        status_code=status.HTTP_501_NOT_IMPLEMENTED,
        detail=ApiErrorResponse(
            code="NOT_IMPLEMENTED_PHASE_1A",
            message="Job queue state tracking is implemented by Vijay in Phase 2.",
            detail=f"Requested job '{job_id}' for project '{project_id}'.",
        ).model_dump(),
    )


@router.get(
    "/jobs/{job_id}/events",
    response_model=JobProgressEvent,
    responses={501: {"model": ApiErrorResponse}},
)
def stream_job_events(project_id: str, job_id: str) -> JobProgressEvent:
    raise HTTPException(
        status_code=status.HTTP_501_NOT_IMPLEMENTED,
        detail=ApiErrorResponse(
            code="NOT_IMPLEMENTED_PHASE_1A",
            message="SSE progress streaming is implemented by Vijay in Phase 2.",
            detail=f"Requested SSE stream for job '{job_id}' in project '{project_id}'.",
        ).model_dump(),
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
    responses={501: {"model": ApiErrorResponse}},
)
def decide_cross_camera_association(
    project_id: str,
    association_id: str,
    payload: AssociationDecisionRequest,
) -> CrossCameraAssociation:
    raise HTTPException(
        status_code=status.HTTP_501_NOT_IMPLEMENTED,
        detail=ApiErrorResponse(
            code="NOT_IMPLEMENTED_PHASE_1A",
            message="Cross-camera association confirmation is implemented by Vijay in Phase 3.",
            detail=(
                f"Validated decision '{payload.decision_status}' for "
                f"association '{association_id}' in project '{project_id}'."
            ),
        ).model_dump(),
    )
