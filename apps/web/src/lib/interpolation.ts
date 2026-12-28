import type {
  InterpolationPolicy,
  ProvenanceStatus,
  TrajectorySample,
  Vec3,
  WorldObject,
} from "@replay4d/contracts";

export type EvaluatedInterpolationMode =
  | "observed"
  | "smoothed"
  | "bridged_occlusion"
  | "unavailable";

export interface EvaluatedObjectState {
  visible: boolean;
  position: Vec3;
  velocity_mps: Vec3;
  speed_mps: number;
  yaw_rad: number;
  position_uncertainty_m: number | null;
  active_camera_ids: string[];
  interpolation_mode: EvaluatedInterpolationMode;
  yaw_provenance: "estimated" | "inferred" | "unavailable";
  provenance: ProvenanceStatus;
}

const TWO_PI = Math.PI * 2;

export function normalizeAngle(angleRad: number): number {
  let a = (angleRad + Math.PI) % TWO_PI;
  if (a < 0) a += TWO_PI;
  return a - Math.PI;
}

export function slerpAngle(a0: number, a1: number, u: number): number {
  const delta = normalizeAngle(a1 - a0);
  return normalizeAngle(a0 + delta * u);
}

export function formatTimecode(seconds: number): string {
  const clamped = Math.max(0, Number.isFinite(seconds) ? seconds : 0);
  const mins = Math.floor(clamped / 60);
  const secs = Math.floor(clamped % 60);
  const centis = Math.floor((clamped - Math.floor(clamped)) * 100 + 1e-6);
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}.${String(
    centis % 100
  ).padStart(2, "0")}`;
}

function getMaxGapForObject(obj: WorldObject, policy: InterpolationPolicy): number {
  return obj.class_name === "person"
    ? policy.max_interpolation_gap_s.pedestrian
    : policy.max_interpolation_gap_s.vehicle;
}

function makeUnavailableState(): EvaluatedObjectState {
  return {
    visible: false,
    position: { x: 0, y: 0, z: 0 },
    velocity_mps: { x: 0, y: 0, z: 0 },
    speed_mps: 0,
    yaw_rad: 0,
    position_uncertainty_m: null,
    active_camera_ids: [],
    interpolation_mode: "unavailable",
    yaw_provenance: "unavailable",
    provenance: "unavailable",
  };
}

function fromExactSample(sample: TrajectorySample): EvaluatedObjectState {
  return {
    visible: true,
    position: { ...sample.position },
    velocity_mps: { ...sample.velocity_mps },
    speed_mps: sample.speed_mps,
    yaw_rad: sample.yaw_rad,
    position_uncertainty_m: sample.position_uncertainty_m,
    active_camera_ids: [...sample.active_camera_ids],
    interpolation_mode: sample.interpolation_mode,
    yaw_provenance: sample.yaw_provenance,
    provenance: sample.provenance,
  };
}

function cubicHermite(p0: number, m0: number, p1: number, m1: number, u: number): number {
  const u2 = u * u;
  const u3 = u2 * u;
  const h00 = 2 * u3 - 3 * u2 + 1;
  const h10 = u3 - 2 * u2 + u;
  const h01 = -2 * u3 + 3 * u2;
  const h11 = u3 - u2;
  return h00 * p0 + h10 * m0 + h01 * p1 + h11 * m1;
}

function cubicHermiteDeriv(p0: number, m0: number, p1: number, m1: number, u: number): number {
  const u2 = u * u;
  const dh00 = 6 * u2 - 6 * u;
  const dh10 = 3 * u2 - 4 * u + 1;
  const dh01 = -6 * u2 + 6 * u;
  const dh11 = 3 * u2 - 2 * u;
  return dh00 * p0 + dh10 * m0 + dh01 * p1 + dh11 * m1;
}

function findBracketingIndex(samples: TrajectorySample[], t: number): number {
  let lo = 0;
  let hi = samples.length - 1;
  while (lo + 1 < hi) {
    const mid = (lo + hi) >> 1;
    if (samples[mid].scene_time_s <= t) {
      lo = mid;
    } else {
      hi = mid;
    }
  }
  return lo;
}

export function evaluateWorldObjectAtTime(
  obj: WorldObject,
  t: number,
  policy: InterpolationPolicy
): EvaluatedObjectState {
  const samples = obj.samples;
  if (samples.length === 0 || !Number.isFinite(t)) {
    return makeUnavailableState();
  }

  // Strictly forbid extrapolation beyond observed bounds
  if (t < obj.first_seen_s - 1e-6 || t > obj.last_seen_s + 1e-6) {
    return makeUnavailableState();
  }
  if (t < samples[0].scene_time_s - 1e-6 || t > samples[samples.length - 1].scene_time_s + 1e-6) {
    return makeUnavailableState();
  }

  if (samples.length === 1 || Math.abs(t - samples[0].scene_time_s) <= 1e-6) {
    return fromExactSample(samples[0]);
  }
  const last = samples[samples.length - 1];
  if (Math.abs(t - last.scene_time_s) <= 1e-6) {
    return fromExactSample(last);
  }

  const idx = findBracketingIndex(samples, t);
  const s0 = samples[idx];
  const s1 = samples[idx + 1];
  if (!s1) {
    return fromExactSample(s0);
  }

  if (Math.abs(t - s0.scene_time_s) <= 1e-6) {
    return fromExactSample(s0);
  }
  if (Math.abs(t - s1.scene_time_s) <= 1e-6) {
    return fromExactSample(s1);
  }

  const dt = s1.scene_time_s - s0.scene_time_s;
  const maxGap = getMaxGapForObject(obj, policy);
  if (dt <= 0 || dt > maxGap + 1e-6) {
    return makeUnavailableState();
  }

  const u = (t - s0.scene_time_s) / dt;
  const isBridged =
    s0.interpolation_mode === "bridged_occlusion" ||
    s1.interpolation_mode === "bridged_occlusion";

  let x: number;
  let z: number;
  let vx: number;
  let vz: number;

  if (isBridged) {
    x = s0.position.x + (s1.position.x - s0.position.x) * u;
    z = s0.position.z + (s1.position.z - s0.position.z) * u;
    vx = (s1.position.x - s0.position.x) / dt;
    vz = (s1.position.z - s0.position.z) / dt;
  } else {
    const m0x = s0.velocity_mps.x * dt;
    const m1x = s1.velocity_mps.x * dt;
    const m0z = s0.velocity_mps.z * dt;
    const m1z = s1.velocity_mps.z * dt;
    x = cubicHermite(s0.position.x, m0x, s1.position.x, m1x, u);
    z = cubicHermite(s0.position.z, m0z, s1.position.z, m1z, u);
    vx = cubicHermiteDeriv(s0.position.x, m0x, s1.position.x, m1x, u) / dt;
    vz = cubicHermiteDeriv(s0.position.z, m0z, s1.position.z, m1z, u) / dt;
  }

  const speed = s0.speed_mps + (s1.speed_mps - s0.speed_mps) * u;
  const uncertainty =
    s0.position_uncertainty_m + (s1.position_uncertainty_m - s0.position_uncertainty_m) * u;

  const activeCams = Array.from(new Set([...s0.active_camera_ids, ...s1.active_camera_ids]));

  return {
    visible: true,
    position: { x, y: 0, z },
    velocity_mps: { x: vx, y: 0, z: vz },
    speed_mps: Math.max(0, speed),
    yaw_rad: slerpAngle(s0.yaw_rad, s1.yaw_rad, u),
    position_uncertainty_m: uncertainty,
    active_camera_ids: isBridged ? [] : activeCams,
    interpolation_mode: isBridged ? "bridged_occlusion" : "smoothed",
    yaw_provenance:
      s0.yaw_provenance === "inferred" || s1.yaw_provenance === "inferred"
        ? "inferred"
        : "estimated",
    provenance: "estimated",
  };
}
