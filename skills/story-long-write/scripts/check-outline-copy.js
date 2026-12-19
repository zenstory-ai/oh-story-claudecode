#!/usr/bin/env node
/**
 * check-outline-copy.js — 细纲照搬检测
 *
 * 治的病：细纲把情节点写成成品散文句，正文只剩誊抄，质量被锁死在细纲水平。
 * 实测正文与细纲连续重合最高 13.5%、单段最长 40 字，且重合段落多为叙述而非台词
 * ——即全章最好的那几句在细纲阶段就写完了。
 *
 * 判定：正文与同章细纲连续重合 > 阈值（默认 15 字）即报出
 * ——细纲只锁功能与结果，句子一律在正文现场写。
 *
 * 词面相同不等于不良照搬：系统面板、任务要求、固定专名本就该保持一致。因此本脚本
 * 只提供证据（位置与片段），是否重写由 agent 读上下文语义判断，同 check-ai-patterns.js
 * 的 advisory 轨——但每条都要有结论，不允许只报不改，也不为归零机械改写。
 * 判定保留的只由主会话补进细纲锚句：子代理不改大纲细纲（见 narrative-writer「不自行改纲」），
 * 否则子代理误判的重合会被自己写进白名单，主会话复扫时不再报出，第二层复核失明。
 *
 * 免报：细纲「原样出现的原话」（0.9.2 及以前叫「复沓锚句」，两个名都认）字段下列出的原话允许逐字落地——誓言、系统面板、
 * 旧案原话等写细纲时判定必须原文出现的部分，逐行一条。只扣除锚句自身的精确区间，
 * 前后剩余片段照常按阈值判定，避免紧挨锚句的照搬被顺带赦免。
 * 豁免量单独统计并在报告末尾列出，滥用锚句绕过检测时一眼可见。
 *
 * 由 narrative-writer 落盘后自查、主会话收尾复扫时调用（两侧同一份实现，口径一致）。
 * 不进 hook：正文兜底 hook 的共享核是五端共用的，不为单项检测扩面。
 *
 * 用法：
 *   node check-outline-copy.js <正文路径...>                    # 自动找同章细纲；短篇找同目录小节大纲
 *   node check-outline-copy.js --outline <细纲路径> <正文路径...> # 指定细纲
 *
 * 位置参数一律按正文处理，与 check-ai-patterns.js 的 `<file...>` 口径一致：
 * 收尾复扫用 `正文/第XXX章_*.md` 这类通配传多章时，多出来的正文不能被当成细纲吞掉
 * ——那会让首个文件比错对象、其余文件根本不检，静默退 0 报「干净」。
 *
 * 退出码：0 = 干净或未自动发现细纲而跳过；1 = 有重合待复核；
 * 2 = 参数错误、输入不可读（含已发现的细纲）或非预期异常。
 * 干净时静默；自动发现不到细纲时明确报告跳过，避免与「已检查且干净」混淆。
 */

'use strict'
const fs = require('fs')
const path = require('path')

const MIN_RUN = 16 // 判定阈值：连续重合 >15 字，即 >=16
const REPORT_TOP = 8 // 最多列出的片段数

function readTextFile(p) {
  try {
    const stat = fs.statSync(p)
    if (!stat.isFile()) return { ok: false, reason: '不是普通文件' }
    return { ok: true, text: fs.readFileSync(p, 'utf8').replace(/^﻿/, '') }
  } catch (error) {
    if (error && error.code === 'ENOENT') return { ok: false, reason: '不存在' }
    if (error && error.code) return { ok: false, reason: `无法读取（${error.code}）` }
    return { ok: false, reason: `无法读取：${error instanceof Error ? error.message : String(error)}` }
  }
}

function reportInputError(kind, file, reason) {
  process.stderr.write(`错误: 无法读取${kind} "${file}"：${reason}。\n`)
}

function reportUsageError(message) {
  process.stderr.write(`错误: ${message}。\n`)
  process.stderr.write('用法: node check-outline-copy.js [--json] [--outline <细纲路径>] <正文路径...>\n')
  return 2
}

/** 只留汉字——剥掉标点/加粗/【】后比对，防止细纲标注造成假阴性 */
function hanOnly(s) {
  return s.replace(/[^一-鿿]/g, '')
}

// 写后回填的完成记录不是誊抄来源。标题块包含子标题；字段块止于下一字段或标题。
function stripCompletionRecord(outline) {
  let headingLevel = 0
  let inField = false
  return outline.split('\n').filter((line) => {
    const heading = line.match(/^ {0,3}(#{1,6})[\t ]+(.*)$/)
    if (headingLevel) {
      if (!heading || heading[1].length > headingLevel) return false
      headingLevel = 0
    }
    if (inField) {
      if (!heading && !/^[-*+][\t ]+/.test(line)) return false
      inField = false
    }
    if (heading && heading[2].includes('实际完成情况')) {
      headingLevel = heading[1].length
      return false
    }
    if (/^[-*+][\t ]+(?:\*\*|__)?实际完成情况[^：:]*[：:]/.test(line)) {
      inField = true
      return false
    }
    return true
  }).join('\n')
}

function extractCommonDeclaredAnchors(outline) {
  const anchors = []
  const m = outline.match(/(?:原样出现的原话|复沓锚句)[^：:\n]*[：:]([\s\S]*?)(?=\n[-*+]\s|\n#{1,6}\s|$)/)
  if (m) {
    for (const line of m[1].split("\n")) {
      // 去掉列表符号与「点N：」这类落点前缀，只留原话本身
      const cleaned = hanOnly(line.replace(/^\s*[-*+]?\s*(?:\d+[.、)]\s*)?(?:点\s*\d+\s*[：:])?/, ""))
      if (cleaned.length >= 2) anchors.push(cleaned)
    }
  }
  return anchors
}

const RANGE_OUTLINE_RE = /^细纲_第(\d+)[-–—~～至到]第?(\d+)章.*\.md$/
const SHORT_TABLE_HOOK_HEADER_RE = /\|[^|\n]*(?:节尾停在哪|结尾承接\/钩子)[^|\n]*\|/

function extractChapterSlice(text, chapter) {
  const lines = text.split(/\r?\n/)
  const targetRe = new RegExp(`^#{2,3}\\s*第\\s*0*${chapter}\\s*章(?:[：:\\s]|$)`)
  const anyChapterRe = /^#{2,3}\s*第\s*\d+\s*章(?:[：:\s]|$)/
  const start = lines.findIndex((line) => targetRe.test(line))
  if (start === -1) return null
  let end = lines.length
  for (let i = start + 1; i < lines.length; i += 1) {
    if (anyChapterRe.test(lines[i])) {
      end = i
      break
    }
  }
  return lines.slice(start, end).join('\n')
}

function parseProseChapter(proseFile) {
  const m = path.basename(proseFile).match(/^第\s*(\d+)\s*章/)
  return m ? Number(m[1]) : null
}

// ── 长短篇细纲/小节大纲策略分离 ─────────────────────────────────────────────
const LONG_OUTLINE_STRATEGY = Object.freeze({
  kind: 'long',
  outlineKindName: '细纲',
  detectLabel: '细纲照搬检测',
  findOutline(proseFile) {
    const wanted = parseProseChapter(proseFile)
    if (!wanted) return null
    const dir = path.join(path.dirname(path.dirname(proseFile)), '大纲')
    try {
      const entries = fs.readdirSync(dir).sort()
      for (const file of entries) {
        const fm = file.match(/^细纲_第(\d+)章.*\.md$/)
        if (fm && Number(fm[1]) === wanted) {
          return { file: path.join(dir, file), chapter: wanted, fromRangeFile: false }
        }
      }
      for (const file of entries) {
        const rm = file.match(RANGE_OUTLINE_RE)
        if (!rm) continue
        const start = Number(rm[1])
        const end = Number(rm[2])
        if (Number.isInteger(start) && Number.isInteger(end) && start <= wanted && wanted <= end) {
          return { file: path.join(dir, file), chapter: wanted, fromRangeFile: true }
        }
      }
    } catch (error) {
      if (error.code !== 'ENOENT') throw error
    }
    return null
  },
  prepareOutline(outline, proseFile, outlineFile, discovered) {
    const chapter = discovered ? discovered.chapter : parseProseChapter(proseFile)
    const fromRangeFile = discovered
      ? discovered.fromRangeFile
      : Boolean(chapter && RANGE_OUTLINE_RE.test(path.basename(outlineFile)))
    if (!fromRangeFile || !chapter) return { ok: true, text: outline }
    const slice = extractChapterSlice(outline, chapter)
    if (slice === null) {
      return {
        ok: false,
        reason: 'chapter_slice_not_found',
        skipMessage: `${this.detectLabel}：跳过 "${proseFile}"（范围细纲 "${path.basename(outlineFile)}" 中未找到第 ${chapter} 章小节）。\n`,
      }
    }
    return { ok: true, text: slice }
  },
  extractExtraAnchors(outline) {
    const anchors = []
    // 细纲「章首钩子 / 章尾钩子」字段若预设具体原话（如引号内台词/短信/面板句），允许落地不误判照搬；
    // 章首钩子只放行引号内台词原话，不放行无引号长叙述，避免把开篇成品叙述段顺手照抄。
    const hookRe = /^\s*[-*+]\s*\*{0,2}章([首尾])钩子\*{0,2}\s*[：:]\s*(.+)$/gm
    let hm
    while ((hm = hookRe.exec(outline)) !== null) {
      const kind = hm[1]
      const rawHook = hm[2]
      const quoted = rawHook.match(/[“「『"【][^”」』"】\n]{2,}[”」』"】]/g)
      if (quoted) {
        for (const q of quoted) {
          const cleaned = hanOnly(q)
          if (cleaned.length >= 2) anchors.push(cleaned)
        }
      } else if (kind === '尾') {
        const cleaned = hanOnly(rawHook)
        if (cleaned.length >= 2 && cleaned.length <= 45) anchors.push(cleaned)
      }
    }
    return anchors
  },
  guidance:
    '逐条对照原文判断：确属把细纲叙述搬进正文就重写——细纲只锁功能与结果，句子在正文现场写；系统面板、誓词、案卷原话、固定专名等功能性重合可保留。每条都要有结论，不为归零机械改写。保留项由主会话补进细纲「原样出现的原话」——子代理只重写正文或标 `[需复核]` 交回，不改大纲细纲。',
})

const SHORT_OUTLINE_STRATEGY = Object.freeze({
  kind: 'short',
  outlineKindName: '小节大纲',
  detectLabel: '小节大纲照搬检测',
  findOutline(proseFile) {
    const sibling = path.join(path.dirname(proseFile), '小节大纲.md')
    return fs.existsSync(sibling) ? { file: sibling, chapter: null, fromRangeFile: false } : null
  },
  prepareOutline(outline) {
    return { ok: true, text: outline }
  },
  extractExtraAnchors(outline) {
    const anchors = []
    // 短篇小节大纲表格「节尾停在哪」（旧名「结尾承接/钩子」）列若含引号内预设台词/面板原话，
    // 同样放行（只放行成对引号内原话，不放行无引号长叙述）。
    const outlineLines = outline.split(/\r?\n/)
    let hookColIdx = -1
    for (const line of outlineLines) {
      const trimmed = line.trim()
      if (!trimmed.startsWith('|') || !trimmed.endsWith('|')) {
        if (hookColIdx >= 0) hookColIdx = -1
        continue
      }
      const cells = trimmed.slice(1, -1).split('|').map((c) => c.replace(/\*\*/g, '').replace(/`/g, '').trim())
      if (cells.every((c) => /^:?-{3,}:?$/.test(c))) continue
      if (hookColIdx === -1) {
        const idx = cells.findIndex((c) => c === '节尾停在哪' || c === '结尾承接/钩子')
        if (idx >= 0) hookColIdx = idx
        continue
      }
      const hookCell = cells[hookColIdx] || ''
      const quoted = hookCell.match(/[“「『"【][^”」』"】\n]{2,}[”」』"】]/g)
      if (quoted) {
        for (const q of quoted) {
          const cleaned = hanOnly(q)
          if (cleaned.length >= 2) anchors.push(cleaned)
        }
      }
    }
    return anchors
  },
  guidance:
    '逐条对照原文判断：确属把小节大纲叙述搬进正文就重写——大纲只锁功能与结果，句子在正文现场写；誓词、关键原话、固定专名等功能性重合可保留。每条都要有结论，不为归零机械改写。保留项由主会话登记进小节大纲.md 表格下方「原样出现的原话：」行下（每行一条原话，缩进写；旧书叫「复沓锚句」，照认）再复检——子代理只重写正文或标 `[需复核]` 交回，不改小节大纲。',
})

function resolveOutlineStrategy(proseFile, outlineFile = null, outlineText = '') {
  if (
    path.basename(proseFile) === '正文.md' ||
    (outlineFile && path.basename(outlineFile) === '小节大纲.md')
  ) {
    return SHORT_OUTLINE_STRATEGY
  }
  if (parseProseChapter(proseFile) !== null) {
    return LONG_OUTLINE_STRATEGY
  }
  if (outlineText && SHORT_TABLE_HOOK_HEADER_RE.test(outlineText)) {
    return SHORT_OUTLINE_STRATEGY
  }
  return LONG_OUTLINE_STRATEGY
}

function extractAnchors(outline, strategy = LONG_OUTLINE_STRATEGY) {
  return [...new Set([...extractCommonDeclaredAnchors(outline), ...strategy.extractExtraAnchors(outline)])]
}

/**
 * 在片段里定位锚句的精确出现区间，挖掉后返回剩余子段与豁免字数。
 * 不能只判「片段包含锚句」就整段放行——贪心扫描求的是最长延伸，锚句嵌在中间时
 * 会连同紧挨着它的未授权重合一起赦免。
 */
function splitByAnchors(frag, anchors) {
  // 片段完全落在某条锚句内：整段豁免（抄了锚句的一部分，仍在授权范围）
  if (anchors.some((a) => a.includes(frag))) return { rest: [], anchoredLen: frag.length }

  const spans = []
  for (const a of anchors) {
    for (let from = 0; from + a.length <= frag.length; ) {
      const at = frag.indexOf(a, from)
      if (at < 0) break
      spans.push([at, at + a.length])
      from = at + 1 // 同一锚句重复出现要逐次记录
    }
  }
  if (!spans.length) return { rest: [frag], anchoredLen: 0 }

  spans.sort((x, y) => x[0] - y[0])
  const merged = [spans[0]] // 多锚句重叠/相邻时并成一段，避免重复计数
  for (const [s, e] of spans.slice(1)) {
    const last = merged[merged.length - 1]
    if (s <= last[1]) last[1] = Math.max(last[1], e)
    else merged.push([s, e])
  }

  const rest = []
  let cursor = 0
  let anchoredLen = 0
  for (const [s, e] of merged) {
    if (s > cursor) rest.push(frag.slice(cursor, s))
    anchoredLen += e - s
    cursor = e
  }
  if (cursor < frag.length) rest.push(frag.slice(cursor))
  return { rest, anchoredLen }
}

function findOutline(proseFile) {
  return resolveOutlineStrategy(proseFile).findOutline(proseFile)
}

function main() {
  const proseFiles = []
  let explicitOutline = null
  let jsonOutput = false
  const argv = process.argv.slice(2)
  let positionalOnly = false
  for (let k = 0; k < argv.length; k++) {
    const arg = argv[k]
    if (!positionalOnly && arg === '--') {
      positionalOnly = true
    } else if (!positionalOnly && (arg === '--help' || arg === '-h')) {
      process.stdout.write('用法: node check-outline-copy.js [--json] [--outline <细纲路径>] <正文路径...>\n')
      return 0
    } else if (!positionalOnly && arg === '--json') {
      jsonOutput = true
    } else if (!positionalOnly && arg === '--outline') {
      if (explicitOutline !== null) return reportUsageError('--outline 不能重复指定')
      const value = argv[k + 1]
      if (!value || value.startsWith('--')) return reportUsageError('--outline 缺少路径')
      explicitOutline = value
      k++
    } else if (!positionalOnly && arg.startsWith('--')) {
      return reportUsageError(`未知选项: ${arg}`)
    } else {
      proseFiles.push(arg)
    }
  }
  if (!proseFiles.length) return reportUsageError('缺少正文路径')
  if (
    !explicitOutline &&
    proseFiles.length >= 2 &&
    /^(?:小节大纲|细纲_.*)\.md$/.test(path.basename(proseFiles[0]))
  ) {
    return reportUsageError(`首个位置参数 "${proseFiles[0]}" 是大纲/细纲文件，请显式使用 --outline "${proseFiles[0]}"`)
  }

  // 逐个文件独立判定；输入错误优先于重合发现
  let status = 0
  const results = []
  for (const proseFile of proseFiles) {
    const item = checkOne(proseFile, explicitOutline, { quiet: jsonOutput })
    status = Math.max(status, item.status)
    results.push(item)
  }
  if (jsonOutput) {
    process.stdout.write(
      JSON.stringify(
        {
          ok: status === 0,
          status,
          files: results,
        },
        null,
        2
      ) + '\n'
    )
  }
  return status
}

function checkOne(proseFile, explicitOutline, { quiet = false } = {}) {
  const proseResult = readTextFile(proseFile)
  if (!proseResult.ok) {
    if (!quiet) reportInputError('正文', proseFile, proseResult.reason)
    return { prose_file: proseFile, outline_file: explicitOutline, status: 2, error: `无法读取正文 "${proseFile}"：${proseResult.reason}` }
  }
  const prose = proseResult.text

  const initialStrategy = resolveOutlineStrategy(proseFile, explicitOutline)
  const discovered = explicitOutline ? null : initialStrategy.findOutline(proseFile)
  const outlineFile = explicitOutline || (discovered ? discovered.file : null)
  const pathStrategy = resolveOutlineStrategy(proseFile, outlineFile)
  if (!outlineFile) {
    if (!quiet) {
      process.stdout.write(`${pathStrategy.detectLabel}：跳过 "${proseFile}"（未自动发现${pathStrategy.outlineKindName}）。\n`)
    }
    return { prose_file: proseFile, outline_file: null, status: 0, skipped: true, reason: 'outline_not_found', hits: [] }
  }
  const outlineResult = readTextFile(outlineFile)
  if (!outlineResult.ok) {
    if (!quiet) {
      reportInputError(
        explicitOutline ? `显式${pathStrategy.outlineKindName}` : `自动发现的${pathStrategy.outlineKindName}`,
        outlineFile,
        outlineResult.reason
      )
    }
    return { prose_file: proseFile, outline_file: outlineFile, status: 2, error: `无法读取${pathStrategy.outlineKindName} "${outlineFile}"：${outlineResult.reason}` }
  }
  const strategy = resolveOutlineStrategy(proseFile, outlineFile, outlineResult.text)
  const prepared = strategy.prepareOutline(outlineResult.text, proseFile, outlineFile, discovered)
  if (!prepared.ok) {
    if (!quiet) process.stdout.write(prepared.skipMessage)
    return { prose_file: proseFile, outline_file: outlineFile, status: 0, skipped: true, reason: prepared.reason, hits: [] }
  }
  const outline = prepared.text

  // 正文去掉标题行（含 `#` 标题与无 `#` 纯文本章标题）后比对
  const P = hanOnly(
    prose
      .replace(/^#.*$/gm, '')
      .replace(/^[ \t]*第[0-9０-９零一二三四五六七八九十百千万两]+章(?:[ \t　：:][^\n]*)?$/gm, '')
  )
  const O = hanOnly(stripCompletionRecord(outline))
  if (P.length < MIN_RUN || O.length < MIN_RUN) {
    return { prose_file: proseFile, outline_file: outlineFile, status: 0, skipped: false, han_chars: P.length, copied_chars: 0, copy_rate: 0, hit_count: 0, hits: [], anchored_count: 0, anchored_chars: 0 }
  }

  // 登记的原话允许逐字落地，命中后计入豁免、不判誊抄
  const anchors = extractAnchors(outline, strategy)

  // 贪心扫描：每个起点二分求「仍是细纲子串」的最长延伸，命中区间不重叠
  const hits = []
  let copied = 0
  let anchored = 0
  let anchoredCount = 0
  let i = 0
  while (i < P.length) {
    let best = 0
    if (i + MIN_RUN <= P.length && O.includes(P.substr(i, MIN_RUN))) {
      best = MIN_RUN
      let lo = MIN_RUN
      let hi = Math.min(P.length - i, 200)
      while (lo <= hi) {
        const mid = (lo + hi) >> 1
        if (O.includes(P.substr(i, mid))) {
          best = mid
          lo = mid + 1
        } else hi = mid - 1
      }
    }
    if (best) {
      const frag = P.substr(i, best)
      const { rest, anchoredLen } = splitByAnchors(frag, anchors)
      if (anchoredLen) {
        anchored += anchoredLen
        anchoredCount++
      }
      // 挖掉锚句后的剩余子段仍是细纲子串，只需按阈值重判
      for (const seg of rest) {
        if (seg.length >= MIN_RUN) {
          hits.push({ frag: seg, len: seg.length })
          copied += seg.length
        }
      }
      i += best
    } else i++
  }
  if (!hits.length) {
    // 全部命中都是锚句豁免：静默放行，但把豁免量报出来供人工复核滥用
    if (anchoredCount && !quiet) {
      process.stdout.write(
        `${strategy.detectLabel}（${path.basename(proseFile)}）：无未授权誊抄；` +
          `另有 ${anchoredCount} 处 ${anchored} 字为登记原话的逐字落地。\n`
      )
    }
    return {
      prose_file: proseFile,
      outline_file: outlineFile,
      status: 0,
      skipped: false,
      han_chars: P.length,
      copied_chars: 0,
      copy_rate: 0,
      hit_count: 0,
      hits: [],
      anchored_count: anchoredCount,
      anchored_chars: anchored,
    }
  }

  const rate = ((copied * 100) / P.length).toFixed(1)
  const sortedHits = hits.slice().sort((a, b) => b.len - a.len)
  if (!quiet) {
    const out = [
      `=== ${strategy.detectLabel}（${path.basename(proseFile)}）===`,
      `去标点正文 ${P.length} 字（按汉字比对），与 ${path.basename(outlineFile)} 连续重合 >${MIN_RUN - 1} 字的片段 ${hits.length} 处，共 ${copied} 字（${rate}%）。`,
      strategy.guidance,
    ]
    sortedHits
      .slice(0, REPORT_TOP)
      .forEach((h) => out.push(`  · ${h.len} 字「${h.frag}」`))
    if (hits.length > REPORT_TOP) out.push(`  · …另有 ${hits.length - REPORT_TOP} 处`)
    if (anchoredCount) out.push(`（另有 ${anchoredCount} 处 ${anchored} 字为登记原话的逐字落地，不计入誊抄）`)
    process.stdout.write(out.join('\n') + '\n')
  }
  return {
    prose_file: proseFile,
    outline_file: outlineFile,
    status: 1,
    skipped: false,
    han_chars: P.length,
    copied_chars: copied,
    copy_rate: Number(rate),
    hit_count: hits.length,
    hits: sortedHits.slice(0, REPORT_TOP),
    anchored_count: anchoredCount,
    anchored_chars: anchored,
  }
}

try {
  process.exit(main())
} catch (error) {
  const message = error instanceof Error ? error.message : String(error)
  process.stderr.write(`错误: 细纲照搬检测异常：${message}。\n`)
  process.exit(2)
}
