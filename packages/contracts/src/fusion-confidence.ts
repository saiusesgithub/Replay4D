import { z } from "zod";

export const AssociationScoreBreakdownSchema = z.object({
  overlap_duration_s: z.number().min(0),
  median_distance_m: z.number().min(0),
  velocity_cosine_similarity: z.number().min(-1).max(1).nullable(),
  geometric_confidence: z.number().min(0).max(1),
  gemini_visual_confidence: z.number().min(0).max(1).nullable(),
  gemini_visual_rationale: z.string().nullable(),
  combined_confidence: z.number().min(0).max(1),
}).strict();
export type AssociationScoreBreakdown = z.infer<typeof AssociationScoreBreakdownSchema>;

export const CrossCameraAssociationSchema = z.object({
  association_id: z.string().min(1),
  world_object_id: z.string().min(1),
  track_ids: z.array(z.string().min(1)).min(2),
  camera_ids: z.array(z.string().min(1)).min(2),
  method: z.enum(["geometric_auto", "geometric_plus_gemini", "user_confirmed"]),
  decision_status: z.enum(["confirmed", "needs_review", "rejected"]),
  scores: AssociationScoreBreakdownSchema,
  evidence_timestamps_s: z.array(z.number().min(0)),
  provenance: z.enum(["estimated", "inferred"]),
}).strict();
export type CrossCameraAssociation = z.infer<typeof CrossCameraAssociationSchema>;

export const CameraQualityMetricsSchema = z.object({
  camera_id: z.string().min(1),
  calibration_rmse_m: z.number().min(0).nullable(),
  calibration_grade: z.enum(["good", "fair", "poor", "unavailable"]),
  sampled_frame_count: z.number().int().min(0),
  tracked_object_count: z.number().int().min(0),
  mean_detection_confidence: z.number().min(0).max(1).nullable(),
  vfr_detected: z.boolean(),
}).strict();
export type CameraQualityMetrics = z.infer<typeof CameraQualityMetricsSchema>;

export const UncertaintyWarningSchema = z.object({
  code: z.enum([
    "HIGH_CALIBRATION_RMSE",
    "SINGLE_CAMERA_ONLY",
    "VFR_NORMALIZED",
    "FREQUENT_OCCLUSIONS",
    "AMBIGUOUS_CROSS_CAM_MATCH",
    "GEMINI_UNAVAILABLE",
    "SYNTHETIC_FIXTURE_MODE",
  ]),
  severity: z.enum(["info", "warning", "critical"]),
  message: z.string().min(1),
  affected_ids: z.array(z.string().min(1)),
}).strict();
export type UncertaintyWarning = z.infer<typeof UncertaintyWarningSchema>;

export const ReconstructionConfidenceReportSchema = z.object({
  overall_grade: z.enum(["high", "moderate", "low", "unavailable"]),
  camera_count: z.number().int().min(0),
  dual_camera_coverage_ratio: z.number().min(0).max(1),
  mean_position_uncertainty_m: z.number().min(0).nullable(),
  p95_position_uncertainty_m: z.number().min(0).nullable(),
  occluded_gap_count: z.number().int().min(0),
  camera_metrics: z.array(CameraQualityMetricsSchema),
  warnings: z.array(UncertaintyWarningSchema),
  disclaimer: z.string().min(1),
}).strict();
export type ReconstructionConfidenceReport = z.infer<typeof ReconstructionConfidenceReportSchema>;
