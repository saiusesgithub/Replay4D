from __future__ import annotations

from datetime import datetime
from typing import Literal

from pydantic import Field, model_validator

from replay4d.models.common import EnvironmentType, SchemaVersion, StrictModel

ProjectStatus = Literal[
    "created",
    "ingested",
    "calibrated",
    "processing",
    "reconstructed",
    "failed",
]


class SceneBounds(StrictModel):
    min_x_m: float = -30.0
    max_x_m: float = 30.0
    min_z_m: float = -30.0
    max_z_m: float = 30.0

    @model_validator(mode="after")
    def _validate_bounds(self) -> SceneBounds:
        if self.max_x_m <= self.min_x_m or self.max_z_m <= self.min_z_m:
            raise ValueError("SceneBounds requires max_x_m > min_x_m and max_z_m > min_z_m")
        return self


class CreateProjectRequest(StrictModel):
    name: str = Field(min_length=1, max_length=120)
    description: str | None = Field(default=None, max_length=500)
    environment_type: EnvironmentType = "urban_intersection"
    scene_bounds: SceneBounds | None = None


class ProjectManifest(StrictModel):
    schema_version: SchemaVersion = "1.0.0"
    project_id: str = Field(min_length=1)
    name: str = Field(min_length=1)
    description: str | None
    environment_type: EnvironmentType
    coordinate_system: Literal["world_enu_y_up"] = "world_enu_y_up"
    units: Literal["meters"] = "meters"
    scene_bounds: SceneBounds
    is_synthetic: bool
    synthetic_notice: str | None
    status: ProjectStatus
    camera_ids: list[str]
    active_job_id: str | None
    revision_hash: str = Field(min_length=1)
    created_at_iso: datetime
    updated_at_iso: datetime

    @model_validator(mode="after")
    def _validate_synthetic_notice(self) -> ProjectManifest:
        if self.is_synthetic and (not self.synthetic_notice or not self.synthetic_notice.strip()):
            raise ValueError("Synthetic projects must include a non-empty synthetic_notice")
        return self
