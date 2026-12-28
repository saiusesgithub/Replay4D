"use client";

import {
  ArrowRight,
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
  CameraConfig,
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
  fetchCameraCalibration,
  fetchCameraMetadata,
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
    message: `${context}: backend unreachable at ${DEFAULT_API_BASE_URL}. Synthetic fixture remains available offline.`,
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
  const workingProject = useWorkstationStore((s) => s.workingProject);
  const workingCameras = useWorkstationStore((s) => s.workingCameras);
  const localPreviews = useWorkstationStore((s) => s.localPreviews);
  const setBundle = useWorkstationStore((s) => s.setBundle);
  const setWorkingProject = useWorkstationStore((s) => s.setWorkingProject);
  const upsertWorkingCamera = useWorkstationStore((s) => s.upsertWorkingCamera);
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
  const [sampleFps, setSampleFps] = useState(6);
  const [detectorBackend, setDetectorBackend] = useState("yolox_onnx");
  const [runGemini, setRunGemini] = useState(false);
  const [activeJob, setActiveJob] = useState<ProcessingJob | null>(null);
  const [latestEvent, setLatestEvent] = useState<JobProgressEvent | null>(null);
  const [jobNotice, setJobNotice] = useState<StatusBanner | null>(null);
  const [startingJob, setStartingJob] = useState(false);

  const targetProject = workingProject ?? (!bundle.project.is_synthetic ? bundle.project : null);

  const refreshProjects = useCallback(async () => {
    setLoadingProjects(true);
    setProjectsNotice(null);
    try {
      const list = await fetchProjects();
      setProjects(list);
      setProjectsNotice({
        tone: "success",
        message: `Connected to ${DEFAULT_API_BASE_URL} · ${list.length} project(s) available.`,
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

  const hydrateWorkingProject = useCallback(
    async (manifest: ProjectManifest) => {
      const cams: CameraConfig[] = [];
      for (let i = 0; i < manifest.camera_ids.length; i++) {
        const cid = manifest.camera_ids[i];
        try {
          const [video, calibration] = await Promise.all([
            fetchCameraMetadata(manifest.project_id, cid),
            fetchCameraCalibration(manifest.project_id, cid),
          ]);
          cams.push({
            camera_id: cid,
            label: i === 0 ? "Camera A" : `Camera ${String.fromCharCode(65 + i)}`,
            role: i === 0 ? "primary" : "secondary",
            video,
            calibration,
            sync: {
              is_master: i === 0,
              sync_offset_s: 0,
              sync_method: i === 0 ? "master_reference" : "manual_event_alignment",
              anchor_camera_time_s: null,
              anchor_master_time_s: null,
              estimated_sync_error_s: null,
              provenance: i === 0 ? "measured" : "estimated",
            },
          });
        } catch {
          // Camera metadata may not be hydrated yet
        }
      }
      setWorkingProject(manifest, cams);
      setProjectsNotice({
        tone: "info",
        message: `Active real project: '${manifest.name}' (${manifest.project_id}) · ${cams.length} camera(s) loaded.`,
      });
    },
    [setWorkingProject]
  );

  // Stream real SSE job progress + poll fallback until completed/failed
  useEffect(() => {
    if (!activeJob) return;
    if (activeJob.status === "completed" || activeJob.status === "failed") return;

    const finishAndLoadScene = async (pid: string) => {
      try {
        const scene = await fetchReconstructionScene(pid);
        setBundle(scene, scene.project.is_synthetic ? "synthetic_fixture" : "live_backend");
        setJobNotice({
          tone: "success",
          message: `Reconstruction complete · ${scene.world_objects.length} tracked object(s) loaded into 3D Replay.`,
        });
        setWorkspaceMode("replay");
      } catch (err) {
        setJobNotice(formatApiError(err, "Load reconstructed scene"));
      }
    };

    const unsubscribe = subscribeJobEvents(
      activeJob.project_id,
      activeJob.job_id,
      (ev) => {
        setLatestEvent(ev);
        if (ev.stage === "completed") {
          void fetchJobStatus(activeJob.project_id, activeJob.job_id)
            .then((finalJob) => {
              setActiveJob(finalJob);
              if (finalJob.status === "completed") {
                void finishAndLoadScene(finalJob.project_id);
              }
            })
            .catch(() => void finishAndLoadScene(activeJob.project_id));
        } else if (ev.stage === "failed") {
          void fetchJobStatus(activeJob.project_id, activeJob.job_id)
            .then((finalJob) => {
              setActiveJob(finalJob);
              setJobNotice({
                tone: "error",
                message: `Job failed: ${finalJob.error_detail ?? finalJob.message}`,
              });
            })
            .catch(() => {});
        }
      },
      () => {
        // SSE closed or unavailable; fallback polling handles completion below
      }
    );

    const poll = window.setInterval(() => {
      void fetchJobStatus(activeJob.project_id, activeJob.job_id)
        .then((job) => {
          setActiveJob(job);
          if (job.status === "completed") {
            window.clearInterval(poll);
            void finishAndLoadScene(job.project_id);
          } else if (job.status === "failed") {
            window.clearInterval(poll);
            setJobNotice({
              tone: "error",
              message: `Job failed: ${job.error_detail ?? job.message}`,
            });
          }
        })
        .catch(() => {});
    }, 2000);

    return () => {
      unsubscribe();
      window.clearInterval(poll);
    };
  }, [activeJob, setBundle, setWorkspaceMode]);

  const handleLoadProjectScene = async (project: ProjectManifest) => {
    setProjectsNotice(null);
    if (project.is_synthetic) {
      resetToSyntheticFixture();
      setWorkspaceMode("replay");
      return;
    }
    if (project.status === "reconstructed") {
      try {
        const loaded = await fetchReconstructionScene(project.project_id);
        setBundle(loaded, "live_backend");
        setWorkspaceMode("replay");
      } catch (err) {
        setProjectsNotice(formatApiError(err, `Load scene '${project.project_id}'`));
      }
      return;
    }
    await hydrateWorkingProject(project);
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
      setProjects((prev) => [created, ...prev.filter((p) => p.project_id !== created.project_id)]);
      setWorkingProject(created, []);
      setName("");
      setDescription("");
      setCreateNotice({
        tone: "success",
        message: `Created active project '${created.name}' (${created.project_id}). Upload video below.`,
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

    if (!targetProject) {
      registerLocalPreview(selectedFile, uploadLabel.trim() || "Camera", uploadRole);
      setUploadNotice({
        tone: "warning",
        message:
          "No real project selected — create or select a real project first to upload to backend. Staged as local browser preview only.",
      });
      setUploading(false);
      return;
    }

    try {
      const res = await uploadCameraVideo(
        targetProject.project_id,
        selectedFile,
        uploadLabel.trim() || "Camera",
        uploadRole
      );
      upsertWorkingCamera(res.camera);
      if (res.job) setActiveJob(res.job);
      setUploadNotice({
        tone: "success",
        message: `Uploaded '${selectedFile.name}' as ${res.camera.camera_id} (${res.camera.video.width_px}×${res.camera.video.height_px} @ ${res.camera.video.nominal_fps.toFixed(1)} FPS). Ready to calibrate.`,
      });
      void refreshProjects();
    } catch (err) {
      registerLocalPreview(selectedFile, uploadLabel.trim() || "Camera", uploadRole);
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
    if (!targetProject) {
      setJobNotice({
        tone: "warning",
        message: "Select or create a real project with a calibrated camera before running reconstruction.",
      });
      return;
    }
    setStartingJob(true);
    setJobNotice(null);
    setLatestEvent(null);
    try {
      const job = await startReconstruction(targetProject.project_id, {
        sample_fps: sampleFps,
        detector_backend: detectorBackend,
        run_gemini_analysis: runGemini,
      });
      setActiveJob(job);
      setJobNotice({
        tone: "info",
        message: `Started reconstruction job ${job.job_id} — streaming live SSE progress...`,
      });
    } catch (err) {
      setJobNotice(formatApiError(err, "Start reconstruction"));
    } finally {
      setStartingJob(false);
    }
  };

  const currentStage = latestEvent?.stage ?? activeJob?.stage ?? null;
  const currentStageIdx = currentStage ? JOB_STAGES.findIndex((s) => s.id === currentStage) : -1;
  const realProjects = projects.filter((p) => !p.is_synthetic);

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

          {realProjects.length > 0 ? (
            <div className="divide-y divide-[#2B2F37] border border-[#2B2F37]">
              {realProjects.map((p) => {
                const isSelected = targetProject?.project_id === p.project_id;
                return (
                  <div
                    key={p.project_id}
                    className="flex items-center justify-between gap-2 px-3 py-2"
                    style={{ backgroundColor: isSelected ? "rgba(56, 189, 248, 0.08)" : "#14161A" }}
                  >
                    <div className="min-w-0">
                      <div className="truncate text-[12px] font-medium text-[#ECEEF2]">{p.name}</div>
                      <div className="font-mono-tabular text-[10px] text-[#97A0AD]">
                        {p.project_id} · {p.status} · {p.camera_ids.length} cam · real video
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleLoadProjectScene(p)}
                      className="shrink-0 cursor-pointer border border-[#38BDF8]/70 bg-[#0EA5E9]/15 px-2.5 py-1 text-[11px] text-[#E0F2FE] hover:bg-[#0EA5E9]/25"
                    >
                      {p.status === "reconstructed" ? "Load scene" : "Select"}
                    </button>
                  </div>
                );
              })}
            </div>
          ) : (
            <p className="text-[11px] text-[#64748B]">
              No persisted real projects yet. Create one on the right or run `scripts/prepare_demo.py`.
            </p>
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
                placeholder="e.g., Highway Traffic Demo"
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
                placeholder="Fixed elevated camera observing multi-lane traffic"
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
          <div className="mb-1 flex items-center justify-between gap-2">
            <h2 className="text-[14px] font-semibold text-[#ECEEF2]">Upload camera video</h2>
            {targetProject && (
              <span className="font-mono-tabular text-[10px] text-[#38BDF8]">
                {targetProject.project_id}
              </span>
            )}
          </div>
          <p className="mb-3 text-[11px] text-[#97A0AD]">
            {targetProject
              ? `Uploads to real project '${targetProject.name}', runs FFprobe, and generates an H.264 CFR scrubbable proxy.`
              : "Create or select a real project first to persist uploads on the backend."}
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

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="submit"
                disabled={!selectedFile || uploading}
                className="flex cursor-pointer items-center gap-1.5 border border-[#38BDF8] bg-[#0EA5E9]/20 px-3 py-1.5 text-[12px] font-medium text-[#E0F2FE] disabled:opacity-40"
              >
                {uploading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Upload className="h-3.5 w-3.5" />}
                Upload video
              </button>
              {workingCameras.length > 0 && (
                <button
                  type="button"
                  onClick={() => setWorkspaceMode("calibrate")}
                  className="flex cursor-pointer items-center gap-1 border border-[#2B2F37] bg-[#1F2228] px-3 py-1.5 text-[12px] text-[#DCE2EC] hover:border-[#38BDF8]"
                >
                  Proceed to Calibrate
                  <ArrowRight className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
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
            Target project:{" "}
            <span className="font-mono-tabular text-[#DCE2EC]">
              {targetProject ? targetProject.project_id : "none selected (select or create real project)"}
            </span>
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
                onChange={(e) => setSampleFps(Math.max(1, Math.min(30, Number(e.target.value) || 6)))}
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

          <div className="mt-3 flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void handleStartReconstruction()}
              disabled={startingJob || !targetProject}
              className="flex cursor-pointer items-center gap-1.5 border border-[#38BDF8] bg-[#0EA5E9]/20 px-3 py-1.5 text-[12px] font-medium text-[#E0F2FE] disabled:opacity-40"
            >
              {startingJob ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Play className="h-3.5 w-3.5" />}
              Start reconstruction
            </button>
            {activeJob?.status === "completed" && (
              <button
                type="button"
                onClick={() => setWorkspaceMode("replay")}
                className="flex cursor-pointer items-center gap-1 border border-[#3BB273] bg-[#3BB273]/15 px-3 py-1.5 text-[12px] text-[#86EFAC]"
              >
                Open 3D Replay
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
            )}
          </div>

          {jobNotice && (
            <div className="mt-3 border px-2.5 py-1.5 text-[11px]" style={bannerStyle(jobNotice.tone)}>
              {jobNotice.message}
            </div>
          )}

          {/* Pipeline stage tracker */}
          <div className="mt-4 border-t border-[#2B2F37] pt-3">
            <div className="mb-2 flex items-center justify-between text-[11px]">
              <span className="font-medium text-[#97A0AD]">
                Pipeline stages{latestEvent?.message ? ` · ${latestEvent.message}` : ""}
              </span>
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
