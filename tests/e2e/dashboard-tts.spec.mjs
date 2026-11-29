import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { basename, resolve } from "node:path";
import { expect, test } from "@playwright/test";

function audioFixture() {
  const bytes = Buffer.alloc(44 + 8_000 * 2 * 20);
  bytes.write("RIFF");
  bytes.writeUInt32LE(bytes.length - 8, 4);
  bytes.write("WAVEfmt ", 8);
  bytes.writeUInt32LE(16, 16);
  bytes.writeUInt16LE(1, 20);
  bytes.writeUInt16LE(1, 22);
  bytes.writeUInt32LE(8_000, 24);
  bytes.writeUInt32LE(16_000, 28);
  bytes.writeUInt16LE(2, 32);
  bytes.writeUInt16LE(16, 34);
  bytes.write("data", 36);
  bytes.writeUInt32LE(bytes.length - 44, 40);
  return bytes;
}

test("@mobile 正文可朗读、暂停、调速和拖动进度，切章继续", async ({ page, request }) => {
  const { workspace } = await (await request.get("/api/workspace")).json();
  const book = await mkdtemp(resolve(workspace.path, "朗读测试-"));
  const chapter = `${basename(book)}/正文/第1章.md`;
  const requests = [];
  try {
    await mkdir(resolve(book, "正文"));
    await writeFile(resolve(book, "正文", "第1章.md"), "# 第1章 油驳来客\n开始朗读。");
    await writeFile(resolve(book, "正文", "第2章.md"), "接下来的正文。");
    await mkdir(resolve(book, "大纲"));
    await writeFile(resolve(book, "大纲", "总纲.md"), "大纲。");
    await page.route("**/api/tts?format=timings", async (route) => {
      await route.fulfill({ json: { text: "第1章 油驳来客\n开始朗读。", cues: [
        { start: 0, end: 2, text: "第1章 油驳来客" },
        { start: 3, end: 7, text: "开始朗读。" },
      ] } });
    });
    await page.route("**/api/tts", async (route) => {
      requests.push(route.request().postDataJSON());
      await route.fulfill({ contentType: "audio/wav", body: audioFixture() });
    });
    await page.goto(`/?${new URLSearchParams({ file: chapter })}`);
    await expect(page.locator("#editorTitle")).toHaveText("第1章.md");
    expect(requests).toEqual([]);
    await page.getByRole("button", { name: "朗读正文" }).click();
    await page.getByRole("button", { name: "暂停" }).click();
    await page.locator("#speechSettings > summary").click();
    await page.getByLabel("语速").selectOption("1.5");
    await page.locator("#speechSettings > summary").click();
    await page.getByRole("slider", { name: "播放进度" }).fill("4");
    const audio = page.locator("#speechAudio");
    await expect.poll(() => audio.evaluate((element) => [element.paused, element.playbackRate, element.currentTime]))
      .toEqual([true, 1.5, 4]);
    const highlight = () => page.locator("#speechHighlight").evaluate((element) =>
      element.hidden ? undefined : element.dataset.character
    );
    await expect.poll(highlight).toBe("始");
    await page.getByRole("slider", { name: "播放进度" }).fill("5");
    await expect.poll(highlight).toBe("朗");
    const position = await page.locator("#speechPlayer").evaluate((element) => getComputedStyle(element).position);
    expect(position).toBe("fixed");
    expect(requests).toEqual([{ path: chapter, expectedVersion: expect.stringMatching(/^[a-f0-9]{64}$/), voice: "zh-CN-YunxiNeural" }]);

    await page.getByRole("button", { name: "播放", exact: true }).click();
    await expect.poll(() => audio.evaluate((element) => element.paused)).toBe(false);
    await page.getByRole("link", { name: "下一章正文" }).click();
    await expect(page.locator("#editorTitle")).toHaveText("第2章.md");
    const player = page.getByRole("group", { name: "正文播放器" });
    await expect(player).toBeVisible();
    await expect(player).toContainText("第1章 油驳来客");
    await expect.poll(() => audio.evaluate((element) => element.paused)).toBe(false);
    const back = page.locator("#mobileBackButton");
    if (await back.isVisible()) await back.click();
    const outline = page.locator(`.file-row[data-path='${basename(book)}/大纲/总纲.md']`);
    await page.locator(`details[data-path="${basename(book)}/大纲"] > summary`).click();
    await outline.click();
    await expect(page.locator("#editorTitle")).toHaveText("总纲.md");
    await expect(player).toContainText("第1章 油驳来客");
    await expect.poll(() => audio.evaluate((element) => element.paused)).toBe(false);
    expect(requests).toHaveLength(1);

    await expect.poll(highlight).toBeUndefined();
    await page.locator("#speechSettings > summary").click();
    await page.getByLabel("音色").selectOption("zh-CN-XiaoxiaoNeural");
    await expect.poll(() => requests.length).toBe(2);
    expect(requests[1]).toEqual({ ...requests[0], voice: "zh-CN-XiaoxiaoNeural" });
    await expect(player).toContainText("第1章 油驳来客");
    await expect(page.getByRole("button", { name: "暂停" })).toBeVisible();
    await page.getByRole("button", { name: "关闭播放器" }).click();
    await expect(player).toBeHidden();
    await expect(audio).not.toHaveAttribute("src", /.+/);
  } finally {
    await rm(book, { recursive: true, force: true });
  }
});

test("@mobile 可拖动悬浮播放器，刷新后复用位置且支持键盘复位", async ({ page, request, isMobile }) => {
  const { workspace } = await (await request.get("/api/workspace")).json();
  const book = await mkdtemp(resolve(workspace.path, "拖动测试-"));
  const chapter = `${basename(book)}/正文/第1章.md`;
  try {
    await mkdir(resolve(book, "正文"));
    await writeFile(resolve(book, "正文", "第1章.md"), "潮水涨了。");
    await page.route("**/api/tts", (route) => route.fulfill({ contentType: "audio/wav", body: audioFixture() }));
    await page.route("**/api/tts?format=timings", (route) => route.fulfill({ json: { text: "潮水涨了。", cues: [] } }));
    await page.goto(`/?${new URLSearchParams({ file: chapter })}`);
    const read = page.getByRole("button", { name: "朗读正文" });
    await read.click();
    const player = page.getByRole("group", { name: "正文播放器" });
    const handle = page.getByRole("button", { name: "拖动播放器" });
    await expect(handle).toBeVisible();
    const original = await player.boundingBox();
    const grip = await handle.boundingBox();
    const x = Math.round(grip.x + grip.width / 2);
    const y = Math.round(grip.y + grip.height / 2);
    if (isMobile) {
      const client = await page.context().newCDPSession(page);
      await client.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] });
      await client.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: 1, y: 1 }] });
      await client.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
      await client.detach();
    } else {
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.mouse.move(1, 1, { steps: 4 });
      await page.mouse.up();
    }
    const moved = await player.boundingBox();
    expect(moved.x).toBeGreaterThanOrEqual(8);
    expect(moved.y).toBeGreaterThanOrEqual(8);
    expect(moved.y).toBeLessThan(original.y - 100);
    await page.locator("#speechSettings > summary").click();
    const voice = await page.getByLabel("音色").boundingBox();
    expect(voice.y).toBeGreaterThan(moved.y + moved.height);

    await page.reload();
    await read.click();
    await expect.poll(async () => {
      const { x, y } = await player.boundingBox();
      return [Math.round(x), Math.round(y)];
    }).toEqual([Math.round(moved.x), Math.round(moved.y)]);
    await handle.focus();
    await page.keyboard.press("ArrowRight");
    await expect.poll(async () => (await player.boundingBox()).x).toBeGreaterThan(moved.x);
    await page.keyboard.press("Home");
    await expect.poll(async () => (await player.boundingBox()).y).toBeGreaterThan(moved.y + 100);
  } finally {
    await rm(book, { recursive: true, force: true });
  }
});

test("@mobile 缺少 CSS Highlight API 时，长正文仍逐字高亮并跟随播放", async ({ page, request }) => {
  const { workspace } = await (await request.get("/api/workspace")).json();
  const book = await mkdtemp(resolve(workspace.path, "高亮回归-"));
  const chapter = `${basename(book)}/正文/第1章.md`;
  try {
    await mkdir(resolve(book, "正文"));
    await writeFile(resolve(book, "正文", "第1章.md"),
      "# 开始\n\n" + "海面越来越暗。\n\n".repeat(80) + "远处亮着一盏灯。");
    await page.addInitScript(() => Object.defineProperty(CSS, "highlights", { configurable: true, value: undefined }));
    await page.route("**/api/tts", (route) => route.fulfill({ contentType: "audio/wav", body: audioFixture() }));
    await page.route("**/api/tts?format=timings", (route) => route.fulfill({ json: { cues: [
      { start: 0, end: 2, text: "开始" },
      { start: 8, end: 15, text: "远处亮着一盏灯。" },
    ] } }));
    await page.goto(`/?${new URLSearchParams({ file: chapter })}`);
    await page.getByRole("button", { name: "朗读正文" }).click();
    await page.getByRole("button", { name: "暂停" }).click();
    await page.getByRole("slider", { name: "播放进度" }).fill("9.2");

    const highlight = page.locator("#speechHighlight");
    await expect(highlight).toBeVisible();
    await expect(highlight).toHaveAttribute("data-character", "处");
    await expect.poll(() => page.locator("#previewPane").evaluate((element) => element.scrollTop)).toBeGreaterThan(500);
    await page.getByRole("slider", { name: "播放进度" }).fill("10.2");
    await expect(highlight).toHaveAttribute("data-character", "亮");
  } finally {
    await rm(book, { recursive: true, force: true });
  }
});
