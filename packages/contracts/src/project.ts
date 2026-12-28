import { z } from "zod";
import { EnvironmentTypeSchema, SchemaVersionSchema } from "./common";

export const SceneBoundsSchema = z.object({
  min_x_m: z.number(),
  max_x_m: z.number(),
  min_z_m: z.number(),
  max_z_m: z.number(),
}).strict().refine(
  (b) => b.max_x_m > b.min_x_m && b.max_z_m > b.min_z_m,
  { message: "SceneBounds requires max_x_m > min_x_m and max_z_m > min_z_m" }
);
export type SceneBounds = z.infer<typeof SceneBoundsSchema>;

export const ProjectStatusSchema = z.enum([
  "created",
  "ingested",
  "calibrated",
  "processing",
  "reconstructed",
  "failed",
]);
export type ProjectStatus = z.infer<typeof ProjectStatusSchema>;

export const CreateProjectRequestSchema = z.object({
  name: z.string().min(1).max(120),
  description: z.string().max(500).nullable().optional(),
  environment_type: EnvironmentTypeSchema.default("urban_intersection"),
  scene_bounds: SceneBoundsSchema.optional(),
}).strict();
export type CreateProjectRequest = z.infer<typeof CreateProjectRequestSchema>;

export const ProjectManifestSchema = z.object({
  schema_version: SchemaVersionSchema,
  project_id: z.string().min(1),
  name: z.string().min(1),
  description: z.string().nullable(),
  environment_type: EnvironmentTypeSchema,
  coordinate_system: z.literal("world_enu_y_up"),
  units: z.literal("meters"),
  scene_bounds: SceneBoundsSchema,
  is_synthetic: z.boolean(),
  synthetic_notice: z.string().nullable(),
  status: ProjectStatusSchema,
  camera_ids: z.array(z.string().min(1)),
  active_job_id: z.string().nullable(),
  revision_hash: z.string().min(1),
  created_at_iso: z.string().datetime({ offset: true }),
  updated_at_iso: z.string().datetime({ offset: true }),
}).strict().superRefine((val, ctx) => {
  if (val.is_synthetic && (!val.synthetic_notice || val.synthetic_notice.trim().length === 0)) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["synthetic_notice"],
      message: "Synthetic projects must include a non-empty synthetic_notice",
    });
  }
});
export type ProjectManifest = z.infer<typeof ProjectManifestSchema>;
