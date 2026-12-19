'use strict';

/**
 * 长篇专属 AI 句式检测规则与阈值配置（单章 ~2,000–3,500 字尺度）。
 *
 * 与 ai-patterns-short.js 物理隔离：长篇专属规则（过度精炼短段、低连接密度/干硬镜头报幕体、
 * 闲笔材质摆设过密）与长篇阈值/白话文案均内聚于此，不与短篇逻辑混写。
 */

// 过度精炼短段：仅抓极端“提纲/电报体”（大量 ≤10 字极碎叙述段且几乎无自然虚词），
// 不误伤手机竖屏网文正常的 15-30 字短段节奏。只做 advisory，禁止机械注水。
const OVERCOMPRESSED_PROSE_PARTICLE_PATTERN = /[的了就着过呢吧啊呀嘛]/g;
const OVERCOMPRESSED_PROSE_MIN_CHARS = 1200;
const OVERCOMPRESSED_PROSE_MIN_PARAS = 45;
const OVERCOMPRESSED_PROSE_SHORT_MAX_CHARS = 10;
const OVERCOMPRESSED_PROSE_SHORT_RATIO = 0.55;
const OVERCOMPRESSED_PROSE_PARTICLE_PER_KILO = 50;

// 低连接密度：长篇引号外叙述包含两条互补分支（均仅 advisory）：
//   1) 极碎大纲电报体：≥50% 叙述句 ≤10 字、功能词与白话连接双低且缺 ≥25 字承接句；
//   2) 干硬镜头报幕体（2,450 篇真 9.0+ 长篇标定）：纯叙述段中位 ≥28 字，但口语连接词 ≤7.5/千字（47 词表回调）且「的」≤25.0/千字。
const LOW_CONNECTIVE_FUNCTION_TERMS = ['的', '了', '就', '在', '是', '也', '都', '还', '又', '把', '被', '给', '这个', '那个', '里面', '以后', '时候', '现在', '因为', '所以', '但是', '不过', '然后', '已经', '还是', '起来', '出来', '下去'];
const LOW_CONNECTIVE_PLAIN_TERMS = ['的', '了', '就', '也', '还', '又', '这个', '那个', '东西', '事情', '时候', '里面', '以后', '一下', '一点', '有点', '还是'];
const LOW_CONNECTIVE_MIN_CHARS = 800;
const LOW_CONNECTIVE_FUNCTION_PER_KILO = 55;
const LOW_CONNECTIVE_PLAIN_PER_KILO = 30;
const LOW_CONNECTIVE_TINY_SENTENCE_CHARS = 10;
const LOW_CONNECTIVE_TINY_SENTENCE_RATIO = 0.50;
const LOW_CONNECTIVE_LONG_SENTENCE_CHARS = 25;
const LOW_CONNECTIVE_LONG_SENTENCE_RATIO = 0.05;

const COLLOQUIAL_CONNECTIVE_PATTERN = /但是|可是|不过|虽然|因为|所以|偏偏|干脆|其实|毕竟|竟然|居然|好在|幸好|倒也|哪知道|省得|免得|结果|反正|关键是|要不然|怪不得|难怪|只是|倒是|反倒|反而|索性|压根|谁知|谁料|原本|本来|终究|总归|哪怕|就算|只好|只得|愣是|硬是|却|才|便|正要|已经/g;
const DRY_NARRATION_MIN_CHARS = 400;
const DRY_NARRATION_MIN_UNIQUE_PARAS = 8;
// #574 将口语连接词从 18 词扩至 47 词后中位密度膨胀 ~1.35×，同步回调上限以恢复原 2,450 章标定召回。
const DRY_NARRATION_MAX_CONN_PER_KILO = 7.5;
const DRY_NARRATION_MAX_DE_PER_KILO = 25.0;
const DRY_NARRATION_MIN_PURE_MEDIAN = 28;
const PURE_NARRATION_QUOTE_RE = /[“”「」『』"]/;

// 闲笔材质/道具/光影贴纸过密（advisory only；2,450 篇真 9.0+ 长篇标定，误报 0.00%）：
// 仅扫描长篇引号外叙述（≥400 字），同时要求命中 ≥3 种不同装饰贴纸、唯一密度 ≥1.8/千字，
// 且口语连接词 ≤9.5/千字（按 47 词表 1.35× 回调，400 章真实长篇实测仍 0.0% 误报）。
const IDLE_PROP_DECORATION_PATTERN = /磨砂|骨瓷|紫檀|红木|黄铜|青漆|红漆(?!封条|官印|火漆)|黑漆(?!漆)|漆面|太师椅|酸枝|花梨|珐琅|青砖|青石板|玻璃幕墙|落地窗|百叶窗|大理石|胡桃木|亚光|鎏金|描金|雕花|算盘珠|水渍|茶渍|烟炱|(?:深灰|藏青|炭黑|烟灰|定制|高定)(?:西装|西服|大衣|羊绒|风衣|旗袍|礼服)|熨得|一丝不苟|袖扣|领带夹|鳄鱼皮|公文包|腕表|表盘|白炽灯|日光灯|吸顶灯|冷白光|暖黄光|咖啡机|嗡鸣|低鸣|空调外机|淅淅沥沥|滴答作响|钟摆|窗霜|瓷盏|茶盏|折扇|油灯/g;
const IDLE_PROP_MIN_CHARS = 400;
const IDLE_PROP_MIN_UNIQUE = 3;
const IDLE_PROP_MIN_UNIQUE_PER_KILO = 1.8;
const IDLE_PROP_MAX_CONN_PER_KILO = 9.5;

function findOvercompressedProseTic(proseLines, helpers) {
  let narrativeChars = 0;
  let narrativeParas = 0;
  let shortParas = 0;
  let particles = 0;
  let firstLine = null;
  const samples = [];

  for (const { text, lineNo } of proseLines) {
    const trimmed = text.trim();
    if (!trimmed || helpers.isDivider(trimmed) || helpers.isStructural(trimmed) || /^【[^】]+】$/.test(trimmed)) continue;
    const narrative = helpers.stripQuoted(trimmed).trim();
    const len = helpers.visibleLength(narrative);
    if (len === 0) continue;

    if (firstLine === null) firstLine = lineNo;
    narrativeParas += 1;
    narrativeChars += len;
    if (len <= OVERCOMPRESSED_PROSE_SHORT_MAX_CHARS) {
      shortParas += 1;
      if (samples.length < 6) samples.push(narrative);
    }

    OVERCOMPRESSED_PROSE_PARTICLE_PATTERN.lastIndex = 0;
    while (OVERCOMPRESSED_PROSE_PARTICLE_PATTERN.exec(narrative) !== null) particles += 1;
  }

  if (narrativeChars < OVERCOMPRESSED_PROSE_MIN_CHARS || narrativeParas < OVERCOMPRESSED_PROSE_MIN_PARAS) return [];
  const shortRatio = shortParas / narrativeParas;
  if (shortRatio < OVERCOMPRESSED_PROSE_SHORT_RATIO) return [];
  const particlePerKilo = (particles / narrativeChars) * 1000;
  if (particlePerKilo >= OVERCOMPRESSED_PROSE_PARTICLE_PER_KILO) return [];

  return [{
    line: firstLine,
    column: 1,
    type: 'overcompressed-prose-tic',
    severity: 'advisory',
    message: `过度精炼短段：叙述段 ${narrativeParas} 个，其中 ${shortParas} 个≤${OVERCOMPRESSED_PROSE_SHORT_MAX_CHARS}字（${(shortRatio * 100).toFixed(0)}%），自然连接 ${particlePerKilo.toFixed(1)}/千字偏少；先通读判断，确有提纲感再补断裂处和必要结构虚词，有意短镜头可留，别机械注水。`,
    excerpt: helpers.compact(samples.join(' | ')),
  }];
}

function findLowConnectiveDensityTic(proseLines, helpers) {
  let bodyChars = 0;
  let functionHits = 0;
  let plainHits = 0;
  let connHits = 0;
  let deHits = 0;
  let firstLine = null;
  const sentences = [];
  const samples = [];
  const pureNarrLens = [];
  const uniquePureNarr = new Set();
  const drySamples = [];

  for (const { text, lineNo } of proseLines) {
    const trimmed = text.trim();
    if (!trimmed || helpers.isDivider(trimmed) || helpers.isStructural(trimmed)) continue;

    if (!/^【[^】]+】$/.test(trimmed) && !PURE_NARRATION_QUOTE_RE.test(trimmed)) {
      const compactPara = trimmed.replace(/\s+/g, '');
      const paraLen = Array.from(compactPara).length;
      if (paraLen > 0) {
        pureNarrLens.push(paraLen);
        uniquePureNarr.add(compactPara);
        if (drySamples.length < 4 && paraLen >= DRY_NARRATION_MIN_PURE_MEDIAN) {
          drySamples.push(helpers.compact(trimmed.slice(0, 36)));
        }
      }
    }

    const narrative = helpers.stripQuoted(trimmed).trim();
    const narrativeLen = helpers.visibleLength(narrative);
    if (narrativeLen === 0) continue;

    if (firstLine === null) firstLine = lineNo;
    bodyChars += narrativeLen;
    functionHits += helpers.countTerms(narrative, LOW_CONNECTIVE_FUNCTION_TERMS);
    plainHits += helpers.countTerms(narrative, LOW_CONNECTIVE_PLAIN_TERMS);
    COLLOQUIAL_CONNECTIVE_PATTERN.lastIndex = 0;
    while (COLLOQUIAL_CONNECTIVE_PATTERN.exec(narrative) !== null) connHits += 1;
    for (let i = 0; i < narrative.length; i += 1) {
      if (narrative[i] === '的') deHits += 1;
    }

    for (const sentence of helpers.splitSentences(narrative)) {
      const len = helpers.visibleLength(sentence);
      if (len === 0) continue;
      sentences.push(len);
      if (len <= 12 && samples.length < 6) samples.push(sentence);
    }
  }

  if (bodyChars === 0 || sentences.length === 0) return [];

  if (bodyChars >= LOW_CONNECTIVE_MIN_CHARS) {
    const functionPerKilo = (functionHits / bodyChars) * 1000;
    const plainPerKilo = (plainHits / bodyChars) * 1000;
    const tinySentenceRatio = sentences.filter((len) => len <= LOW_CONNECTIVE_TINY_SENTENCE_CHARS).length / sentences.length;
    const longSentenceRatio = sentences.filter((len) => len >= LOW_CONNECTIVE_LONG_SENTENCE_CHARS).length / sentences.length;
    if (
      functionPerKilo < LOW_CONNECTIVE_FUNCTION_PER_KILO &&
      plainPerKilo < LOW_CONNECTIVE_PLAIN_PER_KILO &&
      tinySentenceRatio >= LOW_CONNECTIVE_TINY_SENTENCE_RATIO &&
      longSentenceRatio < LOW_CONNECTIVE_LONG_SENTENCE_RATIO
    ) {
      return [{
        line: firstLine,
        column: 1,
        type: 'low-connective-density-tic',
        severity: 'advisory',
        message: `疑似大纲电报体：引号外叙述≤${LOW_CONNECTIVE_TINY_SENTENCE_CHARS}字碎句占比 ${(tinySentenceRatio * 100).toFixed(0)}%、功能词 ${functionPerKilo.toFixed(1)}/千字、白话连接 ${plainPerKilo.toFixed(1)}/千字；通读检查是否有动作跳跃或主语/因果残缺，有意快切镜头可保留，别机械注水。`,
        excerpt: helpers.compact(samples.join(' | ')),
      }];
    }
  }

  if (bodyChars >= DRY_NARRATION_MIN_CHARS && uniquePureNarr.size >= DRY_NARRATION_MIN_UNIQUE_PARAS && pureNarrLens.length > 0) {
    const sorted = [...pureNarrLens].sort((a, b) => a - b);
    const mid = Math.floor(sorted.length / 2);
    const pureNarrMedian = sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
    const connPerKilo = (connHits / bodyChars) * 1000;
    const dePerKilo = (deHits / bodyChars) * 1000;
    if (
      pureNarrMedian >= DRY_NARRATION_MIN_PURE_MEDIAN &&
      connPerKilo <= DRY_NARRATION_MAX_CONN_PER_KILO &&
      dePerKilo <= DRY_NARRATION_MAX_DE_PER_KILO
    ) {
      return [{
        line: firstLine,
        column: 1,
        type: 'low-connective-density-tic',
        severity: 'advisory',
        message: `疑似抽干内心的剧本报幕体：纯叙述段中位 ${pureNarrMedian} 字，但口语连接词仅 ${connPerKilo.toFixed(1)}/千字、「的」${dePerKilo.toFixed(1)}/千字；通读补回人物当下利害盘算与自然口语转折，别机械注水。`,
        excerpt: helpers.compact((drySamples.length ? drySamples : samples).join(' | ')),
      }];
    }
  }

  return [];
}

function findIdlePropDecorationTic(proseLines, helpers) {
  let narrativeChars = 0;
  let connHits = 0;
  let firstLine = null;
  const uniqueProps = new Set();

  for (const { text, lineNo } of proseLines) {
    const trimmed = text.trim();
    if (!trimmed || helpers.isDivider(trimmed) || helpers.isStructural(trimmed) || /^【[^】]+】$/.test(trimmed)) continue;
    const narrative = helpers.stripQuoted(trimmed).trim();
    const narrativeLen = helpers.visibleLength(narrative);
    if (narrativeLen === 0) continue;

    narrativeChars += narrativeLen;
    COLLOQUIAL_CONNECTIVE_PATTERN.lastIndex = 0;
    while (COLLOQUIAL_CONNECTIVE_PATTERN.exec(narrative) !== null) connHits += 1;

    IDLE_PROP_DECORATION_PATTERN.lastIndex = 0;
    let match;
    while ((match = IDLE_PROP_DECORATION_PATTERN.exec(narrative)) !== null) {
      if (firstLine === null) firstLine = lineNo;
      uniqueProps.add(match[0]);
    }
  }

  if (narrativeChars < IDLE_PROP_MIN_CHARS || uniqueProps.size < IDLE_PROP_MIN_UNIQUE) return [];
  const uniquePerKilo = (uniqueProps.size / narrativeChars) * 1000;
  const connPerKilo = (connHits / narrativeChars) * 1000;
  if (uniquePerKilo < IDLE_PROP_MIN_UNIQUE_PER_KILO || connPerKilo > IDLE_PROP_MAX_CONN_PER_KILO) return [];

  return [{
    line: firstLine,
    column: 1,
    type: 'idle-prop-decoration-tic',
    severity: 'advisory',
    message: `闲笔材质/道具摆设过密：引号外叙述出现 ${uniqueProps.size} 种材质/服饰/光影/声效摆设（${uniquePerKilo.toFixed(1)}/千字），且口语连接仅 ${connPerKilo.toFixed(1)}/千字；只留改变局势或露破绽的关键道具和证物，删掉没用的环境摆设并补足人物盘算。`,
    excerpt: helpers.compact([...uniqueProps].slice(0, 8).join(' | ')),
  }];
}

const LONG_PROFILE = Object.freeze({
  mode: 'long',
  longParagraphLimit: () => 200,
  stutterMinRun: 6,
  staccatoMaxMedian: 10,
  metaphorMinHits: 7,
  emDash: Object.freeze({
    advisoryMinHits: 4,
    advisoryPerKilo: 1.5,
    allowReviewRequired: true,
    reviewMinHits: 8,
    reviewPerKilo: 2.5,
    advisoryPrefix: '',
  }),
  ellipsis: Object.freeze({
    minHits: 10,
    perKilo: 6.0,
  }),
  stockReaction: Object.freeze({
    minHits: 4,
    perKilo: 1.5,
  }),
  exclamation: Object.freeze({
    narPerKilo: 15.0,
    totalMinHits: 25,
    totalPerKilo: 22.0,
  }),
  dramatic: Object.freeze({
    sijiMinHits: () => 2,
    coreMinHits: 4,
    corePerKilo: 2.5,
    actionMinHits: 10,
    actionPerKilo: 5.5,
  }),
  negationPairMinHits: () => 3,
  notIsAdvisoryMinHits: 1,
  voiceContrastAdvisoryMinHits: 1,
  negationParadeAdvisoryMinHits: 1,
  notIsBlockingThreshold: (scale) => 3 * scale,
  romance: Object.freeze({
    weibuMinHits: () => 2,
    weibuMessage: (hits) => `高危言情 AI 套词聚集：「微不可察」同章出现 ${hits} 处；保留必要一处，其余改写为具体动作、视线停顿或手边物象。`,
  }),
  trailer: Object.freeze({
    scanSpoilerAsReview: true,
    endingMessage: '预告式总结收尾：「没人知道/才刚刚开始/正朝着…压了过去」是 AI 章尾预告腔；结尾停在具体决定、动作、画面或一句台词上，悬念让事件自己挂住，别替读者预告下一章。',
    summaryMessage: '章尾状态总结体：「这一夜注定…/这一切都结束了/新的人生才刚刚开始/命运的齿轮」是把细纲的结尾设定原样写成了总结句；结尾设定要落成最后一个具体决定、动作、画面或台词，别替读者盖章。',
  }),
  extraScanners(proseLines, _scale, helpers) {
    return [
      ...findOvercompressedProseTic(proseLines, helpers),
      ...findLowConnectiveDensityTic(proseLines, helpers),
      ...findIdlePropDecorationTic(proseLines, helpers),
    ];
  },
});

module.exports = { LONG_PROFILE };
