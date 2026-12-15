import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..');
const SHORT_RECALL = path.join(REPO_ROOT, 'skills/story-short-write/scripts/recall_short_benchmark.js');
const LONG_RECALL = path.join(REPO_ROOT, 'skills/story-long-write/scripts/recall_long_benchmark.js');
const LONG_ARCHITECT = path.join(REPO_ROOT, 'skills/story-long-write/scripts/build_architect_brief.js');
const LONG_WRITER = path.join(REPO_ROOT, 'skills/story-long-write/scripts/build_writer_prompt.js');

function writeFile(filePath, content) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, content, 'utf8');
}

function runNode(scriptPath, args) {
  const res = spawnSync(process.execPath, [scriptPath, ...args], {
    cwd: REPO_ROOT,
    encoding: 'utf8',
  });
  return res;
}

function makeShortFixture(tmpDir, { sameGenre = true, noVillain = false, legacy = false, oldNames = false } = {}) {
  const proj = path.join(tmpDir, '短篇项目');
  const bench = path.join(proj, '对标', '家宴清账标杆');
  writeFile(path.join(bench, '原文', '原文.txt'), '测试短篇原文备份。');

  const meta = {
    version: '2.1',
    word_count: 10200,
    genre_detected: '世情打脸',
    created_at: '2026-12-04T00:00:00Z',
    stages_completed: [2, 3, 4, 5, 6],
    last_stage_in_progress: null,
    structure_counts: {
      beats: 5,
      hooks: 7,
      setup_clues: 2,
      character_archetypes: 3,
      reusable_structures: 2,
      reversal_type: '信息反转',
      ...(legacy ? {} : { plot_units: 3, plot_chains: 1, golden_quotes: 3 }),
    },
    voice_metrics: {
      median_para_chars: 21,
      single_sentence_para_rate: 0.86,
      dialogue_ratio: 0.36,
      first_dialogue_char: 65,
      hook_rate: 0.85,
      ...(legacy ? {} : { paywall_ratio: 0.38 }),
      ending_type: '明账清算',
    },
  };
  writeFile(path.join(bench, '_meta.json'), JSON.stringify(meta, null, 2));

  const storyCoreBlock = legacy
    ? '### 故事核\n**一句话**：婆婆霸占拆迁款逼签字，儿媳暗留公证流水当众反杀。\n'
    : '### 故事核\n' +
      '**设定**：拆迁家宴被当众逼签放弃书。\n' +
      '**冲突**：婆家联合小叔子算计首付款并道德绑架。\n' +
      '**核心行动**：儿媳假意顺从暗留公证流水，当众拆穿并追回全款。\n' +
      '**一句话**：婆婆吞掉拆迁款逼签放弃书，儿媳当众亮公证流水清账反杀。\n' +
      (oldNames
        ? '**核心梗情绪模型**：公开羞辱逼签 → 假顺从埋暗证 → 付费卡点亮底牌信号 → 公开场合逐笔清账\n' +
          '**沿用经典（八成）**：家宴道德绑架蓄压 + 约四成处暗牌露角 + 后半明账清算\n' +
          '**换新切口（两成）**：把传统房产证换成十二年跨行代扣流水与物业监控联动\n'
        : '**核心情绪走法**：公开羞辱逼签 → 假顺从埋暗证 → 付费卡点亮底牌信号 → 公开场合逐笔清账\n' +
          '**沿用经典（八成）**：家宴道德绑架蓄压 + 约四成处暗牌露角 + 后半明账清算\n' +
          '**换新点（两成）**：把传统房产证换成十二年跨行代扣流水与物业监控联动\n');

  const report = [
    '# 拆文报告：家宴清账标杆',
    storyCoreBlock,
    '### 结构划分',
    '| 段落 | 字数范围 | 占比 | 功能 | 对应节 |',
    '|---|---|---|---|---|',
    '| 开门见山导语 | 0-220 | 2% | 家宴逼签直接抛赌注 | 导语 |',
    '| 免费建压 | 220-3800 | 35% | 婆家连环加码抢房 | 第1-3节 |',
    '| 付费强卡点 | 3800-4200 | 4% | 亮公证回执一角卡断 | 第4节末 |',
    '| 连环反击反转 | 4200-8800 | 45% | 当众验账与恶人互咬 | 第5-7节 |',
    '| 明账清算收尾 | 8800-10200 | 14% | 冻结资产与原物呼应 | 第8节 |',
    '',
    '### A. 情感曲线',
    '| 位置与节点 | 情绪 | 走向 | 触发事件 | 钩子类型 |',
    '|---|---|---|---|---|',
    '| 导语（N1） | 愤怒/憋屈 | 入局受压 | 婆婆逼签放弃书 | 狠话与条件压迫 |',
    '| 第4节末（N4） | 震惊/反转 | 暗牌亮角 | 掏出公证回执 | 底牌/身份预告 |',
    '| 第8节（N8） | 爽感/解气 | 总清算 | 全款追回婆家翻脸 | 后果反打 |',
    '曲线特征：起始憋屈受压 | 走向V形 | 最低谷与最高点第3节逼签/第7节当众清账 | 翻转次数3 | 首冲突位置导语首句 | 前40% vs 后60%爽点分布前1次/后4次',
    '',
    '### B. 爆点分析',
    '| 维度 | 分析 |',
    '|---|---|',
    '| 铺垫 | 十二年工资全转婆家却连门禁卡被换 |',
    '| 爆发点 | 第7节当众投影十二年跨行流水与公证原件 |',
    '| 记忆点 | “妈，这本账我记了十二年，今天一分不少连本带利。” |',
    '',
    '### C. 期待感分析',
    '| 节 | 制造的期待 | 满足/升级/悬置 | 剩余期待 |',
    '|---|---|---|---|',
    '| 免费段 | 主角暗中公证留证 | 悬置至第4节末 | 何时掀桌清账 |',
    '',
    '### D. 钩子与付费断点',
    '付费断点：第4节末（38%），掏出公证回执卡断，付费后第5节立刻当众拆穿伪造借条。',
    '',
    '### A. 反转分析',
    '#### 前置反转检查',
    '| 前置反转 | 谁被蒙蔽 | 何时揭穿 | 揭穿方式 | 对主反转的作用 |',
    '|---|---|---|---|---|',
    '| 主角半年前已完成跨行流水公证 | 婆家全员 | 第5节 | 当场投影 | 奠定合法翻盘 |',
    '#### 主反转 / 报应设计',
    '**反转类型**：信息反转',
    '- 铺垫线索：第1节婆婆急着催签不给看合同 | 误导方向：以为主角软弱妥协 | 真相揭示：当众亮出银行公证总账并启动诉讼保全 | 时机与效果：65%位置引爆全场倒戈',
    '',
    '### A. 人物分析',
    '| 人物 | 角色定位与功能 | 人设标签与拉仇恨/共情点 | 弧线/隐藏身份与底线 | 标志性台词 |',
    '|---|---|---|---|---|',
    '| 许宁 | 主人公·主动 | 表面忍让实则清醒算账的财务主管 | 十二年暗留证据，彻底止损 | “别急着分房，先把账核了。” |',
    '| 婆婆张桂芳 | 反派·压迫源 | 双标偏心且擅长当众卖惨 | 贪心自毁，失去养老依靠 | “一家人提什么钱？” |',
    '| 丈夫周明 | 帮凶·和稀泥 | 拿孝顺绑架妻子的妈宝男 | 事发后急于甩锅反咬亲妈 | “你就不能让着妈一点？” |',
    '',
    '**人物关系**：',
    '| 关系对 | 明暗关系与知情情况 | 演变轨迹 | 对爽虐/情感线的贡献 |',
    '|---|---|---|---|',
    '| 许宁 ↔ 张桂芳 | 表面恭顺儿媳 vs 真实暗中取证清算者（单方知情） | 第1节隐忍 → 第5节掀桌 → 第8节断亲 | 撑起信息差与反差爽感 |',
    '| 张桂芳 ↔ 周明 | 表面母慈子孝 vs 真实互相推诿甩锅 | 第1节同盟 → 第7节当庭互咬 | 放大恶人互咬清算爽点 |',
    '',
    '### B. 开头分析',
    '| 维度 | 分析 |',
    '|---|---|',
    '| 导语形态与开篇模式 | 独立导语（220字）+ 对话炸弹直接抛出拆迁分房赌注 |',
    '| 首冲突与首对话 | 导语首句进冲突，第65字出首对话，零景物垫场 |',
    '| 开篇赌注与承接 | 第1节顺着婆婆最后一句原话直演，零倒带复述 |',
    '',
    '### C. 结尾分析',
    '| 维度 | 分析 |',
    '|---|---|',
    '| 收尾类型 | 明账清算 |',
    '| 首尾物件/台词呼应 | 回收开篇被没收的旧钥匙，当众丢进垃圾桶后上车离去 |',
    '',
    '### D. 钩子回收检查',
    '| 钩子 | 埋设位置 | 类型 | 回收位置 | 回收方式 |',
    '|---|---|---|---|---|',
    '| 半年前悄悄去银行打印公证 | 第2节 | 证据露一角 | 第5节 | 当场投影流水原件 |',
    '',
    '### 核心机制',
    '- 十二年家庭财务记账台账逐笔核销机制。',
    '',
    '### 主结构',
    '最接近模式：开门入局—卡点建压—连环打脸清算',
    '',
    '### 源文短板',
    '- 第6节亲戚台词略多有轻微重复感。',
    '- 勿在中段堆砌大段流水数字清单。',
    '',
    '### 可复用结构',
    '1. **家宴亮证反杀**：公开聚会压迫升级→甩公证原件→恶人互咬。',
  ].join('\n');
  writeFile(path.join(bench, '拆文报告.md'), report);

  const nodesBase = [
    '### 开局入局',
    'N1 **家宴当众逼签放弃书**：位置导语，约120字 | 功能冲突 | 情绪愤怒/憋屈',
    'N2 **暗中亮出公证回执一角**：位置第4节，约3800字 | 功能转折 | 情绪蓄势',
    'N3 **当庭投影十二年总账并冻结房产**：位置第7节，约8200字 | 功能冲突 | 情绪爽感/解气',
  ].join('\n');

  const nodesUnits = legacy
    ? ''
    : oldNames
      ? '\n\n## 剧情单元与剧情链\n\n' +
        '### 剧情单元\n' +
        '| 单元ID | 所属段位 | 包含节点 | 因果起承转合 | 爽点/反转类型 | 剧情影响（阶段目标与状态变化） | 角色需求 | 场景与前置条件 |\n' +
        '|---|---|---|---|---|---|---|---|\n' +
        '| U1 | 开局入局 | N1 | 家宴逼签→主角冷笑暂缓→埋下查账伏笔 | 压迫立局 | 确立巨额利益赌注与主角清醒立场 | 压迫型长辈+和稀泥伴侣 | 公开家宴、大额共有资产争议 |\n' +
        '| U2 | 付费卡点 | N2 | 婆家带中介换锁→主角亮出抵押告知与公证回执 | 亮牌卡点 | 切断婆家私卖退路，拉起付费悬念 | 中介见证人+挑事小叔子 | 房产现场、可核验公证回执 |\n' +
        '| U3 | 清算收尾 | N3 | 婆家伪造借条反咬→主角投影十二年流水→母子互相推锅赔款 | 明账清算 | 资产全额追回、婆家信用破产 | 公正第三方+围观亲友 | 公开听证或家族会、完整账证 |\n\n' +
        '### 剧情链\n' +
        '| 链ID | 链名 | 单元序列 | 是否可拆 | 跨单元升级与期待交接 |\n' +
        '|---|---|---|---|---|\n' +
        '| SC-01 | 房产清账反杀 | U1 → U2 → U3 | 不可拆散 | 从口头逼签到私卖换锁再到当众清账，每次亮证都引出反派更狠反扑 |\n'
      : '\n\n## 剧情段与连环剧情\n\n' +
        '### 剧情段\n' +
        '| 编号 | 在全篇哪一段 | 包含节点 | 怎么发展的 | 爽点或反转 | 对故事的推进 | 需要什么人物 | 场合与前提 |\n' +
        '|---|---|---|---|---|---|---|---|\n' +
        '| U1 | 开头 | N1 | 家宴逼签→主角冷笑暂缓→埋下查账伏笔 | 压迫立局 | 确立巨额利益赌注与主角清醒立场 | 偏心长辈+和稀泥伴侣 | 公开家宴、大额共有资产争议 |\n' +
        '| U2 | 卡点 | N2 | 婆家带中介换锁→主角亮出抵押告知与公证回执 | 亮牌卡点 | 切断婆家私卖退路，拉起付费悬念 | 中介见证人+挑事小叔子 | 房产现场、可核验公证回执 |\n' +
        '| U3 | 结尾 | N3 | 婆家伪造借条反咬→主角投影十二年流水→母子互相推锅赔款 | 明账清算 | 资产全额追回、婆家信用破产 | 公正第三方+围观亲友 | 公开听证或家族会、完整账证 |\n\n' +
        '### 连环剧情\n' +
        '| 编号 | 连环名称 | 包含哪几段 | 能不能拆开 | 前后怎么接住并升级 |\n' +
        '|---|---|---|---|---|\n' +
        '| SC-01 | 房产清账反杀 | U1 → U2 → U3 | 不可拆散 | 从口头逼签到私卖换锁再到当众清账，每次亮证都引出反派更狠反扑 |\n';
  writeFile(path.join(bench, '情节节点.md'), nodesBase + nodesUnits);

  const sliceBody =
    '客厅里亲戚全举着杯子夸婆婆公道，我没急着掀桌，只把文件夹里的银行流水翻到最后一页，顺手推到小叔子手边让他自己念总账，满屋子原本热闹的议论声立刻停了下来。';
  const quotesSec = legacy
    ? ''
    : oldNames
      ? '\n#### 金句与高共鸣语料\n' +
        '| 阶段标签 | 原文金句（位置） | 情绪效果 | 可迁移句式模板 |\n' +
        '|---|---|---|---|\n' +
        '| 开篇钩子 | “房子写你弟名，你出首付图个一家和气。”（导语） | 一句引爆双标怒火 | 「{偏心方}拿{大利益}，逼{主角}用道德买单」 |\n' +
        '| 交锋反怼 | “一家人不谈钱？那把这十二年的房贷先划回你名下。”（第4节） | 借对方话术反将军 | 「复述对方道德绑架原话 + 立刻反抛实质代价」 |\n' +
        '| 高潮清算 | “账我记了十二年，今天一分不少连本带利。”（第7节） | 长期隐忍一次炸爽 | 「精准时间跨度 + 冷静结算短句收尾」 |\n'
      : '\n#### 好句与出彩台词\n' +
        '| 用在什么场景 | 原文好句（位置） | 为什么抓人 | 怎么化用（禁抄原句） |\n' +
        '|---|---|---|---|\n' +
        '| 开篇钩子 | “房子写你弟名，你出首付图个一家和气。”（导语） | 一句引爆双标怒火 | 「{偏心方}拿{大利益}，逼{主角}用道德买单」 |\n' +
        '| 吵架反怼 | “一家人不谈钱？那把这十二年的房贷先划回你名下。”（第4节） | 借对方话术反将军 | 「复述对方道德绑架原话 + 立刻反抛实质代价」 |\n' +
        '| 高潮打脸 | “账我记了十二年，今天一分不少连本带利。”（第7节） | 长期隐忍一次炸爽 | 「精准时间跨度 + 冷静结算短句收尾」 |\n';

  const craft = [
    '# 写作手法',
    '',
    '#### 量化网感体检表',
    '| 指标 | 实测值 | 简注 |',
    '|---|---|---|',
    '| 段长中位 | 21 字 | 竖屏短段 |',
    '',
    '#### 原文语感切片',
    '**切片 1｜开门见山导语**',
    `> ${sliceBody}`,
    '- 节奏注：首句立巨额赌注，短段直入对峙。',
    '',
    '**切片 2｜对话交锋或反派压迫**',
    `> ${sliceBody}`,
    '- 节奏注：短问短答封死对方道德绑架。',
    '',
    '**切片 3｜高潮打脸或明账清算**',
    `> ${sliceBody}`,
    '- 节奏注：铁证落地后用具体动作收尾。',
    '',
    '#### 核心手法拆解',
    '**手法总计**：5 项 | 核心手法 Top3：明账反击 / 借话术反怼 / 恶人互咬',
    '',
    '#### 核心场面信息展开',
    '| 场面（章位/节位） | 苗头/异常 | 误判或初步反应 | 加压/阻滞 | 掀牌与二次反应 |',
    '|---|---|---|---|---|',
    '| 第1节·家宴逼签 | 婆婆不让看拆迁合同明细 | 亲戚嘲笑主角小气 | 小叔子拍放弃书逼签字 | 亮出购房首付凭证，全场瞬间哑火 |',
    '| 第4节·门锁换人 | 婆家偷偷带中介上门看房 | 丈夫以为妻子还会忍气吞声 | 婆婆反咬妻子私吞家用 | 甩出公证抵押告知函，中介转身就走 |',
    '| 第7节·当众清账 | 婆家拿出假借条倒打一耙 | 反派笃定主角拿不出旧流水 | 亲友起哄逼主角下跪道歉 | 投影十二年跨行流水，母子当场互咬 |',
    quotesSec,
    '#### 避坑提醒（不建议模仿）',
    '- 勿在中段堆砌大段流水数字清单。',
    '- 禁在导语后倒带复述前情。',
  ].join('\n');
  writeFile(path.join(bench, '写作手法.md'), craft);

  writeFile(
    path.join(proj, '设定.md'),
    [
      '## 短篇核心框架',
      '### 基本信息',
      '- 标题（暂定）：新篇清账测试',
      '- 目标字数：10000 字',
      '- 目标平台：七猫',
      '### 人设速写',
      '- 姜澄：清醒财务总监；底牌：公证台账',
      '- 陆老太：偏心婆婆',
      '### 参考的书',
      '| 书名 | 主要参考 / 顺带参考 | 同题材 / 不同题材 | 能学的写法 |',
      '|---|---|---|---|',
      `| 家宴清账标杆 | 主要参考 | ${sameGenre ? '同题材' : '不同题材'} | 节奏与单元 |`,
      '## 构思要点',
      `- 题材：${sameGenre ? '世情打脸' : '悬疑'}`,
      noVillain ? '- 反派：没有（规则错位驱动）' : '- 反派：\n  - 身份：偏心长辈\n  - 动机：贪财\n  - 作恶方式：道德绑架\n  - 致命弱点：伪造账目\n  - 报应：赔光资产',
      '- 反转类型：信息反转',
      '- 反转在：第 6 节（共 8 节）',
      '- 付费点：第 4 节末',
    ].join('\n')
  );
  writeFile(
    path.join(proj, '正文.md'),
    '## 1\n姜澄把旧钥匙装进包里，核对了三万元转账。\n## 2\n次日陆老太拍桌抢走旧钥匙，索要三万元。\n'
  );
  return { proj, bench };
}

function makeLongFixture(tmpDir, { sameGenre = true, legacy = false, oldNames = false } = {}) {
  const book = path.join(tmpDir, '长篇新书');
  const bench = path.join(book, '对标', '权谋铁账标杆');
  const secBench = path.join(book, '对标', '副标商战参考');

  writeFile(
    path.join(bench, '概要.md'),
    '# 概要：权谋铁账标杆\n\n总章数：120\n总字数：30万\n题材：历史架空权谋\n\n' +
      '| 卷/段 | 章节范围 | 字数 |\n|---|---|---|\n' +
      '| 第一卷·边镇查账 | 第1-40章 | 10万 |\n' +
      '| 第二卷·京城掀桌 | 第41-120章 | 20万 |\n\n' +
      '## 全书概要\n现代审计师穿成边镇账房，靠复式记账一路掀翻军粮贪腐与中枢党争。\n'
  );
  writeFile(
    path.join(bench, '拆文报告.md'),
    '# 拆文报告：权谋铁账标杆\n\n## 基本信息\n- 题材：历史架空权谋\n- 总章数：120\n\n' +
      '## 核心发现\n- 以真实军账漏洞替代降智送脸。\n\n' +
      '## 读者在追什么\n- 看小吏用铁账反杀权贵、步步升迁。\n\n' +
      '## 伏笔与冲突\n- 钦差密折直指中枢盐铁大案。\n\n' +
      '## 可借鉴套路\n- 公开验账亮原档反杀。\n\n' +
      '## 写法技巧\n- 短对话连环追问封死退路。\n\n' +
      '## 不建议模仿\n- 忌在非商战章连篇报流水细目。\n\n' +
      '## 文风一句话\n冷脆短段，以公堂对白推节奏。\n'
  );
  writeFile(
    path.join(bench, '快速预览.md'),
    '# 快速预览：权谋铁账标杆\n\n## 开篇判断\n' +
      (oldNames
        ? '**开篇核心梗情绪模型**：死局替罪顶锅 → 靠专业铁账留暗证 → 当堂亮原档反杀顶头上司 → 惊动上峰获破格提拔\n' +
          '**沿用经典（八成）**：底层小吏遭栽赃死局 + 三章内公开场铁证翻盘\n' +
          '**换新切口（两成）**：用古代军粮火漆骑缝账与现代抽样核查破局\n'
        : '**开篇情绪走法**：死局替罪顶锅 → 靠专业铁账留暗证 → 当堂亮原档反杀顶头上司 → 惊动上峰获破格提拔\n' +
          '**沿用经典（八成）**：底层小吏遭栽赃死局 + 三章内公开场铁证翻盘\n' +
          '**换新点（两成）**：用古代军粮火漆骑缝账与现代抽样核查破局\n')
  );
  writeFile(
    path.join(bench, '章节', '第1章_深度拆解.md'),
    '# 第1章深度拆解\n\n' +
      '| 体检指标 | 本书实测（Ch1 / Ch2 / Ch3） | 长篇实测参照 | 偏差判断 |\n|---|---|---|---|\n' +
      '| 单章字数 | 2200 / 2300 / 2250 | 2000-2500 | 贴合 |\n' +
      '| 段长中位数 | 23 字 | 20-35 字 | 优秀 |\n' +
      '| 金手指/卖点亮牌章位 | 第 1 章 | 第1-3章 | 及时 |\n\n' +
      (legacy
        ? ''
        : oldNames
          ? '**开篇核心梗情绪模型**：死局顶锅 → 铁账反证 → 公开翻盘 → 牵出更大暗线\n' +
            '**沿用经典（八成）**：栽赃问斩压力下亮实证反咬｜**换新切口（两成）**：复式对账+骑缝火漆查假\n'
          : '**开篇情绪走法**：死局顶锅 → 铁账反证 → 公开翻盘 → 牵出更大暗线\n' +
            '**沿用经典（八成）**：栽赃问斩压力下亮实证反咬｜**换新点（两成）**：复式对账+骑缝火漆查假\n') +
      '**开篇钩子**：开局押赴军法帐，副将逼签亏空认罪书。\n' +
      '**爽点分析**：当场拆穿假账火漆色差，反咬副将克扣军饷。\n' +
      '**反应层拆解**：\n' +
      '| 层级 | 角色 | 反应 | 篇幅 |\n' +
      '|---|---|---|---|\n' +
      '| 质疑 | 主簿 | 失色颤手不敢签 | 1段 |\n' +
      '| 哗然 | 老兵 | 当场倒戈喝彩 | 2段 |\n' +
      '**章尾钩子**：火漆下赫然露出兵部侍郎私印一角。\n' +
      '**可借鉴要素**：前两段直进军法帐赌命，零景物铺陈。\n'
  );

  const stageSkeleton = legacy
    ? ''
    : oldNames
      ? '\n## 阶段节奏骨架\n' +
        '| 阶段 | 章节范围 | 阶段目标 | 核心爽点兑现 | 跃迁/换地图触发 |\n' +
        '|---|---|---|---|---|\n' +
        '| 新手村（开篇2-3万字） | 第1-10章 | 摆脱替罪死局、夺回军仓核验权 | 营帐验账反杀副将+全营倒戈 | 查出私印惊动京城兵部派钦差南下 |\n' +
        '| 州府破局 | 第11-40章 | 扳倒边镇贪腐网 | 公开清盘军粮库 | 携旧部押解证人入京述职 |\n'
      : '\n## 各阶段怎么推进\n' +
        '| 阶段 | 章节范围 | 这一阶段要做到什么 | 主要爽点 | 怎么切到下一阶段 |\n' +
        '|---|---|---|---|---|\n' +
        '| 开篇前两三万字 | 第1-10章 | 摆脱替罪死局、夺回军仓核验权 | 营帐验账反杀副将+全营倒戈 | 查出私印惊动京城兵部派钦差南下 |\n' +
        '| 州府破局 | 第11-40章 | 扳倒边镇贪腐网 | 公开清盘军粮库 | 携旧部押解证人入京述职 |\n';

  writeFile(
    path.join(bench, '剧情', '故事线.md'),
    '# 故事线\n\n## 故事框架\n| 项目 | 内容 |\n|---|---|\n' +
      '| 框架类型 | 升级流权谋 |\n' +
      '| 核心驱动 | 借清查军账步步升迁揭开中枢党争 |\n' +
      '| 核心卖点与换新点 | 铁账翻案｜沿用经典（八成）：小吏公开翻盘｜换新点（两成）：火漆骑缝审计法 |\n' +
      stageSkeleton +
      '\n## 主要故事线\n| 标题/类型 | 描述 | 情绪套路 | 包含剧情 |\n|---|---|---|---|\n' +
      '| 边镇军账主线/主线 | 从军法帐脱身到查清边镇粮仓亏空并牵出京城兵部 | EM-001 | 营帐验账、朝堂清算 |\n'
  );

  const readmeUnitsHeader = legacy
    ? '| 剧情单元 | 类型 | 桥段标签 | 章节范围与体量 | 所属剧情链 | 情绪起伏 | 结局变化 | 使用前提 |'
    : oldNames
      ? '| 剧情单元 | 类型 | 桥段与爽点标签 | 适用阶段与体量 | 所属剧情链 | 情绪起伏 | 结局变化（剧情影响） | 角色与场景前提 |'
      : '| 剧情单元 | 类型 | 常见桥段与爽点 | 所在阶段与字数 | 所属剧情链 | 情绪起伏 | 演完后局面怎么变 | 需要什么人物和场合 |';

  writeFile(
    path.join(bench, '剧情', 'README.md'),
    '# 剧情目录索引\n\n## 剧情链清单\n' +
      '| 链ID | 链名 | 包含单元（按序） | 是否可拆 | 跨单元怎么升级 | 期待交接方式 |\n' +
      '|---|---|---|---|---|---|\n' +
      '| CH-01 | 边关军账链 | 营帐验账 → 朝堂清算 | 不可拆散 | 从边镇副将升格到兵部侍郎 | 爽点余波引新麻烦（查账立功惊动中枢旧党派钦差拦截） |\n\n' +
      '## 剧情单元清单\n' +
      `${readmeUnitsHeader}\n` +
      '|---|---|---|---|---|---|---|---|\n' +
      '| `营帐验账.md` | 主线 | 查账打脸 | 新手村第1-3章（0.7万字） | CH-01 | 压迫→反杀 | 夺回军粮核验权，副将落马 | 需偏心上司+公开军法帐 |\n' +
      '| `朝堂清算.md` | 主线 | 公开对质 | 卷末第35-40章（1.2万字） | CH-01 | 逼宫→掀牌 | 扳倒兵部侍郎，主角入中枢 | 需朝堂公审+护送证人入京 |\n'
  );

  const unitCard1 = legacy
    ? '# 营帐验账\n\n| 项目 | 内容 |\n|---|---|\n| 概要 | 当堂核验军粮火漆账册反杀副将 |\n| 结局变化 | 夺回粮权 |\n| 使用前提 | 公开军法帐与原档凭证 |\n'
    : oldNames
      ? '# 营帐验账\n\n| 项目 | 内容 |\n|---|---|\n' +
        '| 标题 / 类型 | 营帐验账｜主线 |\n' +
        '| 概要 | 遭副将栽赃军粮亏空后当堂核验火漆骑缝原档反杀夺权。 |\n' +
        '| 因果链 | 遭栽赃逼签 → 发现火漆色差 → 亮出原档查真 → 副将落马牵出兵部私印 |\n' +
        '| 所属剧情链 | CH-01，不可拆散 |\n' +
        '| 情绪起伏 | 绝境压迫 → 冷静反咬 → 全营震慑（第1-3章） |\n' +
        '| 爽点/情绪类型 | 公开场铁证打脸+权威重评 |\n' +
        '| 结局变化（剧情影响） | 主角夺回军粮核验权，副将被押，暴露兵部私印线索 |\n' +
        '| 角色要求 | 傲慢实权副将+怯懦老主簿+旁观校尉群 |\n' +
        '| 场景与前置要求 | 公开军法帐、提前藏好的骑缝原档凭证 |\n\n' +
        '## 结构分布\n- 铺垫第1章、加压第2章、高潮反杀第3章\n\n' +
        '## 情节点索引\n| 序号 | 章节 | 描述 | 备注 |\n|---|---|---|---|\n' +
        '| 1 | 第1章 | 副将拍出假亏空账逼主角画押 | 立死局 |\n' +
        '| 2 | 第2章 | 主角指出封漆新旧色差反被亲兵拔刀围堵 | 阻滞加压 |\n' +
        '| 3 | 第3章 | 当堂呈上骑缝原档并露出兵部私印 | 亮牌反转 |\n'
      : '# 营帐验账\n\n| 项目 | 内容 |\n|---|---|\n' +
        '| 标题 / 类型 | 营帐验账｜主线 |\n' +
        '| 概要 | 遭副将栽赃军粮亏空后当堂核验火漆骑缝原档反杀夺权。 |\n' +
        '| 因果链 | 遭栽赃逼签 → 发现火漆色差 → 亮出原档查真 → 副将落马牵出兵部私印 |\n' +
        '| 所属剧情链 | CH-01，不可拆散 |\n' +
        '| 情绪起伏 | 绝境压迫 → 冷静反咬 → 全营震慑（第1-3章） |\n' +
        '| 爽点与情绪 | 公开场铁证打脸+权威重评 |\n' +
        '| 演完后局面怎么变 | 主角夺回军粮核验权，副将被押，暴露兵部私印线索 |\n' +
        '| 需要什么人物 | 傲慢实权副将+怯懦老主簿+旁观校尉群 |\n' +
        '| 场合与前提 | 公开军法帐、提前藏好的骑缝原档凭证 |\n\n' +
        '## 结构分布\n- 铺垫第1章、加压第2章、高潮反杀第3章\n\n' +
        '## 情节点索引\n| 序号 | 章节 | 描述 | 备注 |\n|---|---|---|---|\n' +
        '| 1 | 第1章 | 副将拍出假亏空账逼主角画押 | 立死局 |\n' +
        '| 2 | 第2章 | 主角指出封漆新旧色差反被亲兵拔刀围堵 | 阻滞加压 |\n' +
        '| 3 | 第3章 | 当堂呈上骑缝原档并露出兵部私印 | 亮牌反转 |\n';
  writeFile(path.join(bench, '剧情', '营帐验账.md'), unitCard1);
  writeFile(
    path.join(bench, '剧情', '朝堂清算.md'),
    '# 朝堂清算\n\n| 项目 | 内容 |\n|---|---|\n| 概要 | 押证人上金殿当众呈交总账扳倒兵部侍郎。 |\n| 演完后局面怎么变 | 兵部侍郎下狱，主角升任御史。 |\n'
  );

  writeFile(
    path.join(bench, '剧情', '情绪模块.md'),
    '# 情绪模块\n\n## 读者需求 / 情绪引擎\n| 读者需求 | 本书满足方式 | 证据章节 | 持续追读机制 | 可迁移边界 |\n|---|---|---|---|---|\n' +
      '| 智斗碾压优越感 | 铁证验真拆穿权贵栽赃 | 第1-3章 | 每次翻盘引出更高层幕后 | 保留信息差反转，换职业与证据 |\n\n' +
      '### EM-001 公开验账反杀\n| 字段 | 内容 |\n|---|---|\n' +
      '| 读者想看什么 | 遭诬陷死局后凭专业铁证当众翻盘 |\n' +
      '| 情绪链 | 逼签压迫→暗查破绽→当众亮证→全场倒戈 |\n' +
      '| 戏剧单元 | 权贵甩假账逼签→主角验真反咬→旁观改口 |\n' +
      '| 可替换项 | 职业身份、核验凭证、公开场域 |\n' +
      '| 不可照搬 | 军粮火漆与原书官名 |\n' +
      '| 关联节奏 | RH-001 / TR-001 |\n'
  );

  const fsTable = legacy
    ? ''
    : '\n## 伏笔跨章表\n| 伏笔ID | 伏笔/暗线 | 埋设章 | 回收章 | 埋下什么悬念 | 状态 |\n|---|---|---|---|---|---|\n' +
      '| BF-01 | 假账火漆下的兵部半枚私印 | 第3章 | 第38章 | 读者先知幕后在京城，边镇众官蒙在鼓里 | 已回收 |\n';

  writeFile(
    path.join(bench, '剧情', '节奏.md'),
    '# 节奏索引\n\n## 全书情绪节奏总览\n- 情绪起伏：每3章小翻盘，每15章升格大清算。\n' +
      '- 爽点频率：每3章一次当堂亮证。\n' +
      '- 伏笔跨章地图：私印暗线跨第3-38章。\n\n' +
      '## 循环单元\n- 小循环（2-4章）：栽赃逼签→暗留实证→当众反杀→牵出上线。\n' +
      fsTable +
      '\n## 关键信息推进表\n| 章节/范围 | 关键信息 | 扩写方式 | 读者与角色信息差 | 推进功能 | 节奏效果 | 关联剧情/模块 |\n|---|---|---|---|---|---|---|\n' +
      '| 第1-3章 | 火漆色差暴露假账 | 当堂对质验真 | 主角先看出色差，副将自以为天衣无缝 | 释放 | 爆发 | 营帐验账 / EM-001 |\n\n' +
      '## 爽点循环索引\n| 循环ID | 章节范围 | 铺垫层 | 释放层 | 反应层 | 衔接层/新钩子 | 强度递进 |\n|---|---|---|---|---|---|---|\n' +
      '| RH-001 | 第1-3章 | 军法帐逼签 | 亮骑缝原档 | 全营改口 | 兵部私印现身 | 首次翻盘 |\n\n' +
      '## 情绪触动点索引\n| 触动点ID | 章节 | 触发事件 | 目标读者情绪 | 爆发点 | 余波/冷却 | 复现提示 |\n|---|---|---|---|---|---|---|\n' +
      '| TR-001 | 第3章 | 亲兵拔刀逼画押 | 憋屈转爆爽 | 拍出红章原档 | 副将失声 | 铁证直给 |\n\n' +
      '## 核心场面信息展开\n| 场面（章位/节位） | 苗头/异常 | 误判或初步反应 | 加压/阻滞 | 掀牌与二次反应 |\n|---|---|---|---|---|\n' +
      '| 第3章·营帐验账 | 粮册封漆偏新 | 副将嗤笑小吏找死 | 亲兵拔刀围帐催签 | 亮出兵部骑缝原档，全营瞬间倒戈 |\n\n' +
      '## 爆发节奏总结\n- 爆发密度：每3章一小爽，每15章一大爽。\n'
  );

  if (!legacy) {
    writeFile(
      path.join(bench, '角色', '沈衡.md'),
      '# 沈衡\n\n| 项目 | 内容 |\n|---|---|\n' +
        '| 定位 | 主角 |\n' +
        '| 阵营/势力 | 边镇军需司 |\n' +
        '| 明面/隐藏身份 | 明面九品账房 / 暗藏现代审计思维 |\n' +
        `| ${oldNames ? '人设反差标签' : '人物反差'} | 面上唯诺账房先生 × 骨子里寸步不让的冷面查账机器 |\n` +
        '| 核心动机与底线 | 保命立身、查清军饷亏空真相，绝不替人顶死罪 |\n\n' +
        '成长弧线：从求自保的小吏成长为敢掀朝堂巨贪的铁面御史。\n'
    );
    writeFile(
      path.join(bench, '设定', '世界观', '金手指.md'),
      '# 金手指\n\n| 项目 | 内容 |\n|---|---|\n' +
        '| 类型 | 专业知识外挂 |\n' +
        '| 名称 | 复式穿透审计术 |\n' +
        '| 获取与核心机制 | 靠交叉核验库存、运费、火漆批次锁死造假链条 |\n' +
        '| 反馈节奏与成长上限 | 每拆穿一笔大账获实权晋升，上限受制于皇权制衡 |\n' +
        '| 代价与约束 | 动人财路必遭暗杀与党羽反扑 |\n'
    );
    writeFile(
      path.join(bench, '设定', '世界观', '力量体系.md'),
      '# 官阶晋升体系\n| 档位 | 品阶 | 权限边界 |\n|---|---|---|\n| 一档 | 从九品书吏 | 仅能查单仓账目 |\n| 二档 | 正七品巡察 | 可调阅一州军需原档 |\n'
    );
    writeFile(path.join(bench, '设定', '势力', '兵部旧党.md'), '# 兵部旧党\n把持边镇粮饷调拨的京官派系。\n');
  }

  writeFile(
    path.join(bench, '角色', '角色关系.md'),
    '# 角色关系\n\n' +
      '| 关系ID | 主体 → 客体 | 关系动作/类型 | 表面关系 | 真实关系 | 触发事件 | 双方得失 | 变化后状态 | 证据等级 | 证据 | 关系阵营 | 知情状态 |\n' +
      '|---|---|---|---|---|---|---|---|---|---|---|---|\n' +
      '| R-01 | 副将 → 沈衡 | 栽赃/上下级 | 提携下属 | 借刀顶罪的死敌 | 第1章逼签 | 副将失权 | 公开反目 | A | 第1章 | 死敌 | 单方知情 |\n'
  );

  const styleSlice =
    '营帐油灯噼啪作响，副将冷笑着把假账拍在案头。“签不签？”沈衡没抬头，只伸手掀开封漆一角，把兵部骑缝原档推过去。“将军，这泥印是昨夜刚烤的吧。”帐内瞬间静得能听见火苗爆响。';
  const styleQuotes = legacy
    ? ''
    : oldNames
      ? '\n## 金句与读者共鸣语料\n' +
        '| 场景标签 | 原文金句（出处） | 共鸣/爽点触发机制 | 可迁移句式模板（禁抄原句） |\n' +
        '|---|---|---|---|\n' +
        '| 开篇钩子 | “账平不了，拿你脑袋平。”（第1章） | 极短狠话直立生死赌注 | 「结果缺口 + 直接拿主角身家性命填窟窿」 |\n' +
        '| 对白反怼 | “将军这封漆，比昨夜的雨还新鲜。”（第3章） | 用生活反常细节冷冷拆穿谎言 | 「拿现场可感细节 + 一句反讽直刺造假破绽」 |\n' +
        '| 爽点亮牌 | “这笔账，军法帐算不清，就请兵部算。”（第3章） | 抬高裁判层级反将一军 | 「宣布旧场域不够格 + 甩出更高权威压顶」 |\n'
      : '\n## 好句与出彩台词\n' +
        '| 用在什么场景 | 原文好句（位置） | 为什么抓人 | 怎么化用（禁抄原句） |\n' +
        '|---|---|---|---|\n' +
        '| 开篇钩子 | “账平不了，拿你脑袋平。”（第1章） | 极短狠话直立生死赌注 | 「结果缺口 + 直接拿主角身家性命填窟窿」 |\n' +
        '| 吵架反怼 | “将军这封漆，比昨夜的雨还新鲜。”（第3章） | 用生活反常细节冷冷拆穿谎言 | 「拿现场可感细节 + 一句反讽直刺造假破绽」 |\n' +
        '| 高潮亮牌 | “这笔账，军法帐算不清，就请兵部算。”（第3章） | 抬高裁判层级反将一军 | 「宣布旧场域不够格 + 甩出更高权威压顶」 |\n';

  writeFile(
    path.join(bench, '文风.md'),
    '# 权谋铁账标杆 文风\n\n## 生成记录\n- 文风可用：是\n\n' +
      '## 竖屏网感量化指标\n' +
      '- 段落与断行：段长 p50 / p90 23/45 字｜≤50 字段 91%｜单句成段率 92%\n' +
      '  - 依据：原文锚点\n' +
      '- 对话与视角：对话占比 33%｜单句对白均长 18 字｜连续裸对白最长 6 轮｜人称 第三人称限知\n' +
      '  - 依据：原文锚点\n' +
      '- 章名风格基线：章名中位 5 字｜带逗号长标题占比 4%\n\n' +
      '## 对白推拉与打脸反应模式\n' +
      '- 对白推拉方式：反派先用官威压人，主角专挑账目时间漏洞反问。\n' +
      '  - 依据：原文锚点\n' +
      '- 打脸与围观反应：先拍物证再写老兵与幕僚神色渐变。\n' +
      '- 角色说话语气区分：主角冷淡算实数、副将虚张声势爱拍案、老主簿吞吐留退路。\n\n' +
      '## 情绪交替模式\n' +
      '- 章内切换：先冷压窒息，中段抓细节微反击，尾段突然甩硬证炸场。\n' +
      '- 跨章周期：压2章爽1章，大清算后接1章算账休整顺手挂京城新危机。\n\n' +
      '## 常用场景写法\n| 场景 | 怎么写 | 原文短例/出处 | 适用题材与注意 |\n|---|---|---|---|\n' +
      '| 亮牌反杀 | 挑细节异常→静默推证→旁人失声 | 第3章推原档 | 权谋对质，禁长段科普 |\n\n' +
      '## 分层模仿建议\n- 基础层（必学）：短段快切、对话少塞多余端杯动作。\n' +
      styleQuotes +
      '\n## 原文锚点片段\n\n' +
      `### 片段 A — 基调：紧绷｜场景：营帐验账\n\`\`\`text\n${styleSlice}\n\`\`\`\n\n` +
      `### 片段 B — 基调：反杀｜场景：当众亮牌\n\`\`\`text\n${styleSlice}\n\`\`\`\n\n` +
      `### 片段 C — 基调：悬念｜场景：章末卡点\n\`\`\`text\n${styleSlice}\n\`\`\`\n\n` +
      '## 不建议模仿\n- 忌在非商战章连篇报流水细目。\n'
  );

  // 副对标：用于验证跨书候选单元召回且绝不泄露副对标文风
  writeFile(
    path.join(secBench, '剧情', 'README.md'),
    '# 剧情目录索引\n\n## 剧情单元清单\n| 剧情单元 | 类型 | 桥段与爽点标签 | 适用阶段与体量 | 所属剧情链 | 情绪起伏 | 结局变化（剧情影响） | 角色与场景前提 |\n|---|---|---|---|---|---|---|---|\n' +
      '| `盐引截杀.md` | 支线 | 验账反杀 | 发展期 | 独立 | 危机→反制 | 截获私盐底账 | 码头夜查 |\n'
  );
  writeFile(
    path.join(secBench, '剧情', '盐引截杀.md'),
    '# 盐引截杀\n\n| 项目 | 内容 |\n|---|---|\n| 概要 | 夜查码头盐引拆穿官商偷换封条。 |\n| 结局变化（剧情影响） | 截获私盐底账 |\n| 角色要求 | 贪婪盐商+暗线线人 |\n| 场景与前置要求 | 夜间码头仓库 |\n'
  );
  writeFile(path.join(secBench, '文风.md'), '# 副标文风\n```text\n副对标绝不能泄露的文风原文。\n```\n');

  // 新书项目上下文
  writeFile(
    path.join(book, '设定', '题材定位.md'),
    '# 题材定位\n' +
      `- 题材类型：${sameGenre ? '历史架空权谋' : '青春校园甜宠'}\n` +
      `- 题材参考包：${sameGenre ? '历史架空权谋' : '青春校园甜宠'}\n` +
      `- 目标读者：${sameGenre ? '男频' : '女频'}\n\n` +
      '## 核心设定\n- 一句话梗概：新任盐课小吏借查盐账步步反杀。\n\n' +
      '## 后面才揭开或用上的东西\n' +
      '- 头号宿敌：江南总督幕后大员，最早第3卷\n' +
      '- 最终真相或身世：先父冤案密诏，最早第4卷\n\n' +
      '## 对标登记\n- 主对标书：权谋铁账标杆\n- 对标书列表：\n' +
      '| 书名 | 题材类型 | 引用强度 | 用途 | 文风借用 |\n|---|---|---|---|---|\n' +
      `| 权谋铁账标杆 | 历史架空权谋 | 主 | ${sameGenre ? '同题材节奏与文风' : '不同题材仅借结构'} | ${sameGenre ? '同题材' : '仅借结构'} |\n` +
      '| 副标商战参考 | 官场商战职场 | 辅 | 借验账单元结构 | 仅借结构 |\n'
  );
  writeFile(path.join(book, '设定', '角色', '顾清言.md'), '姓名：顾清言\n角色定位：主角\n说话风格：惜字如金\n');
  writeFile(
    path.join(book, '大纲', '卷纲_第1卷.md'),
    '# 第一卷 卷纲\n\n### 第一段剧情：营帐验账反杀 <!-- L1-01 -->\n' +
      '- 章节范围：第1-3章\n' +
      '- 这段让读者图什么：遭栽赃亏空→识破火漆破绽→公开验账反杀\n' +
      '- 这段怎么排：第1章逼签，第2章暗查，第3章亮原档反杀\n'
  );
  writeFile(
    path.join(book, '大纲', '细纲_第001章.md'),
    '### 第 1 章：营帐核账\n' +
      '- 属于哪段剧情：L1-01\n' +
      '- 字数目标：2200 字\n' +
      '- 目标情绪：逼签压迫→对白反怼→爽点亮牌反杀\n' +
      '- 主角目标/关键选择：顾清言当堂核验封漆色差反杀副将\n' +
      '- 核心事件：营帐验账反杀副将\n'
  );
  writeFile(
    path.join(book, '追踪', '上下文.md'),
    ['当前位置', '长期约束', '核心角色状态', '活跃伏笔', '近三章速记', '下一章承诺', '连贯性风险']
      .map((h) => `## ${h}\n无\n`)
      .join('\n')
  );
  writeFile(
    path.join(book, '追踪', '_tracking-state.json'),
    JSON.stringify(
      {
        last_committed_chapter: 0,
        context: {
          active_character_names: ['顾清言'],
          long_term_constraints: ['第1卷严禁提前暴露江南总督幕后身份'],
        },
        characters: { 顾清言: { identity: '从九品盐课小吏', state: '初抵边镇' } },
        foreshadow: {},
      },
      null,
      2
    )
  );

  return { book, bench, secBench };
}

test('短篇 L1–L5 全分层召回：plan / opening / mid / climax / revise + 三维度匹配度评估 + 去重避坑', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pipe-short-'));
  try {
    const { proj } = makeShortFixture(tmp, { sameGenre: true, noVillain: true });

    // 1) plan stage: L1 情感曲线/期待感 + L2 核心梗模型/80-20/开篇收尾 + L3 剧情单元/剧情链/三维度匹配评估 + L4 完整人物关系/钩子回收/核心机制 + 去重避坑
    const rp = runNode(SHORT_RECALL, ['--stage', 'plan', '--project', proj, '--json']);
    assert.equal(rp.status, 0, rp.stderr);
    const plan = JSON.parse(rp.stdout);
    assert.equal(plan.found, true);
    assert.equal(plan.meta.same_genre, true);
    assert.match(plan.sections.story_core_fields.hook_model, /公开羞辱逼签/);
    assert.match(plan.sections.story_core_fields.classic_80, /家宴道德绑架/);
    assert.match(plan.sections.story_core_fields.innovation_20, /十二年跨行代扣流水/);
    assert.match(plan.sections.emotional_curve, /走向V形/);
    assert.match(plan.sections.expectations, /何时掀桌清账/);
    assert.match(plan.sections.opening_analysis, /零倒带复述/);
    assert.match(plan.sections.ending_analysis, /回收开篇被没收的旧钥匙/);
    assert.match(plan.sections.reversal, /信息反转/);
    assert.match(plan.sections.reversal, /65%位置引爆全场倒戈/);
    assert.match(plan.sections.characters, /周明/);
    assert.match(plan.sections.character_relations, /许宁 ↔ 张桂芳/);
    assert.match(plan.sections.hook_recovery, /当场投影流水原件/);
    assert.match(plan.sections.special_mechanics, /十二年家庭财务记账台账/);
    assert.equal(plan.plot_units.length, 3);
    assert.equal(plan.plot_chains.length, 1);
    assert.match(plan.sections.plot_chains, /【不可拆散】/);
    assert.match(plan.sections.unit_match_evaluation, /核对剧情推进/);
    assert.match(plan.sections.unit_match_evaluation, /本篇没设固定反派/);
    assert.match(plan.sections.unit_match_evaluation, /SC-01/);
    // 去重验证：避坑提醒与源文短板中重复的「勿在中段堆砌大段流水数字清单」只能出现 1 次
    const dupMatches = plan.sections.pitfalls.match(/勿在中段堆砌大段流水数字清单/g) || [];
    assert.equal(dupMatches.length, 1, plan.sections.pitfalls);

    // 验证 plan 渲染输出不含 L1-L5 代号与黑话标题
    const rpTxt = runNode(SHORT_RECALL, ['--stage', 'plan', '--project', proj]);
    assert.equal(rpTxt.status, 0, rpTxt.stderr);
    assert.match(rpTxt.stdout, /### 借用前先核对三件事（剧情、人物、场合）/);
    assert.doesNotMatch(rpTxt.stdout, /## L[1-6]\b|匹配度评估|网感靶心|高共鸣语料/);

    // 2) opening / mid / climax: 轻装落稿（只带本段 ≤1 条冲突/卡点 + 原文例段 + ≤2 条对白短例，不堆统计表和避坑说教）
    for (const [stg, expectedUnit, expectedQuoteTag] of [
      ['opening', 'U1', '开篇钩子'],
      ['mid', 'U2', '吵架反怼'],
      ['climax', 'U3', '高潮打脸'],
    ]) {
      const r = runNode(SHORT_RECALL, ['--stage', stg, '--project', proj, '--json']);
      assert.equal(r.status, 0, r.stderr);
      const data = JSON.parse(r.stdout);
      assert.equal(data.use_benchmark_slice, true);
      assert.ok(data.voice_targets && data.voice_targets.includes('段长中位 21 字'));
      assert.ok(data.stage_plot_units.length <= 1, `${stg} draft units should be capped to <=1`);
      assert.ok(data.stage_plot_units.some((u) => u.id === expectedUnit), `${stg} should recall ${expectedUnit}`);
      assert.ok(data.golden_quotes.length <= 2, `${stg} draft quotes should be capped to <=2`);
      assert.ok(data.golden_quotes.some((q) => q.stage_tag === expectedQuoteTag), `${stg} should recall ${expectedQuoteTag}`);
      if (stg === 'opening') {
        assert.ok(data.golden_quotes.some((q) => q.template.includes('{偏心方}')), 'inline {slot} template must not be stripped');
      }

      // 渲染后的落稿 markdown 必须瘦身：只有原文例段 + 本段冲突与卡点 + 对白短例，不塞统计表/结构重点/手法/避坑说教
      const rTxt = runNode(SHORT_RECALL, ['--stage', stg, '--project', proj]);
      assert.equal(rTxt.status, 0, rTxt.stderr);
      assert.match(rTxt.stdout, /## 原文例段/);
      assert.match(rTxt.stdout, /## 本段冲突与卡点/);
      assert.match(rTxt.stdout, /## 对白与反讽短例/);
      assert.doesNotMatch(rTxt.stdout, /## 文风参考数据|## 本段结构重点|## 核心手法参考|## 避坑提醒/);
    }

    // 3) revise stage: 文风参考数据 + 避坑 + 好句 + 联动 state-check 跨节道具追踪
    const rr = runNode(SHORT_RECALL, ['--stage', 'revise', '--project', proj, '--json']);
    assert.equal(rr.status, 0, rr.stderr);
    const rev = JSON.parse(rr.stdout);
    assert.equal(rev.stage, 'revise');
    assert.match(rev.voice_targets, /付费断点 38%/);
    assert.ok(rev.golden_quotes.length >= 2);
    assert.ok(rev.state_check && rev.state_check.section_count === 2);
    assert.ok(rev.state_check.prop_ledger.some((p) => p.item === '钥匙'));

    const rrTxt = runNode(SHORT_RECALL, ['--stage', 'revise', '--project', proj]);
    assert.equal(rrTxt.status, 0, rrTxt.stderr);
    assert.match(rrTxt.stdout, /## 文风参考数据/);
    assert.match(rrTxt.stdout, /## 好句与情绪打磨参考/);
    assert.match(rrTxt.stdout, /旧钥匙/);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('短篇跨题材隔离、第一版旧名兼容与旧 v2.1 拆文库向后兼容', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pipe-short-compat-'));
  try {
    // 跨题材隔离：屏蔽原文例段、好句与文风参考数据，保留结构段与核心场面展开
    const { proj: crossProj } = makeShortFixture(path.join(tmp, 'cross'), { sameGenre: false });
    const rc = JSON.parse(runNode(SHORT_RECALL, ['--stage', 'opening', '--project', crossProj, '--json']).stdout);
    assert.equal(rc.same_genre, false);
    assert.equal(rc.use_benchmark_slice, false);
    assert.equal(rc.slice, null);
    assert.equal(rc.voice_targets, null);
    assert.deepEqual(rc.golden_quotes, []);
    assert.ok(rc.stage_plot_units.length >= 1);
    assert.ok(rc.scene_progression && rc.scene_progression.scene.includes('家宴逼签'));

    const rrCrossJson = JSON.parse(runNode(SHORT_RECALL, ['--stage', 'revise', '--project', crossProj, '--json']).stdout);
    assert.equal(rrCrossJson.same_genre, false);
    assert.equal(rrCrossJson.voice_targets, null);
    assert.deepEqual(rrCrossJson.golden_quotes, []);
    const rrCrossTxt = runNode(SHORT_RECALL, ['--stage', 'revise', '--project', crossProj]);
    assert.equal(rrCrossTxt.status, 0, rrCrossTxt.stderr);
    assert.doesNotMatch(rrCrossTxt.stdout, /## 文风参考数据/);
    assert.match(rrCrossTxt.stdout, /只借节奏和付费比例，已跳过好句/);

    // 第一版旧字段名向后兼容（核心梗情绪模型/换新切口/剧情单元与剧情链/金句与高共鸣语料）
    const { proj: oldProj } = makeShortFixture(path.join(tmp, 'oldnames'), { sameGenre: true, oldNames: true });
    const roPlan = JSON.parse(runNode(SHORT_RECALL, ['--stage', 'plan', '--project', oldProj, '--json']).stdout);
    assert.match(roPlan.sections.story_core_fields.hook_model, /公开羞辱逼签/);
    assert.match(roPlan.sections.story_core_fields.innovation_20, /十二年跨行代扣流水/);
    assert.equal(roPlan.plot_units.length, 3);
    const roMid = JSON.parse(runNode(SHORT_RECALL, ['--stage', 'mid', '--project', oldProj, '--json']).stdout);
    assert.ok(roMid.golden_quotes.some((q) => q.stage_tag === '交锋反怼'));

    // 旧 v2.1 拆文库（无剧情段表、无好句表）：自动跳过、不报错、无空标题
    const { proj: legProj } = makeShortFixture(path.join(tmp, 'legacy'), { sameGenre: true, legacy: true });
    const rlPlan = runNode(SHORT_RECALL, ['--stage', 'plan', '--project', legProj]);
    assert.equal(rlPlan.status, 0, rlPlan.stderr);
    assert.doesNotMatch(rlPlan.stdout, /### 借用前先核对三件事/);
    const rlOpen = JSON.parse(runNode(SHORT_RECALL, ['--stage', 'opening', '--project', legProj, '--json']).stdout);
    assert.deepEqual(rlOpen.stage_plot_units, []);
    // 旧库回退爆点记忆点仍可工作
    assert.ok(rlOpen.golden_quotes.length >= 1);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('长篇全阶段召回：recall_long_benchmark + build_architect_brief + build_writer_prompt', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pipe-long-'));
  try {
    const { book } = makeLongFixture(tmp, { sameGenre: true, legacy: false });

    // 1) recall_long_benchmark.js: world / opening / volume / outline / draft / revise 全通
    const rw = JSON.parse(runNode(LONG_RECALL, ['--stage', 'world', '--project', book, '--json']).stdout);
    assert.equal(rw.found, true);
    assert.equal(rw.l1_skeleton.overview.total_chapters, '120');
    assert.ok(rw.l1_skeleton.stage_skeleton.length >= 2);
    assert.match(rw.l2_opening.hook_model, /死局顶锅/);
    assert.equal(rw.l2_opening.classic_80, '栽赃问斩压力下亮实证反咬');
    assert.equal(rw.l2_opening.innovation_20, '复式对账+骑缝火漆查假');
    assert.ok(rw.l4_assets.character_archetypes.some((a) => a.summary.includes('冷面查账机器')));
    assert.ok(rw.l4_assets.golden_finger.some((l) => l.includes('复式穿透审计术')));
    assert.ok(rw.l4_assets.world_systems.some((l) => l.includes('力量/升级体系')));

    const rop = runNode(LONG_RECALL, ['--stage', 'opening', '--project', book]);
    assert.equal(rop.status, 0, rop.stderr);
    assert.match(rop.stdout, /黄金三章量化体检/);
    assert.match(rop.stdout, /开篇前两三万字推进/);
    assert.doesNotMatch(rop.stdout, /## L[1-6]\b|核心梗情绪模型|换新切口/);

    const rvol = JSON.parse(runNode(LONG_RECALL, ['--stage', 'volume', '--project', book, '--volume', '1', '--json']).stdout);
    assert.ok(rvol.l1_skeleton.foreshadow_map.some((l) => l.includes('BF-01')));
    assert.ok(rvol.l3_chains.some((c) => c.id === 'CH-01'));

    const rout = JSON.parse(
      runNode(LONG_RECALL, ['--stage', 'outline', '--project', book, '--chapters', '1-3', '--query', '营帐验账 盐引 副将', '--json']).stdout
    );
    assert.ok(rout.l3_units.picked.some((e) => e.unit.name === '营帐验账'));
    assert.ok(rout.l3_units.picked.some((e) => e.source.includes('副标商战参考'))); // 副对标跨书召回
    const mainUnit = rout.l3_units.picked.find((e) => e.unit.name === '营帐验账');
    assert.ok(mainUnit.detail.plot_points.length === 3); // 内部情节点
    assert.ok(mainUnit.siblings.some((s) => s.name === '朝堂清算')); // 不可拆散链同组单元展开
    assert.ok(rout.l3_units.evaluations.some((ev) => ev.impact_check.includes('江南总督幕后大员')));
    assert.ok(rout.l3_units.evaluations.some((ev) => ev.role_check.includes('顾清言')));
    assert.ok(rout.l3_units.evaluations.some((ev) => ev.scene_check.includes('第1卷严禁提前暴露')));
    assert.match(rout.cross_chapter_rhythm, /压2章爽1章/);

    const rrev = runNode(LONG_RECALL, ['--stage', 'revise', '--project', book, '--chapter', '1', '--query', '逼签 验账 反怼']);
    assert.equal(rrev.status, 0, rrev.stderr);
    assert.match(rrev.stdout, /## 开篇留存与情绪走法对照/);
    assert.match(rrev.stdout, /## 文风参考数据/);
    assert.match(rrev.stdout, /角色说话语气区分/);
    assert.match(rrev.stdout, /章内情绪切换/);
    assert.match(rrev.stdout, /## 好句与情绪打磨参考/);
    assert.match(rrev.stdout, /将军这封漆|拿你脑袋平/);
    assert.doesNotMatch(rrev.stdout, /## L[1-6]\b|网感靶心|高共鸣语料/);

    // draft 阶段瘦身：只留原文例段 + 精简节奏锚与避坑 + 黄金三章入局锚 + 1 场核心场面，不塞好句与章内切换说明墙
    const rdraft = runNode(LONG_RECALL, ['--stage', 'draft', '--project', book, '--chapter', '1', '--query', '逼签 验账']);
    assert.equal(rdraft.status, 0, rdraft.stderr);
    assert.match(rdraft.stdout, /## 同题材原文例段/);
    assert.match(rdraft.stdout, /## 节奏锚与避坑要点/);
    assert.doesNotMatch(rdraft.stdout, /好句与出彩台词参考|章内情绪切换/);

    // 2) build_architect_brief.js: world / volume / outline 完整注入且白话干净
    const bw = JSON.parse(runNode(LONG_ARCHITECT, ['--project', book, '--task', 'world']).stdout);
    const bwTxt = fs.readFileSync(bw.brief, 'utf8');
    assert.match(bwTxt, /人物反差与作用参考/);
    assert.match(bwTxt, /冷面查账机器/);
    assert.match(bwTxt, /力量体系与世界观层级参考/);
    assert.match(bwTxt, /全书各阶段怎么推进/);

    const bv = JSON.parse(runNode(LONG_ARCHITECT, ['--project', book, '--task', 'volume', '--volume', '1']).stdout);
    const bvTxt = fs.readFileSync(bv.brief, 'utf8');
    assert.match(bvTxt, /伏笔跨章布局参考/);
    assert.match(bvTxt, /BF-01/);
    assert.match(bvTxt, /全书各阶段怎么推进/);

    const bo = JSON.parse(runNode(LONG_ARCHITECT, ['--project', book, '--task', 'outline', '--chapters', '1-3']).stdout);
    const boTxt = fs.readFileSync(bo.brief, 'utf8');
    assert.match(boTxt, /这段里的关键情节点/);
    assert.match(boTxt, /连在一起的下一段剧情「朝堂清算」/);
    assert.match(boTxt, /借用前先核对三件事（剧情、人物、场合）/);
    assert.match(boTxt, /主对标跨章情绪节奏参考/);

    // 3) build_writer_prompt.js: 正文瘦身（好句打磨与章内情绪切换移至 revise；保留精简避坑、黄金三章反应层与跨章连续性自检；绝不泄露副对标文风）
    const bwp = runNode(LONG_WRITER, ['--project', book, '--chapter', '1']);
    assert.equal(bwp.status, 0, bwp.stderr);
    assert.match(bwp.stdout, /主对标「权谋铁账标杆」避坑与写法要点/);
    assert.doesNotMatch(bwp.stdout, /好句与出彩台词参考/);
    assert.doesNotMatch(bwp.stdout, /章内情绪切换/);
    assert.doesNotMatch(bwp.stdout, /沿用经典（八成）/);
    assert.match(bwp.stdout, /反应层：质疑（主簿：失色颤手不敢签） → 哗然（老兵：当场倒戈喝彩）/);
    assert.doesNotMatch(bwp.stdout, /反应层：\| 层级/);
    assert.doesNotMatch(bwp.stdout, /副对标绝不能泄露的文风原文/);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('长篇跨题材隔离、第一版旧名兼容与旧长篇拆文库向后兼容', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pipe-long-compat-'));
  try {
    // 跨题材隔离：屏蔽原文例段、文风数据、好句、章名基线、跨章情绪，保留结构与核对提醒
    const { book: crossBook } = makeLongFixture(path.join(tmp, 'cross'), { sameGenre: false, legacy: false });
    const rDraft = JSON.parse(runNode(LONG_RECALL, ['--stage', 'draft', '--project', crossBook, '--chapter', '1', '--json']).stdout);
    assert.equal(rDraft.cross_genre, true);
    assert.equal(rDraft.prose_slices, null);
    assert.deepEqual(rDraft.golden_quotes, []);
    assert.ok(rDraft.plot_recall && rDraft.plot_recall.text.includes('EM-001'));

    const bwpCross = runNode(LONG_WRITER, ['--project', crossBook, '--chapter', '1']);
    assert.equal(bwpCross.status, 0, bwpCross.stderr);
    assert.doesNotMatch(bwpCross.stdout, /好句与出彩台词参考/);
    assert.doesNotMatch(bwpCross.stdout, /角色说话语气区分/);
    assert.match(bwpCross.stdout, /核心场面信息展开（第3章·营帐验账）/);

    // 第一版旧字段名兼容（开篇核心梗情绪模型/换新切口/阶段节奏骨架/金句与读者共鸣语料/结局变化（剧情影响））
    const { book: oldBook } = makeLongFixture(path.join(tmp, 'oldnames'), { sameGenre: true, oldNames: true });
    const rOldW = JSON.parse(runNode(LONG_RECALL, ['--stage', 'world', '--project', oldBook, '--json']).stdout);
    assert.equal(rOldW.l2_opening.classic_80, '栽赃问斩压力下亮实证反咬');
    assert.equal(rOldW.l2_opening.innovation_20, '复式对账+骑缝火漆查假');
    assert.ok(rOldW.l1_skeleton.stage_skeleton.length >= 2);
    const rOldRev = JSON.parse(runNode(LONG_RECALL, ['--stage', 'revise', '--project', oldBook, '--chapter', '1', '--json']).stdout);
    assert.ok(rOldRev.golden_quotes.length >= 1);

    // 旧长篇拆文库（无各阶段推进表、无伏笔表、无好句表、无角色/*.md）：优雅降级零报错
    const { book: legBook } = makeLongFixture(path.join(tmp, 'legacy'), { sameGenre: true, legacy: true });
    for (const stg of ['world', 'opening', 'volume', 'outline', 'draft', 'revise']) {
      const res = runNode(LONG_RECALL, ['--stage', stg, '--project', legBook, '--chapter', '1', '--chapters', '1-3']);
      assert.equal(res.status, 0, `${stg} failed: ${res.stderr}`);
    }
    const bwpLeg = runNode(LONG_WRITER, ['--project', legBook, '--chapter', '1']);
    assert.equal(bwpLeg.status, 0, bwpLeg.stderr);
    assert.doesNotMatch(bwpLeg.stdout, /好句与出彩台词参考/);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('写后跨章连续性与硬伤自检注入、长篇按显式约定调整段落与短/长非阻塞段落节奏体检', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pipe-rhythm-'));
  try {
    const { book } = makeLongFixture(path.join(tmp, 'fast'), { sameGenre: true, legacy: false });
    const bwpFast = runNode(LONG_WRITER, ['--project', book, '--chapter', '1']);
    assert.equal(bwpFast.status, 0, bwpFast.stderr);
    assert.match(bwpFast.stdout, /多数段落 1–2 句、段均 25–33 字、三十字以内短段过半/);
    assert.match(bwpFast.stdout, /写完必核跨章连续性与硬伤/);
    assert.match(bwpFast.stdout, /时间线天数算术对得上/);
    assert.match(bwpFast.stdout, /地域\/时代\/行业常识一致/);

    // 主会话选定舒展后放宽到段均 40 字
    const { book: hoardBook } = makeLongFixture(path.join(tmp, 'hoard'), { sameGenre: true, legacy: false });
    const profilePath = path.join(hoardBook, '设定', '题材定位.md');
    fs.writeFileSync(
      profilePath,
      fs.readFileSync(profilePath, 'utf8').replace('题材类型：历史架空权谋', '题材类型：女频末世天灾囤货'),
      'utf8'
    );
    const before = runNode(LONG_WRITER, ['--project', hoardBook, '--chapter', '1']);
    assert.equal(before.status, 0, before.stderr);
    assert.doesNotMatch(before.stdout, /段均可到 40 字/);
    fs.appendFileSync(profilePath, '\n- 段落节奏：舒展\n');
    const bwpHoard = runNode(LONG_WRITER, ['--project', hoardBook, '--chapter', '1']);
    assert.equal(bwpHoard.status, 0, bwpHoard.stderr);
    assert.match(bwpHoard.stdout, /段均可到 40 字/);

    // storyctl.paragraphRhythm: 长篇重段给非阻塞行号提醒，舒展放宽阈值
    const storyctlMod = await import(path.join(REPO_ROOT, 'skills/story-long-write/scripts/storyctl.js'));
    const heavyPara = '他推开吱呀作响的木门走进偏厅，目光掠过桌上摊开的旧账簿与半凉的粗茶，顺手把门闩扣死才慢条斯理地在太师椅上落座。';
    const heavyChapter = ['# 第 1 章 验账', ...Array.from({ length: 16 }, () => heavyPara)].join('\n');
    const rFast = storyctlMod.paragraphRhythm(heavyChapter, book);
    assert.equal(rFast.relaxed_genre, false);
    assert.ok(rFast.advisory && rFast.advisory.code === 'heavy-paragraphs');
    assert.ok(rFast.heavy_lines.length >= 1);
    assert.match(rFast.advisory.message, /第 2、/);

    // 40 字/段对常规题材触发偏厚，对舒展节奏放行
    const midPara = '她把最后两箱压缩饼干码进冷库角落，核对完货单上剩余的发电机和柴油桶数，顺手锁死了防爆门。';
    const midChapter = ['# 第 1 章 囤货', ...Array.from({ length: 22 }, () => midPara)].join('\n');
    const rMidFast = storyctlMod.paragraphRhythm(midChapter, book);
    assert.ok(rMidFast.advisory);
    const rMidHoard = storyctlMod.paragraphRhythm(midChapter, hoardBook);
    assert.equal(rMidHoard.relaxed_genre, true);
    assert.equal(rMidHoard.avg_chars <= 46, true);

    // 短篇过碎提醒：≤30字短段 >83% 时 check-delivery-contract --counts 与 recall_short_benchmark state-check 均输出非阻塞提醒
    const { proj } = makeShortFixture(path.join(tmp, 'short-frag'), { sameGenre: true });
    const choppyLines = Array.from({ length: 24 }, (_, idx) =>
      idx % 2 === 0 ? '他冷笑一声。' : '我没接话。'
    ).join('\n');
    fs.writeFileSync(path.join(proj, '正文.md'), `###1.\n${choppyLines}\n`, 'utf8');
    const countsRes = runNode(path.join(REPO_ROOT, 'skills/story-short-write/scripts/check-delivery-contract.js'), [
      '--counts',
      '--json',
      proj,
    ]);
    assert.equal(countsRes.status, 0, countsRes.stderr);
    const countsJson = JSON.parse(countsRes.stdout);
    assert.ok(countsJson.short_30_ratio > 0.83);
    assert.match(countsJson.paragraph_rhythm_hint, /偏碎/);

    const stRes = runNode(SHORT_RECALL, ['--stage', 'state-check', '--project', proj]);
    assert.equal(stRes.status, 0, stRes.stderr);
    assert.match(stRes.stdout, /段落呼吸提醒/);
    assert.match(stRes.stdout, /写后必核 3 项/);
    assert.match(stRes.stdout, /跨节伏笔、时间线天数与道具账目闭环/);
    assert.match(stRes.stdout, /绝不临场空降/);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
