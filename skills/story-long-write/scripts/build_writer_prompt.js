#!/usr/bin/env node
'use strict';
/**
 * build_writer_prompt.js — 确定性组装 narrative-writer 的 spawn prompt 骨架。
 *
 * 用法:
 *   node build_writer_prompt.js --project <书目录> --chapter N [--out [<文件>]]
 * `--out` 不带路径时留档到 `<书目录>/.story/work/第NNN章/writer_prompt.md`。
 * stdout 分两区：`===` 分隔线以上为 prompt 正文，以下为核对报告（不进 prompt）。
 * Exit: 0 = 骨架已输出；2 = 必在输入缺失或无效。
 */

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const {
  CHAPTER_UNIT_FIELDS,
  UNIT_FIELD_NAMES: UNIT_CARD_FIELDS,
  chapterUnitInVolume,
  isUnitCard,
  parse: parseVolume,
} = require('./outline_view.js');
const { WordcountError, resolveBookDir } = require('./wordcount_core.js');

const OUTLINE_MUST = {
  目标情绪: ['目标情绪', '这一章要让读者感到什么'],
  '主角目标/关键选择': ['主角目标/关键选择', '主角目标／关键选择', '主角这一章想要什么，做了什么选择'],
};
const PLACEHOLDER_RE = /^[{｛].*[}｝]$|^\[?待补充\]?$|^(?:无|待定|todo|TODO|…+|\.{3,})$/;
const UNIT_FIELD_NAMES = [...CHAPTER_UNIT_FIELDS, '单元ID／位置', '所属剧情段', '单元ID'];
const ENGINE_FIELD_NAMES = UNIT_CARD_FIELDS['单元情绪引擎'];
const TEMPO_FIELD_NAMES = [...UNIT_CARD_FIELDS['单元节拍/章功能分配'], '单元节拍'];
const TAIL_CHARS = 400;
const TIMELINE_ANCHOR_MAX_EVENTS = 5;
const TIMELINE_ANCHOR_MAX_CHARS = 180;
const TIMELINE_ANCHOR_MIN_FACT_CHARS = 6;
const STATE_SECTIONS = ['当前位置', '长期约束', '核心角色状态', '活跃伏笔', '近三章速记', '下一章承诺', '连贯性风险'];
const SLOT_MARK = '［主会话填］';
const AUTHOR_DECIDED_CHARS = 600;
const WORK_ROOT = ['.story', 'work'];
const MEMORY_KINDS = ['prose_style', 'story_design'];
const IMPORTANCE_RANK = { low: 1, medium: 2, high: 3 };
const MISSED_SHOWN = 8;
const LONG_WRITE_WORKFLOWS = new Set([
  '长篇', '长篇写作', '写长篇', '长篇连载', '长篇网文', '长篇正文', 'story-long-write',
]);
const WORKSPACE_MARKERS = ['.active-book', '长篇', '短篇', '拆文库'];
const GENRE_CARD_DIR = path.resolve(__dirname, '..', 'references', 'genre-styles');
const FALLBACK_CARD = path.join(GENRE_CARD_DIR, '通用长篇.md');

function isFile(p) {
  try {
    return fs.statSync(p).isFile();
  } catch {
    return false;
  }
}

function isDir(p) {
  try {
    return fs.statSync(p).isDirectory();
  } catch {
    return false;
  }
}

function exists(p) {
  try {
    fs.statSync(p);
    return true;
  } catch {
    return false;
  }
}

function realOrResolve(p) {
  const abs = path.resolve(String(p));
  try {
    return fs.realpathSync(abs);
  } catch {
    return abs;
  }
}

function pad3(n) {
  return String(n).padStart(3, '0');
}

function chapterWorkDir(project, chapter) {
  const s = String(chapter);
  const padded = s.padStart(Math.max(3, s.length), '0');
  return path.join(project, ...WORK_ROOT, `第${padded}章`);
}

function readText(filePath) {
  try {
    const raw = fs.readFileSync(filePath);
    const text = new TextDecoder('utf-8', { fatal: true }).decode(raw);
    return text.replace(/^\ufeff/, '').replace(/\r\n/g, '\n');
  } catch {
    return null;
  }
}

function substantive(text) {
  if (!text) return false;
  let body = text.replace(/^#{1,6}[^\n]*/gm, '');
  body = body.replace(/待补充|待办|待定|暂无|TODO|TBD/gi, '');
  return Boolean(body.replace(/[\s_#*\[\]【】{}。，；:：-]/g, ''));
}

function stripHtmlComments(text) {
  const src = text || '';
  let out = '';
  let cursor = 0;
  while (cursor < src.length) {
    const start = src.indexOf('<!--', cursor);
    if (start === -1) {
      out += src.slice(cursor);
      break;
    }
    out += src.slice(cursor, start);
    const end = src.indexOf('-->', start + 4);
    if (end === -1) {
      out += src.slice(start);
      break;
    }
    cursor = end + 3;
  }
  return out;
}

function hasCustomStyle(text) {
  return substantive(stripHtmlComments(text));
}

function escapeRegExp(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function findChapterFile(directory, chapter, prefix) {
  if (!isDir(directory)) return null;
  const pattern = new RegExp(`^${escapeRegExp(prefix)}第0*${chapter}章.*\\.md$`);
  for (const name of fs.readdirSync(directory).sort()) {
    const full = path.join(directory, name);
    if (isFile(full) && pattern.test(name) && !name.includes('_原稿_')) {
      return full;
    }
  }
  return null;
}

const RANGE_OUTLINE_RE = /^细纲_第(\d+)[-–—~～至到]第?(\d+)章.*\.md$/;

function extractChapterSlice(text, chapter) {
  const lines = text.split(/\r?\n/);
  const targetRe = new RegExp(`^#{2,3}\\s*第\\s*0*${chapter}\\s*章(?:[：:\\s]|$)`);
  const anyChapterRe = /^#{2,3}\s*第\s*\d+\s*章(?:[：:\s]|$)/;
  const start = lines.findIndex((line) => targetRe.test(line));
  if (start === -1) return null;
  let end = lines.length;
  for (let i = start + 1; i < lines.length; i += 1) {
    if (anyChapterRe.test(lines[i])) {
      end = i;
      break;
    }
  }
  return lines.slice(start, end).join('\n');
}

function findOutlineFile(outlineDir, chapter) {
  const direct = findChapterFile(outlineDir, chapter, '细纲_');
  if (direct) return { file: direct, fromRangeFile: false };
  if (!isDir(outlineDir)) return null;
  for (const name of fs.readdirSync(outlineDir).sort()) {
    const full = path.join(outlineDir, name);
    if (!isFile(full) || name.includes('_原稿_')) continue;
    const match = RANGE_OUTLINE_RE.exec(name);
    if (!match) continue;
    const start = Number(match[1]);
    const end = Number(match[2]);
    if (Number.isInteger(start) && Number.isInteger(end) && start <= chapter && chapter <= end) {
      return { file: full, fromRangeFile: true };
    }
  }
  return null;
}

function extractField(outlineText, field) {
  const lines = outlineText.split(/\r?\n/);
  const pattern = new RegExp(`^([ \\t]*)[-*+]\\s+\\*{0,2}${escapeRegExp(field)}\\*{0,2}[ \\t]*[：:][ \\t]*(.*)$`);
  for (let index = 0; index < lines.length; index += 1) {
    const match = pattern.exec(lines[index]);
    if (!match) continue;
    const values = [match[2]];
    for (const following of lines.slice(index + 1)) {
      const bullet = /^([ \t]*)[-*+]\s/.exec(following);
      if (/^#{1,6}\s/.test(following) || (bullet && bullet[1].length <= match[1].length)) {
        break;
      }
      values.push(following);
    }
    return values.join('\n').trim();
  }
  return null;
}

function extractAny(text, names) {
  for (const name of names) {
    const value = extractField(text, name);
    if (value !== null) return value;
  }
  return null;
}

function outlineGaps(outlineText) {
  const missing = [];
  for (const [name, labels] of Object.entries(OUTLINE_MUST)) {
    const raw = (extractAny(outlineText, labels) || '').replace(/\*\*/g, '');
    const cleaned = raw.replace(/\s+/g, ' ').trim();
    if (!cleaned || PLACEHOLDER_RE.test(cleaned)) {
      missing.push(name);
    }
  }
  return missing;
}

function unitIdFrom(field) {
  const match =
    /[A-Za-z]+\d+(?:-\d+)+/.exec(field) ||
    /^([A-Za-z0-9-]+)/.exec(field) ||
    /(第[一二三四五六七八九十百\d]+段)/.exec(field);
  return match ? match[1] || match[0] : null;
}

function ownNames(project) {
  const names = new Set([path.basename(project)]);
  const text = stripHtmlComments(readText(path.join(project, '设定', '题材定位.md')));
  const match = /^[ \t]*[-*+]?[ \t]*\**书名\**[ \t]*[：:][ \t]*(.+)$/m.exec(text);
  if (match && !match[1].includes('{')) {
    const cleaned = match[1].replace(/[（(][^）)]*[）)]/g, '').trim().replace(/^《+|》+$/g, '');
    if (cleaned) names.add(cleaned);
  }
  return new Set([...names].filter(Boolean));
}

function benchmarkRegistry(project) {
  const text = stripHtmlComments(readText(path.join(project, '设定', '题材定位.md')));
  const values = [];
  for (const label of ['主对标书', '对标']) {
    const re = new RegExp(`^[ \\t>]*(?:[-*+][ \\t]*)?\\**${label}\\**[ \\t]*[：:][ \\t]*(.*)$`, 'gm');
    let m;
    while ((m = re.exec(text)) !== null) {
      const v = m[1].trim();
      if (v && !v.startsWith('{') && !v.startsWith('｛')) {
        values.push(v);
      }
    }
  }
  if (values.some((v) => /^(无|不对标|都不用|没有)/.test(v))) {
    return 'none';
  }
  const secMatch = /^##[ \t]*对标登记[^\n]*\n([\s\S]*?)(?=^##[ \t]|$(?![\r\n]))/m.exec(text);
  const rows = [];
  if (secMatch) {
    for (const line of secMatch[1].split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed.startsWith('|')) continue;
      const cells = trimmed.replace(/^\|+|\|+$/g, '').split('|').map((c) => c.trim());
      if (
        cells.length &&
        cells[0] &&
        cells[0] !== '书名' &&
        !/^[-:\s]+$/.test(cells[0]) &&
        !cells[0].startsWith('{')
      ) {
        rows.push(cells[0]);
      }
    }
  }
  return values.length || rows.length ? 'registered' : 'missing';
}

function extractTitle(outlineText, chapter) {
  const match = new RegExp(`^#{1,4}\\s*第\\s*0*${chapter}\\s*章\\s*[：:]\\s*(.+?)\\s*$`, 'm').exec(outlineText);
  return match ? match[1].trim() : null;
}

function extractUnitBlock(volumeText, unitId) {
  const { lines, sections } = parseVolume(volumeText);
  for (const sec of sections) {
    if (sec.unit !== unitId || !isUnitCard(sec) || sec.status === '已退役') continue;
    const nextSame = sections.find((o) => o.start > sec.start && o.level <= sec.level);
    const end = nextSame ? nextSame.start : lines.length;
    return lines.slice(sec.start, end).join('\n').trim();
  }
  return null;
}

function extractStateSections(stateText) {
  const found = {};
  for (const sec of STATE_SECTIONS) {
    const re = new RegExp(`^##\\s*${escapeRegExp(sec)}\\s*$([\\s\\S]*?)(?=^##\\s|$(?![\\r\\n]))`, 'm');
    const match = re.exec(stateText);
    if (match && match[1].trim()) {
      found[sec] = match[1].trim();
    }
  }
  return found;
}

function truncateChars(text, maxChars) {
  const chars = Array.from(String(text || '').trim().replace(/\s+/g, ' '));
  if (chars.length <= maxChars) return chars.join('');
  return maxChars > 1 ? `${chars.slice(0, maxChars - 1).join('')}…` : chars.slice(0, maxChars).join('');
}

function recentTimelineAnchors(project) {
  const stateFile = path.join(project, '追踪', '_tracking-state.json');
  if (!isFile(stateFile)) return null;
  const raw = readText(stateFile);
  if (!raw) return { error: '追踪/_tracking-state.json 为空或不可读，请先修复或重新 /story-import，不能带着损毁状态继续写正文' };
  let state;
  try {
    state = JSON.parse(raw);
  } catch (err) {
    return { error: `追踪/_tracking-state.json 无法解析（${err.message}），请先修复或重新 /story-import，不能带着损毁状态继续写正文` };
  }
  if (!state || typeof state !== 'object' || Array.isArray(state)) {
    return { error: '追踪/_tracking-state.json 顶层不是合法对象，请先修复或重新 /story-import' };
  }
  let events = [];
  if (state.timeline && typeof state.timeline === 'object' && !Array.isArray(state.timeline)) {
    events = Object.values(state.timeline);
  } else if (Array.isArray(state.timeline_events)) {
    events = state.timeline_events;
  }
  const valid = events
    .filter((ev) => ev && typeof ev === 'object' && typeof ev.story_time === 'string' && ev.story_time.trim())
    .map((ev) => {
      const ch = Number.isInteger(ev.reveal_chapter) && ev.reveal_chapter >= 1
        ? ev.reveal_chapter
        : Number.isInteger(ev.first_recorded_chapter) && ev.first_recorded_chapter >= 1
          ? ev.first_recorded_chapter
          : Number.isInteger(ev.updated_chapter)
            ? ev.updated_chapter
            : 0;
      const id = typeof ev.id === 'string' ? ev.id.trim() : '';
      const storyTime = ev.story_time.trim().replace(/\s+/g, ' ');
      const unrevealed = ev.reveal_status === '未揭示';
      const rawFact = unrevealed
        ? (typeof ev.reader_knowledge === 'string' ? ev.reader_knowledge : '')
        : (typeof ev.objective_fact === 'string' && ev.objective_fact.trim()
            ? ev.objective_fact
            : (typeof ev.reader_knowledge === 'string' ? ev.reader_knowledge : ''));
      return { id, ch, unrevealed, storyTime, fact: rawFact.trim().replace(/\s+/g, ' ') };
    })
    .sort((a, b) => (a.ch !== b.ch ? a.ch - b.ch : a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  if (!valid.length) return null;

  const recent = valid.slice(-TIMELINE_ANCHOR_MAX_EVENTS);
  const posTime =
    state.context &&
    state.context.position &&
    typeof state.context.position.story_time === 'string'
      ? state.context.position.story_time.trim().replace(/\s+/g, ' ')
      : '';
  const lastCh = Number.isInteger(state.last_committed_chapter) ? state.last_committed_chapter : 0;
  const headerPrefix = posTime
    ? `当前(${lastCh > 0 ? `第${lastCh}章末` : '起点'})：${truncateChars(posTime, 24)}`
    : '';

  const picked = [];
  let used = Array.from(headerPrefix).length;
  for (let i = recent.length - 1; i >= 0; i -= 1) {
    const ev = recent[i];
    const chLabel = ev.unrevealed ? '未揭·' : ev.ch > 0 ? `第${ev.ch}章揭·` : '';
    const baseTag = `${ev.id ? `${ev.id}` : ''}(${chLabel}${truncateChars(ev.storyTime, 22)})`;
    const sepLen = picked.length > 0 ? 1 : 0;
    const baseLen = Array.from(baseTag).length;
    if (ev.fact) {
      const fullFact = truncateChars(ev.fact, 22);
      const withFact = `${baseTag}${fullFact}`;
      const withFactLen = Array.from(withFact).length;
      const availForFact = TIMELINE_ANCHOR_MAX_CHARS - used - sepLen - baseLen;
      if (used + sepLen + withFactLen <= TIMELINE_ANCHOR_MAX_CHARS) {
        picked.push(withFact);
        used += sepLen + withFactLen;
      } else if (availForFact >= TIMELINE_ANCHOR_MIN_FACT_CHARS) {
        const fitted = `${baseTag}${truncateChars(ev.fact, availForFact)}`;
        picked.push(fitted);
        used += sepLen + Array.from(fitted).length;
      } else if (picked.length === 0) {
        const budget = Math.max(8, TIMELINE_ANCHOR_MAX_CHARS - used - sepLen);
        picked.push(truncateChars(withFact, budget));
        used = TIMELINE_ANCHOR_MAX_CHARS;
        break;
      } else {
        break;
      }
    } else if (used + sepLen + baseLen <= TIMELINE_ANCHOR_MAX_CHARS) {
      picked.push(baseTag);
      used += sepLen + baseLen;
    } else if (picked.length === 0) {
      const budget = Math.max(8, TIMELINE_ANCHOR_MAX_CHARS - used - sepLen);
      picked.push(truncateChars(baseTag, budget));
      used = TIMELINE_ANCHOR_MAX_CHARS;
      break;
    } else {
      break;
    }
  }
  picked.reverse();
  const body = headerPrefix ? `${headerPrefix}\n${picked.join('；')}` : picked.join('；');
  return { text: body, count: picked.length };
}

function previousChapterTail(project, chapter) {
  const prev = findChapterFile(path.join(project, '正文'), chapter - 1, '');
  const text = prev ? readText(prev) : null;
  if (!text) return { prev, tail: null };
  const nonEmpty = text.replace(/\s+$/, '').split(/\r?\n/).filter((ln) => ln.trim());
  const picked = [];
  let total = 0;
  for (let i = nonEmpty.length - 1; i >= 0; i -= 1) {
    picked.push(nonEmpty[i]);
    total += Array.from(nonEmpty[i]).length;
    if (total >= TAIL_CHARS) break;
  }
  return { prev, tail: picked.reverse().join('\n') };
}

function scopedMemoryValues(workspace) {
  const values = { genre: new Set(), workflow: new Set() };
  const state = readText(path.join(workspace, '.story', '作者记忆', '_author-memory-state.json'));
  let items = [];
  try {
    const parsed = state ? JSON.parse(state) : {};
    if (parsed && typeof parsed === 'object' && parsed.items && typeof parsed.items === 'object') {
      items = Object.values(parsed.items);
    }
  } catch {
    return values;
  }
  for (const item of items) {
    if (!item || typeof item !== 'object') continue;
    const scope = item.scope && typeof item.scope === 'object' ? item.scope : {};
    if (
      item.status === 'active' &&
      MEMORY_KINDS.includes(item.kind) &&
      Object.prototype.hasOwnProperty.call(values, scope.level) &&
      scope.value
    ) {
      values[scope.level].add(scope.value);
    }
  }
  return values;
}

function memoryStateKind(directory) {
  const text = readText(path.join(directory, '.story', '作者记忆', '_author-memory-state.json'));
  if (!text) return null;
  let document;
  try {
    document = JSON.parse(text);
  } catch {
    return null;
  }
  if (!document || typeof document !== 'object' || Array.isArray(document)) return null;
  return typeof document.book === 'string' && document.book.trim() ? 'book' : 'project';
}

function ancestors(dirPath) {
  const list = [];
  let prev = dirPath;
  let cur = path.dirname(dirPath);
  while (cur !== prev) {
    list.push(cur);
    prev = cur;
    cur = path.dirname(cur);
  }
  return list;
}

function findWorkspace(project) {
  const resolved = realOrResolve(project);
  const chain = [resolved, ...ancestors(resolved)];
  const deployed = chain.find((d) => isFile(path.join(d, '.story-deployed')));
  if (deployed) return { workspace: deployed, recognised: true };
  const parent = path.dirname(resolved);
  if (parent !== resolved && ['长篇', '短篇'].includes(path.basename(parent))) {
    return { workspace: path.dirname(parent), recognised: true };
  }
  if (memoryStateKind(resolved) === 'project' || isDir(path.join(resolved, '.story', '作者记忆', '书级'))) {
    return { workspace: resolved, recognised: true };
  }
  let home = null;
  try {
    home = realOrResolve(os.homedir());
  } catch {
    home = null;
  }
  for (const ancestor of ancestors(resolved)) {
    if (home && ancestor === home) break;
    if (
      WORKSPACE_MARKERS.some((marker) => exists(path.join(ancestor, marker))) ||
      memoryStateKind(ancestor) === 'project'
    ) {
      return { workspace: ancestor, recognised: true };
    }
  }
  return { workspace: resolved, recognised: false };
}

function genreLine(project) {
  const text = stripHtmlComments(readText(path.join(project, '设定', '题材定位.md')));
  const labels = ['题材参考包', '题材类型', '流派', '题材', '主类型', '子类型'];
  const parts = [];
  for (const label of labels) {
    const re = new RegExp(`^[ \\t]*[-*+]?[ \\t]*\\**${label}\\**[ \\t]*[：:](.*)$`, 'gm');
    let m;
    while ((m = re.exec(text)) !== null) {
      const val = m[1].trim();
      if (val && !val.includes('{') && !val.includes('｛') && !parts.includes(val)) {
        parts.push(val);
      }
    }
  }
  return parts.join(' / ');
}

function bookGenres(project) {
  return new Set(
    genreLine(project)
      .split(/[^\p{L}\p{N}]+|[丨×]+/u)
      .filter(Boolean)
      .map((w) => w.toLowerCase())
  );
}

const BL_GENRE_CARDS = new Set(['双男主.md']);
const DUAL_CHANNEL_GENRE_CARDS = new Set(['悬疑灵异.md']);
const FEMALE_GENRE_CARDS = new Set([
  '幻想言情仙侠.md', '古言宅斗重生.md', '豪门虐恋追妻.md',
  '现言脑洞快穿.md', '年代种田经商.md', '青春甜宠文娱.md',
  '女频年代军婚.md', '女频末世天灾囤货.md',
]);
const MALE_GENRE_CARDS = new Set([
  '传统玄幻仙侠.md', '玄幻脑洞反套路.md', '都市高武异能.md', '都市脑洞系统.md',
  '都市日常神豪.md', '历史架空权谋.md', '动漫男频衍生.md', '官场商战职场.md', '男频年代乡村.md',
  '末世规则科幻.md', '西幻游戏同人.md',
]);

function detectChannelAffinity(profileText, rawGenre) {
  const readerMatch = /^[ \t]*[-*+]?[ \t]*\**(?:目标读者|频道)\**[ \t]*[：:](.*)$/m.exec(profileText || '');
  const readerText = readerMatch && !readerMatch[1].includes('{') ? readerMatch[1] : '';
  const readerFemale = /女频|女生/.test(readerText);
  const readerMale = /男频|男生/.test(readerText);
  if (readerFemale && !readerMale) return 'female';
  if (readerMale && !readerFemale) return 'male';
  const raw = rawGenre || '';
  const rawFemale = /女频|幻想言情|军婚|随军|天灾囤货|空间囤货/.test(raw);
  const rawMale = /男频|传统玄幻/.test(raw);
  if (rawFemale && !rawMale) return 'female';
  if (rawMale && !rawFemale) return 'male';
  return 'neutral';
}

const STRICT_BL_ALIAS_RE = /双男主|耽美|^(?:bl|abo)$/i;
const BG_CHANNEL_CUE_RE = /言情|女频|现言|古言|男频|男女/;
const CHANNEL_EXCLUSIVE_FALLBACK_BLOCK_RE = /年代|军婚|随军|天灾囤货|空间囤货|末世|玄幻|仙侠|宅斗|宫斗|豪门|总裁|虐恋|追妻/;

function genreChannelTier(cardBasename, affinity, isStrictBl = false) {
  if (BL_GENRE_CARDS.has(cardBasename)) {
    if (isStrictBl) return 0;
    if (affinity === 'female' || affinity === 'male') return 3;
    return 2;
  }
  if (affinity === 'female') {
    if (DUAL_CHANNEL_GENRE_CARDS.has(cardBasename) || FEMALE_GENRE_CARDS.has(cardBasename)) return 1;
    if (MALE_GENRE_CARDS.has(cardBasename)) return 3;
    return 2;
  }
  if (affinity === 'male') {
    if (DUAL_CHANNEL_GENRE_CARDS.has(cardBasename) || MALE_GENRE_CARDS.has(cardBasename)) return 1;
    if (FEMALE_GENRE_CARDS.has(cardBasename)) return 3;
    return 2;
  }
  return 2;
}

const UMBRELLA_ALIASES = new Set(['幻想言情', '现代言情', '古代言情']);

function matchGenreCardsFromText(rawText, contextText = '') {
  const raw = String(rawText || '').toLowerCase().trim();
  const affinity = detectChannelAffinity(contextText || rawText || '', raw);
  const hasBgCue = affinity === 'female' || affinity === 'male' || BG_CHANNEL_CUE_RE.test(raw);
  const fallback = isFile(FALLBACK_CARD) ? [[FALLBACK_CARD, 'low']] : [];
  if (!raw || !isDir(GENRE_CARD_DIR)) return fallback;
  const rank = { high: 0, medium: 1, low: 2 };
  const spans = [];
  const cards = fs
    .readdirSync(GENRE_CARD_DIR)
    .filter((n) => n.endsWith('.md'))
    .sort()
    .map((n) => path.join(GENRE_CARD_DIR, n));
  for (const card of cards) {
    const head = (readText(card) || '').split('---');
    const meta = head.length > 2 ? head[1] : '';
    if (/^fallback:\s*true\s*$/m.test(meta)) continue;
    const genre = /^genre:\s*(.+)$/m.exec(meta);
    const aliases = /^aliases:\s*\[(.*)\]/m.exec(meta);
    const confidence = /^confidence:\s*(\w+)/m.exec(meta);
    const level = confidence ? confidence[1] : 'low';
    const baseName = genre ? genre[1].trim() : path.basename(card, '.md');
    const aliasList = aliases
      ? aliases[1].split(',').map((a) => a.trim().replace(/^['"]|['"]$/g, ''))
      : [];
    const cardBase = path.basename(card);
    const isBlCard = BL_GENRE_CARDS.has(cardBase);
    const names = new Set([baseName, ...aliasList].filter(Boolean).map((n) => n.toLowerCase()));
    for (const name of names) {
      if (isBlCard && name === '纯爱' && hasBgCue) continue;
      const isStrictBl = isBlCard && (STRICT_BL_ALIAS_RE.test(name) || (name === '纯爱' && !hasBgCue));
      let pos = 0;
      while (pos <= raw.length) {
        const idx = raw.indexOf(name, pos);
        if (idx < 0) break;
        spans.push([idx, idx + name.length, card, level, UMBRELLA_ALIASES.has(name) ? 1 : 0, isStrictBl]);
        pos = idx + name.length || idx + 1;
      }
    }
  }
  const best = new Map();
  const compareKey = (a, b) => {
    for (let i = 0; i < 5; i += 1) {
      if (a[i] !== b[i]) return a[i] - b[i];
    }
    return a[5] < b[5] ? -1 : a[5] > b[5] ? 1 : 0;
  };
  for (const [start, end, card, level, isUmbrella, isStrictBl] of spans) {
    const dominated = spans.some(([s, e, c]) => c !== card && s <= start && end <= e && e - s > end - start);
    if (dominated) continue;
    const base = path.basename(card);
    const key = [genreChannelTier(base, affinity, isStrictBl), isUmbrella, start, -(end - start), rank[level] ?? 2, base];
    if (!best.has(card) || compareKey(key, best.get(card)[0]) < 0) {
      best.set(card, [key, level]);
    }
  }
  const hits = [...best.entries()]
    .map(([card, [key, level]]) => ({ key, card, level }))
    .sort((a, b) => compareKey(a.key, b.key));
  const rawExplicitOpposite =
    (affinity === 'female' && /男频|传统玄幻/.test(raw)) ||
    (affinity === 'male' && /女频|言情/.test(raw));
  let filtered = hits.length && affinity !== 'neutral' && !rawExplicitOpposite
    ? hits.filter((h) => h.key[0] < 3)
    : hits;
  if (!filtered.length && hits.length && !CHANNEL_EXCLUSIVE_FALLBACK_BLOCK_RE.test(raw)) {
    const fallbackCandidate = hits.find((h) => !BL_GENRE_CARDS.has(path.basename(h.card)));
    if (fallbackCandidate) filtered = [fallbackCandidate];
  }
  if (filtered.length > 1 && BL_GENRE_CARDS.has(path.basename(filtered[0].card))) {
    filtered = [filtered[0], ...filtered.slice(1).filter((h) => !FEMALE_GENRE_CARDS.has(path.basename(h.card)))];
  }
  return filtered.length ? filtered.slice(0, 2).map((h) => [h.card, h.level]) : fallback;
}

function matchGenreCards(project) {
  const profileText = stripHtmlComments(readText(path.join(project, '设定', '题材定位.md')));
  return matchGenreCardsFromText(genreLine(project), profileText);
}

const CROSS_GENRE_CUE_RE = /不同题材|异题材|跨题材|不借[^，。；|\n]*文风|不读[^，。；|\n]*文风|仅借结构/;

function isPrimaryBenchmarkCrossGenre(project, primaryBench, matchedCards = null) {
  if (!project || !primaryBench) return { cross: false, reason: '' };
  const profileText = stripHtmlComments(readText(path.join(project, '设定', '题材定位.md'))) || '';
  const explicitLine = /^[ \t>]*(?:[-*+][ \t]*)?\**主对标书\**[ \t]*[：:][ \t]*(.*)$/m.exec(profileText);
  if (explicitLine && CROSS_GENRE_CUE_RE.test(explicitLine[1])) {
    return { cross: true, reason: '主对标书标明跨题材/不借文风' };
  }

  let rowGenreText = '';
  const secMatch = /^##[ \t]*对标登记[^\n]*\n([\s\S]*?)(?=^##[ \t]|$(?![\r\n]))/m.exec(profileText);
  if (secMatch) {
    let genreCol = -1;
    let sawHeader = false;
    for (const line of secMatch[1].split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed.startsWith('|')) continue;
      const cells = trimmed.replace(/^\|+|\|+$/g, '').split('|').map((c) => c.trim());
      if (!cells.length || !cells[0] || /^[-:\s]+$/.test(cells[0])) continue;
      if (!sawHeader && (cells[0] === '书名' || cells.some((c) => /强度|题材/.test(c)))) {
        sawHeader = true;
        genreCol = cells.findIndex((c) => /题材/.test(c));
        continue;
      }
      if (cells[0] === '书名' || cells[0].startsWith('{')) continue;
      const cands = benchmarkNameCandidates(cells[0]);
      if (cands.includes(primaryBench.name)) {
        const joined = cells.join(' ');
        if (CROSS_GENRE_CUE_RE.test(joined)) {
          return { cross: true, reason: '对标登记标明跨题材/不借文风' };
        }
        if (/同题材/.test(joined)) {
          return { cross: false, reason: '' };
        }
        if (genreCol >= 0 && cells[genreCol] && !/^\{.*\}$/.test(cells[genreCol])) {
          rowGenreText = cells[genreCol];
        }
        break;
      }
    }
  }

  const projCards = matchedCards || matchGenreCards(project);
  const fallbackBase = path.basename(FALLBACK_CARD);
  const projPrimary = projCards.length ? path.basename(projCards[0][0]) : null;
  if (!projPrimary || projPrimary === fallbackBase) {
    return { cross: false, reason: '' };
  }

  let benchReportText = '';
  if (primaryBench.dir) {
    benchReportText =
      readText(path.join(primaryBench.dir, '拆文报告.md')) ||
      readText(path.join(primaryBench.dir, '快速预览.md')) ||
      '';
  }
  const reportGenreMatch =
    /^[ \t]*[-*+]?[ \t]*\*{0,2}题材(?:与视角|类型)?\*{0,2}[ \t]*[：:][ \t]*(.+)$/m.exec(benchReportText) ||
    /^[ \t]*\|[ \t]*\*{0,2}题材(?:与视角|类型)?\*{0,2}[ \t]*\|[ \t]*([^|\n]+)/m.exec(benchReportText);
  const benchGenreRaw = rowGenreText || (reportGenreMatch ? reportGenreMatch[1].trim() : '');
  if (!benchGenreRaw || /^\{.*\}$/.test(benchGenreRaw)) {
    return { cross: false, reason: '' };
  }

  const benchCards = matchGenreCardsFromText(benchGenreRaw, benchReportText);
  const benchConcrete = benchCards.map(([c]) => path.basename(c)).filter((b) => b && b !== fallbackBase);
  if (!benchConcrete.length) {
    return { cross: false, reason: '' };
  }
  const projSet = new Set(projCards.map(([c]) => path.basename(c)));
  if (!benchConcrete.some((b) => projSet.has(b))) {
    return {
      cross: true,
      reason: `主对标题材（${path.basename(benchConcrete[0], '.md')}）与本书流派（${path.basename(projPrimary, '.md')}）不同`,
    };
  }
  return { cross: false, reason: '' };
}

function benchmarkSearchRoots(project) {
  const { workspace } = findWorkspace(project);
  const roots = [
    path.join(project, '对标'),
    path.join(project, '拆文库'),
    path.join(path.dirname(project), '拆文库'),
  ];
  const workspaceLibrary = path.join(workspace, '拆文库');
  if (!roots.includes(workspaceLibrary)) {
    roots.push(workspaceLibrary);
  }
  return roots;
}

function benchmarkNameCandidates(raw) {
  const full = String(raw || '')
    .replace(/[（(][^）)]*[）)]/g, '')
    .trim()
    .replace(/^《+|》+$/g, '')
    .trim();
  const candidates = [];
  if (full) candidates.push(full);
  const splitFirst = full
    .split(/[、,，/｜|]/)[0]
    .trim()
    .replace(/^《+|》+$/g, '')
    .trim();
  if (splitFirst && splitFirst !== full) candidates.push(splitFirst);
  return candidates;
}

function rawPrimaryBenchmarkValues(project) {
  const text = stripHtmlComments(readText(path.join(project, '设定', '题材定位.md')));
  const explicit = /^[ \t>]*(?:[-*+][ \t]*)?\**主对标书\**[ \t]*[：:][ \t]*(.*)$/m.exec(text);
  if (explicit) {
    const v = explicit[1].trim();
    if (/^(无|不对标|都不用|没有)/.test(v)) {
      return [];
    }
    if (v && !v.startsWith('{') && !v.startsWith('｛')) {
      return [v];
    }
  }
  const values = [];
  const secMatch = /^##[ \t]*对标登记[^\n]*\n([\s\S]*?)(?=^##[ \t]|$(?![\r\n]))/m.exec(text);
  if (secMatch) {
    let strengthCol = -1;
    let sawHeader = false;
    for (const line of secMatch[1].split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed.startsWith('|')) continue;
      const cells = trimmed.replace(/^\|+|\|+$/g, '').split('|').map((c) => c.trim());
      if (!cells.length || !cells[0] || /^[-:\s]+$/.test(cells[0])) continue;
      if (!sawHeader && (cells[0] === '书名' || cells.some((c) => /强度/.test(c)))) {
        sawHeader = true;
        strengthCol = cells.findIndex((c) => /强度/.test(c));
        continue;
      }
      if (cells[0] === '书名' || cells[0].startsWith('{')) continue;
      if (strengthCol >= 0) {
        const strength = cells[strengthCol] || '';
        if (!/^(?:主|高)/.test(strength)) continue;
      } else if (cells.length >= 3) {
        const fallbackStrength = cells[2] || '';
        if (/^(?:辅|副|参考)/.test(fallbackStrength)) continue;
      }
      values.push(cells[0]);
    }
  }
  return values;
}

function findPrimaryBenchmarkName(project) {
  const mine = ownNames(project);
  const roots = benchmarkSearchRoots(project);
  let fallbackName = null;
  for (const raw of rawPrimaryBenchmarkValues(project)) {
    const candidates = benchmarkNameCandidates(raw).filter((name) => name && !mine.has(name));
    if (!candidates.length) continue;
    for (const name of candidates) {
      if (roots.some((root) => isDir(path.join(root, name)))) {
        return name;
      }
    }
    if (!fallbackName) fallbackName = candidates[0];
  }
  return fallbackName;
}

function findPrimaryBenchmarkDir(project) {
  const mine = ownNames(project);
  const roots = benchmarkSearchRoots(project);
  for (const raw of rawPrimaryBenchmarkValues(project)) {
    const candidates = benchmarkNameCandidates(raw).filter((name) => name && !mine.has(name));
    for (const name of candidates) {
      for (const root of roots) {
        const dir = path.join(root, name);
        if (isDir(dir)) {
          const styleFile = path.join(dir, '文风.md');
          return { dir, name, file: isFile(styleFile) ? styleFile : null };
        }
      }
    }
  }
  return null;
}

function findBenchmarkStyleFile(project) {
  const hit = findPrimaryBenchmarkDir(project);
  return hit && hit.file ? { file: hit.file, name: hit.name, dir: hit.dir } : null;
}

function findSecondaryBenchmarkDirs(project, maxCount = 2) {
  const mine = ownNames(project);
  const primary = findPrimaryBenchmarkDir(project);
  const primaryName = primary ? primary.name : findPrimaryBenchmarkName(project);
  const roots = benchmarkSearchRoots(project);
  const text = stripHtmlComments(readText(path.join(project, '设定', '题材定位.md')));
  const secMatch = /^##[ \t]*对标登记[^\n]*\n([\s\S]*?)(?=^##[ \t]|$(?![\r\n]))/m.exec(text);
  if (!secMatch) return [];
  const entries = [];
  let strengthCol = -1;
  let usageCol = -1;
  let sawHeader = false;
  for (const line of secMatch[1].split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed.startsWith('|')) continue;
    const cells = trimmed.replace(/^\|+|\|+$/g, '').split('|').map((c) => c.trim());
    if (!cells.length || !cells[0] || /^[-:\s]+$/.test(cells[0])) continue;
    if (!sawHeader && (cells[0] === '书名' || cells.some((c) => /强度/.test(c)))) {
      sawHeader = true;
      strengthCol = cells.findIndex((c) => /强度/.test(c));
      usageCol = cells.findIndex((c) => /用途/.test(c));
      continue;
    }
    if (cells[0] === '书名' || cells[0].startsWith('{')) continue;
    const strength = strengthCol >= 0 ? (cells[strengthCol] || '') : (cells[2] || '');
    if (!/^(?:辅|副|参考)/.test(strength)) continue;
    const rank = /^(?:辅|副)/.test(strength) ? 0 : 1;
    const usage = usageCol >= 0 ? (cells[usageCol] || '') : (cells[3] || '');
    entries.push({ raw: cells[0], strength, usage, rank });
  }
  entries.sort((a, b) => a.rank - b.rank);
  const found = [];
  const seen = new Set();
  for (const item of entries) {
    if (found.length >= maxCount) break;
    const candidates = benchmarkNameCandidates(item.raw).filter(
      (name) => name && !mine.has(name) && name !== primaryName && !seen.has(name)
    );
    for (const name of candidates) {
      let matchedDir = null;
      for (const root of roots) {
        const dir = path.join(root, name);
        if (isDir(dir)) {
          matchedDir = dir;
          break;
        }
      }
      if (matchedDir) {
        seen.add(name);
        // 严守 benchmark-recall.md 第三节：副对标绝不暴露文风路径
        found.push({ dir: matchedDir, name, strength: item.strength, usage: item.usage });
        break;
      }
    }
  }
  return found;
}

function splitPipeRow(line) {
  const trimmed = String(line || '').trim().replace(/^\|+|\|+$/g, '');
  const cells = [];
  let cur = '';
  for (let i = 0; i < trimmed.length; i += 1) {
    if (trimmed[i] === '\\' && trimmed[i + 1] === '|') {
      cur += '|';
      i += 1;
    } else if (trimmed[i] === '|') {
      cells.push(cur.trim());
      cur = '';
    } else {
      cur += trimmed[i];
    }
  }
  cells.push(cur.trim());
  return cells;
}

function parseMarkdownTables(text) {
  if (!text) return [];
  const lines = String(text).split(/\r?\n/);
  const result = [];
  let inFence = false;
  let i = 0;
  while (i < lines.length - 1) {
    const line = lines[i].trim();
    if (/^```/.test(line)) {
      inFence = !inFence;
      i += 1;
      continue;
    }
    const sep = lines[i + 1].trim();
    if (!inFence && line.startsWith('|') && sep.includes('|') && sep.includes('-') && /^[\s:|-]+$/.test(sep)) {
      const header = splitPipeRow(line);
      const rows = [];
      let j = i + 2;
      while (j < lines.length && lines[j].trim().startsWith('|')) {
        rows.push(splitPipeRow(lines[j]));
        j += 1;
      }
      result.push({ header, rows });
      i = j;
    } else {
      i += 1;
    }
  }
  return result;
}

function extractMarkdownSection(text, headingRe) {
  if (!text) return '';
  const lines = text.split(/\r?\n/);
  let start = -1;
  let level = 2;
  for (let i = 0; i < lines.length; i += 1) {
    const m = /^(#{1,4})\s+(.+)$/.exec(lines[i]);
    if (m && headingRe.test(m[2].trim())) {
      start = i + 1;
      level = m[1].length;
      break;
    }
  }
  if (start < 0) return '';
  const out = [];
  for (let i = start; i < lines.length; i += 1) {
    const m = /^(#{1,4})\s+/.exec(lines[i]);
    if (m && m[1].length <= level) break;
    out.push(lines[i]);
  }
  return out.join('\n').trim();
}

function trimCap(text, maxChars) {
  const arr = Array.from(String(text || '').trim());
  if (arr.length <= maxChars) return arr.join('');
  return `${arr.slice(0, maxChars).join('').replace(/[，。；、\s]+$/, '')}……`;
}

function cleanBulletLines(block, maxItems = 4) {
  if (!block) return [];
  return block
    .split(/\r?\n/)
    .map((ln) => ln.trim())
    .filter((ln) => ln && !ln.startsWith('>') && !ln.startsWith('<!--') && !/^\s*[-*+]?\s*\{.*\}\s*$/.test(ln) && !/^(?:无|暂无|可空)$/.test(ln.replace(/^[-*+\d.)、\s]+/, '')))
    .slice(0, maxItems);
}

const TONE_CLUSTERS = [
  ['压抑', '憋屈', '受辱', '委屈', '绝望', '低谷', '绝境', '羞辱', '冷待', '屈辱'],
  ['爽', '打脸', '反杀', '解气', '反转', '翻盘', '碾压', '震慑', '亮牌', '清算', '破局', '打穿'],
  ['紧张', '危机', '悬念', '诡异', '对峙', '迫近', '惊悚', '凶险', '卡点', '追杀', '潜伏', '紧迫'],
  ['轻松', '日常', '搞笑', '烟火', '换气', '嘴贫', '吐槽', '松弛', '诙谐', '沙雕', '调剂'],
  ['甜', '心动', '拉扯', '暧昧', '护短', '温馨', '偏爱', '高糖', '苏感', '告白', '独宠'],
  ['悲伤', '心碎', '遗憾', '克制', '虐', '追悔', '火葬场', '意难平', '心死', '迟来'],
  ['热血', '拼搏', '突破', '升级', '越级', '争锋', '蓄力', '破限', '大比', '实战'],
];

function scoreOverlap(text, hint) {
  if (!text || !hint) return 0;
  const hay = String(text).toLowerCase();
  const hintLower = String(hint).toLowerCase();
  const rawTokens = [...new Set(hintLower.split(/[\s/／、,，+＋|｜:：→\-—（）()【】\[\]。！？!?"'“”‘’]+/).filter((t) => t.length >= 2))];
  let score = 0;
  const seenBigrams = new Set();
  for (const tok of rawTokens) {
    if (hay.includes(tok)) score += 3;
    if (/^[\u4e00-\u9fff]{3,}$/.test(tok)) {
      const limit = Math.min(tok.length - 1, 6);
      for (let i = 0; i < limit; i += 1) {
        const sub = tok.slice(i, i + 2);
        if (seenBigrams.has(sub)) continue;
        seenBigrams.add(sub);
        if (hay.includes(sub)) score += 1;
      }
    }
  }
  for (const cluster of TONE_CLUSTERS) {
    const inHint = cluster.some((w) => hintLower.includes(w));
    if (inHint && cluster.some((w) => hay.includes(w))) {
      score += 2;
    }
  }
  return score;
}

function extractBenchmarkStyleMetrics(styleText) {
  if (!styleText) return null;
  const sec = extractMarkdownSection(styleText, /^(?:竖屏网感量化指标|量化文风指标|节奏量化指标)/);
  if (!sec) return null;
  const cleanVal = (raw) =>
    String(raw || '')
      .replace(/\*\*/g, '')
      .replace(/[（(][^（）()]{0,120}(?:实测|断行习惯|附\s*1[–-]2|无索引)[^（）()]*[）)]/g, '')
      .replace(/\s+/g, ' ')
      .replace(/[；。;\s]+$/, '')
      .trim();
  const isUsable = (v) => Boolean(v) && !/\{[A-Z0-9_]+\}/.test(v) && !/^样本不足/.test(v);
  let para = '';
  let dlg = '';
  let punct = '';
  let title = '';
  for (const rawLine of sec.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!/^[-*+]/.test(line)) continue;
    const body = line.replace(/^[-*+\s]+/, '').replace(/\*\*/g, '').trim();
    if (/^依据[：:]/.test(body)) continue;
    const mPara = /^段落与断行[：:]\s*(.+)$/.exec(body);
    if (mPara) {
      const v = cleanVal(mPara[1]);
      if (isUsable(v)) para = v;
      continue;
    }
    const mDlg = /^对话与视角[：:]\s*(.+)$/.exec(body);
    if (mDlg) {
      const v = cleanVal(mDlg[1]);
      if (isUsable(v)) dlg = v;
      continue;
    }
    const mPunct = /^情绪标点与口语[：:]\s*(.+)$/.exec(body);
    if (mPunct) {
      const v = cleanVal(mPunct[1]);
      if (isUsable(v)) punct = v;
      continue;
    }
    const mTitle = /^章名风格基线[：:]\s*(.+)$/.exec(body);
    if (mTitle) {
      const v = cleanVal(mTitle[1]);
      if (isUsable(v) && !/样本不足/.test(v)) title = v;
    }
  }
  const tableProseBits = [];
  for (const { rows } of parseMarkdownTables(sec)) {
    for (const r of rows) {
      if (r.length < 2) continue;
      const key = String(r[0] || '').replace(/\*\*/g, '').trim();
      const val = cleanVal(r[1]);
      if (!key || !isUsable(val)) continue;
      if (/^章名风格基线/.test(key)) {
        if (!title && !/样本不足/.test(val)) {
          title = `${key.replace(/[（(][^）)]*[）)]/g, '')}：${val}`.replace(/^章名风格基线：/, '');
        }
        continue;
      }
      if (/段长|≤30|≤50|>60|>80|单句成段|对话|对白|！\+？|破折号|分号|省略号/.test(key)) {
        const shortKey = key
          .replace(/字段占比|字段/, '段')
          .replace(/（\/万字）|（\/千字）/g, '')
          .replace(/人称估计\s*\/\s*/, '人称/')
          .replace(/\s*\/\s*/g, '/')
          .trim();
        tableProseBits.push(`${shortKey} ${val}`);
      }
    }
  }
  const bulletProseBits = [para, dlg, punct].filter(Boolean);
  const proseBits = bulletProseBits.length ? bulletProseBits : tableProseBits;
  const proseSummary = proseBits.length ? trimCap(proseBits.join('；'), 260) : null;
  const titleBaseline = title ? trimCap(title, 120) : null;
  if (!proseSummary && !titleBaseline) return null;
  return { proseSummary, titleBaseline };
}

function extractBenchmarkEmotionAlternation(styleText) {
  if (!styleText) return null;
  const sec = extractMarkdownSection(styleText, /^情绪交替模式/);
  if (!sec) return null;
  const cleanOne = (l) =>
    l
      .replace(/^[-*+\d.)、\s]+/, '')
      .replace(/\*\*/g, '')
      .replace(/[（(]\s*依据[：:][^）)]*[）)]/g, '')
      .replace(/[；。;\s]+$/, '')
      .trim();
  let intra = '';
  let cross = '';
  for (const raw of cleanBulletLines(sec, 6)) {
    if (/^[-*+]?\s*依据[：:]/.test(raw)) continue;
    const body = cleanOne(raw);
    if (!body || /\{[^}]+\}/.test(body)) continue;
    if (/^章内切换[：:]/.test(body)) intra = body.replace(/^章内切换[：:]\s*/, '').trim();
    else if (/^跨章周期[：:]/.test(body)) cross = body.replace(/^跨章周期[：:]\s*/, '').trim();
  }
  if (!intra && !cross) return null;
  return { intra: intra ? trimCap(intra, 130) : '', cross: cross ? trimCap(cross, 150) : '' };
}

function isQuoteCellPlaceholder(val) {
  const t = String(val || '').trim();
  if (!t) return true;
  if (PLACEHOLDER_RE.test(t)) return true;
  if (/^\{[^}]*\}$/.test(t)) return true;
  if (/^(?:\[(?:待补充|待填写|待补全|待完善|待填|示例|TODO|TBD)\]|(?:待填|待补|示例|TODO|TBD)|[-—–]+)$/i.test(t)) {
    return true;
  }
  return false;
}

function extractBenchmarkGoldenQuotes(styleText, outlineToneHint = '', options = {}) {
  if (!styleText) return [];
  const maxItems = Number.isInteger(options.maxItems) && options.maxItems > 0 ? options.maxItems : 3;
  const chapter = Number.isInteger(options.chapter) ? options.chapter : null;
  const sec = extractMarkdownSection(styleText, /^(?:好句与出彩台词|金句与读者共鸣语料)(?:\s|$|（|\()/);
  if (!sec) return [];
  const items = [];
  for (const { header, rows } of parseMarkdownTables(sec)) {
    if (header.length < 2) continue;
    const pick = (re, fb) => {
      const idx = header.findIndex((h) => re.test(h));
      return idx >= 0 ? idx : fb;
    };
    const tagIdx = pick(/用在什么场景|场景|标签/, 0);
    const quoteIdx = pick(/原文好句|金句|原文/, 1);
    const mechIdx = pick(/为什么抓人|共鸣|爽点|触发|机制|效果/, 2);
    const tplIdx = pick(/怎么化用|句式|模板|迁移/, 3);
    for (const r of rows) {
      if (r.length < 2) continue;
      const quote = String(r[quoteIdx] || '').replace(/\*\*/g, '').trim();
      if (!quote || isQuoteCellPlaceholder(quote)) continue;
      const val = (idx) => {
        if (idx < 0 || idx >= r.length) return '';
        const v = String(r[idx] || '').replace(/\*\*/g, '').trim();
        return isQuoteCellPlaceholder(v) ? '' : v;
      };
      const tag = val(tagIdx) || '高潮亮牌';
      const mechanism = val(mechIdx);
      const template = val(tplIdx);
      let score = outlineToneHint ? scoreOverlap(`${tag} ${quote} ${mechanism} ${template}`, outlineToneHint) : 0;
      if (chapter !== null && chapter <= 3 && /开篇|钩子/.test(tag)) score += 3;
      items.push({ tag, quote, mechanism, template, score, _idx: items.length });
    }
  }
  if (!items.length) return [];
  items.sort((a, b) => (b.score - a.score) || (a._idx - b._idx));
  return items.slice(0, maxItems).map(({ _idx, ...rest }) => rest);
}

function extractBenchmarkGuardrails(benchDir, styleText, outlineToneHint = '', options = {}) {
  const compact = options.compact !== false;
  const parts = [];
  const styleMetrics = extractBenchmarkStyleMetrics(styleText);
  if (styleMetrics && styleMetrics.proseSummary) {
    parts.push(trimCap(`对标节奏参考：${styleMetrics.proseSummary}`, compact ? 145 : 260));
  }
  let avoidBlock = extractMarkdownSection(styleText, /^不建议模仿/);
  if (!avoidBlock && benchDir) {
    const reportText =
      readText(path.join(benchDir, '拆文报告.md')) || readText(path.join(benchDir, '快速预览.md'));
    avoidBlock = extractMarkdownSection(reportText, /^不建议模仿/);
  }
  const cleanOne = (l) => l.replace(/^[-*+\d.)、\s]+/, '').replace(/\*\*/g, '').replace(/[；。;]+$/, '').trim();
  const avoidLines = cleanBulletLines(avoidBlock, compact ? 2 : 3).map(cleanOne).filter(Boolean);
  if (avoidLines.length) {
    parts.push(trimCap(`不建议模仿：${avoidLines.join('；')}`, compact ? 130 : 220));
  }
  const suggestBlock = extractMarkdownSection(styleText, /^分层模仿建议/);
  const suggestLines = cleanBulletLines(suggestBlock, compact ? 2 : 3)
    .filter((l) => /基础层|适配层|进阶层/.test(l))
    .map((l) => (compact ? trimCap(cleanOne(l), 65) : cleanOne(l)))
    .filter(Boolean);
  if (suggestLines.length) {
    parts.push(trimCap(`分层模仿：${suggestLines.join('；')}`, compact ? 140 : 260));
  }
  const dialogueBlock = extractMarkdownSection(styleText, /^对白推拉与打脸反应模式/);
  const dialogueLines = cleanBulletLines(dialogueBlock, 6)
    .filter((l) => !/^[-*+]?\s*依据[：:]/.test(l))
    .map(cleanOne)
    .filter(Boolean)
    .slice(0, compact ? 2 : 3);
  if (dialogueLines.length) {
    parts.push(trimCap(`对白与反应：${dialogueLines.join('；')}`, compact ? 145 : 310));
  }
  if (!compact) {
    const emotionAlt = extractBenchmarkEmotionAlternation(styleText);
    if (emotionAlt && emotionAlt.intra) {
      parts.push(trimCap(`章内情绪切换：${emotionAlt.intra}`, 150));
    }
  }
  // 「常用场景写法」优先，同时兼容旧版「高网感技法公式卡」与「可借鉴技巧」
  const formulaBlock = extractMarkdownSection(styleText, /^(?:常用场景写法|高网感技法公式卡)/);
  let techText = '';
  if (formulaBlock) {
    const formulaRows = [];
    for (const { header, rows } of parseMarkdownTables(formulaBlock)) {
      if (header.length >= 2 && /场景/.test(header[0])) {
        for (const r of rows) {
          if (r.length >= 2 && r[0] && r[1] && !/^\{.*\}$/.test(r[0])) {
            const line = `[${r[0]}] ${r[1]}${!compact && r[3] ? `（注意：${r[3]}）` : ''}`;
            formulaRows.push({ line, score: scoreOverlap(r.join(' '), outlineToneHint) });
          }
        }
      }
    }
    if (formulaRows.length) {
      formulaRows.sort((a, b) => b.score - a.score);
      techText = formulaRows.slice(0, compact ? 1 : 2).map((x) => x.line).join('；');
    }
  }
  if (!techText) {
    const legacyTech = extractMarkdownSection(styleText, /^可借鉴技巧/);
    const legacyLines = cleanBulletLines(legacyTech, compact ? 1 : 2).map(cleanOne).filter(Boolean);
    if (legacyLines.length) {
      techText = legacyLines.join('；');
    }
  }
  if (techText) {
    parts.push(trimCap(`常用写法：${techText}`, compact ? 115 : 220));
  }
  const joined = parts.join('\n').trim();
  return joined || null;
}

function pickEmField(body, label) {
  const mTable = new RegExp(`^\\|\\s*\\*{0,2}${escapeRegExp(label)}\\*{0,2}\\s*\\|\\s*([^|\\n]+)`, 'm').exec(body);
  if (mTable && !/^\{.*\}$/.test(mTable[1].trim())) return mTable[1].trim();
  const lines = body.split(/\r?\n/);
  const listRe = new RegExp(`^([ \\t]*)[-*+]\\s*\\*{0,2}${escapeRegExp(label)}\\*{0,2}\\s*[：:]\\s*(.*)$`);
  for (let i = 0; i < lines.length; i += 1) {
    const m = listRe.exec(lines[i]);
    if (!m) continue;
    const baseIndent = m[1].length;
    const inline = m[2].trim();
    const collected = [];
    if (inline && !/^\{.*\}$/.test(inline)) collected.push(inline);
    for (let j = i + 1; j < lines.length; j += 1) {
      const nxt = lines[j];
      if (!nxt.trim()) break;
      if (/^#{1,4}\s+/.test(nxt) || /^\|/.test(nxt.trim())) break;
      const bm = /^([ \t]*)[-*+]\s+(.*)$/.exec(nxt);
      if (bm && bm[1].length <= baseIndent) break;
      const val = (bm ? bm[2] : nxt.trim()).trim();
      if (val && !/^\{.*\}$/.test(val)) collected.push(val);
    }
    if (collected.length) return collected.join('；');
  }
  return '';
}

function isSceneProgressionPlaceholder(val) {
  const t = String(val || '').trim();
  if (!t) return true;
  if (PLACEHOLDER_RE.test(t)) return true;
  if (/\{[^}]+\}/.test(t)) return true;
  if (/^(?:\[(?:待补充|待填写|待补全|待完善|待填|示例|TODO|TBD)\]|(?:待填|待补|示例|TODO|TBD)|[-—–]+)$/i.test(t)) {
    return true;
  }
  return false;
}

function extractBenchmarkSceneProgression(benchmarkDir, options = {}) {
  if (!benchmarkDir) return [];
  const opts = typeof options === 'string' ? { outlineHint: options } : (options || {});
  const outlineHint = String(opts.outlineHint || opts.hint || '');
  const maxItems =
    Number.isInteger(opts.maxItems) && opts.maxItems > 0
      ? opts.maxItems
      : Number.isInteger(opts.limit) && opts.limit > 0
        ? opts.limit
        : null;
  const rhPath = path.join(benchmarkDir, '剧情', '节奏.md');
  const rhText = readText(rhPath);
  if (!rhText) return [];
  const spSec = extractMarkdownSection(rhText, /^核心场面信息展开(?:\s|$|（|\()/);
  if (!spSec) return [];
  const items = [];
  for (const { header, rows } of parseMarkdownTables(spSec)) {
    if (header.length < 5) continue;
    for (const r of rows) {
      if (r.length < 5) continue;
      const cells = r.slice(0, 5).map((c) => String(c || '').trim());
      if (cells.some((c) => isSceneProgressionPlaceholder(c))) continue;
      const [scene, cue, misread, pressure, reveal] = cells;
      const summary = `苗头：${cue} → 误判/初步反应：${misread} → 加压/阻滞：${pressure} → 掀牌与二次反应：${reveal}`;
      const score = outlineHint ? scoreOverlap(cells.join(' '), outlineHint) : 0;
      items.push({ scene, cue, misread, pressure, reveal, summary, score, _idx: items.length });
    }
  }
  if (!items.length) return [];
  items.sort((a, b) => (b.score - a.score) || (a._idx - b._idx));
  const cleaned = items.map(({ _idx, ...rest }) => rest);
  return maxItems ? cleaned.slice(0, maxItems) : cleaned;
}

function extractBenchmarkPlotRecall(benchDir, chapter, outlineHint, options = {}) {
  if (!benchDir) return null;
  const out = [];
  const tags = [];
  const linkedRhythmIds = new Set();

  const emPath = path.join(benchDir, '剧情', '情绪模块.md');
  const emText = readText(emPath);
  if (emText) {
    const cards = [];
    const lines = emText.split(/\r?\n/);
    let cur = null;
    for (const ln of lines) {
      const hm = /^###\s+(EM-\d+[^\n]*)$/.exec(ln.trim());
      if (hm) {
        if (cur) cards.push(cur);
        cur = { title: hm[1].trim(), lines: [] };
        continue;
      }
      if (cur && /^#{1,2}\s+/.test(ln.trim())) {
        cards.push(cur);
        cur = null;
        continue;
      }
      if (cur) cur.lines.push(ln);
    }
    if (cur) cards.push(cur);
    if (cards.length) {
      const start = (Math.max(1, Number(chapter) || 1) - 1) % cards.length;
      const ranked = cards
        .map((c, idx) => ({ c, score: scoreOverlap(`${c.title}\n${c.lines.join('\n')}`, outlineHint), rot: (idx - start + cards.length) % cards.length }))
        .sort((a, b) => (b.score - a.score) || (a.rot - b.rot));
      const best = ranked[0].c;
      const body = best.lines.join('\n');
      const linked = pickEmField(body, '关联节奏');
      if (linked) {
        for (const m of linked.matchAll(/\b(?:RH|TR)-\d+\b/g)) {
          linkedRhythmIds.add(m[0]);
        }
      }
      const fields = [
        ['想看', pickEmField(body, '读者想看什么')],
        ['情绪链', pickEmField(body, '情绪链')],
        ['戏剧单元', pickEmField(body, '戏剧单元')],
        ['可替换', pickEmField(body, '可替换项')],
        ['禁照搬', pickEmField(body, '不可照搬')],
      ]
        .filter(([, v]) => v)
        .map(([k, v]) => `${k}：${v}`);
      if (fields.length) {
        out.push(`  情绪模块（${best.title}）：${trimCap(fields.join('｜'), 310)}`);
        tags.push(best.title.split(/\s+/)[0]);
      }
    }
  }

  const rhPath = path.join(benchDir, '剧情', '节奏.md');
  const rhText = readText(rhPath);
  if (rhText) {
    const rhRows = [];
    const trRows = [];
    for (const ln of rhText.split(/\r?\n/)) {
      const mRh = /^\|\s*(RH-\d+)\s*\|([^|\n]+)\|([^|\n]+)\|([^|\n]+)\|([^|\n]+)\|([^|\n]+)/.exec(ln.trim());
      if (mRh) {
        rhRows.push({
          id: mRh[1].trim(),
          summary: `铺垫：${mRh[3].trim()} → 释放：${mRh[4].trim()} → 反应：${mRh[5].trim()} → 衔接：${mRh[6].trim()}`,
        });
        continue;
      }
      const mTr = /^\|\s*(TR-\d+)\s*\|([^|\n]+)\|([^|\n]+)\|([^|\n]+)\|([^|\n]+)\|([^|\n]+)\|([^|\n]+)/.exec(ln.trim());
      if (mTr) {
        trRows.push({
          id: mTr[1].trim(),
          summary: `触发：${mTr[3].trim()}｜情绪：${mTr[4].trim()}｜爆发：${mTr[5].trim()}｜余波：${mTr[6].trim()}｜复现：${mTr[7].trim()}`,
        });
      }
    }
    if (rhRows.length) {
      const start = (Math.max(1, Number(chapter) || 1) - 1) % rhRows.length;
      const ranked = rhRows
        .map((r, idx) => ({
          r,
          score: scoreOverlap(r.summary, outlineHint) + (linkedRhythmIds.has(r.id) ? 5 : 0),
          rot: (idx - start + rhRows.length) % rhRows.length,
        }))
        .sort((a, b) => (b.score - a.score) || (a.rot - b.rot));
      const best = ranked[0].r;
      out.push(`  节奏循环（${best.id}）：${trimCap(best.summary, 160)}`);
      tags.push(best.id);
    }
    if (trRows.length) {
      const rankedTr = trRows
        .map((r, idx) => ({
          r,
          score: scoreOverlap(r.summary, outlineHint) + (linkedRhythmIds.has(r.id) ? 5 : 0),
          idx,
        }))
        .sort((a, b) => (b.score - a.score) || (a.idx - b.idx));
      if (rankedTr[0].score > 0 || trRows.length <= 2) {
        const bestTr = rankedTr[0].r;
        out.push(`  情绪触动（${bestTr.id}）：${trimCap(bestTr.summary, 160)}`);
        tags.push(bestTr.id);
      }
    }
    // 关键信息推进表（信息差推进例，对齐 benchmark-recall.md rhythm_reference 口径）
    const infoSec = extractMarkdownSection(rhText, /^关键信息推进表/);
    if (infoSec) {
      const infoRows = [];
      for (const { header, rows } of parseMarkdownTables(infoSec)) {
        if (header.length >= 6 && /关键信息/.test(header[1] || '')) {
          for (const r of rows) {
            if (r.length >= 6 && r[1] && !/^\{.*\}$/.test(r[1])) {
              const gapStr = r[3] && r[3] !== '无' ? `（信息差：${r[3]}）` : '';
              const summary = `${r[1]}${gapStr} → 扩写：${r[2]} → 功能：${r[4]} → 效果：${r[5]}`;
              infoRows.push({ summary, score: scoreOverlap(r.join(' '), outlineHint) });
            }
          }
        }
      }
      if (infoRows.length) {
        infoRows.sort((a, b) => b.score - a.score);
        if (infoRows[0].score > 0) {
          out.push(`  信息推进参考：${trimCap(infoRows[0].summary, 160)}`);
          tags.push('信息推进');
        }
      }
    }
    if (!options || options.includeSceneProgression !== false) {
      const sceneRows = extractBenchmarkSceneProgression(benchDir, { outlineHint, maxItems: 1 });
      if (sceneRows.length) {
        const bestScene = sceneRows[0];
        out.push(`  核心场面信息展开（${bestScene.scene}）：${trimCap(bestScene.summary, 240)}`);
        tags.push('核心场面展开');
      }
    }
  }
  return out.length ? { text: out.join('\n'), tags } : null;
}

function extractSecondaryBenchmarkHints(project, chapter, outlineHint) {
  const secondaries = findSecondaryBenchmarkDirs(project, 2);
  if (!secondaries.length) return null;
  const lines = [];
  for (const sec of secondaries) {
    const rec = extractBenchmarkPlotRecall(sec.dir, chapter, outlineHint);
    if (rec && rec.text) {
      const firstLine = rec.text.split('\n')[0].trim();
      lines.push(`  副对标「${sec.name}」（${sec.strength}·只借结构不借文风）：${trimCap(firstLine, 160)}`);
    } else if (sec.usage) {
      lines.push(`  副对标「${sec.name}」（${sec.strength}·只借结构不借文风）：${trimCap(sec.usage, 100)}`);
    }
  }
  return lines.length ? lines.join('\n') : null;
}

function extractGoldenChapterBenchmark(benchDir, chapter) {
  if (!benchDir || chapter > 3) return null;
  const candidates = [
    path.join(benchDir, '章节', `第${chapter}章_深度拆解.md`),
    path.join(benchDir, '章节', '第1章_深度拆解.md'),
  ];
  let deepText = null;
  let usedChapter = chapter;
  for (let i = 0; i < candidates.length; i += 1) {
    const t = readText(candidates[i]);
    if (t && substantive(t)) {
      deepText = t;
      usedChapter = i === 0 ? chapter : 1;
      break;
    }
  }
  if (!deepText) return null;
  const grabAny = (labels, allowFollowingTable = false) => {
    for (const label of labels) {
      const m = new RegExp(`\\*{2}${escapeRegExp(label)}\\*{2}[^：:\\n]*[：:][ \\t]*([^\\n]*)`).exec(deepText);
      if (!m) continue;
      let val = m[1]
        .split(/\s*[｜|]\s*\*{2}[^*\n]+\*{2}[ \t]*[：:]/)[0]
        .replace(/\*\*/g, '')
        .trim();
      if (val && !val.startsWith('|') && !/^\{.*\}$/.test(val)) return val;
      if (allowFollowingTable) {
        const tail = deepText.slice(m.index + m[0].length).replace(/^\r?\n/, '');
        const tableLines = [];
        for (const ln of tail.split(/\r?\n/)) {
          if (/^\s*\|/.test(ln)) tableLines.push(ln);
          else if (tableLines.length) break;
          else if (ln.trim()) break;
        }
        if (tableLines.length >= 3) {
          const parsed = parseMarkdownTables(tableLines.join('\n'));
          if (parsed.length && parsed[0].rows.length) {
            const summary = parsed[0].rows
              .slice(0, 3)
              .map((r) => {
                const c0 = (r[0] || '').trim();
                const c1 = (r[1] || '').trim();
                const c2 = (r[2] || '').trim();
                if (c0 && c1 && c2) return `${c0}（${c1}：${c2}）`;
                return [c0, c1, c2].filter(Boolean).join('·');
              })
              .filter((s) => s && !/^\{.*\}$/.test(s))
              .join(' → ');
            if (summary) return summary;
          }
        }
      }
    }
    return '';
  };
  let items = [
    ['开篇钩子', grabAny(['开篇钩子', '开篇切口', '开篇'])],
    ['爽点/推进', grabAny(['爽点分析', '爽点与推进', '虐压三连拍', '核心爽点', '冲突与节奏'])],
    ['反应层', grabAny(['反应层拆解', '反应层'], true)],
    ['章尾钩子', grabAny(['章尾钩子', '章末钩子', '结尾钩子'])],
    ['可借鉴/伏笔', grabAny(['可借鉴要素', '信息与伏笔', '可借鉴点'])],
  ].filter(([, v]) => v);
  if (items.length < 2) {
    items = [];
    for (const m of deepText.matchAll(/^[-*+]\s*\*{2}([^*\n]{2,14})\*{2}[：:]\s*([^\n]+)$/gm)) {
      const val = m[2].trim();
      if (val && !/^\{.*\}$/.test(val)) items.push([m[1].trim(), val]);
      if (items.length >= 4) break;
    }
  }
  if (!items.length) return null;
  const body = items.map(([k, v]) => `- ${k}：${trimCap(v, 65)}`).join('\n');
  return { chapter: usedChapter, text: trimCap(body, 300) };
}

function scoreSliceForGenre(title, body, genreHint) {
  if (!genreHint) return 0;
  const hint = String(genreHint).toLowerCase();
  const titleLower = title.toLowerCase();
  const text = `${title}\n${body.slice(0, 160)}`.toLowerCase();
  let score = 0;
  // 通用分词 + 双字滑动子词匹配（标题权重 3x，严禁单案硬编码窄词）
  const tokens = [...new Set(hint.split(/[\s/／、,，+＋|｜:：（）()【】\[\]]+/).filter((t) => t.length >= 2))];
  const subTokens = new Set();
  for (const tok of tokens) {
    if (titleLower.includes(tok)) score += 6;
    else if (text.includes(tok)) score += 2;
    if (/^[\u4e00-\u9fff]{3,}$/.test(tok)) {
      const limit = Math.min(tok.length - 1, 6);
      for (let i = 0; i < limit; i += 1) {
        subTokens.add(tok.slice(i, i + 2));
      }
    }
  }
  for (const sub of subTokens) {
    if (tokens.includes(sub)) continue;
    if (titleLower.includes(sub)) score += 3;
    else if (text.includes(sub)) score += 1;
  }
  // 唯一跨全题材通用极性检查：无CP 书避开纯恋爱互动切片
  if (/无cp|无感情线/.test(hint)) {
    if (/恋爱|暧昧|甜宠|告白|吻|婚/.test(titleLower)) score -= 6;
  }
  return score;
}

function stripLeadingYamlFrontmatter(text) {
  const src = String(text || '').replace(/^\ufeff/, '').replace(/\r\n/g, '\n');
  if (!src.startsWith('---\n')) return src;
  const end = src.indexOf('\n---\n', 4);
  if (end === -1) return src;
  return src.slice(end + 5);
}

/**
 * 按 5 段标准题材包结构（## 1. 故事线设计 … ## 5. 案例片段）精准切片：
 * - 保留 YAML 后的 # 标题与 > 导语，以及编号在 wantedNums 中的 ## 节；
 * - 若遇非标准/旧自定义包（不含 `## 1. 故事线设计`），优雅回退全文（sliced: false）。
 */
function sliceGenrePack(rawText, wantedNums = [1, 2, 3], options = {}) {
  const src = String(rawText || '').replace(/^\ufeff/, '').replace(/\r\n/g, '\n');
  const includeHeader = options.includeHeader !== false;
  const body = stripLeadingYamlFrontmatter(src);
  const lines = body.split('\n');
  let fence = null;
  const h2Marks = [];
  for (let i = 0; i < lines.length; i += 1) {
    const ln = lines[i];
    const mFence = /^\s{0,3}(`{3,}|~{3,})/.exec(ln);
    if (mFence) {
      if (fence === null) fence = mFence[1];
      else if (mFence[1][0] === fence[0] && mFence[1].length >= fence.length) fence = null;
      continue;
    }
    if (fence) continue;
    const mH2 = /^##\s+(.*\S)\s*$/.exec(ln);
    if (mH2) {
      const title = mH2[1].trim();
      const mNum = /^(\d+)\.\s*(.*)$/.exec(title);
      h2Marks.push({ index: i, title, num: mNum ? Number(mNum[1]) : null });
    }
  }
  const isStandardV5 = h2Marks.some((h) => /^1\.\s*故事线设计$/.test(h.title));
  if (!isStandardV5) {
    return { text: src, sliced: false };
  }
  const wanted = new Set(wantedNums);
  const parts = [];
  if (includeHeader && h2Marks.length) {
    const preamble = lines.slice(0, h2Marks[0].index).join('\n').trim();
    if (preamble) parts.push(preamble);
  }
  for (let idx = 0; idx < h2Marks.length; idx += 1) {
    const mark = h2Marks[idx];
    if (!wanted.has(mark.num)) continue;
    const end = idx + 1 < h2Marks.length ? h2Marks[idx + 1].index : lines.length;
    const chunk = lines.slice(mark.index, end).join('\n').trim();
    if (chunk) parts.push(chunk);
  }
  if (!parts.length) {
    return { text: src, sliced: false };
  }
  return { text: parts.join('\n\n'), sliced: true };
}

function extractGenreProseTechniques(rawText) {
  const res = sliceGenrePack(rawText, [4], { includeHeader: false });
  if (!res.sliced) return null;
  const lines = res.text.split('\n');
  const body = /^##\s+4\.\s*正文技巧/.test(lines[0] || '') ? lines.slice(1).join('\n').trim() : res.text.trim();
  return body || null;
}

function collectProseSlices(text, { allowUnheadedFence = true } = {}) {
  if (!text) return [];
  const lines = text.split('\n');
  const slices = [];
  let i = 0;
  while (i < lines.length) {
    const h = /^###\s+(.+)$/.exec(lines[i]);
    if (h && /(?:切片|片段|原文|锚点)/.test(h[1])) {
      const title = h[1].trim();
      let j = i + 1;
      const fencedLines = [];
      const plainLines = [];
      let inFence = false;
      let sawFence = false;
      while (j < lines.length && (inFence || !/^#{1,3}\s+/.test(lines[j]))) {
        const ln = lines[j];
        if (/^\s*```/.test(ln)) {
          inFence = !inFence;
          sawFence = true;
          j += 1;
          continue;
        }
        if (inFence) {
          fencedLines.push(ln);
        } else if (!sawFence) {
          plainLines.push(ln);
        }
        j += 1;
      }
      const metaLines = plainLines.filter((ln) => /^\s*\*{0,2}(?:出处|示范点|来源|基调|场景|学什么)\*{0,2}\s*[：:]/.test(ln));
      const rawLines = sawFence
        ? fencedLines
        : plainLines.filter((ln) => !/^\s*\*{0,2}(?:出处|示范点|来源|基调|场景|学什么)\*{0,2}\s*[：:]/.test(ln));
      const cleaned = rawLines
        .map((ln) => ln.replace(/^>\s?/, ''))
        .join('\n')
        .trim();
      if (cleaned) {
        slices.push({ title, meta: metaLines.join(' '), body: cleaned });
      }
      i = j;
      continue;
    }
    i += 1;
  }
  if (!slices.length) {
    // 兼容导入书/本书 设定/文风.md 使用 `## 原文语感锚点切片` + ```text 代码块
    let k = 0;
    while (k < lines.length) {
      const h2 = /^##\s+(.+)$/.exec(lines[k]);
      if (h2 && /(?:切片|片段|原文|锚点|示例)/.test(h2[1])) {
        const title = h2[1].trim();
        let j = k + 1;
        let inFence = false;
        let current = [];
        let blockIdx = 0;
        while (j < lines.length && (inFence || !/^##\s+/.test(lines[j]))) {
          const ln = lines[j];
          if (/^\s*```/.test(ln)) {
            if (inFence) {
              const cleaned = current.map((x) => x.replace(/^>\s?/, '')).join('\n').trim();
              if (cleaned) {
                blockIdx += 1;
                slices.push({ title: blockIdx === 1 ? title : `${title}（${blockIdx}）`, body: cleaned });
              }
              current = [];
            }
            inFence = !inFence;
          } else if (inFence) {
            current.push(ln);
          }
          j += 1;
        }
        k = j;
        continue;
      }
      k += 1;
    }
  }
  if (!slices.length && allowUnheadedFence) {
    // 兼容无二级/三级切片小节头、直接放 ```text 代码块的 设定/文风.md
    let inFence = false;
    let current = [];
    let blockIdx = 0;
    for (let j = 0; j < lines.length; j += 1) {
      const ln = lines[j];
      if (/^\s*```/.test(ln)) {
        if (inFence) {
          const cleaned = current.map((x) => x.replace(/^>\s?/, '')).join('\n').trim();
          if (cleaned) {
            blockIdx += 1;
            slices.push({ title: `原文语感切片${blockIdx}`, body: cleaned });
          }
          current = [];
        }
        inFence = !inFence;
      } else if (inFence) {
        current.push(ln);
      }
    }
  }
  return slices;
}

function extractProseSlices(text, chapter = 1, maxSlices = 2, genreHint = '', opts = {}) {
  const slices = collectProseSlices(text, opts);
  if (!slices.length) return null;
  const toneHint = opts.toneHint || '';
  let picked;
  if (slices.length <= maxSlices) {
    picked = slices;
  } else if (genreHint || toneHint) {
    const start = (Math.max(1, Number(chapter) || 1) - 1) % slices.length;
    const ranked = slices
      .map((s, idx) => ({
        s,
        score:
          (toneHint
            ? scoreOverlap(`${s.title} ${s.meta || ''}`, toneHint) * 3 + scoreOverlap(s.body.slice(0, 120), toneHint)
            : 0) +
          (genreHint ? scoreSliceForGenre(`${s.title} ${s.meta || ''}`, s.body, genreHint) : 0),
        rot: (idx - start + slices.length) % slices.length,
      }))
      .sort((a, b) => (b.score - a.score) || (a.rot - b.rot));
    picked = ranked.slice(0, maxSlices).map((x) => x.s);
  } else {
    const start = (Math.max(1, Number(chapter) || 1) - 1) % slices.length;
    picked = [];
    for (let k = 0; k < maxSlices; k += 1) {
      picked.push(slices[(start + k) % slices.length]);
    }
  }
  return picked.map((s) => `【${s.title}】\n${s.body}`).join('\n\n');
}

function deriveCharacterLastActiveChapter(project, state, name, snap) {
  let maxCh = null;
  const bump = (ch) => {
    if (Number.isInteger(ch) && ch >= 1 && (maxCh === null || ch > maxCh)) {
      maxCh = ch;
    }
  };
  if (state && state.timeline && typeof state.timeline === 'object' && !Array.isArray(state.timeline)) {
    for (const ev of Object.values(state.timeline)) {
      if (ev && Array.isArray(ev.characters) && ev.characters.includes(name)) {
        bump(ev.updated_chapter);
        bump(ev.first_recorded_chapter);
      }
    }
  }
  const deltaDir = path.join(project, '追踪', '逐章记录');
  if (isDir(deltaDir)) {
    const entries = fs
      .readdirSync(deltaDir)
      .map((f) => {
        const m = /^第0*(\d+)章\.md$/.exec(f);
        return m ? { file: f, ch: Number(m[1]) } : null;
      })
      .filter(Boolean)
      .sort((a, b) => b.ch - a.ch);
    for (const entry of entries) {
      if (maxCh !== null && entry.ch <= maxCh) break;
      const body = readText(path.join(deltaDir, entry.file));
      if (body && (body.includes(`- ${name}｜`) || body.includes(`- ${name}|`) || body.includes(`- ${name}：`))) {
        bump(entry.ch);
        break;
      }
    }
  }
  // 仅当结构化 timeline 与逐章记录均未命中时，才退回 recent_chapters 摘要（避免幕后提及误算作本人在场活跃）
  if (maxCh === null && state && state.context && Array.isArray(state.context.recent_chapters)) {
    for (const item of state.context.recent_chapters) {
      if (item && typeof item.summary === 'string' && item.summary.includes(name)) {
        bump(item.chapter);
      }
    }
  }
  if (maxCh === null && snap && Number.isInteger(snap.updated_chapter)) {
    bump(snap.updated_chapter);
  }
  return maxCh;
}

function recallEntityStateContext(project, chapter, outlineText, unitBlock) {
  const outlineOnly = String(outlineText || '');
  const unitOnly = String(unitBlock || '');
  const haystack = `${outlineOnly}\n${unitOnly}`;
  const stateFile = path.join(project, '追踪', '_tracking-state.json');
  let state = null;
  if (isFile(stateFile)) {
    const raw = readText(stateFile);
    if (raw) {
      try {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) state = parsed;
      } catch {
        state = null;
      }
    }
  }

  const sections = [];
  const stats = { characters: 0, returning: 0, foreshadow: 0, relations: 0, settings: 0 };

  // 1. 识别本章在场/提及角色（严格区分本章细纲命中 vs 卷纲兜底，避免未出场旧角色挤掉本章首秀/主力角色）
  const roleDir = path.join(project, '设定', '角色');
  const staticRoleFiles = new Map();
  if (isDir(roleDir)) {
    for (const f of fs.readdirSync(roleDir).filter((n) => n.endsWith('.md')).sort()) {
      const stem = f.slice(0, -3);
      if (stem.length >= 2) staticRoleFiles.set(stem, path.join(roleDir, f));
    }
  }
  const trackedChars =
    state && state.characters && typeof state.characters === 'object' && !Array.isArray(state.characters)
      ? state.characters
      : {};
  const activeNames = new Set(
    state && state.context && Array.isArray(state.context.active_character_names)
      ? state.context.active_character_names
      : []
  );
  const lastCommitted = state && Number.isInteger(state.last_committed_chapter) ? state.last_committed_chapter : 0;

  const countOccurrences = (text, needle) => {
    if (!text || !needle) return 0;
    let count = 0;
    let pos = 0;
    while (true) {
      const idx = text.indexOf(needle, pos);
      if (idx < 0) break;
      count += 1;
      pos = idx + needle.length;
    }
    return count;
  };
  const sceneCastBlock = outlineOnly
    .split(/\r?\n/)
    .filter((ln) => /(?:出场顺序|第一场|第二场|第三场|分场|关系与信息差)/.test(ln))
    .join('\n');

  const rankedCandidates = [];
  for (const name of new Set([...Object.keys(trackedChars), ...staticRoleFiles.keys()])) {
    if (name.length < 2) continue;
    const outlineHits = countOccurrences(outlineOnly, name);
    const unitHits = countOccurrences(unitOnly, name);
    if (outlineHits === 0 && unitHits === 0) continue;
    const inCast = sceneCastBlock.includes(name) ? 1 : 0;
    const isTracked = Object.prototype.hasOwnProperty.call(trackedChars, name);
    const isDebut = outlineHits > 0 && !isTracked && staticRoleFiles.has(name);
    const score =
      outlineHits > 0
        ? 100 + inCast * 30 + Math.min(outlineHits, 10) * 5 + (activeNames.has(name) ? 1 : 0)
        : 10 + Math.min(unitHits, 5);
    rankedCandidates.push({ name, outlineHits, unitHits, inCast, isTracked, isDebut, score });
  }
  rankedCandidates.sort((a, b) => b.score - a.score || b.outlineHits - a.outlineHits || a.name.localeCompare(b.name, 'zh'));

  const outlineSceneNames = new Set(rankedCandidates.filter((c) => c.outlineHits > 0).map((c) => c.name));
  const inSceneNames = outlineSceneNames.size > 0
    ? outlineSceneNames
    : new Set(rankedCandidates.map((c) => c.name));

  // 1a. 在场核心角色完整快照（优先本章细纲命中角色；仅当细纲命中 tracked 不足 2 人时才用卷纲兜底）
  const charLines = [];
  const trackedInOutline = rankedCandidates.filter((c) => c.isTracked && c.outlineHits > 0);
  const trackedFallback = rankedCandidates.filter((c) => c.isTracked && c.outlineHits === 0);
  const inSceneTracked = (
    trackedInOutline.length >= 2
      ? trackedInOutline
      : [...trackedInOutline, ...trackedFallback]
  )
    .slice(0, 4)
    .map((c) => c.name);
  for (const name of inSceneTracked) {
    const snap = trackedChars[name];
    if (!snap || typeof snap !== 'object') continue;
    const lastActive = deriveCharacterLastActiveChapter(project, state, name, snap);
    const isReturning =
      !activeNames.has(name) ||
      (lastActive !== null && lastCommitted > 0 && lastCommitted - lastActive >= 5);
    if (isReturning) stats.returning += 1;
    const tag = isReturning
      ? `【久未出场${lastActive !== null ? `·上次活跃第${lastActive}章` : ''}】`
      : '';
    const bits = [];
    if (snap.identity) bits.push(`身份：${snap.identity}`);
    if (snap.location) bits.push(`位置：${snap.location}`);
    if (snap.state) bits.push(`状态：${snap.state}`);
    if (snap.goal) bits.push(`目标：${snap.goal}`);
    const listField = (arr, label, max = 3) => {
      if (!Array.isArray(arr) || !arr.length) return;
      bits.push(`${label}：${arr.slice(0, max).join('；')}`);
    };
    listField(snap.abilities_resources, '能力/底牌', 3);
    listField(snap.relationships, '当前关系', 3);
    listField(snap.knowledge, '已知信息', 3);
    listField(snap.open_threads, '未结事项', 2);
    charLines.push(`- ${name}${tag}：${trimCap(bits.join('｜'), 280)}`);
    stats.characters += 1;
  }
  if (charLines.length) {
    sections.push(`本章出场角色近况（含能力/关系/已知信息/未结事项）：\n${charLines.join('\n')}`);
  }

  // 2. 多路伏笔精准召回（临近到期 <= chapter+3 + 实体关联 + 关键词重合 + 重要度）
  const foreshadowObj =
    state && state.foreshadow && typeof state.foreshadow === 'object' && !Array.isArray(state.foreshadow)
      ? state.foreshadow
      : {};
  const impScore = { 高: 3, 中: 2, 低: 1 };
  const scoredFs = [];
  for (const row of Object.values(foreshadowObj)) {
    if (!row || row.status !== '已埋' || !row.summary) continue;
    const planned = Number.isInteger(row.planned_resolution_chapter) ? row.planned_resolution_chapter : null;
    const approaching = planned !== null && planned <= chapter + 3;
    const entityHit = [...inSceneNames].some((n) => row.summary.includes(n));
    const kwScore = scoreOverlap(row.summary, haystack);
    const score = (approaching ? 12 : 0) + (entityHit ? 6 : 0) + kwScore + (impScore[row.importance] || 1);
    if (approaching || entityHit || kwScore >= 3) {
      scoredFs.push({ row, score, approaching, planned });
    }
  }
  scoredFs.sort((a, b) => b.score - a.score || (a.planned || 1e9) - (b.planned || 1e9));
  if (scoredFs.length) {
    const fsLines = scoredFs.slice(0, 5).map(({ row, approaching, planned }) => {
      const isFutureOnly = planned !== null && planned > chapter + 1;
      const due = planned ? `计划第${planned}章收${approaching ? '·临近到期' : ''}` : '回收章未定';
      const safeText =
        isFutureOnly && (row.constraint || row.reader_visible)
          ? String(row.constraint || row.reader_visible)
          : row.summary;
      const guardTag = isFutureOnly ? '｜本章不收·严禁写破' : '';
      return `- ${row.id}（${row.importance}｜埋第${row.planted_chapter}章｜${due}${guardTag}）：${trimCap(safeText, 110)}`;
    });
    stats.foreshadow = fsLines.length;
    sections.push(`相关或临近回收的伏笔（仅作提醒，严禁提前写破）：\n${fsLines.join('\n')}`);
  }

  // 3. 在场角色关系（从 设定/关系.md 按本章细纲出场权重 + 当章变化节点精准排序，防多阵营群像下前排旧关系挤掉本章主力关系）
  if (inSceneNames.size > 0) {
    const relText = readText(path.join(project, '设定', '关系.md'));
    if (relText) {
      const outlineCountMap = new Map(rankedCandidates.map((c) => [c.name, c.outlineHits || 0]));
      const debutSet = new Set(rankedCandidates.filter((c) => c.isDebut).map((c) => c.name));
      const chRe = new RegExp(`第\\s*0*${chapter}\\s*章`);
      const filterFutureRelationNotes = (rawNote) => {
        if (!rawNote) return '';
        const segs = String(rawNote)
          .split(/[；;→]/)
          .map((s) => s.trim())
          .filter(Boolean);
        const kept = segs.filter((seg) => {
          const chNums = [...seg.matchAll(/第\s*(\d+)\s*章/g)].map((m) => Number(m[1]));
          return chNums.length === 0 || chNums.some((n) => n <= chapter);
        });
        return kept.join(' → ');
      };
      const relHits = [];
      for (const { header, rows } of parseMarkdownTables(relText)) {
        if (header.length >= 4 && /角色/.test(header[0])) {
          for (const r of rows) {
            if (r.length < 4 || !r[0] || /^\{.*\}$/.test(r[0])) continue;
            const hitA = inSceneNames.has(r[0]);
            const hitB = inSceneNames.has(r[1]);
            if (hitA || hitB) {
              const dual = hitA && hitB;
              const weight =
                Math.min(8, outlineCountMap.get(r[0]) || 0) +
                Math.min(8, outlineCountMap.get(r[1]) || 0);
              const visibleChange = filterFutureRelationNotes(r[4]);
              const chBonus = visibleChange && chRe.test(visibleChange) ? 12 : 0;
              const debutBonus = (debutSet.has(r[0]) ? 3 : 0) + (debutSet.has(r[1]) ? 3 : 0);
              relHits.push({
                dual,
                score: (hitA ? 10 : 0) + (hitB ? 10 : 0) + weight + chBonus + debutBonus,
                line: `- ${r[0]} ↔ ${r[1]}（${r[2]}）：${r[3]}${visibleChange ? `｜变化：${visibleChange}` : ''}`,
              });
            }
          }
        } else if (header.length >= 3 && /关系方|主体/.test(header[0])) {
          for (const r of rows) {
            if (r.length < 3 || !r[0] || /^\{.*\}$/.test(r[0])) continue;
            const matched = [...inSceneNames].filter((n) => r[0].includes(n));
            if (matched.length > 0) {
              const weight = matched.reduce((acc, n) => acc + Math.min(8, outlineCountMap.get(n) || 0), 0);
              const visibleCols = r.slice(1, 4).map((c) => filterFutureRelationNotes(c)).filter(Boolean);
              const chBonus = visibleCols.some((c) => chRe.test(c)) ? 12 : 0;
              relHits.push({
                dual: matched.length >= 2,
                score: matched.length * 10 + weight + chBonus,
                line: `- ${r[0]}：${visibleCols.join('｜')}`,
              });
            }
          }
        }
      }
      relHits.sort((a, b) => Number(b.dual) - Number(a.dual) || b.score - a.score);
      if (relHits.length) {
        const dualHits = relHits.filter((x) => x.dual);
        const chosen = (dualHits.length ? dualHits : relHits).slice(0, 4);
        const picked = chosen.map((x) => trimCap(x.line, 110));
        stats.relations = picked.length;
        sections.push(`出场角色关系（设定/关系.md）：\n${picked.join('\n')}`);
      }
    }
  }

  // 4. 静态人设口风 + 细纲显式/文件名命中设定（首秀无快照角色卡单独置顶，绝不被旧角色或预算截断）
  const debutLines = [];
  const settingLines = [];
  const coveredRoleFiles = new Set();
  const debutCands = rankedCandidates.filter((c) => c.isDebut);
  const outlineRoleCands = rankedCandidates.filter((c) => !c.isDebut && c.outlineHits > 0 && staticRoleFiles.has(c.name));
  const fallbackRoleCands = rankedCandidates.filter((c) => !c.isDebut && c.outlineHits === 0 && staticRoleFiles.has(c.name));
  const roleCardOrder = (
    debutCands.length + outlineRoleCands.length > 0
      ? [...debutCands, ...outlineRoleCands]
      : fallbackRoleCands
  ).slice(0, 5);
  for (const cand of roleCardOrder) {
    const name = cand.name;
    const fp = staticRoleFiles.get(name);
    if (!fp) continue;
    const raw = stripHtmlComments(readText(fp) || '');
    if (!raw) continue;
    const pick = (re) => {
      const m = re.exec(raw);
      return m && !/^\{.*\}$/.test(m[1].trim()) ? m[1].trim() : '';
    };
    const identity = cand.isDebut ? (pick(/身份[^：:\n]{0,4}[：:]\s*(.+)$/m)) : '';
    const voice =
      pick(/(?:说话风格|说话方式|台词风格|口风|高辨识标签与说话口气)[：:]\s*(.+)$/m);
    const trait =
      pick(/性格与反差[：:]\s*(.+)$/m) ||
      pick(/性格底色[：:]\s*(.+)$/m) ||
      pick(/角色定位[：:]\s*(.+)$/m) ||
      pick(/性格[^：:\n]{0,6}[：:]\s*(.+)$/m);
    const bits = [identity ? `身份：${identity}` : '', trait, voice ? `口风：${voice}` : ''].filter(Boolean);
    if (bits.length) {
      if (cand.isDebut) {
        debutLines.push(`- ${name}【本章首秀】：${trimCap(bits.join('｜'), 140)}`);
      } else {
        settingLines.push(`- 角色卡「${name}」：${trimCap(bits.join('｜'), 110)}`);
      }
      coveredRoleFiles.add(realOrResolve(fp));
    }
  }
  if (debutLines.length) {
    stats.settings += debutLines.length;
    sections.splice(charLines.length ? 1 : 0, 0, `本章首次出场角色（尚无前文记录）：\n${debutLines.join('\n')}`);
  }
  const settingsRoot = realOrResolve(path.join(project, '设定'));
  const settingsPrefix = `${settingsRoot}${path.sep}`;
  const seenSettingPaths = new Set();
  for (const m of (outlineText || '').matchAll(/`(设定\/[^`\n]+\.md)`/g)) {
    const rel = m[1].trim();
    if (seenSettingPaths.has(rel)) continue;
    const resolvedFull = realOrResolve(path.join(project, rel));
    if (!resolvedFull.startsWith(settingsPrefix)) continue;
    if (coveredRoleFiles.has(resolvedFull)) continue;
    const content = stripHtmlComments(readText(resolvedFull) || '');
    if (content && substantive(content)) {
      seenSettingPaths.add(rel);
      const flat = content.replace(/^#+\s*/gm, '').replace(/\s+/g, ' ').trim();
      settingLines.push(`- 细纲引用 \`${rel}\`：${trimCap(flat, 110)}`);
    }
  }
  for (const subDir of ['世界观', '势力']) {
    const dir = path.join(project, '设定', subDir);
    if (!isDir(dir)) continue;
    for (const f of fs.readdirSync(dir).filter((n) => n.endsWith('.md')).sort()) {
      const stem = f.slice(0, -3);
      const rel = `设定/${subDir}/${f}`;
      if (stem.length < 2 || seenSettingPaths.has(rel)) continue;
      if (haystack.includes(stem)) {
        const content = stripHtmlComments(readText(path.join(dir, f)) || '');
        if (content && substantive(content)) {
          seenSettingPaths.add(rel);
          const flat = content.replace(/^#+\s*/gm, '').replace(/\s+/g, ' ').trim();
          settingLines.push(`- 相关设定 \`${rel}\`：${trimCap(flat, 100)}`);
        }
      }
    }
  }
  if (settingLines.length) {
    const pickedSettings = settingLines.slice(0, 6);
    stats.settings += pickedSettings.length;
    sections.push(`本章相关角色口风与设定：\n${pickedSettings.join('\n')}`);
  }

  if (!sections.length) return null;
  return { text: trimCap(sections.join('\n'), 1800), stats };
}

function authorDecided(project) {
  const text = stripHtmlComments(readText(path.join(project, '设定', '题材定位.md')));
  const match = /^##[ \t]*作者已定[^\n]*\n([\s\S]*?)(?=^#{1,2}[ \t]|$(?![\r\n]))/m.exec(text);
  if (!match) return { decided: null, cut: false };
  const lines = match[1]
    .split(/\r?\n/)
    .map((line) => line.replace(/\s+$/, ''))
    .filter((line) => line.trim() && !/^\s*[-*+]?\s*\{.*\}\s*$/.test(line));
  const kept = [];
  let used = 0;
  let cut = false;
  for (const line of lines) {
    const size = Array.from(line.replace(/\s/g, '')).length;
    if (used + size > AUTHOR_DECIDED_CHARS) {
      cut = true;
      break;
    }
    kept.push(line);
    used += size;
  }
  return { decided: kept.join('\n'), cut };
}

function queryAuthorMemory(project) {
  const { workspace, recognised } = findWorkspace(project);
  const scriptPath = path.join(__dirname, 'author_memory_commit.js');
  if (!isFile(scriptPath)) {
    return { lines: null, missed: [], skipped: {}, error: 'author_memory_commit.js 缺失' };
  }
  if (!recognised && memoryStateKind(project) === 'book') {
    return {
      lines: null,
      missed: [],
      skipped: {},
      error:
        '认不出创作工作区（书目录及祖先都没有 .active-book、长篇/、短篇/、拆文库/ 或项目级作者记忆），' +
        '书目录里却是本书的记忆；先按 author-memory.md「存放与路由」定好 --workspace',
    };
  }
  let authorMemory;
  try {
    authorMemory = require(scriptPath);
  } catch (err) {
    return { lines: null, missed: [], skipped: {}, error: err.message || 'query 失败' };
  }
  const scoped = scopedMemoryValues(workspace);
  const book = bookGenres(project);
  const matchedGenres = [...scoped.genre].filter((v) => book.has(v.toLowerCase())).sort();
  const genres = matchedGenres.length ? matchedGenres : [null];
  const longLower = new Set([...LONG_WRITE_WORKFLOWS].map((w) => w.toLowerCase()));
  const workflows = [...scoped.workflow].filter((v) => longLower.has(v.toLowerCase())).sort();
  const skipped = {
    genre: [...scoped.genre].filter((v) => !genres.includes(v)).sort(),
    workflow: [...scoped.workflow].filter((v) => !workflows.includes(v)).sort(),
  };
  const lines = [];
  const omitted = [];
  const summaries = {};
  const importance = {};
  const seen = new Set();
  for (const genre of genres) {
    for (const workflow of workflows.length ? workflows : [null]) {
      let result;
      try {
        result = authorMemory.commandQuery(workspace, project, MEMORY_KINDS, null, genre, workflow);
      } catch (err) {
        return { lines: null, missed: [], skipped: {}, error: err.message || 'query 失败' };
      }
      if (!result || !result.ok) {
        return { lines: null, missed: [], skipped: {}, error: (result && result.error) || 'query 失败' };
      }
      const items = result.items || [];
      const rendered = result.lines || [];
      if (items.length !== rendered.length) {
        return {
          lines: null,
          missed: [],
          skipped: {},
          error: 'query 输出缺 lines（作者记忆脚本与组装脚本版本不一致）',
        };
      }
      for (let i = 0; i < items.length; i += 1) {
        const id = items[i].id;
        if (!seen.has(id)) {
          seen.add(id);
          lines.push(rendered[i]);
        }
      }
      for (const id of result.omitted_ids || []) {
        if (!omitted.includes(id)) omitted.push(id);
      }
      Object.assign(summaries, result.omitted_summaries || {});
      Object.assign(importance, result.omitted_importance || {});
    }
  }
  const omittedFiltered = omitted.filter((id) => !seen.has(id));
  const ranked = [...omittedFiltered].sort((a, b) => {
    const rankDiff = (IMPORTANCE_RANK[importance[b]] || 0) - (IMPORTANCE_RANK[importance[a]] || 0);
    if (rankDiff !== 0) return rankDiff;
    return omitted.indexOf(a) - omitted.indexOf(b);
  });
  const nonEmptySkipped = {};
  for (const [k, v] of Object.entries(skipped)) {
    if (v.length) nonEmptySkipped[k] = v;
  }
  return {
    lines,
    missed: ranked.map((id) => [id, summaries[id] || '']),
    skipped: nonEmptySkipped,
    error: null,
  };
}

function learnHeadingForm(project, chapter, title) {
  const body = path.join(project, '正文');
  if (!isDir(body)) {
    return {
      headingLine: null,
      how: chapter === 1 ? '首章尚无前文标题参照，按默认格式写' : '正文/ 目录不存在',
    };
  }
  const pattern = /^(#*)([ \t　]*)第(0*\d+)章([ \t　]*)(.*)$/;
  let best = null;
  for (const name of fs.readdirSync(body).filter((n) => n.endsWith('.md')).sort()) {
    const num = /^第(\d+)章/.exec(name);
    if (!num || Number(num[1]) === chapter) continue;
    const chNum = Number(num[1]);
    const content = (readText(path.join(body, name)) || '').trimStart();
    const firstLine = content ? content.split(/\r?\n/)[0].trim() : '';
    const hit = firstLine ? pattern.exec(firstLine) : null;
    if (hit && chNum < chapter && (best === null || chNum > best[0])) {
      best = [chNum, hit];
    }
  }
  if (best === null) {
    return { headingLine: null, how: '正文/ 下没有可解析标题行的既有章，写手按自身规则处理' };
  }
  const hit = best[1];
  const [, level, gap1, digits, gap2] = hit;
  const padded = digits.startsWith('0');
  const number = padded ? String(chapter).padStart(digits.length, '0') : String(chapter);
  const how = padded ? `${digits.length} 位补零` : '不补零';
  const levelPrefix = level ? `${level}${gap1}` : '';
  const levelLabel = level || '无 #';
  return {
    headingLine: `${levelPrefix}第${number}章${gap2 || ' '}${title}`,
    how: `照既有章形态（${levelLabel} ＋ 章号${how}）`,
  };
}

function build(project, chapter, report, options = {}) {
  const allowGap = Boolean(options && options.allowGap);
  const errors = [];
  const outlineDir = path.join(project, '大纲');
  const outlineHit = findOutlineFile(outlineDir, chapter);
  if (outlineHit === null) {
    return { prompt: null, errors: [`必在块缺失：${outlineDir} 下没有第 ${chapter} 章细纲`] };
  }
  const outlineFile = outlineHit.file;
  const rawOutlineText = readText(outlineFile);
  if (!rawOutlineText || !rawOutlineText.trim()) {
    return { prompt: null, errors: [`必在块缺失：${outlineFile} 为空`] };
  }
  let outlineText = rawOutlineText;
  if (outlineHit.fromRangeFile) {
    const slice = extractChapterSlice(rawOutlineText, chapter);
    if (slice === null) {
      return { prompt: null, errors: [`必在块缺失：范围细纲 ${outlineFile} 中未找到第 ${chapter} 章小节`] };
    }
    outlineText = slice;
  }

  const title = extractTitle(outlineText, chapter);
  if (!title) {
    return { prompt: null, errors: [`细纲缺章名：${outlineFile}，需要 ### 第 N 章：章名`] };
  }
  if (title.includes('/') || title.includes('\\')) {
    return { prompt: null, errors: ['章名不能包含路径分隔符'] };
  }

  const parts = [
    `本次任务：写第 ${chapter} 章，全章一次写完。开始前先按「参考文件体系」逐行独立判定命中并读取，命中即必读，未命中不预加载；交付摘要里报出读了哪几个。`,
    `项目目录：${project}`,
    `章节：第 ${chapter} 章`,
    `最终输出路径：${path.join(project, '正文', `第${pad3(chapter)}章_${title}.md`)}`,
  ];
  const { headingLine, how } = learnHeadingForm(project, chapter, title);
  if (headingLine) {
    parts.push(`标题行（逐字照抄，勿按通用规则推导）：${headingLine}`);
    report.push(`标题行：${headingLine}　${how}`);
  } else {
    report.push(`标题行：未注入——${how}`);
  }
  parts.push(`细纲文件（动笔前完整读到 EOF）：${outlineFile}`);

  const stateFile = path.join(project, '追踪', '上下文.md');
  const stateText = readText(stateFile);
  if (!stateText) {
    errors.push(`必在块缺失：读不到 ${stateFile}`);
  } else {
    const sections = extractStateSections(stateText);
    const missing = STATE_SECTIONS.filter((s) => !Object.prototype.hasOwnProperty.call(sections, s));
    if (missing.length) {
      errors.push(`必在块缺失：${stateFile} 缺栏目 ${missing.join('、')}（先用 tracking_commit.js 修派生视图）`);
    } else {
      report.push('续写状态：七栏已校验，主会话按本章需要筛选到「本节速记」');
    }
  }

  const styleFile = path.join(project, '设定', '文风.md');
  const customStyle = hasCustomStyle(readText(styleFile));
  const registry = benchmarkRegistry(project);
  const mine = ownNames(project);
  let hasBooks = false;
  for (const base of benchmarkSearchRoots(project)) {
    if (!isDir(base)) continue;
    for (const entry of fs.readdirSync(base)) {
      if (isDir(path.join(base, entry)) && !mine.has(entry)) {
        hasBooks = true;
        break;
      }
    }
    if (hasBooks) break;
  }
  const matchedCards = matchGenreCards(project);
  const primaryGenreName =
    matchedCards.length && matchedCards[0][1] === 'high' && path.basename(matchedCards[0][0]) !== '通用长篇.md'
      ? path.basename(matchedCards[0][0], '.md')
      : null;
  const noBenchmark = registry === 'none' || (registry === 'missing' && !hasBooks);
  const primaryBench = !noBenchmark ? findPrimaryBenchmarkDir(project) : null;
  const primaryCrossGenre = primaryBench
    ? isPrimaryBenchmarkCrossGenre(project, primaryBench, matchedCards)
    : { cross: false, reason: '' };
  if (customStyle) {
    parts.push(`文风：读 ${styleFile} 全文（本书文风；表达与通用写法冲突时按它写，不覆盖细纲事实与信息边界）`);
    report.push('文风：本书有 设定/文风.md，已给路径');
  } else if (noBenchmark) {
    if (primaryGenreName) {
      parts.push(`文风：本书没有 设定/文风.md，也不对标——按作者这次的要求和本书流派包（${primaryGenreName}）语感写`);
    } else {
      parts.push('文风：本书没有 设定/文风.md，也不对标——按作者这次的要求和通用写法写');
    }
    report.push(`文风：无文风文件、无对标${registry === 'none' ? '（作者登记了不对标）' : ''}`);
  } else if (primaryCrossGenre.cross) {
    parts.push(
      `文风：本书没有 设定/文风.md，主对标「${primaryBench.name}」为异题材（${primaryCrossGenre.reason}），不读主对标文风——按作者本轮要求与本书流派包（${primaryGenreName || '通用长篇'}）语感写`
    );
    report.push(`文风：无文风文件，主对标「${primaryBench.name}」异题材已隔离文风，改由本书流派包兜底`);
  } else {
    parts.push(`——— 文风 ———\n${SLOT_MARK} 本书没有 设定/文风.md：按 benchmark-recall.md 取主对标文风，填路径与要点`);
    report.push('文风：无文风文件、有对标——主对标文风归主会话填');
  }

  if (chapter > 1) {
    const { prev: prevFile, tail } = previousChapterTail(project, chapter);
    if (prevFile === null || !tail) {
      if (allowGap) {
        report.push(`上一章结尾：未找到第 ${chapter - 1} 章正文（已启用 --allow-gap，跳过前章尾部注入）`);
      } else {
        errors.push(`必在块缺失：找不到或读不到第 ${chapter - 1} 章正文（如有意跳章写作且前章未落盘，可传 --allow-gap；提交时同样配合 --allow-gap）`);
      }
    } else {
      parts.push(`——— 上一章结尾（承接用，不重写；不给全章路径）———\n${tail}`);
      report.push(`上一章结尾：${path.basename(prevFile)} 末 ${Array.from(tail).length} 字（按整行回退）`);
    }
  }

  const unitField = extractAny(outlineText, UNIT_FIELD_NAMES);
  const volumeFiles = isDir(outlineDir)
    ? fs
        .readdirSync(outlineDir)
        .filter((n) => /^卷纲_.*\.md$/.test(n))
        .sort((a, b) => {
          const ma = /第(\d+)卷/.exec(a);
          const mb = /第(\d+)卷/.exec(b);
          const na = ma ? Number(ma[1]) : Number.MAX_SAFE_INTEGER;
          const nb = mb ? Number(mb[1]) : Number.MAX_SAFE_INTEGER;
          return na - nb || a.localeCompare(b, 'zh');
        })
        .map((n) => path.join(outlineDir, n))
    : [];
  const volumes = volumeFiles.map((v) => readText(v) || '');
  const candidates = [unitField ? unitIdFrom(unitField) : null, ...volumes.map((t) => chapterUnitInVolume(t, chapter))];
  let unitId = null;
  let unitBlock = null;
  for (const candidate of candidates) {
    if (!candidate) continue;
    const block = volumes.map((t) => extractUnitBlock(t, candidate)).find(Boolean) || null;
    if (block) {
      unitId = candidate;
      unitBlock = block;
      break;
    }
  }

  const gaps = outlineGaps(outlineText);
  if (gaps.length) {
    report.push(
      `细纲两行：缺 ${gaps.join('、')}——不拒写：按卷纲本段剧情补出这两行写回细纲、汇报里说「补了这两行」，再重跑本脚本；卷纲里也没有本章内容就停下问作者`
    );
  } else {
    report.push('细纲两行：目标情绪、主角目标/关键选择都有');
  }

  const targetEmotion = extractAny(outlineText, OUTLINE_MUST['目标情绪']);
  const legacyCardPath = path.join(project, '设定', '题材正文提示卡.md');
  const cardText = readText(legacyCardPath);
  const hasLegacyCard = substantive(cardText);
  const engine = extractAny(unitBlock || '', ENGINE_FIELD_NAMES);
  const tempo = extractAny(unitBlock || '', TEMPO_FIELD_NAMES);
  const needs = {
    目标情绪: targetEmotion,
    这段让读者图什么: engine,
    这段怎么排: tempo,
  };
  const why = Object.entries(needs)
    .filter(([, value]) => !substantive(value))
    .map(([name]) => `${name}缺有效内容`);
  if (!matchedCards.length && !hasLegacyCard) {
    why.unshift('流派包缺失');
  }
  if (!customStyle && !noBenchmark && !primaryCrossGenre.cross) {
    why.push('custom_style=false');
  }

  const outlineToneHint = [
    targetEmotion || '',
    extractAny(outlineText, ['核心事件']) || '',
    extractAny(outlineText, ['章首钩子', '章首']) || '',
    extractAny(outlineText, ['爽点', '本章回报']) || '',
    chapter === 1 ? '开篇钩子' : '',
  ]
    .filter(Boolean)
    .join(' ');
  const benchPlotRecall = primaryBench ? extractBenchmarkPlotRecall(primaryBench.dir, chapter, outlineToneHint) : null;
  const secondaryHints = !noBenchmark ? extractSecondaryBenchmarkHints(project, chapter, outlineToneHint) : null;
  const goldenBench = primaryBench && chapter <= 3 ? extractGoldenChapterBenchmark(primaryBench.dir, chapter) : null;

  let slotRecall;
  if (!why.length) {
    const lines = [
      'selected_emotion_module：降档（来源：细纲「目标情绪」＋本段剧情「这段让读者图什么」）',
      `  细纲目标情绪：${targetEmotion}`,
      ...(engine ? [`  这段让读者图什么：${engine}`] : []),
      'rhythm_reference：降档（来源：本段剧情「这段怎么排」）',
      ...(tempo ? [`  ${tempo}`] : []),
      ...(benchPlotRecall
        ? [
            `主对标参考结构（「${primaryBench.name}」，只借情绪走向和推进写法，严禁照搬专名/台词/桥段）：`,
            benchPlotRecall.text,
          ]
        : []),
      ...(secondaryHints ? [secondaryHints] : []),
    ];
    slotRecall = `——— 情绪与节奏召回 ———\n${lines.join('\n')}`;
    report.push(
      `召回降档：成立，${noBenchmark && !customStyle ? '无对标，' : '文风、'}流派包、目标情绪和剧情段 ${unitId} 情绪/节拍均可用`
    );
  } else {
    slotRecall = `——— 情绪与节奏召回 ———\n${SLOT_MARK} 降档不成立（${why.join('、')}），按 benchmark-recall.md 走全量召回后填此槽${
      benchPlotRecall
        ? `\n（已从主对标「${primaryBench.name}」预抽候选参考，只借情绪走向和推进写法、严禁照搬专名/桥段）：\n${benchPlotRecall.text}`
        : ''
    }${secondaryHints ? `\n${secondaryHints}` : ''}`;
    report.push(`召回降档：不成立（${why.join('、')}）—— 全量召回归主会话`);
  }
  if (benchPlotRecall) {
    report.push(`主对标结构参考：已从「${primaryBench.name}」自动匹配 ${benchPlotRecall.tags.join(' + ')}`);
  }
  if (secondaryHints) {
    report.push('副对标结构参考：已带入单点结构参考（不读副对标文风）');
  }
  if (goldenBench) {
    report.push(`主对标黄金三章参考：已注入「${primaryBench.name}」第${goldenBench.chapter}章深度拆解核心要素`);
  }

  const { workspace: wsRoot } = findWorkspace(project);
  const isDeployedPack = (base) => {
    const deployedRel = `agent-references/genre-styles/${base}`;
    const skillRel = path.join('skills', 'story-setup', 'references', 'agent-references', 'genre-styles', base);
    return [
      path.join(wsRoot, '.claude', skillRel),
      path.join(wsRoot, '.agents', skillRel),
      path.join(wsRoot, '.codex', skillRel),
      path.join(wsRoot, '.zcode', skillRel),
      path.join(wsRoot, skillRel),
      path.join(wsRoot, '.claude', deployedRel),
      path.join(wsRoot, '.agents', deployedRel),
      path.join(wsRoot, '.codex', deployedRel),
      path.join(wsRoot, '.opencode', deployedRel),
      path.join(wsRoot, deployedRel),
    ].some((p) => isFile(p));
  };
  let genreProseTech = null;
  let genreProseTechName = null;
  if (matchedCards.length) {
    const primaryCard = matchedCards[0][0];
    const primaryRaw = readText(primaryCard);
    const tech = primaryRaw ? extractGenreProseTechniques(primaryRaw) : null;
    if (tech) {
      genreProseTech = tech;
      genreProseTechName = path.basename(primaryCard, '.md');
    }
  }

  const genrePackLines = matchedCards.length
    ? matchedCards
        .map(
          ([card, level], i) => {
            const base = path.basename(card);
            const deployed = isDeployedPack(base);
            const sectionHint =
              i === 0
                ? (genreProseTech ? '（仅读 4. 正文技巧 与 5. 案例片段；已注入下方）' : '（写正文只看正文技巧与案例片段）')
                : '（主读主流派包，辅包仅跨题材冲突时按需对照 4–5 节）';
            const undeployedHint = deployed ? '' : '（未部署环境若读不到此相对路径，按主会话核对报告里的本机路径或直接依下方已注入正文技巧与案例片段执行）';
            return `${i === 0 ? '主' : '辅'}流派包：agent-references/genre-styles/${base}（置信度 ${level}）${sectionHint}${undeployedHint}`;
          }
        )
        .join('\n')
    : `${SLOT_MARK} 未匹配到流派包，请检查 agent-references/genre-styles/`;

  const sliceGenreHint = [genreLine(project), authorDecided(project).decided || ''].filter(Boolean).join(' ');
  let proseSliceText = null;
  let proseSliceSource = null;
  let benchGuardrailsText = null;
  let benchGuardrailsName = null;
  const bench = !noBenchmark ? findBenchmarkStyleFile(project) : null;
  if (primaryBench) {
    const bStyleRaw = bench && !primaryCrossGenre.cross ? readText(bench.file) : '';
    const guardrails = extractBenchmarkGuardrails(primaryBench.dir, bStyleRaw, outlineToneHint, { compact: true });
    if (guardrails) {
      benchGuardrailsText = guardrails;
      benchGuardrailsName = primaryBench.name;
    }
  }
  if (customStyle) {
    const ownSlices = extractProseSlices(readText(styleFile), chapter, 2, sliceGenreHint, {
      allowUnheadedFence: !bench || primaryCrossGenre.cross,
    });
    if (ownSlices) {
      proseSliceText = ownSlices;
      proseSliceSource = `本书文风（${styleFile}）原文锚点`;
    }
  }
  if (!proseSliceText && bench && !primaryCrossGenre.cross) {
    const benchSlices = extractProseSlices(readText(bench.file), chapter, 2, sliceGenreHint, {
      toneHint: outlineToneHint,
    });
    if (benchSlices) {
      proseSliceText = benchSlices;
      proseSliceSource = `主对标「${bench.name}」文风原文锚点（${bench.file}）`;
    }
  } else if (bench && primaryCrossGenre.cross) {
    report.push(
      `主对标文风隔离：主对标「${bench.name}」异题材（${primaryCrossGenre.reason}），已跳过对标文风切片与对白模版，语感改由本书文风/主流派包兜底`
    );
  }
  if (!proseSliceText && matchedCards.length) {
    const primaryCard = matchedCards[0][0];
    const primarySlices = collectProseSlices(readText(primaryCard));
    const secondaryCard = matchedCards.length > 1 ? matchedCards[1][0] : null;
    const secondarySlices = secondaryCard ? collectProseSlices(readText(secondaryCard)) : [];
    if (primarySlices.length && secondarySlices.length && sliceGenreHint) {
      const bestPrim = primarySlices
        .map((s) => ({ s, score: scoreSliceForGenre(s.title, s.body, sliceGenreHint) }))
        .sort((a, b) => b.score - a.score);
      const bestSec = secondarySlices
        .map((s) => ({ s, score: scoreSliceForGenre(s.title, s.body, sliceGenreHint) }))
        .sort((a, b) => b.score - a.score);
      if (bestSec[0].score > (bestPrim[1] ? bestPrim[1].score : -1)) {
        proseSliceText = [bestPrim[0].s, bestSec[0].s].map((s) => `【${s.title}】\n${s.body}`).join('\n\n');
        proseSliceSource = `主流派包「${path.basename(primaryCard, '.md')}」＋辅流派包「${path.basename(secondaryCard, '.md')}」子类匹配切片`;
      }
    }
    if (!proseSliceText) {
      const packSlices = extractProseSlices(readText(primaryCard), chapter, 2, sliceGenreHint);
      if (packSlices) {
        proseSliceText = packSlices;
        proseSliceSource = `流派包「${path.basename(primaryCard, '.md')}」内置原文切片`;
      }
    }
  }
  if (genreProseTech) {
    report.push(`流派正文技巧：已注入「${genreProseTechName}」4. 正文技巧（跳过 1–3 节大纲设计）`);
  }
  if (proseSliceText) {
    report.push(`语感锚点：已注入（来源：${proseSliceSource}，召回降档亦必传）`);
  } else {
    report.push('语感锚点：未抽到可用原文切片（请按 benchmark-recall.md 手动补 1-2 段 200-300 字原文锚点）');
  }
  if (benchGuardrailsText) {
    report.push(`主对标避坑：已从「${benchGuardrailsName}」注入精简节奏锚与避坑要点`);
  }

  const timelineAnchorRaw = recentTimelineAnchors(project);
  let timelineAnchor = null;
  if (timelineAnchorRaw && timelineAnchorRaw.error) {
    errors.push(`追踪状态异常：${timelineAnchorRaw.error}`);
    report.push(`追踪状态：错误（${timelineAnchorRaw.error}）`);
  } else if (timelineAnchorRaw) {
    timelineAnchor = timelineAnchorRaw;
    report.push(`近期时间锚点：已注入 ${timelineAnchor.count} 条（≤${TIMELINE_ANCHOR_MAX_CHARS} 字，防相对时间跨日漂移）`);
  }

  const entityState = !errors.length ? recallEntityStateContext(project, chapter, outlineText, unitBlock) : null;
  if (entityState) {
    const s = entityState.stats;
    const summaryParts = [
      s.characters ? `出场角色近况 ${s.characters} 人${s.returning ? `（含久未出场 ${s.returning} 人）` : ''}` : '',
      s.foreshadow ? `相关/到期伏笔 ${s.foreshadow} 条` : '',
      s.relations ? `关系 ${s.relations} 条` : '',
      s.settings ? `相关设定 ${s.settings} 条` : '',
    ].filter(Boolean);
    report.push(`本章人物与设定汇总：已自动带入 ${summaryParts.join('、')}`);
  }

  parts.push(
    `——— 本章意图（一句话）———\n${SLOT_MARK}`,
    `——— 作者本轮要求 ———\n${SLOT_MARK} 本轮字数范围、必发生、禁发生、停笔点与章尾要求；无写「无」。`,
    slotRecall,
    ...(goldenBench
      ? [
          `——— 主对标「${primaryBench.name}」黄金三章参考（第${goldenBench.chapter}章，只学入局与卡点机制，严禁照搬人名/桥段）———\n${goldenBench.text}`,
        ]
      : []),
    `——— 本章流派包 ———\n${genrePackLines}`,
    ...(genreProseTech
      ? [
          `——— 流派正文技巧（${genreProseTechName} · 4. 正文技巧）———\n${genreProseTech}`,
        ]
      : []),
    ...(proseSliceText
      ? [
          `——— 语感锚点切片（只学口语连接、句长断行与对话推进感，严禁照抄人名/台词/桥段）———\n${proseSliceText}`,
        ]
      : []),
    ...(benchGuardrailsText
      ? [
          `——— 主对标「${benchGuardrailsName}」避坑与写法要点（只学节奏与招式，绝不照抄专名/桥段）———\n${benchGuardrailsText}`,
        ]
      : []),
    ...(timelineAnchor
      ? [
          `——— 近期时间锚点（相对时间如「昨晚/昨天」须对照此表与当前故事时间）———\n${timelineAnchor.text}`,
        ]
      : []),
    ...(entityState
      ? [
          `——— 本章人物、伏笔与设定提醒（按细纲自动筛出，严禁提前写破）———\n${entityState.text}`,
        ]
      : []),
    `——— 本节速记 ———\n${SLOT_MARK} 筛自 \`追踪/上下文.md\`：下章承诺、连贯性风险、本章相关卷级禁忌（上方已自动带入出场角色近况与到期伏笔，此处只补漏项，不下放作者侧未揭真相）。`,
    `——— 涉及角色 ———\n${SLOT_MARK} 列出本章仍需补读的角色卡（上方已给近况与口风者不重复列）。`
  );

  if (matchedCards.length) {
    const named = matchedCards
      .map(([card, level], i) => `${i === 0 ? '主' : '辅'}题材 ${card}（置信度 ${level}）`)
      .join('；');
    const howCard = matchedCards[0][0] === FALLBACK_CARD ? '（流派无匹配，使用通用长篇兜底包）' : '';
    report.push(`流派包：已匹配 ${named}${howCard}`);
  } else {
    report.push('流派包：流派包目录缺失——重跑 /story-setup 或重装本 skill');
  }
  if (hasLegacyCard) {
    parts.push(
      `——— 兼容旧版题材正文提示卡（可选补充）———\n本书已有 ${legacyCardPath}，可按需作补充校准；与本章流派包冲突时以作者本轮要求和本书 设定/文风.md 为准。`
    );
  }
  parts.push(
    `——— 必读设定 ———\n${SLOT_MARK} 直接写出本章用到的设定原句（细纲显式引用 + 隐含术语/程序/数字锚）；无写「无」。`
  );

  const { decided, cut } = authorDecided(project);
  if (decided) {
    const note = cut
      ? `\n（超过 ${AUTHOR_DECIDED_CHARS} 字已截断，其余见 ${path.join(project, '设定', '题材定位.md')}「作者已定」，动笔前读完）`
      : '';
    parts.push(
      `——— 作者已定（本书的决定，高于作者记忆，与细纲冲突以细纲为准并在交付摘要里说明）———\n${decided}${note}`
    );
    report.push(`作者已定：已注入${cut ? '（超长截断，写手需回原文读完）' : ''}`);
  } else {
    report.push('作者已定：题材定位里没有或为空，未注入');
  }

  const { lines: memLines, missed, skipped, error: memoryError } = queryAuthorMemory(project);
  let memoryBlock;
  if (memoryError) {
    memoryBlock = `${SLOT_MARK} 组装脚本查询作者记忆失败（${memoryError}），按 author-memory.md 手动 query prose_style + story_design 后填入；无写「无」`;
    report.push(`作者记忆：脚本查询失败——${memoryError}，归主会话手动查询；手查有没带上的，章末照模板用原话说`);
  } else {
    memoryBlock = memLines.length ? memLines.join('\n') : '无';
    report.push(
      memLines.length || missed.length ? `作者记忆：已注入 ${memLines.length} 条` : '作者记忆：无相关 active 条目'
    );
  }
  if (missed.length) {
    const shown = missed
      .slice(0, MISSED_SHOWN)
      .map(([itemId, summary]) => `「${summary || itemId}」`)
      .join('');
    const more = missed.length > MISSED_SHOWN ? '等' : '';
    report.push(
      `作者记忆：装不下、这章没带上 ${missed.length} 条（${missed.map(([i]) => i).join('、')}），章末汇报原样说这句——` +
        `你记下的写作习惯这章有 ${missed.length} 条没带上：${shown}${more}；说「整理作者记忆」可以合并相近的、调低不常用的。`
    );
  }
  if (Object.keys(skipped).length && !memoryError) {
    const named = Object.entries(skipped)
      .map(([k, v]) => `${k === 'genre' ? '题材' : '流程'}：${v.join('、')}`)
      .join('；');
    memoryBlock += `\n${SLOT_MARK} 另有限定范围的作者记忆未代查（${named}）：适用则带 --genre／--workflow 补查后填入`;
    report.push(`作者记忆：限定范围未代查（${named}），归主会话判断是否适用`);
  }
  const relaxedParaGenres = new Set(['女频末世天灾囤货', '年代种田经商', '都市日常神豪']);
  const rhythmGenreName =
    genreProseTechName || (matchedCards.length ? path.basename(matchedCards[0][0], '.md') : '');
  const paraRhythmRule = relaxedParaGenres.has(rhythmGenreName)
    ? '1. 叙述保住人物内心盘算和自然口语：生活/囤货流单段多控 30–45 字、别冲 55+ 大段，动作/对话/反应各自成段，忌书面分号；多留市井粗粝口语和当下反应，少端着总结。\n'
    : '1. 叙述保住人物内心盘算和自然口语：多数段落 1–2 句、多用 20–35 字短段和单句成段，动作/对话/反应各自成段，忌连续 ≥50 字大段和书面分号；多留市井粗粝口语和当下反应，少端着总结。\n';
  parts.push(
    `——— 作者偏好（作者记下的写作习惯，低优先级倾向，不逐条追求命中）———\n${memoryBlock}`,
    '——— 写作硬底线 ———\n' +
      paraRhythmRule +
      '2. 短对话直接交锋（可连来 3–6 轮不加旁白的短对话，忌 ≥50 字演讲长台词），少塞端杯、摸袖口、没抬头、半拍等套动作。\n' +
      '3. 只留改局的关键道具和证物与 1–2 个实数，删无用穿搭空镜；反派要按私心反咬设阻，别走过场。\n' +
      '4. 关键重场按四拍演透（苗头→初反应→加压阻滞→掀牌与二次反应），轻松日常或过渡章豁免。\n' +
      '5. 写完必核跨章连续性与硬伤：① 时间线天数算术对得上（昨天/两天前/倒计时不撞车）；② 上章已埋或未埋的道具、账目、台词前后衔接，不凭空冒出未铺过的旧账或物件；③ 限知视角、在场人物与地域/时代/行业常识一致，拿不准的专业细节不硬编。',
    '检查分工：写手负责编排、内容覆盖和格式自检；主会话质量阶段负责语义去味及最终文件扫描，写手不重复整轮去味。',
    '本次照你的铁律 1-8 与被调用协议执行（细纲边界、正文形状、新增物三级、交付三附件均以你的定义为准）。',
    `字数目标按细纲执行；整章一次写完，直接写到最终输出路径（临时文件只放 ${chapterWorkDir(project, chapter)}，不写 /tmp）；不拆逐点配额、不自测字数。`
  );

  if (errors.length) {
    return { prompt: null, errors };
  }
  return { prompt: `${parts.join('\n\n')}\n`, errors: [] };
}

const USAGE = 'Usage: node build_writer_prompt.js --project DIR --chapter N [--out [FILE]] [--allow-gap]\n';

function parseCliArgs(argv) {
  const args = { project: null, chapter: null, out: null, allowGap: false, help: false };
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === '--help' || token === '-h') {
      return { help: true };
    } else if (token === '--allow-gap') {
      args.allowGap = true;
    } else if (token === '--project') {
      if (i + 1 >= argv.length) return { error: '--project requires a value' };
      args.project = argv[++i];
    } else if (token.startsWith('--project=')) {
      args.project = token.slice('--project='.length);
    } else if (token === '--chapter') {
      if (i + 1 >= argv.length) return { error: '--chapter requires an integer' };
      const raw = argv[++i];
      if (!/^-?\d+$/.test(raw)) return { error: `invalid --chapter: ${raw}` };
      args.chapter = Number(raw);
    } else if (token.startsWith('--chapter=')) {
      const raw = token.slice('--chapter='.length);
      if (!/^-?\d+$/.test(raw)) return { error: `invalid --chapter: ${raw}` };
      args.chapter = Number(raw);
    } else if (token === '--out') {
      if (i + 1 < argv.length && !argv[i + 1].startsWith('-')) {
        args.out = argv[++i];
      } else {
        args.out = '';
      }
    } else if (token.startsWith('--out=')) {
      args.out = token.slice('--out='.length);
    } else {
      return { error: `unrecognized argument: ${token}` };
    }
  }
  if (!args.project) return { error: 'missing required --project' };
  if (args.chapter === null) return { error: 'missing required --chapter' };
  return args;
}

function main(argv = process.argv.slice(2)) {
  const args = parseCliArgs(argv);
  if (args.help) {
    process.stdout.write(USAGE);
    return 0;
  }
  if (args.error) {
    process.stderr.write(`error: ${args.error}\n`);
    return 2;
  }
  if (args.chapter < 1) {
    process.stderr.write('error: --chapter 必须大于 0\n');
    return 2;
  }
  let project = realOrResolve(args.project);
  if (!isDir(project)) {
    process.stderr.write(`项目目录不存在：${project}\n`);
    return 2;
  }
  try {
    project = resolveBookDir(project);
  } catch (err) {
    if (err instanceof WordcountError) {
      process.stderr.write(`${err.message}\n`);
      return 2;
    }
    throw err;
  }

  const report = [];
  const { prompt, errors } = build(project, args.chapter, report, { allowGap: args.allowGap });
  if (prompt === null) {
    process.stderr.write('组装中止，先修数据再重跑（这不是回落手拼的理由）：\n');
    for (const item of errors) {
      process.stderr.write(`  - ${item}\n`);
    }
    return 2;
  }

  const outlineHit = findOutlineFile(path.join(project, '大纲'), args.chapter);
  const rawOutline = outlineHit ? readText(outlineHit.file) || '' : '';
  const slicedOutline = outlineHit && outlineHit.fromRangeFile ? extractChapterSlice(rawOutline, args.chapter) || '' : rawOutline;
  const title = outlineHit ? extractTitle(slicedOutline, args.chapter) : null;
  if (title) {
    const proseDir = path.join(project, '正文');
    const ownChapterRe = new RegExp(`^第0*${args.chapter}章`);
    const clashes = isDir(proseDir)
      ? fs
          .readdirSync(proseDir)
          .filter((n) => n.endsWith(`_${title}.md`) && !ownChapterRe.test(n))
          .sort()
      : [];
    report.push(`标题预检：《${title}》${clashes.length ? `与既有章重名 → ${clashes.join('、')}` : '无重名'}`);
  }

  if (args.out !== null) {
    const out = args.out ? args.out : path.join(chapterWorkDir(project, args.chapter), 'writer_prompt.md');
    try {
      fs.mkdirSync(path.dirname(out), { recursive: true });
      fs.writeFileSync(out, prompt.replace(/\r\n/g, '\n'), 'utf8');
    } catch (err) {
      process.stderr.write(`留档写入失败：${out}（${err.message}）\n`);
      return 2;
    }
    report.push(`留档：${out}`);
  }

  process.stdout.write(prompt);
  process.stdout.write(`\n${'='.repeat(60)}\n`);
  process.stdout.write('以上是 prompt 正文（空槽以外一字不改，照抄）。以下不进 prompt：\n\n');
  for (const item of report) {
    process.stdout.write(`- ${item}\n`);
  }
  const slotCount = prompt.split(SLOT_MARK).length - 1;
  process.stdout.write(`- 待填槽位：${slotCount} 个（搜 ${SLOT_MARK}）\n`);
  process.stdout.write(`- 骨架长度：${Array.from(prompt).length} 字符\n`);
  return 0;
}

if (require.main === module) {
  process.exitCode = main();
}

module.exports = {
  build,
  genreLine,
  matchGenreCards,
  matchGenreCardsFromText,
  isPrimaryBenchmarkCrossGenre,
  queryAuthorMemory,
  sliceGenrePack,
  extractGenreProseTechniques,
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
  extractBenchmarkGoldenQuotes,
  extractBenchmarkGuardrails,
  extractSecondaryBenchmarkHints,
  extractGoldenChapterBenchmark,
  extractProseSlices,
  findBenchmarkStyleFile,
  recallEntityStateContext,
  readText,
  isFile,
  isDir,
  main,
};
