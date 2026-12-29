import { z } from "zod";
import { EnvironmentTypeSchema, Vec2Schema, Vec3Schema } from "./common";

export const RoadArmSchema = z.object({
  arm_id: z.string().min(1),
  direction_deg: z.number().min(0).lt(360),
  length_m: z.number().positive(),
  width_m: z.number().positive(),
  lanes_inbound: z.number().int().min(0),
  lanes_outbound: z.number().int().min(0),
  has_crosswalk: z.boolean(),
  has_sidewalk: z.boolean(),
  provenance: z.enum(["measured", "estimated", "inferred"]),
}).strict();
export type RoadArm = z.infer<typeof RoadArmSchema>;

export const StaticPropSchema = z.object({
  prop_id: z.string().min(1),
  prop_type: z.enum([
    "traffic_light",
    "stop_sign",
    "street_lamp",
    "tree",
    "bollard",
    "median",
    "building_block",
  ]),
  position: Vec3Schema,
  yaw_rad: z.number().min(-3.141593).max(3.141593),
  scale: Vec3Schema,
  label: z.string().nullable(),
  provenance: z.enum(["measured", "estimated", "inferred"]),
}).strict();
export type StaticProp = z.infer<typeof StaticPropSchema>;

export const StaticSceneGeometrySchema = z.object({
  environment_type: EnvironmentTypeSchema,
  ground_plane_y_m: z.literal(0),
  intersection_center: Vec2Schema,
  road_arms: z.array(RoadArmSchema),
  props: z.array(StaticPropSchema),
  lighting_preset: z.enum(["daylight", "overcast", "dusk", "night"]),
  lighting_provenance: z.enum(["inferred", "estimated"]),
  layout_source: z.enum(["parametric_default", "user_edited", "gemini_refined"]),
  provenance: z.enum(["estimated", "inferred"]),
}).strict();
export type StaticSceneGeometry = z.infer<typeof StaticSceneGeometrySchema>;
