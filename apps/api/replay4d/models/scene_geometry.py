from __future__ import annotations

from typing import Literal

from pydantic import Field

from replay4d.models.common import EnvironmentType, StrictModel, Vec2, Vec3


class RoadArm(StrictModel):
    arm_id: str = Field(min_length=1)
    direction_deg: float = Field(ge=0, lt=360)
    length_m: float = Field(gt=0)
    width_m: float = Field(gt=0)
    lanes_inbound: int = Field(ge=0)
    lanes_outbound: int = Field(ge=0)
    has_crosswalk: bool
    has_sidewalk: bool
    provenance: Literal["measured", "estimated", "inferred"]


class StaticProp(StrictModel):
    prop_id: str = Field(min_length=1)
    prop_type: Literal[
        "traffic_light",
        "stop_sign",
        "street_lamp",
        "tree",
        "bollard",
        "median",
        "building_block",
    ]
    position: Vec3
    yaw_rad: float = Field(ge=-3.141593, le=3.141593)
    scale: Vec3
    label: str | None
    provenance: Literal["measured", "estimated", "inferred"]


class StaticSceneGeometry(StrictModel):
    environment_type: EnvironmentType
    ground_plane_y_m: Literal[0] = 0
    intersection_center: Vec2
    road_arms: list[RoadArm]
    props: list[StaticProp]
    lighting_preset: Literal["daylight", "overcast", "dusk", "night"]
    lighting_provenance: Literal["inferred", "estimated"]
    layout_source: Literal["parametric_default", "user_edited", "gemini_refined"]
    provenance: Literal["estimated", "inferred"]
