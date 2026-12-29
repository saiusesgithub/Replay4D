from __future__ import annotations

import hashlib
import os
import tempfile
import urllib.request
from dataclasses import dataclass
from pathlib import Path

from replay4d.config import get_settings


@dataclass(frozen=True)
class WeightSpec:
    backend_name: str
    filename: str
    url: str
    license_name: str
    source_repo: str
    notes: str


WEIGHT_REGISTRY: dict[str, WeightSpec] = {
    "yolox_onnx": WeightSpec(
        backend_name="yolox_onnx",
        filename="yolox_s.onnx",
        url="https://github.com/Megvii-BaseDetection/YOLOX/releases/download/0.1.1rc0/yolox_s.onnx",
        license_name="Apache-2.0",
        source_repo="https://github.com/Megvii-BaseDetection/YOLOX",
        notes=(
            "Official Megvii YOLOX-s ONNX model pretrained on COCO-80 (640x640 input, "
            "unnormalized float32 BGR [0, 255] CHW). Repository and weights are released under Apache-2.0."
        ),
    ),
}


def compute_sha256(path: Path) -> str:
    hasher = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b""):
            hasher.update(chunk)
    return hasher.hexdigest()


def ensure_weights(backend_name: str = "yolox_onnx", download_if_missing: bool = True) -> Path:
    """Resolve local path for licensed ONNX weights, downloading atomically if absent."""
    settings = get_settings()
    if backend_name == "yolox_onnx" and settings.yolox_weights_path is not None:
        explicit = Path(settings.yolox_weights_path).expanduser().resolve()
        if explicit.is_file():
            return explicit
        raise FileNotFoundError(f"Configured YOLOX_WEIGHTS_PATH does not exist: {explicit}")

    spec = WEIGHT_REGISTRY.get(backend_name)
    if spec is None:
        raise ValueError(
            f"Unknown detector backend '{backend_name}'. Available: {sorted(WEIGHT_REGISTRY.keys())}"
        )

    target_dir = Path(settings.weights_dir).resolve()
    target_path = target_dir / spec.filename
    if target_path.is_file() and target_path.stat().st_size > 1_000_000:
        return target_path

    if not download_if_missing:
        raise FileNotFoundError(
            f"Weights for '{backend_name}' not found at {target_path}. "
            f"Download from {spec.url} ({spec.license_name})."
        )

    target_dir.mkdir(parents=True, exist_ok=True)
    fd, tmp_name = tempfile.mkstemp(dir=target_dir, prefix=f".{spec.filename}.", suffix=".part")
    os.close(fd)
    tmp_path = Path(tmp_name)
    try:
        req = urllib.request.Request(
            spec.url,
            headers={"User-Agent": "Replay4D-Backend/0.1 (Apache-2.0 YOLOX weight fetch)"},
        )
        with urllib.request.urlopen(req, timeout=180) as response, tmp_path.open("wb") as out:
            while True:
                chunk = response.read(512 * 1024)
                if not chunk:
                    break
                out.write(chunk)
        if tmp_path.stat().st_size < 1_000_000:
            raise RuntimeError(
                f"Downloaded weight file from {spec.url} is unexpectedly small "
                f"({tmp_path.stat().st_size} bytes)."
            )
        os.replace(tmp_path, target_path)
    except Exception:
        try:
            tmp_path.unlink(missing_ok=True)
        except OSError:
            pass
        raise

    return target_path
