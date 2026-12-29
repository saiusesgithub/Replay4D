"use client";

import {
  PanelBottom,
  PanelLeft,
  PanelRight,
  RotateCcw,
} from "lucide-react";
import type { HealthResponse } from "@replay4d/contracts";
import { DEFAULT_API_BASE_URL } from "@/lib/api";
import { type WorkspaceMode, useWorkstationStore } from "@/store/workstationStore";

interface TopToolbarProps {
  backendHealth: HealthResponse | null;
  backendChecked: boolean;
}

const MODES: Array<{ id: WorkspaceMode; label: string }> = [
  { id: "replay", label: "3D Replay" },
  { id: "calibrate", label: "Calibrate" },
  { id: "ingest", label: "Ingest & Jobs" },
];

export function TopToolbar({ backendHealth, backendChecked }: TopToolbarProps) {
  const bundle = useWorkstationStore((s) => s.bundle);
  const dataSourceMode = useWorkstationStore((s) => s.dataSourceMode);
  const workspaceMode = useWorkstationStore((s) => s.workspaceMode);
  const leftPanelOpen = useWorkstationStore((s) => s.leftPanelOpen);
  const rightPanelOpen = useWorkstationStore((s) => s.rightPanelOpen);
  const timelineOpen = useWorkstationStore((s) => s.timelineOpen);
  const setWorkspaceMode = useWorkstationStore((s) => s.setWorkspaceMode);
  const toggleLeftPanel = useWorkstationStore((s) => s.toggleLeftPanel);
  const toggleRightPanel = useWorkstationStore((s) => s.toggleRightPanel);
  const toggleTimeline = useWorkstationStore((s) => s.toggleTimeline);
  const resetToSyntheticFixture = useWorkstationStore((s) => s.resetToSyntheticFixture);

  return (
    <header className="flex h-10 shrink-0 items-center justify-between gap-2 border-b border-[#2B2F37] bg-[#17191D] px-3">
      {/* Left: Brand & Project */}
      <div className="flex min-w-0 items-center gap-3">
        <span className="shrink-0 text-[14px] font-semibold tracking-tight text-[#ECEEF2]">
          Replay4D
        </span>
        <span className="h-4 w-px shrink-0 bg-[#2B2F37]" aria-hidden="true" />
        <button
          type="button"
          onClick={() => setWorkspaceMode("ingest")}
          className="truncate text-left text-[12px] text-[#DCE2EC] hover:text-[#38BDF8]"
          title="Open project selector and ingest view"
        >
          {bundle.project.name}
        </button>
        {dataSourceMode === "live_backend" && (
          <button
            type="button"
            onClick={resetToSyntheticFixture}
            title="Switch back to canonical synthetic demo fixture"
            className="flex shrink-0 cursor-pointer items-center gap-1 border border-[#2B2F37] bg-[#1F2228] px-1.5 py-0.5 text-[11px] text-[#97A0AD] hover:text-[#ECEEF2]"
          >
            <RotateCcw className="h-3 w-3" />
            Fixture
          </button>
        )}
      </div>

      {/* Center: Mode Switcher */}
      <nav
        aria-label="Workspace mode"
        className="flex shrink-0 items-center border border-[#2B2F37] bg-[#111214]"
      >
        {MODES.map((m) => {
          const active = workspaceMode === m.id;
          return (
            <button
              key={m.id}
              type="button"
              onClick={() => setWorkspaceMode(m.id)}
              aria-pressed={active}
              className="cursor-pointer border-r border-[#2B2F37] px-2.5 py-1 text-[12px] font-medium last:border-r-0"
              style={{
                backgroundColor: active ? "rgba(56, 189, 248, 0.16)" : "transparent",
                color: active ? "#E0F2FE" : "#97A0AD",
                transition:
                  "background-color 140ms cubic-bezier(0.22, 1, 0.36, 1), color 140ms cubic-bezier(0.22, 1, 0.36, 1)",
              }}
            >
              {m.label}
            </button>
          );
        })}
      </nav>

      {/* Right: Backend status + Panel toggles */}
      <div className="flex shrink-0 items-center gap-2.5">
        <span
          className="hidden items-center gap-1.5 font-mono-tabular text-[11px] text-[#97A0AD] xl:flex"
          title={`Backend API connection status (${DEFAULT_API_BASE_URL})`}
        >
          <span
            className="h-1.5 w-1.5 rounded-full"
            style={{
              backgroundColor: backendHealth
                ? "#3BB273"
                : backendChecked
                  ? "#E59B2C"
                  : "#64748B",
            }}
          />
          {backendHealth ? `API ${backendHealth.status}` : backendChecked ? "API offline" : "API..."}
        </span>

        <div className="flex items-center border border-[#2B2F37] bg-[#111214]">
          <button
            type="button"
            onClick={toggleLeftPanel}
            aria-label="Toggle left outliner panel"
            aria-pressed={leftPanelOpen}
            title="Toggle outliner"
            className="cursor-pointer border-r border-[#2B2F37] p-1"
            style={{
              backgroundColor: leftPanelOpen ? "#1F2228" : "transparent",
              color: leftPanelOpen ? "#ECEEF2" : "#64748B",
            }}
          >
            <PanelLeft className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={toggleTimeline}
            aria-label="Toggle bottom timeline panel"
            aria-pressed={timelineOpen}
            title="Toggle timeline"
            className="cursor-pointer border-r border-[#2B2F37] p-1"
            style={{
              backgroundColor: timelineOpen ? "#1F2228" : "transparent",
              color: timelineOpen ? "#ECEEF2" : "#64748B",
            }}
          >
            <PanelBottom className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={toggleRightPanel}
            aria-label="Toggle right inspector panel"
            aria-pressed={rightPanelOpen}
            title="Toggle inspector"
            className="cursor-pointer p-1"
            style={{
              backgroundColor: rightPanelOpen ? "#1F2228" : "transparent",
              color: rightPanelOpen ? "#ECEEF2" : "#64748B",
            }}
          >
            <PanelRight className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>
    </header>
  );
}
