import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { basename, resolve } from "node:path";
import { expect, test } from "@playwright/test";

const longParagraphs = Array.from(
  { length: 45 },
  (_, i) => `第 ${i + 1} 段：雾港档案库的旧灯在雨夜里微微发颤，陈渡翻开七号柜的红戳账册。`,
).join("\n\n");

test("热更新四态守卫：预览态静默保位同步、编辑聚焦态零失焦零跳顶、脏态护稿、手动刷新同步且树不闪白", async ({ page, request }) => {
  const { workspace } = await (await request.get("/api/workspace")).json();
  const bookDir = await mkdtemp(resolve(workspace.path, "热更新验证-"));
  const bookName = basename(bookDir);
  const bodyDir = resolve(bookDir, "正文");
  const chapterPath = `${bookName}/正文/第001章_红戳.md`;
  const chapterAbs = resolve(bodyDir, "第001章_红戳.md");

  try {
    await mkdir(bodyDir, { recursive: true });
    await writeFile(chapterAbs, `# 第1章 红戳\n\n${longParagraphs}\n`, "utf8");

    // 1. 预览态：中段滚动 + 外部追加段落 -> 静默自动同步且保持 scrollTop，顶栏出「已同步」
    await page.goto(`/?${new URLSearchParams({ file: chapterPath, mode: "preview" })}`);
    const preview = page.locator("#previewPane");
    await expect(preview).toContainText("第 45 段");
    await expect(page.locator("#cursorPosition")).toBeHidden();
    await expect(page.locator("#documentMeta")).toContainText("字");
    await expect(page.locator("#documentMeta")).not.toContainText("KiB");

    await preview.evaluate((el) => { el.scrollTop = 520; });
    const initialScroll = await preview.evaluate((el) => el.scrollTop);
    expect(initialScroll).toBeGreaterThan(200);

    await writeFile(chapterAbs, `# 第1章 红戳\n\n${longParagraphs}\n\n外部AI追加的新结尾段落。\n`, "utf8");
    await expect(preview).toContainText("外部AI追加的新结尾段落。", { timeout: 5000 });
    const afterPreviewScroll = await preview.evaluate((el) => el.scrollTop);
    expect(Math.abs(afterPreviewScroll - initialScroll)).toBeLessThanOrEqual(2);

    // 2. 编辑态聚焦（干净）：连续 3 次外部修改 -> 0 失焦、0 光标跳动、0 滚顶、顶部出温和提示条
    await page.getByRole("button", { name: "编辑", exact: true }).click();
    const editor = page.locator("#editorInput");
    await expect(editor).toBeVisible();
    await expect(page.locator("#cursorPosition")).toBeVisible();
    await editor.evaluate((el) => {
      el.focus();
      el.setSelectionRange(180, 180);
      el.scrollTop = 210;
    });

    await page.evaluate(() => {
      window.__probe = { blurs: 0 };
      document.querySelector("#editorInput").addEventListener("blur", () => {
        window.__probe.blurs += 1;
      });
    });

    for (let round = 1; round <= 3; round += 1) {
      await writeFile(
        chapterAbs,
        `# 第1章 红戳\n\n${longParagraphs}\n\n外部流式更新第${round}轮。\n`,
        "utf8",
      );
      await page.waitForTimeout(350);
    }

    await expect(page.locator("#externalUpdateBanner")).toBeVisible({ timeout: 5000 });
    await expect(page.locator("#externalUpdateMessage")).toContainText("磁盘文件已更新");
    const editState = await page.evaluate(() => {
      const el = document.querySelector("#editorInput");
      return {
        focused: document.activeElement === el,
        blurs: window.__probe.blurs,
        start: el.selectionStart,
        end: el.selectionEnd,
        scrollTop: el.scrollTop,
      };
    });
    expect(editState.focused).toBe(true);
    expect(editState.blurs).toBe(0);
    expect([editState.start, editState.end]).toEqual([180, 180]);
    expect(Math.abs(editState.scrollTop - 210)).toBeLessThanOrEqual(2);

    // 点击「载入新版」载入外部最新版本并保持滚动位置
    await page.locator("#loadExternalButton").click();
    await expect(editor).toHaveValue(/外部流式更新第3轮/);
    await expect(page.locator("#externalUpdateBanner")).toBeHidden();

    // 3. 手动点击「刷新工作区」：同步当前干净文稿，且目录树增量更新不销毁既有节点
    const existingRowHandle = await page
      .locator(`.file-row[data-path='${chapterPath}']`)
      .elementHandle();
    await writeFile(
      chapterAbs,
      `# 第1章 红戳\n\n${longParagraphs}\n\n手动刷新同步的内容。\n`,
      "utf8",
    );
    await page.locator("#refreshButton").click();
    await expect(page.locator("#toastRegion")).toContainText("工作区目录已刷新");
    await expect(editor).toHaveValue(/手动刷新同步的内容/);
    const stillSameNode = await page.evaluate(
      ({ el, path }) => el === document.querySelector(`.file-row[data-path='${path}']`),
      { el: existingRowHandle, path: chapterPath },
    );
    expect(stillSameNode).toBe(true);

    // 4. 编辑脏态 + 外部改盘：绝不冲稿、绝不抢焦点，顶部出护稿提示条
    const localDraft = `${await editor.inputValue()}\n作者手改的未保存段落。`;
    await editor.fill(localDraft);
    await editor.evaluate((el) => {
      el.focus();
      el.setSelectionRange(120, 120);
      el.scrollTop = 160;
    });
    await writeFile(chapterAbs, "# 第1章 红戳\n\n外部覆盖内容（绝不能冲掉作者草稿）。\n", "utf8");
    await expect(page.locator("#externalUpdateBanner")).toBeVisible({ timeout: 5000 });
    await expect(page.locator("#externalUpdateMessage")).toContainText("未保存草稿已保留");
    await expect(editor).toHaveValue(localDraft);
    await expect(editor).toBeFocused();
    expect(await editor.evaluate((el) => [el.selectionStart, el.scrollTop])).toEqual([120, 160]);
  } finally {
    await rm(bookDir, { recursive: true, force: true });
  }
});

test("JSON 等宽缩进预览、同名搜索父目录区分、无障碍标题无行号污染、零 404", async ({ page, request }) => {
  const failedRequests = [];
  page.on("response", (response) => {
    if (response.status() === 404) failedRequests.push(response.url());
  });

  const { workspace } = await (await request.get("/api/workspace")).json();
  const bookDir = await mkdtemp(resolve(workspace.path, "细节验收-"));
  const bookName = basename(bookDir);
  try {
    await mkdir(resolve(bookDir, "正文"), { recursive: true });
    await mkdir(resolve(bookDir, "设定", "角色"), { recursive: true });
    await mkdir(resolve(bookDir, "追踪", "角色状态"), { recursive: true });
    await writeFile(resolve(bookDir, "正文", "第002章_七号柜的红戳.md"), "# 第2章 七号柜的红戳\n\n正文一行。\n", "utf8");
    await writeFile(resolve(bookDir, "设定", "角色", "陈渡.md"), "# 陈渡角色卡\n", "utf8");
    await writeFile(resolve(bookDir, "追踪", "角色状态", "陈渡.md"), "# 陈渡当前状态\n", "utf8");
    await writeFile(
      resolve(bookDir, "追踪", "_tracking-state.json"),
      JSON.stringify({ chapter: 2, roles: [{ name: "陈渡", location: "七号柜" }] }, null, 2),
      "utf8",
    );

    // 1. JSON 预览保留缩进与等宽代码块
    const jsonPath = `${bookName}/追踪/_tracking-state.json`;
    await page.goto(`/?${new URLSearchParams({ file: jsonPath, mode: "preview" })}`);
    const preview = page.locator("#previewPane");
    await expect(preview).toHaveAttribute("aria-label", "文件预览");
    const codeDoc = preview.locator("pre.preview-code-document code");
    await expect(codeDoc).toBeVisible();
    await expect(preview.locator("p")).toHaveCount(0);
    await expect(codeDoc.locator(".code-line").nth(1)).toHaveText('  "chapter": 2,');
    await expect(codeDoc.locator(".code-line").nth(3)).toHaveText('    {');
    await expect(page.locator("#documentMeta")).toContainText("JSON");

    // 2. 同名搜索结果显示次级父目录路径
    await page.locator("#projectsTab").click();
    await page.locator("#treeSearch").fill("陈渡");
    const searchPaths = page.locator("#fileTree .search-result-path");
    await expect(searchPaths).toHaveCount(2);
    const texts = await searchPaths.allTextContents();
    expect(texts.some((t) => t.includes("设定 / 角色"))).toBe(true);
    expect(texts.some((t) => t.includes("追踪 / 角色状态"))).toBe(true);

    // 3. Markdown 预览行号不污染标题可访问名称
    const ch2Path = `${bookName}/正文/第002章_七号柜的红戳.md`;
    await page.goto(`/?${new URLSearchParams({ file: ch2Path, mode: "preview" })}`);
    await expect(page.locator("#previewPane")).toHaveAttribute("aria-label", "Markdown 预览");
    await expect(
      page.locator("#previewPane").getByRole("heading", { name: "第2章 七号柜的红戳", exact: true }),
    ).toBeVisible();

    expect(failedRequests).toEqual([]);
  } finally {
    await rm(bookDir, { recursive: true, force: true });
  }
});

test("@mobile 移动端 390px 单行 48px 顶栏、完整章节标题、返回不自动聚焦搜索框、无横向溢出", async ({ page, request }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const { workspace } = await (await request.get("/api/workspace")).json();
  const bookDir = await mkdtemp(resolve(workspace.path, "移动验收-"));
  const bookName = basename(bookDir);
  try {
    await mkdir(resolve(bookDir, "正文"), { recursive: true });
    const chPath = `${bookName}/正文/第002章_七号柜的红戳.md`;
    await writeFile(resolve(bookDir, "正文", "第002章_七号柜的红戳.md"), "# 第2章 七号柜的红戳\n\n窄屏正文。\n", "utf8");

    await page.goto(`/?${new URLSearchParams({ file: chPath, mode: "preview" })}`);
    const mastheadBox = await page.locator(".masthead").boundingBox();
    expect(mastheadBox.height).toBeLessThanOrEqual(50);

    await expect(page.locator("#editorTitle")).toHaveText("第002章_七号柜的红戳.md");
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    );
    expect(overflow).toBe(true);

    await page.locator("#mobileBackButton").click();
    await expect(page.locator(".archive-panel")).toBeVisible();
    await page.waitForTimeout(150);
    await expect(page.locator("#treeSearch")).not.toBeFocused();
  } finally {
    await rm(bookDir, { recursive: true, force: true });
  }
});

test("Round 3 极致减法与直达交互：ZenStoryMark Logo、无框去线、预览双击落位编辑、⌘E 切模式、空态直达、409 隐藏底层琥珀条", async ({ page, request }) => {
  const { workspace } = await (await request.get("/api/workspace")).json();
  const bookDir = await mkdtemp(resolve(workspace.path, "r3交互验收-"));
  const bookName = basename(bookDir);
  const bodyDir = resolve(bookDir, "正文");
  const chPath = `${bookName}/正文/第001章_直达测试.md`;
  const chAbs = resolve(bodyDir, "第001章_直达测试.md");
  try {
    await mkdir(bodyDir, { recursive: true });
    const lines = [
      "# 第1章 直达测试",
      "",
      ...Array.from({ length: 24 }, (_, idx) => `第 ${idx + 1} 节测试段落，验证双击精准落位。`),
    ];
    await writeFile(chAbs, `${lines.join("\n")}\n`, "utf8");

    // 1. 首页：原版 ZenStoryMark SVG + 无旧印章 + Clean & Dry 文案 + 空态快捷入口（切换到拆文库可见已加载文稿）
    await page.goto("/");
    await expect(page).toHaveTitle("OH STORY");
    await expect(page.locator(".zs-logo-mark")).toBeVisible();
    await expect(page.locator(".zs-logo-mark .zs-logo-star")).toHaveCount(1);
    await expect(page.locator(".zs-mark")).toHaveCount(0);
    await expect(page.locator(".brand-copy small")).toHaveCount(0);
    await expect(page.locator(".empty-card")).toHaveCount(0);
    await expect(page.locator("#editorEmpty")).toContainText("选择文稿开始写作");
    await expect(page.locator("#editorEmpty")).not.toContainText("不会上传");
    await page.locator("#librariesTab").click();
    const quickItems = page.locator("#emptyQuickOpen .empty-quick-item");
    await expect(quickItems.first()).toBeVisible();
    expect(await quickItems.count()).toBeLessThanOrEqual(3);
    // 文件树 .md 行不渲染冗余 MD 后缀
    await expect(page.locator(".file-row[data-path='拆文库/盘龙/拆文报告.md'] .file-ext")).toHaveCount(0);

    // 点击空态快捷入口直达打开文稿
    const firstQuickPath = await quickItems.first().getAttribute("data-path");
    await quickItems.first().click();
    await expect(page.locator("#editorWorkspace")).toBeVisible();
    await expect(page.locator(`.file-row[data-path='${firstQuickPath}']`)).toHaveAttribute("data-active", "true");

    // 2. 预览区双击某段落 -> 切至编辑态并精准落位到对应行
    await page.goto(`/?${new URLSearchParams({ file: chPath, mode: "preview" })}`);
    const targetPara = page.locator("#previewPane p[data-line='15']");
    await expect(targetPara).toBeVisible();
    await targetPara.dblclick();
    await expect(page.locator("#editorInput")).toBeVisible();
    await expect(page.locator("#cursorPosition")).toHaveText("15 行 1 列");

    // 3. ⌘E / Ctrl+E 快捷切换编辑 <-> 预览
    const toggleShortcut = process.platform === "darwin" ? "Meta+e" : "Control+e";
    await page.locator("#editorInput").press(toggleShortcut);
    await expect(page.locator("#previewPane")).toBeVisible();
    await page.keyboard.press(toggleShortcut);
    await expect(page.locator("#editorInput")).toBeVisible();

    // 4. 409 冲突弹窗打开时隐藏底层重复琥珀提示条，关闭后恢复
    const editor = page.locator("#editorInput");
    await editor.fill(`${await editor.inputValue()}\n本地未保存草稿`);
    await writeFile(chAbs, "# 第1章 外部新版本\n\n磁盘已被改写。\n", "utf8");
    await expect(page.locator("#externalUpdateBanner")).toBeVisible({ timeout: 5000 });
    await page.locator("#saveButton").click();
    await expect(page.locator("#conflictDialog")).toBeVisible();
    await expect(page.locator("body")).toHaveClass(/conflict-open/);
    const bannerVisibility = await page.locator("#externalUpdateBanner").evaluate(
      (el) => getComputedStyle(el).visibility,
    );
    expect(bannerVisibility).toBe("hidden");
    await page.locator("#closeConflictButton").click();
    await expect(page.locator("#conflictDialog")).toBeHidden();
    await expect(page.locator("body")).not.toHaveClass(/conflict-open/);
  } finally {
    await rm(bookDir, { recursive: true, force: true });
  }
});
