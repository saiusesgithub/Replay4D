from __future__ import annotations

import hashlib
import json
import os
import re
import tempfile
import time
import uuid
from datetime import datetime, timezone
from functools import lru_cache
from pathlib import Path
from typing import Literal

from pydantic import BaseModel

from replay4d.config import get_settings
from replay4d.models import (
    CameraConfig,
    CreateProjectRequest,
    GeminiSceneAnalysis,
    ProcessingJob,
    ProjectManifest,
    SceneBounds,
    SceneReconstructionBundle,
)

_SAFE_ID_RE = re.compile(r"^[A-Za-z0-9_-]{1,80}$")
_SAFE_CACHE_KEY_RE = re.compile(r"^[A-Za-z0-9_-]{1,128}$")

MediaAssetKind = Literal["source", "cfr_proxy", "reference_frame"]


def validate_safe_id(value: str, label: str = "identifier") -> str:
    if not _SAFE_ID_RE.match(value):
        raise ValueError(f"Invalid {label}: {value!r}")
    return value


def sanitize_filename(filename: str | None, default: str = "upload.mp4") -> str:
    raw = (filename or "").replace("\\", "/")
    name = Path(raw).name.strip()
    if not name or name in {".", ".."}:
        return default
    cleaned = re.sub(r"[^A-Za-z0-9._-]", "_", name)
    return cleaned[:160] or default


def atomic_write_text(path: Path, text: str) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp_name = tempfile.mkstemp(dir=path.parent, prefix=f".{path.name}.", suffix=".tmp")
    try:
        with os.fdopen(fd, "w", encoding="utf-8", newline="\n") as handle:
            handle.write(text)
            handle.flush()
            os.fsync(handle.fileno())
        # Retry transient PermissionError on Windows/OneDrive when SSE readers
        # briefly hold open the target JSON file during concurrent job updates.
        for attempt in range(8):
            try:
                os.replace(tmp_name, path)
                break
            except PermissionError:
                if attempt == 7:
                    raise
                time.sleep(0.02 * (attempt + 1))
    except Exception:
        try:
            os.unlink(tmp_name)
        except OSError:
            pass
        raise


def atomic_write_model(path: Path, model: BaseModel) -> None:
    payload = model.model_dump(mode="json")
    atomic_write_text(path, json.dumps(payload, indent=2))


def new_id(prefix: str) -> str:
    return f"{prefix}_{uuid.uuid4().hex[:12]}"


def utc_now() -> datetime:
    return datetime.now(timezone.utc)


class ProjectStore:
    """Local filesystem store for projects, camera assets, jobs, bundles, and Gemini caches."""

    def __init__(self, data_dir: Path) -> None:
        self.data_dir = Path(data_dir).resolve()
        self.projects_dir = self.data_dir / "projects"

    def _project_dir(self, project_id: str) -> Path:
        safe_id = validate_safe_id(project_id, "project_id")
        target = (self.projects_dir / safe_id).resolve()
        if target.parent != self.projects_dir.resolve():
            raise ValueError(f"Path traversal detected for project_id: {project_id!r}")
        return target

    def project_dir(self, project_id: str) -> Path:
        return self._project_dir(project_id)

    def camera_dir(self, project_id: str, camera_id: str) -> Path:
        safe_cam = validate_safe_id(camera_id, "camera_id")
        cameras_root = (self._project_dir(project_id) / "cameras").resolve()
        target = (cameras_root / safe_cam).resolve()
        if target.parent != cameras_root:
            raise ValueError(f"Path traversal detected for camera_id: {camera_id!r}")
        return target

    def keyframes_dir(self, project_id: str, camera_id: str) -> Path:
        return self.camera_dir(project_id, camera_id) / "keyframes"

    def _manifest_path(self, project_id: str) -> Path:
        return self._project_dir(project_id) / "manifest.json"

    def _camera_config_path(self, project_id: str, camera_id: str) -> Path:
        return self.camera_dir(project_id, camera_id) / "config.json"

    def _job_path(self, project_id: str, job_id: str) -> Path:
        safe_job = validate_safe_id(job_id, "job_id")
        return self._project_dir(project_id) / "jobs" / f"{safe_job}.json"

    def _bundle_path(self, project_id: str) -> Path:
        return self._project_dir(project_id) / "scene_bundle.json"

    def _gemini_cache_path(self, project_id: str, cache_key: str) -> Path:
        if not _SAFE_CACHE_KEY_RE.match(cache_key):
            raise ValueError(f"Invalid cache_key: {cache_key!r}")
        return self._project_dir(project_id) / "gemini_cache" / f"{cache_key}.json"

    def compute_revision_hash(
        self,
        project_id: str,
        cameras: list[CameraConfig] | None = None,
        extra: str = "",
    ) -> str:
        hasher = hashlib.sha256()
        hasher.update(project_id.encode("utf-8"))
        cams = cameras if cameras is not None else self.list_cameras(project_id)
        for cam in sorted(cams, key=lambda c: c.camera_id):
            hasher.update(cam.camera_id.encode("utf-8"))
            hasher.update(cam.video.original_filename.encode("utf-8"))
            hasher.update(f"{cam.video.assets.source.size_bytes}".encode("utf-8"))
            hasher.update(cam.calibration.model_dump_json().encode("utf-8"))
            hasher.update(cam.sync.model_dump_json().encode("utf-8"))
        if extra:
            hasher.update(extra.encode("utf-8"))
        return hasher.hexdigest()[:16]

    def create_project(self, request: CreateProjectRequest) -> ProjectManifest:
        now = utc_now()
        project_id = new_id("proj")
        bounds = request.scene_bounds or SceneBounds()
        rev = self.compute_revision_hash(project_id, cameras=[], extra=now.isoformat())
        manifest = ProjectManifest(
            project_id=project_id,
            name=request.name.strip(),
            description=request.description.strip() if request.description else None,
            environment_type=request.environment_type,
            scene_bounds=bounds,
            is_synthetic=False,
            synthetic_notice=None,
            status="created",
            camera_ids=[],
            active_job_id=None,
            revision_hash=rev,
            created_at_iso=now,
            updated_at_iso=now,
        )
        self.save_project(manifest)
        return manifest

    def save_project(self, manifest: ProjectManifest) -> ProjectManifest:
        atomic_write_model(self._manifest_path(manifest.project_id), manifest)
        return manifest

    def get_project(self, project_id: str) -> ProjectManifest | None:
        try:
            path = self._manifest_path(project_id)
        except ValueError:
            return None
        if not path.is_file():
            return None
        return ProjectManifest.model_validate_json(path.read_text(encoding="utf-8"))

    def list_projects(self) -> list[ProjectManifest]:
        if not self.projects_dir.is_dir():
            return []
        manifests: list[ProjectManifest] = []
        for entry in sorted(self.projects_dir.iterdir()):
            if not entry.is_dir():
                continue
            manifest_file = entry / "manifest.json"
            if not manifest_file.is_file():
                continue
            try:
                manifests.append(
                    ProjectManifest.model_validate_json(manifest_file.read_text(encoding="utf-8"))
                )
            except Exception:
                continue
        manifests.sort(key=lambda m: m.created_at_iso, reverse=True)
        return manifests

    def save_camera(self, project_id: str, camera: CameraConfig) -> CameraConfig:
        atomic_write_model(self._camera_config_path(project_id, camera.camera_id), camera)
        return camera

    def get_camera(self, project_id: str, camera_id: str) -> CameraConfig | None:
        try:
            path = self._camera_config_path(project_id, camera_id)
        except ValueError:
            return None
        if not path.is_file():
            return None
        return CameraConfig.model_validate_json(path.read_text(encoding="utf-8"))

    def list_cameras(self, project_id: str) -> list[CameraConfig]:
        cameras_root = self._project_dir(project_id) / "cameras"
        if not cameras_root.is_dir():
            return []
        cameras: list[CameraConfig] = []
        for entry in sorted(cameras_root.iterdir()):
            cfg = entry / "config.json"
            if cfg.is_file():
                cameras.append(CameraConfig.model_validate_json(cfg.read_text(encoding="utf-8")))
        return cameras

    def media_asset_path(
        self,
        project_id: str,
        camera_id: str,
        asset_type: MediaAssetKind,
    ) -> tuple[Path, str] | None:
        camera = self.get_camera(project_id, camera_id)
        if camera is None:
            return None
        ref = getattr(camera.video.assets, asset_type)
        candidate = (self._project_dir(project_id) / ref.relative_path).resolve()
        project_root = self._project_dir(project_id).resolve()
        try:
            candidate.relative_to(project_root)
        except ValueError:
            return None
        if not candidate.is_file():
            return None
        return candidate, ref.mime_type

    def save_job(self, job: ProcessingJob) -> ProcessingJob:
        atomic_write_model(self._job_path(job.project_id, job.job_id), job)
        return job

    def get_job(self, project_id: str, job_id: str) -> ProcessingJob | None:
        try:
            path = self._job_path(project_id, job_id)
        except ValueError:
            return None
        if not path.is_file():
            return None
        return ProcessingJob.model_validate_json(path.read_text(encoding="utf-8"))

    def save_bundle(self, bundle: SceneReconstructionBundle) -> SceneReconstructionBundle:
        atomic_write_model(self._bundle_path(bundle.project.project_id), bundle)
        return bundle

    def get_bundle(self, project_id: str) -> SceneReconstructionBundle | None:
        try:
            path = self._bundle_path(project_id)
        except ValueError:
            return None
        if not path.is_file():
            return None
        return SceneReconstructionBundle.model_validate_json(path.read_text(encoding="utf-8"))

    def get_cached_gemini_analysis(
        self,
        project_id: str,
        cache_key: str,
    ) -> GeminiSceneAnalysis | None:
        try:
            path = self._gemini_cache_path(project_id, cache_key)
        except ValueError:
            return None
        if not path.is_file():
            return None
        return GeminiSceneAnalysis.model_validate_json(path.read_text(encoding="utf-8"))

    def save_cached_gemini_analysis(
        self,
        project_id: str,
        cache_key: str,
        analysis: GeminiSceneAnalysis,
    ) -> None:
        atomic_write_model(self._gemini_cache_path(project_id, cache_key), analysis)


@lru_cache(maxsize=1)
def get_project_store() -> ProjectStore:
    return ProjectStore(get_settings().data_dir)
