from __future__ import annotations

import json
import subprocess
from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path
from typing import Literal


@dataclass(frozen=True)
class ProbedVideoInfo:
    width_px: int
    height_px: int
    codec_name: str
    nominal_fps: float
    average_fps: float
    is_vfr: bool
    duration_s: float
    frame_count: int
    creation_time_iso: datetime | None
    creation_time_provenance: Literal["measured", "unavailable"]


def _parse_rate(rate_str: str | None) -> float | None:
    if not rate_str:
        return None
    text = rate_str.strip()
    if "/" in text:
        num_s, den_s = text.split("/", 1)
        try:
            num = float(num_s)
            den = float(den_s)
        except ValueError:
            return None
        if den <= 0 or num <= 0:
            return None
        return num / den
    try:
        val = float(text)
    except ValueError:
        return None
    return val if val > 0 else None


def _parse_iso_datetime(value: str | None) -> datetime | None:
    if not value:
        return None
    cleaned = value.strip()
    if cleaned.endswith("Z"):
        cleaned = cleaned[:-1] + "+00:00"
    try:
        dt = datetime.fromisoformat(cleaned)
    except ValueError:
        return None
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    return dt


def probe_video(video_path: Path) -> ProbedVideoInfo:
    """Inspect a video file using ffprobe and return measured metadata."""
    if not video_path.is_file():
        raise FileNotFoundError(f"Video file not found: {video_path}")

    cmd = [
        "ffprobe",
        "-v",
        "error",
        "-print_format",
        "json",
        "-show_format",
        "-show_streams",
        str(video_path),
    ]
    result = subprocess.run(cmd, capture_output=True, text=True, check=False)
    if result.returncode != 0:
        raise RuntimeError(f"ffprobe failed ({result.returncode}): {result.stderr.strip()}")

    payload = json.loads(result.stdout)
    streams = payload.get("streams") or []
    video_stream = next((s for s in streams if s.get("codec_type") == "video"), None)
    if video_stream is None:
        raise ValueError("Uploaded file contains no readable video stream.")

    fmt = payload.get("format") or {}

    width_px = int(video_stream.get("width") or 0)
    height_px = int(video_stream.get("height") or 0)
    if width_px < 1 or height_px < 1:
        raise ValueError(f"Invalid video dimensions: {width_px}x{height_px}")

    codec_name = str(video_stream.get("codec_name") or "unknown")
    r_rate = _parse_rate(video_stream.get("r_frame_rate"))
    avg_rate = _parse_rate(video_stream.get("avg_frame_rate"))

    # Guard against bogus timebase values (e.g. 1000/1) reported as r_frame_rate.
    if r_rate is not None and r_rate > 240.0:
        r_rate = avg_rate

    average_fps = avg_rate or r_rate or 25.0
    nominal_fps = r_rate or average_fps
    is_vfr = abs(nominal_fps - average_fps) / max(nominal_fps, 1e-6) > 0.03

    duration_s: float | None = None
    for candidate in (video_stream.get("duration"), fmt.get("duration")):
        if candidate is not None:
            try:
                parsed = float(candidate)
                if parsed > 0:
                    duration_s = parsed
                    break
            except (TypeError, ValueError):
                continue

    nb_frames_raw = video_stream.get("nb_frames")
    frame_count: int | None = None
    if nb_frames_raw is not None:
        try:
            parsed_n = int(nb_frames_raw)
            if parsed_n > 0:
                frame_count = parsed_n
        except (TypeError, ValueError):
            frame_count = None

    if duration_s is None:
        if frame_count is not None:
            duration_s = max(frame_count / average_fps, 0.01)
        else:
            raise ValueError("Unable to determine video duration from ffprobe output.")

    if frame_count is None:
        frame_count = max(1, int(round(duration_s * average_fps)))

    stream_tags = video_stream.get("tags") or {}
    format_tags = fmt.get("tags") or {}
    creation_dt = _parse_iso_datetime(
        stream_tags.get("creation_time") or format_tags.get("creation_time")
    )

    return ProbedVideoInfo(
        width_px=width_px,
        height_px=height_px,
        codec_name=codec_name,
        nominal_fps=round(nominal_fps, 4),
        average_fps=round(average_fps, 4),
        is_vfr=is_vfr,
        duration_s=round(duration_s, 4),
        frame_count=frame_count,
        creation_time_iso=creation_dt,
        creation_time_provenance="measured" if creation_dt is not None else "unavailable",
    )
