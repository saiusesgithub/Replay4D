"use client";

import dynamic from "next/dynamic";
import { useCallback, useEffect, useRef, useState } from "react";
import type { HealthResponse } from "@replay4d/contracts";
import { fetchHealth } from "@/lib/api";
import { useWorkstationStore } from "@/store/workstationStore";
import { BottomTimeline } from "./BottomTimeline";
import { LeftOutlinerPanel } from "./LeftOutlinerPanel";
import { RightInspectorPanel } from "./RightInspectorPanel";
import { TopToolbar } from "./TopToolbar";

const Viewport3D = dynamic(
  () => import("@/components/viewport3d/Viewport3D").then((m) => m.Viewport3D),
  {
    ssr: false,
    loading: () => (
      <div className="flex h-full w-full items-center justify-center bg-[#14171D] font-mono-tabular text-[12px] text-[#97A0AD]">
        Initializing WebGL 3D viewport...
      </div>
    ),
  }
);

interface WorkstationShellProps {
  evidenceSlot?: React.ReactNode;
  geminiSlot?: React.ReactNode;
  calibrateView?: React.ReactNode;
  ingestView?: React.ReactNode;
  onAssociationDecision?: (associationId: string, decision: "confirmed" | "rejected") => void;
  associationNotice?: string | null;
}

function DefaultEvidencePreview() {
  const bundle = useWorkstationStore((s) => s.bundle);
  const activeCameraId = useWorkstationStore((s) => s.activeCameraId);
  const setActiveCameraId = useWorkstationStore((s) => s.setActiveCameraId);
  const cam = bundle.cameras.find((c) => c.camera_id === activeCameraId) ?? bundle.cameras[0];

  return (
    <div className="space-y-3 p-3 text-[12px]">
      <div className="flex gap-1">
        {bundle.cameras.map((c, idx) => (
          <button
            key={c.camera_id}
            type="button"
            onClick={() => setActiveCameraId(c.camera_id)}
            className="flex-1 cursor-pointer border px-2 py-1 text-[11px]"
            style={{
              borderColor: c.camera_id === cam?.camera_id ? "#38BDF8" : "#2B2F37",
              backgroundColor:
                c.camera_id === cam?.camera_id ? "rgba(56, 189, 248, 0.14)" : "#1F2228",
              color: c.camera_id === cam?.camera_id ? "#E0F2FE" : "#97A0AD",
            }}
          >
            Cam {String.fromCharCode(65 + idx)}
          </button>
        ))}
      </div>
      {cam && (
        <div className="border border-[#2B2F37] bg-[#111214] p-3 text-[11px] text-[#97A0AD]">
          <div className="mb-1 font-medium text-[#DCE2EC]">{cam.label}</div>
          <div className="font-mono-tabular">
            {cam.video.width_px}×{cam.video.height_px} @ {cam.video.nominal_fps}fps ·{" "}
            {cam.video.duration_s.toFixed(1)}s
          </div>
          <p className="mt-2 text-[#64748B]">
            Source video monitor & 2D track overlay connect here in Milestone C.
          </p>
        </div>
      )}
    </div>
  );
}

function DefaultGeminiPreview() {
  const bundle = useWorkstationStore((s) => s.bundle);
  const jumpToEvidence = useWorkstationStore((s) => s.jumpToEvidence);
  const analysis = bundle.gemini_analysis;

  return (
    <div className="space-y-3 p-3 text-[12px]">
      <div className="flex items-center justify-between border-b border-[#2B2F37] pb-2">
        <span className="font-semibold text-[#ECEEF2]">Scene analysis</span>
        <span className="font-mono-tabular text-[10px] text-[#E59B2C]">
          {analysis.provenance}
        </span>
      </div>
      {analysis.scene_summary && (
        <p className="text-[12px] leading-relaxed text-[#DCE2EC]">{analysis.scene_summary}</p>
      )}
      <div className="space-y-1.5">
        <div className="text-[11px] font-medium text-[#97A0AD]">
          Event annotations ({analysis.events.length})
        </div>
        {analysis.events.map((evt) => (
          <button
            key={evt.event_id}
            type="button"
            onClick={() => jumpToEvidence(evt.start_s, evt.involved_object_ids[0] ?? null)}
            className="w-full cursor-pointer border border-[#2B2F37] bg-[#1F2228] p-2 text-left hover:border-[#38BDF8]"
          >
            <div className="font-mono-tabular text-[10px] text-[#38BDF8]">
              {evt.start_s.toFixed(1)}s–{evt.end_s.toFixed(1)}s · {evt.confidence_level}
            </div>
            <div className="mt-0.5 text-[12px] font-medium text-[#ECEEF2]">{evt.title}</div>
          </button>
        ))}
      </div>
    </div>
  );
}

export function WorkstationShell({
  evidenceSlot,
  geminiSlot,
  calibrateView,
  ingestView,
  onAssociationDecision,
  associationNotice,
}: WorkstationShellProps) {
  const bundle = useWorkstationStore((s) => s.bundle);
  const workspaceMode = useWorkstationStore((s) => s.workspaceMode);
  const leftPanelOpen = useWorkstationStore((s) => s.leftPanelOpen);
  const rightPanelOpen = useWorkstationStore((s) => s.rightPanelOpen);
  const timelineOpen = useWorkstationStore((s) => s.timelineOpen);

  const [backendHealth, setBackendHealth] = useState<HealthResponse | null>(null);
  const [backendChecked, setBackendChecked] = useState(false);

  // Resizable panel dimensions (desktop-first defaults giving 3D viewport majority width)
  const [leftWidth, setLeftWidth] = useState(236);
  const [rightWidth, setRightWidth] = useState(320);
  const [timelineHeight, setTimelineHeight] = useState(232);
  const dragStateRef = useRef<{
    kind: "left" | "right" | "timeline";
    startPos: number;
    startSize: number;
  } | null>(null);

  useEffect(() => {
    let active = true;
    fetchHealth()
      .then((res) => {
        if (!active) return;
        setBackendHealth(res);
        setBackendChecked(true);
      })
      .catch(() => {
        if (!active) return;
        setBackendHealth(null);
        setBackendChecked(true);
      });
    return () => {
      active = false;
    };
  }, []);

  // Keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable)
      ) {
        return;
      }

      const store = useWorkstationStore.getState();
      if (e.code === "Space") {
        e.preventDefault();
        store.togglePlay();
      } else if (e.key === ",") {
        e.preventDefault();
        store.stepFrame(-1);
      } else if (e.key === ".") {
        e.preventDefault();
        store.stepFrame(1);
      } else if (e.key === "ArrowLeft") {
        e.preventDefault();
        store.seekTo(store.currentTimeS - 1.0);
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        store.seekTo(store.currentTimeS + 1.0);
      } else if (e.key === "1") {
        store.setCameraPreset("orbit");
      } else if (e.key === "2") {
        store.setCameraPreset("top");
      } else if (e.key === "3") {
        store.setCameraPreset("perspective");
      } else if (e.key === "4") {
        store.setCameraPreset("follow");
      } else if (e.key.toLowerCase() === "f") {
        store.focusSelectedObject();
      } else if (e.key.toLowerCase() === "t") {
        store.toggleOverlay("trails");
      } else if (e.key.toLowerCase() === "u") {
        store.toggleOverlay("uncertainty");
      } else if (e.key === "Escape") {
        store.selectObject(null);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const beginResize = useCallback(
    (kind: "left" | "right" | "timeline", e: React.PointerEvent) => {
      e.preventDefault();
      dragStateRef.current = {
        kind,
        startPos: kind === "timeline" ? e.clientY : e.clientX,
        startSize:
          kind === "left" ? leftWidth : kind === "right" ? rightWidth : timelineHeight,
      };
      document.body.style.cursor = kind === "timeline" ? "ns-resize" : "ew-resize";

      const onMove = (ev: PointerEvent) => {
        const drag = dragStateRef.current;
        if (!drag) return;
        const delta =
          drag.kind === "timeline" ? ev.clientY - drag.startPos : ev.clientX - drag.startPos;
        if (drag.kind === "left") {
          setLeftWidth(Math.max(180, Math.min(360, drag.startSize + delta)));
        } else if (drag.kind === "right") {
          setRightWidth(Math.max(260, Math.min(480, drag.startSize - delta)));
        } else {
          setTimelineHeight(Math.max(120, Math.min(340, drag.startSize - delta)));
        }
      };

      const onUp = () => {
        dragStateRef.current = null;
        document.body.style.cursor = "auto";
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onUp);
      };

      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onUp);
    },
    [leftWidth, rightWidth, timelineHeight]
  );

  return (
    <div className="flex h-screen w-screen flex-col overflow-hidden bg-[#111214] text-[#ECEEF2]">
      <TopToolbar backendHealth={backendHealth} backendChecked={backendChecked} />

      {/* Persistent Synthetic Test Fixture banner */}
      {bundle.project.is_synthetic && (
        <div
          role="status"
          className="flex shrink-0 items-center justify-between gap-3 border-b border-[#E59B2C]/60 bg-[#271F12] px-3 py-1 text-[11px] font-medium text-[#F6D399]"
        >
          <span className="truncate">
            <strong className="text-[#FBBF24]">Synthetic Test Fixture</strong>
            {bundle.project.synthetic_notice
              ? ` · ${bundle.project.synthetic_notice.replace(/^Synthetic test fixture\s*[—-]\s*/i, "")}`
              : ""}
          </span>
          <span className="shrink-0 font-mono-tabular text-[10px] text-[#E59B2C]">
            is_synthetic: true
          </span>
        </div>
      )}

      {/* Middle 3-column workstation body */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        {leftPanelOpen && workspaceMode === "replay" && (
          <>
            <div className="shrink-0 overflow-hidden" style={{ width: leftWidth }}>
              <LeftOutlinerPanel />
            </div>
            <div
              role="separator"
              aria-orientation="vertical"
              aria-label="Resize left outliner"
              onPointerDown={(e) => beginResize("left", e)}
              className="w-1 shrink-0 cursor-ew-resize border-r border-[#2B2F37] bg-[#111214] hover:bg-[#38BDF8]/50"
            />
          </>
        )}

        {/* Dominant central workspace (keep Viewport3D mounted to preserve WebGL context & avoid R3F Html unmount races) */}
        <main className="relative min-h-0 min-w-0 flex-1 overflow-hidden bg-[#14171D]">
          <div className={workspaceMode === "replay" ? "h-full w-full" : "hidden"}>
            <Viewport3D />
          </div>
          {workspaceMode === "calibrate" &&
            (calibrateView ?? (
              <div className="flex h-full items-center justify-center p-6 text-[13px] text-[#97A0AD]">
                Manual calibration workbench loads in Milestone C.
              </div>
            ))}
          {workspaceMode === "ingest" &&
            (ingestView ?? (
              <div className="flex h-full items-center justify-center p-6 text-[13px] text-[#97A0AD]">
                Project ingest & reconstruction jobs view loads in Milestone C.
              </div>
            ))}
        </main>

        {rightPanelOpen && workspaceMode === "replay" && (
          <>
            <div
              role="separator"
              aria-orientation="vertical"
              aria-label="Resize right inspector"
              onPointerDown={(e) => beginResize("right", e)}
              className="w-1 shrink-0 cursor-ew-resize border-l border-[#2B2F37] bg-[#111214] hover:bg-[#38BDF8]/50"
            />
            <div className="shrink-0 overflow-hidden" style={{ width: rightWidth }}>
              <RightInspectorPanel
                evidenceSlot={evidenceSlot ?? <DefaultEvidencePreview />}
                geminiSlot={geminiSlot ?? <DefaultGeminiPreview />}
                onAssociationDecision={onAssociationDecision}
                associationNotice={associationNotice}
              />
            </div>
          </>
        )}
      </div>

      {/* Resizable bottom full-width timeline */}
      {timelineOpen && workspaceMode === "replay" && (
        <>
          <div
            role="separator"
            aria-orientation="horizontal"
            aria-label="Resize bottom timeline"
            onPointerDown={(e) => beginResize("timeline", e)}
            className="h-1 shrink-0 cursor-ns-resize border-t border-[#2B2F37] bg-[#111214] hover:bg-[#38BDF8]/50"
          />
          <div className="shrink-0 overflow-hidden" style={{ height: timelineHeight }}>
            <BottomTimeline />
          </div>
        </>
      )}
    </div>
  );
}
