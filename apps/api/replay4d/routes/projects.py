from __future__ import annotations

from fastapi import APIRouter, HTTPException, status

from replay4d.contracts_loader import load_synthetic_intersection_fixture
from replay4d.models import ApiErrorResponse, CreateProjectRequest, ProjectManifest
from replay4d.storage import get_project_store

router = APIRouter(prefix="/api/v1/projects", tags=["projects"])


@router.get("", response_model=list[ProjectManifest])
def list_projects() -> list[ProjectManifest]:
    fixture = load_synthetic_intersection_fixture()
    persisted = get_project_store().list_projects()
    return [fixture.project, *persisted]


@router.post(
    "",
    response_model=ProjectManifest,
    status_code=status.HTTP_201_CREATED,
    responses={400: {"model": ApiErrorResponse}},
)
def create_project(payload: CreateProjectRequest) -> ProjectManifest:
    return get_project_store().create_project(payload)


@router.get(
    "/{project_id}",
    response_model=ProjectManifest,
    responses={404: {"model": ApiErrorResponse}},
)
def get_project(project_id: str) -> ProjectManifest:
    fixture = load_synthetic_intersection_fixture()
    if project_id == fixture.project.project_id:
        return fixture.project

    manifest = get_project_store().get_project(project_id)
    if manifest is not None:
        return manifest

    raise HTTPException(
        status_code=status.HTTP_404_NOT_FOUND,
        detail=ApiErrorResponse(
            code="PROJECT_NOT_FOUND",
            message=f"Project '{project_id}' was not found.",
            detail=None,
        ).model_dump(),
    )
