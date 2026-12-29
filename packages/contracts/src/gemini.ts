import { z } from "zod";
import { ConfidenceLevelSchema } from "./common";

export const EvidenceReferenceSchema = z.object({
  ref_type: z.enum(["camera_frame", "world_object", "time_range", "cross_camera_pair"]),
  camera_id: z.string().nullable(),
  object_id: z.string().nullable(),
  track_id: z.string().nullable(),
  timestamp_s: z.number().min(0).nullable(),
  end_timestamp_s: z.number().min(0).nullable(),
  note: z.string().min(1),
}).strict();
export type EvidenceReference = z.infer<typeof EvidenceReferenceSchema>;

export const GeminiModelInfoSchema = z.object({
  model_id: z.string().min(1),
  sdk_version: z.string().min(1),
  discovered_at_iso: z.string().datetime({ offset: true }),
}).strict();
export type GeminiModelInfo = z.infer<typeof GeminiModelInfoSchema>;

export const SceneEventAnnotationSchema = z.object({
  event_id: z.string().min(1),
  event_type: z.enum([
    "vehicle_turn",
    "vehicle_stop",
    "pedestrian_crossing",
    "close_proximity",
    "lane_change",
    "queue_buildup",
    "signal_change",
    "other",
  ]),
  title: z.string().min(1),
  summary: z.string().min(1),
  start_s: z.number().min(0),
  end_s: z.number().min(0),
  severity: z.enum(["info", "notable", "caution"]),
  involved_object_ids: z.array(z.string().min(1)),
  confidence_level: ConfidenceLevelSchema,
  uncertainty_note: z.string().min(1),
  evidence_refs: z.array(EvidenceReferenceSchema),
  provenance: z.literal("inferred"),
}).strict().refine(
  (e) => e.end_s >= e.start_s,
  { message: "SceneEventAnnotation requires end_s >= start_s" }
);
export type SceneEventAnnotation = z.infer<typeof SceneEventAnnotationSchema>;

export const GeminiSceneAnalysisSchema = z.object({
  status: z.enum(["available", "unavailable", "error"]),
  unavailable_reason: z.string().nullable(),
  model_info: GeminiModelInfoSchema.nullable(),
  scene_summary: z.string().nullable(),
  environment_observations: z.array(z.string()),
  events: z.array(SceneEventAnnotationSchema),
  limitations_note: z.string().nullable(),
  generated_at_iso: z.string().datetime({ offset: true }).nullable(),
  cache_key: z.string().nullable(),
  provenance: z.enum(["inferred", "unavailable"]),
}).strict();
export type GeminiSceneAnalysis = z.infer<typeof GeminiSceneAnalysisSchema>;

export const GeminiAnalyzeRequestSchema = z.object({
  force_refresh: z.boolean().default(false),
  include_layout_refinement: z.boolean().default(true),
  include_cross_camera_assist: z.boolean().default(true),
}).strict();
export type GeminiAnalyzeRequest = z.infer<typeof GeminiAnalyzeRequestSchema>;

export const GeminiQueryRequestSchema = z.object({
  question: z.string().min(1).max(1000),
  focus_timestamp_s: z.number().min(0).nullable(),
  selected_object_id: z.string().nullable(),
  include_keyframes: z.boolean().default(true),
}).strict();
export type GeminiQueryRequest = z.infer<typeof GeminiQueryRequestSchema>;

export const GeminiQueryResponseSchema = z.object({
  query_id: z.string().min(1),
  question: z.string().min(1),
  answer: z.string().min(1),
  confidence_level: z.enum(["high", "medium", "low", "unavailable"]),
  uncertainty_note: z.string().min(1),
  evidence_refs: z.array(EvidenceReferenceSchema),
  suggested_focus_timestamp_s: z.number().min(0).nullable(),
  suggested_object_ids: z.array(z.string().min(1)),
  model_info: GeminiModelInfoSchema.nullable(),
  provenance: z.enum(["inferred", "unavailable"]),
}).strict();
export type GeminiQueryResponse = z.infer<typeof GeminiQueryResponseSchema>;
