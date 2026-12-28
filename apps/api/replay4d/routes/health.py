from __future__ import annotations

from datetime import datetime, timezone

from fastapi import APIRouter

from replay4d import __version__
from replay4d.config import get_settings
from replay4d.contracts_loader import (
    get_schemas_dir,
    get_synthetic_fixture_path,
    load_synthetic_intersection_fixture,
)
from replay4d.models import HealthResponse, SceneReconstructionBundle

router = APIRouter(prefix="/api/v1", tags=["health-and-fixtures"])


@router.get("/health", response_model=HealthResponse)
def get_health() -> HealthResponse:
    settings = get_settings()
    schemas_ok = get_schemas_dir().is_dir()
    fixture_ok = get_synthetic_fixture_path().is_file()
    return HealthResponse(
        status="ok" if (schemas_ok and fixture_ok) else "degraded",
        api_version=__version__,
        contracts_available=schemas_ok,
        synthetic_fixture_available=fixture_ok,
        gemini_status="configured" if settings.gemini_configured else "unconfigured",
        detector_backend_default=settings.detector_backend_default,
        timestamp_iso=datetime.now(timezone.utc),
    )


@router.get("/fixtures/synthetic-intersection", response_model=SceneReconstructionBundle)
def get_synthetic_intersection_fixture() -> SceneReconstructionBundle:
    return load_synthetic_intersection_fixture()
