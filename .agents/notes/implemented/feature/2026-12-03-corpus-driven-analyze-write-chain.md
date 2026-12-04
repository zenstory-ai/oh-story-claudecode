# Agent Note: 长短篇题材包校准、拆文校验与拆文到写作全链路召回升级

Status: implemented
Date: 2026-12-03
Related: PR #580, [长篇写作语料校准](../architecture/2026-11-12-long-write-corpus-calibration.md), [非长篇 Skill 语料校准](../architecture/2026-11-12-non-long-write-skills-calibration.md)

## Problem

基于真实读者阅读反馈与大样本长短篇语料实测，既有拆文—写作链路暴露出三类同源问题：

1. **题材包表达抽象且易诱导冷硬模板写法**：36 份题材包（14 短篇 + 22 长篇）中存在生造术语、对账流水化倾向与千篇一律的面瘫微动作；写作端对竖屏短段弹性、连续裸对白轮次、4–9 字短章名与自然口语停顿缺少直观指引。
2. **拆文产物缺少确定性下游契约体检，且多处边界解析易静默降级**：长短篇拆文在字段不全、切片落入代码围栏或空占位、关系表缺少方向箭头、GB18030/CR-only 编码混杂、短篇非 1 起步节号与首尾楔子/番外切分、双编号付费比计算以及高密度群像关系图节点重叠时，易在下游消费时静默返回空结果。
3. **拆文成果到写作端的自动消费链路不完整**：长篇规划（`build_architect_brief.js`）未把故事骨架、不可拆剧情链、章名基线与跨卷连续性交接自动注入；长篇单章（`build_writer_prompt.js`）在跨题材对标隔离、首秀与久别重逢角色筛选、列表/表格双形态文风基线读取上存在盲区；短篇写作（`story-short-write`）缺少按阶段自动召回短篇拆文与跨节道具/数值核对的确定性脚本。

## Decision

- **36 份题材包白话精修与预算零增长**：统一校准 14 份短篇与 22 份长篇题材包（同步 `skills/story-setup/references/agent-references/` 全部 26 份共享副本），保持既有 `doc-budget.json` 预算不变，且全部 36 份题材包的 YAML frontmatter 与 `## 5. 案例片段` 与 `main` 逐字节一致。
- **拆文管道多层级字段增强与确定性体检**：
  - 长短篇拆文模板补充白话字段名（故事线「核心卖点与换新点」、剧情链「是否可拆 / 不可拆散」、剧情单元「结局变化 / 使用前提」、角色关系「关系阵营 / 知情状态」、文风「常用场景写法 / 章名风格基线」、短篇故事核「沿用经典（八成）/ 换新切口（两成）」），脚本对新旧列名双兼容，存量拆文无需重跑。
  - 新增 `skills/story-long-analyze/scripts/validate_long_output.js` 与 `skills/story-short-analyze/scripts/validate-short-output.js` 做 Stage 3–6 / Stage 6 确定性格式校验，并接入 `manage_analysis_run.js mark-stage` 与 `inspect_existing_assets.js` 输出非阻断 `contract_warnings`；方向箭头判断采用字面量数组匹配以避免正则误触发 CodeQL HTML 注释过滤告警；关系表识别规则与 `render_relation_chart.py` 对齐。
  - 统一 `build_chapter_index.js`、`manage_analysis_run.js`、`measure-short-metrics.js` 的 UTF-8 / GB18030 与 LF/CRLF/CR-only 解码，补齐长篇 `p50/p90`、对白均长/无旁白连轮、章名统计与短篇 `paragraph_cv`、`≤15` 字极短段占比，修复含楔子双编号短篇付费断点节号在合并特殊节后再计算，以及高密群像关系图双环自适应布局。
- **拆文到写作全链路消费升级**：
  - `build_architect_brief.js` 按 `world` / `volume` / `outline` 阶段自动注入故事骨架、不可拆剧情链、剧情单元卡（兼容 `剧情/` 前缀并做目录边界校验）、章名基线与跨卷连续性交接摘要，并修复 4 列无独立 ID 剧情链表的列索引复用问题。
  - `build_writer_prompt.js` 新增在场/首秀/久别角色近况、伏笔（远期未到回收章优先消费 `constraint`/`reader_visible` 并标注禁写破）与关系召回（过滤未来章节演变防提前剧透）、列表/表格双形态文风基线读取、跨题材主对标文风隔离（隔离后不再因 `custom_style=false` 误判降档失败）及统一宽容的 Markdown 表格分隔行解析。
  - 新增 `skills/story-short-write/scripts/recall_short_benchmark.js`（`plan` / `opening` / `mid` / `climax` / `state-check` / `all`）与 `slice-genre-pack.js --no-examples`，统一 `plan` 与 `draft` 的同题材判定口径，明确登记主对标缺失时不私自换书，保底保留 `沿用经典`/`换新切口`，并支持短篇全部主流节号格式的跨节道具与数值状态核对。
- **回归测试与分发清单同步**：在 `scripts/test-long-analyze-runtime.py`、`scripts/test-writer-pipeline.py`、`scripts/test-handoff-contracts.py` 补全运行时与新白话列名跨端契约回归，并同步锁定 `.clawhub/publish.json` 中变更 skill 的版本与 `packageDigest`。

## Alternatives considered

- **仅在 Skill 文档里追加写作提醒，不新增校验与召回脚本**：最强理由是零脚本维护成本、不增加代码面。不采用：实测表明纯提示词无法拦截拆文空切片、错列关系表、跨题材文风串味与短篇跨节道具瞬移，确定性脚本才能把这些高频静默降级前置拦住。
- **直接废弃旧拆文列名、要求存量拆文重跑**：最强理由是解析代码更短、无需双兼容分支。不采用：作者工作区已积累大量旧版长短篇拆文，破坏性切换会迫使用户重拆全书并增加高额 token 成本，保持新白话字段与旧契约双兼容代价远低于强制迁移。
- **在 `build_architect_brief.js` / `build_writer_prompt.js` 中把完整拆文报告原文直接拼进上下文**：最强理由是信息零损失、实现最简单。不采用：单本拆文资产可达数万字，整读会迅速击穿 35K 单次加载上限（`path_ceiling`）并引发无关桥段污染；按阶段裁剪 + 尾部预算保护兼顾了召回精度与上下文开销。

## Consequences

- 收益：全 36 份题材包与长短篇写作指引更贴近竖屏真人网感；拆文产出缺陷在阶段标记和验收时即可被确定性脚本发现；长短篇对标拆文与追踪状态按阶段自动进入规划与正文，且跨题材文风隔离、登记对标防私换、未来剧情防剧透均有脚本兜底。
- 代价：长短篇拆文与写作脚本代码量增加（新增 3 个 runtime 脚本并扩充 2 个拼包脚本），后续演进拆文模板时需同步维护 `validate_long_output.js`、`validate-short-output.js`、`build_architect_brief.js`、`build_writer_prompt.js`、`recall_short_benchmark.js` 与 `test-handoff-contracts.py` 的契约对齐；真实带对标与追踪状态的长篇调用会额外注入约 2–4K 字符摘要（仍在 35K 上限内，但需在后续版本持续关注上下文体积）。
