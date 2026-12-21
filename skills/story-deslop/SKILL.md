---
name: story-deslop
version: 1.0.0
description: "网文去AI味与文字精修（默认改稿）。专管表达、场景用笔与AI式局部因果断层，清AI腔与水分，保留作者文风与已定剧情。触发方式：/story-deslop、/去AI味、「去AI味」「这篇太AI了」「网文去AI味」。"
metadata: {"openclaw":{"source":"https://github.com/zenstory-ai/oh-story-claudecode"}}
---
# story-deslop：网文去AI味（文字精修·默认改稿）

**定位**：改「读起来像不像真人写的、顺不顺口、有没有 AI 腔与水分」——清 AI 句式/公文辩证腔/三层同义复述、压水戏、拆概述回现场交锋、整标点排版，**保护已定剧情和结局**。**黄金顺序**：先 `/story-review` 定剧情与逻辑，再 `/story-deslop` 磨文字。

**文风裁决**：先读 [references/style-resolution.md](references/style-resolution.md)，加载本书文风，复用调用方 `style_resolution` 与作者偏好；单独调用时按当前请求与本书文风裁决并传给后续执行者。

## 执行边界

- 未限范围时查表达、用笔、AI 局部因果三层；指定词句、段落或类别时只查指定范围。
- **不越界审大故事**：核心卖点、付费卡点、平台留存、跨章设定一致性、长线伏笔与大纲归 `/story-review`。第三层只修**单场内因 AI 懒惰导致的局部断层/机械解释**（前句拿走下句还在、一句内态度无过渡 180 度翻转、旁白硬盖章代中间动作、机械解释显而易见因果）；遇需改核心事件、决定、胜负、关系走向或补大设定的真剧情硬伤，**不扩写重构方案**，只标一句「此处疑似缺剧情依据，建议先走 `/story-review` 或写作 skill」。
- 可直接修表达、删三层同义复述与冗余、拆概述回现场、补单场承接，同时保护伏笔、人物选择与揭露顺序；**严禁擅自改已有角色名**（套名在立项建卡拦）。不靠加微动作、空镜摆设或硬造冲突制造「真人感」；准确直写情绪、角色盘算与功能停顿均可保留，不套固定句长或删减率。
- 只要求检测时只出诊断不改稿；说「去AI味」「这篇太AI了」按改稿处理。作者报告用白话、原文位置与读感后果，不写检测类别名或脚本字段。
- 长篇（有 `正文/` 与 `追踪/`）涉及剧情/结局修改转 `/story-long-write`「修改第X章」同步追踪；只修表达、用笔与单场承接可直接改，有追踪字段变动再补提交。接收 `/story-review` 结论只取可定位的纯文字/用笔点；独立调用不查不记作者记忆。

## 去味流程

### Phase 1：读原文与三层扫描

主会话按作者与项目约定确定篇幅，未指定时读梗概、正文和章节结构判断。路径用于定位书目录，文件名不决定篇幅。短篇必读 [references/short-deslop.md](references/short-deslop.md)，其规则覆盖表优先于通用默认值。

读取 [references/deslop-guide.md](references/deslop-guide.md)（含表达/用笔/局部因果三层方法与 deslop-guide.md「按检测类别或问题限定范围」）；脚本命中非自明类别时按需查 [references/signal-index.md](references/signal-index.md)，需核对具体词条时再查 [references/banned-words.md](references/banned-words.md)。通读本次正文并按需查相关前文/已定设计，不整读无关全书；资料缺失标明未知。多章时逐章跑完 Phase 1–4 再进下一章。

本地正文先预检（在本 skill 根执行，正文用绝对路径）。下列 `MODE` 换成已判定的 `short`（含独立正文和任意文件名）或 `long`，长短篇分批运行：

```bash
node scripts/check-ai-patterns.js --check --fail-on=review_required --mode=MODE <正文文件...>
```

脚本命中只是线索，零命中不替三层扫描。`review_required` 重点复核（优先改写，确属剧情需要可说明理由保留或登记白名单），`advisory` 回语境判断。文件前 6 行内有 `<!-- 去味:跳过 -->` 时仍照常去味：`review_required` 清零后删该行，未清零则保留并告知作者。

### Phase 2：定位问题与确定改法

逐条记下原文位置、读感损失、所缺依据与最小改法，区分「直接修 / 需设计待授权 / 资料不足」。先定故事成立条件，再调场景用笔，最后修词句；剧情缺口未授权时先修独立可修项，不拿总结句或微动作遮盖因果缺口。仅检测时到此按下方模板交付，改稿时作为 Phase 3 依据。

<!-- author-report -->
```md
## 检查结果
- 表达：{实际问题 / 未发现明显问题 / 本次未检查}
- 用笔：{实际问题 / 未发现明显问题 / 本次未检查}
- 局部因果：{单场局部断层 / 未发现明显问题 / 疑似剧情硬伤（转 `/story-review`）/ 本次未检查}

| 位置与原文 | 读起来有什么问题 | 建议怎样处理 |
|---|---|---|
| {可定位原文} | {具体损失或断点} | {直接改法，或需设计的最小选项与影响} |

{资料不足写清无法核实什么；无则省略。}
```

### Phase 3：按授权改稿

> 宿主与版本：只查当前宿主的 `narrative-writer`：Claude `.claude/agents/{agent}.md`（`subagent_type`）、OpenCode `.opencode/agents/{agent}.md`（`subagent` 的 `agent`）、Codex `.codex/agents/{agent}.toml`（`agent_type`）、Antigravity `.agents/agents/agent-name/agent.md`（`invoke_subagent` + `TypeName`）、ZCode 插件注册角色（`Agent` 按当前 schema）。先读项目根 `.story-deployed` 的 `agents_version`：与 `agents_version: 50` 不一致时照常检查并 spawn，用一句白话提示更新（小于 50 提示跑 `/story-setup` 后新开会话，大于 50 提示先更新插件/仓库、勿旧版降级覆盖）。仅当前宿主角色缺失或不可调用时降级直接改，白话告诉作者「这次由我直接改」，不加技术备注行。

改文件前先备份原文到书内 `.story/work/去味原稿/{YYYYMMDD}_{原文件名}`，供 Phase 4 对照与作者撤回。已在 `narrative-writer` 内或宿主无可用角色时直接改；否则派当前宿主 `narrative-writer` 执行（方法由写手按自身读取表加载，不抄规则正文）：

```text
项目目录：{绝对路径}
任务描述：审查+去AI味
正文文件：{本章/本篇绝对路径}
已读依据：{相关前文、设定与设计路径；缺失写明}
检查范围：{完整三层 / 指定段落、问题或类别}
本次诊断：{表达、用笔、故事实际问题与原文位置}
执行授权：{可直修范围；已授权重写及须保留的事实、结果、揭露时机}
文风路径：{本书文风全文路径；无则写无}
style_resolution：{生效要求及来源、覆盖的默认条款、事实与信息边界}
作者偏好：{调用方已有偏好；无则写无}
篇幅与格式：{长篇/短篇、字数与格式要求；短篇须读 short-deslop.md}
检测模式：{与预检一致的 short 或 long}
检查分工：只做本次语义改稿，不按细纲补情节；父流程负责最终脚本复扫。
返回：按授权直接落改；只回路径、实际修改、未解决项与必要设计方案，不回全文。
```

### Phase 4：回读与文件收尾

对照原稿备份、已定设计与授权通读完整场景，复核事实、选择、因果、情绪承接与详略是否守住、有无引入新套式。落盘后用预检的 `MODE` 复扫：

```bash
node scripts/check-ai-patterns.js --check --fail-on=review_required --mode=MODE <正文文件...>
node scripts/check-degeneration.js --check --fail-on=review_required <正文文件...>
```

- 退出 1 为有 `review_required` 或 `blocking`，退出 2 为命令/文件错。
- 句式与退化 `review_required`（含屏蔽拼音/作者元信息行）优先自然改写，确需保留可说明理由（长篇提交传 `--ack <rule-id>:<理由>`）或登记白名单；退化 `blocking`（复读/打转/截断/占位符/粗体残留/工程词）必须重写受损段再核对事实。
- 语义改完且无硬阻断后整理标点（完整去味跑脚本；局部修改只在范围内人工修）：

```bash
node scripts/normalize-punctuation.js --mode=MODE <正文文件...>
```

标点脚本保留引号、系统面板 `【…】`、标准省略号 `……` 与标准破折号 `——`（长短篇均保留标准 `——`，只修畸形破折号/双连字符并删独立分隔线；旁白 `——` 过密交 `check-ai-patterns.js` 复核），默认不改引号（作者明确要求才加 `--quote-mode`）。仅针对新发现问题最多复扫三轮，无新问题即停；脚本不可用时如实说明，不宣称通过。

### Phase 5：交付实际结果

按三层说明实际处理（多章逐章列），有未授权设计缺口时不得称问题已清；只报实核字数与改动，用户要求才另存报告文件。

<!-- author-report -->
```md
## 改稿结果
- 表达：{改了什么；保留了哪些有效写法；未查则写本次未检查}
- 用笔：{压缩/展开处及原因；未查则写本次未检查}
- 局部因果：{已修单场承接与笔误；遇剧情硬伤已标明转 `/story-review` 或写作 skill；未查则写本次未检查}

### 代表性改动
{少量改前/改后对照与读感变化；无修改不列。}

### 尚需处理
{原文位置、缺口、最小选项及后文影响；无则省略。}

{文件模式：给修改路径与 ≤200 字片段，不回全文；零散贴入片段：给改后全文。}
{有备份时：改前原文留在 {备份路径}，想撤回告诉我。}
```

## 流程衔接

长篇剧情级改动转 `/story-long-write`；需继续设计剧情带缺口进 `/story-long-write` 或 `/story-short-write`；完整多视角审稿转 `/story-review`。
