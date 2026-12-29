"""Check that a release tag matches the version in the manifest."""

import json
import sys
from pathlib import Path

MANIFEST = Path(__file__).parents[1] / "custom_components/intervals_training/manifest.json"


def main(args: list[str]) -> int:
    if len(args) != 1:
        print("Usage: check_version.py TAG", file=sys.stderr)
        return 2
    version = json.loads(MANIFEST.read_text())["version"]
    if args[0] != version:
        print(f"Tag {args[0]!r} is not the version {version}", file=sys.stderr)
        return 1
    print(f"Tag matches version {version}")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
