# How it works: agents, hooks and project structure

[中文](architecture.md)

Oh Story splits long-form writing into three layers: the file system as memory, specialist agents, and automated gates. The overview is in [What it is](../README_EN.md#what-it-is).

## Agent System

Writing skills call seven specialist agents as needed, falling back to the current session when your coding agent has not registered them. The models below are Claude Code defaults; other coding agents use their adapter settings:

| Agent | Model | Role |
|:------|:------|:-----|
| **story-architect** | Opus | Story architecture — genre positioning, outline structure, hook/twist design, emotion arcs |
| **character-designer** | Sonnet | Character design — profiles, voice, motivation chains, dialogue writing |
| **narrative-writer** | Opus | Narrative writer — prose writing, de-AI-ify, format compliance |
| **consistency-checker** | Sonnet | Consistency check — fact conflict scanning, foreshadowing tracking, S1-S4 grading reports |
| **story-researcher** | Sonnet | Research — CDP search + full-text extraction, multi-source cross-verification, structured reference files |
| **story-explorer** | Haiku | Story query — read-only character/foreshadowing/setting/progress lookup, quick context loading |
| **chapter-extractor** | Haiku | Chapter extraction and legacy-asset cleanup — chapter facts, per-chapter plot points, and cross-chapter plot arcs |

Agents read relevant character, dialogue and twist references as needed. Unread files do not enter the context.

## Automation Hooks

`/story-setup` deploys a unified Node.js 18+ hook runtime for Claude Code (`run-story-hook.sh` + `story_hook_cli.js` + `story_hook_core.js`, shared across Codex, OpenCode, ZCode, and Antigravity), covering 8 events:

| Event | Trigger | Function |
|:------|:--------|:---------|
| `session-start` | Session start | Display branch, progress snapshot, deconstruction status, and deployment checks |
| `detect-story-gaps` | Session start | Detect setting gaps, missing outlines, foreshadowing breaks, and continuity drift |
| `session-end` | Session end | Optionally log session end to `追踪/session-log.txt` (when `STORY_SESSION_LOG=1`) |
| `pre-compact` | Before context compaction | Save progress snapshot path and line-count summary |
| `post-compact` | After context compaction | Prompt to read progress snapshot for context recovery |
| `pre-tool-commit-advisory` | git commit | Check hardcoded attributes and setting required fields (warning only, non-blocking) |
| `pre-tool-prose-guard` | Before writing prose (Bash/Write/Edit) | Hard-blocks prose writes on unexpanded shell variables, missing/empty (<30-char) single-chapter or range outlines (`细纲_第XXX章.md` / `细纲_第A-B章*.md`), missing `小节大纲.md`, or missing/corrupt `_tracking-state.json`; prior-chapter toxic phrasing, uncommitted chapter gaps, and manual `上下文.md` status edits emit non-blocking pre-write advisories |
| `post-tool-prose-check` | After writing prose (Write/Edit) | Lightly scan for truncation, leaked workflow terms, and deterministic AI phrasing (advisory; writing short-form `正文.md` automatically switches to short-form soft-advisory mode for style-only findings while still flagging hard truncation/degeneration signals; word count is measured by the writing workflow before delivery) |

## Project File Structure

The project keeps settings, outlines, prose, and tracking in separate files. Each chapter loads only the records it needs and commits the changes that actually happened, so continuity does not depend on an ever-growing chat history.

Only `story-long-write` and `story-short-write` manage and query author memory. `story` routes related requests; de-AI-ifying and review use the style requirements passed by the writing workflow.

Author memory stays separate from any one book's continuity tracking and lives in two stores so preferences travel with the book: the workspace `.story/作者记忆/` holds global, genre, and workflow preferences (`AP` ids), and each book directory's `.story/作者记忆/` holds only that book's preferences (`BP` ids). Both share the same layout:

```text
.story/作者记忆/
├── _author-memory-state.json  # Single source of truth
├── 作者画像.md               # Confirmed preferences used in creation
└── 变更记录.md               # Auditable replacement and withdrawal history
```

Only preferences the author states explicitly are recorded; nothing is inferred from repeated edits or finished drafts.

**Long-form:** the English directory labels below explain their roles. Actual project paths use the Chinese names shown in the [Chinese structure](architecture.md#项目文件结构).

```
{Book Title}/
├── Settings/
│   ├── World/              # Background, power systems, etc. — one file per topic
│   ├── Characters/         # One file per character (Shen_Zhi.md, Lu_Yanzhi.md)
│   ├── Factions/           # One file per faction/organization (Tianji_Pavilion.md)
│   ├── Relationships.md    # Character relationship map
│   ├── Book_Synopsis.md    # Full-book synopsis
│   ├── Style.md            # Book-level prose style (optional)
│   └── Genre_Positioning.md # Core trope + benchmark analysis
├── Outline/
│   ├── Outline.md          # Full-book volume-level structure
│   ├── Volume_1.md         # One per volume: volume expectations + plotlines + story units + emotion arc + foreshadowing
│   ├── Chapter_001.md      # Single-chapter or range outline (e.g. Chapter_001-010.md): chapter flow + scene split + plotlines + cast order + beats & hooks
│   └── ...
├── Prose/
│   ├── Chapter_001_Title.md
│   └── ...
├── Benchmark/                # Benchmark reference (structured subdirs synced from deconstruction)
│   └── {Benchmark Book}/
│       ├── Chapters/           # Benchmark chapter summaries & deep dives
│       ├── Characters/         # Structured character profiles (synced from analyze)
│       ├── Plotlines/          # Plot index & core notes (README.md / Storylines.md / Pacing.md / Emotion_Modules.md, synced from analyze)
│       ├── Settings/           # Structured world settings (synced from analyze)
│       ├── Style.md            # Benchmark voice used before daily writing
│       └── Report.md           # Analyze skill output
├── Tracking/                # File-first continuity state
│   ├── _tracking-state.json # Master tracking data (not loaded into prose prompts)
│   ├── Context.md           # Auto-generated continuity card
│   ├── Chapter_Records/     # Per-chapter continuity changes
│   ├── Character_Status/    # Auto-generated snapshot per core character
│   ├── Foreshadowing.md     # Auto-generated current foreshadowing list
│   └── Timeline/            # Auto-generated author-truth and reader-known timelines
├── References/              # story-researcher output
│   └── {topic}.md           # Split by research topic
├── Publish_Fanqie.md        # Platform book-entry metadata from story-publish (optional; actual filename: 发布资料-番茄小说.md)
└── .story/                  # Hidden workspace dir (outline notes 排纲笔记/, author memory, per-chapter work files)
```

**Short-form file structure:**

```
短篇/{Title}/
├── 设定.md                  # Story core, characters, platform tone, and twist design
├── 小节大纲.md              # 8-section structure + emotion curve
├── 正文.md                  # Final draft
└── 对标/                    # If a reference novel exists (synced from deconstruction)
    └── {Book}/
        ├── 拆文报告.md
        ├── 情节节点.md
        └── 写作手法.md
```

The eight-section short-form outline is just an example; the actual section count follows the confirmed design and length target.

**Deconstruction Library & Auto-Recall:** Deconstruction skills save structured outputs under `拆文库/{Book Title}/` at project root—long-form splits characters, plotlines (including `README.md`, `故事线.md`, `节奏.md`, and `情绪模块.md`), settings, and chapters, while short-form outputs `拆文报告.md`, `情节节点.md`, `写作手法.md`, and `_meta.json`. Both pipelines include deterministic validators (`validate_long_output.js` and `validate-short-output.js`) to verify structure and format integrity. Writing skills read from the book's `对标/{书名}/` first and fall back to root `拆文库/`: long-form uses `build_architect_brief.js` and `build_writer_prompt.js` to inject story skeletons, plot chains, emotion modules, pacing, and tone-matched slices per stage, while short-form uses `recall_short_benchmark.js` for benchmark structure and prose-slice recall. The book's own style always takes priority; benchmark style only fills unspecified dimensions.

**`.active-book`:** a text file at project root containing the active book's relative path (for example, `长篇/My Novel`). Hooks and writing skills use it to locate the current project.
