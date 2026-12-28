"use client";

import {
  Bike,
  Bus,
  Camera,
  Car,
  Eye,
  EyeOff,
  MapPin,
  PersonStanding,
  Truck,
} from "lucide-react";
import type { WorldObject } from "@replay4d/contracts";
import { evaluateWorldObjectAtTime } from "@/lib/interpolation";
import { deriveSceneRenderPlan } from "@/lib/sceneLayout";
import { useWorkstationStore } from "@/store/workstationStore";

function ObjectIcon({ className }: { className: WorldObject["class_name"] }) {
  switch (className) {
    case "truck":
      return <Truck className="h-3.5 w-3.5 shrink-0 text-[#97A0AD]" />;
    case "bus":
      return <Bus className="h-3.5 w-3.5 shrink-0 text-[#97A0AD]" />;
    case "motorcycle":
    case "bicycle":
      return <Bike className="h-3.5 w-3.5 shrink-0 text-[#97A0AD]" />;
    case "person":
      return <PersonStanding className="h-3.5 w-3.5 shrink-0 text-[#97A0AD]" />;
    default:
      return <Car className="h-3.5 w-3.5 shrink-0 text-[#97A0AD]" />;
  }
}

export function LeftOutlinerPanel() {
  const bundle = useWorkstationStore((s) => s.bundle);
  const currentTimeS = useWorkstationStore((s) => s.currentTimeS);
  const selectedObjectId = useWorkstationStore((s) => s.selectedObjectId);
  const hiddenObjectIds = useWorkstationStore((s) => s.hiddenObjectIds);
  const activeCameraId = useWorkstationStore((s) => s.activeCameraId);
  const selectObject = useWorkstationStore((s) => s.selectObject);
  const focusSelectedObject = useWorkstationStore((s) => s.focusSelectedObject);
  const toggleObjectVisibility = useWorkstationStore((s) => s.toggleObjectVisibility);
  const setActiveCameraId = useWorkstationStore((s) => s.setActiveCameraId);
  const setCameraPreset = useWorkstationStore((s) => s.setCameraPreset);
  const setRightTab = useWorkstationStore((s) => s.setRightTab);
  const localPreviews = useWorkstationStore((s) => s.localPreviews);

  const vehicles = bundle.world_objects.filter((o) => o.class_name !== "person");
  const pedestrians = bundle.world_objects.filter((o) => o.class_name === "person");
  const hiddenSet = new Set(hiddenObjectIds);
  const renderPlan = deriveSceneRenderPlan(bundle);
  const sceneSummary =
    renderPlan.kind === "calibrated_highway" || renderPlan.geometrySource === "gemini_refined"
      ? renderPlan.label
      : `${bundle.static_scene.road_arms.length} road arms · Y = 0.0m`;

  const renderObjectRow = (obj: WorldObject) => {
    const selected = obj.object_id === selectedObjectId;
    const hidden = hiddenSet.has(obj.object_id);
    const evaluated = evaluateWorldObjectAtTime(
      obj,
      currentTimeS,
      bundle.timeline.interpolation_policy
    );
    const dotColor = !evaluated.visible
      ? "#4B5563"
      : evaluated.interpolation_mode === "bridged_occlusion"
        ? "#E59B2C"
        : "#3BB273";

    return (
      <div
        key={obj.object_id}
        className="flex items-center gap-1.5 border-l-2 px-2 py-1 text-[12px]"
        style={{
          borderLeftColor: selected ? "#38BDF8" : "transparent",
          backgroundColor: selected ? "rgba(56, 189, 248, 0.12)" : "transparent",
          opacity: hidden ? 0.48 : 1,
        }}
      >
        <span
          className="h-1.5 w-1.5 shrink-0 rounded-full"
          style={{ backgroundColor: dotColor }}
          title={evaluated.visible ? evaluated.interpolation_mode : "unavailable at playhead"}
        />
        <button
          type="button"
          onClick={() => selectObject(obj.object_id)}
          onDoubleClick={() => {
            selectObject(obj.object_id);
            focusSelectedObject();
          }}
          className="flex min-w-0 flex-1 cursor-pointer items-center gap-1.5 text-left"
          title="Click to select, double-click to follow in 3D"
        >
          <ObjectIcon className={obj.class_name} />
          <span
            className="truncate"
            style={{ color: selected ? "#E0F2FE" : "#DCE2EC" }}
          >
            {obj.display_label}
          </span>
        </button>
        <button
          type="button"
          onClick={() => toggleObjectVisibility(obj.object_id)}
          aria-label={hidden ? `Show ${obj.display_label}` : `Hide ${obj.display_label}`}
          className="cursor-pointer p-0.5 text-[#64748B] hover:text-[#ECEEF2]"
        >
          {hidden ? <EyeOff className="h-3 w-3" /> : <Eye className="h-3 w-3" />}
        </button>
      </div>
    );
  };

  return (
    <aside className="workstation-scroll flex h-full w-full flex-col overflow-y-auto bg-[#17191D]">
      <div className="flex h-8 shrink-0 items-center justify-between border-b border-[#2B2F37] px-2.5">
        <span className="text-[11px] font-semibold tracking-wide text-[#97A0AD]">
          Scene outliner
        </span>
        <span className="font-mono-tabular text-[11px] text-[#64748B]">
          {bundle.world_objects.length} objs
        </span>
      </div>

      {/* Camera sources */}
      <div className="border-b border-[#2B2F37] py-1.5">
        <div className="px-2.5 pb-1 text-[11px] font-medium text-[#97A0AD]">
          Cameras ({bundle.cameras.length + localPreviews.length})
        </div>
        {bundle.cameras.map((cam) => {
          const active = cam.camera_id === activeCameraId;
          const hasPose = Boolean(
            cam.calibration.estimated_pose &&
              cam.calibration.estimated_pose.provenance !== "unavailable"
          );
          return (
            <button
              key={cam.camera_id}
              type="button"
              onClick={() => {
                setActiveCameraId(cam.camera_id);
                setRightTab("evidence");
              }}
              onDoubleClick={() => {
                if (hasPose) {
                  setActiveCameraId(cam.camera_id);
                  setCameraPreset("camera_pov", cam.camera_id);
                }
              }}
              className="flex w-full cursor-pointer items-start gap-2 border-l-2 px-2 py-1.5 text-left hover:bg-[#20242B]"
              style={{
                borderLeftColor: active ? "#38BDF8" : "transparent",
                backgroundColor: active ? "rgba(56, 189, 248, 0.08)" : "transparent",
              }}
              title="Click to inspect camera evidence, double-click for 3D POV"
            >
              <Camera
                className="mt-0.5 h-3.5 w-3.5 shrink-0"
                style={{ color: active ? "#38BDF8" : "#97A0AD" }}
              />
              <div className="min-w-0 flex-1">
                <div className="truncate text-[12px] text-[#DCE2EC]">
                  {cam.role === "primary" ? "Cam A" : "Cam B"} · {cam.calibration.status}
                </div>
                <div className="font-mono-tabular text-[10px] text-[#97A0AD]">
                  RMSE{" "}
                  {cam.calibration.reprojection_rmse_m !== null
                    ? `${cam.calibration.reprojection_rmse_m.toFixed(2)}m`
                    : "n/a"}
                  {" · "}
                  {cam.sync.sync_offset_s >= 0 ? "+" : ""}
                  {cam.sync.sync_offset_s.toFixed(2)}s
                </div>
              </div>
            </button>
          );
        })}

        {localPreviews.map((p) => (
          <div
            key={p.cameraId}
            className="flex items-start gap-2 border-l-2 border-l-[#E59B2C] bg-[#271F12]/40 px-2 py-1.5 text-[11px]"
          >
            <Camera className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#E59B2C]" />
            <div className="min-w-0 flex-1">
              <div className="truncate text-[#F6D399]">{p.label} (local preview)</div>
              <div className="truncate font-mono-tabular text-[10px] text-[#97A0AD]">
                {p.filename}
              </div>
            </div>
          </div>
        ))}
      </div>

      {/* Vehicles */}
      <div className="border-b border-[#2B2F37] py-1.5">
        <div className="px-2.5 pb-1 text-[11px] font-medium text-[#97A0AD]">
          Vehicles ({vehicles.length})
        </div>
        {vehicles.map(renderObjectRow)}
      </div>

      {/* Pedestrians */}
      <div className="border-b border-[#2B2F37] py-1.5">
        <div className="px-2.5 pb-1 text-[11px] font-medium text-[#97A0AD]">
          Pedestrians ({pedestrians.length})
        </div>
        {pedestrians.map(renderObjectRow)}
      </div>

      {/* Static Environment summary */}
      <div className="py-1.5">
        <div className="px-2.5 pb-1 text-[11px] font-medium text-[#97A0AD]">
          Static environment ({bundle.static_scene.props.length})
        </div>
        <div className="space-y-0.5 px-2.5 text-[11px] text-[#97A0AD]">
          <div className="flex items-center gap-1.5 py-0.5">
            <MapPin className="h-3 w-3 shrink-0" />
            <span>{sceneSummary}</span>
          </div>
          {bundle.static_scene.props.slice(0, 8).map((prop) => (
            <div key={prop.prop_id} className="flex items-center justify-between gap-2 py-0.5">
              <span className="truncate">{prop.label ?? prop.prop_id}</span>
              <span className="font-mono-tabular text-[10px] text-[#64748B]">
                {prop.prop_type.replace("_", " ")}
              </span>
            </div>
          ))}
          {bundle.static_scene.props.length > 8 && (
            <div className="pt-0.5 font-mono-tabular text-[10px] text-[#64748B]">
              +{bundle.static_scene.props.length - 8} more props
            </div>
          )}
        </div>
      </div>
    </aside>
  );
}
