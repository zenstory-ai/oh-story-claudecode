#!/usr/bin/env python3
"""Generate ZCode plugin-agent Markdown from canonical Claude agent templates."""

from __future__ import annotations

import argparse
import os
import re
import shutil
import tempfile
from pathlib import Path


REPO_ROOT = Path(__file__).resolve().parents[1]
TOOL_ORDER = ("Read", "Glob", "Grep", "Write", "Edit", "Bash")
ZCODE_TOOLS = frozenset(TOOL_ORDER)
SUPPORTED_TOOLS = ZCODE_TOOLS | {"NotebookEdit", "PowerShell"}
CAPABILITY_FIELDS = frozenset({"tools", "disallowedTools"})
CAPABILITY_NAME_RE = re.compile(r"[A-Za-z][A-Za-z0-9_-]*")
CLAUDE_MODEL_ALIASES = frozenset({"opus", "sonnet", "haiku"})
SAFE_NAME_RE = re.compile(r"[A-Za-z0-9][A-Za-z0-9_-]*")


def parse_frontmatter(text: str) -> tuple[dict[str, str], str]:
    if not text.startswith("---\n"):
        raise ValueError("missing frontmatter")
    end = text.find("\n---\n", 4)
    if end < 0:
        raise ValueError("unterminated frontmatter")
    raw = text[4:end]
    body = text[end + len("\n---\n") :].lstrip()
    data: dict[str, str] = {}
    lines = raw.splitlines()
    i = 0
    while i < len(lines):
        line = lines[i]
        if not line.strip() or line.lstrip().startswith("#"):
            i += 1
            continue
        m = re.match(r"^([A-Za-z_][A-Za-z0-9_-]*):(?:\s*(.*))?$", line)
        if not m:
            i += 1
            continue
        key, value = m.group(1), (m.group(2) or "").rstrip()
        if value == "|":
            block: list[str] = []
            i += 1
            while i < len(lines):
                nxt = lines[i]
                if nxt and not nxt.startswith((" ", "\t")):
                    break
                block.append(nxt[2:] if nxt.startswith("  ") else nxt.lstrip())
                i += 1
            data[key] = "\n".join(block).strip()
            continue
        normalized = value.strip()
        data[key] = normalized if key in CAPABILITY_FIELDS else normalized.strip('"').strip("'")
        i += 1
    return data, body


def parse_tool_list(value: str, field: str) -> set[str]:
    if not value:
        raise ValueError(f"{field}: empty or block-style capability declarations are unsupported")
    match = re.fullmatch(r"\[\s*(.*?)\s*\]", value)
    if not match:
        raise ValueError(f"{field}: expected an inline list like [Read, Glob]")
    inner = match.group(1)
    if not inner.strip():
        return set()
    parsed: set[str] = set()
    for raw_item in inner.split(","):
        item = raw_item.strip()
        if not item:
            raise ValueError(f"{field}: empty capability-list item")
        if item[0] in {'"', "'"}:
            quote = item[0]
            if len(item) < 2 or item[-1] != quote or quote in item[1:-1]:
                raise ValueError(f"{field}: malformed quoted capability {item!r}")
            item = item[1:-1]
        elif '"' in item or "'" in item:
            raise ValueError(f"{field}: malformed quoted capability {item!r}")
        if CAPABILITY_NAME_RE.fullmatch(item) is None:
            raise ValueError(f"{field}: invalid capability name {item!r}")
        if item not in SUPPORTED_TOOLS:
            raise ValueError(f"{field}: unsupported capability {item!r}")
        parsed.add(item)
    return parsed


def publish_rendered(rendered: dict[str, str], dst_dir: Path, *, pattern: str = "*.md") -> list[Path]:
    if dst_dir.is_symlink():
        raise ValueError(f"destination directory must not be a symlink: {dst_dir}")
    if dst_dir.exists() and not dst_dir.is_dir():
        raise ValueError(f"destination is not a directory: {dst_dir}")
    dst_dir.mkdir(parents=True, exist_ok=True)
    staging = Path(tempfile.mkdtemp(prefix=f".{dst_dir.name}.staging-", dir=dst_dir.parent))
    backup = Path(tempfile.mkdtemp(prefix=f".{dst_dir.name}.backup-", dir=dst_dir.parent))
    try:
        for filename, output in rendered.items():
            with (staging / filename).open("w", encoding="utf-8", newline="\n") as handle:
                handle.write(output)
        existing = sorted(dst_dir.glob(pattern))
        for path in existing:
            if path.is_dir() and not path.is_symlink():
                raise IsADirectoryError(f"generated target is a directory: {path}")
            if path.is_symlink():
                (backup / path.name).symlink_to(os.readlink(path))
            else:
                shutil.copy2(path, backup / path.name)
        try:
            for filename in rendered:
                os.replace(staging / filename, dst_dir / filename)
            for stale in existing:
                if stale.name not in rendered:
                    stale.unlink()
        except BaseException:
            restore_names = {path.name for path in backup.iterdir()}
            for current in list(dst_dir.glob(pattern)):
                if current.is_dir() and not current.is_symlink():
                    continue
                if current.name in restore_names:
                    continue
                try:
                    current.unlink()
                except OSError:
                    pass
            for original in backup.iterdir():
                target = dst_dir / original.name
                try:
                    if original.is_symlink():
                        if target.is_symlink() or target.exists():
                            target.unlink()
                        target.symlink_to(os.readlink(original))
                    else:
                        shutil.copy2(original, target)
                except OSError:
                    pass
            raise
        return [dst_dir / filename for filename in rendered]
    finally:
        shutil.rmtree(staging, ignore_errors=True)
        shutil.rmtree(backup, ignore_errors=True)


def ordered_tools(values: set[str]) -> list[str]:
    unsupported = values - ZCODE_TOOLS
    if unsupported:
        raise ValueError(f"unsupported ZCode capabilities: {sorted(unsupported)}")
    return [tool for tool in TOOL_ORDER if tool in values]


def inline_list(values: list[str]) -> str:
    return "[" + ", ".join(values) + "]"


def block_scalar(value: str) -> list[str]:
    return ["description: |", *(f"  {line}" for line in value.splitlines())]


def adapt_body(body: str, name: str) -> str:
    adapted = body.replace(".claude/skills/", ".zcode/skills/")
    adapted = adapted.replace("当前 Claude 部署", "当前 ZCode 部署")
    adapted = adapted.replace("Claude Code subagent", "ZCode subagent")
    adapted = re.sub(
        r"(?<![A-Za-z0-9_])/(story(?:-[a-z0-9]+)*)",
        lambda match: "$" + match.group(1),
        adapted,
    )
    adapted = re.sub(
        r'`Agent\(subagent_type: "([A-Za-z0-9_-]+)"\)`',
        lambda match: f"ZCode 子代理 `{match.group(1)}`",
        adapted,
    )
    if name == "chapter-extractor":
        adapted = (
            adapted.rstrip()
            + "\n\n> ZCode 权限边界：本宿主不提供 Claude inline hook 的 per-agent 写入强隔离。"
            + "你仍只能 Write/Edit 调用方指定的单个 `_analysis_cache/输入-{批次ID}.md`，"
            + "不得写改其他路径；调用方必须复核回执与产物路径。\n"
        )
    return adapted.rstrip() + "\n"


def render_file(source: Path) -> tuple[str, str]:
    meta, body = parse_frontmatter(source.read_text(encoding="utf-8"))
    name = meta.get("name", "").strip()
    if not name:
        raise ValueError(f"{source}: missing required name")
    if name != source.stem or SAFE_NAME_RE.fullmatch(name) is None:
        raise ValueError(
            f"{source}: agent name {name!r} must match its safe filename stem {source.stem!r}"
        )
    description = meta.get("description", "").strip()
    if not description:
        raise ValueError(f"{source}: missing required description")
    if "tools" not in meta:
        raise ValueError(f"{source}: missing required tools whitelist")
    declared = parse_tool_list(meta["tools"], "tools")
    denied = (
        parse_tool_list(meta["disallowedTools"], "disallowedTools")
        if "disallowedTools" in meta
        else set()
    )
    effective = declared - denied
    tools = ordered_tools(effective)
    denied_tools = ordered_tools(denied)
    if not tools:
        raise ValueError(f"{source}: tools whitelist has zero effective tools")

    raw_turns = meta.get("maxTurns", "").strip()
    if not raw_turns or not raw_turns.isdigit() or int(raw_turns) <= 0:
        raise ValueError(f"{source}: maxTurns must be a positive integer")

    raw_model = meta.get("model", "").strip()
    model = "inherit" if not raw_model or raw_model in CLAUDE_MODEL_ALIASES else raw_model
    output = ["---", f"name: {name}", *block_scalar(description), f"model: {model}"]
    output.append(f"tools: {inline_list(tools)}")
    if "disallowedTools" in meta:
        output.append(f"disallowedTools: {inline_list(denied_tools)}")
    output.extend(
        (
            f"maxTurns: {int(raw_turns)}",
            "injectAgentsMd: false",
            "---",
            "",
            adapt_body(body, name),
        )
    )
    return f"{name}.md", "\n".join(output).rstrip() + "\n"


def render_all(source_dir: Path) -> dict[str, str]:
    if not source_dir.is_dir():
        raise ValueError(f"source directory does not exist: {source_dir}")
    sources = sorted(source_dir.glob("*.md"))
    if not sources:
        raise ValueError(f"source directory contains no agent markdown files: {source_dir}")
    rendered: dict[str, str] = {}
    for source in sources:
        filename, output = render_file(source)
        if filename in rendered:
            raise ValueError(f"duplicate generated agent filename: {filename}")
        rendered[filename] = output
    return rendered


def check_rendered(rendered: dict[str, str], destination: Path) -> None:
    actual = {path.name for path in destination.glob("*.md")} if destination.is_dir() else set()
    expected = set(rendered)
    problems = [*(f"missing: {name}" for name in sorted(expected - actual))]
    problems.extend(f"stale: {name}" for name in sorted(actual - expected))
    for name in sorted(expected & actual):
        if (destination / name).read_text(encoding="utf-8") != rendered[name]:
            problems.append(f"drifted: {name}")
    if problems:
        raise ValueError("generated ZCode agents are stale: " + ", ".join(problems))


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--source",
        type=Path,
        default=REPO_ROOT / "skills/story-setup/references/templates/agents",
    )
    parser.add_argument(
        "--dest",
        type=Path,
        default=REPO_ROOT / "skills/story-setup/references/zcode/agents",
    )
    parser.add_argument("--check", action="store_true")
    args = parser.parse_args()
    rendered = render_all(args.source)
    if args.check:
        check_rendered(rendered, args.dest)
        print(f"OK: {len(rendered)} generated ZCode agents are current")
    else:
        publish_rendered(rendered, args.dest, pattern="*.md")
        print(f"Generated {len(rendered)} ZCode agent files in {args.dest}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
