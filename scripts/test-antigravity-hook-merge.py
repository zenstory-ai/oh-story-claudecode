#!/usr/bin/env python3
"""Behavior tests for the Antigravity named-group hook merger."""

from __future__ import annotations

import json
import tempfile
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from _test_helpers import REPO_ROOT, run_node, write_json

MERGER_PATH = REPO_ROOT / "skills/story-setup/scripts/merge-hooks.js"


def run_antigravity_merge(existing_path: Path, template_path: Path):
    return run_node(MERGER_PATH, "--host", "antigravity", existing_path, template_path)


def main() -> None:
    existing = {
        "user-checks": {"PreToolUse": [{"matcher": "run_command", "hooks": []}]},
        "oh-story": {"Stop": [{"type": "command", "command": "legacy"}]},
        "metadata": {"owner": "user"},
    }
    template = {"oh-story": {"PreInvocation": [{"type": "command", "command": "current"}]}}

    with tempfile.TemporaryDirectory(prefix="oh-story-antigravity-merge-") as directory:
        root = Path(directory)
        target = write_json(root / ".agents/hooks.json", existing)
        target.chmod(0o640)
        template_path = write_json(root / "template.json", template)

        proc = run_antigravity_merge(target, template_path)
        assert proc.returncode == 0, proc.stderr
        first_bytes = target.read_bytes()
        merged = json.loads(first_bytes.decode("utf-8"))
        assert merged["oh-story"] == template["oh-story"]
        assert merged["user-checks"] == existing["user-checks"]
        assert merged["metadata"] == existing["metadata"]
        assert target.stat().st_mode & 0o777 == 0o640

        proc_again = run_antigravity_merge(target, template_path)
        assert proc_again.returncode == 0, proc_again.stderr
        assert target.read_bytes() == first_bytes, "merge must be idempotent"

        bad_template = write_json(root / "bad-template.json", {"other": {}})
        bad_target = write_json(root / "bad-target.json", {})
        proc_bad = run_antigravity_merge(bad_target, bad_template)
        assert proc_bad.returncode != 0, "template without object-valued oh-story must fail"

    print("Antigravity hook merge tests passed.")


if __name__ == "__main__":
    main()
