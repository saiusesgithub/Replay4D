import {
  CameraCalibrationSchema,
  GeminiQueryResponseSchema,
  GeminiSceneAnalysisSchema,
  HealthResponseSchema,
  ProjectManifestSchema,
  SceneReconstructionBundleSchema,
  StaticSceneGeometrySchema,
  TrajectoriesResponseSchema,
  VideoMetadataSchema,
  type CameraCalibration,
  type GeminiQueryRequest,
  type GeminiQueryResponse,
  type GeminiSceneAnalysis,
  type HealthResponse,
  type ProjectManifest,
  type SceneReconstructionBundle,
  type StaticSceneGeometry,
  type TrajectoriesResponse,
  type VideoMetadata,
} from "@replay4d/contracts";

export const DEFAULT_API_BASE_URL =
  process.env.NEXT_PUBLIC_API_BASE_URL?.replace(/\/+$/, "") ?? "http://127.0.0.1:8000";

async function fetchJson(url: string, init?: RequestInit): Promise<unknown> {
  const response = await fetch(url, {
    ...init,
    headers: {
      Accept: "application/json",
      ...(init?.body ? { "Content-Type": "application/json" } : {}),
      ...init?.headers,
    },
    cache: "no-store",
  });

  if (!response.ok) {
    throw new Error(`Replay4D API ${response.status} ${response.statusText} (${url})`);
  }

  return response.json();
}

export async function fetchHealth(baseUrl = DEFAULT_API_BASE_URL): Promise<HealthResponse> {
  const data = await fetchJson(`${baseUrl}/api/v1/health`);
  return HealthResponseSchema.parse(data);
}

export async function fetchSyntheticFixtureFromApi(
  baseUrl = DEFAULT_API_BASE_URL
): Promise<SceneReconstructionBundle> {
  const data = await fetchJson(`${baseUrl}/api/v1/fixtures/synthetic-intersection`);
  return SceneReconstructionBundleSchema.parse(data);
}

export async function fetchProjects(baseUrl = DEFAULT_API_BASE_URL): Promise<ProjectManifest[]> {
  const data = await fetchJson(`${baseUrl}/api/v1/projects`);
  return ProjectManifestSchema.array().parse(data);
}

export async function fetchCameraMetadata(
  projectId: string,
  cameraId: string,
  baseUrl = DEFAULT_API_BASE_URL
): Promise<VideoMetadata> {
  const data = await fetchJson(
    `${baseUrl}/api/v1/projects/${encodeURIComponent(projectId)}/cameras/${encodeURIComponent(cameraId)}/metadata`
  );
  return VideoMetadataSchema.parse(data);
}

export async function fetchCameraCalibration(
  projectId: string,
  cameraId: string,
  baseUrl = DEFAULT_API_BASE_URL
): Promise<CameraCalibration> {
  const data = await fetchJson(
    `${baseUrl}/api/v1/projects/${encodeURIComponent(projectId)}/cameras/${encodeURIComponent(cameraId)}/calibration`
  );
  return CameraCalibrationSchema.parse(data);
}

export async function fetchSceneGeometry(
  projectId: string,
  baseUrl = DEFAULT_API_BASE_URL
): Promise<StaticSceneGeometry> {
  const data = await fetchJson(
    `${baseUrl}/api/v1/projects/${encodeURIComponent(projectId)}/scene/geometry`
  );
  return StaticSceneGeometrySchema.parse(data);
}

export async function fetchTrajectories(
  projectId: string,
  baseUrl = DEFAULT_API_BASE_URL
): Promise<TrajectoriesResponse> {
  const data = await fetchJson(
    `${baseUrl}/api/v1/projects/${encodeURIComponent(projectId)}/trajectories`
  );
  return TrajectoriesResponseSchema.parse(data);
}

export async function fetchReconstructionScene(
  projectId: string,
  baseUrl = DEFAULT_API_BASE_URL
): Promise<SceneReconstructionBundle> {
  const data = await fetchJson(
    `${baseUrl}/api/v1/projects/${encodeURIComponent(projectId)}/scene`
  );
  return SceneReconstructionBundleSchema.parse(data);
}

export async function fetchGeminiAnalysis(
  projectId: string,
  baseUrl = DEFAULT_API_BASE_URL
): Promise<GeminiSceneAnalysis> {
  const data = await fetchJson(
    `${baseUrl}/api/v1/projects/${encodeURIComponent(projectId)}/gemini/analysis`
  );
  return GeminiSceneAnalysisSchema.parse(data);
}

export async function postGeminiQuery(
  projectId: string,
  payload: GeminiQueryRequest,
  baseUrl = DEFAULT_API_BASE_URL
): Promise<GeminiQueryResponse> {
  const data = await fetchJson(
    `${baseUrl}/api/v1/projects/${encodeURIComponent(projectId)}/gemini/query`,
    {
      method: "POST",
      body: JSON.stringify(payload),
    }
  );
  return GeminiQueryResponseSchema.parse(data);
}
