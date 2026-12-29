from __future__ import annotations

import threading
from collections.abc import Callable
from functools import lru_cache
from pathlib import Path

from replay4d.config import get_settings
from replay4d.cv.detector import STATIC_CUE_CLASSES, DetectorBackend, get_detector
from replay4d.cv.projection import project_tracks_to_world
from replay4d.cv.tracker import ByteTrackTracker
from replay4d.media.proxy import iter_sampled_frames
from replay4d.models import (
    CameraTrack,
    CrossCameraAssociation,
    JobProgressEvent,
    JobStage,
    ProcessingJob,
    ReconstructRequest,
    SceneReconstructionBundle,
    WorldObject,
)
from replay4d.scene.builder import (
    build_confidence_report,
    build_playback_timeline,
    build_static_scene_geometry,
    default_unavailable_gemini_analysis,
)
from replay4d.storage import ProjectStore, get_project_store, new_id, utc_now

ProgressCallback = Callable[[JobStage, float, str], None]


def run_reconstruction_pipeline(
    project_id: str,
    request: ReconstructRequest,
    store: ProjectStore,
    detector: DetectorBackend | None = None,
    progress_cb: ProgressCallback | None = None,
) -> SceneReconstructionBundle:
    """Execute the deterministic real-video reconstruction pipeline end-to-end."""

    def report(stage: JobStage, pct: float, message: str) -> None:
        if progress_cb is not None:
            progress_cb(stage, round(max(0.0, min(100.0, pct)), 1), message)

    manifest = store.get_project(project_id)
    if manifest is None:
        raise FileNotFoundError(f"Project '{project_id}' was not found.")

    cameras = store.list_cameras(project_id)
    calibrated_cameras = [c for c in cameras if c.calibration.status == "calibrated"]
    if not calibrated_cameras:
        raise ValueError("At least one calibrated camera is required before reconstruction.")

    report("media_ingest", 5.0, f"Loading {len(calibrated_cameras)} calibrated camera(s)...")

    det_backend = detector if detector is not None else get_detector(request.detector_backend)

    all_camera_tracks: list[CameraTrack] = []
    all_world_objects: list[WorldObject] = []
    per_cam_world_objects: dict[str, list[WorldObject]] = {}
    sampled_frame_counts: dict[str, int] = {}
    has_traffic_light_cue = False
    has_stop_sign_cue = False
    next_obj_id = 1

    cam_count = len(calibrated_cameras)
    for cam_idx, cam in enumerate(calibrated_cameras):
        base_pct = 10.0 + (55.0 * cam_idx / cam_count)
        span_pct = 55.0 / cam_count

        asset_info = store.media_asset_path(project_id, cam.camera_id, "cfr_proxy")
        if asset_info is None:
            raise FileNotFoundError(
                f"CFR proxy video missing for camera '{cam.camera_id}' in project '{project_id}'."
            )
        proxy_path: Path = asset_info[0]

        tracker = ByteTrackTracker(sample_fps=request.sample_fps)
        est_total_samples = max(1, int(round(cam.video.duration_s * request.sample_fps)))
        sampled_count = 0

        report(
            "detect_and_track",
            base_pct,
            f"Detecting and tracking objects in {cam.label} ({request.detector_backend})...",
        )

        for sampled in iter_sampled_frames(
            proxy_path=proxy_path,
            sample_fps=request.sample_fps,
            sync_offset_s=cam.sync.sync_offset_s,
        ):
            raw_dets = det_backend.detect(
                frame_bgr=sampled.frame_bgr,
                src_width_px=cam.video.width_px,
                src_height_px=cam.video.height_px,
                conf_threshold=0.15,
            )
            for det in raw_dets:
                if det.class_name in STATIC_CUE_CLASSES and det.confidence >= 0.35:
                    if det.class_name == "traffic_light":
                        has_traffic_light_cue = True
                    elif det.class_name == "stop_sign":
                        has_stop_sign_cue = True

            tracker.update(
                sample_index=sampled.sample_index,
                camera_time_s=sampled.camera_time_s,
                scene_time_s=sampled.scene_time_s,
                detections=raw_dets,
                frame_bgr=sampled.frame_bgr,
                src_width_px=cam.video.width_px,
                src_height_px=cam.video.height_px,
            )
            sampled_count += 1
            if sampled_count % 5 == 0:
                frac = min(1.0, sampled_count / est_total_samples)
                report(
                    "detect_and_track",
                    base_pct + span_pct * frac,
                    f"{cam.label}: processed {sampled_count} sampled frames...",
                )

        sampled_frame_counts[cam.camera_id] = sampled_count
        finished_tracks = tracker.flush()

        # Persist actual sample_fps used on the camera config
        updated_video = cam.video.model_copy(update={"sample_fps": round(request.sample_fps, 2)})
        cam = cam.model_copy(update={"video": updated_video})
        calibrated_cameras[cam_idx] = cam
        store.save_camera(project_id, cam)

        report(
            "project_and_smooth",
            65.0 + (15.0 * (cam_idx + 1) / cam_count),
            f"Projecting {len(finished_tracks)} track(s) from {cam.label} onto ground plane...",
        )
        cam_tracks, cam_world_objs = project_tracks_to_world(
            camera_id=cam.camera_id,
            calibration=cam.calibration,
            finished_tracks=finished_tracks,
            scene_bounds=manifest.scene_bounds,
            object_id_start=next_obj_id,
        )
        next_obj_id += len(cam_world_objs)
        all_camera_tracks.extend(cam_tracks)
        per_cam_world_objects[cam.camera_id] = cam_world_objs
        all_world_objects.extend(cam_world_objs)

    associations: list[CrossCameraAssociation] = []
    if len(calibrated_cameras) >= 2:
        report("multi_camera_fusion", 83.0, "Running cross-camera track association & fusion...")
        try:
            from replay4d.cv.fusion import fuse_multi_camera_tracks

            fused_objects, associations = fuse_multi_camera_tracks(
                cameras=calibrated_cameras,
                per_camera_objects=per_cam_world_objects,
            )
            all_world_objects = fused_objects
        except ImportError:
            # Fusion module is implemented in Milestone C; keep single-camera tracks intact.
            associations = []

    report("scene_geometry", 88.0, "Building parametric static scene geometry and timeline...")
    static_scene = build_static_scene_geometry(
        manifest=manifest,
        has_traffic_light_cue=has_traffic_light_cue,
        has_stop_sign_cue=has_stop_sign_cue,
    )

    gemini_analysis = default_unavailable_gemini_analysis(
        reason=(
            "Gemini runtime analysis has not been run for this reconstruction yet."
            if get_settings().gemini_configured
            else "GEMINI_API_KEY is not configured; deterministic reconstruction completed offline."
        )
    )

    timeline = build_playback_timeline(
        cameras=calibrated_cameras,
        world_objects=all_world_objects,
        events=[],
    )
    confidence = build_confidence_report(
        cameras=calibrated_cameras,
        camera_tracks=all_camera_tracks,
        world_objects=all_world_objects,
        associations=associations,
        gemini_analysis=gemini_analysis,
        sampled_frame_counts=sampled_frame_counts,
    )

    now = utc_now()
    rev_hash = store.compute_revision_hash(
        project_id,
        cameras=calibrated_cameras,
        extra=f"fps={request.sample_fps}|det={request.detector_backend}|objs={len(all_world_objects)}",
    )
    updated_manifest = manifest.model_copy(
        update={
            "status": "reconstructed",
            "revision_hash": rev_hash,
            "updated_at_iso": now,
        }
    )

    bundle = SceneReconstructionBundle(
        project=updated_manifest,
        cameras=calibrated_cameras,
        static_scene=static_scene,
        world_objects=all_world_objects,
        camera_tracks=all_camera_tracks,
        associations=associations,
        timeline=timeline,
        confidence=confidence,
        gemini_analysis=gemini_analysis,
    )

    if request.run_gemini_analysis:
        report("gemini_analysis", 93.0, "Running Gemini runtime scene analysis...")
        try:
            from replay4d.gemini.analyzer import analyze_scene
            from replay4d.models import GeminiAnalyzeRequest

            gemini_analysis, static_scene = analyze_scene(
                bundle=bundle,
                store=store,
                request=GeminiAnalyzeRequest(force_refresh=False),
            )
            timeline = build_playback_timeline(
                cameras=calibrated_cameras,
                world_objects=all_world_objects,
                events=gemini_analysis.events,
            )
            confidence = build_confidence_report(
                cameras=calibrated_cameras,
                camera_tracks=all_camera_tracks,
                world_objects=all_world_objects,
                associations=associations,
                gemini_analysis=gemini_analysis,
                sampled_frame_counts=sampled_frame_counts,
            )
            bundle = bundle.model_copy(
                update={
                    "static_scene": static_scene,
                    "timeline": timeline,
                    "confidence": confidence,
                    "gemini_analysis": gemini_analysis,
                }
            )
        except Exception:
            # Preserve deterministic reconstruction even if Gemini fails or is unavailable.
            pass

    store.save_project(updated_manifest)
    store.save_bundle(bundle)
    report(
        "completed",
        100.0,
        f"Reconstruction completed: {len(all_world_objects)} tracked object(s) across "
        f"{sum(sampled_frame_counts.values())} sampled frame(s).",
    )
    return bundle


class JobManager:
    """In-process background job runner with persisted state and event history for SSE."""

    def __init__(self, store: ProjectStore) -> None:
        self.store = store
        self._lock = threading.Lock()
        self._events: dict[str, list[JobProgressEvent]] = {}
        self._conds: dict[str, threading.Condition] = {}

    def _get_cond(self, job_id: str) -> threading.Condition:
        with self._lock:
            cond = self._conds.get(job_id)
            if cond is None:
                cond = threading.Condition()
                self._conds[job_id] = cond
            return cond

    def _record_event(self, job: ProcessingJob) -> None:
        evt = JobProgressEvent(
            job_id=job.job_id,
            stage=job.stage,
            progress_pct=job.progress_pct,
            message=job.message,
            timestamp_iso=job.updated_at_iso,
        )
        cond = self._get_cond(job.job_id)
        with cond:
            self._events.setdefault(job.job_id, []).append(evt)
            cond.notify_all()

    def get_events_snapshot(self, job_id: str) -> list[JobProgressEvent]:
        with self._lock:
            return list(self._events.get(job_id, []))

    def wait_for_events(self, job_id: str, start_index: int, timeout_s: float = 15.0) -> list[JobProgressEvent]:
        cond = self._get_cond(job_id)
        with cond:
            events = self._events.get(job_id, [])
            if len(events) <= start_index:
                cond.wait(timeout=timeout_s)
                events = self._events.get(job_id, [])
            return list(events[start_index:])

    def start_reconstruction(
        self,
        project_id: str,
        request: ReconstructRequest,
        detector: DetectorBackend | None = None,
    ) -> ProcessingJob:
        manifest = self.store.get_project(project_id)
        if manifest is None:
            raise FileNotFoundError(f"Project '{project_id}' was not found.")

        now = utc_now()
        job = ProcessingJob(
            job_id=new_id("job"),
            project_id=project_id,
            job_type="reconstruct",
            status="queued",
            stage="queued",
            progress_pct=0.0,
            message="Reconstruction job queued.",
            error_detail=None,
            created_at_iso=now,
            updated_at_iso=now,
        )
        self.store.save_job(job)
        self.store.save_project(
            manifest.model_copy(
                update={
                    "status": "processing",
                    "active_job_id": job.job_id,
                    "updated_at_iso": now,
                }
            )
        )
        self._record_event(job)

        def _worker() -> None:
            current_job = job

            def _progress(stage: JobStage, pct: float, msg: str) -> None:
                nonlocal current_job
                ts = utc_now()
                status_val = "completed" if stage == "completed" else ("failed" if stage == "failed" else "running")
                current_job = current_job.model_copy(
                    update={
                        "status": status_val,
                        "stage": stage,
                        "progress_pct": pct,
                        "message": msg,
                        "updated_at_iso": ts,
                    }
                )
                self.store.save_job(current_job)
                self._record_event(current_job)

            try:
                run_reconstruction_pipeline(
                    project_id=project_id,
                    request=request,
                    store=self.store,
                    detector=detector,
                    progress_cb=_progress,
                )
                latest_manifest = self.store.get_project(project_id)
                if latest_manifest is not None:
                    self.store.save_project(
                        latest_manifest.model_copy(
                            update={"active_job_id": None, "updated_at_iso": utc_now()}
                        )
                    )
            except Exception as exc:
                ts = utc_now()
                current_job = current_job.model_copy(
                    update={
                        "status": "failed",
                        "stage": "failed",
                        "message": f"Reconstruction failed: {exc}",
                        "error_detail": str(exc),
                        "updated_at_iso": ts,
                    }
                )
                self.store.save_job(current_job)
                self._record_event(current_job)
                latest_manifest = self.store.get_project(project_id)
                if latest_manifest is not None:
                    self.store.save_project(
                        latest_manifest.model_copy(
                            update={
                                "status": "failed",
                                "active_job_id": None,
                                "updated_at_iso": ts,
                            }
                        )
                    )

        thread = threading.Thread(target=_worker, name=f"replay4d-{job.job_id}", daemon=True)
        thread.start()
        return job


@lru_cache(maxsize=1)
def get_job_manager() -> JobManager:
    return JobManager(get_project_store())
