"""Shared helpers and fixture builders for Python test runners in scripts/."""

from __future__ import annotations

import importlib.util
import json
import os
import shutil
import subprocess
import sys
from pathlib import Path
from typing import Any


SCRIPTS_DIR = Path(__file__).resolve().parent
REPO_ROOT = SCRIPTS_DIR.parent
NODE = shutil.which("node") or "node"

LONG_WRITE_SCRIPTS = REPO_ROOT / "skills/story-long-write/scripts"
SHORT_WRITE_SCRIPTS = REPO_ROOT / "skills/story-short-write/scripts"
LONG_ANALYZE_SCRIPTS = REPO_ROOT / "skills/story-long-analyze/scripts"
SHORT_ANALYZE_SCRIPTS = REPO_ROOT / "skills/story-short-analyze/scripts"

CONTEXT_HEADINGS = (
    "当前位置",
    "长期约束",
    "核心角色状态",
    "活跃伏笔",
    "近三章速记",
    "下一章承诺",
    "连贯性风险",
)


def require(condition: bool, message: str) -> None:
    if not condition:
        raise AssertionError(message)


def load_py_module(name: str, path: Path) -> Any:
    spec = importlib.util.spec_from_file_location(name, path)
    assert spec is not None and spec.loader is not None, f"cannot load module from {path}"
    module = importlib.util.module_from_spec(spec)
    sys.modules[name] = module
    spec.loader.exec_module(module)
    return module


def write_text(path: Path, text: str) -> Path:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(text, encoding="utf-8")
    return path


def write_json(
    path: Path,
    data: object,
    *,
    indent: int | None = None,
    trailing_newline: bool = False,
) -> Path:
    body = json.dumps(data, ensure_ascii=False, indent=indent)
    if trailing_newline:
        body += "\n"
    return write_text(path, body)


def write_files(root: Path, files: dict[str, Any]) -> None:
    for rel, content in files.items():
        target = root / rel
        target.parent.mkdir(parents=True, exist_ok=True)
        if isinstance(content, bytes):
            target.write_bytes(content)
        elif isinstance(content, str):
            target.write_text(content, encoding="utf-8")
        else:
            target.write_text(json.dumps(content, ensure_ascii=False), encoding="utf-8")


def read_text(path: Path) -> str:
    return path.read_text(encoding="utf-8")


def read_json(path: Path) -> Any:
    return json.loads(path.read_text(encoding="utf-8"))


def snapshot_tree(root: Path, *, posix: bool = False) -> dict[str, bytes]:
    if not root.exists():
        return {}
    return {
        (path.relative_to(root).as_posix() if posix else str(path.relative_to(root))): path.read_bytes()
        for path in sorted(root.rglob("*"))
        if path.is_file()
    }


def _assert_exit(completed: subprocess.CompletedProcess[str], expect: int | None) -> subprocess.CompletedProcess[str]:
    if expect is not None and completed.returncode != expect:
        raise AssertionError(
            f"expected exit {expect}, got {completed.returncode}\n"
            f"stdout:\n{completed.stdout}\nstderr:\n{completed.stderr}"
        )
    return completed


def run_cmd(
    cmd: list[str],
    *,
    cwd: Path | str | None = None,
    env: dict[str, str] | None = None,
    input_text: str | None = None,
    timeout: float | None = None,
    expect: int | None = None,
    merge_stderr: bool = False,
) -> subprocess.CompletedProcess[str]:
    merged_env = {**os.environ, **env} if env is not None else None
    kwargs: dict[str, Any] = {
        "cwd": str(cwd) if cwd is not None else None,
        "env": merged_env,
        "input": input_text,
        "text": True,
        "encoding": "utf-8",
        "timeout": timeout,
        "check": False,
    }
    if merge_stderr:
        kwargs["stdout"] = subprocess.PIPE
        kwargs["stderr"] = subprocess.STDOUT
    else:
        kwargs["capture_output"] = True
    return _assert_exit(subprocess.run(cmd, **kwargs), expect)


def run_node(
    script: Path | str,
    *args: object,
    cwd: Path | str | None = None,
    env: dict[str, str] | None = None,
    input_text: str | None = None,
    timeout: float | None = None,
    expect: int | None = None,
    merge_stderr: bool = False,
) -> subprocess.CompletedProcess[str]:
    return run_cmd(
        [NODE, str(script), *map(str, args)],
        cwd=cwd,
        env=env,
        input_text=input_text,
        timeout=timeout,
        expect=expect,
        merge_stderr=merge_stderr,
    )


def run_node_json(
    script: Path | str,
    *args: object,
    cwd: Path | str | None = None,
    env: dict[str, str] | None = None,
    input_text: str | None = None,
    timeout: float | None = None,
    expect: int | None = 0,
    last_line: bool = False,
) -> Any:
    completed = run_node(
        script,
        *args,
        cwd=cwd,
        env=env,
        input_text=input_text,
        timeout=timeout,
        expect=expect,
    )
    raw = completed.stdout.strip()
    if last_line:
        lines = raw.splitlines()
        require(bool(lines), f"CLI produced empty stdout; stderr={completed.stderr!r}")
        raw = lines[-1]
    try:
        return json.loads(raw)
    except json.JSONDecodeError as exc:
        raise AssertionError(
            f"CLI did not return JSON: exit={completed.returncode} "
            f"stdout={completed.stdout!r} stderr={completed.stderr!r}"
        ) from exc


def run_python(
    script: Path | str,
    *args: object,
    cwd: Path | str | None = None,
    env: dict[str, str] | None = None,
    input_text: str | None = None,
    timeout: float | None = None,
    no_bytecode: bool = False,
    expect: int | None = None,
    merge_stderr: bool = False,
) -> subprocess.CompletedProcess[str]:
    py_env = {"PYTHONIOENCODING": "utf-8", **(env or {})}
    cmd = [sys.executable]
    if no_bytecode:
        cmd.append("-B")
        py_env["PYTHONDONTWRITEBYTECODE"] = "1"
    cmd.extend([str(script), *map(str, args)])
    return run_cmd(
        cmd,
        cwd=cwd,
        env=py_env,
        input_text=input_text,
        timeout=timeout,
        expect=expect,
        merge_stderr=merge_stderr,
    )


def node_eval(
    js_code: str,
    *args: object,
    cwd: Path | str | None = REPO_ROOT,
    env: dict[str, str] | None = None,
    input_text: str | None = None,
    json_input: object = None,
    parse_json: bool = False,
    expect: int | None = 0,
) -> Any:
    payload = json.dumps(json_input, ensure_ascii=False) if json_input is not None else input_text
    completed = run_cmd(
        [NODE, "-e", js_code, *map(str, args)],
        cwd=cwd,
        env=env,
        input_text=payload,
        expect=expect,
    )
    if parse_json:
        return json.loads(completed.stdout) if completed.stdout.strip() else {}
    return completed


def node_call(
    module_path: Path,
    fn_name: str,
    args: list[object],
    *,
    cwd: Path | str = REPO_ROOT,
    error_map: dict[str, type[Exception]] | None = None,
) -> Any:
    code = (
        'const fs = require("fs");'
        'const mod = require(process.argv[1]);'
        'const args = JSON.parse(fs.readFileSync(0, "utf8"));'
        'try {'
        '  const out = mod[process.argv[2]](...args);'
        '  process.stdout.write(JSON.stringify({ ok: true, value: out }));'
        '} catch (err) {'
        '  process.stdout.write(JSON.stringify({ ok: false, name: err.name, message: err.message }));'
        '}'
    )
    res = node_eval(code, module_path, fn_name, cwd=cwd, json_input=args, parse_json=True)
    if not res["ok"]:
        err_name = res.get("name", "")
        if error_map and err_name in error_map:
            raise error_map[err_name](res["message"])
        raise RuntimeError(f"{err_name}: {res.get('message')}")
    return res["value"]


# ---------------------------------------------------------------------------
# Shared domain fixture builders
# ---------------------------------------------------------------------------


def default_context_md() -> str:
    return "\n".join(f"## {h}\n无\n" for h in CONTEXT_HEADINGS)


def make_tracking_position(
    *,
    volume: str = "第一卷·军宣整顿",
    start: int = 1,
    story_time: str = "实弹训练两天后",
    scene: str = "火箭军文工团高层看片会",
) -> dict[str, object]:
    return {
        "volume": volume,
        "volume_start_chapter": start,
        "story_time": story_time,
        "scene": scene,
    }


def make_tracking_init(
    *,
    book_title: str = "让你管账号，你高燃混剪炸全网",
    last_chapter: int = 0,
    position: dict[str, object] | None = None,
    long_term_constraints: list[str] | None = None,
    recent_summary_tpl: str = "第{chapter}章军宣账号继续扩大影响。",
    next_commitment: str = "推进五天百万粉任务。",
) -> dict[str, object]:
    return {
        "schema_version": 1,
        "book_title": book_title,
        "last_chapter": last_chapter,
        "context": {
            "position": position or make_tracking_position(),
            "long_term_constraints": (
                long_term_constraints
                if long_term_constraints is not None
                else ["军方培养江晨的后续安排尚未向读者揭示。"]
            ),
            "active_character_names": [],
            "continuity_risks": [],
            "recent_chapters": [
                {"chapter": chapter, "summary": recent_summary_tpl.format(chapter=chapter)}
                for chapter in range(max(1, last_chapter - 2), last_chapter + 1)
            ],
            "next_chapter_commitments": [next_commitment] if last_chapter else [],
        },
        "character_snapshots": {},
        "foreshadow": [],
        "timeline_events": [],
    }


def make_tracking_tx(
    chapter: int,
    *,
    mode: str = "append",
    expected_revision: int | None = None,
    chapter_title: str | None = None,
    result: str | None = None,
    position: dict[str, object] | None = None,
    long_term_constraints: list[str] | None = None,
    active_character_names: list[str] | None = None,
    character_changes: list[dict[str, object]] | None = None,
    foreshadow_changes: list[dict[str, object]] | None = None,
    timeline_events: list[dict[str, object]] | None = None,
    character_snapshots: dict[str, object] | None = None,
    next_commitment: str = "结算百万粉任务并承接老兵主题。",
) -> dict[str, object]:
    doc: dict[str, object] = {
        "schema_version": 1,
        "mode": mode,
        "chapter": chapter,
        "chapter_title": chapter_title or f"军宣爆款·{chapter}",
        "delta": {
            "result": result or f"江晨在第{chapter}章继续扩大军宣作品影响力。",
            "character_changes": character_changes or [],
            "foreshadow_changes": foreshadow_changes or [],
            "timeline_events": timeline_events or [],
            "constraints": [],
            "next_chapter_commitments": [next_commitment],
        },
        "context": {
            "position": position or make_tracking_position(),
            "long_term_constraints": (
                long_term_constraints
                if long_term_constraints is not None
                else ["军方培养江晨的后续安排尚未向读者揭示。"]
            ),
            "active_character_names": active_character_names or [],
            "continuity_risks": [],
        },
        "character_snapshots": character_snapshots or {},
    }
    if expected_revision is not None:
        doc["expected_state_revision"] = expected_revision
    return doc


def write_chapter_contract(
    project: Path,
    chapter: int,
    *,
    actual: int = 800,
    target: int = 1000,
    outline_extra: str = "",
    body_prefix: str = "",
    heading: str = "# 标题",
    min_width: int = 3,
) -> bytes:
    width = max(min_width, len(str(chapter)))
    write_text(
        project / "大纲" / f"细纲_第{chapter:0{width}d}章.md",
        f"- 字数目标：{target} 字\n- 字数口径：visible_chars_v1\n{outline_extra}",
    )
    fill = max(0, actual - len(body_prefix)) if body_prefix else actual
    body_str = f"{heading}\n{body_prefix}" + "字" * fill + "。\n"
    body = body_str.encode("utf-8")
    body_path = project / "正文" / f"第{chapter:0{width}d}章_测试.md"
    body_path.parent.mkdir(parents=True, exist_ok=True)
    body_path.write_bytes(body)
    return body


def make_memory_pref(
    assertion: str,
    quote: str | None = None,
    *,
    status: str = "active",
    source: str = "explicit_user",
    scope_level: str = "global",
    scope_value: str | None = None,
    conflicts_with: list[str] | None = None,
    kind: str = "prose_style",
    importance: str = "high",
    source_ref: str = "test:conversation",
    reason: str = "behavior regression evidence",
) -> dict[str, Any]:
    return {
        "kind": kind,
        "scope": {"level": scope_level, "value": scope_value},
        "assertion": assertion,
        "quote": assertion if quote is None else quote,
        "source_ref": source_ref,
        "source": source,
        "confidence": "high" if source == "explicit_user" else "medium",
        "importance": importance,
        "status": status,
        "reason": reason,
        "conflicts_with": conflicts_with or [],
    }


def make_memory_event(event_id: str, operation: dict[str, Any]) -> dict[str, Any]:
    return {"schema_version": 1, "event_id": event_id, "operation": operation}


def make_memory_remember(event_id: str, pref: dict[str, Any]) -> dict[str, Any]:
    return make_memory_event(event_id, {"action": "remember", "preference": pref})


def make_memory_tx(transaction_id: str, revision: int, operations: list[dict[str, Any]]) -> dict[str, Any]:
    return {
        "schema_version": 1,
        "transaction_id": transaction_id,
        "expected_state_revision": revision,
        "operations": operations,
    }


def make_short_meta(
    *,
    genre: str = "世情打脸",
    word_count: int = 9500,
    ending_type: str = "明账清算",
    reversal_type: str = "信息反转",
    created_at: str | None = "2026-12-03T00:00:00Z",
    voice_overrides: dict[str, Any] | None = None,
) -> dict[str, Any]:
    voice: dict[str, Any] = {
        "median_para_chars": 20,
        "single_sentence_para_rate": 0.85,
        "dialogue_ratio": 0.35,
        "first_dialogue_char": 80,
        "hook_rate": 0.75,
        "ending_type": ending_type,
    }
    if voice_overrides:
        voice.update(voice_overrides)
    meta: dict[str, Any] = {
        "version": "2.1",
        "word_count": word_count,
        "genre_detected": genre,
        "structure_counts": {
            "beats": 5,
            "hooks": 6,
            "setup_clues": 2,
            "character_archetypes": 2,
            "reusable_structures": 2,
            "reversal_type": reversal_type,
        },
        "voice_metrics": voice,
    }
    if created_at is not None:
        meta["created_at"] = created_at
        meta["stages_completed"] = [2, 3, 4, 5, 6]
        meta["last_stage_in_progress"] = None
    return meta
