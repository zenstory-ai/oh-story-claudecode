# 去味脚本信号语义判断索引

> 谁读：按需查阅参考。`check-ai-patterns.js` 每条提示本身已附具体白话改法；仅当脚本命中非自明类别或需核对 `review_required` 规则边界时读取本文件，常规去味不预加载。

## 脚本提示怎样进入语义判断

脚本仅作线索，`advisory` 非硬门槛；`review_required` 优先改写，确有功能可留或登 `.deslop-whitelist`（加粗项高频 `review_required`，短篇按 `short-deslop.md`）：

| 脚本提示类别 | 语义判断重点 |
|---|---|
| **`not-is-comparison`**、**`reverse-not-is`**、**`negation-parade`**、`negation-pair-tic` | 无靶子否定铺垫；明确纠错/辩解可留 |
| **`voice-contrast`** | 「声音不大…却」；删铺垫写台词分量 |
| **`calm-simile`** | 「平静/平淡得好像/像是…」生造比喻；删比喻写台词或当下判断 |
| **`em-dash`**、`ellipsis-density-tic`、`exclamation-density-tic` | `——` 过密改标点；禁省略号刷屏；`！` 只留给情绪高潮 |
| **`trailer-ending`**、**`trailer-summary`** | 删命运/注定/鸡汤升华；短篇信息差预告留 |
| `formulaic-parallelism`、`quote-emphasis-tic` | 工整栏目与滥加引号是否机械 |
| `cliche-density-tic`、`metaphor-density-tic`、`dramatic-cliche-tic`、`romance-cliche-tic` | 套词/比喻/戏剧/女频油腻词（豁免 `轻笑/低笑`）扎堆 |
| `stock-reaction-tic`、`micro-action-tic`、`action-list-tic`、`short-plastic-reaction-tic`、`idle-prop-decoration-tic` | 微动作、敷衍模板反应与没用的材质穿搭光影摆设只装饰不改局就删 |
| `period-stutter`、`overcompressed-prose-tic`、`low-connective-density-tic`、`staccato-paragraph-tic` | 缺口语因果/抽干内心写成纯动作碎句才改；正常短段不合 |
| `long-paragraph` | 过长按镜头/对话断段 |
| `abstract-summary-tic`、`reasoning-chain-tic`、`dialectic-hedging-tic` | 删推导盖章与「与其说/一方面/换言之」辩证腔，留直白盘算 |
| `system-notice-formality-tic` | 系统提示语气是否贴合设定 |
