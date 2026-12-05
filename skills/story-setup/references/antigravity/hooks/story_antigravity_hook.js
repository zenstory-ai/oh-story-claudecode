#!/usr/bin/env node
"use strict"

// Antigravity 2.0 hook adapter for oh-story writing projects. The shared story
// guard logic lives in story_hook_core.js; this file only translates the
// Antigravity camelCase hook contract and bridges PostToolUse (which must return
// {}) to the next PreInvocation through the session artifact directory.

const fs = require("node:fs")
const os = require("node:os")
const path = require("node:path")

function loadStoryHookCore() {
  const sibling = path.join(__dirname, "story_hook_core.js")
  if (fs.existsSync(sibling)) return require(sibling)
  return require(path.join(__dirname, "../../templates/hooks/story_hook_core.js"))
}
const core = loadStoryHookCore()

function emit(value) {
  process.stdout.write(JSON.stringify(value && typeof value === "object" ? value : {}))
}

const hookInput = core.readHookJsonInput()

function deployedRoot() {
  try {
    const hooks = path.resolve(__dirname)
    if (path.basename(hooks) === "hooks" && path.basename(path.dirname(hooks)) === ".agents") {
      return path.dirname(path.dirname(hooks))
    }
  } catch {}
  return null
}

function projectRoot() {
  const deployed = deployedRoot()
  if (deployed && fs.existsSync(deployed)) return deployed
  for (const candidate of Array.isArray(hookInput.workspacePaths) ? hookInput.workspacePaths : []) {
    const existing = core.existingDir(candidate)
    if (existing) return existing
  }
  return path.resolve(process.cwd())
}

function toolCall() {
  const value = hookInput.toolCall
  return value && typeof value === "object" && !Array.isArray(value) ? value : null
}

function callArgs(call) {
  const value = call && call.args
  return value && typeof value === "object" && !Array.isArray(value) ? value : {}
}

function firstString(object, keys) {
  for (const key of keys) {
    if (typeof object[key] === "string" && object[key]) return object[key]
  }
  return ""
}

function isInside(root, candidate) {
  return core.isPathInside(path.resolve(root), path.resolve(candidate))
}

function targetPaths(call) {
  if (!call) return []
  const root = projectRoot()
  const args = callArgs(call)
  const requestedCwd = core.existingDir(firstString(args, ["Cwd", "cwd", "WorkingDirectory"]))
  const base = requestedCwd && isInside(root, requestedCwd) ? requestedCwd : root
  const raw = []
  const direct = firstString(args, ["Path", "TargetFile", "targetFile", "FilePath", "filePath", "path"])
  if (direct) raw.push(direct)
  if (call.name === "run_command") {
    const command = firstString(args, ["CommandLine", "command", "cmd"])
    raw.push(...core.extractProseTargets(command), ...core.extractPatchTargets(command))
  }
  return [...new Set(raw.filter(Boolean).map((value) => core.resolveTarget(root, value, base)))]
}

function pendingPath() {
  const artifact = core.existingDir(hookInput.artifactDirectoryPath)
  if (artifact) return path.join(artifact, "oh-story-pending.json")
  const conversation = String(hookInput.conversationId || "").replace(/[^A-Za-z0-9_-]/g, "")
  return conversation ? path.join(os.tmpdir(), `oh-story-antigravity-${conversation}.json`) : null
}

function readPending() {
  const file = pendingPath()
  if (!file) return { findings: {}, hardFindings: {}, stopAttempts: 0 }
  try {
    const value = JSON.parse(fs.readFileSync(file, "utf8"))
    if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("invalid pending state")
    const findings = value.findings && typeof value.findings === "object" && !Array.isArray(value.findings) ? value.findings : {}
    // 兼容旧版 pending JSON（未记录 hardFindings 时按保守硬信号处理）
    const hardFindings = value.hardFindings && typeof value.hardFindings === "object" && !Array.isArray(value.hardFindings)
      ? value.hardFindings
      : Object.fromEntries(Object.keys(findings).map((key) => [key, true]))
    return { findings, hardFindings, stopAttempts: Number.isInteger(value.stopAttempts) ? value.stopAttempts : 0 }
  } catch {
    return { findings: {}, hardFindings: {}, stopAttempts: 0 }
  }
}

function writePending(state) {
  const file = pendingPath()
  if (!file) return
  const keys = Object.keys(state.findings || {})
  if (!keys.length) {
    try { fs.unlinkSync(file) } catch {}
    return
  }
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true })
    const temporary = `${file}.${process.pid}.tmp`
    fs.writeFileSync(
      temporary,
      JSON.stringify({
        findings: state.findings,
        hardFindings: state.hardFindings || {},
        stopAttempts: state.stopAttempts || 0,
      }),
      "utf8"
    )
    fs.renameSync(temporary, file)
  } catch {}
}

function pendingMessage(state) {
  const notes = Object.values(state.findings || {}).filter((value) => typeof value === "string" && value)
  if (!notes.length) return ""
  return "[oh-story deterministic prose check]\n" + notes.join("\n\n") +
    "\nResolve these findings in the affected prose files and write the fixes before moving to another chapter or ending the task."
}

function hardPendingMessage(state) {
  const hardMap = state.hardFindings || {}
  const notes = Object.entries(state.findings || {})
    .filter(([key, value]) => Boolean(hardMap[key]) && typeof value === "string" && value)
    .map(([, value]) => value)
  if (!notes.length) return ""
  return "[oh-story deterministic prose check]\n" + notes.join("\n\n") +
    "\nResolve these deterministic prose defects (truncation/meta-leak/placeholder/repeat) before ending the task."
}

function preToolUse() {
  const call = toolCall()
  const root = projectRoot()
  const { blocked, advisory } = core.evaluatePreToolProse(root, targetPaths(call))
  if (blocked) return emit({ decision: "deny", reason: blocked })

  const advisories = []
  if (advisory) advisories.push(advisory)

  if (call && call.name === "run_command") {
    const command = firstString(callArgs(call), ["CommandLine", "command", "cmd"])
    if (command && core.isGitCommitCommand(command)) {
      const commitWarnings = core.stagedMarkdownWarnings(root)
      if (commitWarnings) advisories.push(commitWarnings)
    }
  }
  if (advisories.length) return emit({ decision: "allow", reason: advisories.join("\n\n") })
  emit({ decision: "allow" })
}

function postToolUse() {
  const call = toolCall()
  if (!call || hookInput.error) return emit({})
  const root = projectRoot()
  const state = readPending()
  let changed = false
  for (const target of targetPaths(call)) {
    const key = path.resolve(target)
    const finding = core.proseAfterWrite(root, key)
    if (finding) {
      state.findings[key] = finding
      state.hardFindings[key] = core.hasHardProseFindings(root, key)
    } else {
      delete state.findings[key]
      delete state.hardFindings[key]
    }
    changed = true
  }
  if (changed) {
    state.stopAttempts = 0
    writePending(state)
  }
  emit({})
}

function sessionContext() {
  if (hookInput.invocationNum !== 0 || Number(hookInput.initialNumSteps || 0) > 1) return ""
  return core.sessionStartMessages(projectRoot(), {
    host: "antigravity",
    setupCommand: "story-setup",
    missingTargetMsg: "[story-setup] .story-deployed is missing target_cli; rerun story-setup.",
    wrongTargetMsg: "[story-setup] This deployment does not include antigravity; rerun story-setup and select Antigravity.",
    bookContextMsg: (bookRel, ctxRel) =>
      `[story context] Active book: ${bookRel}. Read ${ctxRel} before continuing long-form writing.`,
    bookProjectMsg: (bookRel) => `[story context] Detected writing project: ${bookRel}.`,
  }).join("\n")
}

function preInvocation() {
  const messages = [sessionContext(), pendingMessage(readPending())].filter(Boolean)
  emit(messages.length ? { injectSteps: messages.map((message) => ({ ephemeralMessage: message })) } : {})
}

function stop() {
  const state = readPending()
  // 只有 100% 确定性硬缺陷（落盘<200B/截断/AI拒绝语/占位符/工程词/紧邻复读）才在 Stop 强制拉回 1 次；
  // 仅剩风格/毒句式/重名提醒时不再强制 continue，保留 PreInvocation 软提醒即可。
  const message = hardPendingMessage(state)
  const termination = String(hookInput.terminationReason || "")
  const mayContinue = termination === "" || termination === "model_stop" || termination === "NO_TOOL_CALL"
  if (message && hookInput.fullyIdle !== false && mayContinue && state.stopAttempts < 1) {
    state.stopAttempts += 1
    writePending(state)
    return emit({ decision: "continue", reason: message })
  }
  emit({ decision: "stop" })
}

function main() {
  const event = process.argv[2] || ""
  try {
    if (event === "pre-tool-use") preToolUse()
    else if (event === "post-tool-use") postToolUse()
    else if (event === "pre-invocation") preInvocation()
    else if (event === "stop") stop()
    else {
      process.stderr.write(`unknown oh-story Antigravity hook event: ${event}\n`)
      process.exitCode = 2
    }
  } catch (error) {
    process.stderr.write(`[oh-story antigravity hook] ${error instanceof Error ? error.message : String(error)}\n`)
    if (event === "pre-tool-use") emit({ decision: "allow" })
    else if (event === "stop") emit({ decision: "stop" })
    else emit({})
  }
}

if (require.main === module) main()

module.exports = { isInside, targetPaths, pendingMessage }
