"use strict"

const fs = require("node:fs")
const path = require("node:path")
const { spawnSync } = require("node:child_process")

const CURRENT_AGENTS_VERSION = 49

function readSentinel(root) {
  const file = path.join(root, ".story-deployed")
  if (!fs.existsSync(file)) return null
  let text = ""
  try {
    text = fs.readFileSync(file, "utf8")
  } catch {
    return {}
  }
  const fields = {}
  for (const rawLine of text.split(/\r?\n/)) {
    const idx = rawLine.indexOf(":")
    if (idx <= 0) continue
    const key = rawLine.slice(0, idx).trim()
    if (!key || Object.prototype.hasOwnProperty.call(fields, key)) continue
    let value = rawLine.slice(idx + 1).trim()
    if (value.length >= 2 && ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'")))) {
      value = value.slice(1, -1).trim()
    }
    fields[key] = value
  }
  return fields
}

function agentsVersionNotice(root, options = {}) {
  const sentinel = options.sentinel !== undefined ? options.sentinel : readSentinel(root)
  if (sentinel === null) return ""
  const setupCmd = options.setupCommand || "/story-setup"
  const versionRaw = sentinel.agents_version || ""
  if (!/^[0-9]+$/.test(versionRaw)) {
    return `[WARN] .story-deployed 缺少数字 agents_version。重新运行 ${setupCmd}。`
  }
  const version = Number.parseInt(versionRaw, 10)
  if (version < CURRENT_AGENTS_VERSION) {
    return `[WARN] story-setup agents_version=${version} 低于 v${CURRENT_AGENTS_VERSION}。重新运行 ${setupCmd} 刷新 hooks、agents 和 references（部署后需新开会话）。`
  }
  if (version > CURRENT_AGENTS_VERSION) {
    return `[WARN] story-setup agents_version=${version} 高于本 hook 支持的 v${CURRENT_AGENTS_VERSION}。不要降级覆盖；请先更新 oh-story-claudecode。`
  }
  return ""
}

function realpathNative(value) {
  return typeof fs.realpathSync.native === "function"
    ? fs.realpathSync.native(value)
    : fs.realpathSync(value)
}

function canonicalPath(value) {
  let cur = path.resolve(value)
  const tail = []
  while (true) {
    try {
      const real = realpathNative(cur)
      return tail.length ? path.join(real, ...tail.reverse()) : real
    } catch {
      const parent = path.dirname(cur)
      if (parent === cur) return path.resolve(value)
      tail.push(path.basename(cur))
      cur = parent
    }
  }
}

function existingDir(value) {
  if (typeof value !== "string" || !value.trim()) return null
  try {
    const resolved = realpathNative(path.resolve(value))
    return fs.statSync(resolved).isDirectory() ? resolved : null
  } catch {
    return null
  }
}

function safeRelative(root, target) {
  try {
    const isInsideRel = (rel) =>
      Boolean(rel) && rel !== ".." && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel)
    const rel = path.relative(path.resolve(root), path.resolve(target))
    if (isInsideRel(rel)) return rel.split(path.sep).join("/")
    const canonRel = path.relative(canonicalPath(root), canonicalPath(target))
    if (isInsideRel(canonRel)) return canonRel.split(path.sep).join("/")
    return String(target)
  } catch {
    return String(target)
  }
}

function resolveTarget(root, target, base = root) {
  const normalized = String(target || "").replace(/\\/g, "/")
  if (path.isAbsolute(normalized)) return path.resolve(normalized)
  if (/^[A-Za-z]:\//.test(normalized)) return "/" + path.win32.normalize(normalized).replace(/\\/g, "/")
  return path.resolve(base || root, normalized)
}

function firstLine(file) {
  try {
    return fs.readFileSync(file, "utf8").split(/\r?\n/, 1)[0].trim()
  } catch {
    return ""
  }
}

const SKIP_DISCOVERY_DIRS = new Set(["node_modules", "拆文库", "对标"])

function isSkippedDiscoveryEntry(name) {
  return name.startsWith(".") || SKIP_DISCOVERY_DIRS.has(name)
}

function findFirst(base, maxDepth, predicate) {
  // maxDepth 与 `find -maxdepth N` 一致：root 的直属条目深度为 1，深度 N 的条目可见，N+1 不可见。
  if (maxDepth <= 0) return null
  let entries = []
  try {
    entries = fs.readdirSync(base, { withFileTypes: true })
  } catch {
    return null
  }
  for (const entry of entries) {
    if (isSkippedDiscoveryEntry(entry.name)) continue
    const full = path.join(base, entry.name)
    if (predicate(full, entry)) return full
  }
  if (maxDepth === 1) return null
  for (const entry of entries) {
    if (!entry.isDirectory() || isSkippedDiscoveryEntry(entry.name)) continue
    const found = findFirst(path.join(base, entry.name), maxDepth - 1, predicate)
    if (found) return found
  }
  return null
}

function discoverActiveBook(root) {
  const declared = firstLine(path.join(root, ".active-book"))
  if (declared) {
    const candidate = existingDir(resolveTarget(root, declared))
    if (candidate) {
      // root 也要按 realpath 比：existingDir 已把 candidate 解到真实路径，若这里用未解析的
      // root，项目根位于 symlink 下（macOS /tmp、/var，或软链的家目录/工作目录）时 rel 会
      // 假性以 ".." 开头，合法的 .active-book 被静默丢弃。bash 用 pwd -P、python 用
      // root.resolve()，此处对齐两端。
      const rel = path.relative(existingDir(root) || path.resolve(root), candidate)
      if (!rel.startsWith("..") && !path.isAbsolute(rel)) return candidate
    }
  }
  const tracking = findFirst(root, 4, (_full, entry) => entry.isDirectory() && entry.name === "追踪")
  if (tracking) return path.dirname(tracking)
  const body = findFirst(root, 4, (_full, entry) => entry.isDirectory() && entry.name === "正文")
  if (body) return path.dirname(body)
  const bodyFile = findFirst(root, 4, (_full, entry) => entry.isFile() && entry.name === "正文.md")
  return bodyFile ? path.dirname(bodyFile) : null
}

function discoverAllBooks(root) {
  const books = new Map()
  function walk(base, depth) {
    if (depth <= 0) return
    let entries = []
    try { entries = fs.readdirSync(base, { withFileTypes: true }) } catch { return }
    for (const entry of entries) {
      if (isSkippedDiscoveryEntry(entry.name)) continue
      const full = path.join(base, entry.name)
      if (entry.isDirectory() && (entry.name === "追踪" || entry.name === "正文")) {
        books.set(path.dirname(full), path.dirname(full))
      } else if (entry.isFile() && entry.name === "正文.md") {
        books.set(path.dirname(full), path.dirname(full))
      }
    }
    if (depth === 1) return
    for (const entry of entries) {
      if (!entry.isDirectory() || isSkippedDiscoveryEntry(entry.name)) continue
      walk(path.join(base, entry.name), depth - 1)
    }
  }
  walk(root, 4)
  return [...books.values()]
}

function inspectTrackingCheckpoint(book, requireState = false, expectedLastCommitted = null) {
  const state = path.join(book, "追踪", "_tracking-state.json")
  if (!fs.existsSync(state)) {
    return {
      hard: requireState
        ? `追踪/_tracking-state.json 缺失；已有正文项目走 /story-import 的「旧追踪项目迁移」重建追踪（不必重跑全书拆解），新书先用 tracking_commit.js init 初始化`
        : null,
      warnings: [],
    }
  }
  let document
  try {
    document = JSON.parse(fs.readFileSync(state, "utf8"))
  } catch {
    return {
      hard: `追踪/_tracking-state.json 无法解析；停止写正文并重新 /story-import，不能猜测或手补状态`,
      warnings: [],
    }
  }
  if (!document || typeof document !== "object" || Array.isArray(document) || document.schema_version !== 4) {
    return {
      hard: `追踪/_tracking-state.json 不是当前 schema_version=4；停止写正文并重新 /story-import，不保留旧结构兼容路径`,
      warnings: [],
    }
  }
  if (!Number.isInteger(document.state_revision)) {
    return {
      hard: `追踪/_tracking-state.json 缺少整数 state_revision；停止写正文并重新 /story-import`,
      warnings: [],
    }
  }
  if (expectedLastCommitted !== null && !Number.isInteger(document.last_committed_chapter)) {
    return {
      hard: `追踪/_tracking-state.json 缺少整数 last_committed_chapter；停止写正文并重新 /story-import`,
      warnings: [],
    }
  }

  // 以下两项属协作/创作灵活性信号（作者可能手工改了追踪笔记或有意跳章起草），不作硬拦截，
  // 改由软门禁提醒 Agent 重点核实后再决定是否重建派生视图或补提交前一章。
  const warnings = []
  const context = path.join(book, "追踪", "上下文.md")
  let contextRevision = null
  try {
    const match = fs.readFileSync(context, "utf8").match(/状态修订：(\d+)/)
    if (match) contextRevision = Number(match[1])
  } catch {}
  if (contextRevision !== document.state_revision) {
    const shown = contextRevision === null ? "缺失" : contextRevision
    warnings.push(
      `追踪/上下文.md 状态修订 ${shown} 与 _tracking-state.json 的 ${document.state_revision} 不一致——请核实作者是否手工编辑了追踪文件；如需按 JSON 重建派生视图，再提交 mode=revision 事务（expected_state_revision 取 追踪/_tracking-state.json 的 state_revision 字段）`
    )
  }
  if (expectedLastCommitted !== null) {
    // 章号已在追踪范围内 = 回炉/改名/留原稿备份，不是首建新章：跳过顺序提醒。
    if (expectedLastCommitted >= document.last_committed_chapter && document.last_committed_chapter !== expectedLastCommitted) {
      warnings.push(
        `追踪已提交到第${document.last_committed_chapter}章，现在首建第${expectedLastCommitted + 1}章——请确认这是否为作者有意跳章起草；若漏提交第${expectedLastCommitted}章，建议先补提交第${expectedLastCommitted}章追踪事务再继续`
      )
    }
  }
  return { hard: null, warnings }
}

function trackingCheckpointIssue(book, requireState = false, expectedLastCommitted = null) {
  return inspectTrackingCheckpoint(book, requireState, expectedLastCommitted).hard
}

function continuityFindings(root) {
  const messages = []
  for (const book of discoverAllBooks(root)) {
    const bodyDir = path.join(book, "正文")
    let chapters = []
    try {
      chapters = fs.readdirSync(bodyDir)
        .filter((file) => /^第.*章.*\.md$/.test(file))
        .map((file) => path.join(bodyDir, file))
    } catch {}

    const context = path.join(book, "追踪", "上下文.md")
    const checkpoint = inspectTrackingCheckpoint(book, chapters.length > 0)
    if (checkpoint.hard) {
      messages.push(`[continuity] ${safeRelative(root, book)}：${checkpoint.hard}。`)
    }
    for (const warning of checkpoint.warnings) {
      messages.push(`[continuity] ${safeRelative(root, book)}：${warning}。`)
    }
    if (chapters.length && fs.existsSync(context)) {
      try {
        const newest = Math.max(...chapters.map((file) => fs.statSync(file).mtimeMs))
        const contextTime = fs.statSync(context).mtimeMs
        if (newest > contextTime + 1000) {
          const latest = chapters.reduce((left, right) => fs.statSync(left).mtimeMs > fs.statSync(right).mtimeMs ? left : right)
          messages.push(`[continuity] ${safeRelative(root, book)}：正文已更新到「${path.basename(latest)}」但续写状态卡更早——为该章提交 tracking_commit.js 事务、check 通过后再续写，禁止分别手改 上下文.md/伏笔.md。`)
        }
      } catch {}
    }

    // 续写状态卡预算：上下文.md 由事务工具整份重建，硬上限 12288 字节。
    if (fs.existsSync(context)) {
      try {
        const contextSize = fs.statSync(context).size
        if (contextSize > 12288) {
          messages.push(`[continuity] ${safeRelative(root, book)}：追踪/上下文.md 已 ${contextSize} 字节，超出续写状态卡预算 12288 字节——提交一份 mode=revision 事务让 tracking_commit.js 整份重建，不要手改也不要继续追加。`)
        }
      } catch {}
    }

    const titles = new Map()
    for (const chapter of chapters) {
      const match = path.basename(chapter, ".md").match(/^第0*\d+章[_\- 　]+(.+)$/)
      if (!match) continue
      const title = match[1].trim()
      if (title) titles.set(title, [...(titles.get(title) || []), path.basename(chapter)])
    }
    for (const [title, files] of titles.entries()) {
      if (files.length > 1) {
        messages.push(`[continuity] ${safeRelative(root, book)}：${files.length} 章标题重复「${title}」（${files.join("、").slice(0, 60)}），建议改名。`)
      }
    }
  }
  return messages
}

function readShellWord(value, start) {
  let word = ""
  let quote = ""
  let escaped = false
  let started = false
  let index = start
  for (; index < value.length; index++) {
    const ch = value[index]
    if (escaped) {
      word += ch
      escaped = false
      started = true
      continue
    }
    if (ch === "\\" && quote !== "'") {
      word += ch
      escaped = true
      started = true
      continue
    }
    if (quote) {
      if (ch === quote) quote = ""
      else word += ch
      started = true
      continue
    }
    if (ch === '"' || ch === "'") {
      quote = ch
      started = true
      continue
    }
    if ([" ", "\t", "\r", "\n", ";", "&", "|", "<", ">", "(", ")"].includes(ch)) break
    word += ch
    started = true
  }
  return { word: started ? word : "", next: index }
}

function readHeredocDelimiter(value, start) {
  let word = ""
  let quote = ""
  let escaped = false
  let started = false
  let index = start
  for (; index < value.length; index++) {
    const ch = value[index]
    if (escaped) {
      word += ch
      escaped = false
      started = true
      continue
    }
    if (ch === "\\" && quote !== "'") {
      const next = value[index + 1] || ""
      if (quote === '"' && !["$", "`", '"', "\\", "\n"].includes(next)) {
        word += ch
      } else {
        escaped = true
      }
      started = true
      continue
    }
    if (quote) {
      if (ch === quote) quote = ""
      else word += ch
      started = true
      continue
    }
    if (ch === '"' || ch === "'") {
      quote = ch
      started = true
      continue
    }
    if ([" ", "\t", "\r", "\n", ";", "&", "|", "<", ">", "(", ")"].includes(ch)) break
    word += ch
    started = true
  }
  return { word: started ? word : "", next: index }
}

function heredocDeclarations(line) {
  const declarations = []
  let quote = ""
  let escaped = false
  for (let index = 0; index < line.length; index++) {
    const ch = line[index]
    if (escaped) {
      escaped = false
      continue
    }
    if (ch === "\\" && quote !== "'") {
      escaped = true
      continue
    }
    if (quote) {
      if (ch === quote) quote = ""
      continue
    }
    if (ch === '"' || ch === "'") {
      quote = ch
      continue
    }
    if (ch !== "<" || line[index + 1] !== "<" || line[index - 1] === "<" || line[index + 2] === "<") continue
    let cursor = index + 2
    let stripTabs = false
    if (line[cursor] === "-") {
      stripTabs = true
      cursor++
    }
    while (line[cursor] === " " || line[cursor] === "\t") cursor++
    const parsed = readHeredocDelimiter(line, cursor)
    if (parsed.word) declarations.push({ delimiter: parsed.word, stripTabs })
    index = Math.max(index, parsed.next - 1)
  }
  return declarations
}

function maskHeredocBodies(command) {
  const pending = []
  return String(command).split("\n").map((line) => {
    if (pending.length) {
      const current = pending[0]
      const comparable = current.stripTabs ? line.replace(/^\t+/, "") : line
      if (comparable === current.delimiter) {
        pending.shift()
        return line
      }
      return " ".repeat(line.length)
    }
    pending.push(...heredocDeclarations(line))
    return line
  }).join("\n")
}

function commandWordIndex(words) {
  let index = 0
  while (index < words.length) {
    while (index < words.length && (/^[A-Za-z_][A-Za-z0-9_]*=/.test(words[index]) || words[index] === "noglob")) index++
    if (words[index] === "command") {
      index++
      while (index < words.length) {
        const option = words[index]
        if (option === "--") { index++; break }
        if (option === "-v" || option === "-V" || /^-[p]*[vV]/.test(option)) return words.length
        if (option === "-p" || /^-p+$/.test(option)) { index++; continue }
        break
      }
      continue
    }
    if (words[index] === "env") {
      index++
      while (index < words.length) {
        const option = words[index]
        if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(option) || ["-i", "--ignore-environment"].includes(option)) {
          index++
          continue
        }
        if (option === "-u" || option === "--unset") {
          index += 2
          continue
        }
        if (option.startsWith("--unset=") || (/^-u.+/.test(option) && option !== "-u")) {
          index++
          continue
        }
        if (option === "--") index++
        break
      }
      continue
    }
    break
  }
  return index
}

function nestedShellCommand(args) {
  const valueOptions = new Set(["-o", "+o", "-O", "+O"])
  for (let index = 0; index < args.length; index++) {
    const option = args[index]
    if (option === "--") return ""
    if (option === "-c" || (/^-[^-]+$/.test(option) && option.slice(1).includes("c"))) {
      return args[index + 1] || ""
    }
    if (valueOptions.has(option)) {
      index++
      continue
    }
    if (!option.startsWith("-") && !option.startsWith("+")) break
  }
  return ""
}

function commandSubstitutions(command) {
  const value = String(command)
  const substitutions = []
  let quote = ""
  let escaped = false
  for (let index = 0; index < value.length; index++) {
    const ch = value[index]
    if (escaped) {
      escaped = false
      continue
    }
    if (ch === "\\" && quote !== "'") {
      escaped = true
      continue
    }
    if (quote === "'") {
      if (ch === "'") quote = ""
      continue
    }
    if (ch === '"') {
      quote = quote === '"' ? "" : '"'
      continue
    }
    if (!quote && ch === "'") {
      quote = "'"
      continue
    }
    if (ch === "$" && value[index + 1] === "(" && value[index + 2] !== "(") {
      let depth = 1
      let innerQuote = ""
      let innerEscaped = false
      let end = index + 2
      for (; end < value.length; end++) {
        const inner = value[end]
        if (innerEscaped) { innerEscaped = false; continue }
        if (inner === "\\" && innerQuote !== "'") { innerEscaped = true; continue }
        if (innerQuote) {
          if (inner === innerQuote) innerQuote = ""
          continue
        }
        if (inner === '"' || inner === "'") { innerQuote = inner; continue }
        if (inner === "(") depth++
        else if (inner === ")" && --depth === 0) break
      }
      if (depth === 0) {
        substitutions.push(value.slice(index + 2, end))
        index = end
      }
      continue
    }
    if (ch === "`") {
      let end = index + 1
      let tickEscaped = false
      for (; end < value.length; end++) {
        const inner = value[end]
        if (tickEscaped) { tickEscaped = false; continue }
        if (inner === "\\") { tickEscaped = true; continue }
        if (inner === "`") break
      }
      if (end < value.length) {
        substitutions.push(value.slice(index + 1, end))
        index = end
      }
    }
  }
  return substitutions
}

// keepAll：命令里有 cd 时，相对目标要先接上 cd 目录再判是不是正文（`cd 正文 && cat > 第3章.md`），
// 所以先全部取出，由调用方接好目录后再过滤。
function redirectTargets(command, keepAll = false) {
  const value = String(command)
  const targets = []
  let quote = ""
  let escaped = false
  for (let index = 0; index < value.length; index++) {
    const ch = value[index]
    if (escaped) { escaped = false; continue }
    if (ch === "\\" && quote !== "'") { escaped = true; continue }
    if (quote) {
      if (ch === quote) quote = ""
      continue
    }
    if (ch === '"' || ch === "'") { quote = ch; continue }
    if (ch !== ">") continue
    let cursor = index + (value[index + 1] === ">" ? 2 : 1)
    if (value[cursor] === "|" || value[cursor] === "&") cursor++
    while (value[cursor] === " " || value[cursor] === "\t") cursor++
    const parsed = readShellWord(value, cursor)
    if (keepAll || parsed.word.includes("正文")) targets.push(parsed.word)
    index = Math.max(index, parsed.next - 1)
  }
  return targets
}

function writeOperands(command, args) {
  const operands = []
  const valueOptions = command === "touch"
    ? new Set(["-d", "--date", "-r", "--reference", "-t", "--time"])
    : new Set()
  let options = true
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]
    if (options && arg === "--") {
      options = false
      continue
    }
    if (options && valueOptions.has(arg)) {
      i++
      continue
    }
    if (options && [...valueOptions].some((option) => option.startsWith("--") && arg.startsWith(`${option}=`))) continue
    if (options && arg.startsWith("-") && arg !== "-") continue
    operands.push(arg)
  }
  return operands
}

function commandBasename(value) {
  const parts = String(value || "").split(/[\\/]/)
  return parts[parts.length - 1]
}

// 目录形态的落盘目标一律用 "/" 拼：path.join 在 Windows 产出反斜杠，会让三端 parity 的
// 逐字比较在 Windows 上错开（resolveTarget 之后也会把 \ 归一成 /，这里先统一即可）。
function joinPosix(directory, name) {
  return `${String(directory).replace(/[\\/]+$/, "")}/${name}`
}

function copyLikeTargets(command, args) {
  const positionals = []
  let targetDirectory = ""
  let directoryOnly = false
  let options = true
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]
    if (options && arg === "--") {
      options = false
      continue
    }
    if (options && (arg === "-t" || arg === "--target-directory")) {
      targetDirectory = args[++i] || ""
      continue
    }
    if (options && arg.startsWith("--target-directory=")) {
      targetDirectory = arg.slice("--target-directory=".length)
      continue
    }
    if (options && command === "install" && (arg === "-d" || arg === "--directory")) {
      directoryOnly = true
      continue
    }
    if (options && arg.startsWith("-") && arg !== "-") continue
    positionals.push(arg)
  }
  if (directoryOnly || !positionals.length) return []
  if (targetDirectory) {
    return positionals.map((source) => joinPosix(targetDirectory, commandBasename(source)))
  }
  if (positionals.length < 2) return []
  const destination = positionals[positionals.length - 1]
  const normalized = destination.replace(/\\/g, "/")
  if (normalized.endsWith("/") || normalized.split("/").pop() === "正文") {
    return positionals.slice(0, -1).map((source) => joinPosix(destination, commandBasename(source)))
  }
  return [destination]
}

function extractProseTargets(command, depth = 0) {
  const targets = []
  const scannable = maskHeredocBodies(command)
  if (depth < 8) {
    for (const nested of commandSubstitutions(scannable)) {
      targets.push(...extractProseTargets(nested, depth + 1))
    }
  }
  // `cd 书目录 && cat > 正文/...`：相对写入目标要接在 cd 之后的目录上，否则守卫按会话目录去找细纲，
  // 把有细纲的章误报成缺细纲。命令里没有 cd 时保持整条命令扫描重定向的原行为。
  // `>|`、`>&file`、`&>` 是重定向，不是管道或后台符；先统一成 `>`，免得切段时把目标切丢。
  const segments = shellSegments(scannable.replace(/&>/g, " >").replace(/>\|/g, ">").replace(/>&(?!\d)/g, ">"))
  const parsed = segments.map((raw) => {
    const words = shellWords(beforeShellRedirection(raw))
    const commandIndex = commandWordIndex(words)
    return { raw, name: commandBasename(words[commandIndex]), args: words.slice(commandIndex + 1) }
  })
  const hasCd = parsed.some((item) => item.name === "cd")
  if (!hasCd) targets.push(...redirectTargets(scannable))
  let cwd = ""
  const isAbsolute = (value) => /^([\\/~]|[A-Za-z]:[\\/])/.test(value)
  const underCwd = (value) => (cwd && !isAbsolute(value) ? joinPosix(cwd, value) : value)
  for (const { raw, name: commandName, args: commandArgs } of parsed) {
    // 引号感知分词（同 shellWords）：/\s+/ 会把 cp draft.md "my book/正文/第1章.md" 的目标切碎，
    // 末位取到 book/正文/第1章.md —— 判到另一本书上（那本有细纲就直接放行）。
    if (commandName === "cd") {
      const directory = commandArgs.find((arg) => !arg.startsWith("-"))
      if (directory) cwd = isAbsolute(directory) || !cwd ? directory : joinPosix(cwd, directory)
      continue
    }
    if (hasCd) targets.push(...redirectTargets(raw, true).map(underCwd).filter((target) => target.includes("正文")))
    if (["sh", "bash", "dash", "ksh", "zsh"].includes(commandName)) {
      const nested = nestedShellCommand(commandArgs)
      if (nested) targets.push(...extractProseTargets(nested, depth + 1))
    }
    if (commandName === "tee" || commandName === "touch") {
      for (const destination of writeOperands(commandName, commandArgs).map(underCwd)) {
        if (destination.includes("正文")) targets.push(destination)
      }
    }
    if (commandName === "cp" || commandName === "mv" || commandName === "install") {
      for (const destination of copyLikeTargets(commandName, commandArgs).map(underCwd)) {
        if (destination.includes("正文")) targets.push(destination)
      }
    }
  }
  return [...new Set(targets.filter(Boolean))]
}

// apply_patch 目标抽取。只认 Add/Update 会漏掉 `*** Move to:`——它是 Update File 段的子指令
// （apply_patch 的改名/搬家形态），落盘路径是**目的地**，源路径搬完就不存在了。此前
// `*** Update File: draft.md` + `*** Move to: 书/正文/第9章.md` 只抽到 draft.md：细纲门放行
// （draft.md 不是正文），写后兜底网也扫的是已经不存在的源 —— 一份没细纲的草稿能直接搬进 正文/。
// 故 Move 用目的地**顶替**同段的源目标（不是追加：源已不在，拿它去查会误伤/空扫）。
// Delete File 一律不入表（两端一致）：删除不是写入，proseBlockReason 对已存在的正文本就放行、
// 删完文件也不在了没东西可扫，认它只会给「删稿」误报；但 Delete 段也能带 Move to（搬走后删源），
// 那条 Move 的目的地照样要进表，故 Delete 只清掉待顶替的源槽位。
function extractPatchTargets(patchText) {
  const targets = []
  let sourceIndex = -1
  for (const line of String(patchText).split(/\r?\n/)) {
    // apply_patch grammar 的控制行必须从第 0 列开始；diff 上下文行固定以空格开头。
    // 先 trim 会把正文里的 ` *** Move to: notes.md` 伪装成搬家指令，顶掉真实扫描目标。
    const file = line.match(/^\*\*\* (Add|Update|Delete) File: (.+)$/)
    if (file) {
      if (file[1] === "Delete") {
        sourceIndex = -1
        continue
      }
      targets.push(file[2].trim())
      sourceIndex = targets.length - 1
      continue
    }
    const move = line.match(/^\*\*\* Move to: (.+)$/)
    if (move) {
      const destination = move[1].trim()
      if (!destination) continue
      if (sourceIndex >= 0) targets[sourceIndex] = destination
      else targets.push(destination)
      sourceIndex = -1
    }
  }
  return targets
}

// 未展开的 shell 变量：$VAR / ${VAR} / $(cmd)。
const UNEXPANDED_SHELL_VAR = /\$(\{[A-Za-z_][A-Za-z0-9_]*\}|[A-Za-z_][A-Za-z0-9_]*|\()/

// 「去味:跳过」豁免标记：文件首 6 行内的 `<!-- 去味:跳过 -->`，冒号全角半角都认，注释内可有
// 空格/Tab；裸写不在注释里的不算。与 storyctl.js DESLOP_SKIP 同一语法（由 test-story-hook-core.mjs 校验）。
const DESLOP_SKIP_MARKER = /<!--[ \t]*去味[ \t]*(：|:)[ \t]*跳过[ \t]*-->/
function hasDeslopSkipMarker(text) {
  return DESLOP_SKIP_MARKER.test(text.split(/\r?\n/).slice(0, 6).join("\n"))
}

// 细纲「实质为空」：去掉文件头 BOM 与每行行首的 Markdown 标题标记（空格/Tab 后接的 #）后，
// 剩下的非空白字符（空白 = ASCII 空白 + 全角空格）不足 OUTLINE_MIN_CHARS 个码点。标题文字照算
// （`## 核心事件：…` 这种把内容写在标题行上的细纲是写了东西的）。只量写没写东西，
// 不查 v0.8 细纲字段——旧书的细纲格式各异，照样放行。读不了（权限/是目录）或不是合法 UTF-8
// （GBK 等旧编码，各端解码计数口径不同）都按非空放行（宁可漏拦）。
// 五端共用本核，边界行为由 scripts/test-story-hook-core.mjs 覆盖。
const OUTLINE_MIN_CHARS = 30
function outlineIsEmpty(file) {
  let text
  try {
    const bytes = fs.readFileSync(file)
    text = bytes.toString("utf8")
    if (!Buffer.from(text, "utf8").equals(bytes)) return false
  } catch {
    return false
  }
  if (text.startsWith("\uFEFF")) text = text.slice(1)
  const body = text.split("\n").map((line) => line.replace(/^[ \t]*#+/, "")).join("")
  return Array.from(body.replace(/[ \t\r\n\f\v\u3000]/g, "")).length < OUTLINE_MIN_CHARS
}

function hasShortProjectMeta(dir) {
  return fs.existsSync(path.join(dir, "设定.md")) || fs.existsSync(path.join(dir, "题材与大纲.md"))
}

// ── 长短篇 Hook 策略分离（单文件五端共用，内部按长短篇彻底解耦）─────────────────
function classifyProseTarget(absolute) {
  if (typeof absolute !== "string" || !absolute) return null
  const base = path.basename(absolute)
  const dir = path.dirname(absolute)
  if (base === "正文.md") {
    return { kind: "short", book: dir, chapter: null }
  }
  if (path.basename(dir) === "正文" && /^第.*章.*\.md$/.test(base)) {
    const match = base.match(/^第0*(\d+)章/)
    return { kind: "long", book: path.dirname(dir), chapter: match ? match[1] : null }
  }
  return null
}

function classifyBookKind(book) {
  if (existingDir(path.join(book, "正文")) || existingDir(path.join(book, "追踪"))) return "long"
  if (fs.existsSync(path.join(book, "正文.md"))) return "short"
  return "unknown"
}

const SHORT_HOOK_POLICY = Object.freeze({
  kind: "short",
  isProsePath(target) {
    return hasShortProjectMeta(target.book) || fs.existsSync(path.join(target.book, "小节大纲.md"))
  },
  blockReason(root, absolute, target) {
    if (fs.existsSync(absolute)) return null
    if (fs.existsSync(path.join(root, "拆文库", path.basename(target.book)))) return null
    if (!hasShortProjectMeta(target.book)) return null
    if (!fs.existsSync(path.join(target.book, "小节大纲.md"))) {
      return `⛔ 写正文被拦截：${safeRelative(root, absolute)} 缺少同目录 小节大纲.md。先按 story-short-write 完成「小节大纲.md」再写正文。`
    }
    return null
  },
  preWriteWarnings() {
    return []
  },
  rescanHint() {
    return "完整扫描：node <skill>/scripts/check-ai-patterns.js --check <正文文件>"
  },
  toxicConfig: Object.freeze({
    notIsThreshold: (scale) => Math.max(6, Math.round(3 * scale)),
    checkTrailerEnding: (docChars) => docChars >= TOXIC_SHORT_TRAILER_MIN_CHARS,
    trailerPatternSource: () => TOXIC_TRAILER_CLICHE_PATTERN.source,
    trailerEndingFix: "删结尾预告腔，停在具体决定、动作、画面或首尾呼应的台词上。",
    trailerSummaryFix: "删结尾状态总结句，收尾落到具体动作、清算画面或台词，别替读者盖章。",
    footer: (rescan) => `短篇风格复核提醒（非阻断；确属情绪或节奏需要可保留）。${rescan}`,
  }),
  afterWriteSectionHeader(hasHard) {
    return hasHard
      ? "【退化/工程词/毒句式】（硬信号：截断/拒绝语/工程词→重写该段；毒句式→就地改写；命中即处理，别留给后文）"
      : "【短篇风格复核提醒（非阻断）】（确属情绪、反转或节奏需要可保留，其余精修时一并处理）"
  },
  afterWriteLead(hasHard) {
    return hasHard
      ? "轻量确定性网自动复扫（模型无关，防主会话漏跑收尾）。按类型处理后复扫到净："
      : "轻量确定性网自动复扫（短篇软提醒，非阻断）："
  },
  extraAfterWriteFindings() {
    return []
  },
  detectGaps(book, bookName) {
    const warnings = []
    if (!fs.existsSync(path.join(book, "小节大纲.md"))) {
      warnings.push(`[WARN] ${bookName}：已有正文但缺少 小节大纲.md，建议先搭大纲。`)
    }
    return warnings
  },
})

const LONG_HOOK_POLICY = Object.freeze({
  kind: "long",
  isProsePath(target) {
    // 大纲/追踪/设定 must be directories; 设定.md a file (unified across all 5 Node hook hosts).
    return ["大纲", "追踪", "设定"].some((name) => existingDir(path.join(target.book, name)))
      || fs.existsSync(path.join(target.book, "设定.md"))
  },
  blockReason(root, absolute, target) {
    if (!target.chapter) return null
    const { book, chapter } = target
    const state = path.join(book, "追踪", "_tracking-state.json")
    // 这是守卫的 canonical case：agent 可能在任何脚手架存在前就首建 {书}/正文/第N章.md。
    // 是否“像一本书”不能作为放行条件；相对路径误判应在宿主 adapter 按 cwd 正确解析，而不是
    // 让核心守卫 fail open。
    // story-import 在复制既有正文、尚未执行 tracking init 的窗口可以写；一旦 state 存在，
    // 即进入当前追踪协议，不再因为保留了 拆文库/ 分析资产而永久绕过守卫。
    if (fs.existsSync(path.join(root, "拆文库", path.basename(book))) && !fs.existsSync(state)) return null
    const exists = fs.existsSync(absolute)
    const outlineDir = path.join(book, "大纲")
    let found = false
    if (!exists) {
      const chapterNum = Number(chapter)
      let outlines = []
      try {
        outlines = fs.readdirSync(outlineDir).filter((file) => {
          const single = file.match(/^细纲_第0*(\d+)章.*\.md$/)
          if (single) return Number(single[1]) === chapterNum
          const range = file.match(/^细纲_第0*(\d+)[-–—~～至到]第?0*(\d+)章.*\.md$/)
          if (range) {
            const start = Number(range[1])
            const end = Number(range[2])
            return start <= end && chapterNum >= start && chapterNum <= end
          }
          return false
        }).sort()
      } catch {}
      found = outlines.length > 0
      // 同章有多份细纲（单章/区间、补零差异/带标题）时任一份写了内容就放行。
      if (found && outlines.every((file) => outlineIsEmpty(path.join(outlineDir, file)))) {
        return `⛔ 写正文被拦截：第 ${chapter} 章的细纲（${safeRelative(root, path.join(outlineDir, outlines[0]))}）是空的（不计 # 号和空白不到 ${OUTLINE_MIN_CHARS} 字）。先按 story-long-write 单章流程把细纲写完整（这章发生什么、主角做什么选择），再写正文。`
      }
      if (!found) {
        // `cat > "$PROJ/正文/第001章.md"` 这类目标里的 shell 变量守卫展开不了，书目录按字面拼出来
        // 必然找不到细纲。仍然拦（fail closed），但如实说路径没解析出来，不谎报「缺少细纲」。
        if (UNEXPANDED_SHELL_VAR.test(safeRelative(root, absolute)) && !fs.existsSync(book)) {
          return `⛔ 写正文被拦截：写入路径含未展开的 shell 变量（${safeRelative(root, absolute)}），守卫无法确认对应细纲。改用字面项目路径（如 书名/正文/第${chapter.padStart(3, "0")}章_标题.md）重新写入。`
        }
        return `⛔ 写正文被拦截：第 ${chapter} 章缺少细纲（${safeRelative(root, outlineDir)}/细纲_第${chapter.padStart(3, "0")}章.md）。先按 story-long-write 单章流程补建细纲再写正文。`
      }
    }
    const checkpointIssue = trackingCheckpointIssue(book, true, exists ? null : Number(chapter) - 1)
    if (checkpointIssue) {
      return `⛔ 写正文被拦截：${safeRelative(root, book)} 的${checkpointIssue}。`
    }
    return null
  },
  preWriteWarnings(root, absolute, target) {
    if (!target.chapter) return []
    const { book, chapter } = target
    const state = path.join(book, "追踪", "_tracking-state.json")
    if (fs.existsSync(path.join(root, "拆文库", path.basename(book))) && !fs.existsSync(state)) return []
    const exists = fs.existsSync(absolute)
    const warnings = []

    const checkpoint = inspectTrackingCheckpoint(book, true, exists ? null : Number(chapter) - 1)
    if (!checkpoint.hard) {
      for (const item of checkpoint.warnings) {
        warnings.push(`⚠ 写前复核提醒（${safeRelative(root, book)}）：${item}。`)
      }
    }

    if (!exists) {
      const prevNum = Number(chapter) - 1
      if (prevNum >= 1) {
        let prevFile = null
        try {
          // readdir 顺序在 ext4/overlayfs 上是哈希序：排除 _原稿_ 备份并排序，保证五端取到同一「上一章」。
          const candidates = fs.readdirSync(path.dirname(absolute))
            .filter((file) => {
              const pm = file.match(/^第0*(\d+)章.*\.md$/)
              return pm && Number(pm[1]) === prevNum && !file.includes("_原稿_")
            })
            .sort()
          if (candidates.length) prevFile = path.join(path.dirname(absolute), candidates[0])
        } catch {}
        if (prevFile) {
          let prevText = null
          try { prevText = fs.readFileSync(prevFile, "utf8") } catch {}
          if (prevText !== null && !hasDeslopSkipMarker(prevText)) {
            const hits = toxicPhraseFindings(prevText, loadStyleWhitelist(prevFile)).filter((line) => line.startsWith("第"))
            if (hits.length) {
              const shown = hits.slice(0, 6)
              const more = hits.length - shown.length
              let note = `⚠ 写前复核提醒（非阻断）：上一章（${path.basename(prevFile)}）检出 ${hits.length} 处疑似 AI 毒句式，建议开写第 ${chapter} 章前重点复核（确认剧情需要可保留，或按单章检查收口）：\n${shown.join("\n")}`
              if (more > 0) note += `\n（另有 ${more} 处，${toxicRescanHint(prevFile)}）`
              warnings.push(note)
            }
          }
        }
      }
    }

    return warnings
  },
  rescanHint(_absolute, target) {
    if (target && target.chapter) {
      return `完整检查：node <story-long-write>/scripts/storyctl.js chapter check --project <书目录> --chapter ${target.chapter}`
    }
    return "完整扫描：node <skill>/scripts/check-ai-patterns.js --check <正文文件>"
  },
  toxicConfig: Object.freeze({
    notIsThreshold: (scale) => TOXIC_NOT_IS_MIN_HITS * scale,
    checkTrailerEnding: () => true,
    trailerPatternSource: () => TOXIC_TRAILER_PATTERN.source,
    trailerEndingFix: "删章尾预告腔，用正在发生的动作或画面收章。",
    trailerSummaryFix: "删章尾状态总结句，细纲的结尾设定要落成最后的具体动作、画面或台词。",
    footer: (rescan) => `风格软门禁复核提醒（非阻断）：优先自然改写，确属剧情需要可保留并在提交时用 --ack 说明理由。${rescan}`,
  }),
  afterWriteSectionHeader() {
    return "【退化/工程词/毒句式】（硬信号：截断/拒绝语/工程词→重写该段；毒句式→就地改写；命中即处理，别留给下一章）"
  },
  afterWriteLead() {
    return "轻量确定性网自动复扫（模型无关，防主会话漏跑收尾）。按类型处理后复扫到净："
  },
  extraAfterWriteFindings(absolute) {
    return duplicateTitleFindings(absolute)
  },
  detectGaps(book, bookName) {
    const warnings = []
    const bodyDir = path.join(book, "正文")
    const settingDir = path.join(book, "设定")
    const trackingDir = path.join(book, "追踪")
    const outlineDir = path.join(book, "大纲")

    const hasBodyDir = existingDir(bodyDir)
    const chapterCount = hasBodyDir ? countMarkdownFiles(bodyDir) : 0
    const settingCount = existingDir(settingDir) ? countMarkdownFiles(settingDir) : 0
    if (chapterCount > 10 && settingCount < 3) {
      warnings.push(`[WARN] ${bookName}：正文 ${chapterCount} 章，但设定文件只有 ${settingCount} 个，建议补充设定。`)
    }

    const foreshadowFile = path.join(trackingDir, "伏笔.md")
    if (fs.existsSync(foreshadowFile) && hasAbnormalForeshadowing(foreshadowFile)) {
      warnings.push(`[WARN] ${bookName}：伏笔.md 中检测到过期或异常的伏笔条目，建议跑 /story-review lean 或做一次伏笔审计。`)
    }

    if (hasBodyDir && !existingDir(outlineDir)) {
      warnings.push(`[WARN] ${bookName}：已有 正文/ 但缺少 大纲/，建议先搭大纲。`)
    }
    return warnings
  },
})

const HOOK_POLICIES = Object.freeze({
  long: LONG_HOOK_POLICY,
  short: SHORT_HOOK_POLICY,
})

function proseBlockReason(root, absolute) {
  const target = classifyProseTarget(absolute)
  return target ? HOOK_POLICIES[target.kind].blockReason(root, absolute, target) : null
}

// 写正文前软门禁提醒（非阻断）：只承载启发式/协作灵活性信号，永不拦截 Write/Edit/Bash。
function prosePreWriteWarnings(root, absolute) {
  const target = classifyProseTarget(absolute)
  return target ? HOOK_POLICIES[target.kind].preWriteWarnings(root, absolute, target) : []
}

function formatPreWriteAdvisory(warnings) {
  const unique = [...new Set((warnings || []).filter(Boolean))]
  if (!unique.length) return ""
  return `=== 写正文前软门禁提醒（非阻断，请重点复核）===\n${unique.join("\n\n")}\n=== 本次写入已放行；如属作者有意安排可继续，否则请顺手处理 ===`
}

// 收尾标点集与深扫 oracle check-degeneration.js 的 findTruncation 对齐（[。！？!?…~～—”"’'』」）)】}》.]）：
// 】/}/》/）是章尾系统面板、微信短讯、书名号或括号收束符，不该被判「疑似截断」。
const TERMINAL = new Set(Array.from("。！？…”』」）)!?.~～—】］]}》\"’'"))
const SOFT_PATTERNS = [
  // 型号后缀（AI语言模型/AI助手/人工智能语言模型/AI模型/AI大模型）必须可选吃掉：否则前视断言
  // 紧跟在「AI」后面看到的是「语」/「助」/「模」，最典型的退化开场整类漏检。
  [/作为(一个)?(AI|人工智能|大?语言模型|智能助手|聊天助手)(?:语言模型|大?模型|助手|机器人)?(?=，|,|。|、|；|;|：|:|！|!|？|\?|\s|）|\)|」|』|"|】|我|无法|不能|没法|$)/, "AI 自指"],
  [/^(Sure|Certainly|Here'?s|As an AI|I (?:cannot|can't|am unable|apologize))/, "英文 AI 腔"],
  [/我(无法|不能)(继续(写|创作|生成|下去|输出)?|生成(内容|文本|正文)?|创作|续写|写作|完成(这个|本)?(章|篇|创作|请求)?)/, "生成拒绝语"],
]
// 纯写作流水线 Tier-1 工程词：与 check-degeneration.js META_TIER1_RE 对齐，扫描引号与【】面板外，
// 避免系统流【任务描述：…】或写手题材台词被硬拦截（任务描述已下沉至 check-degeneration.js tier2 advisory）。
const ENG_WORD_PATTERN = /(细纲|(?<!剧)情节点|卷纲|功能标签|目标情绪|字数目标|字数口径|章首钩子|章尾钩子|这章不能说破|本章禁止提前释放|排纲笔记|排纲底稿|节尾停在哪|结尾承接)/
const HARD_PATTERNS = [
  [/[（(](?:(?:此处|以下|这里|下文|后续)\s*(?:省略|略(?:去|过)?)|(?:省略|略去|略过|下略)|略(?=[）)]|[\s。，,、]))[^）)]{0,12}[）)]/, "占位符（括号省略）"],
  [/(未完待续|TODO|占位符|placeholder|待补充|此处待填|此处待补)/, "占位符"],
  [/\*\*[^*\n]{2,80}\*\*/, "Markdown 粗体残留"],
  [/�/, "乱码（替换字符）"],
]

const TOXIC_END_SIGNOFF = /^[-—~～＜<【\[（(《\s]*(?:全文完|正文完|全书完|全本完|本卷完|完结|完|END|End|end|THE\s+END|The\s+End|the\s+end)[-—~～＞>】\]）)》.。！!\s]*$/

// 与 check-degeneration.js 保持逐字一致的软复核退化规则（review_required，不阻断 hasHardProseFindings）。
const CENSORED_PINYIN_RE = /(?:身ti|亲wen|大tui|小tui|胸kou|胸bu|裤dang|屁gu|腰zhi|锁gu|肚qi|大xiong|小fu|私chu|下ti|敏gan|诱huo|娇chuan|喘xi|暧mei|缠mian|情yu|欲wang|性gan|裸lu|春guang|赤luo|失shen|破chu|怀yun|流chan|堕tai|强bao|强jian|猥xie|轮jian|嫖chang|卖yin|杀si|杀ren|杀lu|自sha|死wang|死shi|尸ti|血xing|鲜xue|血rou|暴li|虐dai|毒pin|吸du|赌bo|诈pian|走si|贪wu|贿lu|黑bang|枪zhi|子dan|炸dan|军huo|政zhi|官chang|造fan|谋fan|反pan|腐bai|警cha|法ting|监yu|看shou所|脑can|傻bi|妈de|草ni|滚dan|贱ren|婊zi|狗ri|卧cao|他ma|两sui|三sui|几sui)(?![A-Za-z0-9_])|(?<![A-Za-z0-9_])(?:sha人|sha死|si亡|shi体|xue腥|qin吻|shen体|xiong口|da腿|ku裆|pi股|qiang奸|qiang暴|zi杀|du品|qiang支|zha弹|sha逼|wo草|ta妈)(?=[\u4e00-\u9fff，,。！？!?、；;：:\s]|$)/
const AUTHOR_META_HEADER_RE = /脑子寄存处|大脑寄存处|交出你的大脑|作者有话说|作者说[:：]|(?:^|[【\[（(])作者说(?=\s|$)|作者菌|求(?:五星|一点)?好评|求催更|求(?:推荐票|月票|打赏|收藏|追读)|本书又名|新书求(?:支持|收藏|追读)|评分刚出|不爱看就划走|介意者?慎入|避个雷[，,。！!]?\s*(?:不爱看|介意|慎入)/
const AUTHOR_META_HEADER_MAX_CHARS = 500

function skippableLine(line) {
  return !line || line.startsWith("#") || line === "---" || /^[-—─=*·•.~～…\s]+$/.test(line) || TOXIC_END_SIGNOFF.test(line)
}

// ── 毒句式（确定性 AI 句式指纹，写后正文网热路径）─────────────────────────────
// 与 check-ai-patterns.js 的同名新规则统一规格：只收确定性、低误报的句式；密度型/
// advisory 检测归 check-ai-patterns.js 深扫，不进这张每次写正文都跑的网。全部正则
// 线性扫描、量词有界，无回溯灾难。台词/弹幕/系统播报不算：逐行把成对引号段等长
// 问号占位（占位天然截断各规则的字符类，规则不会跨引号拼出假命中；见
// maskQuotedSpans 为何用问号而不是句号），占位后仍残留引号字符（跨行对话/未闭合）
// 的行整行跳过。五端共用本核，与 check-ai-patterns.js 的 6 条毒句式全量 parity 由
// scripts/test-story-hook-core.mjs 守卫，文案以本核为准。
// 单引号须成对；词内撇号（don't、O’Connor）不作为开闭引号。
const TOXIC_QUOTE_SPANS = [/「[^」]*」/g, /『[^』]*』/g, /【[^】]*】/g, /“[^”]*”/g, /(?<![A-Za-z0-9_])‘(?:[^’]|(?<=[A-Za-z0-9_])’(?=[A-Za-z0-9_]))*(?!(?<=[A-Za-z0-9_])’[A-Za-z0-9_])’/g, /"[^"]*"/g, /(?<![A-Za-z0-9_])'(?:[^']|(?<=[A-Za-z0-9_])'(?=[A-Za-z0-9_]))*(?!(?<=[A-Za-z0-9_])'[A-Za-z0-9_])'/g]
const TOXIC_QUOTE_CHARS = new Set(Array.from("「」『』【】“”‘’\"'"))
// 分句起点边界（前一字符属于它才认「是A，不是B」的分句首「是」）；同时用作确认语的右边界。
const TOXIC_CLAUSE_BOUNDARY = new Set(Array.from("，,。.！!？?；;：:、…—~ \t　"))
// 疑问尾（是吗/是吧/是嘛）与确认语（是的/是啊/是呀/是呢+边界）里的「是」不是对比句系动词；
// 排除逻辑移植自 check-ai-patterns.js 的 TAG_PARTICLES / AFFIRMATION_TAG_PARTICLES。
const TOXIC_TAG_PARTICLES = new Set(["吗", "吧", "嘛"])
const TOXIC_AFFIRM_PARTICLES = new Set(["的", "啊", "呀", "呢"])
const TOXIC_TRAILER_WINDOW = 350
const TOXIC_TRAILER_MAX_LINES = 8
const TOXIC_TRAILER_LINE_CAP_MIN_DOC_CHARS = 500
const TOXIC_SCALE_UNIT_CHARS = 4500
const TOXIC_NOT_IS_MIN_HITS = 3
const TOXIC_VOICE_MIN_HITS = 2
const TOXIC_CALM_SIMILE_MIN_HITS = 2
const TOXIC_PARADE_MIN_HITS = 2
const TOXIC_TRAILER_MIN_HITS = 2
// 不收 em-dash（check-ai-patterns.js 里旁白破折号按密度触发，长短篇均允许适量标准 ——）是有意的：
// 畸形破折号由 normalize-punctuation.js 确定性统一为 ——；这张网只推回需要模型动笔改写的句式，
// 且单章计数门槛与 check-ai-patterns.js 的 review_required 线逐项一致。
const TOXIC_CALM_SIMILE_SCENERY_PRE = /(?:海面|湖面|水面|江面|河面|池水|湖水|海水|江水|河水|大河|大海|溪水|潭水|池塘|夜空|天色|风浪|浪涛|草原|大地|荒原|的水)[^。！？!?\n]{0,8}$/
const TOXIC_SENTENCE_PATTERNS = [
  [/(?:声音|嗓音|语调|语气)(?:(?:并)?不[大高响亮]|很淡)[^。！？!?\n]{0,16}[却但偏]/g, "voice-contrast", "删「不X…却Y」反差腔，直接写台词分量、利害后果或在场反应。"],
  [/(?:平静|冷静|平淡|冷淡|淡漠|淡然|淡定|镇定|平直|轻描淡写)得(?:好像|像是|仿佛|如同|犹如|好似|宛如|就像|像)[^。！？!?\n]{0,20}/g, "calm-simile", "删「平静得好像/像是…」生造比喻腔，直接写台词、神情或当下利害判断。"],
  [/(?:语气|声音|语调|神色|神情|眼神|脸色|表情|态度|口吻)[^。！？!?\n]{0,8}(?:平静|冷静|平淡|冷淡|淡漠|淡然|淡定|平直)[，,、]?\s*(?:好像|像是|仿佛|如同|犹如|好似|宛如|就像|像在)[^。！？!?\n]{0,20}/g, "calm-simile", "删「平静得好像/像是…」生造比喻腔，直接写台词、神情或当下利害判断。"],
  [/(?:没有[^。！？!?\n，,]{1,12}[，,]){2}/g, "negation-parade", "「没有…，没有…」排比删到只剩一个或全删，改写正面在场的细节。"],
  [/是[^。！？!?\n，,]{1,12}[，,]\s*(?:而)?不是[^。！？!?\n]{1,20}/g, "reverse-not-is", "删否定铺垫，直接写后项（直白情绪、判断、对话或具体细节皆可）。"],
  [/不是[^。！？!?\n]{1,16}[，,。！？!?]\s*(?:(?:也|还)?不是[^。！？!?\n]{1,16}[，,。！？!?]\s*)*(?:而)?是/g, "not-is-comparison", "删否定铺垫，直接写后项（直白情绪、判断、对话或具体细节皆可）。"],
]
// 「正式拉开序幕/帷幕」是场内事件的报幕式陈述，不是叙述者预告，lookbehind 排除（同 check-ai-patterns.js）。
const TOXIC_TRAILER_CLICHE_PATTERN = /(?:这)?才刚刚开(?:始|头)|正(?:朝着|向着)[^。！？!?\n]{0,24}(?:压|涌|袭|逼)(?:了?过去|了?过来|来)|(?<!正式)拉开(?:序幕|帷幕)|即将(?:开始|来临|降临)/
const TOXIC_TRAILER_PATTERN = new RegExp(`没人知道(?!怎么|哪|谁|啥|什么|的)|谁也不知道(?!怎么|哪|谁|啥|什么|的)|谁也没想到|[他她它]们?不知道的是|殊不知|${TOXIC_TRAILER_CLICHE_PATTERN.source}`)
const TOXIC_SHORT_TRAILER_MIN_CHARS = 6000
// 章尾状态总结体：与 trailer-ending 共用文末窗口，盖章过去而非预告将来（同 check-ai-patterns.js）。
// 收的都是 banned-words 已按名禁掉的形态；不收「(这|那)一刻…终于明白」——真人叙述里那是正常认知
// 节拍，短篇第一人称审判句还是卖点。各分支要求落在句末断言位，避免吃进条件从句/动补/成语/及物用法/否定认知。
const TOXIC_TRAILER_SUMMARY_PATTERN = /这一(?:夜|天|刻|战|年|局|役)[，,]?[^。！？!?，,\n]{0,6}(?<!命中)(?<!是)注定[^。！？!?\n]{0,8}[。！]|就这样[，,][^。！？!?，,\n]{0,8}(?:一切|全部)[^。！？!?，,\n]{0,4}(?:结束了|落幕|收场)[。！]|这一切[，,]?[^。！？!?，,\n]{0,6}(?:都)?(?:说明|意味着|结束了)(?!的)(?:(?!什么)[^。！？!?\n]){0,6}[。！]|(?:新的篇章|新的旅程|崭新的篇章|新的人生)[^。！？!?\n]{0,6}(?:开始|拉开|展开)|命运[^。！？!?\n]{0,6}齿轮|(?:这就是|这才是)[^。！？!?\n]{1,10}(?:最大的)?意义|活下来的[，,]?是一个更|花了[一二三四五六七八九十百千万0-9]+年[，,]?才明白这个道理|获得了[^。！？!?\n]{0,12}(?:真正的自由|解脱)/
// 「是A，不是B」的反问尾巴（…，不是吗/么/吧）不算对比句；取匹配段最后一个「不是」后的首字判断。
const TOXIC_REVERSE_TAIL = /.*[，,]\s*(?:而)?不是([^。！？!?\n]*)$/

// 占位字符用「？」而不是「。」：占位既要截断各规则的 [^。！？!?…] 否定类（？与句号在每条规则的
// 否定类里等效），又不能落在任何规则的接受位。句号占位会替 trailer-summary 的句末 [。！] 伪造出
// 终止符，让「这一战注定是「血屠」的开端，…」这类引号里放代号/绰号的叙述行被误报，且报出的
// 『这一战注定是。』在原文里 grep 不到。占位长度不变，故 trailer 窗口切点不漂移。
function maskQuotedSpans(line) {
  let out = line
  for (const spans of TOXIC_QUOTE_SPANS) out = out.replace(spans, (m) => "？".repeat(m.length))
  return out
}

function stripQuotedSpans(line) {
  let out = line
  for (const spans of TOXIC_QUOTE_SPANS) out = out.replace(spans, "")
  return out
}

// 「是不是」疑问、反事实条件句（要不是/若不是/如果不是）、翻转「是」后跟疑问尾/确认语 → 不算「不是A，(而)是B」对比句。
function toxicNotIsExcluded(line, matched, start) {
  if (start > 0 && (line[start - 1] === "是" || line[start - 1] === "要" || line[start - 1] === "若")) return true
  if (start >= 2 && (line.slice(start - 2, start) === "如果" || line.slice(start - 2, start) === "倘若" || line.slice(start - 2, start) === "假如")) return true
  const end = start + matched.length
  const c1 = line[end] || ""
  const c2 = line[end + 1] || ""
  if (TOXIC_TAG_PARTICLES.has(c1)) return true
  if (TOXIC_AFFIRM_PARTICLES.has(c1) && (c2 === "" || TOXIC_CLAUSE_BOUNDARY.has(c2))) return true
  return false
}

// 只认分句首的「是A，不是B」：句中「但是/还是/只是/他是…」的「是」一律不算（either-or
// 「不是/就是/也是」与全部「X是」连词/副词合成词都被分句首判定排除）；「是的，不是…」
// 确认语开头、「是不是…」问句起头、「…，不是吗/么/吧」反问尾巴不算（同 check-ai-patterns.js）。
function toxicReverseNotIsExcluded(line, matched, start) {
  const prev = start > 0 ? line[start - 1] : ""
  if (prev !== "" && !TOXIC_CLAUSE_BOUNDARY.has(prev)) return true
  if (line.slice(start + 1, start + 3) === "不是") return true
  const c1 = line[start + 1] || ""
  const c2 = line[start + 2] || ""
  if ((TOXIC_TAG_PARTICLES.has(c1) || TOXIC_AFFIRM_PARTICLES.has(c1)) && (c2 === "" || TOXIC_CLAUSE_BOUNDARY.has(c2))) return true
  const tail = matched.match(TOXIC_REVERSE_TAIL)
  const t1 = tail && tail[1] ? tail[1][0] : ""
  if (t1 === "吗" || t1 === "么" || t1 === "吧") return true
  return false
}

// 提取单行内所有不重叠的句式命中（按码点起点与规则顺序去重），供全章密度分级计数。
function matchToxicSentences(line) {
  const candidates = []
  for (let order = 0; order < TOXIC_SENTENCE_PATTERNS.length; order += 1) {
    const [regex, label, fix] = TOXIC_SENTENCE_PATTERNS[order]
    regex.lastIndex = 0
    let match
    while ((match = regex.exec(line)) !== null) {
      if (label === "not-is-comparison" && toxicNotIsExcluded(line, match[0], match.index)) continue
      if (label === "reverse-not-is" && toxicReverseNotIsExcluded(line, match[0], match.index)) continue
      if (label === "calm-simile" && order === 1 && TOXIC_CALM_SIMILE_SCENERY_PRE.test(line.slice(Math.max(0, match.index - 16), match.index))) continue
      const cpStart = Array.from(line.slice(0, match.index)).length
      const cpEnd = cpStart + Array.from(match[0]).length
      candidates.push([cpStart, cpEnd, order, label, fix, match[0]])
    }
  }
  candidates.sort((a, b) => a[0] - b[0] || a[2] - b[2])
  const accepted = []
  for (const item of candidates) {
    if (accepted.some((prev) => item[0] < prev[1] && item[1] > prev[0])) continue
    accepted.push(item)
  }
  return accepted.map(([, , , label, fix, text]) => [label, fix, text])
}

function codePointSlice(value, start, end) {
  return Array.from(value).slice(start, end).join("")
}

// Book-local only: never inherit an unrelated workspace or another book's choices.
function loadStyleWhitelist(file) {
  const parent = path.dirname(path.resolve(file));
  const book = path.basename(parent) === '正文' ? path.dirname(parent) : parent;
  try {
    return fs.readFileSync(path.join(book, '.deslop-whitelist'), 'utf8')
      .split(/\r?\n/).map(line => line.trim())
      .filter(line => line && !line.startsWith('#'))
      .sort((a, b) => b.length - a.length);
  } catch (error) {
    if (error.code === 'ENOENT') return [];
    throw error;
  }
}

function styleSpans(text, whitelist) {
  if (!Array.isArray(whitelist) && !(whitelist instanceof Set)) return [];
  const spans = [];
  for (const literal of whitelist) {
    if (typeof literal !== 'string' || !literal) continue;
    for (let at = text.indexOf(literal); at !== -1; at = text.indexOf(literal, at + 1)) {
      spans.push([at, at + literal.length]);
    }
  }
  return spans;
}

function maskStyleText(text, whitelist) {
  const chars = text.split('');
  for (const [start, end] of styleSpans(text, whitelist)) {
    chars.fill('？', start, end);
  }
  return chars.join('');
}


// 毒句式末行的完整复扫指引：按 classifyProseTarget 派发给对应长短篇策略。
// 五端共用本核，路径分流由 scripts/test-story-hook-core.mjs 覆盖。
function toxicRescanHint(absolute) {
  const target = classifyProseTarget(absolute)
  return target
    ? HOOK_POLICIES[target.kind].rescanHint(absolute, target)
    : SHORT_HOOK_POLICY.rescanHint()
}

// HTML 注释（如 `<!-- 去味:跳过 -->`、作者备注）是元信息不是正文，与 check-ai-patterns.js scanDocument
// 同规则：注释段（含 `<!--`、`-->`）换成等长（按码点）空格，可跨行；到文末都没闭合的 `<!--` 不算注释，
// 只抹掉这四个字符、后面照常当正文（漏写 `-->` 不能把后面整章藏起来）。
function maskHtmlCommentLines(lines) {
  const unclosed = new Set()
  for (;;) {
    const out = []
    let open = false
    let openedAt = null
    lines.forEach((line, index) => {
      let text = ""
      let cursor = 0
      while (cursor < line.length) {
        if (open) {
          const close = line.indexOf("-->", cursor)
          const end = close === -1 ? line.length : close + 3
          text += " ".repeat(Array.from(line.slice(cursor, end)).length)
          cursor = end
          if (close !== -1) open = false
          continue
        }
        const start = line.indexOf("<!--", cursor)
        if (start === -1) {
          text += line.slice(cursor)
          break
        }
        text += line.slice(cursor, start) + "    "
        cursor = start + 4
        const key = `${index}:${start}`
        if (unclosed.has(key)) continue
        open = true
        openedAt = key
      }
      out.push(text)
    })
    if (!(open && openedAt !== null)) return out
    unclosed.add(openedAt)
  }
}

function stripZeroWidth(text) {
  return String(text || "").replace(/[\u200B-\u200D\uFEFF]/g, "")
}

function toxicPhraseFindings(text, whitelist = [], rescan = toxicRescanHint(""), options = {}) {
  const mode = options && options.mode === "short" ? "short" : "long"
  const toxicCfg = HOOK_POLICIES[mode].toxicConfig
  const findings = []
  const content = []
  let docChars = 0
  maskHtmlCommentLines(stripZeroWidth(text).split("\n")).forEach((raw, index) => {
    const line = raw.trim()
    if (skippableLine(line)) return
    docChars += Array.from(line.replace(/[ \t\r\n\f\v\u3000]+/g, "")).length
    const masked = maskQuotedSpans(maskStyleText(line, whitelist))
    for (const ch of masked) {
      if (TOXIC_QUOTE_CHARS.has(ch)) return
    }
    content.push([index + 1, masked])
  })
  const scale = Math.max(1, Math.floor((docChars + Math.floor(TOXIC_SCALE_UNIT_CHARS / 2)) / TOXIC_SCALE_UNIT_CHARS))
  const notIsThreshold = toxicCfg.notIsThreshold(scale)
  const sentenceHits = []
  const counts = new Map()
  const crossLineNotIsEnd = /不是[^。！？!?\n，,]{1,18}[。！？!?]$/
  const crossLineYesStart = /^(?:而)?是/
  for (let i = 0; i < content.length; i++) {
    const [lineNo, masked] = content[i]
    const lineHits = matchToxicSentences(masked)
    for (const [label, fix, matched] of lineHits) {
      sentenceHits.push([lineNo, label, fix, matched])
      counts.set(label, (counts.get(label) || 0) + 1)
    }
    // 跨行断句「不是A。\n是B。」与 check-ai-patterns.js parity 对齐（跳过行内已闭合或下行为 reverse-not-is 的情况）。
    if (lineHits.length === 0 && i + 1 < content.length) {
      const mEnd = masked.match(crossLineNotIsEnd)
      const nextMasked = content[i + 1][1]
      const mStart = mEnd ? nextMasked.match(crossLineYesStart) : null
      if (mEnd && mStart && !matchToxicSentences(nextMasked).some(([lbl]) => lbl === "reverse-not-is")) {
        const joined = `${masked}\n${nextMasked}`
        const negStart = masked.length - mEnd[0].length
        const span = `${mEnd[0]}\n${mStart[0]}`
        if (!toxicNotIsExcluded(joined, span, negStart)) {
          sentenceHits.push([
            lineNo,
            "not-is-comparison",
            "删否定铺垫，直接写后项（直白情绪、判断、对话或具体细节皆可）。",
            `${mEnd[0]}${codePointSlice(nextMasked, 0, 10)}`,
          ])
          counts.set("not-is-comparison", (counts.get("not-is-comparison") || 0) + 1)
        }
      }
    }
  }
  const notIsCombined = (counts.get("not-is-comparison") || 0) + (counts.get("reverse-not-is") || 0)
  for (const [lineNo, label, fix, matched] of sentenceHits) {
    if ((label === "not-is-comparison" || label === "reverse-not-is") && notIsCombined < notIsThreshold) continue
    if (label === "voice-contrast" && (counts.get("voice-contrast") || 0) < TOXIC_VOICE_MIN_HITS * scale) continue
    if (label === "calm-simile" && (counts.get("calm-simile") || 0) < TOXIC_CALM_SIMILE_MIN_HITS * scale) continue
    if (label === "negation-parade" && (counts.get("negation-parade") || 0) < TOXIC_PARADE_MIN_HITS * scale) continue
    findings.push(`第${lineNo}行 毒句式[${label}]：『${codePointSlice(matched, 0, 20)}』——${fix}`)
  }
  // trailer-ending 只扫文末窗口（正文 ≥500 字时收紧为 min(末 8 行, 末 350 字)，与 check-ai-patterns.js parity 对齐）。
  // 短篇模式分批写作时文末常是中段小节/付费卡点，字数不足 6000 时跳过 trailer-ending；达到后也只拦 AI 预告腔，不拦信息差剧透钩。
  const maxWindowLines = docChars >= TOXIC_TRAILER_LINE_CAP_MIN_DOC_CHARS ? TOXIC_TRAILER_MAX_LINES : Infinity
  let acc = 0
  let linesTaken = 0
  let cut = content.length
  while (cut > 0 && acc < TOXIC_TRAILER_WINDOW && linesTaken < maxWindowLines) {
    cut -= 1
    linesTaken += 1
    acc += Array.from(content[cut][1]).length
  }
  const checkTrailerEnding = toxicCfg.checkTrailerEnding(docChars)
  const trailerRe = new RegExp(toxicCfg.trailerPatternSource(), "g")
  const summaryRe = new RegExp(TOXIC_TRAILER_SUMMARY_PATTERN.source, "g")
  const windowRows = []
  let totalTrailers = 0
  for (let i = cut; i < content.length; i++) {
    const [lineNo, masked] = content[i]
    const trailers = []
    const summaries = []
    let match
    if (checkTrailerEnding) {
      trailerRe.lastIndex = 0
      while ((match = trailerRe.exec(masked)) !== null) trailers.push(match[0])
    }
    summaryRe.lastIndex = 0
    while ((match = summaryRe.exec(masked)) !== null) summaries.push(match[0])
    totalTrailers += trailers.length
    windowRows.push([lineNo, trailers, summaries])
  }
  for (const [lineNo, trailers, summaries] of windowRows) {
    if (totalTrailers >= TOXIC_TRAILER_MIN_HITS) {
      for (const hit of trailers) {
        findings.push(`第${lineNo}行 毒句式[trailer-ending]：『${codePointSlice(hit, 0, 20)}』——${toxicCfg.trailerEndingFix}`)
      }
    }
    for (const hit of summaries) {
      findings.push(`第${lineNo}行 毒句式[trailer-summary]：『${codePointSlice(hit, 0, 20)}』——${toxicCfg.trailerSummaryFix}`)
    }
  }
  if (findings.length) {
    findings.push(toxicCfg.footer(rescan))
  }
  return findings
}

function proseDegenerationFindings(text) {
  const findings = []
  const content = []
  stripZeroWidth(text).split("\n").forEach((raw, index) => {
    const line = raw.trim()
    if (skippableLine(line)) return
    const lineNo = index + 1
    content.push([lineNo, line])
    let hit = false
    // 只豁免成对引号/【】面板内的内容，继续检查引号外叙述。
    const outsideQuotes = maskQuotedSpans(line)
    for (const [regex, label] of SOFT_PATTERNS) {
      const match = outsideQuotes.match(regex)
      if (match) {
        findings.push(`第${lineNo}行 元信息泄漏（${label}）：「${codePointSlice(match[0], 0, 20)}」`)
        hit = true
        break
      }
    }
    if (hit) return
    const engMatch = outsideQuotes.match(ENG_WORD_PATTERN)
    if (engMatch) {
      findings.push(`第${lineNo}行 工程词泄漏：「${codePointSlice(engMatch[0], 0, 20)}」`)
      return
    }
    for (const [regex, label] of HARD_PATTERNS) {
      const match = line.match(regex)
      if (match) {
        findings.push(`第${lineNo}行 ${label}：「${codePointSlice(match[0], 0, 20)}」`)
        break
      }
    }
  })
  for (let i = 1; i < content.length; i++) {
    const previous = content[i - 1][1]
    const [lineNo, current] = content[i]
    // 剥离成对引号与【】面板后再判复读，避免误拦齐呼口号与系统连播（与 check-degeneration.js 对齐）
    const narChars = Array.from(stripQuotedSpans(current).trim())
    if (previous === current && narChars.length >= 8) {
      const characters = Array.from(current)
      findings.push(`第${lineNo}行 紧邻复读：整行与上一行完全相同「${characters.slice(0, 20).join("")}」`)
    }
  }
  if (content.length) {
    const [lineNo, last] = content[content.length - 1]
    if (!TERMINAL.has(Array.from(last).pop())) findings.push(`第${lineNo}行 疑似截断：结尾「…${codePointSlice(last, -12)}」未以标点收束`)
  }
  return findings
}

const BLANK_LINE_STRUCTURAL_RE = /^(?:#{1,6}(?:\s|\d|第\s*[零〇一二三四五六七八九十百千万两0-9]+\s*[章节回]|导语(?:\s|$))|(?:[—\-]{2,}|(?:…\s*){2,}|(?:\.\s*){3,}|(?:·\s*){3,}|[*_=~]{3,})$|\d+\.$|【[^】]{1,20}(?:视角|番外|后记|尾声)(?:[（(][^）)】]{1,16}[）)])?】$|<!--)/

function proseBlankLineFindings(text) {
  const lines = stripZeroWidth(text).replace(/\r\n?/g, "\n").split("\n")
  let firstNonEmpty = -1
  let lastNonEmpty = -1
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].trim() !== "") {
      if (firstNonEmpty === -1) firstNonEmpty = i
      lastNonEmpty = i
    }
  }
  if (firstNonEmpty === -1 || firstNonEmpty === lastNonEmpty) return []

  let inFence = false
  let inComment = false
  let runLen = 0
  let runStart = -1
  let multiRunCount = 0
  let firstMultiLine = null
  const illegalSingleLines = []

  const flushRun = (nextIdx) => {
    if (runLen === 0) return
    const prevLine = runStart > 0 ? lines[runStart - 1].trim() : ""
    const nextLine = nextIdx < lines.length ? lines[nextIdx].trim() : ""
    if (runLen >= 2) {
      multiRunCount += 1
      if (firstMultiLine === null) firstMultiLine = runStart + 1
    } else if (
      prevLine &&
      nextLine &&
      !BLANK_LINE_STRUCTURAL_RE.test(prevLine) &&
      !BLANK_LINE_STRUCTURAL_RE.test(nextLine) &&
      !prevLine.endsWith("-->")
    ) {
      illegalSingleLines.push(runStart + 1)
    }
    runLen = 0
    runStart = -1
  }

  for (let i = firstNonEmpty; i <= lastNonEmpty; i++) {
    const trimmed = lines[i].trim()
    if (/^(?:`{3,}|~{3,})/.test(trimmed)) {
      flushRun(i)
      inFence = !inFence
      continue
    }
    if (inFence) continue
    if (inComment) {
      if (trimmed.includes("-->")) inComment = false
      continue
    }
    if (trimmed.startsWith("<!--") && !trimmed.includes("-->")) {
      flushRun(i)
      inComment = true
      continue
    }
    if (trimmed === "") {
      if (runLen === 0) runStart = i
      runLen += 1
    } else {
      flushRun(i)
    }
  }

  const findings = []
  if (multiRunCount > 0) {
    findings.push(
      `第${firstMultiLine}行 正文连续空行[blank-lines]：检测到 ${multiRunCount} 处 ≥2 行连续空行——删去多余连续空行，保持网文段落紧凑单换行（仅标题/小节标/切镜标头相邻处可留 1 行）。`
    )
  } else if (illegalSingleLines.length >= 3) {
    findings.push(
      `第${illegalSingleLines[0]}行 正文非法场间空行块[blank-lines]：正文段落间检测到 ${illegalSingleLines.length} 处多余空行（行 ${illegalSingleLines.slice(0, 5).join("、")}${illegalSingleLines.length > 5 ? " 等" : ""}）——按单换行紧排段落，避免大段空行断层。`
    )
  }
  return findings
}

function proseSoftDegenerationFindings(text) {
  const findings = []
  let scannedChars = 0
  stripZeroWidth(text).split("\n").forEach((raw, index) => {
    const line = raw.trim()
    if (skippableLine(line)) return
    const lineNo = index + 1
    const pinyinMatch = line.match(CENSORED_PINYIN_RE)
    if (pinyinMatch) {
      findings.push(`第${lineNo}行 审查拼音泄漏[censored-pinyin-leak]：「${codePointSlice(pinyinMatch[0], 0, 20)}」——改为正常中文表达或自然动作/意象替代。`)
    }
    if (scannedChars < AUTHOR_META_HEADER_MAX_CHARS) {
      const headerMatch = line.match(AUTHOR_META_HEADER_RE)
      if (headerMatch) {
        findings.push(`第${lineNo}行 开篇作者元声明[author-meta-header]：「${codePointSlice(headerMatch[0], 0, 20)}」——正文首 500 字不应残留作者碎碎念/脑子寄存处/求好评头注。`)
      }
    }
    const vis = line.match(/[一-鿿Ａ-ｚA-Za-z0-9]/g)
    scannedChars += vis ? vis.length : 0
  })
  findings.push(...proseBlankLineFindings(text))
  return findings
}

function proseNetFindings(text, whitelist = [], rescan = toxicRescanHint(""), options = {}) {
  const findings = proseDegenerationFindings(text)
  findings.push(...proseSoftDegenerationFindings(text))
  // 「去味:跳过」豁免（文件首 6 行）：标记在场时跳过毒句式提示，
  // 其余网（元信息/占位/复读/截断/审查拼音/开篇作者头注）照常。
  if (!hasDeslopSkipMarker(text)) {
    findings.push(...toxicPhraseFindings(text, whitelist, rescan, options))
  }
  return findings
}

function hasHardProseFindings(root, absolute) {
  if (!fs.existsSync(absolute) || !isProsePath(absolute)) return false
  try {
    if (fs.statSync(absolute).size < 200) return true
    const text = fs.readFileSync(absolute, "utf8")
    return proseDegenerationFindings(text).length > 0
  } catch {
    return false
  }
}

function isProsePath(absolute) {
  const target = classifyProseTarget(absolute)
  return target ? HOOK_POLICIES[target.kind].isProsePath(target) : false
}

function duplicateTitleFindings(absolute) {
  const bodyDir = path.dirname(absolute)
  if (path.basename(bodyDir) !== "正文") return []
  const titles = new Map()
  try {
    for (const file of fs.readdirSync(bodyDir)) {
      const match = file.replace(/\.md$/, "").match(/^第0*\d+章[_\- 　]+(.+)$/)
      if (!match) continue
      const title = match[1].trim()
      if (title) titles.set(title, [...(titles.get(title) || []), file])
    }
  } catch {}
  const findings = []
  for (const [title, files] of titles.entries()) {
    if (files.length > 1) findings.push(`${files.length} 章标题重复「${title}」（${files.join("、").slice(0, 60)}），建议改名。`)
  }
  return findings
}

function proseAfterWrite(root, absolute) {
  if (typeof absolute !== "string" || !absolute) return ""
  const safeRoot = typeof root === "string" ? root : ""
  const target = classifyProseTarget(absolute)
  if (!target || !fs.existsSync(absolute)) return ""
  const policy = HOOK_POLICIES[target.kind]
  if (!policy.isProsePath(target)) return ""
  const findings = []
  let hasHard = false
  try {
    const bytes = fs.statSync(absolute).size
    if (bytes < 200) {
      hasHard = true
      findings.push(`【落盘】正文仅 ${bytes} 字节，疑似未写完/落盘失败（quota/超时中断？），请核对并补写。`)
    }
    const text = fs.readFileSync(absolute, "utf8")
    const hard = proseDegenerationFindings(text)
    if (hard.length) hasHard = true
    const net = proseNetFindings(text, loadStyleWhitelist(absolute), policy.rescanHint(absolute, target), {
      mode: policy.kind,
    })
    if (net.length) {
      findings.push(policy.afterWriteSectionHeader(hasHard))
      findings.push(...net)
    }
  } catch {
    return ""
  }
  findings.push(...policy.extraAfterWriteFindings(absolute))
  if (!findings.length) return ""
  return `=== 正文兜底检测（${safeRelative(safeRoot, absolute)}）===\n${policy.afterWriteLead(hasHard)}\n${findings.join("\n")}`
}

// 线性手写分词，不用带歧义交替的正则：旧式 /"(?:\\.|[^"])*"|'[^']*'|[^\s]+/ 里 \\. 与 [^"] 都能吃
// 反斜杠，而调用方先按 [;&|\n] 拆段会拆开引号内的分隔符、留下一个不闭合的 "，此时每个反斜杠让
// 搜索空间翻倍——`git commit -m "fix: 转义覆盖 \\n \\r … | see README"` 这种 130 字命令实测烧掉
// 27s CPU，超过宿主 hook 的 timeoutMs（zcode 15000ms）被杀。逐字符扫描：引号内原样取字（成对
// 引号剥掉，不闭合就取到段尾），ASCII 空白（空格/Tab/CR/LF）分词——U+3000 不是 shell 分词符，
// 故不切。不解 \ 转义：resolveTarget 把 \ 当路径分隔符（Windows 路径）。
function shellWords(segment) {
  const words = []
  let current = ""
  let started = false
  let quote = ""
  let escaped = false
  for (const ch of String(segment)) {
    if (escaped) {
      current += ch
      escaped = false
      started = true
      continue
    }
    if (ch === "\\" && quote !== "'") {
      current += ch
      escaped = true
      started = true
      continue
    }
    if (quote) {
      if (ch === quote) quote = ""
      else current += ch
      continue
    }
    if (ch === '"' || ch === "'") {
      quote = ch
      started = true
      continue
    }
    if (ch === " " || ch === "\t" || ch === "\r" || ch === "\n") {
      if (started) words.push(current)
      current = ""
      started = false
      continue
    }
    started = true
    current += ch
  }
  if (started) words.push(current)
  return words
}

function shellSegments(command) {
  const segments = []
  let current = ""
  let quote = ""
  let escaped = false
  for (const ch of String(command)) {
    if (escaped) {
      current += ch
      escaped = false
      continue
    }
    if (ch === "\\" && quote !== "'") {
      current += ch
      escaped = true
      continue
    }
    if (quote) {
      current += ch
      if (ch === quote) quote = ""
      continue
    }
    if (ch === '"' || ch === "'") {
      quote = ch
      current += ch
      continue
    }
    if (ch === ";" || ch === "&" || ch === "|" || ch === "\n") {
      if (current) segments.push(current)
      current = ""
      continue
    }
    current += ch
  }
  if (current) segments.push(current)
  return segments
}

function beforeShellRedirection(segment) {
  let current = ""
  let quote = ""
  let escaped = false
  for (const ch of String(segment)) {
    if (escaped) {
      current += ch
      escaped = false
      continue
    }
    if (ch === "\\" && quote !== "'") {
      current += ch
      escaped = true
      continue
    }
    if (quote) {
      current += ch
      if (ch === quote) quote = ""
      continue
    }
    if (ch === '"' || ch === "'") {
      quote = ch
      current += ch
      continue
    }
    if (ch === "<" || ch === ">") {
      return current.replace(/\d+$/, "")
    }
    current += ch
  }
  return current
}

function isGitCommitCommand(command) {
  const valueOptions = new Set(["-C", "-c", "--git-dir", "--work-tree", "--namespace", "--exec-path", "--super-prefix", "--config-env"])
  // Flatten subshell/brace grouping to spaces so `(git commit)` / `{ git commit; }` still expose
  // the git verb; split on separators; skip leading shell wrappers and control words
  // (then/do/else/elif) so a commit inside if/for/while is detected consistently across all 5 hook hosts.
  for (const rawSegment of String(command).replace(/\r/g, "").replace(/[(){}]/g, " ").split(/[;&|\n]+/)) {
    const words = shellWords(rawSegment)
    let i = 0
    while (i < words.length && (/^[A-Za-z_][A-Za-z0-9_]*=/.test(words[i]) || ["command", "noglob", "then", "do", "else", "elif"].includes(words[i]))) i++
    if (words[i] === "env") {
      i++
      while (i < words.length && (/^[A-Za-z_][A-Za-z0-9_]*=/.test(words[i]) || ["-i", "--ignore-environment"].includes(words[i]))) i++
    }
    if (words[i] !== "git") continue
    i++
    while (i < words.length) {
      const token = words[i]
      if (token === "commit") return true
      if (valueOptions.has(token)) { i += 2; continue }
      if ([...valueOptions].some((option) => option.startsWith("--") && token.startsWith(`${option}=`))) { i++; continue }
      if (token.startsWith("-")) { i++; continue }
      break
    }
  }
  return false
}

// 设定/ 直属的项目级设定件：flow-opening-plan.md 规定的 关系.md（正文是「# 角色关系图」）、
// 题材定位.md，以及 文风.md、题材正文提示卡.md 等，它们本来就没有 名字/姓名 字段。
const SETTING_NON_CHARACTER_FILES = new Set(["关系.md", "题材定位.md", "全书梗概.md", "题材正文提示卡.md", "文风.md", "世界规则.md", "世界观.md", "金手指.md", "背景设定.md"])

// 只查角色卡：整棵 设定/ 一刀切会让每次碰设定的提交都刷一屏假警告，把同框的
// 「正文硬编码角色属性」真警告埋掉。五端单 Node 核统一按以下三条分支判定（别单边改回一刀切）：
// ① 设定/角色|人物 子目录内的文件 → 角色卡；
// ② 其余 设定/<子目录>/ → 整目录跳过（世界观/势力/报告/原理/人物关系 等）；
// ③ 设定/ 直属的扁平文件 → 除已知项目级设定件外都算角色卡（主角.md/配角.md/反派.md 等自定义命名）。
// 采用两趟扫描（先全路径找分支①，再全路径找分支②）而不是只看第一个 设定 段就定分支，
// 确保在 设定/其他/设定/角色/x.md 这类嵌套路径上仍能准确命中角色卡目录。
function isCharacterSheetPath(relative) {
  const segments = relative.split("/")
  const last = segments.length - 1
  // 分支①：某个 设定 段紧跟 角色/人物，且其下还有文件段
  for (let i = 0; i + 1 < last; i++) {
    if (segments[i] === "设定" && (segments[i + 1] === "角色" || segments[i + 1] === "人物")) return true
  }
  // 分支②：某个 设定 段后还有 ≥2 段，即落在非角色子目录里
  for (let i = 0; i + 1 < last; i++) {
    if (segments[i] === "设定") return false
  }
  // 分支③：设定 直属扁平文件（分支②已排掉更深的路径，设定 段只能是倒数第二段）
  return last >= 1 && segments[last - 1] === "设定" && !SETTING_NON_CHARACTER_FILES.has(segments[last])
}

function stagedMarkdownWarnings(root) {
  let output
  try {
    output = spawnSync("git", ["-C", root, "-c", "core.quotepath=false", "diff", "--cached", "--relative", "--name-only", "--diff-filter=ACM", "-z", "--", "."], {
      encoding: "buffer",
      stdio: ["ignore", "pipe", "ignore"],
      // Windows: without this, git flashes a console window every time the hook runs.
      windowsHide: true,
    })
    if (output.status !== 0 || !output.stdout) return ""
  } catch {
    return ""
  }
  const warnings = []
  for (const relative of output.stdout.toString("utf8").split("\0").filter(Boolean)) {
    if (!relative.endsWith(".md")) continue
    const full = path.join(root, relative)
    let text = ""
    try { text = fs.readFileSync(full, "utf8") } catch { continue }
    if (relative === "正文.md" || relative.includes("/正文.md") || relative.startsWith("正文/") || relative.includes("/正文/")) {
      const hits = []
      text.split(/\r?\n/).forEach((line, index) => {
        if (/(身高|体重|年龄)[\s　]*(：|:)[\s　]*[0-9]+/.test(line)) hits.push(`${index + 1}:${line}`)
      })
      if (hits.length) warnings.push(`⚠ ${relative}: 正文硬编码角色属性，应引用设定文件：\n${hits.join("\n")}`)
    }
    if (isCharacterSheetPath(relative) && !/^[\s　]*(名字|姓名|名称|name)[\s　]*(：|:)/im.test(text)) {
      warnings.push(`⚠ ${relative}: 设定文件缺少 name/名字 必填字段。`)
    }
  }
  return warnings.length ? `=== Story Commit Warnings（advisory only）===\n${warnings.join("\n")}\n=== End Warnings ===` : ""
}

// 与 tracking_commit.js FORESHADOW_STATUSES 保持同步（由 test-story-hook-core.mjs 校验）。
const FORESHADOW_NORMAL_STATUSES = new Set(["已埋", "已回收", "放弃"])
const FORESHADOW_WARN_STATUSES = new Set(["已过期"])

function countMarkdownFiles(dir) {
  let count = 0
  function walk(base) {
    let entries = []
    try { entries = fs.readdirSync(base, { withFileTypes: true }) } catch { return }
    for (const entry of entries) {
      const full = path.join(base, entry.name)
      if (entry.isDirectory()) walk(full)
      else if (entry.isFile() && entry.name.endsWith(".md")) count += 1
    }
  }
  walk(dir)
  return count
}

function analysisIncomplete(progressFile) {
  let text = ""
  try { text = fs.readFileSync(progressFile, "utf8") } catch { return true }
  const match = text.match(/最终状态[：:]\s*([A-Za-z_]+)/)
  if (!match) return true
  return match[1] !== "completed" && match[1] !== "completed_with_errors"
}

function discoverIncompleteAnalyses(root) {
  const libDir = path.join(root, "拆文库")
  if (!existingDir(libDir)) return []
  const results = []
  function walk(base) {
    let entries = []
    try { entries = fs.readdirSync(base, { withFileTypes: true }) } catch { return }
    entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
    for (const entry of entries) {
      const full = path.join(base, entry.name)
      if (entry.isDirectory()) walk(full)
      else if (entry.isFile() && entry.name === "_progress.md" && analysisIncomplete(full)) {
        results.push(full)
      }
    }
  }
  walk(libDir)
  return results
}

function hasAbnormalForeshadowing(foreshadowFile) {
  let text = ""
  try { text = fs.readFileSync(foreshadowFile, "utf8") } catch { return false }
  for (const rawLine of text.split(/\r?\n/)) {
    if (!rawLine.startsWith("|")) continue
    if (/^\|[-:\s|]+$/.test(rawLine)) continue
    const cols = rawLine.split("|")
    // awk -F'|' $6 对应 split('|')[5]（第 0 段为行首 '|' 之前的空串）
    const status = String(cols[5] || "").replace(/^[\s\u3000]+|[\s\u3000]+$/g, "")
    if (!status || status === "状态" || /^状态\{/.test(status)) continue
    if (FORESHADOW_WARN_STATUSES.has(status) || !FORESHADOW_NORMAL_STATUSES.has(status)) return true
  }
  return false
}

function detectStoryGaps(root) {
  const books = discoverAllBooks(root)
  if (!books.length) return ""
  const blocks = []
  for (const book of books) {
    const bookName = path.basename(book)
    const kind = classifyBookKind(book)
    const warnings = HOOK_POLICIES[kind] ? HOOK_POLICIES[kind].detectGaps(book, bookName) : []
    if (warnings.length) {
      blocks.push(`检查：${bookName}\n${warnings.join("\n")}`)
    }
  }

  for (const progressFile of discoverIncompleteAnalyses(root)) {
    blocks.push(`[WARN] 拆文未完成：${safeRelative(root, progressFile)}，运行 /story-long-analyze 继续。`)
  }
  blocks.push(...continuityFindings(root))
  if (!blocks.length) return ""
  return `=== 写作缺口检测 ===\n${blocks.join("\n")}\n`
}

function isPathInside(root, candidate, pathApi = path) {
  const relation = pathApi.relative(root, candidate)
  return relation === "" || (
    !pathApi.isAbsolute(relation)
    && relation !== ".."
    && !relation.startsWith(`..${pathApi.sep}`)
  )
}

function readHookJsonInput() {
  if (process.stdin.isTTY) return {}
  try {
    const raw = fs.readFileSync(0, "utf8")
    if (raw.trim()) {
      const parsed = JSON.parse(raw)
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) return parsed
    }
  } catch {}
  return {}
}

function hookContextEnvelope(event, text) {
  return {
    hookSpecificOutput: {
      hookEventName: event,
      additionalContext: text,
    },
  }
}

function gitNullList(root, args) {
  try {
    const result = spawnSync("git", ["-C", root, "-c", "core.quotepath=false", ...args], {
      encoding: "buffer",
      stdio: ["ignore", "pipe", "ignore"],
      windowsHide: true,
    })
    if (result.status !== 0 || !result.stdout) return null
    return result.stdout.toString("utf8").split("\0").filter(Boolean)
  } catch {
    return null
  }
}

function resolveProjectRoot({ envVars = [], hooksDir = "", dotDir = "", inputCwd = "", realpath = false } = {}) {
  for (const name of envVars) {
    const candidate = existingDir(process.env[name])
    if (candidate) return candidate
  }
  if (hooksDir && dotDir) {
    try {
      const resolvedHooks = path.resolve(hooksDir)
      if (path.basename(resolvedHooks) === "hooks" && path.basename(path.dirname(resolvedHooks)) === dotDir) {
        const root = path.dirname(path.dirname(resolvedHooks))
        if (!realpath) return root
        if (fs.existsSync(root) && fs.statSync(root).isDirectory()) return fs.realpathSync(root)
      }
    } catch {}
  }
  const cwd = existingDir(inputCwd) || process.cwd()
  try {
    const result = spawnSync("git", ["rev-parse", "--show-toplevel"], {
      cwd,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
      windowsHide: true,
    })
    if (result.status === 0 && result.stdout.trim()) {
      if (!realpath) return path.resolve(result.stdout.trim())
      const gitRoot = existingDir(result.stdout.trim())
      if (gitRoot) return gitRoot
    }
  } catch {}
  return realpath ? (existingDir(cwd) || path.resolve(cwd)) : path.resolve(cwd)
}

function sessionStartMessages(root, { host, setupCommand, missingTargetMsg, wrongTargetMsg, bookContextMsg, bookProjectMsg }) {
  const messages = []
  const sentinel = readSentinel(root)
  if (sentinel !== null) {
    const versionNotice = agentsVersionNotice(root, { sentinel, setupCommand })
    if (versionNotice) messages.push(versionNotice)
    const targetCli = sentinel.target_cli || ""
    if (!targetCli) {
      messages.push(missingTargetMsg)
    } else if (!targetCli.split(",").map((item) => item.trim()).includes(host)) {
      messages.push(wrongTargetMsg)
    }
  }
  const book = discoverActiveBook(root)
  if (book) {
    const context = path.join(book, "追踪", "上下文.md")
    const bookRel = safeRelative(root, book)
    if (fs.existsSync(context)) messages.push(bookContextMsg(bookRel, safeRelative(root, context)))
    else messages.push(bookProjectMsg(bookRel))
  }
  messages.push(...continuityFindings(root))
  return messages
}

function evaluatePreToolProse(root, targets) {
  const warnings = []
  for (const target of targets) {
    const reason = proseBlockReason(root, target)
    if (reason) return { blocked: reason, warnings: [] }
    warnings.push(...prosePreWriteWarnings(root, target))
  }
  return { blocked: "", warnings, advisory: formatPreWriteAdvisory(warnings) }
}

module.exports = {
  CURRENT_AGENTS_VERSION,
  readSentinel,
  agentsVersionNotice,
  existingDir,
  safeRelative,
  resolveTarget,
  isPathInside,
  readHookJsonInput,
  hookContextEnvelope,
  gitNullList,
  resolveProjectRoot,
  sessionStartMessages,
  evaluatePreToolProse,
  firstLine,
  findFirst,
  discoverActiveBook,
  discoverAllBooks,
  inspectTrackingCheckpoint,
  trackingCheckpointIssue,
  continuityFindings,
  extractProseTargets,
  extractPatchTargets,
  proseBlockReason,
  prosePreWriteWarnings,
  formatPreWriteAdvisory,
  isProsePath,
  duplicateTitleFindings,
  proseAfterWrite,
  hasHardProseFindings,
  shellWords,
  isGitCommitCommand,
  isCharacterSheetPath,
  stagedMarkdownWarnings,
  FORESHADOW_NORMAL_STATUSES,
  FORESHADOW_WARN_STATUSES,
  DESLOP_SKIP_MARKER,
  analysisIncomplete,
  discoverIncompleteAnalyses,
  detectStoryGaps,
  TERMINAL,
  SOFT_PATTERNS,
  HARD_PATTERNS,
  skippableLine,
  proseDegenerationFindings,
  proseBlankLineFindings,
  proseSoftDegenerationFindings,
  proseNetFindings,
  maskQuotedSpans,
  toxicPhraseFindings,
  toxicRescanHint,
  loadStyleWhitelist,
}
