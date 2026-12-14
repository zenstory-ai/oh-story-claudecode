# Agent Note: 全题材包扩容至 62 份（38 长篇 + 24 短篇）与主流赛道精修对齐

Status: implemented

## Problem

原有 36 份题材包（22 长篇 + 14 短篇）在覆盖主流网文平台（起点、番茄、七猫、晋江、知乎盐言、黑岩、点众）高频榜单时，存在明显的主流热门题材并包过宽问题：

1. **长篇大包混载差异巨大的主流子流派**：例如 `都市日常神豪.md` 同时兼载战神赘婿/神医修真、男频华娱文娱与学霸科研黑科技；`历史架空权谋.md` 同时兼载历史天幕盘点与抗战谍战军事；`西幻游戏同人.md` 同时兼载西幻魔法领主与电竞/NBA/足球体育；`悬疑灵异.md` 混载民俗怪谈与现代刑侦法医；`都市高武异能.md` 混载御兽与全民转职；`传统玄幻仙侠.md` 兼载家族宗门长生与诸天万界穿梭；`末世规则科幻.md` 与 `现言脑洞快穿.md` 混载多世界快穿与无限流副本；`青春甜宠文娱.md` 混载校园纯甜与女频娱乐圈影后/满级马甲/团宠萌宝；`古言宅斗重生.md` 与 `豪门虐恋追妻.md` 混载古言穿书吃瓜与都市职场现实婚恋；同时缺少独立的男频重生青春、美食日常经营专包。
2. **短篇核心爆款品类缺少专包**：例如古言情缘（古风甜虐/BE）、职场行业反杀（含医疗律政）、男频历史架空、亲情温情救赎（催泪亲情刀）、男频重生校园、娱乐圈明星、末世重生求生、都市玄学奇幻、男频玄幻高武与规则民俗怪谈此前只能退回 `世情打脸.md`、`仙侠奇幻末世.md`、`悬疑.md`、`男频都市反杀.md` 或兜底 `通用短篇.md`，难以精准交付各自独特的节奏、卡点与爽虐结构。

## Decision

1. **聚焦主流高频赛道，扩容至 62 份标准 v5 题材包（38 长篇 + 24 短篇）**：
   - **长篇新增 16 份**（22 → 38）：男频 9 份（`都市高手修真`、`男频重生青春`、`男频文娱华娱`、`爱国科研黑科技`、`御兽全民转职`、`家族宗门修仙`、`历史脑洞天幕`、`抗战谍战军事`、`游戏电竞体育`）；女频 3 份（`古言脑洞穿书`、`女频马甲星光`、`职场婚恋现实`）；双频 4 份（`美食日常经营`、`诸天万界穿梭`、`刑侦探案悬疑`、`快穿无限流`）。
   - **短篇新增 10 份**（14 → 24）：`古言情缘`、`职场行业反杀`、`男频历史架空`、`亲情温情救赎`、`男频重生校园`、`娱乐圈明星`、`末世重生求生`、`都市玄学奇幻`、`男频玄幻高武`、`规则民俗怪谈`。
   - 全部 26 份新包严格遵循 v5 五段标准结构（`1. 故事线设计` 至 `5. 案例片段`），并经逐包深修打磨（强化开篇/卡点/具体道具与同场景 ❌/✅ 改写、清零套话与黑话、核验 Section 5 逐行原样语料切片），长篇单包控制在 4,900–5,450 非空白字符，短篇单包控制在 4,600–5,150 非空白字符。
2. **裁剪 13 份冷门/小众子包，避免索引膨胀与维护分散**：
   - 经复盘评审，移除了初版 75 包方案中的 13 份冷门或小众专包——长篇 8 份（`鉴宝古玩赌石`、`传统武侠江湖`、`洪荒封神神话`、`星际机甲克苏鲁`、`双女主`、`民国言情`、`兽世女尊医妃`、`女频衍生同人`）与短篇 5 份（`古今互通投喂`、`双女主`、`民国旧影`、`动物非人视角`、`科幻脑洞循环`）——将其对应别名完整保留在原有父包或兜底包中（如 `上古洪荒`/`传统武侠` 归 `传统玄幻仙侠.md`、`星际向哨`/`女频科幻` 归 `女频末世天灾囤货.md`、`星际机甲`/`科幻未来` 归 `末世规则科幻.md`、`民国旧影`/`督军府宅斗` 归 `古言宅斗重生.md`、`民国言情`/`军阀言情` 归 `豪门虐恋追妻.md`、`兽世`/`远古大陆` 归 `幻想言情仙侠.md`；短篇 `动物主角`/`非人视角` 归 `仙侠奇幻末世.md`，`双女主`/`民国旧影`/`器物视角`/`萌宠` 归 `通用短篇.md`），并同步清理所有父包与新包的 `>` 交叉引用，杜绝死链。
3. **跨 Skill 路由、同步、预算与测试全链路接线**：
   - **共享引用同步**：将 16 份新长篇流派包登记进 `scripts/shared-references.json` 的 `long-genre-styles` 树组（共 38 份）并同步至 `skills/story-setup/references/agent-references/genre-styles/`。
   - **长篇路由与入口**：更新 `skills/story-long-write/scripts/build_writer_prompt.js` 的 `MALE_GENRE_CARDS`（20）、`FEMALE_GENRE_CARDS`（11）、`DUAL_CHANNEL_GENRE_CARDS`（5）；更新 `skills/story-long-write/SKILL.md`（采用目录前缀精简索引写法，反降 ~500 字符）与 `skills/story-setup/references/agent-references/agent-reference-profiles.md`（38 份索引链接）。
   - **短篇路由与拆文校验四方对齐**：同步更新 `skills/story-short-write/SKILL.md`（24 流派与情绪映射表）、`skills/story-short-write/references/benchmark-recall.md`（24 包对表）、`skills/story-short-write/scripts/recall_short_benchmark.js`（`GENRE_DETECTED_MAP`）、`skills/story-short-analyze/scripts/validate-short-output.js`（`VALID_GENRES` 24 类枚举）、`skills/story-short-analyze/references/analysis-short-genres.md`（23+兜底路由表）及 `skills/story-import/references/structure-mapping-short.md`。
   - **热路径预算治理**：将全部 26 份新包登记进 `scripts/doc-budget.json`（含短篇全流程的 24 互斥分支与 `stacking.slots[0]`），保持长篇全部路径继续钉住当前最重长篇包 `悬疑灵异.md`（5,769 字）；收紧 `story-long-write/SKILL.md` 预算，显式调增 `story-short-write/SKILL.md`、`benchmark-recall.md`、`短篇拆文 Stage 2–3` 与 `story-architect 无任务包`，全部非豁免路径仍远低于 35K 硬上限。
   - **回归测试与发布清单**：更新 `scripts/test-writer-pipeline.py`（38/24 计数、拆分路由与保留父包路由回归）与 `scripts/test-phase2-contract.js`（24 短篇包切片回归）；更新 `.clawhub/publish.json` 受影响公开 skill 的 patch 版本、`story` 依赖版本与 `packageDigest` 锁。

## Alternatives considered

- **一步扩满 75 份（保留全部 13 份冷门/小众子包）**：最强理由是榜单长尾题材都能拥有独立专包。不用：冷门或小众题材在日常开书与短篇创作中触发频次低，强行单列不仅增加 `SKILL.md`、`agent-reference-profiles.md` 与 `analysis-short-genres.md` 的常驻上下文开销，也拉高跨包别名路由复杂度与后续维护成本；把这些冷门赛道回收到成熟父包或兜底包，把精力集中打磨 26 份主流高转化新包，投入产出比与正稿质量都明显更高。
- **继续在原有 36 个大包内部加挂主流子流派章节**：最强理由是不用维护 62 份文件与更长的路由索引。不用：单个大包既受 5.5K 非空白字符预算约束，装不下差异悬殊的主流子流派剧情库与示范切片，又会在写正文时把不相关子流派（如都市日常神豪混入战神赘婿或华娱导演规则）混进模型上下文，稀释风格纯度。
- **把 38 份长篇索引按完整 `references/genre-styles/<名>.md` 逐一平铺进 `story-long-write/SKILL.md`**：最强理由是每项看起来都是显式相对路径。不用：`lint-repo.py` 的可达性检查对目录路径 `references/genre-styles/` 原生递归覆盖全部子文件，重复 38 遍目录前缀会白耗大量热路径预算；改用与 `story-short-write/SKILL.md` 一致的目录前缀写法既满足静态可达性又省出约 500 字符。

## Consequences

- **收益**：
  - 长短篇主流商业网文高频赛道从 36 类精扩至 62 类（38 长篇 + 24 短篇），同时 26 份新包全部经过深修打磨与逐行真语料切片核验，兼顾覆盖广度与单包质量。
  - 按书/按篇互斥读取单包机制与切片器保持不变，写作热路径上下文开销显著低于 75 包方案且全部远低于 35K 硬上限（短篇全流程最坏叠加 ~15.1K，短篇拆文 Stage 2–3 最坏叠加 ~17.1K）。
- **代价与注意事项**：
  - `story-short-write/SKILL.md`、`benchmark-recall.md` 与 `analysis-short-genres.md` 因列出 24 流派目录略微增加了常驻开销，已在 `doc-budget.json` 显式登记。
  - 后续若新增或改名短篇流派，须同步维护 `VALID_GENRES`、`GENRE_DETECTED_MAP`、`benchmark-recall.md`、`analysis-short-genres.md` 与 `genre-styles/` 五方对齐（由 `test-handoff-contracts.py` 守卫）。
