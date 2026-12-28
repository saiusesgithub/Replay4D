"use client";

import { AlertTriangle, Check, Crosshair, X } from "lucide-react";
import { evaluateWorldObjectAtTime } from "@/lib/interpolation";
import { type RightTab, useWorkstationStore } from "@/store/workstationStore";

const PROVENANCE_COLOR: Record<string, string> = {
  measured: "#3BB273",
  estimated: "#38BDF8",
  inferred: "#E59B2C",
  unavailable: "#E05252",
};

interface RightInspectorPanelProps {
  evidenceSlot: React.ReactNode;
  geminiSlot: React.ReactNode;
  onAssociationDecision?: (associationId: string, decision: "confirmed" | "rejected") => void;
  associationNotice?: string | null;
}

const TABS: Array<{ id: RightTab; label: string }> = [
  { id: "inspector", label: "Properties" },
  { id: "evidence", label: "Video" },
  { id: "gemini", label: "Gemini" },
];

export function RightInspectorPanel({
  evidenceSlot,
  geminiSlot,
  onAssociationDecision,
  associationNotice,
}: RightInspectorPanelProps) {
  const bundle = useWorkstationStore((s) => s.bundle);
  const currentTimeS = useWorkstationStore((s) => s.currentTimeS);
  const selectedObjectId = useWorkstationStore((s) => s.selectedObjectId);
  const rightTab = useWorkstationStore((s) => s.rightTab);
  const setRightTab = useWorkstationStore((s) => s.setRightTab);
  const focusSelectedObject = useWorkstationStore((s) => s.focusSelectedObject);

  const selectedObj = bundle.world_objects.find((o) => o.object_id === selectedObjectId) ?? null;
  const evaluated = selectedObj
    ? evaluateWorldObjectAtTime(selectedObj, currentTimeS, bundle.timeline.interpolation_policy)
    : null;

  const relatedAssociations = selectedObj
    ? bundle.associations.filter((a) => a.world_object_id === selectedObj.object_id)
    : [];

  return (
    <aside className="flex h-full w-full flex-col overflow-hidden bg-[#17191D]">
      {/* Tab bar */}
      <div className="flex h-8 shrink-0 items-stretch border-b border-[#2B2F37] bg-[#14161A]">
        {TABS.map((t) => {
          const active = rightTab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setRightTab(t.id)}
              className="flex-1 cursor-pointer border-b-2 text-[11px] font-medium"
              style={{
                borderBottomColor: active ? "#38BDF8" : "transparent",
                backgroundColor: active ? "#17191D" : "transparent",
                color: active ? "#ECEEF2" : "#97A0AD",
                transition:
                  "background-color 140ms cubic-bezier(0.22, 1, 0.36, 1), color 140ms cubic-bezier(0.22, 1, 0.36, 1)",
              }}
            >
              {t.label}
            </button>
          );
        })}
      </div>

      {/* Tab body */}
      <div className="workstation-scroll min-h-0 flex-1 overflow-y-auto">
        {rightTab === "inspector" && (
          <div className="divide-y divide-[#2B2F37]">
            {/* Selected Object Telemetry */}
            <div className="p-3">
              <div className="mb-2 flex items-center justify-between">
                <span className="text-[11px] font-semibold text-[#97A0AD]">
                  Selected object
                </span>
                {selectedObj && (
                  <button
                    type="button"
                    onClick={focusSelectedObject}
                    className="flex cursor-pointer items-center gap-1 border border-[#2B2F37] bg-[#1F2228] px-1.5 py-0.5 text-[10px] text-[#DCE2EC] hover:border-[#38BDF8]"
                    title="Follow selected object in 3D (F)"
                  >
                    <Crosshair className="h-3 w-3" />
                    Follow
                  </button>
                )}
              </div>

              {selectedObj && evaluated ? (
                <div className="space-y-2.5">
                  <div>
                    <div className="text-[13px] font-semibold text-[#ECEEF2]">
                      {selectedObj.display_label}
                    </div>
                    <div className="font-mono-tabular text-[11px] text-[#97A0AD]">
                      {selectedObj.object_id} · {selectedObj.class_name}
                      {selectedObj.subtype ? ` / ${selectedObj.subtype}` : ""}
                    </div>
                  </div>

                  <dl className="font-mono-tabular grid grid-cols-[96px_1fr] gap-x-2 gap-y-1.5 text-[11px]">
                    <dt className="text-[#97A0AD]">State</dt>
                    <dd
                      style={{
                        color: !evaluated.visible
                          ? "#E05252"
                          : evaluated.interpolation_mode === "bridged_occlusion"
                            ? "#E59B2C"
                            : "#3BB273",
                      }}
                    >
                      {evaluated.visible ? evaluated.interpolation_mode : "unavailable"}
                    </dd>

                    <dt className="text-[#97A0AD]">Position (m)</dt>
                    <dd className="text-[#ECEEF2]">
                      {evaluated.visible
                        ? `X ${evaluated.position.x.toFixed(2)}  Z ${evaluated.position.z.toFixed(2)}`
                        : "unavailable"}
                    </dd>

                    <dt className="text-[#97A0AD]">Speed</dt>
                    <dd className="text-[#ECEEF2]">
                      {evaluated.visible ? `${evaluated.speed_mps.toFixed(2)} m/s` : "—"}
                    </dd>

                    <dt className="text-[#97A0AD]">Heading</dt>
                    <dd className="text-[#ECEEF2]">
                      {evaluated.visible
                        ? `${((evaluated.yaw_rad * 180) / Math.PI).toFixed(1)}°`
                        : "—"}
                    </dd>

                    <dt className="text-[#97A0AD]">Uncertainty</dt>
                    <dd className="text-[#ECEEF2]">
                      {evaluated.position_uncertainty_m !== null
                        ? `±${evaluated.position_uncertainty_m.toFixed(2)} m`
                        : "unavailable"}
                    </dd>

                    <dt className="text-[#97A0AD]">Active cams</dt>
                    <dd className="text-[#DCE2EC]">
                      {evaluated.active_camera_ids.length > 0
                        ? evaluated.active_camera_ids.join(", ")
                        : evaluated.visible
                          ? "none (bridged)"
                          : "—"}
                    </dd>

                    <dt className="text-[#97A0AD]">Source tracks</dt>
                    <dd className="text-[#97A0AD]">{selectedObj.source_track_ids.join(", ")}</dd>

                    <dt className="text-[#97A0AD]">Dimensions</dt>
                    <dd className="text-[#97A0AD]">
                      {selectedObj.dimensions_m.length_m.toFixed(1)}×
                      {selectedObj.dimensions_m.width_m.toFixed(2)}×
                      {selectedObj.dimensions_m.height_m.toFixed(2)} m
                    </dd>

                    <dt className="text-[#97A0AD]">Track span</dt>
                    <dd className="text-[#97A0AD]">
                      {selectedObj.first_seen_s.toFixed(1)}s–{selectedObj.last_seen_s.toFixed(1)}s
                    </dd>

                    <dt className="text-[#97A0AD]">Trajectory</dt>
                    <dd style={{ color: PROVENANCE_COLOR[selectedObj.provenance] }}>
                      {selectedObj.provenance}
                    </dd>

                    <dt className="text-[#97A0AD]">Appearance</dt>
                    <dd style={{ color: PROVENANCE_COLOR[selectedObj.appearance_provenance] }}>
                      {selectedObj.appearance_provenance}
                    </dd>
                  </dl>
                </div>
              ) : (
                <p className="text-[12px] text-[#97A0AD]">
                  Select any object in the 3D viewport, outliner, timeline, or video overlay to
                  inspect telemetry and provenance.
                </p>
              )}
            </div>

            {/* Cross-camera associations */}
            {relatedAssociations.length > 0 && (
              <div className="p-3">
                <div className="mb-2 text-[11px] font-semibold text-[#97A0AD]">
                  Cross-camera association
                </div>
                {relatedAssociations.map((assoc) => (
                  <div key={assoc.association_id} className="space-y-1.5 text-[11px]">
                    <div className="flex items-center justify-between">
                      <span className="font-mono-tabular text-[#DCE2EC]">
                        {assoc.association_id}
                      </span>
                      <span
                        className="font-mono-tabular font-medium"
                        style={{
                          color:
                            assoc.decision_status === "confirmed"
                              ? "#3BB273"
                              : assoc.decision_status === "rejected"
                                ? "#E05252"
                                : "#E59B2C",
                        }}
                      >
                        {assoc.decision_status}
                      </span>
                    </div>
                    <div className="font-mono-tabular text-[#97A0AD]">
                      Spread {assoc.scores.median_distance_m.toFixed(2)}m · Geo{" "}
                      {(assoc.scores.geometric_confidence * 100).toFixed(0)}%
                      {assoc.scores.gemini_visual_confidence !== null
                        ? ` · Gemini ${(assoc.scores.gemini_visual_confidence * 100).toFixed(0)}%`
                        : ""}
                    </div>
                    {assoc.scores.gemini_visual_rationale && (
                      <p className="text-[#97A0AD]">{assoc.scores.gemini_visual_rationale}</p>
                    )}
                    {onAssociationDecision && (
                      <div className="flex gap-1.5 pt-1">
                        <button
                          type="button"
                          onClick={() => onAssociationDecision(assoc.association_id, "confirmed")}
                          className="flex flex-1 cursor-pointer items-center justify-center gap-1 border border-[#3BB273]/60 bg-[#3BB273]/10 py-1 text-[11px] text-[#3BB273] hover:bg-[#3BB273]/20"
                        >
                          <Check className="h-3 w-3" />
                          Confirm
                        </button>
                        <button
                          type="button"
                          onClick={() => onAssociationDecision(assoc.association_id, "rejected")}
                          className="flex flex-1 cursor-pointer items-center justify-center gap-1 border border-[#E05252]/60 bg-[#E05252]/10 py-1 text-[11px] text-[#E05252] hover:bg-[#E05252]/20"
                        >
                          <X className="h-3 w-3" />
                          Reject
                        </button>
                      </div>
                    )}
                    {associationNotice && (
                      <p className="text-[10px] text-[#E59B2C]">{associationNotice}</p>
                    )}
                  </div>
                ))}
              </div>
            )}

            {/* Confidence & Provenance report */}
            <div className="p-3">
              <div className="mb-2 flex items-center justify-between">
                <span className="text-[11px] font-semibold text-[#97A0AD]">
                  Reconstruction confidence
                </span>
                <span className="font-mono-tabular text-[11px] text-[#38BDF8]">
                  {bundle.confidence.overall_grade}
                </span>
              </div>

              <dl className="font-mono-tabular grid grid-cols-[1fr_auto] gap-y-1 text-[11px]">
                <dt className="text-[#97A0AD]">Mean uncertainty</dt>
                <dd>
                  {bundle.confidence.mean_position_uncertainty_m !== null
                    ? `±${bundle.confidence.mean_position_uncertainty_m.toFixed(2)} m`
                    : "n/a"}
                </dd>
                <dt className="text-[#97A0AD]">P95 uncertainty</dt>
                <dd>
                  {bundle.confidence.p95_position_uncertainty_m !== null
                    ? `±${bundle.confidence.p95_position_uncertainty_m.toFixed(2)} m`
                    : "n/a"}
                </dd>
                <dt className="text-[#97A0AD]">Dual-cam coverage</dt>
                <dd>{(bundle.confidence.dual_camera_coverage_ratio * 100).toFixed(0)}%</dd>
                <dt className="text-[#97A0AD]">Occluded gaps</dt>
                <dd>{bundle.confidence.occluded_gap_count}</dd>
              </dl>

              {bundle.confidence.warnings.length > 0 && (
                <div className="mt-2.5 space-y-1.5 border-t border-[#2B2F37] pt-2">
                  {bundle.confidence.warnings.map((w) => (
                    <div key={w.code} className="flex items-start gap-1.5 text-[11px]">
                      <AlertTriangle
                        className="mt-0.5 h-3 w-3 shrink-0"
                        style={{
                          color:
                            w.severity === "critical"
                              ? "#E05252"
                              : w.severity === "warning"
                                ? "#E59B2C"
                                : "#38BDF8",
                        }}
                      />
                      <span className="text-[#97A0AD]">{w.message}</span>
                    </div>
                  ))}
                </div>
              )}

              <p className="mt-2.5 text-[11px] text-[#64748B]">{bundle.confidence.disclaimer}</p>
            </div>
          </div>
        )}

        {/* Keep video evidence slot mounted to avoid aborting HTTP 206 range streams on tab switch */}
        <div className={rightTab === "evidence" ? "" : "hidden"}>{evidenceSlot}</div>
        {rightTab === "gemini" && geminiSlot}
      </div>
    </aside>
  );
}
