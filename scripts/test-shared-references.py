#!/usr/bin/env python3
"""Regression tests for explicit reference governance and consumer reachability."""

from __future__ import annotations

import subprocess
import tempfile
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from _test_helpers import SCRIPTS_DIR, read_text, run_cmd, run_python, write_files, write_json, write_text

CHECKER = SCRIPTS_DIR / "shared-references.py"
LINT_REPO = SCRIPTS_DIR / "lint-repo.py"


def ref_manifest(
    root: Path,
    groups: list[dict[str, object]],
    *,
    tree_groups: list[dict[str, object]] | None = None,
    derived_groups: object = None,
) -> Path:
    doc: dict[str, object] = {"version": 1, "groups": groups}
    if tree_groups is not None:
        doc["tree_groups"] = tree_groups
    if derived_groups is not None:
        doc["derived_groups"] = derived_groups
    return write_json(root / "shared-references.json", doc)


def default_manifest(root: Path) -> Path:
    return ref_manifest(
        root,
        [{"name": "aliased-copy", "source": "skills/a/references/guide.md", "targets": ["skills/b/references/b-guide.md"]}],
        tree_groups=[{"name": "cards", "source": "skills/a/references/cards", "targets": ["skills/c/references/cards"], "files": ["one.md"]}],
    )


def runtime_manifest(
    root: Path,
    groups: list[dict[str, object]],
    tree_groups: list[dict[str, object]] | None = None,
) -> Path:
    return write_json(
        root / "shared-assets.json",
        {"version": 1, "groups": groups, "tree_groups": tree_groups or []},
    )


def run_ref(
    command: str,
    root: Path,
    manifest_path: Path,
    runtime_path: Path | None = None,
) -> subprocess.CompletedProcess[str]:
    args: list[object] = [command, "--root", root, "--manifest", manifest_path]
    if runtime_path is not None:
        args.extend(["--runtime-manifest", runtime_path])
    return run_python(CHECKER, *args)


def write_default_refs(root: Path) -> Path:
    write_files(
        root,
        {
            "skills/a/references/guide.md": "guide\n",
            "skills/b/references/b-guide.md": "guide\n",
            "skills/a/references/cards/one.md": "card\n",
            "skills/c/references/cards/one.md": "card\n",
        },
    )
    return default_manifest(root)


def test_reference_manifest() -> None:
    with tempfile.TemporaryDirectory() as tmp:
        root = Path(tmp)
        config = write_default_refs(root)

        result = run_ref("check", root, config)
        assert result.returncode == 0, result.stdout + result.stderr

        write_text(root / "skills/b/references/b-guide.md", "drift\n")
        result = run_ref("check", root, config)
        assert result.returncode == 1 and "DRIFT" in result.stdout
        assert run_ref("sync", root, config).returncode == 0
        assert read_text(root / "skills/b/references/b-guide.md") == "guide\n"

        write_text(root / "skills/d/references/unmanaged.md", "guide\n")
        result = run_ref("check", root, config)
        assert result.returncode == 1
        assert "UNMANAGED EXACT REFERENCE COPY" in result.stdout

        write_text(root / "skills/a/references/cards/two.md", "new card\n")
        result = run_ref("check", root, config)
        assert result.returncode == 2
        assert "undeclared source files: two.md" in result.stderr


def test_cross_manifest_ownership() -> None:
    with tempfile.TemporaryDirectory() as tmp:
        root = Path(tmp)
        references = write_default_refs(root)

        runtime = runtime_manifest(
            root, [{"name": "runtime-only", "source": "skills/a/scripts/tool.js", "targets": ["skills/b/scripts/tool.js"]}]
        )
        result = run_ref("check", root, references, runtime)
        assert result.returncode == 0, result.stdout + result.stderr

        for name, source, target in (
            ("duplicate-source", "skills/a/references/guide.md", "skills/z/references/runtime-target.md"),
            ("duplicate-target", "skills/z/references/runtime-source.md", "skills/b/references/b-guide.md"),
            ("reference-tree-target", "skills/z/references/runtime-source.md", "skills/c/references/cards/one.md"),
        ):
            runtime = runtime_manifest(root, [{"name": name, "source": source, "targets": [target]}])
            result = run_ref("check", root, references, runtime)
            assert result.returncode == 2, result.stdout + result.stderr
            assert "runtime manifest cannot manage Markdown" in result.stderr
            normalized_stderr = result.stderr.replace("\\", "/")
            assert source in normalized_stderr or target in normalized_stderr
            assert name in result.stderr

        runtime = runtime_manifest(
            root,
            [],
            [{"name": "runtime-tree", "source": "skills/z/references/cards", "targets": ["skills/c/references/cards"], "files": ["one.md"]}],
        )
        result = run_ref("check", root, references, runtime)
        assert result.returncode == 2, result.stdout + result.stderr
        assert "runtime manifest cannot manage Markdown" in result.stderr
        assert "skills/z/references/cards/one.md" in result.stderr.replace("\\", "/")
        assert "runtime-tree:one.md" in result.stderr

        # A neighboring runtime manifest is ignored unless explicitly selected.
        runtime_manifest(
            root,
            [{"name": "implicit-conflict", "source": "skills/a/references/guide.md", "targets": ["skills/z/references/runtime-target.md"]}],
        )
        result = run_ref("check", root, references)
        assert result.returncode == 0, result.stdout + result.stderr


def test_manifest_domains() -> None:
    with tempfile.TemporaryDirectory() as tmp:
        root = Path(tmp)
        write_files(root, {"skills/a/references/guide.MD": "guide\n", "skills/b/references/guide.mDx": "guide\n"})
        references = ref_manifest(
            root,
            [{"name": "markdown-case-insensitive", "source": "skills/a/references/guide.MD", "targets": ["skills/b/references/guide.mDx"]}],
        )
        allowed = run_ref("check", root, references)
        assert allowed.returncode == 0, allowed.stdout + allowed.stderr

        for name, source_name, target_name in (
            ("non-markdown-source", "skills/a/references/guide.js", "skills/b/references/guide.md"),
            ("non-markdown-target", "skills/a/references/guide.md", "skills/b/references/guide.txt"),
        ):
            write_files(root, {source_name: "guide\n", target_name: "guide\n"})
            ref_manifest(root, [{"name": name, "source": source_name, "targets": [target_name]}])
            rejected = run_ref("check", root, references)
            assert rejected.returncode == 2, rejected.stdout + rejected.stderr
            assert "reference manifest may manage only Markdown" in rejected.stderr

        write_files(root, {"skills/a/references/cards/data.JSON": "{}\n", "skills/b/references/cards/data.JSON": "{}\n"})
        ref_manifest(
            root,
            [],
            tree_groups=[{"name": "non-markdown-tree-file", "source": "skills/a/references/cards", "targets": ["skills/b/references/cards"], "files": ["data.JSON"]}],
        )
        rejected = run_ref("check", root, references)
        assert rejected.returncode == 2, rejected.stdout + rejected.stderr
        assert "reference manifest may manage only Markdown" in rejected.stderr
        assert "non-markdown-tree-file:data.JSON" in rejected.stderr

    with tempfile.TemporaryDirectory() as tmp:
        root = Path(tmp)
        write_files(root, {"skills/a/references/guide.md": "reference\n", "skills/b/references/guide.md": "reference\n"})
        references = ref_manifest(
            root, [{"name": "reference", "source": "skills/a/references/guide.md", "targets": ["skills/b/references/guide.md"]}]
        )

        for filename in ("story_hook_core.js", "runtime_helper.PY"):
            source = root / "skills/runtime/references" / filename
            target = root / "skills/runtime/references/runtime-shadow" / filename
            write_text(source, f"runtime {filename}\n")
            write_text(target, f"runtime {filename}\n")
            runtime = runtime_manifest(
                root, [{"name": filename, "source": source.relative_to(root).as_posix(), "targets": [target.relative_to(root).as_posix()]}]
            )
            allowed = run_ref("check", root, references, runtime)
            assert allowed.returncode == 0, allowed.stdout + allowed.stderr

        markdown_source = root / "skills/runtime/references/long-format.MD"
        markdown_target = root / "skills/runtime/references/runtime-shadow/long-format.MD"
        write_text(markdown_source, "runtime-invalid markdown\n")
        write_text(markdown_target, "runtime-invalid markdown\n")
        runtime = runtime_manifest(
            root,
            [{"name": "markdown-runtime", "source": markdown_source.relative_to(root).as_posix(), "targets": [markdown_target.relative_to(root).as_posix()]}],
        )
        rejected = run_ref("check", root, references, runtime)
        assert rejected.returncode == 2, rejected.stdout + rejected.stderr
        assert "runtime manifest cannot manage Markdown" in rejected.stderr


def test_tree_file_symlink_cannot_escape_root() -> None:
    for manifest_kind in ("reference", "runtime"):
        for escaped_role in ("source", "target"):
            with tempfile.TemporaryDirectory() as tmp, tempfile.TemporaryDirectory() as outside:
                root = Path(tmp)
                outside_file = write_text(Path(outside) / "one.md", "outside\n")

                subdir = "references" if manifest_kind == "reference" else "scripts"
                source_dir = root / f"skills/a/{subdir}/cards"
                target_dir = root / f"skills/b/{subdir}/cards"
                write_text(source_dir / "one.md", "source\n")
                write_text(target_dir / "one.md", "target\n")
                escaped = (source_dir if escaped_role == "source" else target_dir) / "one.md"
                escaped.unlink()
                try:
                    escaped.symlink_to(outside_file)
                except (NotImplementedError, OSError):
                    # Symlink creation may be unavailable on Windows.
                    return

                tree_name = f"{manifest_kind}-{escaped_role}-escape"
                tree: dict[str, object] = {
                    "name": tree_name,
                    "source": str(source_dir.relative_to(root)),
                    "targets": [str(target_dir.relative_to(root))],
                    "files": ["one.md"],
                }
                if manifest_kind == "reference":
                    references = ref_manifest(root, [], tree_groups=[tree])
                    runtime = None
                else:
                    write_files(root, {"skills/r/references/guide.md": "reference\n", "skills/s/references/guide.md": "reference\n"})
                    references = ref_manifest(
                        root, [{"name": "reference-only", "source": "skills/r/references/guide.md", "targets": ["skills/s/references/guide.md"]}]
                    )
                    runtime = runtime_manifest(root, [], [tree])

                for command in ("check", "sync"):
                    result = run_ref(command, root, references, runtime)
                    assert result.returncode == 2, result.stdout + result.stderr
                    assert "escapes repository root" in result.stderr
                    assert tree_name in result.stderr
                    assert read_text(outside_file) == "outside\n"


def test_undeclared_reference_symlink_cannot_escape_root() -> None:
    for scan_mode in ("fallback", "git"):
        with tempfile.TemporaryDirectory() as tmp, tempfile.TemporaryDirectory() as outside:
            root = Path(tmp)
            outside_file = Path(outside) / "canary.md"
            canary = b"outside canary must remain unchanged\n"
            outside_file.write_bytes(canary)

            write_files(root, {"skills/a/references/guide.md": "source\n", "skills/b/references/guide.md": "source\n"})
            references = ref_manifest(
                root, [{"name": "declared", "source": "skills/a/references/guide.md", "targets": ["skills/b/references/guide.md"]}]
            )
            escaped = root / "skills/undeclared/references/escape.md"
            escaped.parent.mkdir(parents=True)
            try:
                escaped.symlink_to(outside_file)
            except (NotImplementedError, OSError):
                return

            if scan_mode == "git":
                initialized = run_cmd(["git", "init", "--quiet"], cwd=root)
                assert initialized.returncode == 0, initialized.stderr

            result = run_ref("check", root, references)
            assert result.returncode == 2, result.stdout + result.stderr
            for expected in ("MANIFEST ERROR:", "discovered reference", "escapes repository root"):
                assert expected in result.stderr
            assert "skills/undeclared/references/escape.md" in result.stderr.replace("\\", "/")
            assert "Traceback" not in result.stderr
            assert outside_file.read_bytes() == canary


def test_agent_reference_reachability() -> None:
    with tempfile.TemporaryDirectory() as tmp:
        root = Path(tmp)
        base = root / "skills/story-setup/references"
        write_files(
            base,
            {
                "templates/agents/story-architect.md": (
                    "read story-setup/references/agent-references/agent-reference-profiles.md\n"
                ),
                "agent-references/agent-reference-profiles.md": """# Profile contract

## Common
| file | condition |
|---|---|
| [index.md](index.md) | always |

## Long profile
| file | condition |
|---|---|
| [long-guide.md](long-guide.md) | long |

## Short profile
| file | condition |
|---|---|
| [short-guide.md](short-guide.md) | short |
""",
                "agent-references/index.md": "[detail](details/detail.md)\n",
                "agent-references/details/detail.md": "reachable\n",
                "agent-references/long-guide.md": "long\n",
                "agent-references/short-guide.md": "short\n",
            },
        )
        run_lint = lambda: run_python(LINT_REPO, "--only", "agent-refs", "--root", root)
        result = run_lint()
        assert result.returncode == 0, result.stdout + result.stderr

        # Check prefixes through the public CLI against deployed templates.
        write_text(base / "agent-references/genre-prose-cards/都市.md", "card\n")
        write_text(base / "agent-references/index.md", "[detail](details/detail.md)\n[card](genre-prose-cards/都市.md)\n")
        writer = base / "templates/agents/narrative-writer.md"
        canonical = "story-setup/references/agent-references/"
        valid = [
            "读 正文.md 和 设定/角色/{name}.md，不读 my-index.md。项目研究记录在 research/index.md。",
            f"读 `{canonical}index.md` 与 `{canonical}details/detail.md`。",
            f"[index.md]({canonical}index.md#规则)",
            f"{{项目根}}/.claude/skills/{canonical}index.md",
            f"读 `{canonical}genre-prose-cards/{{题材}}.md`。",
            f"{{项目根}}/.claude/skills/{canonical}{{文件名}}",
            "[index.md](https://example.invalid/index.md) 和 https://example.invalid/index.md",
            "See https://example.invalid/agent-references/external-only.md",
            "[index.md](https://example.invalid/agent-references/external-only.md)",
        ]
        for snippet in valid:
            write_text(writer, "# Writer\n" + snippet + "\n")
            result = run_lint()
            assert result.returncode == 0, (snippet, result.stdout, result.stderr)

        for snippet, line in [
            ("读 `index.md`。", 2),
            ("读 `references/index.md`。", 2),
            ("读 `./index.md`。", 2),
            ("读 `../references/index.md`。", 2),
            ("读 `references/details/detail.md`。", 2),
            ("参照（index.md）。", 2),
            ("`agent-references/index.md`", 2),
            ("`references/agent-references/index.md`", 2),
            ("Read('details/detail.md')", 2),
            ("```text\nindex.md\n```", 3),
            ("读 genre-prose-cards/{题材}.md", 2),
            ("读 genre-styles/{题材}.md", 2),
            ("[索引](index.md)", 2),
        ]:
            write_text(writer, "# Writer\n" + snippet + "\n")
            result = run_lint()
            assert result.returncode == 1, (snippet, result.stdout, result.stderr)
            assert "INVALID AGENT REFERENCE PREFIX" in result.stdout, result.stdout
            assert f"templates/agents/narrative-writer.md:{line}:" in result.stdout.replace("\\", "/"), result.stdout
            assert canonical in result.stdout, result.stdout

        write_text(writer, f"read {canonical}missing.md\n")
        result = run_lint()
        assert result.returncode == 1, result.stdout + result.stderr
        assert "MISSING DEPLOYED AGENT REFERENCES" in result.stdout, result.stdout
        writer.unlink()

        write_text(base / "agent-references/orphan.md", "orphan\n")
        result = run_lint()
        assert result.returncode == 1
        assert "orphan.md" in result.stdout


def test_derived_groups_validation() -> None:
    with tempfile.TemporaryDirectory() as tmp:
        root = Path(tmp)
        write_files(
            root,
            {
                "skills/a/references/guide.md": "guide\n",
                "skills/b/references/guide.md": "guide\n",
                "skills/a/references/derived.md": "source variant\n",
                "skills/b/references/derived.md": "consumer variant\n",
            },
        )
        exact = [{"name": "exact", "source": "skills/a/references/guide.md", "targets": ["skills/b/references/guide.md"]}]

        def check_derived(group: dict[str, object]) -> subprocess.CompletedProcess[str]:
            cfg = ref_manifest(root, exact, derived_groups=[group])
            return run_ref("check", root, cfg)

        ok = check_derived({
            "name": "derived-pair",
            "reason": "Intentional consumer edits.",
            "members": ["skills/a/references/derived.md", "skills/b/references/derived.md"],
        })
        assert ok.returncode == 0, ok.stdout + ok.stderr

        # Empty reason, escaping root, overlap with managed group, missing member file
        for group, rc, stream, expected in (
            (
                {"name": "derived-empty-reason", "reason": "   ", "members": ["skills/a/references/derived.md", "skills/b/references/derived.md"]},
                2, "stderr", "reason must be a non-empty string",
            ),
            (
                {"name": "derived-escape", "reason": "Escape test", "members": ["skills/a/references/derived.md", "../outside.md"]},
                2, "stderr", "escapes repository root",
            ),
            (
                {"name": "derived-overlap", "reason": "Overlap test", "members": ["skills/a/references/guide.md", "skills/b/references/derived.md"]},
                2, "stderr", "overlaps with managed group",
            ),
            (
                {"name": "derived-missing", "reason": "Missing file test", "members": ["skills/a/references/derived.md", "skills/b/references/missing.md"]},
                1, "stdout", "MISSING DERIVED MEMBER",
            ),
        ):
            res = check_derived(group)
            assert res.returncode == rc and expected in getattr(res, stream), res.stdout + res.stderr


def main() -> int:
    test_reference_manifest()
    test_cross_manifest_ownership()
    test_manifest_domains()
    test_tree_file_symlink_cannot_escape_root()
    test_undeclared_reference_symlink_cannot_escape_root()
    test_derived_groups_validation()
    test_agent_reference_reachability()
    print("PASS: shared reference manifest and deployed consumer guards")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
