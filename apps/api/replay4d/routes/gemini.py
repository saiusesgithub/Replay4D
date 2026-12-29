from __future__ import annotations

from fastapi import APIRouter, HTTPException, status

from replay4d.contracts_loader import load_synthetic_intersection_fixture
from replay4d.gemini import analyze_scene, query_scene
from replay4d.models import (
    ApiErrorResponse,
    GeminiAnalyzeRequest,
    GeminiQueryRequest,
    GeminiQueryResponse,
    GeminiSceneAnalysis,
)
from replay4d.scene import build_confidence_report, build_playback_timeline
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
    responses={400: {"model": ApiErrorResponse}, 404: {"model": ApiErrorResponse}},
)
def trigger_gemini_analysis(
    project_id: str,
    payload: GeminiAnalyzeRequest,
) -> GeminiSceneAnalysis:
    fixture = load_synthetic_intersection_fixture()
    if project_id == fixture.project.project_id:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=ApiErrorResponse(
                code="SYNTHETIC_PROJECT_READONLY",
                message="Cannot overwrite Gemini analysis on the read-only synthetic test fixture.",
                detail="Create a real project and reconstruct footage before calling /gemini/analyze.",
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
                detail="Run reconstruction before triggering Gemini scene analysis.",
            ).model_dump(),
        )

    analysis, updated_scene = analyze_scene(bundle=bundle, store=store, request=payload)
    if analysis.status == "available":
        sampled_counts = {m.camera_id: m.sampled_frame_count for m in bundle.confidence.camera_metrics}
        updated_timeline = build_playback_timeline(
            cameras=bundle.cameras,
            world_objects=bundle.world_objects,
            events=analysis.events,
        )
        updated_confidence = build_confidence_report(
            cameras=bundle.cameras,
            camera_tracks=bundle.camera_tracks,
            world_objects=bundle.world_objects,
            associations=bundle.associations,
            gemini_analysis=analysis,
            sampled_frame_counts=sampled_counts,
        )
        updated_bundle = bundle.model_copy(
            update={
                "static_scene": updated_scene,
                "timeline": updated_timeline,
                "confidence": updated_confidence,
                "gemini_analysis": analysis,
            }
        )
        store.save_bundle(updated_bundle)
    return analysis


@router.post(
    "/query",
    response_model=GeminiQueryResponse,
    responses={404: {"model": ApiErrorResponse}},
)
def query_scene_with_gemini(
    project_id: str,
    payload: GeminiQueryRequest,
) -> GeminiQueryResponse:
    store = get_project_store()
    fixture = load_synthetic_intersection_fixture()
    if project_id == fixture.project.project_id:
        bundle = fixture
    else:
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
    return query_scene(bundle=bundle, store=store, request=payload)
