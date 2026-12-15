---
name: story-review
version: 1.1.1
description: "多视角总编审稿（只诊不改）。查故事卖点、商业毒点与留存、人物OOC与对话张力、跨章事实与伏笔一致性；full三视角、lean双视角，缺助手自动降级solo，不对表层文字AI味定级。触发方式：/story-review、/审查、「审查一下」「帮我审一下」。"
metadata: {"openclaw":{"source":"https://github.com/zenstory-ai/oh-story-claudecode"}}
---
# story-review：多视角总编审稿（只诊不改）

> 版本：先读项目根 `.story-deployed` 的 `agents_version`。与本版 `agents_version: 48` 不一致时（缺失/非整数/小于或大于 48）**照常按当前宿主角色来源检查并 spawn**，只在「这次怎么审的」用一句白话提示更新（小于 48 提示跑 `/story-setup` 后新开会话，ZCode 先更新插件；大于 48 额外提示先更新 oh-story-claudecode，勿旧版降级覆盖）。版本提示不触发降级。

**定位**：查「故事好不好看、逻不逻辑、留不留人、设不设崩」——专审商业毒点、首屏滑走、卖点节奏钩子、人物 OOC/CP 张力、跨章事实与伏笔一致性；只给诊断和最小修改方向，不动正文（可修订长篇追踪）。**表层文字、AI 腔、标点与竖屏排版归 `/story-deslop`，本 skill 不做表层文字 S1–S4 定级。** **黄金顺序**：先 `/story-review` 定剧情与逻辑，再 `/story-deslop` 磨文笔去 AI 味。

**执行铁律：审查只管挑毛病，不为原稿背书；脚本体检通过不代替故事与逻辑审查。**

**文风裁决**：先读 [references/style-resolution.md](references/style-resolution.md)，加载本书文风，复用调用方 `style_resolution` 与作者偏好；单独调用时按当前请求与本书文风裁决并交给后续执行者。只接收调用方已有偏好，独立调用不查不记作者记忆；偏好不能降级严重度或放过事实冲突。

## Phase 0：预检与降级（必须先执行）

1. **定请求模式**：
   - `full`（**默认推荐**，3 个正交 Agent：`story-architect` 结构与商业留存、`character-designer` 人设与对话、`consistency-checker` 事实与逻辑）
   - `lean`（`story-architect` 加一位助手）：明确要求核对时间线、伏笔或设定时选 `consistency-checker`，明确要求核对人物、对话或关系时选 `character-designer`。两类皆指定则跑 `full`，若明确只要双视角，当前会话补核未派的重点。未指定时读梗概和关键场面，按本稿主要风险选助手，勿按频道分派。
   - `solo`（当前会话直审）。已在子代理内执行时禁止递归 spawn，直接降级 `solo`。
2. **查当前宿主角色与工具**（仅查当前宿主来源，不跨端扫描，不因其他端文件或部署标记降级）：

| 宿主 | 角色来源与合法判定 | 派发工具 |
|---|---|---|
| Claude Code | `.claude/agents/{agent}.md`，frontmatter `name:` 匹配目标 | `subagent_type` |
| OpenCode | `.opencode/agents/{agent}.md`，frontmatter 含 `mode: subagent` 与复数 `permissions:` 规则列表（单数 `permission:` 视为待重部署） | `subagent`（`agent`） |
| Codex | `.codex/agents/{agent}.toml`，可解析 TOML 且含 `name`、`description`、`developer_instructions` | `agent_type` |
| Antigravity | `.agents/agents/agent-name/agent.md`，frontmatter 含匹配 `name`、`mainAgent: false`、`subagent: true`、非空 `tools` | `invoke_subagent`（`TypeName`） |
| ZCode | 已启用插件注册的同名角色（不要求 `.zcode/agents/`）；定义不可直读时以运行时注册为准 | `Agent`（按当前 schema） |

3. **降级规则**：任一必需角色缺失/损坏、当前宿主派发工具不可用，或运行时任一 spawn 失败，立刻停止继续派发并改用 `solo` 重审（不拿部分结果当 full/lean 结论）。实际方式与降级原因只在报告开头「这次怎么审的」用白话说清，不加技术备注行。

## 审查基准与参考资料规则

### 报告面向作者（必须遵守）

写给作者：审了什么、哪里要改、为什么（用读者感受和故事后果，附原文引用）、要作者拍板的事、下一步。reviewer 名、S1–S4、Gate、检测器类别名、脚本名、PASS/FAIL、内部字段名不进正文；位置写「第 N 章/第 N 节「引文」」或「第 N 章/第 N 节第 M 段」。优先级换白话：S1/S2 → **必须改**，S3 → **建议改**，S4 → **可以不改**（单章报告聚焦 **Top 3–5 致命问题**，细节微调折叠或省略）。

### 参考资料解析顺序

依次取第一个命中层（不手工复制 `references/`）：`{项目根}/{.claude,.opencode,.codex,.zcode}/skills/{规范路径}` → `{项目根}/skills/{规范路径}`（OpenClaw/Reasonix/generic）→ `{项目根}/.agents/skills/{规范路径}`（Antigravity）→ 当前加载本 skill 的目录或全局同名目录。

规范路径（禁裸文件名、禁跨 skill 读他处 references）：

| 用途 | 规范路径 |
|---|---|
| 通用内容 rubric | `story-review/references/quality-rubric.md` |
| 短篇卖点保护与覆盖 | `story-review/references/short-deslop.md` |
| 平台 rubric | `story-review/references/rubrics/{fanqie,qidian,female,zhihu,short-shuang}.md` |
| 轻量体检脚本 | `story-review/scripts/check-degeneration.js` · `story-review/scripts/check-ai-patterns.js` |

### 内置审查基准包（路径不可读时必用）

参考文件不可读时必须用本节并在「这次怎么审的」注明按内置标准审。

通用网文内容 rubric：
- 商业毒点一票否决：主角无端降智吃闷亏、圣母放过死敌、开篇成段灌设定术语、人名地名不挂处境致认知过载、简介/导语预期诈骗、配角抢走核心高光或决策权，命中即 S1/S2。
- 首屏 150 字滑走测试（仅开篇/前 3 章或导语）：前 150 字立住具体人物、处境与异常/危机/赌注（经典爆款切口有冲突即通过）；空泛灌水、静态简历/设定墙或短篇导语重演判 S2/S3。
- 核心卖点：围绕明确卖点推进，缺卖点至少 S2。
- 冲突推进：有真实阻碍、私心反咬、代价或信息推进（日常/蓄力/过渡章按章定位判）；纯闲聊或零阻力走过场/反派降智送人头至少 S2。
- 任务卡点：受阻卡出意外变数、代价或伏笔；可删水戏或送头走过场至少 S3。
- 情绪压抑与释放账本：压抑/释放拍数匹配，长篇忌连压 >3 章无小爽点或高潮后机械连塞危机，短篇忌 32%–44% 付费点前摊完底牌或反派下场太轻；平直/突兀 S2/S3。
- 钩子与期待：章首/章尾留后续问题；无期待至少 S2。
- 剧情循环：紧章目标→真实阻滞→反咬博弈→代价→新期待；松章交代状态变化，零阻力走过场或缺环至少 S2。
- 高潮构建：高潮章蓄能、落差、兑现有层次；缺铺垫/兑现 S2/S3。
- 角色动机：行为合私心与处境压力（女频守女主主体性与男主平视边界）；失真、纸片反派降智送人头或恋爱脑/雌竞/爹味控制 S1/S2。
- 对话质量：有信息差、声线区分与来回交锋（短篇许直球交锋）；说明书嘴或大段单人演讲 S2/S3。
- 关系进展：尺度匹配阶段，无触发跳变 S1/S2（短篇有触发可快翻脸；女频禁真出轨/暴力洗白 HE 与下药强绑）。
- 设定一致性：合规则、时间线、线索前置、知情边界、细节数值与时代/行业常识；冲突 S1/S2。
- 伏笔状态：状态可追踪；密度仅提示，致混乱才升 S2+。

平台 fallback：番茄/七猫长篇（前 150 字立住处境与异常/危机、快切对话优先、禁大脑寄存处/境界表、落简介场景）；起点长篇（设定融冲突、升级清晰、长线钩）；女频长篇/晋江（CP 去油苏感、男主去爹味控制且不误杀亲情甜宠词、女主主体反雌竞、禁真出轨洗白与预期诈骗、关键物件情绪悬崖）；知乎盐言（150–300 字导语直接续接、第一人称吐槽、32–44% 折页与底牌保留）；商业短篇（开篇直入冲突、32–44% 付费卡点、按题材推进与明账清算收尾）。表层文字与 AI 味不在本轮定级，剧情定稿后转 `/story-deslop`。

## Phase 1：收集待审查内容与场景分流

1. **定范围、场景与分批**：用户指定文件/章节则只审指定项；未指定时 git 仓审 `git diff --name-only` 里的正文/设定/大纲，否则长篇审 `正文/` 最近修改章、短篇审 `正文.md`。传给 reviewer 用路径/章名/行号（单文件或短片段可附 300–1200 字摘录），不整本贴进 prompt。多章/整卷/整本先读 [references/batch-review.md](references/batch-review.md) 分批执行。按对象分流审稿重心：
   - **大纲 / 卷纲 / 细纲**：跳过正文脚本，专注卖点、毒点、情绪账本、伏笔与设定边界；
   - **开篇黄金三章 / 短篇导语**：置顶执行「首屏 150 字滑走测试」+「商业毒点一票否决」+ 平台开篇标准；
   - **长篇日更单章**：按本章松紧定位判（蓄力/养成/信息揭示/轻松过渡章不硬套高潮章标准），聚焦 Top 3–5 致命问题；
   - **短篇成稿**：直核导语续接、32%–44% 付费卡点与底牌保留、清算收尾与人设不崩（无追踪）。
2. **读支撑材料**：solo 与分批由你读正文、相关设定、大纲、`追踪/上下文.md` 与伏笔；full/lean 只读定范围、定平台和开放项所需文件，其余由 reviewer 按路径自读。缺材料标证据不足。
3. **判篇幅与平台，加载 rubric**：有 `正文/` 或 `设定/` 为长篇，有 `正文.md` 或 `设定.md` 为短篇。平台优先本次指定，其次长篇读 `设定/题材定位.md`、短篇读 `设定.md`「目标平台」（`.active-book` 仅定书目录）。每次必加载通用 rubric，按下表叠加平台表（不可读用内置摘要）：

| 篇幅 | 目标平台 | 叠加的平台表 |
|---|---|---|
| 长篇 | 起点 | `story-review/references/rubrics/qidian.md` |
| 长篇 | 晋江 | `story-review/references/rubrics/female.md` |
| 长篇 | 番茄、七猫 | `story-review/references/rubrics/fanqie.md`（读正文、作者意图与目标读者，确认适用女频评审维度时，同时叠加 `story-review/references/rubrics/female.md`） |
| 长篇 | 其他、未定、没写 | 女频叠加 `story-review/references/rubrics/female.md`，其余不叠加 |
| 短篇 | 知乎盐言（也写作盐选） | `story-review/references/rubrics/zhihu.md`（女频按需并叠 `story-review/references/rubrics/female.md`） |
| 短篇 | 番茄、七猫、黑岩、小程序、点众、未定、没写 | `story-review/references/rubrics/short-shuang.md`（女频按需并叠 `story-review/references/rubrics/female.md`） |

   短篇同时必读 `story-review/references/short-deslop.md`（保护短篇常见桥段与爽虐卖点，不拿慢热标准误判），并按 `设定.md`「平台基调」核导语与人称。将已加载标准压成 5–12 条审查基准包摘要供 solo/子 Agent 共用。
4. **轻量确定性体检（只报告不改稿；大纲/卷纲跳过）**：含本地正文路径时运行本 skill 轻量命令（短篇仅当 `正文.md` 同目录有 `设定.md` 或 `小节大纲.md` 才能自动识别，其他短篇显式传 `--mode=short`，分模式运行）：
   ```bash
   node scripts/check-degeneration.js --check --fail-on=blocking <正文文件...>
   node scripts/check-ai-patterns.js --summary --mode=auto <正文文件...>
   ```
   - `check-degeneration.js` 命中的 blocking 硬退化（逐行/长句复读、截断、乱码/占位/拒绝语、正文粗体残留、tier1 工程词）逐条排在「必须改」最前，不计入条数上限；有硬退化不得判「可以发」。脚本报错或正文不可读须列明未检范围，不得当作零命中；
   - `check-ai-patterns.js --summary` 仅提取计数并在报告末尾附 1 行白话提示「文字检查有 N 条提示，剧情定稿后可跑 `/story-deslop`」，**不再对表层文字/标点/排版做 S1–S4 定级**；
   - `story-review` 不改正文、设定或大纲；仅 full/lean 追踪维护可动 `追踪/`，分批可写 **.story-review/state.md**。

## 统一 Findings Schema

所有 reviewer 先按此结构整理，再转写为面向作者的白话报告；`location` 用工具读取显示的原始行号。`consistency`/`factual`/`causal`/`rule_boundary` 的 `fix` 只写事实统一方向，不写文学创作建议。

```yaml
- severity: S1 | S2 | S3 | S4
  category: structure | character | consistency | platform | factual | causal | rule_boundary
  location: 文件路径:行号 或 章节/段落描述
  evidence: "引用原文或具体证据"
  issue: "问题描述"
  fix: "可执行修改建议"
```

严重度：S1（破主线/动机/世界规则/商业毒点红线/读者信任，必改）、S2（明显损留存/节奏/效果/人物可信度，必改）、S3（局部推进偏弱或次要细节不一致，建议改）、S4（可选增强提示，可不改）。

## Phase 2–4：执行、裁决与输出

- **Phase 2（并行 Spawn）**：实际模式为 full/lean 时读 [references/agent-prompts.md](references/agent-prompts.md) 并行派发；不派缺失 Agent，每个 prompt 自包含路径、范围、场景类型与 Schema。
- **Phase 3（综合裁决）**：收齐结果按 `agent-prompts.md`「综合裁决」合并去重、聚焦 Top 3–5 致命问题并呈现分歧。
- **Phase 4（输出报告）**：full/lean 用 `agent-prompts.md` 报告模板；降级或指定 solo 时读 [references/solo.md](references/solo.md) 执行并输出。
- **追踪文件维护**：有 `追踪/_tracking-state.json` 的长篇且实际模式为 full/lean 时，收尾读 [references/review-tracking.md](references/review-tracking.md) 修订追踪；solo 不改 `追踪/`。

## 流程衔接

改剧情、大纲或人设转 `/story-long-write` 或 `/story-short-write`；剧情定稿后磨文笔、去 AI 味与整标点排版转 `/story-deslop`。
