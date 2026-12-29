"use client";

import { Video } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { resolveMediaUrl } from "@/lib/api";
import { formatTimecode } from "@/lib/interpolation";
import { useWorkstationStore } from "@/store/workstationStore";

export function VideoEvidenceMonitor() {
  const bundle = useWorkstationStore((s) => s.bundle);
  const currentTimeS = useWorkstationStore((s) => s.currentTimeS);
  const isPlaying = useWorkstationStore((s) => s.isPlaying);
  const playbackRate = useWorkstationStore((s) => s.playbackRate);
  const rightTab = useWorkstationStore((s) => s.rightTab);
  const activeCameraId = useWorkstationStore((s) => s.activeCameraId);
  const selectedObjectId = useWorkstationStore((s) => s.selectedObjectId);
  const localPreviews = useWorkstationStore((s) => s.localPreviews);
  const setActiveCameraId = useWorkstationStore((s) => s.setActiveCameraId);
  const selectObject = useWorkstationStore((s) => s.selectObject);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [playbackError, setPlaybackError] = useState<string | null>(null);

  const cam = bundle.cameras.find((c) => c.camera_id === activeCameraId) ?? bundle.cameras[0];
  const localPreview = localPreviews.find((p) => p.cameraId === activeCameraId) ?? null;

  const hasRealProxy = Boolean(cam && cam.video.assets.cfr_proxy.size_bytes > 0);
  const hasRealRef = Boolean(cam && cam.video.assets.reference_frame.size_bytes > 0);

  const videoSrc = localPreview
    ? localPreview.objectUrl
    : hasRealProxy && cam
      ? resolveMediaUrl(cam.video.assets.cfr_proxy.url)
      : null;

  const posterSrc =
    !localPreview && hasRealRef && cam
      ? resolveMediaUrl(cam.video.assets.reference_frame.url)
      : undefined;

  const syncOffsetS = localPreview ? 0 : (cam?.sync.sync_offset_s ?? 0);
  const targetVideoTimeS = Math.max(0, currentTimeS - syncOffsetS);

  // Reset playback error cleanly whenever video source changes
  useEffect(() => {
    setPlaybackError(null);
  }, [videoSrc]);

  // Sync HTML5 video playhead tightly to the 3D workstation timeline clock
  useEffect(() => {
    const vid = videoRef.current;
    if (!vid || !videoSrc) return;
    if (rightTab !== "evidence") {
      if (!vid.paused) vid.pause();
      return;
    }
    vid.playbackRate = playbackRate;
    const drift = Math.abs(vid.currentTime - targetVideoTimeS);
    if (!isPlaying) {
      if (!vid.paused) vid.pause();
      if (drift > 0.04) vid.currentTime = targetVideoTimeS;
    } else {
      if (drift > 0.09) vid.currentTime = targetVideoTimeS;
      if (vid.paused) {
        void vid.play().catch(() => {});
      }
    }
  }, [isPlaying, playbackRate, rightTab, targetVideoTimeS, videoSrc]);

  // Map active camera tracks onto nearest 2D bounding boxes at currentTimeS
  const trackToWorldObject = useMemo(() => {
    const map = new Map<string, { objectId: string; label: string; className: string }>();
    for (const obj of bundle.world_objects) {
      for (const tid of obj.source_track_ids) {
        map.set(tid, {
          objectId: obj.object_id,
          label: obj.display_label,
          className: obj.class_name,
        });
      }
    }
    return map;
  }, [bundle.world_objects]);

  // Use tight 0.35s match window on real footage so boxes vanish immediately when objects exit
  const matchWindowS = bundle.project.is_synthetic ? 2.5 : 0.35;

  const activeBoxes = useMemo(() => {
    if (!cam || localPreview) return [];
    const camTracks = bundle.camera_tracks.filter((t) => t.camera_id === cam.camera_id);
    const items: Array<{
      trackId: string;
      objectId: string | null;
      label: string;
      confidence: number;
      x1: number;
      y1: number;
      x2: number;
      y2: number;
      obsTimeS: number;
    }> = [];

    for (const trk of camTracks) {
      if (trk.observations.length === 0) continue;
      let nearest = trk.observations[0];
      let bestDt = Math.abs(nearest.scene_time_s - currentTimeS);
      for (const obs of trk.observations) {
        const dt = Math.abs(obs.scene_time_s - currentTimeS);
        if (dt < bestDt) {
          bestDt = dt;
          nearest = obs;
        }
      }
      if (bestDt <= matchWindowS) {
        const mapped = trackToWorldObject.get(trk.track_id);
        items.push({
          trackId: trk.track_id,
          objectId: mapped?.objectId ?? null,
          label: mapped?.label ?? trk.track_id,
          confidence: nearest.detection_confidence,
          x1: nearest.bbox.x1_px / cam.video.width_px,
          y1: nearest.bbox.y1_px / cam.video.height_px,
          x2: nearest.bbox.x2_px / cam.video.width_px,
          y2: nearest.bbox.y2_px / cam.video.height_px,
          obsTimeS: nearest.scene_time_s,
        });
      }
    }
    return items;
  }, [bundle.camera_tracks, cam, currentTimeS, localPreview, matchWindowS, trackToWorldObject]);

  return (
    <div className="space-y-3 p-3 text-[12px]">
      {/* Camera source selector */}
      <div className="flex flex-wrap gap-1">
        {bundle.cameras.map((c, idx) => {
          const active = c.camera_id === activeCameraId;
          return (
            <button
              key={c.camera_id}
              type="button"
              onClick={() => setActiveCameraId(c.camera_id)}
              className="flex-1 cursor-pointer border px-2 py-1 text-[11px]"
              style={{
                borderColor: active ? "#38BDF8" : "#2B2F37",
                backgroundColor: active ? "rgba(56, 189, 248, 0.14)" : "#1F2228",
                color: active ? "#E0F2FE" : "#97A0AD",
              }}
            >
              Cam {String.fromCharCode(65 + idx)}
            </button>
          );
        })}
        {localPreviews.map((p) => {
          const active = p.cameraId === activeCameraId;
          return (
            <button
              key={p.cameraId}
              type="button"
              onClick={() => setActiveCameraId(p.cameraId)}
              className="cursor-pointer border px-2 py-1 text-[11px]"
              style={{
                borderColor: active ? "#E59B2C" : "#2B2F37",
                backgroundColor: active ? "rgba(229, 155, 44, 0.14)" : "#1F2228",
                color: active ? "#FEF3C7" : "#97A0AD",
              }}
            >
              Local
            </button>
          );
        })}
      </div>

      {/* Synchronized video / 2D track overlay monitor */}
      <div className="relative aspect-video w-full overflow-hidden border border-[#2B2F37] bg-[#0D1014]">
        {videoSrc ? (
          <>
            <video
              ref={videoRef}
              src={videoSrc}
              poster={posterSrc}
              muted
              playsInline
              preload="metadata"
              onLoadedData={() => setPlaybackError(null)}
              onError={(e) => {
                const code = e.currentTarget.error?.code;
                // Ignore harmless canceled range/seek aborts (MEDIA_ERR_ABORTED = 1)
                if (code === undefined || code === MediaError.MEDIA_ERR_ABORTED) {
                  return;
                }
                const messageMap: Record<number, string> = {
                  [MediaError.MEDIA_ERR_NETWORK]: "Network error while streaming source video.",
                  [MediaError.MEDIA_ERR_DECODE]: "Browser could not decode this video frame.",
                  [MediaError.MEDIA_ERR_SRC_NOT_SUPPORTED]:
                    "Source video format is unsupported or unreachable.",
                };
                setPlaybackError(messageMap[code] ?? `Video playback error (code ${code}).`);
              }}
              className="h-full w-full object-fill"
            />
            {playbackError && (
              <div
                role="alert"
                className="absolute inset-x-2 top-2 border border-[#E05252] bg-[#281316]/95 px-2 py-1 text-[10px] text-[#FCA5A5]"
              >
                {playbackError}
              </div>
            )}
          </>
        ) : (
          <div className="flex h-full w-full flex-col items-center justify-center px-3 text-center">
            <Video className="mb-1 h-4 w-4 text-[#64748B]" />
            <div className="text-[11px] text-[#97A0AD]">
              No real video file attached to fixture
            </div>
            <div className="mt-0.5 font-mono-tabular text-[10px] text-[#64748B]">
              2D track boxes shown from canonical camera_tracks
            </div>
          </div>
        )}

        {/* Clickable 2D bounding-box SVG overlay */}
        {activeBoxes.length > 0 && (
          <svg
            viewBox="0 0 100 100"
            preserveAspectRatio="none"
            className="absolute inset-0 h-full w-full"
          >
            {activeBoxes.map((b) => {
              const selected = b.objectId !== null && b.objectId === selectedObjectId;
              const x = b.x1 * 100;
              const y = b.y1 * 100;
              const w = Math.max(1, (b.x2 - b.x1) * 100);
              const h = Math.max(1, (b.y2 - b.y1) * 100);
              return (
                <g
                  key={b.trackId}
                  onClick={() => {
                    if (b.objectId) selectObject(b.objectId);
                  }}
                  className="cursor-pointer"
                >
                  <rect
                    x={x}
                    y={y}
                    width={w}
                    height={h}
                    fill={selected ? "rgba(56, 189, 248, 0.16)" : "transparent"}
                    stroke={selected ? "#38BDF8" : "#E59B2C"}
                    strokeWidth={selected ? 0.9 : 0.6}
                  />
                  {/* Bottom-center ground contact dot */}
                  <circle
                    cx={x + w / 2}
                    cy={y + h}
                    r={0.9}
                    fill={selected ? "#38BDF8" : "#E59B2C"}
                  />
                </g>
              );
            })}
          </svg>
        )}

        <div className="pointer-events-none absolute right-1.5 bottom-1.5 border border-[#2B2F37] bg-[#111214]/85 px-1.5 py-0.5 font-mono-tabular text-[10px] text-[#DCE2EC]">
          cam {formatTimecode(targetVideoTimeS)}
        </div>
      </div>

      {/* Camera metadata summary */}
      {cam && !localPreview && (
        <dl className="font-mono-tabular grid grid-cols-[90px_1fr] gap-y-1 border-t border-[#2B2F37] pt-2.5 text-[11px]">
          <dt className="text-[#97A0AD]">Camera</dt>
          <dd className="truncate text-[#ECEEF2]">{cam.label}</dd>
          <dt className="text-[#97A0AD]">Resolution</dt>
          <dd>
            {cam.video.width_px}×{cam.video.height_px} @ {cam.video.nominal_fps.toFixed(1)}fps
          </dd>
          <dt className="text-[#97A0AD]">Source</dt>
          <dd>{hasRealProxy ? "H.264 CFR proxy (HTTP 206)" : "fixture metadata only"}</dd>
          <dt className="text-[#97A0AD]">Sync offset</dt>
          <dd>
            {cam.sync.sync_offset_s >= 0 ? "+" : ""}
            {cam.sync.sync_offset_s.toFixed(2)}s ({cam.sync.sync_method})
          </dd>
          <dt className="text-[#97A0AD]">Calibration</dt>
          <dd>
            {cam.calibration.reprojection_rmse_m !== null
              ? `RMSE ${cam.calibration.reprojection_rmse_m.toFixed(4)}m (${cam.calibration.calibration_grade})`
              : cam.calibration.status}
          </dd>
          <dt className="text-[#97A0AD]">2D tracks</dt>
          <dd>{activeBoxes.length} at playhead (click box to select)</dd>
        </dl>
      )}
    </div>
  );
}
