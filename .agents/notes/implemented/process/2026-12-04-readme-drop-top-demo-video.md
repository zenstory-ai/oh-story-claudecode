# Agent Note: 暂不放 README 顶部视频，保留真实运行产物与工作台截图

Status: implemented

Related: [README 顶部的演示是真实录屏，仓库 demo 跟着视频走](2026-09-18-readme-demo-is-real-recording.md)

## Problem

README 顶部原本嵌入了一段录制于 v0.7.10 的演示视频（`user-attachments`），展示的是旧版 Python 脚本与第 21 章流程。到 v0.13.1 时，运行时已统一为 Node.js 18+（`storyctl.js`、`tracking_commit.js`）、细纲与工作台均有升级，旧视频已经与当前产品漂移。本次用 Antigravity CLI（`agy` · Gemini 4 Neon）重新跑通第 22 章并剪辑了一版新视频，但视觉呈现尚未达到预期；如果把旧视频继续挂在首屏会误导读者，把不满意的新视频硬放上去同样拉低第一印象。

## Decision

- `README.md` 与 `README_EN.md` **暂不放置顶部演示视频**：移除 `user-attachments` 视频链接以及正文里对「顶部视频 / 录屏视频」的引用，首屏保持干净的 Masthead + 核心卖点。
- **保留「README 数字与 `demo/` 全部来自同一次真实运行」的核心不变量**：`demo/长篇/让你管账号，你高燃混剪炸全网` 同步了 v0.13.1 下用 Antigravity CLI（`agy` · Gemini 4 Neon）真实执行 `/story-long-write 写第22章` 的完整产物（第 22 章细纲、2308 字正文、新建角色卡 `韩树生.md`、`state_revision` 2 → 3 的追踪回写与重生成视图）以及 v0.13.1 本地工作台真实截屏 `demo/story-dashboard.png`，README 中的指标、回写 diff 与可点击文件链接一一对应。
- 后续若重新制作出达到视觉标准的演示视频，再另起提交挂回 README 顶部，不把半成品视频留在首屏。

## Alternatives considered

- **继续保留 v0.7.10 旧视频**——最强理由：首屏仍有动态画面，不用改动顶部布局。否：旧视频里出现的命令、字数与章节都已与 v0.13.1 及仓库 `demo/` 脱节，读者点进示例会发现对不上，违背「展示即真实产出」的原则。
- **直接上线本次剪辑的新视频**——最强理由：与第 22 章实跑产物和 v0.13.1 版本完全同步，省去二次重制成本。否：当前成片的视觉观感未达预期，首屏第一印象比「有视频」更重要。
- **改用静态 GIF 或多张终端截图替代顶部视频**——最强理由：首屏有可视化锚点，又不依赖 `user-attachments`。否：大体积 GIF 会随 `npx skills add` 整库克隆，且 README 正文已有实跑摘要、追踪 diff 与工作台截屏，无需在顶部重复堆图。

## Consequences

- **收益**：消除旧视频与 v0.13.1 的版本漂移，避免不满意的视频拉低首屏观感；同时保持 README 与 `demo/` 产物、检查结果 100% 实跑互证。
- **代价**：README 顶部暂时没有动态演示视频，首次来访的读者需要下滑到「看看实际效果」通过文字摘要、追踪 diff、可点击 `demo/` 文件和工作台截图了解运行形态。

## Verification

- `README.md` / `README_EN.md` 及 `demo/README.md` / `demo/README_EN.md` 均已移除 `user-attachments` 链接与顶部视频措辞，中英文 1:1 对应，相对链接检查 0 断链。
- `node skills/story-long-write/scripts/tracking_commit.js check --strict --project "demo/长篇/让你管账号，你高燃混剪炸全网"` 返回 `last_committed_chapter: 22, state_revision: 3, warnings: [], drift_warnings: []`。
- `python3 scripts/lint-repo.py`、`node scripts/check-doc-budget.mjs`、`python3 scripts/test-storyctl.py`、`python3 scripts/test-tracking-commit.py`、`python3 scripts/test-long-analyze-runtime.py`、`node --test tests/dashboard-server.test.mjs` 全部通过。
