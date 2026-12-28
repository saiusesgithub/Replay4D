import { z } from "zod";
import {
  Matrix3x3Schema,
  PixelPointSchema,
  ProvenanceStatusSchema,
  Vec2Schema,
  Vec3Schema,
} from "./common";

export const MediaAssetRefSchema = z.object({
  asset_type: z.enum(["source", "cfr_proxy", "reference_frame", "keyframe"]),
  relative_path: z.string().min(1),
  url: z.string().min(1),
  mime_type: z.string().min(1),
  size_bytes: z.number().int().min(0),
}).strict();
export type MediaAssetRef = z.infer<typeof MediaAssetRefSchema>;

export const FrameTimestampEntrySchema = z.object({
  sample_index: z.number().int().min(0),
  source_frame_index: z.number().int().min(0),
  camera_time_s: z.number().min(0),
  scene_time_s: z.number(),
}).strict();
export type FrameTimestampEntry = z.infer<typeof FrameTimestampEntrySchema>;

export const VideoMetadataSchema = z.object({
  camera_id: z.string().min(1),
  original_filename: z.string().min(1),
  width_px: z.number().int().min(1),
  height_px: z.number().int().min(1),
  codec_name: z.string().min(1),
  nominal_fps: z.number().positive(),
  average_fps: z.number().positive(),
  is_vfr: z.boolean(),
  duration_s: z.number().positive(),
  frame_count: z.number().int().min(1),
  creation_time_iso: z.string().datetime({ offset: true }).nullable(),
  creation_time_provenance: z.enum(["measured", "unavailable"]),
  proxy_fps: z.number().positive(),
  sample_fps: z.number().positive(),
  assets: z.object({
    source: MediaAssetRefSchema,
    cfr_proxy: MediaAssetRefSchema,
    reference_frame: MediaAssetRefSchema,
  }).strict(),
  provenance: z.literal("measured"),
}).strict();
export type VideoMetadata = z.infer<typeof VideoMetadataSchema>;

export const CalibrationCorrespondenceSchema = z.object({
  point_id: z.string().min(1),
  label: z.string().min(1),
  image_point: PixelPointSchema,
  world_point: Vec2Schema,
  world_point_provenance: z.enum(["measured", "estimated"]),
  residual_m: z.number().min(0).nullable(),
  residual_px: z.number().min(0).nullable(),
  is_inlier: z.boolean(),
}).strict();
export type CalibrationCorrespondence = z.infer<typeof CalibrationCorrespondenceSchema>;

export const CalibrationCorrespondenceInputSchema = z.object({
  point_id: z.string().min(1),
  label: z.string().min(1),
  image_point: PixelPointSchema,
  world_point: Vec2Schema,
  world_point_provenance: z.enum(["measured", "estimated"]),
}).strict();
export type CalibrationCorrespondenceInput = z.infer<typeof CalibrationCorrespondenceInputSchema>;

export const EstimatedCameraPoseSchema = z.object({
  position_m: Vec3Schema,
  rotation_euler_rad: Vec3Schema,
  fov_vertical_deg: z.number().positive().max(179),
  intrinsics_calibrated: z.literal(false),
  provenance: z.enum(["estimated", "unavailable"]),
}).strict();
export type EstimatedCameraPose = z.infer<typeof EstimatedCameraPoseSchema>;

export const CameraSyncConfigSchema = z.object({
  is_master: z.boolean(),
  sync_offset_s: z.number(),
  sync_method: z.enum([
    "master_reference",
    "manual_event_alignment",
    "metadata_creation_time",
    "trajectory_cross_correlation",
  ]),
  anchor_camera_time_s: z.number().nullable(),
  anchor_master_time_s: z.number().nullable(),
  estimated_sync_error_s: z.number().min(0).nullable(),
  provenance: ProvenanceStatusSchema,
}).strict();
export type CameraSyncConfig = z.infer<typeof CameraSyncConfigSchema>;

export const CameraCalibrationSchema = z.object({
  status: z.enum(["uncalibrated", "calibrated", "invalid"]),
  method: z.literal("planar_homography_manual"),
  correspondences: z.array(CalibrationCorrespondenceSchema),
  homography_img_to_world: Matrix3x3Schema.nullable(),
  homography_world_to_img: Matrix3x3Schema.nullable(),
  reprojection_rmse_m: z.number().min(0).nullable(),
  reprojection_rmse_px: z.number().min(0).nullable(),
  calibration_grade: z.enum(["good", "fair", "poor", "unavailable"]),
  estimated_pose: EstimatedCameraPoseSchema.nullable(),
  provenance: z.enum(["estimated", "unavailable"]),
}).strict();
export type CameraCalibration = z.infer<typeof CameraCalibrationSchema>;

export const CalibrationUpdateRequestSchema = z.object({
  correspondences: z.array(CalibrationCorrespondenceInputSchema).min(4),
  sync: CameraSyncConfigSchema.optional(),
}).strict();
export type CalibrationUpdateRequest = z.infer<typeof CalibrationUpdateRequestSchema>;

export const CameraConfigSchema = z.object({
  camera_id: z.string().min(1),
  label: z.string().min(1),
  role: z.enum(["primary", "secondary"]),
  video: VideoMetadataSchema,
  calibration: CameraCalibrationSchema,
  sync: CameraSyncConfigSchema,
}).strict();
export type CameraConfig = z.infer<typeof CameraConfigSchema>;
