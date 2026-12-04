#!/usr/bin/env python3
"""拆文、扫榜产物与下游读取方之间的交接契约。

产出方以模板或脚本为准，读取方以它在文档里点名的小节、字段、列名和取值为准，
逐条断言：读取方点名的东西在产出方模板里真实存在。覆盖：

- 长篇拆文报告：各读取方用 `拆文报告.md`「小节」点名的小节；文风生成引用的小节；
  快速预览与拆文报告同名的两节；story-explorer 从黄金三章深度拆解读的字段。
- 情绪模块卡：Stage 3 模板卡要含全部核心必填字段；长篇写前召回、
  story-explorer 点名的字段要对得上。
- 节奏索引：长篇写前召回的 rhythm_reference 和 story-explorer 点名的列/表要在 节奏.md 模板里。
- 短篇拆文：情节节点模板要有写作端点名的节点字段；genre_detected 的每个取值在写作端题材映射表里；
  导入短篇读的拆文报告小节存在；写作端和导入读的 `_meta.json` 键在 output-contract 的 schema 里。
- 短篇扫榜：选题匹配推荐的目标平台要被写作端的设计模板和 check-phase2-contract.js 接受，
  扫榜支持的每个平台都在对照表里；写作端 Phase 1 读结论文件点名的小节和「复扫日期」在模板里，
  扫榜情绪对照表与选题匹配的目标情绪只用写作端情绪表的六种。
- 长篇扫榜：拆文回填和写作开书点名的选题决策小节、字段在模板里；「待拆文验证」和「能爆的原因」同一行；
  文件落在拆文端会去找的 `扫榜/{YYYYMMDD}/`。
- 派助手：路由派 story-explorer / story-researcher 的 prompt 字段和查询类型在助手模板里；
  审稿给短篇写「无追踪」时 consistency-checker 有短篇分支。
- 导入短篇 → 短篇写作构思检查：导入的 `设定.md` 模板有写作端模板（`template=短篇设定` 围栏）的全部小节和基本信息、构思要点字段；
  照导入模板填好的设定和小节大纲跑 check-phase2-contract.js，只剩导入约定留给构思时定的两项。
- 导入长篇 → 长篇写作：导入卷纲模板原样落盘过写作端 outline_view.js 的严格检查，按单元取得到卡，
  卡里有写正文组装脚本要读的单元字段；细纲检查脚本回报的模板出处在各副本所在 skill 里真实存在。
- 写作端「目标平台」→ 审稿平台表：长篇题材定位、短篇设定模板、导入 Phase 1 能写的每个平台，
  都按篇幅出现在审稿的平台映射表里，映射到的平台表文件存在；审稿派 consistency-checker 时给出模板要的字段。
- 去味 → 写手：检测器的每个类别都在 expression 的提示索引里、blocking 加粗与检测器一致；
  各调用方派写手去味时的任务标签写手认得，点名的 deslop-gates 小节存在。

最后用几组改坏的输入确认断言真的会报错。
"""

from __future__ import annotations

import json
import re
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent

LONG_ANALYZE = "skills/story-long-analyze"
AUTHOR_FACING = f"{LONG_ANALYZE}/references/author-facing.md"
STAGE1 = f"{LONG_ANALYZE}/references/stage1-golden-chapters.md"
STAGE3 = f"{LONG_ANALYZE}/references/stage3-plot-rhythm.md"
STAGE5 = f"{LONG_ANALYZE}/references/stage5-report.md"
STYLE_GENERATOR = f"{LONG_ANALYZE}/references/style-profile-generator.md"
LONG_RECALL = "skills/story-long-write/references/benchmark-recall.md"
EXPLORER_LOAD = "skills/story-setup/references/agent-references/benchmark-style-load.md"
IMPORT_LONG = "skills/story-import/references/structure-mapping-long.md"
IMPORT_SHORT = "skills/story-import/references/structure-mapping-short.md"

SHORT_ANALYZE_SKILL = "skills/story-short-analyze/SKILL.md"
SHORT_GENRES = "skills/story-short-analyze/references/analysis-short-genres.md"
SHORT_STAGE23 = "skills/story-short-analyze/references/stage2-3-structure-emotion.md"
SHORT_STAGE46 = "skills/story-short-analyze/references/stage4-6-reversal-summary.md"
SHORT_CONTRACT = "skills/story-short-analyze/references/output-contract.md"
IMPORT_DEEP = "skills/story-import/references/deep-analysis.md"
SHORT_RECALL = "skills/story-short-write/references/benchmark-recall.md"
SHORT_DESIGN = "skills/story-short-write/SKILL.md"
SHORT_DRAFT = "skills/story-short-write/SKILL.md"
PHASE2_CHECK = "skills/story-short-write/scripts/check-phase2-contract.js"
SHORT_SCAN_SKILL = "skills/story-short-scan/SKILL.md"
TOPIC_MATCH = "skills/story-short-scan/references/topic-match.md"

# 读长篇拆文报告的文件：长篇写作、长篇扫榜、导入长篇、story-setup 部署给 agent 的资料。
LONG_REPORT_CONSUMER_GLOBS = (
    "skills/story-long-write/**/*.md",
    "skills/story-long-scan/**/*.md",
    "skills/story-setup/references/agent-references/*.md",
    "skills/story-setup/references/templates/agents/*.md",
    "skills/story-review/**/*.md",
    "skills/story-import/SKILL.md",
    IMPORT_LONG,
    STYLE_GENERATOR,
    STAGE5,
)
# 读短篇拆文报告的文件。
SHORT_REPORT_CONSUMER_GLOBS = (
    "skills/story-short-write/**/*.md",
    IMPORT_SHORT,
)

# `拆文报告.md`「小节」「小节」，可带「小节」的「字段」。
REPORT_REF_RE = re.compile(
    r"拆文报告(?:\.md)?`?((?:「[^」]+」[、与和及]?)+)(?:的「([^」]+)」)?"
)
QUOTED_RE = re.compile(r"「([^」]+)」")
# 「拆文报告·核心发现第 N 条」这类回填依据写法。
REPORT_CITE_RE = re.compile(r"拆文报告·([\u4e00-\u9fff]+?)第")
# Stage 3 模板标题：「### Stage 3 节奏.md」或「## 5. 节奏.md」都认。
EM_TEMPLATE_HEADING = r"^#{2,3}\s+(?:Stage 3\s+|\d+\.\s*)?情绪模块\.md"
RHYTHM_TEMPLATE_HEADING = r"^#{2,3}\s+(?:Stage 3\s+|\d+\.\s*)?节奏\.md"


class Repo:
    """读仓库文件；负例测试用 overrides 换掉个别文件的内容。"""

    def __init__(self, overrides: dict[str, str] | None = None) -> None:
        self.overrides = overrides or {}

    def text(self, rel: str) -> str:
        if rel in self.overrides:
            return self.overrides[rel]
        path = ROOT / rel
        if not path.is_file():
            return ""
        return path.read_text(encoding="utf-8")

    def glob(self, patterns: tuple[str, ...]) -> list[str]:
        found: set[str] = set()
        for pattern in patterns:
            for path in ROOT.glob(pattern):
                if path.is_file():
                    found.add(path.relative_to(ROOT).as_posix())
        found.update(rel for rel in self.overrides if any(Path(rel).match(p) for p in patterns))
        return sorted(found)


# ---------- 通用解析 ----------


def fenced_block_after(text: str, heading_re: str) -> str:
    """返回 heading_re 所在行之后第一个代码围栏里的内容；找不到返回空串。"""
    match = re.search(heading_re, text, re.M)
    if not match:
        return ""
    rest = text[match.end():]
    opening = re.search(r"^```[^\n]*\n", rest, re.M)
    if not opening:
        return ""
    body = rest[opening.end():]
    closing = re.search(r"^```\s*$", body, re.M)
    return body[: closing.start()] if closing else body


def headings(text: str) -> list[str]:
    return [m.group(2).strip() for m in re.finditer(r"^(#{1,6})\s+(.+?)\s*$", text, re.M)]


def table_header_cells(text: str) -> list[str]:
    """Markdown 表头行（下一行是分隔行）里的所有单元格。"""
    lines = text.splitlines()
    cells: list[str] = []
    for i, line in enumerate(lines[:-1]):
        if line.strip().startswith("|") and re.match(r"^\s*\|?\s*:?-{3,}", lines[i + 1]):
            cells.extend(c.strip() for c in line.strip().strip("|").split("|") if c.strip())
    return cells


def tables(text: str) -> list[tuple[list[str], list[list[str]]]]:
    """返回 [(表头, 行列表)]。"""
    lines = text.splitlines()
    result: list[tuple[list[str], list[list[str]]]] = []
    i = 0
    while i < len(lines) - 1:
        line = lines[i].strip()
        if line.startswith("|") and re.match(r"^\s*\|?\s*:?-{3,}", lines[i + 1]):
            header = [c.strip() for c in line.strip("|").split("|")]
            rows: list[list[str]] = []
            j = i + 2
            while j < len(lines) and lines[j].strip().startswith("|"):
                rows.append([c.strip() for c in lines[j].strip().strip("|").split("|")])
                j += 1
            result.append((header, rows))
            i = j
        else:
            i += 1
    return result


def section_body(text: str, title: str) -> str:
    """标题为 title 的小节正文，到下一个同级或更高级标题为止。"""
    match = re.search(rf"^(#{{1,6}})\s+{re.escape(title)}\s*$", text, re.M)
    if not match:
        return ""
    level = len(match.group(1))
    rest = text[match.end():]
    nxt = re.search(rf"^#{{1,{level}}}\s", rest, re.M)
    return rest[: nxt.start()] if nxt else rest


def split_terms(raw: str, seps: str) -> list[str]:
    return [t.strip() for t in re.split(f"[{seps}]", raw) if t.strip()]


def line_no(text: str, index: int) -> int:
    return text.count("\n", 0, index) + 1


# ---------- 长篇拆文报告 ----------


def long_report_template(repo: Repo) -> tuple[str, str]:
    text = repo.text(AUTHOR_FACING)
    return (
        fenced_block_after(text, r"^## 拆文报告\.md\s*$"),
        fenced_block_after(text, r"^## 快速预览\.md\s*$"),
    )


def check_long_report(repo: Repo) -> list[str]:
    failures: list[str] = []
    report, preview = long_report_template(repo)
    if not report:
        return [f"{AUTHOR_FACING}: 找不到「## 拆文报告.md」下的报告模板代码块"]
    report_headings = set(headings(report))
    read_sections: dict[str, str] = {}

    for rel in repo.glob(LONG_REPORT_CONSUMER_GLOBS):
        text = repo.text(rel)
        for match in REPORT_REF_RE.finditer(text):
            where = f"{rel}:{line_no(text, match.start())}"
            sections = QUOTED_RE.findall(match.group(1))
            for section in sections:
                read_sections.setdefault(section, where)
            field = match.group(2)
            if field and sections:
                owner = sections[-1]
                body = section_body(report, owner)
                if owner in report_headings and not re.search(rf"(^|[|\s]){re.escape(field)}\s*[：:|]", body, re.M):
                    failures.append(f"{where}: 读拆文报告「{owner}」里的「{field}」，模板该节没写这一项")
        for match in REPORT_CITE_RE.finditer(text):
            read_sections.setdefault(match.group(1), f"{rel}:{line_no(text, match.start())}")
    if not read_sections:
        failures.append("长篇读取方里一处 `拆文报告.md`「小节」引用都没找到，检查正则或读取方清单")

    # 文风生成：报告「文风一句话」回填；「写法技巧 Top 5」「可借鉴套路 Top 3」摘入文风。
    style = repo.text(STYLE_GENERATOR)
    style_refs = re.findall(r"报告「([^」]+)」", style) + re.findall(r"([\u4e00-\u9fff]+) Top \d+", style)
    if not style_refs:
        failures.append(f"{STYLE_GENERATOR}: 没找到它引用的拆文报告小节，确认读取写法后更新本测试")
    for section in style_refs:
        read_sections.setdefault(section, STYLE_GENERATOR)

    for section, where in sorted(read_sections.items(), key=lambda kv: kv[1]):
        if section not in report_headings:
            failures.append(f"{where}: 读拆文报告「{section}」，报告模板没有这一节")

    # 报告模板写明「有下游在读、保留原名」的小节，要覆盖所有被读的小节。
    note = re.search(r"有下游在读[^：\n]*：([^\n]+)", repo.text(AUTHOR_FACING))
    if not note:
        failures.append(f"{AUTHOR_FACING}: 拆文报告模板前缺「有下游在读、保留原名」的小节清单")
    else:
        protected = set(QUOTED_RE.findall(note.group(1)))
        for section in protected - report_headings:
            failures.append(f"{AUTHOR_FACING}: 保留清单里的「{section}」在报告模板里不存在")
        for section, where in sorted(read_sections.items(), key=lambda kv: kv[1]):
            if section in report_headings and section not in protected:
                failures.append(f"{AUTHOR_FACING}: 「{section}」被 {where} 读取，没写进「有下游在读、保留原名」清单")

    # 快速预览说明里约定与拆文报告同名的小节，两边模板都要有。
    shared = re.search(r"沿用((?:「[^」]+」)+)两节的同名同结构", repo.text(AUTHOR_FACING))
    if not shared:
        failures.append(f"{AUTHOR_FACING}: 「快速预览.md」说明里没找到与拆文报告同名的小节约定，确认写法后更新本测试")
    else:
        preview_headings = set(headings(preview))
        for section in QUOTED_RE.findall(shared.group(1)):
            if section not in report_headings or section not in preview_headings:
                failures.append(f"{AUTHOR_FACING}: 约定与拆文报告同名的「{section}」，快速预览和报告模板没有都写")

    # story-explorer 从黄金三章深度拆解读的字段要在 Stage 1 模板里。
    explorer = repo.text(EXPLORER_LOAD)
    match = re.search(r"深度拆解\.md` 存在，再读取并提取((?:「[^」]+」)+)", explorer)
    if not match:
        failures.append(f"{EXPLORER_LOAD}: 没找到从深度拆解读取的字段，确认读取写法后更新本测试")
    else:
        stage1 = repo.text(STAGE1)
        for field in QUOTED_RE.findall(match.group(1)):
            if not re.search(rf"\*\*{re.escape(field)}\*\*", stage1):
                failures.append(f"{EXPLORER_LOAD}: 从深度拆解读「{field}」，Stage 1 深度拆解模板没有这一项")
    return failures


# ---------- 情绪模块卡 ----------


EM_REQUIRED_FIELDS = ("读者想看什么", "情绪链", "戏剧单元", "可替换项", "不可照搬")


def check_em_cards(repo: Repo) -> list[str]:
    failures: list[str] = []
    template = fenced_block_after(repo.text(STAGE3), EM_TEMPLATE_HEADING)
    if not template:
        return [f"{STAGE3}: 找不到「情绪模块.md」模板标题下的模板代码块"]

    required = EM_REQUIRED_FIELDS
    em_headers = list(re.finditer(r"^###\s+(EM-\d{2,})\b.*$", template, re.M))
    cards: list[dict[str, str]] = []
    for idx, match in enumerate(em_headers):
        start = match.end()
        end = em_headers[idx + 1].start() if idx + 1 < len(em_headers) else len(template)
        block = template[start:end]
        card: dict[str, str] = {"em_id": match.group(1)}
        for header, rows in tables(block):
            if len(header) >= 2 and header[0] == "字段":
                for row in rows:
                    if len(row) >= 2 and row[0]:
                        card[row[0]] = row[1]
        cards.append(card)
    if not cards:
        failures.append(f"{STAGE3}: 情绪模块模板里找不到 `### EM-xxx` 卡片")
    for card in cards:
        missing = [f for f in required if not card.get(f, "").strip()]
        if missing:
            failures.append(f"{STAGE3}: 模板卡 {card.get('em_id')} 缺必填字段 {'、'.join(missing)}")

    vocabulary = set(required) | set(headings(template)) | set(table_header_cells(template))
    for card in cards:
        vocabulary.update(k for k in card if k not in ("em_id", "title"))

    def exact(rel: str, pattern: str, label: str) -> None:
        text = repo.text(rel)
        match = re.search(pattern, text)
        if not match:
            failures.append(f"{rel}: 没找到{label}的字段清单，确认读取写法后更新本测试")
            return
        named = split_terms(match.group(1), "、，,")
        where = f"{rel}:{line_no(text, match.start())}"
        extra = [n for n in named if n not in required]
        absent = [f for f in required if f not in named]
        if extra or absent:
            failures.append(
                f"{where}: {label}字段应与 EM_REQUIRED_FIELDS（{'、'.join(required)}）一致；"
                f"多出 {'、'.join(extra) or '无'}，缺 {'、'.join(absent) or '无'}"
            )

    exact(LONG_RECALL, r"`selected_emotion_module`（([^）]+)）", "写前召回 selected_emotion_module ")

    def known(rel: str, pattern: str, label: str, seps: str) -> None:
        text = repo.text(rel)
        match = re.search(pattern, text)
        if not match:
            failures.append(f"{rel}: 没找到{label}，确认读取写法后更新本测试")
            return
        where = f"{rel}:{line_no(text, match.start())}"
        for term in split_terms(match.group(1), seps):
            if not any(term in v for v in vocabulary):
                failures.append(f"{where}: {label}点名「{term}」，情绪模块.md 模板里没有这个字段或小节")

    known(EXPLORER_LOAD, r"从([^。\n]+?)中选择 1 条 `selected_emotion_module`", "情绪模块取材范围", "、或")
    known(EXPLORER_LOAD, r'"selected_emotion_module": "<从 剧情/情绪模块\.md 选出的([^；>"]+)', "selected_emotion_module 字段说明", "/、")
    return failures


# ---------- 节奏索引 ----------


def check_rhythm(repo: Repo) -> list[str]:
    failures: list[str] = []
    template = fenced_block_after(repo.text(STAGE3), RHYTHM_TEMPLATE_HEADING)
    if not template:
        return [f"{STAGE3}: 找不到「节奏.md」模板标题下的模板代码块"]
    columns = set(table_header_cells(template))
    titles = set(headings(template))

    text = repo.text(LONG_RECALL)
    match = re.search(r"`rhythm_reference`（([^）]+)）", text)
    if not match:
        failures.append(f"{LONG_RECALL}: 没找到 rhythm_reference 的组成说明，确认读取写法后更新本测试")
    else:
        where = f"{LONG_RECALL}:{line_no(text, match.start())}"
        for step in split_terms(match.group(1), "→"):
            if step not in columns and not any(step in t for t in titles):
                failures.append(f"{where}: rhythm_reference 点名「{step}」，节奏.md 模板里没有这一列或这张表")

    explorer = repo.text(EXPLORER_LOAD)
    match = re.search(r"从([^。\n]+?)中选择 1 条 `rhythm_reference`", explorer)
    if not match:
        failures.append(f"{EXPLORER_LOAD}: 没找到节奏取材范围，确认读取写法后更新本测试")
    else:
        where = f"{EXPLORER_LOAD}:{line_no(explorer, match.start())}"
        vocabulary = columns | titles
        for term in split_terms(match.group(1), "、/"):
            if not any(term in v for v in vocabulary):
                failures.append(f"{where}: 节奏取材点名「{term}」，节奏.md 模板里没有对应的列或表")

    # 导入写题材定位时按编号引用节奏与情绪模块的条目。
    importer = repo.text(IMPORT_LONG)
    em_template = fenced_block_after(repo.text(STAGE3), EM_TEMPLATE_HEADING)
    for prefix_group, source, label in (
        (r"\{(RH/TR) 编号\}", template, "节奏.md"),
        (r"\{(EM)-001 等\}", em_template, "情绪模块.md"),
    ):
        match = re.search(prefix_group, importer)
        if not match:
            failures.append(f"{IMPORT_LONG}: 没找到按编号引用{label}的列，确认读取写法后更新本测试")
            continue
        for prefix in match.group(1).split("/"):
            if not re.search(rf"\b{prefix}-\d{{3}}", source):
                failures.append(f"{IMPORT_LONG}: 引用 {prefix} 编号，{label} 模板里没有 {prefix}-xxx 条目")
    return failures


# ---------- 短篇拆文 ----------


def check_short_analyze(repo: Repo) -> list[str]:
    failures: list[str] = []

    # 情节节点：写作端点名的节点字段要在节点模板里。
    node_template = fenced_block_after(repo.text(SHORT_STAGE23), r"^### 节点模板")
    if not node_template:
        failures.append(f"{SHORT_STAGE23}: 找不到「### 节点模板」下的模板代码块")
    else:
        labels = set(re.findall(r"([一-鿿]{2,4})\{", node_template))
        text = repo.text(SHORT_RECALL)
        match = re.search(r"`情节节点\.md` 看每个节点的([^，。\n]+)", text)
        if not match:
            failures.append(f"{SHORT_RECALL}: 没找到读情节节点的字段说明，确认读取写法后更新本测试")
        else:
            where = f"{SHORT_RECALL}:{line_no(text, match.start())}"
            for term in split_terms(match.group(1), "、和"):
                if term in node_template or any(label in term for label in labels):
                    continue
                failures.append(
                    f"{where}: 读情节节点的「{term}」，节点模板里没有这一项（模板字段：{'、'.join(sorted(labels))}）"
                )

    # genre_detected：拆文能写出的每个题材值，写作端映射表都要认得。
    # 取值来源：analysis-short-genres.md「题材路由」表第一列，加 SKILL.md 规定的兜底值。
    skill = repo.text(SHORT_ANALYZE_SKILL)
    produced: list[str] = []
    routing = section_body(repo.text(SHORT_GENRES), "题材路由")
    for header, rows in tables(routing):
        if header and header[0] == "类型":
            produced += [row[0] for row in rows if row and row[0]]
    produced += re.findall(r'扫不到(?:则 genre_detected = |写)[「"]([^」"]+)[」"]', skill)
    if not produced:
        failures.append(f"{SHORT_GENRES}: 没从「题材路由」表解析出 genre_detected 的取值，确认写法后更新本测试")
    recall = repo.text(SHORT_RECALL)
    mapping = next((rows for header, rows in tables(recall) if header and "genre_detected" in header[0]), None)
    if mapping is None:
        failures.append(f"{SHORT_RECALL}: 没找到 genre_detected → 题材包 映射表")
    else:
        accepted: set[str] = set()
        for row in mapping:
            accepted.update(split_terms(re.sub(r"[`]", "", row[0]), "/、（）() "))
        for genre in produced:
            if genre not in accepted:
                failures.append(f"{SHORT_RECALL}: genre_detected 可能取「{genre}」，题材包映射表里没有")

    # 导入短篇读的拆文报告小节。
    short_titles: set[str] = set()
    for rel in (SHORT_STAGE23, SHORT_STAGE46):
        source = repo.text(rel)
        marker = source.find("## 输出模板")
        short_titles.update(headings(source[marker:] if marker >= 0 else source))
    for rel in repo.glob(SHORT_REPORT_CONSUMER_GLOBS):
        text = repo.text(rel)
        for match in REPORT_REF_RE.finditer(text):
            where = f"{rel}:{line_no(text, match.start())}"
            for section in QUOTED_RE.findall(match.group(1)):
                for part in split_terms(section, "/"):
                    if not any(part in title for title in short_titles):
                        failures.append(f"{where}: 读短篇拆文报告「{section}」，Stage 2-6 输出模板里没有「{part}」这一节")

    # 写作端与导入读的 `_meta.json` 键要在 output-contract 的 schema 模板里。
    schema = fenced_block_after(repo.text(SHORT_CONTRACT), r"^## `_meta\.json` schema")
    keys = set(re.findall(r'"([A-Za-z_]+)"\s*:', schema))
    if not keys:
        failures.append(f"{SHORT_CONTRACT}: 没解析出 `_meta.json` schema 模板的键，确认写法后更新本测试")
    else:
        named = 0
        for rel in (SHORT_RECALL, IMPORT_DEEP):
            text = repo.text(rel)
            for line_match in re.finditer(r"^.*_meta\.json.*$", text, re.M):
                for token in re.findall(r"`([A-Za-z_][A-Za-z0-9_.]*)`", line_match.group(0)):
                    token = (token[len("_meta.json"):] if token.startswith("_meta.json") else token).lstrip(".")
                    if not token or token.endswith(".json"):
                        continue
                    named += 1
                    for part in token.split("."):
                        if part not in keys:
                            where = f"{rel}:{line_no(text, line_match.start())}"
                            failures.append(f"{where}: 读 `_meta.json` 的「{part}」，output-contract 的 schema 里没有这个键")
        if not named:
            failures.append(f"{SHORT_RECALL}: 没找到读取 `_meta.json` 键的写法，确认读取写法后更新本测试")
    return failures


# ---------- 短篇扫榜 → 写作平台 ----------


def phase2_platform_regex(repo: Repo) -> re.Pattern[str] | None:
    source = repo.text(PHASE2_CHECK)
    match = re.search(r"settings\.match\(/目标平台\\s\*\[：:\]\\s\*\((.+?)\)/\)", source)
    if not match:
        return None
    return re.compile(rf"^(?:{match.group(1)})$")


def check_short_platforms(repo: Repo) -> list[str]:
    failures: list[str] = []
    accepted = phase2_platform_regex(repo)
    if accepted is None:
        return [f"{PHASE2_CHECK}: 没解析出目标平台正则，确认写法后更新本测试"]

    design = repo.text(SHORT_DESIGN)
    match = re.search(r"- 目标平台：\{([^}]+)\}", design)
    if not match:
        return failures + [f"{SHORT_DESIGN}: 没找到设定模板的「目标平台」取值，确认写法后更新本测试"]
    choices = split_terms(match.group(1), "/")
    for choice in choices:
        if not accepted.match(choice):
            failures.append(f"{SHORT_DESIGN}: 目标平台可选「{choice}」，check-phase2-contract.js 不认")

    topic = repo.text(TOPIC_MATCH)
    mapping = None
    for header, rows in tables(topic):
        target_cols = [i for i, cell in enumerate(header) if "目标平台" in cell and i > 0]
        if target_cols:
            mapping = (header, rows, target_cols[0])
            break
    if mapping is None:
        failures.append(f"{TOPIC_MATCH}: 缺少「扫榜平台 → 写作目标平台」对照表（表头含「目标平台」的一列）")
        return failures
    header, rows, col = mapping
    covered: set[str] = set()
    for row in rows:
        if len(row) <= col:
            continue
        covered.update(split_terms(row[0], "/、 "))
        for target in split_terms(row[col], "/、"):
            target = re.sub(r"[（(].*$", "", target).strip()
            if target not in choices:
                failures.append(
                    f"{TOPIC_MATCH}: 对照表把「{row[0]}」推荐到「{target}」，写作端设定模板只认 {' / '.join(choices)}"
                )
            elif not accepted.match(target):
                failures.append(f"{TOPIC_MATCH}: 对照表目标平台「{target}」过不了 check-phase2-contract.js")

    described = re.search(r"分析(.+?)等平台", repo.text(SHORT_SCAN_SKILL))
    if not described:
        failures.append(f"{SHORT_SCAN_SKILL}: 没从 description 解析出扫榜平台，确认写法后更新本测试")
    else:
        for platform in split_terms(described.group(1), "、"):
            if not any(platform in name or name in platform for name in covered):
                failures.append(f"{TOPIC_MATCH}: 扫榜支持「{platform}」，对照表里没有这一行")
    return failures


# ---------- 短篇扫榜结论 → 写作端 Phase 1 ----------

SHORT_WRITE_SKILL = "skills/story-short-write/SKILL.md"


def short_write_emotions(repo: Repo) -> list[str]:
    """写作端 Phase 1 情绪表：六种情绪名称。"""
    for header, rows in tables(repo.text(SHORT_WRITE_SKILL)):
        if header and header[0] == "情绪类型" and "常见流派" in header:
            return [row[0] for row in rows if row]
    return []


def check_short_scan_handoff(repo: Repo) -> list[str]:
    failures: list[str] = []
    topic = repo.text(TOPIC_MATCH)
    template = fenced_block_after(topic, r"^## 短篇扫榜结论\.md 模板")
    if not template:
        return [f"{TOPIC_MATCH}: 没找到「短篇扫榜结论.md 模板」的代码块，确认写法后更新本测试"]

    # 写作端按文件名找结论，读点名的小节和「复扫日期」。
    write = repo.text(SHORT_WRITE_SKILL)
    read_line = re.search(r"^.*`短篇扫榜结论\.md`.*$", write, re.M)
    if not read_line:
        failures.append(f"{SHORT_WRITE_SKILL}: 没找到读取 `短篇扫榜结论.md` 的写法，确认读取写法后更新本测试")
    else:
        where = f"{SHORT_WRITE_SKILL}:{line_no(write, read_line.start())}"
        for name in QUOTED_RE.findall(read_line.group(0)):
            if not re.search(rf"^##\s+{re.escape(name)}\s*$", template, re.M):
                failures.append(f"{where}: 读结论文件的「{name}」，topic-match 模板里没有这一节")
        if "复扫日期" in read_line.group(0) and not re.search(r"^- 复扫日期：", template, re.M):
            failures.append(f"{where}: 读结论文件的「复扫日期」，topic-match 模板文件头里没有这个字段")
    if "`短篇扫榜结论.md`" not in repo.text(SHORT_SCAN_SKILL):
        failures.append(f"{SHORT_SCAN_SKILL}: 没写结论落到 `短篇扫榜结论.md`，写作端按这个文件名找")

    # 选题时读 `征稿要求.md`：存这份文件的写法要在 SKILL 里。平台参考只读所选的那份，
    # 写在某个平台参考里，选了别的平台的作者发来的征稿要求就不会落盘。
    skill = repo.text(SHORT_SCAN_SKILL)
    if "`征稿要求.md`" in skill and not re.search(r"^.*存进.*`征稿要求\.md`.*$", skill, re.M):
        failures.append(f"{SHORT_SCAN_SKILL}: 选题时读 `征稿要求.md`，SKILL 里没写把征稿要求存进这个文件")

    # 目标情绪以写作端 Phase 1 情绪表为准。
    emotions = short_write_emotions(repo)
    if not emotions:
        return failures + [f"{SHORT_WRITE_SKILL}: 没解析出 Phase 1 情绪表（表头「情绪类型 … 常见流派」），确认写法后更新本测试"]
    scan_table = None
    for header, rows in tables(repo.text(SHORT_SCAN_SKILL)):
        if header and header[0] == "情绪":
            scan_table = rows
            break
    if scan_table is None:
        failures.append(f"{SHORT_SCAN_SKILL}: 缺少情绪对照表（表头「情绪 …」）")
    else:
        seen = set()
        for row in scan_table:
            name = row[0]
            seen.add(name)
            if name not in emotions:
                failures.append(f"{SHORT_SCAN_SKILL}: 情绪对照表的「{name}」不在写作端情绪表里（{' / '.join(emotions)}）")
        for name in emotions:
            if name not in seen:
                failures.append(f"{SHORT_SCAN_SKILL}: 情绪对照表缺写作端的「{name}」")
    match = re.search(r"^- 目标情绪：\{([^}]+)\}", template, re.M)
    if not match:
        failures.append(f"{TOPIC_MATCH}: 模板缺「- 目标情绪：{{…}}」，写作端拿它当候选情绪")
    else:
        for choice in split_terms(re.sub(r"[，,].*$", "", match.group(1)), "/"):
            if choice not in emotions:
                failures.append(f"{TOPIC_MATCH}: 目标情绪可选「{choice}」，写作端情绪表里没有")
    return failures



# ---------- 长篇扫榜选题决策 → 拆文回填、写作开书 ----------

LONG_SCAN_SKILL = "skills/story-long-scan/SKILL.md"
TOPIC_DECISION = "skills/story-long-scan/references/topic-decision.md"
LONG_ANALYZE_SKILL = f"{LONG_ANALYZE}/SKILL.md"
LONG_WRITE_SETUP = "skills/story-long-write/references/flow-opening-plan.md"

# 读取方点名的选题决策小节或字段：(读取方, 原文里的写法, 模板里的名字)。
# 写法找不到说明读取方改了读法，提醒更新本表；名字找不到说明模板改名，下游会静默断开。
TOPIC_READS = (
    (LONG_WRITE_SETUP, "「推荐选题」", "推荐选题"),
    (LONG_WRITE_SETUP, "`扫榜日期`", "扫榜日期"),
    (LONG_WRITE_SETUP, "能爆的原因", "能爆的原因"),
    (LONG_WRITE_SETUP, "差异化", "差异化定位"),
    (STAGE5, "「推荐选题」", "推荐选题"),
    (STAGE5, "「能爆的原因」", "能爆的原因"),
    (STAGE5, "「题材组合」", "题材组合"),
    (LONG_ANALYZE_SKILL, "「推荐选题」", "推荐选题"),
)


def check_long_scan_handoff(repo: Repo) -> list[str]:
    failures: list[str] = []
    topic = repo.text(TOPIC_DECISION)
    template = fenced_block_after(topic, r"^## 选题决策\.md 模板")
    if not template:
        return [f"{TOPIC_DECISION}: 没找到「选题决策.md 模板」的代码块，确认写法后更新本测试"]
    names = {re.sub(r"[：:].*$", "", h).strip() for h in headings(template)}
    names |= set(re.findall(r"^- ([^：\n]+)：", template, re.M))

    for rel, said, name in TOPIC_READS:
        if said not in repo.text(rel):
            failures.append(f"{rel}: 没找到读选题决策「{name}」的写法 {said}，确认读取写法后更新本测试")
        if name not in names:
            failures.append(f"{TOPIC_DECISION}: {rel} 读选题决策的「{name}」，模板里没有这一节或这个字段")

    # 拆文端只改「能爆的原因」那一行回填，标记必须和它在同一行。
    line = re.search(r"^- 能爆的原因：.*$", template, re.M)
    if not line or "`待拆文验证`" not in line.group(0):
        failures.append(f"{TOPIC_DECISION}: 模板「能爆的原因」那一行要带 `待拆文验证`，拆文端按这一行回填")
    for rel in (STAGE5, LONG_ANALYZE_SKILL):
        if "待拆文验证" not in repo.text(rel):
            failures.append(f"{rel}: 没找到按「待拆文验证」回填的写法，确认读取写法后更新本测试")

    # 拆文端去 `扫榜/*/选题决策.md` 找，扫榜端要把文件落在 `扫榜/{YYYYMMDD}/`。
    if "扫榜/*/选题决策.md" not in repo.text(STAGE5):
        failures.append(f"{STAGE5}: 没找到去 `扫榜/*/选题决策.md` 找文件的写法，确认读取写法后更新本测试")
    elif "扫榜/{YYYYMMDD}/" not in section_body(topic, "交付"):
        failures.append(f"{TOPIC_DECISION}: 拆文端去 `扫榜/*/选题决策.md` 找文件，交付一节没写落在 `扫榜/{{YYYYMMDD}}/`")

    # 写作端取「排在最前（可行性最高）」的推荐选题，模板要写明按可行性排序。
    if "可行性最高" in repo.text(LONG_WRITE_SETUP) and "按可行性排序" not in topic:
        failures.append(f"{TOPIC_DECISION}: 写作端取排在最前的选题当可行性最高，模板没写按可行性排序")
    return failures


# ---------- 导入短篇 → 短篇写作构思检查 ----------

# 导入把题材包的选择留给续写构思：这两项必然没过，其余检查必须过。
IMPORT_SHORT_LEFT_FOR_DESIGN = {"phase2.genre-reference-declared", "phase2.genre-moves-declared"}
IMPORT_FIXTURE_VALUES = {
    "- 目标字数：": "- 目标字数：6000 字",
    "- 目标平台：": "- 目标平台：知乎盐言",
    "- 反转类型：": "- 反转类型：身份反转",
    "- 反转在：": "- 反转在：第 3 节（共 4 节）",
    "- 付费点：": "- 付费点：第 2 节末",
    "- 反派：": "- 反派：没有（家庭矛盾，没有单一反派）",
}


def tagged_block(text: str, tag: str) -> str:
    """参考文件里 ```markdown template={tag} 围栏的内容；找不到返回空串。"""
    match = re.search(rf"^```[^\n]*template={re.escape(tag)}[^\n]*\n(.*?)^```\s*$", text, re.M | re.S)
    return match.group(1) if match else ""


def import_short_fixture(template: str, outline_header: str) -> tuple[str, str]:
    """把导入的设定模板填成一份完本短篇（4 节、付费点在第 2 节末），再配一份小节大纲。"""
    lines = []
    for line in template.splitlines():
        prefix = next((key for key in IMPORT_FIXTURE_VALUES if line.startswith(key)), None)
        lines.append(IMPORT_FIXTURE_VALUES[prefix] if prefix else re.sub(r"\{[^}]*\}", "原文证据", line))
    cells = len(split_terms(outline_header, "|"))
    rows = []
    for section in range(1, 5):
        row = ["开头", "她发现账单{发现}", "平静→怀疑"] + ["原文证据"] * (cells - 4) + ["1500"]
        row[split_terms(outline_header, "|").index("节尾停在哪")] = "付费点" if section == 2 else "下一节接上"
        rows.append("| " + " | ".join(row) + " |")
    outline = "\n".join([outline_header, "|" + "---|" * cells, *rows]) + "\n"
    return "\n".join(lines) + "\n", outline


def check_import_short(repo: Repo) -> list[str]:
    failures: list[str] = []
    design = tagged_block(repo.text(SHORT_DESIGN), "短篇设定")
    ours = fenced_block_after(repo.text(IMPORT_SHORT), r"^## 设定\.md 模板")
    if not design or not ours:
        return [f"{IMPORT_SHORT}: 没找到导入或写作端的 设定.md 模板代码块，确认写法后更新本测试"]
    have = set(headings(ours))
    for title in headings(design):
        if "（" not in title and title not in have:  # 带括号的是选用小节（反复出现的物件、参考的书）
            failures.append(f"{IMPORT_SHORT}: 设定模板缺写作端的「{title}」小节，续写构思会当成没写")
    for title in ("基本信息", "构思要点"):
        for label in re.findall(r"^- ([^：{\n]+)：", section_body(design, title), re.M):
            if not re.search(rf"^- {re.escape(label)}：", ours, re.M):
                failures.append(f"{IMPORT_SHORT}: 设定模板缺写作端「{title}」的「{label}」字段")

    node = shutil.which("node")
    header = re.search(r"^\| 在全篇哪一段 .*\|$", repo.text(IMPORT_SHORT), re.M)
    if node is None:
        print("跳过导入短篇构思检查夹具：没有 node")
        return failures
    if not header:
        return failures + [f"{IMPORT_SHORT}: 没找到小节大纲表头（以「在全篇哪一段」开头），确认写法后更新本测试"]
    settings, outline = import_short_fixture(ours, header.group(0))
    with tempfile.TemporaryDirectory(prefix="import-short-") as tmp:
        (Path(tmp) / "设定.md").write_text(settings, encoding="utf-8")
        (Path(tmp) / "小节大纲.md").write_text(outline, encoding="utf-8")
        run = subprocess.run([node, str(ROOT / PHASE2_CHECK), "--json", "--strict", tmp],
                             capture_output=True, encoding="utf-8")
    try:
        failed = {item["id"] for item in json.loads(run.stdout)["failures"]}
    except (ValueError, KeyError):
        return failures + [f"{PHASE2_CHECK}: 输出读不出来：{run.stderr.strip()[:200]}"]
    for check_id in sorted(failed - IMPORT_SHORT_LEFT_FOR_DESIGN):
        failures.append(f"{IMPORT_SHORT}: 照导入模板填好的设定过不了构思检查 {check_id}")
    # 导入承诺续写构思只补缺项：写作端构思要认导入写的「已写部分的写法」（旧书叫「本书续写基线」）并只补 [待补充]，
    # 写正文从下一节接着写。
    design_text = repo.text(SHORT_DESIGN)
    baseline = re.search(r"^## (已写部分的写法)", repo.text(IMPORT_SHORT), re.M)
    if not baseline:
        failures.append(f"{IMPORT_SHORT}: 设定模板没有「## 已写部分的写法」，确认写法后更新本测试")
    elif "只补缺项" in repo.text(IMPORT_SHORT) and not (f"有「{baseline.group(1)}」" in design_text and "[待补充]" in design_text):
        failures.append(f"{SHORT_DESIGN}: 导入说续写构思只补缺项，构思步骤没写有「{baseline.group(1)}」时只补 [待补充]")
    draft_lines = [line for line in repo.text(SHORT_DRAFT).splitlines() if "**导入的书**" in line]
    if not any("第 N+1 节" in line for line in draft_lines):
        failures.append(f"{SHORT_DRAFT}: 导入的半成品要从下一节接着写，「导入的书」一段没写第 N+1 节")
    return failures


# ---------- 派助手：调用方 prompt → 助手模板 ----------

ROUTER = "skills/story/SKILL.md"
REVIEW_PROMPTS = "skills/story-review/references/agent-prompts.md"
AGENT_TEMPLATES = "skills/story-setup/references/templates/agents"
EXPLORER = f"{AGENT_TEMPLATES}/story-explorer.md"
RESEARCHER = f"{AGENT_TEMPLATES}/story-researcher.md"
CHECKER = f"{AGENT_TEMPLATES}/consistency-checker.md"


def prompt_keys(block: str) -> list[str]:
    """`键：{值}` 形式的 prompt 行里的键。"""
    return [m.group(1).strip() for m in re.finditer(r"^([^：:\n{]+)[：:]", block, re.M)]


def check_agent_dispatch(repo: Repo) -> list[str]:
    """路由派 explorer / researcher、审稿派 consistency-checker 时，prompt 字段要是模板认的字段。"""
    failures: list[str] = []
    router = repo.text(ROUTER)
    explorer = repo.text(EXPLORER)
    researcher = repo.text(RESEARCHER)
    for label, heading, template, rel in (
        ("story-explorer", r"「查故事资料」交 `story-explorer`", explorer, EXPLORER),
        ("story-researcher", r"「查资料」交 `story-researcher`", researcher, RESEARCHER),
    ):
        block = fenced_block_after(router, heading)
        keys = prompt_keys(block)
        if not keys:
            failures.append(f"{ROUTER}: 找不到派 {label} 的 prompt 模板")
            continue
        protocol = section_body(template, "被调用协议")
        for key in keys:
            if f"`{key}`" not in protocol:
                failures.append(f"{ROUTER}: 派 {label} 的 prompt 字段「{key}」不在 {rel} 的被调用协议里")
    explorer_types = {
        row[0].strip("`") for header, rows in tables(explorer) if header and header[0] == "query_type" for row in rows
    }
    for header, rows in tables(router):
        if len(header) >= 2 and header[1] == "查询类型":
            for row in rows:
                # 单元格第一个反引号值是查询类型，括号里的是参数取值。
                for query_type in re.findall(r"^`([a-z_]+)`", row[1]):
                    if query_type not in explorer_types:
                        failures.append(f"{ROUTER}: 查询类型 {query_type} 不在 {EXPLORER} 的 query_type 表里")
    # 审稿给短篇填「无追踪」，检查员要认得这个写法，否则会把缺追踪判成证据不足。
    if "「无追踪」" in repo.text(REVIEW_PROMPTS) and "「无追踪」" not in repo.text(CHECKER):
        failures.append(f"{CHECKER}: 审稿给短篇写「无追踪」，检查员模板没有对应的短篇分支")
    return failures


# ---------- 导入长篇 → 长篇写作 ----------

LONG_OUTLINE_VIEW = "skills/story-long-write/scripts/outline_view.js"
LONG_WRITER_PROMPT = "skills/story-long-write/scripts/build_writer_prompt.js"
OUTLINE_CONTRACT_COPIES = (
    "skills/story-long-write/scripts/check-outline-contract.js",
    "skills/story-import/scripts/check-outline-contract.js",
)


def check_import_long(repo: Repo) -> list[str]:
    """导入卷纲模板原样落盘，写作端取段器要能严格通过并按单元取到卡。"""
    failures: list[str] = []
    doc = repo.text(IMPORT_LONG)
    marker = "#### 目标格式模板（大纲/卷纲_第X卷.md）"
    if marker not in doc:
        return [f"{IMPORT_LONG}: 没找到卷纲目标格式模板，确认写法后更新本测试"]
    after = doc.split(marker, 1)[1]
    if "```markdown\n" not in after:
        return [f"{IMPORT_LONG}: 卷纲模板不在 markdown 代码块里，确认写法后更新本测试"]
    template = after.split("```markdown\n", 1)[1].split("\n```\n", 1)[0]
    node = shutil.which("node")
    if node is None:
        return [f"{LONG_OUTLINE_VIEW}: 需要 node 来运行 outline_view.js"]
    # 写正文组装脚本从剧情段卡读这两个字段（新旧叫法集中在取段器的 UNIT_FIELD_NAMES），缺了就只能全量召回。
    names_probe = subprocess.run(
        [node, "-e", "console.log(JSON.stringify(require(process.argv[1]).UNIT_FIELD_NAMES))", str(ROOT / LONG_OUTLINE_VIEW)],
        capture_output=True,
        encoding="utf-8",
    )
    if names_probe.returncode != 0:
        return [f"{LONG_OUTLINE_VIEW}: 读取 UNIT_FIELD_NAMES 失败：{(names_probe.stderr or names_probe.stdout).strip()[-200:]}"]
    names = json.loads(names_probe.stdout)
    for aliases in names.values():
        if not any(f"- {field}：" in template for field in aliases):
            failures.append(f"{IMPORT_LONG}: 卷纲剧情段卡缺写正文要读的「{aliases[0]}」")
    with tempfile.TemporaryDirectory(prefix="import-volume-") as tmp:
        volume = Path(tmp) / "卷纲_第1卷.md"
        volume.write_text(template + "\n", encoding="utf-8")
        run = lambda *args: subprocess.run(
            [node, str(ROOT / LONG_OUTLINE_VIEW), *args, str(volume)],
            capture_output=True, encoding="utf-8")
        check = run("--check", "--strict")
        if check.returncode != 0:
            failures.append(f"{IMPORT_LONG}: 导入卷纲模板过不了写作端 outline_view --check --strict："
                            f"{(check.stdout + check.stderr).strip()[-200:]}")
        unit = run("--unit", "L1-01")
        if unit.returncode != 0 or "这段让读者图什么" not in unit.stdout:
            failures.append(f"{IMPORT_LONG}: 写作端按单元取不到导入卷纲的单元卡 L1-01")
    with tempfile.TemporaryDirectory(prefix="outline-refs-") as tmp:
        stub = Path(tmp) / "细纲_第001章.md"
        stub.write_text("### 第 1 章：空\n", encoding="utf-8")
        for rel in OUTLINE_CONTRACT_COPIES:
            run = subprocess.run([node, str(ROOT / rel), "--json", str(stub)], capture_output=True, encoding="utf-8")
            try:
                refs = {ref for item in json.loads(run.stdout)["repair_scope"] for ref in item["references"]}
            except (ValueError, KeyError):
                failures.append(f"{rel}: 输出读不出来：{run.stderr.strip()[:200]}")
                continue
            skill = Path(rel).parent.parent
            if not refs:
                failures.append(f"{rel}: 回报里没有可读的模板出处")
            for ref in sorted(refs):
                if not (ROOT / skill / ref).is_file():
                    failures.append(f"{rel}: 回报让读 {ref}，{skill.as_posix()} 里没有这个文件")
    return failures


# ---------- 写作端目标平台 → 审稿平台表；审稿 → consistency-checker ----------

REVIEW_SKILL = "skills/story-review/SKILL.md"
LONG_SETUP = "skills/story-long-write/references/flow-opening-plan.md"
IMPORT_SKILL = "skills/story-import/SKILL.md"


def review_platform_rows(repo: Repo) -> list[tuple[str, set[str], str]]:
    """审稿端「篇幅 | 目标平台 | 叠加的平台表」映射表：[(篇幅, 平台取值, 平台表单元格)]。"""
    for header, rows in tables(repo.text(REVIEW_SKILL)):
        if header[:2] == ["篇幅", "目标平台"]:
            parsed = []
            for row in rows:
                if len(row) < 3:
                    continue
                values = {re.sub(r"[（(].*?[）)]", "", v).strip() for v in split_terms(row[1], "、")}
                parsed.append((row[0], values, row[2]))
            return parsed
    return []


def check_review_platforms(repo: Repo) -> list[str]:
    """写作端、导入端能写进「目标平台」的每个取值，审稿端都要按篇幅映射到一张平台表或明确不叠加。"""
    failures: list[str] = []
    rows = review_platform_rows(repo)
    if not rows:
        return [f"{REVIEW_SKILL}: 找不到「篇幅 | 目标平台 | 叠加的平台表」映射表"]
    covered: dict[str, set[str]] = {"长篇": set(), "短篇": set()}
    for length, values, target in rows:
        if length not in covered:
            failures.append(f"{REVIEW_SKILL}: 平台映射表的篇幅「{length}」不是长篇/短篇")
            continue
        covered[length] |= values
        for path in re.findall(r"`(story-review/references/rubrics/[^`]+\.md)`", target):
            if not repo.text(f"skills/{path}"):
                failures.append(f"{REVIEW_SKILL}: 平台映射表指向 {path}，文件不存在")

    producers: list[tuple[str, str, list[str]]] = []
    setup = re.search(r"- 目标平台：\{([^}；]+)", repo.text(LONG_SETUP))
    if setup:
        producers.append((LONG_SETUP, "长篇", split_terms(setup.group(1), "/")))
    else:
        failures.append(f"{LONG_SETUP}: 没找到题材定位模板的「目标平台」取值，确认写法后更新本测试")
    design = re.search(r"- 目标平台：\{([^}]+)\}", repo.text(SHORT_DESIGN))
    if design:
        producers.append((SHORT_DESIGN, "短篇", split_terms(design.group(1), "/")))
    else:
        failures.append(f"{SHORT_DESIGN}: 没找到设定模板的「目标平台」取值，确认写法后更新本测试")
    imported = re.search(r"目标平台（长篇：([^；]+)；短篇：([^）]+)）", repo.text(IMPORT_SKILL))
    if imported:
        producers.append((IMPORT_SKILL, "长篇", split_terms(imported.group(1), "/")))
        producers.append((IMPORT_SKILL, "短篇", split_terms(imported.group(2), "/")))
    else:
        failures.append(f"{IMPORT_SKILL}: 没找到 Phase 1 的目标平台选项，确认写法后更新本测试")

    for where, length, values in producers:
        for value in values:
            if value not in covered[length]:
                failures.append(f"{where}: {length}目标平台可写「{value}」，{REVIEW_SKILL} 的平台映射表没有这一项")
    return failures


def check_review_checker_fields(repo: Repo) -> list[str]:
    """consistency-checker 模板要调用方随 prompt 传的字段，审稿端的 prompt 要逐个给出。"""
    template = repo.text(CHECKER)
    match = re.search(r"用调用方随 prompt 传入的((?:\s*/?\s*`[a-z_]+`)+)", template)
    if not match:
        return [f"{CHECKER}: 没找到「调用方随 prompt 传入的」字段，确认写法后更新本测试"]
    fields = re.findall(r"`([a-z_]+)`", match.group(1))
    prompts = repo.text(REVIEW_PROMPTS)
    start = re.search(r"^\*\*Agent 4: consistency-checker\*\*", prompts, re.M)
    end = re.search(r"^## ", prompts[start.end():], re.M) if start else None
    block = prompts[start.end(): start.end() + end.start()] if start and end else ""
    if not block:
        return [f"{REVIEW_PROMPTS}: 找不到 consistency-checker 的 prompt 代码块"]
    return [
        f"{REVIEW_PROMPTS}: consistency-checker 模板要求 prompt 带「{field}」，审稿端的 prompt 没写"
        for field in fields
        if not re.search(rf"^\s*{field}：", block, re.M)
    ]


# ---------- 去味 → 写手 ----------

DESLOP_DETECTOR = "skills/story-deslop/scripts/check-ai-patterns.js"
DESLOP_EXPRESSION = "skills/story-deslop/references/deslop-guide.md"
DESLOP_GATES = "skills/story-deslop/references/deslop-guide.md"
WRITER_TEMPLATE = f"{AGENT_TEMPLATES}/narrative-writer.md"
# 派 narrative-writer 去味的调用方；任务标签必须是写手「被调用协议」认得的那个。
DESLOP_WRITER_CALLERS = (
    "skills/story-deslop/SKILL.md",
    "skills/story-long-write/references/agent-calls.md",
    "skills/story-short-write/references/agent-calls.md",
)


def check_deslop_handoff(repo: Repo) -> list[str]:
    failures: list[str] = []
    detector = repo.text(DESLOP_DETECTOR)
    m = re.search(r"severity:\s*(?:review_required|blocking by default)[^(]*\(([^)]*)\)", detector)
    blocking = {c.strip() for c in m.group(1).split("/")} if m else set()
    if not blocking:
        failures.append(f"{DESLOP_DETECTOR}：读不出 review_required/blocking 类别清单")
    node = shutil.which("node")
    if node is None:
        print("跳过检测类别索引核对：没有 node")
    else:
        listed = subprocess.run([node, str(ROOT / DESLOP_DETECTOR), "--list-review-classes"],
                                capture_output=True, encoding="utf-8")
        try:
            classes = json.loads(listed.stdout)
        except ValueError:
            classes = {}
            failures.append(f"{DESLOP_DETECTOR}：--list-review-classes 输出读不出来")
        expression = repo.text(DESLOP_EXPRESSION)
        index = expression[expression.find("## 脚本提示怎样进入语义判断"):]
        for cls in classes:
            bold = f"**`{cls}`**" in index
            if f"`{cls}`" not in index:
                failures.append(f"{DESLOP_EXPRESSION}：检测类别 {cls} 不在提示索引里")
            elif bold != (cls in blocking):
                failures.append(f"{DESLOP_EXPRESSION}：{cls} 的 blocking 加粗与检测器不一致")
    template = repo.text(WRITER_TEMPLATE)
    protocol = template[template.find("## 被调用协议"):]
    known_labels = set(re.findall(r"prompt 标「([^」]+)」", protocol))
    gate_headings = set(re.findall(r"^## (.+)$", repo.text(DESLOP_GATES), re.M))
    for rel in DESLOP_WRITER_CALLERS:
        text = repo.text(rel).replace("\\n", "\n")
        for label in re.findall(r"任务描述：([^\n`{]*去AI味[^\n`{]*)", text):
            if label.strip() not in known_labels:
                failures.append(f"{rel}：任务标签「{label.strip()}」写手不认得（认得：{sorted(known_labels)}）")
        for cited in re.findall(r"deslop-(?:gates|guide)(?:\.md)?「([^」]+)」", text):
            if cited not in gate_headings:
                failures.append(f"{rel}：点名的 deslop-guide.md「{cited}」不存在")
    return failures


# ---------- 长篇/短篇 L1–L6 拆文校验 → 写作消费跨 Skill 契约 ----------

LONG_VALIDATOR = "skills/story-long-analyze/scripts/validate_long_output.js"
LONG_ARCHITECT = "skills/story-long-write/scripts/build_architect_brief.js"
LONG_OUTLINE_FLOW = "skills/story-long-write/references/flow-outline.md"
LONG_STAGE4 = "skills/story-long-analyze/references/stage4-characters-settings.md"
SHORT_VALIDATOR = "skills/story-short-analyze/scripts/validate-short-output.js"
SHORT_BENCH_RECALL = "skills/story-short-write/scripts/recall_short_benchmark.js"
SHORT_GENRE_STYLE_DIR = "skills/story-short-write/references/genre-styles"
SCENE_PROGRESSION_COLS = ("场面（章位/节位）", "苗头/异常", "误判或初步反应", "加压/阻滞", "掀牌与二次反应")
UNIT_HANDOFF_TYPES = ("带旧钩进新线", "爽点余波引新麻烦")


def _extract_js_string_array(source: str, const_name: str) -> list[str]:
    match = re.search(rf"const\s+{re.escape(const_name)}\s*=\s*(?:new\s+Set\()?\s*\[([\s\S]*?)\]", source)
    if not match:
        return []
    return re.findall(r"""['"]([^'"]+)['"]""", match.group(1))


def check_long_l1_l6_pipeline_contracts(repo: Repo) -> list[str]:
    """长篇 L1–L6 拆文模板、校验脚本（validate_long_output.js）与写作消费脚本对齐。"""
    failures: list[str] = []
    validator = repo.text(LONG_VALIDATOR)
    architect = repo.text(LONG_ARCHITECT)
    writer = repo.text(LONG_WRITER_PROMPT)
    stage3 = repo.text(STAGE3)
    stage4 = repo.text(LONG_STAGE4)
    style_doc = repo.text(STYLE_GENERATOR)

    if not validator:
        return [f"{LONG_VALIDATOR}: 找不到长篇拆文校验脚本"]

    # 1) validate_long_output.js 强制的拆文报告小节必须都在 author-facing.md 模板里
    report, _ = long_report_template(repo)
    report_headings = set(headings(report))
    req_sections = _extract_js_string_array(validator, "REPORT_REQUIRED_SECTIONS")
    if not req_sections:
        failures.append(f"{LONG_VALIDATOR}: 读不出 REPORT_REQUIRED_SECTIONS")
    for sec in req_sections:
        if sec not in report_headings:
            failures.append(f"{LONG_VALIDATOR}: REPORT_REQUIRED_SECTIONS 要求「{sec}」，但 {AUTHOR_FACING} 拆文报告模板没有这一节")

    # 2) L1/L2：Stage 3 故事框架、剧情链清单、剧情单元清单、单元键值表与校验/召回脚本对齐
    for token, where_desc in (
        ("## 故事框架", "故事框架"),
        ("核心卖点与换新点", "核心卖点与换新点"),
        ("## 剧情链清单", "剧情链清单"),
        ("不可拆散", "不可拆散"),
        ("## 剧情单元清单", "剧情单元清单"),
        ("| 项目 | 内容 |", "单元键值表"),
    ):
        if token not in stage3:
            failures.append(f"{STAGE3}: 缺少 L1/L2 关键契约项「{where_desc}」（{token}）")
    for token in ("剧情链清单", "剧情单元清单", "故事框架"):
        if token not in validator:
            failures.append(f"{LONG_VALIDATOR}: 未校验 L1/L2 契约项「{token}」")
        if token not in architect:
            failures.append(f"{LONG_ARCHITECT}: 未消费 L1/L2 契约项「{token}」")

    # 3) L4：Stage 4 角色关系表表里反差/阵营/知情列与校验/召回脚本对齐
    for col in ("主体 → 客体", "表面关系", "真实关系", "关系阵营", "知情状态"):
        if col not in stage4:
            failures.append(f"{LONG_STAGE4}: 角色关系表模板缺少 L4 列「{col}」")
    for key in ("阵营", "知情"):
        if key not in validator:
            failures.append(f"{LONG_VALIDATOR}: 未校验 L4 角色关系列「{key}」")
        if key not in architect:
            failures.append(f"{LONG_ARCHITECT}: 未消费 L4 角色关系列「{key}」")

    # 4) L6：Stage 6 文风模板、validate_long_output.js 与 build_writer_prompt.js 对齐
    for token in ("文风可用：是", "## 竖屏网感量化指标", "## 常用场景写法", "## 分层模仿建议", "## 不建议模仿"):
        if token not in style_doc:
            failures.append(f"{STYLE_GENERATOR}: 文风模板缺少 L6 契约项「{token}」")
    for token in ("文风可用", "竖屏网感量化指标", "常用场景写法", "高网感技法公式卡"):
        if token not in validator:
            failures.append(f"{LONG_VALIDATOR}: 未校验 L6 文风契约项「{token}」")
    for token in ("常用场景写法", "高网感技法公式卡", "分层模仿建议", "不建议模仿"):
        if token not in writer:
            failures.append(f"{LONG_WRITER_PROMPT}: 未消费 L6 文风契约项「{token}」")

    # 4b) #227 核心场面信息展开（5 列白话表）与长篇校验/召回脚本对齐
    rhythm_tpl = fenced_block_after(stage3, RHYTHM_TEMPLATE_HEADING)
    sp_sec = section_body(rhythm_tpl, "核心场面信息展开")
    if not sp_sec:
        failures.append(f"{STAGE3}: 节奏.md 模板缺少「## 核心场面信息展开」小节")
    else:
        sp_headers = table_header_cells(sp_sec)
        for col in SCENE_PROGRESSION_COLS:
            if col not in sp_headers:
                failures.append(f"{STAGE3}: 「核心场面信息展开」5 列表缺少列「{col}」")
    for rel, src in (
        (LONG_VALIDATOR, validator),
        (LONG_WRITER_PROMPT, writer),
        (LONG_ARCHITECT, architect),
    ):
        if "核心场面信息展开" not in src:
            failures.append(f"{rel}: 未对齐「核心场面信息展开」关键字")

    # 4c) #228 剧情链清单两种跨单元期待交接标准在拆文与排纲文档对齐
    opening_plan = repo.text(LONG_SETUP)
    volume_tpl = tagged_block(opening_plan, "卷纲")
    outline_flow = repo.text(LONG_OUTLINE_FLOW)
    if "期待交接方式" not in stage3:
        failures.append(f"{STAGE3}: 剧情链清单缺少「期待交接方式」列")
    if "期待交接" not in architect:
        failures.append(f"{LONG_ARCHITECT}: 未透传剧情链清单的「期待交接」信息")
    for handoff in UNIT_HANDOFF_TYPES:
        if handoff not in stage3:
            failures.append(f"{STAGE3}: 剧情链清单缺少跨单元期待交接口径「{handoff}」")
        if handoff not in volume_tpl:
            failures.append(f"{LONG_SETUP}: 卷纲模板单元卡缺少跨单元期待交接口径「{handoff}」")
    for cue in ("未落地旧钩", "爽点余波"):
        if cue not in outline_flow:
            failures.append(f"{LONG_OUTLINE_FLOW}: 跨单元/换卷自检缺少「{cue}」")

    # 5) 端到端冒烟：一份通过 validate_long_output.js 的合成 L1–L6 拆文样本，写作侧必须能完整召回
    if not repo.overrides:
        node = shutil.which("node")
        if node is None:
            failures.append(f"{LONG_VALIDATOR}: 需要 node 运行 L1–L6 端到端契约冒烟")
        else:
            with tempfile.TemporaryDirectory(prefix="handoff-long-l1l6-") as tmp:
                book = Path(tmp) / "契约书"
                bench = book / "对标" / "契约标杆"
                (bench / "剧情").mkdir(parents=True)
                (bench / "角色").mkdir(parents=True)
                (bench / "章节").mkdir(parents=True)
                (bench / "拆文报告.md").write_text(
                    "# 拆文报告：契约标杆\n\n"
                    "## 基本信息\n书名：契约标杆\n题材：都市高武异能\n总章数：10\n总字数：3 万\n目标平台：番茄\n\n"
                    "## 核心发现\n- 公开数值测试连环压迫后亮底牌。\n\n"
                    "## 读者在追什么\n- 看主角每次绝境反咬翻盘。\n\n"
                    "## 伏笔与冲突\n- 主线暗账未清。\n\n"
                    "## 可借鉴套路\n- 公开验资反杀。\n\n"
                    "## 写法技巧\n- 短对白封死退路。\n\n"
                    "## 不建议模仿\n- 勿在中段塞入冗长设定说明书。\n\n"
                    "## 文风一句话\n冷脆短句、对白直推。\n",
                    encoding="utf-8",
                )
                (bench / "剧情" / "故事线.md").write_text(
                    "# 故事线\n\n## 故事框架\n| 项目 | 内容 |\n|---|---|\n"
                    "| 框架类型 | 升级流 |\n"
                    "| 核心卖点与换新点 | 废柴觉星翻盘｜沿用经典（八成）：测验打脸｜换新点（两成）：负分债务换战力 |\n",
                    encoding="utf-8",
                )
                (bench / "剧情" / "README.md").write_text(
                    "# 剧情目录索引\n\n## 剧情链清单\n"
                    "| 链ID | 链名 | 包含单元（按序） | 是否可拆 | 跨单元怎么升级 |\n|---|---|---|---|---|\n"
                    "| CH-01 | 觉醒试炼链 | 觉醒反杀 → 复赛清算 | 不可拆散 | 从班内羞辱升级到全院赌约 |\n\n"
                    "## 剧情单元清单\n"
                    "| 剧情单元 | 类型 | 桥段标签 | 章节范围与体量 | 所属剧情链 | 情绪起伏 | 结局变化 | 使用前提 |\n|---|---|---|---|---|---|---|---|\n"
                    "| `觉醒反杀.md` | 主线 | 测验打脸 | 第1-3章（约1万字） | CH-01 | 憋屈→反杀 | 夺回特训名额 | 公开测验场 |\n",
                    encoding="utf-8",
                )
                (bench / "剧情" / "觉醒反杀.md").write_text(
                    "# 觉醒反杀\n\n| 项目 | 内容 |\n|---|---|\n"
                    "| 标题 / 类型 | 觉醒反杀｜主线 |\n"
                    "| 概要 | 公开测验遭篡改数据后当场亮出原档反杀夺回名额。 |\n"
                    "| 因果链 | 遭压分 → 调原档 → 当众验明 → 夺回名额 |\n"
                    "| 所属剧情链 | CH-01，不可拆散 |\n"
                    "| 情绪起伏 | 憋屈→压迫→爆爽（第1-3章） |\n"
                    "| 结局变化 | 主角进入特训营，反派记大过 |\n"
                    "| 使用前提 | 需公开场域与可核验凭证 |\n",
                    encoding="utf-8",
                )
                (bench / "剧情" / "情绪模块.md").write_text(
                    "# 情绪模块\n\n### EM-001 测验反杀\n| 字段 | 内容 |\n|---|---|\n"
                    "| 读者想看什么 | 遭诬陷压分后凭铁证当场翻盘 |\n"
                    "| 情绪链 | 紧绷→压迫→反杀 |\n"
                    "| 戏剧单元 | 质疑→亮证→全场失声 |\n"
                    "| 可替换项 | 测验仪器与考核规则 |\n"
                    "| 不可照搬 | 原书人名与学院名称 |\n",
                    encoding="utf-8",
                )
                (bench / "剧情" / "节奏.md").write_text(
                    "# 节奏索引\n\n## 全书情绪节奏总览\n- 情绪起伏：第1-3章憋屈转反杀。\n\n"
                    "## 爽点循环索引\n"
                    "| 循环ID | 章节范围 | 铺垫层 | 释放层 | 反应层 | 衔接层/新钩子 | 强度递进 |\n|---|---|---|---|---|---|---|\n"
                    "| RH-001 | 第1-3章 | 遭压分嘲讽 | 亮原档反杀 | 全场惊呆重评 | 新敌手约战 | 首次公开翻盘 |\n\n"
                    "## 情绪触动点索引\n"
                    "| 触动点ID | 章节 | 触发事件 | 目标读者情绪 | 爆发点 | 余波/冷却 | 复现提示 |\n|---|---|---|---|---|---|---|\n"
                    "| TR-001 | 第1章 | 篡改测试结果 | 紧绷反杀 | 亮出红章原档 | 教官变色 | 铁证直给不解释 |\n",
                    encoding="utf-8",
                )
                (bench / "角色" / "角色关系.md").write_text(
                    "# 角色关系\n\n"
                    "| 关系ID | 主体 → 客体 | 关系动作/类型 | 表面关系 | 真实关系 | 触发事件 | 双方得失 | 变化后状态 | 证据等级 | 证据 | 关系阵营 | 知情状态 |\n"
                    "|---|---|---|---|---|---|---|---|---|---|---|---|\n"
                    "| R-01 | 周巡 → 赵衡 | 压制/师生 | 严厉督导 | 暗中抢名额的死敌 | 第1章压分 | 周巡失名额 | 公开决裂 | A | 第1章 | 死敌 | 单方知情信息差 |\n",
                    encoding="utf-8",
                )
                slice_body = "测试仪红灯连闪三下，台下哄笑还没落地，周巡已经把盖着红章的原始核验单拍上了讲台，全场瞬间安静下来，连前排的教官都停住了手里的笔。" * 2
                (bench / "文风.md").write_text(
                    "# 契约标杆 文风\n\n## 生成记录\n- 文风可用：是\n\n"
                    "## 竖屏网感量化指标\n- 段长中位数 24 字。\n\n"
                    "## 常用场景写法\n| 场景 | 怎么写 | 原文短例/出处 | 适用题材与注意 |\n|---|---|---|---|\n"
                    "| 亮牌反杀 | 质疑逼近→静默落证→旁人失声 | 第1章拍红章原档 | 公开对质场景 |\n\n"
                    "## 分层模仿建议\n- 基础层（必学）：短段直切冲突。\n\n"
                    "## 原文锚点片段\n\n"
                    f"### 片段 A — 基调：紧绷｜场景：公开测验\n```text\n{slice_body}\n```\n\n"
                    f"### 片段 B — 基调：反杀｜场景：亮牌对质\n```text\n{slice_body}\n```\n\n"
                    f"### 片段 C — 基调：悬念｜场景：章末卡点\n```text\n{slice_body}\n```\n\n"
                    "## 不建议模仿\n- 勿在中段塞入冗长设定说明书。\n",
                    encoding="utf-8",
                )
                val = subprocess.run(
                    [node, str(ROOT / LONG_VALIDATOR), "--json", str(bench)],
                    capture_output=True, encoding="utf-8",
                )
                if val.returncode != 0:
                    failures.append(f"{LONG_VALIDATOR}: 合成 L1–L6 契约样本校验未通过：{(val.stdout + val.stderr).strip()[:240]}")
                else:
                    (book / "设定").mkdir(parents=True)
                    (book / "大纲").mkdir()
                    (book / "追踪").mkdir()
                    (book / "设定" / "题材定位.md").write_text(
                        "# 题材定位\n- 题材类型：都市高武异能\n- 目标读者：男频\n- 主对标书：契约标杆\n",
                        encoding="utf-8",
                    )
                    (book / "大纲" / "卷纲_第1卷.md").write_text(
                        "# 第一卷 卷纲\n\n### 第一段剧情：觉醒反杀 <!-- L1-01 -->\n"
                        "- 章节范围：第1-3章\n- 这段让读者图什么：紧绷→反杀\n- 这段怎么排：第1章压分亮证\n",
                        encoding="utf-8",
                    )
                    (book / "大纲" / "细纲_第001章.md").write_text(
                        "### 第 1 章：亮出原档\n- 属于哪段剧情：L1-01\n- 字数目标：2200 字\n"
                        "- 目标情绪：紧绷→反杀\n- 主角目标/关键选择：当场亮出原档反杀\n",
                        encoding="utf-8",
                    )
                    (book / "追踪" / "上下文.md").write_text(
                        "\n".join(f"## {h}\n无" for h in (
                            "当前位置", "长期约束", "核心角色状态", "活跃伏笔", "近三章速记", "下一章承诺", "连贯性风险",
                        )),
                        encoding="utf-8",
                    )
                    for task, extra, expects in (
                        ("world", [], ("负分债务换战力", "严厉督导", "勿在中段塞入冗长设定说明书")),
                        ("volume", ["--volume", "1"], ("CH-01", "不可拆散", "EM-001")),
                        ("outline", ["--chapters", "1-1"], ("觉醒反杀", "EM-001", "RH-001")),
                    ):
                        arch = subprocess.run(
                            [node, str(ROOT / LONG_ARCHITECT), "--project", str(book), "--task", task, *extra],
                            capture_output=True, encoding="utf-8",
                        )
                        if arch.returncode != 0:
                            failures.append(f"{LONG_ARCHITECT}: --task {task} 消费契约样本失败：{arch.stderr.strip()[:200]}")
                        else:
                            btxt = Path(json.loads(arch.stdout)["brief"]).read_text(encoding="utf-8")
                            for exp in expects:
                                if exp not in btxt:
                                    failures.append(f"{LONG_ARCHITECT}: --task {task} 未能从合法 L1–L6 样本召回「{exp}」")
                    wp = subprocess.run(
                        [node, str(ROOT / LONG_WRITER_PROMPT), "--project", str(book), "--chapter", "1"],
                        capture_output=True, encoding="utf-8",
                    )
                    if wp.returncode != 0:
                        failures.append(f"{LONG_WRITER_PROMPT}: 消费契约样本失败：{wp.stderr.strip()[:200]}")
                    else:
                        for exp in ("EM-001", "RH-001", "TR-001", "亮牌反杀", "测试仪红灯连闪三下", "勿在中段塞入冗长设定说明书"):
                            if exp not in wp.stdout:
                                failures.append(f"{LONG_WRITER_PROMPT}: 未能从合法 L1–L6 样本召回「{exp}」")
    return failures


def check_short_l1_l6_pipeline_contracts(repo: Repo) -> list[str]:
    """短篇拆文校验脚本（validate-short-output.js）与短篇召回脚本（recall_short_benchmark.js）跨 Skill 对齐。"""
    failures: list[str] = []
    validator = repo.text(SHORT_VALIDATOR)
    recall_js = repo.text(SHORT_BENCH_RECALL)
    contract = repo.text(SHORT_CONTRACT)
    stage46 = repo.text(SHORT_STAGE46)
    stage23 = repo.text(SHORT_STAGE23)

    if not validator or not recall_js:
        return [f"{SHORT_VALIDATOR} / {SHORT_BENCH_RECALL}: 找不到短篇校验或召回脚本"]

    # 1) VALID_GENRES 与 GENRE_DETECTED_MAP、题材路由表、genre-styles/*.md 四方对齐
    valid_genres = _extract_js_string_array(validator, "VALID_GENRES")
    if not valid_genres:
        failures.append(f"{SHORT_VALIDATOR}: 读不出 VALID_GENRES")
    map_match = re.search(r"const\s+GENRE_DETECTED_MAP\s*=\s*\[([\s\S]*?)\];", recall_js)
    mapped_keys: dict[str, str] = {}
    if not map_match:
        failures.append(f"{SHORT_BENCH_RECALL}: 读不出 GENRE_DETECTED_MAP")
    else:
        for row_m in re.finditer(r"\[\s*\[([^\]]+)\]\s*,\s*'([^']+)'\s*\]", map_match.group(1)):
            target_pack = row_m.group(2)
            for key in re.findall(r"'([^']+)'", row_m.group(1)):
                mapped_keys[key] = target_pack

    for genre in valid_genres:
        if genre not in mapped_keys:
            failures.append(f"{SHORT_BENCH_RECALL}: GENRE_DETECTED_MAP 未显式映射 {SHORT_VALIDATOR} 合法题材「{genre}」")
        else:
            pack_name = mapped_keys[genre]
            if not repo.text(f"{SHORT_GENRE_STYLE_DIR}/{pack_name}.md"):
                failures.append(f"{SHORT_BENCH_RECALL}: 题材「{genre}」映射到 {SHORT_GENRE_STYLE_DIR}/{pack_name}.md，文件不存在")

    # analysis-short-genres.md 题材路由产出题材必须在 VALID_GENRES 内
    routing = section_body(repo.text(SHORT_GENRES), "题材路由")
    routed_genres: list[str] = []
    for header, rows in tables(routing):
        if header and header[0] == "类型":
            routed_genres += [row[0] for row in rows if row and row[0]]
    valid_genre_set = set(valid_genres)
    for g in routed_genres:
        if g not in valid_genre_set:
            failures.append(f"{SHORT_VALIDATOR}: VALID_GENRES 漏掉了 {SHORT_GENRES} 题材路由里的「{g}」")

    # 2) VALID_REVERSAL_TYPES & VALID_ENDING_TYPES 均须在 output-contract.md 存在
    for const_name in ("VALID_REVERSAL_TYPES", "VALID_ENDING_TYPES"):
        vals = _extract_js_string_array(validator, const_name)
        if not vals:
            failures.append(f"{SHORT_VALIDATOR}: 读不出 {const_name}")
        for val in vals:
            if val not in contract:
                failures.append(f"{SHORT_VALIDATOR}: {const_name} 含「{val}」，但 {SHORT_CONTRACT} 未定义该取值")

    # 3) 写作手法.md 与 拆文报告.md 强制小节对齐模板与召回脚本
    for heading in ("量化网感体检表", "原文语感切片", "核心手法拆解"):
        if heading not in validator:
            failures.append(f"{SHORT_VALIDATOR}: 未校验写作手法必有小节「{heading}」")
        if heading not in stage46:
            failures.append(f"{SHORT_STAGE46}: 模板缺少写作手法必有小节「{heading}」")
    for token in ("核心手法拆解", "切片"):
        if token not in recall_js:
            failures.append(f"{SHORT_BENCH_RECALL}: 未消费写作手法关键项「{token}」")
    for heading in ("故事核", "结构划分", "可复用结构"):
        if heading not in validator:
            failures.append(f"{SHORT_VALIDATOR}: 未校验拆文报告必有小节「{heading}」")
        if heading not in (stage23 + "\n" + stage46):
            failures.append(f"短篇拆文模板缺少拆文报告必有小节「{heading}」")
        if heading not in recall_js:
            failures.append(f"{SHORT_BENCH_RECALL}: 未消费拆文报告必有小节「{heading}」")

    # 3b) #227 短篇核心场面信息展开（5 列白话表）与校验/召回/输出口径对齐
    short_sp_sec = section_body(stage46, "核心场面信息展开")
    if not short_sp_sec:
        failures.append(f"{SHORT_STAGE46}: 写作手法.md 模板缺少「#### 核心场面信息展开」小节")
    else:
        short_sp_headers = table_header_cells(short_sp_sec)
        for col in SCENE_PROGRESSION_COLS:
            if col not in short_sp_headers:
                failures.append(f"{SHORT_STAGE46}: 「核心场面信息展开」5 列表缺少列「{col}」")
    for rel, src in ((SHORT_VALIDATOR, validator), (SHORT_BENCH_RECALL, recall_js)):
        if "核心场面信息展开" not in src:
            failures.append(f"{rel}: 未对齐「核心场面信息展开」关键字")
    stage4_line = re.search(r"^- \*\*Stage 4\*\*：.*$", contract, re.M)
    if not stage4_line or "[WARN]" not in stage4_line.group(0) or "核心场面信息展开" not in stage4_line.group(0).split("[WARN]", 1)[1]:
        failures.append(f"{SHORT_CONTRACT}: Stage 4 应在 `[WARN]`（而非 `[BLOCK]`）中声明「核心场面信息展开」")

    # 4) 端到端冒烟：一份通过 validate-short-output.js 的合成 v2.1 短篇样本，recall_short_benchmark.js 必须精准召回
    if not repo.overrides:
        node = shutil.which("node")
        if node is None:
            failures.append(f"{SHORT_VALIDATOR}: 需要 node 运行短篇契约冒烟")
        else:
            with tempfile.TemporaryDirectory(prefix="handoff-short-l1l6-") as tmp:
                proj = Path(tmp) / "短篇契约项目"
                bench = proj / "对标" / "短篇契约标杆"
                (bench / "原文").mkdir(parents=True)
                (bench / "原文" / "原文.txt").write_text("测试原文备份。", encoding="utf-8")
                (bench / "_meta.json").write_text(json.dumps({
                    "version": "2.1",
                    "word_count": 9800,
                    "genre_detected": "世情打脸",
                    "created_at": "2026-01-01T00:00:00Z",
                    "stages_completed": [2, 3, 4, 5, 6],
                    "last_stage_in_progress": None,
                    "structure_counts": {
                        "beats": 5, "hooks": 6, "setup_clues": 2,
                        "character_archetypes": 2, "reusable_structures": 2, "reversal_type": "信息反转",
                    },
                    "voice_metrics": {
                        "median_para_chars": 22, "single_sentence_para_rate": 0.84,
                        "dialogue_ratio": 0.36, "first_dialogue_char": 85,
                        "hook_rate": 0.85, "ending_type": "明账清算",
                    },
                }, ensure_ascii=False), encoding="utf-8")
                (bench / "拆文报告.md").write_text(
                    "# 拆文报告\n\n### 故事核\n**一句话**：婆婆吞掉拆迁款却逼儿媳签放弃书，儿媳亮出购房流水当众清账。\n\n"
                    "### 结构划分\n| 段落 | 字数 | 占比 | 功能 |\n|---|---|---|---|\n| 付费卡点 | 3800 | 39% | 亮银行流水 |\n\n"
                    "### 五维评估\n- 冲突扎实。\n\n"
                    "### 可复用结构\n1. **明账清盘**：公开对账拆穿偏心谎言。\n",
                    encoding="utf-8",
                )
                (bench / "情节节点.md").write_text(
                    "### 开篇\n"
                    "N1 **婆婆当众宣布拆迁款全归小叔子**：位置导语，约150字 | 功能冲突 | 情绪憋屈\n"
                    "N2 **儿媳掏出房产证原件**：位置第3节，约3800字 | 功能反转 | 情绪蓄势\n"
                    "N3 **当庭亮出十二年转账总账**：位置第7节，约8200字 | 功能清算 | 情绪爆爽\n",
                    encoding="utf-8",
                )
                s_quote = "客厅里亲戚全举着杯子夸婆婆公道，我没急着掀桌，只把文件夹里的银行流水翻到最后一页，顺手推到小叔子手边让他自己念总账，满屋子原本热闹的议论声立刻停了下来。"
                (bench / "写作手法.md").write_text(
                    "# 写作手法\n\n### 量化网感体检表\n- 段长中位 22 字。\n\n"
                    "### 原文语感切片\n\n"
                    f"**切片 1｜开门见山导语**\n> {s_quote}\n- 节奏注：三句立赌注。\n\n"
                    f"**切片 2｜对话交锋或反派压迫**\n> {s_quote}\n- 节奏注：短问短答封死。\n\n"
                    f"**切片 3｜高潮打脸或明账清算**\n> {s_quote}\n- 节奏注：明账一笔笔报清。\n\n"
                    "### 核心手法拆解\n**手法总计**：5 项 | 核心手法 Top3：明账反击 / 短对白封死 / 动作收尾\n",
                    encoding="utf-8",
                )
                val = subprocess.run(
                    [node, str(ROOT / SHORT_VALIDATOR), "--json", str(bench)],
                    capture_output=True, encoding="utf-8",
                )
                if val.returncode != 0:
                    failures.append(f"{SHORT_VALIDATOR}: 合成短篇契约样本校验未通过：{(val.stdout + val.stderr).strip()[:240]}")
                else:
                    (proj / "设定.md").write_text(
                        "## 短篇核心框架\n### 基本信息\n- 标题（暂定）：契约测试\n"
                        "### 参考的书\n| 书名 | 主要参考 / 顺带参考 | 同题材 / 不同题材 | 能学的写法 |\n|---|---|---|---|\n"
                        "| 短篇契约标杆 | 主要参考 | 同题材 | 节奏与语感 |\n"
                        "## 构思要点\n- 题材：世情打脸\n",
                        encoding="utf-8",
                    )
                    rp = subprocess.run(
                        [node, str(ROOT / SHORT_BENCH_RECALL), "--stage", "plan", "--project", str(proj), "--json"],
                        capture_output=True, encoding="utf-8",
                    )
                    ro = subprocess.run(
                        [node, str(ROOT / SHORT_BENCH_RECALL), "--stage", "opening", "--project", str(proj), "--json"],
                        capture_output=True, encoding="utf-8",
                    )
                    if rp.returncode != 0 or ro.returncode != 0:
                        failures.append(f"{SHORT_BENCH_RECALL}: 消费合法短篇样本失败：{(rp.stderr + ro.stderr).strip()[:200]}")
                    else:
                        dp = json.loads(rp.stdout)
                        do = json.loads(ro.stdout)
                        if not dp.get("found") or not dp.get("meta", {}).get("same_genre"):
                            failures.append(f"{SHORT_BENCH_RECALL}: plan 未能识别合法同题材短篇样本")
                        if "购房流水" not in dp.get("sections", {}).get("story_core", ""):
                            failures.append(f"{SHORT_BENCH_RECALL}: plan 未能抽取拆文报告「故事核」")
                        if "N1 婆婆当众宣布拆迁款全归小叔子" not in dp.get("sections", {}).get("plot_nodes_skeleton", ""):
                            failures.append(f"{SHORT_BENCH_RECALL}: plan 未能抽取情节节点骨架")
                        if not do.get("use_benchmark_slice") or "银行流水翻到最后一页" not in (do.get("slice") or {}).get("text", ""):
                            failures.append(f"{SHORT_BENCH_RECALL}: opening 未能抽取合法切片 1 原文")
    return failures


CHECKS = (
    check_long_report, check_em_cards, check_rhythm, check_short_analyze, check_short_platforms,
    check_short_scan_handoff, check_long_scan_handoff, check_import_short, check_agent_dispatch,
    check_import_long, check_review_platforms, check_review_checker_fields, check_deslop_handoff,
    check_long_l1_l6_pipeline_contracts, check_short_l1_l6_pipeline_contracts,
)


def run_all(repo: Repo) -> list[str]:
    failures: list[str] = []
    for check in CHECKS:
        failures.extend(check(repo))
    return failures


# ---------- 负例：改坏输入后断言必须报错 ----------


def mutated(rel: str, old: str, new: str) -> Repo | None:
    """把 rel 里最后一处 old 换成 new（报告模板在快速预览之后，取最后一处才改到报告）。"""
    text = Repo().text(rel)
    if old not in text:
        return None
    head, _, tail = text.rpartition(old)
    return Repo({rel: head + new + tail})


NEGATIVE_CASES = (
    ("报告删掉「读者在追什么」", AUTHOR_FACING, "## 读者在追什么", "## 读者追读点", "读者在追什么"),
    ("报告「基本信息」不再写题材", AUTHOR_FACING, "题材：{题材}\n", "", "「题材」"),
    ("报告「基本信息」不再写目标平台", AUTHOR_FACING, "目标平台：{原书所在平台，看不出来就留空}\n", "", "「目标平台」"),
    ("快速预览改了「黄金三章评分」标题", AUTHOR_FACING, "## 黄金三章评分\n\n| 维度", "## 开篇评分\n\n| 维度", "黄金三章评分"),
    ("深度拆解模板改了「可借鉴要素」", STAGE1, "**可借鉴要素**", "**可学的**", "可借鉴要素"),
    ("短篇报告改了「人物分析」标题", SHORT_STAGE46, "### A. 人物分析", "### A. 人物", "人物分析"),
    ("短篇 schema 改了 reversal_type", SHORT_CONTRACT, '"reversal_type"', '"reversal_kind"', "reversal_type"),
    ("短篇 schema 改了 genre_detected", SHORT_CONTRACT, '"genre_detected"', '"genre"', "genre_detected"),
    ("情节节点模板丢掉位置", SHORT_STAGE23, "位置{第N节，约X字} | ", "", "位置"),
    ("写前召回把「可替换项」写成别名", LONG_RECALL, "可替换项、不可照搬）", "可替换要素、不可照搬）", "可替换要素"),
    ("rhythm_reference 点名不存在的列", LONG_RECALL, "扩写方式 →", "扩写技法 →", "扩写技法"),
    ("情绪模块模板丢掉门禁字段", STAGE3, "| 情绪链 | {缺口", "| 情绪曲线 | {缺口", "情绪链"),
    ("写作端校验不再认黑岩", PHASE2_CHECK, "|黑岩|", "|", "黑岩"),
    ("扫榜结论改了「选题匹配」标题", TOPIC_MATCH, "## 选题匹配", "## 选题方向", "选题匹配"),
    ("扫榜结论文件头丢了复扫日期", TOPIC_MATCH, "- 复扫日期：{YYYYMMDD}\n", "", "复扫日期"),
    ("征稿要求只在平台参考里落盘", SHORT_SCAN_SKILL,
     "5. 作者发来征稿要求：原文存进输出目录的 `征稿要求.md`，题材、字数、截止日期当硬条件。\n", "", "征稿要求.md"),
    ("选题匹配目标情绪写成题材名", TOPIC_MATCH, "{意难平 / 反转震撼", "{虐恋 / 反转震撼", "虐恋"),
    ("扫榜情绪表写进写作端不存在的情绪", SHORT_SCAN_SKILL, "| 反转震撼 |",
     "| 震撼反转 |", "震撼反转"),
    ("选题决策模板丢了题材组合", TOPIC_DECISION, "- 题材组合：", "- 题材：", "题材组合"),
    ("待拆文验证挪出能爆的原因那一行", TOPIC_DECISION,
     "（假设，`待拆文验证`）\n", "\n- 拆文状态：`待拆文验证`\n", "待拆文验证"),
    ("选题决策不再落在扫榜日期目录", TOPIC_DECISION,
     "`扫榜/{YYYYMMDD}/`", "`选题/{YYYYMMDD}/`", "扫榜/*/选题决策.md"),
    ("导入短篇设定改了「这篇靠什么撑住」小节名", IMPORT_SHORT, "### 这篇靠什么撑住", "### 核心支点", "这篇靠什么撑住"),
    ("导入短篇设定丢了付费点字段", IMPORT_SHORT, "- 付费点：第 {N} 节末\n", "", "付费点"),
    ("导入短篇设定没写反派", IMPORT_SHORT, "- 反派：没有（{原因}）\n", "", "villain-contract"),
    ("短篇构思不认导入的续写基线", SHORT_DESIGN, "有「已写部分的写法」", "有续写基线", "只补缺项"),
    ("短篇写正文不从导入的下一节接着写", SHORT_DRAFT, "正文从第 N+1 节接着写", "正文接着写", "第 N+1 节"),
    ("路由派查资料助手用了模板不认的字段", ROUTER, "查询参数：{", "查询内容：{", "查询内容"),
    ("资料研究助手模板丢了 cdp_port", RESEARCHER, "- `cdp_port`：CDP 端口号（可选，默认 9222）\n", "", "cdp_port"),
    ("检查员模板丢了短篇分支", CHECKER, "或 prompt 写「无追踪」", "", "无追踪"),
    ("导入卷纲剧情段丢了单元编号注释", IMPORT_LONG, "{一句话} <!-- L1-01 -->", "{一句话}", "outline_view"),
    ("导入卷纲剧情段丢了这段让读者图什么", IMPORT_LONG, "- 这段让读者图什么：", "- 情绪引擎：", "这段让读者图什么"),
    ("审稿平台映射漏了晋江", REVIEW_SKILL, "| 长篇 | 晋江 | `story-review/references/rubrics/female.md` |\n", "", "晋江"),
    ("审稿平台映射漏了黑岩", REVIEW_SKILL, "七猫、黑岩、小程序", "七猫、小程序", "黑岩"),
    ("审稿端不给 consistency-checker 传修订号", REVIEW_PROMPTS, "  state_revision：", "  修订号：", "state_revision"),
    ("去味索引漏了一类 blocking", DESLOP_EXPRESSION, "**`em-dash`**", "**`em_dash`**", "em-dash"),
    ("短篇派写手用了写手不认的去味标签", "skills/story-short-write/references/agent-calls.md",
     "任务描述：审查+去AI味", "任务描述：去AI味+格式检查", "写手不认得"),
    ("调用方点名的 deslop-guide 小节改了名", DESLOP_GATES,
     "## 按检测类别或问题限定范围", "## 定点 Gate 映射", "按检测类别或问题限定范围"),
    ("长篇校验脚本要求报告不存在的小节", LONG_VALIDATOR,
     '"文风一句话",', '"不存在的小节",', "不存在的小节"),
    ("长篇文风模板改了常用场景写法标题", STYLE_GENERATOR,
     "## 常用场景写法", "## 技法公式汇总", "常用场景写法"),
    ("短篇校验脚本加入未映射题材", SHORT_VALIDATOR,
     "'通用短篇',", "'科幻机甲', '通用短篇',", "科幻机甲"),
    ("短篇召回脚本漏映射世情打脸", SHORT_BENCH_RECALL,
     "[['世情打脸', '世情'], '世情打脸'],", "", "世情打脸"),
    ("长篇节奏模板改了核心场面信息展开标题", STAGE3,
     "## 核心场面信息展开", "## 关键场面拆解", "核心场面信息展开"),
    ("短篇写作手法模板改了核心场面信息展开列头", SHORT_STAGE46,
     "| 场面（章位/节位） | 苗头/异常 | 误判或初步反应 | 加压/阻滞 | 掀牌与二次反应 |",
     "| 场面 | 苗头 | 误判 | 加压 | 掀牌 |", "场面（章位/节位）"),
    ("长篇卷纲文档丢了带旧钩进新线口径", LONG_SETUP,
     "带旧钩进新线", "旧钩续线", "带旧钩进新线"),
)


def run_negative_cases() -> list[str]:
    failures: list[str] = []
    for label, rel, old, new, expect in NEGATIVE_CASES:
        repo = mutated(rel, old, new)
        if repo is None:
            failures.append(f"负例「{label}」：{rel} 里找不到要改的原文「{old}」，更新负例")
            continue
        if not any(expect in f for f in run_all(repo)):
            failures.append(f"负例「{label}」：改坏后没有报出含「{expect}」的问题")
    return failures


def main() -> int:
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")
    failures = run_all(Repo())
    failures += run_negative_cases()
    if failures:
        print("交接契约检查失败：")
        for failure in failures:
            print(f"- {failure}")
        return 1
    print("交接契约检查通过")
    return 0


if __name__ == "__main__":
    sys.exit(main())
