from __future__ import annotations

import json
from functools import lru_cache
from pathlib import Path

from replay4d.config import get_settings
from replay4d.models.bundle import SceneReconstructionBundle

SYNTHETIC_FIXTURE_FILENAME = "synthetic_intersection_v1.json"


def get_schemas_dir() -> Path:
    return get_settings().contracts_dir / "schemas"


def get_synthetic_fixture_path() -> Path:
    return get_settings().contracts_dir / "fixtures" / SYNTHETIC_FIXTURE_FILENAME


@lru_cache(maxsize=1)
def load_synthetic_intersection_fixture() -> SceneReconstructionBundle:
    """Load and validate the single canonical synthetic intersection fixture directly from packages/contracts."""
    fixture_path = get_synthetic_fixture_path()
    raw = json.loads(fixture_path.read_text(encoding="utf-8"))
    return SceneReconstructionBundle.model_validate(raw)
