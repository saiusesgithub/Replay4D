import { z } from "zod";
import { CameraConfigSchema } from "./camera";
import { SchemaVersionSchema } from "./common";
import {
  CrossCameraAssociationSchema,
  ReconstructionConfidenceReportSchema,
} from "./fusion-confidence";
import { GeminiSceneAnalysisSchema } from "./gemini";
import { ProjectManifestSchema } from "./project";
import { StaticSceneGeometrySchema } from "./scene-geometry";
import { PlaybackTimelineSchema } from "./timeline";
import { CameraTrackSchema, WorldObjectSchema } from "./tracking";

export const SceneReconstructionBundleSchema = z.object({
  schema_version: SchemaVersionSchema,
  project: ProjectManifestSchema,
  cameras: z.array(CameraConfigSchema),
  static_scene: StaticSceneGeometrySchema,
  world_objects: z.array(WorldObjectSchema),
  camera_tracks: z.array(CameraTrackSchema),
  associations: z.array(CrossCameraAssociationSchema),
  timeline: PlaybackTimelineSchema,
  confidence: ReconstructionConfidenceReportSchema,
  gemini_analysis: GeminiSceneAnalysisSchema,
}).strict();

export type SceneReconstructionBundle = z.infer<typeof SceneReconstructionBundleSchema>;
