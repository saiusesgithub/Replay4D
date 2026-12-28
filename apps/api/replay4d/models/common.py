from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator

SchemaVersion = Literal["1.0.0"]
ProvenanceStatus = Literal["measured", "estimated", "inferred", "unavailable"]
ConfidenceLevel = Literal["high", "medium", "low"]

SemanticObjectClass = Literal[
    "car",
    "truck",
    "bus",
    "motorcycle",
    "bicycle",
    "person",
    "traffic_light",
    "stop_sign",
    "unknown_dynamic",
]

EnvironmentType = Literal[
    "urban_intersection",
    "parking_lot",
    "warehouse_aisle",
    "public_plaza",
    "custom_ground_plane",
]

Matrix3x3 = tuple[
    tuple[float, float, float],
    tuple[float, float, float],
    tuple[float, float, float],
]


class StrictModel(BaseModel):
    model_config = ConfigDict(extra="forbid")


class Vec2(StrictModel):
    x: float
    z: float


class Vec3(StrictModel):
    x: float
    y: float
    z: float


class PixelPoint(StrictModel):
    u_px: float = Field(ge=0)
    v_px: float = Field(ge=0)
    u_norm: float = Field(ge=0, le=1)
    v_norm: float = Field(ge=0, le=1)


class BoundingBox2D(StrictModel):
    x1_px: float = Field(ge=0)
    y1_px: float = Field(ge=0)
    x2_px: float = Field(ge=0)
    y2_px: float = Field(ge=0)

    @model_validator(mode="after")
    def _validate_box_order(self) -> BoundingBox2D:
        if self.x2_px < self.x1_px or self.y2_px < self.y1_px:
            raise ValueError("BoundingBox2D requires x2_px >= x1_px and y2_px >= y1_px")
        return self
