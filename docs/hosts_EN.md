# Coding agent deployment and install troubleshooting

[中文](hosts.md)

Oh Story provides deployment adapters for seven coding agents, plus a generic file-based mode for Web AI and other agents. This page covers deployment conditions, known limits, and install troubleshooting; day-to-day use only needs the [Installation](../README_EN.md#installation) section.

**Runtime prerequisite:** All core scripts (writing, deconstruction, import, review, and publish prep) and the shared hook engine across Claude Code, Codex, OpenCode, Antigravity, and ZCode run on zero-dependency **Node.js 18+** (`node` on `PATH`). Python 3 is optional and only needed if you want long-form deconstruction to render a PNG character-relationship chart (`render_relation_chart.py`).

## Install troubleshooting: Windows errors, environment check, marketplace path
On Windows you may occasionally see an `ENOENT ... mkdir` error while the run still ends with `Done!`. That means a skill was only partially installed. If a whole subdirectory of story-setup's reference bundle is missing, `/story-setup` reports an incomplete reference bundle; other forms of partial install may go unreported. Either way, re-run the same install command to fix it.

To diagnose an installed environment, ask your agent to use story-setup to check your writing environment, or invoke the skill with the `check` argument. It checks the target CLI's deployment checklist and reports next steps without changing the project. Repairs use the existing setup workflow.

This standalone `npx skills` installation path does not use the Claude Code or ZCode marketplace, so the plugin identity change below does not affect it.

## Claude Code

The marketplace remains named `oh-story-skills`, but now contains one `oh-story` bundle. Claude Code discovers all 14 root Skills from that bundle:

```bash
claude plugin marketplace add https://github.com/zenstory-ai/oh-story-claudecode
claude plugin install oh-story@oh-story-skills
```

After installation, use `/oh-story:story-setup` or `/oh-story:story dashboard`. Existing plugin users should follow the [migration guide](../skills/story-setup/UPGRADING.md#插件打包身份迁移v079-同版本修复). This identity migration began with a same-version fix in v0.7.9; users still on the old plugin identities should refresh the marketplace and reinstall explicitly. See the [Claude Code plugin reference](https://code.claude.com/docs/en/plugins-reference) for commands.

Running `/story-setup` (`target_cli=claude-code`) in your writing-project root writes the 7 subagents under `.claude/agents/*.md`, 4 rules under `.claude/rules/*.md`, the unified Node.js 18+ hook runtime `.claude/hooks/{run-story-hook.sh,story_hook_cli.js,story_hook_core.js}`, and `.claude/skills/story-setup/references/agent-references/`, then merges managed blocks into `CLAUDE.md` and `.claude/settings.local.json` (preserving existing user settings and cleaning retired `.sh` hook files on rerun). Open a fresh session so the custom subagents and hooks take effect.

## Antigravity

Run `story-setup` from `/skills` or in natural language; it detects the current coding agent (`target_cli=antigravity`) and only asks when it cannot tell. Inside the current writing project it updates only 14 known `.agents/skills/` directories, 7 known `.agents/agents/agent-name/agent.md` definitions (`agent-name` stands for the actual name), `.agents/rules/oh-story.md`, two `.agents/hooks/` runtime files, and the managed `oh-story` group in `.agents/hooks.json`. Other user Skills, Agents, Rules, Hooks, and hook groups stay untouched, and the deployer never writes `~/.gemini/`. Project Skills use real directories: if `.agents/skills` is already a symlink, setup explains the git-diff impact and asks for explicit approval before migrating, never writing through the link without consent.

Agent generation and hooks both require Node.js 18+ on PATH (Antigravity 2.0's external hook API does not expose `PreCompact` / `PostCompact`; `.agents/rules/oh-story.md` handles post-compaction recovery by instructing the agent to re-read `追踪/上下文.md`). Open a fresh conversation after deployment; for CLI writing, start interactive `agy` from the project directory and confirm `/skills`, `/agents`, and `/hooks` have discovered oh-story before sending a task. **Print mode (`agy -p`) requires `--add-dir "$PWD"`:** tested on agy 1.2.10, passing `--add-dir "$PWD"` loads the workspace `.agents/` (14 skills, 7 agents, and hooks), whereas omitting it loads nothing, triggers fallbacks, and can write ordinary model output under `~/.gemini/antigravity-cli/scratch/`. Check the scratch directory for stray story output after testing.

## Codex

Use it in-place: Codex scans `$REPO_ROOT/.agents/skills` (a symlink to `skills/`) and discovers all 14 skills; invoke via `$story`, `$story-setup`, or `/skills`. On Windows, enable git `core.symlinks=true`; otherwise the symlink breaks and you should use the `$story-setup` deployment below.

After `$story-setup` deploys into a writing project, it creates `.codex/agents/*.toml`, `.codex/hooks.json`, `.codex/hooks/{story_codex_hook.js,story_hook_core.js,run-story-hook.sh,run-story-hook.cmd}`, and `.codex/skills/story-setup/references/agent-references/` (hooks require Node.js 18+ on PATH). Trust the project `.codex/` layer, review and trust the hooks in `/hooks`, and open a fresh Codex session so custom agents load. **Until the hooks are trusted in `/hooks`, Codex skips them (including the outline-before-prose guard)** with no error or notice; `codex exec` in automation can pass `--dangerously-bypass-hook-trust`.

## ZCode

Add this repository in Plugin Management and install `oh-story` to access all 14 Skills/Commands. The marketplace may appear as `oh-story-zcode` (root catalog) or `oh-story-skills` (Claude catalog); pick either one, since both serve the same bundle. For older installs with multiple entries, follow the [migration guide](../skills/story-setup/UPGRADING.md#插件打包身份迁移v079-同版本修复).

With `target_cli=zcode`, `$story-setup` deploys `.zcode/skills/`, `.zcode/commands/`, and `.zcode/hooks/{story_zcode_hook.js,story_hook_core.js}`, then merges `.zcode/config.json` and the root `AGENTS.md` (when running via the `oh-story` plugin, setup intentionally skips adding workspace hook entries to `.zcode/config.json` to avoid double-triggering). Hooks require Node.js 18+ on PATH. Note: ZCode 3.7+ ignores project-level `hooks` in `.zcode/config.json` (`config_project_hooks_ignored`) for security, so runtime pre-write guards and post-write checks require enabling the `oh-story` plugin (or merging `hooks` into user-level `~/.zcode/cli/config.json`).

Current ZCode supports plugin subagents: the `oh-story` plugin registers 7 specialist roles (with `injectAgentsMd: false` so the top-level `AGENTS.md` is not re-injected into subagents), dispatched through the `Agent` tool. Workflows fall back only when a required role or tool is unavailable. Standalone Skills do not register these roles; enable the plugin instead of creating `.zcode/agents/` or writing user-level definitions. After updating the plugin, rerun `$story-setup` to refresh workspace snapshots and old AGENTS instructions, then start a new session. The hook adapter does not register `PreCompact` or `SessionEnd`; `SessionStart` restores context after compaction. See the official [plugin](https://zcode.z.ai/en/docs/plugin) and [subagent](https://zcode.z.ai/en/docs/subagents) documentation.

## OpenCode

Requires **OpenCode 2.x** (`curl -fsSL https://opencode.ai/v2/install | bash` or `npm i -g @opencode/cli`). 1.x cannot load the prose-guard plugin, so story-setup stops and asks you to upgrade; projects deployed under 1.x should re-run story-setup after upgrading. After global install, opencode auto-discovers skills from `~/.claude/skills/`; trigger story-setup with natural language on first use (e.g., "use story-setup to deploy the web novel environment"), which deploys `.opencode/agents/` (7 agents), `.opencode/commands/` (14 commands), `.opencode/plugins/{story-hooks.ts,lib/story_hook_core.js}` (auto-loaded without editing `opencode.json`), `skills/story-setup/references/agent-references/` (kept outside hidden directories for Glob compatibility), `.git/hooks/pre-commit`, and the root `AGENTS.md` (requires Node.js 18+ on PATH). Slash commands load automatically after deployment; if they don't appear, run `opencode reload`. Some hook behaviors differ from Claude Code (for example, no `session-end` event; context and compaction injection run through plugin hooks); see the OpenCode section in [CONTRIBUTING.md](../CONTRIBUTING.md).

## OpenClaw

Current support is skills-only. OpenClaw can discover all 14 skills from workspace `skills/`, `.agents/skills`, `~/.agents/skills`, `~/.openclaw/skills`, or configured extra skill roots. `SKILL.md` files use OpenClaw-compatible single-line `name` / `description` plus single-line JSON `metadata.openclaw`. When `story-setup` targets OpenClaw, it copies the skills into project `skills/` and writes an OpenClaw `AGENTS.md`; agents and hooks are deferred, so outline-before-prose checks run as soft skill rules. If new skills do not appear right away, open a fresh OpenClaw session or wait for the skills watcher to refresh.

## Reasonix

Current support is Skills + a native plugin manifest (Reasonix 2.57+, Manifest v2, `apiVersion: "reasonix.io/plugin/v2"`). Reasonix natively scans project skill roots (`.agents/skills` etc., a symlink to `skills/`) and discovers all 14 skills (`reasonix doctor capabilities` verifies discovery); you can also run `reasonix plugin install <repo> --yes` via the root `reasonix-plugin.json`. When `story-setup` targets `target_cli=reasonix`, it copies the skills into project `skills/` and writes a Reasonix `AGENTS.md` (skipping the `.agents/skills` symlink when coexisting with an Antigravity-managed real directory); hooks and custom agents are deferred, so skills needing specialist agents fall back to solo/direct. If Windows symlinks are disabled, use the native plugin instead.

## Generic Web AI / agent

If your platform can read a GitHub repo or project files, have the agent read `skills/*/SKILL.md` plus the relevant `references/`. For local project copies, run `story-setup` with `target_cli=generic`; it only writes a generic `AGENTS.md` and `skills/`. Without this project's hooks/custom agents, checks run as skill-level soft constraints or solo/direct fallbacks.

**OpenClaw / Reasonix / generic paths need manual cleanup of nested directories:** these three keep their skill copy inside the project's `skills/`, so re-running `/story-setup` executes that project-local copy and the automatic cleanup never reaches them. If the project contains `skills/story-setup/references/agent-references/agent-references/` (possibly nested several levels deep) or `skills/story-setup/skills/`, delete them by hand. To update the skill text itself, reinstall this project and overwrite the 14 skill directories (`browser-cdp` and `story*`) under the project's `skills/` from the new package.

After updating, if a project has already run `/story-setup`, re-run `/story-setup` from the project root to sync hooks / agents / references. Per-version changes are in [CHANGELOG.md](../CHANGELOG.md) and [Releases](https://github.com/zenstory-ai/oh-story-claudecode/releases).

**Multi-agent collaboration needs setup + a fresh session:** the 7 specialist agents (story-architect, narrative-writer, consistency-checker, etc.) are deployed by `/story-setup` into `.claude/agents/`, `.opencode/agents/`, `.codex/agents/*.toml`, or Antigravity `.agents/agents/agent-name/agent.md` (`agent-name` stands for the actual name), while ZCode registers all 7 directly through the `oh-story` plugin. Antigravity calls them with `invoke_subagent` and the matching `TypeName`; if custom subagents are unavailable, each skill reports a solo/direct fallback. Run `/story-review` in the fresh session: if the opening line 「这次怎么审的」 (how this review was done) lists several review perspectives (full or lean review), the agents are registered; if it says 「我一个人审」 (reviewed alone), you are still in the old session or the runtime does not expose them.

**Import and continuation order:** run `/story-setup` from the writing-project root first to deploy hooks, agents, and `AGENTS.md`; start or refresh the session, then run `/story-import` for the existing novel and continue with `/story-long-write 写第N章`, where N is the first chapter after the imported ones (it drafts that chapter's outline first). You can also run `/story-import` directly; if setup is missing, it offers to run setup first or continue with a serial import.

**The writing workflow manages author preferences:** `story-long-write` and `story-short-write` record, confirm, organize, and query author memory as needed. Ask the writing skill directly, or tell `/story` to remember a writing habit and it routes the request to the matching writing skill. In a deployed project, a plain 「记住：……」 follows the writing workflow too instead of going into the coding tool's built-in memory. De-AI-ifying and review use the style requirements passed by the writing workflow.

Author memory has two levels: global, genre, and workflow preferences go to the workspace `.story/作者记忆/` (`AP` entries); preferences for one book go to `.story/作者记忆/` inside that book's directory (`BP` entries) and travel with the book when it is archived or moved. The write counts as successful only when it returns an `Author Memory Receipt`. Normal writing queries only relevant confirmed items; the habit text handed to the writer is capped at 2 KB per query, and anything that does not fit is named back to the author in the chapter report. The full profile and history never go into the prose prompt. This memory stays separate from per-book continuity tracking, and current instructions, book settings, and hard guardrails always take priority.
