import {
  ApiErrorResponseSchema,
  CameraCalibrationSchema,
  CameraSyncConfigSchema,
  CrossCameraAssociationSchema,
  GeminiQueryResponseSchema,
  GeminiSceneAnalysisSchema,
  HealthResponseSchema,
  JobProgressEventSchema,
  ProcessingJobSchema,
  ProjectManifestSchema,
  SceneReconstructionBundleSchema,
  StaticSceneGeometrySchema,
  TrajectoriesResponseSchema,
  VideoMetadataSchema,
  VideoUploadResponseSchema,
  type ApiErrorResponse,
  type AssociationDecisionRequest,
  type CalibrationUpdateRequest,
  type CameraCalibration,
  type CameraSyncConfig,
  type CreateProjectRequest,
  type CrossCameraAssociation,
  type GeminiAnalyzeRequest,
  type GeminiQueryRequest,
  type GeminiQueryResponse,
  type GeminiSceneAnalysis,
  type HealthResponse,
  type JobProgressEvent,
  type ProcessingJob,
  type ProjectManifest,
  type ReconstructRequest,
  type SceneReconstructionBundle,
  type StaticSceneGeometry,
  type TrajectoriesResponse,
  type VideoMetadata,
  type VideoUploadResponse,
} from "@replay4d/contracts";

export const DEFAULT_API_BASE_URL =
  process.env.NEXT_PUBLIC_API_BASE_URL?.replace(/\/+$/, "") ?? "http://127.0.0.1:8000";

export function resolveMediaUrl(url: string, baseUrl = DEFAULT_API_BASE_URL): string {
  if (!url) return url;
  if (
    url.startsWith("http://") ||
    url.startsWith("https://") ||
    url.startsWith("blob:") ||
    url.startsWith("data:")
  ) {
    return url;
  }
  const normalizedBase = baseUrl.replace(/\/+$/, "");
  return `${normalizedBase}${url.startsWith("/") ? "" : "/"}${url}`;
}

export class ApiHttpError extends Error {
  readonly status: number;
  readonly url: string;
  readonly apiError: ApiErrorResponse | null;
  readonly isNotImplemented: boolean;

  constructor(status: number, statusText: string, url: string, apiError: ApiErrorResponse | null) {
    const baseMsg = apiError
      ? `${apiError.message}${apiError.detail ? ` (${apiError.detail})` : ""}`
      : `Replay4D API ${status} ${statusText}`;
    super(baseMsg);
    this.name = "ApiHttpError";
    this.status = status;
    this.url = url;
    this.apiError = apiError;
    this.isNotImplemented = status === 501;
  }
}

async function parseErrorBody(response: Response): Promise<ApiErrorResponse | null> {
  try {
    const body = (await response.json()) as unknown;
    // FastAPI wraps HTTPException detail under `{ detail: ... }`
    const candidate =
      body && typeof body === "object" && "detail" in body
        ? (body as { detail: unknown }).detail
        : body;
    const parsed = ApiErrorResponseSchema.safeParse(candidate);
    if (parsed.success) {
      return parsed.data;
    }
    if (typeof candidate === "string" && candidate.trim().length > 0) {
      return {
        code: `HTTP_${response.status}`,
        message: candidate,
        detail: null,
      };
    }
    return null;
  } catch {
    return null;
  }
}

async function fetchJson(url: string, init?: RequestInit): Promise<unknown> {
  const isFormData = typeof FormData !== "undefined" && init?.body instanceof FormData;
  const response = await fetch(url, {
    ...init,
    headers: {
      Accept: "application/json",
      ...(!isFormData && init?.body ? { "Content-Type": "application/json" } : {}),
      ...init?.headers,
    },
    cache: "no-store",
  });

  if (!response.ok) {
    const apiError = await parseErrorBody(response);
    throw new ApiHttpError(response.status, response.statusText, url, apiError);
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

export async function createProject(
  payload: CreateProjectRequest,
  baseUrl = DEFAULT_API_BASE_URL
): Promise<ProjectManifest> {
  const data = await fetchJson(`${baseUrl}/api/v1/projects`, {
    method: "POST",
    body: JSON.stringify(payload),
  });
  return ProjectManifestSchema.parse(data);
}

export async function uploadCameraVideo(
  projectId: string,
  file: File,
  label: string,
  role: "primary" | "secondary",
  baseUrl = DEFAULT_API_BASE_URL
): Promise<VideoUploadResponse> {
  const form = new FormData();
  form.append("file", file);
  form.append("label", label);
  form.append("role", role);
  const data = await fetchJson(
    `${baseUrl}/api/v1/projects/${encodeURIComponent(projectId)}/cameras`,
    {
      method: "POST",
      body: form,
    }
  );
  return VideoUploadResponseSchema.parse(data);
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

export async function updateCameraCalibration(
  projectId: string,
  cameraId: string,
  payload: CalibrationUpdateRequest,
  baseUrl = DEFAULT_API_BASE_URL
): Promise<CameraCalibration> {
  const data = await fetchJson(
    `${baseUrl}/api/v1/projects/${encodeURIComponent(projectId)}/cameras/${encodeURIComponent(cameraId)}/calibration`,
    {
      method: "PUT",
      body: JSON.stringify(payload),
    }
  );
  return CameraCalibrationSchema.parse(data);
}

export async function updateCameraSync(
  projectId: string,
  cameraId: string,
  payload: CameraSyncConfig,
  baseUrl = DEFAULT_API_BASE_URL
): Promise<CameraSyncConfig> {
  const data = await fetchJson(
    `${baseUrl}/api/v1/projects/${encodeURIComponent(projectId)}/cameras/${encodeURIComponent(cameraId)}/sync`,
    {
      method: "PUT",
      body: JSON.stringify(payload),
    }
  );
  return CameraSyncConfigSchema.parse(data);
}

export async function startReconstruction(
  projectId: string,
  payload: ReconstructRequest,
  baseUrl = DEFAULT_API_BASE_URL
): Promise<ProcessingJob> {
  const data = await fetchJson(
    `${baseUrl}/api/v1/projects/${encodeURIComponent(projectId)}/reconstruct`,
    {
      method: "POST",
      body: JSON.stringify(payload),
    }
  );
  return ProcessingJobSchema.parse(data);
}

export async function fetchJobStatus(
  projectId: string,
  jobId: string,
  baseUrl = DEFAULT_API_BASE_URL
): Promise<ProcessingJob> {
  const data = await fetchJson(
    `${baseUrl}/api/v1/projects/${encodeURIComponent(projectId)}/jobs/${encodeURIComponent(jobId)}`
  );
  return ProcessingJobSchema.parse(data);
}

export function subscribeJobEvents(
  projectId: string,
  jobId: string,
  onEvent: (event: JobProgressEvent) => void,
  onError: (err: Event) => void,
  baseUrl = DEFAULT_API_BASE_URL
): () => void {
  const url = `${baseUrl}/api/v1/projects/${encodeURIComponent(projectId)}/jobs/${encodeURIComponent(jobId)}/events`;
  const source = new EventSource(url);
  source.onmessage = (msg) => {
    try {
      const parsed = JobProgressEventSchema.parse(JSON.parse(msg.data));
      onEvent(parsed);
    } catch {
      // Ignore malformed SSE heartbeats without crashing UI
    }
  };
  source.onerror = onError;
  return () => source.close();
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

export async function decideAssociation(
  projectId: string,
  associationId: string,
  payload: AssociationDecisionRequest,
  baseUrl = DEFAULT_API_BASE_URL
): Promise<CrossCameraAssociation> {
  const data = await fetchJson(
    `${baseUrl}/api/v1/projects/${encodeURIComponent(projectId)}/associations/${encodeURIComponent(associationId)}`,
    {
      method: "PATCH",
      body: JSON.stringify(payload),
    }
  );
  return CrossCameraAssociationSchema.parse(data);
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

export async function triggerGeminiAnalysis(
  projectId: string,
  payload: GeminiAnalyzeRequest,
  baseUrl = DEFAULT_API_BASE_URL
): Promise<GeminiSceneAnalysis> {
  const data = await fetchJson(
    `${baseUrl}/api/v1/projects/${encodeURIComponent(projectId)}/gemini/analyze`,
    {
      method: "POST",
      body: JSON.stringify(payload),
    }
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
