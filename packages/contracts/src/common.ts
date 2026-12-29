import { z } from "zod";

export const SchemaVersionSchema = z.literal("1.0.0");

export const ProvenanceStatusSchema = z.enum([
  "measured",
  "estimated",
  "inferred",
  "unavailable",
]);
export type ProvenanceStatus = z.infer<typeof ProvenanceStatusSchema>;

export const Vec2Schema = z.object({
  x: z.number(),
  z: z.number(),
}).strict();
export type Vec2 = z.infer<typeof Vec2Schema>;

export const Vec3Schema = z.object({
  x: z.number(),
  y: z.number(),
  z: z.number(),
}).strict();
export type Vec3 = z.infer<typeof Vec3Schema>;

export const PixelPointSchema = z.object({
  u_px: z.number().min(0),
  v_px: z.number().min(0),
  u_norm: z.number().min(0).max(1),
  v_norm: z.number().min(0).max(1),
}).strict();
export type PixelPoint = z.infer<typeof PixelPointSchema>;

export const BoundingBox2DSchema = z.object({
  x1_px: z.number().min(0),
  y1_px: z.number().min(0),
  x2_px: z.number().min(0),
  y2_px: z.number().min(0),
}).strict().refine(
  (box) => box.x2_px >= box.x1_px && box.y2_px >= box.y1_px,
  { message: "BoundingBox2D requires x2_px >= x1_px and y2_px >= y1_px" }
);
export type BoundingBox2D = z.infer<typeof BoundingBox2DSchema>;

export const SemanticObjectClassSchema = z.enum([
  "car",
  "truck",
  "bus",
  "motorcycle",
  "bicycle",
  "person",
  "traffic_light",
  "stop_sign",
  "unknown_dynamic",
]);
export type SemanticObjectClass = z.infer<typeof SemanticObjectClassSchema>;

export const EnvironmentTypeSchema = z.enum([
  "urban_intersection",
  "parking_lot",
  "warehouse_aisle",
  "public_plaza",
  "custom_ground_plane",
]);
export type EnvironmentType = z.infer<typeof EnvironmentTypeSchema>;

export const ConfidenceLevelSchema = z.enum(["high", "medium", "low"]);
export type ConfidenceLevel = z.infer<typeof ConfidenceLevelSchema>;

export const Matrix3x3Schema = z.tuple([
  z.tuple([z.number(), z.number(), z.number()]),
  z.tuple([z.number(), z.number(), z.number()]),
  z.tuple([z.number(), z.number(), z.number()]),
]);
export type Matrix3x3 = z.infer<typeof Matrix3x3Schema>;
