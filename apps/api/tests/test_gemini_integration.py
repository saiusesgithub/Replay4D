from __future__ import annotations

import copy
import json
from pathlib import Path
from types import SimpleNamespace

import pytest

from replay4d.contracts_loader import load_synthetic_intersection_fixture
from replay4d.gemini import (
    analyze_scene,
    discover_gemini_model,
    list_eligible_models,
    query_scene,
)
from replay4d.models import GeminiAnalyzeRequest, GeminiQueryRequest
from replay4d.storage import ProjectStore


class _FakeModelsAPI:
    def __init__(self, models: list[SimpleNamespace], responses: list[str]) -> None:
        self._models = models
        self._responses = list(responses)
        self.generate_calls = 0

    def list(self):
        return self._models

    def generate_content(self, model: str, contents, config):
        self.generate_calls += 1
        text = self._responses.pop(0) if self._responses else "{}"
        return SimpleNamespace(text=text)


class _FakeGenAIClient:
    def __init__(self, models: list[SimpleNamespace], responses: list[str]) -> None:
        self.models = _FakeModelsAPI(models, responses)


def _sample_catalog() -> list[SimpleNamespace]:
    return [
        SimpleNamespace(name="models/text-embedding-004", supported_actions=["embedContent"]),
        SimpleNamespace(name="models/imagen-3.0-generate", supported_actions=["predict"]),
        SimpleNamespace(name="models/gemini-2.0-flash-preview-image", supported_actions=["generateContent"]),
        SimpleNamespace(name="models/gemini-2.5-flash-lite", supported_actions=["generateContent"]),
        SimpleNamespace(name="models/gemini-2.5-flash", supported_actions=["generateContent"]),
        SimpleNamespace(name="models/gemini-2.5-pro", supported_actions=["generateContent"]),
    ]


def test_dynamic_model_discovery_and_override() -> None:
    client = _FakeGenAIClient(_sample_catalog(), [])
    eligible = list_eligible_models(client)
    assert "text-embedding-004" not in eligible
    assert "imagen-3.0-generate" not in eligible
    assert "gemini-2.5-flash" in eligible

    interactive = discover_gemini_model(client, tier="interactive")
    assert interactive.model_id == "gemini-2.5-flash"

    deep = discover_gemini_model(client, tier="deep")
    assert deep.model_id == "gemini-2.5-pro"

    override = discover_gemini_model(client, override_model_id="models/gemini-2.5-pro")
    assert override.model_id == "gemini-2.5-pro"

    with pytest.raises(ValueError):
        discover_gemini_model(client, override_model_id="gemini-nonexistent-99")


def test_analyze_scene_validates_grounding_caches_and_preserves_geometry(tmp_path: Path) -> None:
    fixture = load_synthetic_intersection_fixture()
    original_samples = copy.deepcopy([o.samples for o in fixture.world_objects])
    real_obj_id = fixture.world_objects[0].object_id
    real_cam_id = fixture.cameras[0].camera_id
    duration_s = fixture.timeline.duration_s

    store = ProjectStore(tmp_path / "data")
    fake_llm_json = json.dumps(
        {
            "scene_summary": "Urban intersection with active vehicle and pedestrian flow.",
            "lighting_preset": "overcast",
            "environment_observations": ["Four-way crosswalk intersection observed from mast camera."],
            "suggested_props": [
                {"prop_type": "tree", "x_m": 0.0, "z_m": 0.0, "label": "Lane Center Tree"},
                {"prop_type": "street_lamp", "x_m": 18.0, "z_m": 18.0, "label": "Corner Lamp"},
            ],
            "events": [
                {
                    "event_id": "evt_test_01",
                    "event_type": "vehicle_turn",
                    "title": "Primary vehicle maneuver",
                    "summary": "Vehicle traversed intersection within calibrated frame.",
                    "start_s": 0.5,
                    "end_s": duration_s + 25.0,  # Intentionally out of range to test clamping
                    "severity": "info",
                    "involved_object_ids": [real_obj_id, "obj_hallucinated_999"],
                    "confidence_level": "medium",
                    "uncertainty_note": "Inferred from trajectory summary.",
                    "evidence_refs": [
                        {
                            "ref_type": "world_object",
                            "camera_id": real_cam_id,
                            "object_id": real_obj_id,
                            "track_id": None,
                            "timestamp_s": 1.0,
                            "end_timestamp_s": duration_s + 10.0,
                            "note": "Observed object trajectory.",
                        },
                        {
                            "ref_type": "world_object",
                            "camera_id": "cam_fake",
                            "object_id": "obj_fake",
                            "track_id": None,
                            "timestamp_s": 1.0,
                            "end_timestamp_s": None,
                            "note": "Should be dropped.",
                        },
                    ],
                }
            ],
            "limitations_note": "Monocular cues and approximate homography.",
        }
    )

    client = _FakeGenAIClient(_sample_catalog(), [fake_llm_json, fake_llm_json])

    analysis, updated_scene = analyze_scene(
        bundle=fixture,
        store=store,
        request=GeminiAnalyzeRequest(force_refresh=False, include_layout_refinement=True),
        client=client,
    )
    assert client.models.generate_calls == 1
    assert analysis.status == "available"
    assert analysis.provenance == "inferred"
    assert analysis.model_info is not None and analysis.model_info.model_id == "gemini-2.5-flash"

    # Referential integrity checks
    assert len(analysis.events) == 1
    evt = analysis.events[0]
    assert evt.involved_object_ids == [real_obj_id]
    assert evt.end_s == pytest.approx(duration_s, abs=1e-3)
    assert "removed" in evt.uncertainty_note.lower()
    assert len(evt.evidence_refs) == 1
    assert evt.evidence_refs[0].object_id == real_obj_id
    assert evt.evidence_refs[0].end_timestamp_s == pytest.approx(duration_s, abs=1e-3)

    # Props must not be placed inside the active road intersection center (0, 0)
    tree_prop = next(p for p in updated_scene.props if p.label == "Lane Center Tree")
    assert abs(tree_prop.position.x) > 5.0 and abs(tree_prop.position.z) > 5.0
    assert updated_scene.layout_source == "gemini_refined"

    # Deterministic WorldObject samples must remain untouched
    assert [o.samples for o in fixture.world_objects] == original_samples

    # Second call hits disk cache (0 additional LLM calls)
    cached_analysis, _ = analyze_scene(
        bundle=fixture,
        store=store,
        request=GeminiAnalyzeRequest(force_refresh=False, include_layout_refinement=True),
        client=client,
    )
    assert client.models.generate_calls == 1
    assert cached_analysis.cache_key == analysis.cache_key

    # force_refresh=True bypasses cache
    analyze_scene(
        bundle=fixture,
        store=store,
        request=GeminiAnalyzeRequest(force_refresh=True, include_layout_refinement=True),
        client=client,
    )
    assert client.models.generate_calls == 2


def test_query_scene_grounding_and_unconfigured_degradation(tmp_path: Path, monkeypatch) -> None:
    fixture = load_synthetic_intersection_fixture()
    store = ProjectStore(tmp_path / "data")
    real_obj_id = fixture.world_objects[0].object_id

    # 1. Unconfigured API key returns clean unavailable response
    monkeypatch.setattr("replay4d.config.get_settings", lambda: SimpleNamespace(gemini_configured=False, gemini_api_key=None, gemini_model=None))
    monkeypatch.setattr("replay4d.gemini.qa.get_settings", lambda: SimpleNamespace(gemini_configured=False, gemini_api_key=None, gemini_model=None))
    unconf = query_scene(
        bundle=fixture,
        store=store,
        request=GeminiQueryRequest(question="What happened?", include_keyframes=False),
        client=None,
    )
    assert unconf.provenance == "unavailable"
    assert unconf.confidence_level == "unavailable"

    # 2. Grounded Q&A strips hallucinated IDs
    resp_json = json.dumps(
        {
            "answer": f"Object {real_obj_id} moved through the intersection.",
            "confidence_level": "medium",
            "uncertainty_note": "Based on estimated trajectory digest.",
            "evidence_refs": [
                {
                    "ref_type": "world_object",
                    "camera_id": fixture.cameras[0].camera_id,
                    "object_id": real_obj_id,
                    "track_id": None,
                    "timestamp_s": 2.0,
                    "end_timestamp_s": None,
                    "note": "Track entry.",
                }
            ],
            "suggested_focus_timestamp_s": 999.0,
            "suggested_object_ids": [real_obj_id, "obj_ghost"],
        }
    )
    client = _FakeGenAIClient(_sample_catalog(), [resp_json])
    ans = query_scene(
        bundle=fixture,
        store=store,
        request=GeminiQueryRequest(question="Describe the first object.", include_keyframes=False),
        client=client,
    )
    assert ans.provenance == "inferred"
    assert ans.suggested_object_ids == [real_obj_id]
    assert ans.suggested_focus_timestamp_s == pytest.approx(fixture.timeline.duration_s, abs=1e-3)
    assert ans.model_info is not None and ans.model_info.model_id == "gemini-2.5-flash"


def test_highway_layout_refinement_replaces_default_intersection_and_preserves_samples(
    tmp_path: Path,
) -> None:
    from jsonschema import Draft202012Validator, FormatChecker
    from referencing import Registry, Resource

    from replay4d.contracts_loader import get_schemas_dir

    fixture = load_synthetic_intersection_fixture()
    original_objects = copy.deepcopy(fixture.world_objects)
    store = ProjectStore(tmp_path / "data")

    highway_llm_json = json.dumps(
        {
            "scene_summary": "Six-lane divided motorway/highway corridor captured from an elevated overpass.",
            "lighting_preset": "daylight",
            "environment_observations": [
                "Straight divided highway with three inbound lanes and three outbound lanes.",
                "Central metal guardrail median separating opposing traffic flows.",
                "No pedestrian crosswalks or urban sidewalks visible.",
            ],
            "suggested_road_arms": [
                {
                    "arm_id": "arm_south_hwy",
                    "direction_deg": 0.0,
                    "length_m": 55.0,
                    "width_m": 28.0,
                    "lanes_inbound": 3,
                    "lanes_outbound": 3,
                    "has_crosswalk": False,
                    "has_sidewalk": False,
                },
                {
                    "arm_id": "arm_north_hwy",
                    "direction_deg": 180.0,
                    "length_m": 55.0,
                    "width_m": 28.0,
                    "lanes_inbound": 3,
                    "lanes_outbound": 3,
                    "has_crosswalk": False,
                    "has_sidewalk": False,
                },
            ],
            "suggested_props": [
                {"prop_type": "median", "x_m": 0.0, "z_m": 0.0, "label": "Central Guardrail"},
                {"prop_type": "street_lamp", "x_m": 18.0, "z_m": 5.0, "label": "Highway Gantry"},
            ],
            "events": [],
            "limitations_note": "Road layout inferred from keyframes and 4m calibrated ground grid.",
        }
    )

    client = _FakeGenAIClient(_sample_catalog(), [highway_llm_json])
    analysis, refined_scene = analyze_scene(
        bundle=fixture,
        store=store,
        request=GeminiAnalyzeRequest(force_refresh=True, include_layout_refinement=True),
        client=client,
    )
    assert analysis.status == "available"
    assert refined_scene.layout_source == "gemini_refined"
    assert refined_scene.provenance == "inferred"
    assert len(refined_scene.road_arms) == 2
    for arm in refined_scene.road_arms:
        assert arm.width_m == 28.0
        assert arm.lanes_inbound == 3
        assert arm.lanes_outbound == 3
        assert arm.has_crosswalk is False
        assert arm.provenance == "inferred"

    # Deterministic WorldObjects must be completely unchanged
    assert fixture.world_objects == original_objects

    # Validate refined bundle against Draft 2020-12 JSON Schema
    schemas_dir = get_schemas_dir()
    reg = Registry()
    loaded = {}
    for sf in sorted(schemas_dir.glob("*.schema.json")):
        schema = json.loads(sf.read_text(encoding="utf-8"))
        loaded[sf.name] = schema
        reg = reg.with_resource(schema["$id"], Resource.from_contents(schema))
    validator = Draft202012Validator(
        loaded["scene_reconstruction_bundle.schema.json"],
        registry=reg,
        format_checker=FormatChecker(),
    )
    updated_bundle = fixture.model_copy(
        update={"static_scene": refined_scene, "gemini_analysis": analysis}
    )
    errs = [e.message for e in validator.iter_errors(updated_bundle.model_dump(mode="json"))]
    assert not errs, f"Refined highway bundle failed schema validation: {errs}"


def test_llm_payload_schemas_accepted_by_google_genai_sdk() -> None:
    from google.genai import types

    from replay4d.gemini.analyzer import _SceneAnalysisLLMPayload
    from replay4d.gemini.qa import _QueryLLMPayload

    for payload_cls in (_SceneAnalysisLLMPayload, _QueryLLMPayload):
        schema_str = json.dumps(payload_cls.model_json_schema())
        for forbidden in ("additionalProperties", "exclusiveMinimum", "exclusiveMaximum"):
            assert forbidden not in schema_str, f"{payload_cls.__name__} emitted {forbidden}"
        cfg = types.GenerateContentConfig(
            response_mime_type="application/json",
            response_schema=payload_cls,
            temperature=0.2,
        )
        assert cfg.response_schema is payload_cls
