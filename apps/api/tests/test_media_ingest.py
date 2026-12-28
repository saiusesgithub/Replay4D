from __future__ import annotations

import subprocess
from pathlib import Path

from fastapi import FastAPI, Request
from fastapi.testclient import TestClient

from replay4d.media import (
    build_media_response,
    extract_reference_frame,
    iter_sampled_frames,
    probe_video,
    transcode_cfr_proxy,
)


def _generate_tiny_video(out_path: Path, width: int = 320, height: int = 240, fps: int = 15, duration_s: int = 2) -> Path:
    cmd = [
        "ffmpeg",
        "-y",
        "-f",
        "lavfi",
        "-i",
        f"testsrc=duration={duration_s}:size={width}x{height}:rate={fps}",
        "-c:v",
        "libx264",
        "-pix_fmt",
        "yuv420p",
        str(out_path),
    ]
    res = subprocess.run(cmd, capture_output=True, text=True, check=False)
    assert res.returncode == 0, res.stderr
    return out_path


def test_ffprobe_proxy_ref_frame_and_sampling(tmp_path: Path) -> None:
    src = _generate_tiny_video(tmp_path / "src.mp4", width=320, height=240, fps=15, duration_s=2)
    info = probe_video(src)
    assert info.width_px == 320
    assert info.height_px == 240
    assert info.codec_name == "h264"
    assert abs(info.average_fps - 15.0) < 0.2
    assert abs(info.duration_s - 2.0) < 0.2
    assert info.is_vfr is False
    assert info.creation_time_provenance in {"measured", "unavailable"}

    proxy = tmp_path / "cfr_proxy.mp4"
    proxy_fps = transcode_cfr_proxy(src, proxy, target_fps=info.average_fps)
    assert proxy_fps == 15.0
    assert proxy.is_file() and proxy.stat().st_size > 1000

    ref = tmp_path / "ref.jpg"
    extract_reference_frame(src, ref)
    assert ref.is_file() and ref.stat().st_size > 1000

    sampled = list(iter_sampled_frames(proxy, sample_fps=5.0, sync_offset_s=1.5))
    assert len(sampled) >= 9
    assert sampled[0].camera_time_s == 0.0
    assert abs(sampled[0].scene_time_s - 1.5) < 1e-4
    # Strictly increasing timestamps
    for prev, curr in zip(sampled, sampled[1:]):
        assert curr.camera_time_s > prev.camera_time_s


def test_http_range_streaming_206_head_416(tmp_path: Path) -> None:
    sample_file = tmp_path / "blob.bin"
    payload = bytes(range(256)) * 4  # 1024 bytes
    sample_file.write_bytes(payload)

    app = FastAPI()

    @app.api_route("/media", methods=["GET", "HEAD"])
    def serve(request: Request):
        return build_media_response(
            file_path=sample_file,
            media_type="application/octet-stream",
            range_header=request.headers.get("range"),
            method=request.method,
        )

    tc = TestClient(app)

    r_full = tc.get("/media")
    assert r_full.status_code == 200
    assert r_full.headers["accept-ranges"] == "bytes"
    assert r_full.content == payload

    r_part = tc.get("/media", headers={"Range": "bytes=10-29"})
    assert r_part.status_code == 206
    assert r_part.headers["content-range"] == "bytes 10-29/1024"
    assert r_part.headers["content-length"] == "20"
    assert r_part.content == payload[10:30]

    r_suffix = tc.get("/media", headers={"Range": "bytes=-16"})
    assert r_suffix.status_code == 206
    assert r_suffix.headers["content-range"] == "bytes 1008-1023/1024"
    assert r_suffix.content == payload[-16:]

    r_head = tc.head("/media", headers={"Range": "bytes=0-99"})
    assert r_head.status_code == 206
    assert r_head.headers["content-length"] == "100"
    assert r_head.content == b""

    r_bad = tc.get("/media", headers={"Range": "bytes=5000-6000"})
    assert r_bad.status_code == 416
