# Canonical Data Contracts — Replay4D

This document defines the canonical data schemas shared across the Replay4D monorepo (`packages/contracts/`), Python FastAPI/Pydantic v2 backend (`apps/api`), and TypeScript/Zod frontend (`apps/web`).

---

## 1. Contract Governance & Global Conventions

- **Schema Version:** Every persisted artifact and scene bundle carries `"schema_version": "1.0.0"`.
- **Source of Truth:** JSON Schemas in `packages/contracts/schemas/` define structural truth; TypeScript Zod schemas (`packages/contracts/ts`) and Python Pydantic v2 models (`apps/api/replay4d/models`) are tested for strict round-trip parity in CI.
- **Units & Axes:**
  - World coordinates: `world_enu_y_up` (right-handed, meters, `+X` right/east, `+Y` up with ground `Y = 0`, `+Z` south/forward).
  - Angles: radians (`yaw_rad`), range `(-π, π]`.
  - Time: floating-point seconds (`scene_time_s`, `camera_time_s`, `duration_s`).
  - Pixel coords: top-left `(0, 0)`, `+u` right, `+v` down.
- **Identifiers:** URL-safe opaque string IDs (`proj_*`, `cam_*`, `trk_*`, `obj_*`, `assoc_*`, `evt_*`, `job_*`).
- **Epistemic Provenance (`ProvenanceStatus`):**
  - `"measured"` — Direct media metadata, raw detector bbox, or user-provided input.
  - `"estimated"` — Deterministic geometric/statistical derivation with error bounds.
  - `"inferred"` — Semantic interpretation from ML classifier or Gemini.
  - `"unavailable"` — Absent, occluded beyond interpolation threshold, or unobservable.
- **Nullability Rule:** Never substitute `0.0` or `"unknown"` when a numeric measurement or confidence value is absent; use `null` paired with `provenance: "unavailable"`.

---

## 2. Shared Primitives

```ts
export type ProvenanceStatus = "measured" | "estimated" | "inferred" | "unavailable";

export interface Vec2 { x: number; z: number; }          // Ground plane (meters)
export interface Vec3 { x: number; y: number; z: number; } // World 3D (meters)
export interface PixelPoint { u_px: number; v_px: number; u_norm: number; v_norm: number; }

export interface BoundingBox2D {
  x1_px: number;
  y1_px: number;
  x2_px: number;
  y2_px: number;
}

export type SemanticObjectClass =
  | "car"
  | "truck"
  | "bus"
  | "motorcycle"
  | "bicycle"
  | "person"
  | "traffic_light"
  | "stop_sign"
  | "unknown_dynamic";

export type EnvironmentType =
  | "urban_intersection"
  | "parking_lot"
  | "warehouse_aisle"
  | "public_plaza"
  | "custom_ground_plane";
```

---

## 3. Canonical Contracts (All 11 Domain Schemas)

### 3.1 Project and Scene (`ProjectManifest`)
```ts
export interface SceneBounds {
  min_x_m: number; // Default -30.0
  max_x_m: number; // Default +30.0
  min_z_m: number; // Default -30.0
  max_z_m: number; // Default +30.0
}

export interface ProjectManifest {
  schema_version: "1.0.0";
  project_id: string;
  name: string;
  description: string | null;
  environment_type: EnvironmentType;
  coordinate_system: "world_enu_y_up";
  units: "meters";
  scene_bounds: SceneBounds;
  is_synthetic: boolean;                  // MUST be false for real uploads; true ONLY for dev/test fixtures
  synthetic_notice: string | null;        // Required non-empty banner text when is_synthetic === true
  status: "created" | "ingested" | "calibrated" | "processing" | "reconstructed" | "failed";
  camera_ids: string[];
  active_job_id: string | null;
  revision_hash: string;                  // Changes on camera/calibration/reconstruction update (cache key)
  created_at_iso: string;
  updated_at_iso: string;
}
```

### 3.2 Video Metadata and Timestamps (`VideoMetadata`)
```ts
export interface MediaAssetRef {
  asset_type: "source" | "cfr_proxy" | "reference_frame" | "keyframe";
  relative_path: string;
  url: string;
  mime_type: string;
  size_bytes: number;
}

export interface FrameTimestampEntry {
  sample_index: number;
  source_frame_index: number;
  camera_time_s: number;       // Measured PTS from stream start
  scene_time_s: number;        // camera_time_s + sync_offset_s
}

export interface VideoMetadata {
  camera_id: string;
  original_filename: string;
  width_px: number;
  height_px: number;
  codec_name: string;
  nominal_fps: number;
  average_fps: number;
  is_vfr: boolean;
  duration_s: number;
  frame_count: number;
  creation_time_iso: string | null;
  creation_time_provenance: "measured" | "unavailable";
  proxy_fps: number;
  sample_fps: number;
  assets: {
    source: MediaAssetRef;
    cfr_proxy: MediaAssetRef;
    reference_frame: MediaAssetRef;
  };
  provenance: "measured";
}
```

### 3.3 Camera Configuration and Calibration (`CameraConfig`)
```ts
export interface CalibrationCorrespondence {
  point_id: string;
  label: string;               // e.g., "NW Crosswalk Corner"
  image_point: PixelPoint;     // measured (user-picked)
  world_point: Vec2;           // measured or estimated ground coordinate (y = 0)
  world_point_provenance: "measured" | "estimated";
  residual_m: number | null;   // estimated after solving H
  residual_px: number | null;
  is_inlier: boolean;
}

export interface EstimatedCameraPose {
  position_m: Vec3;
  rotation_euler_rad: Vec3;    // XYZ right-handed
  fov_vertical_deg: number;
  intrinsics_calibrated: false;
  provenance: "estimated" | "unavailable";
}

export interface CameraSyncConfig {
  is_master: boolean;
  sync_offset_s: number;       // scene_time_s = camera_time_s + sync_offset_s
  sync_method: "master_reference" | "manual_event_alignment" | "metadata_creation_time" | "trajectory_cross_correlation";
  anchor_camera_time_s: number | null;
  anchor_master_time_s: number | null;
  estimated_sync_error_s: number | null;
  provenance: ProvenanceStatus;
}

export interface CameraCalibration {
  status: "uncalibrated" | "calibrated" | "invalid";
  method: "planar_homography_manual";
  correspondences: CalibrationCorrespondence[];
  homography_img_to_world: number[][] | null; // 3x3 matrix H
  homography_world_to_img: number[][] | null; // 3x3 matrix H^-1
  reprojection_rmse_m: number | null;
  reprojection_rmse_px: number | null;
  calibration_grade: "good" | "fair" | "poor" | "unavailable";
  estimated_pose: EstimatedCameraPose | null;
  provenance: "estimated" | "unavailable";
}

export interface CameraConfig {
  camera_id: string;
  label: string;               // e.g., "Camera A — North Pole"
  role: "primary" | "secondary";
  video: VideoMetadata;
  calibration: CameraCalibration;
  sync: CameraSyncConfig;
}
```

### 3.4 Frame Detections (`FrameDetections`)
```ts
export interface Detection2D {
  detection_id: string;
  class_name: SemanticObjectClass;
  raw_label: string;
  confidence: number;          // [0, 1], detector score
  bbox: BoundingBox2D;
  ground_contact_px: PixelPoint; // bottom-center ((x1+x2)/2, y2)
  detector_backend: string;    // e.g., "yolox_s_onnx"
  provenance: "measured";
}

export interface FrameDetections {
  camera_id: string;
  sample_index: number;
  camera_time_s: number;
  scene_time_s: number;
  detections: Detection2D[];
}
```

### 3.5 Object Tracks (`CameraTrack` — Per-Camera 2D)
```ts
export interface TrackObservation2D {
  sample_index: number;
  camera_time_s: number;
  scene_time_s: number;
  bbox: BoundingBox2D;
  detection_confidence: number;
  projected_ground_raw: Vec2 | null;      // null if horizon-rejected
  position_uncertainty_m: number | null;  // Jacobian + calibration RMSE
  outlier_rejected: boolean;
}

export interface CameraTrack {
  track_id: string;                       // e.g., "trk_camA_004"
  camera_id: string;
  tracker_algorithm: "bytetrack_v1";
  class_name: SemanticObjectClass;
  class_provenance: "inferred";
  first_seen_scene_s: number;
  last_seen_scene_s: number;
  observation_count: number;
  mean_detection_confidence: number;
  observations: TrackObservation2D[];
  provenance: "estimated";
}
```

### 3.6 World-Space Trajectories (`WorldObject`)
```ts
export interface ObjectDimensions3D {
  length_m: number;
  width_m: number;
  height_m: number;
  provenance: "inferred"; // Nominal class prior, never claimed as lidar-measured
}

export interface TrajectorySample {
  scene_time_s: number;
  position: Vec3;                         // y = 0.0 on ground plane
  velocity_mps: Vec3;                     // (vx, 0, vz)
  speed_mps: number;
  yaw_rad: number;
  yaw_provenance: "estimated" | "inferred";
  position_uncertainty_m: number;         // >= 0.15 m
  active_camera_ids: string[];            // Cameras observing object at this timestamp
  interpolation_mode: "observed" | "smoothed" | "bridged_occlusion";
  provenance: "estimated";
}

export interface InterpolationPolicy {
  position_method: "cubic_hermite_observed_linear_bridge";
  heading_method: "shortest_angle_slerp";
  min_speed_for_heading_mps: { vehicle: 0.45; pedestrian: 0.25 };
  max_interpolation_gap_s: { vehicle: 0.75; pedestrian: 0.60 };
  extrapolate_beyond_bounds: false;       // Strictly forbidden
}

export interface WorldObject {
  object_id: string;                      // Canonical scene ID, e.g., "obj_001"
  display_label: string;                  // e.g., "Sedan #1" or Gemini-enriched "Silver SUV #1"
  class_name: SemanticObjectClass;
  subtype: string | null;                 // e.g., "sedan", "suv", "delivery_van" (Gemini inferred)
  dominant_color_hex: string | null;      // Visual prior for 3D asset tint (inferred)
  appearance_provenance: "inferred" | "unavailable";
  dimensions_m: ObjectDimensions3D;
  source_track_ids: string[];             // 1 track for single-cam, 2+ tracks if fused
  association_id: string | null;
  first_seen_s: number;
  last_seen_s: number;
  max_speed_mps: number | null;
  mean_uncertainty_m: number;
  samples: TrajectorySample[];
  provenance: "estimated";
}
```

### 3.7 Static Scene Geometry (`StaticSceneGeometry`)
```ts
export interface RoadArm {
  arm_id: string;
  direction_deg: number;                  // 0=+Z, 90=+X, 180=-Z, 270=-X
  length_m: number;
  width_m: number;
  lanes_inbound: number;
  lanes_outbound: number;
  has_crosswalk: boolean;
  has_sidewalk: boolean;
  provenance: "measured" | "estimated" | "inferred";
}

export interface StaticProp {
  prop_id: string;
  prop_type: "traffic_light" | "stop_sign" | "street_lamp" | "tree" | "bollard" | "median" | "building_block";
  position: Vec3;
  yaw_rad: number;
  scale: Vec3;
  label: string | null;
  provenance: "measured" | "estimated" | "inferred";
}

export interface StaticSceneGeometry {
  environment_type: EnvironmentType;
  ground_plane_y_m: 0.0;
  intersection_center: Vec2;
  road_arms: RoadArm[];
  props: StaticProp[];
  lighting_preset: "daylight" | "overcast" | "dusk" | "night";
  lighting_provenance: "inferred" | "estimated";
  layout_source: "parametric_default" | "user_edited" | "gemini_refined";
  provenance: "estimated" | "inferred";
}
```

### 3.8 Cross-Camera Associations (`CrossCameraAssociation`)
```ts
export interface AssociationScoreBreakdown {
  overlap_duration_s: number;
  median_distance_m: number;
  velocity_cosine_similarity: number | null;
  geometric_confidence: number;           // [0, 1]
  gemini_visual_confidence: number | null;
  gemini_visual_rationale: string | null;
  combined_confidence: number;
}

export interface CrossCameraAssociation {
  association_id: string;
  world_object_id: string;
  track_ids: string[];                    // Across distinct camera_ids
  camera_ids: string[];
  method: "geometric_auto" | "geometric_plus_gemini" | "user_confirmed";
  decision_status: "confirmed" | "needs_review" | "rejected";
  scores: AssociationScoreBreakdown;
  evidence_timestamps_s: number[];
  provenance: "estimated" | "inferred";
}
```

### 3.9 Reconstruction Confidence and Provenance (`ReconstructionConfidenceReport`)
```ts
export interface CameraQualityMetrics {
  camera_id: string;
  calibration_rmse_m: number | null;
  calibration_grade: "good" | "fair" | "poor" | "unavailable";
  sampled_frame_count: number;
  tracked_object_count: number;
  mean_detection_confidence: number | null;
  vfr_detected: boolean;
}

export interface UncertaintyWarning {
  code:
    | "HIGH_CALIBRATION_RMSE"
    | "SINGLE_CAMERA_ONLY"
    | "VFR_NORMALIZED"
    | "FREQUENT_OCCLUSIONS"
    | "AMBIGUOUS_CROSS_CAM_MATCH"
    | "GEMINI_UNAVAILABLE"
    | "SYNTHETIC_FIXTURE_MODE";
  severity: "info" | "warning" | "critical";
  message: string;
  affected_ids: string[];
}

export interface ReconstructionConfidenceReport {
  overall_grade: "high" | "moderate" | "low" | "unavailable";
  camera_count: number;
  dual_camera_coverage_ratio: number;     // 0.0 for single-camera scenes
  mean_position_uncertainty_m: number | null;
  p95_position_uncertainty_m: number | null;
  occluded_gap_count: number;
  camera_metrics: CameraQualityMetrics[];
  warnings: UncertaintyWarning[];
  disclaimer: string;                     // Explicit non-forensic approximation notice
}
```

### 3.10 Playback Timeline (`PlaybackTimeline`)
```ts
export interface CameraTimelineClip {
  camera_id: string;
  label: string;
  start_scene_s: number;                  // Equals sync_offset_s
  end_scene_s: number;                    // sync_offset_s + duration_s
  proxy_url: string;
}

export interface TimelineTrackSpan {
  object_id: string;
  display_label: string;
  class_name: SemanticObjectClass;
  segments: Array<{
    start_s: number;
    end_s: number;
    mode: "observed" | "bridged_occlusion";
    camera_ids: string[];
  }>;
}

export interface TimelineEventMarker {
  event_id: string;
  start_s: number;
  end_s: number;
  title: string;
  severity: "info" | "notable" | "caution";
  object_ids: string[];
  provenance: "inferred" | "estimated";
}

export interface PlaybackTimeline {
  duration_s: number;                     // Unified scene timeline end
  default_fps: number;                    // Display stepping grid (e.g., 30)
  camera_clips: CameraTimelineClip[];
  object_spans: TimelineTrackSpan[];
  event_markers: TimelineEventMarker[];
  interpolation_policy: InterpolationPolicy;
}
```

### 3.11 Gemini Analysis and Event Annotations (`GeminiSceneAnalysis` & Q&A)
```ts
export interface EvidenceReference {
  ref_type: "camera_frame" | "world_object" | "time_range" | "cross_camera_pair";
  camera_id: string | null;
  object_id: string | null;
  track_id: string | null;
  timestamp_s: number | null;
  end_timestamp_s: number | null;
  note: string;
}

export interface GeminiModelInfo {
  model_id: string;                       // Exact ID returned by client.models.list()
  sdk_version: string;
  discovered_at_iso: string;
}

export interface SceneEventAnnotation {
  event_id: string;
  event_type:
    | "vehicle_turn"
    | "vehicle_stop"
    | "pedestrian_crossing"
    | "close_proximity"
    | "lane_change"
    | "queue_buildup"
    | "signal_change"
    | "other";
  title: string;
  summary: string;
  start_s: number;
  end_s: number;
  severity: "info" | "notable" | "caution";
  involved_object_ids: string[];
  confidence_level: "high" | "medium" | "low";
  uncertainty_note: string;
  evidence_refs: EvidenceReference[];
  provenance: "inferred";
}

export interface GeminiSceneAnalysis {
  status: "available" | "unavailable" | "error";
  unavailable_reason: string | null;
  model_info: GeminiModelInfo | null;
  scene_summary: string | null;
  environment_observations: string[];
  events: SceneEventAnnotation[];
  limitations_note: string | null;
  generated_at_iso: string | null;
  cache_key: string | null;
  provenance: "inferred" | "unavailable";
}

export interface GeminiQueryRequest {
  question: string;
  focus_timestamp_s: number | null;
  selected_object_id: string | null;
  include_keyframes: boolean;
}

export interface GeminiQueryResponse {
  query_id: string;
  question: string;
  answer: string;
  confidence_level: "high" | "medium" | "low" | "unavailable";
  uncertainty_note: string;
  evidence_refs: EvidenceReference[];     // Server-validated against real project IDs/timestamps
  suggested_focus_timestamp_s: number | null;
  suggested_object_ids: string[];
  model_info: GeminiModelInfo | null;
  provenance: "inferred" | "unavailable";
}
```

---

## 4. Top-Level Reconstruction Bundle (`GET /api/v1/projects/{id}/scene`)

```ts
export interface SceneReconstructionBundle {
  schema_version: "1.0.0";
  project: ProjectManifest;
  cameras: CameraConfig[];
  static_scene: StaticSceneGeometry;
  world_objects: WorldObject[];
  camera_tracks: CameraTrack[];
  associations: CrossCameraAssociation[];
  timeline: PlaybackTimeline;
  confidence: ReconstructionConfidenceReport;
  gemini_analysis: GeminiSceneAnalysis;
}
```

---

## 5. Synthetic Test Fixture Contract

Synthetic fixtures live in `packages/contracts/fixtures/` (e.g., `synthetic_intersection_single_cam.json`, `synthetic_intersection_dual_cam.json`):
- Must set `project.is_synthetic = true` and `project.synthetic_notice = "Synthetic test fixture — generated deterministically for development and automated testing, not derived from real camera footage."`
- Must include `"SYNTHETIC_FIXTURE_MODE"` inside `confidence.warnings`.
- Must conform to the exact `SceneReconstructionBundle` schema so frontend and backend tests validate identical parsing logic.
