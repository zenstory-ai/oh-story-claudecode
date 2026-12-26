import { readFile, rm, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { expect, test } from "@playwright/test";

const files = {
  conflict: "拆文库/盘龙/dashboard-edit-conflict.md",
  retry: "拆文库/盘龙/dashboard-edit-retry.md",
  deleteConflict: "拆文库/盘龙/dashboard-delete-conflict.md",
};
const original = "# 编辑安全\n\n磁盘初稿。\n";
const documentUrl = (file) => `/?${new URLSearchParams({ file, mode: "edit" })}`;

let workspacePath;

test.beforeEach(async ({ request }) => {
  const { workspace } = await (await request.get("/api/workspace")).json();
  workspacePath = workspace.path;
  await Promise.all(Object.values(files).map((file) => writeFile(resolve(workspacePath, file), original)));
});

test.afterEach(async () => {
  await Promise.all(Object.values(files).map((file) => rm(resolve(workspacePath, file), { force: true })));
});

test("外部修改触发保存冲突，支持复制草稿、关闭继续编辑、载入磁盘版本与覆盖保存", async ({ page, request }) => {
  await page.goto(documentUrl(files.conflict));
  await expect(page.locator("#editorInput")).toHaveValue(original);

  const draft = `${original}\nDashboard 中尚未保存的改动。`;
  const external = "# 外部程序的新版本\n\n磁盘内容不能被旧版本覆盖。\n";
  await page.locator("#editorInput").fill(draft);
  await writeFile(resolve(workspacePath, files.conflict), external);
  await page.locator("#saveButton").click();

  const conflictDialog = page.locator("#conflictDialog");
  await expect(conflictDialog).toBeVisible();
  await expect(page.locator("#editorInput")).toHaveValue(draft);
  await expect(page.locator("#dirtyStatus")).toContainText("待保存");
  expect((await (await request.get(`/api/file?path=${encodeURIComponent(files.conflict)}`)).json()).content)
    .toBe(external);

  // 初始焦点绝不能落在破坏性的「以我的修改覆盖保存」按钮上
  await expect(page.locator("#forceSaveConflictButton")).not.toBeFocused();

  // 关闭返回继续编辑，草稿完好
  await page.locator("#closeConflictButton").click();
  await expect(conflictDialog).toBeHidden();
  await expect(page.locator("#editorInput")).toHaveValue(draft);
  await expect(page.locator("#saveButton")).toBeEnabled();

  // 再次保存触发 409 后点击「以我的修改覆盖保存」，应返回 200 并真实写盘，打破死循环
  await page.locator("#saveButton").click();
  await expect(conflictDialog).toBeVisible();
  await conflictDialog.getByRole("button", { name: "以我的修改覆盖保存" }).click();
  await expect(conflictDialog).toBeHidden();
  await expect(page.locator("#dirtyStatus")).toContainText("已保存");
  await expect(page.locator("#toastRegion")).toContainText("已覆盖保存");
  expect((await (await request.get(`/api/file?path=${encodeURIComponent(files.conflict)}`)).json()).content)
    .toBe(draft);

  // 再次制造外部修改冲突并选择「载入磁盘版本」
  const draft2 = `${draft}\n第二轮本地草稿。`;
  const external2 = "# 外部程序的第二次更新\n\n确认载入。\n";
  await page.locator("#editorInput").fill(draft2);
  await writeFile(resolve(workspacePath, files.conflict), external2);
  await page.locator("#saveButton").click();
  await expect(conflictDialog).toBeVisible();
  await conflictDialog.getByRole("button", { name: "载入磁盘版本" }).click();
  await expect(conflictDialog).toBeHidden();
  await expect(page.locator("#editorInput")).toHaveValue(external2);
  await expect(page.locator("#dirtyStatus")).toContainText("已保存");
  await expect(page.locator("#saveButton")).toBeDisabled();
});

test("保存接口暂时失败时保留草稿，下一次重试可以正常落盘", async ({ page, request }) => {
  let failedOnce = false;
  await page.route("**/api/file", async (route) => {
    if (route.request().method() === "PUT" && !failedOnce) {
      failedOnce = true;
      await route.fulfill({
        status: 503,
        contentType: "application/json",
        body: JSON.stringify({ error: { code: "temporary_failure", message: "模拟的临时保存失败" } }),
      });
      return;
    }
    await route.continue();
  });

  await page.goto(documentUrl(files.retry));
  const draft = `${original}\n网络恢复后应当成功保存。`;
  await page.locator("#editorInput").fill(draft);
  await page.locator("#saveButton").click();

  await expect(page.locator("#toastRegion")).toContainText("模拟的临时保存失败");
  await expect(page.locator("#editorInput")).toHaveValue(draft);
  await expect(page.locator("#dirtyStatus")).toContainText("待保存");
  await expect(page.locator("#saveButton")).toBeEnabled();
  expect((await (await request.get(`/api/file?path=${encodeURIComponent(files.retry)}`)).json()).content)
    .toBe(original);

  await page.locator("#saveButton").click();
  await expect(page.locator("#dirtyStatus")).toContainText("已保存");
  await expect(page.locator("#toastRegion")).toContainText("已保存《dashboard-edit-retry.md》");
  expect((await (await request.get(`/api/file?path=${encodeURIComponent(files.retry)}`)).json()).content)
    .toBe(draft);
});

test("外部修改后的文件拒绝删除，并保留磁盘新版本和当前编辑界面", async ({ page, request }) => {
  await page.goto(documentUrl(files.deleteConflict));
  await expect(page.locator("#editorInput")).toHaveValue(original);

  const external = "# 删除前的外部更新\n\n这个新版本必须保留。\n";
  await writeFile(resolve(workspacePath, files.deleteConflict), external);
  page.once("dialog", (dialog) => dialog.accept());
  await page.locator("#deleteButton").click();

  await expect(page.locator("#toastRegion")).toContainText("重新载入后再删除");
  await expect(page.locator("#editorWorkspace")).toBeVisible();
  await expect(page.locator("#editorInput")).toHaveValue(original);
  await expect(page.locator("#deleteButton")).toBeEnabled();
  const persisted = await request.get(`/api/file?path=${encodeURIComponent(files.deleteConflict)}`);
  expect(persisted.status()).toBe(200);
  expect((await persisted.json()).content).toBe(external);
});

test("慢速打开另一份文稿期间，干净的原稿不可误写", async ({ page }) => {
  await page.goto(documentUrl(files.conflict));
  const editor = page.locator("#editorInput");
  await expect(editor).toHaveValue(original);
  await page.locator("#treeSearch").fill("dashboard-edit-retry");

  let finishRequest;
  const pending = new Promise((resolve) => { finishRequest = resolve; });
  await page.route(/\/api\/file\?/, async (route) => {
    if (new URL(route.request().url()).searchParams.get("path") === files.retry) await pending;
    await route.continue();
  });

  await page.getByRole("button", { name: /dashboard-edit-retry.md/ }).click();
  try {
    await editor.press("X");
    await expect(editor).toHaveValue(original);
    await expect(editor).not.toBeEditable();
  } finally {
    finishRequest();
  }

  await expect(page.locator("#editorTitle")).toHaveText("dashboard-edit-retry.md");
  await expect(editor).toBeEditable();
  await expect(page.locator("#dirtyStatus")).toContainText("已保存");
});

test("切换文稿等待期间不会吞掉打给原稿的字，读取失败后可以继续编辑", async ({ page }) => {
  await page.goto(documentUrl(files.conflict));
  const editor = page.locator("#editorInput");
  await expect(editor).toHaveValue(original);
  const draft = `${original}尚未放弃的草稿。`;
  await editor.fill(draft);
  await page.locator("#treeSearch").fill("dashboard-edit-retry");

  let finishRequest;
  const pending = new Promise((resolve) => { finishRequest = resolve; });
  await page.route(/\/api\/file\?/, async (route) => {
    if (new URL(route.request().url()).searchParams.get("path") !== files.retry) {
      await route.continue();
      return;
    }
    await pending;
    await route.fulfill({
      status: 503,
      json: { error: { message: "目标文稿暂时无法读取" } },
    });
  });

  page.once("dialog", (dialog) => dialog.accept());
  await page.getByRole("button", { name: /dashboard-edit-retry.md/ }).click();
  try {
    await editor.press("End");
    await editor.press("X");
    await expect(editor).toHaveValue(draft);
    await expect(editor).not.toBeEditable();
  } finally {
    finishRequest();
  }

  await expect(page.locator("#toastRegion")).toContainText("目标文稿暂时无法读取");
  await expect(editor).toBeEditable();
  await expect(editor).toHaveValue(draft);
  await editor.press("X");
  await expect(editor).toHaveValue(`${draft}X`);
});

test("@mobile 返回目录后点回同一份文稿，继续编辑已有草稿", async ({ page, isMobile }) => {
  test.skip(!isMobile, "移动端有独立的返回目录按钮");
  const editor = page.locator("#editorInput");
  const draft = `${original}先回目录看看，再继续写。`;
  await page.goto(documentUrl(files.retry));
  await expect(editor).toHaveValue(original);
  await editor.fill(draft);
  await page.locator("#mobileBackButton").click();
  const row = page.getByRole("button", { name: "dashboard-edit-retry.md", exact: true });
  await expect(row).toBeVisible();

  const prompts = [];
  page.on("dialog", (dialog) => {
    prompts.push(dialog.message());
    void dialog.dismiss();
  });
  await row.click();

  expect(prompts).toEqual([]);
  await expect(editor).toBeVisible();
  await expect(editor).toHaveValue(draft);
  await expect(page.locator("#dirtyStatus")).toContainText("待保存");
});

for (const openFails of [false, true]) {
  test(openFails ? "切换读取失败后，保存冲突仍由原稿处理" : "保存冲突不会跟随切换覆盖新文稿", async ({ page }) => {
    await page.goto(documentUrl(files.conflict));
    const editor = page.locator("#editorInput");
    const status = page.locator("#dirtyStatus");
    const conflict = page.locator("#conflictDialog");
    const draft = "原文稿中尚未保存的草稿。";
    const external = "磁盘上的原文稿已更新。";
    await expect(editor).toHaveValue(original);
    await editor.fill(draft);
    await writeFile(resolve(workspacePath, files.conflict), external);
    await page.locator("#treeSearch").fill("dashboard-edit-retry");

    let releaseSave;
    let releaseOpen;
    const saving = new Promise((resolve) => { releaseSave = resolve; });
    const opening = new Promise((resolve) => { releaseOpen = resolve; });
    const writes = [];
    await page.route(/\/api\/file(?:\?|$)/, async (route) => {
      const request = route.request();
      if (request.method() === "PUT") {
        writes.push(request.postDataJSON());
        await saving;
      }
      if (new URL(request.url()).searchParams.get("path") === files.retry) {
        await opening;
        if (openFails) {
          await route.fulfill({
            status: 503,
            json: { error: { message: "目标文稿暂时无法读取" } },
          });
          return;
        }
      }
      await route.continue();
    });

    await page.locator("#saveButton").click();
    await expect(status).toContainText("保存中");
    page.once("dialog", (dialog) => dialog.accept());
    await page.getByRole("button", { name: /dashboard-edit-retry.md/ }).click();
    try {
      await expect(editor).not.toBeEditable();
      releaseSave();
      await expect(status).toContainText("待保存");
    } finally {
      releaseSave();
      releaseOpen();
    }

    if (openFails) {
      await expect(conflict).toBeVisible();
      await expect(page.locator("#editorTitle")).toHaveText("dashboard-edit-conflict.md");
      await expect(editor).toHaveValue(draft);
      await page.locator("#forceSaveConflictButton").click();
      await expect(status).toContainText("已保存");
      expect(writes.map(({ path, force }) => ({ path, force }))).toEqual([
        { path: files.conflict, force: undefined },
        { path: files.conflict, force: true },
      ]);
      expect(await readFile(resolve(workspacePath, files.conflict), "utf8")).toBe(draft);
    } else {
      await expect(page.locator("#editorTitle")).toHaveText("dashboard-edit-retry.md");
      // 有遗留对话框时，实际点下覆盖保存，检查请求是否错误落到新文稿。
      if (await conflict.isVisible()) {
        await page.locator("#forceSaveConflictButton").click();
        await expect(page.locator("#toastRegion")).toContainText("已覆盖保存");
      }
      expect(writes.map(({ path }) => path)).toEqual([files.conflict]);
      await expect(conflict).toBeHidden();
      await expect(editor).toHaveValue(original);
      await expect(page.locator("#toastRegion")).toContainText("《dashboard-edit-conflict.md》保存失败");
      expect(await readFile(resolve(workspacePath, files.conflict), "utf8")).toBe(external);
      expect(await readFile(resolve(workspacePath, files.retry), "utf8")).toBe(original);
    }
  });
}

test("保存尚未返回时，撤销回磁盘旧稿仍需确认切换", async ({ page }) => {
  await page.goto(documentUrl(files.conflict));
  const editor = page.locator("#editorInput");
  const status = page.locator("#dirtyStatus");
  await expect(editor).toHaveValue(original);
  await page.locator("#treeSearch").fill("dashboard-edit-retry");
  await editor.focus();
  await editor.evaluate((input) => input.setSelectionRange(input.value.length, input.value.length));
  await page.keyboard.insertText("这一句会被撤销。");
  const submitted = `${original}这一句会被撤销。`;
  await expect(editor).toHaveValue(submitted);

  let releaseSave;
  const pending = new Promise((resolve) => { releaseSave = resolve; });
  await page.route("**/api/file", async (route) => {
    await pending;
    await route.continue();
  });

  await page.locator("#saveButton").click();
  try {
    await expect(status).toContainText("保存中");
    await editor.press("ControlOrMeta+z");
    await expect(editor).toHaveValue(original);

    const prompts = [];
    const cancelNavigation = async (dialog) => {
      prompts.push(dialog.message());
      await dialog.dismiss();
    };
    page.on("dialog", cancelNavigation);
    await page.getByRole("button", { name: /dashboard-edit-retry.md/ }).click();
    page.off("dialog", cancelNavigation);

    expect(prompts).toEqual(["当前文稿还有未保存的修改。确定放弃并打开另一份文件吗？"]);
    await expect(page.locator("#editorTitle")).toHaveText("dashboard-edit-conflict.md");
    expect(await page.evaluate(() => {
      const unload = new Event("beforeunload", { cancelable: true });
      return window.dispatchEvent(unload);
    })).toBe(false);
  } finally {
    releaseSave();
  }

  await expect(page.locator("#saveButton")).toBeEnabled();
  await expect(status).toContainText("待保存");
  await expect(editor).toHaveValue(original);
  const path = resolve(workspacePath, files.conflict);
  expect(await readFile(path, "utf8")).toBe(submitted);
  await page.locator("#saveButton").click();
  await expect(status).toContainText("已保存");
  expect(await readFile(path, "utf8")).toBe(original);
});

test("旧的同步响应不能把已保存的新版本退回旧稿", async ({ page }) => {
  await page.route("**/api/events", (route) => route.abort());
  await page.goto(documentUrl(files.conflict));
  const editor = page.locator("#editorInput");
  await expect(editor).toHaveValue(original);

  let releaseResponse;
  let capturedResponse;
  const pending = new Promise((resolve) => { releaseResponse = resolve; });
  const captured = new Promise((resolve) => { capturedResponse = resolve; });
  await page.route(/\/api\/file\?/, async (route) => {
    const response = await route.fetch();
    capturedResponse(await response.json());
    await pending;
    await route.fulfill({ response });
  });

  const saved = "# 新版稿件\n\n这段已经保存到磁盘。\n";
  await page.locator("#refreshButton").click();
  try {
    expect((await captured).content).toBe(original);
    await editor.fill(saved);
    await page.locator("#saveButton").click();
    await expect(page.locator("#dirtyStatus")).toContainText("已保存");
    await page.locator('[data-mode="preview"]').click();
    await expect(page.locator("#previewPane")).toContainText("这段已经保存到磁盘。");
  } finally {
    releaseResponse();
  }

  await expect(page.locator("#toastRegion")).toContainText("工作区目录已刷新");
  await expect(page.locator("#previewPane")).toContainText("这段已经保存到磁盘。");
  await expect(editor).toHaveValue(saved);
  expect(await readFile(resolve(workspacePath, files.conflict), "utf8")).toBe(saved);
});

test("手动刷新遇到编码错误会提示并保留本地草稿", async ({ page }) => {
  await page.route("**/api/events", (route) => route.abort());
  await page.goto(documentUrl(files.conflict));
  const editor = page.locator("#editorInput");
  await expect(editor).toHaveValue(original);
  await editor.fill("留在编辑区");
  await writeFile(resolve(workspacePath, files.conflict), new Uint8Array([255]));
  await page.locator("#refreshButton").click();
  await expect(page.locator("#toastRegion")).toContainText("UTF-8");
  await expect(editor).toHaveValue("留在编辑区");
});

test("保存中仍能打开另一份文稿，原稿保存完后可重新打开", async ({ page }) => {
  await page.goto(documentUrl(files.conflict));
  const editor = page.locator("#editorInput");
  const search = page.locator("#treeSearch");
  const title = page.locator("#editorTitle");
  const submitted = `${original}这一句正在保存。`;
  await expect(editor).toHaveValue(original);

  const saving = Promise.withResolvers();
  await page.route("**/api/file", async (route) => {
    await saving.promise;
    await route.continue();
  });
  await editor.fill(submitted);
  await page.locator("#saveButton").click();
  try {
    page.once("dialog", (dialog) => dialog.accept());
    await search.fill("dashboard-edit-retry");
    await page.getByRole("button", { name: /dashboard-edit-retry.md/ }).click();
    await expect(title).toHaveText("dashboard-edit-retry.md");
    await search.fill("dashboard-edit-conflict");
    await page.getByRole("button", { name: /dashboard-edit-conflict.md/ }).click();
    await expect(page.locator("#toastRegion")).toContainText("这份文稿正在保存");
    await expect(title).toHaveText("dashboard-edit-retry.md");
    await expect(editor).toHaveValue(original);
  } finally {
    saving.resolve();
  }

  await expect(page.locator("#toastRegion")).toContainText("已保存《dashboard-edit-conflict.md》");
  await page.getByRole("button", { name: /dashboard-edit-conflict.md/ }).click();
  await expect(title).toHaveText("dashboard-edit-conflict.md");
  await expect(editor).toHaveValue(submitted);
  expect(await readFile(resolve(workspacePath, files.conflict), "utf8")).toBe(submitted);
});
