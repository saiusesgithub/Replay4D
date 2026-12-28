from __future__ import annotations

from fastapi import APIRouter, HTTPException, status

from replay4d.contracts_loader import load_synthetic_intersection_fixture
from replay4d.models import ApiErrorResponse, CreateProjectRequest, ProjectManifest

router = APIRouter(prefix="/api/v1/projects", tags=["projects"])


@router.get("", response_model=list[ProjectManifest])
def list_projects() -> list[ProjectManifest]:
    fixture = load_synthetic_intersection_fixture()
    return [fixture.project]


@router.post(
    "",
    response_model=ProjectManifest,
    status_code=status.HTTP_201_CREATED,
    responses={501: {"model": ApiErrorResponse}},
)
def create_project(payload: CreateProjectRequest) -> ProjectManifest:
    raise HTTPException(
        status_code=status.HTTP_501_NOT_IMPLEMENTED,
        detail=ApiErrorResponse(
            code="NOT_IMPLEMENTED_PHASE_1A",
            message="Project persistence is scheduled for Phase 1B/2 backend implementation (Vijay).",
            detail=f"Validated project creation request for '{payload.name}'.",
        ).model_dump(),
    )


@router.get(
    "/{project_id}",
    response_model=ProjectManifest,
    responses={404: {"model": ApiErrorResponse}},
)
def get_project(project_id: str) -> ProjectManifest:
    fixture = load_synthetic_intersection_fixture()
    if project_id == fixture.project.project_id:
        return fixture.project
    raise HTTPException(
        status_code=status.HTTP_404_NOT_FOUND,
        detail=ApiErrorResponse(
            code="PROJECT_NOT_FOUND",
            message=f"Project '{project_id}' was not found.",
            detail="Only the canonical synthetic fixture project is active in Phase 1A.",
        ).model_dump(),
    )
