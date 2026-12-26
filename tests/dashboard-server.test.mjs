import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { chmod, mkdtemp, mkdir, readFile, rm, stat, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { afterEach, describe, test } from "node:test";
import vm from "node:vm";
import {
  DashboardError,
  browserLaunchCommand,
  createDashboardServer,
  listWorkspaceDirectory,
  parseCliArguments,
  pathsReferToSameFile,
  resolveWorkspaceDirectory,
  resolveWorkspacePath,
  scanWorkspace,
  searchWorkspace,
} from "../skills/story/scripts/dashboard-server.mjs";

const temporaryDirectories = [];
const runningServers = [];

afterEach(async () => {
  await Promise.all(
    runningServers.splice(0).map(
      (server) => new Promise((accept) => server.close(accept)),
    ),
  );
  await Promise.all(
    temporaryDirectories.splice(0).map((directory) =>
      rm(directory, { recursive: true, force: true }),
    ),
  );
});

async function createWorkspace() {
  const root = await mkdtemp(resolve(tmpdir(), "oh-story-dashboard-test-"));
  temporaryDirectories.push(root);
  await mkdir(resolve(root, "拆文库", "盘龙", "章节"), { recursive: true });
  await mkdir(resolve(root, "长篇", "示例书", "大纲"), { recursive: true });
  await mkdir(resolve(root, "长篇", "示例书", "正文"), { recursive: true });
  // 基建目录必须落在被扫描的库/项目内部：放在工作区根下永远进不了树，
  // 断言就成了空转，测不出忽略规则有没有失效。
  await mkdir(resolve(root, "长篇", "示例书", ".git", "objects"), { recursive: true });
  await mkdir(resolve(root, "长篇", "示例书", "正文", "node_modules", "fake-package"), {
    recursive: true,
  });
  await mkdir(resolve(root, "拆文库", "盘龙", ".omc", "state"), { recursive: true });
  await writeFile(resolve(root, "拆文库", "盘龙", "拆文报告.md"), "# 盘龙\n", "utf8");
  await writeFile(resolve(root, "拆文库", "盘龙", "章节", "第1章.md"), "第一章", "utf8");
  await writeFile(resolve(root, "长篇", "示例书", "大纲", "总纲.md"), "# 总纲\n", "utf8");
  await writeFile(resolve(root, "长篇", "示例书", "正文", "第001章.md"), "初稿", "utf8");
  await writeFile(resolve(root, "长篇", "示例书", ".git", "config"), "secret", "utf8");
  await writeFile(
    resolve(root, "长篇", "示例书", "正文", "node_modules", "fake-package", "index.js"),
    "x",
    "utf8",
  );
  await writeFile(resolve(root, "拆文库", "盘龙", ".omc", "state", "secrets.json"), "{}", "utf8");
  await writeFile(resolve(root, "长篇", "示例书", "封面.png"), "not-an-image", "utf8");
  return root;
}

async function createProjectDiscoveryWorkspace() {
  const root = await mkdtemp(resolve(tmpdir(), "oh-story-dashboard-projects-"));
  temporaryDirectories.push(root);

  await mkdir(resolve(root, "长篇", "标准长篇", "正文"), { recursive: true });
  await mkdir(resolve(root, "短篇", "标准短篇"), { recursive: true });
  await writeFile(resolve(root, "短篇", "标准短篇", "正文.md"), "正文", "utf8");
  await writeFile(resolve(root, "短篇", "标准短篇", "小节大纲.md"), "大纲", "utf8");
  await writeFile(resolve(root, "短篇", "标准短篇", "设定.md"), "设定", "utf8");

  await mkdir(resolve(root, "短篇", "构思中短篇"), { recursive: true });
  await writeFile(resolve(root, "短篇", "构思中短篇", "小节大纲.md"), "大纲", "utf8");
  await writeFile(resolve(root, "短篇", "构思中短篇", "设定.md"), "设定", "utf8");

  await mkdir(resolve(root, "普通资料"), { recursive: true });
  await writeFile(resolve(root, "普通资料", "正文.md"), "不是短篇工程", "utf8");
  await mkdir(resolve(root, "孤立设定"), { recursive: true });
  await writeFile(resolve(root, "孤立设定", "设定.md"), "只有单个设定文件", "utf8");

  await mkdir(resolve(root, "拆文库", "伪项目"), { recursive: true });
  await writeFile(resolve(root, "拆文库", "伪项目", "正文.md"), "拆文原文", "utf8");
  await writeFile(resolve(root, "拆文库", "伪项目", "设定.md"), "拆文资料", "utf8");

  return root;
}

// 一个目录超过单页 200 项即可验证分页；不用再造 5000 个文件测试全量树预算。
async function createOversizedWorkspace(fileCount = 205) {
  const root = await mkdtemp(resolve(tmpdir(), "oh-story-dashboard-oversized-"));
  temporaryDirectories.push(root);
  const body = resolve(root, "长篇", "巨书", "正文");
  const library = resolve(root, "拆文库", "盘龙");
  await mkdir(resolve(root, "长篇", "巨书", "大纲"), { recursive: true });
  await mkdir(body, { recursive: true });
  await mkdir(resolve(library, "章节"), { recursive: true });
  await writeFile(resolve(library, "拆文报告.md"), "# 盘龙\n", "utf8");
  for (let start = 0; start < fileCount; start += 200) {
    await Promise.all(
      Array.from({ length: Math.min(200, fileCount - start) }, (_, offset) =>
        writeFile(
          resolve(body, `第${String(start + offset + 1).padStart(5, "0")}章.md`),
          "初稿",
          "utf8",
        ),
      ),
    );
  }
  return root;
}

async function createDeepSearchWorkspace() {
  const root = await mkdtemp(resolve(tmpdir(), "oh-story-dashboard-deep-search-"));
  temporaryDirectories.push(root);
  const deepRoot = resolve(root, "A深项目", "正文");
  const targetRoot = resolve(root, "B目标项目", "正文");
  await mkdir(
    resolve(deepRoot, ...Array.from({ length: 25 }, (_, index) => `第${index + 1}层`)),
    { recursive: true },
  );
  await mkdir(targetRoot, { recursive: true });
  await writeFile(resolve(targetRoot, "第001章.md"), "目标正文", "utf8");
  return root;
}

async function createSearchBudgetWorkspace(fileCount = 5005) {
  const root = await mkdtemp(resolve(tmpdir(), "oh-story-dashboard-search-budget-"));
  temporaryDirectories.push(root);
  const body = resolve(root, "预算项目", "正文");
  await mkdir(body, { recursive: true });
  for (let start = 0; start < fileCount; start += 250) {
    await Promise.all(
      Array.from({ length: Math.min(250, fileCount - start) }, (_, offset) =>
        writeFile(
          resolve(body, `普通文件_${String(start + offset + 1).padStart(5, "0")}.md`),
          "正文",
          "utf8",
        ),
      ),
    );
  }
  return root;
}

async function startServer(root) {
  const server = createDashboardServer({ root });
  await new Promise((accept, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", accept);
  });
  runningServers.push(server);
  const { port } = server.address();
  return `http://127.0.0.1:${port}`;
}

describe("workspace scanning", () => {
  test("recognizes standard long and short projects without treating loose files or libraries as projects", async () => {
    const root = await createProjectDiscoveryWorkspace();
    const workspace = await scanWorkspace(root);

    assert.deepEqual(
      workspace.projects.map((entry) => entry.path),
      ["短篇/标准短篇", "长篇/标准长篇", "短篇/构思中短篇"],
    );
    assert.deepEqual(workspace.libraries.map((entry) => entry.path), ["拆文库/伪项目"]);
    assert.ok(!workspace.projects.some((entry) => entry.path === "普通资料"));
    assert.ok(!workspace.projects.some((entry) => entry.path === "孤立设定"));
    assert.ok(!workspace.projects.some((entry) => entry.path.startsWith("拆文库/")));
  });

  test("recognizes short projects using 构思.md + 正文.md and sorts .story below ordinary directories", async () => {
    const root = await mkdtemp(resolve(tmpdir(), "oh-story-dashboard-short-sort-"));
    temporaryDirectories.push(root);
    await mkdir(resolve(root, "短篇", "雨夜当铺"), { recursive: true });
    await writeFile(resolve(root, "短篇", "雨夜当铺", "构思.md"), "# 构思\n", "utf8");
    await writeFile(resolve(root, "短篇", "雨夜当铺", "正文.md"), "# 正文\n", "utf8");

    await mkdir(resolve(root, "长篇", "雾港", ".story"), { recursive: true });
    await mkdir(resolve(root, "长篇", "雾港", "正文"), { recursive: true });
    await mkdir(resolve(root, "长篇", "雾港", "大纲"), { recursive: true });
    await writeFile(resolve(root, "长篇", "雾港", "说明.md"), "说明", "utf8");

    const workspace = await scanWorkspace(root);
    assert.ok(workspace.projects.some((entry) => entry.path === "短篇/雨夜当铺"));
    assert.ok(workspace.projects.some((entry) => entry.path === "长篇/雾港"));

    const page = await listWorkspaceDirectory(root, "长篇/雾港");
    assert.deepEqual(
      page.entries.map((entry) => entry.name),
      ["大纲", "正文", ".story", "说明.md"],
    );
  });

  test("does not use symlinked short-story marker files", async (context) => {
    const root = await createProjectDiscoveryWorkspace();
    const candidate = resolve(root, "短篇", "符号链接标记");
    await mkdir(candidate, { recursive: true });
    await writeFile(resolve(candidate, "设定.md"), "设定", "utf8");
    try {
      await symlink(resolve(root, "短篇", "标准短篇", "正文.md"), resolve(candidate, "正文.md"));
    } catch (error) {
      if (error?.code === "EPERM") {
        context.skip("当前平台不允许创建测试符号链接");
        return;
      }
      throw error;
    }

    const workspace = await scanWorkspace(root);
    assert.ok(!workspace.projects.some((entry) => entry.path === "短篇/符号链接标记"));
  });

  test("uses a stable dot path when the workspace itself is a short-story project", async () => {
    const root = await mkdtemp(resolve(tmpdir(), "oh-story-dashboard-root-project-"));
    temporaryDirectories.push(root);
    await writeFile(resolve(root, "正文.md"), "正文", "utf8");
    await writeFile(resolve(root, "小节大纲.md"), "大纲", "utf8");
    await writeFile(resolve(root, "设定.md"), "设定", "utf8");

    const workspace = await scanWorkspace(root);
    assert.deepEqual(workspace.projects.map((entry) => entry.path), ["."]);
    const page = await listWorkspaceDirectory(root, ".");
    assert.equal(page.path, ".");
    assert.deepEqual(
      page.entries.map((entry) => entry.name),
      ["设定.md", "小节大纲.md", "正文.md"],
    );
  });

  test("discovers roots without recursively serializing every manuscript", async () => {
    const workspace = await scanWorkspace(resolve("demo"));
    assert.deepEqual(
      workspace.libraries.map((entry) => entry.path),
      ["拆文库/曾将爱意私藏", "拆文库/盘龙"],
    );
    assert.deepEqual(
      workspace.projects.map((entry) => entry.path),
      ["长篇/让你管账号，你高燃混剪炸全网"],
    );
    assert.equal(workspace.stats.libraries, 2);
    assert.equal(workspace.stats.projects, 1);
    assert.equal(workspace.stats.editableFiles, null);
    assert.equal(workspace.stats.onDemand, true);
    assert.ok(workspace.libraries.every((entry) => entry.loaded === false));
    assert.ok(workspace.projects.every((entry) => entry.children.length === 0));
    assert.doesNotMatch(JSON.stringify(workspace), /第020章_老兵的礼物/);
    assert.equal(workspace.limits.truncated, false);
    assert.equal(workspace.limits.directoryPageSize, 200);
  });

  test("loads only one directory level and keeps infrastructure folders hidden", async () => {
    const root = await createWorkspace();
    const page = await listWorkspaceDirectory(root, "长篇/示例书");
    assert.doesNotMatch(JSON.stringify(page), /\.git/);
    assert.doesNotMatch(JSON.stringify(page), /第001章\.md/);
    assert.deepEqual(
      page.entries.filter((entry) => entry.type === "directory").map((entry) => entry.name),
      ["大纲", "正文"],
    );
    const cover = page.entries.find((entry) => entry.name === "封面.png");
    assert.equal(cover.editable, false);
    assert.equal(page.nextCursor, null);

    const bodyPage = await listWorkspaceDirectory(root, "长篇/示例书/正文");
    assert.deepEqual(bodyPage.entries.map((entry) => entry.name), ["第001章.md"]);
    assert.doesNotMatch(JSON.stringify(bodyPage), /node_modules|fake-package/);

    const libraryPage = await listWorkspaceDirectory(root, "拆文库/盘龙");
    assert.deepEqual(
      libraryPage.entries.map((entry) => entry.name),
      ["章节", "拆文报告.md"],
    );
    assert.doesNotMatch(JSON.stringify(libraryPage), /\.omc|secrets\.json/);
  });

  test("paginates a wide directory without dropping or duplicating files", async () => {
    const root = await createOversizedWorkspace();
    const path = "长篇/巨书/正文";
    const first = await listWorkspaceDirectory(root, path);
    const second = await listWorkspaceDirectory(root, path, first.nextCursor);
    assert.equal(first.entries.length, 200);
    assert.equal(first.nextCursor, "200");
    assert.equal(second.entries.length, 5);
    assert.equal(second.nextCursor, null);
    assert.equal(new Set([...first.entries, ...second.entries].map((entry) => entry.path)).size, 205);
  });

  test("searches unloaded descendants on demand and respects the active collection", async () => {
    const root = await createWorkspace();
    const projects = await searchWorkspace(root, "第001章", "projects");
    assert.deepEqual(projects.results.map((entry) => entry.path), [
      "长篇/示例书/正文/第001章.md",
    ]);
    const libraries = await searchWorkspace(root, "第1章", "libraries");
    assert.deepEqual(libraries.results.map((entry) => entry.path), [
      "拆文库/盘龙/章节/第1章.md",
    ]);
    assert.equal(projects.truncated, false);
    const pathOnly = await searchWorkspace(root, "示例书", "projects");
    assert.deepEqual(pathOnly.results, []);
  });

  test("continues searching later projects after one subtree exceeds the depth limit", async () => {
    const root = await createDeepSearchWorkspace();
    const result = await searchWorkspace(root, "第001章", "projects");
    assert.deepEqual(result.results.map((entry) => entry.path), [
      "B目标项目/正文/第001章.md",
    ]);
    assert.equal(result.truncated, true);
    assert.deepEqual(result.truncation, {
      byResults: false,
      byNodes: false,
      byDepth: true,
      byReadError: false,
    });
  });

  test("reports result-limit and node-budget truncation independently", async () => {
    const resultRoot = await createOversizedWorkspace(205);
    const byResults = await searchWorkspace(resultRoot, "第", "projects");
    assert.equal(byResults.results.length, 100);
    assert.deepEqual(byResults.truncation, {
      byResults: true,
      byNodes: false,
      byDepth: false,
      byReadError: false,
    });

    const budgetRoot = await createSearchBudgetWorkspace();
    const byNodes = await searchWorkspace(budgetRoot, "不存在的文件名", "projects");
    assert.deepEqual(byNodes.results, []);
    assert.deepEqual(byNodes.truncation, {
      byResults: false,
      byNodes: true,
      byDepth: false,
      byReadError: false,
    });
  });

  test("marks search results incomplete when an unloaded descendant is unreadable", async (context) => {
    if (process.platform === "win32" || process.getuid?.() === 0) {
      context.skip("当前平台或用户无法制造不可读目录");
      return;
    }
    const root = await createWorkspace();
    const restricted = resolve(root, "长篇", "示例书", "正文", "受限卷");
    await mkdir(restricted, { recursive: true });
    await writeFile(resolve(restricted, "目标章.md"), "不可读取的正文", "utf8");
    await chmod(restricted, 0o000);
    try {
      const baseUrl = await startServer(root);
      const response = await fetch(
        `${baseUrl}/api/search?q=${encodeURIComponent("目标章")}&scope=projects`,
      );
      assert.equal(response.status, 200);
      const result = await response.json();
      assert.deepEqual(result.results, []);
      assert.equal(result.truncated, true);
      assert.deepEqual(result.truncation, {
        byResults: false,
        byNodes: false,
        byDepth: false,
        byReadError: true,
      });
      assert.deepEqual(
        result.scanErrors.map(({ path, code }) => ({ path, code })),
        [{ path: "长篇/示例书/正文/受限卷", code: "EACCES" }],
      );
    } finally {
      await chmod(restricted, 0o755);
    }
  });
});

describe("path boundary", () => {
  test("rejects traversal and absolute paths", async () => {
    const root = await createWorkspace();
    await assert.rejects(
      resolveWorkspacePath(root, "../outside.md"),
      (error) => error instanceof DashboardError && error.code === "path_outside_workspace",
    );
    await assert.rejects(
      resolveWorkspacePath(root, "/etc/hosts"),
      (error) => error instanceof DashboardError && error.code === "path_outside_workspace",
    );
    await assert.rejects(
      resolveWorkspaceDirectory(root, "../outside"),
      (error) => error instanceof DashboardError && error.code === "path_outside_workspace",
    );
  });

  test("does not follow file symlinks", async (context) => {
    const root = await createWorkspace();
    const outside = resolve(root, "..", `outside-${Date.now()}.md`);
    await writeFile(outside, "outside", "utf8");
    temporaryDirectories.push(outside);
    try {
      await symlink(outside, resolve(root, "逃逸.md"));
    } catch (error) {
      if (error?.code === "EPERM") {
        context.skip("当前平台不允许创建测试符号链接");
        return;
      }
      throw error;
    }
    await assert.rejects(
      resolveWorkspacePath(root, "逃逸.md", { editableOnly: true }),
      (error) => error instanceof DashboardError && error.code === "symlink_not_editable",
    );
  });
});

describe("CLI portability", () => {
  test("uses each operating system's default-browser command", () => {
    const url = "http://127.0.0.1:43110";
    assert.deepEqual(browserLaunchCommand(url, "darwin"), {
      command: "open",
      args: [url],
    });
    assert.deepEqual(browserLaunchCommand(url, "linux"), {
      command: "xdg-open",
      args: [url],
    });
    assert.deepEqual(browserLaunchCommand(url, "win32"), {
      command: "cmd",
      args: ["/c", "start", "", url],
    });
  });

  test("recognizes the CLI entrypoint through a symlinked install path", async (context) => {
    const root = await createWorkspace();
    const alias = `${root}-alias`;
    temporaryDirectories.push(alias);
    try {
      await symlink(root, alias, process.platform === "win32" ? "junction" : "dir");
    } catch (error) {
      if (error?.code === "EPERM") {
        context.skip("当前平台不允许创建测试目录链接");
        return;
      }
      throw error;
    }

    assert.equal(
      pathsReferToSameFile(
        resolve(root, "长篇", "示例书", "正文", "第001章.md"),
        resolve(alias, "长篇", "示例书", "正文", "第001章.md"),
      ),
      true,
    );
  });

  test("rejects missing flag values and empty/non-numeric --port cleanly", () => {
    assert.throws(
      () => parseCliArguments(["--host"]),
      (error) => error instanceof DashboardError && error.code === "missing_host",
    );
    assert.throws(
      () => parseCliArguments(["--root", "--open"]),
      (error) => error instanceof DashboardError && error.code === "missing_root",
    );
    for (const badPort of ["", "   ", "-1", "70000", "43110.5", "abc"]) {
      assert.throws(
        () => parseCliArguments(["--port", badPort]),
        (error) => error instanceof DashboardError && error.code === "invalid_port",
      );
    }
    assert.equal(parseCliArguments(["--port", "0"]).port, 0);
    assert.equal(parseCliArguments(["--port", "65535"]).port, 65535);
  });
});

describe("HTTP API", () => {
  test("serves the bundled page and every asset it references", async () => {
    const baseUrl = await startServer(await createWorkspace());

    const page = await fetch(`${baseUrl}/`);
    assert.equal(page.status, 200);
    assert.match(page.headers.get("content-type"), /^text\/html/);
    const html = await page.text();
    const assetPaths = [...html.matchAll(/(?:href|src)="(\/[^"]+)"/g)].map((match) => match[1]);
    assert.deepEqual(assetPaths.sort(), ["/app.js", "/styles.css", "/tokens.css"]);

    for (const [assetPath, contentType] of [
      ["/tokens.css", /^text\/css/],
      ["/styles.css", /^text\/css/],
      ["/app.js", /javascript/],
    ]) {
      const asset = await fetch(`${baseUrl}${assetPath}`);
      assert.equal(asset.status, 200, `${assetPath} must be served from the story skill bundle`);
      assert.match(asset.headers.get("content-type"), contentType);
      assert.ok((await asset.text()).length > 0, `${assetPath} must not be empty`);
    }
  });

  test("serves lazy roots, directory pages, and on-demand search", async () => {
    const root = await createWorkspace();
    const baseUrl = await startServer(root);

    const workspace = await fetch(`${baseUrl}/api/workspace`).then((response) => response.json());
    assert.deepEqual(workspace.projects[0].children, []);
    assert.doesNotMatch(JSON.stringify(workspace), /第001章\.md/);

    const tree = await fetch(
      `${baseUrl}/api/tree?path=${encodeURIComponent("长篇/示例书")}`,
    ).then((response) => response.json());
    assert.deepEqual(
      tree.entries.filter((entry) => entry.type === "directory").map((entry) => entry.name),
      ["大纲", "正文"],
    );

    const search = await fetch(
      `${baseUrl}/api/search?q=${encodeURIComponent("第001章")}&scope=projects`,
    ).then((response) => response.json());
    assert.deepEqual(search.results.map((entry) => entry.path), [
      "长篇/示例书/正文/第001章.md",
    ]);

    const traversal = await fetch(
      `${baseUrl}/api/tree?path=${encodeURIComponent("../outside")}`,
    );
    assert.equal(traversal.status, 403);
    const invalidCursor = await fetch(
      `${baseUrl}/api/tree?path=${encodeURIComponent("长篇/示例书")}&cursor=next`,
    );
    assert.equal(invalidCursor.status, 400);
    const hiddenDirectory = await fetch(
      `${baseUrl}/api/tree?path=${encodeURIComponent("长篇/示例书/.git")}`,
    );
    assert.equal(hiddenDirectory.status, 403);
  });

  test("escapes HTML-significant characters in JSON responses", async () => {
    const root = await createWorkspace();
    const baseUrl = await startServer(root);
    const query = "<script>alert(1)</script>&\u2028\u2029";

    const response = await fetch(
      `${baseUrl}/api/search?q=${encodeURIComponent(query)}&scope=projects`,
    );
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("content-type"), "application/json; charset=utf-8");

    const rawBody = await response.text();
    assert.doesNotMatch(rawBody, /[<>&\u2028\u2029]/u);
    assert.equal(JSON.parse(rawBody).query, query.trim());
  });

  test("rejects malformed UTF-8 without overwriting or deleting the original bytes", async () => {
    const root = await createWorkspace();
    const baseUrl = await startServer(root);
    const path = "长篇/示例书/正文/第001章.md";
    const target = resolve(root, path);
    const invalid = Buffer.from([0x61, 0xff, 0x80, 0x62]);
    await writeFile(target, invalid);
    const url = `${baseUrl}/api/file`;
    const expectedVersion = createHash("sha256").update(invalid.toString("utf8")).digest("hex");
    const body = { path, content: "更新", expectedVersion };
    for (const [method, force] of [["GET", false], ["PUT", false], ["PUT", true], ["DELETE", false]]) {
      const response = method === "GET"
        ? await fetch(`${url}?path=${encodeURIComponent(path)}`)
        : await fetch(url, {
          method,
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ ...body, force }),
        });
      assert.equal(response.status, 422, method);
      assert.equal((await response.json()).error.code, "invalid_utf8");
      assert.deepEqual(await readFile(target), invalid);
    }
    const valid = "\uFEFF一行\r\n原有的\uFFFD";
    await writeFile(target, valid);
    const loaded = await fetch(`${url}?path=${encodeURIComponent(path)}`).then((res) => res.json());
    assert.equal(loaded.content, valid);
    assert.equal(loaded.version, createHash("sha256").update(valid).digest("hex"));
  });

  test("enforces the 2 MiB manuscript limit after decoding JSON escapes", async () => {
    const root = await createWorkspace();
    const baseUrl = await startServer(root);
    const path = "长篇/示例书/正文/第001章.md";
    const target = resolve(root, path);
    const limit = 2 * 1024 * 1024;
    const original = '"'.repeat(limit - 1);
    await writeFile(target, original);
    const url = `${baseUrl}/api/file`;
    const loaded = await fetch(`${url}?path=${encodeURIComponent(path)}`).then((res) => res.json());
    const save = (content, expectedVersion) => fetch(url, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ path, content, expectedVersion }),
    });
    const updated = original + "\n";
    const accepted = await save(updated, loaded.version);
    assert.equal(accepted.status, 200);
    const rejected = await save(updated + "字", (await accepted.json()).version);
    assert.equal(rejected.status, 413);
    assert.equal((await rejected.json()).error.code, "file_too_large");
    assert.equal(await readFile(target, "utf8"), updated);
  });

  test("loads and atomically saves an editable file", async () => {
    const root = await createWorkspace();
    const baseUrl = await startServer(root);
    const filePath = "长篇/示例书/正文/第001章.md";

    const loadedResponse = await fetch(
      `${baseUrl}/api/file?path=${encodeURIComponent(filePath)}`,
    );
    assert.equal(loadedResponse.status, 200);
    assert.match(loadedResponse.headers.get("content-security-policy"), /default-src 'self'/);
    const loaded = await loadedResponse.json();
    assert.equal(loaded.content, "初稿");

    const savedResponse = await fetch(`${baseUrl}/api/file`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        path: filePath,
        content: "修改后的正文",
        expectedVersion: loaded.version,
      }),
    });
    assert.equal(savedResponse.status, 200);
    const saved = await savedResponse.json();
    assert.equal(saved.ok, true);
    assert.equal(await readFile(resolve(root, filePath), "utf8"), "修改后的正文");
  });

  test("returns 409 instead of overwriting an externally changed file", async () => {
    const root = await createWorkspace();
    const baseUrl = await startServer(root);
    const filePath = "长篇/示例书/正文/第001章.md";
    const loaded = await fetch(
      `${baseUrl}/api/file?path=${encodeURIComponent(filePath)}`,
    ).then((response) => response.json());

    await new Promise((accept) => setTimeout(accept, 20));
    await writeFile(resolve(root, filePath), "外部程序的新内容", "utf8");

    const response = await fetch(`${baseUrl}/api/file`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        path: filePath,
        content: "Dashboard 里的旧内容",
        expectedVersion: loaded.version,
      }),
    });
    assert.equal(response.status, 409);
    const payload = await response.json();
    assert.equal(payload.error.code, "file_changed");
    assert.equal(typeof payload.error.currentVersion, "string");
    assert.equal(payload.error.currentVersion.length, 64);
    assert.equal(await readFile(resolve(root, filePath), "utf8"), "外部程序的新内容");

    // 显式携带 force: true 允许用户在冲突弹窗确认后覆盖保存
    const forced = await fetch(`${baseUrl}/api/file`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        path: filePath,
        content: "用户确认覆盖后的内容",
        expectedVersion: loaded.version,
        force: true,
      }),
    });
    assert.equal(forced.status, 200);
    const forcedPayload = await forced.json();
    assert.equal(forcedPayload.ok, true);
    assert.equal(await readFile(resolve(root, filePath), "utf8"), "用户确认覆盖后的内容");
  });

  test("serves /favicon.ico without 404 and streams debounced /api/events SSE on file edits", async () => {
    const root = await createWorkspace();
    const baseUrl = await startServer(root);

    const favicon = await fetch(`${baseUrl}/favicon.ico`);
    assert.notEqual(favicon.status, 404);

    const controller = new AbortController();
    const sseResponse = await fetch(`${baseUrl}/api/events`, { signal: controller.signal });
    assert.equal(sseResponse.status, 200);
    assert.match(sseResponse.headers.get("content-type"), /^text\/event-stream/);

    const reader = sseResponse.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    const readUntil = async (predicate, timeoutMs = 4000) => {
      const deadline = Date.now() + timeoutMs;
      while (Date.now() < deadline) {
        if (predicate(buffer)) return buffer;
        const remaining = Math.max(10, deadline - Date.now());
        const chunk = await Promise.race([
          reader.read(),
          new Promise((_, reject) => setTimeout(() => reject(new Error("SSE timeout")), remaining)),
        ]);
        if (chunk.done) break;
        buffer += decoder.decode(chunk.value, { stream: true });
      }
      if (predicate(buffer)) return buffer;
      throw new Error(`SSE predicate not met. Buffer: ${buffer}`);
    };

    try {
      await readUntil((text) => text.includes("event: ready"));
      await writeFile(resolve(root, "长篇", "示例书", "正文", "第001章.md"), "外部热更新正文", "utf8");
      await readUntil((text) => text.includes("event: changed"));
      assert.match(buffer, /"type":"changed"/);
    } finally {
      controller.abort();
      await reader.cancel().catch(() => {});
    }
  });

  test("deletes an unchanged editable file but rejects cross-origin deletion", async () => {
    const root = await createWorkspace();
    const baseUrl = await startServer(root);
    const filePath = "长篇/示例书/正文/第001章.md";
    const loaded = await fetch(
      `${baseUrl}/api/file?path=${encodeURIComponent(filePath)}`,
    ).then((response) => response.json());

    const rejected = await fetch(`${baseUrl}/api/file`, {
      method: "DELETE",
      headers: {
        "Content-Type": "application/json",
        Origin: "https://example.com",
      },
      body: JSON.stringify({
        path: filePath,
        expectedVersion: loaded.version,
      }),
    });
    assert.equal(rejected.status, 403);
    assert.equal((await rejected.json()).error.code, "invalid_origin");
    assert.equal(await readFile(resolve(root, filePath), "utf8"), "初稿");

    const deletedResponse = await fetch(`${baseUrl}/api/file`, {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        path: filePath,
        expectedVersion: loaded.version,
      }),
    });
    assert.equal(deletedResponse.status, 200);
    const deleted = await deletedResponse.json();
    assert.deepEqual(deleted, { ok: true, path: filePath });
    await assert.rejects(
      readFile(resolve(root, filePath), "utf8"),
      (error) => error?.code === "ENOENT",
    );
  });

  test("does not delete a file changed after it was opened", async () => {
    const root = await createWorkspace();
    const baseUrl = await startServer(root);
    const filePath = "长篇/示例书/正文/第001章.md";
    const loaded = await fetch(
      `${baseUrl}/api/file?path=${encodeURIComponent(filePath)}`,
    ).then((response) => response.json());

    await new Promise((accept) => setTimeout(accept, 20));
    await writeFile(resolve(root, filePath), "外部程序的新内容", "utf8");

    const response = await fetch(`${baseUrl}/api/file`, {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        path: filePath,
        expectedVersion: loaded.version,
      }),
    });
    assert.equal(response.status, 409);
    assert.equal((await response.json()).error.code, "file_changed");
    assert.equal(await readFile(resolve(root, filePath), "utf8"), "外部程序的新内容");
  });

  test("accepts only one of several simultaneous saves based on the same version", async () => {
    const root = await createWorkspace();
    const baseUrl = await startServer(root);
    const filePath = "长篇/示例书/正文/第001章.md";
    const loaded = await fetch(
      `${baseUrl}/api/file?path=${encodeURIComponent(filePath)}`,
    ).then((response) => response.json());

    const responses = await Promise.all(
      Array.from({ length: 8 }, (_, index) =>
        fetch(`${baseUrl}/api/file`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            path: filePath,
            content: `并发写入-${index}`,
            expectedVersion: loaded.version,
          }),
        }),
      ),
    );
    const statuses = responses.map((response) => response.status);
    assert.equal(statuses.filter((status) => status === 200).length, 1, statuses);
    assert.equal(statuses.filter((status) => status === 409).length, 7, statuses);
    assert.match(await readFile(resolve(root, filePath), "utf8"), /^并发写入-[0-7]$/);
  });

  test("serializes simultaneous save and delete operations on the same version", async () => {
    const root = await createWorkspace();
    const baseUrl = await startServer(root);
    const filePath = "长篇/示例书/正文/第001章.md";
    const loaded = await fetch(
      `${baseUrl}/api/file?path=${encodeURIComponent(filePath)}`,
    ).then((response) => response.json());
    const versionedPath = { path: filePath, expectedVersion: loaded.version };

    const [saved, deleted] = await Promise.all([
      fetch(`${baseUrl}/api/file`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...versionedPath, content: "保存胜出时的正文" }),
      }),
      fetch(`${baseUrl}/api/file`, {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(versionedPath),
      }),
    ]);
    assert.deepEqual([saved.status, deleted.status].sort(), [200, 409]);
    if (saved.status === 200) {
      assert.equal(await readFile(resolve(root, filePath), "utf8"), "保存胜出时的正文");
    } else {
      await assert.rejects(
        readFile(resolve(root, filePath), "utf8"),
        (error) => error?.code === "ENOENT",
      );
    }
  });

  test("rejects unsupported files, traversal, and malformed JSON", async () => {
    const root = await createWorkspace();
    const baseUrl = await startServer(root);

    const unsupported = await fetch(
      `${baseUrl}/api/file?path=${encodeURIComponent("长篇/示例书/封面.png")}`,
    );
    assert.equal(unsupported.status, 415);

    const traversal = await fetch(
      `${baseUrl}/api/file?path=${encodeURIComponent("../outside.md")}`,
    );
    assert.equal(traversal.status, 403);

    const malformed = await fetch(`${baseUrl}/api/file`, {
      method: "PUT",
      body: "{bad",
    });
    assert.equal(malformed.status, 400);
    assert.equal((await malformed.json()).error.code, "invalid_json");

    const versionless = await fetch(`${baseUrl}/api/file`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        path: "长篇/示例书/正文/第001章.md",
        content: "不能无版本覆盖",
      }),
    });
    assert.equal(versionless.status, 400);
    assert.equal((await versionless.json()).error.code, "missing_file_version");

    // 删除同样必须带版本号：409 那道比较挡不住它（NaN > 0.5 恒为 false），
    // 少了这条断言，去掉守卫也能一路绿灯把章节删干净。
    const chapterPath = "长篇/示例书/正文/第001章.md";
    const versionlessDelete = await fetch(`${baseUrl}/api/file`, {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ path: chapterPath }),
    });
    assert.equal(versionlessDelete.status, 400);
    assert.equal((await versionlessDelete.json()).error.code, "missing_file_version");
    assert.equal(await readFile(resolve(root, chapterPath), "utf8"), "初稿");
  });

  test("keeps the saved file's permission bits instead of letting umask narrow them", async (context) => {
    if (process.platform === "win32") {
      context.skip("Windows 不使用 POSIX 权限位");
      return;
    }
    const root = await createWorkspace();
    const baseUrl = await startServer(root);
    const filePath = "长篇/示例书/正文/第001章.md";
    const absolutePath = resolve(root, filePath);
    await chmod(absolutePath, 0o664);

    const previousUmask = process.umask(0o022);
    try {
      const loaded = await fetch(
        `${baseUrl}/api/file?path=${encodeURIComponent(filePath)}`,
      ).then((response) => response.json());
      const saved = await fetch(`${baseUrl}/api/file`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          path: filePath,
          content: "改过的正文",
          expectedVersion: loaded.version,
        }),
      });
      assert.equal(saved.status, 200);
      assert.equal((await stat(absolutePath)).mode & 0o777, 0o664);
    } finally {
      process.umask(previousUmask);
    }
  });

  test("still serves the rest of the workspace when one library directory is unreadable", async (context) => {
    if (process.platform === "win32" || process.getuid?.() === 0) {
      context.skip("当前平台或用户无法制造不可读目录");
      return;
    }
    const root = await createWorkspace();
    const baseUrl = await startServer(root);
    const libraryRoot = resolve(root, "拆文库");
    await chmod(libraryRoot, 0o000);
    try {
      const response = await fetch(`${baseUrl}/api/workspace`);
      assert.equal(response.status, 200);
      const payload = await response.json();
      assert.deepEqual(payload.libraries, []);
      assert.equal(payload.limits.truncated, true);
      assert.equal(payload.limits.truncatedByReadError, true);
      assert.deepEqual(
        payload.scanErrors.map(({ path, code }) => ({ path, code })),
        [{ path: "拆文库", code: "EACCES" }],
      );
      assert.deepEqual(
        payload.projects.map((entry) => entry.path),
        ["长篇/示例书"],
      );
    } finally {
      await chmod(libraryRoot, 0o755);
    }
  });

  test("reports an actionable error when the workspace root itself is unreadable", async (context) => {
    if (process.platform === "win32" || process.getuid?.() === 0) {
      context.skip("当前平台或用户无法制造不可读目录");
      return;
    }
    const root = await createWorkspace();
    const baseUrl = await startServer(root);
    await chmod(root, 0o000);
    try {
      const response = await fetch(`${baseUrl}/api/workspace`);
      assert.equal(response.status, 403);
      const payload = await response.json();
      assert.equal(payload.error.code, "workspace_unreadable");
      assert.match(payload.error.message, /工作区目录无法读取/);
    } finally {
      await chmod(root, 0o755);
    }
  });

  test("rejects hidden/infrastructure directory files on GET/PUT/DELETE while allowing ./book lookup and .story", async () => {
    const root = await createWorkspace();
    await mkdir(resolve(root, ".claude"), { recursive: true });
    await mkdir(resolve(root, ".codex"), { recursive: true });
    await mkdir(resolve(root, ".story"), { recursive: true });
    await mkdir(resolve(root, "book", "正文"), { recursive: true });
    const claudeContent = '{"hooks":{}}';
    const codexContent = '{"hooks":{}}';
    const claudeVersion = createHash("sha256").update(claudeContent, "utf8").digest("hex");
    const codexVersion = createHash("sha256").update(codexContent, "utf8").digest("hex");
    await writeFile(resolve(root, ".claude", "settings.local.json"), claudeContent, "utf8");
    await writeFile(resolve(root, ".codex", "hooks.json"), codexContent, "utf8");
    await writeFile(resolve(root, ".story", "notes.md"), "作者记忆", "utf8");
    await writeFile(resolve(root, "book", "正文", "第1章.md"), "第一章", "utf8");

    const baseUrl = await startServer(root);

    for (const [hiddenPath, version, original] of [
      [".claude/settings.local.json", claudeVersion, claudeContent],
      [".codex/hooks.json", codexVersion, codexContent],
      ["拆文库/盘龙/.omc/state/secrets.json", createHash("sha256").update("{}", "utf8").digest("hex"), "{}"],
    ]) {
      const getRes = await fetch(`${baseUrl}/api/file?path=${encodeURIComponent(hiddenPath)}`);
      assert.equal(getRes.status, 403, `GET ${hiddenPath} must 403`);
      assert.equal((await getRes.json()).error.code, "directory_hidden");

      const putRes = await fetch(`${baseUrl}/api/file`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ path: hiddenPath, content: "pwned", expectedVersion: version }),
      });
      assert.equal(putRes.status, 403, `PUT ${hiddenPath} must 403`);
      assert.equal((await putRes.json()).error.code, "directory_hidden");

      const delRes = await fetch(`${baseUrl}/api/file`, {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ path: hiddenPath, expectedVersion: version }),
      });
      assert.equal(delRes.status, 403, `DELETE ${hiddenPath} must 403`);
      assert.equal((await delRes.json()).error.code, "directory_hidden");
      assert.equal(await readFile(resolve(root, hiddenPath), "utf8"), original);
    }

    // Leading ./ prefix on a visible directory must succeed (not be rejected as hidden ".")
    const dotSlashTree = await fetch(`${baseUrl}/api/tree?path=${encodeURIComponent("./book")}`);
    assert.equal(dotSlashTree.status, 200);
    const dotSlashPayload = await dotSlashTree.json();
    assert.equal(dotSlashPayload.path, "book");
    assert.deepEqual(dotSlashPayload.entries.map((entry) => entry.name), ["正文"]);

    const dotSlashFile = await fetch(`${baseUrl}/api/file?path=${encodeURIComponent("./book/正文/第1章.md")}`);
    assert.equal(dotSlashFile.status, 200);
    assert.equal((await dotSlashFile.json()).content, "第一章");

    // .story is explicitly allowed by shouldIgnoreDirectory
    const storyFile = await fetch(`${baseUrl}/api/file?path=${encodeURIComponent(".story/notes.md")}`);
    assert.equal(storyFile.status, 200);
    assert.equal((await storyFile.json()).content, "作者记忆");

    // Symlinked directory pointing into a hidden dir must also be rejected on file access
    let linked = false;
    try {
      await symlink(resolve(root, ".claude"), resolve(root, "visible-link"), "dir");
      linked = true;
    } catch {}
    if (linked) {
      const symlinkFileRes = await fetch(
        `${baseUrl}/api/file?path=${encodeURIComponent("visible-link/settings.local.json")}`,
      );
      assert.equal(symlinkFileRes.status, 403);
      assert.equal((await symlinkFileRes.json()).error.code, "directory_hidden");
    }
  });
});

describe("Frontend app.js helpers", () => {
  async function loadAppHarness(fetchImpl) {
    const appSource = await readFile(
      new URL("../skills/story/assets/app.js", import.meta.url),
      "utf8",
    );
    const makeElement = (extra = {}) => {
      const classes = new Set();
      const attrs = new Map();
      return {
        hidden: false,
        disabled: false,
        value: "",
        textContent: "",
        innerHTML: "",
        title: "",
        dataset: {},
        style: {},
        children: [],
        selectionStart: 0,
        setSelectionRange(start, end) {
          this.selectionStart = start;
          this.selectionEnd = end;
        },
        scrollTop: 0,
        clientWidth: 400,
        classList: {
          add: (...names) => names.forEach((name) => classes.add(name)),
          remove: (...names) => names.forEach((name) => classes.delete(name)),
          toggle: (name, force) => (force ? classes.add(name) : classes.delete(name)),
          contains: (name) => classes.has(name),
        },
        setAttribute: (k, v) => attrs.set(k, String(v)),
        removeAttribute: (k) => attrs.delete(k),
        getAttribute: (k) => attrs.get(k) ?? null,
        addEventListener: () => {},
        append: () => {},
        appendChild: () => {},
        replaceChildren: () => {},
        querySelector: () => makeElement(),
        querySelectorAll: () => [],
        focus: () => {},
        select: () => {},
        remove: () => {},
        showModal: () => {},
        getBoundingClientRect: () => ({ height: 20 }),
        ...extra,
      };
    };

    const bySelector = new Map();
    const getEl = (selector) => {
      if (!bySelector.has(selector)) bySelector.set(selector, makeElement());
      return bySelector.get(selector);
    };
    const body = makeElement();
    const documentElement = makeElement();
    const document = {
      body,
      documentElement,
      fonts: { ready: Promise.resolve() },
      querySelector: (selector) => getEl(selector),
      querySelectorAll: () => [],
      createElement: () => makeElement(),
      createDocumentFragment: () => makeElement(),
      addEventListener: () => {},
    };
    const windowObj = {
      location: { href: "http://127.0.0.1:43110/", search: "" },
      history: { replaceState: () => {} },
      matchMedia: () => ({ matches: false, addEventListener: () => {} }),
      addEventListener: () => {},
      requestAnimationFrame: () => 1,
      setTimeout: () => 1,
      clearTimeout: () => {},
      confirm: () => true,
      getComputedStyle: () => ({
        fontFamily: "sans-serif",
        fontSize: "16px",
        fontWeight: "400",
        fontStyle: "normal",
        lineHeight: "24px",
        letterSpacing: "normal",
        wordSpacing: "normal",
        textTransform: "none",
        textIndent: "0px",
        wordBreak: "normal",
        tabSize: "4",
        paddingLeft: "0px",
        paddingRight: "0px",
        paddingTop: "0px",
        paddingBottom: "0px",
      }),
    };
    const storage = new Map();
    const context = vm.createContext({
      window: windowObj,
      document,
      localStorage: {
        getItem: (k) => storage.get(k) ?? null,
        setItem: (k, v) => storage.set(k, String(v)),
      },
      ResizeObserver: class {
        observe() {}
      },
      fetch: fetchImpl,
      URL,
      URLSearchParams,
      TextEncoder,
      Intl,
      Promise,
      Set,
      Map,
      console,
    });
    vm.runInContext(
      `${appSource}\nglobalThis.__test = { state, elements, inlineMarkdown, codeDocumentToSafeHtml, relativeParentPath, lineStartOffset, collectLoadedEditableFiles, openFile, deleteFile };`,
      context,
    );
    return { ...context.__test, getEl, document };
  }

  test("inlineMarkdown preserves wildcards and underscores inside inline code spans", async () => {
    const { inlineMarkdown } = await loadAppHarness(async () => ({
      ok: true,
      status: 200,
      json: async () => ({ workspace: { name: "w", path: "/w" }, libraries: [], projects: [], scanErrors: [], limits: {} }),
    }));

    assert.equal(
      inlineMarkdown("`大纲/细纲_第N章*.md` 和 `正文/*.md`"),
      "<code>大纲/细纲_第N章*.md</code> 和 <code>正文/*.md</code>",
    );
    assert.equal(inlineMarkdown("`__pycache__`"), "<code>__pycache__</code>");
    assert.equal(
      inlineMarkdown("**加粗** 与 *斜体* 与 `$1` 与 `__init__`"),
      "<strong>加粗</strong> 与 <em>斜体</em> 与 <code>$1</code> 与 <code>__init__</code>",
    );
  });

  test("openFile detects and preserves LF, CRLF, and CR line endings on activeFile", async () => {
    const files = {
      "a-crlf.md": { path: "a-crlf.md", name: "a-crlf.md", content: "第一行\r\n第二行\r\n", version: "a".repeat(64), mtimeMs: 1, size: 10 },
      "b-cr.md": { path: "b-cr.md", name: "b-cr.md", content: "第一行\r第二行\r", version: "b".repeat(64), mtimeMs: 1, size: 10 },
      "c-lf.md": { path: "c-lf.md", name: "c-lf.md", content: "第一行\n第二行\n", version: "c".repeat(64), mtimeMs: 1, size: 10 },
    };
    const { state, openFile } = await loadAppHarness(async (url) => {
      if (url.startsWith("/api/workspace")) {
        return { ok: true, status: 200, json: async () => ({ workspace: { name: "w", path: "/w" }, libraries: [], projects: [], scanErrors: [], limits: {} }) };
      }
      const requested = new URL(url, "http://127.0.0.1").searchParams.get("path");
      return { ok: true, status: 200, json: async () => ({ ...files[requested] }) };
    });

    await openFile("a-crlf.md", { force: true });
    assert.equal(state.activeFile.eol, "\r\n");

    await openFile("b-cr.md", { force: true });
    assert.equal(state.activeFile.eol, "\r");

    await openFile("c-lf.md", { force: true });
    assert.equal(state.activeFile.eol, "\n");
  });

  test("codeDocumentToSafeHtml preserves JSON indentation and relativeParentPath strips container prefix", async () => {
    const { codeDocumentToSafeHtml, relativeParentPath } = await loadAppHarness(async () => ({
      ok: true,
      status: 200,
      json: async () => ({ workspace: { name: "w", path: "/w" }, libraries: [], projects: [], scanErrors: [], limits: {} }),
    }));

    const html = codeDocumentToSafeHtml('{"role":{"name":"陈渡"}}', "_tracking-state.json");
    assert.match(html, /class="preview-code-document"/);
    assert.match(html, /data-line="2">  &quot;role&quot;: \{/);
    assert.match(html, /data-line="3">    &quot;name&quot;: &quot;陈渡&quot;/);

    assert.equal(relativeParentPath("长篇/雾港收档人/设定/角色/陈渡.md"), "雾港收档人 / 设定 / 角色");
    assert.equal(relativeParentPath("长篇/雾港收档人/追踪/角色状态/陈渡.md"), "雾港收档人 / 追踪 / 角色状态");
    assert.equal(relativeParentPath("拆文库/盘龙/拆文报告.md"), "盘龙");
  });

  test("openFile is blocked during in-flight delete and deleteFile guards activeFile cleanup", async () => {
    let releaseDelete;
    const deleteGate = new Promise((accept) => {
      releaseDelete = accept;
    });
    const fileA = { path: "a.md", name: "a.md", content: "A", version: "a".repeat(64), mtimeMs: 1, size: 1 };
    const fileB = { path: "b.md", name: "b.md", content: "B", version: "b".repeat(64), mtimeMs: 1, size: 1 };
    let fetchedB = 0;

    const { state, elements, openFile, deleteFile } = await loadAppHarness(async (url, options = {}) => {
      if (url.startsWith("/api/workspace")) {
        return { ok: true, status: 200, json: async () => ({ workspace: { name: "w", path: "/w" }, libraries: [], projects: [], scanErrors: [], limits: {} }) };
      }
      if (options.method === "DELETE") {
        await deleteGate;
        return { ok: true, status: 200, json: async () => ({ ok: true, path: "a.md" }) };
      }
      const requested = new URL(url, "http://127.0.0.1").searchParams.get("path");
      if (requested === "b.md") fetchedB += 1;
      return { ok: true, status: 200, json: async () => ({ ...(requested === "a.md" ? fileA : fileB) }) };
    });

    await openFile("a.md", { force: true });
    const deletePromise = deleteFile();
    assert.equal(state.deleting, true);

    // Clicking another file while delete is in flight must be ignored
    await openFile("b.md", { force: true });
    assert.equal(fetchedB, 0);
    assert.equal(state.activeFile.path, "a.md");

    // Even if activeFile changed via another path before DELETE resolved, cleanup must not wipe it
    state.activeFile = fileB;
    elements.editorInput.value = "B";
    elements.editorWorkspace.hidden = false;
    releaseDelete();
    await deletePromise;
    assert.equal(state.deleting, false);
    assert.equal(state.activeFile, fileB);
    assert.equal(elements.editorInput.value, "B");
    assert.equal(elements.editorWorkspace.hidden, false);
  });

  test("lineStartOffset and collectLoadedEditableFiles support direct jump and lazy empty quick-open", async () => {
    const { lineStartOffset, collectLoadedEditableFiles } = await loadAppHarness(async () => ({
      ok: true,
      status: 200,
      json: async () => ({ workspace: { name: "w", path: "/w" }, libraries: [], projects: [], scanErrors: [], limits: {} }),
    }));

    const text = "第一行\n第二行\n第三行";
    assert.equal(lineStartOffset(text, 1), 0);
    assert.equal(lineStartOffset(text, 2), 4);
    assert.equal(lineStartOffset(text, 3), 8);
    assert.equal(lineStartOffset(text, 99), text.length);

    const tree = [
      {
        type: "directory",
        path: "book",
        loaded: true,
        children: [
          { type: "file", path: "book/.hidden", editable: false },
          { type: "file", path: "book/a.md", editable: true },
          {
            type: "directory",
            path: "book/sub",
            loaded: false,
            children: [{ type: "file", path: "book/sub/ignored.md", editable: true }],
          },
          { type: "file", path: "book/b.md", editable: true },
          { type: "file", path: "book/c.md", editable: true },
          { type: "file", path: "book/d.md", editable: true },
        ],
      },
    ];
    assert.deepEqual(
      Array.from(collectLoadedEditableFiles(tree, 3), (n) => n.path),
      ["book/a.md", "book/b.md", "book/c.md"],
    );
  });
});
