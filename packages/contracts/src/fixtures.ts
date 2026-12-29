import rawSyntheticIntersection from "../fixtures/synthetic_intersection_v1.json";
import {
  SceneReconstructionBundleSchema,
  type SceneReconstructionBundle,
} from "./bundle";

export const SYNTHETIC_INTERSECTION_FIXTURE_ID = "proj_synthetic_intersection_v1" as const;

export function loadSyntheticIntersectionFixture(): SceneReconstructionBundle {
  return SceneReconstructionBundleSchema.parse(rawSyntheticIntersection);
}
