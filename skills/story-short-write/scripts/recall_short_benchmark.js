#!/usr/bin/env node
'use strict';

/**
 * 短篇拆文按阶段提取与分批核对工具（零依赖）
 *
 * 用法：
 *   node skills/story-short-write/scripts/recall_short_benchmark.js --stage plan|opening|mid|climax|revise|state-check|all [--project <短篇目录>] [--benchmark <书名或拆文目录>] [--json]
 *
 * 约定：
 *   - plan        ：构思/列纲阶段，提取 _meta.json、五段结构与情感曲线/期待感、故事核（核心情绪走法与八成守旧两成换新）与开篇/收尾、剧情段与连环剧情（附借用前核对三件事清单）、完整人物/关系与钩子回收、核心场面展开与去重避坑
 *   - opening     ：Phase 3 开篇批，同题材带入「原文例段 1｜开门见山导语」+ 文风参考数据 + 开篇重点 + 本段剧情段 + 开篇好句参考 + 核心手法 + 避坑（不同题材跳过原文例段和好句）
 *   - mid         ：Phase 3 中段交锋/卡点批，同题材带入「原文例段 2｜对话交锋或反派压迫」+ 文风参考数据 + 中段剧情段 + 吵架反怼好句参考 + 核心手法 + 避坑
 *   - climax      ：Phase 3 高潮清算批，同题材带入「原文例段 3｜高潮打脸或明账清算」+ 文风参考数据 + 收尾呼应 + 高潮剧情段 + 高潮好句参考 + 核心手法 + 避坑
 *   - revise      ：Phase 4 精修/去味/交付核对，输出节奏与付费占比参考、文风参考数据、去重避坑与短板清单、同题材好句参考，并自动联动 state-check 跨节状态核对
 *   - state-check ：Phase 3/4 分批落稿轻量状态核对（扫描 正文.md 已写各节的出场人名、金额数字、时间点与关键道具去向，防前后打架）
 *   - all         ：一次性输出 plan + 三段原文例段 + revise 信息（适合快速审阅对标）
 */

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { resolveShortGenrePack, extractGenreFromProject } = require('./slice-genre-pack.js');

const VALID_STAGES = new Set(['plan', 'opening', 'mid', 'climax', 'revise', 'state-check', 'all']);
const STAGE_SLICE_INDEX = { opening: 1, mid: 2, climax: 3 };
const WORKSPACE_MARKERS = ['.story-deployed', '.active-book', '长篇', '短篇', '拆文库'];

const GENRE_DETECTED_MAP = [
  [['追妻火葬场', '追妻', '小三', '死人文学'], '追妻火葬场'],
  [['总裁豪门', '豪门'], '总裁豪门'],
  [['世情打脸', '世情'], '世情打脸'],
  [['职场行业反杀', '职场', '医疗反杀', '律政反转'], '职场行业反杀'],
  [['宅斗宫斗', '宫斗宅斗'], '宅斗宫斗'],
  [['古言情缘', '古代情缘', '古风甜虐'], '古言情缘'],
  [['年代重生打脸', '年代重生'], '年代重生打脸'],
  [['脑洞设定流', '沙雕', '脑洞'], '脑洞设定流'],
  [['复仇打脸', '重生复仇'], '复仇打脸'],
  [['甜宠'], '甜宠'],
  [['亲情温情救赎', '亲情刀', '温情治愈'], '亲情温情救赎'],
  [['娱乐圈明星', '娱乐圈', '娱乐圈短篇'], '娱乐圈明星'],
  [['民国旧影', '民国'], '民国旧影'],
  [['双女主', '百合短篇'], '双女主'],
  [['男频都市反杀'], '男频都市反杀'],
  [['男频历史架空', '架空历史'], '男频历史架空'],
  [['男频重生校园', '热血校园'], '男频重生校园'],
  [['男频玄幻高武', '东方玄幻', '都市高武'], '男频玄幻高武'],
  [['双男主'], '双男主'],
  [['悬疑'], '悬疑'],
  [['规则民俗怪谈', '规则怪谈', '民俗怪谈', '民俗'], '规则民俗怪谈'],
  [['校园青春暗恋', '青春校园', '学霸'], '校园青春暗恋'],
  [['仙侠奇幻末世', '仙侠'], '仙侠奇幻末世'],
  [['末世重生求生', '末世重生', '末世'], '末世重生求生'],
  [['都市玄学奇幻', '都市奇幻', '玄学'], '都市玄学奇幻'],
  [['古今互通投喂', '通古今短篇', '古今交易'], '古今互通投喂'],
  [['动物非人视角', '动物主角', '非人视角', '器物视角'], '动物非人视角'],
  [['科幻脑洞循环', '科幻短篇', '时间循环'], '科幻脑洞循环'],
  [['通用短篇', '通用'], '通用短篇'],
];

const USAGE =
  '用法: node recall_short_benchmark.js --stage plan|opening|mid|climax|revise|state-check|all [--project <短篇目录>] [--benchmark <书名或拆文目录>] [--json]\n';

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

function readUtf8(filePath) {
  try {
    if (!isFile(filePath)) return null;
    return fs.readFileSync(filePath, 'utf8').replace(/^\ufeff/, '').replace(/\r\n?/g, '\n');
  } catch {
    return null;
  }
}

function trimCap(text, maxChars) {
  const arr = Array.from(String(text || '').trim());
  if (arr.length <= maxChars) return arr.join('');
  return `${arr.slice(0, maxChars).join('').replace(/[，。；、\s]+$/, '')}……`;
}

function mapGenreDetected(raw) {
  const clean = String(raw || '').trim();
  if (!clean) return '通用短篇';
  for (const [keys, packName] of GENRE_DETECTED_MAP) {
    if (keys.includes(clean)) return packName;
  }
  const resolved = resolveShortGenrePack(clean);
  return resolved && resolved.pack ? resolved.pack.name : '通用短篇';
}

function findWorkspaceRoot(projectDir) {
  if (!projectDir) return null;
  let cur = path.resolve(projectDir);
  let home = null;
  try {
    home = path.resolve(os.homedir());
  } catch {
    home = null;
  }
  for (let depth = 0; depth < 6; depth += 1) {
    if (home && cur === home) break;
    if (WORKSPACE_MARKERS.some((m) => isFile(path.join(cur, m)) || isDir(path.join(cur, m)))) {
      return cur;
    }
    const parent = path.dirname(cur);
    if (parent === cur) break;
    cur = parent;
  }
  return path.resolve(projectDir);
}

function ownBookNames(projectDir) {
  const names = new Set();
  if (!projectDir) return names;
  names.add(path.basename(path.resolve(projectDir)));
  const settings = readUtf8(path.join(projectDir, '设定.md')) || '';
  const m = /^[ \t]*[-*+]?[ \t]*标题(?:（暂定）)?[ \t]*[：:][ \t]*(.+)$/m.exec(settings);
  if (m && !m[1].includes('{')) {
    const cleaned = m[1].replace(/[（(][^）)]*[）)]/g, '').replace(/^《+|》+$/g, '').trim();
    if (cleaned) names.add(cleaned);
  }
  return names;
}

function searchRoots(projectDir) {
  const roots = [];
  const pushUnique = (d) => {
    if (d && !roots.includes(d)) roots.push(d);
  };
  if (projectDir) {
    const abs = path.resolve(projectDir);
    pushUnique(path.join(abs, '对标'));
    pushUnique(path.join(abs, '拆文库'));
    pushUnique(path.join(path.dirname(abs), '拆文库'));
    const ws = findWorkspaceRoot(abs);
    if (ws) pushUnique(path.join(ws, '拆文库'));
  }
  return roots;
}

function parseBenchmarkTable(settingsText) {
  if (!settingsText) return { primary: null, secondaries: [], disabled: false };
  const secMatch = /^#{2,3}[ \t]*参考的书[^\n]*\n([\s\S]*?)(?=^#{1,3}[ \t]|$(?![\r\n]))/m.exec(settingsText);
  if (!secMatch) return { primary: null, secondaries: [], disabled: false };
  const body = secMatch[1];
  let primary = null;
  const secondaries = [];
  let sawExplicitNone = false;
  for (const line of body.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('>') || trimmed.startsWith('<!--')) continue;
    if (!trimmed.startsWith('|')) {
      const plain = trimmed.replace(/^[-*+]\s*/, '').replace(/^(?:主?对标书?|参考的书)[：:]\s*/, '').trim();
      if (/^(?:无|不用|不对标|没有|不参考)(?:$|[，,。；;（(])/.test(plain)) {
        sawExplicitNone = true;
      }
      continue;
    }
    const cells = trimmed.replace(/^\|+|\|+$/g, '').split('|').map((c) => c.trim());
    if (!cells.length || !cells[0] || cells[0] === '书名' || /^[-:\s]+$/.test(cells[0]) || /^\{.*\}$/.test(cells[0])) {
      continue;
    }
    const name = cells[0].replace(/^《+|》+$/g, '').trim();
    const role = cells[1] || '';
    const sameTag = cells[2] || '';
    const note = cells[3] || '';
    if (!name || /^(?:无|不用|不对标|没有|不参考)$/.test(name)) {
      sawExplicitNone = true;
      continue;
    }
    if (/顺带|辅|参考/.test(role) && !/主要/.test(role)) {
      secondaries.push({ name, role, sameTag, note });
    } else if (!primary) {
      primary = { name, role: role || '主要参考', sameTag, note };
    } else {
      secondaries.push({ name, role: role || '顺带参考', sameTag, note });
    }
  }
  const disabled = sawExplicitNone && !primary && secondaries.length === 0;
  return { primary, secondaries, disabled };
}

function isShortAnalysisDir(dir) {
  return (
    isFile(path.join(dir, '_meta.json')) ||
    isFile(path.join(dir, '写作手法.md')) ||
    isFile(path.join(dir, '情节节点.md')) ||
    isFile(path.join(dir, '拆文报告.md'))
  );
}

function locateBenchmarkDir(projectDir, explicitBenchmark) {
  const mine = ownBookNames(projectDir);
  if (explicitBenchmark) {
    const asPath = path.resolve(explicitBenchmark);
    if (isDir(asPath)) {
      return { primary: { dir: asPath, name: path.basename(asPath), sameTag: '', note: '' }, secondaries: [] };
    }
    const cleanName = explicitBenchmark.replace(/^《+|》+$/g, '').trim();
    for (const root of searchRoots(projectDir)) {
      const cand = path.join(root, cleanName);
      if (isDir(cand)) {
        return { primary: { dir: cand, name: cleanName, sameTag: '', note: '' }, secondaries: [] };
      }
    }
    return { primary: null, secondaries: [], error: `找不到指定对标目录或书名：${explicitBenchmark}` };
  }

  const roots = searchRoots(projectDir);
  const settings = projectDir ? readUtf8(path.join(projectDir, '设定.md')) || '' : '';
  const { primary: regPrimary, secondaries: regSecondaries, disabled } = parseBenchmarkTable(settings);
  if (disabled) {
    return { primary: null, secondaries: [], disabled: true };
  }

  const resolveByName = (name) => {
    if (!name || mine.has(name)) return null;
    for (const root of roots) {
      const cand = path.join(root, name);
      if (isDir(cand) && isShortAnalysisDir(cand)) return cand;
    }
    return null;
  };

  let primary = null;
  if (regPrimary) {
    const dir = resolveByName(regPrimary.name);
    if (dir) {
      primary = { dir, name: regPrimary.name, sameTag: regPrimary.sameTag || '', note: regPrimary.note || '' };
    } else {
      // 作者已明确登记主对标但未找到拆文目录，严禁静默替换成拆文库里的其他书
      return { primary: null, secondaries: [], missingRegistered: regPrimary.name };
    }
  }
  if (!primary) {
    // 未登记主对标时，自动发现 对标/ 或 拆文库/ 下第一个合法短篇拆文目录（排除本书）
    for (const root of roots) {
      if (!isDir(root)) continue;
      for (const entry of fs.readdirSync(root).sort()) {
        if (mine.has(entry) || entry.startsWith('.') || entry.startsWith('_')) continue;
        const cand = path.join(root, entry);
        if (isDir(cand) && isFile(path.join(cand, '_meta.json'))) {
          primary = { dir: cand, name: entry, sameTag: '', note: '' };
          break;
        }
      }
      if (primary) break;
    }
  }

  const secondaries = [];
  for (const sec of regSecondaries.slice(0, 2)) {
    const dir = resolveByName(sec.name);
    if (dir && (!primary || dir !== primary.dir)) {
      secondaries.push({ dir, name: sec.name, sameTag: sec.sameTag || '', note: sec.note || '' });
    }
  }
  return { primary, secondaries };
}

function extractSection(text, headingRe) {
  if (!text) return '';
  const lines = text.split('\n');
  let start = -1;
  let level = 3;
  for (let i = 0; i < lines.length; i += 1) {
    const m = /^(#{1,6})\s+(.+)$/.exec(lines[i]);
    if (m && headingRe.test(m[2].trim())) {
      start = i + 1;
      level = m[1].length;
      break;
    }
  }
  if (start < 0) return '';
  const out = [];
  for (let i = start; i < lines.length; i += 1) {
    const m = /^(#{1,6})\s+/.exec(lines[i]);
    if (m && m[1].length <= level) break;
    out.push(lines[i]);
  }
  return out.join('\n').trim();
}

function compactLines(block, maxLines = 6, maxChars = 260) {
  if (!block) return '';
  const lines = block
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('<!--') && !/^```/.test(l) && !/^\{.*\}$/.test(l))
    .slice(0, maxLines);
  return trimCap(lines.join('\n'), maxChars);
}

function isScenePlaceholder(val) {
  const t = String(val || '').trim();
  if (!t) return true;
  if (/^[-—–…·./]+$/.test(t)) return true;
  if (/^\{[^}]*\}$/.test(t) || /\{[^}]{1,40}\}/.test(t)) return true;
  if (/^\[(?:待补充|待填写|待补全|待完善|待填|示例|TODO|TBD)\]$/i.test(t)) return true;
  if (/^(?:待填|待补|示例|样本|占位|暂无|N\/A|TODO|TBD)/i.test(t)) return true;
  return false;
}

function parseCnNumber(raw) {
  const map = { 零: 0, 〇: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
  const s = String(raw || '').trim();
  if (!s) return null;
  if (/^\d+$/.test(s)) return Number(s);
  let total = 0;
  let cur = 0;
  for (const ch of s) {
    if (ch === '百') {
      total += (cur || 1) * 100;
      cur = 0;
    } else if (ch === '十') {
      total += (cur || 1) * 10;
      cur = 0;
    } else if (Object.prototype.hasOwnProperty.call(map, ch)) {
      cur = map[ch];
    } else {
      return null;
    }
  }
  total += cur;
  return total > 0 ? total : null;
}

function parseSectionNumber(sceneLabel) {
  const s = String(sceneLabel || '').trim();
  if (!s) return null;
  const arabic = /第\s*(\d+)\s*[节章幕回]/.exec(s);
  if (arabic) return Number(arabic[1]);
  const cn = /第\s*([一二两三四五六七八九十百零〇]+)\s*[节章幕回]/.exec(s);
  if (cn) return parseCnNumber(cn[1]);
  const lead = /^(\d+)\s*[.、·\-—]/.exec(s);
  if (lead) return Number(lead[1]);
  return null;
}

function parseSceneProgression(content) {
  if (!content) return [];
  const sec = extractSection(content, /^核心场面信息展开(?:\s|$|（|\()/);
  if (!sec) return [];
  const lines = sec.split('\n');
  const rows = [];
  let inFence = false;
  let i = 0;
  while (i < lines.length) {
    const line = lines[i].trim();
    if (/^```/.test(line)) {
      inFence = !inFence;
      i += 1;
      continue;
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
          .map((c) => c.trim());
      const header = parseRow(line);
      i += 2;
      while (i < lines.length && lines[i].trim().startsWith('|')) {
        const cells = parseRow(lines[i]);
        if (header.length >= 5 && cells.length >= 5 && cells.slice(0, 5).every((c) => !isScenePlaceholder(c))) {
          rows.push({
            scene: cells[0],
            signal: cells[1],
            initial_reaction: cells[2],
            pressure: cells[3],
            reveal: cells[4],
          });
        }
        i += 1;
      }
      continue;
    }
    i += 1;
  }
  return rows;
}

function formatSceneProgressionRow(row) {
  if (!row) return '';
  return trimCap(
    `- **${row.scene}**：苗头「${row.signal}」→ 初反应「${row.initial_reaction}」→ 加压「${row.pressure}」→ 掀牌与二次反应「${row.reveal}」`,
    220
  );
}

function selectSceneProgressionForStage(rows, stage) {
  if (!Array.isArray(rows) || !rows.length) return null;
  if (rows.length === 1) return rows[0];
  const nums = rows.map((r) => parseSectionNumber(r.scene));
  const validNums = nums.filter((n) => n !== null);
  const maxNum = validNums.length ? Math.max(...validNums) : null;
  const midIdx = Math.floor(rows.length / 2);

  let bestRow = rows[0];
  let bestScore = -Infinity;
  rows.forEach((row, idx) => {
    const label = row.scene || '';
    const num = nums[idx];
    let score = 0;
    if (stage === 'opening') {
      if (/导语|开篇|开头|开局|起手|序章|首节|入局/.test(label)) score += 4;
      if (num !== null && num <= 2) score += num === 1 ? 3.5 : 3;
      if (/高潮|清算|尾声|结局|终局|收尾/.test(label)) score -= 3;
      score -= idx * 0.01;
    } else if (stage === 'mid') {
      if (/中段|卡点|付费|交锋|压迫|加压|拉扯|对质|转折|蓄压|升级/.test(label)) score += 4;
      if (num !== null && num >= 3 && num <= 6) score += 3;
      if (/导语|开篇|开头|起手|尾声|结局|终局|收尾/.test(label)) score -= 2;
      score -= Math.abs(idx - midIdx) * 0.01;
    } else if (stage === 'climax') {
      if (/高潮|清算|尾声|结局|终局|打脸|反转|收尾|掀牌|爆发|大结局/.test(label)) score += 4;
      if (num !== null && num >= 7) score += 3.5;
      else if (num !== null && maxNum !== null && num === maxNum && num >= 4) score += 3;
      if (/导语|开篇|开头|起手|首节/.test(label)) score -= 3;
      score += idx * 0.01;
    }
    if (score > bestScore) {
      bestScore = score;
      bestRow = row;
    }
  });
  return bestRow;
}

function parseVoiceSlices(craftText) {
  if (!craftText) return [];
  const sec = extractSection(craftText, /^原文语感切片/);
  if (!sec) return [];
  const lines = sec.split('\n');
  const slices = [];
  let cur = null;
  for (const raw of lines) {
    const line = raw.trim();
    const hm = /^\*{2}切片\s*(\d+)[｜|]([^*]+)\*{2}(.*)$/.exec(line) || /^#{3,5}\s+切片\s*(\d+)[｜|:：](.+)$/.exec(line);
    if (hm) {
      if (cur) slices.push(cur);
      cur = {
        index: Number(hm[1]),
        title: hm[2].trim(),
        posNote: (hm[3] || '').trim(),
        quoteLines: [],
        rhythmNote: '',
      };
      continue;
    }
    if (!cur) continue;
    if (/^>\s?/.test(line)) {
      const body = line.replace(/^>\s?/, '').trim();
      if (body && !/^\{.*\}$/.test(body)) cur.quoteLines.push(body);
    } else if (/^[-*+]\s*节奏注[：:]/.test(line)) {
      cur.rhythmNote = line.replace(/^[-*+]\s*节奏注[：:]\s*/, '').trim();
    }
  }
  if (cur) slices.push(cur);
  return slices.map((s) => ({
    index: s.index,
    title: s.title,
    pos_note: s.posNote,
    text: s.quoteLines.join('\n').trim(),
    rhythm_note: s.rhythmNote,
  }));
}

function compressPlotNodes(nodesText, maxNodes = 24) {
  if (!nodesText) return '';
  const lines = nodesText.split('\n');
  const out = [];
  let nodeCount = 0;
  for (const raw of lines) {
    const line = raw.trim();
    if (/^###\s+/.test(line)) {
      out.push(line);
      continue;
    }
    if (/^N\d+\s+\*\*/.test(line)) {
      nodeCount += 1;
      if (nodeCount <= maxNodes) {
        out.push(`- ${trimCap(line.replace(/\*\*/g, ''), 95)}`);
      }
    }
  }
  if (nodeCount > maxNodes) {
    out.push(`（共 ${nodeCount} 个节点，已压缩展示前 ${maxNodes} 条）`);
  }
  return trimCap(out.join('\n'), 1000);
}

function parseMeta(benchDir) {
  const raw = readUtf8(path.join(benchDir, '_meta.json'));
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function isExplicitCrossGenre(primary) {
  if (!primary) return false;
  const combined = `${primary.sameTag || ''} ${primary.note || ''}`;
  return /不同题材|异题材|跨题材|不借[^，。；]*文风|不读[^，。；]*文风/.test(combined);
}

function isExplicitSameGenre(primary) {
  if (!primary || isExplicitCrossGenre(primary)) return false;
  return /同题材/.test(`${primary.sameTag || ''} ${primary.note || ''}`);
}

function resolveSameGenre(primary, genreDetected, mappedPack, projectGenrePack) {
  if (isExplicitCrossGenre(primary)) return false;
  if (projectGenrePack && genreDetected) return mappedPack === projectGenrePack;
  if (isExplicitSameGenre(primary)) return true;
  return null;
}

function parseMarkdownTables(text) {
  if (!text) return [];
  const lines = String(text).split('\n');
  const tables = [];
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
      const splitRow = (raw) =>
        raw
          .trim()
          .replace(/^\|+|\|+$/g, '')
          .split('|')
          .map((c) => c.trim());
      const header = splitRow(line);
      const rows = [];
      let j = i + 2;
      while (j < lines.length && lines[j].trim().startsWith('|')) {
        rows.push(splitRow(lines[j]));
        j += 1;
      }
      tables.push({ header, rows });
      i = j;
    } else {
      i += 1;
    }
  }
  return tables;
}

function compactTableRows(text, maxRows = 6, maxRowChars = 120) {
  const out = [];
  for (const { header, rows } of parseMarkdownTables(text)) {
    if (!header.length || !rows.length) continue;
    for (const r of rows) {
      if (!r.length || isScenePlaceholder(r[0])) continue;
      const pairs = header
        .map((h, idx) => {
          const val = (r[idx] || '').replace(/\*\*/g, '').trim();
          return val && !isScenePlaceholder(val) && val !== '无' ? `${h}：${val}` : '';
        })
        .filter(Boolean);
      if (pairs.length) out.push(`- ${trimCap(pairs.join('｜'), maxRowChars)}`);
      if (out.length >= maxRows) return out;
    }
  }
  return out;
}

function extractStoryCoreStructured(report) {
  const coreSec = extractSection(report, /^故事核/);
  const legacyInnov = compactLines(extractSection(report, /^核心梗与八二微创新/), 6, 260);
  if (!coreSec) {
    return {
      digest: legacyInnov,
      fields: { one_liner: '', hook_model: '', classic_80: '', innovation_20: '' },
    };
  }
  const coreLines = coreSec
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('<!--') && !/^```/.test(l) && !/^\{.*\}$/.test(l));
  const pickLabeled = (re) => {
    const hit = coreLines.find((l) => re.test(l));
    if (!hit) return '';
    return hit.replace(/^(?:[-*+]\s*)?\*{0,2}[^：:*]+?\*{0,2}[：:]\s*/, '').trim();
  };
  const oneLiner = pickLabeled(/^(?:[-*+]\s*)?\*{0,2}一句话/);
  const hookModel = pickLabeled(/^(?:[-*+]\s*)?\*{0,2}(?:核心情绪走法|核心梗(?:情绪)?模型)/);
  const classic80 = pickLabeled(/^(?:[-*+]\s*)?\*{0,2}(?:沿用经典|题材惯例)/);
  const innovation20 = pickLabeled(/^(?:[-*+]\s*)?\*{0,2}(?:换新点|换新切口|微创新)/);
  const keyTagRe = /^(?:[-*+]\s*)?\*{0,2}(?:核心情绪走法|核心梗(?:情绪)?模型|沿用经典|换新点|换新切口|题材惯例|微创新)/;
  const keyLines = coreLines.filter((l) => keyTagRe.test(l));
  const baseLines = coreLines.filter((l) => !keyLines.includes(l));
  const parts = [
    baseLines.length ? trimCap(baseLines.slice(0, 6).join('\n'), 320) : '',
    keyLines.length ? trimCap(keyLines.slice(0, 5).join('\n'), 360) : '',
    legacyInnov,
  ].filter(Boolean);
  return {
    digest: parts.join('\n'),
    fields: {
      one_liner: oneLiner,
      hook_model: hookModel,
      classic_80: classic80,
      innovation_20: innovation20,
    },
  };
}

function buildStoryCoreDigest(report) {
  return extractStoryCoreStructured(report).digest;
}

function parseShortPlotUnitsAndChains(nodesText) {
  if (!nodesText) return { units: [], chains: [] };
  const container = extractSection(nodesText, /^(?:剧情段与连环剧情|剧情单元与剧情链)/) || nodesText;
  const unitSec = extractSection(container, /^(?:剧情段|剧情单元)(?:\s|$|（|\()/);
  const chainSec = extractSection(container, /^(?:连环剧情|剧情链)(?:\s|$|（|\()/);
  const units = [];
  const chains = [];

  if (unitSec) {
    for (const { header, rows } of parseMarkdownTables(unitSec)) {
      if (header.length < 4) continue;
      const pick = (re, fb) => {
        const idx = header.findIndex((h) => re.test(h));
        return idx >= 0 ? idx : fb;
      };
      const idIdx = pick(/单元\s*id|编号|^单元$/i, 0);
      const stageIdx = pick(/在全篇哪一段|段位|阶段|五段/, 1);
      const nodesIdx = pick(/节点/, 2);
      const arcIdx = pick(/怎么发展|因果|起承转合|概要/, 3);
      const payoffIdx = pick(/爽点|反转|情绪/, 4);
      const impactIdx = pick(/对故事的推进|剧情影响|目标|状态变化|结局/, 5);
      const roleIdx = pick(/需要什么人物|角色/, 6);
      const sceneIdx = pick(/场合与前提|场景|前置|条件|前提/, 7);
      for (const r of rows) {
        if (r.length < 4 || isScenePlaceholder(r[idIdx])) continue;
        const val = (i) => (i >= 0 && i < r.length && !isScenePlaceholder(r[i]) ? r[i].replace(/\*\*/g, '').trim() : '');
        units.push({
          id: val(idIdx),
          stage: val(stageIdx),
          nodes: val(nodesIdx),
          arc: val(arcIdx),
          payoff_type: val(payoffIdx),
          impact: val(impactIdx),
          role_req: val(roleIdx),
          scene_req: val(sceneIdx),
        });
      }
    }
  }

  if (chainSec) {
    for (const { header, rows } of parseMarkdownTables(chainSec)) {
      if (header.length < 3) continue;
      const pick = (re, fb) => {
        const idx = header.findIndex((h) => re.test(h));
        return idx >= 0 ? idx : fb;
      };
      const idIdx = pick(/链\s*id|编号/i, 0);
      const nameIdx = pick(/连环名称|链名|名称/, 1);
      const seqIdx = pick(/包含哪几段|单元序列|包含单元|顺序/, 2);
      const splitIdx = pick(/能不能拆开|是否可拆|可拆|关联强度/, 3);
      const escIdx = pick(/前后怎么接住|升级|交接|期待/, 4);
      for (const r of rows) {
        if (r.length < 3 || isScenePlaceholder(r[idIdx])) continue;
        const val = (i) => (i >= 0 && i < r.length && !isScenePlaceholder(r[i]) ? r[i].replace(/\*\*/g, '').trim() : '');
        chains.push({
          id: val(idIdx),
          name: val(nameIdx),
          units: val(seqIdx),
          splittable: val(splitIdx),
          escalation_handoff: val(escIdx),
        });
      }
    }
  }
  return { units, chains };
}

function selectShortUnitsForStage(units, stage) {
  if (!Array.isArray(units) || !units.length) return [];
  const stageMap = {
    opening: /开头|开局|入局|导语|铺垫|免费建压|免费/,
    mid: /铺垫|免费建压|免费|卡点|付费|拉扯|交锋/,
    climax: /反击|连环反击|反转|结尾|清算|收尾|高潮/,
  };
  const re = stageMap[stage];
  if (!re) return [];
  const matched = units.filter((u) => re.test(`${u.stage} ${u.payoff_type}`));
  if (matched.length) return matched.slice(0, 2);
  if (stage === 'opening') return [units[0]];
  if (stage === 'climax') return [units[units.length - 1]];
  return [units[Math.floor(units.length / 2)]];
}

function formatShortPlotUnit(u) {
  const bits = [
    u.stage ? `[${u.stage}]` : '',
    u.nodes ? `节点:${u.nodes}` : '',
    u.arc ? `经过:${trimCap(u.arc, 75)}` : '',
    u.payoff_type ? `爽点/反转:${u.payoff_type}` : '',
    u.impact ? `推进:${trimCap(u.impact, 65)}` : '',
    u.role_req ? `人物:${trimCap(u.role_req, 50)}` : '',
    u.scene_req ? `场合与前提:${trimCap(u.scene_req, 55)}` : '',
  ].filter(Boolean);
  return `- **${u.id}** ${bits.join('｜')}`;
}

function buildShortMatchEvaluation(units, chains, projectSettingsText) {
  if (!units.length && !chains.length) return '';
  const noVillain = /反派(?:设计)?\s*[：:]\s*(?:无|不适用|没有)/.test(projectSettingsText || '');
  const paywallM = /付费点\s*[：:]\s*第?\s*(\d+)\s*节/.exec(projectSettingsText || '');
  const lockedChains = chains.filter((c) => /不可拆/.test(c.splittable));
  const lines = [
    `- ① **核对剧情推进**：对照每段「对故事的推进」和本篇节奏${paywallM ? `（本篇付费点定在第 ${paywallM[1]} 节末）` : ''}，免费段只铺矛盾、放钩子，重磅反击留到中后段，免得提前演完高潮。`,
    `- ② **核对人物配置**：对照每段「需要什么人物」和本篇 \`设定.md\` 里的人设${noVillain ? '（本篇没设固定反派，跳过纯反派欺负人的桥段，改用规则或误会推冲突）' : '（确认施压的人、帮腔的人、围观者或引爆冲突的人都对得上，动机不打架）'}。`,
    '- ③ **核对场合与前提**：对照「场合与前提」和本篇时代、题材是否兼容；借用时彻底换掉专名、物件、金额和桥段顺序。',
  ];
  if (lockedChains.length) {
    lines.push(
      `- ④ **不可拆散的连环剧情**：${lockedChains.map((c) => `${c.id}「${c.name}」(${c.units})`).join('；')} 标为【不可拆散】，要用就按顺序整套改写进本书。`
    );
  }
  return lines.join('\n');
}

function isTemplateCellPlaceholder(val) {
  const t = String(val || '').trim();
  if (!t) return true;
  if (/^[-—–…·./]+$/.test(t)) return true;
  if (/^\{[^}]*\}$/.test(t)) return true;
  if (/^\[(?:待补充|待填写|待补全|待完善|待填|示例|TODO|TBD)\]$/i.test(t)) return true;
  if (/^(?:待填|待补|示例|样本|占位|暂无|N\/A|TODO|TBD)$/i.test(t)) return true;
  return false;
}

function parseGoldenQuotes(craftText, reportText) {
  const quotes = [];
  if (craftText) {
    const qSec = extractSection(craftText, /^(?:好句与出彩台词|金句与高共鸣语料)(?:\s|$|（|\()/);
    if (qSec) {
      for (const { header, rows } of parseMarkdownTables(qSec)) {
        if (header.length < 2) continue;
        const pick = (re, fb) => {
          const idx = header.findIndex((h) => re.test(h));
          return idx >= 0 ? idx : fb;
        };
        const tagIdx = pick(/用在什么场景|阶段|标签|位置/, 0);
        const quoteIdx = pick(/原文好句|金句|原句|原文/, 1);
        const effIdx = pick(/为什么抓人|情绪|效果|共鸣/, 2);
        const tplIdx = pick(/怎么化用|句式|模板|迁移/, 3);
        for (const r of rows) {
          if (r.length < 2 || isTemplateCellPlaceholder(r[quoteIdx])) continue;
          const val = (i) =>
            i >= 0 && i < r.length && !isTemplateCellPlaceholder(r[i]) ? r[i].replace(/\*\*/g, '').trim() : '';
          quotes.push({
            stage_tag: val(tagIdx) || '戳心金句',
            quote: val(quoteIdx),
            effect: val(effIdx),
            template: val(tplIdx),
            source: '写作手法.md',
          });
        }
      }
    }
  }
  // 兼容旧 v2.1 拆文库：回退提取 爆点分析「记忆点」与 人物分析「标志性台词」
  if (!quotes.length && reportText) {
    const burstSec = extractSection(reportText, /^B\.\s*爆点分析|^爆点分析/);
    for (const { rows } of parseMarkdownTables(burstSec)) {
      for (const r of rows) {
        if (r.length >= 2 && /记忆点/.test(r[0]) && !isScenePlaceholder(r[1])) {
          quotes.push({
            stage_tag: '高潮打脸',
            quote: r[1].replace(/\*\*/g, '').trim(),
            effect: '有记忆点、好传播',
            template: '留住情绪反差和短句收尾，彻底换掉事情和台词',
            source: '拆文报告.md(记忆点)',
          });
        }
      }
    }
  }
  return quotes;
}

function selectGoldenQuotesForStage(quotes, stage) {
  if (!Array.isArray(quotes) || !quotes.length) return [];
  if (stage === 'revise') return quotes.slice(0, 4);
  const stageRe = {
    opening: /开篇|钩子|导语|戳心|情绪扎心/,
    mid: /吵架|交锋|反怼|压迫|卡点|戳心|情绪扎心/,
    climax: /高潮|打脸|清算|反转|吵架|交锋|戳心|情绪扎心/,
  }[stage];
  if (!stageRe) return quotes.slice(0, 2);
  const hits = quotes.filter((q) => stageRe.test(q.stage_tag));
  return (hits.length ? hits : quotes).slice(0, 2);
}

function formatGoldenQuote(q) {
  const parts = [
    `[${q.stage_tag}]`,
    trimCap(q.quote, 90),
    q.effect ? `抓人点：${trimCap(q.effect, 45)}` : '',
    q.template ? `化用思路：${trimCap(q.template, 70)}` : '',
  ].filter(Boolean);
  return `- ${parts.join('｜')}`;
}

function formatDraftQuote(q) {
  const quote = trimCap(q.quote, 55);
  const effect = q.effect ? `（${trimCap(q.effect, 26)}）` : '';
  return `- [${q.stage_tag}] ${quote}${effect}`;
}

function formatDraftUnitCompact(u) {
  const bits = [
    u.stage ? `[${u.stage}]` : '',
    u.arc ? trimCap(u.arc, 60) : '',
    u.payoff_type ? `卡点/爽点：${trimCap(u.payoff_type, 24)}` : '',
    u.impact ? `推进：${trimCap(u.impact, 45)}` : '',
  ].filter(Boolean);
  return `- ${bits.join('｜')}`;
}

function extractEmotionalCurveDigest(report) {
  const sec = extractSection(report, /^(?:A\.\s*)?情感曲线/);
  if (!sec) return '';
  const featureLine = sec
    .split('\n')
    .map((l) => l.trim())
    .find((l) => /^\*{0,2}曲线特征\*{0,2}[：:]/.test(l));
  const rows = compactTableRows(sec, 6, 110);
  const parts = [];
  if (featureLine) parts.push(`- ${trimCap(featureLine.replace(/\*\*/g, ''), 220)}`);
  if (rows.length) parts.push(...rows);
  return trimCap(parts.join('\n'), 520);
}

function extractReversalDigest(report) {
  const sec = extractSection(report, /^(?:A\.\s*)?(?:反转分析|反转机制|情感曲线与反转)/);
  if (!sec) return '';
  const mainPart =
    extractSection(sec, /^主反转|^报应设计|^反转链/) ||
    [
      extractSection(sec, /^报应设计/),
      extractSection(sec, /^反转链|^主反转/),
    ]
      .filter(Boolean)
      .join('\n');
  const prePart = extractSection(sec, /^前置反转检查/);
  const mainClean = mainPart ? compactLines(mainPart, 10, 380) : '';
  const preClean = prePart && !/^(?:无|前置反转[：:]\s*无)$/.test(prePart.trim()) ? compactLines(prePart, 4, 160) : '';
  if (mainClean || preClean) {
    return [mainClean, preClean ? `前置反转：\n${preClean}` : ''].filter(Boolean).join('\n');
  }
  return compactLines(sec, 10, 420);
}

function extractCharactersAndRelations(report) {
  const sec =
    extractSection(report, /^(?:A\.\s*)?人物(?:分析|分类)/) ||
    extractSection(report, /^(?:A\.\s*)?人物(?:分析|分类|与首尾)/);
  if (!sec) return { characters: '', relations: '' };
  const relMarkerIdx = sec.search(/\*{0,2}人物关系\*{0,2}[：:]?\s*\n/);
  const charBlock = relMarkerIdx >= 0 ? sec.slice(0, relMarkerIdx) : sec;
  const relBlock = relMarkerIdx >= 0 ? sec.slice(relMarkerIdx) : '';
  const charRows = compactTableRows(charBlock, 6, 130);
  const relRows = compactTableRows(relBlock, 5, 130);
  const charText = charRows.length ? trimCap(charRows.join('\n'), 520) : compactLines(charBlock, 8, 420);
  const relText = relRows.length ? trimCap(relRows.join('\n'), 420) : '';
  return {
    characters: [charText, relText ? `**人物关系**：\n${relText}` : ''].filter(Boolean).join('\n'),
    relations: relText,
  };
}

function extractOpeningOrEndingDigest(report, headingRe, maxChars = 320) {
  const sec = extractSection(report, headingRe);
  if (!sec) return '';
  const rows = compactTableRows(sec, 5, 120);
  if (rows.length) return trimCap(rows.join('\n'), maxChars);
  return compactLines(sec, 6, maxChars);
}

function extractDeduplicatedPitfalls(craftText, reportText) {
  const parseBullets = (block) => {
    if (!block) return [];
    const items = [];
    for (const rawLine of block.split('\n')) {
      const line = rawLine.trim();
      if (!line || line.startsWith('<!--') || /^\{.*\}$/.test(line) || /^\|?[\s:|-]+\|$/.test(line)) continue;
      const cleaned = line.replace(/^[-*+\d.)、\s]+/, '').replace(/\*\*/g, '').trim();
      if (!cleaned || /^(?:无|未发现明显短板)$/.test(cleaned)) continue;
      items.push(cleaned);
    }
    return items;
  };
  const craftItems = parseBullets(extractSection(craftText, /^避坑提醒/));
  const reportItems = parseBullets(extractSection(reportText, /^(?:源文短板|不建议模仿)/));
  // 新版 Stage 6 已把最高危短板回补进 写作手法.md「避坑提醒」；已有 ≥2 条时避免与「源文短板」同义复述
  const sourceList = craftItems.length >= 2 ? craftItems : [...craftItems, ...reportItems];
  if (!sourceList.length) return '';
  const seen = new Set();
  const kept = [];
  for (const cleaned of sourceList) {
    const key = cleaned.replace(/[\s，。；：:、（）()【】「」“”"']/g, '').slice(0, 18);
    if (seen.has(key)) continue;
    seen.add(key);
    kept.push(`- ${trimCap(cleaned, 130)}`);
    if (kept.length >= 4) break;
  }
  return trimCap(kept.join('\n'), 480);
}

function buildVoiceTargets(meta, craftText) {
  const vm = meta && meta.voice_metrics ? meta.voice_metrics : null;
  if (vm) {
    const bits = [
      vm.median_para_chars != null ? `段长中位 ${vm.median_para_chars} 字` : '',
      vm.single_sentence_para_rate != null ? `单句成段 ${Math.round(vm.single_sentence_para_rate * 100)}%` : '',
      vm.dialogue_ratio != null ? `对话占比 ${Math.round(vm.dialogue_ratio * 100)}%` : '',
      vm.first_dialogue_char != null ? `首对话 第${vm.first_dialogue_char}字` : '',
      vm.hook_rate != null ? `节尾卡点率 ${Math.round(vm.hook_rate * 100)}%` : '',
      vm.paywall_ratio != null ? `付费断点 ${Math.round(vm.paywall_ratio * 100)}%` : '',
      vm.ending_type ? `收尾 ${vm.ending_type}` : '',
    ].filter(Boolean);
    if (bits.length) return bits.join('｜');
  }
  const metricsSec = extractSection(craftText, /^量化网感体检表/);
  const rows = compactTableRows(metricsSec, 5, 90);
  return rows.length ? trimCap(rows.join('\n'), 260) : '';
}

function buildPlanPayload(primary, secondaries, projectGenrePack, projectSettingsText = '') {
  const meta = parseMeta(primary.dir);
  const report = readUtf8(path.join(primary.dir, '拆文报告.md')) || '';
  const craft = readUtf8(path.join(primary.dir, '写作手法.md')) || '';
  const nodes = readUtf8(path.join(primary.dir, '情节节点.md')) || '';

  const genreDetected = (meta && meta.genre_detected) || '';
  const mappedPack = mapGenreDetected(genreDetected);
  const sameGenre = resolveSameGenre(primary, genreDetected, mappedPack, projectGenrePack);

  const metaSummary = meta
    ? {
        word_count: meta.word_count ?? null,
        genre_detected: genreDetected || null,
        mapped_genre_pack: mappedPack,
        same_genre: sameGenre,
        reversal_type: meta.structure_counts ? meta.structure_counts.reversal_type || null : null,
        structure_counts: meta.structure_counts || null,
        voice_metrics: meta.voice_metrics || null,
      }
    : {
        word_count: null,
        genre_detected: null,
        mapped_genre_pack: null,
        same_genre: sameGenre,
        reversal_type: null,
        structure_counts: null,
        voice_metrics: null,
      };

  const coreParsed = extractStoryCoreStructured(report);
  const charParsed = extractCharactersAndRelations(report);
  const { units: plotUnits, chains: plotChains } = parseShortPlotUnitsAndChains(nodes);
  const matchEval = buildShortMatchEvaluation(plotUnits, plotChains, projectSettingsText);
  const specialMech = [
    compactLines(extractSection(report, /^核心机制/), 5, 220),
    compactLines(extractSection(report, /^(?:E\.\s*)?悬念与信息差/), 5, 220),
  ]
    .filter(Boolean)
    .join('\n');

  const sections = {
    story_core: coreParsed.digest,
    story_core_fields: coreParsed.fields,
    five_beats: compactLines(extractSection(report, /^结构划分/), 8, 420),
    emotional_curve: extractEmotionalCurveDigest(report),
    expectations: compactLines(extractSection(report, /^(?:C\.\s*)?期待感分析/), 8, 280),
    burst_and_paywall: [
      compactLines(extractSection(report, /^B\.\s*爆点分析|^爆点分析/), 8, 320),
      compactLines(extractSection(report, /^D\.\s*钩子与付费断点|^钩子与付费断点/), 6, 260),
    ]
      .filter(Boolean)
      .join('\n'),
    opening_analysis: extractOpeningOrEndingDigest(report, /^(?:B\.\s*)?开头分析/, 320),
    ending_analysis: extractOpeningOrEndingDigest(report, /^(?:C\.\s*)?结尾分析/, 260),
    reversal: extractReversalDigest(report),
    characters: charParsed.characters,
    character_relations: charParsed.relations,
    hook_recovery: trimCap(compactTableRows(extractSection(report, /^(?:D\.\s*)?钩子回收检查/), 6, 100).join('\n'), 320),
    ...(specialMech ? { special_mechanics: specialMech } : {}),
    main_structure: compactLines(extractSection(report, /^主结构/), 6, 260),
    reusable_structures: compactLines(extractSection(report, /^可复用结构/), 5, 320),
    pitfalls: extractDeduplicatedPitfalls(craft, report),
    plot_nodes_skeleton: compressPlotNodes(nodes, 20),
  };

  if (plotUnits.length) {
    sections.plot_units = plotUnits.map(formatShortPlotUnit).join('\n');
  }
  if (plotChains.length) {
    sections.plot_chains = plotChains
      .map(
        (c) =>
          `- **${c.id} ${c.name}**${/不可拆/.test(c.splittable) ? '【不可拆散】' : `[${c.splittable || '可替换'}]`}: ${c.units}${c.escalation_handoff ? `（${trimCap(c.escalation_handoff, 90)}）` : ''}`
      )
      .join('\n');
  }
  if (matchEval) {
    sections.unit_match_evaluation = matchEval;
  }

  const sceneProgressionRows = parseSceneProgression(craft).slice(0, 3);
  if (sceneProgressionRows.length) {
    sections.scene_progression = sceneProgressionRows.map(formatSceneProgressionRow).join('\n');
  }

  const secondarySummaries = secondaries.map((sec) => {
    const secReport = readUtf8(path.join(sec.dir, '拆文报告.md')) || '';
    const reuse = compactLines(extractSection(secReport, /^可复用结构/), 2, 160);
    return {
      name: sec.name,
      note: sec.note || '',
      reusable: reuse || '（无独立可复用结构段）',
    };
  });

  return {
    benchmark: primary.name,
    dir: primary.dir,
    meta: metaSummary,
    plot_units: plotUnits,
    plot_chains: plotChains,
    sections,
    secondaries: secondarySummaries,
  };
}

function buildDraftPayload(primary, stage, projectGenrePack) {
  const meta = parseMeta(primary.dir);
  const craft = readUtf8(path.join(primary.dir, '写作手法.md')) || '';
  const report = readUtf8(path.join(primary.dir, '拆文报告.md')) || '';
  const nodes = readUtf8(path.join(primary.dir, '情节节点.md')) || '';

  const genreDetected = (meta && meta.genre_detected) || '';
  const mappedPack = mapGenreDetected(genreDetected);
  const resolvedSame = resolveSameGenre(primary, genreDetected, mappedPack, projectGenrePack);
  // 与 buildPlanPayload 保持同一口径：仅在确认同题材或无项目题材（独立预览对标）时带入原文切片与金句
  const sameGenre = resolvedSame === true || (resolvedSame === null && !projectGenrePack);

  const slices = parseVoiceSlices(craft);
  const wantedIdx = STAGE_SLICE_INDEX[stage] || 1;
  const matchedSlice = slices.find((s) => s.index === wantedIdx) || slices[wantedIdx - 1] || slices[0] || null;

  const techniquesBlock = extractSection(craft, /^核心手法拆解/);
  const top3Line = techniquesBlock
    .split('\n')
    .find((l) => /核心手法\s*Top3|手法总计/.test(l));
  const techniques = top3Line
    ? top3Line.replace(/\*\*/g, '').trim()
    : compactLines(techniquesBlock, 4, 220);

  const pitfalls = extractDeduplicatedPitfalls(craft, report);

  const sceneRows = parseSceneProgression(craft);
  const selectedScene = selectSceneProgressionForStage(sceneRows, stage);
  const { units } = parseShortPlotUnitsAndChains(nodes);
  const stageUnits = selectShortUnitsForStage(units, stage).slice(0, 1);
  const voiceTargets = sameGenre ? buildVoiceTargets(meta, craft) : '';
  const allQuotes = sameGenre ? parseGoldenQuotes(craft, report) : [];
  const stageQuotes = selectGoldenQuotesForStage(allQuotes, stage).slice(0, 2);

  let stageFocus = '';
  if (stage === 'opening') {
    const core = extractStoryCoreStructured(report).fields;
    const openingDigest = extractOpeningOrEndingDigest(report, /^(?:B\.\s*)?开头分析/, 220);
    stageFocus = [
      core.hook_model ? `- 核心情绪走法：${trimCap(core.hook_model, 120)}` : '',
      openingDigest,
    ]
      .filter(Boolean)
      .join('\n');
  } else if (stage === 'climax') {
    stageFocus = extractOpeningOrEndingDigest(report, /^(?:C\.\s*)?结尾分析/, 220);
  }

  return {
    benchmark: primary.name,
    stage,
    genre_detected: genreDetected || null,
    mapped_genre_pack: mappedPack,
    same_genre: sameGenre,
    use_benchmark_slice: Boolean(sameGenre && matchedSlice && matchedSlice.text),
    slice: sameGenre ? matchedSlice : null,
    rhythm_hint: !sameGenre && matchedSlice ? matchedSlice.rhythm_note : null,
    voice_targets: voiceTargets || null,
    stage_focus: stageFocus || null,
    stage_plot_units: stageUnits,
    scene_progression: selectedScene,
    golden_quotes: stageQuotes,
    techniques,
    pitfalls,
    guardrail: '直接借这股口语狠劲与断段节奏起笔，禁抄原书人名、物件或原句；详查数据与避坑留 --stage revise。',
  };
}

function buildRevisePayload(primary, projectDir, projectGenrePack) {
  const meta = parseMeta(primary.dir);
  const craft = readUtf8(path.join(primary.dir, '写作手法.md')) || '';
  const report = readUtf8(path.join(primary.dir, '拆文报告.md')) || '';
  const genreDetected = (meta && meta.genre_detected) || '';
  const mappedPack = mapGenreDetected(genreDetected);
  const resolvedSame = resolveSameGenre(primary, genreDetected, mappedPack, projectGenrePack);
  const sameGenre = resolvedSame === true || (resolvedSame === null && !projectGenrePack);

  const voiceTargets = sameGenre ? buildVoiceTargets(meta, craft) : '';
  const endingAnalysis = extractOpeningOrEndingDigest(report, /^(?:C\.\s*)?结尾分析/, 240);
  const paywallNote = compactLines(extractSection(report, /^D\.\s*钩子与付费断点|^钩子与付费断点/), 5, 220);
  const pitfalls = extractDeduplicatedPitfalls(craft, report);
  const goldenQuotes = sameGenre ? selectGoldenQuotesForStage(parseGoldenQuotes(craft, report), 'revise') : [];
  const stateCheck = projectDir ? buildStateCheck(projectDir) : null;

  return {
    benchmark: primary.name,
    stage: 'revise',
    genre_detected: genreDetected || null,
    mapped_genre_pack: mappedPack,
    same_genre: sameGenre,
    voice_targets: voiceTargets || null,
    paywall_and_pacing: paywallNote || null,
    ending_analysis: endingAnalysis || null,
    pitfalls: pitfalls || null,
    golden_quotes: goldenQuotes,
    state_check: stateCheck && stateCheck.ok && stateCheck.has_body ? stateCheck : null,
    guardrail: sameGenre
      ? '对照文风参考数据和避坑项做精修与去 AI 味；参考好句只学反差和收尾节奏，严禁照抄原句。'
      : '不同题材只借节奏、付费比例和通用避坑项做精修核对，不照搬对标文风与好句。',
  };
}

function buildStateCheck(projectDir) {
  if (!projectDir) {
    return { ok: false, error: 'state-check 需要 --project <短篇目录>' };
  }
  const abs = path.resolve(projectDir);
  const body = readUtf8(path.join(abs, '正文.md'));
  const settings = readUtf8(path.join(abs, '设定.md')) || '';
  if (!body) {
    return { ok: true, stage: 'state-check', has_body: false, message: '正文.md 尚未创建，暂无可核对的分批状态。' };
  }

  // 提取 设定.md「人设速写」声明的核心人名
  const declaredChars = [];
  const charSec = extractSection(settings, /^人设速写/);
  if (charSec) {
    const charStopRe =
      /^(?:关系|主角|反派|配角|围观|帮凶|关键道具|关键物证|核心物件|核心道具|核心信物|关键信物|核心器物|题材|视角|卖点|主题|主线|节奏|情绪|平台|字数|篇幅|金手指)$/;
    for (const line of charSec.split('\n')) {
      const m = /^[-*+]\s*([^：:\n（(]{2,14})(?:[（(][^）)]*[）)])?[：:]/.exec(line.trim());
      if (m) {
        const rawName = m[1].replace(/\*\*/g, '').trim();
        const parts = /[、与和及/]/.test(rawName)
          ? rawName.split(/[、与和及/]+/).map((s) => s.trim()).filter((s) => s.length >= 2 && s.length <= 6)
          : [rawName];
        for (const name of parts) {
          if (name && name.length <= 8 && !charStopRe.test(name) && !declaredChars.includes(name)) {
            declaredChars.push(name);
          }
        }
      }
    }
  }

  // 按小节切分 正文.md（对齐 measure-short-metrics.js 的主流平台节号：##/### 1 / ##/### 第一章 / 第X章/节 / 一、 / 1. / 1． / 1、 / 裸数字 1）
  const markerRe =
    /^(?:#{2,3}\s*\d+[.．]?|#{2,3}\s*第[一二三四五六七八九十百千万两〇零0-9]+[章节回].*|第[一二三四五六七八九十百千万两〇零0-9]+[章节回](?:[\s\u3000：:、，].{0,30})?|[一二三四五六七八九十百]+[、.．](?:\s*.{0,30})?|\d{1,2}[.．、]?)$/;
  const lines = body.split('\n');
  const sections = [];
  let cur = { label: '导语/开篇前', lines: [] };
  for (const line of lines) {
    const trimmed = line.trim();
    if (markerRe.test(trimmed)) {
      if (cur.lines.some((l) => l.trim())) sections.push(cur);
      cur = { label: trimmed, lines: [] };
    } else {
      cur.lines.push(line);
    }
  }
  if (cur.lines.some((l) => l.trim())) sections.push(cur);

  const moneyRe =
    /\d{1,12}(?:\.\d{1,4})?\s{0,4}(?:[万亿千百]\s{0,4}(?:元|块|两|文|贯)|元|块|两|文|贯|万|亿|亩|平米|平方米|平|%)|百分之[一二三四五六七八九十百零\d]{1,8}|(?<!第)[零〇一二两三四五六七八九十百]{1,8}点[零〇一二三四五六七八九]{1,6}(?:[千百]?[万亿]|千)(?:元|块|两|贯)?(?!条|章|节|页|行|号|步|米|公里|层|级)|(?<!第)[一二两三四五六七八九十百][一二两三四五六七八九十百千零〇]{0,12}[万亿][一二两三四五六七八九十百千零〇]{0,12}(?:元|块|两|贯)?(?!条|章|节|页|行|号|步|米|公里|层|级)|(?<!第)[一二两三四五六七八九]千[一二两三四五六七八九十百零〇]{0,8}(?![万亿])(?:元|块|两|贯)?(?!条|章|节|页|行|号|步|米|公里|层|级)|(?:[一二两三四五六七八九十百千零〇]{2,12}|[三四五六七八九十])(?:元|块|两|贯)|(?:一|二|两)(?:元|两银|两金)/g;
  const timeRe =
    /(?:\d+月\d+日|\d+点(?:\d+分)?|(?:周|星期|礼拜)[一二三四五六日天末](?:早|上午|中午|下午|傍晚|晚上|夜里|深夜)?|(?:正|冬|腊|十[一二]?|[一二三四五六七八九])月(?:[初十廿卅][一二三四五六七八九十]?|[一二三四五六七八九十]{1,2}[日号夜]?)|(?<![周星期礼拜])第?[一二三四五六七八九十百\d]+(?:天|日|周年|周(?![老夫太先小女阿叔伯姑姨总哥姐弟妹氏某家宅府])|个月|年|晚|夜)[前后]?|半(?:个月|年)[前后]?|次日|隔天|前世|今生)/g;
  const objectRe =
    /[^他她我你这那把将着了的与和及或被让给从在到往向用拿捧攥看找翻拍放塞装收留扔丢撕砸烧戴递交，。、！？；：“”"'「」『』（）()\s]{0,3}(?:木尺|婚戒|戒指|钥匙|笔记|病历|诊断书|起诉状|传票|U\s*盘|录音|照片|合照|监控|玉佩|信物|账本|遗嘱|护照|房产证|日记|锦盒|印章|护腕|底稿|图纸|手镯|项链|药瓶|支票|存折|存单|户口本|令牌|密信|契约|协议|发簪|耳环|手表|怀表|保温杯|门禁卡|行李箱|工具箱)/g;
  const actionTagRe =
    /(装进|收进|收回|抽回|带走|搬空|搬走|清空|没带走|留下|留在|扔掉|扔进|丢掉|丢进|撕掉|撕了|砸碎|砸烂|碎裂|烧掉|烧毁|烧成|焚毁|焚烧|化灰|交出|递给|递来|递出|拍出|拍在|捧着|翻出|翻了|翻开|拆开|揭开|抖开|铺开|展开|剥离|按印|探进|呈上|扫入|锁进|锁入|锁回|插进|扣上|攥着|戴着|搁在|放进|塞进)/;
  const stripObjLead = (raw) =>
    raw
      .replace(
        /^(?:[一二两三四五六七八九十百千万\d]+[把份张本只枚块根条个些串箱]?|这|那|把|将|份|张|本|只|枚|块|根|条|个|些|我的|他的|她的|所有|全部|其余|原来|原本|留下|留着|带着|拿着|捧着|攥着|踩裂|泛黄|褪色|旧|新|定情|原始|那把|这把|那份|这份|那本|这本|那只|这只|那枚|这枚|那串|这串|带裂痕的|的)+/,
        ''
      )
      .trim();

  // 提取 设定.md 中显式声明的关键道具/关键物证（跨题材兼容悬疑微物证与自定义道具）
  const declaredProps = [];
  for (const m of settings.matchAll(/^[-*+]?\s*\*{0,2}(?:关键道具|关键物证|核心物件|核心道具|核心信物|关键信物)\*{0,2}[：:]\s*(.+)$/gm)) {
    const cleanedLine = m[1].replace(/[（(][^）)]*[）)]/g, '');
    for (const rawItem of cleanedLine.split(/[、,，/｜|；;]+/)) {
      const item = rawItem.replace(/[`「」『』“”"']/g, '').trim();
      if (item.length >= 2 && item.length <= 14 && !declaredProps.some((x) => x.label === item)) {
        const escaped = item
          .replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
          .replace(/([A-Za-z0-9])\s*(?=[\u4e00-\u9fff])/g, '$1\\s*')
          .replace(/([\u4e00-\u9fff])\s*(?=[A-Za-z0-9])/g, '$1\\s*');
        declaredProps.push({ label: item, re: new RegExp(escaped, 'g') });
      }
    }
  }

  const propOccurrences = new Map();
  const sectionLedgers = sections.map((sec, secIdx) => {
    const text = sec.lines.join('\n');
    const chars = Array.from(text).filter((ch) => !/\s/u.test(ch)).length;
    const names = declaredChars
      .map((n) => {
        const count = text.split(n).length - 1;
        return count > 0 ? `${n}(${count})` : null;
      })
      .filter(Boolean);
    const amounts = [...new Set((text.match(moneyRe) || []).map((s) => s.trim()))].slice(0, 16);
    const times = [...new Set((text.match(timeRe) || []).map((s) => s.trim()).filter((s) => s !== '四周'))].slice(0, 12);

    // 追踪关键道具/证物在本节的持有与处置动作（跨节防瞬移/吃书）
    const secProps = new Map();
    const recordProp = (norm, line, idx, len) => {
      let winStart = Math.max(0, idx - 22);
      let winEnd = Math.min(line.length, idx + len + 22);
      for (let k = idx - 1; k >= winStart; k -= 1) {
        if (/[，。！？；]/.test(line[k])) {
          winStart = k + 1;
          break;
        }
      }
      for (let k = idx + len; k < winEnd; k += 1) {
        if (/[，。！？；]/.test(line[k])) {
          winEnd = k;
          break;
        }
      }
      const actM = actionTagRe.exec(line.slice(winStart, winEnd));
      const tag = actM ? actM[1] : '提及';
      if (!secProps.has(norm) || (secProps.get(norm) === '提及' && tag !== '提及')) {
        secProps.set(norm, tag);
      }
    };
    for (const rawLine of sec.lines) {
      const line = rawLine.trim();
      if (!line) continue;
      const declaredSpans = [];
      for (const dp of declaredProps) {
        for (const dm of line.matchAll(dp.re)) {
          recordProp(dp.label, line, dm.index, dm[0].length);
          declaredSpans.push([dm.index, dm.index + dm[0].length]);
        }
      }
      for (const m of line.matchAll(objectRe)) {
        const mStart = m.index;
        const mEnd = m.index + m[0].length;
        if (declaredSpans.some(([s, e]) => mStart < e && mEnd > s)) continue;
        const norm = stripObjLead(m[0]);
        if (norm.length < 2 || /^(?:手机|合同|协议)$/.test(norm)) continue;
        recordProp(norm, line, mStart, m[0].length);
      }
    }
    for (const [prop, tag] of secProps.entries()) {
      if (!propOccurrences.has(prop)) propOccurrences.set(prop, new Map());
      const bySec = propOccurrences.get(prop);
      if (!bySec.has(secIdx) || (bySec.get(secIdx).tag === '提及' && tag !== '提及')) {
        bySec.set(secIdx, { label: sec.label, tag });
      }
    }
    return {
      section: sec.label,
      chars,
      declared_names: names,
      amounts,
      times,
    };
  });

  // 合并后缀包含的同源道具（显式声明道具优先保原名，不被 objectRe 截断残片吞并）
  const declaredSet = new Set(declaredProps.map((x) => x.label));
  const rawProps = [...propOccurrences.entries()].sort((a, b) => a[0].length - b[0].length);
  const mergedProps = new Map();
  for (const [name, bySec] of rawProps) {
    let key = name;
    if (!declaredSet.has(name)) {
      const declaredParent = [...declaredSet].find((d) => d !== name && d.endsWith(name));
      if (declaredParent) {
        key = declaredParent;
      } else {
        const shorter = rawProps.find(([other]) => other !== name && other.length >= 2 && name.endsWith(other));
        if (shorter) key = shorter[0];
      }
    }
    if (!mergedProps.has(key)) mergedProps.set(key, new Map());
    const target = mergedProps.get(key);
    for (const [secIdx, info] of bySec.entries()) {
      if (!target.has(secIdx) || (target.get(secIdx).tag === '提及' && info.tag !== '提及')) {
        target.set(secIdx, info);
      }
    }
  }
  const propLedger = [...mergedProps.entries()]
    .filter(([, bySec]) => bySec.size >= 2)
    .sort((a, b) => b[1].size - a[1].size)
    .slice(0, 10)
    .map(([item, bySec]) => ({
      item,
      traces: [...bySec.entries()]
        .sort((a, b) => a[0] - b[0])
        .map(([, info]) => `${info.label}(${info.tag})`),
    }));

  const totalChars = sectionLedgers.reduce((sum, s) => sum + s.chars, 0);
  const paraLengths = sections
    .flatMap((s) => s.lines)
    .map((l) => l.trim())
    .filter((l) => l && !/^#{1,6}\s/.test(l) && !/^[-—…·.*_=~]{2,}$/.test(l))
    .map((l) => Array.from(l).filter((ch) => !/\s/u.test(ch)).length)
    .filter((n) => n > 0);
  const avgParaChars = paraLengths.length ? Number((paraLengths.reduce((a, b) => a + b, 0) / paraLengths.length).toFixed(1)) : 0;
  const short30Ratio = paraLengths.length
    ? Number((paraLengths.filter((n) => n <= 30).length / paraLengths.length).toFixed(3))
    : 0;
  const rhythmHint =
    paraLengths.length >= 20 && short30Ratio > 0.83
      ? `≤30字短段占 ${Math.round(short30Ratio * 100)}%（均长 ${avgParaChars} 字），偏碎；情绪爆点用短句切，但铺场景、算明细或对质细节别把连贯动作硬掰碎，可保留 40–65 字完整段。`
      : null;
  return {
    ok: true,
    stage: 'state-check',
    has_body: true,
    total_chars: totalChars,
    section_count: sectionLedgers.length,
    declared_characters: declaredChars,
    sections: sectionLedgers,
    prop_ledger: propLedger,
    paragraph_rhythm: {
      paragraph_count: paraLengths.length,
      avg_chars: avgParaChars,
      short_30_ratio: short30Ratio,
      hint: rhythmHint,
    },
    checklist: '写后必核 3 项：① 跨节伏笔、时间线天数与道具账目闭环（高潮掀牌要用的外援、实证或反杀底牌须在中段提前落地具体准备动作，绝不临场空降，亮证前别让反派无端先慌）；② 人物在场、视角与口供一致（第一人称不中途硬切反派视角，不在场不凭空知情）；③ 地域、时代与行业常识不穿帮（拿不准的专业细节写日常博弈，不硬编外行词）。',
  };
}

function renderPlanText(plan) {
  const lines = [
    `<!-- short-benchmark: ${plan.benchmark} (stage=plan) -->`,
    `# 短篇对标拆文构思包：《${plan.benchmark}》`,
    '',
  ];
  const m = plan.meta;
  const metaBits = [
    m.genre_detected ? `题材：${m.genre_detected}（映射流派包：${m.mapped_genre_pack}${m.same_genre === true ? '·同题材' : m.same_genre === false ? '·不同题材，只借结构不借语感' : ''}）` : '',
    m.word_count ? `字数：${m.word_count}` : '',
    m.reversal_type ? `反转：${m.reversal_type}` : '',
    m.voice_metrics && m.voice_metrics.ending_type ? `收尾：${m.voice_metrics.ending_type}` : '',
    m.voice_metrics && m.voice_metrics.paywall_ratio != null ? `付费断点：${Math.round(m.voice_metrics.paywall_ratio * 100)}%` : '',
    m.voice_metrics && m.voice_metrics.hook_rate != null ? `卡点率：${Math.round(m.voice_metrics.hook_rate * 100)}%` : '',
  ].filter(Boolean);
  if (metaBits.length) lines.push(`- 元数据：${metaBits.join('｜')}`);
  const s = plan.sections;
  const pushSec = (title, body) => {
    if (body) lines.push('', `## ${title}`, body);
  };
  pushSec('故事核与八成守旧、两成换新', s.story_core);
  pushSec('开篇与收尾写法', [s.opening_analysis ? `【开篇】\n${s.opening_analysis}` : '', s.ending_analysis ? `【收尾】\n${s.ending_analysis}` : ''].filter(Boolean).join('\n'));
  pushSec('五段结构与情绪起伏', [s.five_beats, s.emotional_curve ? `【情感曲线】\n${s.emotional_curve}` : '', s.expectations ? `【期待感】\n${s.expectations}` : ''].filter(Boolean).join('\n'));
  pushSec('爆点与付费断点', s.burst_and_paywall);
  pushSec('剧情段与连环剧情', [s.plot_chains ? `### 连环剧情\n${s.plot_chains}` : '', s.plot_units ? `### 剧情段\n${s.plot_units}` : '', s.unit_match_evaluation ? `### 借用前先核对三件事（剧情、人物、场合）\n${s.unit_match_evaluation}` : ''].filter(Boolean).join('\n\n'));
  pushSec('反转与报应写法', s.reversal);
  pushSec('人物反差、人物关系与钩子回收', [s.characters, s.hook_recovery ? `【钩子回收】\n${s.hook_recovery}` : '', s.special_mechanics ? `【核心机制/悬念信息差】\n${s.special_mechanics}` : ''].filter(Boolean).join('\n'));
  pushSec('主结构与可复用结构', [s.main_structure, s.reusable_structures].filter(Boolean).join('\n'));
  pushSec('核心场面信息展开', s.scene_progression);
  pushSec('精简情节节点', s.plot_nodes_skeleton);
  pushSec('源文短板与避坑提醒', s.pitfalls);
  if (plan.secondaries.length) {
    lines.push(
      '',
      '## 顺带参考（只借 1–2 条结构，不借语感）',
      ...plan.secondaries.map((sec) => `- 《${sec.name}》：${sec.reusable}`)
    );
  }
  lines.push('', '> 用法：沿用同题材读者最买账的八成经典套路和付费节奏，换新点、人设、专名、物件和桥段顺序必须全部重写。');
  return `${lines.join('\n')}\n`;
}

function renderDraftText(draft) {
  const stageLabels = { opening: '开篇导语批', mid: '中段交锋/卡点批', climax: '高潮打脸/清算批' };
  const lines = [
    `<!-- short-benchmark: ${draft.benchmark} (stage=${draft.stage}, same_genre=${draft.same_genre}) -->`,
    `# 短篇对标落稿锚点（${stageLabels[draft.stage] || draft.stage}）：《${draft.benchmark}》`,
    `> ${draft.guardrail}`,
  ];
  if (draft.use_benchmark_slice && draft.slice) {
    lines.push(
      '',
      `## 原文例段 ${draft.slice.index}｜${draft.slice.title}${draft.slice.pos_note ? ` ${draft.slice.pos_note}` : ''}`,
      draft.slice.text,
      ...(draft.slice.rhythm_note ? [`- 节奏注：${trimCap(draft.slice.rhythm_note, 90)}`] : [])
    );
  } else if (!draft.same_genre) {
    lines.push(
      '',
      `- 不同题材提醒（只借冲突节奏，不借文风）：对标属「${draft.genre_detected || draft.mapped_genre_pack}」，已跳过原文例段和对白短例。`,
      ...(draft.rhythm_hint ? [`- 可借节奏注：${trimCap(draft.rhythm_hint, 90)}`] : [])
    );
  } else {
    lines.push('', '- 提示：对标 `写作手法.md` 未找到对应原文例段，改用本篇流派包 4–5 节校准语感。');
  }
  if (Array.isArray(draft.stage_plot_units) && draft.stage_plot_units.length) {
    lines.push('', `## 本段冲突与卡点\n${formatDraftUnitCompact(draft.stage_plot_units[0])}`);
  } else if (draft.scene_progression) {
    lines.push('', `## 核心场面信息展开参考\n${formatSceneProgressionRow(draft.scene_progression)}`);
  }
  if (draft.same_genre && Array.isArray(draft.golden_quotes) && draft.golden_quotes.length) {
    lines.push(
      '',
      `## 对白与反讽短例（最多 2 条，借辣度禁抄原句）\n${draft.golden_quotes.slice(0, 2).map(formatDraftQuote).join('\n')}`
    );
  }
  return `${lines.join('\n')}\n`;
}

function renderReviseText(rev) {
  const lines = [
    `<!-- short-benchmark: ${rev.benchmark} (stage=revise, same_genre=${rev.same_genre}) -->`,
    `# 短篇对标精修与去味核对：《${rev.benchmark}》`,
    `> ${rev.guardrail}`,
  ];
  if (rev.voice_targets) lines.push('', `## 文风参考数据\n- ${rev.voice_targets}`);
  if (rev.paywall_and_pacing) lines.push('', `## 付费卡点与节奏核对\n${rev.paywall_and_pacing}`);
  if (rev.ending_analysis) lines.push('', `## 收尾与首尾呼应核对\n${rev.ending_analysis}`);
  if (rev.pitfalls) lines.push('', `## 源文短板与避坑红线\n${rev.pitfalls}`);
  if (Array.isArray(rev.golden_quotes) && rev.golden_quotes.length) {
    lines.push('', `## 好句与情绪打磨参考（只学节奏与反差，禁抄原句）\n${rev.golden_quotes.map(formatGoldenQuote).join('\n')}`);
  } else if (!rev.same_genre) {
    lines.push('', '- 不同题材提醒（只借结构，不借文风）：已跳过不同题材的好句，仅保留节奏、付费比例和通用避坑项。');
  }
  if (rev.state_check) {
    lines.push('', renderStateCheckText(rev.state_check).trim());
  }
  return `${lines.join('\n')}\n`;
}

function renderStateCheckText(res) {
  if (!res.has_body) return `${res.message}\n`;
  const lines = [
    `# 短篇分批状态自核（已写 ${res.section_count} 段/节，共 ${res.total_chars} 字）`,
    res.declared_characters.length ? `- 设定声明角色：${res.declared_characters.join('、')}` : '- 设定声明角色：未从 设定.md 解析到',
    '',
    '| 节 | 字数 | 出场角色(次数) | 金额与数字 | 时间点 |',
    '|---|---:|---|---|---|',
  ];
  for (const s of res.sections) {
    lines.push(
      `| ${s.section} | ${s.chars} | ${s.declared_names.join('、') || '—'} | ${s.amounts.join('、') || '—'} | ${s.times.join('、') || '—'} |`
    );
  }
  if (Array.isArray(res.prop_ledger) && res.prop_ledger.length) {
    lines.push('', '## 关键道具与证物去向（防前节拿走或清空、后节又凭空冒出来）');
    for (const p of res.prop_ledger) {
      lines.push(`- **${p.item}**：${p.traces.join(' → ')}`);
    }
  }
  if (res.paragraph_rhythm && res.paragraph_rhythm.hint) {
    lines.push('', `## 段落呼吸提醒（只作参考，不拦）\n- ${res.paragraph_rhythm.hint}`);
  }
  lines.push('', `> ${res.checklist}`);
  return `${lines.join('\n')}\n`;
}

function parseArgs(argv) {
  const opts = { stage: '', project: '', benchmark: '', json: false, help: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') opts.help = true;
    else if (arg === '--stage' && argv[i + 1]) opts.stage = argv[++i];
    else if (arg.startsWith('--stage=')) opts.stage = arg.slice('--stage='.length);
    else if (arg === '--project' && argv[i + 1]) opts.project = argv[++i];
    else if (arg.startsWith('--project=')) opts.project = arg.slice('--project='.length);
    else if (arg === '--benchmark' && argv[i + 1]) opts.benchmark = argv[++i];
    else if (arg.startsWith('--benchmark=')) opts.benchmark = arg.slice('--benchmark='.length);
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
    process.stderr.write(`参数错误：${opts.error || '需要 --stage plan|opening|mid|climax|revise|state-check|all'}\n${USAGE}`);
    return 2;
  }

  if (opts.stage === 'state-check') {
    const res = buildStateCheck(opts.project);
    if (!res.ok) {
      process.stderr.write(`${res.error}\n`);
      return 2;
    }
    if (opts.json) process.stdout.write(`${JSON.stringify(res, null, 2)}\n`);
    else process.stdout.write(renderStateCheckText(res));
    return 0;
  }

  const located = locateBenchmarkDir(opts.project || null, opts.benchmark || null);
  if (located.error) {
    process.stderr.write(`${located.error}\n`);
    return 2;
  }
  if (!located.primary) {
    const message = located.disabled
      ? '作者已在 设定.md 声明不使用对标，已跳过对标召回，直接使用流派包。'
      : located.missingRegistered
        ? `设定.md 登记的主对标《${located.missingRegistered}》未在 对标/ 或 拆文库/ 中找到可用拆文，已跳过自动换书；请核对书名或先拆文。`
        : '未找到可用短篇对标拆文，请直接使用流派包。';
    const payload = {
      ok: true,
      found: false,
      disabled: Boolean(located.disabled),
      ...(located.missingRegistered ? { missing_registered: located.missingRegistered } : {}),
      stage: opts.stage,
      message,
    };
    if (opts.json) process.stdout.write(`${JSON.stringify(payload, null, 2)}\n`);
    else process.stdout.write(`${payload.message}\n`);
    return 0;
  }

  let projectGenrePack = null;
  let projectSettingsText = '';
  if (opts.project) {
    const absProj = path.resolve(opts.project);
    projectSettingsText = readUtf8(path.join(absProj, '设定.md')) || '';
    const rawGenre = extractGenreFromProject(absProj);
    if (rawGenre) {
      const resolved = resolveShortGenrePack(rawGenre);
      if (resolved && resolved.pack) projectGenrePack = resolved.pack.name;
    }
  }

  if (opts.stage === 'plan') {
    const plan = buildPlanPayload(located.primary, located.secondaries, projectGenrePack, projectSettingsText);
    if (opts.json) process.stdout.write(`${JSON.stringify({ ok: true, found: true, stage: 'plan', ...plan }, null, 2)}\n`);
    else process.stdout.write(renderPlanText(plan));
    return 0;
  }

  if (opts.stage === 'revise') {
    const rev = buildRevisePayload(located.primary, opts.project || null, projectGenrePack);
    if (opts.json) process.stdout.write(`${JSON.stringify({ ok: true, found: true, ...rev }, null, 2)}\n`);
    else process.stdout.write(renderReviseText(rev));
    return 0;
  }

  if (opts.stage === 'all') {
    const plan = buildPlanPayload(located.primary, located.secondaries, projectGenrePack, projectSettingsText);
    const slices = ['opening', 'mid', 'climax'].map((st) => buildDraftPayload(located.primary, st, projectGenrePack));
    const rev = buildRevisePayload(located.primary, opts.project || null, projectGenrePack);
    if (opts.json) {
      process.stdout.write(`${JSON.stringify({ ok: true, found: true, stage: 'all', plan, drafts: slices, revise: rev }, null, 2)}\n`);
    } else {
      process.stdout.write(`${renderPlanText(plan)}\n${slices.map(renderDraftText).join('\n')}\n${renderReviseText(rev)}`);
    }
    return 0;
  }

  const draft = buildDraftPayload(located.primary, opts.stage, projectGenrePack);
  if (opts.json) process.stdout.write(`${JSON.stringify({ ok: true, found: true, ...draft }, null, 2)}\n`);
  else process.stdout.write(renderDraftText(draft));
  return 0;
}

if (require.main === module) {
  process.exitCode = main();
}

module.exports = {
  mapGenreDetected,
  locateBenchmarkDir,
  parseVoiceSlices,
  parseSceneProgression,
  selectSceneProgressionForStage,
  parseShortPlotUnitsAndChains,
  selectShortUnitsForStage,
  parseGoldenQuotes,
  selectGoldenQuotesForStage,
  compressPlotNodes,
  buildPlanPayload,
  buildDraftPayload,
  buildRevisePayload,
  buildStateCheck,
  main,
};
