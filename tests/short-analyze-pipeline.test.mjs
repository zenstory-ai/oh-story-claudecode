import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');
const measureScript = path.join(repoRoot, 'skills/story-short-analyze/scripts/measure-short-metrics.js');
const validateScript = path.join(repoRoot, 'skills/story-short-analyze/scripts/validate-short-output.js');

function runNode(scriptPath, args) {
  return spawnSync(process.execPath, [scriptPath, ...args], {
    cwd: repoRoot,
    encoding: 'utf8',
  });
}

function makeTmpDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function writeFullValidDir(root, { includeNewSections = true, includeOptionalMeta = true, useLegacyV1Names = false } = {}) {
  fs.mkdirSync(path.join(root, '原文'), { recursive: true });
  fs.writeFileSync(path.join(root, '原文', '原文.md'), '## 1\n正文开篇内容。\n\n## 2\n正文推进内容。\n', 'utf8');

  fs.writeFileSync(
    path.join(root, '拆文报告.md'),
    [
      '# 拆文报告：《测试短篇》',
      '',
      '### 故事核',
      '**设定**：高三女生发现养母装病骗退学。',
      '**冲突**：养母与假千金联手阻挠高考。',
      '**核心行动**：装乖备考并在考场用定位反杀。',
      '**一句话**：识破养母装病后，主角假顺从暗装定位器当众拆穿并借刀清算。',
      useLegacyV1Names
        ? '**核心梗情绪模型**：羞辱压迫 → 疯批假顺从暗埋实证 → 卡点当众翻盘 → 借刀让坏人内讧'
        : '**核心情绪走法**：当众受辱 → 假意顺从暗埋实证 → 卡点当众翻盘 → 借力让坏人内讧',
      '**沿用经典（八成）**：真假千金错位 + 考学逆袭 + 恶人自食恶果。',
      useLegacyV1Names
        ? '**换新切口（两成）**：端药逼问破局 + 手机定位考场反杀。'
        : '**换新点（两成）**：端药逼问破局 + 手机定位考场反杀。',
      '',
      '### 结构划分',
      '| 段落 | 字数范围 | 占比 | 功能 | 对应节 |',
      '|---|---|---|---|---|',
      '| 开门见山导语 | 0-400 | 4% | 偷听真相立赌注 | 第1节 |',
      '| 免费建压 | 401-3600 | 32% | 假顺从暗埋定位 | 第2-5节 |',
      '| 付费强卡点 | 3601-4300 | 7% | 考场外媒体逼弃考 | 第5末-6节 |',
      '| 连环反击反转 | 4301-8600 | 43% | 高分认亲逐假千金 | 第7-12节 |',
      '| 明账清算收尾 | 8601-10000 | 14% | 恶人互咬明账结案 | 第13-15节 |',
      '',
      '### 五维评估',
      '| 维度 | 实况与优缺点 |',
      '|---|---|',
      '| 导语钩子与开篇入局 | 第1节偷听对话秒入冲突。 |',
      '',
      '### 可复用结构',
      '1. **假顺从反手借力破局**：表面顺应施压、暗埋实证在公开场翻盘 — 适用流派：复仇打脸 — 失败条件：前期未埋实证 — 不能照搬：具体道具与人名。',
      '',
    ].join('\n'),
    'utf8'
  );

  const nodesBase = [
    '# 情节节点',
    '',
    'N1 **偷听养母装病真相**：位置第1节，约150字 | 功能信息节点 | 情绪愤怒/憋屈·入局 | 涉及安澜、宋秀云 | 手法对话炸弹',
    '> “白血病至少要五十万，这笔钱会把她拖住。”',
    '',
    'N2 **考场外大汉逼弃考主角假哭答应**：位置第5节末，约3600字 | 功能冲突节点 | 情绪愤怒/憋屈·蓄压卡点 | 涉及安澜、大汉 | 手法媒体围观',
    '> 镜头前，我哭得梨花带雨。“我跟你去。”',
    '',
    'N3 **凭定位器揪出树后养母当众社死**：位置第6节，约4100字 | 功能转折节点 | 情绪爽感/解气·当众翻盘 | 涉及安澜、宋秀云 | 手法实证反杀',
    '> “妈你怎么在这儿，那个叔叔说你吐血了，现在感觉怎么样？”',
    '',
  ];
  if (includeNewSections) {
    if (useLegacyV1Names) {
      nodesBase.push(
        '## 剧情单元与剧情链',
        '',
        '### 剧情单元',
        '| 单元ID | 所属段位 | 包含节点 | 因果起承转合 | 爽点/反转类型 | 剧情影响（阶段目标与状态变化） | 角色需求 | 场景与前置条件 |',
        '|---|---|---|---|---|---|---|---|',
        '| U1 | 开局入局 | N1 | 偷听亲人装病算计→冷静取消牺牲立反杀心 | 信息反转 | 主角看清真相并启动暗中布局 | 伪善长辈+清醒主角 | 门外偷听或通话隔墙 |',
        '| U2 | 付费卡点 | N2–N3 | 公开场道德绑架逼弃关键节点→假意顺从后用预埋实证当众拆穿 | 当众打脸 | 打破封锁顺利闯关并让反派公信破产 | 媒体/围观人群+帮凶 | 考场/会场外公开镜头 |',
        '',
        '### 剧情链',
        '| 链ID | 链名 | 单元序列 | 是否可拆 | 跨单元升级与期待交接 |',
        '|---|---|---|---|---|',
        '| C1 | 识破装病到考场反杀 | U1 → U2 | 不可拆散 | U1埋下的暗牌定位器在U2考场绝境一键回收并引爆后续认亲线 |',
        ''
      );
    } else {
      nodesBase.push(
        '## 剧情段与连环剧情',
        '',
        '### 剧情段',
        '| 编号 | 在全篇哪一段 | 包含节点 | 怎么发展的 | 爽点或反转 | 对故事的推进 | 需要什么人物 | 场合与前提 |',
        '|---|---|---|---|---|---|---|---|',
        '| U1 | 开头 | N1 | 偷听亲人装病算计→冷静取消牺牲决定反击 | 信息反转 | 主角彻底看清真相并开始暗中布局 | 伪善长辈+清醒主角 | 门外偷听或隔墙听见通话 |',
        '| U2 | 卡点 | N2–N3 | 公开场道德绑架逼弃关键节点→假意顺从后用预埋证据当众拆穿 | 当众打脸 | 打破封锁顺利闯关并让反派当众出丑 | 媒体和围观人群+帮凶 | 考场或会场外带镜头的公开场合 |',
        '',
        '### 连环剧情',
        '| 编号 | 连环名称 | 包含哪几段 | 能不能拆开 | 前后怎么接住并升级 |',
        '|---|---|---|---|---|',
        '| C1 | 识破装病到考场反杀 | U1 → U2 | 不可拆散 | U1埋下的暗牌定位器在U2考场绝境一键回收并引出后续认亲线 |',
        ''
      );
    }
  }
  fs.writeFileSync(path.join(root, '情节节点.md'), nodesBase.join('\n'), 'utf8');

  const sliceBody =
    '没等他说完，我就急匆匆开跑，灵活躲开伸过来的手，直冲两百米外的大树，不到三十秒就把躲在树后装病的养母揪到镜头前，数个摄像头齐刷刷转向她发白的脸。';
  const craftLines = [
    '# 写作手法',
    '',
    '#### 量化网感体检表',
    '| 指标 | 实测值 | 简注 |',
    '|---|---|---|',
    '| 总字数 | 10000 字 | 15节 |',
    '',
    '#### 原文语感切片',
    '**切片 1｜开门见山导语**（位置：第1节，约160字）',
    `> ${sliceBody}`,
    '- 节奏注：短段快切直入冲突。',
    '',
    '**切片 2｜对话交锋或反派压迫**（位置：第2节，约160字）',
    `> ${sliceBody}`,
    '- 节奏注：短句对怼节节逼近。',
    '',
    '**切片 3｜高潮打脸或明账清算**（位置：第6节，约160字）',
    `> ${sliceBody}`,
    '- 节奏注：镜头反转当众社死。',
    '',
    '#### 核心手法拆解',
    '| 维度 | 位置 | 实战做法 |',
    '|---|---|---|',
    '| 对话反杀 | 第2节 | 顺话术推到极致逼反派露馅 |',
    '',
    '**手法总计**：5 项 | 核心手法 Top3：顺话术反推 / 极短段冷吐槽 / 镜头反转',
    '',
  ];
  if (includeNewSections) {
    if (useLegacyV1Names) {
      craftLines.push(
        '#### 金句与高共鸣语料',
        '| 阶段标签 | 原文金句（位置） | 情绪效果 | 可迁移句式模板 |',
        '|---|---|---|---|',
        '| 开篇钩子 | "我妈挂了，正准备找块地让她入土为安。"（第1节） | 冷幽默反差瞬间打破苦情 | "谢谢，用不着了，{欺负主角的人}已经{荒诞结局}。" |',
        '| 交锋反怼 | "说得对，还是早死早超生好。"（第2节） | 顺着卖惨话术封死退路 | 顺对方道德绑架逻辑给出更极端配合行动 |',
        '| 高潮清算 | "那就好，还以为你要死了呢。"（第6节） | 当众揭穿虚伪伪装 | 在围观镜头前用关切口吻点破谎言 |',
        ''
      );
    } else {
      craftLines.push(
        '#### 好句与出彩台词',
        '| 用在什么场景 | 原文好句（位置） | 为什么抓人 | 怎么化用（禁抄原句） |',
        '|---|---|---|---|',
        '| 开篇钩子 | "我妈挂了，正准备找块地让她入土为安。"（第1节） | 冷幽默反差瞬间打破苦情预期 | "谢谢，用不着了，{欺负主角的人}已经{荒诞结局}。" |',
        '| 吵架反怼 | "说得对，还是早死早超生好。"（第2节） | 顺着卖惨话术把对方堵死 | 顺对方道德绑架的话给出更极端的配合行动 |',
        '| 高潮打脸 | "那就好，还以为你要死了呢。"（第6节） | 当众揭穿虚伪伪装 | 在围观镜头前用关切口吻当场点破谎言 |',
        ''
      );
    }
    craftLines.push(
      '#### 核心场面信息展开',
      '| 场面（章位/节位） | 苗头/异常 | 误判或初步反应 | 加压/阻滞 | 掀牌与二次反应 |',
      '|---|---|---|---|---|',
      '| 第6节·考场外逼弃考 | 校门口冲出大汉喊养母吐血 | 大汉笃定在媒体前主角不敢拒 | 记者架镜头主角假哭答应 | 靠定位冲树后揪出健康养母，镜头全转拍她 |',
      ''
    );
  }
  fs.writeFileSync(path.join(root, '写作手法.md'), craftLines.join('\n'), 'utf8');

  const meta = {
    version: '2.1',
    word_count: 10000,
    genre_detected: '复仇打脸',
    created_at: '2026-12-04T07:30:00Z',
    stages_completed: [2, 3, 4, 5, 6],
    last_stage_in_progress: null,
    structure_counts: {
      beats: 5,
      hooks: 10,
      setup_clues: 4,
      character_archetypes: 3,
      reusable_structures: 2,
      reversal_type: '信息反转',
      ...(includeOptionalMeta ? { plot_units: 2, plot_chains: 1, golden_quotes: 3 } : {}),
    },
    voice_metrics: {
      median_para_chars: 18,
      single_sentence_para_rate: 0.92,
      dialogue_ratio: 0.28,
      first_dialogue_char: 24,
      hook_rate: 0.78,
      ...(includeOptionalMeta ? { paywall_ratio: 0.38 } : {}),
      ending_type: '明账清算',
    },
  };
  fs.writeFileSync(path.join(root, '_meta.json'), JSON.stringify(meta, null, 2), 'utf8');
}

test('measure-short-metrics handles H2 numeric/chapter headings, mixed ###1/##2, echoed chapter titles, --- lead, and paywall candidates', () => {
  const tmp = makeTmpDir('short-metrics-test-');
  try {
    // 1) H2 numeric headings (Qimao format) + candidate_paywall_sections
    const qimaoNum = path.join(tmp, 'qimao_h2_num.md');
    const secBody = '“你真的要为了她退学吗？”\n我冷笑一声把协议拍在桌上。\n'.repeat(12);
    const qimaoText = Array.from({ length: 10 }, (_, i) => `## ${i + 1}\n\n${secBody}`).join('\n');
    fs.writeFileSync(qimaoNum, qimaoText, 'utf8');
    const r1 = runNode(measureScript, ['--json', qimaoNum]);
    assert.equal(r1.status, 0, r1.stderr);
    const m1 = JSON.parse(r1.stdout);
    assert.equal(m1.section_count, 10);
    assert.equal(m1.section_style, 'numeric-heading');
    assert.ok(m1.candidate_paywall_sections.length >= 1, 'should suggest paywall candidate around 38%');
    assert.equal(m1.candidate_paywall_sections[0].section, 4);
    assert.equal(m1.opening_window.has_dialogue_in_500, true);

    // 2) Mixed ###1 and ##2 (real Heiyan typo)
    const mixedHash = path.join(tmp, 'heiyan_mixed.md');
    fs.writeFileSync(mixedHash, `###1\n${secBody}\n##2\n${secBody}`, 'utf8');
    const r2 = runNode(measureScript, ['--json', mixedHash]);
    assert.equal(r2.status, 0, r2.stderr);
    const m2 = JSON.parse(r2.stdout);
    assert.equal(m2.section_count, 2);
    assert.equal(m2.section_style, 'numeric-heading');

    // 3) Dianzhong echoed chapter heading (`## 第一章\n\n第一章`) must NOT create dual_numbering or leak into prose
    const echoFile = path.join(tmp, 'dianzhong_echo.md');
    fs.writeFileSync(
      echoFile,
      '## 第一章\n\n第一章\n第一段正文。\n\n## 第二章\n\n第二章\n第二段正文。\n\n## 第三章\n\n第三章\n第三段正文。\n',
      'utf8'
    );
    const r3 = runNode(measureScript, ['--json', echoFile]);
    assert.equal(r3.status, 0, r3.stderr);
    const m3 = JSON.parse(r3.stdout);
    assert.equal(m3.section_count, 3);
    assert.equal(m3.dual_numbering.detected, false);
    assert.equal(m3.paragraphs.count, 3, 'echoed plain chapter headings must not be counted as prose');
    assert.equal(m3.total_chars, 18);

    // 4) Embedded lead separated by `---` inside section 1 + full-width dot numeric (`1．`)
    const dashLead = path.join(tmp, 'dash_lead.md');
    fs.writeFileSync(
      dashLead,
      '1．\n我妈装白血病逼我退学，我转手买了一瓶百草枯。\n---\n推开门时她正缩在沙发上抹眼泪。\n\n2．\n第二节正文。\n\n3．\n第三节正文。\n',
      'utf8'
    );
    const r4 = runNode(measureScript, ['--json', dashLead]);
    assert.equal(r4.status, 0, r4.stderr);
    const m4 = JSON.parse(r4.stdout);
    assert.equal(m4.section_count, 3);
    assert.equal(m4.lead.placement, 'ch1-top-embedded');
    assert.equal(m4.lead.separator, '---');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('validate-short-output passes new plain-Chinese format, legacy v1 names, legacy v2.1 without optional sections, and blocks malformed tables', () => {
  const tmp = makeTmpDir('short-validate-test-');
  try {
    // 1) Full plain-Chinese output -> PASS 0 err / 0 warn
    const fullDir = path.join(tmp, 'full');
    writeFullValidDir(fullDir, { includeNewSections: true, includeOptionalMeta: true, useLegacyV1Names: false });
    const vFull = JSON.parse(runNode(validateScript, ['--json', fullDir]).stdout);
    assert.equal(vFull.ok, true, JSON.stringify(vFull));
    assert.deepEqual(vFull.errors, []);
    assert.deepEqual(vFull.warnings, []);

    // 1b) Legacy v1 section/enum names -> PASS 0 err / 0 warn (backward-compatible)
    const v1Dir = path.join(tmp, 'v1_compat');
    writeFullValidDir(v1Dir, { includeNewSections: true, includeOptionalMeta: true, useLegacyV1Names: true });
    const vV1 = JSON.parse(runNode(validateScript, ['--json', v1Dir]).stdout);
    assert.equal(vV1.ok, true, JSON.stringify(vV1));
    assert.deepEqual(vV1.errors, []);
    assert.deepEqual(vV1.warnings, []);

    // 2) Legacy v2.1 without new optional sections/meta -> PASS 0 err / 0 warn
    const legacyDir = path.join(tmp, 'legacy');
    writeFullValidDir(legacyDir, { includeNewSections: false, includeOptionalMeta: false });
    const vLegacy = JSON.parse(runNode(validateScript, ['--json', legacyDir]).stdout);
    assert.equal(vLegacy.ok, true, JSON.stringify(vLegacy));
    assert.deepEqual(vLegacy.errors, []);
    assert.deepEqual(vLegacy.warnings, []);

    // 3) Invalid quote stage tag -> FAIL
    const badQuoteDir = path.join(tmp, 'bad_quote');
    writeFullValidDir(badQuoteDir);
    const craftPath = path.join(badQuoteDir, '写作手法.md');
    fs.writeFileSync(craftPath, fs.readFileSync(craftPath, 'utf8').replace('| 开篇钩子 |', '| 随便标签 |'), 'utf8');
    const vBadQuote = JSON.parse(runNode(validateScript, ['--json', badQuoteDir]).stdout);
    assert.equal(vBadQuote.ok, false);
    assert.ok(vBadQuote.errors.some((e) => e.includes('非法场景标签')));

    // 4) Invalid plot unit segment -> FAIL
    const badUnitDir = path.join(tmp, 'bad_unit');
    writeFullValidDir(badUnitDir);
    const nodesPath = path.join(badUnitDir, '情节节点.md');
    fs.writeFileSync(nodesPath, fs.readFileSync(nodesPath, 'utf8').replace('| 开头 |', '| 乱写段位 |'), 'utf8');
    const vBadUnit = JSON.parse(runNode(validateScript, ['--json', badUnitDir]).stdout);
    assert.equal(vBadUnit.ok, false);
    assert.ok(vBadUnit.errors.some((e) => e.includes('非法位置标签')));

    // 5) Duplicate slice index (切片 1 twice, missing 切片 3) -> FAIL
    const dupSliceDir = path.join(tmp, 'dup_slice');
    writeFullValidDir(dupSliceDir);
    const dupCraftPath = path.join(dupSliceDir, '写作手法.md');
    fs.writeFileSync(
      dupCraftPath,
      fs.readFileSync(dupCraftPath, 'utf8').replace('**切片 3｜高潮打脸或明账清算**', '**切片 1｜重复切片**'),
      'utf8'
    );
    const vDupSlice = JSON.parse(runNode(validateScript, ['--json', dupSliceDir]).stdout);
    assert.equal(vDupSlice.ok, false);
    assert.ok(vDupSlice.errors.some((e) => e.includes('互异的切片 1、2、3')));

    // 6) Leaked placeholders & invalid optional _meta fields -> FAIL
    const badMetaDir = path.join(tmp, 'bad_meta');
    writeFullValidDir(badMetaDir);
    const metaPath = path.join(badMetaDir, '_meta.json');
    const badMeta = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
    badMeta.structure_counts.plot_units = -1;
    badMeta.voice_metrics.paywall_ratio = 1.5;
    fs.writeFileSync(metaPath, JSON.stringify(badMeta, null, 2), 'utf8');
    const vBadMeta = JSON.parse(runNode(validateScript, ['--json', badMetaDir]).stdout);
    assert.equal(vBadMeta.ok, false);
    assert.ok(vBadMeta.errors.some((e) => e.includes('plot_units')));
    assert.ok(vBadMeta.errors.some((e) => e.includes('paywall_ratio')));
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
