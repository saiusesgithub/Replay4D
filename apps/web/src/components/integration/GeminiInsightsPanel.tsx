"use client";

import { Loader2, RefreshCw, Send } from "lucide-react";
import { useMemo, useState } from "react";
import type { GeminiQueryResponse } from "@replay4d/contracts";
import {
  ApiHttpError,
  DEFAULT_API_BASE_URL,
  fetchReconstructionScene,
  postGeminiQuery,
  triggerGeminiAnalysis,
} from "@/lib/api";
import { deriveSceneRenderPlan } from "@/lib/sceneLayout";
import { useWorkstationStore } from "@/store/workstationStore";

const INTERSECTION_PROMPTS = [
  "Which vehicle stopped near the crosswalk?",
  "Summarize the main intersection interactions.",
  "Describe any close-proximity moments and uncertainty.",
];

const HIGHWAY_PROMPTS = [
  "Summarize traffic flow across the highway lanes.",
  "Which trucks appear and when?",
  "Describe speeds, gaps, and reconstruction uncertainty.",
];

export function GeminiInsightsPanel() {
  const bundle = useWorkstationStore((s) => s.bundle);
  const currentTimeS = useWorkstationStore((s) => s.currentTimeS);
  const selectedObjectId = useWorkstationStore((s) => s.selectedObjectId);
  const jumpToEvidence = useWorkstationStore((s) => s.jumpToEvidence);

  const renderPlan = useMemo(() => deriveSceneRenderPlan(bundle), [bundle]);
  const quickPrompts =
    renderPlan.kind === "calibrated_highway" ? HIGHWAY_PROMPTS : INTERSECTION_PROMPTS;

  const [refreshing, setRefreshing] = useState(false);
  const [refreshNotice, setRefreshNotice] = useState<string | null>(null);

  const [question, setQuestion] = useState("");
  const [includeKeyframes, setIncludeKeyframes] = useState(true);
  const [querying, setQuerying] = useState(false);
  const [queryError, setQueryError] = useState<string | null>(null);
  const [queryResponse, setQueryResponse] = useState<GeminiQueryResponse | null>(null);

  const analysis = bundle.gemini_analysis;

  const handleRefreshAnalysis = async () => {
    setRefreshing(true);
    setRefreshNotice(null);
    try {
      const updated = await triggerGeminiAnalysis(bundle.project.project_id, {
        force_refresh: true,
        include_layout_refinement: true,
        include_cross_camera_assist: true,
      });
      if (updated.status === "available") {
        try {
          const freshBundle = await fetchReconstructionScene(bundle.project.project_id);
          useWorkstationStore.setState((s) => ({
            bundle: freshBundle,
            currentTimeS: Math.min(s.currentTimeS, freshBundle.timeline.duration_s),
            selectedObjectId: freshBundle.world_objects.some(
              (o) => o.object_id === s.selectedObjectId
            )
              ? s.selectedObjectId
              : null,
          }));
        } catch {
          useWorkstationStore.setState((s) => ({
            bundle: { ...s.bundle, gemini_analysis: updated },
          }));
        }
        setRefreshNotice("Gemini analysis and scene layout refreshed from backend.");
      } else {
        useWorkstationStore.setState((s) => ({
          bundle: { ...s.bundle, gemini_analysis: updated },
        }));
        setRefreshNotice(
          updated.unavailable_reason ?? "Gemini analysis unavailable on backend."
        );
      }
    } catch (err) {
      if (err instanceof ApiHttpError && err.isNotImplemented) {
        setRefreshNotice(
          `Gemini analysis endpoint returned HTTP 501 (not implemented yet): ${err.message}`
        );
      } else if (err instanceof ApiHttpError) {
        setRefreshNotice(`HTTP ${err.status}: ${err.message}`);
      } else {
        setRefreshNotice(
          `Backend unreachable at ${DEFAULT_API_BASE_URL} — showing existing persisted analysis only.`
        );
      }
    } finally {
      setRefreshing(false);
    }
  };

  const handleAsk = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = question.trim();
    if (!trimmed) return;
    setQuerying(true);
    setQueryError(null);
    setQueryResponse(null);
    try {
      const res = await postGeminiQuery(bundle.project.project_id, {
        question: trimmed,
        focus_timestamp_s: currentTimeS,
        selected_object_id: selectedObjectId,
        include_keyframes: includeKeyframes,
      });
      setQueryResponse(res);
    } catch (err) {
      if (err instanceof ApiHttpError && err.isNotImplemented) {
        setQueryError(
          `Scene Q&A backend endpoint returned HTTP 501 (not implemented yet) — no answer fabricated.`
        );
      } else if (err instanceof ApiHttpError) {
        setQueryError(`Scene Q&A error (HTTP ${err.status}): ${err.message}`);
      } else {
        setQueryError(
          `Scene Q&A unavailable — backend offline at ${DEFAULT_API_BASE_URL}. No answer fabricated.`
        );
      }
    } finally {
      setQuerying(false);
    }
  };

  return (
    <div className="divide-y divide-[#2B2F37] text-[12px]">
      {/* Scene Analysis Summary */}
      <div className="p-3">
        <div className="mb-2 flex items-center justify-between gap-2">
          <div>
            <div className="font-semibold text-[#ECEEF2]">Scene analysis</div>
            <div className="font-mono-tabular text-[10px] text-[#97A0AD]">
              {analysis.model_info?.model_id ?? "model unavailable"} ·{" "}
              <span style={{ color: "#E59B2C" }}>{analysis.provenance}</span>
            </div>
          </div>
          <button
            type="button"
            disabled={refreshing}
            onClick={() => void handleRefreshAnalysis()}
            className="flex cursor-pointer items-center gap-1 border border-[#2B2F37] bg-[#1F2228] px-2 py-1 text-[10px] text-[#DCE2EC] hover:border-[#38BDF8] disabled:opacity-40"
          >
            <RefreshCw className={`h-3 w-3 ${refreshing ? "animate-spin" : ""}`} />
            Analyze
          </button>
        </div>

        {refreshNotice && (
          <div className="mb-2 border border-[#E59B2C] bg-[#271F12] px-2 py-1 text-[10px] text-[#F6D399]">
            {refreshNotice}
          </div>
        )}

        {analysis.scene_summary ? (
          <p className="text-[12px] leading-relaxed text-[#DCE2EC]">{analysis.scene_summary}</p>
        ) : (
          <p className="text-[11px] text-[#97A0AD]">
            {analysis.unavailable_reason ?? "No Gemini analysis available yet."}
          </p>
        )}

        {analysis.environment_observations.length > 0 && (
          <ul className="mt-2 list-disc space-y-1 pl-4 text-[11px] text-[#97A0AD]">
            {analysis.environment_observations.map((obs, idx) => (
              <li key={idx}>{obs}</li>
            ))}
          </ul>
        )}
      </div>

      {/* Event Annotations with clickable evidence citations */}
      <div className="p-3">
        <div className="mb-2 text-[11px] font-semibold text-[#97A0AD]">
          Event annotations ({analysis.events.length})
        </div>
        <div className="space-y-2">
          {analysis.events.map((evt) => (
            <div key={evt.event_id} className="border border-[#2B2F37] bg-[#14161A] p-2">
              <div className="flex items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => jumpToEvidence(evt.start_s, evt.involved_object_ids[0] ?? null)}
                  className="cursor-pointer text-left text-[12px] font-medium text-[#ECEEF2] hover:text-[#38BDF8]"
                >
                  {evt.title}
                </button>
                <span className="shrink-0 font-mono-tabular text-[10px] text-[#E59B2C]">
                  {evt.confidence_level}
                </span>
              </div>
              <div className="mt-0.5 font-mono-tabular text-[10px] text-[#38BDF8]">
                {evt.start_s.toFixed(1)}s–{evt.end_s.toFixed(1)}s · {evt.event_type}
              </div>
              <p className="mt-1 text-[11px] text-[#97A0AD]">{evt.summary}</p>
              <p className="mt-1 text-[10px] text-[#E59B2C]/90">{evt.uncertainty_note}</p>

              {evt.evidence_refs.length > 0 && (
                <div className="mt-1.5 flex flex-wrap gap-1">
                  {evt.evidence_refs.map((ref, idx) => (
                    <button
                      key={`${evt.event_id}-ref-${idx}`}
                      type="button"
                      onClick={() => {
                        if (ref.timestamp_s !== null) {
                          jumpToEvidence(ref.timestamp_s, ref.object_id);
                        }
                      }}
                      className="font-mono-tabular cursor-pointer border border-[#38BDF8]/50 bg-[#0EA5E9]/10 px-1.5 py-0.5 text-[10px] text-[#BAE6FD] hover:bg-[#0EA5E9]/20"
                      title={ref.note}
                    >
                      {ref.object_id ?? ref.ref_type}
                      {ref.timestamp_s !== null ? ` @ ${ref.timestamp_s.toFixed(1)}s` : ""}
                    </button>
                  ))}
                </div>
              )}
            </div>
          ))}
        </div>
      </div>

      {/* Natural-language Scene Q&A */}
      <div className="p-3">
        <div className="mb-1.5 text-[11px] font-semibold text-[#97A0AD]">Scene Q&A</div>
        <div className="mb-2 flex flex-wrap gap-1">
          {quickPrompts.map((qp) => (
            <button
              key={qp}
              type="button"
              onClick={() => setQuestion(qp)}
              className="cursor-pointer border border-[#2B2F37] bg-[#1F2228] px-1.5 py-0.5 text-left text-[10px] text-[#97A0AD] hover:border-[#38BDF8] hover:text-[#DCE2EC]"
            >
              {qp}
            </button>
          ))}
        </div>

        <form onSubmit={(e) => void handleAsk(e)} className="space-y-2">
          <textarea
            rows={2}
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            placeholder="Ask about trajectories, timing, proximity, or camera evidence..."
            aria-label="Scene Q&A question"
            className="w-full resize-none border border-[#2B2F37] bg-[#111214] p-2 text-[12px] text-[#ECEEF2] placeholder:text-[#64748B]"
          />
          <div className="flex items-center justify-between gap-2">
            <label className="flex cursor-pointer items-center gap-1.5 text-[10px] text-[#97A0AD]">
              <input
                type="checkbox"
                checked={includeKeyframes}
                onChange={(e) => setIncludeKeyframes(e.target.checked)}
                className="accent-[#38BDF8]"
              />
              Include keyframes
            </label>
            <button
              type="submit"
              disabled={!question.trim() || querying}
              className="flex cursor-pointer items-center gap-1 border border-[#38BDF8] bg-[#0EA5E9]/20 px-2.5 py-1 text-[11px] font-medium text-[#E0F2FE] disabled:opacity-40"
            >
              {querying ? <Loader2 className="h-3 w-3 animate-spin" /> : <Send className="h-3 w-3" />}
              Ask
            </button>
          </div>
        </form>

        {queryError && (
          <div
            role="alert"
            className="mt-2 border border-[#E59B2C] bg-[#271F12] px-2.5 py-1.5 text-[11px] text-[#F6D399]"
          >
            {queryError}
          </div>
        )}

        {queryResponse && (
          <div className="mt-2 space-y-1.5 border border-[#38BDF8]/50 bg-[#14161A] p-2.5">
            <div className="flex items-center justify-between text-[10px]">
              <span className="font-mono-tabular text-[#38BDF8]">
                {queryResponse.model_info?.model_id ?? "gemini"}
              </span>
              <span className="font-mono-tabular text-[#E59B2C]">
                {queryResponse.confidence_level} · {queryResponse.provenance}
              </span>
            </div>
            <p className="text-[12px] text-[#ECEEF2]">{queryResponse.answer}</p>
            <p className="text-[10px] text-[#E59B2C]/90">{queryResponse.uncertainty_note}</p>
            {queryResponse.evidence_refs.length > 0 && (
              <div className="flex flex-wrap gap-1 pt-1">
                {queryResponse.evidence_refs.map((ref, idx) => (
                  <button
                    key={`qref-${idx}`}
                    type="button"
                    onClick={() => {
                      if (ref.timestamp_s !== null) {
                        jumpToEvidence(ref.timestamp_s, ref.object_id);
                      }
                    }}
                    className="font-mono-tabular cursor-pointer border border-[#38BDF8]/50 bg-[#0EA5E9]/10 px-1.5 py-0.5 text-[10px] text-[#BAE6FD] hover:bg-[#0EA5E9]/20"
                  >
                    {ref.object_id ?? ref.ref_type}
                    {ref.timestamp_s !== null ? ` @ ${ref.timestamp_s.toFixed(1)}s` : ""}
                  </button>
                ))}
              </div>
            )}
          </div>
        )}

        {analysis.limitations_note && (
          <p className="mt-3 text-[10px] text-[#64748B]">{analysis.limitations_note}</p>
        )}
      </div>
    </div>
  );
}
