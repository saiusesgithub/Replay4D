"""Cross-stack contract parity tests validating JSON Schema <-> Pydantic <-> Canonical Fixture."""

from __future__ import annotations

import copy
import json
import math
from pathlib import Path

import pytest
from jsonschema import Draft202012Validator, FormatChecker
from pydantic import ValidationError
from referencing import Registry, Resource

from replay4d.contracts_loader import (
    get_schemas_dir,
    get_synthetic_fixture_path,
    load_synthetic_intersection_fixture,
)
from replay4d.models import ProjectManifest, SceneReconstructionBundle


def _build_schema_registry() -> tuple[Registry, dict[str, dict]]:
    schemas_dir = get_schemas_dir()
    loaded: dict[str, dict] = {}
    registry = Registry()
    for schema_file in sorted(schemas_dir.glob("*.schema.json")):
        schema = json.loads(schema_file.read_text(encoding="utf-8"))
        Draft202012Validator.check_schema(schema)
        loaded[schema_file.name] = schema
        registry = registry.with_resource(schema["$id"], Resource.from_contents(schema))
    return registry, loaded


def test_all_canonical_json_schemas_are_valid_draft_2020_12() -> None:
    _, loaded = _build_schema_registry()
    expected = {
        "common.schema.json",
        "project.schema.json",
        "camera.schema.json",
        "tracking.schema.json",
        "scene_geometry.schema.json",
        "fusion_and_confidence.schema.json",
        "timeline.schema.json",
        "gemini.schema.json",
        "jobs_and_api.schema.json",
        "scene_reconstruction_bundle.schema.json",
    }
    assert expected.issubset(loaded.keys())


def test_canonical_fixture_passes_json_schema_and_pydantic_round_trip() -> None:
    registry, loaded = _build_schema_registry()
    bundle_schema = loaded["scene_reconstruction_bundle.schema.json"]
    validator = Draft202012Validator(
        bundle_schema,
        registry=registry,
        format_checker=FormatChecker(),
    )

    raw_fixture = json.loads(get_synthetic_fixture_path().read_text(encoding="utf-8"))
    errors = list(validator.iter_errors(raw_fixture))
    assert not errors, f"Raw fixture failed JSON Schema: {[e.message for e in errors]}"

    # Validate via Pydantic and verify JSON round-trip still satisfies JSON Schema
    parsed = load_synthetic_intersection_fixture()
    assert isinstance(parsed, SceneReconstructionBundle)
    round_tripped = parsed.model_dump(mode="json")
    rt_errors = list(validator.iter_errors(round_tripped))
    assert not rt_errors, f"Pydantic round-trip failed JSON Schema: {[e.message for e in rt_errors]}"


def test_synthetic_fixture_kinematics_and_epistemic_invariants() -> None:
    bundle = load_synthetic_intersection_fixture()

    assert bundle.project.is_synthetic is True
    assert bundle.project.synthetic_notice
    assert any(w.code == "SYNTHETIC_FIXTURE_MODE" for w in bundle.confidence.warnings)

    # Check yaw matches atan2(vx, vz) for all moving samples
    for obj in bundle.world_objects:
        assert obj.first_seen_s == obj.samples[0].scene_time_s
        assert obj.last_seen_s == obj.samples[-1].scene_time_s
        for sample in obj.samples:
            assert sample.position.y == 0.0
            assert sample.position_uncertainty_m >= 0.15
            speed = math.hypot(sample.velocity_mps.x, sample.velocity_mps.z)
            assert math.isclose(speed, sample.speed_mps, abs_tol=0.05)
            if speed >= 0.45:
                expected_yaw = math.atan2(sample.velocity_mps.x, sample.velocity_mps.z)
                delta = abs((sample.yaw_rad - expected_yaw + math.pi) % (2 * math.pi) - math.pi)
                assert delta < 0.02, f"{obj.object_id} @ {sample.scene_time_s}s yaw mismatch"


def test_synthetic_notice_enforced_by_both_json_schema_and_pydantic() -> None:
    registry, loaded = _build_schema_registry()
    validator = Draft202012Validator(
        loaded["scene_reconstruction_bundle.schema.json"],
        registry=registry,
        format_checker=FormatChecker(),
    )

    raw_fixture = json.loads(get_synthetic_fixture_path().read_text(encoding="utf-8"))
    bad = copy.deepcopy(raw_fixture)
    bad["project"]["is_synthetic"] = True
    bad["project"]["synthetic_notice"] = None

    assert not validator.is_valid(bad)
    with pytest.raises(ValidationError):
        ProjectManifest.model_validate(bad["project"])


def test_single_fixture_file_exists_without_duplication() -> None:
    repo_root = Path(__file__).resolve().parents[1]
    matches = [
        p
        for p in repo_root.rglob("synthetic_intersection_v1.json")
        if "node_modules" not in p.parts and ".next" not in p.parts and ".venv" not in p.parts
    ]
    assert len(matches) == 1, f"Expected exactly one canonical fixture file, found: {matches}"
