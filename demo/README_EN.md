# demo — real output samples

[中文](README.md)

Real output from the skills, browsable as files.

> **Provenance**: *曾将爱意私藏* and *让你管账号，你高燃混剪炸全网* are this project author's own
> published works, so both the source text and the deconstruction are included here.
> *Coiling Dragon* (《盘龙》) is a Qidian classic used only as **input** for deconstruction —
> this directory holds our generated analysis, not the original prose.
>
> In every case the skills' **output** is the deconstruction report, plot-node list, technique notes,
> character/plot/setting files and tracking state.

## Cover generation example
![Cover example — Sword Dao Supreme](封面-剑道独尊.png)


## Deconstruction demo — Coiling Dragon
Historical output from `/story-long-analyze` on the first 23 chapters of *Coiling Dragon*, preserving the files and structure of that run:

```
demo/拆文库/盘龙/
├── 概要.md              # Novel overview + chapter index
├── 拆文报告.md           # 5-dimension scoring + pacing analysis + takeaways
├── 文风.md              # Benchmark voice: sentence rhythm, punctuation, dialogue subtext, emotion pacing
├── 章节/
│   ├── 第1章_深度拆解.md … 第3章_深度拆解.md  # One deep analysis per Golden-3 chapter
│   └── 第1章_摘要.md … 第23章_摘要.md          # One summary file per chapter
├── 角色/
│   ├── 林雷.md           # Protagonist full profile
│   ├── 霍格.md           # Core supporting
│   ├── 希尔曼.md         # Core supporting
│   ├── 希里.md           # Functional character
│   ├── 德林柯沃特.md      # Core supporting
│   ├── 沃顿.md           # Functional character
│   └── 角色关系.md        # Relationship network
├── 剧情/
│   ├── 故事线.md          # Framework + 4 plotlines + 2 storylines
│   ├── 强者过境与魔法启蒙.md etc.  # Five scene-level plot units
│   ├── 节奏.md            # Pacing + key-info progression + emotional trigger eruption rhythm
│   └── 情绪模块.md        # Reader needs + emotional engine + reusable writing modules
└── 设定/
    ├── 世界观/
    │   ├── 背景设定.md    # Core rules + special settings
    │   ├── 力量体系.md    # Battle qi + magic + ranks
    │   ├── 地理.md        # Andaluxia + Yulan Continent
    │   └── 金手指.md      # Panlong Ring + Delin Cowort
    └── 势力/
        └── 巴鲁克家族.md  # Baluk family (dragon-blood lineage)
```

Long-form deconstruction produces style, rhythm and emotion-module references. The current writing workflow reads relevant material from `对标/{书名}/`; the book’s own style takes priority, benchmark style fills unspecified dimensions, and the book’s outline owns the plot.


## Deconstruction demo — Once I Hid My Love (曾将爱意私藏, short-form)
`/story-short-analyze` deconstructing the short story 《曾将爱意私藏》 (~8,500 chars, win-back / "faked-death" genre):

```
demo/拆文库/曾将爱意私藏/
├── 原文/原文.txt        # Source backup
├── 拆文报告.md          # Story core + 5-dim scores + 6-facet payoff + cognitive reversal + 9-layer resonance
├── 情节节点.md          # 54 plot points (source quotes + emotion markers −9~+9)
├── 写作手法.md          # POV / dialogue / info-gap / object-hook — 11 techniques
└── _meta.json           # structure_counts (deconstruction acceptance counts)
```

Short-form deconstruction outputs `拆文报告 / 情节节点 / 写作手法`; downstream `/story-short-write` writes a new same-genre story from them.


## Import demo — 让你管账号，你高燃混剪炸全网 (long-form continuation project)
Run `/story-setup` first, then use `/story-import` to reverse-build the author's already-published first 20 chapters (~37k Chinese chars) into a continuation-ready writing project. Continue with `/story-long-write 日更` or `/story-long-write 写第21章`:

```
demo/长篇/让你管账号，你高燃混剪炸全网/
├── 正文/        Chapters 001–020 (published source text)
├── 大纲/        大纲.md · 卷纲_第1卷.md · 细纲_第001–020章.md (one file per chapter)
├── 设定/        角色/ (6 character files) · 世界观/{background · cheat-system}
│                关系.md · 题材定位.md · 文风.md
└── 追踪/        _tracking-state.json · 上下文.md · 伏笔.md · 逐章记录/
                 角色状态/{角色名}.md · 时间线/{作者真相.md · 读者已知.md}
```

Per-chapter extraction (events / characters / settings / foreshadowing / timeline) is turned into a continuation project, so the author can pick up directly at chapter 21.

## Published continuation artifacts

| Path | What it is |
|---|---|
| [`长篇/…/正文/第022章_他没回来.md`](长篇/让你管账号，你高燃混剪炸全网/正文/第022章_他没回来.md) | Chapter 22, continued under v0.13.1 by Antigravity CLI (Gemini 4 Neon High) running `/story-long-write 写第22章` (2,308 / target 2,300 chars, `storyctl.js chapter check` 0 hits; recorded in the updated README demo video) |
| [`长篇/…/大纲/细纲_第022章.md`](长篇/让你管账号，你高燃混剪炸全网/大纲/细纲_第022章.md) · [`设定/角色/韩树生.md`](长篇/让你管账号，你高燃混剪炸全网/设定/角色/韩树生.md) · [`追踪/逐章记录/第022章.md`](长篇/让你管账号，你高燃混剪炸全网/追踪/逐章记录/第022章.md) | Current plain-language 3-column chapter outline (with scene breakdown & timeline math, 0 blocking findings), new character card, and chapter-22 tracking record |
| [`长篇/…/正文/第021章_离别怎么会开花.md`](长篇/让你管账号，你高燃混剪炸全网/正文/第021章_离别怎么会开花.md) · [`大纲/细纲_第021章.md`](长篇/让你管账号，你高燃混剪炸全网/大纲/细纲_第021章.md) · [`设定/角色/谭守义.md`](长篇/让你管账号，你高燃混剪炸全网/设定/角色/谭守义.md) | Earlier real-session Chapter 21 (2,068 chars; paragraphs merged afterwards and re-synced via revision commit) and Tan Shouyi's character card |
| [`长篇/…/.deslop-whitelist`](长篇/让你管账号，你高燃混剪炸全网/.deslop-whitelist) · [`设定/角色/陆振国.md`](长篇/让你管账号，你高燃混剪炸全网/设定/角色/陆振国.md) · [`大纲/卷纲_第1卷.md`](长篇/让你管账号，你高燃混剪炸全网/大纲/卷纲_第1卷.md) · [`设定/关系.md`](长篇/让你管账号，你高燃混剪炸全网/设定/关系.md) | Book-local style whitelist plus the character card, volume outline, and relationship updates from the author's ruling on the military-affairs influencer |
| [`去AI味对照/`](去AI味对照/README_EN.md) | Real scan output from the `/story-deslop` checker: 7 findings (2 `review_required` / 5 `advisory`) on an AI-flavored sample vs zero on the clean rewrite |

> `追踪/` was advanced to chapter 22 by the skill itself in that real session through `storyctl.js chapter commit`
> (`state_revision` 2 → 3); every derived view is re-rendered from `_tracking-state.json` (`tracking_commit.js check` zero warnings). `.deslop-whitelist` was also
> registered by the skill after reading `设定/文风.md`.