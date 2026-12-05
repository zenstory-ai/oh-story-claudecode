#!/usr/bin/env node
'use strict';
/**
 * build_architect_brief.js — 把定设定、出卷纲、出一批细纲要用的 flow 手册、模板、流派包与卷纲取段拼成 story-architect 任务包。
 *
 * 用法:
 *   node build_architect_brief.js --project <书目录> --task world|volume|outline [--volume N] [--chapters A-B] [--rules-only]
 * Exit: 0 = 已写出；2 = 参数或资料缺失。
 */

const fs = require('node:fs');
const path = require('node:path');
const { parse: parseVolume, sliceArc, stripRetired, unitChapterRange } = require('./outline_view.js');
const {
  genreLine,
  matchGenreCards,
  isPrimaryBenchmarkCrossGenre,
  sliceGenrePack,
  findPrimaryBenchmarkDir,
  findSecondaryBenchmarkDirs,
  benchmarkRegistry,
  extractMarkdownSection,
  parseMarkdownTables,
  cleanBulletLines,
  trimCap,
  scoreOverlap,
  extractBenchmarkSceneProgression,
  extractBenchmarkPlotRecall,
  extractBenchmarkStyleMetrics,
  extractBenchmarkEmotionAlternation,
  extractSecondaryBenchmarkHints,
  extractGoldenChapterBenchmark,
  readText,
  isFile,
} = require('./build_writer_prompt.js');
const {
  extractL1Skeleton,
  extractL2Opening,
  extractL4Assets,
  recallL3UnitsAndChains,
} = require('./recall_long_benchmark.js');

const SKILL_ROOT = path.resolve(__dirname, '..');
const REFERENCES = path.join(SKILL_ROOT, 'references');
const GENRE_STYLE_DIR = path.join(REFERENCES, 'genre-styles');
const FALLBACK_STYLE = path.join(GENRE_STYLE_DIR, '通用长篇.md');
const WORK_DIR = ['.story', 'work', '排纲'];
const FENCE_OPEN_RE = /^[ ]{0,3}(`{3,}|~{3,})([^\n]*)$/;
const FENCE_TAG_RE = /(?:^|\s)template=(\S+)/;

const BENCHMARK_REF = ['benchmark-recall.md', null, '`设定/题材定位.md`「对标登记」有对标书或 ≥2 本对标'];
const CONDITIONAL = {
  world: [BENCHMARK_REF],
  volume: [BENCHMARK_REF],
  outline: [BENCHMARK_REF],
};
const TEMPLATE_TARGETS = {
  题材定位: '设定/题材定位.md',
  全书梗概: '设定/全书梗概.md',
  关系: '设定/关系.md',
  主角卡: '设定/角色/{名}.md（主角）',
  配角卡: '设定/角色/{名}.md（配角）',
  大纲: '大纲/大纲.md',
  卷纲: '大纲/卷纲_第X卷.md',
  细纲: '大纲/细纲_第XXX章.md',
  排纲笔记: '.story/排纲笔记/{剧情段编号}.md',
};
const NEW_ADDITION_TIERS =
  '**新增物三级**（缺东西时三种处理；只看下一章需不需要知道它存在过）：\n' +
  '- **直接写**：微连接、路人、器物、地名细部、一次性对话、现场细节；不申报。\n' +
  '- **补上并记下**：具名配角、势力、复用地点属性、能力形态、规矩、刻度、新伏笔、新关系或承诺、留给主角的物件；' +
  '排纲先落设定档再引用，写正文照写并进申报表。\n' +
  '- **先问作者**：新主线事件或反转、金手指规则与力量档位、真相或伏笔结算、经济锚点、读者期待、' +
  '提前写后续章、改变细纲已定结果或人物决定、卷纲新增主线或故事线、碰这卷主打的线或后面才揭开的东西、' +
  '与既有规矩或承诺冲突；写正文时不写，排纲时挂起列候选，由主会话问作者。\n' +
  '拿不准：写时按补上并记下，处置时按先问作者。';

class BriefError extends Error {}

function fail(message) {
  throw new BriefError(message);
}

function readUtf8IfFile(filePath) {
  try {
    if (!fs.statSync(filePath).isFile()) return null;
    return fs.readFileSync(filePath, 'utf8').replace(/^\ufeff/, '').replace(/\r\n/g, '\n');
  } catch {
    return null;
  }
}

function readReference(name) {
  const filePath = path.join(REFERENCES, name);
  const text = readUtf8IfFile(filePath);
  if (text === null) {
    fail(`ERROR: 缺少 reference：${filePath}`);
  }
  return text;
}

function headings(text) {
  const found = [];
  let fence = null;
  const lines = text.split('\n');
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    const marker = /^\s{0,3}(`{3,}|~{3,})/.exec(line);
    if (marker) {
      const value = marker[1];
      if (fence === null) {
        fence = value;
      } else if (value[0] === fence[0] && value.length >= fence.length) {
        fence = null;
      }
      continue;
    }
    if (!fence) {
      const match = /^(#{1,6})\s+(.*\S)\s*$/.exec(line);
      if (match) {
        found.push([index, match[1].length, match[2]]);
      }
    }
  }
  return found;
}

function rstrip(str) {
  return str.replace(/\s+$/, '');
}

function section(text, ...names) {
  const lines = text.split('\n');
  const marks = headings(text);
  const parts = [];
  for (const name of names) {
    const hit = marks.findIndex(([, , title]) => title.startsWith(name));
    if (hit < 0) {
      fail(`ERROR: reference 里找不到小节「${name}」`);
    }
    const [start, level] = marks[hit];
    const nextMark = marks.slice(hit + 1).find(([, lv]) => lv <= level);
    const end = nextMark ? nextMark[0] : lines.length;
    parts.push(rstrip(lines.slice(start, end).join('\n')));
  }
  return parts.join('\n\n');
}

function stripSubsection(text, name) {
  const lines = text.split('\n');
  const marks = headings(text);
  const hit = marks.findIndex(([, , title]) => title.startsWith(name));
  if (hit < 0) return text;
  const [start, level] = marks[hit];
  const nextMark = marks.slice(hit + 1).find(([, lv]) => lv <= level);
  const end = nextMark ? nextMark[0] : lines.length;
  return rstrip([...lines.slice(0, start), ...lines.slice(end)].join('\n'));
}

function escapeRegExp(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function templateBlock(text, tag, source = '参考文件') {
  const lines = text.replace(/^\ufeff/, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');
  const hits = [];
  let index = 0;
  while (index < lines.length) {
    const opened = FENCE_OPEN_RE.exec(lines[index]);
    if (!opened || (opened[1][0] === '`' && opened[2].includes('`'))) {
      index += 1;
      continue;
    }
    const marker = opened[1];
    const found = FENCE_TAG_RE.exec(opened[2]);
    const closeRe = new RegExp(`^[ ]{0,3}${escapeRegExp(marker[0])}{${marker.length},}[ \\t]*$`);
    let end = lines.length;
    for (let row = index + 1; row < lines.length; row += 1) {
      if (closeRe.test(lines[row])) {
        end = row;
        break;
      }
    }
    if (found && found[1] === tag) {
      hits.push(lines.slice(index + 1, end).join('\n'));
    }
    index = end + 1;
  }
  if (hits.length !== 1) {
    const reason = !hits.length ? `找不到模板「${tag}」` : `模板「${tag}」出现了 ${hits.length} 次`;
    fail(`ERROR: ${source} 里${reason}`);
  }
  return hits[0];
}

function templates(name, ...tags) {
  const text = readReference(name);
  const blocks = ['模板里的小节名、字段名照抄，不改名：写正文的脚本和别的 skill 按名读取。'];
  for (const tag of tags) {
    const body = templateBlock(text, tag, name);
    blocks.push(`### ${TEMPLATE_TARGETS[tag] || tag}\n\n\`\`\`markdown\n${body.trim()}\n\`\`\``);
  }
  return blocks.join('\n\n');
}

function matchPrimaryGenreStyle(project) {
  if (!project) return null;
  if (!genreLine(project)) return null;
  const matched = matchGenreCards(project);
  if (matched.length) return matched[0][0];
  return readUtf8IfFile(FALLBACK_STYLE) ? FALLBACK_STYLE : null;
}

function conditionalReads(task) {
  const lines = [
    '下面几份在包外，只在条件满足时读；条件不满足不读。流程提到而这里没列的参考文件不用找，对标资料缺了就停下说清缺哪份：',
  ];
  for (const [name, part, when] of CONDITIONAL[task]) {
    const text = readReference(name);
    if (part) {
      section(text, part);
    }
    lines.push(
      `- ${when}：读 \`agent-references/${name}\` ${part ? `「${part}」一节` : '整份'}`
    );
  }
  return lines.join('\n');
}

function render(sections, chosen, span, preamble) {
  const out = preamble && preamble.length ? [rstrip(stripRetired(preamble, false).join('\n'))] : [];
  for (const sec of sections) {
    if (!chosen.has(sec)) continue;
    const body =
      sec.title.includes('情绪弧线') || sec.title.includes('排班')
        ? sliceArc(sec, span)
        : sec.lines;
    out.push(rstrip(stripRetired(body, false).join('\n')));
  }
  return `${out.join('\n\n')}\n`;
}

function compress(numbers) {
  const spans = [];
  let start = numbers[0];
  for (let i = 0; i < numbers.length; i += 1) {
    const prev = numbers[i];
    const cur = i + 1 < numbers.length ? numbers[i + 1] : null;
    if (cur !== prev + 1) {
      spans.push(start !== prev ? `${start}-${prev}` : `${start}`);
      start = cur;
    }
  }
  return spans.join('、');
}

function volumeOrderKey(fileName) {
  const m = /第(\d+)卷/.exec(fileName);
  return m ? Number(m[1]) : Number.MAX_SAFE_INTEGER;
}

function listVolumeFiles(project) {
  const dir = path.join(project, '大纲');
  let entries;
  try {
    entries = fs.readdirSync(dir);
  } catch {
    return [];
  }
  return entries
    .filter((name) => /^卷纲_.*\.md$/.test(name))
    .sort((a, b) => volumeOrderKey(a) - volumeOrderKey(b) || a.localeCompare(b, 'zh'))
    .map((name) => path.join(dir, name));
}

function buildTrackingContinuityDigest(project, task, volume) {
  if (!project || (task !== 'volume' && task !== 'outline')) return null;
  const statePath = path.join(project, '追踪', '_tracking-state.json');
  const ctxPath = path.join(project, '追踪', '上下文.md');
  let state = null;
  if (isFile(statePath)) {
    try {
      const parsed = JSON.parse(readText(statePath) || '');
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) state = parsed;
    } catch {
      state = null;
    }
  }
  const lastChapter = state && Number.isInteger(state.last_committed_chapter) ? state.last_committed_chapter : 0;
  if (lastChapter <= 0) {
    if (task === 'volume' && volume && volume >= 2 && isFile(ctxPath)) {
      const rawCtx = readText(ctxPath);
      if (rawCtx && rawCtx.trim()) {
        return {
          label: `跨卷连续性交接（追踪/上下文.md）`,
          text: trimCap(rawCtx.trim(), 1200),
        };
      }
    }
    return null;
  }

  const lines = [];
  const ctx = state.context && typeof state.context === 'object' ? state.context : {};
  const pos = ctx.position && typeof ctx.position === 'object' ? ctx.position : {};
  const posBits = [
    `已提交至第${lastChapter}章`,
    pos.volume ? `当前卷：${pos.volume}${pos.volume_start_chapter ? `（始于第${pos.volume_start_chapter}章）` : ''}` : '',
    pos.story_time ? `故事时间：${pos.story_time}` : '',
    pos.scene ? `停笔场景：${pos.scene}` : '',
  ].filter(Boolean);
  lines.push(`### 当前写作进度与停笔位置\n- ${posBits.join('｜')}`);

  const foreshadowObj = state.foreshadow && typeof state.foreshadow === 'object' ? state.foreshadow : {};
  const openForeshadow = [];
  const resolvedIds = [];
  for (const [id, item] of Object.entries(foreshadowObj)) {
    if (!item || typeof item !== 'object') continue;
    if (item.status === '已埋') {
      const target = item.planned_resolution_chapter ? `预计第${item.planned_resolution_chapter}章收` : '待定';
      openForeshadow.push(
        `- ${id}（埋第${item.planted_chapter || '?'}章｜${target}｜${item.importance || '中'}）：${trimCap(item.summary || '', 90)}`
      );
    } else if (item.status === '已回收') {
      resolvedIds.push(id);
    }
  }
  if (openForeshadow.length || resolvedIds.length) {
    const fLines = [...openForeshadow.slice(0, 8)];
    if (resolvedIds.length) {
      fLines.push(`- 已回收伏笔（严禁重复埋设）：${resolvedIds.join('、')}`);
    }
    lines.push(`### 伏笔承接清单\n${fLines.join('\n')}`);
  }

  const charsObj = state.characters && typeof state.characters === 'object' ? state.characters : {};
  const activeSet = new Set(Array.isArray(ctx.active_character_names) ? ctx.active_character_names : []);
  const charNames = [
    ...[...activeSet].filter((n) => Object.prototype.hasOwnProperty.call(charsObj, n)),
    ...Object.keys(charsObj).filter((n) => !activeSet.has(n)),
  ].slice(0, 6);
  const charLines = [];
  for (const name of charNames) {
    const snap = charsObj[name];
    if (!snap || typeof snap !== 'object') continue;
    const tag = activeSet.has(name) ? '' : '（暂离场）';
    const bits = [
      snap.identity ? trimCap(snap.identity, 36) : '',
      snap.location ? `位于${trimCap(snap.location, 24)}` : '',
      snap.state ? trimCap(snap.state, 60) : '',
    ].filter(Boolean);
    if (bits.length) charLines.push(`- ${name}${tag}：${bits.join('｜')}`);
  }
  if (charLines.length) {
    lines.push(`### 核心角色最新状态快照\n${charLines.join('\n')}`);
  }

  const constraints = Array.isArray(ctx.long_term_constraints) ? ctx.long_term_constraints.slice(0, 5) : [];
  const risks = Array.isArray(ctx.continuity_risks) ? ctx.continuity_risks.slice(0, 4) : [];
  if (constraints.length || risks.length) {
    const cLines = [
      ...constraints.map((c) => `- [约束] ${trimCap(c, 100)}`),
      ...risks.map((r) => `- [风险] ${trimCap(r, 100)}`),
    ];
    lines.push(`### 长期约束与连贯性风险\n${cLines.join('\n')}`);
  }

  if (task === 'volume' && volume && volume >= 2) {
    lines.push(
      `### 跨卷换地图交接硬检（第${volume}卷）\n` +
        `- ① 核对上方全部未回收伏笔：明确哪些转入第${volume}卷收网、哪些顺延后续卷；已回收伏笔绝不重复埋设。\n` +
        `- ② 换地图必须带走至少 1 条上卷旧债、熟人关系或未结线索，新卷单元编号按 \`L${volume}-01\` 起排，首段章号须顺接上卷末章（当前已写至第${lastChapter}章）。\n` +
        `- ③ 写正文进入第${volume}卷首章提交追踪时，须同步更新 \`context.position.volume\` 与 \`volume_start_chapter\`。`
    );
  }

  return {
    label:
      task === 'volume' && volume && volume >= 2
        ? `跨卷连续性交接（已写至第${lastChapter}章·供第${volume}卷承接）`
        : `当前续写进度与伏笔交接（已写至第${lastChapter}章）`,
    text: trimCap(lines.join('\n\n'), 1500),
  };
}

function unitClosures(project, first, last) {
  const found = [];
  const covered = new Set();
  const undeclared = [];
  for (const volumePath of listVolumeFiles(project)) {
    const volumeName = path.basename(volumePath);
    const { lines, sections } = parseVolume(fs.readFileSync(volumePath, 'utf8').replace(/^\ufeff/, ''));
    for (const s of sections) {
      if (s.scope === null && s.unit && (s.title.includes('剧情单元') || s.title.includes('段剧情'))) {
        undeclared.push(`${volumeName}「${s.title.trim()}」`);
      }
    }
    if (sections.some((s) => s.scope && (s.kind === null || (s.kind !== '卷级常任' && s.unit === null)))) {
      fail(`ERROR: ${volumeName} 标题注释（或旧的作用域行）写得不对，先跑 outline_view.js --check 修正`);
    }
    const active = sections.filter((s) => s.status !== '已退役');
    const shared = active.filter((s) => s.kind === '卷级常任' || s.scope === null);
    const units = [...new Set(active.filter((s) => s.unit && s.kind === '单元级').map((s) => s.unit))].sort();
    let given = false;
    for (const unit of units) {
      const span = unitChapterRange(active, unit);
      if (!(span && span[0] <= last && span[1] >= first)) continue;
      for (let ch = span[0]; ch <= span[1]; ch += 1) covered.add(ch);
      const live = active.filter((s) => s.unit === unit && s.kind === '单元级');
      let text;
      if (given) {
        text = `（全卷段同上一段，不重复。）\n\n${render(sections, new Set(live), span, null)}`;
      } else {
        text = render(
          sections,
          new Set([...shared, ...live]),
          span,
          sections.length ? lines.slice(0, sections[0].start) : null
        );
      }
      given = true;
      found.push([
        `${volumeName} · 剧情段 ${unit}（第${span[0]}-${span[1]}章；排纲笔记写 .story/排纲笔记/${unit}.md）`,
        text,
      ]);
    }
  }
  const missing = [];
  for (let n = first; n <= last; n += 1) {
    if (!covered.has(n)) missing.push(n);
  }
  if (missing.length) {
    const hint = undeclared.length
      ? `；这些剧情段的标题末尾缺单元编号注释（如 <!-- L1-01 -->）：${undeclared.join('、')}`
      : '（每段剧情的标题末尾写单元编号注释，如「### 第一段剧情：退婚风波 <!-- L1-01 -->」，卡里写「章节范围：第A-B章」）';
    const where = !found.length ? '找不到覆盖' : '剧情段只覆盖了一部分，缺覆盖';
    fail(
      `ERROR: 卷纲里${where}第${compress(missing)}章的剧情段${hint}，先补卷纲` +
        '（`outline_view.js --check --strict` 列出全部问题）'
    );
  }
  return found;
}

function pad3(n) {
  return String(n).padStart(3, '0');
}

function formatTableCompact(text, maxRows = 6, maxRowChars = 120) {
  const out = [];
  for (const { header, rows } of parseMarkdownTables(text)) {
    if (!header.length || !rows.length) continue;
    for (const r of rows) {
      if (!r.length || !r[0] || /^\{.*\}$/.test(r[0])) continue;
      const pairs = header
        .map((h, i) => (r[i] && r[i] !== '—' && r[i] !== '无' ? `${h}：${r[i]}` : ''))
        .filter(Boolean);
      if (pairs.length) out.push(`- ${trimCap(pairs.join('｜'), maxRowChars)}`);
      if (out.length >= maxRows) return out;
    }
  }
  return out;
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
      const escExplicit = header.findIndex((h, idx) => idx !== strIdx && idx !== handoffIdx && /升级|推进|不可拆|理由/.test(h));
      const escIdx = escExplicit >= 0 ? escExplicit : (header.length > 4 && strIdx !== 4 && handoffIdx !== 4 ? 4 : -1);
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
      const fileIdx = pickCol(header, /文件|单元名/, 0);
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

function summarizePlotUnitCard(benchDir, unitFile) {
  if (!unitFile) return null;
  const cleaned = String(unitFile).replace(/^\.\//, '').replace(/^剧情\//, '').trim();
  if (!cleaned) return null;
  const plotDir = path.resolve(benchDir, '剧情');
  const candidate = path.resolve(plotDir, cleaned.endsWith('.md') ? cleaned : `${cleaned}.md`);
  if (!candidate.startsWith(`${plotDir}${path.sep}`)) return null;
  const text = readText(candidate);
  if (!text) return null;
  const fields = {};
  for (const { header, rows } of parseMarkdownTables(text)) {
    if (header.length >= 2 && /项目|字段/.test(header[0])) {
      for (const r of rows) {
        if (r.length >= 2 && r[0] && r[1] && !/^\{.*\}$/.test(r[1])) {
          fields[r[0].replace(/\*\*/g, '').trim()] = r[1].trim();
        }
      }
    }
  }
  if (!Object.keys(fields).length) {
    for (const m of text.matchAll(/^[-*+]\s*\*{0,2}([^：:\n*]{2,14})\*{0,2}[：:]\s*([^\n]+)$/gm)) {
      const k = m[1].trim();
      const v = m[2].trim();
      if (v && !/^\{.*\}$/.test(v) && !fields[k]) fields[k] = v;
    }
  }
  const pickField = (re) => {
    const key = Object.keys(fields).find((k) => re.test(k));
    return key ? fields[key] : '';
  };
  const summary = pickField(/^概要$|核心冲突|起始格局/);
  const causal = pickField(/因果/);
  const emotion = pickField(/情绪起伏|情绪/);
  const impact = pickField(/结局.*(?:影响|变化)|不可逆.*(?:影响|改变)|结局状态/);
  const prereq = pickField(/使用前提|适配前提|可复用结构亮点|结构亮点/);
  const chainDep = pickField(/所属剧情链|链依赖|单元定位/);
  const bits = [
    summary ? `概要：${trimCap(summary.replace(/\*\*/g, ''), 90)}` : '',
    causal ? `因果：${trimCap(causal.replace(/\*\*/g, ''), 90)}` : '',
    emotion ? `情绪：${trimCap(emotion.replace(/\*\*/g, ''), 70)}` : '',
    impact ? `结局变化：${trimCap(impact.replace(/\*\*/g, ''), 80)}` : '',
    prereq ? `使用前提/亮点：${trimCap(prereq.replace(/\*\*/g, ''), 80)}` : '',
    chainDep ? `所属剧情链：${trimCap(chainDep.replace(/\*\*/g, ''), 60)}` : '',
  ].filter(Boolean);
  return bits.length ? trimCap(bits.join('｜'), 280) : null;
}

function buildBenchmarkPlanningDigest(project, task, chapters, unitTexts = []) {
  if (!project) return null;
  if (benchmarkRegistry(project) === 'none') return null;
  const primary = findPrimaryBenchmarkDir(project);
  if (!primary) return null;
  const secondaries = findSecondaryBenchmarkDirs(project, 2);
  const crossInfo = isPrimaryBenchmarkCrossGenre(project, primary);
  const blocks = [];
  const pinnedTailBlocks = [];
  const fullReportText = readText(path.join(primary.dir, '拆文报告.md')) || '';
  const previewReportText = readText(path.join(primary.dir, '快速预览.md')) || '';
  const reportText = fullReportText || previewReportText;
  const reportSourceLabel = fullReportText ? '拆文报告.md' : '快速预览.md';
  const cleanOne = (l) => l.replace(/^[-*+\d.)、\s]+/, '').replace(/\*\*/g, '').replace(/[；。;]+$/, '').trim();
  const avoidLines = cleanBulletLines(extractMarkdownSection(reportText, /^不建议模仿/), 3).map(cleanOne).filter(Boolean);

  if (task === 'world') {
    const l1 = extractL1Skeleton(primary.dir);
    const l2 = extractL2Opening(primary.dir, [1, 3], l1);
    const l4 = extractL4Assets(primary.dir);
    const storylineText = readText(path.join(primary.dir, '剧情', '故事线.md')) || '';
    const frameworkSec =
      extractMarkdownSection(storylineText, /^(?:故事框架|宏观骨架|宏观框架|总骨架)/) || storylineText;
    const frameworkLines = formatTableCompact(frameworkSec, 6, 150);
    if (frameworkLines.length || l1.storylines.length || l1.overview.volumes.length) {
      const ovBits = [
        l1.overview.total_chapters || l1.overview.total_words
          ? `- 规模参考（概要.md）：${[l1.overview.total_chapters && `总章数 ${l1.overview.total_chapters}`, l1.overview.total_words && `总字数 ${l1.overview.total_words}`].filter(Boolean).join('｜')}`
          : '',
        ...l1.overview.volumes.slice(0, 3),
        ...frameworkLines,
        ...l1.storylines.slice(0, 3),
      ].filter(Boolean);
      blocks.push(`### 主线框架与核心卖点（含分卷规模与多线结构｜剧情/故事线.md）\n${ovBits.join('\n')}`);
    }
    if (l1.stage_skeleton.length) {
      blocks.push(
        `### 全书各阶段怎么推进\n${l1.stage_skeleton
          .slice(0, 4)
          .map((s) => s.line)
          .join('\n')}`
      );
    }
    const l2Bits = [
      l2.hook_model ? `- 开篇情绪走法：${trimCap(l2.hook_model, 130)}` : '',
      l2.classic_80 ? `- 沿用经典（八成）：${trimCap(l2.classic_80, 120)}` : '',
      l2.innovation_20 ? `- 换新点（两成）：${trimCap(l2.innovation_20, 120)}` : '',
      l2.novice_arc ? `- 开篇前两三万字推进：${trimCap(l2.novice_arc.line.replace(/^-\s*/, ''), 120)}` : '',
    ].filter(Boolean);
    if (l2Bits.length) {
      blocks.push(`### 开篇情绪走法与八成守旧、两成换新\n${l2Bits.join('\n')}`);
    }
    const coreFindings = cleanBulletLines(
      extractMarkdownSection(reportText, /^(?:核心发现|早期可借鉴点)/),
      3
    )
      .map(cleanOne)
      .filter(Boolean);
    const readerWant = cleanBulletLines(
      extractMarkdownSection(reportText, /^(?:读者在追什么|开篇判断)/),
      2
    )
      .map(cleanOne)
      .filter(Boolean);
    if (coreFindings.length || readerWant.length) {
      const lines = [
        ...readerWant.map((x) => `- ${fullReportText ? '读者在追' : '开篇判断'}：${trimCap(x, 120)}`),
        ...coreFindings.map((x) => `- ${fullReportText ? '核心发现' : '早期可借鉴'}：${trimCap(x, 110)}`),
      ];
      blocks.push(`### 读者追读点与核心发现（${reportSourceLabel}）\n${lines.join('\n')}`);
    }
    // 人物反差与作用参考（角色/*.md；只学写法，禁抄人名身份）
    if (l4.character_archetypes.length) {
      blocks.push(
        `### 人物反差与作用参考（角色/*.md；只学反差和写法，严禁照搬人名身份）\n${l4.character_archetypes
          .slice(0, 4)
          .map((a) => `- [${a.role_pos}] ${a.summary}`)
          .join('\n')}`
      );
    }
    // L4 表里关系张力结构抽象（去专名借鉴）
    const relText = readText(path.join(primary.dir, '角色', '角色关系.md')) || '';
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
          ].filter(Boolean).join('｜');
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
    if (relRows.length) {
      relRows.sort((a, b) => b.diff - a.diff);
      blocks.push(
        `### 人物暗线关系与反差参考（角色/角色关系.md；只学明暗反差，严禁照搬人名身份）\n${relRows
          .slice(0, 4)
          .map((x) => trimCap(x.line, 110))
          .join('\n')}`
      );
    }
    if (l4.golden_finger.length) {
      blocks.push(`### 金手指机制参考（只学反馈节奏与成长上限，彻底换设定）\n${l4.golden_finger.join('\n')}`);
    }
    if (l4.world_systems.length) {
      blocks.push(`### 力量体系与世界观层级参考（彻底换设定与势力名）\n${l4.world_systems.join('\n')}`);
    }
    if (avoidLines.length) {
      pinnedTailBlocks.push(`### 不建议模仿\n- ${trimCap(avoidLines.join('；'), 200)}`);
    }
    if (secondaries.length) {
      pinnedTailBlocks.push(
        `### 副对标参考方向（不读副对标文风）\n${secondaries
          .map((s) => `- 「${s.name}」（${s.strength}）：${s.usage || '单点结构参考'}`)
          .join('\n')}`
      );
    }
    if (blocks.length || avoidLines.length || secondaries.length) {
      pinnedTailBlocks.push(
        '### 沿用与换新要求\n- 沿用同题材读者最买账的八成经典爽点，只在开局新点、人物身份或金手指玩法上换两成新意；人设、专名和桥段必须全部重写。'
      );
    }
  } else if (task === 'volume') {
    const l1 = extractL1Skeleton(primary.dir);
    if (l1.stage_skeleton.length) {
      blocks.push(
        `### 全书各阶段怎么推进（剧情/故事线.md）\n${l1.stage_skeleton
          .slice(0, 5)
          .map((s) => s.line)
          .join('\n')}`
      );
    }
    if (l1.storylines.length) {
      blocks.push(`### 多线交织结构参考（剧情/故事线.md）\n${l1.storylines.slice(0, 4).join('\n')}`);
    }
    const rhythmText = readText(path.join(primary.dir, '剧情', '节奏.md')) || '';
    const overview = cleanBulletLines(extractMarkdownSection(rhythmText, /^全书情绪节奏总览/), 4).map(cleanOne).filter(Boolean);
    const loops = cleanBulletLines(extractMarkdownSection(rhythmText, /^循环单元/), 4).map(cleanOne).filter(Boolean);
    const burst = cleanBulletLines(extractMarkdownSection(rhythmText, /^爆发节奏总结/), 2).map(cleanOne).filter(Boolean);
    if (overview.length || loops.length || burst.length) {
      const lines = [...overview, ...loops, ...burst].map((x) => `- ${trimCap(x, 120)}`);
      blocks.push(`### 总节奏与循环周期（剧情/节奏.md）\n${lines.join('\n')}`);
    }
    if (l1.foreshadow_map.length) {
      blocks.push(`### 伏笔跨章布局参考（剧情/节奏.md）\n${l1.foreshadow_map.slice(0, 5).join('\n')}`);
    }
    const { chains, units } = parseBenchmarkPlotCatalog(primary.dir);
    if (chains.length) {
      const chainLines = chains.slice(0, 5).map((c) => {
        const strong = /强关联|不可拆/.test(c.strength) ? '【不可拆散】' : `[${c.strength || '可单用'}]`;
        const detailBits = [
          c.escalation ? `升级：${trimCap(c.escalation, 90)}` : '',
          c.handoff ? `期待交接：${trimCap(c.handoff, 90)}` : '',
        ].filter(Boolean);
        return `- ${c.id} ${c.name} ${strong}：${c.members}${detailBits.length ? `（${detailBits.join('｜')}）` : ''}`;
      });
      blocks.push(`### 连环剧情清单（剧情/README.md）\n${chainLines.join('\n')}`);
    }
    if (units.length) {
      const unitLines = units.slice(0, 8).map((u) => {
        const meta = [u.type, u.tags, u.span, u.chain ? `链:${u.chain}` : '', u.impact ? `局面变化:${u.impact}` : '']
          .filter(Boolean)
          .join('｜');
        return `- ${u.file.replace(/\.md$/, '')}（${trimCap(meta, 95)}）`;
      });
      blocks.push(`### 剧情单元总览（剧情/README.md）\n${unitLines.join('\n')}`);
    }
    const emText = readText(path.join(primary.dir, '剧情', '情绪模块.md')) || '';
    const emHeaders = [...emText.matchAll(/^###\s+(EM-\d+[^\n]*)$/gm)].map((m) => m[1].trim()).slice(0, 6);
    const engineRows = formatTableCompact(extractMarkdownSection(emText, /^读者需求/), 3, 110);
    if (engineRows.length || emHeaders.length) {
      const lines = [...engineRows];
      if (emHeaders.length) lines.push(`- 可复用模块卡：${emHeaders.join('；')}`);
      blocks.push(`### 读者需求与情绪模块索引（剧情/情绪模块.md）\n${lines.join('\n')}`);
    }
    if (secondaries.length) {
      pinnedTailBlocks.push(
        `### 副对标参考方向（不读副对标文风）\n${secondaries
          .map((s) => `- 「${s.name}」（${s.strength}）：${s.usage || '局部结构参考'}`)
          .join('\n')}`
      );
    }
    if (avoidLines.length) {
      pinnedTailBlocks.push(`### 不建议模仿\n- ${trimCap(avoidLines.join('；'), 200)}`);
    }
    if (blocks.length || avoidLines.length || secondaries.length) {
      pinnedTailBlocks.push(
        '### 剧情链安排与改写前核对\n' +
          '- ① 标【不可拆散】的连环剧情要按顺序整段排进去，别拆散了导致前后因果接不上；\n' +
          '- ② 核对这段写完后的局面变化与本卷篇幅（别提前烧光后期宿敌、真相或能力上限）；\n' +
          '- ③ 核对人物配置与场合前提是否与本书冲突，彻底换掉素材、对手和道具再排进本卷。'
      );
    }
  } else {
    // task === 'outline'
    const first = chapters ? chapters[0] : 1;
    const last = chapters ? chapters[1] : first;
    const l1 = extractL1Skeleton(primary.dir);
    if (first <= 10) {
      const l2 = extractL2Opening(primary.dir, [first, last], l1);
      const goldenLines = [];
      if (l2.hook_model) goldenLines.push(`- 开篇情绪走法：${trimCap(l2.hook_model, 120)}`);
      if (l2.classic_80 || l2.innovation_20) {
        goldenLines.push(
          `- 八成经典与两成换新：${[l2.classic_80 && `八成经典：${trimCap(l2.classic_80, 75)}`, l2.innovation_20 && `两成换新：${trimCap(l2.innovation_20, 75)}`].filter(Boolean).join('｜')}`
        );
      }
      if (l2.novice_arc) {
        goldenLines.push(`- 开篇前两三万字推进：${trimCap(l2.novice_arc.line.replace(/^-\s*/, ''), 120)}`);
      }
      for (const g of l2.golden_chapters) {
        goldenLines.push(`第${g.chapter}章参照：\n${g.text}`);
      }
      if (goldenLines.length) {
        blocks.push(
          `### 主对标黄金三章深度拆解参考（含开篇情绪走法与八成守旧两成换新，只学入局与钩子，禁抄桥段）\n${trimCap(goldenLines.join('\n'), 850)}`
        );
      }
    }
    const queryHint = unitTexts.join('\n');
    const l3 = recallL3UnitsAndChains(primary.dir, secondaries, project, queryHint, [first, last]);
    if (l3.picked.length) {
      const unitBlocks = [];
      const surfacedChains = new Set();
      for (const entry of l3.picked) {
        const u = entry.unit;
        const detail = entry.detail;
        const srcPrefix = entry.source !== '主对标' ? `[${entry.source}] ` : '';
        unitBlocks.push(
          `- ${srcPrefix}剧情段「${u.name}」(${[u.type, u.tags].filter(Boolean).join('·')})：${(detail && detail.compact) || trimCap(u.raw, 150)}`
        );
        if (detail && detail.plot_points && detail.plot_points.length) {
          unitBlocks.push(`  ↳ 这段里的关键情节点：${trimCap(detail.plot_points.join(' → '), 200)}`);
        }
        if (entry.chain && !surfacedChains.has(entry.chain.id)) {
          const isStrong = /强关联|不可拆/.test(entry.chain.strength);
          if (isStrong || entry.chain.handoff) {
            surfacedChains.add(entry.chain.id);
            const tag = isStrong ? '【不可拆散】' : `[${entry.chain.strength || '可单用'}]`;
            const detailBits = [
              entry.chain.escalation ? trimCap(entry.chain.escalation, 90) : '',
              entry.chain.handoff ? `期待交接：${trimCap(entry.chain.handoff, 90)}` : '',
            ].filter(Boolean);
            unitBlocks.push(
              `  ↳ 所属${tag}剧情链 ${entry.chain.id}「${entry.chain.name}」：顺序 ${entry.chain.members}${detailBits.length ? `（${detailBits.join('｜')}）` : ''}`
            );
            for (const sib of entry.siblings || []) {
              unitBlocks.push(
                `    · 连在一起的下一段剧情「${sib.name}」(${sib.span || '同链'})：${trimCap(sib.summary, 65)}${sib.impact ? `｜局面变化：${trimCap(sib.impact, 45)}` : ''}`
              );
            }
          }
        }
      }
      if (unitBlocks.length) {
        blocks.push(`### 本批可借用的对标剧情段与前后衔接\n${unitBlocks.join('\n')}`);
      }
      if (l3.evaluations.length) {
        const evalLines = l3.evaluations.map(
          (ev) =>
            `- **${ev.unit}**：① ${ev.impact_check}；② ${ev.role_check}；③ ${ev.scene_check}；④ ${ev.chain_policy}`
        );
        blocks.push(`### 借用前先核对三件事（剧情、人物、场合）\n${evalLines.join('\n')}`);
      }
    }
    const plotRecall = extractBenchmarkPlotRecall(primary.dir, first, queryHint, { includeSceneProgression: false });
    if (plotRecall) {
      blocks.push(`### 本批匹配情绪模块与节奏参考\n${plotRecall.text}`);
    }
    const sceneProgRows = extractBenchmarkSceneProgression(primary.dir, { outlineHint: queryHint, maxItems: 2 });
    if (sceneProgRows.length) {
      const spLines = sceneProgRows.map((s) => `- ${s.scene}：${trimCap(s.summary, 220)}`);
      blocks.push(`### 主对标核心场面信息展开参考（只借一步步掀牌的写法，严禁照搬桥段）\n${spLines.join('\n')}`);
    }
    if (!crossInfo.cross) {
      const styleRaw = readText(path.join(primary.dir, '文风.md')) || '';
      const styleMetrics = extractBenchmarkStyleMetrics(styleRaw);
      const emotionAlt = extractBenchmarkEmotionAlternation(styleRaw);
      if (emotionAlt && emotionAlt.cross) {
        blocks.push(`### 主对标跨章情绪节奏参考\n- ${emotionAlt.cross}`);
      }
      if (styleMetrics && styleMetrics.titleBaseline) {
        pinnedTailBlocks.push(
          `### 主对标章名风格基线\n- ${styleMetrics.titleBaseline}（起章名尽量简短有力，优先 4–9 字抓冲突或鲜活口语，别每章写成十几字、中间带逗号的概括长标题）`
        );
      }
    }
    const secHints = extractSecondaryBenchmarkHints(project, first, queryHint);
    if (secHints) {
      pinnedTailBlocks.push(`### 副对标单点结构参考\n${secHints}`);
    }
    if (avoidLines.length) {
      pinnedTailBlocks.push(`### 不建议模仿\n- ${trimCap(avoidLines.join('；'), 180)}`);
    }
    if (blocks.length || avoidLines.length || secondaries.length || secHints) {
      pinnedTailBlocks.push(
        '### 改写前冲突核对\n- 借用上面套路前先核对：① 演完后的局面变化会不会太早把场面掀太大；② 出场角色和阵营是否和本书设定打架；③ 场合与道具是否彻底换新，严禁照抄原书专名和事件顺序。'
      );
    }
  }

  if (!blocks.length && !pinnedTailBlocks.length) return null;
  if (crossInfo.cross) {
    pinnedTailBlocks.unshift(
      `### 跨题材对标隔离提醒\n- 主对标「${primary.name}」与本书不同题材（${crossInfo.reason}）：只借鉴结构、节奏与反转骨架，绝不借鉴其文风、原文例段与世界观专名，正文文风由本书流派包兜底。`
    );
  }
  const tailText = pinnedTailBlocks.join('\n\n');
  const maxTotal = 3400;
  const primaryBudget = tailText ? Math.max(1200, maxTotal - tailText.length - 2) : maxTotal;
  const primaryText = blocks.length ? trimCap(blocks.join('\n\n'), primaryBudget) : '';
  const combined = [primaryText, tailText].filter(Boolean).join('\n\n');
  return {
    name: primary.name,
    text: combined,
  };
}

function build(task, volume, chapters, project = null, rulesOnly = false) {
  const outside = '写作技法只读本包，外加包末「按条件可读」里条件满足的项。';
  const matchedPack = matchPrimaryGenreStyle(project);
  let head;
  let parts;
  if (task === 'world') {
    head =
      '# 任务包：出核心设定提案\n\n' +
      '按下面「核心设定方法」与模板，把核心设定写成文件：`设定/题材定位.md`（在定方向时已写的部分上补全，「题材框架」留到出卷纲补，不删作者已定的内容）、' +
      '`设定/全书梗概.md`、`设定/关系.md`、主角与关键角色的 `设定/角色/{名}.md`、影响全书的 `设定/世界观/{主题}.md`。' +
      '作者定下的话都在 `设定/题材定位.md`，先读它；物价、收入、力量档位这类全书刻度按下附「新增物三级」属问作者，只给 1–2 个候选。' +
      `不出卷纲、不写正文。${outside}交付后只回：写了哪些文件、主角与核心冲突各一句、要作者定的事（没有写「无」）。`;
    const opening = readReference('flow-opening-plan.md');
    parts = [
      ['flow-opening-plan.md（核心设定方法）', section(opening, '核心设定方法')],
      [
        'flow-opening-plan.md（设定与角色模板）',
        templates('flow-opening-plan.md', '题材定位', '全书梗概', '关系', '主角卡', '配角卡'),
      ],
    ];
  } else if (task === 'volume') {
    const label = volume ? `第${volume}卷` : '本卷';
    head =
      `# 任务包：出${label}卷纲\n\n` +
      `只交付 \`大纲/大纲.md\` 的分卷表（已有只补本卷行）、\`大纲/卷纲_第${volume || 'X'}卷.md\`，` +
      '并补齐 `设定/题材定位.md`「题材框架」的「关键转折节点」（标题写 `## 题材框架`，其余小节不动）；' +
      '不出细纲、不写正文、不建 `追踪/`。本书方向、设定与作者已定的事读 `设定/`。' +
      `${outside}交付后只回：写了哪些文件、四个排纲问题的结论、要作者定的事（没有写「无」）。`;
    const opening = readReference('flow-opening-plan.md');
    parts = [
      ['flow-opening-plan.md（排纲方法）', section(opening, '排纲方法（卷纲）')],
      ['flow-opening-plan.md（大纲与卷纲模板）', templates('flow-opening-plan.md', '大纲', '卷纲')],
    ];
  } else {
    const [first, last] = chapters;
    head =
      `# 任务包：出第${first}-${last}章细纲\n\n` +
      `只交付 \`大纲/细纲_第${pad3(first)}章\` 到第${pad3(last)}章，以及排纲笔记（\`.story/排纲笔记/{剧情段编号}.md\`）与必要的设定补全，` +
      '不写正文、不建 `追踪/`。本批涉及的卷纲剧情段附在包末（已按段取好），卷纲本身不整读；设定从 `设定/` 定点读；' +
      `${outside}交付后只回：写了哪些文件、每章一句核心事件、要作者定的事（没有写「无」）。`;
    const outlineDoc = readReference('flow-outline.md');
    let methodBlock = section(outlineDoc, '排纲方法');
    let methodLabel = 'flow-outline.md（排纲方法·含黄金三章）';
    if (first > 3) {
      methodBlock = stripSubsection(methodBlock, '黄金三章规划');
      methodLabel = 'flow-outline.md（排纲方法）';
    }
    parts = [
      [methodLabel, methodBlock],
      ['flow-outline.md（细纲与排纲笔记模板）', section(outlineDoc, '细纲与排纲笔记白话模板')],
      ['flow-opening-plan.md（主角卡、配角卡模板）', templates('flow-opening-plan.md', '主角卡', '配角卡')],
    ];
    const unitTexts = [];
    if (!rulesOnly) {
      for (const [name, text] of unitClosures(project, first, last)) {
        parts.push([`卷纲取段：${name}`, text]);
        unitTexts.push(text);
      }
    }
    if (!rulesOnly) {
      const continuity = buildTrackingContinuityDigest(project, 'outline', null);
      if (continuity) {
        parts.push([continuity.label, continuity.text]);
      }
      const benchDigest = buildBenchmarkPlanningDigest(project, 'outline', chapters, unitTexts);
      if (benchDigest) {
        parts.push([`主对标「${benchDigest.name}」细纲参考`, benchDigest.text]);
      }
    }
  }
  if (!rulesOnly && task !== 'outline') {
    if (task === 'volume') {
      const continuity = buildTrackingContinuityDigest(project, 'volume', volume);
      if (continuity) {
        parts.push([continuity.label, continuity.text]);
      }
    }
    const benchDigest = buildBenchmarkPlanningDigest(project, task, chapters, []);
    if (benchDigest) {
      const labelMap = { world: '主线框架与人物暗线参考', volume: '卷级节奏与连环剧情参考' };
      parts.push([`主对标「${benchDigest.name}」${labelMap[task] || '拆文参考'}`, benchDigest.text]);
    }
  }
  if (matchedPack) {
    const packText = readUtf8IfFile(matchedPack);
    if (packText) {
      const sliced = sliceGenrePack(packText, [1, 2, 3]);
      const baseName = path.basename(matchedPack);
      const label = sliced.sliced
        ? `genre-styles/${baseName}（1–3节：故事线/剧情/人物）`
        : `genre-styles/${baseName}`;
      parts.push([label, sliced.text]);
    }
  }
  parts.push(['SKILL.md（新增物三级）', NEW_ADDITION_TIERS]);
  parts.push(['按条件可读（包外）', conditionalReads(task)]);
  const body = [
    head +
      '\n\n包里流程写到的脚本命令（取段、`--check`、`check-outline-contract.js`）由主会话在你交付后跑，你不执行命令；需要的取段结果已放进包里。',
  ];
  for (const [name, text] of parts) {
    const cleaned = text.trim().replace(/(?:\r?\n)+---[ \t]*$/, '').trimEnd();
    body.push(`\n---\n\n<!-- 资料：${name} -->\n\n${cleaned}\n`);
  }
  return { text: body.join('\n'), included: parts.map(([name]) => name) };
}

function parseRange(value) {
  const match = /^\s*(\d+)\s*(?:-\s*(\d+))?\s*$/.exec(value || '');
  if (!match) {
    fail('ERROR: --chapters 写成 A-B，如 1-10');
  }
  const first = Number(match[1]);
  const last = Number(match[2] || match[1]);
  if (first < 1 || last < first) {
    fail('ERROR: --chapters 范围无效');
  }
  return [first, last];
}

const USAGE =
  'Usage: node build_architect_brief.js --project DIR --task (world|volume|outline) [--volume N] [--chapters A-B] [--rules-only]\n';

function parseCliArgs(argv) {
  const args = { project: null, task: null, volume: null, chapters: null, rulesOnly: false, help: false };
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === '--help' || token === '-h') {
      return { help: true };
    } else if (token === '--project') {
      if (i + 1 >= argv.length) return { error: '--project requires a value' };
      args.project = argv[++i];
    } else if (token.startsWith('--project=')) {
      args.project = token.slice('--project='.length);
    } else if (token === '--task') {
      if (i + 1 >= argv.length) return { error: '--task requires a value' };
      args.task = argv[++i];
    } else if (token.startsWith('--task=')) {
      args.task = token.slice('--task='.length);
    } else if (token === '--volume') {
      if (i + 1 >= argv.length) return { error: '--volume requires an integer' };
      const raw = argv[++i];
      if (!/^-?\d+$/.test(raw)) return { error: `invalid --volume: ${raw}` };
      args.volume = Number(raw);
    } else if (token.startsWith('--volume=')) {
      const raw = token.slice('--volume='.length);
      if (!/^-?\d+$/.test(raw)) return { error: `invalid --volume: ${raw}` };
      args.volume = Number(raw);
    } else if (token === '--chapters') {
      if (i + 1 >= argv.length) return { error: '--chapters requires a value' };
      args.chapters = argv[++i];
    } else if (token.startsWith('--chapters=')) {
      args.chapters = token.slice('--chapters='.length);
    } else if (token === '--rules-only') {
      args.rulesOnly = true;
    } else {
      return { error: `unrecognized argument: ${token}` };
    }
  }
  if (!args.project) return { error: 'missing required --project' };
  if (!['world', 'volume', 'outline'].includes(args.task)) {
    return { error: 'missing or invalid --task (expected world|volume|outline)' };
  }
  return args;
}

function main(argv = process.argv.slice(2)) {
  const args = parseCliArgs(argv);
  if (args.help) {
    process.stdout.write(USAGE);
    return 0;
  }
  if (args.error) {
    process.stderr.write(`ERROR: ${args.error}\n`);
    return 2;
  }
  let text;
  let included;
  let chapters = null;
  try {
    let isDir = false;
    try {
      isDir = fs.statSync(args.project).isDirectory();
    } catch {
      isDir = false;
    }
    if (!isDir) {
      fail(`ERROR: 书目录不存在：${args.project}`);
    }
    chapters = args.task === 'outline' ? parseRange(args.chapters) : null;
    if (args.task === 'outline' && chapters[1] - chapters[0] >= 10) {
      fail('ERROR: 一批细纲最多 10 章，拆成两批');
    }
    ({ text, included } = build(args.task, args.volume, chapters, args.project, args.rulesOnly));
  } catch (err) {
    if (err instanceof BriefError) {
      process.stderr.write(`${err.message}\n`);
      return 2;
    }
    throw err;
  }
  const outDir = path.join(args.project, ...WORK_DIR);
  fs.mkdirSync(outDir, { recursive: true });
  const name =
    args.task === 'world'
      ? '核心设定.md'
      : args.task === 'volume'
        ? args.volume
          ? `卷纲_第${args.volume}卷.md`
          : '卷纲.md'
        : `细纲_第${pad3(chapters[0])}-${pad3(chapters[1])}章.md`;
  const out = path.join(outDir, name);
  fs.writeFileSync(out, text, 'utf8');
  process.stdout.write(
    `${JSON.stringify({ brief: out, chars: text.replace(/\s/g, '').length, includes: included })}\n`
  );
  return 0;
}

if (require.main === module) {
  process.exitCode = main();
}

module.exports = { build, templateBlock, parseRange, sliceGenrePack, parseBenchmarkPlotCatalog, main };
