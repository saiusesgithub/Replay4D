"use client";

import dynamic from "next/dynamic";
import { Pause, Play, RotateCcw } from "lucide-react";
import { evaluateWorldObjectAtTime, formatTimecode } from "@/lib/interpolation";
import { type PlaybackRate, useWorkstationStore } from "@/store/workstationStore";

const Viewport3D = dynamic(
  () => import("@/components/viewport3d/Viewport3D").then((m) => m.Viewport3D),
  {
    ssr: false,
    loading: () => (
      <div className="flex h-full w-full items-center justify-center bg-[#14171D] font-mono-tabular text-[12px] text-[#9AA2AE]">
        Initializing WebGL 3D viewport...
      </div>
    ),
  }
);

const SPEEDS: PlaybackRate[] = [0.25, 0.5, 1, 2];

const PROVENANCE_COLOR: Record<string, string> = {
  measured: "#3BB273",
  estimated: "#38BDF8",
  inferred: "#E59B2C",
  unavailable: "#E05252",
};

export function ReplayMilestoneAShell() {
  const bundle = useWorkstationStore((s) => s.bundle);
  const isPlaying = useWorkstationStore((s) => s.isPlaying);
  const playbackRate = useWorkstationStore((s) => s.playbackRate);
  const currentTimeS = useWorkstationStore((s) => s.currentTimeS);
  const selectedObjectId = useWorkstationStore((s) => s.selectedObjectId);
  const togglePlay = useWorkstationStore((s) => s.togglePlay);
  const restart = useWorkstationStore((s) => s.restart);
  const seekTo = useWorkstationStore((s) => s.seekTo);
  const setPlaybackRate = useWorkstationStore((s) => s.setPlaybackRate);
  const selectObject = useWorkstationStore((s) => s.selectObject);

  const selectedObj = bundle.world_objects.find((o) => o.object_id === selectedObjectId) ?? null;
  const evaluated = selectedObj
    ? evaluateWorldObjectAtTime(selectedObj, currentTimeS, bundle.timeline.interpolation_policy)
    : null;

  return (
    <div className="flex h-screen w-screen flex-col overflow-hidden bg-[#111214] text-[#ECEEF2]">
      {/* Compact top bar */}
      <header className="flex h-10 shrink-0 items-center justify-between border-b border-[#2B2F37] bg-[#17191D] px-3">
        <div className="flex items-center gap-3">
          <span className="text-[14px] font-semibold tracking-tight text-[#ECEEF2]">Replay4D</span>
          <span className="text-[12px] text-[#97A0AD]">{bundle.project.name}</span>
        </div>
        <span className="font-mono-tabular text-[11px] text-[#97A0AD]">
          Schema {bundle.schema_version} · {bundle.cameras.length} cameras
        </span>
      </header>

      {/* Persistent Synthetic Test Fixture notice */}
      {bundle.project.is_synthetic && (
        <div
          role="status"
          className="flex shrink-0 items-center justify-between gap-3 border-b border-[#E59B2C]/60 bg-[#271F12] px-3 py-1 text-[12px] font-medium text-[#F6D399]"
        >
          <span className="truncate">
            <strong className="text-[#FBBF24]">Synthetic Test Fixture</strong>
            {bundle.project.synthetic_notice
              ? ` · ${bundle.project.synthetic_notice.replace(/^Synthetic test fixture\s*[—-]\s*/i, "")}`
              : ""}
          </span>
          <span className="shrink-0 font-mono-tabular text-[11px] text-[#E59B2C]">
            is_synthetic: true
          </span>
        </div>
      )}

      {/* Main 3D viewport + compact selection inspector */}
      <div className="grid min-h-0 flex-1 grid-cols-[1fr_290px]">
        <div className="min-h-0 min-w-0">
          <Viewport3D />
        </div>

        <aside className="flex min-h-0 flex-col overflow-y-auto border-l border-[#2B2F37] bg-[#17191D] p-3">
          <div className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-[#97A0AD]">
            Object Inspector
          </div>

          {selectedObj && evaluated ? (
            <div className="space-y-3 text-[12px]">
              <div className="border-b border-[#2B2F37] pb-2">
                <div className="text-[13px] font-semibold text-[#ECEEF2]">
                  {selectedObj.display_label}
                </div>
                <div className="font-mono-tabular text-[11px] text-[#97A0AD]">
                  {selectedObj.object_id} · {selectedObj.class_name}
                  {selectedObj.subtype ? ` (${selectedObj.subtype})` : ""}
                </div>
              </div>

              <dl className="font-mono-tabular grid grid-cols-[auto_1fr] gap-x-3 gap-y-1.5 text-[11px]">
                <dt className="text-[#97A0AD]">Visible</dt>
                <dd style={{ color: evaluated.visible ? "#3BB273" : "#E05252" }}>
                  {evaluated.visible ? evaluated.interpolation_mode : "unavailable"}
                </dd>

                <dt className="text-[#97A0AD]">Position</dt>
                <dd>
                  {evaluated.visible
                    ? `X ${evaluated.position.x.toFixed(2)}m  Z ${evaluated.position.z.toFixed(2)}m`
                    : "unavailable"}
                </dd>

                <dt className="text-[#97A0AD]">Speed</dt>
                <dd>{evaluated.visible ? `${evaluated.speed_mps.toFixed(2)} m/s` : "—"}</dd>

                <dt className="text-[#97A0AD]">Heading</dt>
                <dd>
                  {evaluated.visible
                    ? `${((evaluated.yaw_rad * 180) / Math.PI).toFixed(1)}°`
                    : "—"}
                </dd>

                <dt className="text-[#97A0AD]">Uncertainty</dt>
                <dd>
                  {evaluated.position_uncertainty_m !== null
                    ? `±${evaluated.position_uncertainty_m.toFixed(2)} m`
                    : "unavailable"}
                </dd>

                <dt className="text-[#97A0AD]">Cameras</dt>
                <dd>
                  {evaluated.active_camera_ids.length > 0
                    ? evaluated.active_camera_ids.join(", ")
                    : evaluated.visible
                      ? "none (bridged)"
                      : "—"}
                </dd>

                <dt className="text-[#97A0AD]">Provenance</dt>
                <dd style={{ color: PROVENANCE_COLOR[evaluated.provenance] }}>
                  {evaluated.provenance}
                </dd>

                <dt className="text-[#97A0AD]">Dimensions</dt>
                <dd>
                  {selectedObj.dimensions_m.length_m.toFixed(1)}×
                  {selectedObj.dimensions_m.width_m.toFixed(2)}×
                  {selectedObj.dimensions_m.height_m.toFixed(2)} m
                </dd>
              </dl>
            </div>
          ) : (
            <p className="text-[12px] text-[#97A0AD]">Click any vehicle or pedestrian in the 3D scene to inspect.</p>
          )}

          <div className="mt-4 border-t border-[#2B2F37] pt-3">
            <div className="mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-[#97A0AD]">
              Scene Tracks ({bundle.world_objects.length})
            </div>
            <div className="space-y-1">
              {bundle.world_objects.map((obj) => {
                const active = obj.object_id === selectedObjectId;
                return (
                  <button
                    key={obj.object_id}
                    type="button"
                    onClick={() => selectObject(obj.object_id)}
                    className="flex w-full cursor-pointer items-center justify-between border px-2 py-1 text-left text-[11px]"
                    style={{
                      borderColor: active ? "#38BDF8" : "#2B2F37",
                      backgroundColor: active ? "rgba(56, 189, 248, 0.14)" : "#1F2228",
                      color: active ? "#E0F2FE" : "#DCE2EC",
                    }}
                  >
                    <span className="truncate">{obj.display_label}</span>
                    <span className="font-mono-tabular ml-2 text-[10px] text-[#97A0AD]">
                      {obj.class_name}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        </aside>
      </div>

      {/* Bottom playback bar */}
      <footer className="flex h-12 shrink-0 items-center gap-3 border-t border-[#2B2F37] bg-[#17191D] px-3">
        <button
          type="button"
          onClick={restart}
          title="Restart"
          aria-label="Restart"
          className="cursor-pointer border border-[#2B2F37] bg-[#1F2228] p-1.5 text-[#ECEEF2] hover:border-[#38BDF8]"
        >
          <RotateCcw className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          onClick={togglePlay}
          aria-label={isPlaying ? "Pause" : "Play"}
          className="flex cursor-pointer items-center gap-1.5 border border-[#38BDF8] bg-[#0EA5E9]/20 px-2.5 py-1 text-[12px] font-medium text-[#E0F2FE]"
        >
          {isPlaying ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
          {isPlaying ? "Pause" : "Play"}
        </button>

        <span className="font-mono-tabular w-[112px] text-[12px] text-[#ECEEF2]">
          {formatTimecode(currentTimeS)} / {formatTimecode(bundle.timeline.duration_s)}
        </span>

        <input
          type="range"
          min={0}
          max={bundle.timeline.duration_s}
          step={0.02}
          value={currentTimeS}
          onChange={(e) => seekTo(parseFloat(e.target.value))}
          aria-label="Timeline scrub"
          className="h-1.5 flex-1 cursor-pointer accent-[#38BDF8]"
        />

        <div className="flex items-center border border-[#2B2F37]">
          {SPEEDS.map((spd) => {
            const active = playbackRate === spd;
            return (
              <button
                key={spd}
                type="button"
                onClick={() => setPlaybackRate(spd)}
                className="font-mono-tabular cursor-pointer border-r border-[#2B2F37] px-2 py-1 text-[11px] last:border-r-0"
                style={{
                  backgroundColor: active ? "rgba(56, 189, 248, 0.18)" : "transparent",
                  color: active ? "#E0F2FE" : "#97A0AD",
                }}
              >
                {spd}x
              </button>
            );
          })}
        </div>
      </footer>
    </div>
  );
}
