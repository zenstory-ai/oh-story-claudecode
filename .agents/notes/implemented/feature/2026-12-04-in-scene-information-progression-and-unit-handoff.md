# Agent Note: 长短篇核心场面信息展开顺序（#227）与长篇跨单元期待交接标准（#228）

Status: implemented
Date: 2026-12-04
Related: issue #227, issue #228

## Problem

在长短篇拆文与写作端到端链路中，存在两类影响重场张力与长篇追读连续性的结构缺口：

1. **核心场面缺少场内信息展开拆解与写入传递（#227）**：原有长篇 `剧情/节奏.md` 只记录宏观爽点循环（`RH-*`）与情绪触动点（`TR-*`），短篇 `写作手法.md` 只记录静态量化指标、语感切片与手法清单，拆文不拆重场内部的信息推进顺序；写作端细纲、大纲与写手提示词虽强调「不走过场」，但缺少对重场四拍递进（苗头/异常 → 误判或初步反应 → 加压/阻滞 → 掀牌与二次反应）的显式示范与向后兼容召回，导致部分高潮场两句直奔结果，或在非重场盲目加戏注水。
2. **长篇跨单元接缝缺少显式期待交接口径（#228）**：`剧情/README.md` 的 `## 剧情链清单` 只记录「是否可拆」与「跨单元怎么升级」，未区分相邻单元是靠旧钩延续还是靠爽点余波引出新麻烦；长篇卷纲单元卡与批次边界/换卷自检也未把这两条交接标准写成硬检查项，中后期容易在一段高潮收完后靠偶然路人或凭空任务硬切新线，造成爽后真空掉追读。

## Decision

1. **长短篇统一的「核心场面信息展开」拆文→校验→召回→写作闭环（#227）**：
   - **拆文模板统一 5 列白话表**：在长篇 `stage3-plot-rhythm.md`（`剧情/节奏.md` 新增 `## 核心场面信息展开`）与短篇 `stage4-6-reversal-summary.md`（`写作手法.md` 新增 `#### 核心场面信息展开`）统一使用 `| 场面（章位/节位） | 苗头/异常 | 误判或初步反应 | 加压/阻滞 | 掀牌与二次反应 |`，仅挑全书/全文最关键 1–3 场重场，禁逐章/逐节罗列；长篇 `stage1-golden-chapters.md` 的 `**结构拆解**` 补承接提示；短篇 `output-contract.md` 仅放入 Stage 4 `[WARN]`（不设 `[BLOCK]`）。
   - **向后兼容条件校验**：`validate_long_output.js`（`validateStage3`）与 `validate-short-output.js` 对旧拆文缺该节返回 0 error / 0 warning；存在该节时校验 ≥5 列表且 ≥1 行有效非占位数据（否则 blocking error），>4 行报 non-blocking warning 防逐章/逐节膨胀。
   - **分阶段精准召回与跨题材保留**：
     - 长篇 `build_writer_prompt.js` 新增并导出 `extractBenchmarkSceneProgression(benchmarkDir, options)` 并接入 `extractBenchmarkPlotRecall`（按细纲关键词优先匹配 1 场，跨题材主对标仍保留结构拍子，旧库静默跳过），`写作硬底线` 新增重场四拍演透与轻松日常/过渡章豁免；
     - 长篇 `build_architect_brief.js` 仅在 `task === 'outline'` 注入最多 2 场展开参考（`world`/`volume` 不注入，防提前灌入细节与重复注入）；
     - 短篇 `recall_short_benchmark.js` 新增并导出 `parseSceneProgression` 与 `selectSceneProgressionForStage`，`plan` 注入最多 3 条，`opening/mid/climax` 按节位与阶段特征精准选 1 行且跨题材保留，旧库静默省略无空标题。
   - **写作手册纯白话嵌入与防膨胀**：长篇 `flow-outline.md` 严守现有 `#### 情节细化` 3 列表不增列，短篇 `SKILL.md` 复用现有 `- 这节发生的事` 字段（不破 `check-outline-contract.js` / `check-phase2-contract.js`），两处均明确仅重场写四拍动作意图、禁写成品句防复抄、轻松过渡章/普通节豁免；同步更新长篇 `flow-drafting.md`、`benchmark-recall.md` 与短篇 `benchmark-recall.md`、`format-and-structure.md`。
2. **长篇跨单元期待交接双标准落地（#228）**：
   - 在 `stage3-plot-rhythm.md` 的 `## 剧情链清单` 增 `期待交接方式` 列，明确「带旧钩进新线」（未落地旧账/未拆的雷/半揭秘密起新线）与「爽点余波引新麻烦」（树敌/露财/立功引更大盘子或更高层盯上）或两者叠加，并在切单元与收尾自检补轻量核查；
   - `build_architect_brief.js` 升级并导出 `parseBenchmarkPlotCatalog`，兼容 5 列旧表与 6 列新表，将 `期待交接` 透传至 `volume` 与 `outline` 简报；
   - `flow-opening-plan.md`（卷纲排纲与 `template=卷纲` 新增 `- 怎么接下一段：`）与 `flow-outline.md`（批次边界写纲前 6 项查缺与中后期换卷红线）统一落地两条交接约束，禁高潮收完后靠偶然路人或凭空任务硬切新线。
3. **零预算上调与纯白话红线**：全链路 16 处源文改造均通过等量精简同文件冗余措辞守住 `scripts/doc-budget.json` 零上调，并全程使用白话表达，未引入内部术语或生造行话。

## Alternatives considered

- **把 `核心场面信息展开` 设为长短篇校验器的无条件必填（`[BLOCK]`）**：最强理由是能强制所有拆文产出该表。不采用：会立即破坏 `demo/拆文库/` 及全部存量历史拆文库的兼容性；改为「缺节 0 err / 0 warn，有节才严检 5 列非占位」与短篇 `[WARN]` 即可兼顾新产质量与存量平滑兼容。
- **在长篇细纲 `#### 情节细化` 表格新增一列专门填四拍标签，或把场面展开也注入 `world` / `volume` 任务包**：最强理由是结构更显眼。不采用：增列会破坏既有 3 列表与 `check-outline-contract.js` 契约，而把场内四拍塞进世界观/卷纲规划会污染高层规划上下文并诱发提前细化；仅在 `outline`（≤2 场）与正文写手（1 场）注入最贴合使用时机。
- **跨题材主对标连同 `核心场面信息展开` 一并隔离**：最强理由是与文风切片隔离规则保持一律禁用。不采用：四拍推进顺序属于跨题材可复用的结构拍子而非文风措辞，保留它同时仍严格隔离原文切片与节奏数值，既防串味又不浪费跨题材结构参考。

## Consequences

- **收益**：
  - 长短篇重场信息展开与长篇跨单元期待交接从拆文模板、校验脚本、召回脚本到规划/写手手册全链路打通，同时用轻松过渡章/普通节豁免与 >4 行告警防注水膨胀。
  - 全部历史拆文库（`demo/拆文库/` 与 11 个真实标杆拆文库）保持 100% 兼容，无空标题、无降级报错。
  - 所有热路径文件通过等量精简实现了余量净增，未上调任何 `doc-budget.json` 预算。
- **代价与注意事项**：
  - 后续若调整 5 列表头文案或「带旧钩进新线 / 爽点余波引新麻烦」口径，需同步更新 `scripts/test-handoff-contracts.py` 与长短篇校验/召回脚本关键字；修改热路径参考文件后仍须经 `scripts/shared-references.py sync` 同步副本。

## Verification

- 补齐 3 份回归测试：`scripts/test-long-analyze-runtime.py`（长短篇校验器缺节/1–3 行/缺列/空表/占位行/>4 行）、`scripts/test-writer-pipeline.py`（`extractBenchmarkSceneProgression`、`extractBenchmarkPlotRecall`、`build_architect_brief` `world`/`volume`/`outline` 与期待交接透传、`recall_short_benchmark` `parseSceneProgression`/`plan`/`opening|mid|climax`/跨题材/旧库静默）、`scripts/test-handoff-contracts.py`（长短篇 5 列表头与 #228 期待交接跨文件契约及负例）。
- 经 `scripts/shared-references.py sync` 同步后，全量通过 `lint-repo.py`（4 套件）、`check-doc-budget.mjs`、`check-plugin-packaging.py`、全部 `scripts/test-*.py`、`test-outline-contract.js`、`test-phase2-contract.js`、`test-outline-copy.mjs`，以及 `demo/拆文库/` 与 11 个标杆拆文库实测。
