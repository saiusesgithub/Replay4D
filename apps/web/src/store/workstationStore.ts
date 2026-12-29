"use client";

import { create } from "zustand";
import type {
  CameraCalibration,
  CameraConfig,
  CameraSyncConfig,
  ProjectManifest,
  SceneReconstructionBundle,
} from "@replay4d/contracts";
import { loadSyntheticIntersectionFixture } from "@replay4d/contracts/fixtures";

export type CameraPreset = "orbit" | "top" | "perspective" | "follow" | "camera_pov";
export type PlaybackRate = 0.25 | 0.5 | 1 | 2;
export type WorkspaceMode = "replay" | "calibrate" | "ingest";
export type RightTab = "inspector" | "evidence" | "gemini";
export type DataSourceMode = "synthetic_fixture" | "live_backend";

export interface OverlayVisibility {
  trails: boolean;
  uncertainty: boolean;
  labels: boolean;
  frustums: boolean;
  grid: boolean;
}

export interface LocalVideoPreview {
  cameraId: string;
  label: string;
  role: "primary" | "secondary";
  filename: string;
  objectUrl: string;
  widthPx: number;
  heightPx: number;
  durationS: number;
}

/**
 * Mutable playback clock mutated at 60 FPS inside R3F useFrame.
 * Prevents full React component tree re-renders every animation frame.
 */
export const playbackClock = {
  currentTimeS: 0,
  lastUiSyncMs: 0,
};

interface WorkstationState {
  bundle: SceneReconstructionBundle;
  dataSourceMode: DataSourceMode;
  workingProject: ProjectManifest | null;
  workingCameras: CameraConfig[];
  isPlaying: boolean;
  playbackRate: PlaybackRate;
  loop: boolean;
  currentTimeS: number;
  cameraPreset: CameraPreset;
  cameraResetNonce: number;
  activePovCameraId: string | null;
  activeCameraId: string | null;
  selectedObjectId: string | null;
  hoveredObjectId: string | null;
  hiddenObjectIds: string[];
  overlays: OverlayVisibility;
  workspaceMode: WorkspaceMode;
  rightTab: RightTab;
  leftPanelOpen: boolean;
  rightPanelOpen: boolean;
  timelineOpen: boolean;
  localPreviews: LocalVideoPreview[];

  setBundle: (bundle: SceneReconstructionBundle, mode: DataSourceMode) => void;
  setWorkingProject: (project: ProjectManifest | null, cameras?: CameraConfig[]) => void;
  upsertWorkingCamera: (camera: CameraConfig) => void;
  updateWorkingCameraCalibration: (cameraId: string, calibration: CameraCalibration) => void;
  updateWorkingCameraSync: (cameraId: string, sync: CameraSyncConfig) => void;
  resetToSyntheticFixture: () => void;
  setPlaying: (playing: boolean) => void;
  togglePlay: () => void;
  setPlaybackRate: (rate: PlaybackRate) => void;
  toggleLoop: () => void;
  seekTo: (timeS: number) => void;
  syncTimeFromClock: (timeS: number) => void;
  restart: () => void;
  stepFrame: (direction: -1 | 1) => void;
  setCameraPreset: (preset: CameraPreset, povCameraId?: string | null) => void;
  focusSelectedObject: () => void;
  setActiveCameraId: (cameraId: string | null) => void;
  selectObject: (objectId: string | null) => void;
  setHoveredObject: (objectId: string | null) => void;
  toggleObjectVisibility: (objectId: string) => void;
  toggleOverlay: (key: keyof OverlayVisibility) => void;
  setWorkspaceMode: (mode: WorkspaceMode) => void;
  setRightTab: (tab: RightTab) => void;
  toggleLeftPanel: () => void;
  toggleRightPanel: () => void;
  toggleTimeline: () => void;
  jumpToEvidence: (timestampS: number, objectId?: string | null) => void;
  addLocalPreview: (preview: LocalVideoPreview) => void;
  removeLocalPreview: (cameraId: string) => void;
  updateAssociationDecisionLocal: (
    associationId: string,
    decisionStatus: "confirmed" | "rejected"
  ) => void;
}

const initialFixture = loadSyntheticIntersectionFixture();

export const useWorkstationStore = create<WorkstationState>((set, get) => ({
  bundle: initialFixture,
  dataSourceMode: "synthetic_fixture",
  workingProject: null,
  workingCameras: [],
  isPlaying: false,
  playbackRate: 1,
  loop: true,
  currentTimeS: 0,
  cameraPreset: "perspective",
  cameraResetNonce: 0,
  activePovCameraId: initialFixture.cameras[0]?.camera_id ?? null,
  activeCameraId: initialFixture.cameras[0]?.camera_id ?? null,
  selectedObjectId: initialFixture.world_objects[0]?.object_id ?? null,
  hoveredObjectId: null,
  hiddenObjectIds: [],
  overlays: {
    trails: true,
    uncertainty: true,
    labels: true,
    frustums: false,
    grid: true,
  },
  workspaceMode: "replay",
  rightTab: "inspector",
  leftPanelOpen: true,
  rightPanelOpen: true,
  timelineOpen: true,
  localPreviews: [],

  setBundle: (bundle, mode) => {
    playbackClock.currentTimeS = 0;
    const isReal = !bundle.project.is_synthetic;
    set({
      bundle,
      dataSourceMode: mode,
      workingProject: isReal ? bundle.project : null,
      workingCameras: isReal ? bundle.cameras : [],
      isPlaying: false,
      currentTimeS: 0,
      activeCameraId: bundle.cameras[0]?.camera_id ?? null,
      activePovCameraId: bundle.cameras[0]?.camera_id ?? null,
      selectedObjectId: bundle.world_objects[0]?.object_id ?? null,
      hoveredObjectId: null,
      hiddenObjectIds: [],
      cameraPreset: "perspective",
      cameraResetNonce: get().cameraResetNonce + 1,
    });
  },

  setWorkingProject: (project, cameras) =>
    set((s) => ({
      workingProject: project,
      workingCameras: cameras ?? (project ? s.workingCameras : []),
    })),

  upsertWorkingCamera: (camera) =>
    set((s) => ({
      workingCameras: [
        ...s.workingCameras.filter((c) => c.camera_id !== camera.camera_id),
        camera,
      ],
      workingProject: s.workingProject
        ? {
            ...s.workingProject,
            camera_ids: s.workingProject.camera_ids.includes(camera.camera_id)
              ? s.workingProject.camera_ids
              : [...s.workingProject.camera_ids, camera.camera_id],
          }
        : s.workingProject,
    })),

  updateWorkingCameraCalibration: (cameraId, calibration) =>
    set((s) => ({
      workingCameras: s.workingCameras.map((c) =>
        c.camera_id === cameraId ? { ...c, calibration } : c
      ),
      bundle: {
        ...s.bundle,
        cameras: s.bundle.cameras.map((c) =>
          c.camera_id === cameraId ? { ...c, calibration } : c
        ),
      },
    })),

  updateWorkingCameraSync: (cameraId, sync) =>
    set((s) => ({
      workingCameras: s.workingCameras.map((c) =>
        c.camera_id === cameraId ? { ...c, sync } : c
      ),
      bundle: {
        ...s.bundle,
        cameras: s.bundle.cameras.map((c) =>
          c.camera_id === cameraId ? { ...c, sync } : c
        ),
      },
    })),

  resetToSyntheticFixture: () => {
    const fresh = loadSyntheticIntersectionFixture();
    get().setBundle(fresh, "synthetic_fixture");
  },

  setPlaying: (playing) => set({ isPlaying: playing }),

  togglePlay: () => {
    const { isPlaying, currentTimeS, bundle } = get();
    if (!isPlaying && currentTimeS >= bundle.timeline.duration_s - 0.01) {
      playbackClock.currentTimeS = 0;
      set({ isPlaying: true, currentTimeS: 0 });
      return;
    }
    set({ isPlaying: !isPlaying });
  },

  setPlaybackRate: (rate) => set({ playbackRate: rate }),

  toggleLoop: () => set((s) => ({ loop: !s.loop })),

  seekTo: (timeS) => {
    const duration = get().bundle.timeline.duration_s;
    const clamped = Math.max(0, Math.min(duration, timeS));
    playbackClock.currentTimeS = clamped;
    playbackClock.lastUiSyncMs = performance.now();
    set({ currentTimeS: clamped });
  },

  syncTimeFromClock: (timeS) => set({ currentTimeS: timeS }),

  restart: () => {
    playbackClock.currentTimeS = 0;
    playbackClock.lastUiSyncMs = performance.now();
    set({ currentTimeS: 0, isPlaying: false });
  },

  stepFrame: (direction) => {
    const { bundle } = get();
    const fps = bundle.timeline.default_fps || 30;
    const next = playbackClock.currentTimeS + direction * (1 / fps);
    const clamped = Math.max(0, Math.min(bundle.timeline.duration_s, next));
    playbackClock.currentTimeS = clamped;
    set({ isPlaying: false, currentTimeS: clamped });
  },

  setCameraPreset: (preset, povCameraId) =>
    set((s) => ({
      cameraPreset: preset,
      activePovCameraId: povCameraId !== undefined ? povCameraId : s.activePovCameraId,
      cameraResetNonce: s.cameraResetNonce + 1,
    })),

  focusSelectedObject: () =>
    set((s) => ({
      cameraPreset: s.selectedObjectId ? "follow" : "perspective",
      cameraResetNonce: s.cameraResetNonce + 1,
    })),

  setActiveCameraId: (cameraId) => set({ activeCameraId: cameraId }),

  selectObject: (objectId) => set({ selectedObjectId: objectId }),

  setHoveredObject: (objectId) => set({ hoveredObjectId: objectId }),

  toggleObjectVisibility: (objectId) =>
    set((s) => {
      const exists = s.hiddenObjectIds.includes(objectId);
      return {
        hiddenObjectIds: exists
          ? s.hiddenObjectIds.filter((id) => id !== objectId)
          : [...s.hiddenObjectIds, objectId],
      };
    }),

  toggleOverlay: (key) =>
    set((s) => ({
      overlays: { ...s.overlays, [key]: !s.overlays[key] },
    })),

  setWorkspaceMode: (mode) => set({ workspaceMode: mode }),

  setRightTab: (tab) => set({ rightTab: tab, rightPanelOpen: true }),

  toggleLeftPanel: () => set((s) => ({ leftPanelOpen: !s.leftPanelOpen })),

  toggleRightPanel: () => set((s) => ({ rightPanelOpen: !s.rightPanelOpen })),

  toggleTimeline: () => set((s) => ({ timelineOpen: !s.timelineOpen })),

  jumpToEvidence: (timestampS, objectId) => {
    const { bundle } = get();
    const clamped = Math.max(0, Math.min(bundle.timeline.duration_s, timestampS));
    playbackClock.currentTimeS = clamped;
    playbackClock.lastUiSyncMs = performance.now();
    set((s) => ({
      currentTimeS: clamped,
      isPlaying: false,
      workspaceMode: "replay",
      selectedObjectId: objectId ?? s.selectedObjectId,
      cameraPreset: objectId ? "follow" : s.cameraPreset,
      cameraResetNonce: s.cameraResetNonce + 1,
    }));
  },

  addLocalPreview: (preview) =>
    set((s) => ({
      localPreviews: [
        ...s.localPreviews.filter((p) => p.cameraId !== preview.cameraId),
        preview,
      ],
    })),

  removeLocalPreview: (cameraId) =>
    set((s) => {
      const existing = s.localPreviews.find((p) => p.cameraId === cameraId);
      if (existing) {
        URL.revokeObjectURL(existing.objectUrl);
      }
      return {
        localPreviews: s.localPreviews.filter((p) => p.cameraId !== cameraId),
      };
    }),

  updateAssociationDecisionLocal: (associationId, decisionStatus) =>
    set((s) => ({
      bundle: {
        ...s.bundle,
        associations: s.bundle.associations.map((a) =>
          a.association_id === associationId
            ? { ...a, decision_status: decisionStatus }
            : a
        ),
      },
    })),
}));
