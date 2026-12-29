"use client";

import type { WorldObject } from "@replay4d/contracts";
import type { RefObject } from "react";
import type { Group } from "three";

interface AssetMeshProps {
  obj: WorldObject;
  bodyColor: string;
  opacity: number;
  transparent: boolean;
  limbLeftRef?: RefObject<Group | null>;
  limbRightRef?: RefObject<Group | null>;
  armLeftRef?: RefObject<Group | null>;
  armRightRef?: RefObject<Group | null>;
}

const DEFAULT_CLASS_COLORS: Record<string, string> = {
  car: "#8B95A5",
  truck: "#D6DCE4",
  bus: "#D9A441",
  motorcycle: "#B83B3B",
  bicycle: "#4C9AFF",
  person: "#D97742",
  unknown_dynamic: "#7C8798",
};

export function resolveObjectColor(obj: WorldObject): string {
  return obj.dominant_color_hex ?? DEFAULT_CLASS_COLORS[obj.class_name] ?? "#8B95A5";
}

function Wheel({
  position,
  radius,
  width,
  opacity,
  transparent,
}: {
  position: [number, number, number];
  radius: number;
  width: number;
  opacity: number;
  transparent: boolean;
}) {
  return (
    <group position={position} rotation={[0, 0, Math.PI / 2]}>
      <mesh castShadow>
        <cylinderGeometry args={[radius, radius, width, 14]} />
        <meshStandardMaterial
          color="#17191D"
          roughness={0.88}
          opacity={opacity}
          transparent={transparent}
        />
      </mesh>
      <mesh>
        <cylinderGeometry args={[radius * 0.56, radius * 0.56, width + 0.02, 10]} />
        <meshStandardMaterial
          color="#9CA6B5"
          roughness={0.35}
          metalness={0.75}
          opacity={opacity}
          transparent={transparent}
        />
      </mesh>
    </group>
  );
}

/**
 * Car mesh facing +Z (matching yaw_rad = atan2(vx, vz) and Three.js rotation.y).
 */
export function CarMesh({ obj, bodyColor, opacity, transparent }: AssetMeshProps) {
  const { length_m: L, width_m: W, height_m: H } = obj.dimensions_m;
  const isSuv = obj.subtype?.toLowerCase().includes("suv") ?? H >= 1.62;
  const wheelR = isSuv ? 0.36 : 0.33;
  const chassisH = isSuv ? H * 0.44 : H * 0.42;
  const chassisY = wheelR + chassisH / 2 - 0.05;
  const cabinH = isSuv ? H * 0.4 : H * 0.36;
  const cabinL = isSuv ? L * 0.64 : L * 0.52;
  const cabinZ = isSuv ? -L * 0.08 : -L * 0.05;
  const cabinY = chassisY + chassisH / 2 + cabinH / 2 - 0.04;

  return (
    <group>
      {/* Lower body hull */}
      <mesh position={[0, chassisY, 0]} castShadow receiveShadow>
        <boxGeometry args={[W, chassisH, L]} />
        <meshStandardMaterial
          color={bodyColor}
          roughness={0.34}
          metalness={0.48}
          opacity={opacity}
          transparent={transparent}
        />
      </mesh>
      {/* Tapered front hood lip */}
      <mesh position={[0, chassisY + 0.03, L * 0.33]} castShadow>
        <boxGeometry args={[W * 0.96, chassisH * 0.65, L * 0.32]} />
        <meshStandardMaterial
          color={bodyColor}
          roughness={0.32}
          metalness={0.5}
          opacity={opacity}
          transparent={transparent}
        />
      </mesh>
      {/* Rounded cabin roof */}
      <mesh position={[0, cabinY, cabinZ]} castShadow>
        <boxGeometry args={[W * 0.86, cabinH, cabinL]} />
        <meshStandardMaterial
          color={bodyColor}
          roughness={0.36}
          metalness={0.42}
          opacity={opacity}
          transparent={transparent}
        />
      </mesh>
      {/* Window glass wrap */}
      <mesh position={[0, cabinY - 0.03, cabinZ]}>
        <boxGeometry args={[W * 0.885, cabinH * 0.66, cabinL * 1.015]} />
        <meshStandardMaterial
          color="#1A2634"
          roughness={0.14}
          metalness={0.78}
          opacity={opacity}
          transparent={transparent}
        />
      </mesh>
      {/* Front bumper */}
      <mesh position={[0, wheelR + 0.08, L / 2 + 0.02]}>
        <boxGeometry args={[W * 0.94, 0.18, 0.08]} />
        <meshStandardMaterial
          color="#23272E"
          roughness={0.75}
          opacity={opacity}
          transparent={transparent}
        />
      </mesh>
      {/* Headlights (+Z front) */}
      {[-W * 0.34, W * 0.34].map((x) => (
        <mesh key={`hl-${x}`} position={[x, chassisY + 0.06, L / 2 + 0.015]}>
          <boxGeometry args={[W * 0.2, 0.12, 0.05]} />
          <meshStandardMaterial
            color="#FFF5D6"
            emissive="#FFE8A3"
            emissiveIntensity={1.1}
            opacity={opacity}
            transparent={transparent}
          />
        </mesh>
      ))}
      {/* Taillights (-Z rear) */}
      {[-W * 0.34, W * 0.34].map((x) => (
        <mesh key={`tl-${x}`} position={[x, chassisY + 0.08, -L / 2 - 0.015]}>
          <boxGeometry args={[W * 0.22, 0.12, 0.05]} />
          <meshStandardMaterial
            color="#E05252"
            emissive="#C82828"
            emissiveIntensity={0.85}
            opacity={opacity}
            transparent={transparent}
          />
        </mesh>
      ))}
      {/* 4 Wheels */}
      <Wheel position={[-W * 0.49, wheelR, L * 0.3]} radius={wheelR} width={0.24} opacity={opacity} transparent={transparent} />
      <Wheel position={[W * 0.49, wheelR, L * 0.3]} radius={wheelR} width={0.24} opacity={opacity} transparent={transparent} />
      <Wheel position={[-W * 0.49, wheelR, -L * 0.3]} radius={wheelR} width={0.24} opacity={opacity} transparent={transparent} />
      <Wheel position={[W * 0.49, wheelR, -L * 0.3]} radius={wheelR} width={0.24} opacity={opacity} transparent={transparent} />
    </group>
  );
}

export function TruckMesh({ obj, bodyColor, opacity, transparent }: AssetMeshProps) {
  const { length_m: L, width_m: W, height_m: H } = obj.dimensions_m;
  const wheelR = 0.46;
  const cabL = L * 0.29;
  const cargoL = L * 0.68;

  return (
    <group>
      {/* Chassis frame */}
      <mesh position={[0, wheelR + 0.12, 0]} castShadow>
        <boxGeometry args={[W * 0.9, 0.24, L * 0.96]} />
        <meshStandardMaterial color="#252930" roughness={0.8} opacity={opacity} transparent={transparent} />
      </mesh>
      {/* Cargo box */}
      <mesh position={[0, wheelR + 0.22 + (H * 0.78) / 2, -L * 0.14]} castShadow receiveShadow>
        <boxGeometry args={[W, H * 0.78, cargoL]} />
        <meshStandardMaterial
          color={bodyColor}
          roughness={0.55}
          metalness={0.18}
          opacity={opacity}
          transparent={transparent}
        />
      </mesh>
      {/* Front cab */}
      <mesh position={[0, wheelR + 0.22 + (H * 0.56) / 2, L * 0.34]} castShadow receiveShadow>
        <boxGeometry args={[W * 0.92, H * 0.56, cabL]} />
        <meshStandardMaterial
          color="#C9CFD8"
          roughness={0.38}
          metalness={0.35}
          opacity={opacity}
          transparent={transparent}
        />
      </mesh>
      {/* Cab windshield */}
      <mesh position={[0, wheelR + 0.22 + H * 0.38, L * 0.34 + cabL * 0.51]}>
        <boxGeometry args={[W * 0.8, H * 0.24, 0.04]} />
        <meshStandardMaterial color="#182433" roughness={0.15} metalness={0.8} opacity={opacity} transparent={transparent} />
      </mesh>
      {/* Headlights */}
      {[-W * 0.33, W * 0.33].map((x) => (
        <mesh key={`thl-${x}`} position={[x, wheelR + 0.34, L * 0.49]}>
          <boxGeometry args={[0.32, 0.16, 0.05]} />
          <meshStandardMaterial color="#FFF5D6" emissive="#FFE8A3" emissiveIntensity={1.1} opacity={opacity} transparent={transparent} />
        </mesh>
      ))}
      {/* Taillights */}
      {[-W * 0.36, W * 0.36].map((x) => (
        <mesh key={`ttl-${x}`} position={[x, wheelR + 0.34, -L * 0.48]}>
          <boxGeometry args={[0.32, 0.14, 0.05]} />
          <meshStandardMaterial color="#E05252" emissive="#C82828" emissiveIntensity={0.85} opacity={opacity} transparent={transparent} />
        </mesh>
      ))}
      {/* Wheels */}
      <Wheel position={[-W * 0.49, wheelR, L * 0.32]} radius={wheelR} width={0.32} opacity={opacity} transparent={transparent} />
      <Wheel position={[W * 0.49, wheelR, L * 0.32]} radius={wheelR} width={0.32} opacity={opacity} transparent={transparent} />
      <Wheel position={[-W * 0.49, wheelR, -L * 0.28]} radius={wheelR} width={0.34} opacity={opacity} transparent={transparent} />
      <Wheel position={[W * 0.49, wheelR, -L * 0.28]} radius={wheelR} width={0.34} opacity={opacity} transparent={transparent} />
    </group>
  );
}

export function BusMesh({ obj, bodyColor, opacity, transparent }: AssetMeshProps) {
  const { length_m: L, width_m: W, height_m: H } = obj.dimensions_m;
  const wheelR = 0.48;
  const bodyH = H * 0.84;

  return (
    <group>
      <mesh position={[0, wheelR + bodyH / 2 - 0.1, 0]} castShadow receiveShadow>
        <boxGeometry args={[W, bodyH, L]} />
        <meshStandardMaterial color={bodyColor} roughness={0.4} metalness={0.28} opacity={opacity} transparent={transparent} />
      </mesh>
      {/* Window band */}
      <mesh position={[0, wheelR + bodyH * 0.62, 0]}>
        <boxGeometry args={[W + 0.03, bodyH * 0.32, L * 0.94]} />
        <meshStandardMaterial color="#182433" roughness={0.14} metalness={0.78} opacity={opacity} transparent={transparent} />
      </mesh>
      {/* Windshield */}
      <mesh position={[0, wheelR + bodyH * 0.58, L / 2 + 0.015]}>
        <boxGeometry args={[W * 0.88, bodyH * 0.42, 0.04]} />
        <meshStandardMaterial color="#182433" roughness={0.12} metalness={0.82} opacity={opacity} transparent={transparent} />
      </mesh>
      <Wheel position={[-W * 0.49, wheelR, L * 0.32]} radius={wheelR} width={0.3} opacity={opacity} transparent={transparent} />
      <Wheel position={[W * 0.49, wheelR, L * 0.32]} radius={wheelR} width={0.3} opacity={opacity} transparent={transparent} />
      <Wheel position={[-W * 0.49, wheelR, -L * 0.32]} radius={wheelR} width={0.3} opacity={opacity} transparent={transparent} />
      <Wheel position={[W * 0.49, wheelR, -L * 0.32]} radius={wheelR} width={0.3} opacity={opacity} transparent={transparent} />
    </group>
  );
}

export function TwoWheelerMesh({ obj, bodyColor, opacity, transparent }: AssetMeshProps) {
  const { length_m: L } = obj.dimensions_m;
  const wheelR = 0.31;
  return (
    <group>
      {/* Wheels */}
      <Wheel position={[0, wheelR, L * 0.34]} radius={wheelR} width={0.12} opacity={opacity} transparent={transparent} />
      <Wheel position={[0, wheelR, -L * 0.34]} radius={wheelR} width={0.14} opacity={opacity} transparent={transparent} />
      {/* Frame */}
      <mesh position={[0, wheelR + 0.24, 0]} castShadow>
        <boxGeometry args={[0.3, 0.38, L * 0.65]} />
        <meshStandardMaterial color={bodyColor} roughness={0.36} metalness={0.5} opacity={opacity} transparent={transparent} />
      </mesh>
      {/* Handlebars */}
      <mesh position={[0, wheelR + 0.62, L * 0.22]} rotation={[0, 0, Math.PI / 2]} castShadow>
        <cylinderGeometry args={[0.03, 0.03, 0.68, 6]} />
        <meshStandardMaterial color="#8E96A3" roughness={0.4} metalness={0.7} opacity={opacity} transparent={transparent} />
      </mesh>
      {/* Simplified rider silhouette */}
      <mesh position={[0, wheelR + 0.72, -0.1]} rotation={[0.25, 0, 0]} castShadow>
        <capsuleGeometry args={[0.17, 0.38, 4, 8]} />
        <meshStandardMaterial color="#2D333C" roughness={0.85} opacity={opacity} transparent={transparent} />
      </mesh>
      <mesh position={[0, wheelR + 1.18, 0.02]} castShadow>
        <sphereGeometry args={[0.16, 10, 10]} />
        <meshStandardMaterial color="#D6DAE2" roughness={0.35} opacity={opacity} transparent={transparent} />
      </mesh>
      {/* Headlight & taillight */}
      <mesh position={[0, wheelR + 0.52, L * 0.42]}>
        <sphereGeometry args={[0.07, 8, 8]} />
        <meshStandardMaterial color="#FFF5D6" emissive="#FFE8A3" emissiveIntensity={1.2} opacity={opacity} transparent={transparent} />
      </mesh>
      <mesh position={[0, wheelR + 0.4, -L * 0.42]}>
        <boxGeometry args={[0.14, 0.07, 0.04]} />
        <meshStandardMaterial color="#E05252" emissive="#C82828" emissiveIntensity={0.9} opacity={opacity} transparent={transparent} />
      </mesh>
    </group>
  );
}

export function PedestrianMesh({
  obj,
  bodyColor,
  opacity,
  transparent,
  limbLeftRef,
  limbRightRef,
  armLeftRef,
  armRightRef,
}: AssetMeshProps) {
  const H = obj.dimensions_m.height_m;
  const scale = H / 1.72;

  return (
    <group scale={[scale, scale, scale]}>
      {/* Head */}
      <mesh position={[0, 1.54, 0]} castShadow>
        <sphereGeometry args={[0.135, 10, 10]} />
        <meshStandardMaterial color="#D8B69A" roughness={0.78} opacity={opacity} transparent={transparent} />
      </mesh>
      {/* Torso */}
      <mesh position={[0, 1.12, 0]} castShadow>
        <capsuleGeometry args={[0.17, 0.34, 4, 8]} />
        <meshStandardMaterial color={bodyColor} roughness={0.82} opacity={opacity} transparent={transparent} />
      </mesh>
      {/* Arms pivoted at shoulders */}
      <group ref={armLeftRef} position={[-0.22, 1.32, 0]}>
        <mesh position={[0, -0.22, 0]} castShadow>
          <capsuleGeometry args={[0.055, 0.34, 4, 6]} />
          <meshStandardMaterial color={bodyColor} roughness={0.85} opacity={opacity} transparent={transparent} />
        </mesh>
      </group>
      <group ref={armRightRef} position={[0.22, 1.32, 0]}>
        <mesh position={[0, -0.22, 0]} castShadow>
          <capsuleGeometry args={[0.055, 0.34, 4, 6]} />
          <meshStandardMaterial color={bodyColor} roughness={0.85} opacity={opacity} transparent={transparent} />
        </mesh>
      </group>
      {/* Legs pivoted at hips */}
      <group ref={limbLeftRef} position={[-0.09, 0.82, 0]}>
        <mesh position={[0, -0.4, 0]} castShadow>
          <capsuleGeometry args={[0.068, 0.62, 4, 6]} />
          <meshStandardMaterial color="#2C3542" roughness={0.88} opacity={opacity} transparent={transparent} />
        </mesh>
      </group>
      <group ref={limbRightRef} position={[0.09, 0.82, 0]}>
        <mesh position={[0, -0.4, 0]} castShadow>
          <capsuleGeometry args={[0.068, 0.62, 4, 6]} />
          <meshStandardMaterial color="#2C3542" roughness={0.88} opacity={opacity} transparent={transparent} />
        </mesh>
      </group>
    </group>
  );
}

export function WorldObjectMesh(props: AssetMeshProps) {
  switch (props.obj.class_name) {
    case "truck":
      return <TruckMesh {...props} />;
    case "bus":
      return <BusMesh {...props} />;
    case "motorcycle":
    case "bicycle":
      return <TwoWheelerMesh {...props} />;
    case "person":
      return <PedestrianMesh {...props} />;
    default:
      return <CarMesh {...props} />;
  }
}
