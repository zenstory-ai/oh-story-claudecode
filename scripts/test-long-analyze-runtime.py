#!/usr/bin/env python3
"""Regression gate for the single-state long-analysis runtime."""

from __future__ import annotations

import csv
import codecs
import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path


ROOT = Path(__file__).resolve().parent.parent
RUNTIME = ROOT / "skills" / "story-long-analyze" / "scripts"
INDEX = RUNTIME / "build_chapter_index.js"
INSPECT = RUNTIME / "inspect_existing_assets.js"
MANAGE = RUNTIME / "manage_analysis_run.js"
NODE = shutil.which("node")


def require(condition: bool, message: str) -> None:
    if not condition:
        raise AssertionError(message)


def run(script: Path, *args: object, extra_env: dict[str, str] | None = None) -> subprocess.CompletedProcess[str]:
    if script.suffix == ".js":
        require(bool(NODE), "node binary required to run long-analyze runtime scripts")
        cmd = [NODE, str(script), *map(str, args)]
    else:
        cmd = [sys.executable, "-B", str(script), *map(str, args)]
    return subprocess.run(
        cmd,
        text=True,
        encoding="utf-8",
        env={**os.environ, "PYTHONIOENCODING": "utf-8", "PYTHONDONTWRITEBYTECODE": "1", **(extra_env or {})},
        capture_output=True,
        check=False,
    )


def rows(path: Path) -> list[dict[str, str]]:
    with path.open("r", encoding="utf-8-sig", newline="") as handle:
        return list(csv.DictReader(handle))


def test_index_contract() -> None:
    with tempfile.TemporaryDirectory(prefix="long-index-refactor-") as temporary:
        root = Path(temporary)
        source = root / "原文.txt"
        output = root / "chapter_index.csv"
        source.write_text(
            "序章 雨夜\\User\n一行\u2028仍是同一物理行\n\n"
            "第0章 起点\n零章正文\n\n第五章 节选开始\n这是第五章正文\n\n番外 回家\n这是番外正文",
            encoding="utf-8",
        )
        first = run(INDEX, "--source", source, "--output", output, "--locator-path", "原文/原文.txt")
        require(first.returncode == 0, first.stdout or first.stderr)
        indexed = rows(output)
        require(len(indexed) == 4, "序章、第0章、任意编号正文和番外必须各自成章")
        require(indexed[0]["start_line"] == "1" and indexed[1]["start_line"] == "4", "行号必须只按 LF")
        require(all(item.get("chapter_sha256") for item in indexed), "索引必须包含逐章 hash")
        before = output.read_bytes()
        second = run(INDEX, "--source", source, "--output", output, "--locator-path", "原文/原文.txt")
        require(second.returncode == 0 and output.read_bytes() == before, "同源二次索引必须幂等")
        old_hashes = [item["chapter_sha256"] for item in indexed]
        source.write_text(source.read_text(encoding="utf-8") + "\n\n后记 再见\n后记正文", encoding="utf-8")
        refused = run(INDEX, "--source", source, "--output", output, "--locator-path", "原文/原文.txt")
        require(refused.returncode != 0, "原文改变时必须拒绝静默覆盖")
        rebuilt = run(
            INDEX,
            "--source",
            source,
            "--output",
            output,
            "--locator-path",
            "原文/原文.txt",
            "--rebuild",
        )
        require(rebuilt.returncode == 0, rebuilt.stdout or rebuilt.stderr)
        require([item["chapter_sha256"] for item in rows(output)[:4]] == old_hashes, "末尾追加不能使旧章 hash 失效")

        moved = root / "改名后的原文.txt"
        moved.write_bytes(source.read_bytes())
        moved_refused = run(INDEX, "--source", moved, "--output", output, "--locator-path", "原文/改名后的原文.txt")
        require(moved_refused.returncode != 0, "来源路径变化必须显式重建定位")
        moved_rebuilt = json.loads(run(INDEX, "--source", moved, "--output", output,
                                       "--locator-path", "原文/改名后的原文.txt", "--rebuild").stdout)
        require(moved_rebuilt["pending_chapters"] == [], "只移动来源路径不能把全书判为语义变化")

        large = root / "大数章.txt"
        large_index = root / "large.csv"
        large.write_text("第一百零一章 起\n正文。\n第一百零二章 续\n正文。\n", encoding="utf-8")
        large_result = run(INDEX, "--source", large, "--output", large_index, "--locator-path", "原文/大数章.txt")
        require(large_result.returncode == 0, large_result.stdout or large_result.stderr)
        require([item["source_chapter"] for item in rows(large_index)] == ["101", "102"], "第一百零一章必须正确解析")


def test_index_existing_supported_forms() -> None:
    with tempfile.TemporaryDirectory(prefix="long-index-forms-") as temporary:
        root = Path(temporary)
        cases = {
            "toc": "目录\n第一章 起\n第二章 承\n第三章 合\n\n说明。\n说明。\n第一章 起\n正文一。\n第二章 承\n正文二。\n第三章 合\n正文三。\n",
            "volumes": "第一卷 第一章 起\n正文。\n第一卷 第二章 承\n正文。\n第二卷 第一章 转\n正文。\n第二卷 第二章 合\n正文。\n",
            "empty": "第一章 起\n正文。\n第二章 空\n",
            "numbered_prose": "第一章 起\n1. 这是正文列表\n正文。\n第二章 合\n2. 仍是正文列表\n正文。\n",
        }
        indexed = {}
        for name, text in cases.items():
            source = root / f"{name}.txt"
            output = root / f"{name}.csv"
            source.write_text(text, encoding="utf-8")
            result = run(INDEX, "--source", source, "--output", output, "--locator-path", f"原文/{name}.txt")
            require(result.returncode == 0, result.stdout or result.stderr)
            indexed[name] = rows(output)
        require(len(indexed["toc"]) == 3, "重复的前置目录必须剔除")
        require([item["source_chapter"] for item in indexed["volumes"]] == ["1", "2", "1", "2"], "多卷本地章号必须保留")
        require(indexed["empty"][-1]["status"] == "empty", "空章必须显式保留")
        require(len(indexed["numbered_prose"]) == 2, "数字正文列表不能覆盖显式章标题")

        gb = root / "gb18030.txt"
        gb_index = root / "gb.csv"
        gb.write_bytes("第一章 起\r\n正文。\r\n第二章 合\r\n正文。".encode("gb18030"))
        gb_result = run(INDEX, "--source", gb, "--output", gb_index, "--locator-path", "原文/gb18030.txt")
        require(gb_result.returncode == 0 and len(rows(gb_index)) == 2, "GB18030 原文必须继续支持")

        long_source = root / "long.txt"
        long_index = root / "long.csv"
        long_source.write_text("第一章 长章\n" + "甲" * 26000 + "\n第二章 短章\n乙。\n", encoding="utf-8")
        require(run(INDEX, "--source", long_source, "--output", long_index, "--locator-path", "原文/long.txt").returncode == 0, "长章索引失败")
        project = root / "long-project"
        project.mkdir()
        shutil.copy2(long_index, project / "chapter_index.csv")
        long_plan = json.loads(run(MANAGE, "plan", "--root", project).stdout)
        require(long_plan["batches"][0]["chapter_range"] == [1, 1], "单章超过字符上限时必须独占一块")


def write_source_and_index(root: Path, count: int, body_chars: dict[int, int] | None = None) -> Path:
    """Tiny chapters by default; ``body_chars`` pads chosen chapters to a real length."""
    root.mkdir(parents=True, exist_ok=True)
    source = root / "原文" / "原文.txt"
    source.parent.mkdir(parents=True, exist_ok=True)
    body = {chapter: "字" * (body_chars or {}).get(chapter, 0) or f"正文{chapter}。" for chapter in range(1, count + 1)}
    source.write_text("\n".join(f"第{chapter}章 标题{chapter}\n{body[chapter]}" for chapter in range(1, count + 1)), encoding="utf-8")
    result = run(INDEX, "--source", source, "--output", root / "chapter_index.csv", "--locator-path", "原文/原文.txt")
    require(result.returncode == 0, result.stdout or result.stderr)
    return source


def plot_points(chapter: int, count: int, *, tone: str, theme: str) -> str:
    points = []
    for number in range(1, count + 1):
        points.append(
            f"P{number} **节拍{number}**：类型动作 | 人物甲在第{chapter}章完成第{number}步。 | 涉及人物甲,人物乙 | 地点旧城\n\n"
            f"主题标签{theme} | 基调：{tone}"
        )
    return "\n\n---\n\n".join(points)


def compact_output(start: int, end: int, *, tone: str = "期待", theme: str = "陌生主题",
                   points: int | dict[int, int] = 10) -> str:
    blocks = []
    for chapter in range(start, end + 1):
        count = points.get(chapter, 10) if isinstance(points, dict) else points
        blocks.append(
            f"""<!-- CHAPTER_START:{chapter} -->
## 第{chapter}章 标题{chapter}

**概要**：人物在本章完成一次可核查推进。
**因果**：因为目标受阻，所以人物改换办法并得到结果。
**关键行动**：人物执行第{chapter}章的关键行动。
**局面结果**：局面从受阻变成获得下一步入口。
**涉及人物**：人物甲、人物乙
**信息变化**：读者确认入口存在，角色乙仍不知代价。
**状态变化**：人物甲获得入口，人物乙承担风险。
**三维节奏**：事件3/5｜情绪3/5｜篇幅2/3。
**章尾钩子**：代价将在下一章出现。
**证据**：原文定位词“正文{chapter}”。
**情节点**：

{plot_points(chapter, count, tone=tone, theme=theme)}
<!-- CHAPTER_END:{chapter} -->"""
        )
    return "\n\n".join(blocks) + """

<!-- BATCH_OBSERVATIONS_START -->
## 跨章观察
- 因果连续，下一批继续核查代价。
<!-- BATCH_OBSERVATIONS_END -->
"""


def reuse_output(start: int, end: int) -> str:
    return f"""<!-- REUSED_CHAPTERS:{start}-{end} -->

<!-- BATCH_OBSERVATIONS_START -->
## 跨章观察
- 仅从已有拆文成果归一，不读取原文。
<!-- BATCH_OBSERVATIONS_END -->
"""


def protected_snapshot(root: Path) -> dict[str, bytes]:
    result = {}
    for name in ("章节", "剧情", "角色", "设定"):
        directory = root / name
        if directory.is_dir():
            for path in directory.rglob("*"):
                if path.is_file():
                    result[path.relative_to(root).as_posix()] = path.read_bytes()
    for name in ("文风.md", "拆文报告.md"):
        path = root / name
        if path.is_file():
            result[name] = path.read_bytes()
    return result


def test_inspection_legacy_and_partial() -> None:
    with tempfile.TemporaryDirectory(prefix="long-inspect-refactor-") as temporary:
        root = Path(temporary)
        complete = root / "完整"
        complete.mkdir()
        (complete / "_progress.md").write_text("# 进度\n- schema_version: 2\n- 总章数：4\n- 最终状态：completed\n", encoding="utf-8")
        for chapter in range(1, 5):
            path = complete / "章节" / f"第{chapter}章_摘要.md"
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text("摘要", encoding="utf-8")
        for path in (complete / "拆文报告.md", complete / "剧情" / "故事线.md",
                     complete / "剧情" / "情绪模块.md", complete / "剧情" / "节奏.md", complete / "文风.md"):
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text("有效", encoding="utf-8")
        before = (complete / "_progress.md").read_bytes()
        checked = run(INSPECT, "--root", complete)
        payload = json.loads(checked.stdout)
        require(checked.returncode == 0 and payload["recommended_path"] == "direct_use", "schema 2 完整旧项目必须直接使用")
        require((complete / "_progress.md").read_bytes() == before, "检查器必须只读且不能改 schema")

        schema1_text = (complete / "_progress.md").read_text(encoding="utf-8").replace("schema_version: 2", "schema_version: 1")
        (complete / "_progress.md").write_text(schema1_text, encoding="utf-8")
        schema1_plan = json.loads(run(MANAGE, "plan", "--root", complete, "--intent", "enhance").stdout)
        schema1_model = root / "schema1-reuse.md"
        for batch in schema1_plan["batches"]:
            start, end = batch["chapter_range"]
            schema1_model.write_text(reuse_output(start, end), encoding="utf-8")
            require(run(MANAGE, "commit", "--root", complete, "--input", schema1_model,
                        "--batch-id", batch["batch_id"]).returncode == 0, "schema 1 旧成果增强提交失败")
        require("schema_version: 1" in (complete / "_progress.md").read_text(encoding="utf-8"),
                "existing-results 提交不能升级旧 schema")
        require(json.loads(run(INSPECT, "--root", complete).stdout)["recommended_path"] == "direct_use",
                "schema 1 完整旧项目增强后仍必须 direct_use")
        require(json.loads(run(MANAGE, "plan", "--root", complete, "--intent", "enhance").stdout)["batches"] == [],
                "schema 1 完整旧项目增强不能重复调用模型")

        (complete / "_progress.md").write_text("# 进度\n- schema_version: 2\n- 总章数：4\n- 最终状态：completed_with_errors\n", encoding="utf-8")
        (complete / "章节" / "第2章_摘要.md").unlink()
        checked = run(INSPECT, "--root", complete)
        payload = json.loads(checked.stdout)
        require(payload["missing_semantic_chapters"] == [2], "缺失语义章必须精确报告")
        require(payload["recommended_path"] == "continue_partial", "部分旧项目必须只续缺失章")

        golden = root / "黄金"
        golden.mkdir()
        (golden / "_progress.md").write_text("# 进度\n- schema_version: 2\n- 总章数：6\n- 最终状态：paused_after_stage1\n", encoding="utf-8")
        for chapter in range(1, 4):
            path = golden / "章节" / f"第{chapter}章_深度拆解.md"
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text("黄金章事实", encoding="utf-8")
        payload = json.loads(run(INSPECT, "--root", golden).stdout)
        require(payload["missing_semantic_chapters"] == [4, 5, 6], "黄金三章必须算语义覆盖，缺失从第4章开始")


def test_plan_commit_repair_and_state_preservation() -> None:
    with tempfile.TemporaryDirectory(prefix="long-manage-refactor-") as temporary:
        root = Path(temporary) / "书"
        write_source_and_index(root, 2)
        progress = root / "_progress.md"
        prefix = codecs.BOM_UTF8 + "# 旧进度\r\n- schema_version: 7\r\n- 作者备注：\\User 保留\r\n".encode("utf-8")
        progress.write_bytes(prefix)
        planned = run(MANAGE, "plan", "--root", root)
        plan = json.loads(planned.stdout)
        require(planned.returncode == 0 and [b["batch_id"] for b in plan["batches"]] == ["RAW-1-2"], planned.stdout)
        require(plan["read_counts"]["raw_chapters"] == 2 and not plan["state_written"], "计划必须只读并准确报告原文读取")
        require(progress.read_bytes() == prefix, "plan 不能写进度")

        model = root / "model.md"
        model.write_text(compact_output(1, 2), encoding="utf-8")
        committed = run(MANAGE, "commit", "--root", root, "--input", model,
                        "--batch-id", "RAW-1-2", "--range-sha256", plan["batches"][0]["range_sha256"])
        require(committed.returncode == 0, committed.stdout or committed.stderr)
        require(progress.read_bytes().startswith(prefix), "受管状态外的 BOM、换行和 schema 必须逐字节保留")
        summary = (root / "章节" / "第1章_摘要.md").read_text(encoding="utf-8")
        require("主题标签其他 | 基调：其他" in summary, "未知主题和情绪必须投影到其他")
        require("P1 **节拍1**：类型行动 | " in summary and "P10 **节拍10**" in summary and "地点旧城" in summary,
                "多情节点必须逐条投影，类型映射到枚举并保留地点等字段")
        require("**涉及**：人物甲、人物乙" in summary, "章级涉及人物必须兼容旧消费者")
        after_commit = progress.read_bytes()
        require(json.loads(run(MANAGE, "plan", "--root", root).stdout)["batches"] == [], "成功批次不得重复规划")
        require(progress.read_bytes() == after_commit, "重跑计划仍必须只读")
        repeated = run(MANAGE, "commit", "--root", root, "--input", model,
                       "--batch-id", "RAW-1-2", "--range-sha256", plan["batches"][0]["range_sha256"])
        require(repeated.returncode == 0 and progress.read_bytes() == after_commit, "相同批次重复 commit 必须幂等")

        source = root / "原文" / "原文.txt"
        source.write_text(source.read_text(encoding="utf-8").replace("正文2。", "正文2已变化。"), encoding="utf-8")
        refused = run(INDEX, "--source", source, "--output", root / "chapter_index.csv", "--locator-path", "原文/原文.txt")
        require(refused.returncode != 0, "局部原文变化必须先拒绝")
        rebuilt = run(INDEX, "--source", source, "--output", root / "chapter_index.csv", "--locator-path", "原文/原文.txt", "--rebuild")
        require(json.loads(rebuilt.stdout)["pending_chapters"] == [2], "局部变化只能标记受影响章")
        stale_repair = run(MANAGE, "repair-progress", "--root", root, "--batch-id", "RAW-1-2")
        require(stale_repair.returncode != 0 and json.loads(stale_repair.stdout)["errors"][0]["error"] == "range_hash_mismatch", "旧输入缓存不能修复新原文进度")
        changed_plan = json.loads(run(MANAGE, "plan", "--root", root).stdout)
        require([batch["batch_id"] for batch in changed_plan["batches"]] == ["RAW-1-2"], "原文变化使整批缓存失效并重读该批")
        summary_before = (root / "章节" / "第2章_摘要.md").read_bytes()
        recommitted = json.loads(run(MANAGE, "commit", "--root", root, "--input", model, "--batch-id", "RAW-1-2",
                                     "--range-sha256", changed_plan["batches"][0]["range_sha256"]).stdout)
        require(recommitted["kept_existing_summary_chapters"] == [1, 2]
                and (root / "章节" / "第2章_摘要.md").read_bytes() == summary_before,
                "已有摘要一律不覆盖，并在提交结果中列出")
        (root / "章节" / "第2章_摘要.md").unlink()
        refresh_plan = json.loads(run(MANAGE, "plan", "--root", root).stdout)
        require(refresh_plan["batches"] == [] and refresh_plan["recoverable_caches"][0]["missing_summary_chapters"] == [2],
                "删掉摘要后应从本批新缓存补回，不再重读原文")
        require(run(MANAGE, "repair-progress", "--root", root).returncode == 0
                and (root / "章节" / "第2章_摘要.md").read_bytes() != summary_before,
                "补回的摘要必须来自变化后的原文")

        interrupted = Path(temporary) / "中断"
        write_source_and_index(interrupted, 2)
        (interrupted / "_progress.md").write_text("# 原进度\n- schema_version: 2\n", encoding="utf-8")
        failed_plan = json.loads(run(MANAGE, "plan", "--root", interrupted).stdout)
        failed_model = interrupted / "model.md"
        failed_model.write_text(compact_output(1, 2, tone="紧张", theme="友情"), encoding="utf-8")
        before_failure = (interrupted / "_progress.md").read_bytes()
        failed = run(MANAGE, "commit", "--root", interrupted, "--input", failed_model,
                     "--batch-id", "RAW-1-2", "--range-sha256", failed_plan["batches"][0]["range_sha256"],
                     extra_env={"STORY_ANALYZE_FAIL_AFTER_CACHE": "1"})
        require(failed.returncode != 0 and (interrupted / "_analysis_cache" / "批次-RAW-1-2.md").is_file(), "中断点必须留下完整缓存")
        require((interrupted / "_progress.md").read_bytes() == before_failure, "缓存阶段失败不能提前标成功")
        repaired = run(MANAGE, "repair-progress", "--root", interrupted)
        require(repaired.returncode == 0 and all((interrupted / "章节" / f"第{n}章_摘要.md").is_file() for n in (1, 2)), repaired.stdout)
        edited = interrupted / "章节" / "第1章_摘要.md"
        edited.write_text("用户修改", encoding="utf-8")
        repaired_again = run(MANAGE, "repair-progress", "--root", interrupted)
        require(repaired_again.returncode == 0 and edited.read_text(encoding="utf-8") == "用户修改", "恢复只能补缺，不能覆盖用户摘要")

        fresh = Path(temporary) / "新进度"
        write_source_and_index(fresh, 1)
        fresh_plan = json.loads(run(MANAGE, "plan", "--root", fresh).stdout)
        fresh_model = fresh / "model.md"
        fresh_model.write_text(compact_output(1, 1), encoding="utf-8")
        require(run(MANAGE, "commit", "--root", fresh, "--input", fresh_model,
                    "--batch-id", "RAW-1-1", "--range-sha256", fresh_plan["batches"][0]["range_sha256"]).returncode == 0,
                "新进度提交失败")
        require("schema_version: 2" in (fresh / "_progress.md").read_text(encoding="utf-8"), "新建进度必须写当前 schema")

        broken = Path(temporary) / "重复状态区"
        broken.mkdir()
        (broken / "_progress.md").write_text(
            "<!-- story-long-analyze:runtime-state:start -->\n"
            "<!-- story-long-analyze:runtime-state:end -->\n"
            "<!-- story-long-analyze:runtime-state:start -->\n"
            "<!-- story-long-analyze:runtime-state:end -->\n",
            encoding="utf-8",
        )
        rejected = run(MANAGE, "plan", "--root", broken, "--expected-chapters", "1")
        require(rejected.returncode != 0 and json.loads(rejected.stdout)["error"] == "progress_state_block_invalid",
                "重复受管状态区必须明确停止")

        partial = Path(temporary) / "部分落盘"
        write_source_and_index(partial, 3)
        partial_plan = json.loads(run(MANAGE, "plan", "--root", partial).stdout)
        partial_model = partial / "model.md"
        partial_model.write_text(compact_output(1, 3), encoding="utf-8")
        failed_partial = run(
            MANAGE, "commit", "--root", partial, "--input", partial_model,
            "--batch-id", "RAW-1-3", "--range-sha256", partial_plan["batches"][0]["range_sha256"],
            extra_env={"STORY_ANALYZE_FAIL_AFTER_SUMMARIES": "1"},
        )
        require(failed_partial.returncode != 0 and (partial / "章节" / "第1章_摘要.md").is_file()
                and not (partial / "章节" / "第2章_摘要.md").exists(), "必须能注入部分摘要落盘故障")
        recovery_plan = json.loads(run(MANAGE, "plan", "--root", partial).stdout)
        require(recovery_plan["batches"] == [] and recovery_plan["recoverable_caches"][0]["missing_summary_chapters"] == [2, 3], "完整缓存存在时计划必须先恢复，不能重复调模型")
        require(run(MANAGE, "repair-progress", "--root", partial).returncode == 0, "部分摘要恢复失败")


def test_split_survives_replanning() -> None:
    with tempfile.TemporaryDirectory(prefix="long-split-refactor-") as temporary:
        root = Path(temporary)
        write_source_and_index(root, 5)
        first = json.loads(run(MANAGE, "plan", "--root", root).stdout)
        require(first["batches"][0]["batch_id"] == "RAW-1-3", "恰好3章必须合法成块")
        split = run(MANAGE, "split", "--root", root, "--batch-id", "RAW-1-3", "--at", 1)
        require(split.returncode == 0 and json.loads(split.stdout)["children"] == ["RAW-1-1", "RAW-2-3"], split.stdout)
        second = json.loads(run(MANAGE, "plan", "--root", root).stdout)
        ids = [batch["batch_id"] for batch in second["batches"]]
        require("RAW-1-1" in ids and "RAW-2-3" in ids and "RAW-1-3" not in ids, "拆分必须相邻且重规划不能合回父块")


def test_panlong_acceptance_samples() -> None:
    source_demo = ROOT / "demo" / "拆文库" / "盘龙"
    require(source_demo.is_dir(), "盘龙验收样本缺失")
    with tempfile.TemporaryDirectory(prefix="long-panlong-acceptance-") as temporary:
        area = Path(temporary)

        complete = area / "完整旧项目"
        shutil.copytree(source_demo, complete)
        before = protected_snapshot(complete)
        progress_before = (complete / "_progress.md").read_text(encoding="utf-8-sig")
        inspected = json.loads(run(INSPECT, "--root", complete).stdout)
        require(inspected["recommended_path"] == "direct_use", "盘龙旧项目必须 direct_use")
        require(not (complete / "chapter_index.csv").exists(), "直接使用不能新建索引")
        prepared = run(MANAGE, "mark-stage", "--root", complete, "--stage", "stage5", "--prepare")
        require(prepared.returncode == 0, prepared.stdout or prepared.stderr)
        require((complete / "_analysis_cache" / "legacy" / "拆文报告.md").read_bytes() == before["拆文报告.md"], "新报告生成前必须逐字节备份旧报告")
        (complete / "拆文报告.md").write_text("明确重建后的另一版报告", encoding="utf-8")
        second_prepared = json.loads(run(MANAGE, "mark-stage", "--root", complete, "--stage", "stage5", "--prepare").stdout)
        second_backup = complete / second_prepared["legacy_report_backup"]
        require(second_backup.name != "拆文报告.md" and second_backup.read_text(encoding="utf-8") == "明确重建后的另一版报告",
                "不同版本报告必须另存历史备份")
        (complete / "拆文报告.md").write_bytes(before["拆文报告.md"])
        enhanced = json.loads(run(MANAGE, "plan", "--root", complete, "--intent", "enhance").stdout)
        require(enhanced["read_counts"]["raw_chapters"] == 0, "旧项目增强原文读取必须为0")
        reuse_file = area / "reuse.md"
        for batch in enhanced["batches"]:
            start, end = batch["chapter_range"]
            reuse_file.write_text(reuse_output(start, end), encoding="utf-8")
            committed = run(MANAGE, "commit", "--root", complete, "--input", reuse_file, "--batch-id", batch["batch_id"])
            require(committed.returncode == 0, committed.stdout or committed.stderr)
        require(protected_snapshot(complete) == before, "旧项目增强只能新增缓存并修改进度状态区")
        progress_after = (complete / "_progress.md").read_text(encoding="utf-8-sig")
        require("schema_version: 2" in progress_before and "schema_version: 2" in progress_after, "旧 schema 值不能改变")
        require(progress_after.count("最终状态") == progress_before.count("最终状态"),
                "只做增强的旧项目不能多出第二个最终状态")
        require(json.loads(run(INSPECT, "--root", complete).stdout)["recommended_path"] == "direct_use", "增强后仍须 direct_use")
        require(json.loads(run(MANAGE, "plan", "--root", complete, "--intent", "enhance").stdout)["batches"] == [], "已提交增强批次不能重复执行")

        style_missing = area / "只缺文风"
        shutil.copytree(source_demo, style_missing)
        (style_missing / "文风.md").unlink()
        style_report = json.loads(run(INSPECT, "--root", style_missing).stdout)
        require(style_report["stage_repairs"] == ["stage6_style"], "只缺文风必须定点路由 Stage 6")

        aggregate_missing = area / "只缺聚合产物"
        shutil.copytree(source_demo, aggregate_missing)
        (aggregate_missing / "剧情" / "情绪模块.md").unlink()
        (aggregate_missing / "剧情" / "节奏.md").unlink()
        aggregate_report = json.loads(run(INSPECT, "--root", aggregate_missing).stdout)
        require(aggregate_report["stage_repairs"] == ["stage3_emotion", "stage3_rhythm"], "情绪/节奏缺失必须单独路由 Stage 3+")
        require(json.loads(run(MANAGE, "plan", "--root", aggregate_missing).stdout)["batches"] == [], "聚合产物修复不能生成 Stage 2 原文任务")

        if not (source_demo / "原文" / "原文.txt").is_file():
            # 原文按 .gitignore 版权策略不入库；以下黄金三章、混存、追加三段要重建索引，缺原文时明确跳过。
            print("SKIP: test_panlong_acceptance_samples raw-text sections (panlong raw text absent by copyright policy)")
            return

        golden = area / "黄金三章暂停"
        shutil.copytree(source_demo, golden)
        for path in (golden / "章节").glob("*_摘要.md"):
            path.unlink()
        progress_text = (golden / "_progress.md").read_text(encoding="utf-8-sig")
        progress_text = re.sub(r"(?m)^- 最终状态：.*$", "- 最终状态：paused_after_stage1", progress_text)
        (golden / "_progress.md").write_text(progress_text, encoding="utf-8")
        golden_report = json.loads(run(INSPECT, "--root", golden).stdout)
        require(golden_report["missing_semantic_chapters"] == list(range(4, 24)), "黄金三章暂停项目必须只缺4-23")
        build = run(INDEX, "--source", golden / "原文" / "原文.txt", "--output", golden / "chapter_index.csv", "--locator-path", "原文/原文.txt")
        require(build.returncode == 0, build.stdout or build.stderr)
        golden_plan = json.loads(run(MANAGE, "plan", "--root", golden).stdout)
        require(golden_plan["read_counts"]["raw_chapters"] == 20, "黄金三章不能重读，原文只读4-23")
        require(any(batch["batch_id"] == "REUSE-1-3" for batch in golden_plan["batches"]), "黄金三章须用于补投影")

        mixed = area / "缺7和15"
        shutil.copytree(source_demo, mixed)
        for chapter in (7, 15):
            (mixed / "章节" / f"第{chapter}章_摘要.md").unlink()
        progress_text = (mixed / "_progress.md").read_text(encoding="utf-8-sig")
        progress_text = re.sub(r"(?m)^- 最终状态：.*$", "- 最终状态：completed_with_errors", progress_text)
        (mixed / "_progress.md").write_text(progress_text, encoding="utf-8")
        missing_report = json.loads(run(INSPECT, "--root", mixed).stdout)
        require(missing_report["missing_semantic_chapters"] == [7, 15], "缺章必须精确为7、15")
        built = run(INDEX, "--source", mixed / "原文" / "原文.txt", "--output", mixed / "chapter_index.csv", "--locator-path", "原文/原文.txt")
        require(built.returncode == 0, built.stdout or built.stderr)
        missing_plan = json.loads(run(MANAGE, "plan", "--root", mixed).stdout)
        require(missing_plan["read_counts"]["raw_chapters"] == 2, "已完成章原文读取必须为0")
        require([batch["batch_id"] for batch in missing_plan["batches"]] == ["RAW-7-7", "RAW-15-15"], "只规划缺失章7、15")
        for batch in missing_plan["batches"]:
            start, end = batch["chapter_range"]
            model = area / f"raw-{start}.md"
            model.write_text(compact_output(start, end, tone="紧张", theme="成长"), encoding="utf-8")
            committed = run(MANAGE, "commit", "--root", mixed, "--input", model,
                            "--batch-id", batch["batch_id"], "--range-sha256", batch["range_sha256"])
            require(committed.returncode == 0, committed.stdout or committed.stderr)
        mixed_report = json.loads(run(INSPECT, "--root", mixed).stdout)
        require(mixed_report["mixed_sources"] and mixed_report["recommended_path"] == "direct_use", "新旧混存必须可用且来源可见：" + json.dumps(mixed_report, ensure_ascii=False))
        require(mixed_report["chapter_sources"]["preferred_by_chapter"]["7"] == "three_script_projection"
                and mixed_report["chapter_sources"]["preferred_by_chapter"]["15"] == "three_script_projection"
                and mixed_report["chapter_sources"]["preferred_by_chapter"]["8"] == "upstream_summary",
                "来源表必须区分新投影7、15与旧摘要")
        require(json.loads(run(MANAGE, "plan", "--root", mixed).stdout)["batches"] == [], "新投影不能被当旧成果再提取")

        old_hashes = [row["chapter_sha256"] for row in rows(mixed / "chapter_index.csv")]
        with (mixed / "原文" / "原文.txt").open("a", encoding="utf-8") as handle:
            handle.write("\n\n第24章 新章\n新增正文。\n")
        refused = run(INDEX, "--source", mixed / "原文" / "原文.txt", "--output", mixed / "chapter_index.csv", "--locator-path", "原文/原文.txt")
        require(refused.returncode != 0, "追加原文必须先拒绝静默覆盖")
        rebuilt = run(INDEX, "--source", mixed / "原文" / "原文.txt", "--output", mixed / "chapter_index.csv", "--locator-path", "原文/原文.txt", "--rebuild")
        rebuilt_payload = json.loads(rebuilt.stdout)
        require(rebuilt.returncode == 0 and rebuilt_payload["pending_chapters"] == [24], rebuilt.stdout)
        require([row["chapter_sha256"] for row in rows(mixed / "chapter_index.csv")[:23]] == old_hashes, "追加新章不能使前23章回退")
        append_plan = json.loads(run(MANAGE, "plan", "--root", mixed).stdout)
        require([batch["batch_id"] for batch in append_plan["batches"]] == ["RAW-24-24"], "追加后只处理新章")


def test_audit_recovery_regressions() -> None:
    with tempfile.TemporaryDirectory(prefix="long-audit-recovery-") as temporary:
        area = Path(temporary)
        root = area / "截断缓存"
        write_source_and_index(root, 2)
        first_plan = json.loads(run(MANAGE, "plan", "--root", root).stdout)
        model = area / "model.md"
        model.write_text(compact_output(1, 2), encoding="utf-8")
        committed = run(MANAGE, "commit", "--root", root, "--input", model,
                        "--batch-id", "RAW-1-2", "--range-sha256", first_plan["batches"][0]["range_sha256"])
        require(committed.returncode == 0, committed.stdout or committed.stderr)
        cache = root / "_analysis_cache" / "批次-RAW-1-2.md"
        data = cache.read_bytes()
        cache.write_bytes(data[:len(data) // 2])
        retry = json.loads(run(MANAGE, "plan", "--root", root).stdout)
        require([batch["batch_id"] for batch in retry["batches"]] == ["RAW-1-2"],
                "截断缓存必须重做对应批次，摘要存在不能掩盖失败")

        repaired = run(MANAGE, "commit", "--root", root, "--input", model,
                       "--batch-id", "RAW-1-2", "--range-sha256", retry["batches"][0]["range_sha256"])
        require(repaired.returncode == 0, repaired.stdout or repaired.stderr)

        state_only = area / "状态表丢失但缓存完整"
        shutil.copytree(root, state_only)
        progress_text = (state_only / "_progress.md").read_text(encoding="utf-8-sig")
        progress_text = re.sub(
            r"(?s)<!-- story-long-analyze:runtime-state:start -->.*?"
            r"<!-- story-long-analyze:runtime-state:end -->\n?",
            "",
            progress_text,
        )
        (state_only / "_progress.md").write_text(progress_text, encoding="utf-8")
        state_plan = json.loads(run(MANAGE, "plan", "--root", state_only).stdout)
        require(state_plan["batches"] == []
                and state_plan["recoverable_caches"][0]["state_repair_required"],
                "缓存完整而状态行丢失时必须走状态恢复，不能重复调用模型")
        restored = run(MANAGE, "repair-progress", "--root", state_only)
        require(restored.returncode == 0
                and "| RAW-1-2 | 1-2 | raw-original |" in (state_only / "_progress.md").read_text(encoding="utf-8-sig"),
                "repair-progress 必须能从完整缓存恢复单一状态表")

        truncated_split = area / "截断后拆分"
        write_source_and_index(truncated_split, 5)
        split_plan = json.loads(run(MANAGE, "plan", "--root", truncated_split).stdout)
        model.write_text(compact_output(1, 3), encoding="utf-8")
        require(run(MANAGE, "commit", "--root", truncated_split, "--input", model, "--batch-id", "RAW-1-3",
                    "--range-sha256", split_plan["batches"][0]["range_sha256"]).returncode == 0, "拆分样本提交失败")
        split_cache = truncated_split / "_analysis_cache" / "批次-RAW-1-3.md"
        split_cache.write_bytes(split_cache.read_bytes()[:200])
        require(run(MANAGE, "split", "--root", truncated_split, "--batch-id", "RAW-1-3", "--at", "1").returncode == 0, "拆分失败")
        after_split = json.loads(run(MANAGE, "plan", "--root", truncated_split).stdout)
        require([b["batch_id"] for b in after_split["batches"]][:2] == ["RAW-1-1", "RAW-2-3"],
                "失效批次拆分后子块必须被规划，不能因摘要已在而丢掉：" + json.dumps(after_split["batches"], ensure_ascii=False))
        for batch in after_split["batches"]:
            start, end = batch["chapter_range"]
            model.write_text(compact_output(start, end), encoding="utf-8")
            require(run(MANAGE, "commit", "--root", truncated_split, "--input", model, "--batch-id", batch["batch_id"],
                        "--range-sha256", batch["range_sha256"]).returncode == 0, "子块提交失败")
        require(json.loads(run(MANAGE, "plan", "--root", truncated_split).stdout)["batches"] == []
                and run(MANAGE, "repair-progress", "--root", truncated_split).returncode == 0,
                "子块补完后不再规划，被取代的旧缓存也不能让 repair-progress 永久报错")

        oversized = area / "超限提交"
        write_source_and_index(oversized, 4)
        oversized_model = area / "oversized.md"
        oversized_model.write_text(compact_output(1, 4), encoding="utf-8")
        index_rows = rows(oversized / "chapter_index.csv")
        payload = "range-v1\n" + "".join(f"{row['chapter']}:{row['chapter_sha256']}\n" for row in index_rows)
        range_hash = hashlib.sha256(payload.encode("ascii")).hexdigest()
        refused = run(MANAGE, "commit", "--root", oversized, "--input", oversized_model,
                      "--batch-id", "RAW-1-4", "--range-sha256", range_hash)
        require(refused.returncode != 0 and json.loads(refused.stdout)["error"] == "batch_too_large",
                "提交入口必须拒绝超过3章的手工批次")

        sparse = area / "情节点不足"
        write_source_and_index(sparse, 1, body_chars={1: 2400})
        sparse_plan = json.loads(run(MANAGE, "plan", "--root", sparse).stdout)
        sparse_model = area / "sparse.md"
        sparse_model.write_text(compact_output(1, 1, points=1), encoding="utf-8")
        sparse_commit = run(MANAGE, "commit", "--root", sparse, "--input", sparse_model, "--batch-id", "RAW-1-1",
                            "--range-sha256", sparse_plan["batches"][0]["range_sha256"])
        require(sparse_commit.returncode != 0 and json.loads(sparse_commit.stdout)["error"] == "plot_point_count"
                and not (sparse / "章节" / "第1章_摘要.md").exists(),
                "正常长度的原文章少于10个情节点必须整批拒收且不落盘")


def test_audit_stage_and_mapping_regressions() -> None:
    with tempfile.TemporaryDirectory(prefix="long-audit-stage-") as temporary:
        area = Path(temporary)
        root = area / "阶段缺口"
        write_source_and_index(root, 2)
        planned = json.loads(run(MANAGE, "plan", "--root", root).stdout)
        model = area / "stage-model.md"
        model.write_text(compact_output(1, 2), encoding="utf-8")
        require(run(MANAGE, "commit", "--root", root, "--input", model,
                    "--batch-id", "RAW-1-2", "--range-sha256", planned["batches"][0]["range_sha256"]).returncode == 0,
                "阶段样本提交失败")
        for name in ("剧情/情绪模块.md", "剧情/节奏.md", "文风.md"):
            path = root / name
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text("有效产物", encoding="utf-8")
        stage_plan = json.loads(run(MANAGE, "plan", "--root", root).stdout)
        require({"stage4", "stage5"}.issubset(stage_plan["required_stages"]),
                "角色/设定和报告缺失必须进入阶段恢复计划")
        premature = run(MANAGE, "mark-stage", "--root", root, "--stage", "stage4")
        require(premature.returncode != 0 and json.loads(premature.stdout)["error"] == "stage_output_missing",
                "Stage 4 没有角色与设定产物时不能标 completed")

        for chapter in (1, 2):
            path = root / "章节" / f"第{chapter}章_深度拆解.md"
            path.write_text("有效深度拆解", encoding="utf-8")
        (root / "快速预览.md").write_text("有效快速预览", encoding="utf-8")
        (root / "角色").mkdir()
        (root / "角色" / "角色关系.md").write_text("| 关系ID | 主体 → 客体 |\n|---|---|\n", encoding="utf-8")
        (root / "设定" / "世界观").mkdir(parents=True)
        (root / "设定" / "世界观" / "背景.md").write_text("有效世界设定", encoding="utf-8")
        relation_only = run(MANAGE, "mark-stage", "--root", root, "--stage", "stage4")
        require(relation_only.returncode != 0 and "角色/*.md" in json.loads(relation_only.stdout).get("detail", ""),
                "只有角色关系表、没有角色档案时 Stage 4 不能标 completed：" + relation_only.stdout)
        require("stage4" in json.loads(run(MANAGE, "plan", "--root", root).stdout)["required_stages"],
                "只有角色关系表时检查器仍要报 Stage 4 待补")
        (root / "角色" / "人物.md").write_text("有效人物档案", encoding="utf-8")
        (root / "拆文报告.md").write_text("有效拆文报告", encoding="utf-8")
        hook_core = ROOT / "skills" / "story-setup" / "references" / "templates" / "hooks" / "story_hook_core.js"

        def probe_analysis_incomplete(progress_path: Path) -> bool:
            require(bool(NODE), "node binary required to probe story_hook_core.js")
            probe = subprocess.run(
                [
                    NODE,
                    "-e",
                    "const { analysisIncomplete } = require(process.argv[1]);"
                    "process.stdout.write(JSON.stringify(Boolean(analysisIncomplete(process.argv[2]))));",
                    str(hook_core),
                    str(progress_path),
                ],
                capture_output=True,
                text=True,
                encoding="utf-8",
                check=False,
            )
            require(probe.returncode == 0, f"story_hook_core.js probe 失败：{probe.stderr}")
            return json.loads(probe.stdout)

        require(probe_analysis_incomplete(root / "_progress.md") is True,
                "Stage 3-6 未标完前 hooks 必须判为未完成")

        for stage in ("stage3", "stage4", "stage5", "stage6"):
            marked = run(MANAGE, "mark-stage", "--root", root, "--stage", stage)
            require(marked.returncode == 0, marked.stdout or marked.stderr)
        require("- 最终状态：completed" in (root / "_progress.md").read_text(encoding="utf-8-sig"),
                "Stage 3-6 按文档各标一次即算完成，不依赖 Stage 1/2 行")
        for stage in ("stage1", "stage2"):
            marked = run(MANAGE, "mark-stage", "--root", root, "--stage", stage)
            require(marked.returncode == 0, marked.stdout or marked.stderr)
        complete = json.loads(run(INSPECT, "--root", root).stdout)
        require(complete["classification"] == "current_complete"
                and complete["recommended_path"] == "direct_use",
                "受管 Stage 1-6 全部完成时必须识别为 current_complete/direct_use")
        require("- 最终状态：completed" in (root / "_progress.md").read_text(encoding="utf-8-sig"),
                "六个阶段完成后必须写出 hooks 识别的最终状态")
        require(probe_analysis_incomplete(root / "_progress.md") is False,
                "hooks 必须把拆完的书判为已完成")

        # CSV 空行回归：chapter_index.csv 含中间空行与末尾空行时，inspect 与 plan 仍须正常解析
        csv_path = root / "chapter_index.csv"
        csv_lines = csv_path.read_text(encoding="utf-8-sig").splitlines()
        with_blanks = "\ufeff" + csv_lines[0] + "\n\n" + "\n\n".join(csv_lines[1:]) + "\n\n"
        csv_path.write_text(with_blanks, encoding="utf-8")
        re_inspect = json.loads(run(INSPECT, "--root", root).stdout)
        require(re_inspect["classification"] == "current_complete",
                f"chapter_index.csv 含空行时 inspect 必须跳过空行：{re_inspect}")
        re_plan = run(MANAGE, "plan", "--root", root)
        require(re_plan.returncode == 0, f"chapter_index.csv 含空行时 plan 必须成功：{re_plan.stdout}{re_plan.stderr}")

        resumed = area / "旧项目续拆完成"
        shutil.copytree(root, resumed)
        progress_text = (resumed / "_progress.md").read_text(encoding="utf-8-sig")
        progress_text = re.sub(r"(?s)<!-- story-long-analyze:runtime-state:start -->.*?<!-- story-long-analyze:runtime-state:end -->\n?", "", progress_text)
        (resumed / "_progress.md").write_text("# 旧进度\n- 最终状态：paused_after_stage1\n" + progress_text, encoding="utf-8")
        require(run(MANAGE, "mark-stage", "--root", resumed, "--stage", "stage1").returncode == 0, "旧项目标记失败")
        require("最终状态：paused_after_stage1" in (resumed / "_progress.md").read_text(encoding="utf-8"),
                "未全部完成时不改旧项目的最终状态")
        for stage in ("stage2", "stage3", "stage4", "stage5", "stage6"):
            require(run(MANAGE, "mark-stage", "--root", resumed, "--stage", stage).returncode == 0, "旧项目标记失败")
        resumed_text = (resumed / "_progress.md").read_text(encoding="utf-8")
        require(resumed_text.count("最终状态") == 1 and "- 最终状态：completed" in resumed_text,
                "旧项目续拆完成后只改写原有的最终状态行，不另写第二行：" + resumed_text)

        prologue = area / "序章旧项目"
        (prologue / "原文").mkdir(parents=True)
        (prologue / "原文" / "原文.txt").write_text(
            "序章 引子\n序章事实。\n第1章 起\n正文1。\n第2章 合\n正文2。\n", encoding="utf-8")
        for chapter in (1, 2):
            path = prologue / "章节" / f"第{chapter}章_摘要.md"
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text(f"旧第{chapter}章事实", encoding="utf-8")
        blocked = run(INDEX, "--source", prologue / "原文" / "原文.txt",
                      "--output", prologue / "chapter_index.csv", "--locator-path", "原文/原文.txt")
        require(blocked.returncode != 0 and "chapter_mapping_ambiguous" in json.loads(blocked.stdout)["error"]
                and not (prologue / "chapter_index.csv").exists(),
                "序章导致旧摘要身份漂移时必须在写索引前明确停止")

        fresh_prologue = area / "序章新书"
        (fresh_prologue / "原文").mkdir(parents=True)
        (fresh_prologue / "原文" / "原文.txt").write_text(
            "序章 引子\n序章事实。\n第1章 起\n正文1。\n第2章 承\n正文2。\n第3章 合\n正文3。\n", encoding="utf-8")
        require(run(INDEX, "--source", fresh_prologue / "原文" / "原文.txt", "--output", fresh_prologue / "chapter_index.csv",
                    "--locator-path", "原文/原文.txt").returncode == 0, "序章新书索引失败")
        for chapter in (1, 2, 3):
            path = fresh_prologue / "章节" / f"第{chapter}章_深度拆解.md"
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text("本次 Stage 1 按索引写的黄金章", encoding="utf-8")
        fresh_plan = run(MANAGE, "plan", "--root", fresh_prologue)
        require(fresh_plan.returncode == 0 and [b["batch_id"] for b in json.loads(fresh_plan.stdout)["batches"]]
                == ["REUSE-1-3", "RAW-4-4"],
                "序章开头的新书写完黄金三章后不能被身份守卫卡死：" + fresh_plan.stdout)


PROLOGUE_BOOK = (
    "测试书\n\n楔子 雨夜\n楔子正文。\n\n第一章 起程\n正文一。\n\n第二章 遇敌\n正文二。\n\n"
    "第三章 破局\n正文三。\n\n第四章 回城\n正文四。\n\n第五章 夜谈\n正文五。\n\n第六章 远行\n正文六。\n"
)
# v0.7.10 did not recognize 楔子: its 第1章 is the body's 第一章 (line 6).
OLD_BOUNDARIES = [(1, "第一章 起程", 6), (2, "第二章 遇敌", 9), (3, "第三章 破局", 12),
                  (4, "第四章 回城", 15), (5, "第五章 夜谈", 18), (6, "第六章 远行", 21)]


def legacy_progress(boundary_rows: list[tuple[int, str, int]]) -> str:
    """A v0.7.10-shaped _progress.md: schema 2, paused after Stage 1, 「章节边界」 table."""
    table = "".join(f"| {number} | {title} | {line} | 3 |\n" for number, title, line in boundary_rows)
    return (
        "# 深度拆解进度：测试书\n- 小说：测试书 | 总章数：6 | 输出目录：拆文库/测试书 | 开始：2026-09-01\n"
        "- 最终状态：paused_after_stage1\n- schema_version: 2\n## 管道进度\n| 阶段 | 状态 | 进度 | 备注 |\n"
        "|------|------|------|------|\n| Stage 1 黄金三章 | 完成 | 3/3 章 | — |\n"
        "## 章节边界（Stage 0 章节边界子步骤产物，唯一权威）\n| 章号 | 标题 | 起始行 | 字数 |\n"
        "|------|------|--------|------|\n" + table + "## 分块进度\n| 块 | 章节 | 状态 |\n## 断点\n- 下一操作：Stage 2\n"
    )


def make_legacy_stage1_library(root: Path, boundary_rows: list[tuple[int, str, int]]) -> None:
    source = root / "原文" / "原文.txt"
    source.parent.mkdir(parents=True, exist_ok=True)
    source.write_text(PROLOGUE_BOOK, encoding="utf-8")
    (root / "_progress.md").write_text(legacy_progress(boundary_rows), encoding="utf-8")
    for chapter in (1, 2, 3):
        path = root / "章节" / f"第{chapter}章_深度拆解.md"
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(f"字数约3字 | 核心事件：旧版第{chapter}章事件", encoding="utf-8")
    (root / "快速预览.md").write_text("# 快速预览：测试书\n", encoding="utf-8")


def build_index(root: Path, *extra: str) -> subprocess.CompletedProcess[str]:
    return run(INDEX, "--source", root / "原文" / "原文.txt", "--output", root / "chapter_index.csv",
               "--locator-path", "原文/原文.txt", *extra)


def author_text_is_plain(message: str) -> bool:
    return bool(message) and not re.search(r"[A-Za-z]+_[A-Za-z_]+|RAW-|REUSE-|\.py|\.js|\.csv|--", message)


def test_legacy_prologue_alignment() -> None:
    with tempfile.TemporaryDirectory(prefix="long-legacy-prologue-") as temporary:
        area = Path(temporary)
        root = area / "旧版只拆了黄金三章"
        make_legacy_stage1_library(root, OLD_BOUNDARIES)
        protected = protected_snapshot(root)

        blocked = build_index(root)
        payload = json.loads(blocked.stdout)
        require(blocked.returncode == 2 and payload["error"].startswith("chapter_mapping_ambiguous")
                and not (root / "chapter_index.csv").exists(),
                "旧版黄金三章与带楔子的新章号错位时必须在写索引前停下：" + blocked.stdout)
        message = payload.get("author_message", "")
        require("楔子" in message and "按旧章号继续" in message and "新目录" in message,
                "停下时必须给作者可选的出路：" + message)
        require(author_text_is_plain(message), "给作者的话不能夹带字段名、批次号或脚本名：" + message)

        # An index built before this guard existed must not let plan misalign either.
        prebuilt = area / "prebuilt"
        (prebuilt / "原文").mkdir(parents=True)
        (prebuilt / "原文" / "原文.txt").write_text(PROLOGUE_BOOK, encoding="utf-8")
        require(build_index(prebuilt).returncode == 0, "无旧成果的楔子新书必须能建索引")
        shutil.copy2(prebuilt / "chapter_index.csv", root / "chapter_index.csv")
        inspected = json.loads(run(INSPECT, "--root", root, "--compact").stdout)
        require(inspected["chapter_mapping_conflicts"] and inspected["chapter_mapping_author_message"],
                "检查器必须报告旧黄金三章的章号错位")
        plan = run(MANAGE, "plan", "--root", root)
        plan_payload = json.loads(plan.stdout)
        require(plan.returncode == 2 and plan_payload["error"] == "chapter_mapping_ambiguous"
                and "楔子" in plan_payload.get("author_message", ""),
                "计划不能排出 REUSE-1-3 + RAW-4-6 这类静默错位批次：" + plan.stdout)
        (root / "chapter_index.csv").unlink()

        folded = build_index(root, "--fold-prologue")
        folded_payload = json.loads(folded.stdout)
        require(folded.returncode == 0 and folded_payload["folded_into_first_chapter"] == ["楔子"],
                "作者选「按旧章号继续」时楔子必须并入第一章：" + folded.stdout)
        indexed = rows(root / "chapter_index.csv")
        require(indexed[0]["source_chapter"] == "1" and indexed[0]["start_line"] == "3"
                and indexed[0]["title"] == "起程" and indexed[3]["title"] == "回城",
                "并入后新章号必须与旧章节表逐章对齐：" + json.dumps(indexed[:4], ensure_ascii=False))
        aligned_plan = json.loads(run(MANAGE, "plan", "--root", root).stdout)
        require([batch["batch_id"] for batch in aligned_plan["batches"]] == ["REUSE-1-3", "RAW-4-6"],
                "对齐后应复用旧黄金三章、只读第四章起的原文：" + json.dumps(aligned_plan, ensure_ascii=False))
        raw_batch = aligned_plan["batches"][1]
        require(raw_batch["source_files"][0] == indexed[3]["source_locator"] and indexed[3]["title"] == "回城",
                "RAW-4-6 读到的必须是「第四章 回城」")
        require(protected_snapshot(root) == protected, "对齐过程不得改动旧拆文文件")

        # Old runs whose table already counted 楔子 as 第1章 stay aligned without folding.
        counted = area / "旧版已把楔子算作第1章"
        make_legacy_stage1_library(counted, [(1, "楔子 雨夜", 3)] + [
            (number + 1, title, line) for number, title, line in OLD_BOUNDARIES[:5]])
        require(build_index(counted).returncode == 0, "旧章节表与新索引一致时不能误拦")

        # Option ②: the author moves the old files aside and restarts from Stage 1.
        restart = area / "楔子单独成章重拆"
        make_legacy_stage1_library(restart, OLD_BOUNDARIES)
        backup = restart / "_analysis_cache" / "legacy" / "旧章号"
        backup.mkdir(parents=True)
        for name in ("_progress.md", "快速预览.md", "章节"):
            shutil.move(str(restart / name), str(backup / name))
        require(build_index(restart).returncode == 0
                and rows(restart / "chapter_index.csv")[0]["source_chapter"] == "楔子",
                "旧文件挪进备份后必须能按新章号（楔子为第1章）重拆")


def test_legacy_summaries_prologue_way_out() -> None:
    with tempfile.TemporaryDirectory(prefix="long-legacy-summaries-") as temporary:
        area = Path(temporary)
        for name, progress in (("有章节表", legacy_progress(OLD_BOUNDARIES)), ("无章节表", None)):
            root = area / name
            source = root / "原文" / "原文.txt"
            source.parent.mkdir(parents=True)
            source.write_text(PROLOGUE_BOOK, encoding="utf-8")
            if progress:
                (root / "_progress.md").write_text(progress, encoding="utf-8")
            for chapter in range(1, 7):
                path = root / "章节" / f"第{chapter}章_摘要.md"
                path.parent.mkdir(parents=True, exist_ok=True)
                path.write_text(f"**概要**：旧版第{chapter}章", encoding="utf-8")
            blocked = build_index(root)
            payload = json.loads(blocked.stdout)
            require(blocked.returncode == 2 and "按旧章号继续" in payload.get("author_message", "")
                    and author_text_is_plain(payload["author_message"]),
                    f"{name}：楔子开头的旧摘要库必须给出可执行出路：" + blocked.stdout)
            folded = build_index(root, "--fold-prologue")
            require(folded.returncode == 0, f"{name}：并入楔子后必须能建索引：" + folded.stdout)
            plan = run(MANAGE, "plan", "--root", root)
            require(plan.returncode == 0 and json.loads(plan.stdout)["batches"] == [],
                    f"{name}：对齐后旧摘要全部复用、无需重读：" + plan.stdout)


def test_legacy_table_title_variants() -> None:
    """Old tables whose titles differ only in notes, brackets or width still line up."""
    variants = {
        "尾注": ("第一章 起程（求收藏）\n一\n第二章 遇敌(二合一)\n二\n第三章 破局\n三\n", "第一章 起程"),
        "方括号": ("第一章 【起程】\n一\n第二章 遇敌\n二\n第三章 破局\n三\n", "起程"),
        "全角": ("第一章 Ｈｅｌｌｏ起程\n一\n第二章 遇敌\n二\n第三章 破局\n三\n", "第一章 Hello起程"),
        "数字标题": ("1. 起程\n一\n2. 遇敌\n二\n3. 破局\n三\n", "1. 起程"),
    }
    with tempfile.TemporaryDirectory(prefix="long-legacy-titles-") as temporary:
        for name, (text, first_title) in variants.items():
            # Exact start lines, then the same table shifted by one line (titles decide).
            for shift in (0, 1):
                root = Path(temporary) / f"{name}-{shift}"
                make_legacy_stage1_library(root, [(1, first_title, 1 + shift), (2, "第二章 遇敌", 3 + shift),
                                                  (3, "第三章 破局", 5 + shift)])
                (root / "原文" / "原文.txt").write_text(text, encoding="utf-8")
                result = build_index(root)
                require(result.returncode == 0, f"{name}（行差 {shift}）：标题只差尾注/括号/全半角时不能拦：" + result.stdout)
        title_less = Path(temporary) / "只有章号"
        make_legacy_stage1_library(title_less, [(1, "第一章", 1), (2, "第二章", 3), (3, "第三章", 6)])
        (title_less / "原文" / "原文.txt").write_text("第一章\n一\n\n第二章\n二\n\n第三章\n三\n", encoding="utf-8")
        require(build_index(title_less).returncode == 0, "只有章号的旧表按章号对齐，不能按行误判错位")


def test_fold_prologue_survives_rebuild() -> None:
    with tempfile.TemporaryDirectory(prefix="long-fold-rebuild-") as temporary:
        root = Path(temporary) / "并入楔子后追加章节"
        make_legacy_stage1_library(root, OLD_BOUNDARIES)
        require(build_index(root, "--fold-prologue").returncode == 0, "并入楔子建索引失败")
        source = root / "原文" / "原文.txt"
        source.write_text(PROLOGUE_BOOK + "\n第七章 归来\n正文七。\n", encoding="utf-8")
        rebuilt = build_index(root, "--rebuild")
        payload = json.loads(rebuilt.stdout)
        indexed = rows(root / "chapter_index.csv")
        require(rebuilt.returncode == 0 and payload["pending_chapters"] == [7]
                and payload["folded_into_first_chapter"] == ["楔子"]
                and indexed[0]["source_chapter"] == "1" and indexed[6]["title"] == "归来",
                "重建必须沿用上次并入楔子的章号口径：" + rebuilt.stdout)
        # The source now lost chapters: the rebuild stops with a plain explanation.
        source.write_text(PROLOGUE_BOOK.split("第五章")[0], encoding="utf-8")
        shrunk = build_index(root, "--rebuild")
        message = json.loads(shrunk.stdout).get("author_message", "")
        require(shrunk.returncode == 2 and "换一个新目录" in message and author_text_is_plain(message),
                "重建对不上时必须给作者能看懂的出路：" + shrunk.stdout)
        unfolded = Path(temporary) / "楔子单独成章后重建"
        (unfolded / "原文").mkdir(parents=True)
        (unfolded / "原文" / "原文.txt").write_text(PROLOGUE_BOOK, encoding="utf-8")
        require(build_index(unfolded).returncode == 0, "无旧成果的楔子新书必须能建索引")
        mismatch = build_index(unfolded, "--rebuild", "--fold-prologue")
        mismatch_payload = json.loads(mismatch.stdout)
        require(mismatch.returncode == 2 and mismatch_payload["error"] == "chapter_mapping_ambiguous:position=1"
                and author_text_is_plain(mismatch_payload.get("author_message", "")),
                "重建改变章号口径时必须停下并说明：" + mismatch.stdout)
        # Polish #2: 已建好无楔子索引的书，在开头新增「序章」后直接 --rebuild 不得静默并入第 1 章，必须触发章号错位告警。
        prepended = Path(temporary) / "无楔子建表后新增序章"
        (prepended / "原文").mkdir(parents=True)
        base_no_prologue = "第一章 起程\n正文一。\n\n第二章 遇敌\n正文二。\n"
        (prepended / "原文" / "原文.txt").write_text(base_no_prologue, encoding="utf-8")
        require(build_index(prepended).returncode == 0, "无楔子新书初建索引失败")
        (prepended / "原文" / "原文.txt").write_text("序章 缘起\n序章内容。\n\n" + base_no_prologue, encoding="utf-8")
        prepended_res = build_index(prepended, "--rebuild")
        prepended_payload = json.loads(prepended_res.stdout)
        require(prepended_res.returncode == 2 and prepended_payload["error"] == "chapter_mapping_ambiguous:position=1"
                and author_text_is_plain(prepended_payload.get("author_message", "")),
                "已建无楔子索引后开头插序章必须拦下而非静默折叠：" + prepended_res.stdout)


def test_unchaptered_source_author_message_and_single_chapter_opt_in() -> None:
    # NEW-BUG-04: 无章节标题的原文默认报 chapter_heading_not_found 并附白话 author_message；
    # 传入 --allow-single-chapter 时按整篇单章建表，供后续 plan 正常消费。
    with tempfile.TemporaryDirectory(prefix="long-single-chapter-") as temporary:
        root = Path(temporary) / "无章标题文本"
        (root / "原文").mkdir(parents=True)
        (root / "原文" / "原文.txt").write_text(
            "林远推开院门，看见雪地上多了一串新脚印。\n\n他提着灯笼走到井边，井沿上挂着半块碎玉。\n",
            encoding="utf-8",
        )
        blocked = build_index(root)
        payload = json.loads(blocked.stdout)
        require(blocked.returncode == 2 and payload["error"] == "chapter_heading_not_found"
                and payload.get("author_message") and author_text_is_plain(payload["author_message"]),
                "无章标题原文必须返回白话 author_message：" + blocked.stdout)
        single = build_index(root, "--allow-single-chapter")
        single_payload = json.loads(single.stdout)
        require(single.returncode == 0 and single_payload["chapters"] == 1
                and single_payload["pending_chapters"] == [1],
                "--allow-single-chapter 应按单章建表：" + single.stdout)
        plan = run(MANAGE, "plan", "--root", root)
        require(plan.returncode == 0 and len(json.loads(plan.stdout)["batches"]) == 1,
                "单章索引必须能被 manage_analysis_run plan 正常消费：" + plan.stdout)


def test_cli_output_is_utf8_on_legacy_consoles() -> None:
    with tempfile.TemporaryDirectory(prefix="long-cp1252-") as temporary:
        root = Path(temporary)
        for encoding in ("cp1252", "gbk"):
            env = {"PYTHONIOENCODING": encoding}
            missing = run(INDEX, "--source", root / "不存在的原文.txt", "--output", root / "索引.csv",
                          extra_env=env)
            require(missing.returncode == 2 and "不存在的原文" in json.loads(missing.stdout)["error"],
                    f"{encoding} 控制台下错误路径必须输出 UTF-8 JSON 而不是崩溃：" + missing.stdout + missing.stderr)
            inspected = run(INSPECT, "--root", root / "不存在", extra_env=env)
            require(inspected.returncode == 2 and "不存在" in json.loads(inspected.stdout)["error"],
                    f"{encoding} 控制台下检查器必须输出 UTF-8")
            helped = run(INSPECT, "--help", extra_env=env)
            require(helped.returncode == 0 and "拆文库" in helped.stdout,
                    f"{encoding} 控制台下检查器的帮助必须能输出：" + helped.stderr[-300:])
            planned = run(MANAGE, "plan", "--root", root / "不存在", extra_env=env)
            require(planned.returncode == 2 and "不存在" in json.loads(planned.stdout)["detail"],
                    f"{encoding} 控制台下运行脚本必须输出 UTF-8")


CHART = RUNTIME / "render_relation_chart.py"


def test_relation_chart_never_falls_back_to_pinyin() -> None:
    with tempfile.TemporaryDirectory(prefix="long-chart-") as temporary:
        root = Path(temporary) / "测试书"
        (root / "角色").mkdir(parents=True)
        (root / "角色" / "角色关系.md").write_text(
            "# 角色关系\n\n| 关系ID | 主体 → 客体 | 关系动作/类型 | 表面关系 | 真实关系 | 触发事件 | 双方得失 | 变化后状态 | 证据等级 | 证据 |\n"
            "|---|---|---|---|---|---|---|---|---|---|\n"
            "| REL-001 | 林远 → 苏晴 | 保护 | 同门 | 暗中倾慕 | 山门遇险 | 林远受伤 | 信任 | A | 第3章 |\n"
            "| REL-002 | 苏晴 → 林远 | 依赖 | 同门 | 依赖 | 山门遇险 | 苏晴脱险 | 依赖 | A | 第3章 |\n"
            "| REL-003 | 林远 → 苏晴 | 背离 | 同门 | 对立 | 宗门大比 | 两败俱伤 | 反目 | B | 第9章 |\n",
            encoding="utf-8")
        for flags, env in (((), {}), (("--png",), {"STORY_ANALYZE_CHART_FONT": "none"})):
            result = run(CHART, "--root", root, *flags, extra_env=env)
            payload = json.loads(result.stdout)
            require(result.returncode == 0 and payload["ok"] and payload["png"] == [],
                    "关系图脚本失败：" + result.stdout + result.stderr)
            chart = (root / "人物关系图" / "人物关系图.md").read_text(encoding="utf-8")
            require("```mermaid" in chart and '["林远"]' in chart and '["苏晴"]' in chart
                    and "信任（山门遇险） → 反目（宗门大比）" in chart,
                    "Markdown 关系图必须保留中文人名和关系演变：" + chart)
            require(not list((root / "人物关系图").glob("*.png")), "没有中文字体时不能生成 PNG")
        require("人物关系图/人物关系图.md" in (payload.get("author_message") or ""),
                "画不了中文图片时必须用大白话告诉作者去看 Markdown 版：" + json.dumps(payload, ensure_ascii=False))
        missing = run(CHART, "--root", Path(temporary))
        require(missing.returncode == 2 and json.loads(missing.stdout)["author_message"],
                "缺关系表时必须给作者能看懂的原因")


def load_chart_module():  # noqa: ANN201 - module object
    import importlib.util
    spec = importlib.util.spec_from_file_location("render_relation_chart_under_test", CHART)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def test_relation_chart_font_choice() -> None:
    chart = load_chart_module()

    class Face:
        def __init__(self, covered, family: str = "Test") -> None:
            self.covered = covered
            self.family_name = family

        def get_char_index(self, codepoint: int) -> int:
            return 1 if self.covered(chr(codepoint)) else 0

    def cjk_only(char: str) -> bool:
        return char != "\U00020000" and ord(char) < 0x1F000 and char != "⚔"

    faces = {
        "/System/Library/Fonts/LastResort.otf": Face(lambda char: True, "LastResort"),
        "/fonts/AdobeBlank.otf": Face(lambda char: True, "Adobe Blank"),
        "/fonts/NotoSansCJK.ttc": Face(cjk_only),
    }
    chart.font_candidates = lambda: list(faces)
    chart.font_face = lambda path: faces[path]
    os.environ.pop("STORY_ANALYZE_CHART_FONT", None)
    path, missing = chart.find_cjk_font(chart.png_text("🐉龙君⚔ → 林远"))
    require(path == "/fonts/NotoSansCJK.ttc" and not missing,
            "表情和符号应从图片文字里去掉，不能因此放弃中文字体：%s %s" % (path, missing))
    path, missing = chart.find_cjk_font(chart.png_text("\U00020000祖 林远"))
    require(path is None and missing == ["\U00020000"],
            "中文字体缺字时不能退到 LastResort 这类只画方框的兜底字体：%s %s" % (path, missing))
    cjk_face = faces.pop("/fonts/NotoSansCJK.ttc")
    require(chart.find_cjk_font("林远") == (None, []), "只剩兜底字体时等同于没有中文字体")
    faces["/fonts/NotoSansCJK.ttc"] = cjk_face

    with tempfile.TemporaryDirectory(prefix="long-chart-font-") as temporary:
        root = Path(temporary) / "测试书"
        (root / "角色").mkdir(parents=True)
        (root / "角色" / "角色关系.md").write_text(
            "| 主体 → 客体 | 变化后状态 |\n|---|---|\n| \U00020000祖 → 林远 | 师徒 |\n", encoding="utf-8")
        chart.matplotlib_available = lambda: True
        payload = chart.render(root, True)
        require(payload["png"] == [] and "显示不了" in payload["author_message"]
                and "没有找到能显示中文的字体" not in payload["author_message"],
                "有中文字体只是缺字时，要照实说缺哪几个字：" + json.dumps(payload, ensure_ascii=False))
        faces["/fonts/NotoSansCJK.ttc"] = Face(lambda char: True)

        def broken_draw(*_args: object) -> list[str]:
            raise RuntimeError("draw failed")

        chart.draw_png = broken_draw
        payload = chart.render(root, True)
        require(payload["ok"] and (root / "人物关系图" / "人物关系图.md").is_file() and payload["author_message"],
                "画图片出错时 Markdown 关系图必须已经写好：" + json.dumps(payload, ensure_ascii=False))


def test_relation_chart_mermaid_edge_cases() -> None:
    with tempfile.TemporaryDirectory(prefix="long-chart-mermaid-") as temporary:
        root = Path(temporary) / "测试书"
        (root / "角色").mkdir(parents=True)
        (root / "角色" / "角色关系.md").write_text(
            "| 关系ID | 主体 → 客体 | 关系动作/类型 | 变化后状态 |\n|---|---|---|---|\n"
            "| R1 | ** → 林远 | ** | %%{init: {}}%% |\n"
            "| R2 | 林远 ↔ 苏晴 | 同盟 | 同盟 |\n"
            "| R3 | 林远 -> 苏晴 -> 赵三 | 利用 | 利用 |\n"
            "| R4 | 只有一个人 | 敌对 | 敌对 |\n",
            encoding="utf-8")
        result = run(CHART, "--root", root)
        payload = json.loads(result.stdout)
        chart = (root / "人物关系图" / "人物关系图.md").read_text(encoding="utf-8")
        block = chart.split("```mermaid", 1)[1].split("```", 1)[0]
        require(result.returncode == 0 and '[""]' not in block and '|""|' not in block and "%%" not in block,
                "Mermaid 标签清洗后为空或含 %% 时必须换成占位词：" + block)
        require(re.search(r'p\d+ -->\|"同盟"\| p\d+', block) and block.count('-->|"同盟"|') == 1
                and "苏晴 → 林远：同盟" in chart and "苏晴 → 赵三：利用" in chart,
                "↔ 要画成双向、链式关系要逐段画出：" + chart)
        require(payload["skipped_rows"] == 1 and "1 行" in (payload["author_message"] or ""),
                "认不出的关系行要报出数量：" + result.stdout)


def test_digest_reads_observations_and_fields_without_whole_caches() -> None:
    with tempfile.TemporaryDirectory(prefix="long-digest-") as temporary:
        root = Path(temporary) / "书"
        write_source_and_index(root, 6)
        plan = json.loads(run(MANAGE, "plan", "--root", root, "--intent", "continue").stdout)
        model = root / "_analysis_cache" / "输入.md"
        model.parent.mkdir(parents=True, exist_ok=True)
        for batch in plan["batches"]:
            start, end = batch["chapter_range"]
            text = compact_output(start, end, tone="紧张", theme="悬念").replace(
                "因果连续，下一批继续核查代价。", f"观察标记-{start}-{end}")
            model.write_text(text, encoding="utf-8")
            committed = run(MANAGE, "commit", "--root", root, "--input", model, "--batch-id", batch["batch_id"],
                            "--range-sha256", batch["range_sha256"], *[
                                item for source in batch["source_files"] for item in ("--source-file", source)])
            require(committed.returncode == 0, committed.stdout + committed.stderr)
        # A stray cache that no committed batch owns must not leak into the digest.
        stray = root / "_analysis_cache" / "legacy" / "批次-RAW-1-3.old.md"
        stray.parent.mkdir(parents=True, exist_ok=True)
        stray.write_text("观察标记-陈旧", encoding="utf-8")

        observed = run(MANAGE, "digest", "--root", root, "--part", "observations")
        require(observed.returncode == 0, observed.stdout + observed.stderr)
        text = observed.stdout
        require(text.index("观察标记-1-3") < text.index("观察标记-4-6"), "观察必须按章序输出")
        require("## RAW-1-3（第1-3章）" in text, "每段观察必须带批次与章节范围标题")
        require("CHAPTER_START" not in text and "P1 " not in text and "陈旧" not in text,
                "观察输出不能夹带逐章块或非本批缓存")
        windowed = run(MANAGE, "digest", "--root", root, "--part", "observations", "--chapters", "5-6").stdout
        require("观察标记-4-6" in windowed and "观察标记-1-3" not in windowed, "章节窗口必须按范围重叠筛批次")

        fields = run(MANAGE, "digest", "--root", root, "--part", "chapters", "--chapters", "2-3",
                     "--fields", "涉及,三维节奏", "--points", "brief").stdout
        require("### 第2章" in fields and "### 第3章" in fields and "### 第1章" not in fields, "逐章窗口不对")
        require("- 涉及：人物甲、人物乙" in fields, "字段必须按摘要标签抽取")
        require("P1 节拍1｜行动｜紧张" in fields, "简表情节点必须给标题、映射后类型与基调")
        require("人物甲在第2章完成第1步" not in fields, "brief 不带白描")
        full = run(MANAGE, "digest", "--root", root, "--part", "chapters", "--chapters", "2", "--points", "full").stdout
        require("人物甲在第2章完成第1步" in full and "基调：紧张" in full, "full 带白描与基调")
        bad = run(MANAGE, "digest", "--root", root, "--part", "chapters", "--fields", "不存在的字段")
        require(bad.returncode == 2 and json.loads(bad.stdout)["error"] == "unknown_summary_field", "未知字段必须拒绝")
        empty = run(MANAGE, "digest", "--root", root, "--part", "chapters")
        require(empty.returncode == 2 and json.loads(empty.stdout)["error"] == "digest_empty_request", "空请求必须拒绝")


def test_digest_reads_zero_padded_chapter_summaries() -> None:
    with tempfile.TemporaryDirectory(prefix="long-digest-padded-") as temporary:
        root = Path(temporary) / "零填充摘要书"
        chapter_dir = root / "章节"
        chapter_dir.mkdir(parents=True)
        (chapter_dir / "第001章_摘要.md").write_text(
            "## 第1章\n\n**关键事件**：\n1. 林远推开旧城石门\n",
            encoding="utf-8",
        )
        (chapter_dir / "第002章_摘要.md").write_text(
            "## 第2章\n\n**关键事件**：\n1. 苏晴交出半块玉牌\n",
            encoding="utf-8",
        )
        res = run(MANAGE, "digest", "--root", root, "--part", "chapters", "--fields", "关键事件", "--points", "none")
        require(res.returncode == 0, "零填充摘要文件 digest 不得报 ENOENT：" + res.stdout + res.stderr)
        require("### 第1章" in res.stdout and "林远推开旧城石门" in res.stdout, "第001章摘要内容缺失：" + res.stdout)
        require("### 第2章" in res.stdout and "苏晴交出半块玉牌" in res.stdout, "第002章摘要内容缺失：" + res.stdout)
        # 同章同时存在零填充与非零填充文件名时按章去重，且优先规范名 第1章_摘要.md。
        (chapter_dir / "第1章_摘要.md").write_text(
            "## 第1章\n\n**关键事件**：\n1. 规范摘要覆盖旧零填充\n",
            encoding="utf-8",
        )
        deduped = run(MANAGE, "digest", "--root", root, "--part", "chapters", "--fields", "关键事件", "--points", "none")
        require(deduped.returncode == 0, deduped.stdout + deduped.stderr)
        require(deduped.stdout.count("### 第1章") == 1 and "规范摘要覆盖旧零填充" in deduped.stdout,
                "同章多份摘要应按章去重并优先规范文件名：" + deduped.stdout)


HOOK_CLI = ROOT / "skills" / "story-setup" / "references" / "templates" / "hooks" / "story_hook_cli.js"


def test_plan_next_prints_only_upcoming_batches() -> None:
    with tempfile.TemporaryDirectory(prefix="long-plan-next-") as temporary:
        root = Path(temporary) / "书"
        write_source_and_index(root, 10)
        full = json.loads(run(MANAGE, "plan", "--root", root, "--intent", "continue").stdout)
        require(full["remaining_batches"] == len(full["batches"]) == 4, "默认输出全部批次并给出总数")
        require(full["summary_gaps"] == list(range(1, 11)), "默认 summary_gaps 仍是逐章列表")
        nxt = json.loads(run(MANAGE, "plan", "--root", root, "--intent", "continue", "--next", "1").stdout)
        require([b["batch_id"] for b in nxt["batches"]] == [full["batches"][0]["batch_id"]], "--next 1 只给下一批")
        require(nxt["batches"][0] == full["batches"][0], "下一批的内容与全量计划一致")
        require(nxt["remaining_batches"] == 4 and nxt["summary_gaps"] == ["1-10"], "--next 仍给总数，缺口压成区间")
        count = json.loads(run(MANAGE, "plan", "--root", root, "--intent", "continue", "--next", "0").stdout)
        require(count["batches"] == [] and count["remaining_batches"] == 4, "--next 0 只看进度")
        bad = run(MANAGE, "plan", "--root", root, "--intent", "continue", "--next", "-1")
        require(bad.returncode == 2 and json.loads(bad.stdout)["error"] == "invalid_next", "负数必须拒绝")


def test_plan_carries_every_dispatch_field() -> None:
    """Everything the extractor needs per batch comes from plan, including the handoff cache."""
    template = (ROOT / "skills" / "story-setup" / "references" / "templates" / "agents" / "chapter-extractor.md")
    require("plan_mode" not in template.read_text(encoding="utf-8"), "extractor 不能要求 plan 不输出的 plan_mode")
    ops = (ROOT / "skills" / "story-long-analyze" / "references" / "pipeline-ops.md").read_text(encoding="utf-8")
    dispatch = ops.split("## 4. 执行与提交一个批次", 1)[1].split("子代理把完整输出写进", 1)[0]
    with tempfile.TemporaryDirectory(prefix="long-plan-dispatch-") as temporary:
        root = Path(temporary) / "书"
        write_source_and_index(root, 10)
        plan = json.loads(run(MANAGE, "plan", "--root", root).stdout)
        fields = ("batch_id", "input_kind", "source_files", "chapter_chars", "min_plot_points", "input_file", "handoff_cache")
        for name in fields:
            require(name in dispatch, f"pipeline-ops 派发清单缺 {name}")
            require(all(name in batch for batch in plan["batches"]), f"plan 每批必须输出 {name}")
        first = plan["batches"][0]
        require(first["input_file"] == "_analysis_cache/输入-RAW-1-3.md", first["input_file"])
        require(first["handoff_cache"] is None, "还没有已提交批次时不给交接")

        def commit(batch: dict) -> None:
            start, end = batch["chapter_range"]
            model = Path(temporary) / "model.md"
            model.write_text(compact_output(start, end), encoding="utf-8")
            result = run(MANAGE, "commit", "--root", root, "--input", model, "--batch-id", batch["batch_id"],
                         "--range-sha256", batch["range_sha256"])
            require(result.returncode == 0, result.stdout)

        commit(first)
        nxt = json.loads(run(MANAGE, "plan", "--root", root, "--next", "3").stdout)["batches"]
        require([b["handoff_cache"] for b in nxt] == ["_analysis_cache/批次-RAW-1-3.md"] * 3,
                "同一轮都读本批起章之前最近的已提交批次：" + json.dumps(nxt, ensure_ascii=False))
        commit(next(b for b in nxt if b["batch_id"] == "RAW-7-9"))
        after = {b["batch_id"]: b["handoff_cache"] for b in json.loads(run(MANAGE, "plan", "--root", root).stdout)["batches"]}
        require(after == {"RAW-4-6": "_analysis_cache/批次-RAW-1-3.md", "RAW-10-10": "_analysis_cache/批次-RAW-7-9.md"},
                "乱序提交后各批取起章之前最近的已提交批次：%s" % after)


def test_plot_point_floor_scales_with_chapter_length() -> None:
    """A ~540-char prologue cannot be held to the 6-point floor of a normal chapter."""
    with tempfile.TemporaryDirectory(prefix="long-plot-floor-") as temporary:
        root = Path(temporary) / "书"
        write_source_and_index(root, 2, body_chars={1: 540, 2: 2400})
        batch = json.loads(run(MANAGE, "plan", "--root", root).stdout)["batches"][0]
        require(batch["batch_id"] == "RAW-1-2", batch["batch_id"])
        short_floor, long_floor = batch["min_plot_points"]
        require(short_floor == max(1, min(6, (batch["chapter_chars"][0] + 175) // 350)) == 2,
                f"楔子下限按字数÷350：{batch}")
        require(long_floor == 6, "正常长度章节下限为 6")
        model = Path(temporary) / "model.md"

        def commit(points: dict[int, int]) -> subprocess.CompletedProcess[str]:
            model.write_text(compact_output(1, 2, points=points), encoding="utf-8")
            return run(MANAGE, "commit", "--root", root, "--input", model, "--batch-id", "RAW-1-2",
                       "--range-sha256", batch["range_sha256"])

        for points, label in (({1: 1, 2: 8}, "楔子低于下限"), ({1: 2, 2: 5}, "正常章少于6")):
            refused = commit(points)
            require(refused.returncode != 0 and json.loads(refused.stdout)["error"] == "plot_point_count"
                    and not (root / "章节").exists(), f"{label}必须整批拒收")
        accepted = commit({1: 2, 2: 8})
        require(accepted.returncode == 0, "楔子 2 个情节点、正常章 8 个情节点应当通过：" + accepted.stdout)

        mega = Path(temporary) / "超长章与花括号"
        write_source_and_index(mega, 1, body_chars={1: 6000})
        mega_batch = json.loads(run(MANAGE, "plan", "--root", mega).stdout)["batches"][0]
        mega_text = compact_output(1, 1, points=35).replace(
            '原文定位词“正文1”', '原文定位词“系统提示：{} 与 {已激活}”'
        ).replace(
            "P1 **节拍1**：类型动作 | 人物甲在第1章完成第1步。 | 涉及人物甲,人物乙 | 地点旧城",
            "P1 **节拍1**：类型动作 | 人物甲看见符号 {}。 | 涉及人物甲,人物乙 | 地点旧城\n原文摘录：面板弹出 {奖励已发放}",
        )
        model.write_text(mega_text, encoding="utf-8")
        mega_ok = run(MANAGE, "commit", "--root", mega, "--input", model, "--batch-id", "RAW-1-1",
                      "--range-sha256", mega_batch["range_sha256"])
        require(mega_ok.returncode == 0, "6000 字合并章 35 个情节点及原文 {} 引用应当通过：" + mega_ok.stdout)

        spaced_placeholder = Path(temporary) / "带空格占位符"
        write_source_and_index(spaced_placeholder, 1, body_chars={1: 2400})
        sp_batch = json.loads(run(MANAGE, "plan", "--root", spaced_placeholder).stdout)["batches"][0]
        for bad_text, label in (
            (compact_output(1, 1).replace("人物在本章完成一次可核查推进。", "{1-2 句概括全文}"), "带空格的章级占位符"),
            (compact_output(1, 1).replace("人物甲在第1章完成第1步。", "{一句话 客观白描}"), "带空格的情节点占位符"),
        ):
            model.write_text(bad_text, encoding="utf-8")
            bad_res = run(MANAGE, "commit", "--root", spaced_placeholder, "--input", model,
                          "--batch-id", "RAW-1-1", "--range-sha256", sp_batch["range_sha256"])
            require(bad_res.returncode != 0 and json.loads(bad_res.stdout)["error"] == "template_placeholder",
                    f"{label}必须被拦住：" + bad_res.stdout)

        md_gap = Path(temporary) / "标题变体与跳号"
        md_gap.mkdir()
        src = md_gap / "原文.txt"
        out = md_gap / "chapter_index.csv"
        src.write_text(
            "# 卷一 山雨\n\n## 第一回 起风\n"
            + "第三章的内容他翻来覆去看了三遍，越看越觉得这封信背面的印章不像寻常商号的手笔，倒像北境军镇流出来的旧物，一时不敢声张只能压在箱底。\n\n"
            + "## 第三回 惊雷\n正文二。\n",
            encoding="utf-8",
        )
        gap_res = run(INDEX, "--source", src, "--output", out, "--locator-path", "原文/原文.txt")
        gap_payload = json.loads(gap_res.stdout)
        require(gap_res.returncode == 0
                and [r["source_chapter"] for r in rows(out)] == ["1", "3"]
                and rows(out)[0]["volume"] == "山雨"
                and len(gap_payload["numbering_anomalies"]) == 1
                and gap_payload["numbering_anomalies"][0]["kind"] == "chapter_number_gap",
                "Markdown 标题、章回体、超长正文句防误判与原书跳号直接建表必须生效：" + gap_res.stdout)

        real_variants = Path(temporary) / "语料标题与正文抗误切"
        real_variants.mkdir()
        rv_src = real_variants / "原文.txt"
        rv_out = real_variants / "chapter_index.csv"
        rv_src.write_text(
            "第1章，稻花\n"
            "第一部分是以黄江为界，黄江以南为南境。\n"
            "第一卷是总纲，说了有神，无神。\n"
            "第一回合，完胜！\n"
            "第一节课是数学课。\n\n"
            "第2章难道他就是那个武道宗师？\n\n"
            "第二章难道他就是那个武道宗师？\n"
            "正文二。\n"
            "第二卷《玄天真经》第3章至10章\n\n"
            "第二卷《玄天真经》第3章冰天雪地\n\n"
            "第3章\n"
            "正文三。\n"
            "第4章 你可以质疑人品，但别质疑圣体\n"
            "第四章你可以质疑人品，但不能质疑圣体！\n"
            "正文四。\n"
            "第五章 第一次的亲密接触\n"
            "第86章\n"
            "正文五。\n",
            encoding="utf-8",
        )
        rv_res = run(INDEX, "--source", rv_src, "--output", rv_out, "--locator-path", "原文/原文.txt")
        require(rv_res.returncode == 0, "真实语料无空格带标点标题与紧邻重复标题必须通过：" + rv_res.stdout)
        rv_rows = rows(rv_out)
        require([r["source_chapter"] for r in rv_rows] == ["1", "2", "3", "4", "5"], f"章号序列异常：{rv_rows}")
        require([r["title"] for r in rv_rows] == ["稻花", "难道他就是那个武道宗师？", "冰天雪地", "你可以质疑人品，但别质疑圣体", "第一次的亲密接触"], f"标题清洗异常：{rv_rows}")
        require(rv_rows[2]["volume"] == "《玄天真经》", f"书名号卷名解析异常：{rv_rows[2]}")


def test_plan_chapter_window() -> None:
    with tempfile.TemporaryDirectory(prefix="long-plan-window-") as temporary:
        root = Path(temporary) / "书"
        write_source_and_index(root, 20)
        plan = json.loads(run(MANAGE, "plan", "--root", root, "--chapters", "7-12").stdout)
        require([b["batch_id"] for b in plan["batches"]] == ["RAW-7-9", "RAW-10-12"], json.dumps(plan["batches"], ensure_ascii=False))
        require(plan["remaining_batches"] == 2 and plan["chapter_window"] == [7, 12], "窗口只数窗口内的批次")
        nxt = json.loads(run(MANAGE, "plan", "--root", root, "--chapters", "7-12", "--next", "1").stdout)
        require([b["batch_id"] for b in nxt["batches"]] == ["RAW-7-9"] and nxt["remaining_batches"] == 2, "窗口可与 --next 同用")
        for bad in ("12-7", "30-40"):
            refused = run(MANAGE, "plan", "--root", root, "--chapters", bad)
            require(refused.returncode == 2 and json.loads(refused.stdout)["error"] == "invalid_chapter_window", bad)


def test_extractor_self_check_patterns_match_commit_format() -> None:
    """The Grep self-check in the extractor template must count exactly what commit accepts."""
    template = (ROOT / "skills" / "story-setup" / "references" / "templates" / "agents" / "chapter-extractor.md")
    section = template.read_text(encoding="utf-8").split("10. **写完先用 Grep", 1)[1].split("任一项对不上", 1)[0]
    patterns = re.findall(r"`(\^[^`]+)`", section)
    require(len(patterns) == 4, f"自查模式应为 P 行、标题行、标签行、字段行四条：{patterns}")
    point, header, tag, field = (re.compile(p, re.MULTILINE) for p in patterns)
    good = compact_output(4, 6, tone="紧张", theme="悬念", points=12)
    points = len(point.findall(good))
    require(points == 36, f"夹具应有 36 个情节点：{points}")
    require(len(header.findall(good)) == points and len(tag.findall(good)) == points, "合格输出的标题行与标签行必须等于情节点数")
    require(len(field.findall(good)) == 10 * 3, "合格输出的十个章级字段必须每章各一")
    no_title = good.replace("P1 **节拍1**：类型动作", "P1 类型动作", 1)
    require(len(header.findall(no_title)) == points - 1, "漏加粗短标题必须查得出")
    no_tag = good.replace("\n\n主题标签悬念 | 基调：紧张", "", 1)
    require(len(tag.findall(no_tag)) == points - 1, "漏主题标签｜基调行必须查得出")
    no_people = good.replace("**涉及人物**：人物甲、人物乙\n", "", 1)
    require(len(field.findall(no_people)) == 10 * 3 - 1, "漏涉及人物必须查得出")


def test_extractor_write_guard() -> None:
    node = shutil.which("node")
    if not node:
        print("SKIP: test_extractor_write_guard (node absent)")
        return
    with tempfile.TemporaryDirectory(prefix="extractor-guard-") as temporary:
        project = Path(temporary) / "项目"
        book = project / "拆文库" / "书"
        (book / "_analysis_cache").mkdir(parents=True)
        (book / "chapter_index.csv").write_text("chapter\n", encoding="utf-8")
        bare = project / "拆文库" / "空目录"
        (bare / "_analysis_cache").mkdir(parents=True)

        def guard(file_path: str | None, raw: str | None = None) -> subprocess.CompletedProcess[str]:
            payload = raw if raw is not None else json.dumps(
                {"tool_name": "Write", "tool_input": {"file_path": file_path, "content": "x"}}, ensure_ascii=False)
            return subprocess.run([node, str(HOOK_CLI), "analysis-input-guard"], input=payload, text=True,
                                  encoding="utf-8", capture_output=True, check=False,
                                  env={**os.environ, "CLAUDE_PROJECT_DIR": str(project)})

        allowed = [book / "_analysis_cache" / "输入-RAW-4-6.md", book / "_analysis_cache" / "输入-REUSE-1-3.md"]
        for path in allowed:
            result = guard(str(path))
            require(result.returncode == 0, f"合法输入文件必须放行：{path} {result.stderr}")
        require(guard("拆文库/书/_analysis_cache/输入-RAW-7-9.md").returncode == 0, "相对路径按项目根解析后放行")
        dotdot_book = project / "..draft"
        (dotdot_book / "_analysis_cache").mkdir(parents=True)
        (dotdot_book / "chapter_index.csv").write_text("chapter\n", encoding="utf-8")
        require(guard(str(dotdot_book / "_analysis_cache" / "输入-RAW-1-3.md")).returncode == 0,
                "..draft 子目录名不得被误判为项目目录外")
        if os.name != "nt":
            project_link = Path(temporary) / "项目软链"
            project_link.symlink_to(project)
            payload = json.dumps(
                {"tool_name": "Write", "tool_input": {"file_path": str(book.resolve() / "_analysis_cache" / "输入-RAW-4-6.md"), "content": "x"}},
                ensure_ascii=False,
            )
            sym_res = subprocess.run(
                [node, str(HOOK_CLI), "analysis-input-guard"],
                input=payload,
                text=True,
                encoding="utf-8",
                capture_output=True,
                check=False,
                env={**os.environ, "CLAUDE_PROJECT_DIR": str(project_link)},
            )
            require(sym_res.returncode == 0, f"软链项目根与 realpath 目标路径必须放行：{sym_res.stderr}")
        blocked = {
            "文件名不对": book / "_analysis_cache" / "输入.md",
            "写缓存本体": book / "_analysis_cache" / "批次-RAW-4-6.md",
            "章号倒置": book / "_analysis_cache" / "输入-RAW-6-4.md",
            "写摘要": book / "章节" / "第4章_摘要.md",
            "非拆文目录": bare / "_analysis_cache" / "输入-RAW-1-3.md",
            "项目外": Path(temporary) / "外面" / "_analysis_cache" / "输入-RAW-1-3.md",
        }
        for label, path in blocked.items():
            result = guard(str(path))
            require(result.returncode == 2 and "chapter-extractor 写入被拦截" in result.stderr,
                    f"{label} 必须阻断：{result.returncode} {result.stderr}")
        require(guard(None, raw="不是 JSON").returncode == 0, "读不到输入时放行，交给提交校验")
        edit_ok = json.dumps({"tool_name": "Edit", "tool_input": {"file_path": str(allowed[0]),
                              "old_string": "a", "new_string": "b"}}, ensure_ascii=False)
        require(guard(None, raw=edit_ok).returncode == 0, "Edit 自己的输入文件放行")
        edit_bad = json.dumps({"tool_name": "Edit", "tool_input": {"file_path": str(blocked["写摘要"]),
                               "old_string": "a", "new_string": "b"}}, ensure_ascii=False)
        require(guard(None, raw=edit_bad).returncode == 2, "Edit 其他文件同样阻断")


def test_invalid_root_exits_nonzero() -> None:
    with tempfile.TemporaryDirectory(prefix="long-runtime-root-") as temporary:
        missing = Path(temporary) / "不存在"
        require(run(INSPECT, "--root", missing).returncode != 0, "错误 root 必须非零退出")
        for args in (("plan", "--root", missing), ("digest", "--root", missing, "--part", "observations")):
            require(run(MANAGE, *args).returncode != 0, f"错误 root 必须非零退出：{args[0]}")


def main() -> int:
    test_index_contract()
    test_invalid_root_exits_nonzero()
    test_index_existing_supported_forms()
    test_inspection_legacy_and_partial()
    test_plan_commit_repair_and_state_preservation()
    test_split_survives_replanning()
    test_panlong_acceptance_samples()
    test_audit_recovery_regressions()
    test_audit_stage_and_mapping_regressions()
    test_legacy_prologue_alignment()
    test_legacy_summaries_prologue_way_out()
    test_legacy_table_title_variants()
    test_fold_prologue_survives_rebuild()
    test_unchaptered_source_author_message_and_single_chapter_opt_in()
    test_cli_output_is_utf8_on_legacy_consoles()
    test_relation_chart_never_falls_back_to_pinyin()
    test_relation_chart_font_choice()
    test_relation_chart_mermaid_edge_cases()
    test_digest_reads_observations_and_fields_without_whole_caches()
    test_digest_reads_zero_padded_chapter_summaries()
    test_extractor_write_guard()
    test_extractor_self_check_patterns_match_commit_format()
    test_plan_next_prints_only_upcoming_batches()
    test_plan_carries_every_dispatch_field()
    test_plot_point_floor_scales_with_chapter_length()
    test_plan_chapter_window()
    test_subcommand_help_outputs_flags()
    test_mixed_headings_relation_col_and_onomatopoeia()
    test_locator_path_normalization_and_prose_stats_index_hint()
    test_corpus_driven_long_analyze_fixes()
    test_short_analyze_scripts_and_validator()
    test_scene_progression_validators_long_and_short()
    print("OK: single-state long-analyze runtime regressions passed")
    return 0


def test_locator_path_normalization_and_prose_stats_index_hint() -> None:
    with tempfile.TemporaryDirectory(prefix="long-track7c-") as temporary:
        area = Path(temporary)
        book = area / "定位测试书"
        (book / "原文").mkdir(parents=True)
        src = book / "原文" / "原文.txt"
        src.write_text(
            "第1章 起步\n雨夜点灯，他推开了门。\n\n第2章 转折\n“你来了？”她问。\n",
            encoding="utf-8",
        )
        # 1) Bare relative --locator-path without 原文/ prefix auto-normalizes under 原文/
        out_csv = book / "chapter_index.csv"
        res_bare = run(INDEX, "--source", src, "--output", out_csv, "--locator-path", "原文.txt")
        require(res_bare.returncode == 0, f"相对 --locator-path 应自动补 原文/ 前缀：{res_bare.stdout}{res_bare.stderr}")
        idx_rows = rows(out_csv)
        require(idx_rows[0]["source_locator"].startswith("原文/原文.txt:L"), f"locator 前缀异常：{idx_rows[0]}")

        # 2) Path traversal & absolute paths must still be rejected
        for bad in ("../outside.txt", "原文/../escape.txt", "/etc/passwd"):
            res_bad = run(INDEX, "--source", src, "--output", book / "bad.csv", "--locator-path", bad)
            require(res_bad.returncode != 0, f"越界 --locator-path 必须拒绝({bad})：{res_bad.stdout}")
            bad_payload = json.loads(res_bad.stdout)
            require(bad_payload.get("error") == "locator_path_must_stay_under_original", f"错误码异常({bad})：{bad_payload}")

        # 3) prose-stats --root missing <root>/chapter_index.csv gives clear author_message & hints meta/ fallback + supports --index
        meta_dir = book / "meta"
        meta_dir.mkdir(parents=True)
        meta_csv = meta_dir / "chapter_index.csv"
        out_csv.replace(meta_csv)
        res_missing = run(MANAGE, "prose-stats", "--root", book, "--chapters", "1-2")
        require(res_missing.returncode != 0, f"缺根目录索引应非零退出：{res_missing.stdout}")
        miss_payload = json.loads(res_missing.stdout)
        require(miss_payload.get("error") == "chapter_index_required", f"错误码异常：{miss_payload}")
        require("chapter_index.csv" in (miss_payload.get("author_message") or "") and "--index" in (miss_payload.get("author_message") or ""), f"缺少清晰定位提示：{miss_payload}")

        res_custom = run(MANAGE, "prose-stats", "--root", book, "--index", meta_csv, "--chapters", "1-2", "--format", "json")
        require(res_custom.returncode == 0, f"prose-stats --index 应成功：{res_custom.stdout}{res_custom.stderr}")
        custom_payload = json.loads(res_custom.stdout)
        require(custom_payload.get("ok") is True and len(custom_payload.get("chapters") or []) == 2, f"prose-stats --index 数据异常：{custom_payload}")


def test_mixed_headings_relation_col_and_onomatopoeia() -> None:
    with tempfile.TemporaryDirectory(prefix="long-track4c-") as temporary:
        area = Path(temporary)
        # 1) Mixed headings: 序章 + 正文 第1章 + spaced empty 第 2 章 + Chapter 3 + 4. 数字标题
        book = area / "混排书"
        (book / "原文").mkdir(parents=True)
        (book / "原文" / "原文.txt").write_text(
            "序章 引子\n雨夜开篇。\n\n"
            "正文 第1章 起步\n风吹过院门，故事从这里开始。\n\n"
            "第 2 章 空章标题\n\n"
            "Chapter 3 英文章\n山路尽头亮起一盏灯。\n\n"
            "4. 数字续接\n天亮时队伍抵达北城。\n",
            encoding="utf-8",
        )
        res = build_index(book)
        require(res.returncode == 0, f"混排建索引失败：{res.stdout}{res.stderr}")
        payload = json.loads(res.stdout)
        require(payload["chapters"] == 5 and payload["empty_chapters"] == 1, f"混排切章异常：{payload}")
        idx_rows = rows(book / "chapter_index.csv")
        require([r["source_chapter"] for r in idx_rows] == ["序章", "1", "2", "3", "4"], f"章号错乱：{idx_rows}")
        require(idx_rows[2]["status"] == "empty", f"带空格空章应标记 empty：{idx_rows[2]}")

        # 2) render_relation_chart.py: header column named `关系`
        (book / "角色").mkdir(parents=True)
        (book / "角色" / "角色关系.md").write_text(
            "| 主体 → 客体 | 关系 |\n|---|---|\n| 陆远 → 陈霜 | 师徒反目 |\n",
            encoding="utf-8",
        )
        chart_res = run(CHART, "--root", book)
        require(chart_res.returncode == 0, f"关系图生成失败：{chart_res.stdout}{chart_res.stderr}")
        md_text = (book / "人物关系图" / "人物关系图.md").read_text(encoding="utf-8")
        require("师徒反目" in md_text, f"表头「关系」未读取真实边标签：{md_text}")

        # 3) manage_analysis_run.js prose-stats: quoted onomatopoeia skipped + 1-based pos + markdown heading stripped
        sample = area / "拟声.txt"
        sample.write_text("门铃“滴”地响了一声。\n他推开门。\n“你来了？”\n", encoding="utf-8")
        ps = run(MANAGE, "prose-stats", "--file", sample, "--format", "json")
        require(ps.returncode == 0, f"prose-stats 失败：{ps.stdout}{ps.stderr}")
        ps_data = json.loads(ps.stdout)
        require(ps_data["aggregate"]["first_dialogue_pos"] > 10, f"双引号拟声词不应被误计为首句对话：{ps_data}")

        lead_dialog = area / "首句对话.txt"
        lead_dialog.write_text("「开门！」\n他转身走了。\n", encoding="utf-8")
        ps2 = run(MANAGE, "prose-stats", "--file", lead_dialog, "--format", "json")
        require(ps2.returncode == 0, f"prose-stats 首句对话失败：{ps2.stdout}{ps2.stderr}")
        ps2_data = json.loads(ps2.stdout)
        require(ps2_data["aggregate"]["first_dialogue_pos"] == 1, f"首句对话字位应为 1-based 第 1 字：{ps2_data}")


def test_subcommand_help_outputs_flags() -> None:
    prose_help = run(MANAGE, "prose-stats", "--help")
    assert prose_help.returncode == 0, prose_help.stderr
    assert "--file PATH" in prose_help.stdout, prose_help.stdout
    assert "--format json|markdown" in prose_help.stdout, prose_help.stdout
    plan_help = run(MANAGE, "plan", "--help")
    assert plan_help.returncode == 0, plan_help.stderr
    assert "--expected-chapters N" in plan_help.stdout, plan_help.stdout
    split_help = run(MANAGE, "split", "--help")
    assert split_help.returncode == 0, split_help.stderr
    assert "[--at CHAPTER]" in split_help.stdout, split_help.stdout


def test_corpus_driven_long_analyze_fixes() -> None:
    with tempfile.TemporaryDirectory(prefix="long-corpus-fixes-") as temporary:
        area = Path(temporary)
        # 1) build_chapter_index: prose starting with 第X章 ending in 。 must NOT split; real ！/？ titles MUST split
        book = area / "切章测试"
        (book / "原文").mkdir(parents=True)
        src = book / "原文" / "原文.txt"
        src.write_text(
            "第1章 开局选道士！\n"
            "他合上书叹道。\n"
            "第一章还没看完呢。\n"
            "正文继续。\n\n"
            "第2章 他到底要干嘛？\n"
            "第二章正文。\n",
            encoding="utf-8",
        )
        res = run(INDEX, "--source", src, "--output", book / "chapter_index.csv", "--locator-path", "原文/原文.txt")
        require(res.returncode == 0, f"建索引失败：{res.stdout}{res.stderr}")
        idx = rows(book / "chapter_index.csv")
        require(len(idx) == 2, f"正文句「第一章还没看完呢。」不应误切为章节：{idx}")
        require(idx[0]["title"] == "开局选道士！" and idx[1]["title"] == "他到底要干嘛？", f"感叹/问号章名丢失：{idx}")

        # 1b) build_chapter_index: author-note `番外：...。`, duplicate bare stub `第2章`, and fast-wear arc trailing-number fallback
        edge_book = area / "长尾边界"
        (edge_book / "原文").mkdir(parents=True)
        edge_src = edge_book / "原文" / "原文.txt"
        edge_src.write_text(
            "第1章 空间新功能\n\n第2章\n\n正文第一段。\n番外：主要讲的是副cp。\n正文继续。\n\n"
            "第2章 真正的第二章\n第二章正文。\n",
            encoding="utf-8",
        )
        edge_res = run(INDEX, "--source", edge_src, "--output", edge_book / "chapter_index.csv", "--locator-path", "原文/原文.txt")
        require(edge_res.returncode == 0, f"边界切章失败：{edge_res.stdout}{edge_res.stderr}")
        edge_idx = rows(edge_book / "chapter_index.csv")
        require(len(edge_idx) == 2 and all(r["status"] == "ok" for r in edge_idx),
                f"重复裸章头与句号结尾番外说明不应误切：{edge_idx}")

        arc_book = area / "快穿世界名"
        (arc_book / "原文").mkdir(parents=True)
        arc_src = arc_book / "原文" / "原文.txt"
        arc_src.write_text(
            "".join(f"偷室友照片网恋{n}\n" + "这是正文段落。\n" * 18 for n in (1, 2, 3, 4)),
            encoding="utf-8",
        )
        arc_res = run(INDEX, "--source", arc_src, "--output", arc_book / "chapter_index.csv", "--locator-path", "原文/原文.txt")
        require(arc_res.returncode == 0 and len(rows(arc_book / "chapter_index.csv")) == 4,
                f"快穿无章号标题+后缀数字回退失败：{arc_res.stdout}{arc_res.stderr}")

        # 2) commit preserves chapter title & digest accepts input-side field aliases
        plan = json.loads(run(MANAGE, "plan", "--root", book).stdout)
        model = area / "model.md"
        model.write_text(compact_output(1, 2), encoding="utf-8")
        c_res = run(
            MANAGE, "commit", "--root", book, "--input", model,
            "--batch-id", plan["batches"][0]["batch_id"],
            "--range-sha256", plan["batches"][0]["range_sha256"],
        )
        require(c_res.returncode == 0, f"commit 失败：{c_res.stdout}{c_res.stderr}")
        sum1 = (book / "章节" / "第1章_摘要.md").read_text(encoding="utf-8")
        require("## 第1章 标题1" in sum1, f"摘要投影丢失章名：{sum1[:120]}")
        dg = run(MANAGE, "digest", "--root", book, "--part", "chapters", "--fields", "关键行动,涉及人物")
        require(dg.returncode == 0 and "关键事件：" in dg.stdout and "涉及：" in dg.stdout,
                f"digest 别名兼容失败：{dg.stdout}{dg.stderr}")

        # 3) prose-stats parity: multi-sentence dialogue, narration-only em-dash, bracket speech, POV, mid-chapter PS
        ps_sample = area / "prose_parity.txt"
        ps_sample.write_text(
            "我推开门，冷笑说：“你以为你是谁？滚出去！别让我再看见你。”\n"
            "“滚——！”他怒吼一声，“我早就受够你了！”\n"
            "砰——！\n"
            "【叮！系统已激活】\n"
            "她和他在屋里争吵，我站在门边看着她，又看向他，我心里清楚她不会退让。\n"
            "信尾写着一行小字。\n"
            "PS：明日午时老地方见。\n"
            "我收好信纸转身离开。\n"
            "雨声敲打窗棂。\n"
            "夜色渐深。\n"
            "我回到住处锁上门。\n"
            "灯光亮起。\n"
            "一切才刚刚开始。\n",
            encoding="utf-8",
        )
        ps = run(MANAGE, "prose-stats", "--file", ps_sample, "--format", "json")
        require(ps.returncode == 0, f"prose-stats 失败：{ps.stdout}{ps.stderr}")
        agg = json.loads(ps.stdout)["aggregate"]
        require(agg["em_dash_per_10k"] == 0, f"对话与拟声破折号不应计入旁白破折号：{agg}")
        require(agg["single_sentence_para_pct"] < 90, f"含多句对话的段落不应全判为单句成段：{agg}")
        require(agg["pov_guess"] == "第一人称", f"第一人称观察段被误判为第三人称：{agg}")
        require(agg["author_note_lines"] == 0, f"中段书信 PS 不应误判为作者有话说并截断正文：{agg}")

        # 4) render_relation_chart supports new columns + single-row inline 演变轨迹
        (book / "角色").mkdir(parents=True, exist_ok=True)
        (book / "角色" / "角色关系.md").write_text(
            "| 关系ID | 主体 → 客体 | 关系动作/类型 | 表面关系 | 真实关系 | 触发事件 | 双方得失 | 变化后状态 | 证据等级 | 证据 | 关系阵营 | 知情状态 | 演变轨迹 |\n"
            "|---|---|---|---|---|---|---|---|---|---|---|---|---|\n"
            "| R1 | 陆远 → 陈霜 | 师徒 | 敬重 | 互相防备 | 宗门大比 | 陆远胜 | 反目 | A | 第9章 | 死敌 | 单方知情信息差 | 第3章：信任 → 第9章：反目（宗门大比） |\n",
            encoding="utf-8",
        )
        ch_res = run(CHART, "--root", book)
        require(ch_res.returncode == 0, f"关系图生成失败：{ch_res.stdout}{ch_res.stderr}")
        chart_md = (book / "人物关系图" / "人物关系图.md").read_text(encoding="utf-8")
        require("信任" in chart_md and "反目" in chart_md and "没有记录到" not in chart_md,
                f"单行演变轨迹未解析进关系演变图：{chart_md}")

        # 5) mark-stage preserves repeated --output flags joined with `;`
        (book / "剧情").mkdir(parents=True, exist_ok=True)
        (book / "剧情" / "情绪模块.md").write_text("# 情绪模块\n内容\n", encoding="utf-8")
        (book / "剧情" / "节奏.md").write_text("# 节奏\n内容\n", encoding="utf-8")
        (book / "剧情" / "故事线.md").write_text("# 故事线\n内容\n", encoding="utf-8")
        (book / "剧情" / "README.md").write_text("# README\n内容\n", encoding="utf-8")
        ms_multi = run(
            MANAGE, "mark-stage", "--root", book, "--stage", "stage3",
            "--output", "剧情/节奏.md", "--output", "剧情/情绪模块.md", "--output", "剧情/README.md",
        )
        require(ms_multi.returncode == 0, f"多 --output mark-stage 失败：{ms_multi.stdout}{ms_multi.stderr}")
        prog_text = (book / "_progress.md").read_text(encoding="utf-8")
        require("剧情/节奏.md;剧情/情绪模块.md;剧情/README.md" in prog_text,
                f"重复 --output 应全部保留并以分号连接：{prog_text}")

        # 6) validate_long_output.js + inspect_existing_assets contract_warnings + mark-stage contract_warnings
        long_validator = RUNTIME / "validate_long_output.js"
        vh = run(long_validator, "--help")
        require(vh.returncode == 0 and "用法" in vh.stdout, f"validate_long_output --help 失败：{vh.stdout}")

        # On minimal dummy Stage 3 files (no EM-xxx / RH-xxx / 剧情单元清单), mark-stage emits non-blocking contract_warnings
        ms_payload = json.loads(ms_multi.stdout)
        require(ms_payload["ok"] is True and len(ms_payload.get("contract_warnings", [])) >= 3,
                f"畸形 Stage 3 产物必须在 mark-stage 报非阻断 contract_warnings：{ms_payload}")
        ins_bad = json.loads(run(INSPECT, "--root", book, "--compact").stdout)
        require(len(ins_bad.get("contract_warnings", [])) >= 3,
                f"inspect_existing_assets 应透出 contract_warnings：{ins_bad}")

        # Build a clean L1-L6 long-analyze directory -> validate_long_output must PASS with 0 errors
        clean_long = Path(temporary) / "clean_long"
        (clean_long / "剧情").mkdir(parents=True)
        (clean_long / "角色").mkdir(parents=True)
        (clean_long / "剧情" / "故事线.md").write_text(
            "# 故事线\n\n## 宏观骨架\n\n| 项目 | 内容 |\n|---|---|\n"
            "| 故事核 | 穿越验尸破局 |\n| 核心梗母本 / 微创新切口 | 八成悬疑查案＋两成现代法医 |\n",
            encoding="utf-8",
        )
        (clean_long / "剧情" / "情绪模块.md").write_text(
            "# 情绪模块\n\n### EM-001 验尸破局打脸\n\n| 字段 | 内容 |\n|---|---|\n"
            "| 读者想看什么 | 专业铁证掀翻豪强栽赃 |\n| 情绪链 | 冤压→验尸铁证→反杀 |\n"
            "| 戏剧单元 | 公堂当众剖验翻案 |\n| 不可照搬 | 原书人名与器物 |\n",
            encoding="utf-8",
        )
        (clean_long / "剧情" / "节奏.md").write_text(
            "# 节奏\n\n| 循环ID | 章节范围 | 铺垫层 | 释放层 | 反应层 | 衔接层 |\n|---|---|---|---|---|---|\n"
            "| RH-001 | 第1-3章 | 栽赃施压 | 验尸翻盘 | 全场哗然 | 引出幕后 |\n\n"
            "| 触动点ID | 章节 | 触发事件 | 目标读者情绪 | 爆发点 | 余波/冷却 | 复现提示 |\n|---|---|---|---|---|---|---|\n"
            "| TR-001 | 第3章 | 当堂验出毒针 | 爽 | 反派失声 | 官府立威 | 留情绪链 |\n",
            encoding="utf-8",
        )
        (clean_long / "剧情" / "README.md").write_text(
            "# 剧情目录\n\n## 剧情链清单\n\n| 链ID | 链名 | 包含单元 | 关联强度 | 升级 |\n|---|---|---|---|---|\n"
            "| CH-01 | 验尸翻案链 | 单元一 | 强关联不可拆 | 从县衙到府城 |\n\n"
            "## 剧情单元清单\n\n| 单元 | 类型 | 标签 |\n|---|---|---|\n| 单元一 | 主线 | 翻案 |\n",
            encoding="utf-8",
        )
        (clean_long / "剧情" / "单元一.md").write_text(
            "# 单元一\n\n| 项目 | 内容 |\n|---|---|\n| 概要 | 县衙验尸翻案 |\n| 因果链 | 冤案→验尸→破局 |\n",
            encoding="utf-8",
        )
        (clean_long / "角色" / "角色关系.md").write_text(
            "| 关系ID | 主体 → 客体 | 关系动作/类型 | 表面关系 | 真实关系 | 变化后状态 | 关系阵营 | 知情状态 |\n"
            "|---|---|---|---|---|---|---|---|\n"
            "| R1 | 陆远 → 县令 | 对峙/上下级 | 客气 | 互相试探 | 警惕 | 竞争对手 | 单方知情 |\n",
            encoding="utf-8",
        )
        (clean_long / "拆文报告.md").write_text(
            "# 拆文报告\n## 基本信息\n书名：测试\n## 核心发现\n1. 发现\n## 读者在追什么\n悬念\n"
            "## 伏笔与冲突\n伏笔\n## 可借鉴套路\n1. 套路\n## 写法技巧\n1. 技巧\n"
            "## 不建议模仿\n1. 避坑\n## 文风一句话\n短段冷峻\n",
            encoding="utf-8",
        )
        ex = "夜雨拍打在青石板街上，他拎着油纸灯笼停在县衙后门，指尖摸到门环上尚未干透的桐油味，忽然明白昨晚那具浮尸绝非意外失足落水，而是有人刻意换了衣裳伪造现场，并将关键账册藏在了城隍庙香炉底下。"
        (clean_long / "文风.md").write_text(
            "# 测试 文风\n- 文风可用：是\n## 竖屏网感量化指标\n- 段长中位 22 字\n"
            "## 高网感技法公式卡\n| 场景标签 | 技法公式 |\n|---|---|\n| 验尸 | 物证定锤 |\n"
            "## 原文锚点片段\n"
            f"### 片段 A — 基调：紧张｜场景：雨夜勘查\n```\n{ex}\n```\n"
            f"### 片段 B — 基调：爽｜场景：公堂反杀\n```\n{ex}\n```\n"
            f"### 片段 C — 基调：悬念｜场景：章末卡点\n```\n{ex}\n```\n",
            encoding="utf-8",
        )
        v_clean = run(long_validator, "--json", clean_long)
        v_clean_payload = json.loads(v_clean.stdout)
        require(v_clean.returncode == 0 and v_clean_payload["ok"] is True and not v_clean_payload["errors"] and not v_clean_payload["warnings"],
                f"合规长篇拆文契约校验应零错零警告通过：{v_clean.stdout}")
        clean_snapshot = Path(temporary) / "clean_snapshot"
        shutil.copytree(clean_long, clean_snapshot)

        # 5-column TR row silently skipped by build_writer_prompt.js -> must emit TR error
        (clean_long / "剧情" / "节奏.md").write_text(
            "# 节奏\n\n| 循环ID | 章节范围 | 铺垫层 | 释放层 | 反应层 | 衔接层 |\n|---|---|---|---|---|---|\n"
            "| RH-001 | 第1-3章 | 栽赃施压 | 验尸翻盘 | 全场哗然 | 引出幕后 |\n\n"
            "| 触动点ID | 章节 | 触发事件 | 目标读者情绪 | 爆发点 |\n|---|---|---|---|---|\n"
            "| TR-001 | 第3章 | 当堂验出毒针 | 爽 | 反派失声 |\n",
            encoding="utf-8",
        )
        v_tr_short = json.loads(run(long_validator, "--json", "--stage", "stage3", clean_long).stdout)
        require(v_tr_short["ok"] is False and any("TR-xxx 不足 7 列" in e for e in v_tr_short["errors"]),
                f"仅 5 列的 TR 行会被写作召回静默跳过，必须报错：{v_tr_short}")

        # Break 单元一.md (remove | 项目 | table) + 角色关系.md (drop arrow) + 文风.md (empty fence) -> must catch all 3!
        (clean_long / "剧情" / "单元一.md").write_text("# 单元一\n- 概要：纯列表无键值表\n", encoding="utf-8")
        (clean_long / "角色" / "角色关系.md").write_text(
            "| 关系ID | 主体 → 客体 | 关系动作/类型 | 表面关系 | 真实关系 | 变化后状态 |\n"
            "|---|---|---|---|---|---|\n| R1 | 陆远与县令 | 对峙 | 客气 | 试探 | 警惕 |\n",
            encoding="utf-8",
        )
        (clean_long / "文风.md").write_text(
            "# 测试 文风\n- 文风可用：是\n## 竖屏网感量化指标\n- 22字\n## 可借鉴技巧\n- 技巧\n"
            "### 片段 A — 基调：紧张｜场景：测试\n```\n{200–300 字连续原文}\n```\n"
            "### 片段 B — 基调：爽｜场景：测试\n```\n\n```\n"
            "### 片段 C — 基调：悬念｜场景：测试\n```\n短\n```\n",
            encoding="utf-8",
        )
        v_broken = run(long_validator, "--json", clean_long)
        v_broken_payload = json.loads(v_broken.stdout)
        require(v_broken.returncode == 1 and len(v_broken_payload["errors"]) >= 3,
                f"静默降级缺陷（无键值表单元卡/无箭头关系行/空文风切片）必须全被检出：{v_broken.stdout}")

        # 7) Scare-quote nouns (`我奶是个“活神仙”`) should not falsely trigger first_dialogue_pos
        sq_sample = Path(temporary) / "scare_quote.txt"
        sq_sample.write_text(
            "我奶是个“活神仙”，专门骗有钱人的钱。\n"
            "那天晚上邻居笑着开口：“不愧是大师，这都能看出来。”\n",
            encoding="utf-8",
        )
        sq_ps = json.loads(run(MANAGE, "prose-stats", "--file", sq_sample, "--format", "json").stdout)["aggregate"]
        require(sq_ps["first_dialogue_pos"] is not None and sq_ps["first_dialogue_pos"] > 15,
                f"句中引号词“活神仙”不应误判为首句对话字位：{sq_ps}")

        # 8) Dense multi-faction 24-node / 32-edge relation table with `演变后状态`, `↔`, and bracket/angle escaping
        dense_book = Path(temporary) / "dense_politics"
        (dense_book / "角色").mkdir(parents=True)
        dense_rows = [
            "| 关系ID | 主体 → 客体 | 关系类型 | 关系阵营 | 知情状态 | 表面/真实状态 | 触发事件 | 演变后状态 |",
            "|---|---|---|---|---|---|---|---|",
            "| R01 | 金锋 ↔ 关晓柔 | 夫妻 | 主角阵营 | 双向透明 | 表面送亲婚约/真实生死相托 | 村口选亲立书 | 患难与共的[核心]配偶 |",
            "| R02 | 金锋 → 谢光 | 死敌 | 乡土敌对 | 公开对立 | 表面同村/真实结怨 | 选亲互怼 | <不死不休>的乡土首敌 |",
        ]
        for idx in range(3, 25):
            dense_rows.append(
                f"| R{idx:02d} | 金锋 → 角色{idx} | 博弈 | 阵营{(idx % 4) + 1} | 单方知情 | 试探 | 第{idx}章冲突 | 结盟态{idx} |"
            )
        for idx in range(3, 13):
            dense_rows.append(
                f"| R{idx + 30} | 角色{idx} → 角色{idx + 1} | 制衡 | 阵营{(idx % 4) + 1} | 互不知底 | 暗斗 | 利益分配 | 暗中倾轧{idx} |"
            )
        (dense_book / "角色" / "角色关系.md").write_text("\n".join(dense_rows) + "\n", encoding="utf-8")
        dense_chart = json.loads(run(CHART, "--root", dense_book).stdout)
        require(dense_chart["ok"] is True and dense_chart["nodes"] == 25 and dense_chart["unique_edges"] == 35 and dense_chart["skipped_rows"] == 0,
                f"25角色35边高密群像关系图必须零丢行完整解析：{dense_chart}")
        dense_md = (dense_book / "人物关系图" / "人物关系图.md").read_text(encoding="utf-8")
        require("患难与共的（核心）配偶" in dense_md and "‹不死不休›的乡土首敌" in dense_md,
                f"演变后状态应进入关系图且方括号/尖括号须转义防破 Mermaid：{dense_md[:800]}")
        v_dense = json.loads(run(long_validator, "--json", "--stage", "stage4", dense_book).stdout)
        require(v_dense["ok"] is True and not v_dense["errors"] and not v_dense["warnings"],
                f"含 ↔ 双向边与 L4 列的 24 角色关系表应通过 Stage 4 校验：{v_dense}")

        # 9) digest --fields 关键事件 supports both multiline and inline single-line format
        inline_book = Path(temporary) / "inline_event_book"
        (inline_book / "章节").mkdir(parents=True)
        (inline_book / "章节" / "第1章_摘要.md").write_text(
            "## 第1章 测试\n\n**概要**：单行概要。\n\n**关键事件**：金锋村口选亲迎娶关晓柔。\n",
            encoding="utf-8",
        )
        d_inline = run(MANAGE, "digest", "--root", inline_book, "--part", "chapters", "--fields", "概要,关键事件")
        require(d_inline.returncode == 0 and "金锋村口选亲迎娶关晓柔" in d_inline.stdout,
                f"单行 **关键事件**：... 不应被 digest 漏读为未提供：{d_inline.stdout}{d_inline.stderr}")

        # 10) Per-row RH-/TR- column degradation and [待补充] stub placeholders must be caught even beside valid rows
        bad_row_book = Path(temporary) / "bad_row_book"
        shutil.copytree(clean_snapshot, bad_row_book)
        rh_file = bad_row_book / "剧情" / "节奏.md"
        rh_file.write_text(
            rh_file.read_text(encoding="utf-8") + "\n| TR-002 | 第2章 | 缺列触动 | 局面 | 证据 |\n| RH-002 | 第2章 | 缺列节奏 | 证据 |\n",
            encoding="utf-8",
        )
        style_file = bad_row_book / "文风.md"
        style_file.write_text(style_file.read_text(encoding="utf-8") + "\n[待补充]\n", encoding="utf-8")
        v_bad_rows = json.loads(run(long_validator, "--json", bad_row_book).stdout)
        require(
            v_bad_rows["ok"] is False
            and any("RH-xxx 不足 6 列" in e for e in v_bad_rows["errors"])
            and any("TR-xxx 不足 7 列" in e for e in v_bad_rows["errors"])
            and any("模板占位符" in e for e in v_bad_rows["errors"]),
            f"夹杂在合法行旁的缺列 RH-/TR- 行及 [待补充] 占位符必须报错：{v_bad_rows}",
        )

        # 11) Managed v2 completed run must detect deleted Stage 4 recorded outputs (e.g. relation chart) or deleted characters
        managed_book = Path(temporary) / "managed_stage4_heal"
        shutil.copytree(clean_snapshot, managed_book)
        (managed_book / "chapter_index.csv").write_text(
            "chapter,title,source_chapter,start_line,end_line,char_count,source_locator,source_sha256,status\n"
            "1,第1章 测试,1,1,10,1000,原文/原文.txt:L1-L10,abc,ok\n",
            encoding="utf-8",
        )
        (managed_book / "章节").mkdir(parents=True, exist_ok=True)
        (managed_book / "章节" / "第1章_摘要.md").write_text("## 第1章 测试\n\n**概要**：测试。\n", encoding="utf-8")
        (managed_book / "角色" / "主角.md").write_text("# 主角\n核心人物。\n", encoding="utf-8")
        (managed_book / "设定" / "世界观").mkdir(parents=True, exist_ok=True)
        (managed_book / "设定" / "世界观" / "背景.md").write_text("# 背景\n都市。\n", encoding="utf-8")
        (managed_book / "人物关系图").mkdir(parents=True, exist_ok=True)
        (managed_book / "人物关系图" / "人物关系图.md").write_text("# 图\n```mermaid\ngraph LR\nA-->B\n```\n", encoding="utf-8")
        for stg, outs in [
            ("stage3", ["剧情/情绪模块.md", "剧情/节奏.md"]),
            ("stage4", ["角色/角色关系.md", "人物关系图/人物关系图.md", "设定/世界观/背景.md"]),
            ("stage5", ["拆文报告.md"]),
            ("stage6", ["文风.md"]),
        ]:
            cmd = [MANAGE, "mark-stage", "--root", managed_book, "--stage", stg]
            for o in outs:
                cmd.extend(["--output", o])
            require(run(*cmd).returncode == 0, f"mark-stage {stg} failed")
        ins_ok = json.loads(run(INSPECT, "--root", managed_book, "--compact").stdout)
        require(ins_ok["recommended_path"] == "direct_use" and ins_ok["stage_repairs"] == [], f"完整托管库应 direct_use：{ins_ok}")
        (managed_book / "人物关系图" / "人物关系图.md").unlink()
        ins_chart_gone = json.loads(run(INSPECT, "--root", managed_book, "--compact").stdout)
        require(
            ins_chart_gone["recommended_path"] == "repair_stages" and "stage4" in ins_chart_gone["stage_repairs"],
            f"托管库删除已记录的 Stage 4 关系图后必须路由 stage4 修复：{ins_chart_gone}",
        )
        (managed_book / "人物关系图" / "人物关系图.md").write_text("# 图\n```mermaid\ngraph LR\nA-->B\n```\n", encoding="utf-8")
        ins_healed = json.loads(run(INSPECT, "--root", managed_book, "--compact").stdout)
        require(ins_healed["recommended_path"] == "direct_use" and ins_healed["stage_repairs"] == [], f"补回关系图后应恢复 direct_use：{ins_healed}")
        (managed_book / "角色" / "主角.md").unlink()
        ins_char_gone = json.loads(run(INSPECT, "--root", managed_book, "--compact").stdout)
        require(
            ins_char_gone["recommended_path"] == "repair_stages" and "stage4" in ins_char_gone["stage_repairs"],
            f"托管库删除全部角色档案后必须路由 stage4 修复：{ins_char_gone}",
        )

        # 12) Encoding & newline parity: UTF-8 LF vs UTF-8 BOM+CRLF vs GB18030+CRLF vs CR-only across build_chapter_index & prose-stats
        enc_src = (
            "第一章 寒夜起风\n\n"
            "“你当真要走？”老人压低声音问。\n\n"
            "陈墨没有回头，只把布包紧了紧，迈步跨进雪里。\n\n"
            "第二章 孤灯旧账\n\n"
            "客栈油灯昏黄，柜台上摊着半本泛黄的账册。\n\n"
            "“三百两，一文不能少。”掌柜敲了敲算盘。\n"
        )
        enc_variants = {
            "utf8_lf": enc_src.encode("utf-8"),
            "utf8_bom_crlf": b"\xef\xbb\xbf" + enc_src.replace("\n", "\r\n").encode("utf-8"),
            "gb18030_crlf": enc_src.replace("\n", "\r\n").encode("gb18030"),
            "utf8_cr": enc_src.replace("\n", "\r").encode("utf-8"),
        }
        baseline_agg = None
        for vname, raw_bytes in enc_variants.items():
            vroot = Path(temporary) / f"enc_{vname}"
            (vroot / "原文").mkdir(parents=True)
            raw_path = vroot / "原文" / "原文.txt"
            raw_path.write_bytes(raw_bytes)
            idx_res = run(INDEX, "--source", raw_path, "--output", vroot / "chapter_index.csv", "--locator-path", "原文/原文.txt")
            require(idx_res.returncode == 0 and json.loads(idx_res.stdout)["chapters"] == 2,
                    f"{vname} 建索引失败：{idx_res.stdout}{idx_res.stderr}")
            ps_root = run(MANAGE, "prose-stats", "--root", vroot, "--chapters", "1-2")
            require(ps_root.returncode == 0, f"{vname} prose-stats --root 失败：{ps_root.stdout}{ps_root.stderr}")
            agg = json.loads(ps_root.stdout)["aggregate"]
            ps_file = run(MANAGE, "prose-stats", "--file", raw_path)
            require(ps_file.returncode == 0 and json.loads(ps_file.stdout)["ok"] is True,
                    f"{vname} prose-stats --file 失败：{ps_file.stdout}{ps_file.stderr}")
            if baseline_agg is None:
                baseline_agg = agg
            else:
                require(agg == baseline_agg, f"{vname} prose-stats 指标应与 UTF-8 LF 基线一致：{agg} vs {baseline_agg}")

        # 13) Descriptive prose-stats Phase II metrics (p50/p90, >60%, dialogue mean/ge50, bare run, semicolon/10k, chapter_title_stats)
        desc_root = Path(temporary) / "desc_prose_stats"
        (desc_root / "原文").mkdir(parents=True)
        long_speech = "这一段是超过五十个汉字的长对白演讲台词用来专门检验单句对白均长与五十字以上长对白占比指标是否能够精准统计出来并且不会漏记任何一个可见字符。"
        long_para = "这是一个超过六十字的叙述长段用来准确验证六十字符长段占比以及第九十分位段长指标在不同长短段落混合情况下的精确计算结果与分号统计；同时带有中文分号。"
        desc_novel = (
            "第1章 夜半来客\n\n"
            "风停了。\n\n"
            "“你来了？”\n\n"
            "“来了。”\n\n"
            "“带东西了吗？”\n\n"
            "“带了。”\n\n"
            f"“{long_speech}”\n\n"
            f"{long_para}\n\n"
            "第2章 暗室，分账\n\n"
            "灯忽明忽暗……他叹了口气。\n\n"
            "第3章 炉灰问规\n\n"
            "“走吧。”\n"
        )
        desc_raw = desc_root / "原文" / "原文.txt"
        desc_raw.write_text(desc_novel, encoding="utf-8")
        require(run(INDEX, "--source", desc_raw, "--output", desc_root / "chapter_index.csv", "--locator-path", "原文/原文.txt").returncode == 0,
                "desc_prose_stats 建索引失败")
        ps_desc = json.loads(run(MANAGE, "prose-stats", "--root", desc_root, "--chapters", "1-3").stdout)
        d_agg = ps_desc["aggregate"]
        require(d_agg["para_p50_chars"] == d_agg["para_median_chars"] and d_agg["para_p90_chars"] > d_agg["para_p50_chars"],
                f"p50/p90 段长异常：{d_agg}")
        require(d_agg["para_gt_60_pct"] > 0 and d_agg["semicolon_per_10k"] > 0,
                f">60字占比或分号密度未检出：{d_agg}")
        require(d_agg["bare_dialogue_max_run"] == 5,
                f"连续5段纯裸对白应计 bare_dialogue_max_run=5：{d_agg}")
        require(d_agg["dialogue_mean_chars"] > 10 and d_agg["dialogue_ge_50_pct"] > 0,
                f"单句对白均长与 ≥50 字占比异常：{d_agg}")
        ts = ps_desc["chapter_title_stats"]
        require(ts["count"] == 3 and ts["median_chars"] == 4 and abs(ts["comma_split_pct"] - 33.3) < 0.2,
                f"章名风格基线计算异常：{ts}")
        require("段长中位 / 90分位" in ps_desc["markdown_table"] and "章名风格基线" in ps_desc["markdown_table"],
                f"prose-stats markdown 应包含段长中位/90分位与章名基线：{ps_desc['markdown_table']}")


def test_short_analyze_scripts_and_validator() -> None:
    short_scripts = ROOT / "skills" / "story-short-analyze" / "scripts"
    measure = short_scripts / "measure-short-metrics.js"
    validator = short_scripts / "validate-short-output.js"

    with tempfile.TemporaryDirectory(prefix="short-corpus-fixes-") as temporary:
        area = Path(temporary)
        # 1) Colon chapter headings + hashtag preservation + GB18030
        gb_file = area / "colon_gb.txt"
        gb_text = (
            "第一章：退婚现场\n"
            "#豪门退婚热搜#冲上了榜一。\n"
            "“你签字吧。”他甩出协议。\n\n"
            "第二章：当众亮牌\n"
            "我翻开股权书。\n"
        )
        gb_file.write_bytes(gb_text.encode("gb18030"))
        m1 = json.loads(run(measure, "--json", gb_file).stdout)
        require(m1["section_count"] == 2, f"第一章：标题未识别或 GB18030 解析失败：{m1}")
        require(m1["paragraphs"]["count"] == 3 and m1["total_chars"] == 34, f"#话题# 行不应被当成 Markdown 标题吞掉：{m1}")
        require(m1["sections"][-1]["cumulative_ratio"] == 1, f"末节累计占比应为 1：{m1['sections']}")

        # 2) Mixed Ch1 + bare numeric 2..4
        mixed = area / "mixed_ch1.txt"
        mixed.write_text(
            "第一章\n" + "我站在礼堂门口听见真相。\n" * 6 + "……\n" + "婚礼结束了。\n" * 10 +
            "\n2\n" + "第二节正文。\n" * 10 +
            "\n3\n" + "第三节正文。\n" * 10,
            encoding="utf-8",
        )
        m2 = json.loads(run(measure, "--json", mixed).stdout)
        require(m2["section_count"] == 3 and m2["lead"]["placement"] == "ch1-top-embedded",
                f"第一章+裸数字2..3混排切分异常：{m2}")

        # 3) Duplicate leading `1` separating embedded lead + dual-numbering paywall auto-detect
        dup1 = area / "dup1.txt"
        dup1.write_text(
            "1\n我死后三年，家里才知道真相。\n……\n1\n正文第一节。\n2\n正文第二节。\n3\n正文第三节。\n",
            encoding="utf-8",
        )
        m3 = json.loads(run(measure, "--json", dup1).stdout)
        require(m3["section_count"] == 3 and m3["lead"]["placement"] == "ch1-top-embedded",
                f"重复开头1导语未正确合并：{m3}")

        dual = area / "dual_paywall.txt"
        dual.write_text(
            "###第1章 1\n导语内容在这里抛赌注。\n"
            "1.\n第一小节正文内容。\n2.\n第二小节正文内容。\n3.\n第三小节前半段内容，悬念正在蓄力。\n"
            "###第2章 2\n"
            "第三小节后半段正文继续展开，直到本节彻底结束。\n"
            "4.\n第四小节正文内容。\n5.\n第五小节正文内容。\n6.\n第六小节正文内容。\n",
            encoding="utf-8",
        )
        m4 = json.loads(run(measure, "--json", dual).stdout)
        require(m4["section_count"] == 6 and m4.get("detected_paywall_after_section") == 3,
                f"双编号平台分章未提升内层节号或未识别付费界：{m4}")
        require(m4["detected_paywall_ratio"] < m4["sections"][2]["cumulative_ratio"],
                f"节中插入外层第2章时付费占比应按精确行位计算而非算到该节末：{m4}")
        require("quoted_ratio" in m4["dialogue"], f"dialogue 应暴露纯引号占比 quoted_ratio：{m4['dialogue']}")

        # Scare-quote noun (`“活神仙”`) should not falsely set first_dialogue_char to 5
        sq_short = area / "scare_short.txt"
        sq_short.write_text(
            "1.\n我奶是个“活神仙”，专门骗有钱人。\n"
            "那个男人笑了笑。\n"
            "“不愧是大师，这都能看出来。”\n",
            encoding="utf-8",
        )
        m_sq = json.loads(run(measure, "--json", sq_short).stdout)
        require(m_sq["dialogue"]["first_dialogue_char"] > 20,
                f"短篇句中引号词“活神仙”不应误判为 first_dialogue_char：{m_sq['dialogue']}")

        # 4) validate-short-output.js pass & fail (including fenced-code-block slice rejection)
        help_res = run(validator, "--help")
        require(help_res.returncode == 0 and "用法" in help_res.stdout, f"validator --help 失败：{help_res.stdout}")

        good = area / "valid_short"
        (good / "原文").mkdir(parents=True)
        (good / "原文" / "原文.txt").write_text("1.\n正文。\n", encoding="utf-8")
        (good / "拆文报告.md").write_text(
            "### 故事核\n一句话\n### 结构划分\n表\n### 五维评估\n表\n### 可复用结构\n1. 手法\n",
            encoding="utf-8",
        )
        (good / "情节节点.md").write_text(
            "N1 **开局**：位置第1节\nN2 **卡点**：位置第2节\nN3 **清算**：位置第3节\n",
            encoding="utf-8",
        )
        slice_body = "我把合同拍在桌上，抬头看着眼前一脸错愕的众人，一字一顿念出公证处盖章的日期与违约条款，满屋瞬间静得连空调风声都清晰可闻。"
        (good / "写作手法.md").write_text(
            "#### 量化网感体检表\n| 指标 | 实测值 |\n#### 原文语感切片\n"
            f"**切片 1｜开门见山导语**\n> {slice_body}\n"
            f"**切片 2｜对话交锋**\n> {slice_body}\n"
            f"**切片 3｜高潮清算**\n> {slice_body}\n"
            "#### 核心手法拆解\n| 维度 | 位置 |\n",
            encoding="utf-8",
        )
        (good / "_meta.json").write_text(json.dumps({
            "version": "2.1",
            "word_count": 9500,
            "genre_detected": "世情打脸",
            "created_at": "2026-12-03T00:00:00Z",
            "stages_completed": [2, 3, 4, 5, 6],
            "last_stage_in_progress": None,
            "structure_counts": {
                "beats": 5, "hooks": 6, "setup_clues": 2,
                "character_archetypes": 2, "reusable_structures": 2,
                "reversal_type": "身份反转",
            },
            "voice_metrics": {
                "median_para_chars": 20, "single_sentence_para_rate": 0.85,
                "dialogue_ratio": 0.35, "first_dialogue_char": 80,
                "hook_rate": 0.75, "ending_type": "明账清算",
            },
        }, ensure_ascii=False), encoding="utf-8")
        v_ok = run(validator, "--json", good)
        require(v_ok.returncode == 0 and json.loads(v_ok.stdout)["ok"] is True,
                f"合规短篇拆文校验应通过：{v_ok.stdout}{v_ok.stderr}")

        # Fenced code block instead of `>` blockquote in 写作手法.md must fail so recall_short_benchmark never gets empty slices
        orig_craft = (good / "写作手法.md").read_text(encoding="utf-8")
        (good / "写作手法.md").write_text(
            "#### 量化网感体检表\n| 指标 | 实测值 |\n#### 原文语感切片\n"
            f"**切片 1｜开门见山导语**\n> 示范点：测试\n```\n{slice_body}\n```\n"
            f"**切片 2｜对话交锋**\n> {slice_body}\n"
            f"**切片 3｜高潮清算**\n> {slice_body}\n"
            "#### 核心手法拆解\n| 维度 | 位置 |\n",
            encoding="utf-8",
        )
        v_fence = run(validator, "--json", good)
        fence_payload = json.loads(v_fence.stdout)
        require(v_fence.returncode == 1 and any("引用块" in e for e in fence_payload["errors"]),
                f"用代码围栏替代 > 引用块的切片必须被拦截：{v_fence.stdout}")
        (good / "写作手法.md").write_text(orig_craft, encoding="utf-8")

        # Mutate _meta.json to invalid genre + missing voice_metrics -> must fail
        bad_meta = json.loads((good / "_meta.json").read_text(encoding="utf-8"))
        bad_meta["genre_detected"] = "不存在的题材"
        del bad_meta["voice_metrics"]
        (good / "_meta.json").write_text(json.dumps(bad_meta, ensure_ascii=False), encoding="utf-8")
        v_bad = run(validator, "--json", good)
        bad_payload = json.loads(v_bad.stdout)
        require(v_bad.returncode == 1 and bad_payload["ok"] is False and len(bad_payload["errors"]) >= 2,
                f"非法 _meta.json 必须拦阻：{v_bad.stdout}")

        # 5) Short 4-encoding/newline parity + non-1 numeric sequence (8..12) + 楔子/番外 + zero-heading + BOM+CRLF validator
        enc_short_src = (
            "1.\n“你真以为我不知道？”我把账本摔在桌上。\n\n"
            "2.\n婆婆脸色发白，连连后退两步。\n\n"
            "3.\n我翻开最后一页公证书，转身离开。\n"
        )
        short_base = None
        for vname, raw_b in [
            ("utf8_lf", enc_short_src.encode("utf-8")),
            ("utf8_bom_crlf", b"\xef\xbb\xbf" + enc_short_src.replace("\n", "\r\n").encode("utf-8")),
            ("gb18030_crlf", enc_short_src.replace("\n", "\r\n").encode("gb18030")),
            ("utf8_cr", enc_short_src.replace("\n", "\r").encode("utf-8")),
        ]:
            sf = area / f"short_{vname}.txt"
            sf.write_bytes(raw_b)
            res = run(measure, "--json", sf)
            require(res.returncode == 0, f"短篇 {vname} 度量失败：{res.stdout}{res.stderr}")
            cur = json.loads(res.stdout)
            cur.pop("file", None)
            cur.pop("path", None)
            if short_base is None:
                short_base = cur
            else:
                require(cur == short_base, f"短篇 {vname} 度量必须与 UTF-8 LF 完全一致：{cur} vs {short_base}")

        partial_num = area / "partial_8_12.txt"
        partial_num.write_text(
            "###第二章\n\n8\n第八节正文内容。\n\n9\n第九节正文内容。\n\n10\n第十节正文内容。\n\n11\n第十一节正文内容。\n\n12\n第十二节正文内容。\n",
            encoding="utf-8",
        )
        m_pnum = json.loads(run(measure, "--json", partial_num).stdout)
        require(m_pnum["section_count"] == 5 and m_pnum["section_style"] == "bare-numeric",
                f"非 1 起步连续节号 8..12 必须完整切分：{m_pnum}")

        special_sec = area / "xiezi_fanwai.txt"
        special_sec.write_text(
            "楔子\n十年前的大雨夜。\n\n1.\n第一节正文。\n\n2.\n第二节正文。\n\n3.\n第三节正文。\n\n番外：男主视角\n其实他早知道真相。\n",
            encoding="utf-8",
        )
        m_sp = json.loads(run(measure, "--json", special_sec).stdout)
        require(m_sp["section_count"] == 5, f"首尾 楔子/番外 必须独立成节：{m_sp}")

        zero_h = area / "zero_heading.txt"
        zero_h.write_text("无节号第一段正文。\n\n无节号第二段正文。\n\n无节号第三段正文。\n", encoding="utf-8")
        m_zh = json.loads(run(measure, "--json", zero_h).stdout)
        require(m_zh["section_count"] == 0 and m_zh["section_style"] == "none" and m_zh["paragraphs"]["count"] == 3,
                f"无节号纯空行短篇应稳定返回 section_count=0 与准确段数：{m_zh}")

        bom_dir = area / "valid_short_bom"
        (bom_dir / "原文").mkdir(parents=True)
        (bom_dir / "原文" / "原文.txt").write_bytes(b"\xef\xbb\xbf" + "1.\r\n正文。\r\n".encode("utf-8"))
        for fname, txt in [
            ("拆文报告.md", "### 故事核\n一句话\n### 结构划分\n表\n### 五维评估\n表\n### 可复用结构\n1. 手法\n"),
            ("情节节点.md", "N1 **开局**：位置第1节\nN2 **卡点**：位置第2节\nN3 **清算**：位置第3节\n"),
            ("写作手法.md", orig_craft),
        ]:
            (bom_dir / fname).write_bytes(b"\xef\xbb\xbf" + txt.replace("\n", "\r\n").encode("utf-8"))
        valid_meta_json = json.dumps({
            "version": "2.1", "word_count": 9500, "genre_detected": "世情打脸",
            "created_at": "2026-12-03T00:00:00Z", "stages_completed": [2, 3, 4, 5, 6],
            "last_stage_in_progress": None,
            "structure_counts": {"beats": 5, "hooks": 6, "setup_clues": 2, "character_archetypes": 2, "reusable_structures": 2, "reversal_type": "身份反转"},
            "voice_metrics": {"median_para_chars": 20, "single_sentence_para_rate": 0.85, "dialogue_ratio": 0.35, "first_dialogue_char": 80, "hook_rate": 0.75, "ending_type": "明账清算"},
        }, ensure_ascii=False).replace("\n", "\r\n")
        (bom_dir / "_meta.json").write_bytes(b"\xef\xbb\xbf" + valid_meta_json.encode("utf-8"))
        v_bom = run(validator, "--json", bom_dir)
        require(v_bom.returncode == 0 and json.loads(v_bom.stdout)["ok"] is True,
                f"UTF-8 BOM+CRLF 短篇产物目录应通过 validate-short-output.js：{v_bom.stdout}{v_bom.stderr}")

        # 6) Short paragraph elasticity metrics: paragraph_cv and le_15_ratio
        cv_file = area / "short_cv.txt"
        cv_file.write_text(
            "1.\n十个字极短重击段测试。\n\n"
            "这是四十个字左右的中等长度段落专门用来与极短段拉开明显的段长方差与弹性系数测试用的。\n\n"
            "2.\n短句重击。\n\n"
            "再补一个四十个字左右的中等长度段落确保段长变异系数大于零且极短段占比严格等于二分之一。\n",
            encoding="utf-8",
        )
        m_cv = json.loads(run(measure, "--json", cv_file).stdout)
        require(
            m_cv["paragraphs"]["le_15_count"] == 2
            and m_cv["paragraphs"]["le_15_ratio"] == 0.5
            and m_cv["paragraphs"]["paragraph_cv"] > 0.4,
            f"短篇 paragraph_cv 与 le_15_ratio 计算异常：{m_cv['paragraphs']}",
        )
        md_cv = run(measure, "--markdown", cv_file).stdout
        require("≤15 字极短段" in md_cv and "段长起伏度" in md_cv, f"短篇 markdown 表应输出 ≤15 字极短段与段长起伏度：{md_cv}")

        # 7) Dual-numbered short story with leading prologue (楔子) aligns detected_paywall_after_section with final sections[]
        dual_xiezi = area / "dual_xiezi.txt"
        dual_xiezi.write_text(
            "楔子\n十年前的雪夜埋下旧怨。\n\n"
            "### 第1章 免费段\n\n"
            "1.\n第一节正文内容。\n\n"
            "2.\n第二节正文内容。\n\n"
            "### 第2章 付费段\n\n"
            "3.\n第三节付费首拍正文。\n\n"
            "4.\n第四节高潮清算正文。\n",
            encoding="utf-8",
        )
        m_dx = json.loads(run(measure, "--json", dual_xiezi).stdout)
        require(
            m_dx["section_count"] == 5
            and m_dx["sections"][0]["marker"] == "楔子"
            and m_dx["detected_paywall_after_section"] == 3,
            f"含楔子的双编号短篇付费断点节号应按合并后 sections 下标计算为 3：{m_dx}",
        )

        # 8) validate-short-output handles CR-only line endings cleanly
        cr_dir = area / "valid_short_cr"
        (cr_dir / "原文").mkdir(parents=True)
        (cr_dir / "原文" / "原文.txt").write_bytes("1.\r正文。\r".encode("utf-8"))
        for fname, txt in [
            ("拆文报告.md", "### 故事核\n一句话\n### 结构划分\n表\n### 五维评估\n表\n### 可复用结构\n1. 手法\n"),
            ("情节节点.md", "N1 **开局**：位置第1节\nN2 **卡点**：位置第2节\nN3 **清算**：位置第3节\n"),
            ("写作手法.md", orig_craft),
        ]:
            (cr_dir / fname).write_bytes(txt.replace("\n", "\r").encode("utf-8"))
        (cr_dir / "_meta.json").write_bytes(valid_meta_json.replace("\r\n", "\r").encode("utf-8"))
        v_cr = run(validator, "--json", cr_dir)
        require(v_cr.returncode == 0 and json.loads(v_cr.stdout)["ok"] is True,
                f"CR-only 短篇产物应通过 validate-short-output.js：{v_cr.stdout}{v_cr.stderr}")

        # 9) validate_long_output: auxiliary 5-col table ignored, 剧情/ prefix supported, traversal blocked
        lv_dir = area / "long_validator_edges"
        (lv_dir / "剧情").mkdir(parents=True)
        (lv_dir / "角色").mkdir(parents=True)
        (lv_dir / "剧情" / "情绪模块.md").write_text(
            "### EM-001 验资反杀\n| 字段 | 内容 |\n|---|---|\n| 读者想看什么 | 当场亮证 |\n| 情绪链 | 憋屈→反杀 |\n",
            encoding="utf-8",
        )
        (lv_dir / "剧情" / "节奏.md").write_text(
            "| 循环ID | 章节 | 铺垫 | 释放 | 反应 | 衔接 |\n|---|---|---|---|---|---|\n| RH-001 | 第1章 | 压 | 爆 | 惊 | 钩 |\n",
            encoding="utf-8",
        )
        (lv_dir / "剧情" / "故事线.md").write_text(
            "## 故事框架\n| 项目 | 内容 |\n|---|---|\n| 框架类型 | 升级 |\n| 核心卖点与换新点 | 借规矩反杀 |\n",
            encoding="utf-8",
        )
        (lv_dir / "剧情" / "首战.md").write_text("| 项目 | 内容 |\n|---|---|\n| 概要 | 首战反杀。 |\n", encoding="utf-8")
        (lv_dir / "剧情" / "README.md").write_text(
            "## 剧情链清单\n| 链ID | 链名 | 包含单元 | 是否可拆 | 跨单元怎么升级 |\n|---|---|---|---|---|\n"
            "| CH-01 | 首战链 | 首战 | 不可拆散 | 赌注升级 |\n\n"
            "## 剧情单元清单\n| 剧情单元 | 类型 |\n|---|---|\n| `剧情/首战.md` | 主线 |\n",
            encoding="utf-8",
        )
        (lv_dir / "角色" / "角色关系.md").write_text(
            "## 阵营总览（辅助说明表，非关系边表）\n"
            "| 阵营 | 主体人物 | 与主角关系 | 立场 | 备注 |\n|---|---|---|---|---|\n"
            "| 侯府 | 老夫人 | 祖母 | 偏心 | 辅助说明 |\n\n"
            "## 关系边表\n"
            "| 关系ID | 主体 → 客体 | 关系类型 | 表面关系 | 真实关系 | 关系阵营 | 知情状态 |\n|---|---|---|---|---|---|---|\n"
            "| R-1 | 沈微 --> 陆衡 | 盟友 | 疏离 | 暗中联手 | 盟友 | 双方皆知 |\n",
            encoding="utf-8",
        )
        lv_ok = run(RUNTIME / "validate_long_output.js", "--json", "--stage", "stage3", lv_dir)
        require(lv_ok.returncode == 0 and json.loads(lv_ok.stdout)["ok"] is True,
                f"剧情/ 前缀单元路径应通过 stage3 校验：{lv_ok.stdout}{lv_ok.stderr}")
        lv_s4 = run(RUNTIME / "validate_long_output.js", "--json", "--stage", "stage4", lv_dir)
        require(lv_s4.returncode == 0 and json.loads(lv_s4.stdout)["ok"] is True,
                f"辅助 5 列表不应误报缺少箭头且 --> 箭头应合法：{lv_s4.stdout}{lv_s4.stderr}")
        chart_mod = load_chart_module()
        parsed_rels, parsed_skipped = chart_mod.parse_relations((lv_dir / "角色" / "角色关系.md").read_text(encoding="utf-8"))
        require(
            parsed_skipped == 0 and len(parsed_rels) == 1
            and parsed_rels[0]["source"] == "沈微" and parsed_rels[0]["target"] == "陆衡",
            f"render_relation_chart.py 必须完整解析 --> 箭头且不留尾部连字符：{parsed_rels} skipped={parsed_skipped}",
        )
        (lv_dir / "角色" / "角色关系.md").write_text(
            "## 关系边表\n"
            "| 关系ID | 主体 → 客体 | 关系类型 | 表面关系 | 真实关系 | 关系阵营 | 知情状态 |\n|---|---|---|---|---|---|---|\n"
            "| R-1 | 沈微 --> 陆衡 | 盟友 | 疏离 | 暗中联手 | 盟友 | 双方皆知 |\n"
            "| R-2 | → 陆衡 | 敌对 | 冷漠 | 暗算 | 敌对 | 单方知情 |\n"
            "| R-3 | 沈微 → | 敌对 | 冷漠 | 暗算 | 敌对 | 单方知情 |\n",
            encoding="utf-8",
        )
        lv_s4_half = run(RUNTIME / "validate_long_output.js", "--json", "--stage", "stage4", lv_dir)
        require(
            lv_s4_half.returncode == 1 and "有 2 行" in lv_s4_half.stdout,
            f"单侧为空的关系行必须被 validate_long_output.js 拦截：{lv_s4_half.stdout}{lv_s4_half.stderr}",
        )
        (lv_dir / "剧情" / "README.md").write_text(
            "## 剧情单元清单\n| 剧情单元 | 类型 |\n|---|---|\n| `../拆文报告.md` | 主线 |\n",
            encoding="utf-8",
        )
        lv_trav = run(RUNTIME / "validate_long_output.js", "--json", "--stage", "stage3", lv_dir)
        require(lv_trav.returncode == 1 and "越出 剧情/ 目录" in lv_trav.stdout,
                f"越界单元路径必须被拦截：{lv_trav.stdout}")


def test_scene_progression_validators_long_and_short() -> None:
    """Issue #227: 长短篇校验器对「核心场面信息展开」向后兼容与边界门禁回归。"""
    long_validator = RUNTIME / "validate_long_output.js"
    short_validator = ROOT / "skills" / "story-short-analyze" / "scripts" / "validate-short-output.js"

    with tempfile.TemporaryDirectory(prefix="scene-prog-validators-") as temporary:
        area = Path(temporary)

        # ---- 1) 长篇 validate_long_output.js (stage3) ----
        long_dir = area / "long_scene_prog"
        (long_dir / "剧情").mkdir(parents=True)
        (long_dir / "剧情" / "故事线.md").write_text(
            "# 故事线\n\n## 故事框架\n| 项目 | 内容 |\n|---|---|\n"
            "| 框架类型 | 权谋 |\n| 核心卖点与换新点 | 八成朝堂翻案＋两成军账核查 |\n",
            encoding="utf-8",
        )
        (long_dir / "剧情" / "情绪模块.md").write_text(
            "# 情绪模块\n\n### EM-001 朝堂验账反杀\n| 字段 | 内容 |\n|---|---|\n"
            "| 读者想看什么 | 铁账当庭反杀 |\n| 情绪链 | 压迫→亮账→反杀 |\n"
            "| 戏剧单元 | 逼供→亮红章账册→群臣变色 |\n| 不可照搬 | 原书人名 |\n",
            encoding="utf-8",
        )
        (long_dir / "剧情" / "README.md").write_text(
            "# 剧情目录\n\n## 剧情链清单\n"
            "| 链ID | 链名 | 包含单元（按序） | 是否可拆 | 跨单元怎么升级 | 期待交接方式 |\n"
            "|---|---|---|---|---|---|\n"
            "| CH-01 | 边关军账链 | 查账翻盘 → 入京清算 | 不可拆散 | 从边镇升至朝堂 | 爽点余波引新麻烦（查账立功引来御史台反扑） |\n\n"
            "## 剧情单元清单\n| 剧情单元 | 类型 | 桥段标签 |\n|---|---|---|\n| 查账翻盘 | 主线 | 验账反杀 |\n",
            encoding="utf-8",
        )
        (long_dir / "剧情" / "查账翻盘.md").write_text(
            "# 查账翻盘\n\n| 项目 | 内容 |\n|---|---|\n| 概要 | 当庭核账反杀 |\n| 因果链 | 查账→亮证→定罪 |\n",
            encoding="utf-8",
        )
        base_rhythm = (
            "# 节奏\n\n| 循环ID | 章节范围 | 铺垫层 | 释放层 | 反应层 | 衔接层 |\n|---|---|---|---|---|---|\n"
            "| RH-001 | 第1-3章 | 军粮亏空栽赃 | 当众亮原档反杀 | 全营变色 | 牵出京中大员 |\n\n"
            "| 触动点ID | 章节 | 触发事件 | 目标读者情绪 | 爆发点 | 余波/冷却 | 复现提示 |\n|---|---|---|---|---|---|---|\n"
            "| TR-001 | 第3章 | 当堂晒出火漆底账 | 爽 | 副将失声 | 军心倒向主角 | 留四拍层次 |\n"
        )
        rh_path = long_dir / "剧情" / "节奏.md"

        # 1a) 旧库缺节 -> 0 err / 0 warn
        rh_path.write_text(base_rhythm, encoding="utf-8")
        res_legacy = json.loads(run(long_validator, "--json", "--stage", "stage3", long_dir).stdout)
        require(res_legacy["ok"] is True and not res_legacy["errors"] and not res_legacy["warnings"],
                f"长篇旧库缺核心场面信息展开应 0 err / 0 warn：{res_legacy}")

        # 1b) 合法 1–3 行 -> PASS 0 err / 0 warn
        rh_path.write_text(
            base_rhythm + "\n## 核心场面信息展开\n\n"
            "| 场面（章位/节位） | 苗头/异常 | 误判或初步反应 | 加压/阻滞 | 掀牌与二次反应 |\n"
            "|---|---|---|---|---|\n"
            "| 第3章·营帐对账 | 粮册封漆色泽偏新 | 副将嗤笑主角不懂军务 | 亲兵堵门催签画押 | 亮出兵部骑缝原档，副将冷汗直流全营改口 |\n"
            "| 第9章·朝堂弹劾 | 御史提早截走证人 | 权贵以为死无对证 | 殿前连压三道问罪折 | 呈上沿途驿站签收簿，主审当场改判扣人 |\n",
            encoding="utf-8",
        )
        res_ok = json.loads(run(long_validator, "--json", "--stage", "stage3", long_dir).stdout)
        require(res_ok["ok"] is True and not res_ok["errors"] and not res_ok["warnings"],
                f"长篇合法 2 行核心场面信息展开应 0 err / 0 warn：{res_ok}")

        # 1c) 缺列（仅 4 列） -> blocking error
        rh_path.write_text(
            base_rhythm + "\n## 核心场面信息展开\n\n"
            "| 场面 | 苗头 | 反应 | 结果 |\n|---|---|---|---|\n"
            "| 第3章·营帐对账 | 封漆偏新 | 副将嗤笑 | 亮档反杀 |\n",
            encoding="utf-8",
        )
        res_4col = json.loads(run(long_validator, "--json", "--stage", "stage3", long_dir).stdout)
        require(res_4col["ok"] is False and any("≥5 列" in e for e in res_4col["errors"]),
                f"长篇核心场面信息展开缺列必须报 blocking error：{res_4col}")

        # 1d) 空表（无数据行） -> blocking error
        rh_path.write_text(
            base_rhythm + "\n## 核心场面信息展开\n\n"
            "| 场面（章位/节位） | 苗头/异常 | 误判或初步反应 | 加压/阻滞 | 掀牌与二次反应 |\n"
            "|---|---|---|---|---|\n",
            encoding="utf-8",
        )
        res_empty = json.loads(run(long_validator, "--json", "--stage", "stage3", long_dir).stdout)
        require(res_empty["ok"] is False and any("有效非占位数据" in e for e in res_empty["errors"]),
                f"长篇核心场面信息展开空表必须报 blocking error：{res_empty}")

        # 1e) 占位行（{...} / 待填 / TBD / 示例） -> blocking error
        rh_path.write_text(
            base_rhythm + "\n## 核心场面信息展开\n\n"
            "| 场面（章位/节位） | 苗头/异常 | 误判或初步反应 | 加压/阻滞 | 掀牌与二次反应 |\n"
            "|---|---|---|---|---|\n"
            "| {第N章·场面名} | {异样} | {轻视} | {反咬} | {掀牌} |\n"
            "| 第3章·示例 | 待填 | TBD | 示例 | — |\n",
            encoding="utf-8",
        )
        res_stub = json.loads(run(long_validator, "--json", "--stage", "stage3", long_dir).stdout)
        require(res_stub["ok"] is False and any("有效非占位数据" in e for e in res_stub["errors"]),
                f"长篇核心场面信息展开仅占位行必须报 blocking error：{res_stub}")

        # 1f) >4 行（5 行有效数据） -> ok: True + non-blocking warning
        five_rows = "\n".join(
            f"| 第{i}章·重场{i} | 发现异常账目{i} | 对手轻视敷衍{i} | 派人设卡施压{i} | 亮出铁证反转全场{i} |"
            for i in range(1, 6)
        )
        rh_path.write_text(
            base_rhythm + "\n## 核心场面信息展开\n\n"
            "| 场面（章位/节位） | 苗头/异常 | 误判或初步反应 | 加压/阻滞 | 掀牌与二次反应 |\n"
            "|---|---|---|---|---|\n" + five_rows + "\n",
            encoding="utf-8",
        )
        res_many = json.loads(run(long_validator, "--json", "--stage", "stage3", long_dir).stdout)
        require(
            res_many["ok"] is True
            and not res_many["errors"]
            and any("5 行" in w and "1–3 场" in w for w in res_many["warnings"]),
            f"长篇核心场面信息展开 >4 行应报 non-blocking warning：{res_many}",
        )

        # ---- 2) 短篇 validate-short-output.js ----
        short_dir = area / "short_scene_prog"
        (short_dir / "原文").mkdir(parents=True)
        (short_dir / "原文" / "原文.txt").write_text("1.\n正文。\n", encoding="utf-8")
        (short_dir / "拆文报告.md").write_text(
            "### 故事核\n一句话\n### 结构划分\n表\n### 五维评估\n表\n### 可复用结构\n1. 手法\n",
            encoding="utf-8",
        )
        (short_dir / "情节节点.md").write_text(
            "N1 **开局**：位置第1节\nN2 **卡点**：位置第3节\nN3 **清算**：位置第7节\n",
            encoding="utf-8",
        )
        (short_dir / "_meta.json").write_text(json.dumps({
            "version": "2.1", "word_count": 9200, "genre_detected": "世情打脸",
            "created_at": "2026-12-04T00:00:00Z", "stages_completed": [2, 3, 4, 5, 6],
            "last_stage_in_progress": None,
            "structure_counts": {
                "beats": 5, "hooks": 6, "setup_clues": 2,
                "character_archetypes": 2, "reusable_structures": 2, "reversal_type": "信息反转",
            },
            "voice_metrics": {
                "median_para_chars": 20, "single_sentence_para_rate": 0.85,
                "dialogue_ratio": 0.35, "first_dialogue_char": 80,
                "hook_rate": 0.75, "ending_type": "明账清算",
            },
        }, ensure_ascii=False), encoding="utf-8")
        s_quote = "客厅里亲戚都围着婆婆夸她处事公道，我没急着争辩，只把公证过的房产契约和十二年全款转账流水翻到签名页拍在茶几上，小叔子手里的茶杯当场晃洒了半杯，满屋瞬间静得落针可闻。"
        base_craft = (
            "#### 量化网感体检表\n| 指标 | 实测值 |\n|---|---|\n| 字数 | 9200 |\n\n"
            "#### 原文语感切片\n"
            f"**切片 1｜开门见山导语**\n> {s_quote}\n"
            f"**切片 2｜对话交锋**\n> {s_quote}\n"
            f"**切片 3｜高潮清算**\n> {s_quote}\n\n"
            "#### 核心手法拆解\n| 维度 | 位置 |\n|---|---|\n| 账单反杀 | 第7节 |\n"
        )
        craft_path = short_dir / "写作手法.md"

        # 2a) 旧库缺节 -> 0 err / 0 warn
        craft_path.write_text(base_craft, encoding="utf-8")
        sr_legacy = json.loads(run(short_validator, "--json", short_dir).stdout)
        require(sr_legacy["ok"] is True and not sr_legacy["errors"] and not sr_legacy["warnings"],
                f"短篇旧库缺核心场面信息展开应 0 err / 0 warn：{sr_legacy}")

        # 2b) 合法 1–3 行（含 ### / #### 兼容） -> PASS 0 err / 0 warn
        craft_path.write_text(
            base_craft + "\n#### 核心场面信息展开\n\n"
            "| 场面（章位/节位） | 苗头/异常 | 误判或初步反应 | 加压/阻滞 | 掀牌与二次反应 |\n"
            "|---|---|---|---|---|\n"
            "| 第1节·家宴分房 | 婆婆避开房产证只谈口头承诺 | 亲戚哄笑我太计较 | 小叔子直接递来放弃声明逼签 | 亮出购房全款流水，全场静默婆婆改口求情 |\n"
            "| 第7节·公堂清算 | 律师迟迟不拿原件 | 对方笃定我手里没实证 | 当众倒打一耙污蔑伪造 | 调出公证处备案原档，对方失态改口认赔 |\n",
            encoding="utf-8",
        )
        sr_ok = json.loads(run(short_validator, "--json", short_dir).stdout)
        require(sr_ok["ok"] is True and not sr_ok["errors"] and not sr_ok["warnings"],
                f"短篇合法 2 行核心场面信息展开应 0 err / 0 warn：{sr_ok}")

        # 2c) 缺列（4 列） -> blocking error
        craft_path.write_text(
            base_craft + "\n#### 核心场面信息展开\n\n"
            "| 场面 | 苗头 | 反应 | 结果 |\n|---|---|---|---|\n"
            "| 第1节·家宴 | 避开产证 | 亲戚哄笑 | 亮流水反杀 |\n",
            encoding="utf-8",
        )
        sr_4col = json.loads(run(short_validator, "--json", short_dir).stdout)
        require(sr_4col["ok"] is False and any("≥5 列" in e for e in sr_4col["errors"]),
                f"短篇核心场面信息展开缺列必须报 blocking error：{sr_4col}")

        # 2d) 空表 -> blocking error
        craft_path.write_text(
            base_craft + "\n### 核心场面信息展开\n\n"
            "| 场面（章位/节位） | 苗头/异常 | 误判或初步反应 | 加压/阻滞 | 掀牌与二次反应 |\n"
            "|---|---|---|---|---|\n",
            encoding="utf-8",
        )
        sr_empty = json.loads(run(short_validator, "--json", short_dir).stdout)
        require(sr_empty["ok"] is False and any("非占位数据" in e for e in sr_empty["errors"]),
                f"短篇核心场面信息展开空表必须报 blocking error：{sr_empty}")

        # 2e) 占位行 -> blocking error
        craft_path.write_text(
            base_craft + "\n#### 核心场面信息展开\n\n"
            "| 场面（章位/节位） | 苗头/异常 | 误判或初步反应 | 加压/阻滞 | 掀牌与二次反应 |\n"
            "|---|---|---|---|---|\n"
            "| {第N节·场面名} | {开场先露的异样} | {轻视} | {反咬} | {亮牌} |\n"
            "| 示例场 | 待填 | TBD | 暂无 | — |\n",
            encoding="utf-8",
        )
        sr_stub = json.loads(run(short_validator, "--json", short_dir).stdout)
        require(sr_stub["ok"] is False and any("非占位数据" in e for e in sr_stub["errors"]),
                f"短篇核心场面信息展开仅占位行必须报 blocking error：{sr_stub}")

        # 2f) >4 行（5 行有效数据） -> ok: True + non-blocking warning
        s_five = "\n".join(
            f"| 第{i}节·重场{i} | 察觉异常账目{i} | 婆婆轻视嗤笑{i} | 小叔子逼签施压{i} | 拍出公证流水翻盘{i} |"
            for i in range(1, 6)
        )
        craft_path.write_text(
            base_craft + "\n#### 核心场面信息展开\n\n"
            "| 场面（章位/节位） | 苗头/异常 | 误判或初步反应 | 加压/阻滞 | 掀牌与二次反应 |\n"
            "|---|---|---|---|---|\n" + s_five + "\n",
            encoding="utf-8",
        )
        sr_many = json.loads(run(short_validator, "--json", short_dir).stdout)
        require(
            sr_many["ok"] is True
            and not sr_many["errors"]
            and any("5 场" in w and "1–3 场" in w for w in sr_many["warnings"]),
            f"短篇核心场面信息展开 >4 行应报 non-blocking warning：{sr_many}",
        )


if __name__ == "__main__":
    raise SystemExit(main())
