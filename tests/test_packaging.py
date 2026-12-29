"""What people install: the layouts, the logo, HACS settings and release checks."""

import json
import os
import re
import struct
import subprocess
import sys
from pathlib import Path

import pytest
import yaml

ROOT = Path(__file__).parent.parent
COMPONENT = ROOT / "custom_components" / "intervals_training"
VERSION = json.loads((COMPONENT / "manifest.json").read_text())["version"]
WRONG_REPO = b"intervals-icu-homeassistant"
# This file names the wrong repo on purpose. Hidden folders are caches and working
# files, apart from .github.
SKIPPED = {"docs", "tests", "__pycache__"}


def card_types() -> set[str]:
    source = (COMPONENT / "frontend" / "intervals-cards.js").read_text()
    cards = source[source.index("const CARDS = [") :]
    return set(re.findall(r'type: "(intervals-[\w-]*card)"', cards))


def used_types(node) -> list[str]:
    """Every `custom:` card type anywhere in a layout."""
    if isinstance(node, dict):
        node = list(node.values())
    if isinstance(node, list):
        return [found for item in node for found in used_types(item)]
    if isinstance(node, str) and node.startswith("custom:"):
        return [node.removeprefix("custom:")]
    return []


@pytest.mark.parametrize("name", ["everything", "phone", "tablet"])
def test_dashboard_uses_cards_that_exist(name):
    layout = yaml.safe_load((ROOT / "dashboards" / f"{name}.yaml").read_text())

    used = used_types(layout)

    assert used
    assert set(used) <= card_types()


def test_workflows_parse():
    for name in ("tests", "validate", "release"):
        path = ROOT / ".github" / "workflows" / f"{name}.yml"
        assert yaml.safe_load(path.read_text())["jobs"], name


@pytest.mark.parametrize(("name", "size"), [("icon.png", 256), ("icon@2x.png", 512)])
def test_brand_image_is_square(name, size):
    header = (COMPONENT / "brand" / name).read_bytes()[:24]

    assert header[:8] == b"\x89PNG\r\n\x1a\n"
    assert struct.unpack(">II", header[16:24]) == (size, size)


def test_old_icon_and_dashboard_are_gone():
    assert not (COMPONENT / "icon.png").exists()
    assert not (ROOT / "example_dashboard.yaml").exists()


def test_hacs_settings():
    settings = json.loads((ROOT / "hacs.json").read_text())

    assert settings == {
        "name": "Intervals.icu",
        "homeassistant": "2026.3.0",
        "render_readme": True,
    }


def test_nothing_points_at_the_wrong_repository():
    wrong = []
    for folder, folders, files in os.walk(ROOT):
        folders[:] = [
            name
            for name in folders
            if name == ".github" or not (name in SKIPPED or name.startswith("."))
        ]
        wrong += [
            str(path.relative_to(ROOT))
            for path in (Path(folder, name) for name in files)
            if WRONG_REPO in path.read_bytes()
        ]

    assert wrong == []


def check_version(*args: str) -> subprocess.CompletedProcess:
    script = ROOT / "scripts" / "check_version.py"
    return subprocess.run(
        [sys.executable, script, *args], capture_output=True, text=True, check=False
    )


def test_release_tag_matches_manifest():
    assert check_version(VERSION).returncode == 0


@pytest.mark.parametrize("tag", [f"{VERSION}.1", f"v{VERSION}", ""])
def test_release_tag_differs_from_manifest(tag):
    result = check_version(tag)

    assert result.returncode == 1
    assert VERSION in result.stderr
