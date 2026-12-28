from __future__ import annotations

import math
from typing import Literal

import numpy as np

from replay4d.models import (
    CameraConfig,
    CameraQualityMetrics,
    CameraTimelineClip,
    CameraTrack,
    ClassSpeedThresholds,
    CrossCameraAssociation,
    GeminiSceneAnalysis,
    InterpolationPolicy,
    PlaybackTimeline,
    ProjectManifest,
    ReconstructionConfidenceReport,
    RoadArm,
    SceneEventAnnotation,
    StaticProp,
    StaticSceneGeometry,
    TimelineEventMarker,
    TimelineSegment,
    TimelineTrackSpan,
    UncertaintyWarning,
    Vec2,
    Vec3,
    WorldObject,
)

DEFAULT_INTERPOLATION_POLICY = InterpolationPolicy(
    min_speed_for_heading_mps=ClassSpeedThresholds(vehicle=0.45, pedestrian=0.25),
    max_interpolation_gap_s=ClassSpeedThresholds(vehicle=0.75, pedestrian=0.60),
)

DEFAULT_DISCLAIMER = (
    "Replay4D produces approximate semantic and spatial visualizations from planar homography "
    "and monocular/dual-camera 2D detections. Outputs are NOT forensic-grade, survey-accurate, "
    "or legally certified speed/distance measurements."
)


def default_unavailable_gemini_analysis(reason: str) -> GeminiSceneAnalysis:
    return GeminiSceneAnalysis(
        status="unavailable",
        unavailable_reason=reason,
        model_info=None,
        scene_summary=None,
        environment_observations=[],
        events=[],
        limitations_note=None,
        generated_at_iso=None,
        cache_key=None,
        provenance="unavailable",
    )


def build_static_scene_geometry(
    manifest: ProjectManifest,
    has_traffic_light_cue: bool = False,
    has_stop_sign_cue: bool = False,
) -> StaticSceneGeometry:
    """Construct parametric static scene geometry matching calibrated scene bounds."""
    bounds = manifest.scene_bounds
    half_x = max(10.0, 0.5 * (bounds.max_x_m - bounds.min_x_m))
    half_z = max(10.0, 0.5 * (bounds.max_z_m - bounds.min_z_m))
    center_x = 0.5 * (bounds.min_x_m + bounds.max_x_m)
    center_z = 0.5 * (bounds.min_z_m + bounds.max_z_m)

    if manifest.environment_type == "urban_intersection":
        road_width = min(14.0, max(9.0, 0.35 * min(half_x, half_z)))
        road_arms = [
            RoadArm(
                arm_id="arm_south",
                direction_deg=0.0,
                length_m=round(half_z, 2),
                width_m=round(road_width, 2),
                lanes_inbound=1,
                lanes_outbound=1,
                has_crosswalk=True,
                has_sidewalk=True,
                provenance="estimated",
            ),
            RoadArm(
                arm_id="arm_east",
                direction_deg=90.0,
                length_m=round(half_x, 2),
                width_m=round(road_width, 2),
                lanes_inbound=1,
                lanes_outbound=1,
                has_crosswalk=True,
                has_sidewalk=True,
                provenance="estimated",
            ),
            RoadArm(
                arm_id="arm_north",
                direction_deg=180.0,
                length_m=round(half_z, 2),
                width_m=round(road_width, 2),
                lanes_inbound=1,
                lanes_outbound=1,
                has_crosswalk=True,
                has_sidewalk=True,
                provenance="estimated",
            ),
            RoadArm(
                arm_id="arm_west",
                direction_deg=270.0,
                length_m=round(half_x, 2),
                width_m=round(road_width, 2),
                lanes_inbound=1,
                lanes_outbound=1,
                has_crosswalk=True,
                has_sidewalk=True,
                provenance="estimated",
            ),
        ]
        corner = road_width * 0.5 + 2.0
        props: list[StaticProp] = [
            StaticProp(
                prop_id="prop_lamp_nw",
                prop_type="street_lamp",
                position=Vec3(x=round(center_x - corner, 2), y=0.0, z=round(center_z - corner, 2)),
                yaw_rad=0.785,
                scale=Vec3(x=1.0, y=1.0, z=1.0),
                label="NW Street Lamp",
                provenance="estimated",
            ),
            StaticProp(
                prop_id="prop_lamp_se",
                prop_type="street_lamp",
                position=Vec3(x=round(center_x + corner, 2), y=0.0, z=round(center_z + corner, 2)),
                yaw_rad=-2.356,
                scale=Vec3(x=1.0, y=1.0, z=1.0),
                label="SE Street Lamp",
                provenance="estimated",
            ),
        ]
        if has_traffic_light_cue:
            props.append(
                StaticProp(
                    prop_id="prop_sig_ne",
                    prop_type="traffic_light",
                    position=Vec3(x=round(center_x + corner, 2), y=0.0, z=round(center_z - corner, 2)),
                    yaw_rad=0.0,
                    scale=Vec3(x=1.0, y=1.0, z=1.0),
                    label="Traffic Signal (Detector Cue)",
                    provenance="inferred",
                )
            )
        if has_stop_sign_cue:
            props.append(
                StaticProp(
                    prop_id="prop_stop_sw",
                    prop_type="stop_sign",
                    position=Vec3(x=round(center_x - corner, 2), y=0.0, z=round(center_z + corner, 2)),
                    yaw_rad=0.0,
                    scale=Vec3(x=1.0, y=1.0, z=1.0),
                    label="Stop Sign (Detector Cue)",
                    provenance="inferred",
                )
            )
    else:
        road_width = min(12.0, max(6.0, 0.4 * min(half_x, half_z)))
        road_arms = [
            RoadArm(
                arm_id="arm_main_a",
                direction_deg=0.0,
                length_m=round(half_z, 2),
                width_m=round(road_width, 2),
                lanes_inbound=1,
                lanes_outbound=1,
                has_crosswalk=False,
                has_sidewalk=True,
                provenance="estimated",
            ),
            RoadArm(
                arm_id="arm_main_b",
                direction_deg=180.0,
                length_m=round(half_z, 2),
                width_m=round(road_width, 2),
                lanes_inbound=1,
                lanes_outbound=1,
                has_crosswalk=False,
                has_sidewalk=True,
                provenance="estimated",
            ),
        ]
        props = []

    return StaticSceneGeometry(
        environment_type=manifest.environment_type,
        ground_plane_y_m=0,
        intersection_center=Vec2(x=round(center_x, 2), z=round(center_z, 2)),
        road_arms=road_arms,
        props=props,
        lighting_preset="daylight",
        lighting_provenance="inferred",
        layout_source="parametric_default",
        provenance="estimated",
    )


def build_object_timeline_spans(world_objects: list[WorldObject]) -> list[TimelineTrackSpan]:
    policy = DEFAULT_INTERPOLATION_POLICY
    spans: list[TimelineTrackSpan] = []

    for obj in world_objects:
        if not obj.samples:
            continue
        max_gap = (
            policy.max_interpolation_gap_s.pedestrian
            if obj.class_name == "person"
            else policy.max_interpolation_gap_s.vehicle
        )
        segments: list[TimelineSegment] = []
        seg_start = obj.samples[0].scene_time_s
        seg_end = seg_start
        seg_cams = set(obj.samples[0].active_camera_ids)
        seg_mode: Literal["observed", "bridged_occlusion"] = (
            "bridged_occlusion"
            if obj.samples[0].interpolation_mode == "bridged_occlusion"
            else "observed"
        )

        for sample in obj.samples[1:]:
            dt = sample.scene_time_s - seg_end
            sample_mode: Literal["observed", "bridged_occlusion"] = (
                "bridged_occlusion"
                if sample.interpolation_mode == "bridged_occlusion"
                else "observed"
            )
            if dt > max_gap:
                # Never bridge unobserved gaps exceeding max_interpolation_gap_s
                segments.append(
                    TimelineSegment(
                        start_s=round(seg_start, 4),
                        end_s=round(seg_end, 4),
                        mode=seg_mode,
                        camera_ids=sorted(seg_cams),
                    )
                )
                seg_start = sample.scene_time_s
                seg_end = sample.scene_time_s
                seg_cams = set(sample.active_camera_ids)
                seg_mode = sample_mode
            else:
                seg_end = sample.scene_time_s
                seg_cams.update(sample.active_camera_ids)
                if sample_mode == "bridged_occlusion":
                    seg_mode = "bridged_occlusion"

        segments.append(
            TimelineSegment(
                start_s=round(seg_start, 4),
                end_s=round(seg_end, 4),
                mode=seg_mode,
                camera_ids=sorted(seg_cams),
            )
        )

        spans.append(
            TimelineTrackSpan(
                object_id=obj.object_id,
                display_label=obj.display_label,
                class_name=obj.class_name,
                segments=segments,
            )
        )

    return spans


def build_event_markers(events: list[SceneEventAnnotation]) -> list[TimelineEventMarker]:
    return [
        TimelineEventMarker(
            event_id=evt.event_id,
            start_s=evt.start_s,
            end_s=evt.end_s,
            title=evt.title,
            severity=evt.severity,
            object_ids=evt.involved_object_ids,
            provenance=evt.provenance,
        )
        for evt in events
    ]


def build_playback_timeline(
    cameras: list[CameraConfig],
    world_objects: list[WorldObject],
    events: list[SceneEventAnnotation] | None = None,
) -> PlaybackTimeline:
    clips: list[CameraTimelineClip] = []
    max_end = 0.0
    default_fps = 30.0

    for cam in cameras:
        start_s = cam.sync.sync_offset_s
        end_s = start_s + cam.video.duration_s
        max_end = max(max_end, end_s)
        default_fps = cam.video.proxy_fps
        clips.append(
            CameraTimelineClip(
                camera_id=cam.camera_id,
                label=cam.label,
                start_scene_s=round(start_s, 4),
                end_scene_s=round(end_s, 4),
                proxy_url=cam.video.assets.cfr_proxy.url,
            )
        )

    for obj in world_objects:
        max_end = max(max_end, obj.last_seen_s)

    return PlaybackTimeline(
        duration_s=round(max(0.1, max_end), 4),
        default_fps=round(max(1.0, default_fps), 2),
        camera_clips=clips,
        object_spans=build_object_timeline_spans(world_objects),
        event_markers=build_event_markers(events or []),
        interpolation_policy=DEFAULT_INTERPOLATION_POLICY,
    )


def build_confidence_report(
    cameras: list[CameraConfig],
    camera_tracks: list[CameraTrack],
    world_objects: list[WorldObject],
    associations: list[CrossCameraAssociation],
    gemini_analysis: GeminiSceneAnalysis,
    sampled_frame_counts: dict[str, int] | None = None,
) -> ReconstructionConfidenceReport:
    warnings: list[UncertaintyWarning] = []
    camera_metrics: list[CameraQualityMetrics] = []
    sampled_counts = sampled_frame_counts or {}

    for cam in cameras:
        cam_trks = [t for t in camera_tracks if t.camera_id == cam.camera_id]
        mean_conf = (
            round(float(np.mean([t.mean_detection_confidence for t in cam_trks])), 4)
            if cam_trks
            else None
        )
        sampled_n = sampled_counts.get(
            cam.camera_id,
            max(1, int(round(cam.video.duration_s * cam.video.sample_fps))),
        )
        camera_metrics.append(
            CameraQualityMetrics(
                camera_id=cam.camera_id,
                calibration_rmse_m=cam.calibration.reprojection_rmse_m,
                calibration_grade=cam.calibration.calibration_grade,
                sampled_frame_count=sampled_n,
                tracked_object_count=len(cam_trks),
                mean_detection_confidence=mean_conf,
                vfr_detected=cam.video.is_vfr,
            )
        )
        if cam.video.is_vfr:
            warnings.append(
                UncertaintyWarning(
                    code="VFR_NORMALIZED",
                    severity="info",
                    message=(
                        f"Camera '{cam.label}' used variable frame rate; "
                        f"normalized to CFR proxy ({cam.video.proxy_fps:.0f} FPS)."
                    ),
                    affected_ids=[cam.camera_id],
                )
            )
        if cam.calibration.calibration_grade == "poor":
            warnings.append(
                UncertaintyWarning(
                    code="HIGH_CALIBRATION_RMSE",
                    severity="warning",
                    message=(
                        f"Camera '{cam.label}' calibration RMSE is "
                        f"{cam.calibration.reprojection_rmse_m:.2f} m (> 1.50 m)."
                    ),
                    affected_ids=[cam.camera_id],
                )
            )

    if len(cameras) == 1:
        warnings.append(
            UncertaintyWarning(
                code="SINGLE_CAMERA_ONLY",
                severity="info",
                message=(
                    "Single-camera reconstruction only; depth precision degrades near the horizon "
                    "and occlusions cannot be resolved from an alternate angle."
                ),
                affected_ids=[cameras[0].camera_id],
            )
        )

    ambiguous = [a.association_id for a in associations if a.decision_status == "needs_review"]
    if ambiguous:
        warnings.append(
            UncertaintyWarning(
                code="AMBIGUOUS_CROSS_CAM_MATCH",
                severity="warning",
                message=(
                    f"{len(ambiguous)} cross-camera track association(s) fall in the ambiguous "
                    "band and require user review or Gemini visual disambiguation."
                ),
                affected_ids=ambiguous,
            )
        )

    if gemini_analysis.status != "available":
        warnings.append(
            UncertaintyWarning(
                code="GEMINI_UNAVAILABLE",
                severity="info",
                message=(
                    gemini_analysis.unavailable_reason
                    or "Gemini scene intelligence is not configured or unavailable."
                ),
                affected_ids=[],
            )
        )

    all_unc: list[float] = []
    total_samples = 0
    dual_samples = 0
    occluded_gaps = 0
    policy = DEFAULT_INTERPOLATION_POLICY

    for obj in world_objects:
        max_gap = (
            policy.max_interpolation_gap_s.pedestrian
            if obj.class_name == "person"
            else policy.max_interpolation_gap_s.vehicle
        )
        for idx, sample in enumerate(obj.samples):
            all_unc.append(sample.position_uncertainty_m)
            total_samples += 1
            if len(sample.active_camera_ids) >= 2:
                dual_samples += 1
            if idx > 0 and (sample.scene_time_s - obj.samples[idx - 1].scene_time_s) > max_gap:
                occluded_gaps += 1

    if occluded_gaps >= 3:
        warnings.append(
            UncertaintyWarning(
                code="FREQUENT_OCCLUSIONS",
                severity="warning",
                message=f"Detected {occluded_gaps} unobserved occlusion gap(s) exceeding interpolation bounds.",
                affected_ids=[],
            )
        )

    mean_unc = round(float(np.mean(all_unc)), 4) if all_unc else None
    p95_unc = round(float(np.percentile(all_unc, 95)), 4) if all_unc else None
    dual_ratio = round(dual_samples / total_samples, 4) if total_samples > 0 else 0.0

    overall_grade: Literal["high", "moderate", "low", "unavailable"]
    if not world_objects or mean_unc is None:
        overall_grade = "unavailable"
    elif (
        all(c.calibration.calibration_grade == "good" for c in cameras)
        and mean_unc <= 0.75
        and math.isfinite(mean_unc)
    ):
        overall_grade = "high" if len(cameras) >= 2 else "moderate"
    elif any(c.calibration.calibration_grade == "poor" for c in cameras) or mean_unc > 2.0:
        overall_grade = "low"
    else:
        overall_grade = "moderate"

    return ReconstructionConfidenceReport(
        overall_grade=overall_grade,
        camera_count=len(cameras),
        dual_camera_coverage_ratio=dual_ratio,
        mean_position_uncertainty_m=mean_unc,
        p95_position_uncertainty_m=p95_unc,
        occluded_gap_count=occluded_gaps,
        camera_metrics=camera_metrics,
        warnings=warnings,
        disclaimer=DEFAULT_DISCLAIMER,
    )
