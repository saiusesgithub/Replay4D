import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import Ajv2020 from "ajv/dist/2020.js";
import addFormats from "ajv-formats";
import { describe, expect, it } from "vitest";
import {
  ProjectManifestSchema,
  SceneReconstructionBundleSchema,
  loadSyntheticIntersectionFixture,
} from "../src/index";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SCHEMAS_DIR = path.resolve(__dirname, "../schemas");
const FIXTURE_PATH = path.resolve(__dirname, "../fixtures/synthetic_intersection_v1.json");

function createAjvRegistry() {
  const ajv = new Ajv2020({ strict: true, allErrors: true });
  addFormats(ajv);
  const schemaFiles = fs.readdirSync(SCHEMAS_DIR).filter((f) => f.endsWith(".schema.json"));
  for (const file of schemaFiles) {
    const schema = JSON.parse(fs.readFileSync(path.join(SCHEMAS_DIR, file), "utf-8"));
    ajv.addSchema(schema);
  }
  return ajv;
}

describe("@replay4d/contracts canonical schema & fixture parity", () => {
  it("validates the canonical synthetic intersection fixture against Draft 2020-12 JSON Schema", () => {
    const ajv = createAjvRegistry();
    const validate = ajv.getSchema(
      "https://replay4d.dev/schemas/v1/scene_reconstruction_bundle.schema.json"
    );
    expect(validate).toBeDefined();
    const rawFixture = JSON.parse(fs.readFileSync(FIXTURE_PATH, "utf-8"));
    const ok = validate!(rawFixture);
    expect(validate!.errors).toBeNull();
    expect(ok).toBe(true);
  });

  it("validates and loads the exact same fixture via Zod with required domain invariants", () => {
    const bundle = loadSyntheticIntersectionFixture();
    expect(bundle.schema_version).toBe("1.0.0");
    expect(bundle.project.is_synthetic).toBe(true);
    expect(bundle.project.synthetic_notice).toBeTruthy();
    expect(bundle.static_scene.road_arms.length).toBeGreaterThanOrEqual(4);
    expect(bundle.static_scene.props.length).toBeGreaterThanOrEqual(10);

    const vehicles = bundle.world_objects.filter((o) =>
      ["car", "truck", "bus", "motorcycle", "bicycle"].includes(o.class_name)
    );
    const pedestrians = bundle.world_objects.filter((o) => o.class_name === "person");
    expect(vehicles.length).toBeGreaterThanOrEqual(3);
    expect(pedestrians.length).toBeGreaterThanOrEqual(2);

    // Every evidence ref must cite a real object_id / camera_id / track_id within timeline bounds
    const objectIds = new Set(bundle.world_objects.map((o) => o.object_id));
    const cameraIds = new Set(bundle.cameras.map((c) => c.camera_id));
    const trackIds = new Set(bundle.camera_tracks.map((t) => t.track_id));

    for (const event of bundle.gemini_analysis.events) {
      for (const objId of event.involved_object_ids) {
        expect(objectIds.has(objId)).toBe(true);
      }
      for (const ref of event.evidence_refs) {
        if (ref.object_id) expect(objectIds.has(ref.object_id)).toBe(true);
        if (ref.camera_id) expect(cameraIds.has(ref.camera_id)).toBe(true);
        if (ref.track_id) expect(trackIds.has(ref.track_id)).toBe(true);
        if (ref.timestamp_s !== null) {
          expect(ref.timestamp_s).toBeGreaterThanOrEqual(0);
          expect(ref.timestamp_s).toBeLessThanOrEqual(bundle.timeline.duration_s);
        }
      }
    }
  });

  it("rejects synthetic projects missing a synthetic_notice in both JSON Schema and Zod", () => {
    const rawFixture = JSON.parse(fs.readFileSync(FIXTURE_PATH, "utf-8"));
    const invalidProject = { ...rawFixture.project, is_synthetic: true, synthetic_notice: null };

    const zodResult = ProjectManifestSchema.safeParse(invalidProject);
    expect(zodResult.success).toBe(false);

    const ajv = createAjvRegistry();
    const validateBundle = ajv.getSchema(
      "https://replay4d.dev/schemas/v1/scene_reconstruction_bundle.schema.json"
    );
    const ajvOk = validateBundle!({ ...rawFixture, project: invalidProject });
    expect(ajvOk).toBe(false);
  });

  it("rejects unknown provenance values in Zod", () => {
    const rawFixture = JSON.parse(fs.readFileSync(FIXTURE_PATH, "utf-8"));
    rawFixture.world_objects[0].provenance = "hallucinated";
    const result = SceneReconstructionBundleSchema.safeParse(rawFixture);
    expect(result.success).toBe(false);
  });
});
