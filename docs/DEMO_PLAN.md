# Hackathon Demo Plan — Replay4D

- **Event:** Google Gemini 4 Sprint Hyderabad
- **Target Duration:** 4 minutes live walkthrough + 2 minutes Q&A
- **Core Thesis:** Turn ordinary fixed-camera video into an inspectable, time-aware, Gemini-understood 3D spatial reconstruction—running locally on CPU with radical honesty about uncertainty.

---

## 1. Real Footage Preparation (Pre-Demo Requirement)

- **Never pass synthetic fixtures off as real camera footage.** Synthetic fixtures are strictly for automated tests and developer verification.
- **Primary Clip (Single-Camera Baseline, Mandatory):** One clean, fixed-camera 1080p urban traffic intersection clip (`15–25 seconds`, daytime, clear sightlines to crosswalks/lane markings, mix of cars + at least 1–2 pedestrians or turning maneuvers) sourced from an open/permissive traffic dataset or locally recorded fixed tripod clip with zero privacy issues.
- **Secondary Clip (Multi-Camera Showcase, Phase 3+):** A synchronized or manually alignable second fixed angle observing the same intersection (or two overlapping views from a public multi-camera urban intersection dataset such as CityFlow/AI City Challenge sample subsets if license permits—flagged in [DECISIONS.md](DECISIONS.md) for human approval).
- **Pre-Stage Two Real Projects on Local Disk:**
  1. `Demo 1 — Pre-reconstructed Intersection`: Full processed real footage with cached Gemini analysis ready for instant zero-wait exploration if venue Wi-Fi or time is tight.
  2. `Demo 2 — Live Calibrate & Run`: Short 10–12 s clip pre-uploaded so judges can watch live 4-point calibration, RMSE feedback, live CPU reconstruction, and a live Gemini question on stage.

---

## 2. Beat-by-Beat Demo Script (4 Minutes)

### Beat 1 — The Problem & Positioning (`0:00 – 0:30`)
- Play 5 seconds of raw urban intersection video.
- State clearly: *"Ordinary surveillance and traffic cameras trap spatial events inside flat 2D pixels. Photorealistic NeRFs and Gaussian splats need heavy GPUs and still don't understand what happened. Replay4D builds a lightweight, semantic, time-aware 3D reconstruction from ordinary video—on a standard laptop CPU."*

### Beat 2 — Honest Calibration, Not Magic (`0:30 – 1:15`)
- Open **Setup & Calibrate** mode on the live clip.
- Click 4–6 landmark correspondences (crosswalk corners, stop bar edges) between the video frame and the metric ground grid.
- Point out the **instant projected ground wireframe overlay** snapping cleanly onto the road and the **Reprojection RMSE readout (`e.g., 0.38 m`)**.
- Explain: *"Deterministic projective geometry owns all coordinates—we never ask an LLM to hallucinate meters."*

### Beat 3 — Synchronized 3D Workstation Exploration (`1:15 – 2:30`)
- Switch to **3D Viewport** mode on the reconstructed real intersection.
- Hit `Space` to play the synchronized source video monitor beside the stylized low-poly 3D intersection:
  - Orbit smoothly around the intersection, switch to **Top-Down** tactical view, then **Follow Selected** on a turning vehicle.
  - Scrub the DaVinci-style bottom NLE timeline forward and backward, stepping frame-by-frame to show tight video-to-3D lock.
  - Click a vehicle in the 2D video monitor → show instant highlight in 3D, Outliner, and Inspector.
  - Toggle **Uncertainty Rings** (`U`) to show far-field objects displaying wider uncertainty ellipses than near-field objects, and point out explicit `Measured` / `Estimated` / `Inferred` provenance labels.
  - *(If dual-camera clip loaded)* Switch to **Dual Monitor** view, show both camera frustums in 3D, and highlight a fused vehicle seamlessly observed across Camera A and Camera B.

### Beat 4 — Gemini Runtime Scene Intelligence (`2:30 – 3:35`)
- Open the **Gemini Analyst** tab (point out the dynamically discovered runtime model ID).
- Highlight how Gemini analyzed keyframes + deterministic trajectory summaries to:
  1. Refine the static environmental scene layout (road arms, traffic signals, crosswalks — tagged `Inferred`).
  2. Emit structured **timeline event markers** (e.g., left turn, vehicle stop, pedestrian crossing, close-proximity pass).
- Click a timeline event marker → watch the playhead, video monitor, and 3D camera snap directly to that moment.
- Ask a live natural-language question: *"Which vehicle came closest to a pedestrian, when did it happen, and how certain is that estimate?"*
- Show the structured answer with explicit uncertainty bounds and clickable evidence citation jumping right to the exact timestamp and object.

### Beat 5 — Honesty, Extensibility & Closing (`3:35 – 4:00`)
- Briefly display the **Reconstruction Confidence Report** (non-forensic disclaimer, RMSE, coverage).
- Note how the exact same core engine + `EnvironmentProfile` architecture extends cleanly beyond urban intersections to warehouses, parking facilities, and public plazas—running locally or containerized via Docker / Cloud Run.

---

## 3. Contingency & Risk Playbook

| Venue / Demo Risk | Preventive Mitigation |
| :--- | :--- |
| Venue Wi-Fi slow or Gemini API rate-limited | Pre-cached `GeminiSceneAnalysis` loads instantly from disk for Demo 1; deterministic CV + 3D workstation runs 100% locally offline. |
| Live CPU detection takes longer than stage slot | Pre-run Demo 1 on full 20–25 s clip; keep Demo 2 live clip to `8–10 s` at `6 FPS` (~15 s runtime on CPU). |
| Projector resolution tight (`1280×720` or `1366×768`) | Workstation panels are collapsible; test UI at `1280×720` during Phase 5 Playwright/DevTools pass so timeline & 3D viewport never clip. |
| Judge asks about accuracy limits or hallucinations | Point directly to the Uncertainty Ring toggle, Reprojection RMSE, and Provenance tags—turning honesty into a core differentiator. |
