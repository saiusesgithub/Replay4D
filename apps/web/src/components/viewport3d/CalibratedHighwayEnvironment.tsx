"use client";

import { useMemo } from "react";
import type { CalibratedHighwayPlan, CarriagewaySpec } from "@/lib/sceneLayout";

interface CalibratedHighwayEnvironmentProps {
  plan: CalibratedHighwayPlan;
  showGrid: boolean;
}

function CarriagewayDeck({
  spec,
  minZ,
  maxZ,
  innerEdgeSide,
}: {
  spec: CarriagewaySpec;
  minZ: number;
  maxZ: number;
  innerEdgeSide: "right" | "left" | "none";
}) {
  const width = spec.maxLateral - spec.minLateral;
  const centerX = (spec.minLateral + spec.maxLateral) / 2;
  const length = maxZ - minZ;
  const centerZ = (minZ + maxZ) / 2;
  const laneWidth = width / spec.lanes;

  const dashPositions = useMemo(() => {
    const items: number[] = [];
    for (let z = minZ + 3; z < maxZ - 3; z += 6.5) {
      items.push(z);
    }
    return items;
  }, [minZ, maxZ]);

  const dividerXs = useMemo(() => {
    const xs: number[] = [];
    for (let i = 1; i < spec.lanes; i++) {
      xs.push(spec.minLateral + i * laneWidth);
    }
    return xs;
  }, [spec.lanes, spec.minLateral, laneWidth]);

  return (
    <group>
      {/* Main calibrated asphalt carriageway */}
      <mesh position={[centerX, 0.005, centerZ]} rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
        <planeGeometry args={[width, length]} />
        <meshStandardMaterial color="#2A2F37" roughness={0.91} metalness={0.04} />
      </mesh>

      {/* Solid outer edge lines */}
      <mesh position={[spec.minLateral + 0.14, 0.014, centerZ]} rotation={[-Math.PI / 2, 0, 0]}>
        <planeGeometry args={[0.16, length]} />
        <meshStandardMaterial
          color={innerEdgeSide === "left" ? "#D5A743" : "#DCE2EC"}
          roughness={0.72}
        />
      </mesh>
      <mesh position={[spec.maxLateral - 0.14, 0.014, centerZ]} rotation={[-Math.PI / 2, 0, 0]}>
        <planeGeometry args={[0.16, length]} />
        <meshStandardMaterial
          color={innerEdgeSide === "right" ? "#D5A743" : "#DCE2EC"}
          roughness={0.72}
        />
      </mesh>

      {/* Dashed white lane dividers matching observed multi-lane count */}
      {dividerXs.map((dx) =>
        dashPositions.map((dz) => (
          <mesh key={`hd-${dx.toFixed(2)}-${dz}`} position={[dx, 0.015, dz]} rotation={[-Math.PI / 2, 0, 0]}>
            <planeGeometry args={[0.14, 2.8]} />
            <meshStandardMaterial color="#C8D0DC" roughness={0.7} />
          </mesh>
        ))
      )}
    </group>
  );
}

/**
 * Calibrated divided-highway / longitudinal corridor renderer (inferred static geometry).
 * Matches real calibrated carriageway widths and lane markings with zero intrusive buildings
 * or crosswalks cutting across vehicle paths.
 */
export function CalibratedHighwayEnvironment({
  plan,
  showGrid,
}: CalibratedHighwayEnvironmentProps) {
  const { leftCarriageway, rightCarriageway, median, minZ, maxZ, lengthM, center } = plan;
  const centerZ = (minZ + maxZ) / 2;
  const outerMinX = leftCarriageway.minLateral;
  const outerMaxX = rightCarriageway ? rightCarriageway.maxLateral : leftCarriageway.maxLateral;
  const shoulderW = 2.0;

  const delineatorZs = useMemo(() => {
    const items: number[] = [];
    for (let z = minZ + 6; z <= maxZ - 6; z += 18) {
      items.push(z);
    }
    return items;
  }, [minZ, maxZ]);

  const gridSize = Math.max(100, Math.ceil(Math.max(outerMaxX - outerMinX + 40, lengthM + 20) / 10) * 10);

  return (
    <group>
      {/* Muted matte ground plane */}
      <mesh position={[center.x, -0.04, centerZ]} rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
        <planeGeometry args={[260, 280]} />
        <meshStandardMaterial color="#181C21" roughness={0.96} metalness={0.02} />
      </mesh>

      {/* Subtle grass/embankment verges outside shoulders (inspired by real overpass scene) */}
      <mesh position={[outerMinX - shoulderW - 9, -0.01, centerZ]} rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
        <planeGeometry args={[18, lengthM + 24]} />
        <meshStandardMaterial color="#212B23" roughness={0.96} />
      </mesh>
      <mesh position={[outerMaxX + shoulderW + 9, -0.01, centerZ]} rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
        <planeGeometry args={[18, lengthM + 24]} />
        <meshStandardMaterial color="#212B23" roughness={0.96} />
      </mesh>

      {/* Paved outer shoulders */}
      <mesh position={[outerMinX - shoulderW / 2, 0.002, centerZ]} rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
        <planeGeometry args={[shoulderW, lengthM]} />
        <meshStandardMaterial color="#21252C" roughness={0.94} />
      </mesh>
      <mesh position={[outerMaxX + shoulderW / 2, 0.002, centerZ]} rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
        <planeGeometry args={[shoulderW, lengthM]} />
        <meshStandardMaterial color="#21252C" roughness={0.94} />
      </mesh>

      {/* Calibrated carriageways */}
      <CarriagewayDeck
        spec={leftCarriageway}
        minZ={minZ}
        maxZ={maxZ}
        innerEdgeSide={rightCarriageway ? "right" : "none"}
      />
      {rightCarriageway && (
        <CarriagewayDeck
          spec={rightCarriageway}
          minZ={minZ}
          maxZ={maxZ}
          innerEdgeSide="left"
        />
      )}

      {/* Divided center median strip & low double guardrails */}
      {median && (
        <group>
          <mesh
            position={[(median.minLateral + median.maxLateral) / 2, 0.006, centerZ]}
            rotation={[-Math.PI / 2, 0, 0]}
            receiveShadow
          >
            <planeGeometry args={[median.maxLateral - median.minLateral, lengthM]} />
            <meshStandardMaterial color="#2A2E25" roughness={0.95} />
          </mesh>
          {/* Inner steel W-beam guardrails flanking the median */}
          {[median.minLateral + 0.65, median.maxLateral - 0.65].map((gx) => (
            <mesh key={`guard-${gx.toFixed(2)}`} position={[gx, 0.42, centerZ]} castShadow receiveShadow>
              <boxGeometry args={[0.24, 0.68, lengthM]} />
              <meshStandardMaterial color="#67717F" roughness={0.55} metalness={0.5} />
            </mesh>
          ))}
        </group>
      )}

      {/* Minimal roadside delineator posts well outside shoulders for visual speed & scale */}
      {delineatorZs.map((z) => (
        <group key={`delin-${z}`}>
          <mesh position={[outerMinX - shoulderW - 0.45, 0.48, z]} castShadow>
            <boxGeometry args={[0.14, 0.96, 0.14]} />
            <meshStandardMaterial color="#DCE2EC" roughness={0.6} />
          </mesh>
          <mesh position={[outerMaxX + shoulderW + 0.45, 0.48, z]} castShadow>
            <boxGeometry args={[0.14, 0.96, 0.14]} />
            <meshStandardMaterial color="#DCE2EC" roughness={0.6} />
          </mesh>
        </group>
      ))}

      {/* Subtle metric reference grid */}
      {showGrid && (
        <gridHelper
          args={[gridSize, Math.round(gridSize / 5), "#3A4250", "#222730"]}
          position={[center.x, 0.011, centerZ]}
        />
      )}
    </group>
  );
}
