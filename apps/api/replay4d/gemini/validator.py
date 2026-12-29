from __future__ import annotations

from replay4d.models import (
    EvidenceReference,
    GeminiModelInfo,
    GeminiQueryResponse,
    GeminiSceneAnalysis,
    RoadArm,
    SceneEventAnnotation,
    SceneReconstructionBundle,
    StaticProp,
    StaticSceneGeometry,
    Vec3,
)
from replay4d.storage import utc_now


def _clamp_time(t: float | None, duration_s: float) -> float | None:
    if t is None:
        return None
    return round(max(0.0, min(duration_s, float(t))), 3)


def validate_evidence_refs(
    refs: list[EvidenceReference],
    bundle: SceneReconstructionBundle,
) -> tuple[list[EvidenceReference], int]:
    """Ensure every referenced entity ID and timestamp exists inside the real scene bundle."""
    valid_objects = {o.object_id for o in bundle.world_objects}
    valid_tracks = {t.track_id for t in bundle.camera_tracks}
    valid_cameras = {c.camera_id for c in bundle.cameras}
    duration_s = bundle.timeline.duration_s

    cleaned: list[EvidenceReference] = []
    sanitized_count = 0

    for ref in refs:
        cam_id = ref.camera_id
        obj_id = ref.object_id
        trk_id = ref.track_id

        if cam_id is not None and cam_id not in valid_cameras:
            cam_id = None
            sanitized_count += 1
        if obj_id is not None and obj_id not in valid_objects:
            obj_id = None
            sanitized_count += 1
        if trk_id is not None and trk_id not in valid_tracks:
            trk_id = None
            sanitized_count += 1

        # Drop refs whose primary entity was hallucinated and no fallback exists
        if ref.ref_type == "world_object" and obj_id is None:
            continue
        if ref.ref_type == "camera_frame" and cam_id is None:
            continue

        t0 = _clamp_time(ref.timestamp_s, duration_s)
        t1 = _clamp_time(ref.end_timestamp_s, duration_s)
        if t0 is not None and t1 is not None and t1 < t0:
            t1 = t0

        cleaned.append(
            EvidenceReference(
                ref_type=ref.ref_type,
                camera_id=cam_id,
                object_id=obj_id,
                track_id=trk_id,
                timestamp_s=t0,
                end_timestamp_s=t1,
                note=ref.note.strip() or "Model-cited scene reference.",
            )
        )

    return cleaned, sanitized_count


def sanitize_event_annotations(
    raw_events: list[SceneEventAnnotation],
    bundle: SceneReconstructionBundle,
) -> list[SceneEventAnnotation]:
    valid_objects = {o.object_id for o in bundle.world_objects}
    duration_s = bundle.timeline.duration_s
    sanitized: list[SceneEventAnnotation] = []

    for idx, evt in enumerate(raw_events, start=1):
        start_s = _clamp_time(evt.start_s, duration_s) or 0.0
        end_s = _clamp_time(evt.end_s, duration_s) or start_s
        if end_s < start_s:
            end_s = start_s

        kept_obj_ids = [oid for oid in evt.involved_object_ids if oid in valid_objects]
        dropped_objs = len(evt.involved_object_ids) - len(kept_obj_ids)
        refs, dropped_refs = validate_evidence_refs(evt.evidence_refs, bundle)

        note = evt.uncertainty_note.strip() or "Inferred by Gemini from downsampled keyframes and estimated trajectories."
        if dropped_objs > 0 or dropped_refs > 0:
            note = (
                f"{note} (Server integrity check removed {dropped_objs} ungrounded object ID(s) "
                f"and {dropped_refs} invalid reference field(s).)"
            )

        sanitized.append(
            SceneEventAnnotation(
                event_id=evt.event_id or f"evt_gem_{idx:03d}",
                event_type=evt.event_type,
                title=evt.title.strip() or "Scene Event",
                summary=evt.summary.strip() or "Semantic event inferred from video evidence.",
                start_s=start_s,
                end_s=end_s,
                severity=evt.severity,
                involved_object_ids=list(dict.fromkeys(kept_obj_ids)),
                confidence_level=evt.confidence_level,
                uncertainty_note=note,
                evidence_refs=refs,
                provenance="inferred",
            )
        )

    return sanitized


def build_validated_scene_analysis(
    scene_summary: str,
    environment_observations: list[str],
    raw_events: list[SceneEventAnnotation],
    limitations_note: str,
    model_info: GeminiModelInfo,
    cache_key: str,
    bundle: SceneReconstructionBundle,
) -> GeminiSceneAnalysis:
    events = sanitize_event_annotations(raw_events, bundle)
    return GeminiSceneAnalysis(
        status="available",
        unavailable_reason=None,
        model_info=model_info,
        scene_summary=scene_summary.strip() or None,
        environment_observations=[o.strip() for o in environment_observations if o.strip()],
        events=events,
        limitations_note=limitations_note.strip() or "Inferred from keyframes and approximate homography trajectories.",
        generated_at_iso=utc_now(),
        cache_key=cache_key,
        provenance="inferred",
    )


def apply_inferred_layout_safely(
    static_scene: StaticSceneGeometry,
    suggested_road_arms: list[dict] | None = None,
    suggested_props: list[dict] | None = None,
    lighting_preset: str | None = None,
) -> StaticSceneGeometry:
    """Apply Gemini-inferred road arms and props outside active lanes without altering tracking geometry."""
    allowed_prop_types = {
        "traffic_light",
        "stop_sign",
        "street_lamp",
        "tree",
        "bollard",
        "median",
        "building_block",
    }
    allowed_lighting = {"daylight", "overcast", "dusk", "night"}

    refined_arms: list[RoadArm] = list(static_scene.road_arms)
    if suggested_road_arms:
        candidate_arms: list[RoadArm] = []
        seen_arm_ids: set[str] = set()
        for idx, item in enumerate(suggested_road_arms[:8], start=1):
            arm_id = str(item.get("arm_id") or f"arm_gem_{idx}").strip() or f"arm_gem_{idx}"
            if arm_id in seen_arm_ids:
                arm_id = f"{arm_id}_{idx}"
            seen_arm_ids.add(arm_id)
            direction_deg = float(item.get("direction_deg", 0.0)) % 360.0
            length_m = max(10.0, min(120.0, float(item.get("length_m", 40.0))))
            width_m = max(4.0, min(45.0, float(item.get("width_m", 10.0))))
            lanes_in = max(0, min(6, int(item.get("lanes_inbound", 1))))
            lanes_out = max(0, min(6, int(item.get("lanes_outbound", 1))))
            candidate_arms.append(
                RoadArm(
                    arm_id=arm_id,
                    direction_deg=round(direction_deg, 2),
                    length_m=round(length_m, 2),
                    width_m=round(width_m, 2),
                    lanes_inbound=lanes_in,
                    lanes_outbound=lanes_out,
                    has_crosswalk=bool(item.get("has_crosswalk", False)),
                    has_sidewalk=bool(item.get("has_sidewalk", False)),
                    provenance="inferred",
                )
            )
        if candidate_arms:
            refined_arms = candidate_arms

    existing_ids = {p.prop_id for p in static_scene.props}
    new_props: list[StaticProp] = list(static_scene.props)

    road_half_width = max((arm.width_m * 0.5 for arm in refined_arms), default=6.0)
    cx = static_scene.intersection_center.x
    cz = static_scene.intersection_center.z

    for idx, item in enumerate((suggested_props or [])[:12], start=1):
        ptype = str(item.get("prop_type", "")).strip()
        if ptype not in allowed_prop_types:
            continue
        px = float(item.get("x_m", cx + road_half_width + 3.0))
        pz = float(item.get("z_m", cz + road_half_width + 3.0))
        # Keep props outside active carriageway half-width so vehicles never collide with them
        if abs(px - cx) < road_half_width + 1.0 and abs(pz - cz) < road_half_width + 1.0:
            sign_x = 1.0 if px >= cx else -1.0
            sign_z = 1.0 if pz >= cz else -1.0
            px = cx + sign_x * (road_half_width + 2.5)
            pz = cz + sign_z * (road_half_width + 2.5)

        prop_id = f"prop_gem_{idx:03d}"
        if prop_id in existing_ids:
            continue
        existing_ids.add(prop_id)

        new_props.append(
            StaticProp(
                prop_id=prop_id,
                prop_type=ptype,  # type: ignore[arg-type]
                position=Vec3(x=round(px, 2), y=0.0, z=round(pz, 2)),
                yaw_rad=0.0,
                scale=Vec3(x=1.0, y=1.0, z=1.0),
                label=(str(item.get("label")).strip() if item.get("label") else None),
                provenance="inferred",
            )
        )

    next_lighting = lighting_preset if lighting_preset in allowed_lighting else static_scene.lighting_preset
    return static_scene.model_copy(
        update={
            "road_arms": refined_arms,
            "props": new_props,
            "lighting_preset": next_lighting,
            "lighting_provenance": "inferred",
            "layout_source": "gemini_refined",
            "provenance": "inferred",
        }
    )


def apply_inferred_props_safely(
    static_scene: StaticSceneGeometry,
    suggested_props: list[dict],
    lighting_preset: str | None = None,
) -> StaticSceneGeometry:
    """Backwards-compatible wrapper that refines props/lighting without replacing road arms."""
    return apply_inferred_layout_safely(
        static_scene=static_scene,
        suggested_road_arms=None,
        suggested_props=suggested_props,
        lighting_preset=lighting_preset,
    )


def sanitize_query_response(
    raw: GeminiQueryResponse,
    bundle: SceneReconstructionBundle,
    model_info: GeminiModelInfo,
) -> GeminiQueryResponse:
    valid_objects = {o.object_id for o in bundle.world_objects}
    duration_s = bundle.timeline.duration_s

    refs, dropped_refs = validate_evidence_refs(raw.evidence_refs, bundle)
    kept_obj_ids = [oid for oid in raw.suggested_object_ids if oid in valid_objects]
    dropped_objs = len(raw.suggested_object_ids) - len(kept_obj_ids)
    focus_t = _clamp_time(raw.suggested_focus_timestamp_s, duration_s)

    note = raw.uncertainty_note.strip() or "Inferred by Gemini from downsampled keyframes and estimated trajectories."
    if dropped_objs > 0 or dropped_refs > 0:
        note = (
            f"{note} (Server integrity check removed {dropped_objs} ungrounded object ID(s) "
            f"and {dropped_refs} invalid reference field(s).)"
        )

    return GeminiQueryResponse(
        query_id=raw.query_id,
        question=raw.question,
        answer=raw.answer.strip() or "Insufficient evidence to answer this question.",
        confidence_level=raw.confidence_level,
        uncertainty_note=note,
        evidence_refs=refs,
        suggested_focus_timestamp_s=focus_t,
        suggested_object_ids=list(dict.fromkeys(kept_obj_ids)),
        model_info=model_info,
        provenance="inferred",
    )
