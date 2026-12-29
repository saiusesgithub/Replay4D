import { z } from "zod";
import {
  BoundingBox2DSchema,
  PixelPointSchema,
  SemanticObjectClassSchema,
  Vec2Schema,
  Vec3Schema,
} from "./common";

export const Detection2DSchema = z.object({
  detection_id: z.string().min(1),
  class_name: SemanticObjectClassSchema,
  raw_label: z.string().min(1),
  confidence: z.number().min(0).max(1),
  bbox: BoundingBox2DSchema,
  ground_contact_px: PixelPointSchema,
  detector_backend: z.string().min(1),
  provenance: z.literal("measured"),
}).strict();
export type Detection2D = z.infer<typeof Detection2DSchema>;

export const FrameDetectionsSchema = z.object({
  camera_id: z.string().min(1),
  sample_index: z.number().int().min(0),
  camera_time_s: z.number().min(0),
  scene_time_s: z.number(),
  detections: z.array(Detection2DSchema),
}).strict();
export type FrameDetections = z.infer<typeof FrameDetectionsSchema>;

export const TrackObservation2DSchema = z.object({
  sample_index: z.number().int().min(0),
  camera_time_s: z.number().min(0),
  scene_time_s: z.number(),
  bbox: BoundingBox2DSchema,
  detection_confidence: z.number().min(0).max(1),
  projected_ground_raw: Vec2Schema.nullable(),
  position_uncertainty_m: z.number().min(0.15).nullable(),
  outlier_rejected: z.boolean(),
}).strict();
export type TrackObservation2D = z.infer<typeof TrackObservation2DSchema>;

export const CameraTrackSchema = z.object({
  track_id: z.string().min(1),
  camera_id: z.string().min(1),
  tracker_algorithm: z.literal("bytetrack_v1"),
  class_name: SemanticObjectClassSchema,
  class_provenance: z.literal("inferred"),
  first_seen_scene_s: z.number().min(0),
  last_seen_scene_s: z.number().min(0),
  observation_count: z.number().int().min(1),
  mean_detection_confidence: z.number().min(0).max(1),
  observations: z.array(TrackObservation2DSchema),
  provenance: z.literal("estimated"),
}).strict().refine(
  (t) => t.last_seen_scene_s >= t.first_seen_scene_s,
  { message: "CameraTrack requires last_seen_scene_s >= first_seen_scene_s" }
);
export type CameraTrack = z.infer<typeof CameraTrackSchema>;

export const ObjectDimensions3DSchema = z.object({
  length_m: z.number().positive(),
  width_m: z.number().positive(),
  height_m: z.number().positive(),
  provenance: z.literal("inferred"),
}).strict();
export type ObjectDimensions3D = z.infer<typeof ObjectDimensions3DSchema>;

export const TrajectorySampleSchema = z.object({
  scene_time_s: z.number().min(0),
  position: Vec3Schema,
  velocity_mps: Vec3Schema,
  speed_mps: z.number().min(0),
  yaw_rad: z.number().min(-3.141593).max(3.141593),
  yaw_provenance: z.enum(["estimated", "inferred"]),
  position_uncertainty_m: z.number().min(0.15),
  active_camera_ids: z.array(z.string().min(1)),
  interpolation_mode: z.enum(["observed", "smoothed", "bridged_occlusion"]),
  provenance: z.literal("estimated"),
}).strict();
export type TrajectorySample = z.infer<typeof TrajectorySampleSchema>;

export const InterpolationPolicySchema = z.object({
  position_method: z.literal("cubic_hermite_observed_linear_bridge"),
  heading_method: z.literal("shortest_angle_slerp"),
  min_speed_for_heading_mps: z.object({
    vehicle: z.number().positive(),
    pedestrian: z.number().positive(),
  }).strict(),
  max_interpolation_gap_s: z.object({
    vehicle: z.number().positive(),
    pedestrian: z.number().positive(),
  }).strict(),
  extrapolate_beyond_bounds: z.literal(false),
}).strict();
export type InterpolationPolicy = z.infer<typeof InterpolationPolicySchema>;

export const WorldObjectSchema = z.object({
  object_id: z.string().min(1),
  display_label: z.string().min(1),
  class_name: SemanticObjectClassSchema,
  subtype: z.string().nullable(),
  dominant_color_hex: z.string().regex(/^#[0-9A-Fa-f]{6}$/).nullable(),
  appearance_provenance: z.enum(["inferred", "unavailable"]),
  dimensions_m: ObjectDimensions3DSchema,
  source_track_ids: z.array(z.string().min(1)).min(1),
  association_id: z.string().nullable(),
  first_seen_s: z.number().min(0),
  last_seen_s: z.number().min(0),
  max_speed_mps: z.number().min(0).nullable(),
  mean_uncertainty_m: z.number().min(0.15),
  samples: z.array(TrajectorySampleSchema).min(1),
  provenance: z.literal("estimated"),
}).strict().refine(
  (obj) => obj.last_seen_s >= obj.first_seen_s,
  { message: "WorldObject requires last_seen_s >= first_seen_s" }
);
export type WorldObject = z.infer<typeof WorldObjectSchema>;
