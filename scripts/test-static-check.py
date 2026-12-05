#!/usr/bin/env python3
"""Regression tests for the structured skill Markdown checker."""

from __future__ import annotations

import subprocess
import tempfile
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from _test_helpers import REPO_ROOT, run_python, write_files, write_text

CHECKER = REPO_ROOT / "scripts/lint-repo.py"
AGENT_CATALOG = {
    "skills/story-setup/references/templates/agents/helper.md": (
        "---\nname: helper\ndescription: helper\n---\n"
    ),
    "skills/story-setup/SKILL.md": (
        "---\nname: story-setup\ndescription: setup\n---\n# Setup\n"
        "Use `references/templates/agents/`.\n"
    ),
}


def demo_skill(body: str, *, name: str = "demo", desc: str = "Demo") -> str:
    return f"---\nname: {name}\ndescription: {desc}\n---\n# {desc.split()[0]}\n\n{body}"


def run_check(root: Path, only: str = "static") -> subprocess.CompletedProcess[str]:
    return run_python(CHECKER, "--only", only, "--root", root)


def run_case(
    files: dict[str, str],
    *,
    only: str = "static",
    with_catalog: bool = True,
    prefix: str = "story-static-",
) -> subprocess.CompletedProcess[str]:
    with tempfile.TemporaryDirectory(prefix=prefix) as tmp:
        root = Path(tmp)
        if with_catalog:
            write_files(root, AGENT_CATALOG)
        write_files(root, files)
        return run_check(root, only=only)


def test_valid_contract() -> None:
    result = run_case(
        {
            "skills/demo/SKILL.md": demo_skill(
                "Read [the guide](references/guide.md#details).\n\n"
                'Use `references/data/` and spawn `subagent_type: "helper"`.\n',
                desc="Demo skill",
            ),
            "skills/demo/references/guide.md": (
                "# Guide\n\n## Details\n\n"
                "Continue with [nested details](nested.md#nested-section).\n"
            ),
            "skills/demo/references/nested.md": "# Nested\n\n## Nested section\n",
            "skills/demo/references/data/schema.json": "{}\n",
        },
        prefix="story-static-valid-",
    )
    assert result.returncode == 0, result.stdout + result.stderr
    assert "Total: 2 | Pass: 2 | Fail: 0 | Warn: 0" in result.stdout


def test_structural_failures_are_not_hidden_by_prose() -> None:
    result = run_case(
        {
            "skills/broken/SKILL.md": (
                "---\nname: broken\n---\n# Broken\n\n"
                "This prose contains description: but frontmatter does not.\n\n"
                "[missing](references/missing.md)\n\n"
                "[bad anchor](references/guide.md#does-not-exist)\n\n"
                '`subagent_type: "ghost"`\n'
            ),
            "skills/broken/references/guide.md": (
                "# Guide\n\n## Real section\n\n详见 SKILL.md Phase 2。\n"
            ),
            "skills/broken/references/orphan.md": "# Orphan\n",
        },
        prefix="story-static-invalid-",
    )
    assert result.returncode == 1, result.stdout + result.stderr
    for code in (
        "frontmatter-description",
        "broken-link-path",
        "broken-link-anchor",
        "unknown-agent",
        "unlinked-skill-section",
        "dead-reference",
    ):
        assert f"[{code}]" in result.stdout, result.stdout


def test_local_paths_stay_in_skill_and_repository_scope() -> None:
    result = run_case(
        {
            "skills/demo/SKILL.md": demo_skill("Read [the guide](references/guide.md).\n"),
            "skills/demo/references/guide.md": (
                "# Guide\n\n"
                "A root-relative host path must not pass: [host](/etc/passwd).\n\n"
                "A traversal must fail: [escape](../../../../../../etc/passwd).\n\n"
                "A cross-skill link must fail: "
                "[other](../../other/references/output-contract.md).\n\n"
                "A bare path stays in this skill: `output-contract.md`.\n"
            ),
            "skills/other/SKILL.md": demo_skill(
                "Read `references/output-contract.md`.\n", name="other", desc="Other"
            ),
            "skills/other/references/output-contract.md": "# Other output contract\n",
        },
        prefix="story-static-path-scope-",
    )
    assert result.returncode == 1, result.stdout + result.stderr
    for code in (
        "broken-link-path",
        "local-path-outside-root",
        "cross-skill-reference",
        "broken-inline-path",
    ):
        assert f"[{code}]" in result.stdout, result.stdout


def test_markdown_links_do_not_use_fallback_locations() -> None:
    result = run_case(
        {
            "skills/demo/SKILL.md": demo_skill("Read [the guide](references/guide.md).\n"),
            "skills/demo/references/guide.md": "# Guide\n\n[wrong relative target](duplicate.md)\n",
            "skills/demo/duplicate.md": "# Same basename, wrong directory\n",
        },
        prefix="story-static-link-exact-",
    )
    assert result.returncode == 1, result.stdout + result.stderr
    assert "[broken-link-path]" in result.stdout, result.stdout
    assert "references/duplicate.md" in result.stdout, result.stdout


def test_fenced_examples_do_not_leak_into_validation() -> None:
    result = run_case(
        {
            "skills/demo/SKILL.md": demo_skill(
                "```markdown\n```python\n"
                "[example only](references/missing.md)\n"
                '`subagent_type: "ghost"`\n```\n'
            ),
        },
        prefix="story-static-fence-",
    )
    assert result.returncode == 0, result.stdout + result.stderr
    assert "[broken-link-path]" not in result.stdout, result.stdout
    assert "[unknown-agent]" not in result.stdout, result.stdout


def test_cjk_joined_globs_are_not_misread_as_emphasis_paths() -> None:
    result = run_case(
        {
            "skills/demo/SKILL.md": demo_skill(
                "批量读取 references/*.md与references/*.json，再汇总结果。\n"
            ),
            "skills/demo/references/example.md": "# Example\n",
            "skills/demo/references/example.json": "{}\n",
        },
        prefix="story-static-cjk-glob-",
    )
    assert result.returncode == 0, result.stdout + result.stderr
    assert "[broken-link-path]" not in result.stdout, result.stdout


def test_cjk_joined_globs_validate_every_named_path() -> None:
    result = run_case(
        {
            "skills/demo/SKILL.md": demo_skill(
                "批量读取 references/*.md与assets/missing/*.json，再汇总结果。\n"
            ),
            "skills/demo/references/example.md": "# Example\n",
        },
        prefix="story-static-cjk-missing-glob-",
    )
    assert result.returncode == 1, result.stdout + result.stderr
    assert "assets/missing/" in result.stdout, result.stdout
    assert "[broken-inline-path]" in result.stdout, result.stdout


def test_fullwidth_paren_agent_refs_are_validated() -> None:
    result = run_case(
        {
            "skills/demo/SKILL.md": demo_skill(
                "**Agent 1: helper**（subagent_type: helper）\n\n"
                "**Agent 2: phantom**（subagent_type: phantom）\n"
            ),
        },
        prefix="story-static-fullwidth-agent-",
    )
    assert result.returncode == 1, result.stdout + result.stderr
    assert "unknown subagent_type 'phantom'" in result.stdout, result.stdout
    assert "unknown subagent_type 'helper'" not in result.stdout, result.stdout
    assert result.stdout.count("[unknown-agent]") == 1, result.stdout


def test_cross_skill_paths_in_runtime_scripts_fail() -> None:
    result = run_case(
        {
            "skills/demo/SKILL.md": demo_skill("Read [the local guide](references/guide.md).\n"),
            "skills/demo/references/guide.md": (
                "# Guide\n\nRead [other][foreign].\n\n[foreign]: ../../story-setup/SKILL.md\n"
            ),
            "skills/demo/scripts/runner.js": (
                "// Never invoke story-setup/scripts/helper.py from this skill.\n"
            ),
            "skills/demo/scripts/runner.cmd": "@copy skills\\story-setup\\SKILL.md out.md\r\n",
        },
        prefix="story-static-cross-script-",
    )
    assert result.returncode == 1, result.stdout + result.stderr
    assert "[cross-skill-reference]" in result.stdout, result.stdout
    assert "scripts/runner.js:1" in result.stdout, result.stdout
    assert "scripts/runner.cmd:1" in result.stdout, result.stdout


def test_foundation_browser_cdp_reference_passes() -> None:
    result = run_case(
        {
            "skills/browser-cdp/SKILL.md": (
                "---\nname: browser-cdp\ndescription: Browser infrastructure\n---\n# Browser CDP\n"
            ),
            "skills/browser-cdp/scripts/setup-cdp-chrome.js": "console.log('setup');\n",
            "skills/demo/SKILL.md": demo_skill("Run `browser-cdp/scripts/setup-cdp-chrome.js` first.\n"),
        },
        prefix="story-static-foundation-",
    )
    assert result.returncode == 0, result.stdout + result.stderr
    assert "[cross-skill-reference]" not in result.stdout, result.stdout


def test_external_urls_are_not_cross_skill_paths() -> None:
    result = run_case(
        {
            "skills/demo/SKILL.md": demo_skill(
                "See [remote docs](https://example.test/repo/skills/story-setup/SKILL.md), "
                "[uppercase HTTPS](HTTPS://example.test/repo/skills/story-setup/SKILL.md), "
                "and [FTP](FTP://example.test/repo/skills/story-setup/SKILL.md).\n\n"
                "源码见 https://example.test/repo/skills/story-setup/references/agent-references/craft.md\n\n"
                "参考 <https://example.test/docs/references/guide.md> 的说明。\n\n"
                "命令 `curl https://example.test/docs/references/guide.md`，"
                "文档 `https://example.test/docs/guide.md`。\n"
            ),
            "skills/demo/scripts/runner.js": (
                "const docs = 'https://example.test/repo/story-setup/scripts/helper.js';\n"
            ),
        },
        prefix="story-static-external-url-",
    )
    assert result.returncode == 0, result.stdout + result.stderr
    assert "[cross-skill-reference]" not in result.stdout, result.stdout
    assert "[broken-inline-path]" not in result.stdout, result.stdout


def test_unlinked_section_covers_cjk_without_spaces() -> None:
    result = run_case(
        {
            "skills/demo/SKILL.md": demo_skill(
                "## 阶段二流程\n\nRead [the guide](references/guide.md).\n"
            ),
            "skills/demo/references/guide.md": (
                "# Guide\n\n详见SKILL.md的阶段二流程。\n\n"
                "榜单清单与 URL 见 SKILL.md「起点采集目标」表。\n"
            ),
        },
        prefix="story-static-unlinked-cjk-",
    )
    assert result.returncode == 1, result.stdout + result.stderr
    assert "[unlinked-skill-section]" in result.stdout, result.stdout
    assert "详见SKILL.md的阶段二流程" in result.stdout, result.stdout
    # 括号里原样引用标题不是模糊猜测，不在本规则范围内
    assert "起点采集目标" not in result.stdout, result.stdout
    assert result.stdout.count("[unlinked-skill-section]") == 1, result.stdout


def test_templates_and_web_assets_are_scanned_for_cross_skill_paths() -> None:
    result = run_case(
        {
            "skills/demo/SKILL.md": demo_skill(
                "Deploy `references/CLAUDE.md.tmpl` and `assets/index.html`, "
                "patch with `references/opencode.json.patch`, style with `assets/styles.css`.\n"
            ),
            "skills/demo/references/CLAUDE.md.tmpl": (
                "# 项目约定\n\n必读：story-setup/references/agent-references/craft.md。\n"
            ),
            "skills/demo/references/opencode.json.patch": (
                '+  "instructions": "story-setup/references/generic/AGENTS.md.tmpl"\n'
            ),
            "skills/demo/assets/index.html": (
                "<!-- see story-setup/references/templates/agents/helper.md -->\n"
            ),
            "skills/demo/assets/styles.css": "/* derived from story-setup/assets/base.css */\n",
        },
        prefix="story-static-asset-scan-",
    )
    assert result.returncode == 1, result.stdout + result.stderr
    for asset in (
        "references/CLAUDE.md.tmpl:3",
        "references/opencode.json.patch:1",
        "assets/index.html:1",
        "assets/styles.css:1",
    ):
        assert f"[cross-skill-reference] skills/demo/{asset}" in result.stdout, result.stdout


def test_emphasized_paths_are_still_existence_checked() -> None:
    result = run_case(
        {
            "skills/demo/SKILL.md": demo_skill(
                "参见 **references/definitely-missing.md** 获取细节。\n\n"
                "题材卡在 references/cards/*.md 与 references/data/*.json 里，按需加载。\n\n"
                "Read [the guide](references/guide.md).\n"
            ),
            "skills/demo/references/guide.md": "# Guide\n",
            "skills/demo/references/cards/都市.md": "# 都市\n",
            "skills/demo/references/data/rules.json": "{}\n",
        },
        prefix="story-static-emphasis-",
    )
    assert result.returncode == 1, result.stdout + result.stderr
    assert "[broken-inline-path] skills/demo/SKILL.md:7" in result.stdout, result.stdout
    assert "references/definitely-missing.md" in result.stdout, result.stdout
    # 真通配符仍按父目录校验，不能因为剥强调符而被截断成断链
    assert result.stdout.count("[broken-inline-path]") == 1, result.stdout
    assert "[broken-inline-path] skills/demo/SKILL.md:9" not in result.stdout, result.stdout


def test_wildcard_mentions_do_not_hide_dead_references() -> None:
    result = run_case(
        {
            "skills/demo/SKILL.md": demo_skill(
                "只读取本 Skill 的 `demo/references/*`，不要跨 skill。\n\n"
                "Read [the guide](references/guide.md).\n"
            ),
            "skills/demo/references/guide.md": "# Guide\n",
            "skills/demo/references/orphan.md": "# Orphan\n",
            "skills/demo/references/nested/deep-orphan.md": "# Deep orphan\n",
        },
        prefix="story-static-wildcard-reach-",
    )
    assert result.returncode == 0, result.stdout + result.stderr
    assert "[dead-reference] skills/demo/references/orphan.md" in result.stdout, result.stdout
    assert "[dead-reference] skills/demo/references/nested/deep-orphan.md" in result.stdout, result.stdout
    assert "[dead-reference] skills/demo/references/guide.md" not in result.stdout, result.stdout


def test_brace_enumerations_name_each_file() -> None:
    result = run_case(
        {
            "skills/demo/SKILL.md": demo_skill(
                "平台 rubric：`references/rubrics/{fanqie,qidian,zhihu}.md`\n"
            ),
            "skills/demo/references/rubrics/fanqie.md": "# fanqie\n",
            "skills/demo/references/rubrics/qidian.md": "# qidian\n",
            "skills/demo/references/rubrics/orphan.md": "# orphan\n",
        },
        prefix="story-static-brace-enum-",
    )
    assert result.returncode == 1, result.stdout + result.stderr
    # 点名枚举展开成逐个路径：缺失成员是断链，命中成员算已引用，未点名的仍是死引用
    assert "references/rubrics/zhihu.md" in result.stdout, result.stdout
    assert "[broken-inline-path]" in result.stdout, result.stdout
    assert "[dead-reference] skills/demo/references/rubrics/orphan.md" in result.stdout, result.stdout
    for reached in ("fanqie.md", "qidian.md"):
        assert f"[dead-reference] skills/demo/references/rubrics/{reached}" not in result.stdout, result.stdout


def test_dotted_workflow_label_guard() -> None:
    with tempfile.TemporaryDirectory(prefix="story-static-numbering-") as tmp:
        root = Path(tmp)
        write_text(
            root / "skills/demo/SKILL.md",
            demo_skill(
                "### Step 1\n\n### Step 2\n\n"
                "```md\n### Step 1.5 (example inside code fence is ignored)\n```\n"
            ),
        )
        ok = run_check(root, only="numbering")
        assert ok.returncode == 0, ok.stdout + ok.stderr

        write_text(
            root / "skills/demo/references/flow.md",
            "# Flow\n\n### Step 1.5：插入步骤\n\nPhase 2.1 and Stage 0.5\n",
        )
        bad = run_check(root, only="numbering")
        assert bad.returncode == 1, bad.stdout + bad.stderr
        assert "Step 1.5" in bad.stdout and "Phase 2.1" in bad.stdout and "Stage 0.5" in bad.stdout


def main() -> None:
    test_valid_contract()
    test_structural_failures_are_not_hidden_by_prose()
    test_local_paths_stay_in_skill_and_repository_scope()
    test_markdown_links_do_not_use_fallback_locations()
    test_fenced_examples_do_not_leak_into_validation()
    test_fullwidth_paren_agent_refs_are_validated()
    test_cross_skill_paths_in_runtime_scripts_fail()
    test_foundation_browser_cdp_reference_passes()
    test_external_urls_are_not_cross_skill_paths()
    test_unlinked_section_covers_cjk_without_spaces()
    test_templates_and_web_assets_are_scanned_for_cross_skill_paths()
    test_emphasized_paths_are_still_existence_checked()
    test_cjk_joined_globs_are_not_misread_as_emphasis_paths()
    test_cjk_joined_globs_validate_every_named_path()
    test_wildcard_mentions_do_not_hide_dead_references()
    test_brace_enumerations_name_each_file()
    test_dotted_workflow_label_guard()
    print("PASS: structured static-check & numbering regression")


if __name__ == "__main__":
    main()
