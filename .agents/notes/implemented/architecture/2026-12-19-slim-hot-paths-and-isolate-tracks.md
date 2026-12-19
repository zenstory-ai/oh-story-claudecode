# Agent Note: 进一步压缩热路径上下文与彻底剥离跨篇幅/冷路径残留

Status: implemented

## Problem

在 `#599` 完成长短篇运行时代码与共享 Agent 主模板物理拆离后，全仓热路径预算审计发现 4 处仍存在跨篇幅混载或冷路径常驻上下文的问题：

1. **`story-review` 三重 Rubric 复读与长短篇审稿混载**：`SKILL.md` 常驻 1,048 字内置兜底表、`quality-rubric.md`（2,012 字）与 `agent-prompts.md`（4,691 字）重复书写同一套 14 维审稿细则，导致 `full/lean` 主会话单次加载 15.7K–17.7K；同时 `SKILL.md` L96 漏写 `题材与大纲.md`。
2. **`story-short-write/SKILL.md` 单文件 7,125 字全阶段混载**：把 Phase 1 情绪路由表、Phase 2 完整 `设定.md`/`小节大纲.md` 模板与 Phase 4 验收命令全塞进入口文件，Phase 3 写万字正文与续写时白占 ~2.7K 上下文。
3. **共享 Agent / 参考文件尾项残留**：
   - `agent-reference-profiles.md` 底部 38 份长篇流派包索引独占 1,315 字（44%），短篇架构师每次读 profile 表都被迫吞下全部长篇流派链接；
   - `consistency-checker.md` 仍内联 1,014 字「路径 B：长篇项目」追踪/细纲 7 步取证；
   - 长篇缺少与短篇对齐的独立 `slice-genre-pack.js` 切片 CLI，直调写手时容易整包读入 ~5.5K 长篇流派包。
4. **`story-deslop` / `story-publish` / `story-import` 冷路径常驻入口**：`deslop-guide.md` 末尾 31 类信号索引表（~1K）每次去味双端必读；`story-publish/SKILL.md` 硬编码 427 字番茄长篇示例污染短故事发布；`story-import/SKILL.md` 常驻长篇旧追踪迁移流程污染短篇导入。

## Decision

1. **`story-review` 去重与分轨**：
   - 保留 14 维名称 100% 一致（守住 `lint-repo.py` `rubric_parity_findings`），将 `SKILL.md` 内置兜底表压缩至每维一行并补齐 `题材与大纲.md`；
   - `quality-rubric.md` 去除与各平台表重复的篇幅指标；`agent-prompts.md` 去除对 `审查基准包摘要` 的逐条复述并显式拆清长短篇审稿聚焦（4,691 → ~2,550 字）。
2. **`story-short-write` 按阶段拆冷热路径**：
   - 拆出 `references/short-plan.md`（Phase 1–2 情绪路由与设定/小节大纲模板）与 `references/short-delivery.md`（Phase 4 自检、去味与 5 脚本验收），`SKILL.md` 专注核心笔法、平台表与 Phase 3 落稿（7,125 → 4,446 字）；同步更新 `scripts/test-handoff-contracts.py` 锚点。
3. **共享 Agent 尾项隔离与长篇流派切片**：
   - 将 38 份长篇流派包索引从 `agent-reference-profiles.md` 迁入 `long-architect-rules.md`（仅 `Long profile` 加载，仍保持 `lint-repo.py` BFS 全可达）；
   - 将长篇一致性取证 7 步与 `DECLARED` 从 `consistency-checker.md` 抽入 `long-consistency-rules.md`；
   - 新增 `skills/story-long-write/scripts/slice_long_genre_pack.js`（复用 `build_writer_prompt.js` 的 `sliceGenrePack` / `selectedGenreCards`，支持 `--list` / `--stage plan|write` / `--no-examples` / `--json`），并在 `scripts/test-writer-pipeline.py` 补单测。
4. **冷路径剥离与预算锁紧**：
   - 将 `deslop-guide.md` 末尾 31 类信号表拆入 `skills/story-deslop/references/signal-index.md`（登记进 `scripts/shared-references.json` 同步至 `agent-references/`，更新 `test-handoff-contracts.py` 指向它确保 31 类强校验不降级）；
   - 将 `story-publish/SKILL.md` 的番茄长篇示例下沉至 `references/fanqie.md`；将 `story-import/SKILL.md` 的旧追踪直接迁移迁入 `references/import-tracking.md`；
   - 同步更新 `scripts/doc-budget.json` 锁住全部精简收益，重生成 `zcode/agents/*.md`。
5. **题材包全链路深度利用（覆盖规划、人设、写作、审稿与扫榜 5 个盲区）**：
   - 长短篇切片器（`slice_long_genre_pack.js` 与 `slice-genre-pack.js`）统一新增 `--stage character`（仅取第 3 节人物设计，~320–430 字）与 `--stage audit`（仅取 `2.(四) 常见毒点 / 劝退点`，~160–220 字）；
   - `build_architect_brief.js` 打通 `辅题材包`（`selectedGenreCards(project)[1]`），在规划任务包注入辅包故事线与常见毒点；`build_writer_prompt.js` 与 `narrative-writer.md` 明示已注入第 4 节与语感切片时禁止再重复 Read 整份 5.5K 流派包；`flow-drafting.md` / `flow-revision.md` 接入长篇切片命令；
   - `character-designer.md` 与 `story-long-write/references/agent-calls.md` 接入题材包第 3 节人物设计；`story-review` 将本书已选题材包名传入 `story-architect`（对照常见毒点）与 `character-designer`（对照人物设计）；短篇 `agent-calls.md` 与 `short-delivery.md` 分别接入 `--stage write` 与 `--stage audit`；
   - 补全 `story-long-scan/references/genre-trends.md` 缺失的 14 个长篇流派包与 `story-short-scan/references/real-market-data.md` 缺失的 10 个短篇流派包（62/62 全覆盖）。

## Alternatives considered

- **删除 `story-review/SKILL.md` 的内置兜底表**：最强理由是能再省 ~450 字。不用：无 `references/` 权限的轻量/Web 宿主需要内置底线，且 `lint-repo.py` 与 `test-current-skill-contracts.py` 强制校验 14 维名对齐；把每维压到 1 行可在保留完整兜底与 100% 契约的前提下拿回 ~600 字。
- **为长篇重写一套独立流派包解析逻辑放入 `story-long-write/scripts/slice-genre-pack.js`**：不用：`build_writer_prompt.js` 已导出 `sliceGenrePack` 与 `selectedGenreCards`，直接复用零重复代码且保证与任务包组装行为一致。

## Consequences

- **热路径实测瘦身收益**：
  - `story-short-write/SKILL.md`：7,125 → **4,446 字**（**-2.7K**），短篇 Phase 3 写正文主会话总负载从 ~12.9K 降至 **~9.3K**（**-3.5K**）；
  - `story-review` `full/lean` 主会话：14.2K–17.7K → **12.0K–15.5K**（**-2.2K–2.7K**）；
  - `story-deslop` 主会话与 `narrative-writer` 去味双端：分别降 **~1.0K** 与 **~2.6K–3.1K**；
  - `consistency-checker` 短篇路径降 **~1.1K**、`agent-reference-profiles.md` 降 **~1.3K**、`story-publish/SKILL.md` 降 **~0.3K**。
- **代价**：新增 4 份按需加载参考文件与 1 份长篇切片 CLI，均已纳入 `lint-repo.py`、`shared-references.json`、`doc-budget.json` 与单元测试守卫。
