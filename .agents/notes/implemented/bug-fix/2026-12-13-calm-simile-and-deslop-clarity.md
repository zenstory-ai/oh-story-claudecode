# Agent Note: 补齐「平静得好像/像是」比喻腔检测，清理规则中的「算账」怪表述并重写带上下文的前后对照

Status: implemented

Related: [放开正文情绪直写与人物算账](2026-11-12-prose-action-thought-balance.md)、[对照网文真实语料校准长篇写作规则自洽性、标点清洗与去味阻断阈值](../architecture/2026-11-12-long-write-corpus-calibration.md)

## Problem

1. **去 AI 味漏检「平静得好像 / 平静得像是 + 怪比喻」**：LLM 生成网文时高频写出「平静得好像在讨论明天早饭吃什么」「语气平淡得像是在买菜」这类疏离或生造比喻，但 `check-ai-patterns.js` 原先仅在 `STOCK_REACTION_PATTERNS` 有一条极窄规则（要求前有 `语气|声音`、后接 `念|读|报|说|陈述|宣判|背诵`，且要凑满 4 处与密度门才出 `stock-reaction-tic`），大量变体全部漏网，`deslop-guide.md` 与 `banned-words.md` 也未明确点出。
2. **通用写作/去味/审稿规则把人物内心盘算硬叫成「算账」**：前次放开情绪直写与心理权衡时，在 `story-deslop/SKILL.md`、`deslop-guide.md`、`banned-words.md`、`flow-drafting.md`、`format-and-structure.md`、`agent-quality.md`、`agent-prompts.md`、`narrative-writer.md` 与 `check-ai-patterns.js` 里广泛写了「角色算账判断」「利害算账」「口语算账」「内心算账」，脱离具体分家/讨债/经商剧情时读起来违和。
3. **去味前后对照缺少上下文且改写前后并非同一场戏**：`deslop-guide.md` 原先 6 条单句对照为了压字数把 ❌ 与 ✅ 拼成了不同人物、不同人称甚至不同世界观的句子（例如规则怪谈座钟对民国油灯、第三人称唐棠对第一人称「我」、都市玻璃幕墙对农村院子彩礼），既无场景上下文又违背「只改表达不改事实」的去味边界；`short-deslop.md` 的单句短篇对照也有同样跳戏问题。

## Decision

1. **按 34,817 章/篇真实语料标定并新增 `calm-simile` 规则（检测器 + 写后钩子同步）**：
   - 在 `192.168.31.139:27017` `novel` 库四平台抽样核验（剥引号叙述，`scale = max(1, floor((vis + 2250) / 4500))`）：
     - `qimao_chapters`（9,844 章）：≥1 处 0.305%，≥2×scale 处 **0.000%**（对比既有 `voice-contrast` 为 0.843% / 0.020%）；
     - `chapters`（番茄 9,990 章）：≥1 处 1.381%，≥2×scale 处 **0.070%**（`voice-contrast` 为 3.133% / 0.250%）；
     - `heiyan_bodies`（4,999 篇整篇短篇）：≥1 处 7.942%，≥2×scale 处 **0.040%**（`voice-contrast` 为 13.143% / 2.781%）；
     - `dianzhong_chapters`（9,984 章）：≥1 处 1.092%，≥2×scale 处 **0.050%**（`voice-contrast` 为 2.314% / 0.080%）。
   - 在 `skills/story-deslop/scripts/check-ai-patterns.js`（同步 4 份副本）与 `skills/story-setup/references/templates/hooks/story_hook_core.js` 新增 `calm-simile`：覆盖 `(?:平静|冷静|平淡|冷淡|淡漠|淡然|淡定|镇定|平直|轻描淡写)得(?:好像|像是|仿佛|如同|犹如|好似|宛如|就像|像)` 及 `(?:语气|声音|语调|神色|神情|眼神|脸色|表情|态度|口吻)[^。！？!?\n]{0,8}(?:平静|冷静|平淡|冷淡|淡漠|淡然|淡定|平直)[，,、]?\s*(?:好像|像是|仿佛|如同|犹如|好似|宛如|就像|像在)`；排除「湖面/海面/水面/池水/潭水/夜空/的水」等自然景物主语；单处降为 `advisory`（`semantic`），同章 ≥2×scale 处升为 `review_required`（`mechanical`）。
   - 同步在 `banned-words.md` 与 `deslop-guide.md` 表达层及脚本信号索引表（加粗 **`calm-simile`**）补齐说明，并更新 `story-deslop/SKILL.md` 索引计数为 30 类。
2. **清理通用规则里的「算账」措辞，保留题材包里的正当剧情词**：
   - 将 `story-deslop/SKILL.md`、`deslop-guide.md`、`banned-words.md`、`flow-drafting.md`、`format-and-structure.md`、`agent-quality.md`、`agent-prompts.md`、`narrative-writer.md`（及生成产物 `zcode/agents/narrative-writer.md`）和 `check-ai-patterns.js` 中表达人物心理权衡的「角色算账判断 / 利害算账 / 口语算账 / 内心算账」统一改为「角色心里盘算与判断 / 人物盘算 / 权衡利弊 / 口语盘算 / 心里盘算」。
   - 年代分家、宅斗和离、世情讨债、经商成本等流派包与拆文模板里的剧情「算账」保持不变。
3. **将 `deslop-guide.md` 与 `short-deslop.md` 的对照改为带场景上下文的同人同事同事实对照**：
   - 在不调高 `doc-budget.json` 上限的前提下，将 `deslop-guide.md` 的 6 条脱节单句替换为 3 组带【场景】前提、严格保同人物同视角同事实的小段前后对照，覆盖粗体/断句否定/空镜摆设/「平静得好像」怪比喻、心理说明书/PPT 台词/路人点名册、女频油腻→克制苏感。
   - 同步修正 `short-deslop.md` 的短篇对照，使 ❌ 与 ✅ 落在同一古风老铺场景内。

## Alternatives considered

- **只放宽 `STOCK_REACTION_PATTERNS` 第 99 行，不新立 `calm-simile` 类别**：改动面最小、不涉及 `REVIEW_CLASSES` 与 `story_hook_core.js`；但 `stock-reaction-tic` 需要全章凑满 ≥4 处且 ≥1.5/千字（短篇 ≥8 处）才触发，单章出现 2 处刺眼的「平静得好像在讨论天气」却不伴随指尖/喉结微动作时仍会漏报，因此新立 `calm-simile` 并采用与 `voice-contrast` 一致的分级门禁。
- **把全部 36 份流派包里的「算账」一刀切替换**：表面统一，但种田分家、和离对账、商战算粮钱、当众算账打脸本身就是地道网文剧情词，盲改会削弱题材辨识度，因此只清理通用写作/去味/审稿规则里的抽象心理用法。
- **把 `deslop-guide.md` 前后对照整段删掉以省预算**：省字数但缺少「不改事实只改表达」的直观样板；改为 3 组同场景小段对照后既补齐上下文，又守在原有 3,400 字预算内（3,395 / 3,400）。

## Consequences

- **收益**：`calm-simile` 在四平台 3.48 万章/篇真人语料上仅 0.040% 触及 `review_required`（七猫 0.000%），同时能稳定捕获「平静得好像/像是 + 怪比喻」；通用写作与去味规则表述更贴近网文创作语境；前后对照示范真正遵守同场景、同事实改写原则。
- **代价**：检测器与写后钩子新增一类规则（30 类），后续调整句式门禁时需继续保持 `check-ai-patterns.js` 四份副本与 `story_hook_core.js` 同步；`deslop-guide.md` 与 `banned-words.md` 预算余量收紧到个位数，后续新增内容需先精简旧文或调预算。
