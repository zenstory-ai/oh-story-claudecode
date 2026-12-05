"use strict";

const fs = require("fs");
const https = require("https");
const path = require("path");
const cdpUtils = require("./cdp-utils");

function probePage(port, { includePath = false, includeHasState = false } = {}) {
  const expr = includeHasState
    ? "JSON.stringify({host:location.host,hasState:!!window.__INITIAL_STATE__})"
    : includePath
      ? "JSON.stringify({host:location.host,path:location.pathname,len:(document.body&&document.body.innerText||'').length})"
      : "JSON.stringify({host:location.host,len:(document.body&&document.body.innerText||'').length})";
  return cdpUtils.evalJSONBase64(port, expr);
}

function verifyPageHost(
  port,
  hostToken,
  siteLabel,
  { includePath = false, includeHasState = false, throwOnError = false, redirectSuffix = "可能被重定向，已跳过。" } = {}
) {
  const probe = probePage(port, { includePath, includeHasState });
  if (!probe) {
    const msg = `CDP 无响应。请确认已用 browser-cdp 启动 Chrome（端口 ${port}），且 agent-browser 可用`;
    if (throwOnError) throw new Error(msg);
    console.error(`  ✗ ${msg}。`);
    return null;
  }
  if (probe.host && probe.host.indexOf(hostToken) === -1) {
    const msg = `当前页面非${siteLabel}（host=${probe.host}），${redirectSuffix}`;
    if (throwOnError) throw new Error(msg);
    console.error(`  ✗ ${msg}`);
    return null;
  }
  return probe;
}

function truncateDesc(raw, maxLen = 100) {
  const text = String(raw || "").replace(/\s+/g, " ").trim();
  if (text.length <= maxLen) return text;
  const cut = text.slice(0, maxLen);
  const sentence = cut.match(/^[\s\S]*[。！？]/);
  return (sentence ? sentence[0] : cut) + "...";
}

function appendDescBlock(lines, desc) {
  if (desc) lines.push("", "**简介**", "", desc);
}

function formatWan(raw, { unit = "", zeroAsFallback = false, fallback = "", stripNonDigits = false } = {}) {
  if (raw == null || raw === "" || (zeroAsFallback && raw === "0")) return fallback;
  const n = parseInt(stripNonDigits ? String(raw).replace(/[^0-9]/g, "") : raw, 10);
  if (isNaN(n)) return fallback;
  return (n >= 10000 ? (n / 10000).toFixed(1) + "万" : String(n)) + unit;
}

function hasArg(argv, name) {
  return argv.some((arg) => arg === name || String(arg).startsWith(`${name}=`));
}

function parseCommonCli(argv) {
  return {
    port: parseInt(cdpUtils.getArg(argv, "--port") || "9222", 10),
    outDir: cdpUtils.getArg(argv, "--outdir") || ".",
  };
}

function parseLibraryPagesArg(raw, given, defaultPages, maxPages, { hint, emptyLabel } = {}) {
  if (!given) return defaultPages;
  const text = raw === null || raw === undefined ? "" : String(raw).trim();
  const n = /^\d+$/.test(text) ? Number(text) : NaN;
  if (!Number.isInteger(n) || n < 1 || n > maxPages) {
    const shown = emptyLabel !== undefined ? text || emptyLabel : raw;
    throw new Error(`未知 --pages: ${shown}（${hint || `取 1-${maxPages} 的整数`}）`);
  }
  return n;
}

function normTitle(s) {
  return (s || "").replace(/\s+/g, "");
}

function findUrlByTitle(title, urls) {
  const key = normTitle(title);
  return urls.find((u) => normTitle(u.title) === key);
}

function buildMarkdownHeader(title, metaLines) {
  return [`# ${title}`, "", ...metaLines, "", "---", ""];
}

function writeOutputFile(outDir, filename, content) {
  fs.mkdirSync(outDir, { recursive: true });
  const filepath = path.join(outDir, filename);
  fs.writeFileSync(filepath, content, "utf-8");
  return filepath;
}

function fetchHttpsText(url, opts = {}, redirects = 3) {
  const {
    headers,
    timeout = 15000,
    insecureHTTPParser = false,
    maxBytes = 0,
    strictStatus200 = false,
    timeoutMsg = "request timeout",
    tooManyRedirectsMsg = null,
    validateRedirect = null,
  } = opts;
  return new Promise((resolve, reject) => {
    const reqOpts = { headers, timeout };
    if (insecureHTTPParser) reqOpts.insecureHTTPParser = true;
    const req = https.get(url, reqOpts, (res) => {
      const status = res.statusCode;
      if (status >= 300 && status < 400 && res.headers.location && (redirects > 0 || tooManyRedirectsMsg)) {
        res.resume();
        if (redirects <= 0) {
          reject(new Error(tooManyRedirectsMsg));
          return;
        }
        let next;
        try {
          next = new URL(res.headers.location, url);
        } catch {
          reject(new Error(`重定向地址无效：${res.headers.location}`));
          return;
        }
        if (validateRedirect) {
          const errMsg = validateRedirect(next);
          if (errMsg) {
            reject(new Error(errMsg));
            return;
          }
        }
        fetchHttpsText(next.toString(), opts, redirects - 1).then(resolve, reject);
        return;
      }
      if (strictStatus200 && status !== 200) {
        res.resume();
        reject(new Error(`HTTP ${status}`));
        return;
      }
      let body = "";
      res.setEncoding("utf8");
      res.on("data", (chunk) => {
        body += chunk;
        if (maxBytes && body.length > maxBytes) req.destroy(new Error("页面大小异常"));
      });
      res.on("end", () => {
        if (!strictStatus200 && (status < 200 || status >= 300)) {
          reject(new Error(`HTTP ${status}`));
          return;
        }
        resolve(body);
      });
      res.on("error", reject);
    });
    req.on("timeout", () => req.destroy(new Error(timeoutMsg)));
    req.on("error", reject);
  });
}

module.exports = {
  probePage,
  verifyPageHost,
  truncateDesc,
  appendDescBlock,
  formatWan,
  hasArg,
  parseCommonCli,
  parseLibraryPagesArg,
  normTitle,
  findUrlByTitle,
  buildMarkdownHeader,
  writeOutputFile,
  fetchHttpsText,
};
