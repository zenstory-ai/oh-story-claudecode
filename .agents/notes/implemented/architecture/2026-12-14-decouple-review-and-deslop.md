# Agent Note: 解耦 story-review 与 story-deslop（方案 A+）并基于 1,510 篇语料校准检测器

Status: implemented
Date: 2026-12-14
Related: [去 AI 味按表达、用笔与故事三层诊断](./2026-10-15-deslop-three-layer.md)、[网文写作全链路重构](./2026-11-22-web-novel-full-refactor.md)

## Problem

1. **双向越界与重复执行**：此前 `story-review` 复制了 `story-deslop` 的全部 4 份参考文档与 3 个脚本，并在 `full` 模式派发同一位高成本 Opus `narrative-writer` 执行只读三层去味；与此同时，`story-deslop` 在 2026-10-15 扩成三层后反向侵入了剧情卖点、人设与因果审查。作者按「先审后去味」流程操作时，同一章正文会被重复扫描最多 4–5 遍、规则总加载超 ~80K 字符，且 `story-review` 内部 `solo.md` / `agent-prompts.md` 对表层词句「直判 S2」与 `check-ai-patterns.js` 的 `advisory` 口径直接冲突。
2. **`story-review` 算力倒挂与商业留存维度缺失**：跨文件逻辑推理主力 `consistency-checker` 绑定 `model: haiku` 且越界负责 `format` 排版检查，反倒用 Opus `narrative-writer` 挑表层油腻词；通用 rubric 23.5% 篇幅耗在表层文笔/格式上，缺少置顶的「商业毒点一票否决」「首屏 150 字滑走测试」「情绪压抑与释放账本」，且单章报告未聚焦 Top 3–5 致命问题。
3. **1,510 篇真人爆款语料实测暴露严重误报与盲区**：在 MongoDB `novel` 库 1,510 篇/章（746.6 万字）高人气网文上实测现役检测器发现：
   - 短篇 `advisory` 告警率高达 **77.11%**（黑岩 76.0%、点众 78.5%），长篇达 **39.91%**（番茄男频 50.45%）。
   - 存在两个 P0 硬伤：`女人[，,]你` 无句首边界导致黑岩抽检 19/19 为 100% 误报（错杀 `为难女人，你` / `我是女人，你们`）；`short-plastic-reaction-tic` 固定 `>=2` 无篇幅缩放与密度门，误杀 19.56% 真人短篇。
   - `exclamation-density-tic`（长篇男频叙述 `！` P90 达 14.7/千字，旧门槛 10.0 误杀 18.6% 七猫男频）、`metaphor-density-tic`（把推测副词 `好像` 当比喻，误杀 18.4% 短篇）、短篇 `not-is-comparison` / `voice-contrast` / `negation-parade` 单处告警刷屏、`quote-emphasis-tic` 缺密度门、`staccato-paragraph-tic` 长篇中位 12 字误伤竖屏短拍、`check-degeneration.js` 漏收 `全本完` 报 blocking 截断且误杀 `大戏.*主角`/`主角是`/`读者现场提问`。
   - 2025–2026 真 AI 味盲区缺失：「对话+旁白+心理三层同义复述」「`与其说…不如说… / 一方面…另一方面… / 换言之 / 某种程度上 / 不可否认的是` 辩证腔」「`与此同时/话音刚落/空气仿佛凝固/下意识/不由得` 连刷」。

## Decision

采用 **方案 A+（严格正交分工 + 轻量信号交接）**，干净重构两套 skill 并校准确定性检测器（不留旧分支与兼容垫片）：

1. **`story-review` 减法与总编编辑部升级**：
   - 从 `scripts/shared-references.json` 移除 `skills/story-review/references/{deslop-guide.md,banned-words.md}` 并删除副本；从 `scripts/shared-assets.json` 移除 `skills/story-review/scripts/normalize-punctuation.js` 并删除副本（保留 `style-resolution.md` 与 `short-deslop.md` 作风格权威与短篇卖点保护）。
   - 移除 `full` 模式 Agent 3 `narrative-writer`，重组为 **3 个正交视角**：`Agent 1: story-architect`（结构与商业留存，置顶商业毒点一票否决、首屏 150 字滑走测试、32%–44% 付费卡点与底牌保留、情绪压抑/释放账本；移除章尾套词）、`Agent 2: character-designer`（人物动机/OOC、声线区分、对话张力、女频去爹味控制与女主主体性边界，不替去味抓零散形容词）、`Agent 3: consistency-checker`（纯事实/规则/时间线/知情差/伏笔审计）。
   - `skills/story-setup/references/templates/agents/consistency-checker.md` 删除越界的 `format` 排版检查，并将 `model: haiku` 升级为 `model: sonnet`（同步更新 `deploy-opencode.md` 中端分层及 ZCode/OpenCode 适配产物）。
   - `lean` 模式为 `story-architect` 加一位助手：作者指定核对时间线、伏笔或设定时加 `consistency-checker`，指定人物、对话或关系时加 `character-designer`，未指定时按本稿主要风险选，不按频道分派；按场景分流（大纲/卷纲 vs 黄金三章/导语 vs 日更单章 vs 短篇成稿）；单章报告聚焦 Top 3–5 致命问题。
   - `story-review` 轻量体检只跑 `check-degeneration.js --check --fail-on=blocking` 与 `check-ai-patterns.js --summary --mode=auto`，末尾附 1 行「文字体检提醒」引导剧情定稿后跑 `/story-deslop`，不对表层文字做 S1–S4 定级。
   - 同步更新 `quality-rubric.md`（剥离 4 个表层文笔/格式维，保留并升级为 14 个故事/人设/商业/一致性维度，与 `SKILL.md` 内置 fallback 一一对齐）、`solo.md`（删除直判 S2 冲突条款）、`rubrics/fanqie.md`（首章判据校准为「前 150 字立住具体处境+异常/危机」）、`rubrics/female.md`（区分真爹味控制与亲情/合法甜宠词）。
2. **`story-deslop` 边界收窄与词表分层**：
   - 将第三层明确收窄为「AI 式单场局部因果断层与机械解释」，明确不管卖点、付费卡点、平台留存、跨章设定一致性和大纲结构，遇真剧情硬伤只标一句交回 `/story-review` 或写作 skill。
   - 在 `deslop-guide.md` 补入三层同义复述、辩证腔与僵化过渡连刷改法；在 `banned-words.md` 将 Tier 1 拆为 **Tier 1A 优先复核的模板表达** 与 **Tier 1B 带语境前提的高危项**（为 `宠溺`、`小白兔/香香软软`、`紫檀/淅淅沥沥`、`不是A，而是B`、`声音不大，却` 标明语境前提），并明确高频 AI 套名仅在立项建卡时由 `character-designer` 拦截（完整清单内联进 `character-designer.md`），正文去味严禁改角色名。
3. **1,510 篇语料误报校准与新规则**：
   - `check-ai-patterns.js`：修复 `女人[，,]你` 为 `(?:^|[“「『"：:\s])女人[，,]你(?!们)`；`short-plastic-reaction-tic` 加篇幅缩放 `>=max(4, round(2*scale))` 与 `>=0.6/千字` 密度门；`exclamation-density-tic` 长篇叙述放宽至 `15.0/千字`（短篇 `12.0/千字`）且全文剔除 `【…】` 弹幕面板；`metaphor-density-tic` 剥离推测副词 `好像`、放宽至 `5.0/千字`（短篇 `minHits >= 12`）；短篇 `not-is-comparison` `advisory` 起报线提至 `>=3`、`voice-contrast` 与 `negation-parade` 短篇 `advisory` 起报线提至 `>=2`；`quote-emphasis-tic` 增加 `>=1.5/千字` 密度门；`formulaic-parallelism` 排除词干补 `缺`/`需要`；`staccato-paragraph-tic` 长篇中位阈值收紧至 `<=10`；新增 `--summary` 轻量汇总模式；新增高纯度规则 `dialectic-hedging-tic`（`换言之/某种程度上/不可否认的是/与其说…不如说…/一方面…另一方面…` 引号外合计 `>=2` 才提示，单处不报），并在 `CLICHE_PATTERNS` 补入 `与此同时/话音刚落/空气仿佛凝固/眼神复杂/下意识/不由得/不禁`。
   - `check-degeneration.js` 与 `story_hook_core.js`：`END_SIGNOFF_RE` / `TOXIC_END_SIGNOFF` 补 `全本完`；`check-degeneration.js` 的 `isRealWorldRole` 只豁免当前命中词的真实场景，如 `大戏.*主角`、`闹剧的主角`、`读者现场提问/互动`，以及拿别人家主角作比的 `人家/别人 主角…` 和同一分句里谈 `主角光环/模板`（`人家主角穿越都自带着主角模板` 不报，`主角穿越到了古代` 仍报）。
4. **入口路由明确分工**：`skills/story/SKILL.md` 写明 `/story-review` 与 `/story-deslop` 一句话定位及「先审后去味」黄金顺序。

5. **合并复核**：硬退化单列，未解决前不能判可以发。平台表与共享质量表不再把排版或单词定级。汇总按提示条数报告，读取失败不返回局部计数，显式退出门槛仍生效。推测词「好像是」不计比喻，称谓去掉面板后只计一次。

6. **审改交接复测**：轻审助手由主会话按本次核查重点和稿件风险选择。去味预检、写手和复扫沿用同一篇幅模式。感叹号、言情套词与辩证腔扫描共用闭合面板遮罩，越过标题、分隔线、代码块或文末仍未闭合的面板继续按正文处理；跨行面板超过 40 个非空行仍未收口的【按漏写处理，不再和远处的】配对（真人语料约 1.7 万章/篇里最长的跨行面板为 24 个非空行）。面板公文腔检查保留原输入。

## Alternatives considered

- **方案 A（彻底零交接的正交分工）**：最强的理由是两套 skill 资产 100% 独立、`story-review` 连 `check-ai-patterns.js` 也不必携带。不用它的原因：作者若只跑 `/story-review`，可能完全不知道正文藏有高密度 AI 腔；保留 1 行 `--summary` 体检提醒在不加载去味文档、不派 `narrative-writer` 的前提下就能完成自然交接。
- **方案 B（合并为单一审改一体入口）**：最强的理由是作者无需分辨两个命令。不用它的原因：单入口同时承载故事总编审稿与文字改稿，单次加载逼近 35K `path_ceiling` 硬上限，且容易在剧情未定稿前误改已追踪正文、破坏已有命令心智。
- **保留 2026-10-15 去味全宽故事层 + 审稿保留 Agent 3**：继续沿用旧架构最省迁移成本，但无法消除双向越界、Opus 重复调用与 S2/advisory 评级冲突。本笔记明确替代 2026-10-15 笔记中关于 `story-review` 复用三层去味与 `story-deslop` 泛剧情审查的部分决定，原有表达/用笔层方法与正反范例继续沿用。

- **短篇按篇幅缩放起报线**：最强的理由是短篇模式的固定下限（比喻 12 处、not-is 3 处、音量反差和否定排比 2 处）按 8,000–12,000 字整篇定的，去味只贴一段 1,300 字时短篇规则几乎全哑，且 6,749 字以下音量反差、否定排比没有 advisory 档。不用它的原因：按「下限 × 字数 ÷ 8,000，最少 1 处」缩放后，黑岩/点众真人短篇 1,223 个 1,000–3,000 字片段的任一提示率从 11.37% 升到 22.81%（not-is 0.98%→10.79%、音量反差 0→2.45%、否定排比 0→2.21%、比喻 0.16%→1.39%）；下限保底 2 处也仍升到 13.16%。整篇 600 篇不变，但片段误报明显上升，所以不上。

## Consequences

- **收益**：
  - `story-review full` 省去最贵的 Opus `narrative-writer` 代理与 ~15.6K 规则加载，同时将逻辑审计 `consistency-checker` 升至 `sonnet`，算力与任务难度对齐；
  - 消除所有 S2/advisory 评级冲突与多头重复扣分；
  - 1,510 篇真人语料实测：短篇 `advisory` 总提示率从 **77.11% 降至 42.89%**（黑岩 76.00%→45.20%、点众 78.50%→40.00%），长篇从 **39.91% 降至 33.21%**；`女人[，,]你` 不再误伤「为难女人，你」「我是女人，你们」这类句中搭配，但七猫女频长篇 3,000 章抽样仍有 6 章（约 0.2%）、另一份 1,968 章抽样有 1 章含该句式，抽到的都是真人霸总台词；`short-plastic-reaction-tic` 从 19.56%→2.00%，短篇 `metaphor-density-tic` 从 18.44%→1.11%，短篇 `not-is-comparison` advisory 从 44.67%→9.33%；新规则 `dialectic-hedging-tic` 改为合计 ≥2 处才提示后，七猫 1,653 章 + 番茄 600 章长篇提示率 **0.00%**、黑岩/点众/七猫短篇 600 篇 **0.17%**；同一批语料在单处即报时为 0.13% / 0.33%，混入社科、养生类非小说章节的长篇抽样可到 1.46%。
- **独立复测**（2026-12-15）：按来源分别抽取黑岩 250 篇、点众 200 篇、番茄和七猫各 530 章，恢复七猫换行并按篇幅分别扫描。与基线 `6eae52dc` 对照，至少一条 advisory 的短篇从 332 降至 186，长篇从 494 降至 437；review_required 仍为 15 篇、16 章。未人工逐条标注，提示率不能推断误报率、作者身份或检测精度。
- **代价**：
  - `story-review` 不再在单次命令中输出逐句文字润色清单，需要作者在剧情定稿后调用 `/story-deslop`；
  - `consistency-checker` 升级为 `sonnet` 后单次核对成本略高于 `haiku`，但因移除了 Opus `narrative-writer`，完整审稿总成本反而显著下降；
  - `doc-budget.json`、共享清单、7 端适配产物与相关契约测试需同步更新至新契约。
