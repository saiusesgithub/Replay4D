from __future__ import annotations

from fastapi import APIRouter, HTTPException, status

from replay4d.contracts_loader import load_synthetic_intersection_fixture
from replay4d.models import (
    ApiErrorResponse,
    GeminiAnalyzeRequest,
    GeminiQueryRequest,
    GeminiQueryResponse,
    GeminiSceneAnalysis,
)

from replay4d.storage import get_project_store

router = APIRouter(prefix="/api/v1/projects/{project_id}/gemini", tags=["gemini-analysis-and-qa"])


@router.get(
    "/analysis",
    response_model=GeminiSceneAnalysis,
    responses={404: {"model": ApiErrorResponse}},
)
def get_gemini_analysis(project_id: str) -> GeminiSceneAnalysis:
    fixture = load_synthetic_intersection_fixture()
    if project_id == fixture.project.project_id:
        return fixture.gemini_analysis
    bundle = get_project_store().get_bundle(project_id)
    if bundle is not None:
        return bundle.gemini_analysis
    raise HTTPException(
        status_code=status.HTTP_404_NOT_FOUND,
        detail=ApiErrorResponse(
            code="ANALYSIS_NOT_FOUND",
            message=f"Gemini analysis for project '{project_id}' was not found.",
            detail=None,
        ).model_dump(),
    )


@router.post(
    "/analyze",
    response_model=GeminiSceneAnalysis,
    responses={501: {"model": ApiErrorResponse}},
)
def trigger_gemini_analysis(
    project_id: str,
    payload: GeminiAnalyzeRequest,
) -> GeminiSceneAnalysis:
    raise HTTPException(
        status_code=status.HTTP_501_NOT_IMPLEMENTED,
        detail=ApiErrorResponse(
            code="NOT_IMPLEMENTED_PHASE_1A",
            message="Gemini runtime scene analysis is implemented by Vijay in Phase 4.",
            detail=(
                f"Validated analyze request for '{project_id}' "
                f"(force_refresh={payload.force_refresh})."
            ),
        ).model_dump(),
    )


@router.post(
    "/query",
    response_model=GeminiQueryResponse,
    responses={501: {"model": ApiErrorResponse}},
)
def query_scene_with_gemini(
    project_id: str,
    payload: GeminiQueryRequest,
) -> GeminiQueryResponse:
    raise HTTPException(
        status_code=status.HTTP_501_NOT_IMPLEMENTED,
        detail=ApiErrorResponse(
            code="NOT_IMPLEMENTED_PHASE_1A",
            message="Gemini natural-language Scene Q&A is implemented by Vijay in Phase 4.",
            detail=(
                f"Validated query for '{project_id}' "
                f"(question_len={len(payload.question)}, include_keyframes={payload.include_keyframes})."
            ),
        ).model_dump(),
    )
