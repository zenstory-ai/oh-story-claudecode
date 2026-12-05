#!/usr/bin/env node
"use strict"

// ZCode hook adapter for oh-story writing projects. It has no third-party
// dependencies and emits only fields accepted by ZCode 3.3.4's strict hook
// output schema. Diagnostics go to stderr; a healthy no-op keeps stdout empty.

const fs = require("node:fs")
const path = require("node:path")

function loadStoryHookCore() {
  const sibling = path.join(__dirname, "story_hook_core.js")
  if (fs.existsSync(sibling)) return require(sibling)
  return require(path.join(__dirname, "../../templates/hooks/story_hook_core.js"))
}
const core = loadStoryHookCore()
const {
  existingDir,
  resolveTarget,
  isPathInside,
  readHookJsonInput,
  hookContextEnvelope,
  resolveProjectRoot,
  sessionStartMessages,
  evaluatePreToolProse,
  continuityFindings,
  extractProseTargets,
  extractPatchTargets,
  proseAfterWrite,
  isGitCommitCommand,
  stagedMarkdownWarnings,
  proseNetFindings,
} = core

let hookInput = {}

function emit(value) {
  if (value && typeof value === "object") process.stdout.write(JSON.stringify(value))
}

function projectRoot() {
  return resolveProjectRoot({
    envVars: ["ZCODE_PROJECT_DIR", "CLAUDE_PROJECT_DIR"],
    hooksDir: __dirname,
    dotDir: ".zcode",
    inputCwd: hookInput.cwd,
  })
}

function sessionStart() {
  const messages = sessionStartMessages(projectRoot(), {
    host: "zcode",
    setupCommand: "$story-setup",
    missingTargetMsg: "[story-setup] .story-deployed 缺少 target_cli；建议重新运行 $story-setup。",
    wrongTargetMsg: "[story-setup] 当前部署标记未包含 zcode；如需 ZCode 项目适配，请重新运行 $story-setup 并选择 ZCode。",
    bookContextMsg: (bookRel, ctxRel) =>
      `[story context] 当前书目：${bookRel}。继续长篇写作前先读取 ${ctxRel}。`,
    bookProjectMsg: (bookRel) => `[story context] 检测到写作项目：${bookRel}。`,
  })
  if (messages.length) emit(hookContextEnvelope("SessionStart", messages.join("\n")))
}

function toolName(input) {
  return String(input.tool_name || input.toolName || input.tool || input.name || "")
}

function toolPayload(input) {
  for (const key of ["tool_input", "toolInput", "input", "parameters", "args"]) {
    const value = input[key]
    if (value && typeof value === "object" && !Array.isArray(value)) return value
  }
  return {}
}

function targetPaths(input) {
  const root = projectRoot()
  const inputCwd = existingDir(input.cwd)
  const base = inputCwd && isPathInside(root, inputCwd) ? inputCwd : root
  const name = toolName(input)
  const payload = toolPayload(input)
  const rawTargets = []
  for (const key of ["file_path", "filePath", "path", "target", "filename"]) {
    if (typeof payload[key] === "string") rawTargets.push(payload[key])
  }
  const command = typeof payload.command === "string" ? payload.command : ""
  if (command) {
    if (/bash/i.test(name)) rawTargets.push(...extractProseTargets(command))
    else rawTargets.push(...extractPatchTargets(command), ...extractProseTargets(command))
  }
  for (const key of ["patch", "content", "text"]) {
    if (typeof payload[key] === "string" && /applypatch|patch/i.test(name)) rawTargets.push(...extractPatchTargets(payload[key]))
  }
  return [...new Set(rawTargets.filter(Boolean).map((value) => resolveTarget(root, value, base)))]
}

function preToolProseGuard() {
  const { blocked, advisory } = evaluatePreToolProse(projectRoot(), targetPaths(hookInput))
  if (blocked) {
    emit({
      hookSpecificOutput: {
        hookEventName: "PreToolUse",
        permissionDecision: "deny",
        permissionDecisionReason: blocked,
      },
    })
    return
  }
  if (advisory) emit(hookContextEnvelope("PreToolUse", advisory))
}

function preToolCommitAdvisory() {
  const payload = toolPayload(hookInput)
  const command = typeof payload.command === "string" ? payload.command : ""
  if (!command || !isGitCommitCommand(command)) return
  const warnings = stagedMarkdownWarnings(projectRoot())
  if (warnings) emit(hookContextEnvelope("PreToolUse", warnings))
}

function postToolProseCheck() {
  const root = projectRoot()
  const notes = targetPaths(hookInput).map((target) => proseAfterWrite(root, target)).filter(Boolean)
  if (notes.length) emit(hookContextEnvelope("PostToolUse", notes.join("\n\n")))
}

function main() {
  const event = process.argv[2] || ""
  hookInput = readHookJsonInput()
  try {
    if (event === "session-start") sessionStart()
    else if (event === "pre-tool-prose-guard") preToolProseGuard()
    else if (event === "pre-tool-commit-advisory") preToolCommitAdvisory()
    else if (event === "post-tool-prose-check") postToolProseCheck()
    else {
      process.stderr.write(`unknown oh-story ZCode hook event: ${event}\n`)
      process.exitCode = 2
    }
  } catch (error) {
    // Hook checks are defensive guardrails. Unexpected parse/filesystem failures
    // fail open and are diagnosable without corrupting strict stdout JSON.
    process.stderr.write(`[oh-story zcode hook] ${error instanceof Error ? error.message : String(error)}\n`)
  }
}

if (require.main === module) main()

module.exports = {
  continuityFindings,
  proseNetFindings,
  extractProseTargets,
  extractPatchTargets,
  isGitCommitCommand,
  isPathInside,
}
