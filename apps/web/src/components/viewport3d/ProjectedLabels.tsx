"use client";

import { useFrame } from "@react-three/fiber";
import type { MutableRefObject } from "react";
import { Vector3 } from "three";
import type { CameraConfig, InterpolationPolicy, WorldObject } from "@replay4d/contracts";
import { evaluateWorldObjectAtTime } from "@/lib/interpolation";
import { playbackClock } from "@/store/workstationStore";

export interface ProjectedLabelEntry {
  el: HTMLDivElement;
  textEl: HTMLSpanElement | null;
}

export type ProjectedLabelRefs = MutableRefObject<Map<string, ProjectedLabelEntry>>;

// Module-level scratch vectors to avoid per-frame GC allocations
const _worldPos = new Vector3();
const _camPos = new Vector3();
const _camDir = new Vector3();
const _delta = new Vector3();

function projectToScreen(
  x: number,
  y: number,
  z: number,
  camera: Parameters<Parameters<typeof useFrame>[0]>[0]["camera"],
  width: number,
  height: number
): { px: number; py: number; visible: boolean } {
  _worldPos.set(x, y, z);
  camera.getWorldPosition(_camPos);
  camera.getWorldDirection(_camDir);
  _delta.subVectors(_worldPos, _camPos);

  if (_delta.dot(_camDir) <= 0) {
    return { px: 0, py: 0, visible: false };
  }

  _worldPos.project(camera);
  if (_worldPos.z < -1 || _worldPos.z > 1) {
    return { px: 0, py: 0, visible: false };
  }

  const px = _worldPos.x * (width / 2) + width / 2;
  const py = -_worldPos.y * (height / 2) + height / 2;
  return { px, py, visible: true };
}

interface ViewportLabelsProjectorProps {
  projectId: string;
  objects: WorldObject[];
  cameras: CameraConfig[];
  policy: InterpolationPolicy;
  hiddenIds: string[];
  showLabels: boolean;
  showFrustums: boolean;
  labelRefs: ProjectedLabelRefs;
}

/**
 * Inside-Canvas projector that writes screen coordinates directly to sibling DOM nodes
 * managed by React's main root, avoiding Drei <Html>'s nested createRoot/removeChild race in React 19.
 */
export function ViewportLabelsProjector({
  projectId,
  objects,
  cameras,
  policy,
  hiddenIds,
  showLabels,
  showFrustums,
  labelRefs,
}: ViewportLabelsProjectorProps) {
  useFrame(({ camera, size }) => {
    const map = labelRefs.current;
    if (map.size === 0) return;

    camera.updateMatrixWorld();
    const hiddenSet = new Set(hiddenIds);

    if (showLabels) {
      for (const obj of objects) {
        const key = `${projectId}:obj:${obj.object_id}`;
        const entry = map.get(key);
        if (!entry) continue;

        if (hiddenSet.has(obj.object_id)) {
          entry.el.style.display = "none";
          continue;
        }

        const evaluated = evaluateWorldObjectAtTime(obj, playbackClock.currentTimeS, policy);
        if (!evaluated.visible) {
          entry.el.style.display = "none";
          continue;
        }

        const { px, py, visible } = projectToScreen(
          evaluated.position.x,
          obj.dimensions_m.height_m + 0.55,
          evaluated.position.z,
          camera,
          size.width,
          size.height
        );

        if (!visible) {
          entry.el.style.display = "none";
          continue;
        }

        entry.el.style.display = "block";
        entry.el.style.transform = `translate3d(${px.toFixed(1)}px, ${py.toFixed(1)}px, 0) translate(-50%, -50%)`;

        if (entry.textEl) {
          const isBridged = evaluated.interpolation_mode === "bridged_occlusion";
          entry.textEl.textContent = `${obj.display_label} · ${evaluated.speed_mps.toFixed(1)} m/s${isBridged ? " · bridged" : ""}`;
        }
      }
    }

    if (showFrustums) {
      for (const cam of cameras) {
        const pose = cam.calibration.estimated_pose;
        if (!pose || pose.provenance === "unavailable") continue;
        const key = `${projectId}:cam:${cam.camera_id}`;
        const entry = map.get(key);
        if (!entry) continue;

        const { px, py, visible } = projectToScreen(
          pose.position_m.x,
          pose.position_m.y + 0.75,
          pose.position_m.z,
          camera,
          size.width,
          size.height
        );

        if (!visible) {
          entry.el.style.display = "none";
          continue;
        }

        entry.el.style.display = "block";
        entry.el.style.transform = `translate3d(${px.toFixed(1)}px, ${py.toFixed(1)}px, 0) translate(-50%, -50%)`;
      }
    }
  });

  return null;
}

interface ViewportLabelsDOMProps {
  projectId: string;
  objects: WorldObject[];
  cameras: CameraConfig[];
  hiddenIds: string[];
  selectedId: string | null;
  activeCameraId: string | null;
  showLabels: boolean;
  showFrustums: boolean;
  labelRefs: ProjectedLabelRefs;
}

/**
 * React-owned sibling overlay for projected 3D labels (single React root).
 */
export function ViewportLabelsDOM({
  projectId,
  objects,
  cameras,
  hiddenIds,
  selectedId,
  activeCameraId,
  showLabels,
  showFrustums,
  labelRefs,
}: ViewportLabelsDOMProps) {
  const hiddenSet = new Set(hiddenIds);

  const registerEl = (key: string, el: HTMLDivElement | null) => {
    if (el) {
      const existing = labelRefs.current.get(key);
      labelRefs.current.set(key, { el, textEl: existing?.textEl ?? null });
    } else {
      labelRefs.current.delete(key);
    }
  };

  const registerTextEl = (key: string, textEl: HTMLSpanElement | null) => {
    const existing = labelRefs.current.get(key);
    if (existing) {
      existing.textEl = textEl;
    }
  };

  return (
    <div className="pointer-events-none absolute inset-0 z-10 overflow-hidden">
      {showLabels &&
        objects
          .filter((obj) => !hiddenSet.has(obj.object_id))
          .map((obj) => {
            const key = `${projectId}:obj:${obj.object_id}`;
            const isSelected = obj.object_id === selectedId;
            return (
              <div
                key={key}
                ref={(el) => registerEl(key, el)}
                className="font-mono-tabular whitespace-nowrap border px-1.5 py-0.5 text-[10px] leading-none"
                style={{
                  display: "none",
                  position: "absolute",
                  top: 0,
                  left: 0,
                  backgroundColor: isSelected
                    ? "rgba(14, 165, 233, 0.24)"
                    : "rgba(17, 18, 20, 0.84)",
                  borderColor: isSelected ? "#38BDF8" : "rgba(148, 163, 184, 0.35)",
                  color: isSelected ? "#E0F2FE" : "#DCE2EC",
                  willChange: "transform",
                }}
              >
                <span ref={(el) => registerTextEl(key, el)}>{obj.display_label}</span>
              </div>
            );
          })}

      {showFrustums &&
        cameras
          .filter(
            (cam) =>
              cam.calibration.estimated_pose &&
              cam.calibration.estimated_pose.provenance !== "unavailable"
          )
          .map((cam) => {
            const key = `${projectId}:cam:${cam.camera_id}`;
            const isActive = cam.camera_id === activeCameraId;
            const accent = isActive ? "#38BDF8" : "#64748B";
            return (
              <div
                key={key}
                ref={(el) => registerEl(key, el)}
                className="font-mono-tabular whitespace-nowrap border px-1.5 py-0.5 text-[10px] leading-none"
                style={{
                  display: "none",
                  position: "absolute",
                  top: 0,
                  left: 0,
                  backgroundColor: "rgba(17, 18, 20, 0.85)",
                  borderColor: accent,
                  color: isActive ? "#E0F2FE" : "#CBD5E1",
                  willChange: "transform",
                }}
              >
                {cam.role === "primary" ? "Cam A" : "Cam B"} · est. pose
              </div>
            );
          })}
    </div>
  );
}
