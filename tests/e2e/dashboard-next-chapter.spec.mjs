import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { basename, resolve } from "node:path";
import { expect, test } from "@playwright/test";

test("@mobile 正文和区间细纲各读下一章，单章细纲接回所在区间，读到末章后能发现新章", async ({ page, request }) => {
  const { workspace } = await (await request.get("/api/workspace")).json();
  const book = await mkdtemp(resolve(workspace.path, "翻章测试-"));
  const link = page.locator("#nextChapter");
  const open = (file) => page.goto(`/?${new URLSearchParams({ file: basename(book) + "/" + file })}`);
  try {
    const files = ["正文/第2章.md", "正文/第10章.md", "大纲/细纲_第2-5章.md",
      "大纲/细纲_第3章.md", "大纲/细纲_第7章.md", "大纲/卷纲_第6章.md"];
    for (const dir of ["正文", "大纲"]) await mkdir(resolve(book, dir));
    for (const file of files) await writeFile(resolve(book, file), file);

    await open(files[0]);
    await expect(link).toHaveText("下一章正文");
    await page.locator("#editorInput").fill("未保存的正文");
    page.once("dialog", (dialog) => dialog.dismiss());
    await link.click();
    await expect(page.locator("#editorInput")).toHaveValue("未保存的正文");
    page.once("dialog", (dialog) => dialog.accept());
    await link.click();
    await expect(page.locator("#editorTitle")).toHaveText("第10章.md");
    await expect(link).toBeHidden();
    await writeFile(resolve(book, "正文/第11章.md"), "新章");
    const back = page.locator("#mobileBackButton");
    const openRow = async (file) => {
      if (await back.isVisible()) await back.click();
      await page.locator(`.file-row[data-path='${basename(book)}/${file}']`).click();
      await expect(page.locator("#editorTitle")).toHaveText(basename(file));
    };
    await openRow(files[0]);
    await openRow(files[1]);
    await expect(link).toHaveAttribute("title", "第11章.md");
    await writeFile(resolve(book, "正文/第12章.md"), "新章");
    await open("正文/第11章.md");
    await expect(link).toHaveAttribute("title", "第12章.md");
    await open(files[3]);
    await expect(link).toHaveAttribute("title", "细纲_第2-5章.md");
    await link.click();
    await expect(page.locator("#editorTitle")).toHaveText("细纲_第2-5章.md");
    await expect(link).toHaveText("下一章细纲");
    await link.click();
    await expect(page.locator("#editorTitle")).toHaveText("细纲_第7章.md");
    await expect(link).toBeHidden();
  } finally {
    await rm(book, { recursive: true, force: true });
  }
});
