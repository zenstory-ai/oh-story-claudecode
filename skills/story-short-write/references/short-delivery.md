# 短篇 Phase 4：快检、短篇去味与交付

> 仅在短篇正文写完进入终检、去味与交付时读取；Phase 1–3 不预加载本文件。

1. **写后自检（必核 4 项）**：有对标跑 `recall_short_benchmark.js --stage revise --project {短篇目录}` 核数据与避坑，再跑 `node {skill 根}/scripts/slice-genre-pack.js --stage audit --project {短篇目录}` 逐条排雷本篇流派包「（四）常见毒点」；自查导语兑现并核 3 项（可派 `consistency-checker`）：
   - ① 跨节伏笔、时间线天数与道具账目闭环（**高潮掀牌要用的外援、实证或反杀底牌须在中段提前落地具体准备动作，绝不临场空降，亮证前别让反派无端先慌**）；
   - ② 人物在场、视角与口供一致（禁中途硬切反派视角、不在场不凭空知情）；
   - ③ 地域、时代与行业常识不穿帮（不熟专业写日常博弈，禁硬编）。
2. **短篇去味**：只砍①公文/长段说教腔②鸡汤与电影旁白抒情尾③没用的材质穿搭环境摆设与油腻氛围词④纯动作碎句与复述⑤工程词。**放行**直写情绪反应（`脸色一变/心口一沉`）、剧透、围观、吐槽与自然 `！`/`？`。`.deslop-whitelist`（一行一句，上行 `# 来源：…`）**只记作者明确写法，禁自行放行**。
3. **短篇模式验收**（脚本位于 `{skill 根}/scripts/`）：依次跑：
   - `node …/normalize-punctuation.js --mode=short {短篇目录}/正文.md`（盐言混用加 `--quote-mode=yan`，其余加 `--quote-mode=curly`）
   - `node …/check-ai-patterns.js --mode=short --check --fail-on=review_required {短篇目录}/正文.md`
   - `node …/check-degeneration.js --check --fail-on=blocking {短篇目录}/正文.md`
   - `node …/check-outline-copy.js --outline {短篇目录}/小节大纲.md {短篇目录}/正文.md`（须原样呼应的句子记大纲末 `原样出现的原话：` 下，逐行缩进）
   - `node …/check-delivery-contract.js --json --min-chars {MIN} --max-chars {MAX} --sections {N} {短篇目录}`
   硬错（exit 1）最多修 2 轮，仍不过停告作者；exit 2 或未跑成不得声称通过；正文禁留 `<!-- 自检 -->`。
4. **白话交付**：只报字数、节数、亮点与下步，禁提脚本名与编号。
