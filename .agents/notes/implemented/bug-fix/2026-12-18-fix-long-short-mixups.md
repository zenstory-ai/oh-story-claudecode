# Agent Note: 结合真实语料清理剩余长短篇混用代码 Bug 与指令漂移

Status: implemented

## Problem

基于 `mini.local:27017/novel` 真实商业网文语料（43,885 篇七猫短篇、9,870 篇黑岩短篇、4,308 篇点众短篇、29,756 篇知乎盐言及 840 篇/章全平台正文实测）对仓库运行时脚本、Hook、Agent 模板与 Skill 指令交叉核验后，发现两批剩余的长短篇混用问题：

1. **运行时代码与短篇双轨兼容 Bug（P0）**：
   - `check-degeneration.js` 的 `isShortDoc` 在已剔除 `#` 开头行的 `body` 上匹配 `###1.`，导致标准 `###1.` / `###第1章` 短篇恒判为 `false`，前 35 行导语回扣豁免 `near-repeat` 失效。
   - `story_hook_core.js` 的 `BLANK_LINE_STRUCTURAL_RE` 与 `check-ai-patterns.js` 的 `isStructural` 仅认 `#{1,6}(?:\s|\d)`，漏掉番茄/七猫/黑岩短篇主力无空格标头 `###第N章` 及裸数字节标 `1`，导致合法分章空行被 Hook 报 `[blank-lines]`、标头被当成极短纯叙述段拉低 `staccato-paragraph-tic` 中位数。
   - `story_hook_core.js` 的 `detectStoryGaps` 以 `!existingDir(trackingDir)` 判断短篇，把缺少 `追踪/` 的长篇项目误报成「缺少 `小节大纲.md`」。
   - 短篇双轨命名 `题材与大纲.md` 仅在 `check-phase2-contract.js` / `check-delivery-contract.js` / `slice-genre-pack.js` 生效，`story_hook_core.js`（`isProsePath`/`proseBlockReason`）、`check-ai-patterns.js`（`resolveMode`）与 `dashboard-server.mjs` 均未适配。
   - `check-outline-copy.js` 仅豁免长篇细纲的 `章首钩子/章尾钩子` 引号内原话，未覆盖短篇 `小节大纲.md` 表格 `节尾停在哪` 列的引号内原话。
2. **共享参考、Agent 模板与指令口径的长短篇混用（P1）**：
   - `agent-reference-profiles.md` 将纯长篇内容的 `genre-readers.md`（仅列长篇平台、长篇书名规则、`genre-styles/*` 与 `story-long-scan`/`story-long-analyze`）挂在 `Common`，违背了其自身「Short profile 禁止读取 `genre-styles/*`」约束。
   - `narrative-writer.md`（正文推进/自检/文风优先级）、`character-designer.md`（参考文件表）与 `story-architect.md`（对标登记与细纲要求）仍把短篇拉向长篇 `flow-*` 手册或长篇目录结构。
   - `story-import/SKILL.md` 把「说短篇却有 20 章」或「有 `第X章` 且均章 ≥1800 字」判为长篇/冲突，偏离真实七猫短篇（11.1% > 10 章，最高 19 章）与点众短篇（8k–15k 档均章 1,933 字，20k–30k 档平均 18.2 章）分布。

## Decision

1. **修复全部 P0 运行时与双轨兼容 Bug**：
   - `skills/story-deslop/scripts/check-degeneration.js` 改为在未剥 `#` 的原始 `content` 上识别 `###1.` / `###第N章` / `1.`，恢复短篇导语回扣豁免。
   - `skills/story-setup/references/templates/hooks/story_hook_core.js` 新增 `hasShortProjectMeta` 同时识别 `设定.md` 与 `题材与大纲.md`；`BLANK_LINE_STRUCTURAL_RE` 兼容无空格 `###第N章` 与 `###导语`；`detectStoryGaps` 按 `正文/`（长篇）与 `正文.md`（短篇）独立分支，不再用 `追踪/` 缺失反推短篇。
   - `skills/story-deslop/scripts/check-ai-patterns.js` 的 `resolveMode` 补认 `题材与大纲.md`，`isStructural` 兼容 `###第N章`、`###导语` 与 1–60 独立裸数字节标（保留 `#热搜词条#` 不误判为标题）。
   - `skills/story/scripts/dashboard-server.mjs` 将 `题材与大纲.md` 加入 `SHORT_PROJECT_COMPANION_FILES`；`skills/story-long-write/scripts/check-outline-copy.js` 的 `extractAnchors` 同步豁免短篇 `小节大纲.md`「节尾停在哪」列成对引号内原话。
2. **修复 P1 指令与模板长短篇边界（0 涨预算）**：
   - `agent-reference-profiles.md` 将 `genre-readers.md` 由 `Common` 迁入 `Long profile` 并在 `Short profile` 显式禁读；同步标注 `genre-readers.md` 仅面向长篇。
   - `narrative-writer.md`、`character-designer.md`、`story-architect.md` 全面按长/短篇隔离 `flow-*` 手册、对标登记与大纲引用，并同步重新生成 `skills/story-setup/references/zcode/agents/*.md`。
   - `story-import/SKILL.md` 按实库分布改为「总字数优先 + 分章校验」（`<20000` 字分章作品初判短篇、`20000–30000` 字进灰区请作者拍板、`≥30000` 字有分章初判长篇）。
3. **同步共享资产并补齐定向回归测试**：通过 `sync-shared-assets.py sync` 同步运行时脚本镜像，在 `test-degeneration.mjs`、`test-story-hook-core.mjs`、`test-ai-patterns.mjs`、`test-outline-copy.mjs` 补入最小复现回归（短篇题材精确选包与审稿视角对齐已由 `#592`/`#593` 在主干落地，本笔记完整沿用主干实现）。

## Alternatives considered

- **把 `genre-readers.md` 扩写成覆盖长短篇 7 大平台的通用大全**：最强理由是保留它在 `Common` 下的位置。不用：短篇平台节奏、导语、付费卡点与长标题写法已完整沉淀在 `story-short-write/SKILL.md` 与 `short-quality.md`，再往 `genre-readers.md` 塞短篇表既制造双份真相又直接撑爆 `doc-budget.json`（且 `doc-budget.json` 原本就只把 `genre-readers.md` 计入长篇分支）。

## Consequences

- **收益**：消除 5 处可复现的长短篇混用运行时 Bug、切断短篇 Agent 串读长篇 `flow-*`/`genre-readers.md` 的通道并校准导入分流，全程 **0 涨文档预算**。
- **代价与后续**：本次刻意只解决确定性 Bug 与指令漂移（P0/P1）；基于真实短篇语料暴露的共享检测器 `advisory` 阈值/体量缩放、短篇提示文案优化（P2）以及代码与指令的长短篇物理拆离，已在后续架构重构 [2026-12-19 长短篇代码与指令拆离](../../architecture/2026-12-19-split-long-short-code-and-instructions.md) 中一并落地。
