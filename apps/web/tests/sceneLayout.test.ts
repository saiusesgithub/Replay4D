import { describe, expect, it } from "vitest";
import { loadSyntheticIntersectionFixture } from "@replay4d/contracts/fixtures";
import type { SceneReconstructionBundle } from "@replay4d/contracts";
import { deriveSceneRenderPlan } from "@/lib/sceneLayout";

describe("deriveSceneRenderPlan", () => {
  it("always preserves the four-way intersection renderer for synthetic fixtures", () => {
    const fixture = loadSyntheticIntersectionFixture();
    const plan = deriveSceneRenderPlan(fixture);
    expect(plan.kind).toBe("four_way_intersection");
  });

  it("derives a calibrated 6-lane divided highway from real longitudinal traffic & 4 lateral landmark clusters", () => {
    const base = loadSyntheticIntersectionFixture();
    const highwayBundle: SceneReconstructionBundle = {
      ...base,
      project: {
        ...base.project,
        is_synthetic: false,
        synthetic_notice: null,
        scene_bounds: { min_x_m: -25, max_x_m: 25, min_z_m: -65, max_z_m: 45 },
      },
      static_scene: {
        ...base.static_scene,
        layout_source: "parametric_default",
      },
      cameras: [
        {
          ...base.cameras[0],
          calibration: {
            ...base.cameras[0].calibration,
            correspondences: [
              { point_id: "p1", label: "L1", image_point: { u_px: 433, v_px: 300, u_norm: 0.34, v_norm: 0.42 }, world_point: { x: -15.1, z: -35 }, world_point_provenance: "estimated", residual_m: 0.05, residual_px: 0.8, is_inlier: true },
              { point_id: "p2", label: "L2", image_point: { u_px: 560, v_px: 300, u_norm: 0.44, v_norm: 0.42 }, world_point: { x: -3.9, z: -35 }, world_point_provenance: "estimated", residual_m: 0.05, residual_px: 0.8, is_inlier: true },
              { point_id: "p3", label: "L3", image_point: { u_px: 650, v_px: 300, u_norm: 0.51, v_norm: 0.42 }, world_point: { x: 3.9, z: -35 }, world_point_provenance: "estimated", residual_m: 0.05, residual_px: 0.8, is_inlier: true },
              { point_id: "p4", label: "L4", image_point: { u_px: 773, v_px: 300, u_norm: 0.6, v_norm: 0.42 }, world_point: { x: 15.1, z: -35 }, world_point_provenance: "estimated", residual_m: 0.05, residual_px: 0.8, is_inlier: true },
              { point_id: "p5", label: "L5", image_point: { u_px: 215, v_px: 540, u_norm: 0.17, v_norm: 0.75 }, world_point: { x: -15.1, z: 15 }, world_point_provenance: "estimated", residual_m: 0.05, residual_px: 0.8, is_inlier: true },
              { point_id: "p6", label: "L6", image_point: { u_px: 572, v_px: 540, u_norm: 0.45, v_norm: 0.75 }, world_point: { x: -3.9, z: 15 }, world_point_provenance: "estimated", residual_m: 0.05, residual_px: 0.8, is_inlier: true },
              { point_id: "p7", label: "L7", image_point: { u_px: 822, v_px: 540, u_norm: 0.64, v_norm: 0.75 }, world_point: { x: 3.9, z: 15 }, world_point_provenance: "estimated", residual_m: 0.05, residual_px: 0.8, is_inlier: true },
              { point_id: "p8", label: "L8", image_point: { u_px: 1176, v_px: 540, u_norm: 0.92, v_norm: 0.75 }, world_point: { x: 15.1, z: 15 }, world_point_provenance: "estimated", residual_m: 0.05, residual_px: 0.8, is_inlier: true },
            ],
          },
        },
      ],
      world_objects: [
        {
          ...base.world_objects[0],
          samples: [
            { ...base.world_objects[0].samples[0], position: { x: -12.0, y: 0, z: -40 }, velocity_mps: { x: 0, y: 0, z: 10 }, speed_mps: 10, yaw_rad: 0 },
            { ...base.world_objects[0].samples[0], scene_time_s: 1.0, position: { x: -12.0, y: 0, z: -30 }, velocity_mps: { x: 0, y: 0, z: 10 }, speed_mps: 10, yaw_rad: 0 },
          ],
        },
        {
          ...base.world_objects[0],
          object_id: "obj_right",
          samples: [
            { ...base.world_objects[0].samples[0], position: { x: 12.2, y: 0, z: 10 }, velocity_mps: { x: 0, y: 0, z: -12 }, speed_mps: 12, yaw_rad: Math.PI },
            { ...base.world_objects[0].samples[0], scene_time_s: 1.0, position: { x: 12.2, y: 0, z: -2 }, velocity_mps: { x: 0, y: 0, z: -12 }, speed_mps: 12, yaw_rad: Math.PI },
          ],
        },
      ],
    };

    const plan = deriveSceneRenderPlan(highwayBundle);
    expect(plan.kind).toBe("calibrated_highway");
    if (plan.kind === "calibrated_highway") {
      expect(plan.provenance).toBe("inferred");
      expect(plan.leftCarriageway).toEqual({ minLateral: -15.1, maxLateral: -3.9, lanes: 3 });
      expect(plan.rightCarriageway).toEqual({ minLateral: 3.9, maxLateral: 15.1, lanes: 3 });
      expect(plan.median).toEqual({ minLateral: -3.9, maxLateral: 3.9 });
      expect(plan.minZ).toBeLessThanOrEqual(-50);
      expect(plan.maxZ).toBeGreaterThanOrEqual(45);
    }
  });
});
