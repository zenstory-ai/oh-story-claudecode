#!/bin/bash
# check-story-setup-deployment.sh — story-setup deployment/runtime regression checks
# Covers hook lib deployment, reference bundle integrity, root-aware hooks,
# short-project non-mutation, commit-hook self-gating, and deployed-behavior anchors.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
SKILL_DIR="$REPO_ROOT/skills/story-setup"
HOOKS_DIR="$SKILL_DIR/references/templates/hooks"
AGENT_REFS_DIR="$SKILL_DIR/references/agent-references"
SKILL_FILE="$SKILL_DIR/SKILL.md"
# 入口只留通用流程；各宿主专属部署清单/算法/验证在 references/deploy-<target_cli>.md，入口按宿主只读一份。
DEPLOY_HOSTS="claude-code opencode codex antigravity zcode openclaw reasonix generic"
deploy_file() { printf '%s/references/deploy-%s.md' "$SKILL_DIR" "$1"; }
DEPLOY_CLAUDE="$(deploy_file claude-code)"
DEPLOY_OPENCODE="$(deploy_file opencode)"
DEPLOY_CODEX="$(deploy_file codex)"
DEPLOY_ANTIGRAVITY="$(deploy_file antigravity)"
DEPLOY_ZCODE="$(deploy_file zcode)"
DEPLOY_OPENCLAW="$(deploy_file openclaw)"
DEPLOY_REASONIX="$(deploy_file reasonix)"
DEPLOY_GENERIC="$(deploy_file generic)"
SETTINGS_FILE="$SKILL_DIR/references/templates/settings-hooks.json"
CLAUDE_MERGE="$SKILL_DIR/scripts/merge-hooks.js"
COPY_PATH_SAFETY="$SKILL_DIR/scripts/copy-path-safety.js"
TMP_DIR="$(mktemp -d)"
CURRENT_AGENTS_VERSION="$(node -e 'process.stdout.write(String(require(process.argv[1]).agents_version))' "$SCRIPT_DIR/current-contract.json")"
CURRENT_SETUP_VERSION="$(node -e 'process.stdout.write(String(require(process.argv[1]).setup_skill_version))' "$SCRIPT_DIR/current-contract.json")"
PREVIOUS_AGENTS_VERSION=$((CURRENT_AGENTS_VERSION - 1))
NEXT_AGENTS_VERSION=$((CURRENT_AGENTS_VERSION + 1))

cleanup() {
  rm -rf "$TMP_DIR"
}
trap cleanup EXIT

fail() {
  echo "FAIL: $*" >&2
  exit 1
}

# 细纲须写了内容（不计 # 号和空白 ≥30 字）写正文守卫才放行；空文件会被当成空细纲拦下。
write_outline() { printf '%s\n' '# 细纲' '江晨在雨夜推开旧书店的门，发现柜台后坐着失踪三年的师父，两人对视良久。' > "$1"; }

assert_file() {
  [ -f "$1" ] || fail "required file missing: $1"
}

assert_grep() {
  local pattern="$1"
  local file="$2"
  local message="$3"
  grep -Eq "$pattern" "$file" || fail "$message ($file)"
}

assert_no_grep() {
  local pattern="$1"
  local file="$2"
  local message="$3"
  if grep -Eq "$pattern" "$file"; then
    fail "$message ($file)"
  fi
}

copy_hooks() {
  local root="$1"
  mkdir -p "$root/.claude"
  cp -R "$HOOKS_DIR" "$root/.claude/hooks"
  chmod +x "$root/.claude/hooks"/*.sh
}

copy_agent_refs() {
  local root="$1"
  mkdir -p "$root/.claude/skills/story-setup/references"
  cp -R "$AGENT_REFS_DIR" "$root/.claude/skills/story-setup/references/agent-references"
}

write_sentinel() {
  local root="$1"
  cat > "$root/.story-deployed" <<SENTINEL
deployed_at: 2026-05-24T00:00:00Z
agents_version: $CURRENT_AGENTS_VERSION
setup_skill_version: $CURRENT_SETUP_VERSION
target_cli: claude-code
resolver_strategy: project-local-skill-reference
references_dir: .claude/skills/story-setup/references/agent-references
SENTINEL
}

run_from_nested() {
  local root="$1"
  local event="$2"
  local nested="$root/nested/a/b"
  mkdir -p "$nested"
  (cd "$nested" && CLAUDE_PROJECT_DIR="$root" bash "$root/.claude/hooks/run-story-hook.sh" "$event")
}

run_from_nested_no_project_dir() {
  local root="$1"
  local event="$2"
  local nested="$root/nested/a/b"
  mkdir -p "$nested"
  (cd "$nested" && unset CLAUDE_PROJECT_DIR && bash "$root/.claude/hooks/run-story-hook.sh" "$event")
}

setup_git_repo() {
  local root="$1"
  git -C "$root" init -q
  git -C "$root" config user.email story-setup@example.invalid
  git -C "$root" config user.name story-setup-test
}

run_commit_hook_command() {
  local root="$1"
  local command_text="$2"
  (cd "$root" && CLAUDE_PROJECT_DIR="$root" STORY_COMMIT_COMMAND="$command_text" bash .claude/hooks/run-story-hook.sh pre-tool-commit-advisory 2>&1 || true)
}

assert_commit_warns() {
  local root="$1"
  local command_text="$2"
  local label="$3"
  local out
  out="$(run_commit_hook_command "$root" "$command_text")"
  echo "$out" | grep -q 'Story Commit Warnings' || fail "validate-story-commit did not warn for $label: $command_text"
  echo "$out" | grep -q '正文硬编码角色属性' || fail "validate-story-commit did not inspect staged markdown for $label"
}

echo "Story setup deployment check"
echo "============================"
echo "Repo: $REPO_ROOT"

# TS1 — Hook dependency completeness
assert_file "$HOOKS_DIR/run-story-hook.sh"
assert_file "$HOOKS_DIR/story_hook_core.js"
assert_file "$HOOKS_DIR/story_hook_cli.js"
runtime_artifacts="$(find "$HOOKS_DIR" -maxdepth 4 \( -path '*/.omc*' -o -name '.DS_Store' -o -name '*.tmp' -o -name '*.log' \) -print 2>/dev/null || true)"
[ -z "$runtime_artifacts" ] || fail "hook templates contain runtime artifacts that would be recursively deployed: $runtime_artifacts"
bash -n "$HOOKS_DIR/run-story-hook.sh" || fail "run-story-hook.sh bash syntax invalid"
if command -v node >/dev/null 2>&1; then
  node --check "$HOOKS_DIR/story_hook_core.js" || fail "story_hook_core.js node syntax invalid"
  node --check "$HOOKS_DIR/story_hook_cli.js" || fail "story_hook_cli.js node syntax invalid"
fi
assert_grep 'story_hook_cli\.js' "$HOOKS_DIR/run-story-hook.sh" "run-story-hook.sh must delegate to story_hook_cli.js"
assert_grep '递归复制完整目录树|recursive' "$DEPLOY_CLAUDE" "Claude deploy file must require recursive hook deployment"
assert_grep 'run-story-hook\.sh' "$DEPLOY_CLAUDE" "Claude deploy file must mention run-story-hook.sh"
assert_grep 'story_hook_cli\.js' "$DEPLOY_CLAUDE" "Claude deploy file must mention story_hook_cli.js"
echo "  OK TS1 hook dependency completeness"

# TS1b — SessionStart 部署自检名单必须覆盖所有 hook 文件，且 settings-hooks.json 的事件 token
# 与 run-story-hook.sh / story_hook_cli.js 的白名单逐一对齐。
python3 - "$HOOKS_DIR" "$SETTINGS_FILE" <<'PY' || fail "Claude hook self-check or event allowlist drifted"
import json, re, sys
from pathlib import Path

hooks_dir = Path(sys.argv[1])
settings = json.loads(Path(sys.argv[2]).read_text(encoding="utf-8"))["hooks"]
cli_text = (hooks_dir / "story_hook_cli.js").read_text(encoding="utf-8")
launcher_text = (hooks_dir / "run-story-hook.sh").read_text(encoding="utf-8")

m = re.search(r"const REQUIRED_HOOK_FILES = \[([^\]]+)\]", cli_text)
assert m, "story_hook_cli.js missing REQUIRED_HOOK_FILES"
listed = set(re.findall(r'"([^"]+)"', m.group(1)))
actual = {p.name for p in hooks_dir.iterdir() if p.is_file() and p.suffix in (".sh", ".js")}
assert listed == actual, f"REQUIRED_HOOK_FILES mismatch: listed={sorted(listed)}, actual={sorted(actual)}"

registered = []
for blocks in settings.values():
    for block in blocks:
        for h in block.get("hooks", []):
            cmd = h["command"]
            assert "/.claude/hooks/run-story-hook.sh " in cmd, cmd
            registered.append(cmd.rsplit(" ", 1)[-1])
assert len(registered) == len(set(registered)), f"duplicate Claude hook events: {registered}"

case_block = re.search(r'case[ \t]+"\$EVENT"[ \t]+in(.*?)esac', launcher_text, re.S)
assert case_block, "run-story-hook.sh missing EVENT case allowlist"
sh_tokens = set()
for arm in re.findall(r'^[ \t]*([a-z0-9|-]+)\)', case_block.group(1), re.M):
    sh_tokens.update(arm.split("|"))
cli_tokens = set(re.findall(r'command === "([a-z0-9-]+)"', cli_text)) - {"analysis-input-guard"}
assert sh_tokens == set(registered), f"launcher allowlist drift: {sh_tokens} vs {set(registered)}"
assert cli_tokens == set(registered), f"story_hook_cli allowlist drift: {cli_tokens} vs {set(registered)}"
PY
echo "  OK TS1b session-start self-check and event allowlists match all hook files"

# TS2a — 按宿主拆分：入口路由到每个宿主的部署文件，每份文件都有完整的清单/验证/报告提示。
# 缺一份或入口漏路由，那个宿主的作者就拿不到部署步骤；缺一节就是该宿主的行为被拆丢了。
for host in $DEPLOY_HOSTS; do
  host_file="$(deploy_file "$host")"
  assert_file "$host_file"
  assert_grep "references/deploy-$host\.md" "$SKILL_FILE" "story-setup entry must route target_cli $host to its deploy file"
  assert_grep "^# " "$host_file" "deploy file must have a title: $host"
  assert_grep "\`target_cli\` 含 \`$host\`" "$host_file" "deploy file must state which target_cli reads it: $host"
  for section in '^## 部署清单' '^## 验证' '^## 安装报告必须提示'; do
    assert_grep "$section" "$host_file" "deploy file $host missing section: $section"
  done
  # 下方自复制探测器靠这两个表头认出部署清单表；表头改名会让清单行检查静默空转。
  for header in 'Source path' 'Target path'; do
    assert_grep "$header" "$host_file" "deployment manifest header the self-copy detector keys on is missing in $host: $header"
  done
done
extra_deploy_files="$(find "$SKILL_DIR/references" -maxdepth 1 -name 'deploy-*.md' | wc -l | tr -d ' ')"
[ "$extra_deploy_files" = "8" ] || fail "story-setup must ship exactly 8 host deploy files, found $extra_deploy_files"
# 能从运行环境判断宿主就不问作者；问也用白话，不再追问部署位置。
assert_grep '能判断就不问作者' "$SKILL_FILE" "story-setup must detect the current host before asking the author"
assert_no_grep '让用户选择目标环境' "$SKILL_FILE" "story-setup must not ask first-time authors to pick among all hosts when the host is detectable"
assert_no_grep 'AskUserQuestion 确认部署位置' "$SKILL_FILE" "story-setup must not ask for the deploy location by default"
echo "  OK TS2a host deploy files"

# TS2 — Deployment checklist/manifest parseability
for group in 'templates/hooks/' 'templates/rules' 'templates/agents' 'agent-references' 'settings-hooks\.json' 'CLAUDE\.md' '\.story-deployed'; do
  assert_grep "$group" "$DEPLOY_CLAUDE" "deployment manifest missing asset group: $group"
done
assert_grep '\.agents-pending-restart' "$DEPLOY_CLAUDE" "Claude deploy must create the one-shot restart marker"
assert_file "$SKILL_DIR/references/openclaw/AGENTS.md.tmpl"
assert_file "$SKILL_DIR/references/generic/AGENTS.md.tmpl"
assert_file "$SKILL_DIR/references/reasonix/AGENTS.md.tmpl"
assert_file "$SKILL_DIR/references/zcode/AGENTS.md.tmpl"
assert_file "$SKILL_DIR/references/zcode/config.json.patch"
assert_file "$SKILL_DIR/references/zcode/hooks/hooks.json"
assert_file "$SKILL_DIR/references/zcode/hooks/story_zcode_hook.js"
assert_file "$SKILL_DIR/references/antigravity/rules/oh-story.md"
assert_file "$SKILL_DIR/references/antigravity/hooks/hooks.json"
assert_file "$SKILL_DIR/references/antigravity/hooks/story_antigravity_hook.js"
assert_file "$SKILL_DIR/scripts/agent-gen-utils.mjs"
assert_file "$SKILL_DIR/scripts/generate-antigravity-agents.mjs"
assert_file "$SKILL_DIR/scripts/generate-codex-agents.mjs"
assert_file "$SKILL_DIR/scripts/generate-opencode-assets.mjs"
assert_file "$SKILL_DIR/scripts/deploy-antigravity-skills.js"
assert_file "$SKILL_DIR/scripts/merge-hooks.js"
# OpenCode/Codex/Antigravity/ZCode share the single canonical story_hook_core.js under templates/hooks/
# and deploy it to each host's runtime hook directory (.opencode/plugins/lib/, .codex/hooks/, etc.).
assert_grep 'templates/hooks/story_hook_core\.js' "$DEPLOY_OPENCODE" "deployment manifest missing OpenCode shared prose-guard core"
assert_grep 'templates/hooks/story_hook_core\.js' "$DEPLOY_CODEX" "deployment manifest missing Codex shared prose-guard core"
assert_grep 'templates/hooks/story_hook_core\.js' "$DEPLOY_ANTIGRAVITY" "deployment manifest missing Antigravity shared prose-guard core"
assert_grep 'templates/hooks/story_hook_core\.js' "$DEPLOY_ZCODE" "deployment manifest missing ZCode shared prose-guard core"
assert_grep 'generate-codex-agents\.mjs' "$DEPLOY_CODEX" "Codex deploy doc must invoke deploy-time generate-codex-agents.mjs"
assert_grep 'generate-opencode-assets\.mjs' "$DEPLOY_OPENCODE" "OpenCode deploy doc must invoke deploy-time generate-opencode-assets.mjs"
assert_grep 'references/openclaw/AGENTS\.md\.tmpl' "$DEPLOY_OPENCLAW" "deployment manifest missing OpenClaw AGENTS template"
assert_grep 'OpenClaw skills-only' "$DEPLOY_OPENCLAW" "story-setup must document OpenClaw skills-only deployment"
assert_grep 'references/generic/AGENTS\.md\.tmpl' "$DEPLOY_GENERIC" "deployment manifest missing generic AGENTS template"
assert_grep '通用 Web AI / 其他 Agent' "$DEPLOY_GENERIC" "story-setup must document generic Web AI deployment"
assert_grep 'references/reasonix/AGENTS\.md\.tmpl' "$DEPLOY_REASONIX" "deployment manifest missing Reasonix AGENTS template"
assert_grep 'Reasonix skills-only' "$DEPLOY_REASONIX" "story-setup must document Reasonix skills-only deployment"
assert_grep '\.agents/skills → \.\./skills' "$DEPLOY_REASONIX" "Reasonix deploy must link .agents/skills to skills/"
assert_grep 'references/zcode/AGENTS\.md\.tmpl' "$DEPLOY_ZCODE" "deployment manifest missing ZCode AGENTS template"
assert_grep 'target_cli = zcode' "$SKILL_FILE" "story-setup must detect ZCode projects"
assert_grep '\.zcode/config\.json' "$DEPLOY_ZCODE" "story-setup must document ZCode config merge"
assert_grep '不部署.*\.zcode/agents|不创建.*\.zcode/agents' "$DEPLOY_ZCODE" "story-setup must document ZCode agent boundary"
# 三条 skills-only 路径的 AGENTS 模板分别写在各自部署文件里，不能互相串用。
for pair in "openclaw:$DEPLOY_OPENCLAW" "reasonix:$DEPLOY_REASONIX" "generic:$DEPLOY_GENERIC"; do
  host="${pair%%:*}"; file="${pair#*:}"
  for other in openclaw reasonix generic zcode opencode codex; do
    [ "$other" = "$host" ] && continue
    assert_no_grep "references/$other/AGENTS\.md\.tmpl" "$file" "deploy-$host.md must not deploy the $other AGENTS template"
  done
done
assert_grep 'references_dir' "$SKILL_FILE" "sentinel references_dir must be documented"
assert_grep 'resolver_strategy' "$SKILL_FILE" "sentinel resolver_strategy must be documented"
assert_grep 'target_cli' "$SKILL_FILE" "sentinel target_cli must be documented"

# 部署清单的 Source 相对 skill 包、Target 相对项目根，两个基准目录在 skills-only 端会重合。
# 任何一行写成裸相同路径，执行方就会把目录复制进自身。
assert_grep 'copy-path-safety\.js' "$SKILL_FILE" "deployment must invoke the recursive-copy path safety helper"
assert_grep 'Path\.resolve.*realpath' "$SKILL_FILE" "deployment must canonicalize copy paths through symlinks"
assert_grep 'samefile' "$SKILL_FILE" "deployment must compare existing source/target filesystem identity"
assert_grep 'target-descendant|目标位于源目录内' "$SKILL_FILE" "deployment must reject recursive-copy targets inside their source"
assert_grep '清理自嵌套残留' "$SKILL_FILE" "story-setup must clean self-nested copies before deploying"
assert_grep '[-][-]prune-orphans' "$SKILL_FILE" "story-setup must prune retired files inside exclusively-managed directories before overwriting"
assert_file "$COPY_PATH_SAFETY"

# 执行真实 helper 验证 symlink alias、同目录、子目录和安全 sibling；不能只锁 SKILL.md 措辞。
path_fixture="$TMP_DIR/copy-path-safety"
mkdir -p "$path_fixture/project/skills/story-setup/references/agent-references" \
  "$path_fixture/project/.agents" "$path_fixture/source" "$path_fixture/sibling"

python3 - "$COPY_PATH_SAFETY" "$path_fixture" <<'PY' || fail "copy path safety helper behavior regressed"
import json
import subprocess
import sys
from pathlib import Path

helper = sys.argv[1]
root = Path(sys.argv[2])


def run(source, target):
    proc = subprocess.run(
        ["node", helper, str(source), str(target)],
        text=True,
        capture_output=True,
    )
    payload = json.loads(proc.stdout)
    return proc.returncode, payload


project = root / "project"
alias = project / ".agents/skills/story-setup/references/agent-references"
direct = project / "skills/story-setup/references/agent-references"
try:
    (project / ".agents/skills").symlink_to("../skills", target_is_directory=True)
except OSError as exc:
    # Windows runners without symlink privileges still exercise the other real helper paths.
    print("SKIP: symlink alias fixture unavailable: {}".format(exc))
else:
    code, payload = run(alias, direct)
    assert code == 0
    assert payload["status"] == "same"
    assert payload["copy_allowed"] is False
    assert payload["source_realpath"] == payload["target_realpath"]

source = root / "source"
code, payload = run(source, source / "nested/target")
assert code != 0
assert payload["status"] == "unsafe_target_within_source"
assert payload["copy_allowed"] is False
assert not (source / "nested").exists()

code, payload = run(source, root / "sibling/target")
assert code == 0
assert payload["status"] == "safe"
assert payload["copy_allowed"] is True
assert not (root / "sibling/target").exists()

code, payload = run(root / "missing", root / "sibling/target")
assert code != 0
assert payload["status"] == "source_missing"
assert payload["copy_allowed"] is False

identity_check = subprocess.run(
    [
        "node",
        "-e",
        (
            "const m = require(process.argv[1]);"
            "m.ops.sameFile = () => { throw new Error('identity unavailable'); };"
            "const p = m.classifyCopy(process.argv[2], process.argv[3]);"
            "if (p.status !== 'filesystem_identity_error' || p.copy_allowed !== false || m.statusExitCode(p.status) === 0) {"
            "  console.error(JSON.stringify(p)); process.exit(1);"
            "}"
        ),
        helper,
        str(source),
        str(root / "sibling"),
    ],
    text=True,
    capture_output=True,
)
assert identity_check.returncode == 0, identity_check.stderr

# --prune-orphans 清理退役参考文件（如已删的 style-craft.md / emotion-on-page.md），保留源端仍在的文件与同级用户目录；
# status == same 或目标本身是 symlink 时零删除。
prune_src = root / "prune-src"
prune_dst = root / "prune-parent/agent-references"
user_sibling = root / "prune-parent/user-custom-skill"
(prune_src / "genre-prose-cards").mkdir(parents=True)
(prune_src / "writing-craft.md").write_text("current", encoding="utf-8")
(prune_src / "genre-prose-cards/都市日常.md").write_text("card", encoding="utf-8")
(prune_dst / "genre-prose-cards").mkdir(parents=True)
(prune_dst / "retired-sub").mkdir(parents=True)
(prune_dst / "writing-craft.md").write_text("old", encoding="utf-8")
(prune_dst / "style-craft.md").write_text("retired", encoding="utf-8")
(prune_dst / "emotion-on-page.md").write_text("retired", encoding="utf-8")
(prune_dst / "retired-sub/legacy.md").write_text("retired", encoding="utf-8")
user_sibling.mkdir(parents=True)
(user_sibling / "SKILL.md").write_text("user", encoding="utf-8")

proc = subprocess.run(
    ["node", helper, "--prune-orphans", str(prune_src), str(prune_dst)],
    text=True,
    capture_output=True,
)
assert proc.returncode == 0, proc.stderr
pruned_payload = json.loads(proc.stdout)
assert pruned_payload["status"] == "safe"
assert pruned_payload["copy_allowed"] is True
assert pruned_payload["pruned"] == [
    "emotion-on-page.md",
    "retired-sub/",
    "retired-sub/legacy.md",
    "style-craft.md",
], pruned_payload["pruned"]
assert (prune_dst / "writing-craft.md").exists()
assert not (prune_dst / "style-craft.md").exists()
assert not (prune_dst / "emotion-on-page.md").exists()
assert not (prune_dst / "retired-sub").exists()
assert (user_sibling / "SKILL.md").exists()

# status == same 时零改动
(prune_src / "only-in-same.md").write_text("keep", encoding="utf-8")
proc_same = subprocess.run(
    ["node", helper, "--prune-orphans", str(prune_src), str(prune_src)],
    text=True,
    capture_output=True,
)
assert proc_same.returncode == 0
same_payload = json.loads(proc_same.stdout)
assert same_payload["status"] == "same"
assert same_payload["pruned"] == []
assert (prune_src / "only-in-same.md").exists()

# 目标本身为 symlink 时拒绝穿透删除外部目录
ext_dir = root / "external-target"
ext_dir.mkdir(parents=True)
(ext_dir / "do-not-delete.md").write_text(" precious ", encoding="utf-8")
sym_target = root / "symlink-target"
try:
    sym_target.symlink_to(ext_dir, target_is_directory=True)
except OSError:
    pass
else:
    proc_sym = subprocess.run(
        ["node", helper, "--prune-orphans", str(prune_src), str(sym_target)],
        text=True,
        capture_output=True,
    )
    assert proc_sym.returncode != 0
    sym_payload = json.loads(proc_sym.stdout)
    assert sym_payload["status"] == "unsafe_target_symlink"
    assert sym_payload["copy_allowed"] is False
    assert (ext_dir / "do-not-delete.md").exists()
PY
# 探测器只写一份，先跑正负 fixture 自检，再扫真实 SKILL.md。
cat > "$TMP_DIR/detect-self-copy.py" <<'PY'
import re
import sys

path = sys.argv[1]
lines = open(path, encoding='utf-8').read().splitlines()
bad = []
in_manifest = False
# 「复制 A 到 B」里两个路径之间只隔几个字；隔得远的是叙述句，不是复制指令。
MAX_GAP = 16


def norm(cell):
    return cell.strip().strip('`').rstrip('/')


for idx, line in enumerate(lines, 1):
    stripped = line.strip()
    is_row = stripped.startswith('|') and stripped.endswith('|')
    if is_row and 'Source path' in stripped and 'Target path' in stripped:
        in_manifest = True
        continue
    if not is_row:
        in_manifest = False
    elif in_manifest:
        if set(stripped) <= set('|-: '):
            continue
        cells = [c.strip() for c in stripped.strip('|').split('|')]
        # 源写成 `repository ...` 时显式声明了它在仓库/skill 包一侧，与项目根一侧的
        # 目标不同名，自然不会相等；裸写成同一个字符串的才是复制进自身。
        if len(cells) >= 2 and norm(cells[0]) == norm(cells[1]):
            bad.append((idx, f'manifest row copies {cells[0]} onto itself'))
        continue
    if '复制' not in stripped and '拷贝' not in stripped:
        continue
    # 只看紧邻的一对反引号路径：中间只隔一个「到」而两侧同路径，就是复制进自身。
    # 两次出现之间夹着别的路径或大段叙述时不算——那是「从 A 复制到 B，A 是唯一来源」这类正常句子。
    spans = [(m.start(), m.end(), m.group(1)) for m in re.finditer(r'`([^`]+)`', stripped)]
    for (_, left_end, left), (right_start, _, right) in zip(spans, spans[1:]):
        gap = stripped[left_end:right_start]
        if '/' not in left or norm(left) != norm(right):
            continue
        if '到' in gap and len(gap) <= MAX_GAP:
            bad.append((idx, f'copy instruction names `{left}` as both source and target'))

for idx, msg in bad:
    print(f'{path}:{idx}: {msg}', file=sys.stderr)
sys.exit(1 if bad else 0)
PY

cat > "$TMP_DIR/self-copy-fixtures.md" <<'FIXTURE'
- 将 `references/opencode/agents/` 下所有文件复制到 `.opencode/agents/`；`references/opencode/agents/` 是唯一来源。
- 复制 `a/b/` 到 `a/b/`。
- 将 `a/b/` 同步复制到 `a/b/`。
- 复制 `x/y/` 到 `.codex/x/y/`。
- 复制 `a/b/` 到 `a/b`。
- 将 `skills/story-setup/references/agent-references/` 下所有 `.md` 复制到项目内 `.claude/skills/story-setup/references/agent-references/`。
- `a/b/` 与 `a/b/` 都要存在；提到复制但两者之间没有「到」。
- 拆文结果被复制进 `对标/`，用户看到的就是对标内容和自己设定一样；只有外部作品才进 `对标/`。
- 复制 `p/q/` 到 `r/s/`，`p/q/` 保留。
- 复制章节时 `第N章` 到 `第N章` 的编号不变。

| 角色 A | 角色 B | 关系类型 | 情感倾向 | 当前状态 | 起始章节 |
|--------|--------|---------|---------|---------|---------|
| {名} | {名} | {类型} | {倾向} | {描述} | 第{N}章 |

| Source path | Target path | Owner class | Merge mode | Validation check |
|-------------|-------------|-------------|------------|------------------|
| `a/b/` | `a/b` | story-setup managed | replace | resolves | 条件 |
| repository `a/b/` | `a/b/` | story-setup managed | replace | resolves | 条件 |
| `a/b/` | `.codex/a/b/` | story-setup managed | replace | resolves | 条件 |
FIXTURE

# 探测器有发现时退出码为 1；`|| true` 必须在管道内，否则 pipefail 会让赋值直接中止脚本，
# 连下面的 fail 消息都来不及打。
fixture_hits="$({ python3 "$TMP_DIR/detect-self-copy.py" "$TMP_DIR/self-copy-fixtures.md" 2>&1 >/dev/null || true; } | sed 's/.*fixtures\.md:\([0-9]*\):.*/\1/' | tr '\n' ',')"
[ "$fixture_hits" = "2,3,5,18," ] \
  || fail "self-copy detector fixtures regressed: expected lines 2,3,5,18 got [$fixture_hits]"

for setup_doc in "$SKILL_FILE" "$SKILL_DIR"/references/deploy-*.md; do
  python3 "$TMP_DIR/detect-self-copy.py" "$setup_doc" \
    || fail "story-setup declares a copy whose source and target are the same path ($setup_doc)"
done

# Claude Code 的 Bash 正文写入必须进入同一 pre-guard；只注册 Write/Edit 会让 cat>/tee/cp 绕过。
python3 - "$SKILL_DIR/references/templates/settings-hooks.json" <<'PY' || fail "Claude Bash prose pre-guard is not registered"
import json, sys
from pathlib import Path
hooks = json.loads(Path(sys.argv[1]).read_text(encoding="utf-8"))["hooks"]["PreToolUse"]
assert any(
    "Bash" in block.get("matcher", "").split("|")
    and any("run-story-hook.sh pre-tool-prose-guard" in hook.get("command", "") for hook in block.get("hooks", []))
    for block in hooks
)
PY
# v24/v44 → v45 实际迁移：旧独立脚本注册全部清掉，替换为 run-story-hook.sh；混在旧 block 的用户 hook 保留，且复跑幂等。
assert_file "$CLAUDE_MERGE"
cat > "$TMP_DIR/claude-v24.json" <<'JSON'
{
  "permissions": {"allow": ["Read"]},
  "customTop": "keep",
  "hooks": {
    "PreToolUse": [
      {
        "matcher": "Write|Edit|MultiEdit",
        "hooks": [
          {"type": "command", "command": "bash \"$CLAUDE_PROJECT_DIR\"/.claude/hooks/guard-outline-before-prose.sh", "timeout": 7},
          {"type": "command", "command": "bash ./user-pre-hook.sh", "timeout": 99}
        ]
      }
    ],
    "PostToolUse": [
      {"matcher": "Bash", "hooks": [{"type": "command", "command": "bash \"$CLAUDE_PROJECT_DIR\"/.claude/hooks/guard-outline-before-prose.sh", "timeout": 3}]}
    ]
  }
}
JSON
node "$CLAUDE_MERGE" --host claude --existing "$TMP_DIR/claude-v24.json" --template "$SETTINGS_FILE" --output "$TMP_DIR/claude-v25.json"
python3 - "$TMP_DIR/claude-v25.json" <<'PY' || fail "Claude v24/v44→v45 hook migration failed"
import json, sys
doc=json.load(open(sys.argv[1],encoding="utf-8"))
assert doc["permissions"] == {"allow":["Read"]} and doc["customTop"] == "keep"
hits=[]; legacy=[]; user=[]
for event, blocks in doc["hooks"].items():
    if not isinstance(blocks,list): continue
    for block in blocks:
        for hook in block.get("hooks",[]):
            cmd=hook.get("command","")
            if "run-story-hook.sh pre-tool-prose-guard" in cmd: hits.append((event,block.get("matcher"),hook))
            if "guard-outline-before-prose.sh" in cmd: legacy.append(cmd)
            if "user-pre-hook.sh" in cmd: user.append((event,block.get("matcher"),hook))
assert not legacy, f"legacy Claude hook registrations survived upgrade: {legacy}"
assert len(hits)==1, hits
assert hits[0][0]=="PreToolUse" and hits[0][1]=="Bash|Write|Edit|MultiEdit", hits
assert hits[0][2].get("timeout")==10, hits
assert len(user)==1 and user[0][0]=="PreToolUse" and user[0][1]=="Write|Edit|MultiEdit", user
PY
node "$CLAUDE_MERGE" --host claude --existing "$TMP_DIR/claude-v25.json" --template "$SETTINGS_FILE" --output "$TMP_DIR/claude-v25-again.json"
cmp -s "$TMP_DIR/claude-v25.json" "$TMP_DIR/claude-v25-again.json" \
  || fail "Claude settings merge is not idempotent"

# 项目指令合并：每个宿主一个管理块。旧版无标记文件迁移一次，作者自己的节留在块外；
# 重跑整块替换、字节幂等；名字常见但不带 oh-story 痕迹的作者节不能被当成旧部署删掉。
INSTR_MERGE="$SKILL_DIR/scripts/merge-project-instructions.js"
assert_file "$INSTR_MERGE"
python3 - "$INSTR_MERGE" "$SKILL_DIR/references" "$TMP_DIR/instr-merge" <<'PY' || fail "project instruction managed-block merge regressed"
import json, subprocess, sys
from pathlib import Path
helper, refs, root = sys.argv[1], Path(sys.argv[2]), Path(sys.argv[3])
root.mkdir(parents=True)
templates = {
    "claude-code": refs / "templates/CLAUDE.md.tmpl",
    "opencode": refs / "opencode/AGENTS.md.tmpl",
    **{h: refs / h / "AGENTS.md.tmpl" for h in ("codex", "zcode", "openclaw", "reasonix", "generic")},
}
def run(host, path, name="我的书"):
    proc = subprocess.run(["node", helper, "--host", host, "--template", str(templates[host]),
                           "--existing", str(path), "--output", str(path), "--project-name", name],
                          capture_output=True, text=True)
    assert proc.returncode == 0, proc.stdout + proc.stderr
    return json.loads(proc.stdout)
# 全新文件：每个宿主都能渲染出闭合的块，只替换 {项目名}，{书名} 通配原样保留。
for host in templates:
    target = root / f"new-{host}.md"
    assert run(host, target)["status"] == "created"
    text = target.read_text(encoding="utf-8")
    assert text.startswith(f"<!-- oh-story:{host} 开始") and f"<!-- oh-story:{host} 结束 -->" in text, host
    assert "{项目名}" not in text and "我的书" in text and "{书名}" in text, host
# 旧版无标记的多端文件：Codex + ZCode 各迁移一次，作者节保留，退役的「协作规则」清掉。
legacy = root / "AGENTS.md"
legacy.write_text("""# 我的书 — 网文写作工具集（Codex）

## Skill 路由表

| `$story-long-write` | story-long-write |

## Codex 项目约定

- Codex custom agents 在 `.codex/agents/*.toml`

## 我的约定

- 每天写两章。

## ZCode 项目约定

- 写正文前必须先有对应大纲

## 协作规则

Agent 分工与升级路径见 `.codex/agents/*.toml` 的职责边界。
""", encoding="utf-8")
assert run("codex", legacy)["status"] == "migrated"
assert run("zcode", legacy)["status"] == "migrated"
first = legacy.read_bytes()
text = first.decode("utf-8")
assert text.count("## 我的约定") == 1 and "每天写两章" in text
assert "## 协作规则" not in text
assert text.count("<!-- oh-story:codex 开始") == 1 and text.count("<!-- oh-story:zcode 开始") == 1
for host in ("zcode", "codex", "zcode"):
    assert run(host, legacy)["status"] == "replaced"
assert legacy.read_bytes() == first, "redeploy must be byte-idempotent"
# 作者自己的同名常见节（无 oh-story 痕迹）不是旧部署：只追加块，原文一字不动。
user = root / "user-AGENTS.md"
original = "# 我的项目\n\n## 文件结构\n\n- docs/ 放说明\n"
user.write_text(original, encoding="utf-8")
assert run("generic", user)["status"] == "appended"
merged = user.read_text(encoding="utf-8")
assert merged.startswith(original.rstrip("\n")) and "网文写作工具集（通用 Agent / Web AI）" in merged
# 没有 oh-story 标题行的作者文件，节名和模板相同、正文带「拆文库」「细纲」也不是旧部署。
own = root / "own-CLAUDE.md"
original = "# 我的小说项目\n\n## 文件结构\n\n- 拆文库/ 放我自己的拆书笔记\n- 细纲写在 notes/\n\n## 与作者协作\n\n- 先讨论再动笔\n"
own.write_text(original, encoding="utf-8")
report = run("claude-code", own)
assert report["status"] == "appended" and report["removed_legacy_sections"] == [], report
assert own.read_text(encoding="utf-8").startswith(original.rstrip("\n"))
# 已有别的宿主的块时，块外作者写的共有节名（如「与作者协作」）不算本宿主的旧部署。
shared = root / "shared-AGENTS.md"
assert run("codex", shared)["status"] == "created"
shared.write_text(shared.read_text(encoding="utf-8") + "\n## 与作者协作\n\n- 先讨论再动笔\n", encoding="utf-8")
report = run("zcode", shared)
assert report["status"] == "appended" and report["removed_legacy_sections"] == [], report
assert "先讨论再动笔" in shared.read_text(encoding="utf-8")
PY

# 重部署时 sentinel 的 target_cli 是权威：不认它就会每次重问，且 skills-only 三端根本无从探测。
assert_grep '已部署项目以 sentinel 里的值为准' "$SKILL_FILE" "story-setup must reuse the deployed target_cli on redeploy"
# 但沿用 sentinel 不能跳过当前宿主判断：作者换了软件再跑部署，新宿主必须有机会装上。
assert_no_grep '跳过下面第 4-6 步的宿主判断' "$SKILL_FILE" "story-setup must still detect the current host when the sentinel already lists targets"
assert_grep '第 4 步仍判断当前宿主' "$SKILL_FILE" "story-setup must detect the current host on redeploy"
assert_grep '你现在用的是.*要一起装上吗' "$SKILL_FILE" "story-setup must offer to add a new current host missing from the sentinel"
# 判断不出宿主时，项目里的宿主标记只是上次装给谁，不等于这次在哪个软件里。
assert_no_grep '恰好只有一个宿主的标记就用它' "$SKILL_FILE" "story-setup must not silently treat a lone project marker as the current host"
assert_grep '这次还是它吗' "$SKILL_FILE" "story-setup must confirm a lone project marker with the author"
# metadata.openclaw 在 14 个 skill 上全都有，拿它判定会把 reasonix / generic 项目误认成 OpenClaw。
assert_no_grep '中的 `metadata\.openclaw`' "$SKILL_FILE" "story-setup must not detect OpenClaw from the skills bundle it deploys itself"
assert_grep '不作 OpenClaw 信号' "$SKILL_FILE" "story-setup must explain why metadata.openclaw is not a detection signal"
# skills-only 三端只能靠各自 AGENTS.md 的标题行区分；SKILL.md 引用的标记必须在模板里真的存在。
assert_grep '网文写作工具集（Reasonix）' "$SKILL_FILE" "story-setup must detect a deployed Reasonix project from AGENTS.md"
assert_grep '网文写作工具集（通用 Agent / Web AI）' "$SKILL_FILE" "story-setup must detect a deployed generic project from AGENTS.md"
assert_grep '网文写作工具集（Reasonix）' "$SKILL_DIR/references/reasonix/AGENTS.md.tmpl" "Reasonix AGENTS template must carry the marker story-setup detects"
assert_grep '网文写作工具集（通用 Agent / Web AI）' "$SKILL_DIR/references/generic/AGENTS.md.tmpl" "generic AGENTS template must carry the marker story-setup detects"
assert_grep '网文写作工具集（OpenClaw）' "$SKILL_DIR/references/openclaw/AGENTS.md.tmpl" "OpenClaw AGENTS template must carry the marker story-setup detects"
echo "  OK TS2 deployment manifest"

# TS3 — Agent reference bundle integrity
refs_tmp="$TMP_DIR/deployed-reference-bundle"
copy_agent_refs "$refs_tmp"
while IFS= read -r ref; do
  [ -n "$ref" ] || continue
  assert_file "$AGENT_REFS_DIR/$ref"
  assert_file "$refs_tmp/.claude/skills/story-setup/references/agent-references/$ref"
done < <(grep -RhoE 'story-setup/references/agent-references/[A-Za-z0-9_-]+\.md' \
  "$SKILL_DIR/references/templates/agents" "$AGENT_REFS_DIR" "$SKILL_DIR/references/templates/rules" 2>/dev/null \
  | sed 's|.*/||' | sort -u)
echo "  OK TS3 agent reference integrity"

# TS4 — Hook root resolution from nested cwd
root="$TMP_DIR/root-aware"
mkdir -p "$root/book/追踪" "$root/book/正文" "$root/book/设定" "$root/book/大纲" "$root/拆文库/sample"
setup_git_repo "$root"
copy_hooks "$root"
copy_agent_refs "$root"
write_sentinel "$root"
printf 'book\n' > "$root/.active-book"
cat > "$root/book/追踪/上下文.md" <<'CTX'
# 写作进度
## 当前位置
- 章: 第1章
CTX
touch "$root/拆文库/sample/_progress.md"
# 负向 fixture：已拆完的书不得再被报成「未完成」（裸数 _progress.md 会永久误报）。
mkdir -p "$root/拆文库/done"
printf '# 深度拆解进度：done\n\n- 最终状态：completed\n- schema_version: 2\n' > "$root/拆文库/done/_progress.md"

out_start="$(run_from_nested "$root" session-start || true)"
echo "$out_start" | grep -q '当前位置' || fail "session-start did not resolve active book from project root"
echo "$out_start" | grep -q '未完成拆文' || fail "session-start did not resolve 拆文库 from project root"
echo "$out_start" | grep -q '有 1 个未完成拆文' || fail "session-start counted completed 拆文 as unfinished"
if echo "$out_start" | grep -q '参考资料包缺失'; then
  fail "session-start reported missing reference bundle after deployed refs were copied"
fi

out_pre="$(run_from_nested "$root" pre-compact || true)"
echo "$out_pre" | grep -q 'Writing context: book/追踪/上下文.md' || fail "pre-compact did not resolve context from project root"

out_post="$(run_from_nested "$root" post-compact || true)"
echo "$out_post" | grep -q 'Read book/追踪/上下文.md' || fail "post-compact did not resolve context from project root"

out_gaps="$(run_from_nested "$root" detect-story-gaps || true)"
if [ -n "$out_gaps" ] && echo "$out_gaps" | grep -q "$root/nested"; then
  fail "detect-story-gaps leaked nested cwd paths"
fi
# 与 session-start 同口径：未完成的要报、已完成的不许报（两边各自读取 拆文库/，需各自钉死）。
echo "$out_gaps" | grep -q '拆文未完成：拆文库/sample/_progress.md' || fail "detect-story-gaps missed unfinished 拆文"
if echo "$out_gaps" | grep -q '拆文库/done/_progress.md'; then
  fail "detect-story-gaps counted completed 拆文 as unfinished"
fi

fallback_root="$TMP_DIR/git-fallback"
mkdir -p "$fallback_root/book/追踪" "$fallback_root/book/正文" "$fallback_root/book/大纲"
setup_git_repo "$fallback_root"
copy_hooks "$fallback_root"
copy_agent_refs "$fallback_root"
write_sentinel "$fallback_root"
printf 'book\n' > "$fallback_root/.active-book"
printf '# 写作进度\n' > "$fallback_root/book/追踪/上下文.md"
out_fallback="$(run_from_nested_no_project_dir "$fallback_root" pre-compact || true)"
echo "$out_fallback" | grep -q 'Writing context: book/追踪/上下文.md' || fail "pre-compact did not resolve context via git root fallback without CLAUDE_PROJECT_DIR"

echo "  OK TS4 hook root resolution"

# TS5 — Sentinel / broken deployment diagnostics
broken_root="$TMP_DIR/broken-libs"
mkdir -p "$broken_root"
setup_git_repo "$broken_root"
copy_hooks "$broken_root"
write_sentinel "$broken_root"
rm -f "$broken_root/.claude/hooks/story_hook_core.js"
broken_out="$(run_from_nested "$broken_root" session-start 2>&1 || true)"
echo "$broken_out" | grep -q 'story_hook_cli.js / story_hook_core.js' || fail "session-start did not explain missing hook runtime files: $broken_out"

bad_sentinel_root="$TMP_DIR/bad-sentinel"
mkdir -p "$bad_sentinel_root"
setup_git_repo "$bad_sentinel_root"
copy_hooks "$bad_sentinel_root"
cat > "$bad_sentinel_root/.story-deployed" <<SENTINEL
deployed_at: 2026-05-24T00:00:00Z
agents_version: $CURRENT_AGENTS_VERSION
setup_skill_version: $CURRENT_SETUP_VERSION
resolver_strategy: project-local-skill-reference
references_dir: .claude/skills/story-setup/references/agent-references
SENTINEL
bad_sentinel_out="$(run_from_nested "$bad_sentinel_root" session-start 2>&1 || true)"
echo "$bad_sentinel_out" | grep -q '缺少 target_cli' || fail "session-start did not warn for missing sentinel target_cli"
echo "$bad_sentinel_out" | grep -q '参考资料包缺失或为空' || fail "session-start did not warn for missing deployed reference bundle"

stale_previous_root="$TMP_DIR/stale-previous"
mkdir -p "$stale_previous_root/.claude/skills/story-setup/references/agent-references"
setup_git_repo "$stale_previous_root"
copy_hooks "$stale_previous_root"
cat > "$stale_previous_root/.story-deployed" <<SENTINEL
deployed_at: 2026-05-24T00:00:00Z
agents_version: $PREVIOUS_AGENTS_VERSION
setup_skill_version: $CURRENT_SETUP_VERSION
target_cli: claude-code
resolver_strategy: project-local-skill-reference
references_dir: .claude/skills/story-setup/references/agent-references
SENTINEL
stale_previous_out="$(run_from_nested "$stale_previous_root" session-start 2>&1 || true)"
echo "$stale_previous_out" | grep -q "低于 v$CURRENT_AGENTS_VERSION" || fail "session-start did not warn for agents_version $PREVIOUS_AGENTS_VERSION stale v$CURRENT_AGENTS_VERSION deployment"

newer_project_root="$TMP_DIR/newer-project"
mkdir -p "$newer_project_root/.claude/skills/story-setup/references/agent-references"
setup_git_repo "$newer_project_root"
copy_hooks "$newer_project_root"
cat > "$newer_project_root/.story-deployed" <<SENTINEL
deployed_at: 2026-05-24T00:00:00Z
agents_version: $NEXT_AGENTS_VERSION
setup_skill_version: 1.3.0
target_cli: claude-code
resolver_strategy: project-local-skill-reference
references_dir: .claude/skills/story-setup/references/agent-references
SENTINEL
newer_project_out="$(run_from_nested "$newer_project_root" session-start 2>&1 || true)"
echo "$newer_project_out" | grep -q "高于本 hook 支持的 v$CURRENT_AGENTS_VERSION" || fail "session-start did not reject agents_version $NEXT_AGENTS_VERSION downgrade"
echo "$newer_project_out" | grep -q '不要降级覆盖' || fail "session-start did not explain future-version safety"

mixed_version_root="$TMP_DIR/mixed-version"
mkdir -p "$mixed_version_root/.claude/skills/story-setup/references/agent-references"
setup_git_repo "$mixed_version_root"
copy_hooks "$mixed_version_root"
touch "$mixed_version_root/.claude/skills/story-setup/references/agent-references/dummy.md"
cat > "$mixed_version_root/.story-deployed" <<SENTINEL
deployed_at: 2026-05-24T00:00:00Z
agents_version: $CURRENT_AGENTS_VERSION
setup_skill_version: 1.2.6
target_cli: claude-code
resolver_strategy: project-local-skill-reference
references_dir: .claude/skills/story-setup/references/agent-references
SENTINEL
mixed_version_out="$(run_from_nested "$mixed_version_root" session-start 2>&1 || true)"
# agents_version 是唯一运行时过期权威；setup_skill_version 落后不触发重部署（设计如此）
if echo "$mixed_version_out" | grep -q "低于 v$CURRENT_AGENTS_VERSION"; then
  fail "session-start incorrectly nagged '低于 v$CURRENT_AGENTS_VERSION' for current agents_version=$CURRENT_AGENTS_VERSION just because setup_skill_version lags"
fi
if echo "$mixed_version_out" | grep -q '高于本 hook'; then
  fail "session-start incorrectly nagged '高于本 hook' for current agents_version=$CURRENT_AGENTS_VERSION just because setup_skill_version lags"
fi

# 多端部署的 references_dir 是逗号分隔多条路径。整串当一条路径查会每次开会话都误报缺失，
# 且反过来漏掉真正缺的那一条——两个方向都要钉住。
multi_end_root="$TMP_DIR/multi-end-refs"
mkdir -p "$multi_end_root/.claude/skills/story-setup/references/agent-references"
mkdir -p "$multi_end_root/.codex/skills/story-setup/references/agent-references"
setup_git_repo "$multi_end_root"
copy_hooks "$multi_end_root"
touch "$multi_end_root/.claude/skills/story-setup/references/agent-references/dummy.md"
touch "$multi_end_root/.codex/skills/story-setup/references/agent-references/dummy.md"
cat > "$multi_end_root/.story-deployed" <<SENTINEL
deployed_at: 2026-05-24T00:00:00Z
agents_version: $CURRENT_AGENTS_VERSION
setup_skill_version: $CURRENT_SETUP_VERSION
target_cli: claude-code,codex
resolver_strategy: project-local-skill-reference
references_dir: .claude/skills/story-setup/references/agent-references,.codex/skills/story-setup/references/agent-references
SENTINEL
multi_end_out="$(run_from_nested "$multi_end_root" session-start 2>&1 || true)"
if echo "$multi_end_out" | grep -q '参考资料包缺失或为空'; then
  fail "session-start falsely reported missing references for a complete multi-end deployment"
fi

rm -rf "$multi_end_root/.codex"
multi_end_partial_out="$(run_from_nested "$multi_end_root" session-start 2>&1 || true)"
echo "$multi_end_partial_out" | grep -q '参考资料包缺失或为空' \
  || fail "session-start did not warn when one end of a multi-end references_dir is missing"
echo "$multi_end_partial_out" | grep -q '\.codex/skills/story-setup/references/agent-references' \
  || fail "session-start did not name the missing end in a multi-end references_dir"
if echo "$multi_end_partial_out" | grep -q '\.claude/skills/story-setup/references/agent-references,'; then
  fail "session-start reported the whole comma-joined references_dir instead of only the missing end"
fi

echo "  OK TS5 sentinel diagnostics"

# TS6 — Short project non-mutation
short_root="$TMP_DIR/short-project"
mkdir -p "$short_root/story"
setup_git_repo "$short_root"
copy_hooks "$short_root"
write_sentinel "$short_root"
printf 'story\n' > "$short_root/.active-book"
cat > "$short_root/story/正文.md" <<'TXT'
正文
TXT
run_from_nested "$short_root" session-end >"$TMP_DIR/story-session-end.out" 2>&1 || true
[ ! -d "$short_root/story/追踪" ] || fail "session-end created 追踪/ for short project without opt-in"
(cd "$short_root/nested/a/b" && CLAUDE_PROJECT_DIR="$short_root" STORY_SESSION_LOG=1 bash "$short_root/.claude/hooks/run-story-hook.sh" session-end) >"$TMP_DIR/story-session-end-opt.out" 2>&1 || true
[ ! -d "$short_root/story/追踪" ] || fail "session-end created 追踪/ for short project even with STORY_SESSION_LOG=1"
echo "  OK TS6 short project non-mutation"

# TS7 — Commit hook self-gating
commit_root="$TMP_DIR/commit-hook"
mkdir -p "$commit_root/book/正文" "$commit_root/book/设定" "$commit_root/short"
setup_git_repo "$commit_root"
copy_hooks "$commit_root"
cat > "$commit_root/book/正文/第1章.md" <<'TXT'
年龄 ：18
TXT
cat > "$commit_root/short/正文.md" <<'TXT'
身高: 180
TXT
cat > "$commit_root/book/设定/角色.md" <<'TXT'
角色设定
TXT
git -C "$commit_root" add "book/正文/第1章.md" "short/正文.md" "book/设定/角色.md"
for cmd in \
  'git commit -m test' \
  'git -c user.name=x commit -m test' \
  "git -C $commit_root commit -m test" \
  'command git commit -m test' \
  'env X=1 git commit -m test' \
  'git add .; git commit -m test' \
  $'git add .\ngit commit -m test' \
  '(git commit -m test)' \
  'if true; then git commit -m test; fi' \
  'noglob git commit -m test'; do
  assert_commit_warns "$commit_root" "$cmd" "$cmd"
done
for cmd in 'echo git commit docs' 'grep "git commit" file'; do
  non_commit_out="$(run_commit_hook_command "$commit_root" "$cmd")"
  [ -z "$non_commit_out" ] || fail "validate-story-commit warned for non-commit command '$cmd': $non_commit_out"
done
stdin_out="$(cd "$commit_root" && unset STORY_COMMIT_COMMAND CLAUDE_TOOL_INPUT && printf '%s' '{"tool_name":"Bash","tool_input":{"command":"git commit -m test"}}' | CLAUDE_PROJECT_DIR="$commit_root" bash .claude/hooks/run-story-hook.sh pre-tool-commit-advisory 2>&1 || true)"
echo "$stdin_out" | grep -q 'Story Commit Warnings' || fail "validate-story-commit did not read stdin hook payload"
echo "$stdin_out" | grep -q 'short/正文.md' || fail "validate-story-commit did not inspect short-story 正文.md"
echo "$stdin_out" | grep -q 'book/设定/角色.md' || fail "validate-story-commit did not inspect staged setting markdown"

mono_root="$TMP_DIR/mono-root"
project_root="$mono_root/story-project"
mkdir -p "$project_root/book/正文"
setup_git_repo "$mono_root"
copy_hooks "$project_root"
cat > "$project_root/book/正文/第1章.md" <<'TXT'
身高:181
TXT
git -C "$mono_root" add "story-project/book/正文/第1章.md"
mono_out="$(cd "$project_root" && CLAUDE_PROJECT_DIR="$project_root" STORY_COMMIT_COMMAND='git commit -m test' bash .claude/hooks/run-story-hook.sh pre-tool-commit-advisory 2>&1 || true)"
echo "$mono_out" | grep -q '正文硬编码角色属性' || fail "validate-story-commit missed staged files when CLAUDE_PROJECT_DIR differs from git root"
echo "  OK TS7 commit hook self-gating"

# TS8 — detect-story-gaps multi-book traversal
multi_root="$TMP_DIR/multi-book"
mkdir -p "$multi_root/long/追踪" "$multi_root/long/正文" "$multi_root/short"
setup_git_repo "$multi_root"
copy_hooks "$multi_root"
printf 'long\n' > "$multi_root/.active-book"
printf '长篇正文\n' > "$multi_root/long/正文/第1章.md"
printf '短篇正文\n' > "$multi_root/short/正文.md"
multi_out="$(run_from_nested "$multi_root" detect-story-gaps || true)"
echo "$multi_out" | grep -q '^检查：long$' || fail "detect-story-gaps did not inspect long project when .active-book is set"
echo "$multi_out" | grep -q '^检查：short$' || fail "detect-story-gaps did not inspect short project alongside long project"
long_count="$(printf '%s\n' "$multi_out" | grep -c '^检查：long$' || true)"
[ "$long_count" -eq 1 ] || fail "detect-story-gaps reported long project $long_count times; expected exactly once"
echo "  OK TS8 multi-book gap detection"

# TS10 — Version threshold + deployed-behavior anchors
# 只锚定「跑起来会坏」的东西：agents_version 阈值要跨文件对齐，部署到用户手里的
# agent 模板要带住关键行为规则。原先还夹着一批「UPGRADING.md/README 必须写到某句话」
# 的文档完整性断言——那种改一个词就红、测的是措辞不是行为，已随 check-story-long-write-contract.sh
# 一并去掉，发版是否补 UPGRADING 由发版清单和人把关，不靠 CI 钉死措辞。
# session-start 的新旧版本分支由 TS5 真实执行覆盖；story-review 预检与 frontmatter version
# 由 lint-repo.py --only contracts 守卫，这里不再重复 grep。
assert_grep "agents_version.*小于 \`$CURRENT_AGENTS_VERSION\`|版本 < $CURRENT_AGENTS_VERSION" "$SKILL_DIR/SKILL.md" "story-setup redeploy branch must treat agents_version $PREVIOUS_AGENTS_VERSION as stale"
assert_grep "agents_version.*大于 \`$CURRENT_AGENTS_VERSION\`" "$SKILL_DIR/SKILL.md" "story-setup must stop before downgrading a newer deployment"

# Phase 1 自检的目录名单是硬编码的，必须与实际 references/ 子目录集合一致。
# 漏写一个 → 半装的包检不出；名单里多出已删除的目录 → 完好的包被判残缺，fail-closed 卡死所有部署。
selfcheck_line="$(grep -n '先自检参考目录' "$SKILL_FILE" | head -1 | cut -d: -f1)"
[ -n "$selfcheck_line" ] || fail "story-setup Phase 1 reference self-check paragraph not found"
selfcheck_text="$(sed -n "${selfcheck_line}p" "$SKILL_FILE")"
for ref_dir in "$SKILL_DIR"/references/*/; do
  ref_name="$(basename "$ref_dir")"
  case "$selfcheck_text" in
    *"\`$ref_name\`"*) ;;
    *) fail "story-setup Phase 1 self-check list is missing reference dir: $ref_name" ;;
  esac
done
case "$selfcheck_text" in
  *'`references/deploy-*.md`'*) ;;
  *) fail "story-setup Phase 1 self-check must also require the host deploy files" ;;
esac
listed_ref_dirs="$(printf '%s\n' "$selfcheck_text" | grep -oE '`[a-z][a-z-]*`' | tr -d '`')"
[ -n "$listed_ref_dirs" ] || fail "story-setup Phase 1 self-check list names no reference dirs"
for ref_name in $listed_ref_dirs; do
  [ -d "$SKILL_DIR/references/$ref_name" ] || fail "story-setup Phase 1 self-check lists a reference dir that does not exist: $ref_name"
done
assert_grep '剧情/情绪模块\.md.*missing_primary_contract|missing_primary_contract.*剧情/情绪模块\.md' "$AGENT_REFS_DIR/benchmark-style-load.md" "story-explorer must require the current emotion-module artifact"
assert_grep '剧情/节奏\.md.*missing_primary_contract|missing_primary_contract.*剧情/节奏\.md' "$AGENT_REFS_DIR/benchmark-style-load.md" "story-explorer must require the current rhythm artifact"
assert_grep 'missing_primary_contract: true|missing_primary_contract": true' "$AGENT_REFS_DIR/benchmark-style-load.md" "story-explorer must emit missing_primary_contract for broken canonical artifacts"
assert_grep 'repair_action.*Stage 3|Stage 3.*repair_action|重跑 /story-long-analyze Stage 3' "$AGENT_REFS_DIR/benchmark-style-load.md" "story-explorer must provide a repair action instead of silent fallback"
# 对标召回流程只在 benchmark_style_load 时读，模板里只留指针；context_load 已无调用方并删除。
assert_grep 'agent-references/benchmark-style-load\.md' "$SKILL_DIR/references/templates/agents/story-explorer.md" "story-explorer must route benchmark_style_load to its agent reference"
assert_no_grep 'missing_primary_contract|context_load' "$SKILL_DIR/references/templates/agents/story-explorer.md" "story-explorer template must not inline the benchmark recall flow or the removed context_load"
# 交接只靠落盘文件：agent 不带跨任务的持久记忆（memory 还会隐性开 Write/Edit）。
for agent_template in "$SKILL_DIR"/references/templates/agents/*.md; do
  assert_no_grep '^memory:' "$agent_template" "agent templates must not enable persistent agent memory"
done
# 0.10 起「对标资料缺了怎么办」只在 benchmark-recall 定义（project-files 只留目录树与产物表）。
assert_grep 'missing_primary_contract' "$REPO_ROOT/skills/story-long-write/references/benchmark-recall.md" "story-long-write must not silently fallback for missing primary artifacts"
assert_grep '这章怎么走|情节安排（多线）|人物关系和出场顺序|结尾设定和钩子' "$SKILL_DIR/references/templates/agents/story-architect.md" "story-architect must output v13 chapter blueprint fields"
assert_grep '逻辑线|人物关系变化|行动成本（可无）/收益归属|结尾设定' "$SKILL_DIR/references/templates/agents/consistency-checker.md" "consistency-checker must consume current outline blueprint fields"
assert_grep '语气标点谱系' "$SKILL_DIR/references/templates/agents/narrative-writer.md" "narrative-writer must enforce v13 tone punctuation"
assert_grep '…….*禁刷屏|不用.*……|不使用.*……|不保留.*……|不残留.*……' "$SKILL_DIR/references/templates/agents/narrative-writer.md" "narrative-writer must guard ellipsis punctuation"
assert_grep '畸形破折号|——.*禁刷屏|不用.*——|不使用.*——|不保留.*——|不残留.*——' "$SKILL_DIR/references/templates/agents/narrative-writer.md" "narrative-writer must guard em-dash punctuation"
assert_grep '语气标点谱系' "$AGENT_REFS_DIR/format-and-structure.md" "agent references must include v13 tone punctuation format rules"
assert_grep '旁白禁连刷省略号|不在旁白连刷|不用.*……|不使用.*……|不保留.*……|不残留.*……' "$AGENT_REFS_DIR/format-and-structure.md" "agent references must guard ellipsis pause punctuation"
assert_grep '畸形破折号|避免刷屏|禁刷屏|不用.*——|不使用.*——' "$AGENT_REFS_DIR/format-and-structure.md" "agent references must guard em-dash punctuation"
# 去味方法合并为 deslop-guide.md（表达/用笔/故事三层）+ short-deslop.md（短篇覆盖矩阵）同源发布；
# 行为判据由方法与真实改稿测评检查，部署守卫只验可读取的接口与同源一致。
for deslop_method in deslop-guide short-deslop; do
  assert_grep "agent-references/$deslop_method\\.md" "$SKILL_DIR/references/templates/agents/narrative-writer.md" "narrative-writer must load the $deslop_method method"
  cmp -s "$AGENT_REFS_DIR/$deslop_method.md" "$REPO_ROOT/skills/story-deslop/references/$deslop_method.md" || fail "deployed deslop method is stale: $deslop_method"
done
assert_grep '表达层' "$AGENT_REFS_DIR/deslop-guide.md" "deslop-guide must cover expression layer"
assert_grep '用笔层' "$AGENT_REFS_DIR/deslop-guide.md" "deslop-guide must cover narrative-focus layer"
assert_grep '故事层' "$AGENT_REFS_DIR/deslop-guide.md" "deslop-guide must cover story-logic layer"
assert_no_grep 'anti-ai-writing\.md' "$SKILL_DIR/references/templates/agents/narrative-writer.md" "narrative-writer must not load the removed deslop guide"
assert_grep 'check-ai-patterns\.js --check' "$SKILL_DIR/references/templates/agents/narrative-writer.md" "narrative-writer must require detector rescan handoff"
assert_grep '裸调用.*不得自动进入正文写作|不得自动进入正文写作.*裸调用' "$REPO_ROOT/skills/story-long-write/SKILL.md" "story-long-write bare invocation must not auto-write prose"
assert_grep '不得把已有项目默认为日更 3 章|默认为日更 3 章' "$REPO_ROOT/skills/story-long-write/SKILL.md" "story-long-write must not default existing projects to daily 3 chapters on bare invocation"
assert_grep '默认停在细纲交付|最远停在细纲交付|默认停靠.*Phase 1→3' "$REPO_ROOT/skills/story-long-write/SKILL.md" "story-long-write opening flow must stop after outline by default"
assert_grep '单轮最多 3 章' "$REPO_ROOT/skills/story-long-write/references/flow-drafting.md" "daily workflow must bound batch size to 3 chapters"
assert_grep '写满即停' "$REPO_ROOT/skills/story-long-write/references/flow-drafting.md" "daily workflow must stop after bounded batch"
assert_grep '细纲边界|不得自造剧情' "$SKILL_DIR/references/templates/agents/narrative-writer.md" "narrative-writer must enforce the outline boundary"
# 锚在源模板；OpenCode/Codex 部署时由 generate-opencode-assets.mjs / generate-codex-agents.mjs 直接从源模板生成。
assert_grep '`under` 不补.*`over`.*`compress-once`' "$SKILL_DIR/references/templates/agents/narrative-writer.md" "narrative-writer must keep asymmetric wordcount handling"
assert_grep 'over 单次压缩.*净删.*不增语义' "$SKILL_DIR/references/templates/agents/narrative-writer.md" "narrative-writer must keep one-pass semantic-preserving compression"
assert_grep '推荐先 `/story-setup`|导入续写入口顺序|推荐顺序.*story-setup' "$REPO_ROOT/skills/story-import/SKILL.md" "story-import must answer setup-vs-import order before asking for source"
assert_grep '不重跑全书拆解.*直接重建追踪|只需重建 `追踪/`' "$REPO_ROOT/skills/story-import/SKILL.md" "story-import must rebuild legacy tracking without re-analyzing the book"
assert_grep '\.story/work/导入记录\.md' "$REPO_ROOT/skills/story-import/SKILL.md" "story-import must persist author decisions to the import record"
assert_grep '超过约 25K 字时脚本自动少排几章' "$REPO_ROOT/skills/story-import/references/outline-reverse.md" "story-import must reverse outlines in bounded batches"
echo "  OK TS10 version + behavior anchors"

# TS11 — Outline-before-prose write guard (BLOCKING PreToolUse hook)
guard_root="$TMP_DIR/outline-guard"
mkdir -p "$guard_root/book/正文" "$guard_root/book/大纲" "$guard_root/book/设定" \
         "$guard_root/short" "$guard_root/docs" \
         "$guard_root/impbook/正文" "$guard_root/拆文库/impbook" \
         "$guard_root/impshort" "$guard_root/拆文库/impshort"
setup_git_repo "$guard_root"
copy_hooks "$guard_root"
assert_file "$guard_root/.claude/hooks/run-story-hook.sh"

run_guard() {
  # $1 = file_path ; prints the hook exit code (0 allow, 2 block)
  local fp="$1" ec=0
  printf '{"tool_name":"Write","tool_input":{"file_path":"%s","content":"x"}}' "$fp" \
    | CLAUDE_PROJECT_DIR="$guard_root" bash "$guard_root/.claude/hooks/run-story-hook.sh" pre-tool-prose-guard >/dev/null 2>&1 || ec=$?
  printf '%s' "$ec"
}

run_bash_guard() {
  # $1 = Bash command ; prints the hook exit code (0 allow, 2 block)
  local command_text="$1" ec=0 payload
  payload="$(python3 - "$command_text" <<'PY'
import json, sys
print(json.dumps({"tool_name": "Bash", "tool_input": {"command": sys.argv[1]}}, ensure_ascii=False))
PY
)"
  printf '%s' "$payload" \
    | CLAUDE_PROJECT_DIR="$guard_root" bash "$guard_root/.claude/hooks/run-story-hook.sh" pre-tool-prose-guard >/dev/null 2>&1 || ec=$?
  printf '%s' "$ec"
}

# 长篇授权流：缺细纲拦截 / 有细纲放行 / 章号补零容忍
[ "$(run_guard 'book/正文/第1章_开端.md')" = "2" ] || fail "guard did not BLOCK long prose when 细纲 missing"
write_outline "$guard_root/book/大纲/细纲_第1章.md"
mkdir -p "$guard_root/book/追踪"
printf '{"schema_version":4,"state_revision":0,"last_committed_chapter":200}\n' > "$guard_root/book/追踪/_tracking-state.json"
printf '> 状态修订：0。\n' > "$guard_root/book/追踪/上下文.md"
[ "$(run_guard 'book/正文/第1章_开端.md')" = "0" ] || fail "guard wrongly blocked long prose when 细纲 present"
mv "$guard_root/book/追踪/_tracking-state.json" "$guard_root/book/追踪/_state.bak"
[ "$(run_guard 'book/正文/第1章_开端.md')" = "2" ] || fail "guard did not BLOCK long prose when tracking state missing"
printf '{corrupt-json\n' > "$guard_root/book/追踪/_tracking-state.json"
[ "$(run_guard 'book/正文/第1章_开端.md')" = "2" ] || fail "guard did not BLOCK long prose when tracking state is corrupt JSON"
mv "$guard_root/book/追踪/_state.bak" "$guard_root/book/追踪/_tracking-state.json"
[ "$(run_guard 'book/正文/第001章_开端.md')" = "0" ] || fail "guard did not tolerate chapter-number zero padding (第001章 vs 细纲_第1章)"
write_outline "$guard_root/book/大纲/细纲_第7章_惊变.md"
[ "$(run_guard 'book/正文/第7章_x.md')" = "0" ] || fail "guard did not tolerate title-suffixed 细纲 (细纲_第7章_惊变.md)"
# 软门禁验证：跳章首建 / 手改上下文修订号 / 上一章疑似毒句式均放行（exit 0）并输出非阻断提醒 JSON
printf '{"schema_version":4,"state_revision":1,"last_committed_chapter":1}\n' > "$guard_root/book/追踪/_tracking-state.json"
printf '> 状态修订：0。\n' > "$guard_root/book/追踪/上下文.md"
printf '# 第1章\n声音不大，却带着一股狠劲。他声音不高，却压住了整间屋子。\n' > "$guard_root/book/正文/第1章_旧.md"
write_outline "$guard_root/book/大纲/细纲_第2章.md"
soft_ec=0
soft_out="$(printf '{"tool_name":"Write","tool_input":{"file_path":"book/正文/第2章_新.md","content":"x"}}' \
  | CLAUDE_PROJECT_DIR="$guard_root" bash "$guard_root/.claude/hooks/run-story-hook.sh" pre-tool-prose-guard 2>/dev/null)" || soft_ec=$?
[ "$soft_ec" = "0" ] || fail "softened pre-write warnings must allow write (exit 0), got $soft_ec"
printf '%s' "$soft_out" | grep -q '写正文前软门禁提醒' || fail "softened pre-write warnings did not emit advisory JSON: $soft_out"
printf '%s' "$soft_out" | grep -q '疑似 AI 毒句式' || fail "prior-chapter toxic prose advisory missing: $soft_out"
printf '%s' "$soft_out" | grep -q '状态修订' || fail "manual context revision advisory missing: $soft_out"
printf '{"schema_version":4,"state_revision":0,"last_committed_chapter":200}\n' > "$guard_root/book/追踪/_tracking-state.json"
printf '> 状态修订：0。\n' > "$guard_root/book/追踪/上下文.md"
rm -f "$guard_root/book/正文/第1章_旧.md" "$guard_root/book/大纲/细纲_第2章.md"
# 短篇授权流：有 设定.md 信号 + 缺小节大纲 -> 拦截；补小节大纲 -> 放行
: > "$guard_root/short/设定.md"
[ "$(run_guard 'short/正文.md')" = "2" ] || fail "guard did not BLOCK short prose when 小节大纲.md missing"
: > "$guard_root/short/小节大纲.md"
[ "$(run_guard 'short/正文.md')" = "0" ] || fail "guard wrongly blocked short prose when 小节大纲.md present"
# 非作品文件 / 无短篇工程信号 -> 放行（宁可漏拦不可误伤）
[ "$(run_guard 'book/设定/角色.md')" = "0" ] || fail "guard wrongly blocked a non-prose file"
[ "$(run_guard 'docs/正文.md')" = "0" ] || fail "guard wrongly blocked a non-story 正文.md (no 设定.md signal)"
# 已存在正文 -> 放行（续写/改稿/去AI味）
: > "$guard_root/book/正文/第9章_x.md"
[ "$(run_guard 'book/正文/第9章_x.md')" = "0" ] || fail "guard wrongly blocked rewrite of an existing prose file"
# story-import 迁移流：存在 拆文库/{书名}/ 源 -> 正文先于大纲/小节大纲迁移，放行
[ "$(run_guard 'impbook/正文/第1章_x.md')" = "0" ] || fail "guard wrongly blocked story-import LONG prose migration (拆文库 source present)"
: > "$guard_root/impshort/设定.md"
[ "$(run_guard 'impshort/正文.md')" = "0" ] || fail "guard wrongly blocked story-import SHORT prose migration (拆文库 source present)"
# Bash 命令面：真正写正文才拦；只提及正文路径不得误伤。第8章无细纲，故写入应阻断。
if command -v node >/dev/null 2>&1; then
  [ "$(run_bash_guard 'cat draft.md > book/正文/第8章_x.md')" = "2" ] \
    || fail "Claude Bash write bypassed prose pre-guard"
  [ "$(run_bash_guard 'grep -n book/正文/第8章_x.md notes.md')" = "0" ] \
    || fail "Claude Bash read-only mention was wrongly blocked"
  pad_err="$(printf '{"tool_name":"Write","tool_input":{"file_path":"book/正文/第8章_x.md","content":"x"}}' \
    | CLAUDE_PROJECT_DIR="$guard_root" bash "$guard_root/.claude/hooks/run-story-hook.sh" pre-tool-prose-guard 2>&1 >/dev/null || true)"
  printf '%s' "$pad_err" | grep -q '细纲_第008章\.md' || fail "missing-outline block must name the zero-padded outline file: $pad_err"
  var_payload="$(python3 - <<'PY'
import json
print(json.dumps({"tool_name": "Bash", "tool_input": {"command": 'PROJ=$PWD/book; cat draft.md > "$PROJ/正文/第8章_x.md"'}}, ensure_ascii=False))
PY
)"
  var_ec=0
  var_err="$(printf '%s' "$var_payload" \
    | CLAUDE_PROJECT_DIR="$guard_root" bash "$guard_root/.claude/hooks/run-story-hook.sh" pre-tool-prose-guard 2>&1 >/dev/null)" || var_ec=$?
  [ "$var_ec" = "2" ] || fail "Claude Bash write behind an unexpanded shell variable must stay blocked"
  printf '%s' "$var_err" | grep -q '未展开的 shell 变量' || fail "shell-variable target block must say the path was not resolved: $var_err"

  write_outline "$guard_root/book/大纲/细纲_第8章.md"
  mkdir -p "$guard_root/nested/book/正文"
  cwd_payload="$(python3 - "$guard_root/nested" <<'PY'
import json, sys
print(json.dumps({"cwd": sys.argv[1], "tool_name": "Bash", "tool_input": {"command": "cat > book/正文/第8章_x.md"}}, ensure_ascii=False))
PY
)"
  cwd_ec=0
  printf '%s' "$cwd_payload" \
    | CLAUDE_PROJECT_DIR="$guard_root" bash "$guard_root/.claude/hooks/run-story-hook.sh" pre-tool-prose-guard >/dev/null 2>&1 || cwd_ec=$?
  [ "$cwd_ec" = "2" ] || fail "Claude Bash relative target ignored hook cwd"

  # 共享核损坏时保持 fail-open，但必须显式告警，不能把运行时错误伪装成“无写入目标”。
  cp "$guard_root/.claude/hooks/story_hook_core.js" "$guard_root/.claude/hooks/story_hook_core.js.bak"
  printf '%s\n' 'throw new Error("broken core fixture")' > "$guard_root/.claude/hooks/story_hook_core.js"
  broken_payload="$(python3 - <<'PY'
import json
print(json.dumps({"tool_name": "Bash", "tool_input": {"command": "cat > book/正文/第8章_x.md"}}, ensure_ascii=False))
PY
)"
  broken_ec=0
  broken_err="$(printf '%s' "$broken_payload" \
    | CLAUDE_PROJECT_DIR="$guard_root" bash "$guard_root/.claude/hooks/run-story-hook.sh" pre-tool-prose-guard 2>&1 >/dev/null)" || broken_ec=$?
  mv "$guard_root/.claude/hooks/story_hook_core.js.bak" "$guard_root/.claude/hooks/story_hook_core.js"
  [ "$broken_ec" = "0" ] || fail "broken Bash guard core must preserve documented fail-open behavior"
  printf '%s' "$broken_err" | grep -q '守卫解析失败' \
    || fail "broken Bash guard core was silently ignored: $broken_err"
fi
echo "  OK TS11 outline-before-prose guard"

# TS11b — 全宿主统一要求 Node.js 18+（见 2026-11-21-unify-hooks-single-node-core.md）：
# 缺 Node 时 run-story-hook.sh 显式告警后 fail-open（session-start 输出单行安装指引，
# pre-tool-prose-guard 写 stderr 告警并 exit 0）。
nonode_shim="$TMP_DIR/nonode-shim"
mkdir -p "$nonode_shim"
printf '#!/bin/sh\nexit 1\n' > "$nonode_shim/node"
chmod +x "$nonode_shim/node"
if ! PATH="$nonode_shim:$PATH" node -e "" >/dev/null 2>&1; then
  nonode_start="$(CLAUDE_PROJECT_DIR="$guard_root" PATH="$nonode_shim:$PATH" \
    bash "$guard_root/.claude/hooks/run-story-hook.sh" session-start 2>&1 || true)"
  echo "$nonode_start" | grep -q 'Node.js 18+' \
    || fail "session-start must emit a clear Node.js 18+ missing warning when node is unavailable: $nonode_start"
  nonode_ec=0
  nonode_err="$(printf '{"tool_name":"Write","tool_input":{"file_path":"book/正文/第123章_无纲.md","content":"x"}}' \
    | CLAUDE_PROJECT_DIR="$guard_root" PATH="$nonode_shim:$PATH" \
      bash "$guard_root/.claude/hooks/run-story-hook.sh" pre-tool-prose-guard 2>&1 >/dev/null)" || nonode_ec=$?
  [ "$nonode_ec" = "0" ] || fail "pre-tool-prose-guard must fail open when node is absent (got $nonode_ec)"
  echo "$nonode_err" | grep -q 'Node.js 18+' \
    || fail "pre-tool-prose-guard must warn on stderr when node is absent: $nonode_err"
  echo "  OK TS11b unified Node.js 18+ missing fail-open + warning"
else
  echo "  SKIP TS11b (假 node 垫片未能遮蔽真 node，跳过 no-node 回归)"
fi

# TS12 — Agents-pending-restart one-shot confirmation
restart_root="$TMP_DIR/restart-flag"
mkdir -p "$restart_root/.claude"
setup_git_repo "$restart_root"
copy_hooks "$restart_root"
copy_agent_refs "$restart_root"
write_sentinel "$restart_root"
touch "$restart_root/.claude/.agents-pending-restart"
# compact / clear 不是新会话：不能声称 agents 已重新加载，也不能吃掉标记
for restart_source in compact clear; do
  restart_out="$(printf '{"hook_event_name":"SessionStart","source":"%s"}' "$restart_source" \
    | run_from_nested "$restart_root" session-start || true)"
  if echo "$restart_out" | grep -q '现已注册可用'; then
    fail "session-start claimed agents reloaded on source=$restart_source"
  fi
  [ -f "$restart_root/.claude/.agents-pending-restart" ] || fail "session-start cleared the restart flag on source=$restart_source"
done
restart_out="$(printf '{"hook_event_name":"SessionStart","source":"startup"}' \
  | run_from_nested "$restart_root" session-start || true)"
echo "$restart_out" | grep -q '现已注册可用' || fail "session-start did not confirm agents registered after restart flag"
[ ! -f "$restart_root/.claude/.agents-pending-restart" ] || fail "session-start did not clear the one-shot .agents-pending-restart flag"
echo "  OK TS12 restart-flag confirmation"

echo ""
echo "OK: story-setup deployment checks passed"
