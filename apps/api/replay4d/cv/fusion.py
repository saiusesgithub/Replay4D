from __future__ import annotations

import math
from typing import Literal

import numpy as np
from scipy.optimize import linear_sum_assignment

from replay4d.cv.projection import MIN_UNCERTAINTY_M, clamp_yaw, min_speed_for_heading
from replay4d.models import (
    AssociationScoreBreakdown,
    CameraConfig,
    CrossCameraAssociation,
    SemanticObjectClass,
    TrajectorySample,
    Vec3,
    WorldObject,
)


def _class_family(cls: SemanticObjectClass) -> str:
    if cls == "car":
        return "light_vehicle"
    if cls in {"truck", "bus"}:
        return "heavy_vehicle"
    if cls in {"motorcycle", "bicycle"}:
        return "two_wheeler"
    if cls == "person":
        return "pedestrian"
    return "other"


def _interpolate_sample_at(obj: WorldObject, target_t: float, max_gap_s: float = 0.5) -> TrajectorySample | None:
    """Linearly interpolate a single sample inside an observed interval (no extrapolation)."""
    samples = obj.samples
    if not samples or target_t < samples[0].scene_time_s - 1e-6 or target_t > samples[-1].scene_time_s + 1e-6:
        return None
    for i in range(len(samples) - 1):
        s0 = samples[i]
        s1 = samples[i + 1]
        if s0.scene_time_s <= target_t <= s1.scene_time_s:
            dt = s1.scene_time_s - s0.scene_time_s
            if dt > max_gap_s:
                return None
            if dt < 1e-6:
                return s0
            alpha = (target_t - s0.scene_time_s) / dt
            px = s0.position.x + alpha * (s1.position.x - s0.position.x)
            pz = s0.position.z + alpha * (s1.position.z - s0.position.z)
            vx = s0.velocity_mps.x + alpha * (s1.velocity_mps.x - s0.velocity_mps.x)
            vz = s0.velocity_mps.z + alpha * (s1.velocity_mps.z - s0.velocity_mps.z)
            unc = s0.position_uncertainty_m + alpha * (s1.position_uncertainty_m - s0.position_uncertainty_m)
            spd = math.hypot(vx, vz)
            yaw = clamp_yaw(math.atan2(vx, vz)) if spd >= min_speed_for_heading(obj.class_name) else s0.yaw_rad
            return TrajectorySample(
                scene_time_s=round(target_t, 4),
                position=Vec3(x=round(px, 4), y=0.0, z=round(pz, 4)),
                velocity_mps=Vec3(x=round(vx, 4), y=0.0, z=round(vz, 4)),
                speed_mps=round(spd, 4),
                yaw_rad=round(yaw, 5),
                yaw_provenance="estimated",
                position_uncertainty_m=max(MIN_UNCERTAINTY_M, round(unc, 4)),
                active_camera_ids=list(s0.active_camera_ids),
                interpolation_mode="smoothed",
                provenance="estimated",
            )
    return samples[-1] if abs(samples[-1].scene_time_s - target_t) <= 1e-4 else None


def _score_pair(
    obj_a: WorldObject,
    obj_b: WorldObject,
) -> tuple[float, AssociationScoreBreakdown, list[float]] | None:
    """Compute geometric association affinity between two tracks from distinct cameras."""
    if _class_family(obj_a.class_name) != _class_family(obj_b.class_name):
        return None

    overlap_start = max(obj_a.first_seen_s, obj_b.first_seen_s)
    overlap_end = min(obj_a.last_seen_s, obj_b.last_seen_s)
    overlap_duration = overlap_end - overlap_start
    if overlap_duration < 0.5:
        return None

    # Sample overlapping window at 0.2s grid (max 40 eval points)
    step = max(0.2, overlap_duration / 40.0)
    eval_ts = np.arange(overlap_start, overlap_end + 1e-5, step)

    dists: list[float] = []
    cos_sims: list[float] = []
    evidence_ts: list[float] = []

    v_min = min_speed_for_heading(obj_a.class_name)
    for t_raw in eval_ts:
        t = float(t_raw)
        sa = _interpolate_sample_at(obj_a, t)
        sb = _interpolate_sample_at(obj_b, t)
        if sa is None or sb is None:
            continue
        d = math.hypot(sa.position.x - sb.position.x, sa.position.z - sb.position.z)
        dists.append(d)
        evidence_ts.append(round(t, 3))
        if sa.speed_mps >= v_min and sb.speed_mps >= v_min:
            dot = sa.velocity_mps.x * sb.velocity_mps.x + sa.velocity_mps.z * sb.velocity_mps.z
            cos_v = max(-1.0, min(1.0, dot / (sa.speed_mps * sb.speed_mps)))
            cos_sims.append(cos_v)

    if len(dists) < 2:
        return None

    median_dist = float(np.median(dists))
    mean_cos = float(np.mean(cos_sims)) if cos_sims else None

    # Hard geometric & kinematic gates
    if median_dist > 4.5:
        return None
    if mean_cos is not None and mean_cos < 0.0:
        return None

    dist_score = max(0.0, min(1.0, 1.0 - (median_dist / 4.5)))
    vel_score = (0.5 * (mean_cos + 1.0)) if mean_cos is not None else 0.7
    overlap_score = min(1.0, overlap_duration / 2.0)
    geom_conf = round(max(0.0, min(1.0, 0.55 * dist_score + 0.30 * vel_score + 0.15 * overlap_score)), 4)

    cost = median_dist + (1.0 - vel_score) * 2.0
    breakdown = AssociationScoreBreakdown(
        overlap_duration_s=round(overlap_duration, 3),
        median_distance_m=round(median_dist, 4),
        velocity_cosine_similarity=round(mean_cos, 4) if mean_cos is not None else None,
        geometric_confidence=geom_conf,
        gemini_visual_confidence=None,
        gemini_visual_rationale=None,
        combined_confidence=geom_conf,
    )
    return cost, breakdown, evidence_ts[:8]


def _inverse_variance_fuse_objects(
    merged_id: str,
    association_id: str,
    obj_a: WorldObject,
    obj_b: WorldObject,
    match_tolerance_s: float = 0.25,
) -> WorldObject:
    """Fuse two temporally synchronized world tracks via inverse-variance weighting (1 / sigma^2)."""
    all_ts = sorted({round(s.scene_time_s, 4) for s in (*obj_a.samples, *obj_b.samples)})
    # Merge near-identical timestamps within 0.06s to prevent duplicate jitter
    compact_ts: list[float] = []
    for t in all_ts:
        if not compact_ts or (t - compact_ts[-1]) > 0.06:
            compact_ts.append(t)

    fused_samples: list[TrajectorySample] = []
    max_spd = 0.0
    v_min = min_speed_for_heading(obj_a.class_name)
    last_yaw: float | None = None

    for t in compact_ts:
        sa = _interpolate_sample_at(obj_a, t, max_gap_s=0.75)
        sb = _interpolate_sample_at(obj_b, t, max_gap_s=0.75)
        if sa is None and sb is None:
            continue

        if sa is not None and sb is not None:
            wa = 1.0 / max(sa.position_uncertainty_m ** 2, 1e-4)
            wb = 1.0 / max(sb.position_uncertainty_m ** 2, 1e-4)
            w_sum = wa + wb
            px = (wa * sa.position.x + wb * sb.position.x) / w_sum
            pz = (wa * sa.position.z + wb * sb.position.z) / w_sum
            vx = (wa * sa.velocity_mps.x + wb * sb.velocity_mps.x) / w_sum
            vz = (wa * sa.velocity_mps.z + wb * sb.velocity_mps.z) / w_sum
            fused_unc = max(MIN_UNCERTAINTY_M, math.sqrt(1.0 / w_sum))
            active_cams = sorted(set(sa.active_camera_ids) | set(sb.active_camera_ids))
            mode: Literal["observed", "smoothed", "bridged_occlusion"] = "smoothed"
        else:
            only = sa if sa is not None else sb
            assert only is not None
            px, pz = only.position.x, only.position.z
            vx, vz = only.velocity_mps.x, only.velocity_mps.z
            fused_unc = max(MIN_UNCERTAINTY_M, only.position_uncertainty_m)
            active_cams = list(only.active_camera_ids)
            mode = only.interpolation_mode

        spd = math.hypot(vx, vz)
        max_spd = max(max_spd, spd)
        if spd >= v_min:
            yaw_rad = clamp_yaw(math.atan2(vx, vz))
            last_yaw = yaw_rad
            yaw_prov: Literal["estimated", "inferred"] = "estimated"
        elif last_yaw is not None:
            yaw_rad = last_yaw
            yaw_prov = "estimated"
        else:
            yaw_rad = (sa or sb).yaw_rad  # type: ignore[union-attr]
            yaw_prov = "inferred"

        fused_samples.append(
            TrajectorySample(
                scene_time_s=round(t, 4),
                position=Vec3(x=round(px, 4), y=0.0, z=round(pz, 4)),
                velocity_mps=Vec3(x=round(vx, 4), y=0.0, z=round(vz, 4)),
                speed_mps=round(spd, 4),
                yaw_rad=round(yaw_rad, 5),
                yaw_provenance=yaw_prov,
                position_uncertainty_m=round(fused_unc, 4),
                active_camera_ids=active_cams,
                interpolation_mode=mode,
                provenance="estimated",
            )
        )

    dims = obj_a.dimensions_m
    if obj_b.mean_uncertainty_m < obj_a.mean_uncertainty_m:
        dims = obj_b.dimensions_m

    return WorldObject(
        object_id=merged_id,
        display_label=f"{obj_a.display_label} (Fused)",
        class_name=obj_a.class_name,
        subtype=obj_a.subtype or obj_b.subtype,
        dominant_color_hex=obj_a.dominant_color_hex or obj_b.dominant_color_hex,
        appearance_provenance=(
            "inferred" if (obj_a.dominant_color_hex or obj_b.dominant_color_hex) else "unavailable"
        ),
        dimensions_m=dims,
        source_track_ids=sorted(set(obj_a.source_track_ids) | set(obj_b.source_track_ids)),
        association_id=association_id,
        first_seen_s=fused_samples[0].scene_time_s,
        last_seen_s=fused_samples[-1].scene_time_s,
        max_speed_mps=round(max_spd, 4),
        mean_uncertainty_m=round(
            max(MIN_UNCERTAINTY_M, float(np.mean([s.position_uncertainty_m for s in fused_samples]))),
            4,
        ),
        samples=fused_samples,
        provenance="estimated",
    )


def fuse_multi_camera_tracks(
    cameras: list[CameraConfig],
    per_camera_objects: dict[str, list[WorldObject]],
) -> tuple[list[WorldObject], list[CrossCameraAssociation]]:
    """Associate and inverse-variance fuse tracks across two synchronized calibrated cameras."""
    if len(cameras) < 2:
        combined: list[WorldObject] = []
        for objs in per_camera_objects.values():
            combined.extend(objs)
        return combined, []

    cam_a_id = cameras[0].camera_id
    cam_b_id = cameras[1].camera_id
    objs_a = per_camera_objects.get(cam_a_id, [])
    objs_b = per_camera_objects.get(cam_b_id, [])

    if not objs_a or not objs_b:
        leftover = [*objs_a, *objs_b]
        for extra_cam in cameras[2:]:
            leftover.extend(per_camera_objects.get(extra_cam.camera_id, []))
        return leftover, []

    n_a, n_b = len(objs_a), len(objs_b)
    cost_mat = np.full((n_a, n_b), 1e6, dtype=np.float64)
    pair_meta: dict[tuple[int, int], tuple[AssociationScoreBreakdown, list[float]]] = {}

    for i, oa in enumerate(objs_a):
        for j, ob in enumerate(objs_b):
            scored = _score_pair(oa, ob)
            if scored is not None:
                cost, breakdown, ev_ts = scored
                cost_mat[i, j] = cost
                pair_meta[(i, j)] = (breakdown, ev_ts)

    row_ind, col_ind = linear_sum_assignment(cost_mat)
    matched_a: set[int] = set()
    matched_b: set[int] = set()
    fused_objects: list[WorldObject] = []
    associations: list[CrossCameraAssociation] = []

    assoc_idx = 1
    obj_idx = 1
    for r, c in zip(row_ind, col_ind):
        if (int(r), int(c)) not in pair_meta:
            continue
        breakdown, ev_ts = pair_meta[(int(r), int(c))]
        oa = objs_a[int(r)]
        ob = objs_b[int(c)]

        auto_confirm = breakdown.median_distance_m <= 1.5 and (
            breakdown.velocity_cosine_similarity is None or breakdown.velocity_cosine_similarity >= 0.7
        )
        decision: Literal["confirmed", "needs_review", "rejected"] = (
            "confirmed" if auto_confirm else "needs_review"
        )
        assoc_id = f"assoc_{assoc_idx:03d}"
        assoc_idx += 1

        merged_id = f"obj_fused_{obj_idx:03d}"
        obj_idx += 1

        assoc = CrossCameraAssociation(
            association_id=assoc_id,
            world_object_id=merged_id if auto_confirm else oa.object_id,
            track_ids=sorted(set(oa.source_track_ids) | set(ob.source_track_ids)),
            camera_ids=sorted({cam_a_id, cam_b_id}),
            method="geometric_auto",
            decision_status=decision,
            scores=breakdown,
            evidence_timestamps_s=ev_ts,
            provenance="estimated",
        )
        associations.append(assoc)

        if auto_confirm:
            matched_a.add(int(r))
            matched_b.add(int(c))
            fused_objects.append(_inverse_variance_fuse_objects(merged_id, assoc_id, oa, ob))

    # Preserve unmatched single-camera tracks cleanly
    for i, oa in enumerate(objs_a):
        if i not in matched_a:
            fused_objects.append(oa)
    for j, ob in enumerate(objs_b):
        if j not in matched_b:
            fused_objects.append(ob)
    for extra_cam in cameras[2:]:
        fused_objects.extend(per_camera_objects.get(extra_cam.camera_id, []))

    return fused_objects, associations


def rebuild_fusion_with_association_decision(
    world_objects: list[WorldObject],
    associations: list[CrossCameraAssociation],
    association_id: str,
    decision_status: Literal["confirmed", "rejected"],
) -> tuple[CrossCameraAssociation, list[WorldObject], list[CrossCameraAssociation]]:
    """Apply user confirm/reject override on an existing cross-camera association."""
    target = next((a for a in associations if a.association_id == association_id), None)
    if target is None:
        raise KeyError(f"Association '{association_id}' not found.")

    updated_assoc = target.model_copy(
        update={
            "decision_status": decision_status,
            "method": "user_confirmed",
        }
    )
    updated_associations = [
        updated_assoc if a.association_id == association_id else a for a in associations
    ]

    if decision_status == "confirmed":
        # Merge the two constituent unmerged WorldObjects if still separate
        matching_objs = [
            o for o in world_objects if set(o.source_track_ids) & set(target.track_ids)
        ]
        if len(matching_objs) == 2:
            merged = _inverse_variance_fuse_objects(
                merged_id=f"obj_fused_{association_id}",
                association_id=association_id,
                obj_a=matching_objs[0],
                obj_b=matching_objs[1],
            )
            updated_assoc = updated_assoc.model_copy(update={"world_object_id": merged.object_id})
            updated_associations = [
                updated_assoc if a.association_id == association_id else a
                for a in updated_associations
            ]
            kept = [
                o for o in world_objects if not (set(o.source_track_ids) & set(target.track_ids))
            ]
            kept.append(merged)
            return updated_assoc, kept, updated_associations

    return updated_assoc, world_objects, updated_associations
