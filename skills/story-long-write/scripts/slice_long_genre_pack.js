#!/usr/bin/env node
'use strict';

/**
 * 长篇题材包按节切片器（v5 五段标准结构）
 *
 * 与短篇 slice-genre-pack.js 对齐，复用 build_writer_prompt.js 的 sliceGenrePack / selectedGenreCards / extractGenreAuditPitfalls，
 * 避免直接调用 narrative-writer / story-architect / character-designer 时把整份 ~5.5K 流派包全量塞进上下文。
 *
 * 用法：
 *   node skills/story-long-write/scripts/slice_long_genre_pack.js --list [--json]
 *   node skills/story-long-write/scripts/slice_long_genre_pack.js --stage plan|write|character|audit --genre <正式包名> [--no-examples] [--json]
 *   node skills/story-long-write/scripts/slice_long_genre_pack.js --stage plan|write|character|audit --project <长篇目录> [--no-examples] [--json]
 *   node skills/story-long-write/scripts/slice_long_genre_pack.js --stage plan|write|character|audit --file <流派包路径> [--no-examples] [--json]
 */

const fs = require('fs');
const path = require('path');
const { selectedGenreCards, sliceGenrePack, extractGenreAuditPitfalls } = require('./build_writer_prompt.js');

const GENRE_DIR = path.resolve(__dirname, '..', 'references', 'genre-styles');
const STAGE_SECTIONS = {
  plan: [1, 2, 3],
  write: [4, 5],
  character: [3],
  audit: ['2.4'],
};

function listGenrePacks(genreDir = GENRE_DIR) {
  if (!fs.existsSync(genreDir)) return [];
  return fs.readdirSync(genreDir, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith('.md'))
    .map(({ name }) => ({ name: name.slice(0, -3), file: name, path: path.join(genreDir, name) }))
    .sort((a, b) => a.file.localeCompare(b.file, 'zh-CN'));
}

function findGenrePack(selection, packs = listGenrePacks()) {
  const value = String(selection || '').trim().replace(/^`([^`]+)`$/, '$1');
  if (!value) return null;
  const pack = packs.find((c) => value === c.name || value === `references/genre-styles/${c.file}`);
  return pack ? { pack, matched_by: value === pack.name ? 'exact_name' : 'path' } : null;
}

function parseArgs(argv) {
  const opts = { stage: '', genre: '', project: '', file: '', list: false, noExamples: false, json: false, help: false };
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
    const usage = '用法: node slice_long_genre_pack.js --list [--json] 或 --stage plan|write|character|audit (--genre <正式包名> | --project <长篇目录> | --file <路径>) [--no-examples] [--json]';
    if (opts.help) {
      console.log(usage);
      process.exit(0);
    }
    console.error(usage);
    process.exit(2);
  }

  let packPath = '';
  let packName = '';
  let matchedBy = 'file';
  if (opts.file) {
    packPath = path.resolve(opts.file);
    if (!fs.existsSync(packPath)) {
      console.error(`找不到流派包文件：${packPath}`);
      process.exit(2);
    }
    packName = path.basename(packPath, '.md');
  } else if (opts.genre) {
    const resolved = findGenrePack(opts.genre);
    if (!resolved) {
      console.error(`题材包名无效：「${opts.genre}」。请用 --list 查看 38 份长篇正式包名，冷门选「通用长篇」。`);
      process.exit(2);
    }
    packPath = resolved.pack.path;
    packName = resolved.pack.name;
    matchedBy = resolved.matched_by;
  } else if (opts.project) {
    const cards = selectedGenreCards(path.resolve(opts.project));
    if (!cards.length) {
      console.error(`未在「设定/题材定位.md」读到有效长篇「题材参考包」。请用 --list 查看正式包名，冷门选「通用长篇」。`);
      process.exit(2);
    }
    packPath = cards[0][0];
    packName = path.basename(packPath, '.md');
    matchedBy = 'project';
  } else {
    console.error('请提供 --genre <正式包名>、--project <长篇目录> 或 --file <路径>。');
    process.exit(2);
  }

  const rawText = fs.readFileSync(packPath, 'utf8');
  let sliced;
  let wantedNums;
  if (opts.stage === 'audit') {
    wantedNums = ['2.4'];
    const pitfalls = extractGenreAuditPitfalls(rawText);
    sliced = pitfalls ? { text: `# ${packName}｜常见毒点与劝退点\n\n${pitfalls}`, sliced: true } : { text: rawText, sliced: false };
  } else {
    wantedNums = opts.stage === 'write' && opts.noExamples ? [4] : STAGE_SECTIONS[opts.stage];
    sliced = sliceGenrePack(rawText, wantedNums);
    if (opts.noExamples && !sliced.sliced) {
      console.error('非标准五节题材包无法隔离案例，请主会话单独读取正文技巧。');
      process.exit(2);
    }
  }

  if (opts.json) {
    console.log(JSON.stringify({
      stage: opts.stage,
      pack: packName,
      path: packPath,
      matched_by: matchedBy,
      sliced: sliced.sliced,
      sections: wantedNums,
      char_count: sliced.text.length,
      full_char_count: rawText.length,
      text: sliced.text,
    }, null, 2));
  } else {
    process.stdout.write(sliced.text + '\n');
  }
}

if (require.main === module) main();

module.exports = { listGenrePacks, findGenrePack, STAGE_SECTIONS };
