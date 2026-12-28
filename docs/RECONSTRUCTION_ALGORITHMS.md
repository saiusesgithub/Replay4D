# Reconstruction Algorithms — Replay4D

This document specifies the deterministic computer vision, projective geometry, temporal synchronization, smoothing, interpolation, and multi-camera fusion algorithms powering Replay4D. All spatial geometry and tracking outputs are computed deterministically—never fabricated by an LLM.

---

## 1. Coordinate Systems, Units & Conventions

### 1.1 Canonical World Coordinate System (`world_enu_y_up`)
To prevent axis-conversion bugs between backend geometry and Three.js rendering, both backend and frontend share one **right-handed Cartesian coordinate system**:

- **Units:** Meters (`m`) for distance/dimensions, seconds (`s`) for time, radians (`rad`) for internal angles (converted to degrees only for UI formatting), meters per second (`m/s`) for velocity.
- **Origin `(0, 0, 0)`:** Center of the primary scene ground plane (for an urban intersection, the center of the intersection box).
- **Axes:**
  - `+X`: Right / Scene East (meters along primary road axis).
  - `+Y`: Up, perpendicular to the ground plane (`Y = 0.0` is the nominal road surface).
  - `+Z`: Forward-depth / Scene South (`+X × +Y = +Z`, preserving right-handedness directly matching Three.js).
- **Ground-Plane Heading (`yaw_rad`):**
  - Counter-clockwise rotation around `+Y`, directly matching Three.js `Object3D.rotation.y`.
  - Unit forward direction vector on the ground plane:
    $$\mathbf{f}(\psi) = (\sin \psi,\; 0,\; \cos \psi)$$
  - Derived from ground velocity `(v_x, v_z)`:
    $$\psi = \operatorname{atan2}(v_x, v_z) \in (-\pi, \pi]$$
  - `yaw_rad = 0` faces `+Z`; `+π/2` faces `+X`; `±π` faces `-Z`; `-π/2` faces `-X`.

### 1.2 Camera Image Coordinates
- **Pixel space `(u_px, v_px)`:** Origin `(0, 0)` at top-left image corner, `+u` right `[0, width]`, `+v` down `[0, height]`.
- **Normalized space `(u_norm, v_norm)`:** `u_norm = u_px / width`, `v_norm = v_px / height` in `[0, 1]`. Calibration correspondences store normalized coordinates alongside pixel coordinates so resizing proxy thumbnails never breaks alignment.

---

## 2. Media Ingestion, VFR Normalization & Frame Sampling

1. **Inspection (`ffprobe`):**
   - Extract real stream width, height, codec, SAR/DAR, nominal FPS, average FPS, duration, container creation timestamp (if present), and detect Variable Frame Rate (VFR) when `r_frame_rate != avg_frame_rate` or PTS intervals vary.
   - All `ffprobe` fields are tagged `measured` (except missing creation timestamps, tagged `unavailable`).
2. **Browser Playback Proxy (`ffmpeg`):**
   - Transcode an H.264/AAC-free (or audio-preserved) Constant Frame Rate (CFR) MP4 proxy (`max 1280px` wide, `yuv420p`, `-movflags +faststart`, keyframe interval `-g 15`) so HTML5 `<video>` scrubbing stays fast and frame-accurate across browsers.
   - Extract a full-resolution reference frame (`ref_frame.jpg`) at `t = 0.0` (or user-selected clean frame) for calibration.
3. **Deterministic Analysis Sampling:**
   - Sample analysis frames at configurable `sample_fps` (default `8.0 FPS` for CPU-only MVP; adjustable `4–15 FPS`).
   - Record exact `camera_time_s` (derived from frame PTS, `measured`) and `frame_index` for every sampled frame.

---

## 3. Planar Ground-Plane Camera Calibration

Because Replay4D targets fixed surveillance/traffic cameras without known lens intrinsics or stereo rigs, MVP spatial projection uses **manual planar homography calibration** mapping image pixels `(u, v)` to ground-plane metric coordinates `(x, z)` at `y = 0`.

### 3.1 Input Requirements & Validation
- User selects `K >= 4` correspondence pairs `{(u_i, v_i) ↔ (x_i, z_i)}` (recommended `6–8` points spanning the full intersection: crosswalk corners, lane dividers, stop lines).
- **Geometric validation checks (fail fast before solving):**
  - Reject if `K < 4`.
  - Reject collinear or near-collinear point sets: compute convex hull area on both image and ground points; reject if ground polygon area `< 4.0 m²` or normalized image area `< 0.01`, or if any `K - 1` points are collinear.
  - Reject homographies with extreme condition number (`cond(H) > 1e6`) or inverted ground orientation.

### 3.2 Solving Homography `H`
- For `K = 4`: Solve exact Direct Linear Transform (DLT) via `cv2.getPerspectiveTransform` / `cv2.findHomography(..., method=0)`.
- For `K >= 5`: Solve via `cv2.findHomography(..., method=cv2.RANSAC, ransacReprojThreshold=0.5)` followed by non-linear Levenberg-Marquardt refinement over inliers.
- Forward projection from image pixel `(u, v)` to ground `(x, z)`:
  $$\begin{bmatrix} x' \\ z' \\ w' \end{bmatrix} = \mathbf{H} \begin{bmatrix} u \\ v \\ 1 \end{bmatrix}, \qquad x = \frac{x'}{w'}, \quad z = \frac{z'}{w'}$$

### 3.3 Quality Metrics & Visual Verification
- Compute per-point world residual `e_world_i = ||proj_H(u_i, v_i) - (x_i, z_i)||_2` (meters) and image residual `e_px_i = ||proj_H^-1(x_i, z_i) - (u_i, v_i)||_2` (pixels).
- Report aggregate `reprojection_rmse_m` and `reprojection_rmse_px` (`estimated`).
- Grade calibration honesty:
  - `good`: `RMSE <= 0.50 m`
  - `fair`: `0.50 m < RMSE <= 1.50 m`
  - `poor`: `RMSE > 1.50 m` (warn user loudly; still allow override if coarse sketch desired).
- Project the metric world grid (`2 m` spacing + intersection outline) back onto the reference image via `H^-1` so the user visually verifies road alignment before running reconstruction.

### 3.4 Approximate Camera Pose for 3D Frustum Visualization
- To display a realistic camera gizmo and approximate Camera-POV preset in 3D, estimate extrinsic pose `(R, t)` via `cv2.solvePnP` (EPnP / IPPE) using the 2D-to-3D correspondences `(u_i, v_i) ↔ (x_i, 0, z_i)` and a nominal uncalibrated pinhole intrinsic matrix (`f = 0.9 * max(W, H)`, principal point `(W/2, H/2)`, zero distortion).
- Tag this pose strictly `estimated` with `intrinsics_calibrated = false`. If `solvePnP` places the camera below ground (`camera_y <= 0.5 m`), mark pose `unavailable` rather than fabricating a bad frustum.

---

## 4. Object Detection & Multi-Object Tracking

### 4.1 Pluggable Detector Adapter (`DetectorBackend`)
- Runs per sampled frame on CPU via ONNX Runtime (`onnxruntime`, MIT) with an Apache-2.0 detector (recommended default: **YOLOX-s ONNX** or **RT-DETRv2 ONNX**; Ultralytics YOLO11n/v8n supported as optional adapter if AGPL-3.0 is approved—see [DECISIONS.md](DECISIONS.md)).
- Input resized to `640×640` letterboxed; output bounding boxes un-letterboxed back to exact source pixel coordinates (`measured`).
- COCO classes mapped to Replay4D canonical taxonomy:
  - Dynamic tracked classes: `car`, `truck`, `bus`, `motorcycle`, `bicycle`, `person`.
  - Static semantic cue classes (sent to scene builder / Gemini context): `traffic_light`, `stop_sign`.
- Filter detections below `min_conf_low = 0.15` or degenerate box area (`< 12×12 px` at 1080p).

### 4.2 Multi-Object Tracking (MIT ByteTrack)
- Uses MIT-licensed ByteTrack (`supervision.ByteTrack` or clean internal NumPy/SciPy implementation—avoiding legacy Cython/`lap` build issues on Windows/Python 3.12+).
- **Two-stage association:**
  1. Stage 1: Match active Kalman-predicted tracks to high-confidence detections (`score >= 0.45`) by IoU cost via Hungarian algorithm (`scipy.optimize.linear_sum_assignment`, `iou_threshold = 0.25`).
  2. Stage 2: Match remaining unmatched active tracks to low-confidence detections (`0.15 <= score < 0.45`, `iou_threshold = 0.40`) to maintain track continuity during partial occlusion or motion blur.
- **Track lifecycle:**
  - Confirmation (`min_hits = 2` frames) prevents single-frame false positives from entering 3D world space.
  - Lost-track buffer (`track_buffer_s = 1.2 s`, scaled by `sample_fps`) bridges brief occlusions inside the 2D tracker before terminating the track.
- **Class stabilization:** Assign track class by confidence-weighted majority vote across the track's lifetime (`inferred`) while preserving per-frame raw detector labels (`measured`).

---

## 5. Ground-Plane Projection, Uncertainty & Smoothing

### 5.1 Ground Contact Point Projection
- For each tracked 2D bounding box `[x1, y1, x2, y2]`, select the **bottom-center** point:
  $$u_c = \frac{x_1 + x_2}{2}, \qquad v_c = y_2$$
- Map `(u_c, v_c)` via `H` to `(x_raw, z_raw)`.
- **Singularity & Bounds Rejection:**
  - Reject if homogeneous divisor `w' <= 1e-4` (above or near camera horizon).
  - Reject if `(x_raw, z_raw)` falls outside `scene_bounds_m` + `15 m` margin.

### 5.2 Honest Spatial Uncertainty Propagation (`position_uncertainty_m`)
Perspective foreshortening magnifies pixel noise dramatically near the horizon. Rather than assigning uniform fake precision, propagate pixel error through the local Jacobian `J_H(u_c, v_c)` of the homography:
- Estimate pixel contact uncertainty `σ_u = max(3.0, 0.04 * bbox_width)`, `σ_v = max(3.0, 0.04 * bbox_height)`.
- Compute ground covariance via first-order Jacobian:
  $$\Sigma_{\text{proj}} = \mathbf{J}_H(u_c, v_c) \begin{bmatrix} \sigma_u^2 & 0 \\ 0 & \sigma_v^2 \end{bmatrix} \mathbf{J}_H(u_c, v_c)^T + \text{RMSE}_{\text{calib}}^2 \mathbf{I}_2$$
- Scalar uncertainty radius reported per sample: `position_uncertainty_m = sqrt(max_eigenvalue(Σ_proj))`, clamped to a floor of `0.15 m` (never claims sub-15 cm precision from monocular homography).
- Objects far from the camera automatically show larger uncertainty rings in the 3D inspector and receive lower weight during dual-camera fusion.

### 5.3 Outlier Rejection & Kalman/RTS Smoothing
- **Physical speed gate:** Compute step velocity between consecutive raw projected points. Discard single-frame spikes exceeding physical bounds (`40 m/s` vehicles, `8 m/s` pedestrians) as `outlier_rejected`.
- **Constant-Velocity Kalman Filter + RTS Backward Smoother:**
  - State vector $\mathbf{s}_k = [x_k,\; z_k,\; v_{x,k},\; v_{z,k}]^T$.
  - Measurement noise $\mathbf{R}_k = \Sigma_{\text{proj}, k}$ (adaptive per frame!).
  - Process noise scaled by class acceleration envelope (higher agility for pedestrians/motorcycles, smoother inertia for cars/buses).
  - RTS backward pass eliminates causal lag so 3D vehicles stay visually locked to source video frames without trailing behind.
  - Store smoothed `(x, z, vx, vz)` tagged `estimated` alongside raw projected `(x_raw, z_raw)` for full auditability.

### 5.4 Heading Estimation & Anti-Jitter Rule
- Compute instantaneous heading `yaw_rad = atan2(vx, vz)` whenever smoothed speed `v = sqrt(vx^2 + vz^2) >= v_min_heading` (`0.45 m/s` vehicles, `0.25 m/s` pedestrians).
- When `v < v_min_heading` (e.g., stopped at a red light):
  - Hold the last reliable moving heading (`estimated`).
  - If the object remains stationary for its entire track, align heading with the nearest intersection lane vector (tagged `inferred`) and mark `heading_provenance = "inferred"`.

---

## 6. Temporal Interpolation & Occlusion Rules

Evaluated identically in TypeScript (frontend 60 FPS playback) and Python (backend metrics/queries):

1. **Before `first_seen_s` or after `last_seen_s`:** Object is **not rendered** (`visible = false`, state `unavailable`). Replay4D never invents trajectories before entry or after exit.
2. **Between consecutive observed samples `(t_0, t_1)` with `Δt = t_1 - t_0`:**
   - **Normal interval (`Δt <= 2.5 / sample_fps`):** Cubic Hermite interpolation using `(p_0, v_0)` and `(p_1, v_1)` for smooth motion without overshoot; heading uses shortest-angle circular linear interpolation (`slerp_angle`); sample status `estimated`.
   - **Short occlusion bridge (`2.5 / sample_fps < Δt <= max_interpolation_gap_s`, where `max_interpolation_gap_s = 0.75 s` vehicles / `0.60 s` pedestrians):** Piecewise linear interpolation between `p_0` and `p_1`, explicitly marked `interpolation_mode = "bridged_occlusion"` (rendered with translucent opacity & dashed timeline span).
   - **Long occlusion gap (`Δt > max_interpolation_gap_s`):** Do **not** bridge across unobserved time. Mark interval `unavailable` (`visible = false`) until the object reappears.

---

## 7. Multi-Camera Synchronization & Fusion (`N >= 2`)

### 7.1 Time Synchronization
Every camera maps its local stream time to unified scene time:
$$t_{\text{scene}} = t_{\text{camera}} + \Delta t_{\text{sync}}$$
Camera A is the default master (`Δt_sync = 0.0`). Supported synchronization methods (ordered by MVP reliability):
1. `manual_event_alignment` *(MVP primary, tagged `measured` for user anchor / `estimated` for sub-frame residual)*: User scrubs Camera A and Camera B to the same observable event (e.g., vehicle front wheels touching stop bar, signal phase switch) and clicks **Align clocks**, setting `Δt_sync = t_A - t_B`.
2. `metadata_creation_time` *(optional fallback, tagged `estimated`)*: Computed from `ffprobe` creation timestamps when both files carry valid wall-clock metadata; editable by user.
3. `trajectory_cross_correlation` *(Phase 3 assist, tagged `estimated`)*: Grid-search lag `Δt ∈ [-5 s, +5 s]` minimizing spatial distance between high-speed trajectories across cameras; surfaced as a suggested offset for user confirmation rather than silently overwritten.

### 7.2 Cross-Camera Object Association
Given smoothed per-camera tracks `T_A` (Camera A) and `T_B` (Camera B) projected into the shared metric world coordinate system:

1. **Candidate Filtering:** Pair `(i ∈ T_A, j ∈ T_B)` is eligible if:
   - Class families match (`light_vehicle` = car/SUV, `heavy_vehicle` = truck/bus, `two_wheeler` = motorcycle/bicycle, `pedestrian` = person).
   - Overlapping scene-time span `>= 0.5 s` (or temporal handoff gap `<= 2.0 s` if FOVs barely overlap).
2. **Geometric Affinity Cost:** Over overlapping timestamps `{t_m}`:
   - Compute median ground distance `d_med = median(||p_A(t_m) - p_B(t_m)||_2)` and mean normalized velocity agreement `cos_v`.
   - Compute Mahalanobis-normalized distance using combined uncertainty `σ_AB = sqrt(σ_A^2 + σ_B^2)`.
   - Gate out impossible pairs (`d_med > 4.5 m` or opposite heading `cos_v < 0.0` while moving).
3. **Bipartite Assignment:** Run Hungarian assignment (`linear_sum_assignment`) on valid geometric costs:
   - **Auto-confident match (`d_med <= 1.5 m` and `cos_v >= 0.7`):** Accepted as `estimated` association (user can still inspect/override).
   - **Ambiguous band (`1.5 m < d_med <= 4.5 m` or competing candidates within `1.0 m`):** Pass cropped synchronized keyframes of both tracks to **Gemini visual association assistant** (see [GEMINI_INTEGRATION.md](GEMINI_INTEGRATION.md)). Gemini returns visual match probability, shared visual attributes, and uncertainty (`inferred`); surfaced for review or auto-linked only if both geometry and visual score pass threshold.
4. **Inverse-Variance Spatial Fusion:**
   For confirmed matched tracks at any overlapping timestamp `t`:
   $$w_c(t) = \frac{1}{\sigma_c(t)^2}, \qquad \mathbf{p}_{\text{fused}}(t) = \frac{\sum_c w_c(t)\, \mathbf{p}_c(t)}{\sum_c w_c(t)}, \qquad \sigma_{\text{fused}}(t) = \left(\sum_c w_c(t)\right)^{-1/2}$$
   When an object is visible in only one camera at timestamp `t`, the fused trajectory seamlessly uses that single camera's observation while recording `active_camera_ids = [cam_id]` per sample!

---

## 8. Known Limitations & Honest Failure Modes

| Failure Mode | Physical Cause | Replay4D Mitigation |
| :--- | :--- | :--- |
| **Tall-vehicle ground offset** | 2D bbox bottom-center on tall trucks/buses viewed obliquely shifts slightly behind true wheel-ground contact. | Documented in uncertainty report; Jacobian `σ_v` scales with bbox height; dual cameras from orthogonal angles cancel bias via fusion. |
| **Far-field grazing error** | Small pixel error near horizon projects to large ground-plane jump. | Jacobian uncertainty inflation + horizon divisor gate + scene-bounds clamp. |
| **Heavy occlusion / crowding** | Pedestrians or vehicles fully hidden behind large trucks break ByteTrack IDs. | ByteTrack low-conf stage + `1.2 s` buffer; beyond `max_interpolation_gap_s`, stop rendering (`unavailable`) instead of hallucinating motion. |
| **Non-planar road slope** | Steep hills violate planar `Y = 0` homography assumption. | Calibration RMSE flags high residuals; UI explicitly notes planar-ground assumption. |
| **Moving / PTZ camera** | Fixed homography invalid if camera pans/tilts/shakes. | MVP explicitly targets fixed cameras; future phase can add keyframe homography stabilization via static feature matching. |
