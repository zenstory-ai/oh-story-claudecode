# 各编程 Agent 的部署与安装排查

[English](hosts_EN.md)

Oh Story 为 7 款编程 Agent 提供部署适配，另支持 Web AI / 通用文件模式。本页说明各工具的部署条件、已知限制与安装排查；
日常使用只需看 README 的[安装](../README.md#安装)一节。

**运行时前置：** 写作、拆文、导入、审稿、发布准备等核心脚本，以及 Claude Code / Codex / OpenCode / Antigravity / ZCode 五端共享 Hook 均基于零依赖 **Node.js 18+**（需在 `PATH` 中可用 `node`）。Python 3 为可选依赖，仅长篇拆文需要渲染人物关系 PNG 图（`render_relation_chart.py`）时才会用到。

## 安装排查：Windows 报错、环境检查、marketplace 路径

Windows 上偶尔会看到 `ENOENT ... mkdir` 报错但末尾仍显示 `Done!`，这是有技能没装全。story-setup 的参考资料目录整个缺了一块时，跑 `/story-setup` 会提示参考资料包不完整；其它形式的残缺不一定有提示。无论有没有报错，重跑同一条安装命令即可修复。

排查已安装环境时，向 Agent 说「用 story-setup 检查写作环境」，或给 story-setup 传入 `check` 参数。它按目标 CLI 的部署清单检查并给出处理建议；仅检查不会改动项目，需要修复时仍走原来的 setup 流程。

这条 `npx skills` 独立安装路径不经过 Claude Code 或 ZCode marketplace，不受下方插件打包身份调整影响。

## Claude Code

marketplace 名保持 `oh-story-skills`，其中现在只有一个 `oh-story` bundle，由 Claude Code 从仓库根自动发现全部 14 个 Skills：

```bash
claude plugin marketplace add https://github.com/zenstory-ai/oh-story-claudecode
claude plugin install oh-story@oh-story-skills
```

安装后使用 `/oh-story:story-setup`、`/oh-story:story dashboard` 等命令。旧插件用户按[升级指南](../skills/story-setup/UPGRADING.md#插件打包身份迁移v079-同版本修复)迁移；该身份迁移始于 v0.7.9 的同版本修复；仍使用旧插件身份的用户需主动刷新市场并重装。命令详见 [Claude Code 插件参考](https://code.claude.com/docs/en/plugins-reference)。

在写作项目根运行 `/story-setup`（`target_cli=claude-code`）后，会写入 7 个子代理 `.claude/agents/*.md`、4 份规则 `.claude/rules/*.md`、统一 Node.js 18+ Hook 运行时 `.claude/hooks/{run-story-hook.sh,story_hook_cli.js,story_hook_core.js}` 与参考资料 `.claude/skills/story-setup/references/agent-references/`，并按管理块合并 `CLAUDE.md` 与 `.claude/settings.local.json`（保留用户已有配置，重跑时自动清理旧版 `.sh` Hook 残留）。部署后须新开会话让自定义子代理与 Hook 生效。

## Antigravity

先用 `/skills` 或自然语言运行 `story-setup`，它会自动识别当前工具（`target_cli=antigravity`），判断不出时才会问你。部署只在当前写作项目内创建或更新 14 个 `.agents/skills/` 已知目录、7 个 `.agents/agents/agent-name/agent.md` 已知定义（`agent-name` 替换为实际名称）、`.agents/rules/oh-story.md`、两个 `.agents/hooks/` 运行时文件与 `.agents/hooks.json` 的 `oh-story` 管理组；其他用户 Skills、Agents、Rules、Hooks 和 hook groups 原样保留，部署器不会写 `~/.gemini/`。项目内 Skills 使用真实目录；若 `.agents/skills` 已是 symlink，会先说明 git diff 影响并征得明确同意后才迁移，未同意绝不沿链接写入。

Agent 生成与 Hook 均依赖 PATH 中的 Node.js 18+（Antigravity 2.0 外部 Hook API 不提供 `PreCompact` / `PostCompact`，压缩后由 `.agents/rules/oh-story.md` 指引重读 `追踪/上下文.md` 恢复上下文）。部署后新开一个会话，可从项目目录启动交互式 `agy`，确认 `/skills`、`/agents`、`/hooks` 已发现 oh-story 后再发任务。**print 模式（`agy -p`）必须带 `--add-dir "$PWD"`**：实测 agy 1.2.10 带上它会加载工作区 `.agents/`（14 个 skills、7 个 agents 与 hooks），不带则一个都不加载，skill 回退，甚至可能把普通模型输出写到 `~/.gemini/antigravity-cli/scratch/`。测试后检查 scratch 目录没有意外产物。

## Codex

仓库内直接使用：Codex 会扫描 `$REPO_ROOT/.agents/skills`（指向 `skills/` 的 symlink）发现 14 个 skill，用 `$story`、`$story-setup` 或 `/skills` 调用。Windows 上 git 需开启 `core.symlinks=true`，否则 symlink 失效，改走下方 `$story-setup` 部署。

跑 `$story-setup` 部署到写作项目后，会写入 `.codex/agents/*.toml`、`.codex/hooks.json`、`.codex/hooks/{story_codex_hook.js,story_hook_core.js,run-story-hook.sh,run-story-hook.cmd}` 和 `.codex/skills/story-setup/references/agent-references/`（Hook 依赖 PATH 中的 Node.js 18+）。请信任项目 `.codex/` 配置层，在 `/hooks` 里检查并信任 hooks，再新开 Codex 会话让自定义 agents 生效。**在 `/hooks` 信任之前，Codex 会直接跳过这些 hooks（包括写正文前的大纲守卫）**，不报错也不提示；自动化里的 `codex exec` 可加 `--dangerously-bypass-hook-trust`。

## ZCode

在 Plugin Management 中添加本仓库并安装 `oh-story`，即可调用全部 14 个 Skills/Commands。市场名可能显示 `oh-story-zcode`（根 catalog）或 `oh-story-skills`（Claude catalog），任选一个即可，内容相同；旧版多条目安装按[升级指南](../skills/story-setup/UPGRADING.md#插件打包身份迁移v079-同版本修复)迁移。

`$story-setup` 选择 `target_cli=zcode` 会部署 `.zcode/skills/`、`.zcode/commands/`、`.zcode/hooks/{story_zcode_hook.js,story_hook_core.js}`，并合并 `.zcode/config.json` 与根 `AGENTS.md`（若已通过 `oh-story` 插件运行，部署器会故意跳过往 `.zcode/config.json` 写 workspace hooks 以避免双触发）；Hook 依赖 PATH 中的 Node.js 18+。注意：ZCode 3.7+ 出于安全限制会忽略项目级 `.zcode/config.json` 里的 `hooks`（`config_project_hooks_ignored`），写前守卫与写后检查须启用 `oh-story` 插件（或手动将 `hooks` 合入用户级 `~/.zcode/cli/config.json`）才会在运行时执行。

当前 ZCode 支持插件子代理，`oh-story` 插件注册了 7 个专业角色（默认带 `injectAgentsMd: false`，避免把顶层 `AGENTS.md` 重复注入子代理），按当前 `Agent` 工具派发，只有角色或工具不可用时才降级。独立安装 Skills 不会注册这些角色，需启用插件；部署不创建 `.zcode/agents/`，也不写入用户主目录。升级插件后重跑 `$story-setup` 刷新项目快照与旧 AGENTS 指令，再新开会话。现有 Hook 适配不注册 `PreCompact` / `SessionEnd`，压缩后由 `SessionStart` 恢复上下文。详见 [ZCode 插件](https://zcode.z.ai/en/docs/plugin)与[子代理文档](https://zcode.z.ai/en/docs/subagents)。

## OpenCode

需要 **OpenCode 2.x**（`curl -fsSL https://opencode.ai/v2/install | bash` 或 `npm i -g @opencode/cli`）；1.x 加载不了写正文守卫插件，story-setup 会拦下并提示升级，已按 1.x 部署过的项目升级后重跑 story-setup。全局安装后 opencode 自动从 `~/.claude/skills/` 发现 skills；首次用自然语言触发 story-setup（如「用 story-setup 部署网文写作环境」），会写入 `.opencode/agents/`（7 个子代理）、`.opencode/commands/`（14 条命令）、`.opencode/plugins/{story-hooks.ts,lib/story_hook_core.js}`（无需改动 `opencode.json`，自动加载）、`skills/story-setup/references/agent-references/`（避开隐藏目录以兼容 Glob）、`.git/hooks/pre-commit` 与根 `AGENTS.md`（依赖 Node.js 18+）。部署后 slash command 自动加载，没出现就运行 `opencode reload`。部分 hook 行为与 Claude Code 有差异（例如无 `session-end` 事件、通过插件 `context` / `compaction` hook 注入上下文），详见 [CONTRIBUTING.md](../CONTRIBUTING.md) 的 OpenCode 章节。

## OpenClaw

当前支持 skills-only：OpenClaw 可从 workspace `skills/`、`.agents/skills`、`~/.agents/skills`、`~/.openclaw/skills` 等 skill root 发现本项目 14 个 skill；`SKILL.md` 已按 OpenClaw 要求使用单行 `name` / `description` 与单行 JSON `metadata.openclaw`。`story-setup` 选择 `target_cli=openclaw` 时会把 skills 复制到项目 `skills/` 并写入 OpenClaw 版 `AGENTS.md`；agents/hooks 暂不部署，写正文前大纲守卫在 OpenClaw 下是 skill 内软约束。部署后如未显示新 skills，请新开 OpenClaw session 或等待 watcher 刷新。

## Reasonix

当前支持 skills + 原生 plugin manifest（Reasonix 2.57+，Manifest v2，`apiVersion: "reasonix.io/plugin/v2"`）：Reasonix 原生扫描项目 skill root（`.agents/skills` 等，指向 `skills/` 的 symlink）发现 14 个 skill，用 `reasonix doctor capabilities` 校验；也可用根 `reasonix-plugin.json` 走 `reasonix plugin install <repo> --yes`。`story-setup` 选择 `target_cli=reasonix` 时会把 skills 复制到项目 `skills/` 并写入 Reasonix 版 `AGENTS.md`（与 Antigravity 共存且 `.agents/skills` 已是真实目录时跳过创建 symlink）；hooks/custom agents 暂不部署，涉及专业 Agent 的 skill 走 solo/direct fallback。Windows 未启用 symlink 时改走原生 plugin。

## Web AI / 通用 Agent

平台能读取 GitHub 仓库或项目文件时，可让 Agent 读取 `skills/*/SKILL.md` 与对应 `references/`；需要本地副本时，`story-setup` 可选 `target_cli=generic`，只写通用 `AGENTS.md` 和 `skills/`。无本项目 hooks/custom agents 的环境按 skill 内软约束或 solo/direct fallback 执行。

**OpenClaw / Reasonix / 通用路径的目录残留要手动清：** 这三条路径的 skill 副本在项目 `skills/` 里，重跑 `/story-setup` 执行的就是项目里那份，自动清理到不了。项目里若出现 `skills/story-setup/references/agent-references/agent-references/`（可能嵌了多层）或 `skills/story-setup/skills/`，手动删掉。要让项目里的 skill 文本本身更新，还需要重新安装本项目后，用新包覆盖项目 `skills/` 下这 14 个目录（`browser-cdp` 与 `story*`）。

升级后如果项目里已经跑过 `/story-setup`，建议在项目根重跑一次 `/story-setup`，同步 hooks / agents / references。每版变更见 [CHANGELOG.md](../CHANGELOG.md) 与 [Releases](https://github.com/zenstory-ai/oh-story-claudecode/releases)。

**多 agent 协作要先部署再新开会话：** 7 个专业 agent（story-architect、narrative-writer、consistency-checker 等）由 `/story-setup` 按工具写入 `.claude/agents/`、`.opencode/agents/`、`.codex/agents/*.toml` 或 Antigravity `.agents/agents/agent-name/agent.md`（`agent-name` 替换为实际名称），ZCode 则由 `oh-story` 插件直接注册这 7 个角色。Antigravity 使用 `invoke_subagent` + 同名 `TypeName`；运行时未暴露 custom subagent 时按 skill 明确降级 solo/direct。判断是否生效：新会话里跑 `/story-review`，报告开头「这次怎么审的」写着几个视角（完整审或精简审）即注册成功；写着「我一个人审」说明还在旧会话，或当前运行时未暴露该 agent。

**导入续写顺序：** 推荐先在写作项目根运行 `/story-setup`（部署 hooks/agents/AGENTS），新开/刷新会话后运行 `/story-import` 导入已有小说，再用 `/story-long-write 写第N章` 续写（N 是导入后的下一章，会先补这一章的细纲）。也可以直接运行 `/story-import`；它会先检测是否已 setup，未部署时让你选择先去 setup 或继续串行导入。

**作者习惯由写作流程管理：** `story-long-write` 与 `story-short-write` 负责记录、确认、整理和按需查询作者记忆。可以直接向写作 skill 提要求，也可以对 `/story` 说“记住我的写作习惯”，由它路由到对应写作 skill；部署后的项目里直接说「记住：……」同样走写作流程，不进编程工具自带的记忆。去 AI 味与审查沿用写作流程传入的文风要求。

作者记忆分两级：全局、题材、流程类偏好进工作区 `.story/作者记忆/`（编号 `AP`），只属于某本书的偏好进该书目录下的 `.story/作者记忆/`（编号 `BP`），随书归档、迁移；看到 `Author Memory Receipt` 才算写入成功。普通写作只查询本次相关的已确认条目，交给写手的习惯原文每次查询不超过 2KB，装不下的会在章末汇报里用原话告诉作者；不把完整画像和历史塞进正文提示词。它与每本书的剧情追踪分开，当前要求、本书设定和硬底线始终优先。
