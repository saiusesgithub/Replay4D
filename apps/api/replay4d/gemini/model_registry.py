from __future__ import annotations

import re
from importlib.metadata import PackageNotFoundError, version
from typing import Any, Literal

from replay4d.models import GeminiModelInfo
from replay4d.storage import utc_now

_EXCLUDED_TOKENS = (
    "embedding",
    "embed",
    "imagen",
    "veo",
    "tts",
    "whisper",
    "aqa",
    "bison",
    "gecko",
    "robotics",
    "computer-use",
    "audio",
    "live",
    "transcribe",
)


def get_genai_sdk_version() -> str:
    try:
        return version("google-genai")
    except PackageNotFoundError:
        return "unknown"


def _normalize_model_id(name: str) -> str:
    cleaned = name.strip()
    if cleaned.startswith("models/"):
        cleaned = cleaned[len("models/") :]
    return cleaned


def _supports_generate_content(model: Any) -> bool:
    actions = getattr(model, "supported_actions", None)
    if actions is None:
        actions = getattr(model, "supported_generation_methods", None)
    if actions is None:
        return True
    action_list = [str(a).lower() for a in actions]
    return any("generatecontent" in a for a in action_list)


def _is_eligible_multimodal_gemini(model_id: str) -> bool:
    low = model_id.lower()
    if "gemini" not in low:
        return False
    return not any(tok in low for tok in _EXCLUDED_TOKENS)


def _extract_version_tuple(model_id: str) -> tuple[int, int]:
    match = re.search(r"gemini-(\d+)(?:\.(\d+))?", model_id.lower())
    if not match:
        return (0, 0)
    return (int(match.group(1)), int(match.group(2) or 0))


def _score_model(model_id: str, tier: Literal["interactive", "deep"]) -> tuple:
    low = model_id.lower()
    ver = _extract_version_tuple(low)
    is_stable = 0 if any(tok in low for tok in ("preview", "exp", "experimental")) else 1
    is_lite = 1 if "lite" in low else 0
    is_flash = 1 if "flash" in low else 0
    is_pro = 1 if "pro" in low else 0
    if tier == "interactive":
        # Prefer stable non-lite Flash, then newest version
        tier_match = 3 if (is_flash and not is_lite) else (2 if is_flash else (1 if is_pro else 0))
    else:
        tier_match = 3 if is_pro else (2 if (is_flash and not is_lite) else 1)
    is_dated = 1 if re.search(r"-\d{3,}", low) else 0
    return (is_stable, tier_match, ver[0], ver[1], -is_dated, -len(low))


def list_eligible_models(client: Any) -> list[str]:
    """Query client.models.list() and return eligible multimodal Gemini model IDs."""
    discovered: list[str] = []
    for model in client.models.list():
        raw_name = getattr(model, "name", None)
        if not raw_name:
            continue
        if not _supports_generate_content(model):
            continue
        model_id = _normalize_model_id(str(raw_name))
        if _is_eligible_multimodal_gemini(model_id):
            discovered.append(model_id)
    # Deduplicate preserving order
    return list(dict.fromkeys(discovered))


def discover_gemini_model(
    client: Any,
    override_model_id: str | None = None,
    tier: Literal["interactive", "deep"] = "interactive",
) -> GeminiModelInfo:
    """Dynamically select a verified available Gemini model via client.models.list()."""
    eligible = list_eligible_models(client)
    if not eligible:
        raise RuntimeError(
            "No eligible multimodal Gemini generateContent models were returned by client.models.list()."
        )

    if override_model_id and override_model_id.strip():
        target = _normalize_model_id(override_model_id)
        if target not in eligible:
            raise ValueError(
                f"Configured GEMINI_MODEL='{target}' was not found among available generateContent "
                f"models: {eligible[:12]}"
            )
        chosen = target
    else:
        chosen = max(eligible, key=lambda mid: _score_model(mid, tier))

    return GeminiModelInfo(
        model_id=chosen,
        sdk_version=get_genai_sdk_version(),
        discovered_at_iso=utc_now(),
    )
