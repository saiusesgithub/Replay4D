from __future__ import annotations

import subprocess
from collections.abc import Iterator
from dataclasses import dataclass
from pathlib import Path

import cv2
import numpy as np


@dataclass(frozen=True)
class SampledFrame:
    sample_index: int
    source_frame_index: int
    camera_time_s: float
    scene_time_s: float
    frame_bgr: np.ndarray


def transcode_cfr_proxy(
    source_path: Path,
    proxy_path: Path,
    target_fps: float,
    max_width_px: int = 1280,
) -> float:
    """Transcode input clip to a browser-scrubbable H.264 CFR MP4 proxy."""
    proxy_path.parent.mkdir(parents=True, exist_ok=True)
    proxy_fps = float(max(10, min(30, int(round(target_fps)))))
    cmd = [
        "ffmpeg",
        "-y",
        "-i",
        str(source_path),
        "-map",
        "0:v:0",
        "-c:v",
        "libx264",
        "-preset",
        "veryfast",
        "-crf",
        "23",
        "-pix_fmt",
        "yuv420p",
        "-vf",
        f"scale='min({max_width_px},iw)':-2",
        "-fps_mode",
        "cfr",
        "-r",
        f"{proxy_fps:.0f}",
        "-g",
        "15",
        "-movflags",
        "+faststart",
        "-an",
        str(proxy_path),
    ]
    result = subprocess.run(cmd, capture_output=True, text=True, check=False)
    if result.returncode != 0:
        raise RuntimeError(f"ffmpeg proxy transcode failed ({result.returncode}): {result.stderr.strip()}")
    if not proxy_path.is_file() or proxy_path.stat().st_size == 0:
        raise RuntimeError("ffmpeg produced an empty proxy video file.")
    return proxy_fps


def extract_reference_frame(source_path: Path, ref_path: Path, timestamp_s: float = 0.0) -> Path:
    """Extract a full-resolution JPEG reference frame for manual calibration."""
    ref_path.parent.mkdir(parents=True, exist_ok=True)
    cmd = [
        "ffmpeg",
        "-y",
        "-ss",
        f"{max(0.0, timestamp_s):.3f}",
        "-i",
        str(source_path),
        "-frames:v",
        "1",
        "-q:v",
        "2",
        str(ref_path),
    ]
    result = subprocess.run(cmd, capture_output=True, text=True, check=False)
    if result.returncode != 0 or not ref_path.is_file() or ref_path.stat().st_size == 0:
        raise RuntimeError(
            f"ffmpeg reference frame extraction failed ({result.returncode}): {result.stderr.strip()}"
        )
    return ref_path


def iter_sampled_frames(
    proxy_path: Path,
    sample_fps: float,
    sync_offset_s: float = 0.0,
    max_duration_s: float | None = None,
) -> Iterator[SampledFrame]:
    """Deterministically sample frames from a CFR proxy video at sample_fps."""
    if sample_fps <= 0:
        raise ValueError("sample_fps must be > 0")

    cap = cv2.VideoCapture(str(proxy_path))
    if not cap.isOpened():
        raise RuntimeError(f"Could not open video for sampling: {proxy_path}")

    try:
        proxy_fps = float(cap.get(cv2.CAP_PROP_FPS) or 0.0)
        if proxy_fps <= 0.1:
            proxy_fps = 25.0

        step_s = 1.0 / sample_fps
        next_target_s = 0.0
        sample_index = 0
        frame_index = 0

        while True:
            ok, frame = cap.read()
            if not ok or frame is None:
                break

            camera_time_s = frame_index / proxy_fps
            if max_duration_s is not None and camera_time_s > max_duration_s + 1e-6:
                break

            if camera_time_s + 1e-6 >= next_target_s:
                scene_time_s = camera_time_s + sync_offset_s
                yield SampledFrame(
                    sample_index=sample_index,
                    source_frame_index=frame_index,
                    camera_time_s=round(camera_time_s, 4),
                    scene_time_s=round(scene_time_s, 4),
                    frame_bgr=frame,
                )
                sample_index += 1
                next_target_s += step_s

            frame_index += 1
    finally:
        cap.release()


def read_frame_at_time(
    video_path: Path,
    timestamp_s: float,
    max_edge_px: int | None = 1024,
) -> np.ndarray | None:
    """Seek and read a single BGR frame near timestamp_s, optionally downscaling."""
    cap = cv2.VideoCapture(str(video_path))
    if not cap.isOpened():
        return None
    try:
        cap.set(cv2.CAP_PROP_POS_MSEC, max(0.0, timestamp_s) * 1000.0)
        ok, frame = cap.read()
        if not ok or frame is None:
            return None
        if max_edge_px is not None:
            h, w = frame.shape[:2]
            longest = max(h, w)
            if longest > max_edge_px:
                scale = max_edge_px / float(longest)
                new_w = max(1, int(round(w * scale)))
                new_h = max(1, int(round(h * scale)))
                frame = cv2.resize(frame, (new_w, new_h), interpolation=cv2.INTER_AREA)
        return frame
    finally:
        cap.release()
