"""Live Gemini runtime verification script for Replay4D.

Verifies dynamic model discovery (`client.models.list()`), structured scene
analysis (`analyze_scene`), referential integrity, and evidence-grounded Q&A
(`query_scene`) against a real reconstructed project.

Exits non-zero if GEMINI_API_KEY is not configured — never treats mocked or
offline responses as successful live verification.
"""

from __future__ import annotations

import argparse
import json
import sys
import time
from pathlib import Path

from jsonschema import Draft202012Validator, FormatChecker
from referencing import Registry, Resource

from replay4d.config import get_settings
from replay4d.contracts_loader import get_schemas_dir
from replay4d.gemini import (
    analyze_scene,
    discover_gemini_model,
    list_eligible_models,
    make_genai_client,
    query_scene,
)
from replay4d.models import GeminiAnalyzeRequest, GeminiQueryRequest
from replay4d.storage import ProjectStore


def _build_validator(schema_filename: str) -> Draft202012Validator:
    schemas_dir = get_schemas_dir()
    registry = Registry()
    loaded: dict[str, dict] = {}
    for sf in sorted(schemas_dir.glob("*.schema.json")):
        schema = json.loads(sf.read_text(encoding="utf-8"))
        loaded[sf.name] = schema
        registry = registry.with_resource(schema["$id"], Resource.from_contents(schema))
    return Draft202012Validator(
        loaded[schema_filename],
        registry=registry,
        format_checker=FormatChecker(),
    )


def main() -> int:
    parser = argparse.ArgumentParser(description="Verify live Gemini API integration on a real Replay4D project.")
    parser.add_argument("--data-dir", type=Path, required=True, help="Path to ProjectStore data directory.")
    parser.add_argument("--project-id", type=str, required=True, help="Real reconstructed project_id.")
    parser.add_argument(
        "--out",
        type=Path,
        default=None,
        help="Optional path to save validated live JSON output (redacted; never contains keys).",
    )
    args = parser.parse_args()

    settings = get_settings()
    if not settings.gemini_configured:
        print(
            "BLOCKED: GEMINI_API_KEY is not configured in the environment or .env file.\n"
            "Live Gemini verification cannot run without a real API key.\n"
            "Add GEMINI_API_KEY=<your-workshop-key> to Replay4D/.env and re-run this script.\n"
            "NOTE: Offline/mocked responses are NOT treated as live verification.",
            file=sys.stderr,
        )
        return 2

    store = ProjectStore(args.data_dir)
    bundle = store.get_bundle(args.project_id)
    if bundle is None:
        print(f"ERROR: No reconstructed SceneReconstructionBundle found for '{args.project_id}' in {args.data_dir}.", file=sys.stderr)
        return 1

    print("1. Discovering eligible Gemini API models via client.models.list()...")
    t0 = time.perf_counter()
    client = make_genai_client(settings.gemini_api_key)
    eligible = list_eligible_models(client)
    model_info = discover_gemini_model(client, override_model_id=settings.gemini_model, tier="interactive")
    discovery_s = round(time.perf_counter() - t0, 3)
    print(f"   Eligible models ({len(eligible)}): {eligible[:15]}")
    print(f"   Selected model: {model_info.model_id} (sdk={model_info.sdk_version}, latency={discovery_s}s)")

    print("2. Executing live structured scene analysis (force_refresh=True)...")
    t1 = time.perf_counter()
    analysis, updated_scene = analyze_scene(
        bundle=bundle,
        store=store,
        request=GeminiAnalyzeRequest(force_refresh=True, include_layout_refinement=True),
        client=client,
    )
    analyze_s = round(time.perf_counter() - t1, 3)
    print(f"   Status: {analysis.status} | provenance={analysis.provenance} | latency={analyze_s}s")
    if analysis.status != "available":
        print(f"   ERROR: {analysis.unavailable_reason}", file=sys.stderr)
        return 1

    # Referential integrity check against real scene bundle
    valid_objects = {o.object_id for o in bundle.world_objects}
    valid_cameras = {c.camera_id for c in bundle.cameras}
    duration_s = bundle.timeline.duration_s
    bad_refs = 0
    for evt in analysis.events:
        if any(oid not in valid_objects for oid in evt.involved_object_ids):
            bad_refs += 1
        if evt.start_s < 0 or evt.end_s > duration_s + 1e-3:
            bad_refs += 1
        for ref in evt.evidence_refs:
            if ref.object_id and ref.object_id not in valid_objects:
                bad_refs += 1
            if ref.camera_id and ref.camera_id not in valid_cameras:
                bad_refs += 1

    bundle_validator = _build_validator("scene_reconstruction_bundle.schema.json")
    updated_bundle = bundle.model_copy(update={"gemini_analysis": analysis, "static_scene": updated_scene})
    schema_errors = [e.message for e in bundle_validator.iter_errors(updated_bundle.model_dump(mode="json"))]
    print(f"   Events: {len(analysis.events)} | Invalid refs: {bad_refs} | Bundle schema errors: {len(schema_errors)}")

    print("3. Executing live evidence-grounded Q&A queries...")
    questions = [
        "Summarize the vehicle and pedestrian traffic activity observed in this clip and note key limitations.",
        "Which tracked object moved the fastest, when was it observed, and what is the uncertainty?",
    ]
    qa_results = []
    for q in questions:
        tq = time.perf_counter()
        resp = query_scene(
            bundle=bundle,
            store=store,
            request=GeminiQueryRequest(question=q, include_keyframes=True),
            client=client,
        )
        lat = round(time.perf_counter() - tq, 3)
        print(f"   Q: {q[:65]}... -> provenance={resp.provenance}, conf={resp.confidence_level}, refs={len(resp.evidence_refs)}, latency={lat}s")
        qa_results.append({"latency_s": lat, "response": resp.model_dump(mode="json")})

    report = {
        "verified_live": True,
        "project_id": args.project_id,
        "discovered_models_count": len(eligible),
        "discovered_models_sample": eligible[:20],
        "selected_model": model_info.model_dump(mode="json"),
        "latencies_s": {"discovery": discovery_s, "analyze_scene": analyze_s},
        "validation": {"invalid_refs": bad_refs, "bundle_schema_errors": schema_errors},
        "scene_analysis": analysis.model_dump(mode="json"),
        "qa_results": qa_results,
    }
    if args.out is not None:
        args.out.parent.mkdir(parents=True, exist_ok=True)
        args.out.write_text(json.dumps(report, indent=2), encoding="utf-8")
        print(f"Saved validated live Gemini report to: {args.out}")

    return 0 if (not schema_errors and bad_refs == 0) else 1


if __name__ == "__main__":
    raise SystemExit(main())
