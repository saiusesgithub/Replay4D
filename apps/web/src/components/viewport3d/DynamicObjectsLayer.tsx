"use client";

import { Html, Line } from "@react-three/drei";
import { useFrame } from "@react-three/fiber";
import { useMemo, useRef, useState } from "react";
import type { Group, Mesh } from "three";
import type { InterpolationPolicy, WorldObject } from "@replay4d/contracts";
import { evaluateWorldObjectAtTime } from "@/lib/interpolation";
import { playbackClock, useWorkstationStore } from "@/store/workstationStore";
import { resolveObjectColor, WorldObjectMesh } from "./ProceduralAssets";

interface DynamicObjectsLayerProps {
  objects: WorldObject[];
  policy: InterpolationPolicy;
  hiddenIds: string[];
  selectedId: string | null;
  showTrails: boolean;
  showUncertainty: boolean;
  showLabels: boolean;
  onSelect: (id: string) => void;
  onHover: (id: string | null) => void;
}

function TrackedObjectActor({
  obj,
  policy,
  isSelected,
  showTrails,
  showUncertainty,
  showLabels,
  onSelect,
  onHover,
}: {
  obj: WorldObject;
  policy: InterpolationPolicy;
  isSelected: boolean;
  showTrails: boolean;
  showUncertainty: boolean;
  showLabels: boolean;
  onSelect: (id: string) => void;
  onHover: (id: string | null) => void;
}) {
  const rootRef = useRef<Group | null>(null);
  const uncertaintyRef = useRef<Mesh | null>(null);
  const legLeftRef = useRef<Group | null>(null);
  const legRightRef = useRef<Group | null>(null);
  const armLeftRef = useRef<Group | null>(null);
  const armRightRef = useRef<Group | null>(null);
  const stridePhaseRef = useRef<number>(0);

  const [isBridged, setIsBridged] = useState(false);
  const [liveVisible, setLiveVisible] = useState(true);
  const [liveSpeed, setLiveSpeed] = useState(0);
  const lastModeRef = useRef<string>("observed");
  const lastVisRef = useRef<boolean>(true);
  const lastSpeedUiRef = useRef<number>(0);

  const color = useMemo(() => resolveObjectColor(obj), [obj]);

  const trailSegments = useMemo(() => {
    const segments: Array<{
      points: [number, number, number][];
      bridged: boolean;
    }> = [];
    if (obj.samples.length < 2) return segments;

    let currentBridged = obj.samples[0].interpolation_mode === "bridged_occlusion";
    let currentPts: [number, number, number][] = [
      [obj.samples[0].position.x, 0.045, obj.samples[0].position.z],
    ];

    for (let i = 1; i < obj.samples.length; i++) {
      const s = obj.samples[i];
      const segBridged = s.interpolation_mode === "bridged_occlusion";
      const pt: [number, number, number] = [s.position.x, 0.045, s.position.z];
      if (segBridged !== currentBridged && currentPts.length >= 1) {
        currentPts.push(pt);
        segments.push({ points: currentPts, bridged: currentBridged });
        currentBridged = segBridged;
        currentPts = [pt];
      } else {
        currentPts.push(pt);
      }
    }
    if (currentPts.length >= 2) {
      segments.push({ points: currentPts, bridged: currentBridged });
    }
    return segments;
  }, [obj.samples]);

  useFrame((_, delta) => {
    const root = rootRef.current;
    if (!root) return;

    const evaluated = evaluateWorldObjectAtTime(obj, playbackClock.currentTimeS, policy);
    root.visible = evaluated.visible;

    if (evaluated.visible !== lastVisRef.current) {
      lastVisRef.current = evaluated.visible;
      setLiveVisible(evaluated.visible);
    }

    if (!evaluated.visible) return;

    root.position.set(evaluated.position.x, 0, evaluated.position.z);
    root.rotation.y = evaluated.yaw_rad;

    if (uncertaintyRef.current && evaluated.position_uncertainty_m !== null) {
      const r = evaluated.position_uncertainty_m;
      uncertaintyRef.current.scale.set(r, r, 1);
    }

    // Subtle articulated walking gait for pedestrians proportional to speed
    if (obj.class_name === "person") {
      if (evaluated.speed_mps > 0.1) {
        stridePhaseRef.current += delta * evaluated.speed_mps * 4.5;
      }
      const swing = Math.sin(stridePhaseRef.current) * Math.min(0.5, evaluated.speed_mps * 0.35);
      if (legLeftRef.current) legLeftRef.current.rotation.x = swing;
      if (legRightRef.current) legRightRef.current.rotation.x = -swing;
      if (armLeftRef.current) armLeftRef.current.rotation.x = -swing * 0.7;
      if (armRightRef.current) armRightRef.current.rotation.x = swing * 0.7;
    }

    const bridgedNow = evaluated.interpolation_mode === "bridged_occlusion";
    if (evaluated.interpolation_mode !== lastModeRef.current) {
      lastModeRef.current = evaluated.interpolation_mode;
      setIsBridged(bridgedNow);
    }

    const now = performance.now();
    if (now - lastSpeedUiRef.current > 200) {
      lastSpeedUiRef.current = now;
      setLiveSpeed(evaluated.speed_mps);
    }
  });

  const baseRadius = Math.max(obj.dimensions_m.length_m, obj.dimensions_m.width_m) * 0.58;
  const opacity = isBridged ? 0.48 : 1;

  return (
    <group>
      {/* Trajectory path spline */}
      {showTrails &&
        trailSegments.map((seg, i) => (
          <Line
            key={`${obj.object_id}-trail-${i}`}
            points={seg.points}
            color={seg.bridged ? "#E59B2C" : isSelected ? "#38BDF8" : color}
            lineWidth={isSelected ? 2.6 : 1.4}
            dashed={seg.bridged}
            dashSize={0.55}
            gapSize={0.35}
            transparent
            opacity={isSelected ? 0.92 : seg.bridged ? 0.72 : 0.42}
          />
        ))}

      {/* Moving 3D object actor */}
      <group
        ref={rootRef}
        onClick={(e) => {
          e.stopPropagation();
          onSelect(obj.object_id);
        }}
        onPointerOver={(e) => {
          e.stopPropagation();
          document.body.style.cursor = "pointer";
          onHover(obj.object_id);
        }}
        onPointerOut={() => {
          document.body.style.cursor = "auto";
          onHover(null);
        }}
      >
        <WorldObjectMesh
          obj={obj}
          bodyColor={color}
          opacity={opacity}
          transparent={isBridged}
          limbLeftRef={legLeftRef}
          limbRightRef={legRightRef}
          armLeftRef={armLeftRef}
          armRightRef={armRightRef}
        />

        {/* Selected cyan ground ring */}
        {isSelected && (
          <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.03, 0]}>
            <ringGeometry args={[baseRadius, baseRadius + 0.16, 36]} />
            <meshBasicMaterial color="#38BDF8" transparent opacity={0.95} />
          </mesh>
        )}

        {/* Occlusion-bridged amber indicator ring */}
        {isBridged && (
          <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.028, 0]}>
            <ringGeometry args={[baseRadius + 0.22, baseRadius + 0.34, 24]} />
            <meshBasicMaterial color="#E59B2C" transparent opacity={0.85} />
          </mesh>
        )}

        {/* Dynamic positional uncertainty ellipse scaled by position_uncertainty_m */}
        {showUncertainty && (isSelected || isBridged) && (
          <mesh ref={uncertaintyRef} rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.022, 0]}>
            <circleGeometry args={[1, 32]} />
            <meshBasicMaterial
              color={isBridged ? "#E59B2C" : "#38BDF8"}
              transparent
              opacity={isBridged ? 0.22 : 0.14}
              depthWrite={false}
            />
          </mesh>
        )}

        {/* Compact fixed-size floating callout label (never blows up when zooming close) */}
        {showLabels && liveVisible && (
          <Html
            position={[0, obj.dimensions_m.height_m + 0.55, 0]}
            center
            zIndexRange={[1, 0]}
            style={{ pointerEvents: "none" }}
          >
            <div
              className="font-mono-tabular whitespace-nowrap border px-1.5 py-0.5 text-[10px] leading-none"
              style={{
                backgroundColor: isSelected ? "rgba(14, 165, 233, 0.24)" : "rgba(17, 18, 20, 0.84)",
                borderColor: isSelected
                  ? "#38BDF8"
                  : isBridged
                    ? "#E59B2C"
                    : "rgba(148, 163, 184, 0.35)",
                color: isSelected ? "#E0F2FE" : isBridged ? "#FCD34D" : "#DCE2EC",
              }}
            >
              {obj.display_label} · {liveSpeed.toFixed(1)} m/s
              {isBridged ? " · bridged" : ""}
            </div>
          </Html>
        )}
      </group>
    </group>
  );
}

export function DynamicObjectsLayer({
  objects,
  policy,
  hiddenIds,
  selectedId,
  showTrails,
  showUncertainty,
  showLabels,
  onSelect,
  onHover,
}: DynamicObjectsLayerProps) {
  const hiddenSet = useMemo(() => new Set(hiddenIds), [hiddenIds]);

  return (
    <group>
      {objects
        .filter((obj) => !hiddenSet.has(obj.object_id))
        .map((obj) => (
          <TrackedObjectActor
            key={obj.object_id}
            obj={obj}
            policy={policy}
            isSelected={obj.object_id === selectedId}
            showTrails={showTrails}
            showUncertainty={showUncertainty}
            showLabels={showLabels}
            onSelect={onSelect}
            onHover={onHover}
          />
        ))}
    </group>
  );
}
