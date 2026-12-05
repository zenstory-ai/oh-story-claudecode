#!/usr/bin/env node
"use strict"

// Generate OpenCode 2.x agents (native `permissions:` rule list), slash
// commands, and AGENTS.md.tmpl from the canonical Claude templates at deploy
// time. Zero third-party dependencies; works inside standalone story-setup installs.

import fs from "node:fs"
import path from "node:path"
import process from "node:process"
import { fileURLToPath, pathToFileURL } from "node:url"
import { SAFE_NAME_RE, parseCapabilityList, publishFiles } from "./agent-gen-utils.mjs"

export { publishFiles }

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url))
const DEFAULT_AGENTS_SOURCE = path.resolve(SCRIPT_DIR, "../references/templates/agents")
const DEFAULT_CLAUDE_TMPL = path.resolve(SCRIPT_DIR, "../references/templates/CLAUDE.md.tmpl")
const DEFAULT_OPENCODE_AGENTS_TMPL = path.resolve(SCRIPT_DIR, "../references/opencode/AGENTS.md.tmpl")

// agent 正文里表达 shell 步骤的写法：「执行 / 运行 / 跑 `<命令>`」。
const BODY_COMMAND_RE = /(?:执行|运行|跑) `([^`]+)`/g
const BODY_DELEGATION_RE = /(调用方|父流程|主会话|用户|由.{0,6}提示)/
const WRITE_GUARD_RE = /story_hook_cli\.js\s+([a-z][a-z0-9-]*-guard)\b/
const WRITE_HOOK_MATCHER_RE = /^\s*-?\s*matcher:\s*["']?([^"'\n]*)/gm

const TOOL_PERMISSIONS = [
  ["read", new Set(["Read"])],
  ["glob", new Set(["Glob"])],
  ["grep", new Set(["Grep"])],
  ["edit", new Set(["Write", "Edit"])],
  ["shell", new Set(["Bash"])],
]
const SUPPORTED_TOOLS = new Set(["Read", "Glob", "Grep", "Write", "Edit", "Bash"])

const WRITE_GUARD_EDIT_RESOURCES = {
  "analysis-input-guard": [
    "_analysis_cache/输入-RAW-*.md",
    "*/_analysis_cache/输入-RAW-*.md",
    "_analysis_cache/输入-REUSE-*.md",
    "*/_analysis_cache/输入-REUSE-*.md",
  ],
}

export const COMMANDS = [
  ["browser-cdp", "浏览器操控。通过 CDP 协议控制 Chrome，复用已有登录态，执行浏览器自动化操作。", "请使用 browser-cdp skill，帮助我通过浏览器 CDP 协议执行自动化操作，如抓取数据或控制浏览器。"],
  ["story-cover", "网文封面生成。分析书名题材，生成专业封面图。", "请使用 story-cover skill，帮助我分析和生成网文封面图。"],
  ["story-deslop", "网文去AI味。检测并清除文本中的AI写作痕迹，让文字回归自然。", "请使用 story-deslop skill，帮助我检测和清除文本中的 AI 写作痕迹。"],
  ["story-import", "逆向导入已有小说。将已写好的小说反向解析为标准项目目录结构。", "请使用 story-import skill，帮助我将已有小说导入为标准的写作项目结构。"],
  ["story-long-analyze", "长篇网文拆文。深度拆解爆款长篇小说的黄金三章、人设、爽点、节奏。", "请使用 story-long-analyze skill，帮助我拆解长篇小说。"],
  ["story-long-scan", "长篇网文扫榜。分析起点、番茄、七猫、晋江等平台排行数据，提炼市场趋势。", "请使用 story-long-scan skill，帮助我扫描和分析长篇网文榜单数据。"],
  ["story-long-write", "长篇网文写作。从大纲到正文，辅助长篇网络小说的创作。", "请使用 story-long-write skill，帮助我进行长篇网文写作。"],
  ["story-publish", "整理番茄小说发布资料，核对来源、适用条件与待确认字段。", "请使用 story-publish skill，准备发布平台书籍资料并核对当前适配依据。"],
  ["story-review", "多视角对抗式审查。使用多个 Agent 对作品进行多维度审稿。", "请使用 story-review skill，帮助我对作品进行多视角审查。"],
  ["story-setup", "网文写作环境部署与检查。部署 hooks、rules、agents、项目指令等基础设施；传入 check 只检查不改动。", "请使用 story-setup skill 处理网文写作工具集的基础设施：没有参数时部署，参数为 `check` 时只检查并报告。"],
  ["story-short-analyze", "短篇网文拆文。拆解爆款短篇的故事核、结构、情感线和反转设计。", "请使用 story-short-analyze skill，帮助我拆解短篇小说。"],
  ["story-short-scan", "短篇网文扫榜。分析知乎盐言、番茄短故事、七猫、黑岩、点众等平台热门数据。", "请使用 story-short-scan skill，帮助我扫描和分析短篇网文榜单数据。"],
  ["story-short-write", "短篇网文写作。辅助短篇小说创作，从构思到成稿。", "请使用 story-short-write skill，帮助我进行短篇网文写作。"],
  ["story", "网文工具箱路由入口。根据模糊意图自动分发到对应的写作、拆文或扫榜工具。", "请使用 story skill，根据我的需求自动路由到合适的网文写作工具。"],
]

const USAGE =
  "Usage: node generate-opencode-assets.mjs [--source DIR] [--opencode-dir DIR] [--agents-dest DIR] [--commands-dest DIR] [--agents-md-source FILE] [--agents-md-dest FILE] [--check-agents-md] [-h|--help]\n"

export function bodyBashCommands(body) {
  const commands = []
  for (const line of body.split(/\r?\n/)) {
    if (BODY_DELEGATION_RE.test(line)) continue
    BODY_COMMAND_RE.lastIndex = 0
    let match
    while ((match = BODY_COMMAND_RE.exec(line)) !== null) {
      const command = match[1].trim()
      if (command && !commands.includes(command)) commands.push(command)
    }
  }
  return commands
}

export function parseFrontmatter(content) {
  const normalized = content.replace(/^\uFEFF/, "").replace(/\r\n/g, "\n")
  if (!normalized.startsWith("---\n")) return [{}, content]
  const end = normalized.indexOf("\n---\n", 3)
  if (end < 0) return [{}, content]
  const fmText = normalized.slice(3, end).trim()
  const body = normalized.slice(end + 4)
  const fm = {}
  const lines = fmText.split("\n")
  let i = 0
  while (i < lines.length) {
    const stripped = lines[i].trim()
    if (!stripped || stripped.startsWith("#")) {
      i += 1
      continue
    }
    const colon = stripped.indexOf(":")
    if (colon >= 0) {
      const key = stripped.slice(0, colon).trim()
      const val = stripped.slice(colon + 1).trim()
      if (val === "|") {
        const continuation = []
        i += 1
        while (i < lines.length) {
          const contLine = lines[i]
          if ((contLine.startsWith(" ") || contLine.startsWith("\t")) && contLine.trim()) {
            continuation.push(contLine.trim())
            i += 1
          } else if (!contLine.trim()) {
            continuation.push("")
            i += 1
          } else {
            break
          }
        }
        fm[key] = continuation.join("\n").trim()
        continue
      }
      fm[key] = val
    }
    i += 1
  }
  return [fm, body]
}

export function frontmatterWriteGuard(content) {
  const normalized = content.replace(/\r\n/g, "\n")
  const end = normalized.indexOf("\n---\n", 3)
  const frontmatter = normalized.startsWith("---\n") && end > 0 ? normalized.slice(0, end) : ""
  const guardMatch = WRITE_GUARD_RE.exec(frontmatter)
  if (guardMatch) return guardMatch[1]
  const matchers = []
  WRITE_HOOK_MATCHER_RE.lastIndex = 0
  let m
  while ((m = WRITE_HOOK_MATCHER_RE.exec(frontmatter)) !== null) {
    matchers.push(m[1])
  }
  const writeTools = new Set(["Write", "Edit", "MultiEdit", "*", ".*", ""])
  const writeHooked =
    frontmatter.includes("PreToolUse") &&
    (matchers.length === 0 ||
      matchers.some((matcher) => matcher.split("|").some((tool) => writeTools.has(tool.trim()))))
  if (writeHooked) {
    throw new Error(
      "frontmatter 挂了 Write/Edit 的 PreToolUse hook，但没认出 story_hook_cli.js 的守卫名；" +
        "更新 WRITE_GUARD_RE 与 WRITE_GUARD_EDIT_RESOURCES，不能按未挂守卫放开 edit"
    )
  }
  return null
}

function parseList(val, field) {
  return parseCapabilityList(val, field, SUPPORTED_TOOLS, "OpenCode")
}

export function convertClaudeToOpencode(fm, body, writeGuard = null) {
  if (typeof body !== "string") {
    throw new TypeError("convertClaudeToOpencode requires the agent body string")
  }
  const result = {}
  const name = fm.name || ""
  if ("description" in fm) result.description = fm.description
  result.mode = "subagent"

  const tools = "tools" in fm ? parseList(fm.tools, "tools") : []
  const disallowed = "disallowedTools" in fm ? parseList(fm.disallowedTools, "disallowedTools") : []
  const deniedTools = new Set(disallowed)
  const explicitTools = "tools" in fm
  const baseTools = explicitTools ? new Set(tools) : new Set(SUPPORTED_TOOLS)
  const effectiveTools = new Set([...baseTools].filter((t) => !deniedTools.has(t)))

  // Preserve exact rule order (OpenCode evaluates last matching rule).
  const perm = new Map()
  if (explicitTools) perm.set("*", { action: "*", resource: "*", effect: "deny" })
  for (const [action, sourceTools] of TOOL_PERMISSIONS) {
    if (explicitTools) {
      const allowed = [...sourceTools].some((t) => effectiveTools.has(t))
      perm.set(action, { action, resource: "*", effect: allowed ? "allow" : "deny" })
    } else if ([...sourceTools].every((t) => deniedTools.has(t))) {
      perm.set(action, { action, resource: "*", effect: "deny" })
    }
  }

  const mentionedBash = bodyBashCommands(body)
  if (!effectiveTools.has("Bash") && mentionedBash.length > 0) {
    throw new Error(
      `${name || "<unnamed>"}: agent 未获授权使用 Bash，但正文要求执行 ` +
        mentionedBash.map((c) => `\`${c}\``).join("、") +
        "；改写正文以使用宿主已提供的工作区和 Read/Glob/Grep，不得开放 shell 例外。"
    )
  }

  if (writeGuard && perm.get("edit")?.effect === "allow") {
    const resources = WRITE_GUARD_EDIT_RESOURCES[writeGuard]
    if (!resources) {
      throw new Error(`${name || "<unnamed>"}: 写入守卫 ${writeGuard} 没有登记 OpenCode edit 路径规则`)
    }
    perm.set("edit", { action: "edit", resource: "*", effect: "deny" })
    for (const resource of resources) {
      perm.set(`edit::${resource}`, { action: "edit", resource, effect: "allow" })
    }
  }

  if (perm.size > 0) result.permissions = [...perm.values()]

  if ("maxTurns" in fm) {
    const parsed = Number.parseInt(fm.maxTurns, 10)
    if (Number.isFinite(parsed) && String(parsed) === String(fm.maxTurns).trim()) {
      result.steps = parsed
    }
  }
  return result
}

export function formatFrontmatter(fm) {
  const lines = ["---"]
  for (const [key, value] of Object.entries(fm)) {
    if (key === "permissions") {
      lines.push("permissions:")
      const entries = Array.isArray(value)
        ? value
        : Object.entries(value).map(([action, effect]) => ({ action, resource: "*", effect }))
      for (const { action, resource, effect } of entries) {
        const actionText = action === "*" ? '"*"' : action
        lines.push(`  - action: ${actionText}`)
        lines.push(`    resource: "${resource}"`)
        lines.push(`    effect: ${effect}`)
      }
    } else if (key === "description" && typeof value === "string" && value.includes("\n")) {
      lines.push("description: |")
      for (const descLine of value.split("\n")) {
        lines.push(`  ${descLine}`)
      }
    } else {
      lines.push(`${key}: ${value}`)
    }
  }
  lines.push("---")
  return `${lines.join("\n")}\n`
}

export function replaceClaudePaths(body) {
  const replacements = [
    [".claude/skills/", ".opencode/skills/"],
    [".claude/agents/", ".opencode/agents/"],
    [".claude/hooks/", ".opencode/hooks/"],
    ["~/.claude/", "~/.config/opencode/"],
    ["$HOME/.claude/", "$HOME/.config/opencode/"],
    ["CLAUDE.md", "AGENTS.md"],
  ]
  let out = body
  for (const [oldStr, newStr] of replacements) {
    if (out.includes(oldStr)) out = out.replaceAll(oldStr, newStr)
  }
  return out.replace(/`Agent\(subagent_type:\s*"([A-Za-z0-9_-]+)"\)`/g, "OpenCode 子代理 `$1`")
}

export function fixPathRulesSection(body) {
  const sectionStart = body.indexOf("## 参考文件路径规则")
  if (sectionStart < 0) return body
  const rootAnchor = body.indexOf("**确定项目根目录：**", sectionStart)
  if (rootAnchor < 0) return body
  const readStart = body.indexOf("读取参考文件时", rootAnchor)
  if (readStart < 0) return body

  // Locate the section end marker (`禁止只读` or next `\n## `) without backtracking regex.
  const forbidIdx = body.indexOf("禁止只读", readStart)
  let nextHeadingIdx = body.indexOf("\n## ", readStart)
  if (nextHeadingIdx >= 0 && body[nextHeadingIdx - 1] === "\r") nextHeadingIdx -= 1

  let endIdx = -1
  if (forbidIdx >= 0 && (nextHeadingIdx < 0 || forbidIdx < nextHeadingIdx)) {
    endIdx = forbidIdx
    while (endIdx > readStart && /\s/.test(body[endIdx - 1])) endIdx -= 1
  } else if (nextHeadingIdx >= 0) {
    endIdx = nextHeadingIdx
  }
  if (endIdx < 0) return body

  const replacement =
    "读取参考文件时，直接 Read 当前 OpenCode 部署的 canonical 路径，禁止先用 Glob/Grep 搜索：\n" +
    "1. `{项目根}/skills/story-setup/references/agent-references/{文件名}`\n" +
    "\n" +
    "文件不存在时返回缺失事实，由主会话提示重新运行 `/story-setup`；不要探测其他 CLI 的目录。"
  return body.slice(0, readStart) + replacement + body.slice(endIdx)
}

export function renderAgents(srcDir = DEFAULT_AGENTS_SOURCE) {
  if (!fs.existsSync(srcDir) || !fs.statSync(srcDir).isDirectory()) {
    throw new Error(`source directory does not exist: ${srcDir}`)
  }
  const sources = fs.readdirSync(srcDir).filter((n) => n.endsWith(".md")).sort()
  if (sources.length === 0) {
    throw new Error(`no agent markdown files found in ${srcDir}`)
  }
  const rendered = {}
  for (const filename of sources) {
    const filePath = path.join(srcDir, filename)
    const stem = path.basename(filename, ".md")
    const content = fs.readFileSync(filePath, "utf8")
    const [fm, body] = parseFrontmatter(content)
    const name = String(fm.name || "").trim()
    const description = String(fm.description || "").trim()
    if (!name) throw new Error(`${filePath}: missing agent name`)
    if (name !== stem || !SAFE_NAME_RE.test(name)) {
      throw new Error(`${filePath}: agent name ${JSON.stringify(name)} must match filename ${JSON.stringify(stem)}`)
    }
    if (!description) throw new Error(`${filePath}: missing agent description`)
    const newFm = convertClaudeToOpencode(fm, body, frontmatterWriteGuard(content))
    let newBody = replaceClaudePaths(body)
    newBody = fixPathRulesSection(newBody)
    const output = `${(formatFrontmatter(newFm) + newBody).replace(/\n+$/, "")}\n`
    if (filename in rendered) throw new Error(`duplicate generated agent filename: ${filename}`)
    rendered[filename] = output
  }
  return rendered
}

export function renderCommands() {
  const rendered = {}
  for (const [name, description, prompt] of COMMANDS) {
    rendered[`${name}.md`] =
      `---\ndescription: ${description}\n---\n\n${prompt}\n\n用户参数：$ARGUMENTS\n`
  }
  return rendered
}

export function renderAgentsMd(srcPath = DEFAULT_CLAUDE_TMPL) {
  if (!fs.existsSync(srcPath) || !fs.statSync(srcPath).isFile()) {
    throw new Error(`source template not found: ${srcPath}`)
  }
  const content = fs.readFileSync(srcPath, "utf8")
  let out = replaceClaudePaths(content)
  out = out.replaceAll("自带的记忆（如 auto memory）", "自带的记忆")
  out = out.replaceAll("hooks/rules/agents 一键部署", "plugins/agents/commands 一键部署")
  return `${out.replace(/\n+$/, "")}\n`
}

function parseArgs(argv) {
  const result = {
    source: DEFAULT_AGENTS_SOURCE,
    opencodeDir: null,
    agentsDest: null,
    commandsDest: null,
    agentsMdSource: DEFAULT_CLAUDE_TMPL,
    agentsMdDest: null,
    checkAgentsMd: false,
  }
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i]
    if (token === "-h" || token === "--help") {
      process.stdout.write(USAGE)
      process.exit(0)
    } else if (token === "--check-agents-md") {
      result.checkAgentsMd = true
    } else if (
      token === "--source" ||
      token === "--opencode-dir" ||
      token === "--agents-dest" ||
      token === "--commands-dest" ||
      token === "--agents-md-source" ||
      token === "--agents-md-dest"
    ) {
      const value = argv[++i]
      if (!value) throw new Error(`${token} requires a path`)
      const map = {
        "--source": "source",
        "--opencode-dir": "opencodeDir",
        "--agents-dest": "agentsDest",
        "--commands-dest": "commandsDest",
        "--agents-md-source": "agentsMdSource",
        "--agents-md-dest": "agentsMdDest",
      }
      result[map[token]] = path.resolve(value)
    } else {
      throw new Error(`unknown argument: ${token}`)
    }
  }
  if (result.opencodeDir) {
    if (!result.agentsDest) result.agentsDest = path.join(result.opencodeDir, "agents")
    if (!result.commandsDest) result.commandsDest = path.join(result.opencodeDir, "commands")
  }
  return result
}

export function main(argv = process.argv.slice(2)) {
  const opts = parseArgs(argv)
  if (!opts.agentsDest && !opts.commandsDest && !opts.agentsMdDest && !opts.checkAgentsMd) {
    throw new Error("specify --opencode-dir, --agents-dest, --commands-dest, --agents-md-dest, or --check-agents-md")
  }

  // Validate and render every requested artifact before touching any destination.
  const renderedAgents = opts.agentsDest ? renderAgents(opts.source) : null
  const renderedCommands = opts.commandsDest ? renderCommands() : null
  const renderedAgentsMd = opts.agentsMdDest || opts.checkAgentsMd ? renderAgentsMd(opts.agentsMdSource) : null

  if (opts.checkAgentsMd) {
    const target = opts.agentsMdDest || DEFAULT_OPENCODE_AGENTS_TMPL
    if (!fs.existsSync(target) || fs.readFileSync(target, "utf8") !== renderedAgentsMd) {
      throw new Error(`OpenCode AGENTS.md.tmpl is out of sync with ${opts.agentsMdSource}`)
    }
    process.stdout.write(`OK: ${target} is in sync with ${opts.agentsMdSource}\n`)
    return
  }

  if (renderedAgents) {
    publishFiles(renderedAgents, opts.agentsDest)
    process.stdout.write(`Generated ${Object.keys(renderedAgents).length} OpenCode agents in ${opts.agentsDest}\n`)
  }
  if (renderedCommands) {
    publishFiles(renderedCommands, opts.commandsDest)
    process.stdout.write(`Generated ${Object.keys(renderedCommands).length} OpenCode commands in ${opts.commandsDest}\n`)
  }
  if (renderedAgentsMd && opts.agentsMdDest) {
    fs.mkdirSync(path.dirname(opts.agentsMdDest), { recursive: true })
    fs.writeFileSync(opts.agentsMdDest, renderedAgentsMd, "utf8")
    process.stdout.write(`Generated OpenCode AGENTS.md.tmpl at ${opts.agentsMdDest}\n`)
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  try {
    main()
  } catch (error) {
    process.stderr.write(`generate-opencode-assets: ${error instanceof Error ? error.message : String(error)}\n`)
    process.exit(2)
  }
}
