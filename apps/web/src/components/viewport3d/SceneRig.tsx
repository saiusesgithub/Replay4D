"use client";

import { ContactShadows, OrbitControls } from "@react-three/drei";
import { useFrame, useThree } from "@react-three/fiber";
import { useEffect, useRef } from "react";
import type { ComponentRef } from "react";
import { Vector3 } from "three";
import type { StaticSceneGeometry } from "@replay4d/contracts";
import { evaluateWorldObjectAtTime } from "@/lib/interpolation";
import type { SceneRenderPlan } from "@/lib/sceneLayout";
import { playbackClock, useWorkstationStore } from "@/store/workstationStore";

export function PlaybackTicker() {
  const isPlaying = useWorkstationStore((s) => s.isPlaying);
  const playbackRate = useWorkstationStore((s) => s.playbackRate);
  const loop = useWorkstationStore((s) => s.loop);
  const durationS = useWorkstationStore((s) => s.bundle.timeline.duration_s);
  const syncTimeFromClock = useWorkstationStore((s) => s.syncTimeFromClock);
  const setPlaying = useWorkstationStore((s) => s.setPlaying);

  useFrame((_, rawDelta) => {
    if (!isPlaying) return;
    const delta = Math.min(rawDelta, 0.1);
    let next = playbackClock.currentTimeS + delta * playbackRate;
    if (next >= durationS) {
      if (loop) {
        next = next % durationS;
      } else {
        next = durationS;
        playbackClock.currentTimeS = next;
        syncTimeFromClock(next);
        setPlaying(false);
        return;
      }
    }
    playbackClock.currentTimeS = next;

    // Throttle React HUD sync to ~20 Hz while 3D animates at full 60 FPS
    const now = performance.now();
    if (now - playbackClock.lastUiSyncMs >= 50) {
      playbackClock.lastUiSyncMs = now;
      syncTimeFromClock(next);
    }
  });

  return null;
}

const LIGHTING_PRESETS: Record<
  StaticSceneGeometry["lighting_preset"],
  { bg: string; hemiSky: string; hemiGround: string; hemiInt: number; keyColor: string; keyInt: number; fillColor: string; fillInt: number }
> = {
  daylight: {
    bg: "#14171D",
    hemiSky: "#CAD8EB",
    hemiGround: "#323842",
    hemiInt: 1.15,
    keyColor: "#FFF4E4",
    keyInt: 1.9,
    fillColor: "#8CB4E6",
    fillInt: 0.85,
  },
  overcast: {
    bg: "#15181E",
    hemiSky: "#B8C4D4",
    hemiGround: "#353B45",
    hemiInt: 1.35,
    keyColor: "#E4EAF2",
    keyInt: 1.2,
    fillColor: "#9AB0CC",
    fillInt: 0.95,
  },
  dusk: {
    bg: "#15141B",
    hemiSky: "#948FB8",
    hemiGround: "#2C2933",
    hemiInt: 0.85,
    keyColor: "#F5B882",
    keyInt: 1.35,
    fillColor: "#6B8BB8",
    fillInt: 0.75,
  },
  night: {
    bg: "#0D1016",
    hemiSky: "#4B5D7A",
    hemiGround: "#1B1E24",
    hemiInt: 0.6,
    keyColor: "#A9C1E0",
    keyInt: 0.9,
    fillColor: "#4F6B94",
    fillInt: 0.55,
  },
};

export function SceneLighting({
  isWideCorridor = false,
  lightingPreset = "daylight",
}: {
  isWideCorridor?: boolean;
  lightingPreset?: StaticSceneGeometry["lighting_preset"];
}) {
  const shadowSpan = isWideCorridor ? 75 : 36;
  const fogNear = isWideCorridor ? 110 : 56;
  const fogFar = isWideCorridor ? 260 : 130;
  const lp = LIGHTING_PRESETS[lightingPreset] ?? LIGHTING_PRESETS.daylight;

  return (
    <>
      <color attach="background" args={[lp.bg]} />
      <fog attach="fog" args={[lp.bg, fogNear, fogFar]} />

      <hemisphereLight args={[lp.hemiSky, lp.hemiGround, lp.hemiInt]} />

      <directionalLight
        position={[24, 38, 22]}
        intensity={lp.keyInt}
        color={lp.keyColor}
        castShadow
        shadow-mapSize-width={1024}
        shadow-mapSize-height={1024}
        shadow-camera-left={-shadowSpan}
        shadow-camera-right={shadowSpan}
        shadow-camera-top={shadowSpan}
        shadow-camera-bottom={-shadowSpan}
        shadow-camera-near={4}
        shadow-camera-far={isWideCorridor ? 160 : 110}
        shadow-bias={-0.0004}
        shadow-normalBias={0.03}
      />

      {/* Cool fill light to separate dark vehicle silhouettes */}
      <directionalLight position={[-28, 20, -24]} intensity={lp.fillInt} color={lp.fillColor} />

      <ContactShadows
        position={[0, 0.012, 0]}
        opacity={0.28}
        scale={isWideCorridor ? 130 : 68}
        blur={2.2}
        far={18}
        resolution={512}
        frames={1}
        color="#050608"
      />
    </>
  );
}

export function CameraRigController({ renderPlan }: { renderPlan: SceneRenderPlan }) {
  const { camera } = useThree();
  const controlsRef = useRef<ComponentRef<typeof OrbitControls> | null>(null);
  const targetPos = useRef(new Vector3(-11, 21, 27));
  const targetLook = useRef(new Vector3(0, 0, 0));
  const isTransitioning = useRef(false);

  const cameraPreset = useWorkstationStore((s) => s.cameraPreset);
  const cameraResetNonce = useWorkstationStore((s) => s.cameraResetNonce);
  const activePovCameraId = useWorkstationStore((s) => s.activePovCameraId);
  const projectId = useWorkstationStore((s) => s.bundle.project.project_id);

  useEffect(() => {
    const state = useWorkstationStore.getState();
    const bounds = state.bundle.project.scene_bounds;
    const cx = renderPlan.kind === "calibrated_highway" ? renderPlan.center.x : 0;
    const cz = renderPlan.kind === "calibrated_highway" ? renderPlan.center.z : 0;
    const maxSpan = Math.max(
      bounds.max_x_m - bounds.min_x_m,
      renderPlan.kind === "calibrated_highway" ? renderPlan.lengthM : bounds.max_z_m - bounds.min_z_m
    );

    if (cameraPreset === "top") {
      targetPos.current.set(cx, Math.max(52, maxSpan * 0.92), cz + 0.01);
      targetLook.current.set(cx, 0, cz);
      isTransitioning.current = true;
    } else if (cameraPreset === "perspective") {
      if (renderPlan.kind === "calibrated_highway") {
        // Elevated overpass-aligned framing matching real highway sightline
        targetPos.current.set(cx - 10, 18, renderPlan.maxZ + 2);
        targetLook.current.set(cx, 0, cz - 4);
      } else {
        targetPos.current.set(-11, 21, 27);
        targetLook.current.set(0, 0, 0);
      }
      isTransitioning.current = true;
    } else if (cameraPreset === "camera_pov") {
      const cam =
        state.bundle.cameras.find((c) => c.camera_id === activePovCameraId) ??
        state.bundle.cameras[0];
      const pose = cam?.calibration.estimated_pose;
      if (pose && pose.provenance !== "unavailable") {
        targetPos.current.set(pose.position_m.x, pose.position_m.y, pose.position_m.z);
        targetLook.current.set(cx, 0.5, cz - (renderPlan.kind === "calibrated_highway" ? 8 : 0));
        isTransitioning.current = true;
      }
    } else if (cameraPreset === "orbit") {
      isTransitioning.current = false;
    }
  }, [cameraPreset, cameraResetNonce, activePovCameraId, projectId, renderPlan]);

  useFrame((_, rawDelta) => {
    const controls = controlsRef.current;
    if (!controls) return;
    const dt = Math.min(rawDelta, 0.1);
    const alpha = 1 - Math.exp(-6 * dt);

    const state = useWorkstationStore.getState();
    if (state.cameraPreset === "follow") {
      const targetObj =
        state.bundle.world_objects.find((o) => o.object_id === state.selectedObjectId) ??
        state.bundle.world_objects[0];
      if (targetObj) {
        const evalState = evaluateWorldObjectAtTime(
          targetObj,
          playbackClock.currentTimeS,
          state.bundle.timeline.interpolation_policy
        );
        if (evalState.visible) {
          const backX = -Math.sin(evalState.yaw_rad) * 9.5;
          const backZ = -Math.cos(evalState.yaw_rad) * 9.5;
          const desiredCam = new Vector3(
            evalState.position.x + backX,
            7.5,
            evalState.position.z + backZ
          );
          const desiredLook = new Vector3(evalState.position.x, 1.0, evalState.position.z);
          camera.position.lerp(desiredCam, alpha);
          controls.target.lerp(desiredLook, alpha);
          controls.update();
          return;
        }
      }
    }

    if (isTransitioning.current) {
      camera.position.lerp(targetPos.current, alpha);
      controls.target.lerp(targetLook.current, alpha);
      controls.update();
      if (
        camera.position.distanceTo(targetPos.current) < 0.08 &&
        controls.target.distanceTo(targetLook.current) < 0.08
      ) {
        isTransitioning.current = false;
      }
    }
  });

  return (
    <OrbitControls
      ref={controlsRef}
      makeDefault
      enableDamping
      dampingFactor={0.08}
      maxPolarAngle={Math.PI / 2 - 0.04}
      minDistance={5}
      maxDistance={190}
      onStart={() => {
        isTransitioning.current = false;
      }}
    />
  );
}
