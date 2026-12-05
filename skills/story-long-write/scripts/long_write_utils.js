'use strict';

/**
 * Shared internal FS, path, string, and Markdown helpers for story-long-write scripts.
 * Strictly intra-skill (no cross-skill imports).
 */

const fs = require('node:fs');
const path = require('node:path');

const WORK_ROOT = ['.story', 'work'];

const TONE_CLUSTERS = [
  ['压抑', '憋屈', '受辱', '委屈', '绝望', '低谷', '绝境', '羞辱', '冷待', '屈辱'],
  ['爽', '打脸', '反杀', '解气', '反转', '翻盘', '碾压', '震慑', '亮牌', '清算', '破局', '打穿'],
  ['紧张', '危机', '悬念', '诡异', '对峙', '迫近', '惊悚', '凶险', '卡点', '追杀', '潜伏', '紧迫'],
  ['轻松', '日常', '搞笑', '烟火', '换气', '嘴贫', '吐槽', '松弛', '诙谐', '沙雕', '调剂'],
  ['甜', '心动', '拉扯', '暧昧', '护短', '温馨', '偏爱', '高糖', '苏感', '告白', '独宠'],
  ['悲伤', '心碎', '遗憾', '克制', '虐', '追悔', '火葬场', '意难平', '心死', '迟来'],
  ['热血', '拼搏', '突破', '升级', '越级', '争锋', '蓄力', '破限', '大比', '实战'],
];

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

function escapeRegExp(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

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
    .filter(
      (ln) =>
        ln &&
        !ln.startsWith('>') &&
        !ln.startsWith('<!--') &&
        !/^\s*[-*+]?\s*\{.*\}\s*$/.test(ln) &&
        !/^(?:无|暂无|可空)$/.test(ln.replace(/^[-*+\d.)、\s]+/, ''))
    )
    .slice(0, maxItems);
}

function scoreOverlap(text, hint) {
  if (!text || !hint) return 0;
  const hay = String(text).toLowerCase();
  const hintLower = String(hint).toLowerCase();
  const rawTokens = [
    ...new Set(hintLower.split(/[\s/／、,，+＋|｜:：→\-—（）()【】\[\]。！？!?"'“”‘’]+/).filter((t) => t.length >= 2)),
  ];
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

if (require.main === module) {
  if (process.argv.includes('--help') || process.argv.includes('-h')) {
    process.stdout.write('Internal helper library for story-long-write scripts.\n');
    process.exitCode = 0;
  }
}

module.exports = {
  WORK_ROOT,
  isFile,
  isDir,
  exists,
  realOrResolve,
  pad3,
  chapterWorkDir,
  readText,
  stripHtmlComments,
  escapeRegExp,
  isPlaceholder,
  cleanOne,
  splitPipeRow,
  parseMarkdownTables,
  extractMarkdownSection,
  trimCap,
  cleanBulletLines,
  scoreOverlap,
  formatTableCompact,
};
