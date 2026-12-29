import type { SceneReconstructionBundle, StaticProp, StaticSceneGeometry } from "@replay4d/contracts";

export type GeometrySource =
  | "synthetic_fixture"
  | "gemini_refined"
  | "calibrated_fallback"
  | "parametric_default";

export interface CarriagewaySpec {
  minLateral: number;
  maxLateral: number;
  lanes: number;
}

export interface FourWayIntersectionPlan {
  kind: "four_way_intersection";
  geometrySource: GeometrySource;
  provenance: "measured" | "estimated" | "inferred";
  label: string;
}

export interface CalibratedHighwayPlan {
  kind: "calibrated_highway";
  geometrySource: GeometrySource;
  axis: "z";
  center: { x: number; z: number };
  minZ: number;
  maxZ: number;
  lengthM: number;
  leftCarriageway: CarriagewaySpec;
  rightCarriageway: CarriagewaySpec | null;
  median: { minLateral: number; maxLateral: number } | null;
  lightingPreset?: StaticSceneGeometry["lighting_preset"];
  safeProps?: StaticProp[];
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

function isZAlignedDirection(directionDeg: number): boolean {
  const norm = ((directionDeg % 360) + 360) % 360;
  const distTo0 = Math.min(norm, 360 - norm);
  const distTo180 = Math.abs(norm - 180);
  return Math.min(distTo0, distTo180) <= 25;
}

/**
 * Derive an honest, data-driven static geometry rendering plan from a SceneReconstructionBundle.
 * - Preserves the synthetic 4-arm intersection renderer verbatim for synthetic fixtures.
 * - Consumes valid `gemini_refined` geometry when it is geometrically plausible against observed
 *   trajectories, clearly tagging it as inferred.
 * - Falls back safely to calibrated landmark/trajectory highway geometry or parametric defaults
 *   when Gemini suggestions are unavailable or fail plausibility checks.
 */
export function deriveSceneRenderPlan(bundle: SceneReconstructionBundle): SceneRenderPlan {
  if (bundle.project.is_synthetic) {
    return {
      kind: "four_way_intersection",
      geometrySource: "synthetic_fixture",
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

  const calibXs = bundle.cameras.flatMap((c) =>
    c.calibration.correspondences.map((pt) => pt.world_point.x)
  );
  const clusters = clusterSortedValues(calibXs, 0.8);

  // 1. Attempt to consume valid Gemini-refined geometry when present
  const arms = bundle.static_scene.road_arms;
  if (bundle.static_scene.layout_source === "gemini_refined" && arms.length > 0) {
    const armsValid = arms.every(
      (a) =>
        Number.isFinite(a.width_m) &&
        a.width_m >= 4 &&
        a.width_m <= 45 &&
        Number.isFinite(a.length_m) &&
        a.length_m >= 10 &&
        a.lanes_inbound + a.lanes_outbound >= 1
    );

    if (armsValid) {
      // Case A: Corridor / highway (1 or 2 arms aligned along +/-Z)
      if (arms.length <= 2 && arms.every((a) => isZAlignedDirection(a.direction_deg))) {
        const geminiWidth = Math.max(...arms.map((a) => a.width_m));
        const plausibleWidth = geminiWidth >= Math.max(8, trajSpanX * 0.8);

        if (plausibleWidth) {
          const lanesIn = Math.max(...arms.map((a) => a.lanes_inbound));
          const lanesOut = Math.max(...arms.map((a) => a.lanes_outbound));
          const totalLanes = Math.max(1, lanesIn + lanesOut);
          const maxArmLen = Math.max(...arms.map((a) => a.length_m));
          const centerX = bundle.static_scene.intersection_center.x;
          const centerZ = bundle.static_scene.intersection_center.z;

          const minZ = Math.min(
            bounds.min_z_m,
            trajZs.length > 0 ? Math.floor(Math.min(...trajZs) - 10) : bounds.min_z_m,
            Math.floor(centerZ - maxArmLen)
          );
          const maxZ = Math.max(
            bounds.max_z_m,
            trajZs.length > 0 ? Math.ceil(Math.max(...trajZs) + 10) : bounds.max_z_m,
            Math.ceil(centerZ + maxArmLen)
          );

          let leftCarriageway: CarriagewaySpec;
          let rightCarriageway: CarriagewaySpec | null = null;
          let median: { minLateral: number; maxLateral: number } | null = null;
          let planCenterX = centerX;

          if (lanesIn >= 1 && lanesOut >= 1) {
            const calibSpan = clusters.length === 4 ? clusters[3] - clusters[0] : null;
            const calibMatchesGemini =
              calibSpan !== null && Math.abs(calibSpan - geminiWidth) / geminiWidth <= 0.25;

            if (clusters.length === 4 && calibMatchesGemini) {
              const [leftOuter, leftInner, rightInner, rightOuter] = clusters;
              leftCarriageway = {
                minLateral: leftOuter,
                maxLateral: leftInner,
                lanes: lanesIn,
              };
              rightCarriageway = {
                minLateral: rightInner,
                maxLateral: rightOuter,
                lanes: lanesOut,
              };
              median = { minLateral: leftInner, maxLateral: rightInner };
              planCenterX = (leftOuter + rightOuter) / 2;
            } else {
              const medianW = Math.max(1.4, Math.min(8.0, geminiWidth - totalLanes * 3.6));
              const usableW = Math.max(4.0, geminiWidth - medianW);
              const leftW = usableW * (lanesIn / totalLanes);
              const rightW = usableW * (lanesOut / totalLanes);
              const outerLeft = centerX - geminiWidth / 2;
              const innerLeft = outerLeft + leftW;
              const innerRight = innerLeft + medianW;
              const outerRight = innerRight + rightW;

              leftCarriageway = {
                minLateral: Math.round(outerLeft * 100) / 100,
                maxLateral: Math.round(innerLeft * 100) / 100,
                lanes: lanesIn,
              };
              rightCarriageway = {
                minLateral: Math.round(innerRight * 100) / 100,
                maxLateral: Math.round(outerRight * 100) / 100,
                lanes: lanesOut,
              };
              median = {
                minLateral: Math.round(innerLeft * 100) / 100,
                maxLateral: Math.round(innerRight * 100) / 100,
              };
            }
          } else {
            leftCarriageway = {
              minLateral: Math.round((centerX - geminiWidth / 2) * 100) / 100,
              maxLateral: Math.round((centerX + geminiWidth / 2) * 100) / 100,
              lanes: totalLanes,
            };
          }

          const outerMinX = leftCarriageway.minLateral;
          const outerMaxX = rightCarriageway
            ? rightCarriageway.maxLateral
            : leftCarriageway.maxLateral;
          const safeProps = bundle.static_scene.props.filter(
            (p) =>
              p.prop_type !== "median" &&
              (p.position.x < outerMinX - 2.5 || p.position.x > outerMaxX + 2.5)
          );

          return {
            kind: "calibrated_highway",
            geometrySource: "gemini_refined",
            axis: "z",
            center: { x: planCenterX, z: (minZ + maxZ) / 2 },
            minZ,
            maxZ,
            lengthM: maxZ - minZ,
            leftCarriageway,
            rightCarriageway,
            median,
            lightingPreset: bundle.static_scene.lighting_preset,
            safeProps,
            provenance: "inferred",
            label: `Gemini-refined ${totalLanes}-lane highway (inferred)`,
          };
        }
      } else if (arms.length >= 3) {
        // Case B: Multi-arm intersection (reject if observed traffic is clearly a wide straight highway)
        const conflictsWithHighwayTraffic =
          zAlignmentRatio >= 0.8 &&
          trajSpanX > 10 &&
          Math.max(...arms.map((a) => a.width_m)) < trajSpanX * 0.85;

        if (!conflictsWithHighwayTraffic) {
          return {
            kind: "four_way_intersection",
            geometrySource: "gemini_refined",
            provenance: "inferred",
            label: "Gemini-refined intersection (inferred)",
          };
        }
      }
    }
  }

  // 2. Fallback calibrated highway vs parametric intersection
  const isTwoArmCorridor = arms.length === 2;
  const isHighwayLike =
    isTwoArmCorridor ||
    (zAlignmentRatio >= 0.75 && trajSpanX > 10.0);

  if (!isHighwayLike) {
    return {
      kind: "four_way_intersection",
      geometrySource: "parametric_default",
      provenance: bundle.static_scene.provenance,
      label: "Parametric 4-way intersection",
    };
  }

  const minZ = Math.min(
    bounds.min_z_m,
    trajZs.length > 0 ? Math.floor(Math.min(...trajZs) - 10) : bounds.min_z_m
  );
  const maxZ = Math.max(
    bounds.max_z_m,
    trajZs.length > 0 ? Math.ceil(Math.max(...trajZs) + 10) : bounds.max_z_m
  );

  if (clusters.length === 4) {
    const [leftOuter, leftInner, rightInner, rightOuter] = clusters;
    const leftWidth = leftInner - leftOuter;
    const rightWidth = rightOuter - rightInner;
    return {
      kind: "calibrated_highway",
      geometrySource: "calibrated_fallback",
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
      lightingPreset: bundle.static_scene.lighting_preset,
      safeProps: [],
      provenance: "inferred",
      label: "Calibrated divided highway (fallback · inferred)",
    };
  }

  const fallbackMinX = Math.floor(trajMinX - 2.5);
  const fallbackMaxX = Math.ceil(trajMaxX + 2.5);
  const width = Math.max(10, fallbackMaxX - fallbackMinX);

  return {
    kind: "calibrated_highway",
    geometrySource: "calibrated_fallback",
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
    lightingPreset: bundle.static_scene.lighting_preset,
    safeProps: [],
    provenance: "inferred",
    label: "Calibrated highway corridor (fallback · inferred)",
  };
}
