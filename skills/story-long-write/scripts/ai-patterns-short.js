'use strict';

/**
 * 短篇专属 AI 句式检测规则与阈值配置（整篇 ~8,000–13,000 字尺度）。
 *
 * 与 ai-patterns-long.js 物理隔离：短篇竖屏段长、整篇尺度降噪、
 * 短篇专属塑料反应套词规则及短篇白话文案均内聚于此，不与长篇逻辑混写。
 */

// 短篇高频塑料反应套词聚集（advisory only；1,510 篇多平台真实语料校准）：
// 仅在 --mode=short 下扫描引号外叙述，按篇幅缩放（≥max(4, 2*scale)）且密度 ≥0.6/千字才报 semantic advisory，
// 避免万字短篇里相隔数千字偶现 2-3 处被误标。
const SHORT_PLASTIC_REACTION_PATTERN = /眼底闪过一丝|瞳孔(?:骤缩|猛地?一缩|失焦)|喉结[^，。！？!?\n]{0,3}滚|指节[^，。！？!?\n]{0,3}泛白|气得浑身发抖|死一般(?:的)?寂静/g;
const SHORT_PLASTIC_REACTION_MIN_HITS = 4;
const SHORT_PLASTIC_REACTION_PER_KILO = 0.6;

function findShortPlasticReactionTic(proseLines, scale, helpers) {
  let hits = 0;
  let narrativeChars = 0;
  let firstLine = null;
  const samples = [];

  for (const { text, lineNo } of proseLines) {
    const trimmed = text.trim();
    if (!trimmed || helpers.isDivider(trimmed) || helpers.isStructural(trimmed)) continue;
    const narrative = helpers.stripQuoted(trimmed);
    narrativeChars += helpers.visibleLength(narrative);
    SHORT_PLASTIC_REACTION_PATTERN.lastIndex = 0;
    let m;
    while ((m = SHORT_PLASTIC_REACTION_PATTERN.exec(narrative)) !== null) {
      hits += 1;
      if (firstLine === null) firstLine = lineNo;
      const sample = helpers.compact(m[0]);
      if (samples.length < 6 && !samples.includes(sample)) samples.push(sample);
    }
  }

  const minHits = Math.max(SHORT_PLASTIC_REACTION_MIN_HITS, Math.round(2 * scale));
  if (narrativeChars === 0 || hits < minHits) return [];
  const perKilo = (hits / narrativeChars) * 1000;
  if (perKilo < SHORT_PLASTIC_REACTION_PER_KILO) return [];
  return [{
    line: firstLine,
    column: 1,
    type: 'short-plastic-reaction-tic',
    severity: 'advisory',
    review: 'semantic',
    message: `短篇高频塑料反应套词聚集（${hits} 处，${perKilo.toFixed(1)}/千字）：眼底闪过一丝/瞳孔骤缩/喉结滚/指节泛白/气得浑身发抖/死一般寂静等易显 AI 腔；保留必要体感，其余改写为具体物件动作、台词反击或可核验细节。`,
    excerpt: helpers.compact(samples.join(' | ')),
  }];
}

const SHORT_PROFILE = Object.freeze({
  mode: 'short',
  longParagraphLimit: (para, helpers) => (helpers.isQuotedMonologueParagraph(para) ? 150 : 100),
  stutterMinRun: 9,
  staccatoMaxMedian: 9,
  metaphorMinHits: 12,
  emDash: Object.freeze({
    advisoryMinHits: 6,
    advisoryPerKilo: 1.5,
    allowReviewRequired: false,
    reviewMinHits: Infinity,
    reviewPerKilo: Infinity,
    advisoryPrefix: '短篇',
  }),
  // 440 篇真实短篇旁白省略号 P90 仅 1.00–1.17/千字，6 处 & 3.5/千字误报仅 0.0%–1.5%，不跟长篇一起放宽到 10 & 6.0。
  ellipsis: Object.freeze({
    minHits: 6,
    perKilo: 3.5,
  }),
  stockReaction: Object.freeze({
    minHits: 8,
    perKilo: 3.0,
  }),
  exclamation: Object.freeze({
    narPerKilo: 12.0,
    totalMinHits: 28,
    totalPerKilo: 21.0,
  }),
  dramatic: Object.freeze({
    sijiMinHits: (scale) => Math.max(3, Math.round(1.5 * scale)),
    coreMinHits: 6,
    corePerKilo: 2.5,
    actionMinHits: 16,
    actionPerKilo: 6.0,
  }),
  negationPairMinHits: (scale) => Math.max(6, Math.round(3 * scale)),
  notIsAdvisoryMinHits: 3,
  voiceContrastAdvisoryMinHits: 2,
  negationParadeAdvisoryMinHits: 2,
  notIsBlockingThreshold: (scale) => Math.max(6, Math.round(3 * scale)),
  romance: Object.freeze({
    // 440 篇真实商业短篇实测「微不可察」≥2 处误报为 0.0%，保持严格 ≥2 不随篇幅放宽以免漏检。
    weibuMinHits: () => 2,
    weibuMessage: (hits) => `高危言情 AI 套词聚集：「微不可察」全篇出现 ${hits} 处；保留必要一处，其余改写为具体动作、视线停顿或手边物象。`,
  }),
  trailer: Object.freeze({
    scanSpoilerAsReview: false,
    spoilerMessage: '短篇文末信息差/剧透钩子提示：确属后文兑现或火葬场预告可保留，无具体事件支撑则删改。',
    endingMessage: '预告式总结收尾：「才刚刚开始/拉开序幕/正朝着…压了过去」是 AI 结尾预告腔；短篇结尾停在具体决定、动作、画面或首尾呼应的台词上，别用空泛预告收束。',
    summaryMessage: '结尾状态总结体：「这一夜注定…/这一切都结束了/新的人生才刚刚开始/命运的齿轮」是把大纲结尾意图原样写成了总结句；收尾落到具体动作、清算画面或台词，别替读者盖章。',
  }),
  extraScanners(proseLines, scale, helpers) {
    return findShortPlasticReactionTic(proseLines, scale, helpers);
  },
});

module.exports = { SHORT_PROFILE };
