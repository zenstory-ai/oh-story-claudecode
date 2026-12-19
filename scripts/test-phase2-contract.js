#!/usr/bin/env node
'use strict'

const assert = require('assert')
const fs = require('fs')
const os = require('os')
const path = require('path')
const { spawnSync } = require('child_process')

const repoRoot = path.resolve(__dirname, '..')
const verifier = path.join(repoRoot, 'skills/story-short-write/scripts/check-phase2-contract.js')
const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'phase2-contract-'))

// 现行列名（0.10 起，workflow-design 的小节大纲模板只要五列）。
const headers = ['在全篇哪一段', '这节发生的事', '情绪', '节尾停在哪', '目标字数']
// 0.10 早期草案的十列表头：多出的五列现在是可选列，照样通过。
const tenColumnHeaders = [
  '在全篇哪一段', '主事件', '这节发生的事', '情绪', '人物/关系变化', '前因后果',
  '读者新获知什么', '节尾停在哪', '伏笔/物件', '目标字数',
]
// 0.9.x 落盘的 12 列表头；改名后仍须被接受。
const v09Headers = [
  '结构段/五段功能', '主事件', '情节推进', '情绪', '人物/关系变化', '因果/逻辑链',
  '读者新获知什么', '结尾承接/钩子', '伏笔/物件', '场景形态', '对白作用', '目标字数',
]
// v0.7.8 及更早的项目落盘的旧列名。
const legacyHeaders = v09Headers.map(
  (name, index) => ({ 2: '子事件×3-5', 9: '动静', 10: '对话密度' }[index] || name)
)

// 按列名填格子，表头怎么排都能对上。
function outlineRow(stage, index, hook, { headerRow = headers, progression = (i) => `主角发现线索${i}，当场留下证据` } = {}) {
  const byName = {
    在全篇哪一段: stage, '结构段/五段功能': stage,
    这节发生的事: progression(index), 情节推进: progression(index), '子事件×3-5': progression(index),
    情绪: `疑惑→紧张${index}`,
    节尾停在哪: hook, '结尾承接/钩子': hook,
    目标字数: '1000',
    主事件: `主角处理事件${index}`,
    '人物/关系变化': `关系压力上升${index}`,
    前因后果: `发现异常${index}，决定继续查`, '因果/逻辑链': `发现异常${index}，决定继续查`,
    读者新获知什么: `读者获知线索${index}`,
    '伏笔/物件': `旧钥匙${index}`,
  }
  return headerRow.map((name) => byName[name] ?? (index % 2 ? '行动' : '证据核验'))
}

function validSettings(overrides = {}) {
  const values = {
    platform: '知乎盐言',
    genre: '题材：悬疑',
    moves: ['日常违和切入：第 1 节', '一层层揭开：第 3、5、6 节', '证物翻转：第 6 节'],
    villain: '反派：没有（冲突来自主角对自我记忆的误判）',
    reversalType: '信息反转',
    reversal: '反转在：第 6 节（共 8 节）',
    paywall: '付费点：第 4 节末',
    target: '8000',
    ...overrides,
  }
  return [
    '## 短篇核心框架',
    '### 基本信息',
    `- 目标平台：${values.platform}`,
    `- 目标字数：${values.target} 字`,
    '### 这篇用的套路',
    ...values.moves.map((move) => `- ${move}`),
    '### 文风约定',
    '- 无',
    ...(values.lead === null ? [] : [
      '### 导语草稿',
      values.lead || '结婚三周年纪念日，我收到一份签好字的离婚协议和一张陌生女人的产检单。',
    ]),
    '## 构思要点',
    `- ${values.genre}`,
    `- ${values.villain}`,
    `- 反转类型：${values.reversalType}`,
    `- ${values.reversal}`,
    `- ${values.paywall}`,
    '',
  ].join('\n')
}

// 0.9.x 的设计校验区写法：题材写文件路径、核心招式一行、反派设计、反转位置带算式。
function v09Settings(overrides = {}) {
  const values = {
    genre: 'references/genre-styles/悬疑.md',
    moves: '日常违和切入；延迟剥洋葱；证物翻转',
    villain: '反派设计：不适用（冲突来自主角对自我记忆的误判）',
    reversal: '反转位置：第 6 节 ÷ 共 8 节 = 75%',
    ...overrides,
  }
  return [
    '# 设定',
    '## 基本信息',
    '- 目标平台：知乎盐言',
    '- 目标字数：8000 字',
    '### 题材招式',
    '- 日常违和切入：第 1 节',
    '## Phase 2 设计校验',
    `- 题材参考：\`${values.genre}\``,
    `- 核心招式：${values.moves}`,
    `- ${values.villain}`,
    '- 反转类型：信息反转',
    `- ${values.reversal}`,
    '- 付费点：第 4 节末',
    '',
  ].join('\n')
}

function validOutline({ includePaywall = true, headerRow = headers, ...rowOpts } = {}) {
  const opts = { headerRow, ...rowOpts }
  const rows = [
    outlineRow('开头', 1, '她决定去查监控', opts),
    outlineRow('铺垫', 2, '她收到没有寄件人的照片', opts),
    outlineRow('铺垫', 3, '照片背后写着她的旧名', opts),
    outlineRow('升级', 4, includePaywall ? '门后传来自己的声音（付费点）' : '门后传来自己的声音', opts),
    outlineRow('升级', 5, '旧照片上的人动了', opts),
    outlineRow('反转', 6, '她发现记忆属于另一个人', opts),
    outlineRow('反转', 7, '真正的主人敲响房门', opts),
    outlineRow('结尾', 8, '她把钥匙留在门外', opts),
  ]
  return [
    '# 小节大纲',
    `| ${headerRow.join(' | ')} |`,
    `| ${headerRow.map(() => '---').join(' | ')} |`,
    ...rows.map((row) => `| ${row.join(' | ')} |`),
    '',
  ].join('\n')
}

function writeCase(name, settings, outline) {
  const dir = path.join(tmpRoot, name)
  fs.mkdirSync(dir, { recursive: true })
  if (settings !== null) fs.writeFileSync(path.join(dir, '设定.md'), settings, 'utf8')
  if (outline !== null) fs.writeFileSync(path.join(dir, '小节大纲.md'), outline, 'utf8')
  return dir
}

function run(dir, extraArgs = []) {
  const result = spawnSync(process.execPath, [verifier, '--json', ...extraArgs, dir], {
    cwd: repoRoot,
    encoding: 'utf8',
  })
  let report = null
  if (result.stdout.trim()) report = JSON.parse(result.stdout)
  return { ...result, report }
}

function failureIds(result) {
  return result.report.failures.map((failure) => failure.id)
}
function hardIds(result) {
  return result.report.hard_failures.map((failure) => failure.id)
}
function softIds(result) {
  return result.report.soft_warnings.map((warning) => warning.id)
}

function assertSoftOnly(dir, expectedId) {
  const normal = run(dir)
  assert.strictEqual(normal.status, 0, `${expectedId} normal: ${normal.stdout}${normal.stderr}`)
  assert.strictEqual(normal.report.ok, true)
  assert.strictEqual(normal.report.status, 'warn')
  assert.deepStrictEqual(hardIds(normal), [])
  assert.deepStrictEqual(failureIds(normal), [])
  assert(softIds(normal).includes(expectedId), `expected soft warning ${expectedId}, got ${JSON.stringify(softIds(normal))}`)
  assert(normal.report.findings.some((f) => f.id === expectedId && f.severity === 'advisory'))
  assert(normal.report.review_scope.some((f) => f.id === expectedId))

  const strict = run(dir, ['--strict'])
  assert.strictEqual(strict.status, 1, `${expectedId} --strict should exit 1`)
  assert.strictEqual(strict.report.ok, false)
  assert.strictEqual(strict.report.strict, true)
  assert.strictEqual(strict.report.status, 'fail')
  assert.deepStrictEqual(hardIds(strict), [])
  assert(softIds(strict).includes(expectedId))
  assert(failureIds(strict).includes(expectedId))
  assert(strict.report.repair_scope.some((f) => f.id === expectedId))
  return { normal, strict }
}

try {
  const validDir = writeCase('valid', validSettings(), validOutline())
  const good = run(validDir)
  assert.strictEqual(good.status, 0, good.stdout + good.stderr)
  assert.strictEqual(good.report.ok, true)
  assert.strictEqual(good.report.status, 'pass')
  assert.deepStrictEqual(good.report.hard_failures, [])
  assert.deepStrictEqual(good.report.soft_warnings, [])
  assert.deepStrictEqual(good.report.findings, [])
  assert.deepStrictEqual(good.report.failures, [])
  assert.strictEqual(run(validDir, ['--strict']).status, 0)

  // 平台表五个平台都要识别；旧项目写的「知乎盐选」「盐选」「番茄短篇」「红果」继续严格通过；作者没定平台写「未定」。
  for (const platform of ['番茄', '七猫', '黑岩', '红果', '小程序', '点众', '盐言', '知乎盐选', '盐选', '番茄短篇', '未定']) {
    const named = run(writeCase(`platform-${platform}`, validSettings({ platform }), validOutline()), ['--strict'])
    assert.strictEqual(named.status, 0, named.stdout + named.stderr)
    assert.strictEqual(
      named.report.checks.find((check) => check.id === 'phase2.platform-declared').evidence,
      `目标平台：${platform}`
    )
  }
  // SOFT: 未在常见平台表里的平台（如「起点」）给软提醒（exit 0），--strict → exit 1。
  assertSoftOnly(writeCase('platform-unknown', validSettings({ platform: '起点' }), validOutline()), 'phase2.platform-declared')

  // 老书不迁移也能继续写：0.9.x 的设定写法和 12 列表头、v0.7.8 的旧列名都要严格通过。
  for (const [name, headerRow] of [['v09', v09Headers], ['legacy', legacyHeaders]]) {
    const old = run(writeCase(`old-book-${name}`, v09Settings(), validOutline({ headerRow })), ['--strict'])
    assert.strictEqual(old.status, 0, old.stdout + old.stderr)
    assert.match(old.report.checks.find((check) => check.id === 'phase2.outline-header').evidence, /旧列名/)
  }
  // 旧写法里算错的百分比不再拦（只核节号在大纲之内）。
  const oldMath = run(writeCase('old-reversal-math', v09Settings({ reversal: '反转位置：第 6 节 ÷ 共 8 节 = 60%' }), validOutline()), ['--strict'])
  assert.strictEqual(oldMath.status, 0, oldMath.stdout)

  // 可选列加进来照样严格通过（十列草案、对话两列）。
  for (const [name, headerRow] of [
    ['ten-columns', tenColumnHeaders],
    ['dialogue-columns', [...headers.slice(0, 4), '这节靠什么推进', '对话改变了什么', '目标字数']],
  ]) {
    const withOptional = run(writeCase(`optional-${name}`, validSettings(), validOutline({ headerRow })), ['--strict'])
    assert.strictEqual(withOptional.status, 0, withOptional.stdout + withOptional.stderr)
  }
  // HARD: 缺核心列阻断（exit 1）。
  const missingColumn = run(writeCase('missing-column', validSettings(), validOutline({ headerRow: headers.filter((name) => name !== '情绪') })))
  assert.strictEqual(missingColumn.status, 1)
  assert(hardIds(missingColumn).includes('phase2.outline-header'))

  // SOFT: 在保留 5 核心列基础上新增自定义列 → 不再硬拦，也不破坏分节解析，仅给 soft_warnings（--strict → exit 1）。
  const customColumnDir = writeCase(
    'custom-extra-column',
    validSettings(),
    validOutline({ headerRow: [...headers, '伏笔编号'] })
  )
  const customColumn = assertSoftOnly(customColumnDir, 'phase2.outline-custom-columns')
  assert.deepStrictEqual(softIds(customColumn.normal), ['phase2.outline-custom-columns'])

  // 替换核心列为未知列：缺核心列是 HARD，同时未知列进 SOFT。
  const replacedColumn = run(writeCase(
    'unknown-column',
    validSettings(),
    validOutline({ headerRow: headers.map((name, index) => (index === 2 ? '随便一列' : name)) })
  ))
  assert.strictEqual(replacedColumn.status, 1)
  assert(hardIds(replacedColumn).includes('phase2.outline-header'))
  assert(softIds(replacedColumn).includes('phase2.outline-custom-columns'))

  // HARD: 「这节发生的事」不能留空。
  const emptyProgression = run(writeCase(
    'empty-progression',
    validSettings(),
    validOutline({ progression: () => '' })
  ))
  assert.strictEqual(emptyProgression.status, 1)
  assert(hardIds(emptyProgression).includes('phase2.outline-subevents'))

  const explicitShortTarget = run(writeCase(
    'explicit-short-target',
    validSettings({ target: '6000' }),
    validOutline().replaceAll('| 1000 |', '| 750 |')
  ), ['--strict'])
  assert.strictEqual(explicitShortTarget.status, 0, explicitShortTarget.stdout + explicitShortTarget.stderr)

  // 用户给的是字数区间时，大纲合计落在区间内即严格通过。
  const rangeTarget = run(writeCase(
    'range-target',
    validSettings({ target: '6000-8000 字' }),
    validOutline().replaceAll('| 1000 |', '| 900 |')
  ), ['--strict'])
  assert.strictEqual(rangeTarget.status, 0, rangeTarget.stdout + rangeTarget.stderr)
  assert.strictEqual(rangeTarget.report.ok, true)

  // HARD: 目标字数不可解析 → phase2.target-wordcount 硬阻断。
  const unparseableTarget = run(writeCase('unparseable-target', validSettings({ target: '很多字' }), validOutline()))
  assert.strictEqual(unparseableTarget.status, 1)
  assert(hardIds(unparseableTarget).includes('phase2.target-wordcount'))

  // SOFT: 目标字数合法但各节合计超出区间或 ±5% → 软提醒（exit 0），--strict → exit 1。
  const rangeOutside = assertSoftOnly(writeCase(
    'range-target-outside',
    validSettings({ target: '6000-8000 字' }),
    validOutline().replaceAll('| 1000 |', '| 500 |')
  ), 'phase2.target-word-sum')
  assert.match(rangeOutside.normal.report.soft_warnings[0].evidence, /6000-8000/)

  // 按「万」写的目标字数换算成整数再比对。
  for (const [name, target] of [['wan-range', '约 0.75-0.9 万'], ['wan-single', '0.8万']]) {
    const wan = run(writeCase(name, validSettings({ target }), validOutline()), ['--strict'])
    assert.strictEqual(wan.status, 0, wan.stdout + wan.stderr)
  }

  // HARD: 未填写的模板占位符必须阻断（exit 1）。
  const placeholders = run(writeCase(
    'unfilled-placeholders',
    validSettings({
      moves: ['{套路名}：{本篇怎么用}', '{套路名}：{落在哪几节}'],
      reversalType: '{身份/视角/动机/时间线/信息/认知/无反转}',
    }),
    validOutline()
  ))
  assert.strictEqual(placeholders.status, 1)
  assert(hardIds(placeholders).includes('phase2.no-template-placeholders'))

  // HARD: 缺核心文件阻断（exit 1）。
  const missingSettings = run(writeCase('missing-settings', null, validOutline()))
  assert.strictEqual(missingSettings.status, 1)
  assert(hardIds(missingSettings).includes('phase2.settings-readable'))

  const missingOutline = run(writeCase('missing-outline', validSettings(), null))
  assert.strictEqual(missingOutline.status, 1)
  assert(hardIds(missingOutline).includes('phase2.outline-readable'))

  // HARD: 若目录里存在空的 人物表.md → phase2.characters-readable 阻断。
  const emptyCharDir = writeCase('empty-characters', validSettings(), validOutline())
  fs.writeFileSync(path.join(emptyCharDir, '人物表.md'), '  \n', 'utf8')
  const emptyChar = run(emptyCharDir)
  assert.strictEqual(emptyChar.status, 1)
  assert(hardIds(emptyChar).includes('phase2.characters-readable'))

  // 题材只写正式包名，或用现有包的完整相对路径。
  for (const genre of ['题材：追妻火葬场', '题材：通用短篇', '题材参考：`references/genre-styles/悬疑.md`']) {
    const ok = run(writeCase(`genre-${genre.length}`, validSettings({ genre }), validOutline()), ['--strict'])
    assert.strictEqual(ok.status, 0, ok.stdout + ok.stderr)
  }

  // 「番茄短故事」写法与冷门题材「参照的结构」bullet 行不误报超套路数。
  const fanqieShortColdGenre = run(writeCase(
    'fanqie-short-cold-genre-structure-bullet',
    validSettings({
      platform: '番茄短故事',
      genre: '题材：通用短篇',
      moves: ['背锅裁员开局：首节砸出停职通知', '核心专利留底：第4节亮原始署名', '当众反杀：第6节董事会翻盘', '参照的结构（冷门题材才写）：四段递进，末段清算'],
    }),
    validOutline()
  ), ['--strict'])
  assert.strictEqual(fanqieShortColdGenre.status, 0, fanqieShortColdGenre.stdout + fanqieShortColdGenre.stderr)

  // SOFT: 题材目录名未命中 → 软提醒（exit 0），--strict → exit 1。
  for (const [name, settings] of [
    ['bad-genre-name', validSettings({ genre: '题材：不存在' })],
    ['bad-genre-path', v09Settings({ genre: 'references/genre-styles/不存在.md' })],
  ]) {
    const bad = assertSoftOnly(writeCase(name, settings, validOutline()), 'phase2.genre-reference-declared')
    assert.match(bad.normal.report.soft_warnings[0].evidence, /不存在/)
  }

  // 旧写法「核心招式」一行里，招式说明的顿号/逗号属于招式内部描述，只有分号才是分隔符。
  const movesWithInnerPunctuation = run(writeCase(
    'moves-with-inner-punctuation',
    v09Settings({ moves: '白月光触发链（旧物、旧地、旧称呼三连触发）；信物翻转，从定情物变成证据；火葬场预告' }),
    validOutline()
  ), ['--strict'])
  assert.strictEqual(movesWithInnerPunctuation.status, 0, movesWithInnerPunctuation.stdout + movesWithInnerPunctuation.stderr)

  // SOFT: 套路数量非 2–3 条 → 软提醒（exit 0），--strict → exit 1。
  for (const [name, settings] of [
    ['too-few-moves', validSettings({ moves: ['只有一个套路'] })],
    ['too-few-moves-v09', v09Settings({ moves: '只有一个招式' })],
  ]) {
    assertSoftOnly(writeCase(name, settings, validOutline()), 'phase2.genre-moves-declared')
  }

  // SOFT: 反派字面格式不严格匹配 → 软提醒（exit 0），--strict → exit 1。
  for (const villain of ['反派：没有', '反派设计：不适用']) {
    assertSoftOnly(writeCase(`villain-no-reason-${villain.length}`, validSettings({ villain }), validOutline()), 'phase2.villain-contract')
  }

  // SOFT: 反转节号越界或非标准无反转字面 → 软提醒（exit 0），--strict → exit 1。
  assertSoftOnly(writeCase('reversal-out-of-range', validSettings({ reversal: '反转在：第 9 节（共 8 节）' }), validOutline()), 'phase2.reversal-position')

  const earlyReversalIsDescriptive = run(writeCase(
    'early-reversal-is-descriptive',
    validSettings({ reversal: '反转在：第 3 节（共 8 节）' }),
    validOutline()
  ), ['--strict'])
  assert.strictEqual(earlyReversalIsDescriptive.status, 0, earlyReversalIsDescriptive.stdout)

  for (const reversal of ['反转在：不适用（采用报应兑现，不硬塞认知翻转）', '反转位置：不适用（采用报应兑现）']) {
    const noReversal = run(writeCase(
      `no-reversal-${reversal.length}`,
      validSettings({ reversalType: '无反转', reversal }),
      validOutline()
    ), ['--strict'])
    assert.strictEqual(noReversal.status, 0, noReversal.stdout)
  }

  // HARD: 表格数据行列数错位阻断（exit 1）。
  const brokenOutline = validOutline().replace(
    /\| 结尾 \| 主角发现线索8[^\n]+\| 1000 \|/,
    (line) => line.replace(/\| 1000 \|$/, '|')
  )
  const badColumns = run(writeCase('bad-columns', validSettings(), brokenOutline))
  assert.strictEqual(badColumns.status, 1)
  assert(hardIds(badColumns).includes('phase2.outline-data-rows'))

  // SOFT: 单值目标字数偏差超 ±5% → 软提醒（exit 0），--strict → exit 1。
  assertSoftOnly(writeCase(
    'bad-target-sum',
    validSettings(),
    validOutline().replace('| 1000 |', '| 500 |')
  ), 'phase2.target-word-sum')

  // SOFT: 付费点未双处标明 → 软提醒（exit 0），--strict → exit 1；补齐后 --strict 也通过。
  const repairDir = writeCase('targeted-repair', validSettings(), validOutline({ includePaywall: false }))
  const beforeRepair = assertSoftOnly(repairDir, 'phase2.paywall-in-both')
  assert.strictEqual(beforeRepair.strict.report.repair_scope.length, 1)
  const repairedOutline = fs.readFileSync(path.join(repairDir, '小节大纲.md'), 'utf8')
    .replace('门后传来自己的声音 |', '门后传来自己的声音（付费点） |')
  fs.writeFileSync(path.join(repairDir, '小节大纲.md'), repairedOutline, 'utf8')
  const afterRepair = run(repairDir, ['--strict'])
  assert.strictEqual(afterRepair.status, 0, afterRepair.stdout + afterRepair.stderr)
  assert.strictEqual(afterRepair.report.ok, true)

  const mismatchedPaywall = assertSoftOnly(writeCase(
    'mismatched-paywall',
    validSettings({ paywall: '付费点：第 3 节末' }),
    validOutline()
  ), 'phase2.paywall-in-both')
  assert.match(mismatchedPaywall.normal.report.soft_warnings[0].evidence, /声明第 3 节末；大纲标在第 4 节/)

  // SOFT: 缺少导语/冷开场声明 → phase2.lead-declared 软提醒；字段写法、导入书与旧版设定严格通过。
  assertSoftOnly(writeCase('missing-lead', validSettings({ lead: null }), validOutline()), 'phase2.lead-declared')
  const fieldLead = run(writeCase(
    'field-lead',
    `${validSettings({ lead: null })}- 冷开场：婚宴现场大屏突然放出他与伴娘的转账记录。\n`,
    validOutline()
  ), ['--strict'])
  assert.strictEqual(fieldLead.status, 0, fieldLead.stdout + fieldLead.stderr)
  const importedNoLead = run(writeCase(
    'imported-no-lead',
    `${validSettings({ lead: null })}\n## 已写部分的写法\n- 第一人称冷叙。\n`,
    validOutline()
  ), ['--strict'])
  assert.strictEqual(importedNoLead.status, 0, importedNoLead.stdout + importedNoLead.stderr)
  // 未闭合 HTML 注释不应吞掉后续导语正文
  const unclosedCommentLead = run(writeCase(
    'unclosed-comment-lead',
    validSettings({ lead: '<!-- 忘记闭合的注释\n结婚三周年纪念日，我收到一份签好字的离婚协议。' }),
    validOutline()
  ), ['--strict'])
  assert.strictEqual(unclosedCommentLead.status, 0, unclosedCommentLead.stdout + unclosedCommentLead.stderr)

  // SOFT: 付费点位置比例（≥5 节时建议落在 20%–55%）：过晚（7/8）或过早（1/8）给 advisory，<5 节跳过。
  const lateOutline = validOutline({ includePaywall: false })
    .replace('真正的主人敲响房门 |', '真正的主人敲响房门（付费点） |')
  assertSoftOnly(writeCase(
    'late-paywall-ratio',
    validSettings({ paywall: '付费点：第 7 节末' }),
    lateOutline
  ), 'phase2.paywall-position-ratio')
  const earlyOutline = validOutline({ includePaywall: false })
    .replace('她决定去查监控 |', '她决定去查监控（付费点） |')
  assertSoftOnly(writeCase(
    'early-paywall-ratio',
    validSettings({ paywall: '付费点：第 1 节末' }),
    earlyOutline
  ), 'phase2.paywall-position-ratio')
  // 4 节短纲不受 >=5 节付费点位置比例约束
  const fourSectionOutline = [
    '# 小节大纲',
    `| ${headers.join(' | ')} |`,
    `| ${headers.map(() => '---').join(' | ')} |`,
    `| ${outlineRow('开头', 1, '开场冲突').join(' | ')} |`,
    `| ${outlineRow('升级', 2, '秘密曝光').join(' | ')} |`,
    `| ${outlineRow('反转', 3, '证据砸脸（付费点）').join(' | ')} |`,
    `| ${outlineRow('结尾', 4, '清算退场').join(' | ')} |`,
    '',
  ].join('\n')
  const shortFourSections = run(writeCase(
    'four-section-paywall-skip',
    validSettings({ target: '4000', reversal: '反转在：第 3 节（共 4 节）', paywall: '付费点：第 3 节末' }),
    fourSectionOutline
  ), ['--strict'])
  assert.strictEqual(shortFourSections.status, 0, shortFourSections.stdout + shortFourSections.stderr)

  // BUG-03: 导入半成品短篇（带「已写部分的写法：半成品」、题材 [待补充]、已写 4 节大纲合计小于全篇目标或目标 [待补充]）
  // 在 --strict 下应直接通过，不与 structure-mapping-short.md 冲突。
  for (const [label, targetLine] of [['numeric-full-target', '9000'], ['pending-target', '[待补充]']]) {
    const importedSettings = validSettings({
      target: targetLine,
      genre: '题材：[待补充]',
      reversal: '反转在：第 3 节（共 9 节）',
      paywall: '付费点：第 3 节末',
    }) + '\n## 已写部分的写法\n- 已写到：第 4 节，半成品\n'
    const importedRes = run(writeCase(`imported-partial-${label}`, importedSettings, fourSectionOutline), ['--strict'])
    assert.strictEqual(importedRes.status, 0, `${label}: ${importedRes.stdout}${importedRes.stderr}`)
  }

  // 人工或 Agent 明确选包后写入。曾经能匹配的自由标签现在提示重选。
  for (const [i, input] of ['宫斗宅斗', '豪门霸总 双男主', '追妻火葬场（古代变体）',
    '冷门：职场逆袭', '正文 references/genre-styles/悬疑.md', '追妻火葬场 / 悬疑'].entries()) {
    const result = assertSoftOnly(writeCase('noncanonical-' + i, validSettings({ genre: '题材：' + input }), validOutline()), 'phase2.genre-reference-declared')
    assert.match(result.normal.report.soft_warnings[0].evidence, /重选/)
  }

  // 兼容 题材与大纲.md 命名双轨 + 平台提示语含「点众」+ 付费点兼容无「末」字 + 所有检查项文件名为 题材与大纲.md
  const altDir = path.join(tmpRoot, 'alt-settings-filename')
  fs.mkdirSync(altDir, { recursive: true })
  fs.writeFileSync(path.join(altDir, '题材与大纲.md'), validSettings({ platform: '点众', paywall: '付费点：第 4 节' }), 'utf8')
  fs.writeFileSync(path.join(altDir, '小节大纲.md'), validOutline(), 'utf8')
  const altRes = run(altDir, ['--strict'])
  assert.strictEqual(altRes.status, 0, altRes.stdout + altRes.stderr)
  assert.match(
    altRes.report.checks.find((c) => c.id === 'phase2.platform-declared').expected,
    /点众/
  )
  assert.match(
    altRes.report.checks.find((c) => c.id === 'phase2.paywall-position-ratio').evidence,
    /按目标字数/
  )
  for (const chk of altRes.report.checks) {
    assert(!chk.file.includes('设定.md'), `expected 题材与大纲.md instead of 设定.md in ${chk.id}: ${chk.file}`)
  }

  // 目标字数严重前倾时（节数 3/8=38% 正常，但前 3 节目标字数占 5600/8000=70% > 55%）应触发 paywall-position-ratio 软提醒
  const skewedRows = [
    ['开局', '冲突开场', '紧张', '卡点1', '2000'],
    ['铺垫', '矛盾升级', '压抑', '卡点2', '1800'],
    ['卡点', '反转前夜', '蓄势', '亮牌（付费点）', '1800'],
    ['反击', '首轮打脸', '解气', '卡点4', '500'],
    ['升级', '二次反杀', '爽感', '卡点5', '500'],
    ['反转', '真相揭晓', '震撼', '卡点6', '500'],
    ['高潮', '彻底清算', '痛快', '卡点7', '500'],
    ['结尾', '硬动作收刀', '余韵', '转身离开', '400'],
  ]
  const skewedOutline = [
    '# 小节大纲',
    `| ${headers.join(' | ')} |`,
    `| ${headers.map(() => '---').join(' | ')} |`,
    ...skewedRows.map((row) => `| ${row.join(' | ')} |`),
    '',
  ].join('\n')
  const skewedPaywall = assertSoftOnly(
    writeCase('skewed-paywall-target-words', validSettings({ paywall: '付费点：第 3 节末' }), skewedOutline),
    'phase2.paywall-position-ratio'
  )
  assert.match(skewedPaywall.normal.report.soft_warnings[0].evidence, /按目标字数 5600\/8000 约 70%/)

  const invalidInvocation = spawnSync(process.execPath, [verifier, '--unknown'], {
    cwd: repoRoot,
    encoding: 'utf8',
  })
  assert.strictEqual(invalidInvocation.status, 2)
  assert.match(invalidInvocation.stderr, /用法/)

  // ── slice-genre-pack.js：短篇题材包脚本级按节分读（plan 1–3 / write 4–5 / 优雅回退）──
  const slicer = path.join(repoRoot, 'skills/story-short-write/scripts/slice-genre-pack.js')
  const runSlicer = (args) => {
    const res = spawnSync(process.execPath, [slicer, ...args], { cwd: repoRoot, encoding: 'utf8' })
    return { status: res.status, stdout: res.stdout, stderr: res.stderr, json: res.status === 0 && args.includes('--json') ? JSON.parse(res.stdout) : null }
  }

  // 1) --stage plan 只出 1–3 节，不含 4–5 节；--stage write 只出 4–5 节，不含 1–3 节
  const planZhaidou = runSlicer(['--stage', 'plan', '--genre', '宅斗宫斗', '--json'])
  assert.strictEqual(planZhaidou.status, 0, planZhaidou.stderr)
  assert.strictEqual(planZhaidou.json.pack, '宅斗宫斗')
  assert.strictEqual(planZhaidou.json.sliced, true)
  assert.deepStrictEqual(planZhaidou.json.sections, ['1. 故事线设计', '2. 常见剧情设计', '3. 人物设计'])
  assert.match(planZhaidou.json.content, /## 1\. 故事线设计/)
  assert.match(planZhaidou.json.content, /## 3\. 人物设计/)
  assert(!/## 4\. 正文技巧/.test(planZhaidou.json.content), 'plan slice must exclude section 4')
  assert(!/## 5\. 案例片段/.test(planZhaidou.json.content), 'plan slice must exclude section 5')
  // Section 2 carries the expanded 9-type plot library (~77% of pack), so plan saves >20% and write saves >70%.
  assert(planZhaidou.json.saved_pct > 20, `expected >20% savings, got ${planZhaidou.json.saved_pct}`)

  const writeZhaidou = runSlicer(['--stage', 'write', '--genre', '宅斗宫斗', '--json'])
  assert.strictEqual(writeZhaidou.status, 0, writeZhaidou.stderr)
  assert.deepStrictEqual(writeZhaidou.json.sections, ['4. 正文技巧', '5. 案例片段'])
  assert.match(writeZhaidou.json.content, /## 4\. 正文技巧/)
  assert.match(writeZhaidou.json.content, /## 5\. 案例片段/)
  assert(!/## 1\. 故事线设计/.test(writeZhaidou.json.content), 'write slice must exclude section 1')
  assert(!/## 3\. 人物设计/.test(writeZhaidou.json.content), 'write slice must exclude section 3')
  assert(writeZhaidou.json.saved_pct > 40, `expected >40% savings, got ${writeZhaidou.json.saved_pct}`)

  // 项目与直接入参同用精确包名，自由文本、缺字段与未知路径均须重选。
  for (const [i, genre] of ['题材：追妻火葬场', '题材参考：`references/genre-styles/追妻火葬场.md`'].entries()) {
    const dir = writeCase('slice-canonical-' + i, validSettings({ genre }), validOutline())
    const res = runSlicer(['--stage', 'write', '--project', dir, '--json'])
    assert.strictEqual(res.status, 0, res.stderr)
    assert.strictEqual(res.json.pack, '追妻火葬场')
  }
  for (const input of ['白月光替身', '短篇医院急诊医生反杀', '通用', '冷门：海底考古',
    '不存在', 'references/genre-styles/不存在.md', '[待补充]', '']) {
    const res = runSlicer(['--stage', 'plan', '--genre', input])
    assert.strictEqual(res.status, 2, input)
    assert.match(res.stderr, /重选/)
  }
  const disguised = writeCase('slice-examples', validSettings({ genre: [
    '<!--', '- 题材：总裁豪门', '-->', '```markdown', '- 题材：双男主', '```',
    '- 题材类型：总裁豪门', '- 题材：追妻火葬场',
  ].join('\n') }), validOutline())
  assert.strictEqual(runSlicer(['--stage', 'write', '--project', disguised, '--json']).json.pack, '追妻火葬场')
  assert.strictEqual(run(disguised, ['--strict']).status, 0)
  // 标签或包名加粗照认；没填、填多项、名字不对分别给不同提示。
  for (const [i, genre] of ['**题材**：仙侠奇幻', '题材：**仙侠奇幻**', '**题材：** 仙侠奇幻', '**题材**: `仙侠奇幻`'].entries()) {
    const dir = writeCase('slice-bold-' + i, validSettings({ genre }), validOutline())
    const res = runSlicer(['--stage', 'plan', '--project', dir, '--json'])
    assert.strictEqual(res.status, 0, genre + res.stderr)
    assert.strictEqual(res.json.pack, '仙侠奇幻', genre)
    assert.strictEqual(run(dir, ['--strict']).status, 0, genre)
  }
  for (const [i, [genre, pattern]] of [
    ['题材：', /没有填「题材：」/],
    ['题材：[待补充]', /还写着 \[待补充\]/],
    ['题材：甜宠\n- 题材：悬疑', /写了 2 处「题材：」/],
    ['题材：追妻火葬场 / 悬疑', /写了多个题材包/],
    ['**题材**：年代种田经商', /「年代种田经商」不是现有的题材包名.*--list/],
  ].entries()) {
    const dir = writeCase('slice-problem-' + i, validSettings({ genre }), validOutline())
    const res = runSlicer(['--stage', 'plan', '--project', dir])
    assert.strictEqual(res.status, 2, genre)
    assert.match(res.stderr, pattern, genre)
    const check = assertSoftOnly(dir, 'phase2.genre-reference-declared')
    assert.match(check.normal.report.soft_warnings[0].evidence, pattern.source.includes('--list') ? /不是现有的题材包名/ : pattern, genre)
  }
  const longOnly = path.join(tmpRoot, 'long-profile')
  fs.mkdirSync(path.join(longOnly, '设定'), { recursive: true })
  fs.writeFileSync(path.join(longOnly, '设定', '题材定位.md'), '题材：追妻火葬场', 'utf8')
  assert.strictEqual(runSlicer(['--stage', 'write', '--project', longOnly]).status, 2)
  const menu = runSlicer(['--list', '--json'])
  assert.strictEqual(menu.status, 0, menu.stderr)
  assert.strictEqual(menu.json.packs.length, 24)
  assert(menu.json.packs.includes('通用短篇'))

  // --stage character (3. 人物设计) & --stage audit (2.(四) 常见毒点 / 劝退点)
  const charSlice = runSlicer(['--stage', 'character', '--genre', '追妻火葬场', '--json'])
  assert.strictEqual(charSlice.status, 0, charSlice.stderr)
  assert.strictEqual(charSlice.json.sliced, true)
  assert(charSlice.json.content.includes('## 3. 人物设计'))
  assert(!charSlice.json.content.includes('## 4. 正文技巧'))

  const auditSlice = runSlicer(['--stage', 'audit', '--genre', '追妻火葬场', '--json'])
  assert.strictEqual(auditSlice.status, 0, auditSlice.stderr)
  assert.strictEqual(auditSlice.json.sliced, true)
  assert(auditSlice.json.content.includes('常见毒点'))
  assert(auditSlice.json.slice_nws < 500)

  // 3) 非 v5 自定义旧包优雅回退全文（sliced: false），不崩溃
  const customPackPath = path.join(tmpRoot, 'legacy-custom.md')
  fs.writeFileSync(customPackPath, '---\ngenre: 自定义\n---\n# 自定义流派\n\n## 老结构\n内容照常保留。\n', 'utf8')
  const legacyRes = runSlicer(['--stage', 'write', '--file', customPackPath, '--json'])
  assert.strictEqual(legacyRes.status, 0, legacyRes.stderr)
  assert.strictEqual(legacyRes.json.sliced, false)
  assert.match(legacyRes.json.content, /老结构/)

  const isolatedLegacy = runSlicer(['--stage', 'write', '--file', customPackPath, '--no-examples', '--json'])
  assert.strictEqual(isolatedLegacy.status, 2)
  assert.match(isolatedLegacy.stderr, /无法隔离案例/)
  assert.strictEqual(isolatedLegacy.stdout, '')

  // 4) 全 24 份现行短篇题材包均能干净分切 plan (1-3) 与 write (4-5)
  const shortGenreDir = path.join(repoRoot, 'skills/story-short-write/references/genre-styles')
  const shortFiles = fs.readdirSync(shortGenreDir).filter((f) => f.endsWith('.md')).sort()
  assert.strictEqual(shortFiles.length, 24)
  for (const file of shortFiles) {
    const g = file.slice(0, -3)
    const p = runSlicer(['--stage', 'plan', '--genre', g, '--json'])
    const w = runSlicer(['--stage', 'write', '--genre', g, '--json'])
    assert.strictEqual(p.status, 0, `${g} plan failed`)
    assert.strictEqual(w.status, 0, `${g} write failed`)
    assert.strictEqual(p.json.sliced, true, `${g} plan should be v5 sliced`)
    assert.strictEqual(w.json.sliced, true, `${g} write should be v5 sliced`)
    assert.strictEqual(p.json.sections.length, 3, `${g} plan should have 3 sections`)
    assert.strictEqual(w.json.sections.length, 2, `${g} write should have 2 sections`)
  }

  // 5) 非法参数返回 exit 2
  const badSlicer = runSlicer(['--stage', 'invalid'])
  assert.strictEqual(badSlicer.status, 2)

  process.stdout.write('phase2-contract: all tests passed\n')
} finally {
  fs.rmSync(tmpRoot, { recursive: true, force: true })
}
