"use client";

import { ArrowRight, Crosshair, Send, Trash2 } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import type { CalibrationCorrespondenceInput } from "@replay4d/contracts";
import {
  ApiHttpError,
  DEFAULT_API_BASE_URL,
  resolveMediaUrl,
  updateCameraCalibration,
  updateCameraSync,
} from "@/lib/api";
import { useWorkstationStore } from "@/store/workstationStore";

interface EditablePoint {
  point_id: string;
  label: string;
  u_px: number;
  v_px: number;
  u_norm: number;
  v_norm: number;
  world_x: number | null;
  world_z: number | null;
  residual_m: number | null;
}

export function CalibrationWorkbench() {
  const bundle = useWorkstationStore((s) => s.bundle);
  const workingProject = useWorkstationStore((s) => s.workingProject);
  const workingCameras = useWorkstationStore((s) => s.workingCameras);
  const localPreviews = useWorkstationStore((s) => s.localPreviews);
  const updateWorkingCameraCalibration = useWorkstationStore(
    (s) => s.updateWorkingCameraCalibration
  );
  const updateWorkingCameraSync = useWorkstationStore((s) => s.updateWorkingCameraSync);
  const setWorkspaceMode = useWorkstationStore((s) => s.setWorkspaceMode);

  const activeProject = workingProject ?? bundle.project;
  const bounds = activeProject.scene_bounds;
  const spanX = Math.max(10, bounds.max_x_m - bounds.min_x_m);
  const spanZ = Math.max(10, bounds.max_z_m - bounds.min_z_m);

  const sourceCameras = workingCameras.length > 0 ? workingCameras : bundle.cameras;

  const cameraOptions = useMemo(() => {
    const backendCams = sourceCameras.map((cam) => ({
      id: cam.camera_id,
      label: cam.label,
      widthPx: cam.video.width_px,
      heightPx: cam.video.height_px,
      isLocal: false,
      objectUrl: null as string | null,
      referenceFrameUrl:
        cam.video.assets.reference_frame.size_bytes > 0
          ? resolveMediaUrl(cam.video.assets.reference_frame.url)
          : null,
      existing: cam.calibration,
      sync: cam.sync,
    }));
    const localCams = localPreviews.map((p) => ({
      id: p.cameraId,
      label: `${p.label} (local preview)`,
      widthPx: p.widthPx,
      heightPx: p.heightPx,
      isLocal: true,
      objectUrl: p.objectUrl,
      referenceFrameUrl: null as string | null,
      existing: null,
      sync: null,
    }));
    return [...backendCams, ...localCams];
  }, [sourceCameras, localPreviews]);

  const [selectedCamId, setSelectedCamId] = useState<string>(cameraOptions[0]?.id ?? "");
  const activeCam =
    cameraOptions.find((c) => c.id === selectedCamId) ?? cameraOptions[0] ?? null;

  const [points, setPoints] = useState<EditablePoint[]>([]);
  const [activePointId, setActivePointId] = useState<string | null>(null);
  const [syncOffsetInput, setSyncOffsetInput] = useState<string>("0");
  const [submitNotice, setSubmitNotice] = useState<{
    tone: "warning" | "error" | "success";
    message: string;
  } | null>(null);
  const [submitting, setSubmitting] = useState(false);

  // Sync displayed correspondence points when active camera changes
  useEffect(() => {
    if (!activeCam) return;
    if (selectedCamId !== activeCam.id) {
      setSelectedCamId(activeCam.id);
    }
    const seeded: EditablePoint[] = (activeCam.existing?.correspondences ?? []).map((c) => ({
      point_id: c.point_id,
      label: c.label,
      u_px: c.image_point.u_px,
      v_px: c.image_point.v_px,
      u_norm: c.image_point.u_norm,
      v_norm: c.image_point.v_norm,
      world_x: c.world_point.x,
      world_z: c.world_point.z,
      residual_m: c.residual_m,
    }));
    setPoints(seeded);
    setActivePointId(seeded[0]?.point_id ?? null);
    setSyncOffsetInput(String(activeCam.sync?.sync_offset_s ?? 0));
  }, [activeCam?.id, activeCam?.existing?.reprojection_rmse_m, activeCam?.existing?.correspondences.length]); // eslint-disable-line react-hooks/exhaustive-deps

  const handleFrameClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!activeCam) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const uNorm = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    const vNorm = Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height));
    const idx = points.length + 1;
    const newPt: EditablePoint = {
      point_id: `pt_${idx}_${Date.now()}`,
      label: `P${idx}`,
      u_px: Math.round(uNorm * activeCam.widthPx * 10) / 10,
      v_px: Math.round(vNorm * activeCam.heightPx * 10) / 10,
      u_norm: Math.round(uNorm * 10000) / 10000,
      v_norm: Math.round(vNorm * 10000) / 10000,
      world_x: null,
      world_z: null,
      residual_m: null,
    };
    setPoints((prev) => [...prev, newPt]);
    setActivePointId(newPt.point_id);
  };

  const handleGridClick = (e: React.MouseEvent<SVGSVGElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const rx = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    const ry = Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height));
    const wx = Math.round((bounds.min_x_m + rx * spanX) * 10) / 10;
    const wz = Math.round((bounds.min_z_m + ry * spanZ) * 10) / 10;

    const targetId =
      activePointId ??
      points.find((p) => p.world_x === null || p.world_z === null)?.point_id ??
      null;
    if (!targetId) return;

    setPoints((prev) =>
      prev.map((p) => (p.point_id === targetId ? { ...p, world_x: wx, world_z: wz } : p))
    );
  };

  const completePairs = points.filter((p) => p.world_x !== null && p.world_z !== null);

  const handleSubmitCalibration = async () => {
    if (!activeCam || activeCam.isLocal || completePairs.length < 4) return;
    setSubmitting(true);
    setSubmitNotice(null);

    const correspondences: CalibrationCorrespondenceInput[] = completePairs.map((p) => ({
      point_id: p.point_id,
      label: p.label,
      image_point: {
        u_px: p.u_px,
        v_px: p.v_px,
        u_norm: p.u_norm,
        v_norm: p.v_norm,
      },
      world_point: { x: p.world_x!, z: p.world_z! },
      world_point_provenance: "estimated",
    }));

    try {
      const result = await updateCameraCalibration(activeProject.project_id, activeCam.id, {
        correspondences,
      });
      updateWorkingCameraCalibration(activeCam.id, result);
      setPoints(
        result.correspondences.map((c) => ({
          point_id: c.point_id,
          label: c.label,
          u_px: c.image_point.u_px,
          v_px: c.image_point.v_px,
          u_norm: c.image_point.u_norm,
          v_norm: c.image_point.v_norm,
          world_x: c.world_point.x,
          world_z: c.world_point.z,
          residual_m: c.residual_m,
        }))
      );
      setSubmitNotice({
        tone: "success",
        message: `Solved homography (${result.calibration_grade}) · RMSE ${
          result.reprojection_rmse_m?.toFixed(4) ?? "n/a"
        } m (${result.reprojection_rmse_px?.toFixed(2) ?? "n/a"} px).`,
      });
    } catch (err) {
      if (err instanceof ApiHttpError && err.isNotImplemented) {
        setSubmitNotice({
          tone: "warning",
          message: `Backend returned HTTP 501: ${err.message}.`,
        });
      } else if (err instanceof ApiHttpError) {
        setSubmitNotice({
          tone: "error",
          message: `Calibration rejected (HTTP ${err.status}): ${err.message}`,
        });
      } else {
        setSubmitNotice({
          tone: "warning",
          message: `Backend unreachable at ${DEFAULT_API_BASE_URL}. Local correspondence pairs preserved.`,
        });
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleSaveSync = async () => {
    if (!activeCam || !activeCam.sync || activeCam.isLocal) return;
    const offset = Number.parseFloat(syncOffsetInput);
    if (!Number.isFinite(offset)) return;
    try {
      const saved = await updateCameraSync(activeProject.project_id, activeCam.id, {
        ...activeCam.sync,
        sync_offset_s: offset,
        sync_method: activeCam.sync.is_master ? "master_reference" : "manual_event_alignment",
        provenance: "estimated",
      });
      updateWorkingCameraSync(activeCam.id, saved);
      setSubmitNotice({
        tone: "success",
        message: `Updated camera sync offset to ${saved.sync_offset_s.toFixed(3)}s.`,
      });
    } catch (err) {
      setSubmitNotice({
        tone: "error",
        message:
          err instanceof Error
            ? `Sync update failed: ${err.message}`
            : "Sync update failed.",
      });
    }
  };

  const gridLinesX: number[] = [];
  const stepX = spanX <= 40 ? 5 : 10;
  for (let x = Math.ceil(bounds.min_x_m / stepX) * stepX; x <= bounds.max_x_m; x += stepX) {
    gridLinesX.push(x);
  }
  const gridLinesZ: number[] = [];
  const stepZ = spanZ <= 40 ? 5 : 10;
  for (let z = Math.ceil(bounds.min_z_m / stepZ) * stepZ; z <= bounds.max_z_m; z += stepZ) {
    gridLinesZ.push(z);
  }

  return (
    <div className="workstation-scroll flex h-full w-full flex-col overflow-y-auto bg-[#111214] p-4">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3 border-b border-[#2B2F37] pb-3">
        <div>
          <h2 className="text-[14px] font-semibold text-[#ECEEF2]">
            Manual planar homography calibration
          </h2>
          <p className="text-[11px] text-[#97A0AD]">
            {activeProject.name} ·{" "}
            {activeProject.is_synthetic ? "synthetic fixture (read-only on backend)" : "real project"}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="Calibration camera"
            value={activeCam?.id ?? ""}
            onChange={(e) => {
              setSelectedCamId(e.target.value);
              setSubmitNotice(null);
            }}
            className="border border-[#2B2F37] bg-[#17191D] px-2.5 py-1 text-[12px] text-[#ECEEF2]"
          >
            {cameraOptions.map((c) => (
              <option key={c.id} value={c.id}>
                {c.label}
              </option>
            ))}
          </select>
          <button
            type="button"
            onClick={() => {
              setPoints([]);
              setActivePointId(null);
            }}
            className="cursor-pointer border border-[#2B2F37] bg-[#1F2228] px-2.5 py-1 text-[11px] text-[#DCE2EC] hover:border-[#E05252]"
          >
            Clear
          </button>
          <button
            type="button"
            disabled={completePairs.length < 4 || submitting || Boolean(activeCam?.isLocal)}
            onClick={() => void handleSubmitCalibration()}
            className="flex cursor-pointer items-center gap-1.5 border border-[#38BDF8] bg-[#0EA5E9]/20 px-3 py-1 text-[12px] font-medium text-[#E0F2FE] disabled:opacity-40"
          >
            <Send className="h-3.5 w-3.5" />
            Solve calibration ({completePairs.length}/4+)
          </button>
          {!activeProject.is_synthetic && activeCam?.existing?.status === "calibrated" && (
            <button
              type="button"
              onClick={() => setWorkspaceMode("ingest")}
              className="flex cursor-pointer items-center gap-1 border border-[#3BB273]/70 bg-[#3BB273]/15 px-2.5 py-1 text-[11px] text-[#86EFAC]"
            >
              Reconstruct
              <ArrowRight className="h-3 w-3" />
            </button>
          )}
        </div>
      </div>

      {submitNotice && (
        <div
          className="mb-3 border px-3 py-1.5 text-[11px]"
          style={{
            borderColor:
              submitNotice.tone === "success"
                ? "#3BB273"
                : submitNotice.tone === "error"
                  ? "#E05252"
                  : "#E59B2C",
            backgroundColor:
              submitNotice.tone === "success"
                ? "rgba(59, 178, 115, 0.1)"
                : submitNotice.tone === "error"
                  ? "rgba(224, 82, 82, 0.1)"
                  : "rgba(229, 155, 44, 0.1)",
            color:
              submitNotice.tone === "success"
                ? "#86EFAC"
                : submitNotice.tone === "error"
                  ? "#FCA5A5"
                  : "#F6D399",
          }}
        >
          {submitNotice.message}
        </div>
      )}

      {/* Dual interactive canvas panes */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {/* Camera reference frame canvas */}
        <div className="border border-[#2B2F37] bg-[#17191D]">
          <div className="flex items-center justify-between border-b border-[#2B2F37] px-3 py-1.5 text-[11px]">
            <span className="font-medium text-[#DCE2EC]">
              Camera frame ({activeCam?.widthPx ?? 0}×{activeCam?.heightPx ?? 0})
            </span>
            <span className="font-mono-tabular text-[#97A0AD]">click to place image point</span>
          </div>
          <div
            onClick={handleFrameClick}
            role="button"
            tabIndex={0}
            aria-label="Camera calibration frame canvas"
            onKeyDown={() => {}}
            className="relative aspect-video w-full cursor-crosshair overflow-hidden bg-[#0F1216]"
          >
            {activeCam?.referenceFrameUrl ? (
              <img
                src={activeCam.referenceFrameUrl}
                alt={`Reference frame for ${activeCam.label}`}
                draggable={false}
                className="pointer-events-none h-full w-full select-none object-fill"
              />
            ) : activeCam?.objectUrl ? (
              <video
                src={activeCam.objectUrl}
                muted
                playsInline
                className="pointer-events-none h-full w-full object-fill"
              />
            ) : (
              <div className="pointer-events-none flex h-full w-full flex-col items-center justify-center bg-[#12161C] text-center">
                <div
                  className="absolute inset-0 opacity-20"
                  style={{
                    backgroundImage:
                      "linear-gradient(to right, #38BDF8 1px, transparent 1px), linear-gradient(to bottom, #38BDF8 1px, transparent 1px)",
                    backgroundSize: "10% 10%",
                  }}
                />
                <Crosshair className="mb-1 h-5 w-5 text-[#64748B]" />
                <span className="text-[11px] text-[#97A0AD]">
                  Synthetic fixture reference frame (load or upload real footage for actual pixels)
                </span>
              </div>
            )}

            {points.map((pt, i) => {
              const selected = pt.point_id === activePointId;
              return (
                <button
                  key={pt.point_id}
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setActivePointId(pt.point_id);
                  }}
                  style={{
                    left: `${pt.u_norm * 100}%`,
                    top: `${pt.v_norm * 100}%`,
                    borderColor: selected ? "#38BDF8" : "#E59B2C",
                    backgroundColor: selected ? "#0EA5E9" : "#17191D",
                  }}
                  className="font-mono-tabular absolute flex h-5 w-5 -translate-x-1/2 -translate-y-1/2 cursor-pointer items-center justify-center rounded-full border-2 text-[9px] font-bold text-[#ECEEF2]"
                >
                  {i + 1}
                </button>
              );
            })}
          </div>
        </div>

        {/* Dynamic ground plane metric grid */}
        <div className="border border-[#2B2F37] bg-[#17191D]">
          <div className="flex items-center justify-between border-b border-[#2B2F37] px-3 py-1.5 text-[11px]">
            <span className="font-medium text-[#DCE2EC]">
              Ground plane X [{bounds.min_x_m}..{bounds.max_x_m}m], Z [{bounds.min_z_m}..{bounds.max_z_m}m]
            </span>
            <span className="font-mono-tabular text-[#97A0AD]">click to assign active point</span>
          </div>
          <svg
            viewBox={`${bounds.min_x_m} ${bounds.min_z_m} ${spanX} ${spanZ}`}
            preserveAspectRatio="xMidYMid meet"
            onClick={handleGridClick}
            className="aspect-video w-full cursor-crosshair bg-[#111317]"
            aria-label="Top-down ground plane grid"
          >
            {gridLinesX.map((x) => (
              <line
                key={`gx-${x}`}
                x1={x}
                y1={bounds.min_z_m}
                x2={x}
                y2={bounds.max_z_m}
                stroke={x === 0 ? "#475569" : "#222730"}
                strokeWidth={x === 0 ? 0.35 : 0.18}
              />
            ))}
            {gridLinesZ.map((z) => (
              <line
                key={`gz-${z}`}
                x1={bounds.min_x_m}
                y1={z}
                x2={bounds.max_x_m}
                y2={z}
                stroke={z === 0 ? "#475569" : "#222730"}
                strokeWidth={z === 0 ? 0.35 : 0.18}
              />
            ))}

            {/* Assigned ground points */}
            {points.map((pt, i) => {
              if (pt.world_x === null || pt.world_z === null) return null;
              const selected = pt.point_id === activePointId;
              return (
                <g key={pt.point_id}>
                  <circle
                    cx={pt.world_x}
                    cy={pt.world_z}
                    r={selected ? 1.8 : 1.4}
                    fill={selected ? "#0EA5E9" : "#17191D"}
                    stroke={selected ? "#38BDF8" : "#E59B2C"}
                    strokeWidth={0.4}
                  />
                  <text
                    x={pt.world_x}
                    y={pt.world_z + 0.7}
                    textAnchor="middle"
                    fontSize={2.0}
                    fill="#ECEEF2"
                    fontFamily="monospace"
                  >
                    {i + 1}
                  </text>
                </g>
              );
            })}
          </svg>
        </div>
      </div>

      {/* Camera Sync offset bar */}
      {activeCam?.sync && !activeCam.isLocal && !activeProject.is_synthetic && (
        <div className="mt-4 flex flex-wrap items-center gap-3 border border-[#2B2F37] bg-[#17191D] px-3 py-2 text-[11px]">
          <span className="font-medium text-[#DCE2EC]">
            Camera sync ({activeCam.sync.is_master ? "master reference" : "secondary offset"}):
          </span>
          <input
            type="number"
            step={0.05}
            value={syncOffsetInput}
            onChange={(e) => setSyncOffsetInput(e.target.value)}
            aria-label="Camera sync offset seconds"
            className="font-mono-tabular w-24 border border-[#2B2F37] bg-[#111214] px-2 py-1 text-[11px] text-[#ECEEF2]"
          />
          <span className="text-[#97A0AD]">s</span>
          <button
            type="button"
            onClick={() => void handleSaveSync()}
            className="cursor-pointer border border-[#38BDF8]/70 bg-[#0EA5E9]/15 px-2.5 py-1 text-[11px] text-[#E0F2FE]"
          >
            Save sync offset
          </button>
        </div>
      )}

      {/* Correspondence table */}
      <div className="mt-4 border border-[#2B2F37] bg-[#17191D]">
        <div className="flex items-center justify-between border-b border-[#2B2F37] px-3 py-2 text-[11px]">
          <span className="font-semibold text-[#DCE2EC]">
            Correspondences ({points.length})
          </span>
          <span className="font-mono-tabular text-[#97A0AD]">
            RMSE:{" "}
            {activeCam?.existing?.reprojection_rmse_m !== null &&
            activeCam?.existing?.reprojection_rmse_m !== undefined
              ? `${activeCam.existing.reprojection_rmse_m.toFixed(4)} m (${activeCam.existing.calibration_grade})`
              : "uncalibrated"}
          </span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-[11px]">
            <thead>
              <tr className="border-b border-[#2B2F37] bg-[#14161A] text-[#97A0AD]">
                <th className="px-3 py-1.5 font-medium">#</th>
                <th className="px-3 py-1.5 font-medium">Label</th>
                <th className="px-3 py-1.5 font-medium">Image (u, v px)</th>
                <th className="px-3 py-1.5 font-medium">Ground (x, z m)</th>
                <th className="px-3 py-1.5 font-medium">Residual (m)</th>
                <th className="px-3 py-1.5 font-medium">Action</th>
              </tr>
            </thead>
            <tbody className="font-mono-tabular divide-y divide-[#2B2F37]">
              {points.map((pt, i) => {
                const selected = pt.point_id === activePointId;
                return (
                  <tr
                    key={pt.point_id}
                    onClick={() => setActivePointId(pt.point_id)}
                    className="cursor-pointer"
                    style={{
                      backgroundColor: selected ? "rgba(56, 189, 248, 0.08)" : "transparent",
                    }}
                  >
                    <td className="px-3 py-1.5 text-[#38BDF8]">{i + 1}</td>
                    <td className="px-3 py-1.5 font-sans text-[#ECEEF2]">{pt.label}</td>
                    <td className="px-3 py-1.5 text-[#DCE2EC]">
                      ({pt.u_px.toFixed(1)}, {pt.v_px.toFixed(1)})
                    </td>
                    <td className="px-3 py-1.5 text-[#DCE2EC]">
                      {pt.world_x !== null && pt.world_z !== null
                        ? `(${pt.world_x.toFixed(1)}, ${pt.world_z.toFixed(1)})`
                        : "click ground grid"}
                    </td>
                    <td className="px-3 py-1.5 text-[#97A0AD]">
                      {pt.residual_m !== null ? `${pt.residual_m.toFixed(4)}` : "—"}
                    </td>
                    <td className="px-3 py-1.5">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setPoints((prev) => prev.filter((p) => p.point_id !== pt.point_id));
                        }}
                        aria-label={`Remove ${pt.label}`}
                        className="cursor-pointer text-[#97A0AD] hover:text-[#E05252]"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </td>
                  </tr>
                );
              })}
              {points.length === 0 && (
                <tr>
                  <td colSpan={6} className="px-3 py-4 text-center font-sans text-[#64748B]">
                    No calibration points yet. Click inside the Camera frame pane above to begin.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
