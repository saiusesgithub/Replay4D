# UI & Workstation Specification — Replay4D

Replay4D is designed as a **precision 3D spatial reconstruction workstation** inspired by **Blender** (3D viewport, scene outliner, camera rigs, matte studio shading) and **DaVinci Resolve** (neutral dark-room color discipline, synced source monitor, multi-track NLE timeline)—explicitly avoiding generic AI SaaS dashboards or marketing hero pages.

---

## 1. Visual Direction & Design Tokens

### 1.1 Neutral Dark Graphite Studio Palette
Neutral, low-chroma dark surfaces ensure the 3D scene and source camera footage maintain true visual contrast without neon glare:

| Token | Hex | Role |
| :--- | :--- | :--- |
| `--bg-shell` | `#111214` | Root workstation canvas and split gutters |
| `--bg-panel` | `#181A1D` | Primary docked panels (Inspector, Outliner, Timeline body) |
| `--bg-elevated` | `#202327` | Active tracks, inputs, segmented control wells, hover states |
| `--border-hairline` | `#2D3138` | Crisp `1px` panel dividers and timeline grid lines |
| `--text-primary` | `#ECEEF2` | Primary UI labels, active controls, readouts (`> 13:1` contrast) |
| `--text-muted` | `#9AA2AE` | Secondary labels, axis captions, timestamps (`> 6.2:1` WCAG AA) |
| `--accent-amber` | `#E59B2C` | Single primary workstation accent: playhead, active selection ring, primary action, focused tab |
| `--status-measured` | `#3BB273` | Semantic provenance indicator: `measured` |
| `--status-estimated` | `#4C9AFF` | Semantic provenance indicator: `estimated` |
| `--status-inferred` | `#D9822B` | Semantic provenance indicator: `inferred` |
| `--status-unavailable` | `#E05252` | Semantic provenance indicator: `unavailable` / high RMSE / error |

### 1.2 Typography Discipline
- **2 font families maximum:**
  - `--font-ui`: `Inter` (or `IBM Plex Sans`), loaded via `next/font/google`, sentence case across all UI labels and headings (no tracked-out `ALL CAPS` micro-labels).
  - `--font-mono`: `JetBrains Mono` with `font-variant-numeric: tabular-nums`, reserved strictly for timecodes (`00:00:12.40`), metric coordinates (`X +14.2m  Z -3.8m`), speeds (`8.4 m/s`), and RMSE readouts (`0.34 m`).
- **Compact 4-step workstation scale:**
  - `16px / 600`: Brand wordmark (`Replay4D`) and active panel titles.
  - `13px / 500`: Top bar controls, tabs, buttons, inspector values (zero `< 13px` text in top-level navigation).
  - `13px / 400`: Prose summaries, Gemini answers, calibration instructions (`max-width: 65ch`).
  - `12px / 400–500`: Dense timeline ruler ticks, track labels, and secondary telemetry rows.

### 1.3 Anti-Clutter & Motion Rules
- **Immediate workstation entry:** Opening the app lands directly in the live workstation (or lightweight project selector drawer if no project exists)—zero marketing hero banner.
- **No decorative chrome:** No pre-heading eyebrows, no non-interactive pill/badge stacks, no nested card-in-card borders (group with `1px` hairlines and subtle tint shifts), no fake pulsing `"LIVE"` dots.
- **Selection controls over button walls:** Use connected segmented toggles for workspace modes (`Setup & Calibrate | 3D Viewport | Multi-Cam Sync`), camera presets (`Orbit | Top | Persp | Follow | Cam A | Cam B`), and overlay switches.
- **Calibrated transitions:** Explicit properties only (`transition: background-color 160ms cubic-bezier(0.22, 1, 0.36, 1), opacity 160ms ...`, never `transition: all`), honoring `@media (prefers-reduced-motion: reduce)`.

---

## 2. Workstation Layout Topology

```text
+---------------------------------------------------------------------------------------------------+
| [Replay4D]  [Project v]    [Setup & Calibrate | 3D Viewport | Sync]      [Status]  [Reconstruct]  |  44px
+--------------------------------------------------------+--------------------+---------------------+
|                                                        |                    | [Scene|Calib|Gemini]|
|   3D Viewport (Three.js / R3F)                         |  Source Monitor    |                     |
|   - Stylized low-poly intersection & animated assets   |  (Synced HTML5)    |  Docked Right       |
|   - Floating bottom-left camera segmented bar:         |  - Cam A / Cam B   |  Inspector Drawer   |
|     [Orbit | Top | Persp | Follow | Cam A | Cam B]     |    toggle or split |  (340px resizable)  |
|   - Top-right minimal overlay toggles:                 |  - 2D BBox & Track |  - Outliner /       |
|     [Trails] [Uncertainty] [Labels] [Frustums]         |    SVG overlay     |    Object Telemetry |
|                                                        |  - Click-to-select |  - Provenance tags  |
|                                                        |                    |  - Gemini Q&A +     |
|                                                        |                    |    Event Feed       |
+--------------------------------------------------------+--------------------+---------------------+
|  [|<] [|<<] [Play/Pause] [>>|]  00:00:12.40 / 00:00:24.00  [0.25x|0.5x|1x|2x] [Loop]  [Zoom -/+]  |
|  +---------------------------------------------------------------------------------------------+  |
|  | Ruler    00:00      00:05      00:10   ▼(Amber Playhead)  00:15      00:20      00:24       |  | 190px
|  | Events              ◆ Ped Crossing     ◆ Close Proximity                                    |  |
|  | Cam A    [==============================================================================]   |  |
|  | Cam B         [=========================================================================]   |  |
|  | obj_001  [===================----===============]  (dashed = bridged occlusion)             |  |
|  | obj_002            [=============================]                                          |  |
+---------------------------------------------------------------------------------------------------+
```

If `project.is_synthetic === true`, a crisp full-width `28px` amber notice bar sits directly under the top command bar reading: `Synthetic test fixture — generated deterministically for development and testing (not real camera footage).`

---

## 3. Core Workspace Modes & Views

### 3.1 Setup & Calibrate Mode
Replaces the central split with a focused two-pane calibration workbench:
- **Left Pane (Camera Reference Frame Canvas):** Zoomable/pannable camera reference image (`ref_frame.jpg`). Clicking places numbered correspondence markers (`P1, P2, ...`). Once `>= 4` points are placed and solved, overlays the **projected metric ground grid & road wireframe** (`H^-1`) directly onto the video frame so alignment accuracy is immediately inspectable.
- **Right Pane (Metric Top-Down Ground Grid):** Interactive `40 m × 40 m` (adjustable) top-down intersection schematic showing road arms, lane markings, crosswalks, and matching draggable ground points `(x, z)`.
- **Right Inspector (Calibration Telemetry):** Point table showing pixel `(u, v)`, world `(x, z)`, per-point residual (`m`), aggregate **Reprojection RMSE (`m`)**, grade (`good` / `fair` / `poor`), and `Run reconstruction` trigger.

### 3.2 Multi-Cam Sync Mode (Active when `cameras.length >= 2`)
- Side-by-side frame-accurate video monitors for Camera A (master) and Camera B (secondary) with independent micro-scrubbing (`-1f / +1f`, `-0.1s / +0.1s`) and a single **Align clocks at current frames** button computing `sync_offset_s = t_A - t_B`.
- Displays optional automated cross-correlation offset suggestion (`estimated`) without silently overwriting manual alignment.

### 3.3 3D Viewport Mode (Primary Exploration View)
- **Stylized Semi-Realistic Low-Poly Visual Craft:**
  - **Environment:** Soft studio sky/fog gradient (`#1B2028` horizon or clean overcast daylight preset selectable), hemisphere light + warm directional sun casting subtle soft shadows (`PCFSoftShadowMap`). Matte dark asphalt (`#2B2F36`) with crisp painted lane markings, stop bars, crosswalk stripes, raised concrete curbs/sidewalks, low-poly architectural perimeter buildings (muted architectural stone/concrete tones, never garish neon), street lamps, traffic light poles, and stylized low-poly trees.
  - **Tracked Dynamic Assets:** Distinct, immediately recognizable procedural low-poly Three.js geometries per semantic class (`car` sedan/SUV silhouettes with sloped windshields, headlights, wheels; `truck` cab + cargo box; `bus` elongated body + windows; `motorcycle` & `bicycle`; `person` articulated low-poly capsule/torso/legs with subtle stride phase scaled by speed). Color tinted subtly from `dominant_color_hex` (when inferred) or restrained neutral vehicle palette.
  - **Spatial Overlays:**
    - Smooth ground trajectory splines behind active objects (`Trails` toggle).
    - Translucent ground ring showing `position_uncertainty_m` around selected object (`Uncertainty` toggle), visually scaling with perspective distance!
    - Subtle floating callout tag (`Sedan #1 · 9.2 m/s`) on hover/selection (`Labels` toggle).
    - Semi-transparent camera frustum wireframes at `estimated_pose` (`Frustums` toggle).
    - **Bridged occlusion visual:** Objects during `bridged_occlusion` gaps render at `45%` translucent opacity with a dashed ground ring so estimated bridging is never confused with direct observation.
- **Camera Presets:**
  - `Orbit`: Smooth damped `OrbitControls` around intersection center (or focused object).
  - `Top`: Orthographic-feel high top-down tactical plan view.
  - `Persp`: Elevated 3/4 isometric-style architectural hero perspective.
  - `Follow`: Smoothly tracks the currently selected `WorldObject` with trailing offset.
  - `Cam A` / `Cam B`: Snaps near the camera's `estimated_pose` (disabled with tooltip if `estimated_pose` is `unavailable`).

### 3.4 Synchronized Source Video Monitor
- Displays the active camera's CFR proxy `<video>` synced to the master Zustand clock (`<= 80 ms` drift correction during playback, exact seek on pause/scrub).
- HTML5 `<canvas>` / SVG overlay draws active frame 2D bounding boxes, track IDs, and ground-contact dots (`(u_c, v_c)`) synchronized to the same `scene_time_s`.
- Clicking any 2D bounding box selects the corresponding `WorldObject` in the 3D viewport, Timeline, and Inspector.

### 3.5 Right Docked Drawer (3 Tabs)
1. **Scene & Inspector:**
   - Top section: Blender-style **Scene Outliner** tree (`Cameras`, `Vehicles`, `Pedestrians`, `Static Environment`) with visibility eye toggles and active-at-playhead indicators.
   - Bottom section: **Selected Object Telemetry** showing position `(x, z)`, speed (`m/s`), heading (`deg`), active source camera(s), uncertainty radius (`±m`), track span, and an explicit inline provenance indicator (`Measured` / `Estimated` / `Inferred` / `Unavailable`) next to each property group.
   - Summary link to **Reconstruction Confidence Report** (camera RMSEs, dual-cam coverage ratio, warnings, non-forensic disclaimer).
2. **Calibration & Fusion:**
   - Quick summary of active camera calibration RMSEs, sync offsets, and **Cross-Camera Match Review** list allowing users to `Confirm` or `Reject` ambiguous Gemini-assisted associations.
3. **Gemini Analyst:**
   - Displays discovered runtime `model_id` (or clean `Unavailable` status if unconfigured).
   - **Scene Summary & Environmental Observations** (concise prose, tagged `Inferred`).
   - **Timeline Event Feed:** Clickable structured event rows (`00:11.2 · Pedestrian crossing · Medium confidence`) with visible uncertainty notes and clickable evidence links that jump the playhead, select involved objects, and focus the 3D camera.
   - **Natural-Language Query Box:** Single clean prompt input + quick suggested prompts (e.g., *"Summarize the main interactions"*, *"Which vehicle moved fastest?"*, *"Highlight any close-proximity moments"*). Responses render inline with confidence level, uncertainty note, and clickable evidence citations.

---

## 4. Keyboard Shortcuts & Accessibility

| Shortcut | Action |
| :--- | :--- |
| `Space` | Play / Pause timeline |
| `,` / `.` | Step backward / forward one display frame |
| `Left` / `Right` | Scrub `-1.0 s` / `+1.0 s` |
| `1` / `2` / `3` / `4` | Switch camera preset (`Orbit` / `Top` / `Persp` / `Follow`) |
| `F` | Frame / focus camera on selected object |
| `T` / `U` | Toggle trajectory trails / uncertainty rings |
| `Esc` | Clear object selection |

All interactive controls support keyboard focus (`:focus-visible` `2px` amber ring), semantic ARIA roles/labels, and WCAG AA contrast.

---

## 5. Performance Architecture (`60 FPS` Target)

- `usePlaybackClockStore` holds mutable `currentTimeS`, `isPlaying`, `playbackRate`, and `durationS` read inside R3F `useFrame` via `store.getState()` (zero React re-renders per frame!).
- Playhead line in the bottom NLE timeline updates via direct `transform: translateX(...)` ref manipulation inside `requestAnimationFrame`.
- Low-poly road markings, crosswalk stripes, and static props use shared materials and geometries (`InstancedMesh` where repeated) to minimize draw calls.
