import { afterEach, describe, expect, it, vi } from "vitest";
import {
  ApiHttpError,
  createProject,
  decideAssociation,
  postGeminiQuery,
  resolveMediaUrl,
  startReconstruction,
  triggerGeminiAnalysis,
  updateCameraCalibration,
  updateCameraSync,
} from "@/lib/api";

describe("@replay4d/web typed API client & honest 501 handling", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  function mockFetch(status: number, statusText: string, body: unknown) {
    return vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify(body), {
        status,
        statusText,
        headers: { "Content-Type": "application/json" },
      })
    );
  }

  it("parses FastAPI 501 ApiErrorResponse into typed ApiHttpError", async () => {
    mockFetch(501, "Not Implemented", {
      detail: {
        code: "NOT_IMPLEMENTED_PHASE_1A",
        message: "Project persistence is scheduled for Phase 1B/2 backend implementation (Vijay).",
        detail: "Validated project creation request.",
      },
    });

    await expect(
      createProject(
        { name: "Main & 4th", environment_type: "urban_intersection" },
        "http://127.0.0.1:8000"
      )
    ).rejects.toMatchObject({
      name: "ApiHttpError",
      status: 501,
      isNotImplemented: true,
      apiError: {
        code: "NOT_IMPLEMENTED_PHASE_1A",
      },
    });
  });

  it("exposes honest 501 errors for reconstruction, calibration, gemini, and association endpoints", async () => {
    const stubBody = {
      detail: {
        code: "NOT_IMPLEMENTED_PHASE_1A",
        message: "Pending backend implementation.",
        detail: null,
      },
    };
    mockFetch(501, "Not Implemented", stubBody);

    await expect(
      startReconstruction(
        "proj_1",
        { sample_fps: 8, detector_backend: "yolox_onnx", run_gemini_analysis: false },
        "http://127.0.0.1:8000"
      )
    ).rejects.toBeInstanceOf(ApiHttpError);

    mockFetch(501, "Not Implemented", stubBody);
    await expect(
      updateCameraCalibration(
        "proj_1",
        "cam_1",
        {
          correspondences: [
            { point_id: "p1", label: "P1", image_point: { u_px: 100, v_px: 100, u_norm: 0.1, v_norm: 0.1 }, world_point: { x: -5, z: -5 }, world_point_provenance: "measured" },
            { point_id: "p2", label: "P2", image_point: { u_px: 500, v_px: 100, u_norm: 0.5, v_norm: 0.1 }, world_point: { x: 5, z: -5 }, world_point_provenance: "measured" },
            { point_id: "p3", label: "P3", image_point: { u_px: 500, v_px: 400, u_norm: 0.5, v_norm: 0.5 }, world_point: { x: 5, z: 5 }, world_point_provenance: "measured" },
            { point_id: "p4", label: "P4", image_point: { u_px: 100, v_px: 400, u_norm: 0.1, v_norm: 0.5 }, world_point: { x: -5, z: 5 }, world_point_provenance: "measured" },
          ],
        },
        "http://127.0.0.1:8000"
      )
    ).rejects.toBeInstanceOf(ApiHttpError);

    mockFetch(501, "Not Implemented", stubBody);
    await expect(
      triggerGeminiAnalysis(
        "proj_1",
        { force_refresh: false, include_layout_refinement: true, include_cross_camera_assist: true },
        "http://127.0.0.1:8000"
      )
    ).rejects.toBeInstanceOf(ApiHttpError);

    mockFetch(501, "Not Implemented", stubBody);
    await expect(
      postGeminiQuery(
        "proj_1",
        {
          question: "Which car yielded?",
          focus_timestamp_s: 3.0,
          selected_object_id: null,
          include_keyframes: true,
        },
        "http://127.0.0.1:8000"
      )
    ).rejects.toBeInstanceOf(ApiHttpError);

    mockFetch(501, "Not Implemented", stubBody);
    await expect(
      decideAssociation(
        "proj_1",
        "assoc_1",
        { decision_status: "confirmed" },
        "http://127.0.0.1:8000"
      )
    ).rejects.toBeInstanceOf(ApiHttpError);
  });

  it("validates successful GeminiQueryResponse with Zod", async () => {
    mockFetch(200, "OK", {
      query_id: "qry_001",
      question: "Which truck stopped?",
      answer: "White Delivery Truck #3 stopped at the east crosswalk.",
      confidence_level: "high",
      uncertainty_note: "Estimated ±0.45 m.",
      evidence_refs: [
        {
          ref_type: "world_object",
          camera_id: "cam_north_01",
          object_id: "obj_veh_003",
          track_id: "trk_cam1_003",
          timestamp_s: 3.0,
          end_timestamp_s: 5.5,
          note: "Speed drops to 0.0 m/s",
        },
      ],
      suggested_focus_timestamp_s: 3.0,
      suggested_object_ids: ["obj_veh_003"],
      model_info: {
        model_id: "gemini-test",
        sdk_version: "1.0.0",
        discovered_at_iso: "2026-12-28T07:00:00Z",
      },
      provenance: "inferred",
    });

    const res = await postGeminiQuery(
      "proj_synthetic_intersection_v1",
      {
        question: "Which truck stopped?",
        focus_timestamp_s: 3.0,
        selected_object_id: "obj_veh_003",
        include_keyframes: true,
      },
      "http://127.0.0.1:8000"
    );
    expect(res.query_id).toBe("qry_001");
    expect(res.evidence_refs[0].object_id).toBe("obj_veh_003");
  });

  it("resolves backend-relative media URLs while preserving absolute and blob URLs", () => {
    expect(
      resolveMediaUrl("/api/v1/projects/p1/cameras/c1/media/cfr_proxy", "http://127.0.0.1:8010")
    ).toBe("http://127.0.0.1:8010/api/v1/projects/p1/cameras/c1/media/cfr_proxy");
    expect(
      resolveMediaUrl("blob:http://localhost:3000/abc-123", "http://127.0.0.1:8010")
    ).toBe("blob:http://localhost:3000/abc-123");
    expect(
      resolveMediaUrl("https://example.com/frame.jpg", "http://127.0.0.1:8010")
    ).toBe("https://example.com/frame.jpg");
  });

  it("validates PUT /sync responses with CameraSyncConfigSchema", async () => {
    const syncPayload = {
      is_master: false,
      sync_offset_s: 0.42,
      sync_method: "manual_event_alignment" as const,
      anchor_camera_time_s: 2.0,
      anchor_master_time_s: 2.42,
      estimated_sync_error_s: 0.04,
      provenance: "estimated" as const,
    };
    mockFetch(200, "OK", syncPayload);
    const res = await updateCameraSync("proj_real", "cam_b", syncPayload, "http://127.0.0.1:8010");
    expect(res.sync_offset_s).toBeCloseTo(0.42);
    expect(res.sync_method).toBe("manual_event_alignment");
  });
});
