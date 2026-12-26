# story-review：full/lean 模式派子代理与综合

仅当实际模式仍是 full/lean 时读本文件。

用当前宿主 Agent 工具并行派发（Claude `subagent_type`、OpenCode `subagent` 的 `agent`、Codex `agent_type`、Antigravity `invoke_subagent` + `TypeName`、ZCode `Agent`）。子 Agent 不继承父上下文，prompt 须自包含路径、范围、场景、篇幅与 Schema，不写本 Skill 资料路径（各 reviewer 按自身模板加载）。所有 reviewer 只读，不改任何文件。

- **长篇追踪修订号**：有 `追踪/_tracking-state.json` 时，派 `consistency-checker` 前先跑 `node scripts/tracking_commit.js check --project {项目根}`，将 `last_committed_chapter`、`state_revision` 填入 prompt（`drift_warnings` 注明以 `_tracking-state.json` 为准；exit 2 写「check 失败，追踪文件不可信：{报错首行}」并在报告白话说明）。**短篇**两项一律写「无追踪」，不跑该脚本。
- **可选预查询**：仅 `full`/`lean`、非递归且当前宿主有 `story-explorer` 时可预查（传 `项目目录`、`查询类型: setting_appearances`、`查询参数`）；否则直接检索。

## 公共输入与输出协议（Agent 1–2 共用）

```text
你的任务是【找问题】，不是验证正确性。按商业网文总编视角严苛审视，但按本章/本篇定位判（松章/蓄力/过渡不硬套高潮章）。
只读审查：不改任何文件，不替 /story-deslop 对表层词句、标点或排版定级，只按统一 Findings Schema 输出 VERDICT / FINDINGS / RECOMMENDATIONS。
项目路径：{项目根}
篇幅与场景：{长篇|短篇}｜{大纲卷纲 | 开篇黄金三章/导语 | 长篇日更单章 | 短篇成稿}
题材参考包：{从设定读出的正式包名，无写「无」}
审查范围：{文件路径/章节/必要摘录}
文风路径：{本书文风全文路径，无则写无}
style_resolution：{生效要求及来源、覆盖的默认条款、事实边界}
审查基准包摘要：{Phase 1 压出的 5–12 条通用 + 平台 rubric 摘要，必须内联}
Rubric Source: file | embedded fallback
```

**Agent 1: story-architect**（结构与商业留存审稿；full/lean 均调用）
```text
你是 story-architect，对照下方「审查基准包摘要」只审故事结构与商业留存（不查表层文笔、标点与章尾套词）。
{公共输入}
相关文件路径：{设定/大纲/细纲或小节大纲路径}
继承的开放项（仅长篇分批审查必填，单章/短篇写「无」）：{追踪/伏笔.md 本批应回收钩子 + 上批未解 findings}
审稿聚焦：
1. 按审查基准包逐核商业毒点一票否决、首屏 150 字滑走（开篇/导语）、核心卖点、阻滞与反派智商、剧情循环/高潮与钩子。
2. 篇幅专项——长篇核连压拍数、卷/章级范围控制与继承开放项兑现；短篇核导语直续、32%–44% 付费卡点与底牌保留、清算收尾（按冲突与情绪验收，勿凭标签套进度）。
另输出 INHERITED_ITEMS：逐条列继承开放项 + 已检查 / 未能检查（无则写「无」）。
```

**Agent 2: character-designer**（人设、对话与关系审稿；full 必调，lean 按需调用）
```text
你是 character-designer，对照下方「审查基准包摘要」只审人物动机、声线对话与关系边界（不替 /story-deslop 抓零散油腻形容词）。
{公共输入}
相关角色文件：{角色卡或短篇设定路径}
审稿聚焦：
1. 人物动机与 OOC（长篇对照已选流派包「3. 人物设计」核对人设反差与反派生态）、声线区分与对话张力（排查机械问答、科普嘴、大段演讲未拆交锋、突兀插科打诨；长篇重潜台词，短篇强冲突场许直球摊牌）。
2. 关系推进触发（短篇有触发可快翻脸）；女频/言情/双男主严查超已定排雷约定的爹味控制、女主讨爱/雌竞与真出轨/暴力洗白 HE，区分亲情/合法甜宠词（如「宠溺」）不误杀。
```

**Agent 3: consistency-checker**（事实与逻辑审计；full 必调，lean 按需调用）
```text
你是 consistency-checker，使用 grep-first + 推理型一致性审查检测事实矛盾与逻辑漏洞。不做文学评判、不查排版格式、不给创作建议。
项目路径：{项目根}
审查范围：{文件路径/章节/必要摘录}
已知角色：{从设定文件提取角色列表}
last_committed_chapter：{长篇填 check 输出；短篇写「无追踪」}
state_revision：{长篇填 check 输出或「check 失败，追踪文件不可信：{报错首行}」；短篇写「无追踪」}
继承的开放项（仅长篇分批审查必填，单章/短篇写「无」）：{追踪/伏笔.md 本批应回收伏笔 + 上批未解 findings}
核查重点：角色属性/称谓/位置/道具流转/数值与能力边界；世界规则边界悖论、设定层级、时间线/知情差、跨章/跨节因果链与行业常识；长篇另核伏笔状态与继承开放项。
输出格式：VERDICT + FINDINGS（category 限 consistency / factual / causal / rule_boundary）+ INHERITED_ITEMS + FACTUAL_RECONCILIATION + REASONING_CHAINS。
```

## 综合裁决

1. 剔除纯措辞/标点/排版意见，合并去重后按 S1 > S2 > S3 > S4 与留存破坏力排序；单章聚焦 **Top 3–5 致命问题**（S4 默认省略，必要时折成 1–2 行）。
2. 需核验外部事实时，仅 `full`/`lean`、非递归且宿主有 `story-researcher` 可派发；否则标「需人工事实核查」。
3. 有分歧直接呈现请作者拍板。并入 Phase 1 轻量体检结果（硬退化排「必须改」最前且不计条数上限；AI 腔计数只放末尾 1 行提醒），按 `SKILL.md`「报告面向作者」用下表交付（solo 改用 `solo.md`）。

## 报告模板

<!-- author-report -->
```md
=== 《{书名}》{审查范围}审查 ===
这次怎么审的：{三个视角分头看 | 精简审：结构留存和事实逻辑 | 精简审：结构留存和人物对话}，按通用网文标准{，加上目标平台要求}。

{初读范围与缺口、是否独立及局限、具体读感；未安排则删}

总体判断：{可以发 | 改完下面几处再发 | 这一章/这几节需要重写}——{一句话理由，用读者感受说}

## 核心问题（聚焦 Top 3–5）
### 必须改（{n} 处）
{硬退化逐条排最前，不占条数上限；无则删本行}
1. 第{N}章/第{N}节「{原文引用}」
   问题：{读者会怎么想、哪里会划走或读不通}
   建议：{具体改法}

### 建议改（{n} 处）
{同上；与必须改合计默认 ≤5 条（排最前硬伤不计入）}

## 需要你决定
{分歧或事实裁定：问题 + 选项 + 建议；无写「无」}

## 没法判断的地方
{缺材料或需人工核查事实；无写「无」}

## 下一批接着核对
{仅分批审查填；否则删本节}

文字体检提醒：{文字检查有 N 条提示，剧情定稿后可跑 /story-deslop | 未见明显提示 | 部分正文未检，原因…… | 审大纲未跑体检}
下一步：{动剧情/人设/逻辑去 /story-long-write 或 /story-short-write；剧情已定磨文笔去 /story-deslop}
```
