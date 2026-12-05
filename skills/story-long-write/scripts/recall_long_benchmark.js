#!/usr/bin/env node
'use strict';

/**
 * 长篇拆文按阶段召回工具（零依赖）
 *
 * 用法：
 *   node skills/story-long-write/scripts/recall_long_benchmark.js \
 *     --stage world|opening|volume|outline|draft|revise|all \
 *     [--project <书目录>] [--benchmark <书名或拆文目录>] \
 *     [--volume N] [--chapters A-B] [--chapter N] [--query <关键词>] [--json]
 *
 * 按阶段提取说明（旧拆文库缺新节/新列时自动跳过，不同题材只借结构不借文风与好句）：
 *   - world   ：全书规模/分卷/多线/各阶段推进 + 开篇情绪走法与八成守旧两成换新 + 人物反差/明暗关系/金手指与力量体系 + 避坑
 *   - opening ：黄金三章量化体检 + 开篇情绪走法 + 八成守旧两成换新 + 开篇前两三万字推进（Ch1–10）
 *   - volume  ：全书节奏/循环/分卷与多线/伏笔跨章表 + 连环剧情（不可拆散+期待交接）与剧情单元总览 + 情绪模块索引
 *   - outline ：开篇参照（Ch1–10）+ 候选剧情段（含内部情节点、连在一起的下一段剧情、借用前核对三件事）+ 情绪模块/节奏 + 核心场面展开 + 跨章情绪与章名基线
 *   - draft   ：正文写作轻量召回（规划吃骨架，正文只吃语感与连续性）——同题材原文例段 + 精简节奏锚与避坑 + 黄金三章入局锚（Ch1–3）+ 1 场核心场面展开；好句与全维复盘留 revise
 *   - revise  ：回炉大修与症状诊断——按章号整合开篇留存对照（Ch1–3）、重场阻力对照、文风参考数据/对白语气/章内情绪切换/好句节奏与避坑
 *   - all     ：一次性输出上述各阶段参考（适合快速审阅对标）
 */

const fs = require('node:fs');
const path = require('node:path');
const {
  benchmarkRegistry,
  findPrimaryBenchmarkDir,
  findSecondaryBenchmarkDirs,
  isPrimaryBenchmarkCrossGenre,
  extractMarkdownSection,
  parseMarkdownTables,
  cleanBulletLines,
  trimCap,
  scoreOverlap,
  extractBenchmarkSceneProgression,
  extractBenchmarkPlotRecall,
  extractBenchmarkStyleMetrics,
  extractBenchmarkEmotionAlternation,
  extractBenchmarkGoldenQuotes,
  extractBenchmarkGuardrails,
  extractSecondaryBenchmarkHints,
  extractGoldenChapterBenchmark,
  extractProseSlices,
  findBenchmarkStyleFile,
  readText,
  isFile,
  isDir,
} = require('./build_writer_prompt.js');

const VALID_STAGES = new Set(['world', 'opening', 'volume', 'outline', 'draft', 'revise', 'all']);
const USAGE =
  '用法: node recall_long_benchmark.js --stage world|opening|volume|outline|draft|revise|all [--project <书目录>] [--benchmark <书名或拆文目录>] [--volume N] [--chapters A-B] [--chapter N] [--query <关键词>] [--json]\n';

function isPlaceholder(val) {
  const t = String(val || '').trim();
  if (!t) return true;
  if (/^[-—–…·./]+$/.test(t)) return true;
  if (/^\{[^}]*\}$/.test(t)) return true;
  if (/^\[(?:待补充|待填写|待补全|待完善|待填|示例|TODO|TBD)\]$/i.test(t)) return true;
  if (/^(?:待填|待补|示例|样本|占位|暂无|N\/A|TODO|TBD|无)$/i.test(t)) return true;
  return false;
}

function cleanOne(line) {
  return String(line || '')
    .replace(/^[-*+\d.)、\s]+/, '')
    .replace(/\*\*/g, '')
    .replace(/[；。;]+$/, '')
    .trim();
}

function formatTableCompact(text, maxRows = 6, maxRowChars = 130) {
  const out = [];
  for (const { header, rows } of parseMarkdownTables(text)) {
    if (!header.length || !rows.length) continue;
    for (const r of rows) {
      if (!r.length || isPlaceholder(r[0])) continue;
      const pairs = header
        .map((h, i) => {
          const v = (r[i] || '').replace(/\*\*/g, '').trim();
          return v && !isPlaceholder(v) ? `${h}：${v}` : '';
        })
        .filter(Boolean);
      if (pairs.length) out.push(`- ${trimCap(pairs.join('｜'), maxRowChars)}`);
      if (out.length >= maxRows) return out;
    }
  }
  return out;
}

function parseKvTable(text) {
  const fields = {};
  if (!text) return fields;
  for (const { header, rows } of parseMarkdownTables(text)) {
    if (header.length >= 2 && /项目|字段|指标|维度/.test(header[0])) {
      for (const r of rows) {
        if (r.length >= 2 && r[0] && r[1] && !isPlaceholder(r[1])) {
          const k = r[0].replace(/\*\*/g, '').trim();
          const v = r[1].replace(/\*\*/g, '').trim();
          if (k && !fields[k]) fields[k] = v;
        }
      }
    }
  }
  if (!Object.keys(fields).length) {
    for (const m of text.matchAll(/^[-*+]?\s*\*{0,2}([^：:\n*]{2,18})\*{0,2}[：:]\s*([^\n]+)$/gm)) {
      const k = m[1].trim();
      const v = m[2].replace(/\*\*/g, '').trim();
      if (v && !isPlaceholder(v) && !fields[k]) fields[k] = v;
    }
  }
  return fields;
}

function pickField(fields, re) {
  const key = Object.keys(fields).find((k) => re.test(k));
  return key ? fields[key] : '';
}

function extractLabeledLine(text, labels) {
  if (!text) return '';
  for (const label of labels) {
    const escaped = label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const m = new RegExp(`(?:^|\\n|[｜|])[ \\t]*(?:[-*+][ \\t]*)?\\*{0,2}${escaped}\\*{0,2}[ \\t]*[：:][ \\t]*([^\\n]+)`).exec(text);
    if (m) {
      const val = m[1]
        .split(/\s*[｜|]\s*\*{2}[^*\n]+\*{2}[ \t]*[：:]/)[0]
        .replace(/\*\*/g, '')
        .trim();
      if (val && !val.startsWith('|') && !isPlaceholder(val)) return val;
    }
  }
  return '';
}

function parseBenchmarkPlotCatalog(benchDir) {
  const readme = readText(path.join(benchDir, '剧情', 'README.md'));
  if (!readme) return { chains: [], units: [] };
  const chains = [];
  const units = [];
  const pickCol = (header, regex, fallbackIdx) => {
    const idx = header.findIndex((h) => regex.test(h));
    return idx >= 0 ? idx : fallbackIdx;
  };
  const chainSec = extractMarkdownSection(readme, /^剧情链清单/);
  if (chainSec) {
    for (const { header, rows } of parseMarkdownTables(chainSec)) {
      if (!header.length) continue;
      const explicitIdIdx = header.findIndex((h) => /链.*id|编号/i.test(h));
      const explicitNameIdx = header.findIndex((h, idx) => idx !== explicitIdIdx && /链名|名称/.test(h));
      const idIdx = explicitIdIdx >= 0 ? explicitIdIdx : explicitNameIdx >= 0 ? -1 : 0;
      const nameIdx = explicitNameIdx >= 0 ? explicitNameIdx : idIdx === 0 ? 1 : 0;
      const memIdx = pickCol(header, /包含|成员|单元|顺序/, idIdx >= 0 ? 2 : 1);
      const spanIdx = header.findIndex((h) => /章节|范围|跨度/.test(h));
      const strIdx = header.findIndex((h) => /(?:关联)?强度|是否可拆|可拆性|关联度/.test(h) && !/理由/.test(h));
      const handoffIdx = header.findIndex((h, idx) => idx !== strIdx && /交接|期待/.test(h));
      const escExplicit = header.findIndex(
        (h, idx) => idx !== strIdx && idx !== handoffIdx && /升级|推进|不可拆|理由/.test(h)
      );
      const escIdx =
        escExplicit >= 0 ? escExplicit : header.length > 4 && strIdx !== 4 && handoffIdx !== 4 ? 4 : -1;
      const escHeader = escIdx >= 0 ? header[escIdx] || '' : '';
      let seq = 0;
      for (const r of rows) {
        const keyCell = idIdx >= 0 ? r[idIdx] : r[nameIdx];
        if (r.length >= 4 && keyCell && !/^\{.*\}$/.test(keyCell)) {
          seq += 1;
          const escVal = (escIdx >= 0 ? r[escIdx] : '') || '';
          const rawHandoff = (handoffIdx >= 0 ? r[handoffIdx] : '') || '';
          const handoffVal = /^\{.*\}$/.test(rawHandoff) ? '' : rawHandoff;
          let strengthVal = strIdx >= 0 ? r[strIdx] || '' : '';
          if (!strengthVal && /不可拆/.test(escHeader) && escVal) {
            strengthVal = '不可拆散';
          } else if (!strengthVal && strIdx < 0 && spanIdx < 0 && escIdx !== 3) {
            strengthVal = r[3] || '';
          }
          chains.push({
            id: idIdx >= 0 ? r[idIdx] : `CH-${String(seq).padStart(2, '0')}`,
            name: (nameIdx >= 0 ? r[nameIdx] : '') || '',
            members: (memIdx >= 0 ? r[memIdx] : '') || '',
            span: spanIdx >= 0 ? r[spanIdx] || '' : '',
            strength: strengthVal,
            escalation: escVal,
            handoff: handoffVal,
          });
        }
      }
    }
  }
  const unitSec = extractMarkdownSection(readme, /^剧情单元清单/);
  if (unitSec) {
    for (const { header, rows } of parseMarkdownTables(unitSec)) {
      if (!header.length) continue;
      const fileIdx = pickCol(header, /文件|单元名|剧情单元/, 0);
      const chainIdx = header.findIndex((h) => /(?:所属)?剧情链|关联链|^链$/.test(h) && !/情绪/.test(h));
      const spanIdx = header.findIndex((h) => /所在阶段|字数|阶段|章节|范围|跨度|体量/.test(h));
      const typeIdx = header.findIndex((h) => /类型|定位|分类/.test(h));
      const tagsIdx = header.findIndex((h) => /常见桥段|标签|桥段|爽点|题材|冲突/.test(h));
      const arcIdx = header.findIndex((h) => /情绪|弧线/.test(h));
      const impactIdx = header.findIndex((h) => /演完后局面|局面怎么变|结局|影响|状态|变化/.test(h));
      const prereqIdx = header.findIndex((h) => /需要什么人物|场合|前提|条件|依赖|角色与场景/.test(h));
      const useHeader = chainIdx >= 0 || spanIdx >= 0 || typeIdx >= 0 || impactIdx >= 0;
      const getVal = (r, idx, fallbackIdx) => {
        const k = idx >= 0 ? idx : useHeader ? -1 : fallbackIdx;
        return k >= 0 ? r[k] || '' : '';
      };
      for (const r of rows) {
        if (r.length >= 2 && r[fileIdx] && !/^\{.*\}$/.test(r[fileIdx])) {
          const rawCell = r[fileIdx].trim();
          const mdLink = /^\[([^\]]+)\]\(([^)]+)\)$/.exec(rawCell);
          const fileName = (mdLink ? mdLink[2] : rawCell)
            .replace(/`/g, '')
            .replace(/^\.\//, '')
            .replace(/^剧情\//, '')
            .trim();
          units.push({
            file: fileName,
            name: fileName.replace(/\.md$/, ''),
            type: getVal(r, typeIdx, 1),
            tags: getVal(r, tagsIdx, 2),
            span: getVal(r, spanIdx, 3),
            chain: getVal(r, chainIdx, 4),
            arc: getVal(r, arcIdx, 5),
            impact: getVal(r, impactIdx, 6),
            prereq: getVal(r, prereqIdx, 7),
            raw: r.join(' '),
          });
        }
      }
    }
  }
  return { chains, units };
}

function parsePlotUnitCardDetail(benchDir, unitFile) {
  if (!unitFile) return null;
  const cleaned = String(unitFile).replace(/^\.\//, '').replace(/^剧情\//, '').trim();
  if (!cleaned) return null;
  const plotDir = path.resolve(benchDir, '剧情');
  const candidate = path.resolve(plotDir, cleaned.endsWith('.md') ? cleaned : `${cleaned}.md`);
  if (!candidate.startsWith(`${plotDir}${path.sep}`)) return null;
  const text = readText(candidate);
  if (!text) return null;

  const fields = parseKvTable(text);
  const summary = pickField(fields, /^概要$|核心冲突|起始格局/);
  const causal = pickField(fields, /因果/);
  const chainDep = pickField(fields, /所属剧情链|链依赖|单元定位/);
  const emotion = pickField(fields, /情绪起伏|^情绪$/);
  const payoffType = pickField(fields, /爽点与情绪|爽点\/情绪类型|爽点类型|情绪模块ID|桥段标签/);
  const impact = pickField(fields, /演完后局面|局面怎么变|结局变化|剧情影响|不可逆.*(?:影响|改变)|结局状态/);
  const roleReq = pickField(fields, /需要什么人物|角色要求|人物配置/);
  const sceneReq = pickField(fields, /场合与前提|场景与前置要求|场景要求|使用前提|适配前提/);

  // 解析文末结构分布与情节点索引（供细纲改写时看内部情节点）
  const structureSec = extractMarkdownSection(text, /^结构分布/);
  const structureLine = structureSec ? cleanBulletLines(structureSec, 3).map(cleanOne).join('；') : '';
  const beats = [];
  const beatSec = extractMarkdownSection(text, /^情节点索引/) || text;
  for (const { header, rows } of parseMarkdownTables(beatSec)) {
    if (header.length >= 3 && /序号|点/.test(header[0]) && /描述|事件|内容/.test(header[2] || header[1] || '')) {
      const chIdx = header.findIndex((h) => /章/.test(h));
      const descIdx = header.findIndex((h) => /描述|事件|内容/.test(h));
      for (const r of rows) {
        const desc = descIdx >= 0 ? (r[descIdx] || '').trim() : '';
        if (!desc || isPlaceholder(desc)) continue;
        const ch = chIdx >= 0 && r[chIdx] && !isPlaceholder(r[chIdx]) ? `${r[chIdx].trim()}：` : '';
        beats.push(`${ch}${trimCap(desc.replace(/\*\*/g, ''), 55)}`);
        if (beats.length >= 6) break;
      }
      if (beats.length) break;
    }
  }

  const bits = [
    summary ? `概要：${trimCap(summary, 90)}` : '',
    causal ? `经过：${trimCap(causal, 90)}` : '',
    payoffType ? `爽点与情绪：${trimCap(payoffType, 60)}` : '',
    emotion ? `情绪起伏：${trimCap(emotion, 65)}` : '',
    impact ? `演完后局面变化：${trimCap(impact, 85)}` : '',
    roleReq ? `需要人物：${trimCap(roleReq, 75)}` : '',
    sceneReq ? `场合与前提：${trimCap(sceneReq, 80)}` : '',
    chainDep ? `所属剧情链：${trimCap(chainDep, 60)}` : '',
  ].filter(Boolean);

  if (!bits.length && !beats.length) return null;
  return {
    summary,
    causal,
    chain: chainDep,
    emotion,
    payoff_type: payoffType,
    impact,
    role_req: roleReq,
    scene_req: sceneReq,
    structure_dist: trimCap(structureLine, 120),
    plot_points: beats,
    compact: trimCap(bits.join('｜'), 380),
  };
}

function readProjectContext(projectDir) {
  if (!projectDir || !isDir(projectDir)) return null;
  const profile = readText(path.join(projectDir, '设定', '题材定位.md')) || '';
  const lateSec = extractMarkdownSection(profile, /^后面才揭开或用上的东西/);
  const lateItems = cleanBulletLines(lateSec, 5).map(cleanOne).filter(Boolean);
  const coreSec = extractMarkdownSection(profile, /^核心设定/);
  const coreItems = cleanBulletLines(coreSec, 4).map(cleanOne).filter(Boolean);

  const roleDir = path.join(projectDir, '设定', '角色');
  const existingChars = isDir(roleDir)
    ? fs
        .readdirSync(roleDir)
        .filter((f) => f.endsWith('.md'))
        .map((f) => f.slice(0, -3))
        .sort()
    : [];

  let tracking = null;
  const statePath = path.join(projectDir, '追踪', '_tracking-state.json');
  if (isFile(statePath)) {
    try {
      const parsed = JSON.parse(readText(statePath) || '');
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) tracking = parsed;
    } catch {
      tracking = null;
    }
  }
  const activeChars =
    tracking && tracking.context && Array.isArray(tracking.context.active_character_names)
      ? tracking.context.active_character_names
      : [];
  const longConstraints =
    tracking && tracking.context && Array.isArray(tracking.context.long_term_constraints)
      ? tracking.context.long_term_constraints.slice(0, 4)
      : [];
  const lastChapter =
    tracking && Number.isInteger(tracking.last_committed_chapter) ? tracking.last_committed_chapter : 0;

  return {
    late_reveals: lateItems,
    core_settings: coreItems,
    existing_characters: existingChars,
    active_characters: activeChars,
    long_constraints: longConstraints,
    last_chapter: lastChapter,
  };
}

function buildUnitMatchEvaluation(pickedEntries, projectCtx, chapters) {
  if (!pickedEntries.length) return [];
  const firstCh = Array.isArray(chapters) && chapters[0] ? chapters[0] : 1;
  const lateGuard =
    projectCtx && projectCtx.late_reveals.length && firstCh <= 40
      ? `（本书后期保留项：${trimCap(projectCtx.late_reveals.slice(0, 2).join('；'), 90)}——核对是否过早掀牌）`
      : '';
  const charPool =
    projectCtx && (projectCtx.active_characters.length || projectCtx.existing_characters.length)
      ? `本书已有/在场角色：${[...new Set([...projectCtx.active_characters, ...projectCtx.existing_characters])].slice(0, 6).join('、')}`
      : '核对本书设定/角色/里对应的人物是否已备齐';
  const constraintNote =
    projectCtx && projectCtx.long_constraints.length
      ? `；核对长期约束：${trimCap(projectCtx.long_constraints[0], 60)}`
      : '';

  return pickedEntries.map(({ unit, detail, chain }) => {
    const impactText = (detail && detail.impact) || unit.impact || '需对照本段卷纲目标';
    const roleText = (detail && detail.role_req) || unit.prereq || '需确认对手、盟友和围观者';
    const sceneText = (detail && detail.scene_req) || unit.prereq || '需彻底换成本书当前地点和物件';
    const isLockedChain = Boolean(chain && /强关联|不可拆/.test(chain.strength));
    return {
      unit: unit.name,
      impact_check: `核对剧情推进「${trimCap(impactText, 70)}」→ 看能否推进本段目标，且别提前烧光后期底牌${lateGuard}`,
      role_check: `核对需要人物「${trimCap(roleText, 65)}」→ 对照${charPool}，冲突时以本书人设为准`,
      scene_check: `核对场合与前提「${trimCap(sceneText, 65)}」→ 彻底换掉人名、地点和物件${constraintNote}`,
      chain_policy: isLockedChain
        ? `属【不可拆散】连环剧情 ${chain.id}「${chain.name}」（${chain.members}），要按顺序整套改写进本书`
        : '可单用，按本段需要改写进本书',
    };
  });
}

function extractL1Skeleton(benchDir) {
  const overviewText = readText(path.join(benchDir, '概要.md')) || '';
  const storylineText = readText(path.join(benchDir, '剧情', '故事线.md')) || '';
  const rhythmText = readText(path.join(benchDir, '剧情', '节奏.md')) || '';
  const fullReportText = readText(path.join(benchDir, '拆文报告.md')) || '';
  const previewReportText = readText(path.join(benchDir, '快速预览.md')) || '';
  const reportText = fullReportText || previewReportText;

  // 概要.md：分卷表 + 总章数/总字数
  const totalChapters = extractLabeledLine(overviewText, ['总章数']);
  const totalWords = extractLabeledLine(overviewText, ['总字数']);
  const volumeTable = formatTableCompact(overviewText, 6, 110);
  const summaryBody = cleanBulletLines(
    extractMarkdownSection(overviewText, /^(?:全书概要|首版概要)/),
    3
  )
    .map(cleanOne)
    .join(' ');

  // 剧情/故事线.md：故事框架 + 阶段节奏骨架 + 多线交织表
  const frameworkSec = extractMarkdownSection(storylineText, /^(?:故事框架|宏观骨架|宏观框架|总骨架)/) || '';
  const frameworkKv = parseKvTable(frameworkSec);
  const frameworkLines = formatTableCompact(frameworkSec || storylineText, 6, 150);

  const stageSkeletonSec = extractMarkdownSection(storylineText, /^(?:各阶段怎么推进|阶段节奏骨架)/);
  const stageSkeletonRows = [];
  if (stageSkeletonSec) {
    for (const { header, rows } of parseMarkdownTables(stageSkeletonSec)) {
      if (header.length < 3) continue;
      for (const r of rows) {
        if (r.length < 3 || isPlaceholder(r[0])) continue;
        stageSkeletonRows.push({
          stage: (r[0] || '').trim(),
          chapters: (r[1] || '').trim(),
          goal: (r[2] || '').trim(),
          payoff: (r[3] || '').trim(),
          transition: (r[4] || '').trim(),
          line: `- [${(r[0] || '').trim()}] ${(r[1] || '').trim()}｜要做到：${trimCap(r[2] || '', 60)}${r[3] ? `｜主要爽点：${trimCap(r[3], 55)}` : ''}${r[4] ? `｜切下一阶段：${trimCap(r[4], 55)}` : ''}`,
        });
      }
    }
  }

  // 多线表：跳过故事框架与阶段节奏骨架后，找含 情绪套路/包含剧情/描述 的表
  const storylineRows = [];
  for (const { header, rows } of parseMarkdownTables(storylineText)) {
    if (header.length >= 3 && /标题|故事线/.test(header[0]) && /描述|情绪|包含/.test(header.join(''))) {
      for (const r of rows) {
        if (!r[0] || isPlaceholder(r[0])) continue;
        const bits = [
          r[0].replace(/\*\*/g, '').trim(),
          r[1] && !isPlaceholder(r[1]) ? trimCap(r[1].replace(/\*\*/g, '').trim(), 90) : '',
          r[2] && !isPlaceholder(r[2]) ? `套路：${trimCap(r[2].replace(/\*\*/g, '').trim(), 45)}` : '',
        ].filter(Boolean);
        storylineRows.push(`- ${bits.join('｜')}`);
        if (storylineRows.length >= 5) break;
      }
    }
  }

  // 剧情/节奏.md：总览 + 循环 + 爆发 + 伏笔跨章表（优先独立表，回退总览 bullet）
  const rhythmOverviewSec = extractMarkdownSection(rhythmText, /^全书情绪节奏总览/);
  const rhythmOverview = cleanBulletLines(rhythmOverviewSec, 5)
    .filter((l) => !/伏笔跨章地图/.test(l))
    .map(cleanOne)
    .filter(Boolean);
  const loops = cleanBulletLines(extractMarkdownSection(rhythmText, /^循环单元/), 5).map(cleanOne).filter(Boolean);
  const burst = cleanBulletLines(extractMarkdownSection(rhythmText, /^爆发节奏总结/), 3).map(cleanOne).filter(Boolean);

  const foreshadowSec = extractMarkdownSection(rhythmText, /^伏笔跨章表/);
  let foreshadowLines = formatTableCompact(foreshadowSec, 6, 130);
  if (!foreshadowLines.length && rhythmOverviewSec) {
    const fsBullet = rhythmOverviewSec
      .split(/\r?\n/)
      .map((l) => l.trim())
      .find((l) => /伏笔跨章地图/.test(l));
    if (fsBullet && !isPlaceholder(fsBullet)) {
      foreshadowLines = [`- ${trimCap(cleanOne(fsBullet), 180)}`];
    }
  }

  const coreFindings = cleanBulletLines(extractMarkdownSection(reportText, /^(?:核心发现|早期可借鉴点)/), 3)
    .map(cleanOne)
    .filter(Boolean);
  const readerWant = cleanBulletLines(extractMarkdownSection(reportText, /^(?:读者在追什么|开篇判断)/), 3)
    .map(cleanOne)
    .filter(Boolean);
  const avoidLines = cleanBulletLines(extractMarkdownSection(reportText, /^不建议模仿/), 3)
    .map(cleanOne)
    .filter(Boolean);

  return {
    report_source: fullReportText ? '拆文报告.md' : previewReportText ? '快速预览.md' : null,
    overview: {
      total_chapters: totalChapters || null,
      total_words: totalWords || null,
      volumes: volumeTable,
      summary: trimCap(summaryBody, 220),
    },
    framework_kv: frameworkKv,
    framework_lines: frameworkLines,
    stage_skeleton: stageSkeletonRows,
    storylines: storylineRows,
    rhythm_overview: rhythmOverview,
    rhythm_loops: loops,
    burst_summary: burst,
    foreshadow_map: foreshadowLines,
    reader_want: readerWant,
    core_findings: coreFindings,
    avoid_lines: avoidLines,
  };
}

function extractL2Opening(benchDir, chapters = [1, 3], l1Data = null) {
  const l1 = l1Data || extractL1Skeleton(benchDir);
  const previewText = readText(path.join(benchDir, '快速预览.md')) || '';
  const ch1Text = readText(path.join(benchDir, '章节', '第1章_深度拆解.md')) || '';

  let hookModel =
    extractLabeledLine(ch1Text, ['开篇情绪走法', '开篇核心梗情绪模型', '核心梗情绪模型']) ||
    extractLabeledLine(previewText, ['开篇情绪走法', '开篇核心梗情绪模型', '核心梗情绪模型']);
  let classic80 =
    extractLabeledLine(ch1Text, ['沿用经典（八成）', '沿用经典']) ||
    extractLabeledLine(previewText, ['沿用经典（八成）', '沿用经典']);
  let innovation20 =
    extractLabeledLine(ch1Text, ['换新点（两成）', '换新点', '换新切口（两成）', '换新切口']) ||
    extractLabeledLine(previewText, ['换新点（两成）', '换新点', '换新切口（两成）', '换新切口']);

  // 回退读取 故事线.md 故事框架中的「核心卖点与换新点」
  const sellingRaw = pickField(l1.framework_kv || {}, /核心卖点与换新点|核心卖点|换新点/);
  if (sellingRaw) {
    if (!classic80) {
      const m80 = /沿用经典(?:（八成）)?[：:]\s*([^｜|\n]+)/.exec(sellingRaw);
      if (m80) classic80 = m80[1].trim();
    }
    if (!innovation20) {
      const m20 = /换新(?:点|切口)(?:（两成）)?[：:]\s*([^｜|\n]+)/.exec(sellingRaw);
      if (m20) innovation20 = m20[1].trim();
    }
    if (!hookModel && !classic80 && !innovation20) {
      hookModel = sellingRaw;
    }
  }

  // 黄金三章量化体检表（取自 第1章_深度拆解.md 顶部表格）
  const auditMetrics = [];
  for (const { header, rows } of parseMarkdownTables(ch1Text)) {
    if (header.length >= 2 && /体检指标/.test(header[0])) {
      for (const r of rows) {
        if (r.length >= 2 && r[0] && r[1] && !isPlaceholder(r[1])) {
          auditMetrics.push(`${r[0].replace(/\*\*/g, '').trim()}：${r[1].replace(/\*\*/g, '').trim()}`);
        }
      }
      break;
    }
  }

  const first = Array.isArray(chapters) ? chapters[0] : 1;
  const last = Array.isArray(chapters) ? chapters[1] : 3;
  const goldenChapters = [];
  if (first <= 3) {
    for (let ch = Math.max(1, first); ch <= Math.min(3, last); ch += 1) {
      const g = extractGoldenChapterBenchmark(benchDir, ch);
      if (g && g.chapter === ch) {
        goldenChapters.push(g);
      }
    }
    if (!goldenChapters.length) {
      const g1 = extractGoldenChapterBenchmark(benchDir, 1);
      if (g1) goldenChapters.push(g1);
    }
  }

  // 开篇 2–3 万字新手村阶段骨架（来自 L1 阶段节奏骨架首行）
  const noviceArc =
    (l1.stage_skeleton || []).find((s) => /新手村|开篇|第?\s*1\s*[-–~]/.test(`${s.stage} ${s.chapters}`)) ||
    (l1.stage_skeleton || [])[0] ||
    null;

  return {
    hook_model: hookModel || null,
    classic_80: classic80 || null,
    innovation_20: innovation20 || null,
    selling_raw: sellingRaw || null,
    golden_audit_metrics: auditMetrics.slice(0, 6),
    golden_chapters: goldenChapters,
    novice_arc: noviceArc,
  };
}

function extractL4Assets(benchDir) {
  // 1. 角色/*.md 原型卡（排除 角色关系.md）
  const roleDir = path.join(benchDir, '角色');
  const archetypes = [];
  if (isDir(roleDir)) {
    const files = fs
      .readdirSync(roleDir)
      .filter((f) => f.endsWith('.md') && f !== '角色关系.md')
      .sort();
    for (const f of files) {
      const text = readText(path.join(roleDir, f));
      if (!text) continue;
      const kv = parseKvTable(text);
      const rolePos = pickField(kv, /^定位$|角色定位/);
      const camp = pickField(kv, /阵营|势力/);
      const identity = pickField(kv, /明面|隐藏身份|身份/);
      const contrast = pickField(kv, /人物反差|人设反差|反差标签|性格与反差/);
      const motive = pickField(kv, /核心动机|底线|动机/);
      const arcMatch = /(?:成长弧线|人物弧线)[：:]\s*([^\n]+)/.exec(text);
      const arc = arcMatch && !isPlaceholder(arcMatch[1]) ? arcMatch[1].replace(/\*\*/g, '').trim() : '';
      const rank = /主角/.test(rolePos) ? 0 : /反派/.test(rolePos) ? 1 : /核心配角/.test(rolePos) ? 2 : 3;
      const bits = [
        rolePos ? `定位：${rolePos}` : '',
        camp ? `阵营：${trimCap(camp, 24)}` : '',
        contrast ? `反差：${trimCap(contrast, 45)}` : identity ? `身份层：${trimCap(identity, 45)}` : '',
        motive ? `动机/底线：${trimCap(motive, 55)}` : '',
        arc ? `弧线：${trimCap(arc, 45)}` : '',
      ].filter(Boolean);
      if (bits.length) {
        archetypes.push({
          rank,
          role_pos: rolePos || '角色',
          summary: trimCap(bits.join('｜'), 160),
        });
      }
    }
    archetypes.sort((a, b) => a.rank - b.rank);
  }

  // 2. 角色/角色关系.md 明暗关系张力
  const relText = readText(path.join(benchDir, '角色', '角色关系.md')) || '';
  const relRows = [];
  for (const { header, rows } of parseMarkdownTables(relText)) {
    if (header.length >= 5 && /主体|关系/.test(header.join(''))) {
      const surfIdx = header.findIndex((h) => /表面/.test(h));
      const realIdx = header.findIndex((h) => /真实/.test(h));
      const typeIdx = header.findIndex((h) => /类型|动作/.test(h));
      const campIdx = header.findIndex((h) => /阵营/.test(h));
      const knowIdx = header.findIndex((h) => /知情/.test(h));
      for (const r of rows) {
        if (r.length < 5 || /^\{.*\}$/.test(r[1] || '')) continue;
        let surf = surfIdx >= 0 ? (r[surfIdx] || '').trim() : (r[3] || '').trim();
        let real = realIdx >= 0 ? (r[realIdx] || '').trim() : (r[4] || '').trim();
        if (!surf && !real) continue;
        const relTag = (typeIdx >= 0 ? r[typeIdx] : campIdx === 2 ? '关系' : r[2]) || '关系';
        const extra = [
          campIdx >= 0 && r[campIdx] && r[campIdx] !== relTag ? `阵营：${r[campIdx]}` : '',
          knowIdx >= 0 && r[knowIdx] ? `知情：${r[knowIdx]}` : '',
        ]
          .filter(Boolean)
          .join('｜');
        if (surfIdx >= 0 && surfIdx === realIdx) {
          const combined = surf;
          const splitMatch = /^(?:表面[：:]?\s*)?(.+?)(?:\s*[\/｜|；;]\s*|\s+)真实[：:]?\s*(.+)$/.exec(combined);
          if (splitMatch) {
            surf = splitMatch[1].trim();
            real = splitMatch[2].trim();
            relRows.push({
              diff: surf !== real ? 1 : 0,
              line: `- [${relTag}] 表面：${surf} → 真实：${real}${extra ? `（${extra}）` : ''}`,
            });
          } else {
            relRows.push({
              diff: /表面|真实/.test(combined) ? 1 : 0,
              line: `- [${relTag}] ${combined}${extra ? `（${extra}）` : ''}`,
            });
          }
        } else {
          surf = surf.replace(/^表面[：:]?\s*/, '');
          real = real.replace(/^真实[：:]?\s*/, '');
          relRows.push({
            diff: surf !== real ? 1 : 0,
            line: `- [${relTag}] 表面：${surf} → 真实：${real}${extra ? `（${extra}）` : ''}`,
          });
        }
      }
    }
  }
  relRows.sort((a, b) => b.diff - a.diff);

  // 3. 设定/世界观/金手指.md
  const cheatText = readText(path.join(benchDir, '设定', '世界观', '金手指.md')) || '';
  let goldenFinger = [];
  if (cheatText && !/无明显金手指/.test(cheatText)) {
    const kvLines = formatTableCompact(cheatText, 5, 130);
    if (kvLines.length) {
      goldenFinger = kvLines;
    } else {
      const flat = cheatText.replace(/^#+\s*/gm, '').replace(/\*\*/g, '').replace(/\s+/g, ' ').trim();
      if (flat) goldenFinger = [`- ${trimCap(flat, 200)}`];
    }
  }

  // 4. 设定/世界观/力量体系.md & 背景设定.md & 设定/势力/*.md
  const worldSystems = [];
  for (const [rel, label] of [
    ['设定/世界观/力量体系.md', '力量/升级体系'],
    ['设定/世界观/背景设定.md', '世界观规则'],
  ]) {
    const raw = readText(path.join(benchDir, rel));
    if (!raw || /无特殊世界观设定/.test(raw)) continue;
    const tLines = formatTableCompact(raw, 4, 120);
    if (tLines.length) {
      worldSystems.push(`- ${label}：${trimCap(tLines.map((l) => l.replace(/^-\s*/, '')).join('；'), 180)}`);
    } else {
      const flat = raw.replace(/^#+\s*/gm, '').replace(/\*\*/g, '').replace(/\s+/g, ' ').trim();
      if (flat) worldSystems.push(`- ${label}：${trimCap(flat, 180)}`);
    }
  }
  const factionDir = path.join(benchDir, '设定', '势力');
  if (isDir(factionDir)) {
    const factions = fs
      .readdirSync(factionDir)
      .filter((f) => f.endsWith('.md'))
      .sort()
      .slice(0, 3);
    if (factions.length) {
      worldSystems.push(`- 势力层级参考（共 ${factions.length} 档）：${factions.map((f) => f.slice(0, -3)).join(' / ')}（仅学阵营制衡结构，禁搬势力名）`);
    }
  }

  return {
    character_archetypes: archetypes.slice(0, 5),
    relations: relRows.slice(0, 4).map((x) => trimCap(x.line, 115)),
    golden_finger: goldenFinger,
    world_systems: worldSystems,
  };
}

function recallL3UnitsAndChains(primaryDir, secondaries, projectDir, queryHint, chapters = [1, 10]) {
  const { chains, units } = parseBenchmarkPlotCatalog(primaryDir);
  const projectCtx = readProjectContext(projectDir);

  const ranked = units
    .map((u, idx) => ({ u, score: scoreOverlap(u.raw, queryHint), idx, source: '主对标', dir: primaryDir }))
    .sort((a, b) => (b.score - a.score) || (a.idx - b.idx));

  const pickedEntries = [];
  for (const item of ranked.slice(0, 2)) {
    const detail = parsePlotUnitCardDetail(item.dir, item.u.file);
    let matchedChain = null;
    if (item.u.chain) {
      matchedChain = chains.find((c) => item.u.chain.includes(c.id) || (c.name && item.u.chain.includes(c.name))) || null;
    }
    const siblingSummaries = [];
    if (matchedChain && /强关联|不可拆/.test(matchedChain.strength)) {
      const siblings = units.filter(
        (other) =>
          other.file !== item.u.file &&
          other.chain &&
          (other.chain.includes(matchedChain.id) || (matchedChain.name && other.chain.includes(matchedChain.name)))
      );
      for (const sib of siblings.slice(0, 2)) {
        const sDetail = parsePlotUnitCardDetail(item.dir, sib.file);
        siblingSummaries.push({
          name: sib.name,
          span: sib.span,
          impact: (sDetail && sDetail.impact) || sib.impact || '',
          summary: (sDetail && sDetail.summary) || trimCap(sib.raw, 80),
        });
      }
    }
    pickedEntries.push({
      source: item.source,
      unit: item.u,
      detail,
      chain: matchedChain,
      siblings: siblingSummaries,
    });
  }

  // 副对标跨书召回：若存在副对标剧情单元且与 queryHint 高度重合，最多补充 1 条候选单元
  if (Array.isArray(secondaries) && secondaries.length && queryHint) {
    let bestSec = null;
    for (const sec of secondaries) {
      const secCat = parseBenchmarkPlotCatalog(sec.dir);
      for (const u of secCat.units) {
        const sc = scoreOverlap(u.raw, queryHint);
        if (sc > 0 && (!bestSec || sc > bestSec.score)) {
          bestSec = { sec, u, score: sc };
        }
      }
    }
    if (bestSec) {
      const detail = parsePlotUnitCardDetail(bestSec.sec.dir, bestSec.u.file);
      pickedEntries.push({
        source: `副对标「${bestSec.sec.name}」`,
        unit: bestSec.u,
        detail,
        chain: null,
        siblings: [],
      });
    }
  }

  const evaluations = buildUnitMatchEvaluation(pickedEntries, projectCtx, chapters);
  return {
    chains,
    all_units_count: units.length,
    picked: pickedEntries,
    evaluations,
  };
}

function locateLongBenchmarks(projectDir, explicitBenchmark) {
  if (explicitBenchmark) {
    const asPath = path.resolve(explicitBenchmark);
    if (isDir(asPath)) {
      const styleFile = path.join(asPath, '文风.md');
      return {
        primary: { dir: asPath, name: path.basename(asPath), file: isFile(styleFile) ? styleFile : null },
        secondaries: [],
        disabled: false,
      };
    }
    if (projectDir) {
      const cleanName = explicitBenchmark.replace(/^《+|》+$/g, '').trim();
      for (const rel of ['对标', '拆文库', '../拆文库']) {
        const cand = path.resolve(projectDir, rel, cleanName);
        if (isDir(cand)) {
          const styleFile = path.join(cand, '文风.md');
          return {
            primary: { dir: cand, name: cleanName, file: isFile(styleFile) ? styleFile : null },
            secondaries: [],
            disabled: false,
          };
        }
      }
    }
    return { primary: null, secondaries: [], disabled: false, error: `找不到指定长篇拆文目录或书名：${explicitBenchmark}` };
  }
  if (!projectDir) {
    return { primary: null, secondaries: [], disabled: false, error: '需要提供 --project <书目录> 或 --benchmark <拆文目录>' };
  }
  const absProj = path.resolve(projectDir);
  if (benchmarkRegistry(absProj) === 'none') {
    return { primary: null, secondaries: [], disabled: true };
  }
  const primary = findPrimaryBenchmarkDir(absProj);
  const secondaries = primary ? findSecondaryBenchmarkDirs(absProj, 2) : [];
  return { primary, secondaries, disabled: false };
}

function buildStagePayload(stage, primary, secondaries, opts = {}) {
  const projectDir = opts.project ? path.resolve(opts.project) : null;
  const crossInfo = projectDir ? isPrimaryBenchmarkCrossGenre(projectDir, primary) : { cross: false, reason: '' };
  const stylePath = path.join(primary.dir, '文风.md');
  const styleRaw = !crossInfo.cross ? readText(stylePath) || '' : '';
  const queryHint = opts.query || '';
  const chapters = opts.chapters || (opts.chapter ? [opts.chapter, opts.chapter] : [1, 3]);
  const chapter = opts.chapter || chapters[0] || 1;

  if (stage === 'world') {
    const l1 = extractL1Skeleton(primary.dir);
    const l2 = extractL2Opening(primary.dir, [1, 3], l1);
    const l4 = extractL4Assets(primary.dir);
    return {
      benchmark: primary.name,
      dir: primary.dir,
      stage: 'world',
      cross_genre: crossInfo.cross,
      cross_reason: crossInfo.reason,
      l1_skeleton: l1,
      l2_opening: l2,
      l4_assets: l4,
      secondaries: secondaries.map((s) => ({ name: s.name, strength: s.strength, usage: s.usage || '单点结构参考' })),
    };
  }

  if (stage === 'opening') {
    const l1 = extractL1Skeleton(primary.dir);
    const l2 = extractL2Opening(primary.dir, [1, 3], l1);
    const l3 = recallL3UnitsAndChains(primary.dir, secondaries, projectDir, queryHint || '开篇 黄金三章 新手村', [1, 10]);
    return {
      benchmark: primary.name,
      dir: primary.dir,
      stage: 'opening',
      cross_genre: crossInfo.cross,
      cross_reason: crossInfo.reason,
      l2_opening: l2,
      l3_opening_units: l3.picked,
      avoid_lines: l1.avoid_lines,
    };
  }

  if (stage === 'volume') {
    const l1 = extractL1Skeleton(primary.dir);
    const { chains, units } = parseBenchmarkPlotCatalog(primary.dir);
    const emText = readText(path.join(primary.dir, '剧情', '情绪模块.md')) || '';
    const emHeaders = [...emText.matchAll(/^###\s+(EM-\d+[^\n]*)$/gm)].map((m) => m[1].trim()).slice(0, 6);
    const engineRows = formatTableCompact(extractMarkdownSection(emText, /^读者需求/), 3, 110);
    return {
      benchmark: primary.name,
      dir: primary.dir,
      stage: 'volume',
      volume: opts.volume || null,
      cross_genre: crossInfo.cross,
      cross_reason: crossInfo.reason,
      l1_skeleton: l1,
      l3_chains: chains.slice(0, 6),
      l3_units_overview: units.slice(0, 10),
      em_engines: engineRows,
      em_headers: emHeaders,
      secondaries: secondaries.map((s) => ({ name: s.name, strength: s.strength, usage: s.usage || '局部结构参考' })),
    };
  }

  if (stage === 'outline') {
    const l1 = extractL1Skeleton(primary.dir);
    const l2 = chapters[0] <= 10 ? extractL2Opening(primary.dir, chapters, l1) : null;
    const l3 = recallL3UnitsAndChains(primary.dir, secondaries, projectDir, queryHint, chapters);
    const plotRecall = extractBenchmarkPlotRecall(primary.dir, chapters[0], queryHint, { includeSceneProgression: false });
    const sceneProg = extractBenchmarkSceneProgression(primary.dir, { outlineHint: queryHint, maxItems: 2 });
    const styleMetrics = !crossInfo.cross ? extractBenchmarkStyleMetrics(styleRaw) : null;
    const emotionAlt = !crossInfo.cross ? extractBenchmarkEmotionAlternation(styleRaw) : null;
    const secHints = projectDir ? extractSecondaryBenchmarkHints(projectDir, chapters[0], queryHint) : null;
    return {
      benchmark: primary.name,
      dir: primary.dir,
      stage: 'outline',
      chapters,
      cross_genre: crossInfo.cross,
      cross_reason: crossInfo.reason,
      l2_opening: l2,
      l3_units: l3,
      plot_recall: plotRecall,
      scene_progression: sceneProg,
      title_baseline: styleMetrics ? styleMetrics.titleBaseline : null,
      cross_chapter_rhythm: emotionAlt ? emotionAlt.cross : null,
      secondary_hints: secHints,
      avoid_lines: l1.avoid_lines,
    };
  }

  if (stage === 'draft') {
    const plotRecall = extractBenchmarkPlotRecall(primary.dir, chapter, queryHint);
    const sceneProg = extractBenchmarkSceneProgression(primary.dir, { outlineHint: queryHint, maxItems: 1 });
    const golden = chapter <= 3 ? extractGoldenChapterBenchmark(primary.dir, chapter) : null;
    const guardrails = extractBenchmarkGuardrails(primary.dir, styleRaw, queryHint, { compact: true });
    const proseSlices = !crossInfo.cross
      ? extractProseSlices(styleRaw, chapter, 2, '', { toneHint: queryHint })
      : null;
    const secHints = projectDir ? extractSecondaryBenchmarkHints(projectDir, chapter, queryHint) : null;
    return {
      benchmark: primary.name,
      dir: primary.dir,
      stage: 'draft',
      chapter,
      cross_genre: crossInfo.cross,
      cross_reason: crossInfo.reason,
      golden_chapter: golden,
      plot_recall: plotRecall,
      scene_progression: sceneProg,
      prose_slices: proseSlices,
      guardrails,
      golden_quotes: [],
      secondary_hints: secHints,
      guardrail: '正文阶段只吃语感例段、精简节奏锚与避坑红线（好句打磨留 --stage revise）；禁抄原书人名、专名、台词原句或桥段顺序。',
    };
  }

  // stage === 'revise'
  const l1 = extractL1Skeleton(primary.dir);
  const l2 = chapter <= 3 ? extractL2Opening(primary.dir, [chapter, chapter], l1) : null;
  const plotRecall = extractBenchmarkPlotRecall(primary.dir, chapter, queryHint);
  const styleMetrics = !crossInfo.cross ? extractBenchmarkStyleMetrics(styleRaw) : null;
  const guardrails = extractBenchmarkGuardrails(primary.dir, styleRaw, queryHint, { compact: false });
  const goldenQuotes = !crossInfo.cross
    ? extractBenchmarkGoldenQuotes(styleRaw, queryHint, { maxItems: 3, chapter })
    : [];
  const proseSlices = !crossInfo.cross
    ? extractProseSlices(styleRaw, chapter, 1, '', { toneHint: queryHint })
    : null;
  return {
    benchmark: primary.name,
    dir: primary.dir,
    stage: 'revise',
    chapter,
    cross_genre: crossInfo.cross,
    cross_reason: crossInfo.reason,
    l2_opening_check: l2,
    plot_recall: plotRecall,
    style_targets: styleMetrics ? styleMetrics.proseSummary : null,
    guardrails,
    golden_quotes: goldenQuotes,
    prose_slice: proseSlices,
    avoid_lines: l1.avoid_lines,
    guardrail: '对照文风参考数据、重场阻力和避坑项定点回炉；参考好句只学句式反差，禁抄原句。',
  };
}

function renderStageText(payload) {
  const lines = [
    `<!-- long-benchmark: ${payload.benchmark} (stage=${payload.stage}, cross_genre=${Boolean(payload.cross_genre)}) -->`,
    `# 长篇对标参考（stage=${payload.stage}）：《${payload.benchmark}》`,
  ];
  if (payload.cross_genre) {
    lines.push(
      `> 不同题材提醒（只借结构，不借文风）：主对标与本书不同题材（${payload.cross_reason || '不同题材'}），已跳过原文例段、文风参考数据和好句，仅保留故事结构与节奏。`
    );
  }
  const pushSec = (title, body) => {
    if (body && String(body).trim()) lines.push('', `## ${title}`, String(body).trim());
  };

  if (payload.stage === 'world') {
    const l1 = payload.l1_skeleton;
    const l2 = payload.l2_opening;
    const l4 = payload.l4_assets;
    const ov = l1.overview;
    const ovLines = [
      ov.total_chapters || ov.total_words ? `- 规模：${[ov.total_chapters && `总章数 ${ov.total_chapters}`, ov.total_words && `总字数 ${ov.total_words}`].filter(Boolean).join('｜')}` : '',
      ov.summary ? `- 概要：${ov.summary}` : '',
      ...ov.volumes,
    ].filter(Boolean);
    pushSec('全书规模与分卷结构（概要.md）', ovLines.join('\n'));
    pushSec('主线框架与多线交织（剧情/故事线.md）', [...l1.framework_lines, ...l1.storylines].join('\n'));
    if (l1.stage_skeleton.length) {
      pushSec('全书各阶段怎么推进', l1.stage_skeleton.map((s) => s.line).join('\n'));
    }
    const l2Lines = [
      l2.hook_model ? `- 开篇情绪走法：${l2.hook_model}` : '',
      l2.classic_80 ? `- 沿用经典（八成）：${l2.classic_80}` : '',
      l2.innovation_20 ? `- 换新点（两成）：${l2.innovation_20}` : '',
      l2.novice_arc ? `- 开篇前两三万字推进：${l2.novice_arc.line.replace(/^-\s*/, '')}` : '',
    ].filter(Boolean);
    pushSec('开篇情绪走法与八成守旧、两成换新', l2Lines.join('\n'));
    const readerLines = [
      ...l1.reader_want.map((x) => `- 读者在追：${trimCap(x, 120)}`),
      ...l1.core_findings.map((x) => `- 核心发现：${trimCap(x, 120)}`),
    ];
    pushSec('读者追读点与核心发现', readerLines.join('\n'));
    if (l4.character_archetypes.length) {
      pushSec(
        '人物反差与作用参考（角色/*.md；只学写法，禁抄人名身份）',
        l4.character_archetypes.map((a) => `- [${a.role_pos}] ${a.summary}`).join('\n')
      );
    }
    if (l4.relations.length) {
      pushSec('人物明暗关系与反差（角色/角色关系.md）', l4.relations.join('\n'));
    }
    if (l4.golden_finger.length) {
      pushSec('金手指用法与成长上限（只学反馈节奏，彻底换设定）', l4.golden_finger.join('\n'));
    }
    if (l4.world_systems.length) {
      pushSec('力量体系与世界观层级参考', l4.world_systems.join('\n'));
    }
    if (l1.avoid_lines.length) {
      pushSec('不建议模仿', l1.avoid_lines.map((x) => `- ${x}`).join('\n'));
    }
    return `${lines.join('\n')}\n`;
  }

  if (payload.stage === 'opening') {
    const l2 = payload.l2_opening;
    const l2Lines = [
      l2.hook_model ? `- 开篇情绪走法：${l2.hook_model}` : '',
      l2.classic_80 ? `- 沿用经典（八成）：${l2.classic_80}` : '',
      l2.innovation_20 ? `- 换新点（两成）：${l2.innovation_20}` : '',
      l2.golden_audit_metrics.length ? `- 黄金三章量化体检：${l2.golden_audit_metrics.join('｜')}` : '',
      l2.novice_arc ? `- 开篇前两三万字推进：${l2.novice_arc.line.replace(/^-\s*/, '')}` : '',
    ].filter(Boolean);
    pushSec('开篇情绪走法与八成守旧、两成换新', l2Lines.join('\n'));
    if (l2.golden_chapters.length) {
      pushSec(
        '黄金三章逐章深度拆解参考',
        l2.golden_chapters.map((g) => `### 第${g.chapter}章参照\n${g.text}`).join('\n\n')
      );
    }
    if (payload.l3_opening_units && payload.l3_opening_units.length) {
      pushSec(
        '开篇期可借用的剧情段',
        payload.l3_opening_units
          .map((e) => `- ${e.unit.name}（${e.unit.span || e.unit.type}）：${(e.detail && e.detail.compact) || trimCap(e.unit.raw, 150)}`)
          .join('\n')
      );
    }
    if (payload.avoid_lines && payload.avoid_lines.length) {
      pushSec('不建议模仿', payload.avoid_lines.map((x) => `- ${x}`).join('\n'));
    }
    return `${lines.join('\n')}\n`;
  }

  if (payload.stage === 'volume') {
    const l1 = payload.l1_skeleton;
    if (l1.overview.volumes.length) pushSec('分卷体量参考（概要.md）', l1.overview.volumes.join('\n'));
    if (l1.stage_skeleton.length) pushSec('全书各阶段怎么推进（剧情/故事线.md）', l1.stage_skeleton.map((s) => s.line).join('\n'));
    if (l1.storylines.length) pushSec('多线交织结构', l1.storylines.join('\n'));
    const rhLines = [...l1.rhythm_overview, ...l1.rhythm_loops, ...l1.burst_summary].map((x) => `- ${trimCap(x, 125)}`);
    pushSec('全书节奏与循环周期（剧情/节奏.md）', rhLines.join('\n'));
    if (l1.foreshadow_map.length) pushSec('伏笔跨章安排', l1.foreshadow_map.join('\n'));
    if (payload.l3_chains.length) {
      pushSec(
        '连环剧情清单（标【不可拆散】须整套排入）',
        payload.l3_chains
          .map((c) => {
            const strong = /强关联|不可拆/.test(c.strength) ? '【不可拆散】' : `[${c.strength || '可单用'}]`;
            const extra = [
              c.escalation ? `升级：${trimCap(c.escalation, 85)}` : '',
              c.handoff ? `期待交接：${trimCap(c.handoff, 85)}` : '',
            ]
              .filter(Boolean)
              .join('｜');
            return `- ${c.id} ${c.name} ${strong}：${c.members}${extra ? `（${extra}）` : ''}`;
          })
          .join('\n')
      );
    }
    if (payload.l3_units_overview.length) {
      pushSec(
        '剧情单元总览',
        payload.l3_units_overview
          .map((u) => `- ${u.name}（${[u.type, u.tags, u.span, u.chain && `链:${u.chain}`, u.impact && `局面变化:${u.impact}`].filter(Boolean).join('｜')}）`)
          .join('\n')
      );
    }
    if (payload.em_engines.length || payload.em_headers.length) {
      pushSec(
        '读者需求与情绪模块索引',
        [...payload.em_engines, ...(payload.em_headers.length ? [`- 可复用模块卡：${payload.em_headers.join('；')}`] : [])].join('\n')
      );
    }
    if (l1.avoid_lines.length) pushSec('不建议模仿', l1.avoid_lines.map((x) => `- ${x}`).join('\n'));
    return `${lines.join('\n')}\n`;
  }

  if (payload.stage === 'outline') {
    if (payload.l2_opening) {
      const l2 = payload.l2_opening;
      const gParts = [
        l2.hook_model ? `- 开篇情绪走法：${l2.hook_model}` : '',
        l2.classic_80 ? `- 沿用经典（八成）：${l2.classic_80}` : '',
        l2.innovation_20 ? `- 换新点（两成）：${l2.innovation_20}` : '',
        l2.novice_arc ? `- 开篇前两三万字推进：${l2.novice_arc.line.replace(/^-\s*/, '')}` : '',
        ...l2.golden_chapters.map((g) => `第${g.chapter}章参照：\n${g.text}`),
      ].filter(Boolean);
      pushSec('开篇情绪走法与黄金三章参照', gParts.join('\n'));
    }
    if (payload.l3_units && payload.l3_units.picked.length) {
      const uLines = [];
      for (const e of payload.l3_units.picked) {
        uLines.push(
          `- [${e.source}] 剧情段「${e.unit.name}」(${[e.unit.type, e.unit.tags, e.unit.span].filter(Boolean).join('·')})：${(e.detail && e.detail.compact) || trimCap(e.unit.raw, 160)}`
        );
        if (e.detail && e.detail.plot_points && e.detail.plot_points.length) {
          uLines.push(`  ↳ 这段里的关键情节点：${e.detail.plot_points.join(' → ')}`);
        }
        if (e.chain) {
          const isStrong = /强关联|不可拆/.test(e.chain.strength);
          const tag = isStrong ? '【不可拆散】' : `[${e.chain.strength || '可单用'}]`;
          const extra = [
            e.chain.escalation ? trimCap(e.chain.escalation, 85) : '',
            e.chain.handoff ? `期待交接：${trimCap(e.chain.handoff, 85)}` : '',
          ]
            .filter(Boolean)
            .join('｜');
          uLines.push(`  ↳ 所属${tag}连环剧情 ${e.chain.id}「${e.chain.name}」：${e.chain.members}${extra ? `（${extra}）` : ''}`);
          for (const sib of e.siblings || []) {
            uLines.push(`    · 连在一起的下一段剧情「${sib.name}」(${sib.span || '同链'})：${trimCap(sib.summary, 70)}${sib.impact ? `｜局面变化：${trimCap(sib.impact, 50)}` : ''}`);
          }
        }
      }
      pushSec('本段可借用的剧情段与连环剧情', uLines.join('\n'));
      if (payload.l3_units.evaluations.length) {
        const evalLines = payload.l3_units.evaluations.map(
          (ev) =>
            `- **${ev.unit}**：\n  1. ${ev.impact_check}\n  2. ${ev.role_check}\n  3. ${ev.scene_check}\n  4. 改写建议：${ev.chain_policy}`
        );
        pushSec('借用前先核对三件事（剧情、人物、场合）', evalLines.join('\n'));
      }
    }
    if (payload.plot_recall) pushSec('匹配情绪模块与节奏参考', payload.plot_recall.text);
    if (payload.scene_progression && payload.scene_progression.length) {
      pushSec(
        '核心场面信息展开参考（一步步掀牌的写法）',
        payload.scene_progression.map((s) => `- ${s.scene}：${trimCap(s.summary, 220)}`).join('\n')
      );
    }
    if (payload.cross_chapter_rhythm) pushSec('跨章情绪节奏参考', `- ${payload.cross_chapter_rhythm}`);
    if (payload.title_baseline) pushSec('主对标章名风格基线', `- ${payload.title_baseline}`);
    if (payload.secondary_hints) pushSec('副对标单点结构参考', payload.secondary_hints);
    if (payload.avoid_lines && payload.avoid_lines.length) {
      pushSec('不建议模仿', payload.avoid_lines.map((x) => `- ${x}`).join('\n'));
    }
    return `${lines.join('\n')}\n`;
  }

  if (payload.stage === 'draft') {
    lines.push(`> ${payload.guardrail}`);
    if (payload.prose_slices) pushSec('同题材原文例段', payload.prose_slices);
    if (payload.guardrails) pushSec('节奏锚与避坑要点', payload.guardrails);
    if (payload.golden_chapter) {
      pushSec(`黄金三章入局锚（第${payload.golden_chapter.chapter}章）`, payload.golden_chapter.text);
    }
    if (payload.scene_progression && payload.scene_progression.length) {
      const s = payload.scene_progression[0];
      pushSec('本场核心场面展开（只借顺序）', `- ${s.scene}：${trimCap(s.summary, 180)}`);
    } else if (payload.plot_recall) {
      pushSec('情绪与节奏锚', trimCap(payload.plot_recall.text, 220));
    }
    return `${lines.join('\n')}\n`;
  }

  // stage === 'revise'
  lines.push(`> ${payload.guardrail}`);
  if (payload.l2_opening_check) {
    const l2 = payload.l2_opening_check;
    const bits = [
      l2.hook_model ? `- 开篇情绪走法：${l2.hook_model}` : '',
      l2.golden_audit_metrics.length ? `- 黄金三章实测参考：${l2.golden_audit_metrics.join('｜')}` : '',
      ...l2.golden_chapters.map((g) => `第${g.chapter}章对照：\n${g.text}`),
    ].filter(Boolean);
    pushSec('开篇留存与情绪走法对照', bits.join('\n'));
  }
  if (payload.plot_recall) pushSec('情绪推进与核心场面展开对照', payload.plot_recall.text);
  if (payload.style_targets) pushSec('文风参考数据', `- ${payload.style_targets}`);
  if (payload.guardrails) pushSec('对白语气、章内情绪切换与避坑要点', payload.guardrails);
  if (payload.golden_quotes && payload.golden_quotes.length) {
    pushSec(
      '好句与情绪打磨参考（只学句式反差，禁抄原句）',
      payload.golden_quotes
        .map(
          (q) =>
            `- [${q.tag}] ${trimCap(q.quote, 85)}${q.template ? `｜化用思路：${trimCap(q.template, 70)}` : ''}`
        )
        .join('\n')
    );
  }
  if (payload.prose_slice) pushSec('同题材原文例段对照', payload.prose_slice);
  if (payload.avoid_lines && payload.avoid_lines.length) {
    pushSec('源文短板与不建议模仿红线', payload.avoid_lines.map((x) => `- ${x}`).join('\n'));
  }
  return `${lines.join('\n')}\n`;
}

function parseChapterRange(raw) {
  const m = /^\s*(\d+)\s*(?:-\s*(\d+))?\s*$/.exec(String(raw || ''));
  if (!m) return null;
  const a = Number(m[1]);
  const b = Number(m[2] || m[1]);
  if (a < 1 || b < a) return null;
  return [a, b];
}

function parseArgs(argv) {
  const opts = {
    stage: '',
    project: '',
    benchmark: '',
    volume: null,
    chapters: null,
    chapter: null,
    query: '',
    json: false,
    help: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') opts.help = true;
    else if (arg === '--stage' && argv[i + 1]) opts.stage = argv[++i];
    else if (arg.startsWith('--stage=')) opts.stage = arg.slice('--stage='.length);
    else if (arg === '--project' && argv[i + 1]) opts.project = argv[++i];
    else if (arg.startsWith('--project=')) opts.project = arg.slice('--project='.length);
    else if (arg === '--benchmark' && argv[i + 1]) opts.benchmark = argv[++i];
    else if (arg.startsWith('--benchmark=')) opts.benchmark = arg.slice('--benchmark='.length);
    else if (arg === '--volume' && argv[i + 1]) opts.volume = Number(argv[++i]);
    else if (arg.startsWith('--volume=')) opts.volume = Number(arg.slice('--volume='.length));
    else if (arg === '--chapters' && argv[i + 1]) opts.chapters = parseChapterRange(argv[++i]);
    else if (arg.startsWith('--chapters=')) opts.chapters = parseChapterRange(arg.slice('--chapters='.length));
    else if (arg === '--chapter' && argv[i + 1]) opts.chapter = Number(argv[++i]);
    else if (arg.startsWith('--chapter=')) opts.chapter = Number(arg.slice('--chapter='.length));
    else if (arg === '--query' && argv[i + 1]) opts.query = argv[++i];
    else if (arg.startsWith('--query=')) opts.query = arg.slice('--query='.length);
    else if (arg === '--json') opts.json = true;
    else return { error: `未知参数：${arg}` };
  }
  return opts;
}

function main(argv = process.argv.slice(2)) {
  const opts = parseArgs(argv);
  if (opts.help) {
    process.stdout.write(USAGE);
    return 0;
  }
  if (opts.error || !VALID_STAGES.has(opts.stage)) {
    process.stderr.write(`参数错误：${opts.error || '需要 --stage world|opening|volume|outline|draft|revise|all'}\n${USAGE}`);
    return 2;
  }
  const located = locateLongBenchmarks(opts.project || null, opts.benchmark || null);
  if (located.error) {
    process.stderr.write(`${located.error}\n`);
    return 2;
  }
  if (!located.primary) {
    const message = located.disabled
      ? '作者已在 设定/题材定位.md 声明「主对标书：无」，已跳过对标召回，直接使用本书设定与流派包。'
      : '未找到可用长篇对标拆文，请直接使用本书设定与流派包。';
    const payload = { ok: true, found: false, disabled: Boolean(located.disabled), stage: opts.stage, message };
    if (opts.json) process.stdout.write(`${JSON.stringify(payload, null, 2)}\n`);
    else process.stdout.write(`${message}\n`);
    return 0;
  }

  if (opts.stage === 'all') {
    const stages = ['world', 'opening', 'volume', 'outline', 'draft', 'revise'];
    const results = {};
    for (const st of stages) {
      results[st] = buildStagePayload(st, located.primary, located.secondaries, opts);
    }
    if (opts.json) {
      process.stdout.write(`${JSON.stringify({ ok: true, found: true, stage: 'all', benchmark: located.primary.name, results }, null, 2)}\n`);
    } else {
      process.stdout.write(`${stages.map((st) => renderStageText(results[st])).join('\n')}`);
    }
    return 0;
  }

  const payload = buildStagePayload(opts.stage, located.primary, located.secondaries, opts);
  if (opts.json) {
    process.stdout.write(`${JSON.stringify({ ok: true, found: true, ...payload }, null, 2)}\n`);
  } else {
    process.stdout.write(renderStageText(payload));
  }
  return 0;
}

if (require.main === module) {
  process.exitCode = main();
}

module.exports = {
  parseBenchmarkPlotCatalog,
  parsePlotUnitCardDetail,
  extractL1Skeleton,
  extractL2Opening,
  extractL4Assets,
  recallL3UnitsAndChains,
  buildUnitMatchEvaluation,
  buildStagePayload,
  renderStageText,
  main,
};
