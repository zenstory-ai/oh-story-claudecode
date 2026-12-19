# Agent Note: 长短篇运行时代码与 Agent 指令职责物理拆离及短篇 P2 语料校准

Status: implemented

## Problem

在完成 [2026-12-18 长短篇混用 Bug 修复](../../bug-fix/2026-12-18-fix-long-short-mixups.md)（P0/P1）后，仓库仍存在两类会持续滋生 `if (mode === 'short')` 脏分支的结构性混写：

1. **代码层**：
   - `skills/story-deslop/scripts/check-ai-patterns.js` 把长篇专属规则（`overcompressed-prose-tic`、`low-connective-density-tic`、`idle-prop-decoration-tic`）、短篇专属规则（`short-plastic-reaction-tic`）以及十余组长短篇阈值/文案全部杂糅在 2,700 行单文件里，到处散落 `mode === 'short'` / `mode !== 'short'` 分支；短篇 `trailer-ending`/`trailer-summary` 沿用了长篇「下一章/细纲」文案；同时 git 历史回溯发现 5 处因机械放宽或词表膨胀带来的去味召回退化。
   - `skills/story-setup/references/templates/hooks/story_hook_core.js` 与 `skills/story-long-write/scripts/check-outline-copy.js` 内部多处穿插 `base === "正文.md"` / `isShort` 条件分支，导致新增规则容易漏配另一端或在短篇提示里漏出「章尾/细纲/收章」长篇措辞。
2. **指令与 Agent 模板层**：
   - `narrative-writer.md`（约 6K 字）与 `story-architect.md`（约 4.3K 字）把长篇专属的细纲蓝图七字段、新增物三级申报表、老细纲兼容、长篇对标登记、卷纲剧情段与交付附件全量内联在共享模板里，短篇任务每次调用都被迫带着 ~2–3K 字无关长篇规则，靠「短篇除外」补丁兜底。
   - `format-and-structure.md` 已被短篇写手专用，但正文仍夹杂「长篇戏剧单元优先」「长短篇均保留」等长篇残留句；`consistency-checker.md` 将长篇追踪/细纲步骤与短篇跳过补丁混写；`doc-budget.json` 中 `character-designer` 的短篇分支也仍将 `flow-drafting.md` 与 `short-deslop.md` 绑在一起。

## Decision

保持外部稳定契约（单 CLI 入口、`story_hook_core.js` 单文件五端部署、7 个既有 subagent 名称不变），在内部把**共享底座 / 长篇专轨 / 短篇专轨**彻底物理拆离：

1. **AI 句式检测器按 Profile 拆文件 + 召回防线回调（完整保留 `#592`/`#594` 校准与面板遮罩）**：
   - 新增 `skills/story-deslop/scripts/ai-patterns-long.js`（`LONG_PROFILE` + `findOvercompressedProseTic` / `findLowConnectiveDensityTic` / `findIdlePropDecorationTic`）与 `skills/story-deslop/scripts/ai-patterns-short.js`（`SHORT_PROFILE` + `findShortPlasticReactionTic` 与短篇白话文案），并在 `scripts/shared-assets.json` 登记同步至 `story-long-write` / `story-short-write` / `story-review`。
   - **召回防线复核与历史过松规则回调**：
     - 440 篇真实短篇实测 `微不可察 ≥2` 误报为 0.0%，短篇保持严格 `≥2` 不放宽；`check-degeneration.js` 短篇导语回扣豁免收紧到首个小节标之前（或内嵌导语前 20 行）且仅豁免跨导语边界回扣。
     - 审计 `#543`–`#590` git 历史后同步回调 5 处过松点：①文末 `trailer-ending`/`trailer-summary` 窗口由 `min(末 4 行, 250 字)`（竖屏下实际仅 48–73 字）回调至 `min(末 8 行, 350 字)`（105–146 字，840 篇实测 0 新增误报）；②因 `#574` 将长篇 `COLLOQUIAL_CONNECTIVE_PATTERN` 从 18 词扩至 47 词导致中位密度膨胀 ~1.35×，同步回调 `DRY_NARRATION_MAX_CONN_PER_KILO`（5.5→7.5）与 `IDLE_PROP_MAX_CONN_PER_KILO`（7.0→9.5）；③收紧 `check-degeneration.js` 的 `BOOK_WORLD_CTX_RE`，移出 `系统/剧本/攻略/弹幕/暴君/霸总/书里` 等泛用词，消除 25%–36.7% 非穿书作品的全篇免检漏洞；④长短篇拆分 `ellipsis` 阈值（长篇维持 `10 & 6.0‰`，短篇按 P90 1.0–1.17‰ 收紧回 `6 & 3.5‰`）并将长篇 `em-dash` 升 `review_required` 门槛由 `10` 收紧至 `8`；⑤补齐 `story_hook_core.js` `TOXIC_TRAILER_PATTERN` 定语豁免与 `check-ai-patterns.js` 对齐。
   - `check-ai-patterns.js` 瘦身为纯共享扫描引擎，完整保留 `#592`/`#594` 的 `--summary`、`dialectic-hedging-tic`、`maskClosedPanels` 及 1,510 篇校准门槛，入口一次通过 `getProfile(mode)` 解析策略，扫描函数内零 `mode === 'short'` 分支。
2. **Hook 核心与细纲复抄检查内部策略化**：
   - `skills/story-setup/references/templates/hooks/story_hook_core.js` 保持五端单文件部署形态，内部拆成共享基础工具 + `LONG_HOOK_POLICY` + `SHORT_HOOK_POLICY`，由 `classifyProseTarget` / `classifyBookKind` 顶层一次派发 `isProsePath`、`proseBlockReason`、`prosePreWriteWarnings`、`toxicRescanHint`、`toxicPhraseFindings`、`proseAfterWrite`、`detectStoryGaps`，并清理短篇 `trailer-ending`/`trailer-summary` 的长篇措辞。
   - `skills/story-long-write/scripts/check-outline-copy.js` 拆成 `LONG_OUTLINE_STRATEGY` 与 `SHORT_OUTLINE_STRATEGY`（发现、切片、钩子原话提取与引导文案各自独立），同步至 `story-short-write`。
3. **共享 Agent 模板薄壳化 + 长短篇 Agent 参考物理隔离**：
   - 新增 `skills/story-setup/references/agent-references/long-writer-rules.md` 与 `skills/story-setup/references/agent-references/long-architect-rules.md`（登记进 `agent-reference-profiles.md` 的 `Long profile`），承接全部长篇专属写作/排纲规则与交付附件。
   - `narrative-writer.md`（预算由 6,050 降至 4,600，实测 ~4,400）与 `story-architect.md` 瘦身为跨篇幅薄壳，按互斥路由表/Profile 分发长短轨道；`format-and-structure.md` 彻底清净为纯短篇格式与标点手册；`consistency-checker.md` 改为「路径 A：短篇项目 / 路径 B：长篇项目 + 通用冲突扫描与推理审查」三段结构；`character-designer.md` 与 `scripts/doc-budget.json` 把长短分支彻底拆开，并重新生成 `skills/story-setup/references/zcode/agents/*.md`。

## Alternatives considered

- **把 4 个共享 Subagent 拆成 8 个独立注册的 Agent（如 `long-narrative-writer` / `short-narrative-writer`、`long-story-architect` / `short-story-architect`）**：最强理由是系统提示词在注册名层面 100% 物理隔离。不用：7 个宿主（Claude Code、Codex、OpenCode、Antigravity、ZCode、OpenClaw、Reasonix）的 agent 权限测试、适配器校验、ZCode 静态产物、`story-review` 多路并发编排与外部提示词全部围绕 7 个规范 agent 名建模，成倍扩容注册表会显著提高跨宿主维护与派发错误面；采用「薄壳 Agent 模板 + 互斥长短篇参考文件」在保持 7 个稳定接口的同时即可把短篇写手加载量从 11.5K 压到 ~7.6K。
- **把 `story_hook_core.js` 拆成 3 个物理 JS 文件部署到用户项目**：最强理由是文件级隔离更彻底。不用：5 端部署清单与 18 个 Hook 守卫/测试脚本都依赖单文件原子复制与单入口自定位，拆成多文件会放大五端安装漂移与缺失文件 fail-open 风险；在单文件内通过 `LONG_HOOK_POLICY` / `SHORT_HOOK_POLICY` 对象表隔离，兼顾代码整洁与部署原子性。

## Consequences

- **收益**：
  - 840 条真实商业语料复测：文末 `trailer-ending` 窗口扩至 `min(8L, 350c)` 后 0 新增误报、有效竖屏窗口翻倍；`idle-prop-decoration-tic` 回调至 `≤9.5‰` 在 400 章真实长篇保持 0.0% 误报；短篇 `ellipsis` 收紧回 `6 & 3.5‰` 误报仅 0.0%–1.5%；`微不可察 ≥ 2` 与首节内部 `near-repeat` 保持零漏检且零额外误报；`BOOK_WORLD_CTX_RE` 收紧消除 25%–36.7% 非穿书作品的全篇 `meta-leak` 盲区。
  - 短篇写手每次调用热路径加载量从 ~11.5K 降至 **~7.6K**（净减 ~3.9K），且长篇热路径总预算保持稳态。
  - 后续新增任一长篇或短篇规则只需修改对应 `*-long` / `*-short` 模块或参考文件，不再往共享引擎与模板堆 `if/else`。
- **代价**：
  - `scripts/shared-assets.json` 托管组由 12 组增至 14 组（新增 `ai-patterns-long.js` / `ai-patterns-short.js` 两份同步副本）；`story-setup/references/agent-references/` 新增 2 份长篇专属参考文件，均已纳入 `lint-repo.py` 可达性校验与 `doc-budget.json` 预算守卫。
