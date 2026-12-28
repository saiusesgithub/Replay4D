import type { SceneReconstructionBundle } from "@replay4d/contracts";

export interface CarriagewaySpec {
  minLateral: number;
  maxLateral: number;
  lanes: number;
}

export interface FourWayIntersectionPlan {
  kind: "four_way_intersection";
  provenance: "measured" | "estimated" | "inferred";
  label: string;
}

export interface CalibratedHighwayPlan {
  kind: "calibrated_highway";
  axis: "z";
  center: { x: number; z: number };
  minZ: number;
  maxZ: number;
  lengthM: number;
  leftCarriageway: CarriagewaySpec;
  rightCarriageway: CarriagewaySpec | null;
  median: { minLateral: number; maxLateral: number } | null;
  provenance: "inferred";
  label: string;
}

export type SceneRenderPlan = FourWayIntersectionPlan | CalibratedHighwayPlan;

function clusterSortedValues(values: number[], tolerance = 0.6): number[] {
  if (values.length === 0) return [];
  const sorted = [...values].sort((a, b) => a - b);
  const clusters: number[][] = [[sorted[0]]];
  for (let i = 1; i < sorted.length; i++) {
    const lastCluster = clusters[clusters.length - 1];
    const mean = lastCluster.reduce((acc, v) => acc + v, 0) / lastCluster.length;
    if (Math.abs(sorted[i] - mean) <= tolerance) {
      lastCluster.push(sorted[i]);
    } else {
      clusters.push([sorted[i]]);
    }
  }
  return clusters.map((c) => Math.round((c.reduce((a, b) => a + b, 0) / c.length) * 100) / 100);
}

function estimateLaneCount(widthM: number): number {
  return Math.max(2, Math.min(5, Math.round(widthM / 3.7)));
}

/**
 * Derive an honest, data-driven static geometry rendering plan from a SceneReconstructionBundle.
 * Preserves the synthetic 4-arm intersection renderer verbatim for synthetic fixtures and true
 * 4-way intersections, while rendering a calibrated divided highway corridor when real vehicle
 * trajectories and calibration landmarks depict a longitudinal carriageway.
 */
export function deriveSceneRenderPlan(bundle: SceneReconstructionBundle): SceneRenderPlan {
  if (bundle.project.is_synthetic) {
    return {
      kind: "four_way_intersection",
      provenance: bundle.static_scene.provenance,
      label: "Synthetic 4-way intersection",
    };
  }

  const bounds = bundle.project.scene_bounds;
  const trajXs: number[] = [];
  const trajZs: number[] = [];
  let movingCount = 0;
  let zAlignedCount = 0;

  for (const obj of bundle.world_objects) {
    for (const s of obj.samples) {
      trajXs.push(s.position.x);
      trajZs.push(s.position.z);
      if (s.speed_mps >= 1.5) {
        movingCount++;
        const absVx = Math.abs(s.velocity_mps.x);
        const absVz = Math.abs(s.velocity_mps.z);
        // Within ~25 degrees of +/-Z axis: |vx| / |vz| <= tan(25 deg) ~= 0.466
        if (absVz > 0 && absVx / absVz <= 0.47) {
          zAlignedCount++;
        }
      }
    }
  }

  const zAlignmentRatio = movingCount > 0 ? zAlignedCount / movingCount : 0;
  const trajMinX = trajXs.length > 0 ? Math.min(...trajXs) : bounds.min_x_m;
  const trajMaxX = trajXs.length > 0 ? Math.max(...trajXs) : bounds.max_x_m;
  const trajSpanX = trajXs.length > 0 ? trajMaxX - trajMinX : 0;

  const isTwoArmCorridor = bundle.static_scene.road_arms.length === 2;
  const isHighwayLike =
    isTwoArmCorridor ||
    (bundle.static_scene.layout_source === "parametric_default" &&
      zAlignmentRatio >= 0.75 &&
      trajSpanX > 10.0);

  if (!isHighwayLike) {
    return {
      kind: "four_way_intersection",
      provenance: bundle.static_scene.provenance,
      label: "Parametric 4-way intersection",
    };
  }

  // Ensure highway pavement extends cleanly past observed far-field tracks
  const minZ = Math.min(bounds.min_z_m, trajZs.length > 0 ? Math.floor(Math.min(...trajZs) - 10) : bounds.min_z_m);
  const maxZ = Math.max(bounds.max_z_m, trajZs.length > 0 ? Math.ceil(Math.max(...trajZs) + 10) : bounds.max_z_m);

  // Extract calibrated lateral carriageway edges from camera calibration landmarks
  const calibXs = bundle.cameras.flatMap((c) =>
    c.calibration.correspondences.map((pt) => pt.world_point.x)
  );
  const clusters = clusterSortedValues(calibXs, 0.8);

  if (clusters.length === 4) {
    const [leftOuter, leftInner, rightInner, rightOuter] = clusters;
    const leftWidth = leftInner - leftOuter;
    const rightWidth = rightOuter - rightInner;
    return {
      kind: "calibrated_highway",
      axis: "z",
      center: {
        x: (leftOuter + rightOuter) / 2,
        z: (minZ + maxZ) / 2,
      },
      minZ,
      maxZ,
      lengthM: maxZ - minZ,
      leftCarriageway: {
        minLateral: leftOuter,
        maxLateral: leftInner,
        lanes: estimateLaneCount(leftWidth),
      },
      rightCarriageway: {
        minLateral: rightInner,
        maxLateral: rightOuter,
        lanes: estimateLaneCount(rightWidth),
      },
      median: {
        minLateral: leftInner,
        maxLateral: rightInner,
      },
      provenance: "inferred",
      label: "Calibrated divided highway (inferred)",
    };
  }

  // Fallback corridor derived directly from tracked vehicle lateral bounds
  const fallbackMinX = Math.floor(trajMinX - 2.5);
  const fallbackMaxX = Math.ceil(trajMaxX + 2.5);
  const width = Math.max(10, fallbackMaxX - fallbackMinX);

  return {
    kind: "calibrated_highway",
    axis: "z",
    center: {
      x: (fallbackMinX + fallbackMaxX) / 2,
      z: (minZ + maxZ) / 2,
    },
    minZ,
    maxZ,
    lengthM: maxZ - minZ,
    leftCarriageway: {
      minLateral: fallbackMinX,
      maxLateral: fallbackMaxX,
      lanes: estimateLaneCount(width),
    },
    rightCarriageway: null,
    median: null,
    provenance: "inferred",
    label: "Calibrated highway corridor (inferred)",
  };
}
