"use client";

import { Html, Line } from "@react-three/drei";
import { useMemo } from "react";
import type { CameraConfig } from "@replay4d/contracts";

interface CameraFrustumsProps {
  cameras: CameraConfig[];
  activeCameraId: string | null;
  visible: boolean;
  onSelectCamera: (cameraId: string) => void;
}

function FrustumGizmo({
  camera,
  isActive,
  onClick,
}: {
  camera: CameraConfig;
  isActive: boolean;
  onClick: () => void;
}) {
  const pose = camera.calibration.estimated_pose;

  const frustumLines = useMemo(() => {
    if (!pose) return [];
    const dist = 6.5;
    const fovRad = (pose.fov_vertical_deg * Math.PI) / 180;
    const halfH = Math.tan(fovRad / 2) * dist * 0.45;
    const halfW = halfH * 1.6;
    // Camera looks toward intersection center (0, 0, 0) in local gizmo space
    const c: [number, number, number] = [0, 0, 0];
    const tl: [number, number, number] = [-halfW, halfH, -dist];
    const tr: [number, number, number] = [halfW, halfH, -dist];
    const br: [number, number, number] = [halfW, -halfH, -dist];
    const bl: [number, number, number] = [-halfW, -halfH, -dist];
    return [
      [c, tl],
      [c, tr],
      [c, br],
      [c, bl],
      [tl, tr],
      [tr, br],
      [br, bl],
      [bl, tl],
    ] as [number, number, number][][];
  }, [pose]);

  if (!pose || pose.provenance === "unavailable") return null;

  const accent = isActive ? "#38BDF8" : "#64748B";

  return (
    <group
      position={[pose.position_m.x, pose.position_m.y, pose.position_m.z]}
      rotation={[pose.rotation_euler_rad.x, pose.rotation_euler_rad.y, pose.rotation_euler_rad.z]}
      onClick={(e) => {
        e.stopPropagation();
        onClick();
      }}
    >
      {/* Camera housing body */}
      <mesh>
        <boxGeometry args={[0.7, 0.48, 1.0]} />
        <meshStandardMaterial color={isActive ? "#0EA5E9" : "#475569"} roughness={0.45} metalness={0.5} />
      </mesh>
      {/* Wireframe pyramid */}
      {frustumLines.map((pts, idx) => (
        <Line key={idx} points={pts} color={accent} lineWidth={isActive ? 1.8 : 1.0} transparent opacity={isActive ? 0.85 : 0.45} />
      ))}
      <Html position={[0, 0.75, 0]} center zIndexRange={[1, 0]} style={{ pointerEvents: "none" }}>
        <div
          className="font-mono-tabular whitespace-nowrap border px-1.5 py-0.5 text-[10px] leading-none"
          style={{
            backgroundColor: "rgba(17, 18, 20, 0.85)",
            borderColor: accent,
            color: isActive ? "#E0F2FE" : "#CBD5E1",
          }}
        >
          {camera.role === "primary" ? "Cam A" : "Cam B"} · est. pose
        </div>
      </Html>
    </group>
  );
}

export function CameraFrustums({
  cameras,
  activeCameraId,
  visible,
  onSelectCamera,
}: CameraFrustumsProps) {
  if (!visible) return null;
  return (
    <group>
      {cameras.map((cam) => (
        <FrustumGizmo
          key={cam.camera_id}
          camera={cam}
          isActive={cam.camera_id === activeCameraId}
          onClick={() => onSelectCamera(cam.camera_id)}
        />
      ))}
    </group>
  );
}
