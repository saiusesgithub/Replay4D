import { describe, expect, it } from "vitest";
import { loadSyntheticIntersectionFixture } from "@replay4d/contracts/fixtures";
import { DEFAULT_API_BASE_URL } from "@/lib/api";

describe("@replay4d/web foundation contract consumption", () => {
  it("loads and validates the shared synthetic intersection fixture without duplication", () => {
    const fixture = loadSyntheticIntersectionFixture();
    expect(fixture.project.project_id).toBe("proj_synthetic_intersection_v1");
    expect(fixture.project.is_synthetic).toBe(true);
    expect(fixture.cameras.length).toBe(2);
    expect(fixture.world_objects.length).toBe(6);
    expect(fixture.static_scene.road_arms.length).toBe(4);
  });

  it("defaults API base URL cleanly to local FastAPI port", () => {
    expect(DEFAULT_API_BASE_URL).toMatch(/^http:\/\/127\.0\.0\.1:8000$/);
  });
});
