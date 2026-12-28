"use client";

import { useCallback, useEffect, useState } from "react";
import type { HealthResponse, SceneReconstructionBundle } from "@replay4d/contracts";
import {
  DEFAULT_API_BASE_URL,
  fetchHealth,
  fetchSyntheticFixtureFromApi,
} from "@/lib/api";

interface FoundationShellProps {
  initialFixture: SceneReconstructionBundle;
}

const PROVENANCE_COLOR: Record<string, string> = {
  measured: "var(--status-measured)",
  estimated: "var(--status-estimated)",
  inferred: "var(--status-inferred)",
  unavailable: "var(--status-unavailable)",
};

export function FoundationShell({ initialFixture }: FoundationShellProps) {
  const [bundle, setBundle] = useState<SceneReconstructionBundle>(initialFixture);
  const [sourceLabel, setSourceLabel] = useState<string>("Workspace contract (@replay4d/contracts)");
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [healthError, setHealthError] = useState<string | null>(null);
  const [checking, setChecking] = useState<boolean>(false);

  const checkBackend = useCallback(async () => {
    setChecking(true);
    setHealthError(null);
    try {
      const result = await fetchHealth();
      setHealth(result);
    } catch (err) {
      setHealth(null);
      setHealthError(err instanceof Error ? err.message : "Backend unreachable");
    } finally {
      setChecking(false);
    }
  }, []);

  const syncFixtureFromApi = useCallback(async () => {
    setChecking(true);
    setHealthError(null);
    try {
      const apiBundle = await fetchSyntheticFixtureFromApi();
      setBundle(apiBundle);
      setSourceLabel(`Backend API (${DEFAULT_API_BASE_URL}/api/v1/fixtures/synthetic-intersection)`);
    } catch (err) {
      setHealthError(err instanceof Error ? err.message : "Failed to load fixture from API");
    } finally {
      setChecking(false);
    }
  }, []);

  useEffect(() => {
    void checkBackend();
  }, [checkBackend]);

  return (
    <div
      className="flex min-h-screen flex-col"
      style={{ backgroundColor: "var(--bg-shell)", color: "var(--text-primary)" }}
    >
      <header
        className="flex h-11 items-center justify-between border-b px-4"
        style={{ backgroundColor: "var(--bg-panel)", borderColor: "var(--border-hairline)" }}
      >
        <div className="flex items-center gap-4">
          <span className="text-base font-semibold tracking-tight">Replay4D</span>
          <span className="text-[13px]" style={{ color: "var(--text-muted)" }}>
            Shared workstation foundation · Schema {bundle.schema_version}
          </span>
        </div>

        <div className="flex items-center gap-3">
          <span className="font-mono-tabular text-[13px]" style={{ color: "var(--text-muted)" }}>
            API:{" "}
            <span
              style={{
                color: health ? "var(--status-measured)" : "var(--status-unavailable)",
              }}
            >
              {health ? `${health.status} (${health.detector_backend_default})` : "unreachable"}
            </span>
          </span>
          <button
            type="button"
            onClick={() => void syncFixtureFromApi()}
            disabled={checking}
            className="cursor-pointer rounded border px-3 py-1 text-[13px] font-medium"
            style={{
              backgroundColor: "var(--bg-elevated)",
              borderColor: "var(--accent-amber)",
              color: "var(--text-primary)",
              transition: "background-color 160ms cubic-bezier(0.22, 1, 0.36, 1)",
            }}
          >
            {checking ? "Checking..." : "Verify API fixture"}
          </button>
        </div>
      </header>

      {bundle.project.is_synthetic && bundle.project.synthetic_notice && (
        <div
          role="status"
          className="border-b px-4 py-1.5 text-[13px] font-medium"
          style={{
            backgroundColor: "#292114",
            borderColor: "var(--accent-amber)",
            color: "#F6D399",
          }}
        >
          {bundle.project.synthetic_notice}
        </div>
      )}

      <main className="grid flex-1 grid-cols-1 lg:grid-cols-[1fr_360px]">
        <section
          className="flex flex-col border-b lg:border-r lg:border-b-0"
          style={{ borderColor: "var(--border-hairline)" }}
        >
          <div
            className="flex items-center justify-between border-b px-4 py-2.5"
            style={{ backgroundColor: "var(--bg-panel)", borderColor: "var(--border-hairline)" }}
          >
            <h1 className="text-[16px] font-semibold">
              {bundle.project.name}
            </h1>
            <span className="font-mono-tabular text-[12px]" style={{ color: "var(--text-muted)" }}>
              Source: {sourceLabel}
            </span>
          </div>

          <div className="p-4">
            <p className="mb-4 max-w-[65ch] text-[13px]" style={{ color: "var(--text-muted)" }}>
              Phase 1A establishes the shared contracts, canonical fixture, and minimal runnable
              frontend/backend foundation. The interactive 3D viewport, timeline, CV pipeline, and
              Gemini runtime plug into these verified schemas in subsequent developer branches.
            </p>

            <h2 className="mb-2 text-[13px] font-semibold">Tracked world objects</h2>
            <div
              className="overflow-x-auto border"
              style={{ borderColor: "var(--border-hairline)", backgroundColor: "var(--bg-panel)" }}
            >
              <table className="w-full border-collapse text-left text-[12px]">
                <thead>
                  <tr
                    className="border-b"
                    style={{
                      borderColor: "var(--border-hairline)",
                      backgroundColor: "var(--bg-elevated)",
                      color: "var(--text-muted)",
                    }}
                  >
                    <th className="px-3 py-2 font-medium">Object</th>
                    <th className="px-3 py-2 font-medium">Class</th>
                    <th className="px-3 py-2 font-medium">Dimensions (L×W×H m)</th>
                    <th className="px-3 py-2 font-medium">Active span</th>
                    <th className="px-3 py-2 font-medium">Samples</th>
                    <th className="px-3 py-2 font-medium">Mean ±m</th>
                    <th className="px-3 py-2 font-medium">Provenance</th>
                  </tr>
                </thead>
                <tbody>
                  {bundle.world_objects.map((obj) => (
                    <tr
                      key={obj.object_id}
                      className="border-b last:border-b-0"
                      style={{ borderColor: "var(--border-hairline)" }}
                    >
                      <td className="px-3 py-2 font-medium">
                        {obj.display_label}{" "}
                        <span className="font-mono-tabular" style={{ color: "var(--text-muted)" }}>
                          ({obj.object_id})
                        </span>
                      </td>
                      <td className="px-3 py-2">{obj.class_name}</td>
                      <td className="font-mono-tabular px-3 py-2">
                        {obj.dimensions_m.length_m.toFixed(1)}×{obj.dimensions_m.width_m.toFixed(2)}×
                        {obj.dimensions_m.height_m.toFixed(2)}
                      </td>
                      <td className="font-mono-tabular px-3 py-2">
                        {obj.first_seen_s.toFixed(1)}s–{obj.last_seen_s.toFixed(1)}s
                      </td>
                      <td className="font-mono-tabular px-3 py-2">{obj.samples.length}</td>
                      <td className="font-mono-tabular px-3 py-2">
                        ±{obj.mean_uncertainty_m.toFixed(2)}
                      </td>
                      <td
                        className="px-3 py-2 font-medium"
                        style={{ color: PROVENANCE_COLOR[obj.provenance] }}
                      >
                        {obj.provenance}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <h2 className="mt-5 mb-2 text-[13px] font-semibold">Cameras & calibration</h2>
            <div
              className="overflow-x-auto border"
              style={{ borderColor: "var(--border-hairline)", backgroundColor: "var(--bg-panel)" }}
            >
              <table className="w-full border-collapse text-left text-[12px]">
                <thead>
                  <tr
                    className="border-b"
                    style={{
                      borderColor: "var(--border-hairline)",
                      backgroundColor: "var(--bg-elevated)",
                      color: "var(--text-muted)",
                    }}
                  >
                    <th className="px-3 py-2 font-medium">Camera</th>
                    <th className="px-3 py-2 font-medium">Resolution</th>
                    <th className="px-3 py-2 font-medium">Sync offset</th>
                    <th className="px-3 py-2 font-medium">Points</th>
                    <th className="px-3 py-2 font-medium">Reproj RMSE</th>
                    <th className="px-3 py-2 font-medium">Grade</th>
                  </tr>
                </thead>
                <tbody>
                  {bundle.cameras.map((cam) => (
                    <tr
                      key={cam.camera_id}
                      className="border-b last:border-b-0"
                      style={{ borderColor: "var(--border-hairline)" }}
                    >
                      <td className="px-3 py-2 font-medium">{cam.label}</td>
                      <td className="font-mono-tabular px-3 py-2">
                        {cam.video.width_px}×{cam.video.height_px} @ {cam.video.nominal_fps}fps
                      </td>
                      <td className="font-mono-tabular px-3 py-2">
                        {cam.sync.sync_offset_s >= 0 ? "+" : ""}
                        {cam.sync.sync_offset_s.toFixed(2)}s
                      </td>
                      <td className="font-mono-tabular px-3 py-2">
                        {cam.calibration.correspondences.length}
                      </td>
                      <td className="font-mono-tabular px-3 py-2">
                        {cam.calibration.reprojection_rmse_m !== null
                          ? `${cam.calibration.reprojection_rmse_m.toFixed(2)} m`
                          : "unavailable"}
                      </td>
                      <td className="px-3 py-2">{cam.calibration.calibration_grade}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </section>

        <aside
          className="flex flex-col"
          style={{ backgroundColor: "var(--bg-panel)" }}
        >
          <div
            className="border-b px-4 py-2.5"
            style={{ borderColor: "var(--border-hairline)" }}
          >
            <h2 className="text-[13px] font-semibold">Foundation diagnostics</h2>
          </div>

          <div className="divide-y px-4" style={{ borderColor: "var(--border-hairline)" }}>
            <div className="py-3">
              <div className="mb-1 text-[12px] font-medium" style={{ color: "var(--text-muted)" }}>
                Backend health ({DEFAULT_API_BASE_URL})
              </div>
              {health ? (
                <dl className="font-mono-tabular grid grid-cols-2 gap-y-1 text-[12px]">
                  <dt style={{ color: "var(--text-muted)" }}>Service</dt>
                  <dd>{health.service}</dd>
                  <dt style={{ color: "var(--text-muted)" }}>Contracts</dt>
                  <dd>{health.contracts_available ? "loaded" : "missing"}</dd>
                  <dt style={{ color: "var(--text-muted)" }}>Gemini</dt>
                  <dd>{health.gemini_status}</dd>
                  <dt style={{ color: "var(--text-muted)" }}>Detector</dt>
                  <dd>{health.detector_backend_default}</dd>
                </dl>
              ) : (
                <p className="text-[12px]" style={{ color: "var(--status-unavailable)" }}>
                  {healthError ?? "Start apps/api with uvicorn to verify live HTTP parity."}
                </p>
              )}
            </div>

            <div className="py-3">
              <div className="mb-1 text-[12px] font-medium" style={{ color: "var(--text-muted)" }}>
                Scene summary & static geometry
              </div>
              <dl className="font-mono-tabular grid grid-cols-2 gap-y-1 text-[12px]">
                <dt style={{ color: "var(--text-muted)" }}>Coordinate frame</dt>
                <dd>{bundle.project.coordinate_system}</dd>
                <dt style={{ color: "var(--text-muted)" }}>Road arms</dt>
                <dd>{bundle.static_scene.road_arms.length}</dd>
                <dt style={{ color: "var(--text-muted)" }}>Static props</dt>
                <dd>{bundle.static_scene.props.length}</dd>
                <dt style={{ color: "var(--text-muted)" }}>Duration</dt>
                <dd>{bundle.timeline.duration_s.toFixed(1)} s</dd>
                <dt style={{ color: "var(--text-muted)" }}>Associations</dt>
                <dd>{bundle.associations.length}</dd>
                <dt style={{ color: "var(--text-muted)" }}>Gemini events</dt>
                <dd>{bundle.gemini_analysis.events.length}</dd>
              </dl>
            </div>

            <div className="py-3">
              <div className="mb-1 text-[12px] font-medium" style={{ color: "var(--text-muted)" }}>
                Confidence & warnings
              </div>
              <p className="mb-2 text-[12px]" style={{ color: "var(--text-muted)" }}>
                {bundle.confidence.disclaimer}
              </p>
              <ul className="space-y-1.5 text-[12px]">
                {bundle.confidence.warnings.map((w) => (
                  <li key={w.code}>
                    <span className="font-mono-tabular font-medium" style={{ color: "var(--accent-amber)" }}>
                      {w.code}
                    </span>
                    <div style={{ color: "var(--text-muted)" }}>{w.message}</div>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </aside>
      </main>
    </div>
  );
}
