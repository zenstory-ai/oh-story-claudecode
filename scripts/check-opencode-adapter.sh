#!/usr/bin/env bash
# check-opencode-adapter.sh — deterministic checks for the OpenCode adapter surface.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
ROOT="$REPO_ROOT/skills/story-setup/references/opencode"
CORE_PATH="$REPO_ROOT/skills/story-setup/references/templates/hooks/story_hook_core.js"
GENERATOR="$REPO_ROOT/skills/story-setup/scripts/generate-opencode-assets.mjs"
TMP_DIR="$(mktemp -d)"
SYNC_LOG="$TMP_DIR/sync.log"
trap 'rm -rf "$TMP_DIR"' EXIT

fail() { echo "FAIL: $*" >&2; exit 1; }
assert_file() { [ -f "$1" ] || fail "required file missing: $1"; }
assert_dir() { [ -d "$1" ] || fail "required directory missing: $1"; }
assert_grep() { grep -Eq "$1" "$2" || fail "$3 ($2)"; }

cd "$REPO_ROOT"

echo "OpenCode adapter check"
echo "======================"
echo "Repo: $REPO_ROOT"

assert_dir "$ROOT"
assert_file "$ROOT/AGENTS.md.tmpl"
assert_file "$ROOT/plugin.ts"
assert_file "$CORE_PATH"
assert_file "$GENERATOR"
assert_file "skills/story-setup/scripts/agent-gen-utils.mjs"
node --check "$GENERATOR"
node --check "skills/story-setup/scripts/agent-gen-utils.mjs"
node --check "$CORE_PATH"

# Verify AGENTS.md.tmpl stays in sync with CLAUDE.md.tmpl and --check-agents-md is read-only.
cp -R "$ROOT" "$TMP_DIR/opencode-before"
if ! node "$GENERATOR" --check-agents-md >"$SYNC_LOG" 2>&1; then
  cat "$SYNC_LOG" >&2 || true
  fail "OpenCode AGENTS.md.tmpl is out of sync with CLAUDE.md.tmpl"
fi
diff -qr "$TMP_DIR/opencode-before" "$ROOT" >/dev/null \
  || fail "generate-opencode-assets.mjs --check-agents-md modified files"
echo "  OK OpenCode AGENTS.md.tmpl in sync (--check-agents-md stayed read-only)"

# Generate agents + commands at deploy time into a fresh temp dir and verify idempotency.
GEN_DIR="$TMP_DIR/generated-opencode"
node "$GENERATOR" --opencode-dir "$GEN_DIR" >/dev/null
cp -R "$GEN_DIR" "$TMP_DIR/generated-first"
node "$GENERATOR" --opencode-dir "$GEN_DIR" >/dev/null
diff -qr "$TMP_DIR/generated-first" "$GEN_DIR" >/dev/null \
  || fail "generate-opencode-assets.mjs is not idempotent"
echo "  OK deploy-time generation is idempotent (second run is byte-identical)"

# Regression guard: invoking via symlinked skill path (.agents/skills -> ../skills)
# must still run main() and produce byte-identical OpenCode outputs.
node "$REPO_ROOT/.agents/skills/story-setup/scripts/generate-opencode-assets.mjs" \
  --opencode-dir "$TMP_DIR/sym-opencode" >/dev/null
diff -qr "$GEN_DIR" "$TMP_DIR/sym-opencode" >/dev/null \
  || fail "OpenCode generator no-oped or drifted when invoked through symlink path"
echo "  OK OpenCode generator works when invoked via symlink path"

# Transactional validation, rollback, symlink refusal, and permission/guard unit checks.
node --input-type=module - "$GENERATOR" "$TMP_DIR" <<'JS'
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { pathToFileURL } from "node:url"

const genPath = path.resolve(process.argv[2])
const tmp = process.argv[3]
const mod = await import(pathToFileURL(genPath).href)

const snap = (dir) => {
  const out = {}
  if (!fs.existsSync(dir)) return out
  const walk = (cur) => {
    for (const entry of fs.readdirSync(cur).sort()) {
      const full = path.join(cur, entry)
      const rel = path.relative(dir, full)
      const info = fs.lstatSync(full)
      if (info.isSymbolicLink()) out[rel] = ["symlink", fs.readlinkSync(full)]
      else if (info.isDirectory()) {
        out[rel] = ["dir", ""]
        walk(full)
      } else out[rel] = ["file", fs.readFileSync(full, "utf8")]
    }
  }
  walk(dir)
  return out
}

const writeAgent = (dir, name) => {
  fs.writeFileSync(
    path.join(dir, `${name}.md`),
    `---\nname: ${name}\ndescription: valid ${name} fixture\ntools: [Read]\n---\n${name} body\n`
  )
}

// 1. Malformed source must fail before modifying destination
const malSrc = path.join(tmp, "mal-src")
const malDst = path.join(tmp, "mal-dst")
fs.mkdirSync(malSrc, { recursive: true })
fs.mkdirSync(malDst, { recursive: true })
writeAgent(malSrc, "a")
fs.writeFileSync(path.join(malSrc, "b.md"), "missing frontmatter\n")
fs.writeFileSync(path.join(malDst, "a.md"), "keep old a\n")
fs.writeFileSync(path.join(malDst, "sentinel.md"), "keep sentinel\n")
const beforeMal = snap(malDst)
assert.throws(() => mod.main(["--source", malSrc, "--agents-dest", malDst]))
assert.deepEqual(snap(malDst), beforeMal, "malformed source modified destination")

// 2. Directory target collision must fail cleanly without partial update
const dirSrc = path.join(tmp, "dir-src")
const dirDst = path.join(tmp, "dir-dst")
fs.mkdirSync(dirSrc, { recursive: true })
fs.mkdirSync(path.join(dirDst, "b.md"), { recursive: true })
writeAgent(dirSrc, "a")
writeAgent(dirSrc, "b")
fs.writeFileSync(path.join(dirDst, "a.md"), "keep old a\n")
const beforeDir = snap(dirDst)
assert.throws(() => mod.main(["--source", dirSrc, "--agents-dest", dirDst]))
assert.deepEqual(snap(dirDst), beforeDir, "directory collision exposed partial update")

// 3. Symlink destination must be rejected without writing outside
const linkSrc = path.join(tmp, "link-src")
const extDir = path.join(tmp, "link-ext")
const linkDst = path.join(tmp, "link-dst")
fs.mkdirSync(linkSrc, { recursive: true })
fs.mkdirSync(extDir, { recursive: true })
writeAgent(linkSrc, "a")
fs.writeFileSync(path.join(extDir, "a.md"), "external sentinel\n")
fs.symlinkSync(extDir, linkDst)
const beforeExt = snap(extDir)
assert.throws(() => mod.main(["--source", linkSrc, "--agents-dest", linkDst]))
assert.deepEqual(snap(extDir), beforeExt, "generator followed symlink destination")

// 4. Commit-failure rollback & un-removable stale file rollback
const commitDst = path.join(tmp, "commit-fail")
fs.mkdirSync(commitDst)
fs.writeFileSync(path.join(commitDst, "a.md"), "old a\n")
fs.writeFileSync(path.join(commitDst, "b.md"), "old b\n")
fs.writeFileSync(path.join(commitDst, "manual.txt"), "manual\n")
const beforeCommit = snap(commitDst)
let calls = 0
assert.throws(
  () =>
    mod.publishFiles({ "a.md": "new a\n", "b.md": "new b\n" }, commitDst, {
      renameSync(src, dst) {
        calls += 1
        if (calls === 2) throw new Error("injected second-commit failure")
        fs.renameSync(src, dst)
      },
    }),
  /injected second-commit failure/
)
assert.deepEqual(snap(commitDst), beforeCommit, "publishFiles failed to roll back interrupted commit")

const staleDst = path.join(tmp, "immutable-stale")
fs.mkdirSync(staleDst)
fs.writeFileSync(path.join(staleDst, "a.md"), "old a\n")
fs.writeFileSync(path.join(staleDst, "stale.md"), "old stale\n")
fs.writeFileSync(path.join(staleDst, "manual.txt"), "manual\n")
const beforeStale = snap(staleDst)
const victim = path.resolve(staleDst, "stale.md")
assert.throws(
  () =>
    mod.publishFiles({ "a.md": "new a\n" }, staleDst, {
      unlinkSync(p) {
        if (path.resolve(p) === victim) throw new Error("simulated immutable stale file")
        fs.unlinkSync(p)
      },
      copyFileSync(src, dst) {
        if (path.resolve(dst) === victim) throw new Error("simulated immutable stale file")
        fs.copyFileSync(src, dst)
      },
    }),
  /simulated immutable stale file/
)
assert.deepEqual(snap(staleDst), beforeStale, "rollback left partial update past un-removable file")

// 5. Inline --- in frontmatter + mandatory body + read-only Bash refusal + rule order preservation
const source =
  "---\nname: a\ndescription: |\n  只读 agent --- 7 Gate。\n" +
  "tools: [Read, Glob, Grep]\ndisallowedTools: [Write, Edit, Bash]\nmaxTurns: 9\n" +
  "# 备注 --- 与主 skill 平级\n---\nbody\n"
const [fm, body] = mod.parseFrontmatter(source)
for (const key of ["name", "description", "tools", "disallowedTools", "maxTurns"]) {
  assert.ok(key in fm, `frontmatter truncated at inline ---: missing ${key}`)
}
assert.equal(body.trim(), "body")
assert.throws(() => mod.convertClaudeToOpencode(fm), TypeError)
assert.throws(
  () => mod.convertClaudeToOpencode(fm, "**确定项目根目录：** 执行 `git rev-parse --show-toplevel`，失败则用当前工作目录。\n"),
  /git rev-parse --show-toplevel/
)
const plain = mod.convertClaudeToOpencode(fm, "只读 agent，正文没有任何 shell 步骤\n")
assert.ok(plain.permissions.some((r) => r.action === "shell" && r.resource === "*" && r.effect === "deny"))
assert.throws(
  () => mod.convertClaudeToOpencode(fm, "**准备环境：** 执行 `npm install`，然后开始检查。\n"),
  /npm install/
)

const rulesInOrder = (fmText) =>
  [...fmText.matchAll(/^  - action: "?([^"\n]+)"?\n    resource: "?([^"\n]+)"?\n    effect: (\S+)$/gm)].map(
    (m) => [m[1], m[2], m[3]]
  )
const probeRules = rulesInOrder(
  mod.formatFrontmatter({ permissions: { zzz: "deny", "*": "deny", aaa: "allow" } })
)
assert.deepEqual(probeRules, [
  ["zzz", "*", "deny"],
  ["*", "*", "deny"],
  ["aaa", "*", "allow"],
])

// 6. Write-guard fail-closed checks
const mkFm = (command, matcher = "Write|Edit") =>
  `---\nname: x\ntools: [Read, Write, Edit]\nhooks:\n  PreToolUse:\n    - matcher: "${matcher}"\n      hooks:\n        - type: command\n          command: ${command}\n---\n\n正文\n`
const known = 'node "$CLAUDE_PROJECT_DIR"/.claude/hooks/story_hook_cli.js analysis-input-guard'
assert.equal(mod.frontmatterWriteGuard(mkFm(known)), "analysis-input-guard")
assert.equal(mod.frontmatterWriteGuard(mkFm(known).replace(/\n/g, "\r\n")), "analysis-input-guard")
for (const cmd of [
  'node "$CLAUDE_PROJECT_DIR/.claude/hooks/story_hook_cli.js" analysis-input-guard',
  'bash "$CLAUDE_PROJECT_DIR"/.claude/hooks/guard-analysis-input.sh',
]) {
  for (const matcher of ["Write|Edit", "Edit", "Write", "*", ""]) {
    assert.throws(() => mod.frontmatterWriteGuard(mkFm(cmd, matcher)))
    assert.throws(() => mod.frontmatterWriteGuard(mkFm(cmd, matcher).replace(/\n/g, "\r\n")))
  }
}
assert.throws(() =>
  mod.frontmatterWriteGuard(
    mkFm('bash "$CLAUDE_PROJECT_DIR"/.claude/hooks/guard-analysis-input.sh').replace('    - matcher: "Write|Edit"\n', "    -\n")
  )
)
assert.equal(mod.frontmatterWriteGuard(mkFm("bash x.sh", "Bash")), null)
assert.equal(mod.frontmatterWriteGuard("---\nname: x\ntools: [Read]\n---\n\n正文\n"), null)
JS

echo "  OK transactional rollback, permissions derivation, and write-guard fail-closed checks"

python3 - "$GEN_DIR/agents" <<'PY'
import sys
from pathlib import Path
expected = {
    'chapter-extractor', 'character-designer', 'consistency-checker',
    'narrative-writer', 'story-architect', 'story-explorer', 'story-researcher',
}
base = Path(sys.argv[1])
found = {p.stem for p in base.glob('*.md')}
assert found == expected, found

for p in sorted(base.glob('*.md')):
    text = p.read_text()
    assert text.startswith('---\n'), f'{p}: missing frontmatter'
    fm = text.split('---', 2)[1]
    assert 'mode: subagent' in fm, f'{p}: missing mode: subagent'
    assert 'description:' in fm, f'{p}: missing description'
    assert '\npermission:' not in fm, f'{p}: legacy 1.x permission map'
    assert 'steps:' in fm, f'{p}: missing steps limit'
    assert '.claude/skills/story-setup/references/agent-references/' not in text, f'{p}: leaked Claude reference path'
    assert '.opencode/skills/story-setup/references/agent-references/' not in text, f'{p}: stale hidden OpenCode reference fallback'
    if p.stem in {'character-designer', 'consistency-checker', 'narrative-writer', 'story-architect'}:
        assert '{项目根}/skills/story-setup/references/agent-references/' in text, f'{p}: missing canonical OpenCode reference path'
PY

echo "  OK generated agent templates"

# Independent 2.x whollyDisabled() & evaluate() verification matrix.
python3 - "$GEN_DIR/agents" <<'PY'
import re, sys
from pathlib import Path

def wildcard_match(value: str, pattern: str) -> bool:
    escaped = re.sub(r'[.+^${}()|\[\]\\]', r'\\\g<0>', pattern)
    escaped = escaped.replace('*', '.*').replace('?', '.')
    return re.match('^' + escaped + '$', value, flags=re.DOTALL) is not None

def wholly_disabled(action: str, rules) -> bool:
    matched = [rule for rule in rules if wildcard_match(action, rule[0])]
    return bool(matched) and matched[-1][1] == '*' and matched[-1][2] == 'deny'

def evaluate(action: str, resource: str, rules) -> str:
    matched = [rule for rule in rules if wildcard_match(action, rule[0]) and wildcard_match(resource, rule[1])]
    return matched[-1][2] if matched else 'ask'

def rules_in_file_order(fm_text: str):
    return re.findall(r'^  - action: "?([^"\n]+)"?\n    resource: "?([^"\n]+)"?\n    effect: (\S+)$', fm_text, re.M)

TOOL_ACTION = {
    'read': 'read', 'glob': 'glob', 'grep': 'grep',
    'write': 'edit', 'edit': 'edit', 'patch': 'edit',
    'shell': 'shell', 'subagent': 'subagent', 'webfetch': 'webfetch', 'websearch': 'websearch',
    'skill': 'skill', 'question': 'question', 'execute': 'execute',
    'unlisted-future-tool': 'unlisted-future-tool',
}
READ_LIKE = {'read', 'glob', 'grep'}
read_only = {'consistency-checker', 'story-explorer'}
shell_agents = {'narrative-writer', 'story-researcher'}
base = Path(sys.argv[1])
for path in sorted(base.glob('*.md')):
    name = path.stem
    rules = rules_in_file_order(path.read_text(encoding='utf-8').split('\n---\n', 1)[0])
    available = {tool for tool, action in TOOL_ACTION.items() if not wholly_disabled(action, rules)}
    expected = set(READ_LIKE)
    if name not in read_only:
        expected |= {'write', 'edit', 'patch'}
    if name in shell_agents:
        expected |= {'shell'}
    assert available == expected, f'{name}: {sorted(available)} != {sorted(expected)}'

def rules_of(name: str):
    text = (base / f'{name}.md').read_text(encoding='utf-8')
    return rules_in_file_order(text.split('\n---\n', 1)[0])

extractor = rules_of('chapter-extractor')
for path in ('拆文库/书/_analysis_cache/输入-RAW-4-6.md', '拆文库/书/_analysis_cache/输入-REUSE-1-3.md',
             '_analysis_cache/输入-RAW-1-3.md', '作品/拆文库/书/_analysis_cache/输入-RAW-7-9.md'):
    assert evaluate('edit', path, extractor) == 'allow', (path, extractor)
for path in ('拆文库/书/章节/第4章_摘要.md', '拆文库/书/_analysis_cache/批次-RAW-4-6.md',
             '拆文库/书/_progress.md', 'book/正文/第1章.md', '拆文库/书/_analysis_cache/输入.md'):
    assert evaluate('edit', path, extractor) == 'deny', (path, extractor)
for name in ('character-designer', 'narrative-writer', 'story-architect'):
    assert evaluate('edit', 'book/正文/第1章.md', rules_of(name)) == 'allow', name
PY

echo "  OK generated permissions match OpenCode 2.x whollyDisabled + evaluate matrix"

python3 - "$GEN_DIR/commands" <<'PY'
import sys
from pathlib import Path
skill_names = {p.parent.name for p in Path('skills').glob('*/SKILL.md')}
cmd_dir = Path(sys.argv[1])
command_names = {p.stem for p in cmd_dir.glob('*.md')}
assert skill_names == command_names, f'missing={skill_names-command_names}, extra={command_names-skill_names}'
for p in sorted(cmd_dir.glob('*.md')):
    text = p.read_text()
    assert text.startswith('---\n'), f'{p}: missing frontmatter'
    fm = text.split('---', 2)[1]
    assert 'description:' in fm, f'{p}: missing description'
    assert f'请使用 {p.stem} skill' in text, f'{p}: command body must route to same skill'
    assert '$ARGUMENTS' in text, f'{p}: command template must place $ARGUMENTS explicitly'

zcode_dir = Path('skills/story-setup/references/zcode/commands')
if zcode_dir.is_dir():
    zcode_names = {p.stem for p in zcode_dir.glob('*.md')}
    assert zcode_names == command_names, f'opencode/zcode command sets differ: only_zcode={zcode_names-command_names}, only_opencode={command_names-zcode_names}'
    for p in sorted(zcode_dir.glob('*.md')):
        assert '$ARGUMENTS' in p.read_text(), f'{p}: command template must place $ARGUMENTS explicitly'
PY

echo "  OK generated slash command templates (含 \$ARGUMENTS 占位符与 ZCode 对齐)"

assert_grep '\.opencode/plugins/lib/story_hook_core\.js' "$REPO_ROOT/skills/story-setup/references/deploy-opencode.md" "OpenCode deploy manifest must target .opencode/plugins/lib/story_hook_core.js"
assert_grep 'references/deploy-opencode\.md' "$REPO_ROOT/skills/story-setup/SKILL.md" "story-setup entry must route opencode to its deploy file"
SETUP_MD="$REPO_ROOT/skills/story-setup/references/deploy-opencode.md"
assert_grep '命令不可用或解析不出版本 → 同样停止 OpenCode 部署' "$SETUP_MD" "OpenCode version gate must stop when the version cannot be determined"
assert_grep 'target 只有 opencode 则不写、不更新 `\.story-deployed`' "$SETUP_MD" "blocked OpenCode-only deploy must not write or bump .story-deployed"
if grep -q '解析不出版本 → 继续部署' "$SETUP_MD"; then fail "OpenCode version gate must not continue on an unknown version"; fi
assert_grep '先缓存已有模型配置' "$SETUP_MD" "OpenCode deploy must cache existing agent models before replacing .opencode/agents/"
assert_grep '拆书助手' "$SETUP_MD" "OpenCode model questions must name roles the author understands"
python3 - "$SETUP_MD" <<'PY' || fail "OpenCode model questions must not show internal agent names to the author"
import re, sys
text = open(sys.argv[1], encoding="utf-8").read()
internal = r"chapter-extractor|consistency-checker|story-explorer|story-researcher|character-designer|narrative-writer|story-architect"
hits = [q for q in re.findall(r"「[^」]*」", text) if re.search(internal, q)]
if hits:
    print("internal agent names inside author-facing quotes: {}".format(hits), file=sys.stderr)
    sys.exit(1)
PY
assert_grep 'permissions:` 规则列表' "$REPO_ROOT/skills/story-review/SKILL.md" "story-review must validate OpenCode 2.x agents by their permissions: list"
node --experimental-strip-types scripts/test-opencode-plugin.mjs
assert_grep 'AGENTS\.md|OpenCode' "$ROOT/AGENTS.md.tmpl" "OpenCode AGENTS template must be present"
assert_grep 'story-long-write|story-short-write|story-review' "$ROOT/AGENTS.md.tmpl" "OpenCode AGENTS template must mention story skill routing"

echo "  OK plugin behavior and instruction anchors"
echo ""
echo "OK: OpenCode adapter checks passed"
