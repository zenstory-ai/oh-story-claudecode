#!/usr/bin/env node
// test-ai-patterns.mjs — native node:test regression suite for check-ai-patterns.js.

import { describe, test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SCRIPT = path.join(REPO_ROOT, "skills/story-deslop/scripts/check-ai-patterns.js");

let tmpDir;

before(() => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "test-ai-patterns-"));
});

after(() => {
  if (tmpDir) fs.rmSync(tmpDir, { recursive: true, force: true });
});

function writeFixture(name, lines) {
  const file = path.join(tmpDir, name);
  const content = Array.isArray(lines) ? `${lines.join("\n")}\n` : lines;
  fs.writeFileSync(file, content, "utf8");
  return file;
}

function runDetector(args) {
  const res = spawnSync(process.execPath, [SCRIPT, ...args], {
    encoding: "utf8",
    maxBuffer: 32 * 1024 * 1024,
  });
  return {
    status: res.status,
    stdout: res.stdout || "",
    stderr: res.stderr || "",
    json() {
      return JSON.parse(this.stdout);
    },
  };
}

describe("check-ai-patterns.js", () => {
  test("not-is-comparison: detects genuine flips and ignores conjunctions, either-or, tags, frontmatter, fences", () => {
    const file = writeFixture("fixture.md", [
      "---",
      "title: 不是A，而是B",
      "---",
      "是不是这里不该报。",
      "他不是冷漠，而是绝望。",
      "她不是害怕，是累了。",
      "他不是笨是太急。",
      "他不是冷漠；是绝望。",
      "它不是普通的粥！",
      "是药。",
      "她不是不想走，也不是不敢走。",
      "他不是讨厌你，只是累了。",
      "他不是走了，可是没人发现。",
      "他不是不愿意，于是答应了。",
      "她不是生气，倒是有点担心。",
      "他不是哭就是闹。",
      "这事不是真的就是假的。",
      "这不是你的东西，是吗？",
      "他不是傻子。是吗？",
      "他不是傻子，是吧。",
      "不是这样，是嘛。",
      "他不是第一次来。",
      "",
      "是的，他还记得门口那盏灯。",
      "他不是没听见。是啊，他只是没回头。",
      "他不是不想答应，是呢，话到嘴边又咽回去。",
      "```",
      "他不是冷漠，而是绝望。",
      "```",
      "~~~md",
      "他不是普通表达，而是代码示例。",
      "~~~",
    ]);
    const res = runDetector(["--json", file]);
    assert.equal(res.status, 1, res.stdout + res.stderr);
    const excerpts = res.json().findings.map((f) => f.excerpt);
    const expected = [
      "不是冷漠，而是绝望",
      "不是害怕，是累了",
      "不是笨是太急",
      "不是冷漠；是绝望",
      "不是普通的粥！ 是药",
    ];
    assert.equal(excerpts.length, expected.length, JSON.stringify(excerpts));
    for (const item of expected) {
      assert.ok(excerpts.includes(item), `missing ${item} in ${JSON.stringify(excerpts)}`);
    }
  });

  test("prose patterns: period-stutter, em-dash, long-paragraph, mixed/pure quotes, headings, --fail-on", () => {
    const longPara =
      "他沿着长廊一直往里走，" +
      "走过一道又一道紧闭的木门，".repeat(16) +
      "终于在尽头停下，盯着那点暗红看了很久。";
    const f2 = writeFixture("fixture-prose.md", [
      "他站起来。",
      "他走过去。",
      "门开了。",
      "风进来。",
      "他停住。",
      "心一沉。",
      "她借着月光看清了桌上那张纸的边角——那是一张旧纸。",
      "门外突然响起急促的脚步声——越来越近。",
      "手电筒的光晃过窗台——照亮半截锁链。",
      "墙角那只旧箱子开了条缝——里面空无一物。",
      "楼梯间传来重物落地的闷响——随即死寂。",
      "他猛地回头看向门把手——锁芯被人动过。",
      longPara,
    ]);
    const r2 = runDetector(["--json", f2]);
    assert.equal(r2.status, 1);
    const findings2 = r2.json().findings;
    assert.equal(findings2.length, 3, JSON.stringify(findings2));
    const counts = findings2.reduce((m, f) => ((m[f.type] = (m[f.type] || 0) + 1), m), {});
    assert.deepEqual(counts, { "period-stutter": 1, "em-dash": 1, "long-paragraph": 1 });
    assert.equal(findings2.find((f) => f.type === "period-stutter").line, 1);
    assert.equal(findings2.find((f) => f.type === "em-dash").severity, "advisory");

    const f3 = writeFixture("fixture-mixed-quote.md", [
      "他站起。他看见“门”。风进来。他回头。灯灭了。心一沉。",
    ]);
    const st3 = runDetector(["--json", f3]).json().findings.filter((f) => f.type === "period-stutter");
    assert.equal(st3.length, 1);
    assert.equal(st3[0].severity, "advisory");

    const f4 = writeFixture("fixture-pure-dialogue.md", [
      "“走。”",
      "“快。”",
      "“跑。”",
      "“停。”",
      "“看。”",
      "“听。”",
    ]);
    assert.equal(runDetector([f4]).status, 0);

    const f5 = writeFixture("fixture-heading.md", `## ${"长".repeat(230)}\n`);
    assert.equal(runDetector([f5]).status, 0);

    const f6 = writeFixture(
      "fixture-advisory.md",
      `他沿着长廊一直往里走，${"走过一道又一道紧闭的木门，".repeat(16)}终于在尽头停下。\n`
    );
    const r6All = runDetector(["--json", f6]);
    const r6Blk = runDetector(["--fail-on=blocking", f6]);
    assert.equal(r6All.status, 1);
    assert.equal(r6Blk.status, 0);
    assert.ok(r6All.json().findings.length > 0);
    assert.ok(r6All.json().findings.every((f) => f.severity === "advisory"));

    // Long-mode em-dash tiered density gate:
    // <6 hits silent; 6-9 hits & >=1.5/k -> advisory; >=10 hits & >=2.5/k -> review_required.
    const f7Few = writeFixture("fixture-emdash-few.md", ["她停住——没说话。", "系统提示——任务开启。"]);
    assert.equal(runDetector(["--json", "--fail-on=all", f7Few]).status, 0);

    const f7Adv = writeFixture(
      "fixture-emdash-advisory.md",
      Array.from({ length: 6 }, (_, i) => `第${i + 1}次停顿——门外传来响动。`)
    );
    const r7Adv = runDetector(["--json", f7Adv]);
    assert.equal(r7Adv.json().findings.find((f) => f.type === "em-dash")?.severity, "advisory");
    assert.equal(r7Adv.json().findings.find((f) => f.type === "em-dash")?.review, "semantic");
    assert.equal(runDetector(["--fail-on=review_required", f7Adv]).status, 0);

    const f7 = writeFixture(
      "fixture-blocking.md",
      Array.from({ length: 10 }, (_, i) => `第${i + 1}次停顿——没说话。`)
    );
    const r7Json = runDetector(["--json", f7]);
    const r7Blk = runDetector(["--fail-on=blocking", f7]);
    const r7Rev = runDetector(["--fail-on=review_required", f7]);
    assert.equal(r7Json.json().findings.find((f) => f.type === "em-dash")?.severity, "review_required");
    assert.equal(r7Json.json().findings.find((f) => f.type === "em-dash")?.review, "mechanical");
    assert.equal(r7Json.json().review_required, 1);
    assert.equal(r7Json.json().blocking, 0);
    assert.equal(r7Blk.status, 0);
    assert.equal(r7Rev.status, 1);

    const f7q = writeFixture("fixture-quoted-em-dash.md", [
      "“钥匙在——”他没说完。",
      '「等等——」『别动——』"快走——"',
      "【警告——权限不足】",
      "“话还没说完——",
      "“继续——”“再等等——”“别动——”“快看——”“停下——”“住手——”",
    ]);
    const r7q = runDetector(["--json", "--fail-on=review_required", f7q]);
    assert.equal(r7q.status, 0);
    assert.equal(r7q.json().findings.filter((f) => f.type === "em-dash").length, 0);
  });

  test("issue #205: cross-blank-line not-is, >=3 escalation, dialogue exemption, unclosed quote", () => {
    const f8 = writeFixture("fixture-cross-para.md", [
      "中年男人消失了。",
      "",
      "不是被拖走。",
      "",
      "是整个人像被橡皮擦抹掉，全没了。",
    ]);
    const r8 = runDetector(["--json", f8]);
    const ni8 = r8.json().findings.filter((f) => f.type === "not-is-comparison");
    assert.equal(ni8.length, 1);
    assert.equal(ni8[0].line, 3);
    assert.equal(ni8[0].severity, "advisory");
    assert.equal(ni8[0].review, "semantic");
    assert.equal(runDetector(["--fail-on=blocking", f8]).status, 0);
    assert.equal(runDetector(["--fail-on=review_required", f8]).status, 0);

    const f8b = writeFixture("fixture-notis-blocking.md", [
      "不是退让，而是试探。",
      "这不是巧合，而是预谋。",
      "是硬功夫，不是花架子撑出来的。",
    ]);
    const r8b = runDetector(["--json", f8b]);
    const hits8b = r8b
      .json()
      .findings.filter((f) => f.type === "not-is-comparison" || f.type === "reverse-not-is");
    assert.equal(hits8b.length, 3);
    assert.ok(hits8b.every((f) => f.severity === "review_required" && f.review === "mechanical"));
    assert.equal(r8b.json().review_required, 3);
    assert.equal(runDetector(["--fail-on=blocking", f8b]).status, 0);
    assert.equal(runDetector(["--fail-on=review_required", f8b]).status, 1);

    const f9 = writeFixture("fixture-dialogue-notis.md", [
      "“你们看见了啊，不是我要闹，是物业非法限制人身自由。”",
    ]);
    assert.equal(runDetector([f9]).status, 0);

    const f10 = writeFixture("fixture-narration-notis.md", [
      "他冷笑一声。这不是巧合，是有人安排的。",
    ]);
    assert.equal(
      runDetector(["--json", f10]).json().findings.filter((f) => f.type === "not-is-comparison").length,
      1
    );

    const fUnclosed = writeFixture("fixture-unclosed-quote-notis.md", [
      "她终于开口：“我不想再提这件事。",
      "他没接话。",
      "他不是不明白，是懒得解释。",
      "她低头，“算了。”",
    ]);
    const niU = runDetector(["--json", fUnclosed])
      .json()
      .findings.filter((f) => f.type === "not-is-comparison");
    assert.equal(niU.length, 1);
    assert.equal(niU[0].line, 3);
  });

  test("micro-action-tic: dense positive, normal negative, short-tail positive", () => {
    const f11 = writeFixture("fixture-micro-tic.md", [
      "父亲的手停了一下。绳在铁环上松了半圈。",
      "他把绳拉紧，在秆子上勒了一道印。",
      "他拍了两下，手背上沾了叶子。",
      "母亲切了一阵，停了。锅铲刮了一下锅底。",
      "他把线头绕了一下，又攥了一下石头。",
    ]);
    const mt11 = runDetector(["--json", f11]).json().findings.filter((f) => f.type === "micro-action-tic");
    assert.equal(mt11.length, 1);
    assert.equal(mt11[0].severity, "advisory");
    assert.equal(runDetector(["--fail-on=blocking", f11]).status, 0);

    const f12 = writeFixture("fixture-micro-tic-normal.md", [
      "他回到家的时候，父亲正在院子里绑架子车上的绳子，车斗里堆着几捆刚掰下来的玉米秆。",
      "他说要去北京谈观测站的事，父亲的手停了一下，然后把绳子重新拉紧，没有接话。",
      "“你等我一下，我去把鸡圈门修完了一下午也就过去了。”父亲蹲在鸡圈边上，头也没抬。",
      "傍晚收拾行李的时候，他把断渠捡回来的那块石头看了一眼，装进了外套口袋里。",
      "母亲在厨房里切菜，刀落在案板上的声音比平时快了不少，他站在门口听了一会儿才进去。",
    ]);
    assert.equal(
      runDetector(["--json", f12]).json().findings.filter((f) => f.type === "micro-action-tic").length,
      0
    );

    const f13 = writeFixture("fixture-micro-tic-short-tail.md", [
      "他扯了下嘴角，没接那句话。母亲把碗推过去，他看了眼，又挪开。",
      "院门响了声，父亲停了下，手里的绳子绕了圈，重新压住秆子。",
      "她扫了眼桌上的信封，笑了声，指尖在信纸边缘顿了下。",
      "屋里静了会，锅盖颤了下，水汽贴着墙慢慢往上爬。",
    ]);
    const mt13 = runDetector(["--json", f13]).json().findings.filter((f) => f.type === "micro-action-tic");
    assert.equal(mt13.length, 1);
    assert.ok(mt13[0].excerpt.includes("了下") && mt13[0].excerpt.includes("了眼"));
  });

  test("stock-reaction-tic: positive, variants, normal negative", () => {
    const f = writeFixture("fixture-stock-reaction.md", [
      "指尖在窗台上轻轻叩了一下。",
      "她望向窗外别处，指尖却在袖口里攥紧了一下。",
      "徐管事的语气平静得像在念一份货单。",
      "他扶着栏杆的那只手，指节泛白。",
      "指尖在窗棂上轻轻叩了一下。",
    ]);
    const sr = runDetector(["--json", f]).json().findings.filter((x) => x.type === "stock-reaction-tic");
    assert.equal(sr.length, 1);
    assert.equal(sr[0].severity, "advisory");
    assert.ok(sr[0].excerpt.includes("指尖在窗台") && sr[0].excerpt.includes("语气平静得像在念"));
    assert.equal(runDetector(["--fail-on=blocking", f]).status, 0);

    const fv = writeFixture("fixture-stock-reaction-variants.md", [
      "胸口像被什么东西轻轻撞了一下。",
      "他喉结滚了滚，没接话。",
      "她的声音也放轻了。",
      "老人的眼圈一下就红了。",
    ]);
    const srv = runDetector(["--json", fv]).json().findings.filter((x) => x.type === "stock-reaction-tic");
    assert.equal(srv.length, 1);
    assert.ok(srv[0].excerpt.includes("胸口像被") && srv[0].excerpt.includes("声音也放轻"));

    const fn = writeFixture("fixture-stock-reaction-normal.md", [
      "他握扳手的手指发白，钢丝割开虎口，血顺着扳手滴进齿轮；机器仍旧卡着。",
      "她在引用栏抄下“指节泛白”，随后删掉，改回谈判破裂后的实际结果。",
      "门外的人催了第二遍，他把缺页的合同递回去，拒绝签字。",
    ]);
    assert.equal(
      runDetector(["--json", fn]).json().findings.filter((x) => x.type === "stock-reaction-tic").length,
      0
    );
  });

  test("abstract-summary-tic, action-list-tic, cliche-density-tic, metaphor-density-tic", () => {
    const pad16 = Array.from(
      { length: 16 },
      () => "院子里的灯还亮着，母亲把晒好的被子抱进屋里，他在门口帮着把竹竿收回来，又把水缸的盖子盖好。"
    );
    const f14 = writeFixture("fixture-abstract-summary.md", [
      "从这一刻开始，所有安排都被推到台前。",
      "命运像早已布好的棋局，把他推向那扇门。",
      "他生出前所未有的决意。",
      "属于他的反击，才刚刚开始。",
      ...pad16,
    ]);
    const ast = runDetector(["--json", f14]).json().findings.filter((x) => x.type === "abstract-summary-tic");
    assert.equal(ast.length, 1);
    assert.equal(ast[0].severity, "advisory");
    assert.ok(ast[0].excerpt.includes("从这一刻开始") && ast[0].excerpt.includes("才刚刚开始"));
    assert.equal(runDetector(["--fail-on=blocking", f14]).status, 0);

    const f15 = writeFixture("fixture-abstract-summary-normal.md", [
      "她把旧棋盘从柜子里搬出来，棋子少了两枚，只能用纽扣代替。",
      "父亲说：“从这一刻开始，你要自己记账。”她点点头，把账本翻到空白页。",
      "院外的雨停了，屋檐还在滴水，她先把潮掉的纸拿到窗边晾开。",
    ]);
    assert.equal(
      runDetector(["--json", f15]).json().findings.filter((x) => x.type === "abstract-summary-tic").length,
      0
    );

    const fAl = writeFixture("fixture-action-list.md", [
      "她伸手拿起桌上的杯子，取过旁边的药瓶，拧开瓶盖，倒出两片药，端起水杯，仰头咽下去，放下杯子，推开椅子，转身走到门口。",
    ]);
    const al = runDetector(["--json", fAl]).json().findings.filter((x) => x.type === "action-list-tic");
    assert.equal(al.length, 1);
    assert.equal(al[0].severity, "advisory");
    assert.ok(al[0].message.includes("监控摄像头式动作清单"));
    assert.equal(runDetector(["--fail-on=blocking", fAl]).status, 0);

    const fAlNorm = writeFixture("fixture-action-list-normal.md", [
      "她把药瓶攥在手里。门外又喊了一遍名字，椅子腿在地砖上拖出刺耳的一声。",
      "她站起来，又坐回去，半天才把水杯推远。",
    ]);
    assert.equal(
      runDetector(["--json", fAlNorm]).json().findings.filter((x) => x.type === "action-list-tic").length,
      0
    );

    const f16 = writeFixture("fixture-cliche-density.md", [
      "夜色静静笼罩着城市，远处霓虹隐约闪烁。",
      "林澈心中涌起一股说不清的情绪，仿佛某种预兆正在缓缓靠近。",
      "苏晚眼中闪过一丝复杂的神色，嘴角勾起一抹若有若无的笑意。",
      "她语气不容置疑，声音里透着不易察觉的冷意。",
      "林澈深吸一口气，淡淡开口，语气平静无波。",
      "苏晚指节泛白，目光锐利，沉默在两人之间蔓延。",
    ]);
    const cd = runDetector(["--json", f16]).json().findings.filter((x) => x.type === "cliche-density-tic");
    assert.equal(cd.length, 1);
    assert.equal(cd[0].severity, "advisory");
    assert.ok(cd[0].excerpt.includes("仿佛") && cd[0].excerpt.includes("眼中闪过"));
    assert.equal(runDetector(["--fail-on=blocking", f16]).status, 0);

    const f17 = writeFixture("fixture-cliche-density-normal.md", [
      "她在旧本子上抄了一句“仿佛某种预兆”，旁边画了个叉，提醒自己别这么写。",
      "窗外的雨把纸箱泡软了，林澈把最上面的文件抽出来，摊在暖气片旁边。",
      "苏晚说话声音不大，办公室太空，反而显得每个字都落得很清楚。",
    ]);
    assert.equal(
      runDetector(["--json", f17]).json().findings.filter((x) => x.type === "cliche-density-tic").length,
      0
    );

    const fMeta = writeFixture("fixture-metaphor-density.md", [
      "门口的雨还没停。路灯像泡在脏水里的眼珠，光晕晃得人心里发毛。",
      "保安室的玻璃像是蒙了一层油，谁的脸贴上去都发灰。",
      "人群挤在台阶下，仿佛一团被水浇透的纸。",
      "周砚的声音像是老旧电梯里的报站声，卡在喉咙口。",
      "公告牌上的红字如同钉子，一颗一颗往墙上扎。",
      "孩子的哭声像从楼缝里漏出来的风，细得让人背后发凉。",
      "胸牌亮起来，像一块透明的旧手机屏。",
    ]);
    const md = runDetector(["--json", fMeta]).json().findings.filter((x) => x.type === "metaphor-density-tic");
    assert.equal(md.length, 1);
    assert.equal(md[0].severity, "advisory");
    assert.ok(md[0].excerpt.includes("路灯像") && md[0].excerpt.includes("玻璃像是"));
    assert.equal(runDetector(["--fail-on=blocking", fMeta]).status, 0);

    const fMetaNorm = writeFixture("fixture-metaphor-density-normal.md", [
      "群头像换成了黑底白字，周砚盯着看了两秒。",
      "她在本子上写下“像水一样”四个字，又拿红笔划掉。",
      "雨声从棚顶漏下来，像有人在慢慢倒豆子。",
      "他把收据塞进口袋，转身去敲 3 单元的门。",
    ]);
    assert.equal(
      runDetector(["--json", fMetaNorm]).json().findings.filter((x) => x.type === "metaphor-density-tic")
        .length,
      0
    );
  });

  test("reasoning-chain-tic and system-notice-formality-tic", () => {
    const f18 = writeFixture("fixture-reasoning-chain.md", [
      "周砚站在门岗亭前，看着群消息一行行跳出来。他知道眼下最重要的任务是稳住人群，避免恐慌继续扩大。他也明白，如果业主继续围在北门，公共区域秩序会很快失控。这意味着每一句广播都必须谨慎，因为错误指令可能带来新的死亡。",
      "",
      "真正的问题在于，他没有完整规则，却必须在规则惩罚之前做出判断。在这种情况下，任何安慰都可能变成误导，任何沉默也可能被理解成默认。他需要先确认谁还在外面，再确认哪些楼栋还能进门。只有这样，他才有可能把混乱压回可控范围。",
      "",
      "周砚看着胸牌上的蓝光，心里不断分析当前局面。系统给出的任务是让所有存活业主回家，限制条件是零点之前，风险来源是红线之外和错误指令。按照这个逻辑，他应该先减少移动中的人，再建立单元门口的临时秩序，最后逐个核对门牌。",
      "",
      "他清楚自己只是实习物业，但现在系统把责任交给了他。也就是说，他必须承担一个原本不该由他承担的结果。他需要保持冷静，需要筛选信息，需要判断每个人的风险等级。想到这里，他终于意识到，今晚考验的是信息不足时的决策能力，也是他能不能承担公共秩序的开始。",
    ]);
    const rc = runDetector(["--json", f18]).json().findings.filter((x) => x.type === "reasoning-chain-tic");
    assert.equal(rc.length, 1);
    assert.equal(rc[0].severity, "advisory");
    assert.ok(rc[0].excerpt.includes("他知道") && rc[0].excerpt.includes("这意味着"));
    assert.equal(runDetector(["--fail-on=blocking", f18]).status, 0);

    const f19 = writeFixture("fixture-reasoning-chain-normal.md", [
      "周砚站在门岗亭前，群消息还在往上跳。",
      "",
      "“周砚你说话！”",
      "",
      "“北门到底怎么回事？”",
      "",
      "他把广播键按住，又松开。门口还有十几个人没走，抱猫粮的女人蹲在地上，手一直在抖；遛狗的大爷把狗绳缠在腕子上，眼睛盯着红线外那串钥匙。",
      "",
      "周砚翻开物业值班表，用指甲在纸上划了三下。北门，三号楼，儿童区。他先把还在外面的名字圈出来，又拿笔把能看见的楼栋写在旁边。",
      "",
      "他在本子边上写了一句“这意味着责任”，又立刻划掉，换成三号楼三个门牌号。",
      "",
      "“所有人离北门十米。”他说，“三号楼业主先回单元门口，不进电梯。家里有人没回来的，把门牌号发群里，不要刷屏。”",
    ]);
    assert.equal(
      runDetector(["--json", f19]).json().findings.filter((x) => x.type === "reasoning-chain-tic").length,
      0
    );

    const f20 = writeFixture("fixture-reasoning-chain-domain-words.md", [
      "门口的规则牌被风刮歪了，周砚伸手扶正。责任区三个字露在雨水里，下面贴着旧表格，风险提示已经掉了一角。",
      "",
      "保安把秩序线往前挪了半米，绳子蹭过地砖，留下两道泥印。周砚拿起笔，在登记本上补了一行责任人，又把规则牌下面的钉子按回去。",
      "",
      "三号楼的人还堵在门口。有人指着风险提示骂，有人拽着秩序线不放。周砚没解释，只把扩音器递给老保安，自己弯腰去捡掉在水里的门禁卡。",
      "",
      "雨越下越大，纸上的责任栏洇开了，规则两个字糊成一团。秩序线那头，小孩把伞举歪，鞋尖踩进水坑里。",
    ]);
    assert.equal(
      runDetector(["--json", f20]).json().findings.filter((x) => x.type === "reasoning-chain-tic").length,
      0
    );

    const f20b = writeFixture("fixture-reasoning-chain-negated.md", [
      "周砚不知道规则后面还有什么，也不明白责任到底怎么分。他还不清楚风险来自哪一条线，不需要判断结果，也不需要确认谁承担。",
      "",
      "门岗亭里的旧表格被雨水洇开，任务栏、条件栏、责任栏糊在一起。老保安问他要不要广播，他摇头，只把那张纸夹回文件夹里。",
      "",
      "他不知道三号楼的人为什么还不走，也不明白秩序线怎么突然松了半截。孩子的伞骨翻起来，鞋尖踩进水坑，门禁卡贴在地砖上。",
      "",
      "周砚不清楚这些规则是不是还算数，也不需要分析每个人的风险来源。他把扩音器放回桌上，先去把北门的雨棚往外拽了一点。",
    ]);
    assert.equal(
      runDetector(["--json", f20b]).json().findings.filter((x) => x.type === "reasoning-chain-tic").length,
      0
    );

    const f21 = writeFixture("fixture-notice-formality.md", [
      "【夜间不得离开本区域。】",
      "",
      "【零点前，所有人员必须返回登记住所。】",
      "",
      "【管理人员必须维持公共区域秩序。公共区域失控，管理人员承担优先惩罚。】",
      "",
      "【本公告不可撤回，不可转发，不可截图。】",
      "",
      "【当前区域：一号楼。】",
      "",
      "【当前安全等级：0。】",
      "",
      "【当前公共区域秩序：混乱。】",
      "",
      "【第一夜任务：务必在零点前，使所有人员返回登记住所。】",
      "",
      "【任务失败：管理人员优先承担惩罚。】",
      "",
      "【提示：管理人员发言将被视为公共秩序指令。错误指令造成的死亡，同样计入管理人员责任。】",
    ]);
    const nf = runDetector(["--json", f21])
      .json()
      .findings.filter((x) => x.type === "system-notice-formality-tic");
    assert.equal(nf.length, 1);
    assert.equal(nf[0].severity, "advisory");
    assert.ok(nf[0].excerpt.includes("不得") && nf[0].excerpt.includes("必须"));
    assert.equal(runDetector(["--fail-on=blocking", f21]).status, 0);

    const f22 = writeFixture("fixture-notice-natural.md", [
      "【夜间不能离开本区域。】",
      "",
      "【零点之前，所有人员都要返回登记住所。】",
      "",
      "【管理人员要维护好公共区域的秩序。公共区域出现混乱的时候，管理人员要先受到处罚。】",
      "",
      "【本公告不能撤回，不能转发，不能截图。】",
      "",
      "【现在的区域是一号楼。】",
      "",
      "【目前的安全等级为0。】",
      "",
      "【目前公共区域的秩序很乱。】",
      "",
      "【夜间任务是在零点之前让所有人员返回登记住所。】",
      "",
      "【任务失败后，管理人员先承担惩罚。】",
      "",
      "【提示：管理人员发出的指令就是公共秩序指令。造成死亡的错误指令也要算在管理人员的责任之内。】",
    ]);
    assert.equal(
      runDetector(["--json", f22]).json().findings.filter((x) => x.type === "system-notice-formality-tic")
        .length,
      0
    );
  });

  test("overcompressed-prose-tic and density-rule quote exemptions", () => {
    const rep = (n, s) => Array.from({ length: n }, () => s).join("\n\n") + "\n";

    const f23 = writeFixture(
      "fixture-overcompressed-prose.md",
      rep(60, "周砚抬头。") + rep(40, "灰雾贴住红线外侧，北门灯光晃成一团冷斑，脚步声压回门岗亭前。")
    );
    const oc = runDetector(["--json", f23]).json().findings.filter((x) => x.type === "overcompressed-prose-tic");
    assert.equal(oc.length, 1);
    assert.equal(oc[0].severity, "advisory");
    assert.equal(runDetector(["--fail-on=blocking", f23]).status, 0);

    const f24 = writeFixture(
      "fixture-overcompressed-prose-natural.md",
      rep(40, "周砚抬头。") +
        rep(40, "灰雾还贴在红线外面，北门的灯光已经晃成了一团冷斑，脚步声也被压回了门岗亭前。")
    );
    assert.equal(
      runDetector(["--json", f24]).json().findings.filter((x) => x.type === "overcompressed-prose-tic").length,
      0
    );

    const f25 = writeFixture(
      "fixture-overcompressed-prose-fast-natural.md",
      rep(60, "他就停了一秒。") + rep(40, "雨还在门口落着，灯光也被水汽糊住了，大家都往后退了一点。")
    );
    assert.equal(
      runDetector(["--json", f25]).json().findings.filter((x) => x.type === "overcompressed-prose-tic").length,
      0
    );

    const f26 = writeFixture(
      "fixture-overcompressed-prose-repaired-beats.md",
      rep(50, "周砚抬头时，北门外那条马路已经看不见了。更怪的是声音也跟着没了，业主群里刷屏的问号停了三秒。")
    );
    assert.equal(
      runDetector(["--json", f26]).json().findings.filter((x) => x.type === "overcompressed-prose-tic").length,
      0
    );

    const say = (lines) => lines.map((line) => `他说：“${line}”`);
    const repeat = (n, line) => Array.from({ length: n }, () => line);
    const quoteCases = [
      [
        "micro-action-tic",
        say([
          "父亲的手停了一下。绳在铁环上松了半圈。",
          "他把绳拉紧，在秆子上勒了一道印。",
          "他拍了两下，手背上沾了叶子。",
          "母亲切了一阵，停了。锅铲刮了一下锅底。",
          "他把线头绕了一下，又攥了一下石头。",
        ]),
      ],
      [
        "stock-reaction-tic",
        say([
          "指尖在窗台上轻轻叩了一下。",
          "她望向窗外别处，指尖却在袖口里攥紧了一下。",
          "徐管事的语气平静得像在念一份货单。",
          "他扶着栏杆的那只手，指节泛白。",
          "指尖在窗棂上轻轻叩了一下。",
        ]),
      ],
      [
        "abstract-summary-tic",
        say([
          "从这一刻开始，所有安排都被推到台前。",
          "命运像早已布好的棋局，把他推向那扇门。",
          "他生出前所未有的决意。",
          "属于他的反击，才刚刚开始。",
        ]),
      ],
      [
        "action-list-tic",
        say([
          "她伸手拿起桌上的杯子，取过旁边的药瓶，拧开瓶盖，倒出两片药，端起水杯，仰头咽下去，放下杯子，推开椅子，转身走到门口。",
        ]),
      ],
      [
        "cliche-density-tic",
        say([
          "夜色静静笼罩着城市，远处霓虹隐约闪烁。",
          "林澈心中涌起一股说不清的情绪，仿佛某种预兆正在缓缓靠近。",
          "苏晚眼中闪过一丝复杂的神色，嘴角勾起一抹若有若无的笑意。",
          "她语气不容置疑，声音里透着不易察觉的冷意。",
          "林澈深吸一口气，淡淡开口，语气平静无波。",
          "苏晚指节泛白，目光锐利，沉默在两人之间蔓延。",
        ]),
      ],
      [
        "metaphor-density-tic",
        say([
          "门口的雨还没停。路灯像泡在脏水里的眼珠，光晕晃得人心里发毛。",
          "保安室的玻璃好像蒙了一层油，谁的脸贴上去都发灰。",
          "人群挤在台阶下，仿佛一团被水浇透的纸。",
          "周砚的声音像是老旧电梯里的报站声，卡在喉咙口。",
          "公告牌上的红字如同钉子，一颗一颗往墙上扎。",
          "孩子的哭声像从楼缝里漏出来的风，细得让人背后发凉。",
          "胸牌亮起来，像一块透明的旧手机屏。",
        ]),
      ],
      [
        "reasoning-chain-tic",
        say([
          "他知道眼下最重要的任务是稳住人群，避免恐慌继续扩大。他也明白，如果业主继续围在北门，公共区域秩序会很快失控。这意味着每一句广播都必须谨慎，因为错误指令可能带来新的死亡。",
          "真正的问题在于，他没有完整规则，却必须在规则惩罚之前做出判断。在这种情况下，任何安慰都可能变成误导，任何沉默也可能被理解成默认。他需要先确认谁还在外面，再确认哪些楼栋还能进门。只有这样，他才有可能把混乱压回可控范围。",
          "他清楚自己只是实习物业，但现在系统把责任交给了他。也就是说，他必须承担一个原本不该由他承担的结果。他需要保持冷静，需要筛选信息，需要判断每个人的风险等级。想到这里，他终于意识到，今晚考验的是信息不足时的决策能力。",
        ]),
      ],
      [
        "overcompressed-prose-tic",
        say([
          ...repeat(60, "周砚抬头。"),
          ...repeat(40, "灰雾贴住红线外侧，北门灯光晃成一团冷斑，脚步声压回门岗亭前。"),
        ]),
      ],
      ["ellipsis-density-tic", say(repeat(8, "他站在门口……风吹了进来……灯灭了。"))],
    ];
    for (const [type, lines] of quoteCases) {
      const f = writeFixture(`fixture-quoted-${type}.md`, `${lines.join("\n\n")}\n`);
      const hits = runDetector(["--json", f]).json().findings.filter((x) => x.type === type);
      assert.equal(hits.length, 0, `${type} should ignore quoted prose: ${JSON.stringify(hits)}`);
    }
  });

  test("low-connective-density-tic: positive, quoted streams, all quote pairs, long sentences", () => {
    const f27 = writeFixture(
      "fixture-low-connective-density.md",
      Array.from({ length: 50 }, () => "周砚抬头。红点跳高。北门灯冷。手机黑屏。脚步停住。").join("\n\n") + "\n"
    );
    const lc = runDetector(["--json", f27]).json().findings.filter((x) => x.type === "low-connective-density-tic");
    assert.equal(lc.length, 1);
    assert.equal(lc[0].severity, "advisory");
    assert.ok(lc[0].message.includes("别机械注水"));
    assert.equal(runDetector(["--fail-on=blocking", f27]).status, 0);

    const f27b = writeFixture(
      "fixture-low-connective-quoted-stream.md",
      Array.from({ length: 80 }, () => "“红点跳高。北门灯冷。手机黑屏。脚步停住。”").join("\n\n") +
        "\n\n周砚把群消息往上翻。门岗亭里只剩下空调声，他没有马上开口。\n"
    );
    assert.equal(
      runDetector(["--json", f27b]).json().findings.filter((x) => x.type === "low-connective-density-tic").length,
      0
    );

    const allPairs =
      '「红点[跳高]*。北门灯冷+。手机黑屏?。」『红点[跳高]*。北门灯冷+。手机黑屏?。』【红点[跳高]*。北门灯冷+。手机黑屏?。】“红点[跳高]*。北门灯冷+。手机黑屏?。”‘红点[跳高]*。北门灯冷+。手机黑屏?。’"红点[跳高]*。北门灯冷+。手机黑屏?。"\'红点[跳高]*。北门灯冷+。手机黑屏?。\'';
    const f27c = writeFixture(
      "fixture-low-connective-all-quote-pairs.md",
      Array.from({ length: 35 }, () => allPairs).join("\n\n") +
        "\n\n周砚把群消息往上翻。门岗亭里只剩下空调声，他没有马上开口。\n"
    );
    assert.equal(
      runDetector(["--json", f27c]).json().findings.filter((x) => x.type === "low-connective-density-tic").length,
      0
    );

    const f28 = writeFixture(
      "fixture-low-connective-long-sentences.md",
      Array.from(
        { length: 30 },
        () => "周砚把红点截图发回群里，北门冷灯贴着灰雾晃成一片，脚步声压在门岗亭前不动。"
      ).join("\n\n") + "\n"
    );
    assert.equal(
      runDetector(["--json", f28]).json().findings.filter((x) => x.type === "low-connective-density-tic").length,
      0
    );

    // Mobile web-novel short paragraphs (~22c single-sentence lines) must NOT trigger low-connective or overcompressed
    const f28Mobile = writeFixture(
      "fixture-mobile-webnovel-rhythm.md",
      Array.from(
        { length: 65 },
        (_, i) => `林尘扫了一眼面板上的第${i + 1}条战力数值，嘴角微微一扬。`
      ).join("\n") + "\n"
    );
    const mobileFindings = runDetector(["--json", f28Mobile]).json().findings;
    assert.equal(mobileFindings.filter((x) => x.type === "low-connective-density-tic").length, 0);
    assert.equal(mobileFindings.filter((x) => x.type === "overcompressed-prose-tic").length, 0);
  });

  test("field-caught patterns A-E: voice-contrast, negation-parade, formulaic-parallelism, reverse-not-is, trailer-ending, quote-emphasis-tic, trailer-summary", () => {
    const fVoice = writeFixture("fixture-voice-contrast.md", [
      "声音不高，第一句却稳稳压住了整个大厅。",
      "“他声音不大，却带着火气。”旁边的人小声嘀咕。",
      "她的声音不大，台下前排听得清楚。",
    ]);
    const vc1 = runDetector(["--json", fVoice]).json().findings.filter((x) => x.type === "voice-contrast");
    assert.equal(vc1.length, 1);
    assert.equal(vc1[0].line, 1);
    assert.equal(vc1[0].severity, "advisory");
    assert.equal(vc1[0].review, "semantic");
    assert.ok(!vc1[0].excerpt.includes("火气"));
    assert.equal(runDetector(["--fail-on=review_required", fVoice]).status, 0);

    fs.appendFileSync(fVoice, "他声音不大，却让整条走廊安静下来。\n", "utf8");
    const vc2 = runDetector(["--json", fVoice]).json().findings.filter((x) => x.type === "voice-contrast");
    assert.equal(vc2.length, 2);
    assert.ok(vc2.every((f) => f.severity === "review_required" && f.review === "mechanical"));
    assert.equal(runDetector(["--fail-on=blocking", fVoice]).status, 0);
    assert.equal(runDetector(["--fail-on=review_required", fVoice]).status, 1);

    const fParade = writeFixture("fixture-negation-parade.md", [
      "没有伴奏，没有和声，没有提词器。",
      "他没炫技，没有那种一张嘴就飙高音的架势。他只是唱，把每个字放平。",
      "“没有饭，没有水，我们怎么过夜？”有人喊。",
      "他没有回头。巷子里没有灯，他摸着墙走。",
      "船沉没在雾里，没人回头，江面上就只有几块浮木。",
      "他的话被淹没在掌声里，没多久，台上就只有他一个人。",
      "雨下了没多久，没等她撑伞，巷子里就只有水声。",
      "他没等她开口，没等她反应，只是转身走了。",
    ]);
    const np = runDetector(["--json", fParade]).json().findings.filter((x) => x.type === "negation-parade");
    assert.deepEqual(np.map((f) => f.line), [1, 2, 8]);
    assert.ok(np.every((f) => f.severity === "review_required"));

    const fCh21 = writeFixture("fixture-ch21-ai-flavor-gap.md", [
      "至于拍不拍，怎么拍，等他把话说完再决定。",
      "不带摄像机，不带采访灯。",
      "“不带摄像机，不带采访灯。”",
      "不是嚎啕大哭。",
      "",
      "也不是扯着嗓子喊不舍。",
      "",
      "只是一个人走远了，留在原地的人还站着。",
      "不是生就是死。",
      "至于拍摄方案怎么定，等人到了再说。",
      "“不放辣，不放葱。”",
      "他不带伞。她不带包。",
      "不是她不想回家。",
      "也不是母亲不肯原谅她。",
      "只是末班车已经开走了。",
    ]);
    const rCh21 = runDetector(["--json", fCh21]).json();
    assert.equal(rCh21.findings.filter((x) => x.type === "negation-parade").length, 0);
    const fp = rCh21.findings.filter((x) => x.type === "formulaic-parallelism");
    assert.deepEqual(fp.map((f) => f.line), [1, 2, 3, 4, 13]);
    assert.ok(fp.every((f) => f.severity === "advisory"));
    assert.equal(rCh21.findings.filter((f) => f.line >= 9 && f.line <= 12).length, 0);
    assert.equal(runDetector(["--fail-on=blocking", fCh21]).status, 0);

    const fRev = writeFixture("fixture-reverse-not-is.md", [
      "气息拉满不断，是真嗓子，不是修音修出来的。",
      "“是我先来的，不是他。”她把票拍在窗口上。",
      "反正就是这样，不是谁都能改的。",
      "他也是这两年才学会的，不是天生就懂。",
      "是啊，不是谁都有这个耐心。",
      "他问是不是弄错了，不是他报的名。",
      "他是走了，不是吗？",
    ]);
    const rn = runDetector(["--json", fRev]).json().findings.filter((x) => x.type === "reverse-not-is");
    assert.equal(rn.length, 1);
    assert.equal(rn[0].line, 1);
    assert.equal(rn[0].severity, "advisory");
    assert.equal(rn[0].review, "semantic");
    assert.ok(rn[0].excerpt.includes("是真嗓子"));

    const fTrailer = writeFixture("fixture-trailer-ending.md", [
      "他把口琴收进兜里。没人知道他练了多久。",
      ...Array.from(
        { length: 16 },
        () => "院子里的灯还亮着，母亲把晒好的被子抱进屋里，他在门口帮着把竹竿收回来，又把水缸的盖子盖好。"
      ),
      "“没人知道下一场在哪儿。”老赵嘟囔着收拾谱架。",
      "钟声再度响起，比赛正式拉开序幕。",
      "没人知道，这才刚刚开头。",
      "一场从县城炸向省台的接力，正朝着他，缓缓压了过去。",
    ]);
    const te = runDetector(["--json", fTrailer]).json().findings.filter((x) => x.type === "trailer-ending");
    assert.equal(te.length, 3);
    assert.ok(te.every((f) => f.severity === "review_required"));
    assert.ok(!te.some((f) => f.line === 1));
    assert.ok(!te.some((f) => f.excerpt.includes("下一场") || f.excerpt.includes("拉开序幕")));
    const teExcerpts = te.map((f) => f.excerpt).join(" | ");
    for (const marker of ["没人知道", "这才刚刚开头", "压了过去"]) {
      assert.ok(teExcerpts.includes(marker), teExcerpts);
    }
    assert.equal(runDetector(["--fail-on=blocking", fTrailer]).status, 0);
    assert.equal(runDetector(["--fail-on=review_required", fTrailer]).status, 1);

    const fUnaware = writeFixture("fixture-trailer-unaware.md", [
      "她不知道该说什么，只好低头收拾行李。",
      "她不知道的是，这一去，她的命运就此改变了。",
    ]);
    const teU = runDetector(["--json", fUnaware]).json().findings.filter((x) => x.type === "trailer-ending");
    assert.equal(teU.length, 1);
    assert.equal(teU[0].line, 2);
    assert.equal(teU[0].excerpt, "她不知道的是");
    assert.equal(teU[0].severity, "advisory");

    const fQe = writeFixture("fixture-quote-emphasis.md", [
      "他是被请来“把关”的，来之前心里还揣着句现成的话。",
      "这段“掉马神演”，正被一帧一帧拍下、剪好、甩上网。",
      "没人出声，几千人像被那朵“花”钉在了座位上。",
      "他以为自己拿捏了“体面”，转身就露了馅。",
      "那纸“婚书”被压在最底下，没人敢翻。",
      "这个“局”他布了整整三年，今天才收网。",
      "那笔“彩礼”其实全是借来的，连利息都没还清。",
      "满屋亲戚全盯着他手里的“底牌”不敢动弹。",
      "她说“好”，转身就走。",
      "他笑道“行”，也没多留。",
      "只听“唰”的一声，帘子拉上了。",
      "杯盖“啪”地一下弹开。",
      '"..."',
      "“——”",
      "“嗯。”",
      "“叮咚~”“叮咚~”“叮咚~”",
      "他念了一遍“静”，又写下“定”。",
    ]);
    const qe = runDetector(["--json", fQe]).json().findings.filter((x) => x.type === "quote-emphasis-tic");
    assert.equal(qe.length, 1);
    assert.equal(qe[0].severity, "advisory");
    assert.ok(qe[0].message.includes("8 处"));
    assert.ok(qe[0].excerpt.includes("把关"));
    assert.equal(runDetector(["--fail-on=blocking", fQe]).status, 0);

    const fQeNorm = writeFixture("fixture-quote-emphasis-normal.md", [
      "凌晨十二点十分，番城旅游官网出现苏阳的照片，手里的海报变成了“我在番城”。",
      "他是被请来“把关”的，来之前心里还揣着句现成的话。",
      "众人盯着“系统”面板上的“星云”称号，不敢再喊他“废材”。",
    ]);
    assert.equal(
      runDetector(["--json", fQeNorm]).json().findings.filter((x) => x.type === "quote-emphasis-tic").length,
      0
    );

    const fTs = writeFixture("fixture-trailer-summary.md", [
      "她把账单摊在桌上，指腹压出一道白痕，纸边被汗浸软了一角。",
      "他端起杯子又放下，杯底磕在桌面上响了一声。",
      "这一切都结束了。这一夜注定无眠。",
    ]);
    const ts = runDetector(["--json", fTs]).json().findings.filter((x) => x.type === "trailer-summary");
    assert.equal(ts.length, 2);
    assert.ok(ts.every((f) => f.severity === "review_required"));
    assert.equal(runDetector(["--fail-on=blocking", fTs]).status, 0);
    assert.equal(runDetector(["--fail-on=review_required", fTs]).status, 1);

    const fTsNorm = writeFixture("fixture-trailer-summary-normal.md", [
      "就这样，一年的时间过去了，账本从抽屉挪进了保险柜。",
      "就这样，主仆二人都自责了一番，才结束了这个话题。",
      "就这样，四点多钟，季政委宣布这次相亲联谊会圆满落幕。",
      "等这一切结束了，我们就能过上平静幸福的生活了。",
      "尽管兽绝神木似乎将这一切都说明得非常清楚，但结果与所想并不一样。",
      "就在他认为这一切都结束了的时候，门又被推开了。",
      "世间的这一刻，所有人都接受了命中注定的结局！",
      "加上装备的碾压，这一战的结果是注定的。",
      "他捏着那张纸，不知道这一切意味着什么。",
      "她盯着屏幕，不明白这一切都说明了什么。",
      "那一刻我终于明白，母亲当年为什么总在夜里哭。",
      "我猛地抬头，死死盯着手机，终于明白，为何女儿这半年总躲着我。",
      "我抓起外套就往门口走，反手带上了那扇门。",
    ]);
    assert.equal(
      runDetector(["--json", fTsNorm]).json().findings.filter((x) => x.type === "trailer-summary").length,
      0
    );
  });

  test("HTML comments skipped cleanly; unclosed comment does not hide blocking patterns", () => {
    const fHtml = writeFixture("fixture-html-comment.md", [
      "# 第3章 夜路",
      "<!-- 去味:跳过 -->",
      "<!-- 去味：跳过 -->",
      "他推门出去，雨还在下。",
      "她把伞递给他。<!-- 作者注：这里--以后再改 -->他没接。",
      "<!--",
      "多行注释里的破折号——不算，声音不大，却不算。",
      "-->",
      ...Array.from({ length: 10 }, (_, i) => `他第${i + 1}次回头看了一眼——门已经关了。`),
    ]);
    const rHtml = runDetector(["--json", "--fail-on=review_required", fHtml]);
    assert.equal(rHtml.status, 1);
    const findings = rHtml.json().findings;
    assert.equal(
      findings.filter((f) => [2, 3, 6, 7, 8].includes(f.line) || (f.line === 5 && f.type === "em-dash")).length,
      0
    );
    const dashes = findings.filter((f) => f.type === "em-dash");
    assert.equal(dashes.length, 1);
    assert.equal(dashes[0].line, 9);
    assert.equal(dashes[0].column, 11);
    assert.equal(dashes[0].severity, "review_required");

    const fMarker = writeFixture("fixture-marker-only.md", [
      "# 第3章 夜路",
      "<!-- 去味:跳过 -->",
      "",
      "他推门出去，雨还在下。",
      "她把伞递给他，他没接。",
    ]);
    assert.equal(runDetector(["--json", "--fail-on=review_required", fMarker]).status, 0);

    const fUnclosed = writeFixture("fixture-unclosed-comment.md", [
      "# 第1章",
      "<!-- 作者备注",
      "这不是夸奖，而是命令。",
      "声音不大，却带着狠劲。",
      "她声音不高，却把话钉死了。",
      "他把门带上。",
    ]);
    const rU = runDetector(["--json", "--fail-on=review_required", fUnclosed]);
    assert.equal(rU.status, 1);
    const types = rU.json().findings.map((f) => `${f.line}:${f.type}`);
    for (const want of ["3:not-is-comparison", "4:voice-contrast", "5:voice-contrast"]) {
      assert.ok(types.includes(want), `missing ${want} in ${JSON.stringify(types)}`);
    }
    assert.equal(rU.json().findings.filter((f) => f.line === 2).length, 0);
  });

  test("review classification contract: --list-review-classes matches source and runtime findings", () => {
    const listRes = runDetector(["--list-review-classes"]);
    assert.equal(listRes.status, 0);
    const table = listRes.json();
    const scriptDir = path.dirname(SCRIPT);
    const source = [
      SCRIPT,
      path.join(scriptDir, "ai-patterns-long.js"),
      path.join(scriptDir, "ai-patterns-short.js"),
    ].map((p) => fs.readFileSync(p, "utf8")).join("\n");
    const emitted = new Set([...source.matchAll(/\btype: '([a-z-]+)'/g)].map((m) => m[1]));
    assert.ok(emitted.size >= 20, `too few emitted types: ${[...emitted]}`);
    const classified = new Set(Object.keys(table));
    assert.deepEqual([...emitted].filter((t) => !classified.has(t)), []);
    assert.deepEqual([...classified].filter((t) => !emitted.has(t)), []);
    for (const [type, cls] of Object.entries(table)) {
      assert.ok(cls === "semantic" || cls === "mechanical", `${type}: ${cls}`);
    }
    for (const t of [
      "stock-reaction-tic",
      "formulaic-parallelism",
      "reasoning-chain-tic",
      "abstract-summary-tic",
      "ellipsis-density-tic",
    ]) {
      assert.equal(table[t], "semantic");
    }
    for (const t of ["em-dash", "cliche-density-tic", "not-is-comparison"]) {
      assert.equal(table[t], "mechanical");
    }

    const fRev = writeFixture("fixture-review.md", [
      "他不是冷漠，而是绝望。",
      "这不是巧合，而是预谋。",
      "声音不高，第一句却稳稳压住了整个大厅。",
      "没有伴奏，没有和声，没有提词器。",
      "是真嗓子，不是修音修出来的。",
      ...Array.from({ length: 6 }, (_, i) => `他第${i + 1}次回头看了一眼——门已经关了。`),
      "她指尖微微一颤。",
      "他指节泛白，攥紧了拳头。",
      "她眼眶发红。",
      "他喉结滚了滚。",
      "她抿了下唇。",
      "一。二。三。四。五。六。七。",
      "没人知道，这才刚刚开头。",
    ]);
    const findings = runDetector(["--json", fRev]).json().findings;
    assert.ok(findings.length >= 6);
    const types = new Set(findings.map((f) => f.type));
    for (const need of ["not-is-comparison", "em-dash", "stock-reaction-tic", "trailer-ending"]) {
      assert.ok(types.has(need), `missing ${need}`);
    }
    for (const f of findings) {
      for (const key of ["file", "line", "column", "type", "severity", "message", "excerpt"]) {
        assert.ok(key in f, `missing ${key}`);
      }
      assert.ok(f.review === "semantic" || f.review === "mechanical");
      if (f.severity === "blocking" || f.severity === "review_required") assert.equal(f.review, "mechanical");
    }
  });

  test("negation-pair-tic, issue #540 slow-prop & calculation, corpus edges", () => {
    const fNeg = writeFixture("fixture-negation-pair.md", [
      "他没说让她住，也没说不让，自己进里间去了。",
      "她没碰那排蒜，也没叫他。",
      "外公没抬头，她也没吭声。",
      '"你不去，我也不去。"她笑着说。',
    ]);
    const np = runDetector(["--json", fNeg]).json().findings.filter((x) => x.type === "negation-pair-tic");
    assert.equal(np.length, 1);
    assert.equal(np[0].severity, "advisory");
    assert.equal(np[0].review, "semantic");

    writeFixture("fixture-negation-pair.md", [
      "他没说话，转身出门去了。",
      '"你不去，我也不去。"她说。',
      '"没钱，也没票。"他说。',
    ]);
    assert.equal(
      runDetector(["--json", fNeg]).json().findings.filter((x) => x.type === "negation-pair-tic").length,
      0
    );

    const fSlow = writeFixture("fixture-slow-stock-reaction.md", [
      "她手指慢慢拢住桌上的药包，一句话也没接。",
      "沈砚指腹摩挲着粗瓷杯沿，听管事把账念完。",
      "她视线落在借据末尾的红印上停了半秒，还是没伸手。",
      "掌柜手往袖口里一缩，笑脸倒没变。",
    ]);
    const sr = runDetector(["--json", fSlow]).json().findings.filter((x) => x.type === "stock-reaction-tic");
    assert.equal(sr.length, 1);
    assert.equal(sr[0].severity, "advisory");
    assert.equal(sr[0].review, "semantic");
    assert.ok(sr[0].message.includes("直白情绪") || sr[0].message.includes("利害判断"));

    const fCalc = writeFixture("fixture-character-calculation.md", [
      "林澈知道二叔开出的条件看着体面，其实把铺子亏空的风险全推到了东院头上。他也明白这会儿当众掀桌讨不到好结果，老太太最烦小辈拿家里的规矩说事，闹大了反而正中二房下怀。",
      "",
      "他心里清楚，眼下这局面谁先接管账房谁就背锅，与其争那个虚名，不如先把南城货栈的钥匙留在手里。只要银钱出入还在自己眼皮底下，二叔就算拿了大印也翻不出浪来，这笔责任犯不着替别人扛。",
    ]);
    assert.equal(
      runDetector(["--json", fCalc]).json().findings.filter((x) => x.type === "reasoning-chain-tic").length,
      0
    );

    const fEdge = writeFixture("fixture-reasoning-corpus-edges.md", [
      "她失明以后可以通过别人呼吸的轻重判断来人是谁，也知道谁在敷衍自己。想到这里，她清楚今晚不能回家，只有这样才能避开前夫那边的耳目。",
      "",
      "识海里的同化规则一圈圈散开，他明白这道规则能吞掉血肉与金铁，也知道接下试炼任务的条件有多苛刻。在这种情况下，他先试着熟悉新规则的边界，把剩余的规则碎片一点点收进掌心。",
    ]);
    assert.equal(
      runDetector(["--json", fEdge]).json().findings.filter((x) => x.type === "reasoning-chain-tic").length,
      0
    );
  });

  test("ellipsis-density-tic, unclosed-quote dash parity, >64KB pipe flush, and short-story length scaling", () => {
    const fEll = writeFixture("fixture-ellipsis-density.md", [
      "雨一直下……门外的脚步声越来越近……他握着门把没动。",
      "走廊里的灯闪了一下……又暗下去……连呼吸声都听不见了。",
      "风从窗缝灌进来……桌上的纸翻了一页……落在地砖上。",
      "楼梯间传来回声……停在拐角……又慢慢散开。",
      "墙角的水滴落下来……砸在瓷砖上……半晌没有动静。",
      "“你……你别过来……”她低声喊，【警告……信号中断……】",
    ]);
    const rEll = runDetector(["--json", "--fail-on=blocking", fEll]);
    assert.equal(rEll.status, 0);
    const ed = rEll.json().findings.filter((x) => x.type === "ellipsis-density-tic");
    assert.equal(ed.length, 1);
    assert.equal(ed[0].severity, "advisory");
    assert.equal(ed[0].review, "semantic");
    assert.ok(ed[0].message.includes("10 处"));

    const fEllSparse = writeFixture("fixture-ellipsis-sparse.md", [
      "他站在院门口，看着远处的山影发了很久的呆……直到母亲喊他进屋吃饭才转身。",
      "“我……我今天先把账结了……”父亲放下碗，没再多说一句话。",
    ]);
    assert.equal(
      runDetector(["--json", fEllSparse]).json().findings.filter((x) => x.type === "ellipsis-density-tic").length,
      0
    );

    const fLarge = writeFixture(
      "fixture-large-pipe.md",
      Array.from({ length: 650 }, (_, i) => `第${i}段：声音不大，却稳稳压住了全场。`).join("\n\n") + "\n"
    );
    const rLarge = runDetector(["--json", "--fail-on=review_required", fLarge]);
    assert.equal(rLarge.status, 1);
    assert.ok(rLarge.json().findings.length >= 650, `large pipe JSON truncated: ${rLarge.json().findings.length}`);
    assert.ok(rLarge.json().review_required >= 650);

    const fUnclosedDash = writeFixture("fixture-unclosed-dash.md", [
      "他猛地抬头：“你敢——",
      '"等等——',
      ...Array.from({ length: 6 }, (_, i) => `他——第${i + 1}次抬头：“你敢——`),
    ]);
    const dashes = runDetector(["--json", fUnclosedDash]).json().findings.filter((x) => x.type === "em-dash");
    assert.equal(dashes.length, 1);
    assert.equal(dashes[0].line, 3);
    assert.equal(dashes[0].column, 2);
    assert.ok(dashes[0].message.includes("6 处"));

    const pad = Array.from(
      { length: 230 },
      (_, i) => `###${i + 1}.\n雨夜里的便利店还亮着灯，收银台后的风扇转个不停，我低头核对着账本上的数字。`
    ).join("\n\n");
    const threeHits = [
      "他不是来接我的，而是来拿那份转让协议的。",
      "那不是愧疚，而是怕事情闹大收不了场。",
      "我不是心软，而是要等银行流水彻底到账。",
    ].join("\n\n");
    const sixHits = [
      threeHits,
      "她不是不知情，而是从头到尾都在帮他瞒着。",
      "这不是意外，而是提前三个月就布好的局。",
      "他们不是来道歉的，而是来探我手里还有多少底牌的。",
    ].join("\n\n");
    const fShortSparse = writeFixture("fixture-short-sparse.md", `${pad}\n\n${threeHits}\n`);
    const fShortDense = writeFixture("fixture-short-dense.md", `${pad}\n\n${sixHits}\n`);

    const rSparse = runDetector(["--json", "--fail-on=review_required", fShortSparse]);
    assert.equal(rSparse.status, 0);
    const sparseHits = rSparse.json().findings.filter((x) => x.type === "not-is-comparison");
    assert.equal(sparseHits.length, 3);
    assert.ok(sparseHits.every((f) => f.severity === "advisory"));

    const rDense = runDetector(["--json", "--fail-on=review_required", fShortDense]);
    assert.equal(rDense.status, 1);
    assert.equal(runDetector(["--json", "--fail-on=blocking", fShortDense]).status, 0);
  });

  test("short mode (--mode=short / --mode=auto): relaxed short-fiction rules while long mode stays unchanged", () => {
    // 1) Auto-detection: 正文.md with sibling 设定.md or 小节大纲.md -> short; without -> long
    const shortDirA = path.join(tmpDir, "auto-short-a");
    fs.mkdirSync(shortDirA, { recursive: true });
    fs.writeFileSync(path.join(shortDirA, "设定.md"), "# 设定\n", "utf8");
    const shortBodyA = path.join(shortDirA, "正文.md");
    fs.writeFileSync(
      shortBodyA,
      "他回头看了一眼——门已经关了。\n她冷笑一声——协议早签好了。\n",
      "utf8"
    );
    const rAutoA = runDetector(["--json", "--fail-on=review_required", shortBodyA]);
    assert.equal(rAutoA.status, 0, "auto short mode must not fail on 2 narration em-dashes");
    assert.equal(rAutoA.json().findings.filter((f) => f.type === "em-dash").length, 0);

    const shortDirB = path.join(tmpDir, "auto-short-b");
    fs.mkdirSync(shortDirB, { recursive: true });
    fs.writeFileSync(path.join(shortDirB, "小节大纲.md"), "# 小节大纲\n", "utf8");
    const shortBodyB = path.join(shortDirB, "正文.md");
    fs.writeFileSync(shortBodyB, "他回头看了一眼——门已经关了。\n", "utf8");
    assert.equal(runDetector(["--json", "--fail-on=review_required", shortBodyB]).status, 0);

    // Explicit --mode=long overrides auto-short detection (10 dense dashes -> review_required in long, advisory in short)
    fs.writeFileSync(
      shortBodyA,
      Array.from({ length: 10 }, (_, i) => `第${i + 1}次转身——真相浮出水面。`).join("\n") + "\n",
      "utf8"
    );
    assert.equal(runDetector(["--json", "--fail-on=review_required", shortBodyA]).status, 0);
    const rForceLong = runDetector(["--mode=long", "--json", "--fail-on=review_required", shortBodyA]);
    assert.equal(rForceLong.status, 1, "--mode=long must escalate 10 dense narration em-dashes to review_required");
    assert.equal(rForceLong.json().findings.filter((f) => f.type === "em-dash").length, 1);

    // Without sibling 设定.md / 小节大纲.md, 正文.md stays in long mode (3 not-is hits -> review_required)
    const plainDir = path.join(tmpDir, "auto-long-plain");
    fs.mkdirSync(plainDir, { recursive: true });
    const plainBody = path.join(plainDir, "正文.md");
    fs.writeFileSync(
      plainBody,
      "他不是心软，而是怕曝光。\n那不是巧合，而是设局。\n她不是不懂，而是装傻。\n",
      "utf8"
    );
    assert.equal(runDetector(["--json", "--fail-on=review_required", plainBody]).status, 1);

    // 2) em-dash in short mode: advisory density gate (>=6 hits AND >=1.5/k)
    const fDashDense = writeFixture(
      "short-emdash-dense.md",
      Array.from({ length: 6 }, (_, i) => `第${i + 1}次转身——真相浮出水面。`).join("\n")
    );
    const rDashDense = runDetector(["--mode=short", "--json", "--fail-on=review_required", fDashDense]);
    assert.equal(rDashDense.status, 0, "dense em-dash in short mode is advisory, not review_required");
    const dashF = rDashDense.json().findings.filter((f) => f.type === "em-dash");
    assert.equal(dashF.length, 1);
    assert.equal(dashF[0].severity, "advisory");
    assert.equal(dashF[0].review, "semantic");

    // Dense count (6 hits) but low density (<1.5/k over >4500 chars) stays silent in short mode
    const longPad = Array.from(
      { length: 160 },
      (_, i) => `第${i + 1}段：她推开会议室玻璃门，把复印好的转账清单和录音笔一起推到桌案正中。`
    ).join("\n");
    const fDashSparse = writeFixture(
      "short-emdash-sparse.md",
      `${longPad}\n` + Array.from({ length: 6 }, (_, i) => `第${i + 1}次停顿——他没说话。`).join("\n")
    );
    assert.equal(
      runDetector(["--mode=short", "--json", fDashSparse]).json().findings.filter((f) => f.type === "em-dash").length,
      0
    );

    // 3) trailer-ending split: narrator spoilers -> advisory; clichés -> review_required
    const fSpoilers = writeFixture("short-spoilers.md", [
      "她签完字走出律师所。",
      "可他不知道的是，那份股权早已冻结。",
      "没人知道，她早就把备份交给了审计。",
      "谁也没想到，第二天热搜直接爆了。",
      "殊不知，他手里的印章根本是假的。",
    ]);
    const rSpoilers = runDetector(["--mode=short", "--json", "--fail-on=review_required", fSpoilers]);
    assert.equal(rSpoilers.status, 0, "narrator spoilers in short mode must stay advisory");
    const spoilerF = rSpoilers.json().findings.filter((f) => f.type === "trailer-ending");
    assert.equal(spoilerF.length, 4);
    assert.ok(spoilerF.every((f) => f.severity === "advisory" && f.review === "semantic"));

    const fCliche = writeFixture("short-trailer-cliche.md", [
      "她站在酒店门口冷笑。",
      "一切才刚刚开始。",
      "复仇的大戏，就此拉开序幕。",
    ]);
    const rCliche = runDetector(["--mode=short", "--json", "--fail-on=review_required", fCliche]);
    assert.equal(rCliche.status, 1, "2+ trailer clichés in short mode remain review_required");
    assert.ok(
      rCliche
        .json()
        .findings.filter((f) => f.type === "trailer-ending")
        .every((f) => f.severity === "review_required")
    );

    // 4) not-is + reverse-not-is threshold: 5 hits -> advisory, 6 hits -> review_required
    const fiveNotIs = [
      "他不是心软，而是怕曝光。",
      "那不是巧合，而是设局。",
      "她不是不懂，而是装傻。",
      "这不是意外，而是预谋。",
      "是真账本，不是假流水。",
    ];
    const fNotIs5 = writeFixture("short-notis-5.md", fiveNotIs);
    const rNotIs5 = runDetector(["--mode=short", "--json", "--fail-on=review_required", fNotIs5]);
    assert.equal(rNotIs5.status, 0, "5 not-is/reverse-not-is hits in short mode stay advisory");
    const fNotIs6 = writeFixture("short-notis-6.md", [...fiveNotIs, "我不是求和，而是来清算。"]);
    assert.equal(runDetector(["--mode=short", "--json", "--fail-on=review_required", fNotIs6]).status, 1);

    // 5) overcompressed-prose-tic & low-connective-density-tic skipped in short mode
    const fCompressed = writeFixture(
      "short-compressed.md",
      Array.from(
        { length: 25 },
        (_, i) => `门开。灯灭。人静。茶凉。字落。风停。第${i + 1}页翻过。`
      ).join("\n")
    );
    const rCompressedShort = runDetector(["--mode=short", "--json", fCompressed]).json().findings;
    assert.equal(rCompressedShort.filter((f) => f.type === "overcompressed-prose-tic").length, 0);
    assert.equal(rCompressedShort.filter((f) => f.type === "low-connective-density-tic").length, 0);

    // 6) period-stutter: 8 short sentences silent in short mode, 9 triggers advisory
    const fStutter8 = writeFixture("short-stutter-8.md", "门开了。灯灭了。风停了。人走了。茶凉了。雨落了。夜深了。天黑了。");
    assert.equal(
      runDetector(["--mode=short", "--json", fStutter8]).json().findings.filter((f) => f.type === "period-stutter").length,
      0
    );
    const fStutter9 = writeFixture(
      "short-stutter-9.md",
      "门开了。灯灭了。风停了。人走了。茶凉了。雨落了。夜深了。天黑了。钟响了。"
    );
    assert.equal(
      runDetector(["--mode=short", "--json", fStutter9]).json().findings.filter((f) => f.type === "period-stutter").length,
      1
    );

    // 7) quote-emphasis-tic (8 threshold) & negation-pair-tic (6 threshold in short mode)
    const qeLines = [
      "他是被请来“把关”的，早有准备。",
      "这段“神反转”迅速传遍全网。",
      "那张“婚书”被压在最底下。",
      "他的“体面”瞬间碎了一地。",
      "这个“局”他布了整整三年。",
      "那笔“彩礼”其实全是借的。",
      "那份“协议”早被公证过了。",
      "他口中的“真爱”转头就跑了。",
    ];
    const fQe7 = writeFixture("short-qe-7.md", qeLines.slice(0, 7));
    const fQe8 = writeFixture("short-qe-8.md", qeLines);
    assert.equal(
      runDetector(["--mode=short", "--json", fQe7]).json().findings.filter((f) => f.type === "quote-emphasis-tic").length,
      0
    );
    assert.equal(
      runDetector(["--mode=short", "--json", fQe8]).json().findings.filter((f) => f.type === "quote-emphasis-tic").length,
      1
    );

    const negLines = [
      "他没说话，也没抬头。",
      "她没看他，也没签字。",
      "秘书没拦，也没出声。",
      "婆婆没笑，也没接话。",
      "保安没动，也没开门。",
      "律师没催，也没收件。",
    ];
    const fNeg5 = writeFixture("short-neg-5.md", negLines.slice(0, 5));
    const fNeg6 = writeFixture("short-neg-6.md", negLines);
    assert.equal(
      runDetector(["--mode=short", "--json", fNeg5]).json().findings.filter((f) => f.type === "negation-pair-tic").length,
      0
    );
    assert.equal(
      runDetector(["--mode=short", "--json", fNeg6]).json().findings.filter((f) => f.type === "negation-pair-tic").length,
      1
    );

    // 8) stock-reaction-tic: 5 hits silent in short mode, 8 hits & >=3.0/k triggers
    const stockLines = [
      "她指尖微微一颤。",
      "他指节泛白，攥紧了拳头。",
      "她眼眶发红。",
      "他喉结滚了滚。",
      "她抿了下唇。",
      "她手往袖口里一缩。",
      "他声音放轻，低头看她。",
      "她胸口像被撞了一下。",
    ];
    assert.equal(
      runDetector(["--mode=short", "--json", writeFixture("short-stock-5.md", stockLines.slice(0, 5))])
        .json()
        .findings.filter((f) => f.type === "stock-reaction-tic").length,
      0
    );
    assert.equal(
      runDetector(["--mode=short", "--json", writeFixture("short-stock-8.md", stockLines)])
        .json()
        .findings.filter((f) => f.type === "stock-reaction-tic").length,
      1
    );

    // 9) long-paragraph: 120-char paragraph triggers in short mode, silent in long mode
    const para120 = "她把那份公证过的遗嘱摊在长桌正中，指腹按着落款日期一字一句念给满屋子亲戚听，客厅里的吊灯照得纸面发白，二婶手里的茶杯停在半空半晌没敢落下去，墙上的挂钟嘀嗒走过半分钟，谁也没先开口打破僵局，连最爱挑刺的堂哥都默默缩回了椅子里。";
    const fPara120 = writeFixture("short-para-120.md", [para120]);
    assert.equal(
      runDetector(["--mode=long", "--json", fPara120]).json().findings.filter((f) => f.type === "long-paragraph").length,
      0
    );
    const lpShort = runDetector(["--mode=short", "--json", fPara120])
      .json()
      .findings.filter((f) => f.type === "long-paragraph");
    assert.equal(lpShort.length, 1);
    assert.equal(lpShort[0].severity, "advisory");

    // 10) inline HTML comment must not inflate long-paragraph length; Zhihu bare `1.` marker is structural;
    //     narration dashes between dialogue lines with 0 narrative chars still trigger em-dash density.
    const fInlineComment = writeFixture("short-inline-comment.md", [
      `她推开门。<!-- ${"注释".repeat(55)} -->他回头。`,
    ]);
    assert.equal(
      runDetector(["--mode=short", "--json", fInlineComment]).json().findings.filter((f) => f.type === "long-paragraph").length,
      0
    );

    const fZhihuMarker = writeFixture("short-zhihu-marker.md", [
      "他站起。",
      "风进来。",
      "他回头。",
      "灯灭了。",
      "1.",
      "门开了。",
      "心一沉。",
      "他停住。",
      "她冷笑。",
    ]);
    assert.equal(
      runDetector(["--mode=short", "--json", fZhihuMarker]).json().findings.filter((f) => f.type === "period-stutter").length,
      0
    );

    const fQuoteDash = writeFixture(
      "long-quote-dash-zero-narration.md",
      Array.from({ length: 10 }, () => "“快走。”——“别回头！”")
    );
    const qdFindings = runDetector(["--mode=long", "--json", fQuoteDash]).json().findings.filter((f) => f.type === "em-dash");
    assert.equal(qdFindings.length, 1);
    assert.equal(qdFindings[0].severity, "review_required");

    // 11) invalid --mode exits 2
    assert.equal(runDetector(["--mode=bogus", fPara120]).status, 2);

    // 12) NEW-BUG-05: --respect-skip honors <!-- 去味:跳过 --> in first 6 lines while default stays strict
    const skipBody = [
      "# 第3章 测试",
      "<!-- 去味:跳过 -->",
      "他声音不大，却让全厅骤然安静下来。",
      "她声音不高，却把对面的人震得后退半步。",
      "这一夜注定无人入眠。",
    ];
    const fSkipTop = writeFixture("respect-skip-top.md", skipBody);
    const defaultRun = runDetector(["--check", "--json", "--fail-on=review_required", fSkipTop]);
    assert.equal(defaultRun.status, 1);
    assert.ok(defaultRun.json().review_required > 0);

    const skipRun = runDetector(["--check", "--json", "--respect-skip", "--fail-on=review_required", fSkipTop]);
    assert.equal(skipRun.status, 0);
    assert.equal(skipRun.json().review_required, 0);
    assert.ok(skipRun.json().findings.some((f) => f.severity === "advisory" && f.exempted === "去味:跳过"));

    const fSkipLate = writeFixture("respect-skip-late.md", [
      "# 第4章 测试",
      "第一行正文。",
      "第二行正文。",
      "第三行正文。",
      "第四行正文。",
      "第五行正文。",
      "第六行正文。",
      "<!-- 去味:跳过 -->",
      "他声音不大，却让全厅骤然安静下来。",
      "她声音不高，却把对面的人震得后退半步。",
      "这一夜注定无人入眠。",
    ]);
    const lateRun = runDetector(["--check", "--json", "--respect-skip", "--fail-on=review_required", fSkipLate]);
    assert.equal(lateRun.status, 1);
    assert.ok(lateRun.json().review_required > 0);
  });

  test("v0.12.2 guards: long em-dash >=4 advisory, exclamation-density-tic, dramatic-cliche-tic, quote-emphasis historical exemption", () => {
    // 1) Long-mode em-dash advisory floor lowered to >=4 & >=1.5/1k (3 silent; 4 advisory in long, silent in short)
    const fDash3 = writeFixture(
      "long-emdash-3.md",
      Array.from({ length: 3 }, (_, i) => `第${i + 1}次停顿——门外传来响动。`)
    );
    assert.equal(
      runDetector(["--mode=long", "--json", fDash3]).json().findings.filter((f) => f.type === "em-dash").length,
      0
    );
    const fDash4 = writeFixture(
      "long-emdash-4.md",
      Array.from({ length: 4 }, (_, i) => `第${i + 1}次停顿——门外传来响动。`)
    );
    const rDash4Long = runDetector(["--mode=long", "--json", "--fail-on=review_required", fDash4]);
    assert.equal(rDash4Long.status, 0, "4 narration em-dashes in long mode must stay advisory");
    const d4Long = rDash4Long.json().findings.filter((f) => f.type === "em-dash");
    assert.equal(d4Long.length, 1);
    assert.equal(d4Long[0].severity, "advisory");
    assert.equal(d4Long[0].review, "semantic");
    assert.equal(
      runDetector(["--mode=short", "--json", fDash4]).json().findings.filter((f) => f.type === "em-dash").length,
      0,
      "4 narration em-dashes in short mode stay silent (floor=6)"
    );

    // 2) exclamation-density-tic (advisory-only): narration >=12 & >=10/k OR total >=25 & >=18/k (short >=28 & >=21/k)
    const fExclNar = writeFixture(
      "exclamation-narration.md",
      Array.from({ length: 14 }, (_, i) => `第${i + 1}步刚落稳，铁门就被撞开了！`)
    );
    const rExclNar = runDetector(["--mode=long", "--json", "--fail-on=review_required", fExclNar]);
    assert.equal(rExclNar.status, 0, "exclamation-density-tic must be advisory-only");
    const exNar = rExclNar.json().findings.filter((f) => f.type === "exclamation-density-tic");
    assert.equal(exNar.length, 1);
    assert.equal(exNar[0].severity, "advisory");
    assert.equal(exNar[0].review, "semantic");

    const fExclTotal = writeFixture(
      "exclamation-total-dialogue.md",
      Array.from({ length: 28 }, (_, i) => `“第${i + 1}笔账立刻结清！”她把单据拍在桌上。`)
    );
    const exTot = runDetector(["--mode=long", "--json", fExclTotal])
      .json()
      .findings.filter((f) => f.type === "exclamation-density-tic");
    assert.equal(exTot.length, 1);
    assert.equal(exTot[0].severity, "advisory");

    const fExclNormal = writeFixture(
      "exclamation-normal.md",
      Array.from(
        { length: 20 },
        (_, i) => `第${i + 1}段，他把茶盏放回案角，听完管事汇报后把账簿合上，又核对了一遍入库清单。`
      ).concat(["“住手！”他喝了一声。", "屋里静了下来。"])
    );
    assert.equal(
      runDetector(["--mode=long", "--json", fExclNormal]).json().findings.filter((f) => f.type === "exclamation-density-tic").length,
      0
    );

    // 3) dramatic-cliche-tic (advisory-only): 死寂 >=2 in long (>=3 in short) OR cluster density
    const fSiji2 = writeFixture("dramatic-siji-2.md", [
      "大堂里顿时陷入死寂，连茶盏磕碰声都没了。",
      "账本摊开那一瞬，满堂再次死寂。",
    ]);
    const rSiji2Long = runDetector(["--mode=long", "--json", "--fail-on=review_required", fSiji2]);
    assert.equal(rSiji2Long.status, 0, "dramatic-cliche-tic must be advisory-only");
    const dcLong = rSiji2Long.json().findings.filter((f) => f.type === "dramatic-cliche-tic");
    assert.equal(dcLong.length, 1);
    assert.equal(dcLong[0].severity, "advisory");
    assert.equal(dcLong[0].review, "semantic");
    assert.equal(
      runDetector(["--mode=short", "--json", fSiji2]).json().findings.filter((f) => f.type === "dramatic-cliche-tic").length,
      0,
      "2 死寂 in short mode stays silent (short floor=3)"
    );

    const fSiji3 = writeFixture("dramatic-siji-3.md", [
      "大堂里陷入死寂。",
      "人群再次陷入死寂。",
      "走廊尽头一片死寂。",
    ]);
    assert.equal(
      runDetector(["--mode=short", "--json", fSiji3]).json().findings.filter((f) => f.type === "dramatic-cliche-tic").length,
      1
    );

    const fCluster = writeFixture("dramatic-cluster.md", [
      "石门轰然洞开，他骤然停步，猛地拔刀，刀光瞬间划过廊柱。",
      "屋瓦轰然塌落，她骤然回头，猛地扑向前方。",
    ]);
    const dcCluster = runDetector(["--mode=long", "--json", fCluster])
      .json()
      .findings.filter((f) => f.type === "dramatic-cliche-tic");
    assert.equal(dcCluster.length, 1);
    assert.equal(dcCluster[0].severity, "advisory");

    // Quoted dialogue containing 死寂 must be exempt
    const fSijiQuoted = writeFixture("dramatic-siji-quoted.md", [
      "“这屋里怎么一片死寂？”他问。",
      "“别提死寂这两个字了。”她摇头。",
    ]);
    assert.equal(
      runDetector(["--mode=long", "--json", fSijiQuoted]).json().findings.filter((f) => f.type === "dramatic-cliche-tic").length,
      0
    );

    // 4) quote-emphasis-tic historical proper-noun / seal / signboard exemption
    const fHist = writeFixture("quote-emphasis-historical.md", [
      "朱漆大门上悬着“江宁崔氏”的旧牌，檐角已被雨水洗得发灰。",
      "东街转角便是“仁和堂”，药香隔着半条巷子都能闻见。",
      "他停在“太尉府”侧门外，把名帖递给门房。",
      "货栈账册盖着“聚宝号”和“王记铺”两枚旧戳。",
      "城南“李家庄”与城西“醉仙坊”今夜都早早落了闩。",
      "匣子里躺着半枚“官署印”和一块“清正匾”。",
      "玉佩背面刻着“忠义”，箱盖内侧印着“官造”，门楣挂着“德馨”，墙角贴着“封条”。",
    ]);
    assert.equal(
      runDetector(["--mode=long", "--json", fHist]).json().findings.filter((f) => f.type === "quote-emphasis-tic").length,
      0,
      "historical proper nouns, seals, and signboards must be excluded from quote-emphasis-tic"
    );

    // 5) metaphor-density-tic compound 像 nouns & quote-emphasis-tic onomatopoeia exemption
    const fCompoundXiang = writeFixture("metaphor-compound-xiang.md", [
      "堂屋正中挂着奶奶的遗像，旁边摆着一张炭精像和老画像。",
      "院里石雕像与佛像落满灰，铜像与塑像前香炉冰冷。",
      "神像、人像、肖像、蜡像全蒙着白布，录像与影像里没有半点异常现象与迹象，留下的只有奇怪印象。",
    ]);
    assert.equal(
      runDetector(["--mode=long", "--json", fCompoundXiang]).json().findings.filter((f) => f.type === "metaphor-density-tic").length,
      0,
      "compound nouns ending in 像 (遗像/炭精像/雕像/录像/印象 etc.) must not trigger metaphor-density-tic"
    );

    const fOno = writeFixture("quote-emphasis-onomatopoeia.md", [
      "门栓“咔哒”落锁，屋顶瓦片“啪”砸进天井，“咣当”滚过门槛。",
      "铜壶“砰”倒在青砖上，雨水“哗啦”灌进来，“滴答”敲着窗纸。",
      "铜铃“叮咚”乱震，窗框“嘎吱”作响，门环“咚”震得手麻，“轰隆”雷声滚过屋脊。",
    ]);
    assert.equal(
      runDetector(["--mode=short", "--json", fOno]).json().findings.filter((f) => f.type === "quote-emphasis-tic").length,
      0,
      "standard quoted onomatopoeia must not trigger quote-emphasis-tic"
    );

    // 6) Round 8: chicken-soup endings in trailer-summary + tightened short-mode not-is threshold (3*scale)
    const fSoup = writeFixture("short-chicken-soup.md", [
      "十年后铺子生意红火，我站在窗前吹风。",
      "这就是离开最大的意义。",
      "活下来的，是一个更清醒更勇敢的自己。",
      "我花了十年，才明白这个道理。",
      "我终于获得了真正的自由。",
    ]);
    const soupRes = runDetector(["--mode=short", "--json", "--fail-on=review_required", fSoup]);
    assert.equal(soupRes.status, 1, "chicken-soup endings must trigger review_required");
    const soupHits = soupRes.json().findings.filter((f) => f.type === "trailer-summary");
    assert.equal(soupHits.length, 4, JSON.stringify(soupHits));

    const shortPad = "走廊尽头灯亮着，他拎起公文包朝电梯走去，鞋底踩在水渍上发出一声轻响。\n".repeat(310); // ~10.8k chars -> scale=3 -> threshold=9
    const nineNotIs = Array.from({ length: 9 }, (_, i) => `不是第${i + 1}次退让。是彻底断了念想。`).join("\n");
    const fShortNotIs = writeFixture("short-not-is-9.md", `${shortPad}${nineNotIs}\n`);
    const shortNotIsRes = runDetector(["--mode=short", "--json", "--fail-on=review_required", fShortNotIs]);
    assert.equal(shortNotIsRes.status, 1, "9 period not-is hits in ~11k short story should trigger review_required at 3*scale");

    // 7) Round 16: romance-cliche-tic (advisory only) catches greasy romance clusters and NEVER flags 轻笑/低笑
    const fGreasy = writeFixture("romance-greasy.md", [
      "祝衡眸色一暗，喉结轻滚，骨节分明的大手攥住她手腕抵在墙边。",
      "他声音低哑，满眼宠溺地笑道：“小女人，招惹了我还想跑？”",
      "她耳尖发烫，指节泛白，连呼吸都乱了节拍。",
    ]);
    const greasyRes = runDetector(["--mode=long", "--json", "--fail-on=review_required", fGreasy]);
    assert.equal(greasyRes.status, 0, "romance-cliche-tic must be advisory only");
    const romHits = greasyRes.json().findings.filter((f) => f.type === "romance-cliche-tic");
    assert.equal(romHits.length, 1, JSON.stringify(romHits));
    assert.equal(romHits[0].severity, "advisory");
    assert.equal(romHits[0].review, "semantic");

    const fCleanFemale = writeFixture("romance-clean-qingxiao.md", [
      "暴雨檐下，祝衡低笑一声，探身递出一把干毛巾：“上车，顺路。”",
      "舒禾轻笑，歪头戳穿他：“祝律住西郊，我住城东，哪门子顺路？”",
      "他握着方向盘顿了顿，又低笑一声，视线移向雨刮器：“上周那句不算。”",
      "舒禾忍不住轻笑出声，抬手接过毛巾，瞥见扶手箱里那枚修好的蓝釉胸针。",
    ]);
    assert.equal(
      runDetector(["--mode=long", "--json", fCleanFemale]).json().findings.filter((f) => f.type === "romance-cliche-tic").length,
      0,
      "high-craft female romance with frequent 轻笑/低笑 must have 0 romance-cliche-tic hits"
    );

    // 8) Round 21 + Campaign 4: voice-contrast covers 嗓音/语调/语气; zero-width stripped; trailer 1k mid-text no FP;
    //    single high-risk greasy cliché advisory; 哐啷 onomatopoeia exempt
    const fVoiceVariants = writeFixture("voice-contrast-variants.md", [
      "她抬眼看着众人，嗓音不高，却每个字都砸在实处。",
      "男人靠在椅背上，语调不大，但满屋瞬间安静下来。",
      "他语气不高，却让满座瞬间噤声。",
    ]);
    const voiceRes = runDetector(["--mode=long", "--json", fVoiceVariants]);
    const voiceHits = voiceRes.json().findings.filter((f) => f.type === "voice-contrast");
    assert.equal(voiceHits.length, 3, JSON.stringify(voiceHits));
    assert.ok(voiceHits.every((f) => f.severity === "review_required"));

    const fSingleYuqi = writeFixture("voice-single-yuqi.md", [
      "他语气不高，却把账本拍在了桌上。",
    ]);
    const yuqiHits = runDetector(["--mode=long", "--json", fSingleYuqi]).json().findings.filter((f) => f.type === "voice-contrast");
    assert.equal(yuqiHits.length, 1);
    assert.equal(yuqiHits[0].severity, "advisory");

    const fZwsp = writeFixture("zwsp-not-is.md", [
      "这不\u200b是意外，而是蓄谋已久的陷阱。",
      "这不\u200c是巧合，而是早有预谋的算计。",
      "这不\u200d是退让，而是反击的开始。",
    ]);
    const zwspHits = runDetector(["--mode=long", "--json", fZwsp]).json().findings.filter((f) => f.type === "not-is-comparison");
    assert.equal(zwspHits.length, 3, JSON.stringify(zwspHits));

    const fMidTrailer1k = writeFixture("mid-trailer-1k.md", [
      ...Array.from({ length: 8 }, () => "院子里的煤炉烧得正旺，他把账簿一页页翻过去，记下每一笔差额。"),
      "没人知道他口袋里还攥着那张退回来的汇款单。",
      ...Array.from({ length: 10 }, () => "门外飘起细雪，他锁好抽屉，起身替母亲把堂屋窗栓插紧，顺手端来热茶。"),
    ]);
    const midTrailerHits = runDetector(["--mode=long", "--json", fMidTrailer1k]).json().findings.filter((f) => f.type === "trailer-ending");
    assert.equal(midTrailerHits.length, 0, `mid-text 没人知道 in ~600c draft should not trigger trailer-ending: ${JSON.stringify(midTrailerHits)}`);

    const fSingleHighRisk = writeFixture("single-high-risk-cliche.md", [
      "她推开木门，听见对方开口时心跳漏了一拍，却还是把合同推过去。",
      "他眼底掠过一丝难以察觉的心疼，终究什么也没说。",
    ]);
    const hrRes = runDetector(["--mode=long", "--json", "--fail-on=review_required", fSingleHighRisk]);
    assert.equal(hrRes.status, 0, "single high-risk romance cliché must stay advisory");
    assert.ok(hrRes.json().findings.some((f) => f.type === "romance-cliche-tic" && f.severity === "advisory"));

    const fKuanglang = writeFixture("kuanglang-onomatopoeia.md", [
      "铁门哐啷——一声撞开，屋里四个人同时转过头来，只听“哐啷”一声铁链砸在青砖上。",
    ]);
    const klFindings = runDetector(["--mode=long", "--json", fKuanglang]).json().findings;
    assert.equal(klFindings.filter((f) => f.type === "em-dash" || f.type === "quote-emphasis-tic").length, 0, JSON.stringify(klFindings));

    // 9) Wave 5 Track 5C-Core: 微不可察 >=2 cluster, voice-contrast 很淡, cross-sentence 没有…只有…, staccato-paragraph-tic
    const fWei1 = writeFixture("wei-single.md", [
      "他听完汇报，微不可察地点了点头，随即把账本合上递回柜台。",
    ]);
    assert.equal(
      runDetector(["--mode=long", "--json", fWei1]).json().findings.filter((f) => f.type === "romance-cliche-tic").length,
      0,
      "single standalone 微不可察 must not trigger romance-cliche-tic"
    );
    const fWei2 = writeFixture("wei-cluster.md", [
      "他眉梢微不可察地一动，合上了账本。",
      "她嘴角也微不可察地挑了一下，没再接话。",
    ]);
    const wei2Hits = runDetector(["--mode=long", "--json", fWei2]).json().findings.filter((f) => f.type === "romance-cliche-tic");
    assert.equal(wei2Hits.length, 1, "2+ 微不可察 in same chapter should trigger romance-cliche-tic advisory");
    assert.equal(wei2Hits[0].severity, "advisory");

    const fVoiceDan = writeFixture("voice-contrast-hendan.md", [
      "他语气很淡，却让满屋瞬间安静下来。",
      "她声音很淡，但每个字都砸在众人耳膜上。",
    ]);
    const vdHits = runDetector(["--mode=long", "--json", fVoiceDan]).json().findings.filter((f) => f.type === "voice-contrast");
    assert.equal(vdHits.length, 2, JSON.stringify(vdHits));
    assert.ok(vdHits.every((f) => f.severity === "review_required"));

    const fCrossMeiyou = writeFixture("cross-meiyou-zhiyou.md", [
      "没有皇帝，没有总统。",
      "只有一位老人坐在空椅前。",
      "没有退路。也没有援军。只有头顶那盏冷灯。",
      "没有掌声。",
      "也没有哭声。",
      "只有门外刮过一阵冷风。",
    ]);
    const cmRes = runDetector(["--mode=long", "--json", "--fail-on=review_required", fCrossMeiyou]);
    assert.equal(cmRes.status, 0, "cross-sentence 没有…只有… must stay advisory");
    const cmHits = cmRes.json().findings.filter((f) => f.type === "formulaic-parallelism");
    assert.equal(cmHits.length, 3, JSON.stringify(cmHits));

    const fStaccato = writeFixture(
      "staccato-telegraph.md",
      [
        ...Array.from({ length: 16 }, (_, i) => `第${i + 1}步上石阶，冷风过。`),
        ...Array.from({ length: 12 }, (_, i) => `“第${i + 1}排把东西收拾好立刻撤出去！”他喊道。`),
      ]
    );
    const stRes = runDetector(["--mode=long", "--json", "--fail-on=review_required", fStaccato]);
    assert.equal(stRes.status, 0, "staccato-paragraph-tic must stay advisory");
    const stHits = stRes.json().findings.filter((f) => f.type === "staccato-paragraph-tic");
    assert.equal(stHits.length, 1, JSON.stringify(stHits));
    assert.equal(stHits[0].severity, "advisory");
    assert.equal(stHits[0].review, "semantic");

    // 11-12 char fast vertical-screen beats must NOT trigger staccato-paragraph-tic after <=10 calibration
    const fFastBeats = writeFixture(
      "staccato-fast-beats-ok.md",
      Array.from({ length: 20 }, (_, i) => `第${i + 1}步踏上石阶，冷风刮过。`)
    );
    assert.equal(
      runDetector(["--mode=long", "--json", fFastBeats]).json().findings.filter((f) => f.type === "staccato-paragraph-tic").length,
      0,
      "11-char vertical-screen short beats must stay silent"
    );

    const fNormalMobile = writeFixture(
      "staccato-normal-mobile.md",
      Array.from({ length: 20 }, (_, i) => `第${i + 1}天清晨他推开院门，顺手把水桶提回井台旁边放稳。`)
    );
    assert.equal(
      runDetector(["--mode=long", "--json", fNormalMobile]).json().findings.filter((f) => f.type === "staccato-paragraph-tic").length,
      0
    );

    // 10) Wave 7 Track 7D: JSON echoes fail_on, and literal monster 拆吞入腹 is exempt from romance-cliche-tic
    const rDefaultJson = runDetector(["--mode=long", "--json", fNormalMobile]);
    assert.equal(rDefaultJson.json().fail_on, "all");
    const rRevJson = runDetector(["--mode=long", "--json", "--fail-on=review_required", fNormalMobile]);
    assert.equal(rRevJson.json().fail_on, "review_required");
    const rSpaceFailOn = runDetector(["--mode", "long", "--json", "--fail-on", "review_required", fNormalMobile]);
    assert.equal(rSpaceFailOn.status, 0);
    assert.equal(rSpaceFailOn.json().fail_on, "review_required");

    const fMonsterDevour = writeFixture("monster-devour.md", [
      "城墙外那头三米高的异兽张开血口，恨不得将防线后的铁皮车整辆拆吞入腹。",
    ]);
    assert.equal(
      runDetector(["--mode=long", "--json", fMonsterDevour]).json().findings.filter((f) => f.type === "romance-cliche-tic").length,
      0,
      "apocalypse/monster literal 拆吞入腹 must not trigger romance-cliche-tic"
    );
    const fRomanceDevour = writeFixture("romance-devour.md", [
      "他目光炙热地盯着她发红的唇瓣，恨不得立刻将怀里人拆吞入腹。",
    ]);
    assert.equal(
      runDetector(["--mode=long", "--json", fRomanceDevour]).json().findings.filter((f) => f.type === "romance-cliche-tic").length,
      1,
      "romance context 拆吞入腹 must still trigger romance-cliche-tic"
    );

    // 11) R093: short-plastic-reaction-tic (--mode=short advisory when >=2 plastic reaction clichés appear)
    const fShortPlastic = writeFixture("short-plastic-reaction.md", [
      "裴仲言攥紧拳头，眼底闪过一丝阴狠。",
      "听见地窖两字，他瞳孔猛地一缩，脚步顿在石阶上。",
      "严氏站在廊下，气得浑身发抖。",
      "满堂顿时陷入死一般的寂静。",
    ]);
    const spRes = runDetector(["--mode=short", "--json", "--fail-on=review_required", fShortPlastic]);
    assert.equal(spRes.status, 0, "short-plastic-reaction-tic must be advisory only");
    const spHits = spRes.json().findings.filter((f) => f.type === "short-plastic-reaction-tic");
    assert.equal(spHits.length, 1, JSON.stringify(spHits));
    assert.equal(spHits[0].severity, "advisory");
    assert.equal(spHits[0].review, "semantic");
    assert.ok(spHits[0].excerpt.includes("眼底闪过一丝") && spHits[0].excerpt.includes("瞳孔猛地一缩"));

    const fShortPlasticBl = writeFixture("short-plastic-bl.md", [
      "下午测试结束，他握单杠的指节微微泛白。",
      "凑近那一刻，他喉结猛地一滚，低头吻住我后颈。",
      "听见门外脚步声，他瞳孔骤缩，转身堵住门缝。",
      "走廊瞬间陷入死一般的寂静。",
    ]);
    const spBlHits = runDetector(["--mode=short", "--json", fShortPlasticBl])
      .json()
      .findings.filter((f) => f.type === "short-plastic-reaction-tic");
    assert.equal(spBlHits.length, 1, JSON.stringify(spBlHits));

    // 13) PR 2 corpus calibration (1,510 real docs): 女人，你 boundary, short-plastic scaling/density,
    //     exclamation 15/k long, metaphor 好像 exclusion, quote-emphasis density gate,
    //     formulaic-parallelism 缺/需要, short not-is/voice/parade floor, dialectic-hedging-tic, --summary
    const fNvrenFp = writeFixture("nvren-fp-clean.md", [
      "别人都说女人何苦为难女人，你倒好！",
      "“你这个不要脸的女人，你胡说什么！”",
      "“我是女人，你们该让着我！”",
      "一个流过产的老女人，你猜你在顾总的心里占几分。",
    ]);
    assert.equal(
      runDetector(["--mode=short", "--json", fNvrenFp]).json().findings.filter((f) => f.type === "romance-cliche-tic").length,
      0,
      "non-paternal 女人，你 and 女人，你们 must have 0 romance-cliche-tic hits"
    );
    const fNvrenTp = writeFixture("nvren-tp-hit.md", [
      "他深情款款地对我说：“女人，你是我的救赎。”",
    ]);
    const nvTpHits = runDetector(["--mode=short", "--json", fNvrenTp]).json().findings.filter((f) => f.type === "romance-cliche-tic");
    assert.equal(nvTpHits.length, 1, "genuine paternal 女人，你 at quote start must trigger romance-cliche-tic");

    // Sparse short-plastic-reaction-tic in ~10k short story stays silent (<0.6/k & <2*scale)
    const sparseShortPlasticPad = "她翻开台账核对每一笔回款，窗外梧桐叶被风吹得沙沙作响，楼下早点铺飘来豆浆香味。\n".repeat(250);
    const fShortPlasticSparse = writeFixture("short-plastic-sparse.md", [
      sparseShortPlasticPad,
      "严氏站在廊下，气得浑身发抖。",
      "听见地窖两字，他瞳孔猛地一缩。",
      "满堂顿时陷入死一般的寂静。",
    ]);
    assert.equal(
      runDetector(["--mode=short", "--json", fShortPlasticSparse]).json().findings.filter((f) => f.type === "short-plastic-reaction-tic").length,
      0,
      "3 sparse plastic reactions across ~10k short story must stay silent"
    );

    // Long exclamation narration 12-14/k (male hot-blooded prose) stays silent (<15/k)
    const fExclMale13 = writeFixture("exclamation-male-13pk.md", [
      ...Array.from({ length: 12 }, (_, i) => `第${i + 1}招刚劈开灰雾，那头紫僵便嚎叫着撞碎了院墙，周围几个队员齐刷刷倒退半步，连呼吸都卡在嗓子眼里，谁也没料到一阶竟能硬抗下来！`),
      ...Array.from({ length: 12 }, (_, i) => `第${i + 1}段记下战利品清点与阵型轮换，他擦净刀口血迹把符纸重新折好塞进内袋，盯着远处山脊盘算下一轮撤退路线。`),
    ]);
    assert.equal(
      runDetector(["--mode=long", "--json", fExclMale13]).json().findings.filter((f) => f.type === "exclamation-density-tic").length,
      0,
      "long-mode male narration exclamation ~11/k (<15/k) must stay silent"
    );

    // Speculative adverb 好像 must not trigger metaphor-density-tic
    const fHaoxiang = writeFixture("metaphor-haoxiang-clean.md", [
      "可是好像是因为我做错了事，她们好像都忘了去年的约定。",
      "屋里好像没人，门锁好像也没坏，桌上的茶杯好像刚洗过。",
      "他好像还没收到消息，电话好像打不通，时间好像也来不及了。",
    ]);
    assert.equal(
      runDetector(["--mode=long", "--json", fHaoxiang]).json().findings.filter((f) => f.type === "metaphor-density-tic").length,
      0,
      "speculative adverb 好像 must not count toward metaphor-density-tic"
    );

    // formulaic-parallelism excludes 缺 and 需要
    const fParClean = writeFixture("parallelism-que-xuyao.md", [
      "家里不缺你吃，不缺你穿，你还有什么不满意的。",
      "我不需要你为我付出，不需要你的道歉。",
    ]);
    assert.equal(
      runDetector(["--mode=short", "--json", fParClean]).json().findings.filter((f) => f.type === "formulaic-parallelism").length,
      0,
      "不缺…不缺… and 不需要…不需要… must be excluded from formulaic-parallelism"
    );

    // Short-mode single/pair not-is, single voice-contrast, single negation-parade stay silent
    const fShortSingleRhet = writeFixture("short-single-rhetoric-clean.md", [
      "他不是心软，而是怕曝光。",
      "那不是巧合，而是设局。",
      "她声音不大，却让满屋瞬间静了下来。",
      "没有一句抱怨，没有一句委屈，她把钥匙放回桌面转身出门。",
    ]);
    const shortSingleFindings = runDetector(["--mode=short", "--json", fShortSingleRhet]).json().findings;
    assert.equal(
      shortSingleFindings.filter((f) => ["not-is-comparison", "voice-contrast", "negation-parade"].includes(f.type)).length,
      0,
      `short-mode <3 not-is and single voice/parade must stay silent: ${JSON.stringify(shortSingleFindings)}`
    );

    // quote-emphasis-tic sparse over ~10k chars (<1.5/k) stays silent
    const fQeSparse = writeFixture("short-qe-sparse.md", [
      sparseShortPlasticPad,
      "他是被请来“把关”的。这段“反转”很快传开。那张“婚书”被压在底下。他的“体面”碎了。",
      "这个“局”布了三年。那笔“彩礼”是借的。那份“协议”公证过。他口中的“真爱”跑了。",
    ]);
    assert.equal(
      runDetector(["--mode=short", "--json", fQeSparse]).json().findings.filter((f) => f.type === "quote-emphasis-tic").length,
      0,
      "8 quote-emphasis hits across ~10k chars (<1.5/k) must stay silent"
    );

    // dialectic-hedging-tic positive (>=2 hits of any kind) and single-hit negatives
    const fDialecticStrong = writeFixture("dialectic-strong.md", [
      "换言之，他根本没打算履行这份口头协议。",
      "某种程度上，这份沉默就是他的回答。",
    ]);
    const dStrong = runDetector(["--mode=long", "--json", "--fail-on=review_required", fDialecticStrong]);
    assert.equal(dStrong.status, 0, "dialectic-hedging-tic must stay advisory");
    assert.equal(dStrong.json().findings.filter((f) => f.type === "dialectic-hedging-tic").length, 1);

    const fDialecticPair2 = writeFixture("dialectic-pair2.md", [
      "与其说他在愤怒，不如说他在掩饰心虚。",
      "一方面她不想撕破脸，另一方面又不能任人拿捏。",
    ]);
    assert.equal(
      runDetector(["--mode=long", "--json", fDialecticPair2]).json().findings.filter((f) => f.type === "dialectic-hedging-tic").length,
      1,
      "2+ dialectic pairs must trigger dialectic-hedging-tic"
    );

    const fDialecticPair1 = writeFixture("dialectic-pair1-clean.md", [
      "与其说他在发火，不如说是在虚张声势。",
    ]);
    assert.equal(
      runDetector(["--mode=long", "--json", fDialecticPair1]).json().findings.filter((f) => f.type === "dialectic-hedging-tic").length,
      0,
      "single 与其说…不如说… must stay silent"
    );

    const fDialecticStrong1 = writeFixture("dialectic-strong1-clean.md", [
      "她把账本合上。",
      "在某种程度上，这个家早就散了。",
      "她起身去厨房烧水。",
    ]);
    assert.equal(
      runDetector(["--mode=long", "--json", fDialecticStrong1]).json().findings.filter((f) => f.type === "dialectic-hedging-tic").length,
      0,
      "single isolated 某种程度上 in narration must stay silent"
    );

    // --summary prints one compact summary line and exits 0 even with findings
    const rSum = runDetector(["--summary", "--mode=long", fDialecticStrong]);
    assert.equal(rSum.status, 0, "--summary must exit 0");
    assert.match(rSum.stdout.trim(), /^summary: total=1 blocking=0 review_required=0 advisory=1 \(dialectic-hedging-tic:1\)$/);

    // Single hit, quoted dialogue, or long mode must NOT emit short-plastic-reaction-tic
    const fShortPlastic1 = writeFixture("short-plastic-one.md", [
      "他眼底闪过一丝算计，转手把契书折好放回袖里。",
      "“你气得浑身发抖的样子真难看，瞳孔骤缩吓着谁呢？”他冷笑。",
    ]);
    assert.equal(
      runDetector(["--mode=short", "--json", fShortPlastic1])
        .json()
        .findings.filter((f) => f.type === "short-plastic-reaction-tic").length,
      0,
      "single narration hit + quoted clichés must stay silent in short-plastic-reaction-tic"
    );
    assert.equal(
      runDetector(["--mode=long", "--json", fShortPlastic])
        .json()
        .findings.filter((f) => f.type === "short-plastic-reaction-tic").length,
      0,
      "long mode must not emit short-plastic-reaction-tic"
    );

    // 12) WS4: idle-prop-decoration-tic & calibrated dry-narration branch of low-connective-density-tic
    const fIdleProps = writeFixture("ws4-idle-props.md", [
      "茶水间玻璃幕墙映着楼下车流，咖啡机发出低沉嗡鸣，台上摆着两只骨瓷杯。",
      "梁景行穿着深灰西装走进来，衬衫领口熨得一丝不苟，袖扣在冷白光下泛着微亮。",
      "他走到紫檀长桌边拉开太师椅坐下，抬手把鳄鱼皮公文包放到红木台面外侧。",
      "窗外秋雨淅淅沥沥敲在青砖墙沿，檐下石阶留着一圈水渍，屋里只剩钟摆轻响。",
      "许明棠把报价单推到桌心，指节落在纸角没挪开，目光停在对面腕表表盘上。",
      "廊下吸顶灯照着大理石地面，秘书端着青漆托盘停在门边，没人先开口打破安静。",
      "屋里空调外机在墙外低鸣，桌角黄铜镇纸压住半张旧单据，茶水渐渐凉透。",
      "沈助理弯腰拾起掉落折扇，顺手将文件夹摆齐，转身退到门廊外把门轻轻带严。",
      "桌边算盘珠子静静排在木框里，百叶窗缝隙透进灰白光线，照见地砖一道旧痕。",
      "楼下电梯门开了又合，走廊灯光照在黑漆门框上，会议室里依旧没人动弹。",
      "文件袋口封蜡裂开半道细纹，她抽出一页复印件推过去，指腹按住签字栏末端。",
      "墙上挂钟走过整点，杯口白雾散尽，两份合同并排摊在胡桃木台面中央。",
      "门外保洁推车碾过石砖走廊，茶水间百叶窗轻颤两下，桌面瓷盏映着窗外阴云。",
      "他合上钢笔盖帽放回西装内袋，伸手拉回牛皮椅背起身，迈步走出会议室大门。",
    ]);
    const idleRes = runDetector(["--mode=long", "--json", "--fail-on=review_required", fIdleProps]);
    assert.equal(idleRes.status, 0, "idle-prop-decoration-tic must stay advisory (never fail review_required)");
    const idleHits = idleRes.json().findings.filter((f) => f.type === "idle-prop-decoration-tic");
    assert.equal(idleHits.length, 1, JSON.stringify(idleHits));
    assert.equal(idleHits[0].severity, "advisory");
    assert.equal(idleHits[0].review, "semantic");
    assert.ok(idleHits[0].message.includes("关键道具和证物"));

    // Short mode must NOT trigger idle-prop-decoration-tic
    assert.equal(
      runDetector(["--mode=short", "--json", fIdleProps])
        .json()
        .findings.filter((f) => f.type === "idle-prop-decoration-tic").length,
      0
    );

    // Rich colloquial connectives with functional props must NOT trigger idle-prop-decoration-tic
    const fIdlePropsNatural = writeFixture("ws4-idle-props-natural.md", [
      "茶水间玻璃幕墙外面正下雨，不过她其实早就料到对方会拖延，所以干脆先泡了热茶等着。",
      "梁景行穿着深灰西装进来，虽然表面装得镇定，可是眼角那点焦躁偏偏瞒不过去，毕竟账目已经对不上。",
      "他拉开太师椅坐下，本来还想拿旧合同压人，好在她提前把原件拍了照，倒也一点不怕他耍赖。",
      "桌上有只骨瓷杯，但是她根本没碰，因为刚才秘书递茶时手抖得厉害，显然这间屋里早就有人通了气。",
      "窗外冷雨敲在青砖上，其实她心里明白今天这一步走出去便没回头路，可是既然已经算清了旧账，也就不再犹豫。",
      "她把红木托盘推到一旁，偏偏对方还装傻充愣，所以她干脆当场把流水单摊开，好在法务已经候在楼下。",
      "走廊冷白光照进来，虽然局势看着僵持，但是真正慌了神的人已经先沉不住气，竟然伸手想抢回原件。",
      "不过她反应更快，其实刚才坐下前就留了后手，所以这时候倒也从容，只等他亲口说出那个破绽。",
    ]);
    assert.equal(
      runDetector(["--mode=long", "--json", fIdlePropsNatural])
        .json()
        .findings.filter((f) => f.type === "idle-prop-decoration-tic").length,
      0,
      "high colloquial connectives must exempt natural prose from idle-prop-decoration-tic"
    );

    // Calibrated dry-narration branch of low-connective-density-tic (pure_narr_med>=28, conn/1k<=5.5, de/1k<=25)
    const fDryCamera = writeFixture("ws4-dry-camera-narration.md", [
      "林远推开院门跨过门槛，脚下青石沾满露水，东屋灯影映在门廊石柱外侧。",
      "掌柜合上账册放回抽屉，手指按住铜锁扣环，转头看向门口站定不动年轻伙计。",
      "灶房烟囱冒起灰白炊烟，挑水杂役拎着两只木桶穿过中庭，石阶溅起几串水星。",
      "管事走出库房关严木栓，顺手抄起竹签插进腰带，迈步朝前院石碑方向走去。",
      "门房老汉拉起铁链挂上铁钩，转身搬回条凳靠墙摆正，抬头望向巷口马车影子。",
      "二楼木窗推开半扇缝隙，伙计探身倒掉盆里残茶，水珠顺着瓦檐滴落院中石槽。",
      "林远走进外堂停在柜台三步前，伸手抽出怀中旧单据摊平在案面，双目直视掌柜。",
      "账房先生推开算盘取出毛笔，蘸墨在草纸记下三个数字，随后吹干纸面折成四方。",
      "外院车夫勒住缰绳跳下车辕，掀开麻布帘子搬出两口木箱，稳稳码在廊下石阶旁。",
      "管事接过单据扫视两遍，抬手叫来门边护院吩咐两句，护院点头转身大步迈出大门。",
      "后堂门帘晃动两下，东家负手步入前厅停在主位旁，环视满堂众人后坐上高背木椅。",
      "林远收起单据退后半步，侧身让开过道看向来人，厅内烛火在穿堂风里晃动不停。",
      "护院押着两个脚夫回到堂前，地上麻绳捆紧木箱四角，堂下众人各自退开两步站定。",
      "东家敲响桌面镇纸示意众人停手，俯身翻看账房递来折子，眉头拧成一道深沟。",
    ]);
    const dryRes = runDetector(["--mode=long", "--json", "--fail-on=review_required", fDryCamera]);
    assert.equal(dryRes.status, 0, "calibrated low-connective-density-tic must remain advisory");
    const dryHits = dryRes.json().findings.filter((f) => f.type === "low-connective-density-tic");
    assert.equal(dryHits.length, 1, JSON.stringify(dryHits));
    assert.equal(dryHits[0].severity, "advisory");
    assert.equal(dryHits[0].review, "semantic");
    assert.ok(dryHits[0].message.includes("剧本报幕体"));

    // Short mode must NOT trigger calibrated dry-narration branch
    assert.equal(
      runDetector(["--mode=short", "--json", fDryCamera])
        .json()
        .findings.filter((f) => f.type === "low-connective-density-tic").length,
      0
    );

    // 13) Round 6 live-combat FP fixes: 黑漆漆, 滴/滋啦——, attributive 没人知道怎么, everyday 喝了口茶/咬了口包子
    const fR6Fixes = writeFixture("round6-fp-fixes.md", [
      "门缝里黑漆漆一片，手电光扫过去只照见半截生锈铁门栓。",
      "他指尖捻起一点暗红粉末凑近细看，又指尖捻起案角碎纸片核对折痕，接着手指捻起一粒铜屑，末了指尖捻起灰烬放回证物袋。",
      "他坐下喝了口浓茶，又咬了口凉包子，接着抿了口温水，顺手剥了个橘子咽了口果汁，末了又喝了口热汤。",
      "仪器突然滴——！滴——！响起来，电线滋啦——！冒出蓝火花，门外刺啦——！一声铁皮擦过护栏。",
      "今晚零下二十八度，进服务区还得交一枚没人知道怎么弄的灰雾晶芯，这笔账怎么算都亏。",
    ]);
    const r6Findings = runDetector(["--mode=long", "--json", fR6Fixes]).json().findings;
    assert.equal(
      r6Findings.filter((f) =>
        ["idle-prop-decoration-tic", "micro-action-tic", "em-dash", "trailer-ending", "stock-reaction-tic"].includes(f.type)
      ).length,
      0,
      `Round 6/8 FP fixes failed: ${JSON.stringify(r6Findings)}`
    );

    // 14) Round 14B live-combat FP fix: natural-breathing narrative using spoken connectives (只是/倒是/反倒/索性/压根/硬是/只好) without textbook 因为/毕竟/所以 must NOT trigger low-connective-density-tic
    const fNaturalSpoken = writeFixture("round14b-natural-spoken-breathing.md", [
      "灵堂门外挤着七八个看热闹的旁支亲戚，只是没人敢先迈过门槛半步，倒是二房那个管家先探出脑袋张望。",
      "她压根没理会门外议论，索性把收据折成方块揣进兜里，反倒顺手拎起竹竿把门帘挑开一角。",
      "谢明轩原本算准她今早不敢进门，谁知她愣是踩着十点整撞开大门，只好硬着头皮给保镖使眼色。",
      "厅里两位叔伯本来还想装聋作哑，哪料灵柩盖板真掀了半尺，终究按捺不住站起身往后退开两步。",
      "她倒是沉得住气，哪怕四周目光全压过来也压根不退，硬是把尾款单拍在供桌角上，只等对方先松口。",
      "管事原本想拖到午时再报丧，谁料老宅门禁被人从里头反锁，只好压低声催促律师先拿印章出来。",
      "方佩兰本来藏在屏风后头听动静，反倒被满屋子檀香呛出声咳嗽，索性借口去倒茶悄悄往偏厅绕。",
      "众人原本还以为这单白事能悄悄压下去，谁知门外车灯一道接一道打进前院，愣是把整条巷子照亮。",
      "她压根懒得再跟这帮人绕弯子，只是伸手扣住桌沿敲了两下，倒要看看今天到底谁先签字结账。",
    ]);
    assert.equal(
      runDetector(["--mode=long", "--json", fNaturalSpoken])
        .json()
        .findings.filter((f) => f.type === "low-connective-density-tic").length,
      0,
      "natural spoken breathing without 因为/毕竟/所以 must not trigger low-connective-density-tic"
    );

    // 15) calm-simile: single advisory, >=2 review_required, scenery exemption, quote exemption, dedup
    const fCalmSingle = writeFixture("calm-simile-single.md", [
      "他放下杯子，平静得好像在讨论明天早饭吃什么。",
      "屋里没人敢接话。",
    ]);
    const csSingle = runDetector(["--mode=long", "--json", fCalmSingle])
      .json()
      .findings.filter((f) => f.type === "calm-simile");
    assert.equal(csSingle.length, 1, JSON.stringify(csSingle));
    assert.equal(csSingle[0].severity, "advisory");
    assert.equal(csSingle[0].review, "semantic");

    const fCalmDouble = writeFixture("calm-simile-double.md", [
      "他的声音平静得像是在动物园隔着玻璃看一只黑猩猩。",
      "江海喝了口水，神色平淡，好像刚从菜市场拎回一把芹菜。",
    ]);
    const csDoubleRes = runDetector(["--mode=long", "--json", "--fail-on=review_required", fCalmDouble]);
    assert.equal(csDoubleRes.status, 1);
    const csDouble = csDoubleRes.json().findings.filter((f) => f.type === "calm-simile");
    assert.equal(csDouble.length, 2, JSON.stringify(csDouble));
    assert.ok(csDouble.every((f) => f.severity === "review_required" && f.review === "mechanical"));

    const fCalmSafe = writeFixture("calm-simile-safe.md", [
      "潭水漆黑如墨，平静得像是一面黑色的镜子，没有一丝波纹。",
      "唯有那池暗红的水，平静得像块凝固的血玉，连一丝涟漪都没有。",
      "他说：“你现在平静得好像在讨论明天天气一样。”",
      "她回道：“他刚才也平静得像是在念一份清单。”",
    ]);
    assert.equal(
      runDetector(["--mode=long", "--json", fCalmSafe])
        .json()
        .findings.filter((f) => f.type === "calm-simile").length,
      0,
      "natural scenery water/lake descriptions and quoted dialogue must not trigger calm-simile"
    );
  });
});

test("calibration respects speculative phrases and counts each address once", () => {
  const file = writeFixture("context.md", [
    ...Array.from({ length: 12 }, (_, i) => `第${i + 1}次敲门，好像是楼下有人找。`),
    "他不可否认自己曾收过那封信。",
    "女人，你过来。",
  ]);
  const { findings } = runDetector(["--json", file]).json();
  assert.deepEqual(findings.filter((f) => ["metaphor-density-tic", "dialectic-hedging-tic"].includes(f.type)), []);
  assert.match(findings.find((f) => f.type === "romance-cliche-tic").message, /1 处/);
});

test("summary distinguishes unreadable input from a clean scan and honors explicit gates", () => {
  const file = writeFixture("gate.md", "换言之，他已经走了。\n某种程度上，她也不想留。");
  const missing = runDetector(["--summary", file, file + ".missing"]);
  assert.equal(missing.status, 2);
  assert.equal(missing.stdout, "");
  assert.match(missing.stderr, /unable to read/);
  assert.equal(runDetector(["--summary", "--fail-on=all", file]).status, 1);
  assert.equal(runDetector(["--summary", "--fail-on=review_required", file]).status, 0);
  assert.equal(runDetector(["--summary", "--json", file]).status, 2);
});

test("panel text cannot inflate romance density", () => {
  const file = writeFixture("romance-panel.md", "她关了手机。\n【甲：小女人】【乙：香香软软】【丙：小白兔】");
  assert.equal(runDetector(["--json", file]).json().findings.some((f) => f.type === "romance-cliche-tic"), false);
});

test("panel layout does not change exclamation, romance or dialectic findings", () => {
  const types = new Set(["exclamation-density-tic", "romance-cliche-tic", "dialectic-hedging-tic"]);
  const panel = ["【系统提示", "女人，你先等等！小白兔！香香软软！",
    "不可否认的是！" + "换言之！".repeat(35), "】"];
  for (const separator of ["", "\n", "\r\n"]) {
    const file = writeFixture("closed-panel.md", "她关了手机。\n" + panel.join(separator) + "\n她收好了钥匙。\n");
    const { findings } = runDetector(["--json", file]).json();
    assert.deepEqual(findings.filter((f) => types.has(f.type)), []);
  }
});

test("panel masking preserves following text, whitelist and structural boundaries", () => {
  const lines = [
    "【播报",
    "换言之，车已经来了。",
    "】女人，你过来。",
    "【漏写了收尾",
    "换言之，他已经走了。",
    "【下一条播报：换言之，已经到了。】",
    "【另一个未闭合的播报",
    "## 第二节",
    "换言之，他并未答应。",
    "】",
    "【仍未闭合",
    "```text",
    "】",
    "```",
    "某种程度上，他还在试探。",
  ];
  fs.mkdirSync(path.join(tmpDir, "panel-boundaries"));
  const file = writeFixture("panel-boundaries/正文.md", lines.join("\n"));
  fs.writeFileSync(path.join(path.dirname(file), ".deslop-whitelist"), "某种程度上\n");
  const { findings } = runDetector(["--json", file]).json();
  assert.equal(findings.find((f) => f.type === "romance-cliche-tic").line, 3);
  const dialectic = findings.find((f) => f.type === "dialectic-hedging-tic");
  assert.equal(dialectic.line, 5);
  assert.match(dialectic.message, /2 处/);
});

test("explicit short mode applies short-story thresholds to standalone and renamed manuscripts", () => {
  const lines = [
    "他不是心软，而是怕曝光。",
    "那不是巧合，而是有人设局。",
    "门口站的不是她弟弟，而是她父亲。",
  ];
  for (const name of ["正文.md", "参赛稿.txt"]) {
    const file = writeFixture(name, lines);
    assert.equal(runDetector(["--mode=auto", "--fail-on=review_required", file]).status, 1);
    assert.equal(runDetector(["--mode=short", "--fail-on=review_required", file]).status, 0);
  }
});

test("literal brackets in separate dialogue cannot mask intervening narration", () => {
  const file = writeFixture("literal-brackets.md", [
    "她给孩子比划着：“这是左括号【。”",
    "换言之，他根本没打算履行这份口头协议。",
    "他又说：“这是右括号】。”",
    "某种程度上，他早就想好了退路。",
  ]);
  const { findings } = runDetector(["--json", file]).json();
  assert.equal(findings.find((f) => f.type === "dialectic-hedging-tic")?.line, 2);
});

test("nested panel masks the outer text only when the outer pair closes", () => {
  for (const join of ["", "\n"]) {
    const file = writeFixture("nested-panel.md", [
      ["【改名提示：“小女人”角色错误，当前", "【未登记】", "】"].join(join),
      "【漏写了收尾，换言之，正文仍须检查。【内层：换言之，已关闭。】",
      "某种程度上，他还没想好。",
    ]);
    const { findings } = runDetector(["--json", file]).json();
    assert.equal(findings.some((f) => f.type === "romance-cliche-tic"), false);
    assert.match(findings.find((f) => f.type === "dialectic-hedging-tic").message, /2 处/);
  }
});

test("a stray 【 cannot pair with a 】 dozens of lines later and hide the prose between", () => {
  const filler = Array.from({ length: 45 }, (_, i) => `第${i + 1}天，她照常去码头卸货，傍晚才回家。`);
  const file = writeFixture("stray-bracket.md", [
    "她在本子上记下一个【。",
    "换言之，他根本没打算还钱。",
    ...filler,
    "某种程度上，她早就不指望了。",
    "账本最后一页写着】。",
  ]);
  const dialectic = runDetector(["--json", file]).json().findings.find((f) => f.type === "dialectic-hedging-tic");
  assert.equal(dialectic?.line, 2);
  assert.match(dialectic.message, /2 处/);

  const letter = writeFixture("long-letter-panel.md", [
    "【阿姐：",
    "换言之，钱我已经还清了。",
    ...filler.slice(0, 20),
    "某种程度上，我也算出息了。】",
    "她把信折好。",
  ]);
  assert.equal(
    runDetector(["--json", letter]).json().findings.some((f) => f.type === "dialectic-hedging-tic"),
    false,
    "a 23-line letter panel stays masked"
  );
});

test("panel masking stays linear on 200k chars with no closing bracket", () => {
  const body = Array.from({ length: 10000 }, (_, i) => `【第${i}条记录还没写完，换言之他还在等。`).join("\n");
  const file = writeFixture("unclosed-200k.md", body);
  const started = Date.now();
  const result = runDetector(["--json", file]);
  assert.ok(Date.now() - started < 10000, "detector must finish 200k unclosed-panel input quickly");
  assert.ok(result.json().findings.some((f) => f.type === "dialectic-hedging-tic"));
});

test("long/short profile split: 题材与大纲.md auto-mode, short headings, trailer window, and recall thresholds", () => {
  // 1) resolveMode recognizes 题材与大纲.md alongside 设定.md / 小节大纲.md
  const shortProjDir = path.join(tmpDir, "short-with-ticai-outline");
  fs.mkdirSync(shortProjDir, { recursive: true });
  fs.writeFileSync(path.join(shortProjDir, "题材与大纲.md"), "# 题材\n- 题材：追妻火葬场\n", "utf8");
  const shortBody = path.join(shortProjDir, "正文.md");
  fs.writeFileSync(
    shortBody,
    [
      "###导语",
      "婚礼当天他当众把离婚协议摔在我脸上。",
      "###第1章",
      "她走到门口停下脚步，转身看着客厅里所有亲戚，语气平静得没有一丝波澜，把那份签好字的股权转让协议一页一页摊开放在了茶几最中间的位置上，让在座每一个人都清清楚楚看见了签名栏上那一串鲜红刺眼的指印和公证处盖下的钢印章。",
    ].join("\n"),
    "utf8"
  );
  const autoShortFindings = runDetector(["--mode=auto", "--json", shortBody]).json().findings;
  assert.ok(
    autoShortFindings.some((f) => f.type === "long-paragraph"),
    "正文.md paired with 题材与大纲.md must auto-resolve to short mode (100-char limit)"
  );

  // 2) Short-form trailer-ending uses short wording (no 章尾/下一章) & 8-line/350-char mobile window catches line -6
  const mobilePad = Array.from({ length: 40 }, (_, i) => `第${i + 1}拍他拎着帆布包穿过菜场，顺手买了两斤排骨带回家。`);
  const fTrailerWindow = writeFixture("trailer-window-8lines.md", [
    ...mobilePad,
    "没人知道，这场风波才刚刚开始。",
    "她合上门。",
    "楼道灯灭了。",
    "风灌进窗缝。",
    "雨点敲在铁皮上。",
    "夜还长着。",
  ]);
  const longTrailer = runDetector(["--mode=long", "--json", fTrailerWindow]).json().findings.filter((f) => f.type === "trailer-ending");
  assert.equal(longTrailer.length, 2, `8-line/350-char window must catch trailer-ending 6 short lines before end: ${JSON.stringify(longTrailer)}`);
  const shortTrailer = runDetector(["--mode=short", "--json", fTrailerWindow]).json().findings.filter((f) => f.type === "trailer-ending");
  const clicheMsg = shortTrailer.find((f) => f.excerpt.includes("才刚刚开始"))?.message || "";
  assert.ok(!clicheMsg.includes("下一章"), `short trailer message must not mention 下一章: ${clicheMsg}`);

  // 3) #hashtag# is NOT swallowed as structural heading while ###第1章 and bare 1-60 are structural
  const fHashtag = writeFixture("hashtag-vs-structural.md", [
    "###导语",
    "###第1章",
    "1",
    "#总裁夫人当众撕婚书#",
    "他不是心软，而是怕曝光。",
    "那不是巧合，而是设局。",
    "门口站的不是她弟弟，而是她父亲。",
  ]);
  const hashFindings = runDetector(["--mode=long", "--json", fHashtag]).json().findings;
  assert.ok(hashFindings.some((f) => f.type === "not-is-comparison"));

  // 4) Short ellipsis catches 6 hits & 3.5/k while long stays silent at 7 hits & 4.5/k
  const fEllipsis = writeFixture("ellipsis-short-vs-long.md", [
    ...Array.from({ length: 7 }, (_, i) => `第${i + 1}段她站在窗边……反复核对那张泛黄的旧收据和抽屉里压着的存折，心里把前后三年的账目全都重新算了一遍，越算越觉得不对劲，手里的圆珠笔也在纸背上划出了深深的折痕，始终拿不定主意要不要现在就把真相捅到老太太面前去说个明白。`),
    ...Array.from({ length: 4 }, (_, i) => `第${i + 8}段屋外的雨渐渐停了，走廊上传来护士推车经过的轱辘声，她顺手把窗帘拉严实，转身把手机调成静音放进口袋里，打算等天亮以后再去银行柜台查一查流水明细。`),
  ]);
  assert.equal(
    runDetector(["--mode=short", "--json", fEllipsis]).json().findings.filter((f) => f.type === "ellipsis-density-tic").length,
    1,
    "short mode must catch 7 narration ellipses at ~4.5/k (>=6 & >=3.5/k)"
  );
  assert.equal(
    runDetector(["--mode=long", "--json", fEllipsis]).json().findings.filter((f) => f.type === "ellipsis-density-tic").length,
    0,
    "long mode must keep 10 & 6.0/k threshold so 7 hits at ~4.5/k stay silent"
  );

  // 5) Long em-dash review_required triggers at 8 hits & >=2.5/k (restored from #543/#584 audit)
  const fEmDash8 = writeFixture("long-emdash-8hits.md", [
    ...Array.from({ length: 8 }, (_, i) => `第${i + 1}步他推开铁门——里面只有一张空桌，墙上挂着发黄的旧值班表和半截生锈的挂钩，灰尘在午后的斜光里慢慢往下落，走廊尽头传来一阵拖沓的脚步声，听不出是保安还是隔壁仓库的搬运工。`),
  ]);
  const em8 = runDetector(["--mode=long", "--json", fEmDash8]).json().findings.filter((f) => f.type === "em-dash");
  assert.equal(em8.length, 1);
  assert.equal(em8[0].severity, "review_required", `long mode 8 narration em-dashes at >2.5/k must be review_required: ${JSON.stringify(em8)}`);

  // 6) 微不可察 >=2 stays caught in 10k-char short stories
  const pad10k = "她翻开台账核对每一笔回款，窗外梧桐叶被风吹得沙沙作响，楼下早点铺飘来豆浆香味。\n".repeat(250);
  const fWeibu = writeFixture("short-weibu-2hits.md", [
    pad10k,
    "他眉梢微不可察地动了一下。",
    "她指尖微不可察地顿了半秒。",
  ]);
  assert.equal(
    runDetector(["--mode=short", "--json", fWeibu]).json().findings.filter((f) => f.type === "romance-cliche-tic").length,
    1,
    "2 微不可察 hits in a 10k short story must still trigger romance-cliche-tic"
  );
});
