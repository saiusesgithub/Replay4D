"use client";

import { Crosshair, Send, Trash2 } from "lucide-react";
import { useMemo, useState } from "react";
import type { CalibrationCorrespondenceInput } from "@replay4d/contracts";
import { ApiHttpError, DEFAULT_API_BASE_URL, updateCameraCalibration } from "@/lib/api";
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
}

export function CalibrationWorkbench() {
  const bundle = useWorkstationStore((s) => s.bundle);
  const localPreviews = useWorkstationStore((s) => s.localPreviews);

  const cameraOptions = useMemo(() => {
    const backendCams = bundle.cameras.map((cam) => ({
      id: cam.camera_id,
      label: cam.label,
      widthPx: cam.video.width_px,
      heightPx: cam.video.height_px,
      isLocal: false,
      objectUrl: null as string | null,
      existing: cam.calibration,
    }));
    const localCams = localPreviews.map((p) => ({
      id: p.cameraId,
      label: `${p.label} (local preview)`,
      widthPx: p.widthPx,
      heightPx: p.heightPx,
      isLocal: true,
      objectUrl: p.objectUrl,
      existing: null,
    }));
    return [...backendCams, ...localCams];
  }, [bundle.cameras, localPreviews]);

  const [selectedCamId, setSelectedCamId] = useState<string>(cameraOptions[0]?.id ?? "");
  const activeCam =
    cameraOptions.find((c) => c.id === selectedCamId) ?? cameraOptions[0] ?? null;

  const [points, setPoints] = useState<EditablePoint[]>(() =>
    (activeCam?.existing?.correspondences ?? []).map((c) => ({
      point_id: c.point_id,
      label: c.label,
      u_px: c.image_point.u_px,
      v_px: c.image_point.v_px,
      u_norm: c.image_point.u_norm,
      v_norm: c.image_point.v_norm,
      world_x: c.world_point.x,
      world_z: c.world_point.z,
    }))
  );
  const [activePointId, setActivePointId] = useState<string | null>(
    points[0]?.point_id ?? null
  );
  const [submitNotice, setSubmitNotice] = useState<{
    tone: "warning" | "error" | "success";
    message: string;
  } | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const handleSelectCamera = (camId: string) => {
    setSelectedCamId(camId);
    setSubmitNotice(null);
    const cam = cameraOptions.find((c) => c.id === camId);
    const seeded = (cam?.existing?.correspondences ?? []).map((c) => ({
      point_id: c.point_id,
      label: c.label,
      u_px: c.image_point.u_px,
      v_px: c.image_point.v_px,
      u_norm: c.image_point.u_norm,
      v_norm: c.image_point.v_norm,
      world_x: c.world_point.x,
      world_z: c.world_point.z,
    }));
    setPoints(seeded);
    setActivePointId(seeded[0]?.point_id ?? null);
  };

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
    };
    setPoints((prev) => [...prev, newPt]);
    setActivePointId(newPt.point_id);
  };

  const handleGridClick = (e: React.MouseEvent<SVGSVGElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const rx = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    const ry = Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height));
    const wx = Math.round((-30 + rx * 60) * 10) / 10;
    const wz = Math.round((-30 + ry * 60) * 10) / 10;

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
    if (!activeCam || completePairs.length < 4) return;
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
      world_point_provenance: "measured",
    }));

    try {
      const result = await updateCameraCalibration(bundle.project.project_id, activeCam.id, {
        correspondences,
      });
      setSubmitNotice({
        tone: "success",
        message: `Solved homography (${result.calibration_grade}) · RMSE ${
          result.reprojection_rmse_m?.toFixed(2) ?? "n/a"
        } m.`,
      });
    } catch (err) {
      if (err instanceof ApiHttpError && err.isNotImplemented) {
        setSubmitNotice({
          tone: "warning",
          message: `Backend returned HTTP 501 (not implemented yet): ${err.message}. ${completePairs.length} correspondence pairs are ready locally.`,
        });
      } else if (err instanceof ApiHttpError) {
        setSubmitNotice({
          tone: "error",
          message: `Calibration PUT failed (HTTP ${err.status}): ${err.message}`,
        });
      } else {
        setSubmitNotice({
          tone: "warning",
          message: `Backend unreachable at ${DEFAULT_API_BASE_URL}. Local correspondence pairs preserved in browser memory.`,
        });
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="workstation-scroll flex h-full w-full flex-col overflow-y-auto bg-[#111214] p-4">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3 border-b border-[#2B2F37] pb-3">
        <div>
          <h2 className="text-[14px] font-semibold text-[#ECEEF2]">
            Manual planar homography calibration
          </h2>
          <p className="text-[11px] text-[#97A0AD]">
            1) Click a point on the camera frame to create a marker. 2) Click the matching ground
            coordinate on the top-down metric grid (4+ non-collinear pairs required).
          </p>
        </div>
        <div className="flex items-center gap-2">
          <select
            aria-label="Calibration camera"
            value={activeCam?.id ?? ""}
            onChange={(e) => handleSelectCamera(e.target.value)}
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
            disabled={completePairs.length < 4 || submitting}
            onClick={() => void handleSubmitCalibration()}
            className="flex cursor-pointer items-center gap-1.5 border border-[#38BDF8] bg-[#0EA5E9]/20 px-3 py-1 text-[12px] font-medium text-[#E0F2FE] disabled:opacity-40"
          >
            <Send className="h-3.5 w-3.5" />
            Solve calibration ({completePairs.length}/4+)
          </button>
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
        {/* Camera frame canvas */}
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
            {activeCam?.objectUrl ? (
              <video
                src={activeCam.objectUrl}
                muted
                playsInline
                className="pointer-events-none h-full w-full object-contain"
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
                  Synthetic fixture reference frame (upload local video in Ingest & Jobs for real pixels)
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

        {/* Ground plane metric grid */}
        <div className="border border-[#2B2F37] bg-[#17191D]">
          <div className="flex items-center justify-between border-b border-[#2B2F37] px-3 py-1.5 text-[11px]">
            <span className="font-medium text-[#DCE2EC]">
              Top-down ground plane (-30m to +30m, Y = 0)
            </span>
            <span className="font-mono-tabular text-[#97A0AD]">
              click to assign {activePointId ? "active point" : "point"}
            </span>
          </div>
          <svg
            viewBox="-30 -30 60 60"
            onClick={handleGridClick}
            className="aspect-video w-full cursor-crosshair bg-[#111317]"
            aria-label="Top-down ground plane grid"
          >
            {/* Minor 5m grid */}
            {Array.from({ length: 13 }, (_, i) => -30 + i * 5).map((v) => (
              <g key={v}>
                <line x1={v} y1={-30} x2={v} y2={30} stroke={v === 0 ? "#475569" : "#222730"} strokeWidth={v === 0 ? 0.25 : 0.15} />
                <line x1={-30} y1={v} x2={30} y2={v} stroke={v === 0 ? "#475569" : "#222730"} strokeWidth={v === 0 ? 0.25 : 0.15} />
              </g>
            ))}
            {/* Schematic roads */}
            <rect x={-6} y={-30} width={12} height={60} fill="#242933" opacity={0.85} />
            <rect x={-30} y={-6} width={60} height={12} fill="#242933" opacity={0.85} />
            <line x1={0} y1={-30} x2={0} y2={30} stroke="#C89B3C" strokeWidth={0.22} strokeDasharray="1.2 1.2" />
            <line x1={-30} y1={0} x2={30} y2={0} stroke="#C89B3C" strokeWidth={0.22} strokeDasharray="1.2 1.2" />
            {/* Crosswalk hints */}
            <rect x={-6} y={-8} width={12} height={2} fill="none" stroke="#94A3B8" strokeWidth={0.2} />
            <rect x={-6} y={6} width={12} height={2} fill="none" stroke="#94A3B8" strokeWidth={0.2} />
            <rect x={-8} y={-6} width={2} height={12} fill="none" stroke="#94A3B8" strokeWidth={0.2} />
            <rect x={6} y={-6} width={2} height={12} fill="none" stroke="#94A3B8" strokeWidth={0.2} />

            {/* Assigned ground points */}
            {points.map((pt, i) => {
              if (pt.world_x === null || pt.world_z === null) return null;
              const selected = pt.point_id === activePointId;
              return (
                <g key={pt.point_id}>
                  <circle
                    cx={pt.world_x}
                    cy={pt.world_z}
                    r={selected ? 1.5 : 1.2}
                    fill={selected ? "#0EA5E9" : "#17191D"}
                    stroke={selected ? "#38BDF8" : "#E59B2C"}
                    strokeWidth={0.35}
                  />
                  <text
                    x={pt.world_x}
                    y={pt.world_z + 0.65}
                    textAnchor="middle"
                    fontSize={1.7}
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

      {/* Correspondence table */}
      <div className="mt-4 border border-[#2B2F37] bg-[#17191D]">
        <div className="flex items-center justify-between border-b border-[#2B2F37] px-3 py-2 text-[11px]">
          <span className="font-semibold text-[#DCE2EC]">
            Correspondences ({points.length})
          </span>
          <span className="font-mono-tabular text-[#97A0AD]">
            Existing RMSE:{" "}
            {activeCam?.existing?.reprojection_rmse_m !== null &&
            activeCam?.existing?.reprojection_rmse_m !== undefined
              ? `${activeCam.existing.reprojection_rmse_m.toFixed(2)} m (${activeCam.existing.calibration_grade})`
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
                  <td colSpan={5} className="px-3 py-4 text-center font-sans text-[#64748B]">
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
