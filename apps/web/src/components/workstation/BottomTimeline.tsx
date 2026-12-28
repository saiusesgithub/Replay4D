"use client";

import {
  ChevronLeft,
  ChevronRight,
  Pause,
  Play,
  Repeat,
  RotateCcw,
} from "lucide-react";
import { useCallback, useRef } from "react";
import { formatTimecode } from "@/lib/interpolation";
import { type PlaybackRate, useWorkstationStore } from "@/store/workstationStore";

const SPEEDS: PlaybackRate[] = [0.25, 0.5, 1, 2];

export function BottomTimeline() {
  const bundle = useWorkstationStore((s) => s.bundle);
  const isPlaying = useWorkstationStore((s) => s.isPlaying);
  const playbackRate = useWorkstationStore((s) => s.playbackRate);
  const loop = useWorkstationStore((s) => s.loop);
  const currentTimeS = useWorkstationStore((s) => s.currentTimeS);
  const selectedObjectId = useWorkstationStore((s) => s.selectedObjectId);
  const togglePlay = useWorkstationStore((s) => s.togglePlay);
  const restart = useWorkstationStore((s) => s.restart);
  const stepFrame = useWorkstationStore((s) => s.stepFrame);
  const setPlaybackRate = useWorkstationStore((s) => s.setPlaybackRate);
  const toggleLoop = useWorkstationStore((s) => s.toggleLoop);
  const seekTo = useWorkstationStore((s) => s.seekTo);
  const selectObject = useWorkstationStore((s) => s.selectObject);
  const jumpToEvidence = useWorkstationStore((s) => s.jumpToEvidence);

  const trackAreaRef = useRef<HTMLDivElement | null>(null);
  const draggingRef = useRef(false);
  const durationS = Math.max(0.1, bundle.timeline.duration_s);

  const timeFromClientX = useCallback(
    (clientX: number) => {
      const el = trackAreaRef.current;
      if (!el) return currentTimeS;
      const rect = el.getBoundingClientRect();
      const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
      return ratio * durationS;
    },
    [currentTimeS, durationS]
  );

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    draggingRef.current = true;
    e.currentTarget.setPointerCapture(e.pointerId);
    seekTo(timeFromClientX(e.clientX));
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!draggingRef.current) return;
    seekTo(timeFromClientX(e.clientX));
  };

  const handlePointerUp = () => {
    draggingRef.current = false;
  };

  const playheadPct = Math.max(0, Math.min(100, (currentTimeS / durationS) * 100));

  // Greedy interval row packing so overlapping timeline events never occlude each other
  const sortedMarkers = [...bundle.timeline.event_markers].sort((a, b) => a.start_s - b.start_s);
  const laneEndTimes: number[] = [];
  const packedEvents = sortedMarkers.map((marker) => {
    let laneIdx = laneEndTimes.findIndex((endS) => marker.start_s >= endS + 0.1);
    if (laneIdx === -1) {
      laneIdx = laneEndTimes.length;
      laneEndTimes.push(marker.end_s);
    } else {
      laneEndTimes[laneIdx] = marker.end_s;
    }
    return { marker, laneIdx };
  });
  const eventLaneCount = Math.max(1, laneEndTimes.length);
  const eventTrackHeightPx = eventLaneCount * 20;

  const ticks: number[] = [];
  const tickStep = durationS <= 12 ? 1 : durationS <= 30 ? 2 : 5;
  for (let t = 0; t <= durationS + 0.001; t += tickStep) {
    ticks.push(t);
  }

  return (
    <section
      aria-label="Synchronized timeline"
      className="flex h-full w-full flex-col overflow-hidden bg-[#17191D]"
    >
      {/* Transport bar */}
      <div className="flex h-9 shrink-0 items-center justify-between gap-3 border-b border-[#2B2F37] bg-[#14161A] px-3">
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={restart}
            aria-label="Restart"
            title="Restart (Home)"
            className="cursor-pointer border border-[#2B2F37] bg-[#1F2228] p-1 text-[#DCE2EC] hover:border-[#38BDF8]"
          >
            <RotateCcw className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => stepFrame(-1)}
            aria-label="Step back one frame"
            title="Step back (,)"
            className="cursor-pointer border border-[#2B2F37] bg-[#1F2228] p-1 text-[#DCE2EC] hover:border-[#38BDF8]"
          >
            <ChevronLeft className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={togglePlay}
            aria-label={isPlaying ? "Pause" : "Play"}
            title="Play / Pause (Space)"
            className="flex cursor-pointer items-center gap-1.5 border border-[#38BDF8] bg-[#0EA5E9]/20 px-2.5 py-0.5 text-[12px] font-medium text-[#E0F2FE]"
          >
            {isPlaying ? <Pause className="h-3 w-3" /> : <Play className="h-3 w-3" />}
            {isPlaying ? "Pause" : "Play"}
          </button>
          <button
            type="button"
            onClick={() => stepFrame(1)}
            aria-label="Step forward one frame"
            title="Step forward (.)"
            className="cursor-pointer border border-[#2B2F37] bg-[#1F2228] p-1 text-[#DCE2EC] hover:border-[#38BDF8]"
          >
            <ChevronRight className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={toggleLoop}
            aria-label="Toggle loop"
            aria-pressed={loop}
            title="Loop playback"
            className="cursor-pointer border p-1"
            style={{
              borderColor: loop ? "#38BDF8" : "#2B2F37",
              backgroundColor: loop ? "rgba(56, 189, 248, 0.14)" : "#1F2228",
              color: loop ? "#7DD3FC" : "#97A0AD",
            }}
          >
            <Repeat className="h-3.5 w-3.5" />
          </button>

          <span className="ml-2 font-mono-tabular text-[12px] text-[#ECEEF2]">
            {formatTimecode(currentTimeS)}
            <span className="text-[#64748B]"> / {formatTimecode(durationS)}</span>
          </span>
        </div>

        <div className="flex items-center gap-3">
          <div className="hidden items-center gap-3 text-[10px] text-[#97A0AD] md:flex">
            <span className="flex items-center gap-1">
              <span className="inline-block h-2 w-3 bg-[#38BDF8]/70" /> Observed
            </span>
            <span className="flex items-center gap-1">
              <span className="inline-block h-2 w-3 border border-dashed border-[#E59B2C] bg-[#E59B2C]/30" />{" "}
              Bridged
            </span>
            <span className="flex items-center gap-1">
              <span className="inline-block h-2 w-2 rotate-45 bg-[#E59B2C]" /> Event
            </span>
          </div>

          <div className="flex items-center border border-[#2B2F37] bg-[#111214]">
            {SPEEDS.map((spd) => {
              const active = playbackRate === spd;
              return (
                <button
                  key={spd}
                  type="button"
                  onClick={() => setPlaybackRate(spd)}
                  className="font-mono-tabular cursor-pointer border-r border-[#2B2F37] px-2 py-0.5 text-[11px] last:border-r-0"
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
        </div>
      </div>

      {/* Multi-track grid */}
      <div className="workstation-scroll grid min-h-0 flex-1 grid-cols-[148px_1fr] overflow-y-auto">
        {/* Track labels column */}
        <div className="border-r border-[#2B2F37] bg-[#14161A]">
          <div className="flex h-6 items-center border-b border-[#2B2F37] px-2 text-[10px] font-medium text-[#64748B]">
            Timecode
          </div>
          <div
            className="flex items-start border-b border-[#2B2F37] px-2 pt-1 text-[11px] text-[#97A0AD]"
            style={{ height: eventTrackHeightPx }}
          >
            Events ({bundle.timeline.event_markers.length})
          </div>
          {bundle.timeline.camera_clips.map((clip, i) => (
            <div
              key={clip.camera_id}
              className="flex h-6 items-center truncate border-b border-[#2B2F37]/70 px-2 font-mono-tabular text-[10px] text-[#97A0AD]"
            >
              Cam {String.fromCharCode(65 + i)} ({clip.start_scene_s >= 0 ? "+" : ""}
              {clip.start_scene_s.toFixed(1)}s)
            </div>
          ))}
          {bundle.timeline.object_spans.map((span) => {
            const active = span.object_id === selectedObjectId;
            return (
              <button
                key={span.object_id}
                type="button"
                onClick={() => selectObject(span.object_id)}
                className="flex h-6 w-full cursor-pointer items-center truncate border-b border-[#2B2F37]/50 px-2 text-left text-[11px]"
                style={{
                  backgroundColor: active ? "rgba(56, 189, 248, 0.14)" : "transparent",
                  color: active ? "#E0F2FE" : "#DCE2EC",
                }}
              >
                <span className="truncate">{span.display_label}</span>
              </button>
            );
          })}
        </div>

        {/* Scrubbable lanes column */}
        <div
          ref={trackAreaRef}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
          className="relative cursor-ew-resize select-none overflow-hidden bg-[#111214]"
        >
          {/* Ruler */}
          <div className="relative h-6 border-b border-[#2B2F37] bg-[#14161A]">
            {ticks.map((t) => {
              const leftPct = (t / durationS) * 100;
              return (
                <div
                  key={t}
                  className="pointer-events-none absolute top-0 bottom-0 border-l border-[#2B2F37]"
                  style={{ left: `${leftPct}%` }}
                >
                  <span className="ml-1 font-mono-tabular text-[10px] text-[#97A0AD]">
                    {t.toFixed(0)}s
                  </span>
                </div>
              );
            })}
          </div>

          {/* Events lane (non-overlapping stacked sub-rows) */}
          <div
            className="relative border-b border-[#2B2F37]"
            style={{ height: eventTrackHeightPx }}
          >
            {packedEvents.map(({ marker, laneIdx }) => {
              const leftPct = (marker.start_s / durationS) * 100;
              const widthPct = Math.max(2.0, ((marker.end_s - marker.start_s) / durationS) * 100);
              const color =
                marker.severity === "caution"
                  ? "#E05252"
                  : marker.severity === "notable"
                    ? "#E59B2C"
                    : "#38BDF8";
              return (
                <button
                  key={marker.event_id}
                  type="button"
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={() => jumpToEvidence(marker.start_s, marker.object_ids[0] ?? null)}
                  title={`${marker.title} (${marker.start_s.toFixed(1)}s–${marker.end_s.toFixed(1)}s)`}
                  className="absolute h-4 cursor-pointer overflow-hidden border px-1 text-left font-mono-tabular text-[9px] leading-none text-[#ECEEF2]"
                  style={{
                    top: laneIdx * 20 + 2,
                    left: `${leftPct}%`,
                    width: `${widthPct}%`,
                    borderColor: color,
                    backgroundColor: `${color}2E`,
                  }}
                >
                  <span className="block truncate leading-[14px]">{marker.title}</span>
                </button>
              );
            })}
          </div>

          {/* Camera clip lanes */}
          {bundle.timeline.camera_clips.map((clip) => {
            const leftPct = Math.max(0, (clip.start_scene_s / durationS) * 100);
            const endPct = Math.min(100, (clip.end_scene_s / durationS) * 100);
            return (
              <div key={clip.camera_id} className="relative h-6 border-b border-[#2B2F37]/70">
                <div
                  className="pointer-events-none absolute top-1 bottom-1 border border-[#3BB273]/50 bg-[#3BB273]/18"
                  style={{ left: `${leftPct}%`, width: `${Math.max(1, endPct - leftPct)}%` }}
                />
              </div>
            );
          })}

          {/* Object span lanes */}
          {bundle.timeline.object_spans.map((span) => {
            const active = span.object_id === selectedObjectId;
            return (
              <div
                key={span.object_id}
                className="relative h-6 border-b border-[#2B2F37]/50"
                style={{ backgroundColor: active ? "rgba(56, 189, 248, 0.05)" : "transparent" }}
              >
                {span.segments.map((seg, i) => {
                  const leftPct = (seg.start_s / durationS) * 100;
                  const widthPct = Math.max(0.8, ((seg.end_s - seg.start_s) / durationS) * 100);
                  const bridged = seg.mode === "bridged_occlusion";
                  return (
                    <div
                      key={`${span.object_id}-seg-${i}`}
                      className="pointer-events-none absolute top-1.5 bottom-1.5"
                      style={{
                        left: `${leftPct}%`,
                        width: `${widthPct}%`,
                        backgroundColor: bridged
                          ? "rgba(229, 155, 44, 0.25)"
                          : active
                            ? "rgba(56, 189, 248, 0.78)"
                            : "rgba(56, 189, 248, 0.36)",
                        border: bridged
                          ? "1px dashed #E59B2C"
                          : active
                            ? "1px solid #7DD3FC"
                            : "1px solid rgba(56, 189, 248, 0.45)",
                      }}
                    />
                  );
                })}
              </div>
            );
          })}

          {/* Vertical cyan playhead line */}
          <div
            className="pointer-events-none absolute top-0 bottom-0 z-10 w-[1.5px] bg-[#38BDF8]"
            style={{ left: `${playheadPct}%` }}
          >
            <div className="h-2.5 w-2.5 -translate-x-[4.25px] bg-[#38BDF8]" />
          </div>
        </div>
      </div>
    </section>
  );
}
