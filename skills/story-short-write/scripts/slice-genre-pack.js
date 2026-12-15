#!/usr/bin/env node
'use strict';

/**
 * 短篇题材包按节切片器（v5 五段标准结构）
 *
 * 用法：
 *   node skills/story-short-write/scripts/slice-genre-pack.js --list [--json]
 *   node skills/story-short-write/scripts/slice-genre-pack.js --stage plan|write --genre <题材包名> [--json]
 *   node skills/story-short-write/scripts/slice-genre-pack.js --stage plan|write --project <短篇目录> [--json]
 *   node skills/story-short-write/scripts/slice-genre-pack.js --stage plan|write --file <流派包路径> [--json]
 *
 * 约定：
 *   - --stage plan  ：仅输出标题/导语 + 1. 故事线设计 / 2. 常见剧情设计 / 3. 人物设计（供构思与列纲）
 *   - --stage write ：仅输出标题/导语 + 4. 正文技巧 / 5. 案例片段（供正文落稿）
 *   - 若遇未按 v5 五段结构编排的自定义题材包，默认回退全文（sliced: false）。指定 --no-examples 时无法隔离则报错。
 */

const fs = require('fs');
const path = require('path');

const SKILL_ROOT = path.resolve(__dirname, '..');
const GENRE_DIR = path.join(SKILL_ROOT, 'references', 'genre-styles');

const STAGE_SECTIONS = {
  plan: [1, 2, 3],
  write: [4, 5],
};

function countNws(text) {
  return String(text || '').replace(/\s+/g, '').length;
}

function stripFrontmatter(rawText) {
  return String(rawText || '').replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n*/, '');
}

function listGenrePacks(genreDir = GENRE_DIR) {
  if (!fs.existsSync(genreDir)) return [];
  return fs.readdirSync(genreDir, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith('.md'))
    .map(({ name }) => ({ name: name.slice(0, -3), file: name, path: path.join(genreDir, name) }))
    .sort((a, b) => a.file.localeCompare(b.file, 'zh-CN'));
}

function readProjectSettings(projectDir) {
  for (const parts of [['设定.md'], ['题材与大纲.md']]) {
    const filePath = path.join(projectDir, ...parts);
    if (fs.existsSync(filePath)) return fs.readFileSync(filePath, 'utf8');
  }
  return '';
}

function stripProjectExamples(settings) {
  const lines = [];
  let fence = '';
  let comment = false;
  const normalized = settings.replace(/\r\n/g, '\n');
  const lastCommentEnd = normalized.lastIndexOf('-->');
  let offset = 0;
  for (const original of normalized.split('\n')) {
    const lineStart = offset;
    offset += original.length + 1;
    const fenceMarker = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(original);
    if (fence) {
      if (fenceMarker && fenceMarker[1].startsWith(fence) && !fenceMarker[2].trim()) fence = '';
      lines.push('');
      continue;
    }
    if (fenceMarker && !comment) {
      fence = fenceMarker[1];
      lines.push('');
      continue;
    }
    let line = '';
    let cursor = 0;
    while (cursor < original.length) {
      if (comment) {
        const end = original.indexOf('-->', cursor);
        if (end === -1) break;
        cursor = end + 3;
        comment = false;
      } else {
        const start = original.indexOf('<!--', cursor);
        if (start === -1) {
          line += original.slice(cursor);
          break;
        }
        line += original.slice(cursor, start);
        if (lineStart + start > lastCommentEnd) break;
        cursor = start + 4;
        comment = true;
      }
    }
    lines.push(line);
  }
  return lines.join('\n');
}

function readGenreSelection(settings) {
  const choices = [...stripProjectExamples(settings).matchAll(
    /^[ \t]*[-*+]?[ \t]*(?:题材参考|题材包|题材)[ \t]*[：:][ \t]*([^\n]*)$/gm
  )];
  return choices.length === 1 ? choices[0][1].trim() : '';
}

function findGenrePack(selection, packs = listGenrePacks()) {
  const value = String(selection || '').trim().replace(/^`([^`]+)`$/, '$1');
  const pack = packs.find((candidate) => value === candidate.name || value === 'references/genre-styles/' + candidate.file);
  if (!pack) return null;
  return { pack, matched_by: value === pack.name ? 'exact_name' : 'path' };
}

/**
 * 按 v5 标准二级标题编号截取题材包（跳过代码块内 ##）。
 * 若不含标准 `## 1. 故事线设计`，优雅回退全文并标 sliced: false。
 */
function sliceGenrePack(rawText, wantedNums, options = {}) {
  const { keepHeader = true } = options;
  const body = stripFrontmatter(rawText);
  const fullNws = countNws(body);
  const lines = body.split(/\r?\n/);

  let inFence = false;
  const headings = [];
  for (let i = 0; i < lines.length; i += 1) {
    if (/^\s*```/.test(lines[i])) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;
    const m = /^##\s+(\d+)\.\s+(.+?)\s*$/.exec(lines[i]);
    if (m) {
      headings.push({ line: i, num: Number(m[1]), title: m[2] });
    }
  }

  const isV5 = headings.some((h) => h.num === 1 && /故事线设计/.test(h.title));
  if (options.noExamples && (!isV5 || headings.map((h) => h.num).join(',') !== '1,2,3,4,5' ||
      headings[3].title !== '正文技巧' || headings[4].title !== '案例片段')) return null;
  if (!isV5) {
    const trimmed = body.trim();
    return {
      sliced: false,
      sections: [],
      full_nws: fullNws,
      slice_nws: countNws(trimmed),
      saved_pct: 0,
      content: trimmed,
    };
  }

  const wantSet = new Set(wantedNums);
  const chunks = [];
  if (keepHeader && headings[0].line > 0) {
    const header = lines.slice(0, headings[0].line).join('\n').trim();
    if (header) chunks.push(header);
  }

  const keptSections = [];
  for (let idx = 0; idx < headings.length; idx += 1) {
    const cur = headings[idx];
    if (!wantSet.has(cur.num)) continue;
    const end = idx + 1 < headings.length ? headings[idx + 1].line : lines.length;
    const secText = lines.slice(cur.line, end).join('\n').trim();
    if (secText) {
      chunks.push(secText);
      keptSections.push(`${cur.num}. ${cur.title}`);
    }
  }

  const content = chunks.join('\n\n').trim();
  const sliceNws = countNws(content);
  const savedPct = fullNws > 0 ? Number((((fullNws - sliceNws) / fullNws) * 100).toFixed(1)) : 0;

  return {
    sliced: true,
    sections: keptSections,
    full_nws: fullNws,
    slice_nws: sliceNws,
    saved_pct: savedPct,
    content,
  };
}

function parseArgs(argv) {
  const opts = { stage: '', genre: '', project: '', file: '', json: false, noExamples: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--stage' && argv[i + 1]) opts.stage = argv[++i];
    else if (arg.startsWith('--stage=')) opts.stage = arg.slice('--stage='.length);
    else if (arg === '--genre' && argv[i + 1]) opts.genre = argv[++i];
    else if (arg.startsWith('--genre=')) opts.genre = arg.slice('--genre='.length);
    else if (arg === '--project' && argv[i + 1]) opts.project = argv[++i];
    else if (arg.startsWith('--project=')) opts.project = arg.slice('--project='.length);
    else if (arg === '--file' && argv[i + 1]) opts.file = argv[++i];
    else if (arg.startsWith('--file=')) opts.file = arg.slice('--file='.length);
    else if (arg === '--list') opts.list = true;
    else if (arg === '--no-examples') opts.noExamples = true;
    else if (arg === '--json') opts.json = true;
    else if (arg === '-h' || arg === '--help') opts.help = true;
  }
  return opts;
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.list && !opts.help) {
    const packs = listGenrePacks().map(({ name }) => name);
    console.log(opts.json ? JSON.stringify({ packs }) : packs.join('\n'));
    return;
  }
  if (opts.help || !STAGE_SECTIONS[opts.stage]) {
    const usage =
      '用法: node slice-genre-pack.js --list [--json] 或 --stage plan|write (--genre <正式包名> | --project <短篇目录> | --file <路径>) [--no-examples] [--json]';
    if (opts.help) {
      console.log(usage);
      process.exit(0);
    }
    console.error(`参数错误：需要 --stage plan 或 --stage write。\n${usage}`);
    process.exit(2);
  }

  let packPath = '';
  let packName = '';
  let matchedBy = 'file';
  let resolvedGenre = opts.genre;

  if (opts.file) {
    packPath = path.resolve(opts.file);
    if (!fs.existsSync(packPath)) {
      console.error(`找不到指定题材包文件：${packPath}`);
      process.exit(2);
    }
    packName = path.basename(packPath, '.md');
  } else {
    if (!resolvedGenre && opts.project) {
      resolvedGenre = readGenreSelection(readProjectSettings(path.resolve(opts.project)));
    }
    const resolved = findGenrePack(resolvedGenre);
    if (!resolved) {
      console.error(`题材「${resolvedGenre || '未填写或写了多项'}」需要重选。请用 --list 查看正式包名，仅写一个。确无专包时选「通用短篇」。`);
      process.exit(2);
    }
    packPath = resolved.pack.path;
    packName = resolved.pack.name;
    matchedBy = resolved.matched_by;
  }

  const rawText = fs.readFileSync(packPath, 'utf8');
  const wantedNums = opts.stage === 'write' && opts.noExamples ? [4] : STAGE_SECTIONS[opts.stage];
  const sliced = sliceGenrePack(rawText, wantedNums, { noExamples: opts.noExamples });
  if (!sliced) {
    console.error('非标准五节题材包无法隔离案例，请主会话单独读取正文技巧。');
    process.exit(2);
  }

  if (opts.json) {
    console.log(
      JSON.stringify(
        {
          ok: true,
          stage: opts.stage,
          genre_input: resolvedGenre || null,
          pack: packName,
          path: packPath,
          matched_by: matchedBy,
          no_examples: Boolean(opts.noExamples),
          ...sliced,
        },
        null,
        2
      )
    );
    return;
  }

  const label =
    opts.stage === 'plan'
      ? '1–3 节：故事线/常见剧情/人物设计'
      : opts.noExamples
        ? '4 节：正文技巧（已跳过案例片段）'
        : '4–5 节：正文技巧/案例片段';
  const header = sliced.sliced
    ? `<!-- genre-pack: ${packName}.md (${label}; ${sliced.slice_nws}/${sliced.full_nws} NWS, -${sliced.saved_pct}%) -->`
    : `<!-- genre-pack: ${packName}.md (non-v5 fallback: full text) -->`;
  console.log(`${header}\n${sliced.content}`);
}

if (require.main === module) {
  main();
}

module.exports = {
  listGenrePacks,
  readProjectSettings,
  stripProjectExamples,
  readGenreSelection,
  findGenrePack,
  sliceGenrePack,
  STAGE_SECTIONS,
};
