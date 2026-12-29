from __future__ import annotations

from replay4d.models.camera import CameraConfig
from replay4d.models.common import SchemaVersion, StrictModel
from replay4d.models.fusion_confidence import (
    CrossCameraAssociation,
    ReconstructionConfidenceReport,
)
from replay4d.models.gemini import GeminiSceneAnalysis
from replay4d.models.project import ProjectManifest
from replay4d.models.scene_geometry import StaticSceneGeometry
from replay4d.models.timeline import PlaybackTimeline
from replay4d.models.tracking import CameraTrack, WorldObject


class SceneReconstructionBundle(StrictModel):
    schema_version: SchemaVersion = "1.0.0"
    project: ProjectManifest
    cameras: list[CameraConfig]
    static_scene: StaticSceneGeometry
    world_objects: list[WorldObject]
    camera_tracks: list[CameraTrack]
    associations: list[CrossCameraAssociation]
    timeline: PlaybackTimeline
    confidence: ReconstructionConfidenceReport
    gemini_analysis: GeminiSceneAnalysis
