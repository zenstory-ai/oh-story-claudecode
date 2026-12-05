import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, test } from "node:test";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "..");
const SCRIPTS_DIR = path.join(REPO_ROOT, "skills", "story-long-analyze", "scripts");
const REFS_DIR = path.join(REPO_ROOT, "skills", "story-long-analyze", "references");
const INDEX_SCRIPT = path.join(SCRIPTS_DIR, "build_chapter_index.js");
const MANAGE_SCRIPT = path.join(SCRIPTS_DIR, "manage_analysis_run.js");
const VALIDATOR_SCRIPT = path.join(SCRIPTS_DIR, "validate_long_output.js");

const tempDirs = [];

async function makeTempDir(prefix = "long-analyze-test-") {
  const dir = await mkdtemp(path.join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function runNode(scriptPath, args) {
  return spawnSync(process.execPath, [scriptPath, ...args], {
    encoding: "utf8",
  });
}

afterEach(async () => {
  while (tempDirs.length) {
    const dir = tempDirs.pop();
    await rm(dir, { recursive: true, force: true });
  }
});

describe("story-long-analyze corpus-driven script fixes", () => {
  test("prose-stats strips duplicate chapter heading lines and visual dividers", async () => {
    const root = await makeTempDir();
    await mkdir(path.join(root, "原文"), { recursive: true });
    const src = path.join(root, "原文", "原文.txt");
    await writeFile(
      src,
      [
        "## 第1章 残阳下，惊鸿一吻",
        "",
        "第1章 残阳下，惊鸿一吻",
        "痛！",
        "太痛了！",
        "————————————",
        "“你竟然还活着？”她冷声开口。",
        "",
        "## 第2章 新起点",
        "",
        "第2章 新起点",
        "林沐缓缓起身。",
        "“我们走。”他说。",
      ].join("\n"),
      "utf8",
    );

    const idxRes = runNode(INDEX_SCRIPT, [
      "--source", src,
      "--output", path.join(root, "chapter_index.csv"),
      "--locator-path", "原文/原文.txt",
    ]);
    assert.equal(idxRes.status, 0, idxRes.stdout + idxRes.stderr);

    const psRes = runNode(MANAGE_SCRIPT, ["prose-stats", "--root", root, "--chapters", "1-2"]);
    assert.equal(psRes.status, 0, psRes.stdout + psRes.stderr);
    const data = JSON.parse(psRes.stdout);
    assert.equal(data.aggregate.first_para_chars, 2, "must measure real first para 「痛！」, not duplicate title");
    assert.equal(data.chapters[0].para_count, 3, "must exclude duplicate heading and ———— divider line");
  });

  test("prose-stats recognizes ［...］ and [...] forum/chat brackets so third-person POV stays accurate", async () => {
    const root = await makeTempDir();
    const file = path.join(root, "forum_chapter.txt");
    await writeFile(
      file,
      [
        "阮南栀飞快点开校园墙，指尖划过屏幕。",
        "她皱了皱眉，看着热帖里不断刷新的回复。",
        "73L：［我靠，我今天亲眼看见她拎着奢侈品进了宿舍，我觉得她根本不穷！］",
        "75L：[我天，我也看见了，我觉得辅导员偏心她，我简直无语。］",
        "［697L：我就是阮南栀，我来澄清一下，我从没占过名额。］",
        "阮南栀回复：[不用了，我自己可以处理好，我不怕她造谣。］",
        "她关掉手机，神色平静地看向窗外。",
        "沈清樾站在走廊尽头，目光落在她身上，唇角微扬。",
      ].join("\n"),
      "utf8",
    );

    const psRes = runNode(MANAGE_SCRIPT, ["prose-stats", "--file", file]);
    assert.equal(psRes.status, 0, psRes.stdout + psRes.stderr);
    const agg = JSON.parse(psRes.stdout).aggregate;
    assert.equal(agg.pov_guess, "第三人称", "first-person pronouns inside ［...］/[...] forum posts must not flip POV");
    assert.ok(agg.dialogue_ratio_pct >= 45, `forum brackets should count toward speech ratio, got ${agg.dialogue_ratio_pct}`);
  });

  test("prose-stats excludes scare quotes and quoted onomatopoeia from dialogue_ratio_pct", async () => {
    const root = await makeTempDir();
    const file = path.join(root, "scare_quotes.txt");
    await writeFile(
      file,
      [
        "村里人都说他是个“活神仙”，手里的“龙血针”更是价值连城。",
        "“砰”的一声，门板炸裂开来。",
      ].join("\n"),
      "utf8",
    );
    const psRes = runNode(MANAGE_SCRIPT, ["prose-stats", "--file", file]);
    assert.equal(psRes.status, 0, psRes.stdout + psRes.stderr);
    const agg = JSON.parse(psRes.stdout).aggregate;
    assert.equal(agg.dialogue_ratio_pct, 0, `scare quotes & onomatopoeia must not inflate dialogue ratio: ${agg.dialogue_ratio_pct}`);
    assert.equal(agg.first_dialogue_pos, null);
  });

  test("build_chapter_index supports parenthesized trailing arc numbers when zero explicit headings exist", async () => {
    const root = await makeTempDir();
    const src = path.join(root, "arc.txt");
    const out = path.join(root, "chapter_index.csv");
    const filler = Array.from({ length: 18 }, (_, i) => `这是第${i + 1}段正文内容，用来模拟章节间隔。`).join("\n");
    await writeFile(
      src,
      [
        "保护遇也VS掠夺遇也（1）",
        filler,
        "保护遇也VS掠夺遇也（2）",
        filler,
        "保护遇也VS掠夺遇也（3）",
        filler,
      ].join("\n"),
      "utf8",
    );
    const res = runNode(INDEX_SCRIPT, ["--source", src, "--output", out, "--locator-path", "原文/arc.txt"]);
    assert.equal(res.status, 0, res.stdout + res.stderr);
    const payload = JSON.parse(res.stdout);
    assert.equal(payload.chapters, 3);
  });
});

describe("validate_long_output plain-Chinese contract, legacy fallback, and missing-file guards", () => {
  test("explicit --stage on empty directory fails instead of silent PASS", async () => {
    const empty = await makeTempDir();
    for (const stage of ["stage1", "stage3", "stage4", "stage5", "stage6"]) {
      const res = runNode(VALIDATOR_SCRIPT, ["--json", "--stage", stage, empty]);
      assert.equal(res.status, 1, `explicit --stage ${stage} on empty dir must fail`);
      const payload = JSON.parse(res.stdout);
      assert.equal(payload.ok, false);
      assert.ok(payload.errors.length >= 1);
    }
    // Without --stage (used by inspect_existing_assets on partial/empty dirs), stays non-blocking
    const defaultRes = runNode(VALIDATOR_SCRIPT, ["--json", empty]);
    assert.equal(defaultRes.status, 0);
  });

  test("stage1 validator verifies golden-chapter bold fields and preview sections", async () => {
    const root = await makeTempDir();
    await mkdir(path.join(root, "章节"), { recursive: true });
    await writeFile(
      path.join(root, "章节", "第1章_深度拆解.md"),
      [
        "# 第1章 深度拆解",
        "**开篇情绪走法**：被踩换亲 → 借势反杀 → 高位入场",
        "**开篇钩子**：首句 50 字直接引爆双重生换亲局",
        "**爽点分析**：信息差碾压，铺垫释放比 5:5",
        "**章尾钩子**：反差短句收口",
        "**可借鉴要素**：极短反差心理立人设",
      ].join("\n"),
      "utf8",
    );
    await writeFile(
      path.join(root, "快速预览.md"),
      "# 快速预览\n\n## 基本信息\n书名：测试\n\n## 黄金三章评分\n| 维度 | 实况 |\n|---|---|\n| 开篇钩子 | 强 |\n",
      "utf8",
    );
    const okRes = runNode(VALIDATOR_SCRIPT, ["--json", "--stage", "stage1", root]);
    assert.equal(okRes.status, 0, okRes.stdout);

    await writeFile(path.join(root, "章节", "第1章_深度拆解.md"), "# 第1章\n### 开篇钩子\n用了标题而不是加粗标签\n", "utf8");
    const badRes = runNode(VALIDATOR_SCRIPT, ["--json", "--stage", "stage1", root]);
    assert.equal(badRes.status, 1);
    assert.match(badRes.stdout, /缺少可被下游提取的加粗核心字段/);
  });

  test("validates plain-Chinese opt-in tables (各阶段怎么推进, 伏笔跨章表, 金手指表, 好句与出彩台词), legacy fallback, and escaped pipes", async () => {
    const root = await makeTempDir();
    await mkdir(path.join(root, "剧情"), { recursive: true });
    await mkdir(path.join(root, "角色"), { recursive: true });
    await mkdir(path.join(root, "设定", "世界观"), { recursive: true });

    await writeFile(
      path.join(root, "剧情", "故事线.md"),
      [
        "# 故事线",
        "## 故事框架",
        "| 项目 | 内容 |",
        "|---|---|",
        "| 框架类型 | 复仇升级流 |",
        "| 核心卖点与换新点 | 换亲反杀\\|沿用经典（八成）\\|换新点（两成） |",
        "",
        "## 各阶段怎么推进",
        "| 阶段 | 章节范围 | 这一阶段要做到什么 | 主要爽点 | 怎么切到下一阶段 |",
        "|---|---|---|---|---|",
        "| 新手村（开篇2–3万字） | 第1-6章 | 抬籍入宫 | 家宴掌掴反杀 | 获小主身份入宫 |",
      ].join("\n"),
      "utf8",
    );
    await writeFile(
      path.join(root, "剧情", "节奏.md"),
      [
        "# 节奏索引",
        "## 伏笔跨章表",
        "| 伏笔ID | 伏笔/暗线 | 埋设章 | 回收章 | 埋下什么悬念 | 状态 |",
        "|---|---|---|---|---|---|",
        "| F-01 | 浅绿裙毒计 | 第3章 | 第6章 | 反派坐等看戏反被打脸 | closed |",
        "",
        "## 关键信息推进表",
        "| 章节/范围 | 关键信息 | 扩写方式 | 读者与角色信息差 | 推进功能 | 节奏效果 | 关联剧情/模块 |",
        "|---|---|---|---|---|---|---|",
        "| 第1章 | 双重生换亲 | 对照 | 读者知火坑反派不知 | 立目标 | 强开局 | EM-001 |",
        "",
        "## 爽点循环索引",
        "| 循环ID | 章节范围 | 铺垫层 | 释放层 | 反应层 | 衔接层/新钩子 | 强度递进 |",
        "|---|---|---|---|---|---|---|",
        "| RH-001 | 第1-2章 | 换亲施压 | 抬籍撬首饰 | 母女吃瘪 | 选秀毒计 | 首轮小爽 |",
        "",
        "## 情绪触动点索引",
        "| 触动点ID | 章节 | 触发事件 | 目标读者情绪 | 爆发点 | 余波/冷却 | 复现提示 |",
        "|---|---|---|---|---|---|---|",
        "| TR-001 | 第6章 | 扣皇权大帽 | 爆爽 | 沈父掌掴嫡姐 | 尊卑逆转 | 借权威红线代打 |",
      ].join("\n"),
      "utf8",
    );
    await writeFile(
      path.join(root, "剧情", "情绪模块.md"),
      [
        "# 情绪模块",
        "### EM-001 借势反逼",
        "| 字段 | 内容 |",
        "|---|---|",
        "| 读者想看什么 | 不吃画饼当场变现 |",
        "| 情绪链 | 施压→反逼→兑现 |",
        "| 戏剧单元 | 借对方利益包装诉求 |",
        "| 可替换项 | 场景与筹码 |",
        "| 不可照搬 | 原书专名 |",
      ].join("\n"),
      "utf8",
    );
    await writeFile(
      path.join(root, "剧情", "README.md"),
      [
        "# 剧情目录索引",
        "## 剧情链清单",
        "| 链ID | 链名 | 包含单元（按序） | 是否可拆 | 跨单元怎么升级 | 期待交接方式 |",
        "|---|---|---|---|---|---|",
        "| CH-01 | 换亲反击 | 换亲抬籍 | 不可拆散 | 赌注升级 | 带旧钩进新线 |",
        "",
        "## 剧情单元清单",
        "| 剧情单元 | 类型 | 常见桥段与爽点 | 所在阶段与字数 | 所属剧情链 | 情绪起伏 | 演完后局面怎么变 | 需要什么人物和场合 |",
        "|---|---|---|---|---|---|---|---|",
        "| `换亲抬籍.md` | 主线 | 换亲打脸 | 新手村·第1-2章 | CH-01 | 暗笑→爽 | 晋升记名嫡女 | 清醒女主；内宅花厅 |",
      ].join("\n"),
      "utf8",
    );
    await writeFile(
      path.join(root, "剧情", "换亲抬籍.md"),
      [
        "# 换亲抬籍",
        "| 项目 | 内容 |",
        "|---|---|",
        "| 概要 | 借换亲倒逼抬籍并撬首饰 |",
        "| 演完后局面怎么变 | 晋升记名嫡女获私库本钱 |",
        "| 需要什么人物 | 清醒女主+蠢毒姐妹+趋利长辈 |",
        "| 场合与前提 | 家族花厅议亲 |",
        "| 爽点与情绪 | 借势反逼打脸 |",
      ].join("\n"),
      "utf8",
    );
    await writeFile(
      path.join(root, "角色", "角色关系.md"),
      [
        "| 关系ID | 主体 → 客体 | 关系动作/类型 | 表面关系 | 真实关系 | 变化后状态 | 关系阵营 | 知情状态 |",
        "|---|---|---|---|---|---|---|---|",
        "| R-01 | 沈知念 → 沈南乔 | 反杀/姐妹 | 恭顺 | 宿敌 | 公开压制 | 死敌 | 双方皆知 |",
      ].join("\n"),
      "utf8",
    );
    await writeFile(
      path.join(root, "设定", "世界观", "金手指.md"),
      [
        "# 金手指",
        "| 项目 | 内容 |",
        "|---|---|",
        "| 类型 | 重生 |",
        "| 名称 | 前世记忆信息差 |",
      ].join("\n"),
      "utf8",
    );
    await writeFile(
      path.join(root, "拆文报告.md"),
      [
        "# 拆文报告：测试",
        "## 基本信息\n书名：测试\n题材：古言宅斗重生\n总章数：6\n总字数：1.4万\n目标平台：七猫",
        "## 核心发现\n1. 双重生换亲反杀",
        "## 读者在追什么\n看反派踩坑",
        "## 伏笔与冲突\n浅绿裙回旋镖",
        "## 可借鉴套路\n1. 借势抬籍",
        "## 写法技巧\n1. 短句反差",
        "## 不建议模仿\n1. 千字前世连述",
        "## 文风一句话\n短段清爽反差感强",
      ].join("\n\n"),
      "utf8",
    );
    const slice = "嫡姐落水醒来，求着嫡母让沈知念代替她入宫选秀，而她要嫁给父亲的穷苦门生。沈知念便知道，嫡姐也重生了。上辈子沈知念嫁给穷书生后呕心沥血助其封侯拜相成了本朝最年轻的一品诰命夫人，而嫡姐在深宫失宠惨死冷宫。";
    await writeFile(
      path.join(root, "文风.md"),
      [
        "# 测试 文风",
        "- 文风可用：是",
        "## 竖屏网感量化指标",
        "- 段落与断行：段长中位 34 字",
        "## 常用场景写法",
        "| 场景 | 怎么写 | 原文短例/出处 | 适用题材与注意 |",
        "|---|---|---|---|",
        "| 画面感与镜头切法 | 微动作外化算计 | 第2章露旧袖 | 宅斗通用 |",
        "## 好句与出彩台词",
        "| 用在什么场景 | 原文好句（位置） | 为什么抓人 | 怎么化用（禁抄原句） |",
        "|---|---|---|---|",
        "| 开篇钩子 | 她害怕。嘿嘿嘿……她装的。（第1章） | 外怯内狠极短反差 | `{示弱动作}。{极短反转自白：全是演的}` |",
        "## 原文例段",
        `### 片段 A — 基调：开篇钩子｜场景：冲突入局\n\`\`\`\n${slice}\n\`\`\``,
        `### 片段 B — 基调：爽点打脸｜场景：借势反杀\n\`\`\`\n${slice}\n\`\`\``,
        `### 片段 C — 基调：悬念卡点｜场景：反差断章\n\`\`\`\n${slice}\n\`\`\``,
      ].join("\n"),
      "utf8",
    );

    const res = runNode(VALIDATOR_SCRIPT, ["--json", root]);
    assert.equal(res.status, 0, res.stdout);
    const payload = JSON.parse(res.stdout);
    assert.equal(payload.ok, true);
    assert.deepEqual(payload.errors, []);
    assert.deepEqual(payload.warnings, []);

    // Legacy v1 heading aliases (阶段节奏骨架, 金句与读者共鸣语料) remain supported
    const legacyStoryline = (await readFile(path.join(root, "剧情", "故事线.md"), "utf8")).replace(
      "## 各阶段怎么推进",
      "## 阶段节奏骨架",
    );
    const legacyStyle = (await readFile(path.join(root, "文风.md"), "utf8")).replace(
      "## 好句与出彩台词",
      "## 金句与读者共鸣语料",
    );
    await writeFile(path.join(root, "剧情", "故事线.md"), legacyStoryline, "utf8");
    await writeFile(path.join(root, "文风.md"), legacyStyle, "utf8");
    const legacyRes = runNode(VALIDATOR_SCRIPT, ["--json", root]);
    assert.equal(legacyRes.status, 0, legacyRes.stdout);

    // Malformed 好句与出彩台词 (placeholder row) must fail
    const badStyle = legacyStyle
      .replace("## 金句与读者共鸣语料", "## 好句与出彩台词")
      .replace(
        "| 开篇钩子 | 她害怕。嘿嘿嘿……她装的。（第1章） | 外怯内狠极短反差 | `{示弱动作}。{极短反转自白：全是演的}` |",
        "| {开篇钩子} | {原句} | {机制} | {模板} |",
      );
    await writeFile(path.join(root, "文风.md"), badStyle, "utf8");
    const badQuoteRes = runNode(VALIDATOR_SCRIPT, ["--json", "--stage", "stage6", root]);
    assert.equal(badQuoteRes.status, 1);
    assert.match(badQuoteRes.stdout, /好句与出彩台词/);
  });

  test("reference templates declare every plain-Chinese contract token", async () => {
    const s1 = await readFile(path.join(REFS_DIR, "stage1-golden-chapters.md"), "utf8");
    const s3 = await readFile(path.join(REFS_DIR, "stage3-plot-rhythm.md"), "utf8");
    const s4 = await readFile(path.join(REFS_DIR, "stage4-characters-settings.md"), "utf8");
    const s6 = await readFile(path.join(REFS_DIR, "style-profile-generator.md"), "utf8");
    const af = await readFile(path.join(REFS_DIR, "author-facing.md"), "utf8");

    for (const tok of ["**开篇情绪走法**", "**沿用经典（八成）**", "**换新点（两成）**"]) {
      assert.ok(s1.includes(tok), `stage1 missing ${tok}`);
      assert.ok(af.includes(tok), `author-facing missing ${tok}`);
    }
    for (const tok of [
      "## 各阶段怎么推进",
      "常见桥段与爽点",
      "所在阶段与字数",
      "演完后局面怎么变",
      "需要什么人物和场合",
      "需要什么人物",
      "场合与前提",
      "爽点与情绪",
      "## 伏笔跨章表",
      "埋下什么悬念",
    ]) {
      assert.ok(s3.includes(tok), `stage3 missing ${tok}`);
    }
    for (const tok of ["人物反差", "在故事里起什么作用", "反馈节奏与成长上限", "代价与约束"]) {
      assert.ok(s4.includes(tok), `stage4 missing ${tok}`);
    }
    for (const tok of ["## 好句与出彩台词", "画面感与镜头切法", "开篇钩子/吵架反怼/高潮亮牌/情感拉扯/章末卡点"]) {
      assert.ok(s6.includes(tok), `style-profile-generator missing ${tok}`);
    }
  });
});
