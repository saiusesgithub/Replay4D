"use client";

import {
  CheckCircle2,
  FolderPlus,
  Loader2,
  Play,
  RefreshCw,
  RotateCcw,
  Trash2,
  Upload,
} from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import type {
  EnvironmentType,
  JobProgressEvent,
  JobStage,
  ProcessingJob,
  ProjectManifest,
} from "@replay4d/contracts";
import {
  ApiHttpError,
  DEFAULT_API_BASE_URL,
  createProject,
  fetchJobStatus,
  fetchProjects,
  fetchReconstructionScene,
  startReconstruction,
  subscribeJobEvents,
  uploadCameraVideo,
} from "@/lib/api";
import { useWorkstationStore } from "@/store/workstationStore";

const JOB_STAGES: Array<{ id: JobStage; label: string }> = [
  { id: "queued", label: "Queued" },
  { id: "media_ingest", label: "Media ingest" },
  { id: "detect_and_track", label: "Detect & track" },
  { id: "project_and_smooth", label: "Project & smooth" },
  { id: "multi_camera_fusion", label: "Multi-cam fusion" },
  { id: "scene_geometry", label: "Scene geometry" },
  { id: "gemini_analysis", label: "Gemini analysis" },
  { id: "completed", label: "Completed" },
];

interface StatusBanner {
  tone: "info" | "warning" | "error" | "success";
  message: string;
}

function formatApiError(err: unknown, context: string): StatusBanner {
  if (err instanceof ApiHttpError) {
    if (err.isNotImplemented) {
      return {
        tone: "warning",
        message: `${context}: backend returned HTTP 501 (not implemented yet). ${err.message}`,
      };
    }
    return {
      tone: "error",
      message: `${context}: HTTP ${err.status} — ${err.message}`,
    };
  }
  return {
    tone: "warning",
    message: `${context}: backend unreachable at ${DEFAULT_API_BASE_URL}. Synthetic fixture remains active.`,
  };
}

function bannerStyle(tone: StatusBanner["tone"]) {
  switch (tone) {
    case "success":
      return { borderColor: "#3BB273", backgroundColor: "rgba(59, 178, 115, 0.1)", color: "#86EFAC" };
    case "warning":
      return { borderColor: "#E59B2C", backgroundColor: "rgba(229, 155, 44, 0.1)", color: "#F6D399" };
    case "error":
      return { borderColor: "#E05252", backgroundColor: "rgba(224, 82, 82, 0.1)", color: "#FCA5A5" };
    default:
      return { borderColor: "#38BDF8", backgroundColor: "rgba(56, 189, 248, 0.1)", color: "#BAE6FD" };
  }
}

export function ProjectIngestView() {
  const bundle = useWorkstationStore((s) => s.bundle);
  const dataSourceMode = useWorkstationStore((s) => s.dataSourceMode);
  const localPreviews = useWorkstationStore((s) => s.localPreviews);
  const setBundle = useWorkstationStore((s) => s.setBundle);
  const resetToSyntheticFixture = useWorkstationStore((s) => s.resetToSyntheticFixture);
  const addLocalPreview = useWorkstationStore((s) => s.addLocalPreview);
  const removeLocalPreview = useWorkstationStore((s) => s.removeLocalPreview);
  const setWorkspaceMode = useWorkstationStore((s) => s.setWorkspaceMode);

  const [projects, setProjects] = useState<ProjectManifest[]>([]);
  const [projectsNotice, setProjectsNotice] = useState<StatusBanner | null>(null);
  const [loadingProjects, setLoadingProjects] = useState(false);

  // Create project form
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [envType, setEnvType] = useState<EnvironmentType>("urban_intersection");
  const [createNotice, setCreateNotice] = useState<StatusBanner | null>(null);
  const [creating, setCreating] = useState(false);

  // Video upload form
  const [uploadLabel, setUploadLabel] = useState("Camera A");
  const [uploadRole, setUploadRole] = useState<"primary" | "secondary">("primary");
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [uploadNotice, setUploadNotice] = useState<StatusBanner | null>(null);
  const [uploading, setUploading] = useState(false);

  // Reconstruction job launcher
  const [sampleFps, setSampleFps] = useState(8);
  const [detectorBackend, setDetectorBackend] = useState("yolox_onnx");
  const [runGemini, setRunGemini] = useState(false);
  const [activeJob, setActiveJob] = useState<ProcessingJob | null>(null);
  const [latestEvent, setLatestEvent] = useState<JobProgressEvent | null>(null);
  const [jobNotice, setJobNotice] = useState<StatusBanner | null>(null);
  const [startingJob, setStartingJob] = useState(false);

  const refreshProjects = useCallback(async () => {
    setLoadingProjects(true);
    setProjectsNotice(null);
    try {
      const list = await fetchProjects();
      setProjects(list);
      setProjectsNotice({
        tone: "success",
        message: `Loaded ${list.length} project(s) from ${DEFAULT_API_BASE_URL}.`,
      });
    } catch (err) {
      setProjects([]);
      setProjectsNotice(formatApiError(err, "Project list"));
    } finally {
      setLoadingProjects(false);
    }
  }, []);

  useEffect(() => {
    void refreshProjects();
  }, [refreshProjects]);

  // Subscribe to SSE job progress when a real backend job is returned
  useEffect(() => {
    if (!activeJob) return;
    if (activeJob.status === "completed" || activeJob.status === "failed") return;
    const unsubscribe = subscribeJobEvents(
      activeJob.project_id,
      activeJob.job_id,
      (ev) => {
        setLatestEvent(ev);
        if (ev.stage === "completed" || ev.stage === "failed") {
          void fetchJobStatus(activeJob.project_id, activeJob.job_id)
            .then(setActiveJob)
            .catch(() => {});
        }
      },
      () => {
        // SSE unavailable or closed; user can refresh status manually
      }
    );
    return unsubscribe;
  }, [activeJob]);

  const handleLoadProjectScene = async (projectId: string) => {
    setProjectsNotice(null);
    try {
      const loaded = await fetchReconstructionScene(projectId);
      setBundle(loaded, loaded.project.is_synthetic ? "synthetic_fixture" : "live_backend");
      setWorkspaceMode("replay");
    } catch (err) {
      setProjectsNotice(formatApiError(err, `Load scene '${projectId}'`));
    }
  };

  const handleCreateProject = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    setCreating(true);
    setCreateNotice(null);
    try {
      const created = await createProject({
        name: name.trim(),
        description: description.trim() || null,
        environment_type: envType,
      });
      setProjects((prev) => [created, ...prev]);
      setName("");
      setDescription("");
      setCreateNotice({
        tone: "success",
        message: `Created project '${created.name}' (${created.project_id}).`,
      });
    } catch (err) {
      setCreateNotice(formatApiError(err, "Create project"));
    } finally {
      setCreating(false);
    }
  };

  const registerLocalPreview = (file: File, label: string, role: "primary" | "secondary") => {
    const objectUrl = URL.createObjectURL(file);
    const camId = `local_${role}_${Date.now()}`;
    const probe = document.createElement("video");
    probe.preload = "metadata";
    probe.src = objectUrl;
    probe.onloadedmetadata = () => {
      addLocalPreview({
        cameraId: camId,
        label,
        role,
        filename: file.name,
        objectUrl,
        widthPx: probe.videoWidth || 1280,
        heightPx: probe.videoHeight || 720,
        durationS: Number.isFinite(probe.duration) ? probe.duration : 0,
      });
    };
    probe.onerror = () => {
      addLocalPreview({
        cameraId: camId,
        label,
        role,
        filename: file.name,
        objectUrl,
        widthPx: 1280,
        heightPx: 720,
        durationS: 0,
      });
    };
  };

  const handleUploadVideo = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedFile) return;
    setUploading(true);
    setUploadNotice(null);

    // Always enable explicit local browser preview for calibration/sync inspection
    registerLocalPreview(selectedFile, uploadLabel.trim() || "Camera", uploadRole);

    try {
      const res = await uploadCameraVideo(
        bundle.project.project_id,
        selectedFile,
        uploadLabel.trim() || "Camera",
        uploadRole
      );
      setUploadNotice({
        tone: "success",
        message: `Uploaded '${selectedFile.name}' as ${res.camera.camera_id}.`,
      });
      if (res.job) setActiveJob(res.job);
    } catch (err) {
      const base = formatApiError(err, "Upload video");
      setUploadNotice({
        tone: base.tone,
        message: `${base.message} Added as local browser preview only (not persisted to backend).`,
      });
    } finally {
      setUploading(false);
    }
  };

  const handleStartReconstruction = async () => {
    setStartingJob(true);
    setJobNotice(null);
    try {
      const job = await startReconstruction(bundle.project.project_id, {
        sample_fps: sampleFps,
        detector_backend: detectorBackend,
        run_gemini_analysis: runGemini,
      });
      setActiveJob(job);
      setJobNotice({
        tone: "success",
        message: `Started job ${job.job_id} (${job.stage}).`,
      });
    } catch (err) {
      setJobNotice(formatApiError(err, "Start reconstruction"));
    } finally {
      setStartingJob(false);
    }
  };

  const currentStage = latestEvent?.stage ?? activeJob?.stage ?? null;
  const currentStageIdx = currentStage ? JOB_STAGES.findIndex((s) => s.id === currentStage) : -1;

  return (
    <div className="workstation-scroll h-full w-full overflow-y-auto bg-[#111214] p-4">
      <div className="mx-auto grid max-w-[1220px] grid-cols-1 gap-4 lg:grid-cols-2">
        {/* Project Selector */}
        <section className="border border-[#2B2F37] bg-[#17191D] p-4">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="text-[14px] font-semibold text-[#ECEEF2]">Projects & data source</h2>
            <button
              type="button"
              onClick={() => void refreshProjects()}
              disabled={loadingProjects}
              className="flex cursor-pointer items-center gap-1 border border-[#2B2F37] bg-[#1F2228] px-2 py-1 text-[11px] text-[#DCE2EC] hover:border-[#38BDF8]"
            >
              <RefreshCw className={`h-3 w-3 ${loadingProjects ? "animate-spin" : ""}`} />
              Refresh
            </button>
          </div>

          <div className="mb-3 flex items-center justify-between border border-[#E59B2C]/60 bg-[#271F12] px-3 py-2">
            <div className="min-w-0 pr-2">
              <div className="text-[12px] font-semibold text-[#F6D399]">
                Synthetic Test Fixture (Offline Demo)
              </div>
              <div className="font-mono-tabular text-[10px] text-[#E59B2C]">
                proj_synthetic_intersection_v1 · 2 cameras · 6 tracks · independent of backend
              </div>
            </div>
            <button
              type="button"
              onClick={() => {
                resetToSyntheticFixture();
                setWorkspaceMode("replay");
              }}
              className="flex shrink-0 cursor-pointer items-center gap-1 border border-[#E59B2C] bg-[#E59B2C]/20 px-2.5 py-1 text-[11px] font-medium text-[#FEF3C7]"
            >
              <RotateCcw className="h-3 w-3" />
              {dataSourceMode === "synthetic_fixture" ? "Open Replay" : "Load Fixture"}
            </button>
          </div>

          {projectsNotice && (
            <div className="mb-3 border px-2.5 py-1.5 text-[11px]" style={bannerStyle(projectsNotice.tone)}>
              {projectsNotice.message}
            </div>
          )}

          {projects.length > 0 && (
            <div className="divide-y divide-[#2B2F37] border border-[#2B2F37]">
              {projects.map((p) => (
                <div
                  key={p.project_id}
                  className="flex items-center justify-between gap-2 bg-[#14161A] px-3 py-2"
                >
                  <div className="min-w-0">
                    <div className="truncate text-[12px] font-medium text-[#ECEEF2]">{p.name}</div>
                    <div className="font-mono-tabular text-[10px] text-[#97A0AD]">
                      {p.project_id} · {p.status} · {p.is_synthetic ? "synthetic" : "real"}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleLoadProjectScene(p.project_id)}
                    className="shrink-0 cursor-pointer border border-[#38BDF8]/70 bg-[#0EA5E9]/15 px-2.5 py-1 text-[11px] text-[#E0F2FE] hover:bg-[#0EA5E9]/25"
                  >
                    Load scene
                  </button>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* Create Project */}
        <section className="border border-[#2B2F37] bg-[#17191D] p-4">
          <h2 className="mb-3 text-[14px] font-semibold text-[#ECEEF2]">Create real project</h2>
          <form onSubmit={(e) => void handleCreateProject(e)} className="space-y-3">
            <div>
              <label htmlFor="proj-name" className="mb-1 block text-[11px] text-[#97A0AD]">
                Project name
              </label>
              <input
                id="proj-name"
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g., Jubilee Hills Junction — Morning Peak"
                className="w-full border border-[#2B2F37] bg-[#111214] px-2.5 py-1.5 text-[12px] text-[#ECEEF2] placeholder:text-[#64748B]"
              />
            </div>
            <div>
              <label htmlFor="proj-desc" className="mb-1 block text-[11px] text-[#97A0AD]">
                Description (optional)
              </label>
              <input
                id="proj-desc"
                type="text"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Two fixed pole cameras observing crosswalk interactions"
                className="w-full border border-[#2B2F37] bg-[#111214] px-2.5 py-1.5 text-[12px] text-[#ECEEF2] placeholder:text-[#64748B]"
              />
            </div>
            <div>
              <label htmlFor="proj-env" className="mb-1 block text-[11px] text-[#97A0AD]">
                Environment type
              </label>
              <select
                id="proj-env"
                value={envType}
                onChange={(e) => setEnvType(e.target.value as EnvironmentType)}
                className="w-full border border-[#2B2F37] bg-[#111214] px-2.5 py-1.5 text-[12px] text-[#ECEEF2]"
              >
                <option value="urban_intersection">Urban intersection</option>
                <option value="parking_lot">Parking lot</option>
                <option value="warehouse_aisle">Warehouse aisle</option>
                <option value="public_plaza">Public plaza</option>
                <option value="custom_ground_plane">Custom ground plane</option>
              </select>
            </div>
            <button
              type="submit"
              disabled={creating}
              className="flex cursor-pointer items-center gap-1.5 border border-[#38BDF8] bg-[#0EA5E9]/20 px-3 py-1.5 text-[12px] font-medium text-[#E0F2FE] disabled:opacity-50"
            >
              {creating ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <FolderPlus className="h-3.5 w-3.5" />}
              Create project
            </button>
          </form>
          {createNotice && (
            <div className="mt-3 border px-2.5 py-1.5 text-[11px]" style={bannerStyle(createNotice.tone)}>
              {createNotice.message}
            </div>
          )}
        </section>

        {/* Video Upload */}
        <section className="border border-[#2B2F37] bg-[#17191D] p-4">
          <h2 className="mb-1 text-[14px] font-semibold text-[#ECEEF2]">Upload camera video</h2>
          <p className="mb-3 text-[11px] text-[#97A0AD]">
            Posts multipart video to backend and stages a local browser preview so calibration point
            picking and video sync can be tested even before backend persistence is live.
          </p>
          <form onSubmit={(e) => void handleUploadVideo(e)} className="space-y-3">
            <div className="grid grid-cols-[1fr_140px] gap-2">
              <div>
                <label htmlFor="cam-label" className="mb-1 block text-[11px] text-[#97A0AD]">
                  Camera label
                </label>
                <input
                  id="cam-label"
                  type="text"
                  value={uploadLabel}
                  onChange={(e) => setUploadLabel(e.target.value)}
                  className="w-full border border-[#2B2F37] bg-[#111214] px-2.5 py-1.5 text-[12px] text-[#ECEEF2]"
                />
              </div>
              <div>
                <label htmlFor="cam-role" className="mb-1 block text-[11px] text-[#97A0AD]">
                  Role
                </label>
                <select
                  id="cam-role"
                  value={uploadRole}
                  onChange={(e) => setUploadRole(e.target.value as "primary" | "secondary")}
                  className="w-full border border-[#2B2F37] bg-[#111214] px-2.5 py-1.5 text-[12px] text-[#ECEEF2]"
                >
                  <option value="primary">Primary (A)</option>
                  <option value="secondary">Secondary (B)</option>
                </select>
              </div>
            </div>

            <div>
              <label htmlFor="cam-file" className="mb-1 block text-[11px] text-[#97A0AD]">
                Video file (MP4 / MOV / WebM)
              </label>
              <input
                id="cam-file"
                type="file"
                accept="video/mp4,video/quicktime,video/webm,video/*"
                onChange={(e) => setSelectedFile(e.target.files?.[0] ?? null)}
                className="w-full border border-dashed border-[#3A414E] bg-[#111214] px-2.5 py-2 text-[11px] text-[#DCE2EC] file:mr-3 file:border-0 file:bg-[#1F2228] file:px-2 file:py-1 file:text-[11px] file:text-[#ECEEF2]"
              />
            </div>

            <button
              type="submit"
              disabled={!selectedFile || uploading}
              className="flex cursor-pointer items-center gap-1.5 border border-[#38BDF8] bg-[#0EA5E9]/20 px-3 py-1.5 text-[12px] font-medium text-[#E0F2FE] disabled:opacity-40"
            >
              {uploading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Upload className="h-3.5 w-3.5" />}
              Upload & preview video
            </button>
          </form>

          {uploadNotice && (
            <div className="mt-3 border px-2.5 py-1.5 text-[11px]" style={bannerStyle(uploadNotice.tone)}>
              {uploadNotice.message}
            </div>
          )}

          {localPreviews.length > 0 && (
            <div className="mt-3 space-y-1.5 border-t border-[#2B2F37] pt-3">
              <div className="text-[11px] font-medium text-[#E59B2C]">
                Local previews only (not persisted to backend)
              </div>
              {localPreviews.map((p) => (
                <div
                  key={p.cameraId}
                  className="flex items-center justify-between border border-[#2B2F37] bg-[#14161A] px-2.5 py-1.5 text-[11px]"
                >
                  <div className="min-w-0">
                    <div className="truncate text-[#ECEEF2]">{p.label}</div>
                    <div className="font-mono-tabular text-[10px] text-[#97A0AD]">
                      {p.filename} · {p.widthPx}×{p.heightPx} · {p.durationS.toFixed(1)}s
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => removeLocalPreview(p.cameraId)}
                    aria-label={`Remove local preview ${p.label}`}
                    className="cursor-pointer p-1 text-[#97A0AD] hover:text-[#E05252]"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* Reconstruction Processing Job Launcher */}
        <section className="border border-[#2B2F37] bg-[#17191D] p-4">
          <h2 className="mb-1 text-[14px] font-semibold text-[#ECEEF2]">
            Reconstruction pipeline & progress
          </h2>
          <p className="mb-3 text-[11px] text-[#97A0AD]">
            Target project: <span className="font-mono-tabular text-[#DCE2EC]">{bundle.project.project_id}</span>
          </p>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="sample-fps" className="mb-1 block text-[11px] text-[#97A0AD]">
                Sample FPS
              </label>
              <input
                id="sample-fps"
                type="number"
                min={1}
                max={30}
                value={sampleFps}
                onChange={(e) => setSampleFps(Math.max(1, Math.min(30, Number(e.target.value) || 8)))}
                className="font-mono-tabular w-full border border-[#2B2F37] bg-[#111214] px-2.5 py-1.5 text-[12px] text-[#ECEEF2]"
              />
            </div>
            <div>
              <label htmlFor="detector-backend" className="mb-1 block text-[11px] text-[#97A0AD]">
                Detector backend
              </label>
              <select
                id="detector-backend"
                value={detectorBackend}
                onChange={(e) => setDetectorBackend(e.target.value)}
                className="font-mono-tabular w-full border border-[#2B2F37] bg-[#111214] px-2.5 py-1.5 text-[12px] text-[#ECEEF2]"
              >
                <option value="yolox_onnx">yolox_onnx (CPU default)</option>
              </select>
            </div>
          </div>

          <label className="mt-3 flex cursor-pointer items-center gap-2 text-[12px] text-[#DCE2EC]">
            <input
              type="checkbox"
              checked={runGemini}
              onChange={(e) => setRunGemini(e.target.checked)}
              className="accent-[#38BDF8]"
            />
            Run Gemini semantic analysis after reconstruction
          </label>

          <button
            type="button"
            onClick={() => void handleStartReconstruction()}
            disabled={startingJob}
            className="mt-3 flex cursor-pointer items-center gap-1.5 border border-[#38BDF8] bg-[#0EA5E9]/20 px-3 py-1.5 text-[12px] font-medium text-[#E0F2FE] disabled:opacity-50"
          >
            {startingJob ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Play className="h-3.5 w-3.5" />}
            Start reconstruction
          </button>

          {jobNotice && (
            <div className="mt-3 border px-2.5 py-1.5 text-[11px]" style={bannerStyle(jobNotice.tone)}>
              {jobNotice.message}
            </div>
          )}

          {/* Pipeline stage tracker */}
          <div className="mt-4 border-t border-[#2B2F37] pt-3">
            <div className="mb-2 flex items-center justify-between text-[11px]">
              <span className="font-medium text-[#97A0AD]">Pipeline stages</span>
              <span className="font-mono-tabular text-[#64748B]">
                {activeJob ? `${(latestEvent?.progress_pct ?? activeJob.progress_pct).toFixed(0)}%` : "idle"}
              </span>
            </div>
            <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
              {JOB_STAGES.map((stage, idx) => {
                const done = currentStageIdx > idx || currentStage === "completed";
                const active = currentStage === stage.id && currentStage !== "completed";
                return (
                  <div
                    key={stage.id}
                    className="flex items-center gap-1.5 border px-2 py-1 text-[10px]"
                    style={{
                      borderColor: active ? "#38BDF8" : done ? "#3BB273" : "#2B2F37",
                      backgroundColor: active
                        ? "rgba(56, 189, 248, 0.14)"
                        : done
                          ? "rgba(59, 178, 115, 0.1)"
                          : "#14161A",
                      color: active ? "#E0F2FE" : done ? "#86EFAC" : "#97A0AD",
                    }}
                  >
                    {done && <CheckCircle2 className="h-3 w-3 shrink-0" />}
                    {active && <Loader2 className="h-3 w-3 shrink-0 animate-spin" />}
                    <span className="truncate">{stage.label}</span>
                  </div>
                );
              })}
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}
