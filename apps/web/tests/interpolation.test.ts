import { describe, expect, it } from "vitest";
import { loadSyntheticIntersectionFixture } from "@replay4d/contracts/fixtures";
import type { WorldObject } from "@replay4d/contracts";
import {
  evaluateWorldObjectAtTime,
  formatTimecode,
  slerpAngle,
} from "@/lib/interpolation";

describe("trajectory interpolation, visibility, and provenance rules", () => {
  const fixture = loadSyntheticIntersectionFixture();
  const policy = fixture.timeline.interpolation_policy;

  it("wraps shortest-angle slerp cleanly across +PI / -PI", () => {
    const mid = slerpAngle(Math.PI - 0.1, -Math.PI + 0.1, 0.5);
    expect(Math.abs(Math.abs(mid) - Math.PI)).toBeLessThan(1e-5);
  });

  it("formats timecodes deterministically for tabular-nums display", () => {
    expect(formatTimecode(0)).toBe("00:00.00");
    expect(formatTimecode(4.25)).toBe("00:04.25");
    expect(formatTimecode(65.9)).toBe("01:05.90");
    expect(formatTimecode(-3)).toBe("00:00.00");
  });

  it("never extrapolates before first_seen_s or after last_seen_s", () => {
    const moto = fixture.world_objects.find((o) => o.object_id === "obj_veh_004")!;
    expect(moto.first_seen_s).toBe(0.5);
    expect(moto.last_seen_s).toBe(5.5);

    const before = evaluateWorldObjectAtTime(moto, 0.49, policy);
    expect(before.visible).toBe(false);
    expect(before.interpolation_mode).toBe("unavailable");
    expect(before.provenance).toBe("unavailable");

    const after = evaluateWorldObjectAtTime(moto, 5.51, policy);
    expect(after.visible).toBe(false);
    expect(after.interpolation_mode).toBe("unavailable");
  });

  it("interpolates turning vehicle obj_veh_002 smoothly with cubic Hermite", () => {
    const suv = fixture.world_objects.find((o) => o.object_id === "obj_veh_002")!;
    const atStart = evaluateWorldObjectAtTime(suv, 3.5, policy);
    const atMid = evaluateWorldObjectAtTime(suv, 3.75, policy);
    const atEnd = evaluateWorldObjectAtTime(suv, 4.0, policy);

    expect(atStart.visible).toBe(true);
    expect(atMid.visible).toBe(true);
    expect(atMid.interpolation_mode).toBe("smoothed");
    expect(atMid.position.y).toBe(0);
    expect(atMid.position.x).toBeGreaterThan(atStart.position.x);
    expect(atMid.position.x).toBeLessThan(atEnd.position.x);
    expect(atMid.position.z).toBeLessThan(atStart.position.z);
    expect(atMid.position.z).toBeGreaterThan(atEnd.position.z);
  });

  it("preserves bridged_occlusion mode and clears active_camera_ids on obj_ped_001", () => {
    const ped = fixture.world_objects.find((o) => o.object_id === "obj_ped_001")!;
    const mid = evaluateWorldObjectAtTime(ped, 4.25, policy);
    expect(mid.visible).toBe(true);
    expect(mid.interpolation_mode).toBe("bridged_occlusion");
    expect(mid.active_camera_ids).toEqual([]);
    expect(mid.position.z).toBeCloseTo(-1.125, 3);
    expect(mid.position_uncertainty_m).toBeGreaterThan(0.5);
  });

  it("hides object when gap exceeds max_interpolation_gap_s", () => {
    const baseObj = fixture.world_objects[0];
    const gappedObj: WorldObject = {
      ...baseObj,
      first_seen_s: 0.0,
      last_seen_s: 3.0,
      samples: [
        { ...baseObj.samples[0], scene_time_s: 0.0 },
        { ...baseObj.samples[1], scene_time_s: 3.0 },
      ],
    };

    const res = evaluateWorldObjectAtTime(gappedObj, 1.5, policy);
    expect(res.visible).toBe(false);
    expect(res.interpolation_mode).toBe("unavailable");
    expect(res.provenance).toBe("unavailable");
  });
});
