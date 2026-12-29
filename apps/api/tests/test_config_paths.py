from __future__ import annotations

from pathlib import Path

import pytest

from replay4d.config import Settings, _default_repo_root


def test_relative_data_dir_resolves_against_repo_root(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.chdir(tmp_path)
    monkeypatch.setenv("DATA_DIR", "./data")
    monkeypatch.setenv("WEIGHTS_DIR", "./apps/api/weights")

    settings = Settings(_env_file=None)
    assert settings.data_dir == (_default_repo_root() / "data").resolve()
    assert settings.weights_dir == (_default_repo_root() / "apps" / "api" / "weights").resolve()


def test_absolute_data_dir_is_preserved(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    custom_data = tmp_path / "custom_data"
    monkeypatch.setenv("DATA_DIR", str(custom_data))

    settings = Settings(_env_file=None)
    assert settings.data_dir == custom_data.resolve()
