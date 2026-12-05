#!/usr/bin/env python3
"""Public-CLI regressions for the cross-platform plugin packaging guard."""

from __future__ import annotations

import json
import subprocess
import tempfile
from collections.abc import Callable
import sys
from pathlib import Path
from typing import Any, cast

sys.path.insert(0, str(Path(__file__).resolve().parent))
from _test_helpers import SCRIPTS_DIR, read_json, require, run_python, write_files, write_json, write_text

SCRIPT = SCRIPTS_DIR / "check-plugin-packaging.py"
SKILLS = (
    "browser-cdp",
    "story",
    "story-cover",
    "story-deslop",
    "story-import",
    "story-long-analyze",
    "story-long-scan",
    "story-long-write",
    "story-publish",
    "story-review",
    "story-setup",
    "story-short-analyze",
    "story-short-scan",
    "story-short-write",
)
COMPONENTS = ("skills", "agents", "hooks", "commands", "mcpServers", "lspServers")
VERSION = "9.8.7"


def make_fixture(root: Path) -> None:
    files: dict[str, Any] = {
        f"skills/{skill}/SKILL.md": f"---\nname: {skill}\ndescription: fixture\n---\n"
        for skill in SKILLS
    }
    files.update({
        "skills/story/VERSION": VERSION + "\n",
        ".claude-plugin/marketplace.json": {
            "name": "oh-story-skills",
            "metadata": {"version": VERSION},
            "plugins": [{"name": "oh-story", "source": "./", "version": VERSION}],
        },
        "marketplace.json": {
            "name": "oh-story-zcode",
            "plugins": [{"name": "oh-story", "source": "./", "version": VERSION}],
        },
        ".claude-plugin/plugin.json": {"name": "oh-story", "version": VERSION, "description": "fixture"},
        ".zcode-plugin/plugin.json": {
            "name": "oh-story",
            "version": VERSION,
            "skills": "skills",
            "commands": "commands",
            "hooks": "hooks.json",
        },
        "reasonix-plugin.json": {
            "apiVersion": "reasonix.io/plugin/v2",
            "name": "oh-story",
            "version": VERSION,
            "description": "fixture",
            "skills": "skills",
        },
    })
    write_files(root, files)


def run_cli(root: Path, *extra: str) -> subprocess.CompletedProcess[str]:
    return run_python(SCRIPT, "--root", root, "--json", *extra)


def json_report(result: subprocess.CompletedProcess[str]) -> dict[str, Any]:
    try:
        report = json.loads(result.stdout)
    except json.JSONDecodeError as exc:
        raise AssertionError(f"CLI did not emit JSON: {result.stdout!r}; {result.stderr!r}") from exc
    require(isinstance(report, dict), "JSON report must be an object")
    return cast(dict[str, Any], report)


def error_codes(report: dict[str, Any]) -> set[str]:
    errors = cast("list[Any] | None", report.get("errors"))
    require(isinstance(errors, list), "report errors must be a list")
    return {
        error["code"]
        for error in cast(list[Any], errors)
        if isinstance(error, dict) and isinstance(error.get("code"), str)
    }


def mutate_json(root: Path, relative: str, mutate: Callable[[dict[str, Any]], None]) -> None:
    path = root / relative
    value = read_json(path)
    require(isinstance(value, dict), "fixture JSON must be an object")
    mutate(value)
    write_json(path, value)


def json_mutation(relative: str, mutate: Callable[[dict[str, Any]], None]) -> Callable[[Path], None]:
    return lambda root: mutate_json(root, relative, mutate)


def assert_failure(label: str, relative: str, mutate: Callable[[Path], None], expected_code: str) -> None:
    with tempfile.TemporaryDirectory() as tmp:
        root = Path(tmp)
        make_fixture(root)
        mutate(root)
        result = run_cli(root)
        report = json_report(result)
        require(result.returncode == 1, f"{label}: expected exit 1, got {result.returncode}")
        require(report.get("ok") is False, f"{label}: failure report must set ok=false")
        require(expected_code in error_codes(report), f"{label}: expected {expected_code}, got {report['errors']}")
        paths = {
            error.get("path")
            for error in cast(list[Any], report["errors"])
            if isinstance(error, dict) and error.get("code") == expected_code
        }
        require(relative in paths, f"{label}: expected structured path {relative}, got {paths}")


def test_success() -> None:
    with tempfile.TemporaryDirectory() as tmp:
        root = Path(tmp)
        make_fixture(root)
        result = run_cli(root)
        report = json_report(result)
        require(result.returncode == 0, f"valid fixture failed: {report}")
        require(
            report == {"ok": True, "plugin": "oh-story", "version": VERSION, "skills": list(SKILLS), "errors": []},
            f"unexpected success report: {report}",
        )


def test_catalog_mutations() -> None:
    for relative, wrong_name in (
        (".claude-plugin/marketplace.json", "oh-story-zcode"),
        ("marketplace.json", "oh-story-skills"),
    ):
        cases: list[tuple[str, Callable[[dict[str, Any]], None], str]] = [
            ("catalog identity", lambda d, n=wrong_name: d.update(name=n), "catalog-name"),
            ("entry identity", lambda d: d["plugins"][0].update(name="story"), "catalog-entry-name"),
            ("entry version", lambda d: d["plugins"][0].update(version="1.0.0"), "catalog-entry-version"),
            ("entry source", lambda d: d["plugins"][0].update(source="./skills"), "catalog-entry-source"),
            ("entry count", lambda d: d["plugins"].append(dict(d["plugins"][0])), "catalog-entry-count"),
            ("disables native manifest authority", lambda d: d["plugins"][0].update(strict=False), "catalog-entry-strict"),
        ]
        for label, mut, code in cases:
            assert_failure(f"{relative} {label}", relative, json_mutation(relative, mut), code)
        for component in COMPONENTS:
            assert_failure(
                f"{relative} filters {component}",
                relative,
                json_mutation(relative, lambda d, k=component: d["plugins"][0].update({k: "filtered"})),
                "catalog-entry-components",
            )


def test_native_and_version_mutations() -> None:
    for relative in (".claude-plugin/plugin.json", ".zcode-plugin/plugin.json", "reasonix-plugin.json"):
        assert_failure(f"{relative} identity", relative, json_mutation(relative, lambda d: d.update(name="other")), "native-plugin-name")
        assert_failure(f"{relative} version", relative, json_mutation(relative, lambda d: d.update(version="1.0.0")), "native-plugin-version")

    json_cases: list[tuple[str, str, Callable[[dict[str, Any]], None], str]] = [
        ("Reasonix apiVersion missing", "reasonix-plugin.json", lambda d: d.pop("apiVersion", None), "reasonix-api-version"),
        ("Reasonix apiVersion wrong", "reasonix-plugin.json", lambda d: d.update(apiVersion="reasonix.io/plugin/v1"), "reasonix-api-version"),
        ("Reasonix skills root", "reasonix-plugin.json", lambda d: d.update(skills="./skills/story"), "reasonix-skills-root"),
        ("Reasonix description", "reasonix-plugin.json", lambda d: d.update(description=""), "reasonix-description"),
        ("Claude metadata version", ".claude-plugin/marketplace.json", lambda d: d["metadata"].update(version="1.0.0"), "catalog-metadata-version"),
        ("ZCode skills root", ".zcode-plugin/plugin.json", lambda d: d.update(skills="./skills/story"), "zcode-skills-root"),
    ]
    for label, relative, mut, code in json_cases:
        assert_failure(label, relative, json_mutation(relative, mut), code)

    assert_failure(
        "VERSION drift",
        ".claude-plugin/marketplace.json",
        lambda root: write_text(root / "skills/story/VERSION", "1.0.0\n"),
        "catalog-entry-version",
    )
    for component in COMPONENTS:
        assert_failure(
            f"Claude native overrides {component}",
            ".claude-plugin/plugin.json",
            json_mutation(".claude-plugin/plugin.json", lambda d, k=component: d.update({k: "filtered"})),
            "claude-component-override",
        )


def test_missing_malformed_and_skill_inventory() -> None:
    for relative in (".claude-plugin/plugin.json", ".zcode-plugin/plugin.json", "reasonix-plugin.json"):
        assert_failure(f"missing native manifest {relative}", relative, lambda r, p=relative: (r / p).unlink(), "missing-artifact")
    for relative in (
        "marketplace.json",
        ".claude-plugin/marketplace.json",
        ".claude-plugin/plugin.json",
        ".zcode-plugin/plugin.json",
        "reasonix-plugin.json",
    ):
        assert_failure(f"malformed JSON {relative}", relative, lambda r, p=relative: write_text(r / p, "{broken"), "malformed-json")
    assert_failure("missing root skill", "skills", lambda r: (r / "skills/story-cover/SKILL.md").unlink(), "root-skills")


def test_invalid_usage() -> None:
    result = run_python(SCRIPT, "--not-an-option")
    require(result.returncode == 2, f"invalid usage must exit 2, got {result.returncode}")


def main() -> int:
    test_success()
    test_catalog_mutations()
    test_native_and_version_mutations()
    test_missing_malformed_and_skill_inventory()
    test_invalid_usage()
    print("plugin packaging CLI tests passed")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
