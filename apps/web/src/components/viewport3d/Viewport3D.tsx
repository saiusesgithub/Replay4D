"use client";

import { Canvas } from "@react-three/fiber";
import { useMemo, useRef } from "react";
import { formatTimecode } from "@/lib/interpolation";
import { deriveSceneRenderPlan } from "@/lib/sceneLayout";
import {
  type CameraPreset,
  type OverlayVisibility,
  useWorkstationStore,
} from "@/store/workstationStore";
import { CalibratedHighwayEnvironment } from "./CalibratedHighwayEnvironment";
import { CameraFrustums } from "./CameraFrustums";
import { DynamicObjectsLayer } from "./DynamicObjectsLayer";
import { IntersectionEnvironment } from "./IntersectionEnvironment";
import {
  type ProjectedLabelEntry,
  ViewportLabelsDOM,
  ViewportLabelsProjector,
} from "./ProjectedLabels";
import { CameraRigController, PlaybackTicker, SceneLighting } from "./SceneRig";

const PRESETS: Array<{ id: CameraPreset; label: string }> = [
  { id: "orbit", label: "Orbit" },
  { id: "top", label: "Top" },
  { id: "perspective", label: "Persp" },
  { id: "follow", label: "Follow" },
];

const OVERLAY_BUTTONS: Array<{ key: keyof OverlayVisibility; label: string }> = [
  { key: "trails", label: "Trails" },
  { key: "uncertainty", label: "Uncertainty" },
  { key: "labels", label: "Labels" },
  { key: "frustums", label: "Frustums" },
  { key: "grid", label: "Grid" },
];

export function Viewport3D() {
  const bundle = useWorkstationStore((s) => s.bundle);
  const currentTimeS = useWorkstationStore((s) => s.currentTimeS);
  const cameraPreset = useWorkstationStore((s) => s.cameraPreset);
  const activePovCameraId = useWorkstationStore((s) => s.activePovCameraId);
  const activeCameraId = useWorkstationStore((s) => s.activeCameraId);
  const selectedObjectId = useWorkstationStore((s) => s.selectedObjectId);
  const hiddenObjectIds = useWorkstationStore((s) => s.hiddenObjectIds);
  const overlays = useWorkstationStore((s) => s.overlays);
  const setCameraPreset = useWorkstationStore((s) => s.setCameraPreset);
  const setActiveCameraId = useWorkstationStore((s) => s.setActiveCameraId);
  const selectObject = useWorkstationStore((s) => s.selectObject);
  const setHoveredObject = useWorkstationStore((s) => s.setHoveredObject);
  const toggleOverlay = useWorkstationStore((s) => s.toggleOverlay);

  const labelRefs = useRef<Map<string, ProjectedLabelEntry>>(new Map());
  const renderPlan = useMemo(() => deriveSceneRenderPlan(bundle), [bundle]);
  const isHighway = renderPlan.kind === "calibrated_highway";
  const isGeminiRefined = renderPlan.geometrySource === "gemini_refined";
  const projectId = bundle.project.project_id;

  return (
    <div className="relative h-full w-full select-none overflow-hidden bg-[#14171D]">
      <Canvas
        shadows
        dpr={[1, 1.5]}
        camera={{ position: [-11, 21, 27], fov: 42, near: 0.2, far: 400 }}
        onPointerMissed={() => selectObject(null)}
        gl={{ antialias: true, powerPreference: "high-performance" }}
      >
        <SceneLighting
          isWideCorridor={isHighway}
          lightingPreset={bundle.static_scene.lighting_preset}
        />
        <PlaybackTicker />
        <CameraRigController renderPlan={renderPlan} />
        {renderPlan.kind === "calibrated_highway" ? (
          <CalibratedHighwayEnvironment plan={renderPlan} showGrid={overlays.grid} />
        ) : (
          <IntersectionEnvironment staticScene={bundle.static_scene} showGrid={overlays.grid} />
        )}
        <DynamicObjectsLayer
          projectId={projectId}
          objects={bundle.world_objects}
          policy={bundle.timeline.interpolation_policy}
          hiddenIds={hiddenObjectIds}
          selectedId={selectedObjectId}
          showTrails={overlays.trails}
          showUncertainty={overlays.uncertainty}
          onSelect={selectObject}
          onHover={setHoveredObject}
        />
        <CameraFrustums
          projectId={projectId}
          cameras={bundle.cameras}
          activeCameraId={activeCameraId}
          visible={overlays.frustums}
          onSelectCamera={(camId) => {
            setActiveCameraId(camId);
            setCameraPreset("camera_pov", camId);
          }}
        />
        <ViewportLabelsProjector
          projectId={projectId}
          objects={bundle.world_objects}
          cameras={bundle.cameras}
          policy={bundle.timeline.interpolation_policy}
          hiddenIds={hiddenObjectIds}
          showLabels={overlays.labels}
          showFrustums={overlays.frustums}
          labelRefs={labelRefs}
        />
      </Canvas>

      {/* Single-root React DOM overlay for projected 3D labels */}
      <ViewportLabelsDOM
        projectId={projectId}
        objects={bundle.world_objects}
        cameras={bundle.cameras}
        hiddenIds={hiddenObjectIds}
        selectedId={selectedObjectId}
        activeCameraId={activeCameraId}
        showLabels={overlays.labels}
        showFrustums={overlays.frustums}
        labelRefs={labelRefs}
      />

      {/* Top HUD row (flex-wrap avoids overlap at narrow viewport widths) */}
      <div className="pointer-events-none absolute top-2.5 right-2.5 left-2.5 z-20 flex flex-wrap items-center justify-between gap-2">
        <div
          className="border px-2 py-1 font-mono-tabular text-[11px]"
          style={{
            backgroundColor: "rgba(17, 18, 20, 0.84)",
            borderColor: "var(--border-hairline)",
            color: "var(--text-muted)",
          }}
        >
          <span style={{ color: "var(--text-primary)" }}>{formatTimecode(currentTimeS)}</span>
          {" · "}
          <span>{bundle.project.coordinate_system}</span>
          {" · "}
          <span>{bundle.world_objects.length} tracks</span>
          {!bundle.project.is_synthetic && (
            <>
              {" · "}
              <span style={{ color: isGeminiRefined ? "#E59B2C" : "#94A3B8" }}>
                {renderPlan.label}
              </span>
            </>
          )}
        </div>

        <div
          className="pointer-events-auto flex items-center border"
          style={{
            backgroundColor: "rgba(17, 18, 20, 0.86)",
            borderColor: "var(--border-hairline)",
          }}
        >
          {OVERLAY_BUTTONS.map((btn) => {
            const active = overlays[btn.key];
            return (
              <button
                key={btn.key}
                type="button"
                onClick={() => toggleOverlay(btn.key)}
                aria-pressed={active}
                className="cursor-pointer border-r px-2 py-1 text-[11px] font-medium last:border-r-0"
                style={{
                  borderColor: "var(--border-hairline)",
                  backgroundColor: active ? "rgba(56, 189, 248, 0.14)" : "transparent",
                  color: active ? "#7DD3FC" : "var(--text-muted)",
                  transition: "background-color 140ms cubic-bezier(0.22, 1, 0.36, 1), color 140ms cubic-bezier(0.22, 1, 0.36, 1)",
                }}
              >
                {btn.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Bottom-left camera preset segmented bar */}
      <div
        className="absolute bottom-2.5 left-2.5 z-20 flex items-center border"
        style={{
          backgroundColor: "rgba(17, 18, 20, 0.82)",
          borderColor: "var(--border-hairline)",
        }}
      >
        {PRESETS.map((preset) => {
          const active = cameraPreset === preset.id;
          return (
            <button
              key={preset.id}
              type="button"
              onClick={() => setCameraPreset(preset.id)}
              aria-pressed={active}
              className="cursor-pointer border-r px-2.5 py-1 text-[11px] font-medium"
              style={{
                borderColor: "var(--border-hairline)",
                backgroundColor: active ? "rgba(56, 189, 248, 0.18)" : "transparent",
                color: active ? "#E0F2FE" : "var(--text-muted)",
                transition: "background-color 140ms cubic-bezier(0.22, 1, 0.36, 1), color 140ms cubic-bezier(0.22, 1, 0.36, 1)",
              }}
            >
              {preset.label}
            </button>
          );
        })}
        {bundle.cameras.map((cam, idx) => {
          const active = cameraPreset === "camera_pov" && activePovCameraId === cam.camera_id;
          const hasPose = Boolean(cam.calibration.estimated_pose && cam.calibration.estimated_pose.provenance !== "unavailable");
          return (
            <button
              key={cam.camera_id}
              type="button"
              disabled={!hasPose}
              onClick={() => {
                setActiveCameraId(cam.camera_id);
                setCameraPreset("camera_pov", cam.camera_id);
              }}
              aria-pressed={active}
              className="cursor-pointer border-r px-2.5 py-1 text-[11px] font-medium last:border-r-0 disabled:cursor-not-allowed disabled:opacity-40"
              style={{
                borderColor: "var(--border-hairline)",
                backgroundColor: active ? "rgba(56, 189, 248, 0.18)" : "transparent",
                color: active ? "#E0F2FE" : "var(--text-muted)",
                transition: "background-color 140ms cubic-bezier(0.22, 1, 0.36, 1), color 140ms cubic-bezier(0.22, 1, 0.36, 1)",
              }}
            >
              {idx === 0 ? "Cam A" : `Cam ${String.fromCharCode(65 + idx)}`}
            </button>
          );
        })}
      </div>
    </div>
  );
}
