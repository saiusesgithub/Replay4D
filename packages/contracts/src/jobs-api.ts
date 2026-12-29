import { z } from "zod";
import { CameraConfigSchema } from "./camera";
import { SchemaVersionSchema } from "./common";
import { CameraTrackSchema, WorldObjectSchema } from "./tracking";

export const HealthResponseSchema = z.object({
  status: z.enum(["ok", "degraded"]),
  service: z.literal("replay4d-api"),
  schema_version: SchemaVersionSchema,
  api_version: z.string().min(1),
  contracts_available: z.boolean(),
  synthetic_fixture_available: z.boolean(),
  gemini_status: z.enum(["configured", "unconfigured", "unavailable"]),
  detector_backend_default: z.string().min(1),
  timestamp_iso: z.string().datetime({ offset: true }),
}).strict();
export type HealthResponse = z.infer<typeof HealthResponseSchema>;

export const JobStageSchema = z.enum([
  "queued",
  "media_ingest",
  "detect_and_track",
  "project_and_smooth",
  "multi_camera_fusion",
  "scene_geometry",
  "gemini_analysis",
  "completed",
  "failed",
]);
export type JobStage = z.infer<typeof JobStageSchema>;

export const ProcessingJobSchema = z.object({
  job_id: z.string().min(1),
  project_id: z.string().min(1),
  job_type: z.enum(["ingest", "reconstruct", "gemini_analyze"]),
  status: z.enum(["queued", "running", "completed", "failed"]),
  stage: JobStageSchema,
  progress_pct: z.number().min(0).max(100),
  message: z.string().min(1),
  error_detail: z.string().nullable(),
  created_at_iso: z.string().datetime({ offset: true }),
  updated_at_iso: z.string().datetime({ offset: true }),
}).strict();
export type ProcessingJob = z.infer<typeof ProcessingJobSchema>;

export const JobProgressEventSchema = z.object({
  job_id: z.string().min(1),
  stage: JobStageSchema,
  progress_pct: z.number().min(0).max(100),
  message: z.string().min(1),
  timestamp_iso: z.string().datetime({ offset: true }),
}).strict();
export type JobProgressEvent = z.infer<typeof JobProgressEventSchema>;

export const ReconstructRequestSchema = z.object({
  sample_fps: z.number().min(1).max(30).default(8),
  detector_backend: z.string().default("yolox_onnx"),
  run_gemini_analysis: z.boolean().default(false),
}).strict();
export type ReconstructRequest = z.infer<typeof ReconstructRequestSchema>;

export const VideoUploadResponseSchema = z.object({
  project_id: z.string().min(1),
  camera: CameraConfigSchema,
  job: ProcessingJobSchema.nullable(),
}).strict();
export type VideoUploadResponse = z.infer<typeof VideoUploadResponseSchema>;

export const TrajectoriesResponseSchema = z.object({
  schema_version: SchemaVersionSchema,
  project_id: z.string().min(1),
  is_synthetic: z.boolean(),
  world_objects: z.array(WorldObjectSchema),
  camera_tracks: z.array(CameraTrackSchema),
}).strict();
export type TrajectoriesResponse = z.infer<typeof TrajectoriesResponseSchema>;

export const AssociationDecisionRequestSchema = z.object({
  decision_status: z.enum(["confirmed", "rejected"]),
}).strict();
export type AssociationDecisionRequest = z.infer<typeof AssociationDecisionRequestSchema>;

export const ApiErrorResponseSchema = z.object({
  code: z.string().min(1),
  message: z.string().min(1),
  detail: z.string().nullable(),
}).strict();
export type ApiErrorResponse = z.infer<typeof ApiErrorResponseSchema>;
