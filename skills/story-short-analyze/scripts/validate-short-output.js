#!/usr/bin/env node
/**
 * Deterministic Stage 6 contract validator for story-short-analyze outputs.
 *
 * Verifies required files, `_meta.json` v2.1 schema & enum values, `写作手法.md`
 * required sections/slices, and `情节节点.md` node headers so downstream
 * `story-short-write` never consumes broken or incomplete analysis artifacts.
 *
 * Usage:
 *   node scripts/validate-short-output.js [--json] <analysis-dir>
 *
 * Exit: 0 = pass, 1 = validation failures found, 2 = invalid arguments.
 */

'use strict'

const fs = require('fs')
const path = require('path')

const VALID_GENRES = new Set([
  '追妻火葬场', '总裁豪门', '世情打脸', '职场行业反杀', '宅斗宫斗',
  '古言情缘', '年代重生打脸', '脑洞设定流', '复仇打脸', '甜宠',
  '亲情温情救赎', '娱乐圈明星', '民国旧影', '双女主', '男频都市反杀',
  '男频历史架空', '男频重生校园', '男频玄幻高武', '双男主', '悬疑',
  '规则民俗怪谈', '校园青春暗恋', '仙侠奇幻末世', '末世重生求生', '都市玄学奇幻',
  '古今互通投喂', '动物非人视角', '科幻脑洞循环', '通用短篇',
])

const VALID_REVERSAL_TYPES = new Set([
  '视角反转', '身份反转', '动机反转', '时间线反转', '信息反转', '认知反转', '无反转',
])

const VALID_ENDING_TYPES = new Set([
  '明账清算', '火葬场追悔', 'HE发糖', '细思极恐留白', '克制回甘', '开放式',
])

const VALID_UNIT_SEGMENTS = new Set([
  '开头', '铺垫', '卡点', '反击', '结尾',
  // Legacy v1 enums (backward-compatible)
  '开局入局', '免费建压', '付费卡点', '连环反击', '清算收尾',
])

const VALID_QUOTE_STAGES = new Set([
  '开篇钩子', '吵架反怼', '高潮打脸', '戳心金句',
  // Legacy v1 enums (backward-compatible)
  '交锋反怼', '高潮清算', '情绪扎心',
])

const USAGE = '用法: node scripts/validate-short-output.js [--json] <拆文目录>\n'

function isNonEmptyFile(filePath) {
  try {
    const st = fs.statSync(filePath)
    return st.isFile() && st.size > 0
  } catch {
    return false
  }
}

function readUtf8(filePath) {
  return fs.readFileSync(filePath, 'utf8').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n')
}

function isScenePlaceholder(val) {
  const t = String(val || '').trim()
  if (!t) return true
  if (/^[-—–…·./]+$/.test(t)) return true
  if (/^\{[^}]*\}$/.test(t) || /\{[^}]{1,40}\}/.test(t)) return true
  if (/^\[(?:待补充|待填写|待补全|待完善|待填|示例|TODO|TBD)\]$/i.test(t)) return true
  if (/^(?:待填|待补|示例|样本|占位|暂无|N\/A|TODO|TBD)/i.test(t)) return true
  return false
}

function extractMarkdownSection(text, headingRe) {
  if (!text) return { found: false, body: '' }
  const lines = text.split('\n')
  let inFence = false
  let start = -1
  let level = 4
  for (let i = 0; i < lines.length; i += 1) {
    const trimmed = lines[i].trim()
    if (/^```/.test(trimmed)) {
      inFence = !inFence
      continue
    }
    if (inFence) continue
    const m = /^(#{1,6})\s+(.+)$/.exec(trimmed)
    if (m && headingRe.test(m[2].trim())) {
      start = i + 1
      level = m[1].length
      break
    }
  }
  if (start < 0) return { found: false, body: '' }
  const out = []
  inFence = false
  for (let i = start; i < lines.length; i += 1) {
    const trimmed = lines[i].trim()
    if (/^```/.test(trimmed)) {
      inFence = !inFence
      out.push(lines[i])
      continue
    }
    if (!inFence) {
      const m = /^(#{1,6})\s+/.exec(trimmed)
      if (m && m[1].length <= level) break
    }
    out.push(lines[i])
  }
  return { found: true, body: out.join('\n').trim() }
}

function parseMarkdownTables(text) {
  if (!text) return []
  const lines = text.split('\n')
  const tables = []
  let inFence = false
  let i = 0
  while (i < lines.length) {
    const line = lines[i].trim()
    if (/^```/.test(line)) {
      inFence = !inFence
      i += 1
      continue
    }
    if (
      !inFence &&
      line.startsWith('|') &&
      i + 1 < lines.length &&
      /^\|?[\s:|-]+\|[\s:|-]*$/.test(lines[i + 1].trim()) &&
      lines[i + 1].includes('-')
    ) {
      const parseRow = (rowLine) =>
        rowLine
          .trim()
          .replace(/^\|+|\|+$/g, '')
          .split('|')
          .map((c) => c.trim())
      const header = parseRow(line)
      const rows = []
      i += 2
      while (i < lines.length && lines[i].trim().startsWith('|')) {
        const cells = parseRow(lines[i])
        if (cells.some(Boolean)) rows.push(cells)
        i += 1
      }
      tables.push({ header, rows })
      continue
    }
    i += 1
  }
  return tables
}

function validateShortOutput(dirPath) {
  const root = path.resolve(dirPath)
  const errors = []
  const warnings = []

  if (!fs.existsSync(root) || !fs.statSync(root).isDirectory()) {
    return { ok: false, root, errors: [`目录不存在：${root}`], warnings }
  }

  // 1) Required files
  const requiredFiles = ['拆文报告.md', '情节节点.md', '写作手法.md', '_meta.json']
  for (const name of requiredFiles) {
    if (!isNonEmptyFile(path.join(root, name))) {
      errors.push(`缺少或为空的必交文件：${name}`)
    }
  }
  const origDir = path.join(root, '原文')
  const hasOrig = fs.existsSync(origDir) && fs.statSync(origDir).isDirectory() &&
    fs.readdirSync(origDir).some((n) => isNonEmptyFile(path.join(origDir, n)))
  if (!hasOrig) {
    warnings.push('原文/ 目录缺少源文件备份')
  }

  // 2) _meta.json schema & enums
  const metaPath = path.join(root, '_meta.json')
  let meta = null
  if (isNonEmptyFile(metaPath)) {
    try {
      meta = JSON.parse(readUtf8(metaPath))
    } catch (err) {
      errors.push(`_meta.json 无法解析为 JSON：${err.message}`)
    }
  }

  if (meta && typeof meta === 'object' && !Array.isArray(meta)) {
    const version = String(meta.version || '')
    if (!/^2\.\d+$/.test(version)) {
      errors.push(`_meta.json.version 须为 2.x（当前：${JSON.stringify(meta.version)}）`)
    }
    if (!Number.isInteger(meta.word_count) || meta.word_count <= 0) {
      errors.push(`_meta.json.word_count 须为正整数（当前：${JSON.stringify(meta.word_count)}）`)
    }
    if (!VALID_GENRES.has(meta.genre_detected)) {
      errors.push(`_meta.json.genre_detected 不在合法 29 类枚举内（当前：${JSON.stringify(meta.genre_detected)}）`)
    }
    if (!Array.isArray(meta.stages_completed) || ![2, 3, 4, 5, 6].every((s) => meta.stages_completed.includes(s))) {
      errors.push(`_meta.json.stages_completed 须包含 [2,3,4,5,6]（当前：${JSON.stringify(meta.stages_completed)}）`)
    }
    if (meta.last_stage_in_progress !== null && meta.last_stage_in_progress !== undefined) {
      errors.push(`_meta.json.last_stage_in_progress 完工后须为 null（当前：${JSON.stringify(meta.last_stage_in_progress)}）`)
    }

    const sc = meta.structure_counts
    if (!sc || typeof sc !== 'object' || Array.isArray(sc)) {
      errors.push('_meta.json 缺少 structure_counts 对象')
    } else {
      if (!Number.isInteger(sc.beats) || sc.beats < 1) {
        errors.push(`structure_counts.beats 须为 ≥1 整数（当前：${JSON.stringify(sc.beats)}）`)
      }
      for (const k of ['hooks', 'setup_clues', 'character_archetypes', 'reusable_structures']) {
        if (!Number.isInteger(sc[k]) || sc[k] < 0) {
          errors.push(`structure_counts.${k} 须为非负整数（当前：${JSON.stringify(sc[k])}）`)
        }
      }
      for (const optKey of ['plot_units', 'plot_chains', 'golden_quotes']) {
        if (sc[optKey] !== undefined && sc[optKey] !== null) {
          if (!Number.isInteger(sc[optKey]) || sc[optKey] < 0) {
            errors.push(`structure_counts.${optKey} 若填写须为非负整数（当前：${JSON.stringify(sc[optKey])}）`)
          }
        }
      }
      if (!VALID_REVERSAL_TYPES.has(sc.reversal_type)) {
        errors.push(`structure_counts.reversal_type 不在合法枚举内（当前：${JSON.stringify(sc.reversal_type)}）`)
      }
    }

    const isV21Plus = /^2\.([1-9]\d*)$/.test(version)
    const vm = meta.voice_metrics
    if (!vm || typeof vm !== 'object' || Array.isArray(vm)) {
      if (isV21Plus) errors.push('_meta.json v2.1+ 缺少必填对象 voice_metrics')
      else warnings.push('旧版 _meta.json 2.0 未包含 voice_metrics')
    } else {
      if (typeof vm.median_para_chars !== 'number' || vm.median_para_chars <= 0) {
        errors.push(`voice_metrics.median_para_chars 须为正数（当前：${JSON.stringify(vm.median_para_chars)}）`)
      }
      for (const rateKey of ['single_sentence_para_rate', 'dialogue_ratio', 'hook_rate']) {
        if (typeof vm[rateKey] !== 'number' || vm[rateKey] < 0 || vm[rateKey] > 1) {
          errors.push(`voice_metrics.${rateKey} 须在 0~1 之间（当前：${JSON.stringify(vm[rateKey])}）`)
        }
      }
      if (vm.paywall_ratio !== undefined && vm.paywall_ratio !== null) {
        if (typeof vm.paywall_ratio !== 'number' || vm.paywall_ratio < 0 || vm.paywall_ratio > 1) {
          errors.push(`voice_metrics.paywall_ratio 若填写须为 0~1 数值或 null（当前：${JSON.stringify(vm.paywall_ratio)}）`)
        }
      }
      if (vm.first_dialogue_char !== null && (!Number.isInteger(vm.first_dialogue_char) || vm.first_dialogue_char < 1)) {
        errors.push(`voice_metrics.first_dialogue_char 须为正整数或 null（当前：${JSON.stringify(vm.first_dialogue_char)}）`)
      }
      if (!VALID_ENDING_TYPES.has(vm.ending_type)) {
        errors.push(`voice_metrics.ending_type 不在合法枚举内（当前：${JSON.stringify(vm.ending_type)}）`)
      }
    }
  }

  // 3) 写作手法.md required sections & 3 slices
  const craftPath = path.join(root, '写作手法.md')
  if (isNonEmptyFile(craftPath)) {
    const craft = readUtf8(craftPath)
    for (const heading of ['量化网感体检表', '原文语感切片', '核心手法拆解']) {
      if (!new RegExp(`^#{2,4}\\s+${heading}`, 'm').test(craft)) {
        errors.push(`写作手法.md 缺少必有小节「${heading}」`)
      }
    }
    const sliceMatches = craft.match(/^\*\*切片\s*[123]\s*[｜|]/gm) || []
    if (sliceMatches.length < 3) {
      errors.push(`写作手法.md 原文语感切片不足 3 段（检出 ${sliceMatches.length} 段，须含 **切片 1/2/3｜...**）`)
    } else {
      const sliceBlocks = []
      let curSlice = null
      for (const rawLine of craft.split('\n')) {
        const line = rawLine.trim()
        const sm = /^\*\*切片\s*(\d+)\s*[｜|]([^*]+)\*\*/.exec(line)
        if (sm) {
          if (curSlice) sliceBlocks.push(curSlice)
          curSlice = { index: Number(sm[1]), quoteChars: 0, hasFence: false }
          continue
        }
        if (/^#{2,4}\s+/.test(line)) {
          if (curSlice) {
            sliceBlocks.push(curSlice)
            curSlice = null
          }
          continue
        }
        if (!curSlice) continue
        if (/^```/.test(line)) {
          curSlice.hasFence = true
        } else if (/^>\s?/.test(line)) {
          const body = line.replace(/^>\s?/, '').trim()
          if (body && !/^\{.*\}$/.test(body) && !/^示范点[：:]/.test(body)) {
            curSlice.quoteChars += Array.from(body.replace(/\s+/g, '')).length
          }
        }
      }
      if (curSlice) sliceBlocks.push(curSlice)
      const sliceIndices = new Set(sliceBlocks.map((b) => b.index))
      if (![1, 2, 3].every((n) => sliceIndices.has(n))) {
        errors.push(`写作手法.md 原文语感切片须包含互异的切片 1、2、3（当前检出编号：${[...sliceIndices].sort((a, b) => a - b).join(', ')}）`)
      }
      for (const blk of sliceBlocks.slice(0, 3)) {
        if (blk.quoteChars < 60) {
          const fenceHint = blk.hasFence ? '（请用 > 引用块摘录原文，勿用 ``` 代码围栏，否则下游召回脚本无法读取）' : ''
          errors.push(`写作手法.md 切片 ${blk.index} 缺少有效 > 原文引用内容（仅 ${blk.quoteChars} 字，须 ≥60 字连续原文）${fenceHint}`)
        }
      }
    }
    if (/\{(?:待分析师统计|语义定位|付费断点位置|明账清算|是否写足|原文一字不改|1\s*句点出|M\}\/\{N-1)/.test(craft)) {
      errors.push('写作手法.md 仍残留未填写的模板占位符')
    }

    // Optional backward-compatible check: 核心场面信息展开 (0 err / 0 warn when absent)
    const sceneSec = extractMarkdownSection(craft, /^核心场面信息展开(?:\s|$|（|\()/)
    if (sceneSec.found) {
      const sceneTables = parseMarkdownTables(sceneSec.body).filter((t) => t.header.length >= 5)
      if (!sceneTables.length) {
        errors.push('写作手法.md 「核心场面信息展开」缺少 ≥5 列 Markdown 表格（须含场面、苗头/异常、误判或初步反应、加压/阻滞、掀牌与二次反应）')
      } else {
        const validRows = sceneTables
          .flatMap((t) => t.rows)
          .filter((r) => r.length >= 5 && r.slice(0, 5).every((c) => !isScenePlaceholder(c)))
        if (validRows.length < 1) {
          errors.push('写作手法.md 「核心场面信息展开」缺少至少 1 行有效 5 列非占位数据')
        } else if (validRows.length > 4) {
          warnings.push(`写作手法.md 「核心场面信息展开」共 ${validRows.length} 场，建议仅挑全文最关键 1–3 场（勿逐节罗列）`)
        }
      }
    }

    // Optional backward-compatible check: 好句与出彩台词 (兼容旧名 金句与高共鸣语料; 0 err / 0 warn when absent)
    const quoteSec = extractMarkdownSection(craft, /^(?:好句与出彩台词|金句与高共鸣语料)(?:\s|$|（|\()/)
    if (quoteSec.found) {
      const quoteTables = parseMarkdownTables(quoteSec.body).filter((t) => t.header.length >= 4)
      if (!quoteTables.length) {
        errors.push('写作手法.md 「好句与出彩台词」缺少 ≥4 列 Markdown 表格（须含用在什么场景、原文好句、为什么抓人、怎么化用）')
      } else {
        const isTemplateColPlaceholder = (val) => {
          const t = String(val || '').trim()
          if (!t || /^[-—–…·./]+$/.test(t)) return true
          if (/^\{[^}]*\}$/.test(t)) return true
          if (/^(?:待填|待补|示例|样本|占位|暂无|N\/A|TODO|TBD)/i.test(t)) return true
          return false
        }
        const allRows = quoteTables.flatMap((t) => t.rows).filter((r) => r.length >= 4)
        const validRows = allRows.filter(
          (r) => !isScenePlaceholder(r[0]) && !isScenePlaceholder(r[1]) && !isScenePlaceholder(r[2]) && !isTemplateColPlaceholder(r[3])
        )
        if (validRows.length < 1) {
          errors.push('写作手法.md 「好句与出彩台词」缺少至少 1 行有效 4 列非占位数据')
        }
        const badTags = allRows
          .map((r) => r[0].replace(/\*\*/g, '').trim())
          .filter((tag) => !isScenePlaceholder(tag) && !VALID_QUOTE_STAGES.has(tag))
        if (badTags.length > 0) {
          errors.push(`写作手法.md 「好句与出彩台词」存在非法场景标签：${badTags.join('、')}（仅限：开篇钩子/吵架反怼/高潮打脸/戳心金句）`)
        }
      }
    }
  }

  // 4) 情节节点.md node headers (+ optional backward-compatible 剧情段与连环剧情 / 旧名 剧情单元与剧情链)
  const nodesPath = path.join(root, '情节节点.md')
  if (isNonEmptyFile(nodesPath)) {
    const nodes = readUtf8(nodesPath)
    const nodeHits = nodes.match(/^N\d+\s+\*\*[^*]+\*\*[：:]/gm) || []
    if (nodeHits.length < 3) {
      errors.push(`情节节点.md 检出有效节点过少（${nodeHits.length} 条，须按 N1 **事件**： 格式记录）`)
    }
    if (/\{(?:事件概括|第N节|原文引用|抽象事件链|主链名|去掉原书人名后的经过|连环名称)\}/.test(nodes)) {
      errors.push('情节节点.md 仍残留未填写的模板占位符')
    }

    const unitsWrap = extractMarkdownSection(nodes, /^(?:剧情段与连环剧情|剧情单元与剧情链)(?:\s|$|（|\()/)
    if (unitsWrap.found) {
      const unitSec = extractMarkdownSection(unitsWrap.body, /^(?:剧情段|剧情单元)(?:\s|$|（|\()/)
      if (!unitSec.found) {
        errors.push('情节节点.md 「剧情段与连环剧情」缺少「### 剧情段」小节')
      } else {
        const unitTables = parseMarkdownTables(unitSec.body).filter((t) => t.header.length >= 8)
        if (!unitTables.length) {
          errors.push('情节节点.md 「### 剧情段」缺少 ≥8 列 Markdown 表格（编号/在全篇哪一段/包含节点/怎么发展的/爽点或反转/对故事的推进/需要什么人物/场合与前提）')
        } else {
          const allUnitRows = unitTables.flatMap((t) => t.rows).filter((r) => r.length >= 8)
          const validUnits = allUnitRows.filter((r) => r.slice(0, 8).every((c) => !isScenePlaceholder(c)))
          if (validUnits.length < 1) {
            errors.push('情节节点.md 「### 剧情段」缺少至少 1 行有效 8 列非占位数据')
          }
          const badSegs = allUnitRows
            .map((r) => r[1].replace(/\*\*/g, '').trim())
            .filter((seg) => !isScenePlaceholder(seg) && !VALID_UNIT_SEGMENTS.has(seg))
          if (badSegs.length > 0) {
            errors.push(`情节节点.md 「### 剧情段」存在非法位置标签：${badSegs.join('、')}（仅限：开头/铺垫/卡点/反击/结尾）`)
          }
        }
      }

      const chainSec = extractMarkdownSection(unitsWrap.body, /^(?:连环剧情|剧情链)(?:\s|$|（|\()/)
      if (chainSec.found) {
        const chainTables = parseMarkdownTables(chainSec.body).filter((t) => t.header.length >= 5)
        if (!chainTables.length) {
          errors.push('情节节点.md 「### 连环剧情」缺少 ≥5 列 Markdown 表格（编号/连环名称/包含哪几段/能不能拆开/前后怎么接住并升级）')
        } else {
          const validChains = chainTables
            .flatMap((t) => t.rows)
            .filter((r) => r.length >= 5 && r.slice(0, 5).every((c) => !isScenePlaceholder(c)))
          if (validChains.length < 1) {
            errors.push('情节节点.md 「### 连环剧情」缺少至少 1 行有效 5 列非占位数据')
          }
        }
      }
    }
  }

  // 5) 拆文报告.md core sections
  const reportPath = path.join(root, '拆文报告.md')
  if (isNonEmptyFile(reportPath)) {
    const report = readUtf8(reportPath)
    for (const heading of ['故事核', '结构划分', '五维评估', '可复用结构']) {
      if (!new RegExp(`^#{2,4}\\s+${heading}`, 'm').test(report)) {
        errors.push(`拆文报告.md 缺少必有小节「${heading}」`)
      }
    }
    if (/\{(?:触发前提|核心拉扯与压迫|合为一句高概念卖点|具体爆款机制)\}/.test(report)) {
      errors.push('拆文报告.md 仍残留未填写的模板占位符')
    }
  }

  return { ok: errors.length === 0, root, errors, warnings }
}

function main(argv) {
  if (argv.includes('--help') || argv.includes('-h')) {
    process.stdout.write(USAGE)
    return 0
  }
  let wantJson = false
  const positional = []
  for (const arg of argv) {
    if (arg === '--json') wantJson = true
    else if (arg.startsWith('--')) {
      process.stderr.write(`未知参数: ${arg}\n${USAGE}`)
      return 2
    } else {
      positional.push(arg)
    }
  }
  if (positional.length !== 1) {
    process.stderr.write(`需要且仅需要 1 个拆文目录路径。\n${USAGE}`)
    return 2
  }
  const result = validateShortOutput(positional[0])
  if (wantJson) {
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`)
  } else if (result.ok) {
    process.stdout.write(`PASS: ${result.root}${result.warnings.length ? ` (warnings: ${result.warnings.join('; ')})` : ''}\n`)
  } else {
    process.stdout.write(`FAIL: ${result.root}\n` + result.errors.map((e) => `- ${e}`).join('\n') + '\n')
  }
  return result.ok ? 0 : 1
}

if (require.main === module) {
  process.exitCode = main(process.argv.slice(2))
}

module.exports = {
  VALID_GENRES,
  VALID_REVERSAL_TYPES,
  VALID_ENDING_TYPES,
  VALID_UNIT_SEGMENTS,
  VALID_QUOTE_STAGES,
  validateShortOutput,
}
