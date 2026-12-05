"use strict"

// Shared capability-list parser and transactional file publisher for
// story-setup deploy-time agent/command generators (Codex, OpenCode, Antigravity).

import fs from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"

function canonicalFilePath(p) {
  try {
    return typeof fs.realpathSync.native === "function"
      ? fs.realpathSync.native(p)
      : fs.realpathSync(p)
  } catch {
    return path.resolve(p)
  }
}

export function isMainModule(metaUrl, argv1 = process.argv[1]) {
  if (!argv1) return false
  return canonicalFilePath(fileURLToPath(metaUrl)) === canonicalFilePath(argv1)
}

export const CAPABILITY_NAME_RE = /^[A-Za-z][A-Za-z0-9_-]*$/
export const SAFE_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9_-]*$/

export function parseCapabilityList(value, field, supportedTools, hostLabel) {
  if (!value) {
    throw new Error(`${field}: empty or block-style capability declarations are unsupported`)
  }
  const match = /^\[\s*(.*?)\s*\]$/.exec(String(value))
  if (!match) throw new Error(`${field}: expected an inline list like [Read, Glob]`)
  const inner = match[1]
  if (!inner.trim()) return []
  const parsed = []
  for (const rawItem of inner.split(",")) {
    let item = rawItem.trim()
    if (!item) throw new Error(`${field}: empty capability-list item`)
    if (item[0] === '"' || item[0] === "'") {
      const quote = item[0]
      if (item.length < 2 || item.at(-1) !== quote || item.slice(1, -1).includes(quote)) {
        throw new Error(`${field}: malformed quoted capability ${JSON.stringify(item)}`)
      }
      item = item.slice(1, -1)
    } else if (item.includes('"') || item.includes("'")) {
      throw new Error(`${field}: malformed quoted capability ${JSON.stringify(item)}`)
    }
    if (!CAPABILITY_NAME_RE.test(item)) {
      throw new Error(`${field}: invalid capability name ${JSON.stringify(item)}`)
    }
    if (!supportedTools.has(item)) {
      throw new Error(`${field}: unsupported ${hostLabel} capability ${JSON.stringify(item)}`)
    }
    parsed.push(item)
  }
  return parsed
}

function lstatOrNull(targetPath) {
  try {
    return fs.lstatSync(targetPath)
  } catch (error) {
    if (error && error.code === "ENOENT") return null
    throw error
  }
}

export function publishFiles(rendered, dstDir, options = {}) {
  const suffix = options.suffix || ".md"
  const ops = {
    renameSync: options.renameSync || fs.renameSync,
    unlinkSync: options.unlinkSync || fs.unlinkSync,
    copyFileSync: options.copyFileSync || fs.copyFileSync,
  }
  const dstInfo = lstatOrNull(dstDir)
  if (dstInfo && dstInfo.isSymbolicLink()) {
    throw new Error(`destination directory must not be a symlink: ${dstDir}`)
  }
  if (dstInfo && !dstInfo.isDirectory()) {
    throw new Error(`destination is not a directory: ${dstDir}`)
  }

  fs.mkdirSync(dstDir, { recursive: true })
  const parentDir = path.dirname(dstDir)
  const baseName = path.basename(dstDir)
  const staging = fs.mkdtempSync(path.join(parentDir, `.${baseName}.staging-`))
  const backup = fs.mkdtempSync(path.join(parentDir, `.${baseName}.backup-`))
  try {
    for (const [filename, content] of Object.entries(rendered)) {
      fs.writeFileSync(path.join(staging, filename), content, "utf8")
    }

    const existing = fs
      .readdirSync(dstDir)
      .filter((name) => name.endsWith(suffix))
      .sort()
    for (const name of existing) {
      const fullPath = path.join(dstDir, name)
      const info = fs.lstatSync(fullPath)
      if (info.isDirectory() && !info.isSymbolicLink()) {
        const err = new Error(`generated target is a directory: ${fullPath}`)
        err.code = "EISDIR"
        throw err
      }
      if (info.isSymbolicLink()) {
        fs.symlinkSync(fs.readlinkSync(fullPath), path.join(backup, name))
      } else {
        ops.copyFileSync(fullPath, path.join(backup, name))
      }
    }

    try {
      for (const filename of Object.keys(rendered)) {
        ops.renameSync(path.join(staging, filename), path.join(dstDir, filename))
      }
      for (const stale of existing) {
        if (!(stale in rendered)) {
          ops.unlinkSync(path.join(dstDir, stale))
        }
      }
    } catch (commitError) {
      const restoreNames = new Set(fs.readdirSync(backup))
      for (const name of fs.readdirSync(dstDir).filter((n) => n.endsWith(suffix))) {
        const current = path.join(dstDir, name)
        const info = lstatOrNull(current)
        if (!info || (info.isDirectory() && !info.isSymbolicLink())) continue
        if (restoreNames.has(name)) continue
        try { ops.unlinkSync(current) } catch {}
      }
      for (const name of restoreNames) {
        const orig = path.join(backup, name)
        const target = path.join(dstDir, name)
        try {
          const origInfo = fs.lstatSync(orig)
          if (origInfo.isSymbolicLink()) {
            const targetInfo = lstatOrNull(target)
            if (targetInfo) ops.unlinkSync(target)
            fs.symlinkSync(fs.readlinkSync(orig), target)
          } else {
            ops.copyFileSync(orig, target)
          }
        } catch {}
      }
      throw commitError
    }

    return Object.keys(rendered).map((filename) => path.join(dstDir, filename))
  } finally {
    fs.rmSync(staging, { recursive: true, force: true })
    fs.rmSync(backup, { recursive: true, force: true })
  }
}
