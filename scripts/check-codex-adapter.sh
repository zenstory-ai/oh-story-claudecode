#!/usr/bin/env bash
# check-codex-adapter.sh — deterministic checks for the Codex adapter surface.
#
# Codex support here is repo skill discovery (.agents/skills symlink) plus
# `$story-setup` project deployment (.codex/agents + .codex/hooks). There is no
# materialized plugin package; agent TOMLs are generated at deploy time from the
# Claude agent templates by skills/story-setup/scripts/generate-codex-agents.mjs.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
TMP_DIR="$(mktemp -d)"
trap 'rm -rf "$TMP_DIR"' EXIT

fail() { echo "FAIL: $*" >&2; exit 1; }
assert_file() { [ -f "$1" ] || fail "required file missing: $1"; }
assert_path() { [ -e "$1" ] || fail "required path missing: $1"; }
assert_grep() { grep -Eq "$1" "$2" || fail "$3 ($2)"; }

cd "$REPO_ROOT"

echo "Codex adapter check"
echo "==================="
echo "Repo: $REPO_ROOT"

CODEX_DIR="skills/story-setup/references/codex"
CORE_PATH="skills/story-setup/references/templates/hooks/story_hook_core.js"
GENERATOR="skills/story-setup/scripts/generate-codex-agents.mjs"
assert_path ".agents/skills"
assert_file "$CODEX_DIR/AGENTS.md.tmpl"
assert_file "$CODEX_DIR/hooks/hooks.json"
assert_file "$CODEX_DIR/hooks/story_codex_hook.js"
assert_file "$CORE_PATH"
assert_file "$CODEX_DIR/hooks/run-story-hook.sh"
assert_file "$CODEX_DIR/hooks/run-story-hook.cmd"
assert_file "$GENERATOR"
assert_file "skills/story-setup/scripts/agent-gen-utils.mjs"
assert_file "scripts/test-codex-hook-merge.py"
assert_file "skills/story-setup/scripts/merge-hooks.js"

python3 -m json.tool "$CODEX_DIR/hooks/hooks.json" >/dev/null
node --check "$GENERATOR"
node --check "skills/story-setup/scripts/agent-gen-utils.mjs"
node --check "$CODEX_DIR/hooks/story_codex_hook.js"
node --check "$CORE_PATH"
node --check "skills/story-setup/scripts/merge-hooks.js"
python3 scripts/test-codex-hook-merge.py

echo "  OK JSON/Node syntax"

# .agents/skills is a relative symlink to skills/ (the agentskills.io path Codex scans), so
# there is no second skill copy. Must be a valid relative symlink: an invalid/absolute one
# (openai/codex#11314) or a Windows no-symlinks text stub silently breaks discovery.
[ -L ".agents/skills" ] || fail ".agents/skills must be a symlink (got a regular file/dir; on Windows enable git core.symlinks)"
target="$(readlink .agents/skills)"
[ "$target" = "../skills" ] || fail ".agents/skills symlink target must be relative '../skills', got '$target'"
skill_count="$(find skills -maxdepth 2 -name SKILL.md | wc -l | tr -d ' ')"
[ "$skill_count" = "14" ] || fail "expected 14 skills, found $skill_count"
for skill in skills/*/SKILL.md; do
  name="$(basename "$(dirname "$skill")")"
  assert_file ".agents/skills/$name/SKILL.md"
done

echo "  OK .agents/skills discovery symlink ($skill_count skills)"

# Custom-agent TOMLs are generated deterministically at deploy time from the Claude templates.
node "$GENERATOR" --dest "$TMP_DIR/agents" >/dev/null
node "$GENERATOR" --dest "$TMP_DIR/agents-second" >/dev/null
diff -qr "$TMP_DIR/agents" "$TMP_DIR/agents-second" >/dev/null \
  || fail "Codex agent generator output is non-deterministic"
if grep -RInE '当前 Claude 部署|(^|[^[:alnum:]_])/story(-[a-z0-9-]+)?' "$TMP_DIR/agents"; then
  fail "generated Codex agents must use Codex platform wording and \$story* invocations"
fi

# A missing/empty source must fail before touching the destination.
mkdir -p "$TMP_DIR/empty-source" "$TMP_DIR/safe-dest"
printf 'keep\n' > "$TMP_DIR/safe-dest/sentinel.toml"
if node "$GENERATOR" \
  --source "$TMP_DIR/empty-source" --dest "$TMP_DIR/safe-dest" >/dev/null 2>&1; then
  fail "Codex generator must reject an empty source directory"
fi
assert_file "$TMP_DIR/safe-dest/sentinel.toml"

# A malformed later source must fail before any earlier valid source is written.
mkdir -p "$TMP_DIR/malformed-source" "$TMP_DIR/transactional-dest"
cat >"$TMP_DIR/malformed-source/a.md" <<'EOF'
---
name: a
description: valid first fixture
---
body
EOF
printf 'missing frontmatter\n' >"$TMP_DIR/malformed-source/b.md"
printf 'keep old a\n' >"$TMP_DIR/transactional-dest/a.toml"
printf 'keep sentinel\n' >"$TMP_DIR/transactional-dest/sentinel.toml"
cp -R "$TMP_DIR/transactional-dest" "$TMP_DIR/transactional-before"
if node "$GENERATOR" \
  --source "$TMP_DIR/malformed-source" \
  --dest "$TMP_DIR/transactional-dest" >/dev/null 2>&1; then
  fail "Codex generator must reject malformed agent source"
fi
diff -qr "$TMP_DIR/transactional-before" "$TMP_DIR/transactional-dest" >/dev/null \
  || fail "Codex generator modified destination before validating all sources"

# A filesystem failure while publishing a later rendered file must not expose an earlier update.
mkdir -p "$TMP_DIR/write-failure-source" "$TMP_DIR/write-failure-dest/b.toml"
cat >"$TMP_DIR/write-failure-source/a.md" <<'EOF'
---
name: a
description: valid first fixture
---
new a body
EOF
cat >"$TMP_DIR/write-failure-source/b.md" <<'EOF'
---
name: b
description: valid second fixture
---
new b body
EOF
printf 'keep old a\n' > "$TMP_DIR/write-failure-dest/a.toml"
printf 'keep manual asset\n' > "$TMP_DIR/write-failure-dest/manual.txt"
cp -R "$TMP_DIR/write-failure-dest" "$TMP_DIR/write-failure-before"
if node "$GENERATOR" \
  --source "$TMP_DIR/write-failure-source" \
  --dest "$TMP_DIR/write-failure-dest" >/dev/null 2>&1; then
  fail "Codex generator must fail when a generated target is a directory"
fi
diff -qr "$TMP_DIR/write-failure-before" "$TMP_DIR/write-failure-dest" >/dev/null \
  || fail "Codex generator exposed a partial update after a destination write failure"

# Inject a commit failure + un-removable stale file rollback check directly against publishRendered.
node --input-type=module - "$GENERATOR" "$TMP_DIR" <<'JS'
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { pathToFileURL } from "node:url"

const genPath = path.resolve(process.argv[2])
const tmpDir = process.argv[3]
const { publishRendered } = await import(pathToFileURL(genPath).href)

const snap = (dir) =>
  Object.fromEntries(fs.readdirSync(dir).sort().map((n) => [n, fs.readFileSync(path.join(dir, n), "utf8")]))

// Second-commit failure rollback
const commitDest = path.join(tmpDir, "codex-commit-failure")
fs.mkdirSync(commitDest)
fs.writeFileSync(path.join(commitDest, "a.toml"), "old a\n")
fs.writeFileSync(path.join(commitDest, "b.toml"), "old b\n")
fs.writeFileSync(path.join(commitDest, "manual.txt"), "manual\n")
const beforeCommit = snap(commitDest)
let calls = 0
assert.throws(
  () =>
    publishRendered(
      { "a.toml": "new a\n", "b.toml": "new b\n" },
      commitDest,
      {
        renameSync(src, dst) {
          calls += 1
          if (calls === 2) throw new Error("injected second-commit failure")
          fs.renameSync(src, dst)
        },
      }
    ),
  /injected second-commit failure/
)
assert.deepEqual(snap(commitDest), beforeCommit, "Codex publisher failed to roll back interrupted commit")

// Immutable stale file rollback
const staleDest = path.join(tmpDir, "codex-immutable-stale")
fs.mkdirSync(staleDest)
fs.writeFileSync(path.join(staleDest, "a.toml"), "old a\n")
fs.writeFileSync(path.join(staleDest, "stale.toml"), "old stale\n")
fs.writeFileSync(path.join(staleDest, "manual.txt"), "manual\n")
const beforeStale = snap(staleDest)
const victim = path.resolve(staleDest, "stale.toml")
assert.throws(
  () =>
    publishRendered({ "a.toml": "new a\n" }, staleDest, {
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
assert.deepEqual(snap(staleDest), beforeStale, "Codex rollback left partial update past un-removable file")
JS

# Reject path-like or filename-mismatched names before staging.
mkdir -p "$TMP_DIR/escape-source" "$TMP_DIR/escape-dest"
cat >"$TMP_DIR/escape-source/safe.md" <<'EOF'
---
name: ../victim
description: must be rejected
---
body
EOF
printf 'outside sentinel\n' > "$TMP_DIR/victim.toml"
if node "$GENERATOR" \
  --source "$TMP_DIR/escape-source" \
  --dest "$TMP_DIR/escape-dest" >/dev/null 2>&1; then
  fail "Codex generator must reject path-like agent names"
fi
[ "$(cat "$TMP_DIR/victim.toml")" = "outside sentinel" ] \
  || fail "Codex generator let an agent name escape the destination"
[ -z "$(find "$TMP_DIR/escape-dest" -mindepth 1 -print -quit)" ] \
  || fail "Codex generator touched the destination for an invalid agent name"

python3 - "$TMP_DIR/agents" <<'PY'
import sys
try:
    import tomllib
except ModuleNotFoundError:
    try:
        import tomli as tomllib
    except ModuleNotFoundError:
        from pip._vendor import tomli as tomllib
from pathlib import Path
expected = {
    'chapter-extractor', 'character-designer', 'consistency-checker',
    'narrative-writer', 'story-architect', 'story-explorer', 'story-researcher',
}
read_only = {'consistency-checker', 'story-explorer'}  # chapter-extractor 写批次输入文件，不再只读
found = set()
for path in sorted(Path(sys.argv[1]).glob('*.toml')):
    data = tomllib.loads(path.read_text(encoding='utf-8'))
    for key in ('name', 'description', 'developer_instructions'):
        assert data.get(key), f'{path}: missing {key}'
    name = data['name']
    instructions = data['developer_instructions']
    assert path.name == f'{name}.toml', f'{path}: filename/name mismatch'
    assert '.codex/skills/story-setup/references/agent-references/' in instructions
    for stale in ('.claude/skills/', '.opencode/skills/', '{项目根}/skills/story-setup/references/agent-references/'):
        assert stale not in instructions, f'{path}: stale cross-CLI reference fallback {stale}'
    assert 'agent_type' in instructions, f'{path}: missing Codex agent_type guidance'
    assert 'subagent_type' not in instructions, f'{path}: leaked Claude subagent_type wording'
    assert 'unknown agent_type' in instructions, f'{path}: missing runtime fallback guidance'
    if name in read_only:
        assert data.get('sandbox_mode') == 'read-only', f'{path}: expected read-only sandbox'
    found.add(name)
assert found == expected, found
PY

echo "  OK Codex custom-agent TOML (schema + generator determinism)"

# Regression guard: invoking via symlinked skill path (.agents/skills -> ../skills)
# must still run main() and produce byte-identical TOML outputs.
node "$REPO_ROOT/.agents/skills/story-setup/scripts/generate-codex-agents.mjs" \
  --dest "$TMP_DIR/sym-agents" >/dev/null
diff -qr "$TMP_DIR/agents" "$TMP_DIR/sym-agents" >/dev/null \
  || fail "Codex generator no-oped or drifted when invoked through symlink path"
echo "  OK Codex generator works when invoked via symlink path"

# The registration owns only root lookup + event routing. Runtime probing and
# hook dispatch live in one launcher per platform instead of being copied into six JSON commands.
assert_grep 'command -v node' "$CODEX_DIR/hooks/run-story-hook.sh" "POSIX launcher must probe Node.js"
assert_grep 'where node' "$CODEX_DIR/hooks/run-story-hook.cmd" "Windows launcher must probe Node.js"
assert_grep 'story_codex_hook\.js' "$CODEX_DIR/hooks/run-story-hook.sh" "POSIX launcher must dispatch story_codex_hook.js"
assert_grep 'story_codex_hook\.js' "$CODEX_DIR/hooks/run-story-hook.cmd" "Windows launcher must dispatch story_codex_hook.js"
if grep -q 'git rev-parse' "$CODEX_DIR/hooks/hooks.json" "$CODEX_DIR/hooks/run-story-hook.sh" "$CODEX_DIR/hooks/run-story-hook.cmd"; then
  fail "deployment hooks must not require git to launch story_codex_hook.js"
fi

# Every launcher must (a) propagate the resolved root to Node (CODEX_PROJECT_DIR=$PROJECT_ROOT)
# and (b) no-op when the hook file is absent instead of running "//.codex/..." (root="/"). And
# the Node hook must self-locate from __dirname so a Git Bash MSYS root still resolves on Windows.
#
# 每份注册的 event token 还必须与三个消费方的白名单逐一对齐：run-story-hook.sh 的 case、
# run-story-hook.cmd 的 if /I 链、story_codex_hook.js main() 的分派。
python3 - "$CODEX_DIR/hooks/hooks.json" "$CODEX_DIR/hooks/story_codex_hook.js" \
  "$CODEX_DIR/hooks/run-story-hook.sh" "$CODEX_DIR/hooks/run-story-hook.cmd" <<'PY'
import json, re, sys
from pathlib import Path
hooks = json.loads(Path(sys.argv[1]).read_text(encoding="utf-8"))["hooks"]
all_hooks = [h for arr in hooks.values() for blk in arr for h in blk["hooks"]]
assert all_hooks, "no launcher commands found"
registered = []
for h in all_hooks:
    c = h["command"]
    assert '.codex/hooks/run-story-hook.sh' in c, f"POSIX command must route through the shared launcher: {c}"
    assert 'story_codex_hook.js' not in c and 'story_codex_hook.py' not in c, f"registration duplicated launcher logic: {c}"
    w = h.get("commandWindows")
    assert w, f"hook missing commandWindows (Windows = cmd.exe /C): {c[:60]}"
    assert "run-story-hook.cmd" in w and "powershell -NoProfile" in w, f"Windows command must locate the shared launcher: {w}"
    assert "story_codex_hook.js" not in w and "story_codex_hook.py" not in w, f"Windows registration duplicated launcher logic: {w}"
    posix_event = c.rsplit(" ", 1)[-1]
    assert f"'{posix_event}'" in w, f"command/commandWindows event mismatch: {posix_event} vs {w}"
    registered.append(posix_event)

dupes = sorted({e for e in registered if registered.count(e) > 1})
assert not dupes, f"hooks.json registers the same event token more than once: {dupes}"

launcher_sh = Path(sys.argv[3]).read_text(encoding="utf-8")
launcher_cmd = Path(sys.argv[4]).read_text(encoding="utf-8")
hook_js = Path(sys.argv[2]).read_text(encoding="utf-8")

case_block = re.search(r'case[ \t]+"\$EVENT"[ \t]+in(.*?)esac', launcher_sh, re.S)
assert case_block, 'run-story-hook.sh must gate "$EVENT" with a case allowlist'
sh_tokens = set()
for arm in re.findall(r'^[ \t]*([a-z0-9|-]+)\)', case_block.group(1), re.M):
    sh_tokens.update(arm.split("|"))
allowed = {
    "run-story-hook.sh": sh_tokens,
    "run-story-hook.cmd": set(re.findall(r'"%EVENT%"=="([a-z0-9-]+)"', launcher_cmd)),
    "story_codex_hook.js": set(re.findall(r'event === "([a-z0-9-]+)"', hook_js)),
}
for name, tokens in allowed.items():
    assert tokens, f"{name}: no event allowlist found (the parser or the file shape changed)"
    assert tokens == set(registered), (
        f"event token drift between hooks.json and {name}: "
        f"registered-only={sorted(set(registered) - tokens)}, {name}-only={sorted(tokens - set(registered))}"
    )
PY

echo "  OK generated launcher routing + cmd.exe commandWindows"

# Reference-path contract: generated Codex agents use only the bundle story-setup deploys.
python3 - "$TMP_DIR/agents" <<'PY'
import sys
from pathlib import Path
for path in sorted(Path(sys.argv[1]).glob("*.toml")):
    text = path.read_text(encoding="utf-8")
    if "1. `{项目根}/" not in text:
        continue  # this agent has no numbered reference list
    assert text.count("1. `{项目根}/.codex/skills/story-setup/references/agent-references/") == 1, \
        f"{path.name}: numbered reference list must contain the canonical Codex path once"
    for stale in (".claude/skills/", ".opencode/skills/", "{项目根}/skills/story-setup/references/agent-references/"):
        assert stale not in text, f"{path.name}: stale cross-CLI reference fallback {stale}"
PY

echo "  OK Codex agent canonical reference path"

assert_grep '\$story-setup|\$story-long-write|/skills' "$CODEX_DIR/AGENTS.md.tmpl" "Codex AGENTS template must mention skill invocation"
assert_grep '\.codex/agents/\*\.toml' "$CODEX_DIR/AGENTS.md.tmpl" "Codex AGENTS template must mention custom agent location"
assert_grep '\.codex/hooks\.json' "$CODEX_DIR/AGENTS.md.tmpl" "Codex AGENTS template must mention hooks location"
assert_grep 'target_cli:.*codex|codex.*target_cli' skills/story-setup/SKILL.md "story-setup must document codex target_cli"
# 入口按宿主只读一份部署文件；Codex 的清单、hooks 合并与 trust 提示都在 deploy-codex.md。
assert_grep 'references/deploy-codex\.md' skills/story-setup/SKILL.md "story-setup entry must route codex to its deploy file"
assert_grep 'references/codex' skills/story-setup/references/deploy-codex.md "story-setup must document Codex references"
assert_grep 'target_cli` 写入 `codex`' skills/story-setup/references/deploy-codex.md "Codex deploy file must write codex into target_cli"
assert_grep 'merge-hooks\.js" --host codex' skills/story-setup/references/deploy-codex.md "Codex deploy file must merge hooks through the helper"
assert_grep 'dangerously-bypass-hook-trust' skills/story-setup/references/deploy-codex.md "Codex deploy file must keep the hook trust install-report prompt"
assert_grep '\.codex/agents|\.codex/hooks\.json' skills/story-review/SKILL.md "story-review must check Codex agents"

echo "  OK Codex docs/instruction anchors"
echo ""
echo "OK: Codex adapter checks passed"
