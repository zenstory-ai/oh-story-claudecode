#!/usr/bin/env node
"use strict";
/**
 * Deterministic downstream-contract validator for story-long-analyze outputs.
 *
 * Detects silent-degradation defects that pass basic non-empty checks yet cause
 * `build_architect_brief.js`, `build_writer_prompt.js`, or `render_relation_chart.py`
 * to silently extract empty recall or drop relationship edges.
 *
 * Usage:
 *   node scripts/validate_long_output.js [--json] [--stage stage1|stage3|stage4|stage5|stage6] <analysis-dir>
 *
 * Exit: 0 = pass, 1 = contract errors found, 2 = invalid arguments.
 */

const fs = require("fs");
const path = require("path");
const { decodeUtf8Strict } = require("./build_chapter_index.js");

const USAGE =
  "用法: node scripts/validate_long_output.js [--json] [--stage stage1|stage3|stage4|stage5|stage6] <拆文目录>\n";

const EXCLUDED_PLOT_FILES = new Set(["README.md", "故事线.md", "节奏.md", "情绪模块.md", "散落情节.md"]);

const REPORT_REQUIRED_SECTIONS = [
  "基本信息",
  "核心发现",
  "读者在追什么",
  "伏笔与冲突",
  "可借鉴套路",
  "写法技巧",
  "不建议模仿",
  "文风一句话",
];

function isNonEmptyFile(filePath) {
  try {
    const st = fs.statSync(filePath);
    return st.isFile() && st.size > 0;
  } catch {
    return false;
  }
}

function isDir(dirPath) {
  try {
    return fs.statSync(dirPath).isDirectory();
  } catch {
    return false;
  }
}

function readUtf8(filePath) {
  if (!isNonEmptyFile(filePath)) return null;
  try {
    return decodeUtf8Strict(fs.readFileSync(filePath)).replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  } catch {
    return null;
  }
}

function visibleChars(str) {
  return Array.from(String(str || "").replace(/\s+/g, "")).length;
}

const STUB_PLACEHOLDER_RE = /(?:^|[\s>])\[(?:待补充|待填写|待补全|待完善|TODO|TBD)\](?:[\s]|$)/m;
const SCENE_PLACEHOLDER_RE =
  /^(?:\{[^}]*\}|\[(?:待补充|待填写|待补全|待完善|待填|示例|TODO|TBD)\]|(?:待填|待补|示例|TODO|TBD)|…+|\.{3,}|[-—–]+)$/i;

function isPlaceholder(val) {
  const t = String(val || "").trim();
  return !t || /^\{[^}]+\}$/.test(t) || /^\[(?:待补充|待填写|待补全|待完善|TODO|TBD)\]$/.test(t);
}

function isScenePlaceholderCell(val) {
  const t = String(val || "").trim();
  if (!t) return true;
  if (isPlaceholder(t) || SCENE_PLACEHOLDER_RE.test(t)) return true;
  if (/\{[^}]+\}/.test(t)) return true;
  return false;
}

function extractMarkdownSection(text, headingRe) {
  if (!text) return "";
  const lines = text.split("\n");
  let start = -1;
  let level = 2;
  for (let i = 0; i < lines.length; i += 1) {
    const m = /^(#{1,6})\s+(.+)$/.exec(lines[i].trim());
    if (m && headingRe.test(m[2].trim())) {
      start = i + 1;
      level = m[1].length;
      break;
    }
  }
  if (start === -1) return "";
  const out = [];
  for (let i = start; i < lines.length; i += 1) {
    const m = /^(#{1,6})\s+/.exec(lines[i].trim());
    if (m && m[1].length <= level) break;
    out.push(lines[i]);
  }
  return out.join("\n").trim();
}

function parseMarkdownTables(text) {
  if (!text) return [];
  const lines = text.split("\n");
  const tables = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i].trim();
    const sep = i + 1 < lines.length ? lines[i + 1].trim() : "";
    if (
      line.startsWith("|") &&
      sep.includes("|") &&
      sep.includes("-") &&
      /^[\s:|-]+$/.test(sep)
    ) {
      const parseRow = (rowLine) =>
        rowLine
          .trim()
          .replace(/^\|+|(?<!\\)\|+$/g, "")
          .split(/(?<!\\)\|/)
          .map((c) => c.trim().replace(/\\\|/g, "|"));
      const header = parseRow(line);
      const rows = [];
      i += 2;
      while (i < lines.length && lines[i].trim().startsWith("|")) {
        const cells = parseRow(lines[i]);
        if (cells.some(Boolean)) rows.push(cells);
        i += 1;
      }
      tables.push({ header, rows });
      continue;
    }
    i += 1;
  }
  return tables;
}

function extractStyleSlices(text) {
  if (!text) return [];
  const lines = text.split("\n");
  const slices = [];
  let i = 0;
  while (i < lines.length) {
    const h = /^###\s+(.+)$/.exec(lines[i].trim());
    if (h && /(?:切片|片段|原文|锚点)/.test(h[1])) {
      const title = h[1].trim();
      let j = i + 1;
      const fencedLines = [];
      const plainLines = [];
      let inFence = false;
      let sawFence = false;
      while (j < lines.length && (inFence || !/^#{1,3}\s+/.test(lines[j].trim()))) {
        const ln = lines[j];
        if (/^\s*```/.test(ln)) {
          inFence = !inFence;
          sawFence = true;
          j += 1;
          continue;
        }
        if (inFence) fencedLines.push(ln);
        else if (!sawFence) plainLines.push(ln);
        j += 1;
      }
      const rawLines = sawFence
        ? fencedLines
        : plainLines.filter((ln) => !/^\s*\*{0,2}(?:出处|示范点|来源|基调|场景|学什么)\*{0,2}\s*[：:]/.test(ln));
      const cleaned = rawLines
        .map((ln) => ln.replace(/^>\s?/, "").trim())
        .filter((ln) => ln && !/^\{[^}]+\}$/.test(ln))
        .join("\n")
        .trim();
      slices.push({ title, chars: visibleChars(cleaned) });
      i = j;
      continue;
    }
    i += 1;
  }
  return slices;
}

function validateStage1(root, errors, warnings, checked, requirePresent = false) {
  const ch1Path = path.join(root, "章节", "第1章_深度拆解.md");
  const ch1Text = readUtf8(ch1Path);
  if (ch1Text === null) {
    if (requirePresent) {
      errors.push("Stage 1 缺少主产物：章节/第1章_深度拆解.md");
    }
  } else {
    checked.push("章节/第1章_深度拆解.md");
    const goldenLabels = ["开篇钩子", "爽点分析", "章尾钩子", "可借鉴要素"];
    let hits = 0;
    for (const label of goldenLabels) {
      const m = new RegExp(`\\*{2}${label}\\*{2}[^：:\\n]*[：:]\\s*([^\\n]+)`).exec(ch1Text);
      if (m && !isPlaceholder(m[1])) hits += 1;
    }
    if (hits < 2) {
      errors.push("章节/第1章_深度拆解.md 缺少可被下游提取的加粗核心字段（**开篇钩子**/**爽点分析**/**章尾钩子**/**可借鉴要素** 至少需 2 项）");
    }
    const coreHookMatch = /\*{2}(?:开篇情绪走法|开篇核心梗情绪模型)\*{2}[：:]\s*([^\n]+)/.exec(ch1Text);
    if (coreHookMatch && isPlaceholder(coreHookMatch[1])) {
      errors.push("章节/第1章_深度拆解.md 「**开篇情绪走法**」仍为模板占位符");
    }
  }
  const previewPath = path.join(root, "快速预览.md");
  const previewText = readUtf8(previewPath);
  if (previewText === null) {
    if (requirePresent) {
      errors.push("Stage 1 缺少主产物：快速预览.md");
    }
  } else {
    checked.push("快速预览.md");
    for (const sec of ["基本信息", "黄金三章评分"]) {
      if (!new RegExp(`^#{2,3}\\s+${sec}(?:\\s|$|（|\\()`, "m").test(previewText)) {
        errors.push(`快速预览.md 缺少必需小节：${sec}`);
      }
    }
    if (STUB_PLACEHOLDER_RE.test(previewText)) {
      errors.push("快速预览.md 仍残留未填写的模板占位符");
    }
  }
}

function validateStage3(root, errors, warnings, checked, requirePresent = false) {
  const plotDir = path.join(root, "剧情");

  // 1) 剧情/情绪模块.md
  const emPath = path.join(plotDir, "情绪模块.md");
  const emText = readUtf8(emPath);
  if (emText === null) {
    if (requirePresent) {
      errors.push("Stage 3 缺少主产物：剧情/情绪模块.md");
    }
  }
  if (emText !== null) {
    checked.push("剧情/情绪模块.md");
    const cards = [];
    let cur = null;
    for (const raw of emText.split("\n")) {
      const hm = /^###\s+(EM-\d+[^\n]*)$/.exec(raw.trim());
      if (hm) {
        if (cur) cards.push(cur);
        cur = { title: hm[1].trim(), lines: [] };
        continue;
      }
      if (cur && /^#{1,2}\s+/.test(raw.trim())) {
        cards.push(cur);
        cur = null;
        continue;
      }
      if (cur) cur.lines.push(raw);
    }
    if (cur) cards.push(cur);
    if (!cards.length) {
      errors.push("剧情/情绪模块.md 缺少可被下游召回的 `### EM-001 ...` 模块卡（build_writer_prompt.js 将静默召回空列表）");
    } else {
      const coreLabels = ["读者想看什么", "情绪链", "戏剧单元", "可替换项", "不可照搬"];
      for (const card of cards) {
        const body = card.lines.join("\n");
        let filled = 0;
        for (const label of coreLabels) {
          const mTbl = new RegExp(`^\\|\\s*\\*{0,2}${label}\\*{0,2}\\s*\\|\\s*([^|\\n]+)`, "m").exec(body);
          const mLst = new RegExp(`^\\s*[-*+]\\s*\\*{0,2}${label}\\*{0,2}\\s*[：:]\\s*(.+)$`, "m").exec(body);
          const val = (mTbl && mTbl[1]) || (mLst && mLst[1]) || "";
          if (!isPlaceholder(val)) filled += 1;
        }
        if (filled < 2) {
          errors.push(`剧情/情绪模块.md 卡片「${card.title}」缺少有效核心字段（读者想看什么/情绪链/戏剧单元/不可照搬）`);
        }
      }
    }
  }

  // 2) 剧情/节奏.md
  const rhPath = path.join(plotDir, "节奏.md");
  const rhText = readUtf8(rhPath);
  if (rhText === null) {
    if (requirePresent) {
      errors.push("Stage 3 缺少主产物：剧情/节奏.md");
    }
  }
  if (rhText !== null) {
    checked.push("剧情/节奏.md");
    let rhCount = 0;
    let trCount = 0;
    let badRhRows = 0;
    let badTrRows = 0;
    for (const raw of rhText.split("\n")) {
      const trimmed = raw.trim();
      if (/^\|\s*RH-\d+\s*\|/.test(trimmed)) {
        if (/^\|\s*RH-\d+\s*\|([^|\n]+\|){5,}/.test(trimmed)) rhCount += 1;
        else badRhRows += 1;
      }
      if (/^\|\s*TR-\d+\s*\|/.test(trimmed)) {
        if (/^\|\s*TR-\d+\s*\|([^|\n]+\|){6,}/.test(trimmed)) trCount += 1;
        else badTrRows += 1;
      }
    }
    if (rhCount === 0 && trCount === 0 && badRhRows === 0 && badTrRows === 0) {
      errors.push("剧情/节奏.md 缺少标准表格行 RH-xxx（≥6列）或 TR-xxx（≥7列），下游节奏召回将静默为空");
    } else {
      if (badRhRows > 0) errors.push(`剧情/节奏.md 有 ${badRhRows} 行 RH-xxx 不足 6 列，将被下游节奏召回静默跳过`);
      if (badTrRows > 0) errors.push(`剧情/节奏.md 有 ${badTrRows} 行 TR-xxx 不足 7 列，build_writer_prompt.js 将静默跳过`);
      if (rhCount === 0 && badRhRows === 0) warnings.push("剧情/节奏.md 未检出 RH-xxx（≥6列）爽点循环表格行");
      if (trCount === 0 && badTrRows === 0) warnings.push("剧情/节奏.md 未检出 TR-xxx（≥7列）情绪触动点表格行（build_writer_prompt.js 将静默跳过）");
    }
    const hasSceneProgHeading = /^#{2,3}\s+核心场面信息展开(?:\s|$|（|\()/m.test(rhText);
    if (hasSceneProgHeading) {
      const spSec = extractMarkdownSection(rhText, /^核心场面信息展开(?:\s|$|（|\()/);
      const spTables = parseMarkdownTables(spSec).filter((t) => t.header.length >= 5);
      if (!spTables.length) {
        errors.push("剧情/节奏.md 存在「## 核心场面信息展开」但缺少 ≥5 列 Markdown 表格");
      } else {
        const validRows = spTables
          .flatMap((t) => t.rows)
          .filter((r) => r.length >= 5 && r.slice(0, 5).every((c) => !isScenePlaceholderCell(c)));
        if (!validRows.length) {
          errors.push("剧情/节奏.md 「## 核心场面信息展开」缺少至少 1 行有效非占位数据（需填满 5 列，不可留占位符）");
        } else if (validRows.length > 4) {
          warnings.push(`剧情/节奏.md 「## 核心场面信息展开」共 ${validRows.length} 行（建议仅挑全书最关键 1–3 场，避免逐章罗列）`);
        }
      }
    }
    if (/^#{2,3}\s+关键信息推进表(?:\s|$|（|\()/m.test(rhText)) {
      const infoSec = extractMarkdownSection(rhText, /^关键信息推进表(?:\s|$|（|\()/);
      const infoTables = parseMarkdownTables(infoSec);
      if (infoTables.length && infoTables[0].header.length < 7) {
        warnings.push("剧情/节奏.md 「## 关键信息推进表」不足 7 列（建议包含「读者与角色信息差」列，避免与下游按列位解析错位）");
      }
    }
    if (/^#{2,3}\s+伏笔跨章表(?:\s|$|（|\()/m.test(rhText)) {
      const fsSec = extractMarkdownSection(rhText, /^伏笔跨章表(?:\s|$|（|\()/);
      const fsTables = parseMarkdownTables(fsSec).filter((t) => t.header.length >= 5);
      const fsRows = fsTables.flatMap((t) => t.rows).filter((r) => r.length >= 5 && !isPlaceholder(r[0]) && !isPlaceholder(r[1]));
      if (!fsTables.length || !fsRows.length) {
        errors.push("剧情/节奏.md 存在「## 伏笔跨章表」但缺少有效 ≥5 列非占位数据行");
      }
    }
  }

  // 3) 剧情/故事线.md
  const slPath = path.join(plotDir, "故事线.md");
  const slText = readUtf8(slPath);
  if (slText !== null) {
    checked.push("剧情/故事线.md");
    const fwSec = extractMarkdownSection(slText, /^(?:故事框架|宏观骨架|宏观框架|总骨架)/) || slText;
    const fwTables = parseMarkdownTables(fwSec);
    const dataRows = fwTables.flatMap((t) => t.rows).filter((r) => r.length >= 2 && !isPlaceholder(r[1]));
    if (dataRows.length < 2) {
      errors.push("剧情/故事线.md 缺少有效故事框架表格（至少 2 行非占位字段），写核心设定时将读不到主线框架与核心卖点");
    } else if (!/核心卖点|换新点|核心梗母本|微创新/.test(slText)) {
      warnings.push("剧情/故事线.md 未写明「核心卖点与换新点」（建议补齐沿用经典与换新点）");
    }
    if (/^#{2,3}\s+(?:各阶段怎么推进|阶段节奏骨架)(?:\s|$|（|\()/m.test(slText)) {
      const stSec = extractMarkdownSection(slText, /^(?:各阶段怎么推进|阶段节奏骨架)(?:\s|$|（|\()/);
      const stTables = parseMarkdownTables(stSec).filter((t) => t.header.length >= 4);
      const stRows = stTables.flatMap((t) => t.rows).filter((r) => r.length >= 4 && !isPlaceholder(r[0]) && !isPlaceholder(r[2]));
      if (!stTables.length || !stRows.length) {
        errors.push("剧情/故事线.md 存在「## 各阶段怎么推进」但缺少有效 ≥4 列非占位阶段行");
      }
    }
  }

  // 4) 剧情/README.md + linked unit cards
  const readmePath = path.join(plotDir, "README.md");
  const readmeText = readUtf8(readmePath);
  if (readmeText !== null) {
    checked.push("剧情/README.md");
    const chainSec = extractMarkdownSection(readmeText, /^剧情链清单/);
    if (!chainSec) {
      warnings.push("剧情/README.md 缺少「剧情链清单」小节（卷纲排布将读不到连环剧情）");
    } else {
      const chainRows = parseMarkdownTables(chainSec)
        .flatMap((t) => t.rows)
        .filter((r) => r.length >= 4 && !isPlaceholder(r[0]));
      if (!chainRows.length) {
        errors.push("剧情/README.md 「剧情链清单」缺少有效 ≥4 列数据行");
      }
    }
    const unitSec = extractMarkdownSection(readmeText, /^剧情单元清单/);
    if (!unitSec) {
      errors.push("剧情/README.md 缺少「剧情单元清单」小节，下游卷纲/细纲召回将无法枚举剧情单元");
    } else {
      const unitRows = parseMarkdownTables(unitSec)
        .flatMap((t) => t.rows)
        .filter((r) => r.length >= 2 && !isPlaceholder(r[0]));
      if (!unitRows.length) {
        errors.push("剧情/README.md 「剧情单元清单」无有效单元行");
      } else {
        const plotDirResolved = path.resolve(plotDir);
        const plotDirPrefix = `${plotDirResolved}${path.sep}`;
        for (const r of unitRows) {
          const rawCell = r[0].trim();
          const mdLink = /^\[([^\]]+)\]\(([^)]+)\)$/.exec(rawCell);
          const fileName = (mdLink ? mdLink[2] : rawCell)
            .replace(/`/g, "")
            .replace(/^\.\//, "")
            .replace(/^剧情\//, "")
            .trim();
          if (!fileName) continue;
          const unitFile = path.resolve(plotDirResolved, fileName.endsWith(".md") ? fileName : `${fileName}.md`);
          if (!unitFile.startsWith(plotDirPrefix)) {
            errors.push(`剧情/README.md 引用的单元路径越出 剧情/ 目录：${rawCell}`);
            continue;
          }
          if (!isNonEmptyFile(unitFile)) {
            errors.push(`剧情/README.md 引用的单元文件缺失或为空：剧情/${path.basename(unitFile)}`);
            continue;
          }
          const unitText = readUtf8(unitFile) || "";
          const hasKvTable = parseMarkdownTables(unitText).some(
            (t) => t.header.length >= 2 && /项目/.test(t.header[0]) && t.rows.some((row) => row.length >= 2 && !isPlaceholder(row[1]))
          );
          if (!hasKvTable) {
            errors.push(`剧情/${path.basename(unitFile)} 缺少「| 项目 | 内容 |」键值表，build_architect_brief.js 细纲召回将静默返回空`);
          }
        }
      }
    }
  } else if (isDir(plotDir)) {
    const unitFiles = fs
      .readdirSync(plotDir)
      .filter((n) => n.endsWith(".md") && !EXCLUDED_PLOT_FILES.has(n));
    for (const name of unitFiles) {
      const unitText = readUtf8(path.join(plotDir, name)) || "";
      const hasKvTable = parseMarkdownTables(unitText).some(
        (t) => t.header.length >= 2 && /项目/.test(t.header[0]) && t.rows.some((row) => row.length >= 2 && !isPlaceholder(row[1]))
      );
      if (!hasKvTable) {
        warnings.push(`剧情/${name} 缺少「| 项目 | 内容 |」键值表`);
      }
    }
  }
}

function validateStage4(root, errors, warnings, checked, requirePresent = false) {
  const relPath = path.join(root, "角色", "角色关系.md");
  const relText = readUtf8(relPath);
  if (relText === null && requirePresent) {
    errors.push("Stage 4 缺少主产物：角色/角色关系.md");
  }
  if (relText !== null) {
    checked.push("角色/角色关系.md");
    const isRelationTable = (t) => {
      if (t.header.length < 5) return false;
      const hasPairCol = t.header.some((h) => (/主体/.test(h) && /客体/.test(h)) || h === "关系方向");
      const hasSrc = t.header.some((h) => /^(?:主体|角色A|人物A|A|甲)$/.test(h));
      const hasTgt = t.header.some((h) => /^(?:客体|角色B|人物B|B|乙)$/.test(h));
      return hasPairCol || (hasSrc && hasTgt);
    };
    const tables = parseMarkdownTables(relText).filter(isRelationTable);
    if (!tables.length) {
      errors.push("角色/角色关系.md 缺少 ≥5 列标准关系表（含「主体 → 客体」或成对主体/客体表头），关系图与下游张力召回将失效");
    } else {
      const ARROW_TOKENS = ["<->", "<=>", "-->", "↔", "⇔", "→", "->", "⇒", "=>", "—>", "－>"];
      const splitByArrows = (text) => {
        const parts = [];
        let buf = "";
        for (let i = 0; i < text.length; ) {
          const tok = ARROW_TOKENS.find((t) => text.startsWith(t, i));
          if (tok) {
            parts.push(buf.trim());
            buf = "";
            i += tok.length;
          } else {
            buf += text[i];
            i += 1;
          }
        }
        parts.push(buf.trim());
        return parts;
      };
      const hasValidArrowPair = (text) => {
        const parts = splitByArrows(text);
        return parts.length >= 2 && parts.every((p) => p.length > 0 && !isPlaceholder(p));
      };
      let validEdges = 0;
      let badPairRows = 0;
      let hasFaction = false;
      let hasKnowledge = false;
      for (const tbl of tables) {
        const hdrJoined = tbl.header.join("|");
        if (/阵营/.test(hdrJoined)) hasFaction = true;
        if (/知情/.test(hdrJoined)) hasKnowledge = true;
        const pairIdx = tbl.header.findIndex((h) => (/主体/.test(h) && /客体/.test(h)) || h === "关系方向");
        const srcIdx = tbl.header.findIndex((h) => /^(?:主体|角色A|人物A|A|甲)$/.test(h));
        const tgtIdx = tbl.header.findIndex((h) => /^(?:客体|角色B|人物B|B|乙)$/.test(h));
        for (const r of tbl.rows) {
          if (pairIdx >= 0) {
            const pair = (r[pairIdx] || "").trim();
            if (isPlaceholder(pair)) continue;
            if (hasValidArrowPair(pair)) {
              validEdges += 1;
            } else {
              badPairRows += 1;
            }
          } else if (srcIdx >= 0 && tgtIdx >= 0) {
            const src = (r[srcIdx] || "").trim();
            const tgt = (r[tgtIdx] || "").trim();
            if (isPlaceholder(src) && isPlaceholder(tgt)) continue;
            if (!isPlaceholder(src) && !isPlaceholder(tgt)) validEdges += 1;
            else badPairRows += 1;
          }
        }
      }
      if (validEdges === 0) {
        errors.push("角色/角色关系.md 未检出含 `→`/`↔` 方向箭头的有效关系行，render_relation_chart.py 将生成空图");
      } else if (badPairRows > 0) {
        errors.push(`角色/角色关系.md 有 ${badPairRows} 行「主体 → 客体」缺少箭头或单侧为空（需如 A → B），将被关系图脚本静默丢弃`);
      }
      if (!hasFaction || !hasKnowledge) {
        warnings.push("角色/角色关系.md 未包含推荐列「关系阵营」「知情状态」");
      }
    }
  }
  const cheatPath = path.join(root, "设定", "世界观", "金手指.md");
  const cheatText = readUtf8(cheatPath);
  if (cheatText !== null && !/无明显金手指/.test(cheatText)) {
    checked.push("设定/世界观/金手指.md");
    const kvTables = parseMarkdownTables(cheatText).filter(
      (t) => t.header.length >= 2 && /项目|字段/.test(t.header[0])
    );
    if (kvTables.length) {
      const validRows = kvTables.flatMap((t) => t.rows).filter((r) => r.length >= 2 && !isPlaceholder(r[1]));
      if (validRows.length < 2) {
        errors.push("设定/世界观/金手指.md 存在键值表但有效非占位行不足 2 行");
      }
    }
  }
}

function validateStage5(root, errors, warnings, checked, requirePresent = false) {
  const reportPath = path.join(root, "拆文报告.md");
  const reportText = readUtf8(reportPath);
  if (reportText === null && requirePresent) {
    errors.push("Stage 5 缺少主产物：拆文报告.md");
  }
  if (reportText !== null) {
    checked.push("拆文报告.md");
    const missing = REPORT_REQUIRED_SECTIONS.filter(
      (sec) => !new RegExp(`^#{2,3}\\s+${sec}(?:\\s|$|（|\\()`, "m").test(reportText)
    );
    if (missing.length) {
      errors.push(`拆文报告.md 缺少下游依赖小节：${missing.join("、")}`);
    }
    if (/\{(?:靠什么让读者追下去|套路名|技巧名|总章数|题材)\}/.test(reportText) || STUB_PLACEHOLDER_RE.test(reportText)) {
      errors.push("拆文报告.md 仍残留未填写的模板占位符");
    }
  }
}

function validateStage6(root, errors, warnings, checked, requirePresent = false) {
  const stylePath = path.join(root, "文风.md");
  const styleText = readUtf8(stylePath);
  if (styleText === null && requirePresent) {
    errors.push("Stage 6 缺少主产物：文风.md");
  }
  if (styleText !== null) {
    checked.push("文风.md");
    if (!/文风可用\s*[：:]\s*是/.test(styleText)) {
      errors.push("文风.md 缺少「文风可用：是」标记，写作侧检索将视为不可用");
    }
    if (!/^#{2,3}\s+竖屏网感量化指标/m.test(styleText)) {
      errors.push("文风.md 缺少「## 竖屏网感量化指标」小节");
    }
    const hasFormula = /^#{2,3}\s+(?:常用场景写法|高网感技法公式卡)/m.test(styleText);
    const hasLegacyTech = /^#{2,3}\s+可借鉴技巧/m.test(styleText);
    if (!hasFormula && !hasLegacyTech) {
      errors.push("文风.md 缺少「## 常用场景写法」（或旧版「## 高网感技法公式卡」/「## 可借鉴技巧」）小节");
    } else if (!hasFormula) {
      warnings.push("文风.md 尚未包含「## 常用场景写法」场景写法表");
    }
    const slices = extractStyleSlices(styleText);
    if (slices.length < 3) {
      errors.push(`文风.md 可被下游提取的原文例段不足 3 段（检出 ${slices.length} 段，须含 \`### 片段 A — 基调：...｜场景：...\`）`);
    } else {
      const weak = slices.filter((s) => s.chars < 80);
      if (weak.length) {
        errors.push(`文风.md 有 ${weak.length} 段原文例段正文不足 80 字或仍为占位符（${weak.map((w) => w.title).join("、")}），下游将收到空段落`);
      }
      const untagged = slices.filter((s) => !/基调|场景/.test(s.title));
      if (untagged.length === slices.length) {
        warnings.push("文风.md 原文例段标题建议标明「基调：…｜场景：…」以支持写前按场景精准匹配");
      }
    }
    if (/^#{2,3}\s+(?:好句与出彩台词|金句与读者共鸣语料)(?:\s|$|（|\()/m.test(styleText)) {
      const qSec = extractMarkdownSection(styleText, /^(?:好句与出彩台词|金句与读者共鸣语料)(?:\s|$|（|\()/);
      const qTables = parseMarkdownTables(qSec).filter((t) => t.header.length >= 4);
      const qRows = qTables
        .flatMap((t) => t.rows)
        .filter(
          (r) =>
            r.length >= 4 &&
            r.slice(0, 3).every((c) => !isScenePlaceholderCell(c)) &&
            !isPlaceholder(r[3]) &&
            !SCENE_PLACEHOLDER_RE.test(String(r[3] || "").trim())
        );
      if (!qTables.length || !qRows.length) {
        errors.push("文风.md 存在「## 好句与出彩台词」但缺少有效 ≥4 列非占位数据行");
      }
    }
    if (/\{(?:200–300\s*字连续原文|段长中位数|对白推拉方式)\}/.test(styleText) || STUB_PLACEHOLDER_RE.test(styleText)) {
      errors.push("文风.md 仍残留未填写的模板占位符");
    }
  }
}

function validateLongOutput(dirPath, options = {}) {
  const root = path.resolve(dirPath);
  const errors = [];
  const warnings = [];
  const checked = [];
  if (!isDir(root)) {
    return { ok: false, root, errors: [`目录不存在：${root}`], warnings, checked };
  }
  const stage = options && options.stage ? String(options.stage).toLowerCase() : null;
  const requirePresent = Boolean(options && options.requirePresent);
  if (stage === "stage1") validateStage1(root, errors, warnings, checked, requirePresent);
  if (!stage || stage === "stage3") validateStage3(root, errors, warnings, checked, requirePresent);
  if (!stage || stage === "stage4") validateStage4(root, errors, warnings, checked, requirePresent);
  if (!stage || stage === "stage5") validateStage5(root, errors, warnings, checked, requirePresent);
  if (!stage || stage === "stage6") validateStage6(root, errors, warnings, checked, requirePresent);
  return { ok: errors.length === 0, root, errors, warnings, checked };
}

function main(argv) {
  if (argv.includes("--help") || argv.includes("-h")) {
    process.stdout.write(USAGE);
    return 0;
  }
  let wantJson = false;
  let stage = null;
  const positional = [];
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--json") wantJson = true;
    else if (arg === "--stage") {
      if (i + 1 >= argv.length) {
        process.stderr.write(`缺少 --stage 参数值\n${USAGE}`);
        return 2;
      }
      i += 1;
      stage = argv[i];
      if (!["stage1", "stage3", "stage4", "stage5", "stage6"].includes(stage)) {
        process.stderr.write(`非法 --stage 值: ${stage}\n${USAGE}`);
        return 2;
      }
    } else if (arg.startsWith("--")) {
      process.stderr.write(`未知参数: ${arg}\n${USAGE}`);
      return 2;
    } else {
      positional.push(arg);
    }
  }
  if (positional.length !== 1) {
    process.stderr.write(`需要且仅需要 1 个拆文目录路径。\n${USAGE}`);
    return 2;
  }
  const result = validateLongOutput(positional[0], { stage, requirePresent: Boolean(stage) });
  if (wantJson) {
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  } else if (result.ok) {
    process.stdout.write(
      `PASS: ${result.root} (checked ${result.checked.length} files${
        result.warnings.length ? `; warnings: ${result.warnings.join("; ")}` : ""
      })\n`
    );
  } else {
    process.stdout.write(`FAIL: ${result.root}\n${result.errors.map((e) => `- ${e}`).join("\n")}\n`);
  }
  return result.ok ? 0 : 1;
}

if (require.main === module) {
  process.exitCode = main(process.argv.slice(2));
}

module.exports = {
  validateLongOutput,
  extractStyleSlices,
  REPORT_REQUIRED_SECTIONS,
};
