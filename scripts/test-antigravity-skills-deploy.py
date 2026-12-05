#!/usr/bin/env python3
"""Behavior tests for project-local Antigravity skill materialization."""

from __future__ import annotations

import os
import tempfile
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from _test_helpers import REPO_ROOT, node_eval, read_text, run_node, write_text

SCRIPT_PATH = REPO_ROOT / "skills/story-setup/scripts/deploy-antigravity-skills.js"


def load_known_skills() -> list[str]:
    return node_eval(
        "console.log(JSON.stringify(require(process.argv[1]).KNOWN_SKILLS))",
        SCRIPT_PATH,
        parse_json=True,
    )


def run_deploy(source: Path, dest: Path, *, migrate_symlink: bool = False):
    extra = ("--migrate-symlink",) if migrate_symlink else ()
    return run_node(SCRIPT_PATH, "--source", source, "--dest", dest, *extra)


def make_source(root: Path, known_skills: list[str]) -> Path:
    source = root / "source"
    for name in known_skills:
        write_text(source / name / "SKILL.md", f"---\nname: {name}\ndescription: fixture\n---\nnew\n")
    return source


def main() -> None:
    known_skills = load_known_skills()
    # The deployer materializes only the skills it names; a skill added under skills/
    # without updating KNOWN_SKILLS would silently never reach Antigravity projects.
    shipped = {path.parent.name for path in (REPO_ROOT / "skills").glob("*/SKILL.md")}
    assert set(known_skills) == shipped, (
        f"KNOWN_SKILLS drift: missing={sorted(shipped - set(known_skills))}, "
        f"stale={sorted(set(known_skills) - shipped)}"
    )

    with tempfile.TemporaryDirectory(prefix="oh-story-antigravity-skills-") as directory:
        root = Path(directory)
        source = make_source(root, known_skills)
        destination = root / "project/.agents/skills"
        write_text(destination / "story/SKILL.md", "old\n")
        write_text(destination / "user-skill/SKILL.md", "keep\n")
        outside = write_text(root / "outside.md", "do not touch\n")
        (destination / "story-cover").symlink_to(outside)

        proc = run_deploy(source, destination, migrate_symlink=False)
        assert proc.returncode == 0, proc.stderr
        assert proc.stdout.strip() == "materialized", proc.stdout
        assert not destination.is_symlink()
        assert read_text(destination / "user-skill/SKILL.md") == "keep\n"
        assert read_text(destination / "story/SKILL.md").endswith("new\n")
        assert read_text(outside) == "do not touch\n"

        linked_target = root / "shared-skills"
        write_text(linked_target / "user-skill/SKILL.md", "shared keep\n")
        linked = root / "linked-project/.agents/skills"
        linked.parent.mkdir(parents=True)
        linked.symlink_to(os.path.relpath(linked_target, linked.parent), target_is_directory=True)
        proc_reject = run_deploy(source, linked, migrate_symlink=False)
        assert proc_reject.returncode != 0, "symlink destination must require explicit migration"
        assert linked.is_symlink()
        assert not (linked_target / "story").exists()

        proc_migrate = run_deploy(source, linked, migrate_symlink=True)
        assert proc_migrate.returncode == 0, proc_migrate.stderr
        assert proc_migrate.stdout.strip() == "materialized", proc_migrate.stdout
        assert linked.is_dir() and not linked.is_symlink()
        assert read_text(linked / "user-skill/SKILL.md") == "shared keep\n"
        assert not (linked_target / "story").exists(), "migration must not write through the old symlink"

        proc_noop = run_deploy(linked, linked, migrate_symlink=False)
        assert proc_noop.returncode == 0, proc_noop.stderr
        assert proc_noop.stdout.strip() == "same-object no-op", proc_noop.stdout

        # --flag=value CLI syntax must be accepted
        eq_dest = root / "eq-project/.agents/skills"
        proc_eq = run_node(SCRIPT_PATH, f"--source={source}", f"--dest={eq_dest}")
        assert proc_eq.returncode == 0, proc_eq.stderr
        assert proc_eq.stdout.strip() == "materialized", proc_eq.stdout

        # Stale backup preservation: throwing DeployError must NOT delete an existing stale backup
        backup_probe = node_eval(
            "const fs = require('node:fs');"
            "const path = require('node:path');"
            "const { deploy, DeployError } = require(process.argv[1]);"
            "const source = process.argv[2], dest = process.argv[3];"
            "const backup = path.join(path.dirname(dest), path.basename(dest) + '.backup-' + process.pid);"
            "fs.mkdirSync(backup, { recursive: true });"
            "fs.writeFileSync(path.join(backup, 'sentinel.txt'), 'precious', 'utf8');"
            "let caught = null;"
            "try { deploy(source, dest); } catch (e) { caught = e; }"
            "if (!(caught instanceof DeployError) || !caught.message.includes('stale deployment backup exists')) {"
            "  console.error('unexpected error:', caught); process.exit(1);"
            "}"
            "if (fs.readFileSync(path.join(backup, 'sentinel.txt'), 'utf8') !== 'precious') {"
            "  console.error('stale backup was modified or deleted'); process.exit(1);"
            "}",
            SCRIPT_PATH,
            source,
            destination,
            expect=None,
        )
        assert backup_probe.returncode == 0, backup_probe.stderr

    print("Antigravity skill deployment tests passed.")


if __name__ == "__main__":
    main()
