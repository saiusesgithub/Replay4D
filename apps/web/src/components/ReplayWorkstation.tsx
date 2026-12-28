"use client";

import { useState } from "react";
import { ApiHttpError, decideAssociation } from "@/lib/api";
import { useWorkstationStore } from "@/store/workstationStore";
import { CalibrationWorkbench } from "./integration/CalibrationWorkbench";
import { GeminiInsightsPanel } from "./integration/GeminiInsightsPanel";
import { ProjectIngestView } from "./integration/ProjectIngestView";
import { VideoEvidenceMonitor } from "./integration/VideoEvidenceMonitor";
import { WorkstationShell } from "./workstation/WorkstationShell";

export function ReplayWorkstation() {
  const bundle = useWorkstationStore((s) => s.bundle);
  const updateAssociationDecisionLocal = useWorkstationStore(
    (s) => s.updateAssociationDecisionLocal
  );
  const [associationNotice, setAssociationNotice] = useState<string | null>(null);

  const handleAssociationDecision = async (
    associationId: string,
    decision: "confirmed" | "rejected"
  ) => {
    setAssociationNotice(null);
    try {
      await decideAssociation(bundle.project.project_id, associationId, {
        decision_status: decision,
      });
      updateAssociationDecisionLocal(associationId, decision);
      setAssociationNotice(`Association ${associationId} marked ${decision} on backend.`);
    } catch (err) {
      if (err instanceof ApiHttpError && err.isNotImplemented) {
        setAssociationNotice(
          `Backend returned HTTP 501 (not persisted). Wait for Phase 3 backend fusion route.`
        );
      } else {
        setAssociationNotice(
          `Backend unreachable — decision was not persisted to the server.`
        );
      }
    }
  };

  return (
    <WorkstationShell
      evidenceSlot={<VideoEvidenceMonitor />}
      geminiSlot={<GeminiInsightsPanel />}
      calibrateView={<CalibrationWorkbench />}
      ingestView={<ProjectIngestView />}
      onAssociationDecision={(id, decision) => void handleAssociationDecision(id, decision)}
      associationNotice={associationNotice}
    />
  );
}
