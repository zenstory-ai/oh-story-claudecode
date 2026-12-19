#!/usr/bin/env python3
"""公开 CLI 回归：取段闭包、存量卷纲、组装与召回降档。"""
import json
import re
import sys
from pathlib import Path
import shutil
import tempfile
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parent))
from _test_helpers import (
    LONG_WRITE_SCRIPTS as SCRIPTS,
    NODE,
    REPO_ROOT as ROOT,
    SHORT_WRITE_SCRIPTS,
    default_context_md,
    make_memory_pref,
    make_memory_remember,
    make_memory_tx,
    make_short_meta,
    node_eval,
    read_text,
    run_node,
    write_files,
    write_json,
    write_text,
)


def template_block(text, tag):
    return node_eval(
        'const fs=require("fs");const m=require(process.argv[1]);'
        'process.stdout.write(m.templateBlock(fs.readFileSync(0,"utf8"),process.argv[2]));',
        SCRIPTS / 'build_architect_brief.js', tag, input_text=text,
    ).stdout


class PipelineTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(prefix='writer-pipeline-')
        self.addCleanup(self.tmp.cleanup)
        self.book = Path(self.tmp.name) / '雾港 来信'
        self.outline = self.put('大纲/细纲_第001章.md', '### 第 1 章：一封信\n- 单元ID/位置：L1-01；第1拍\n- 目标情绪：犹疑→决定替朋友保管信件\n')
        self.volume = self.put('大纲/卷纲_第一卷.md', self.volume_text())
        self.put('追踪/上下文.md', default_context_md())
        self.put('设定/文风.md', '# 文风\n' + '以对话与选择推进，保留必要的直接心理描述。\n' * 15)
        self.put('设定/题材正文提示卡.md', '# 关系\n保留人物各自的诉求，以具体选择推进关系。')

    def put(self, name, body):
        return write_text(self.book / name, body)

    def call(self, script, *args, env=None):
        return run_node(SCRIPTS / script, *args, cwd=self.tmp.name, env=env)

    def view(self, *args):
        return self.call('outline_view.js', *args, self.volume)

    def build(self, chapter=1, *extra):
        return self.call('build_writer_prompt.js', '--project', self.book, '--chapter', chapter, *extra)

    def brief(self, task, *extra):
        res = self.call('build_architect_brief.js', '--project', self.book, '--task', task, *extra)
        self.assertEqual(res.returncode, 0, res.stderr)
        info = json.loads(res.stdout)
        return info, read_text(Path(info['brief']))

    def commit_memory_batches(self, tx_prefix, batches):
        self.put('.story-deployed', 'agents_version: 34\n')
        self.assertEqual(self.call('author_memory_commit.js', 'init', '--workspace', self.book).returncode, 0)
        memory_input = Path(self.tmp.name) / 'memory.json'
        for revision, batch in enumerate(batches):
            write_json(memory_input, make_memory_tx(f'{tx_prefix}-{revision}', revision, batch))
            committed = self.call('author_memory_commit.js', 'commit', '--workspace', self.book, '--input', memory_input)
            self.assertEqual(committed.returncode, 0, committed.stdout + committed.stderr)

    def volume_text(self, unit='L1-01'):
        return f'''# 第一卷
卷首约束：不能打开信。
## 卷契约
> 作用域：卷级常任
信件内容本卷不揭示。
### 剧情单元 {unit}
> 作用域：单元级 {unit}
- 章节范围：第1-3章
- 单元情绪引擎：犹疑→朋友托付→决定保管
- 单元节拍/章功能分配：第1章接信，第2章质疑，第3章保管
### 剧情单元 L1-010
> 作用域：单元级 L1-010
不能串卡
'''

    def test_arc_rows_sliced_in_template_form(self):
        # 卷纲模板的情绪弧线首列写「第{N}章」：按单元取段时同样只留本单元的行
        text = self.volume_text() + ('## 情绪弧线\n> 作用域：卷级常任\n| 章 | 定位 |\n|---|---|\n'
                                     '| 第1章 | 高压 |\n| 第3章 | 推进 |\n| 第5章 | 低压 |\n| 7 | 关系 |\n')
        self.volume.write_text(text, encoding='utf-8')
        out = self.view('--unit', 'L1-01').stdout
        self.assertIn('| 第1章 | 高压 |', out)
        self.assertIn('| 第3章 | 推进 |', out)
        self.assertNotIn('第5章', out)
        self.assertNotIn('| 7 |', out)

    def test_declared_ids_and_closure(self):
        for unit in ['L1-01', 'D2-03', 'U03']:
            with self.subTest(unit=unit):
                self.volume.write_text(self.volume_text(unit), encoding='utf-8')
                result = self.view('--unit', unit)
                self.assertEqual(result.returncode, 0, result.stderr)
                self.assertIn('卷首约束', result.stdout)
                self.assertIn('本卷不揭示', result.stdout)
                self.assertNotIn('不能串卡', result.stdout)
                self.assertEqual(self.view('--check', '--strict').returncode, 0)

    def test_default_view_is_the_writing_closure(self):
        result = self.view('--unit', 'L1-01')
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn('本卷不揭示', result.stdout)
        self.assertNotIn('不能串卡', result.stdout)

    def test_legacy_unit_field(self):
        self.volume.write_text('## 第一单元\n- **单元ID**：L1-01\n旧约束', encoding='utf-8')
        result = self.view('--unit', 'L1-01')
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn('旧约束', result.stdout)

    def test_missing_unit_is_error(self):
        self.assertEqual(self.view('--unit', 'L1-02').returncode, 1)

    def test_legacy_contract_is_conservative(self):
        self.volume.write_text('# 卷纲\n## 卷契约\n终局真相不能揭示\n### 剧情单元 L1-01\n旧卡', encoding='utf-8')
        for mode in [('--contract',), ('--unit', 'L1-01')]:
            result = self.view(*mode)
            self.assertEqual(result.returncode, 0, result.stderr)
            self.assertIn('终局真相不能揭示', result.stdout)
            self.assertIn('没标全卷或单元编号', result.stderr)
        self.assertEqual(self.view('--check').returncode, 0)
        self.assertEqual(self.view('--check', '--strict').returncode, 1)

    def test_invalid_scope_does_not_silently_drop(self):
        self.volume.write_text('## 卷契约\n> 作用域：卷级常任错误\n不能丢失', encoding='utf-8')
        self.assertEqual(self.view('--contract').returncode, 1)

    def test_history_for_sections_and_rows(self):
        text = self.volume_text() + '\n#### 老裁定\n> 作用域：单元级 L1-01｜状态：已退役\n旧口径\n'
        text += '\n## 常任补充\n> 作用域：卷级常任\n- ⊘ 旧行\n'
        self.volume.write_text(text, encoding='utf-8')
        current = self.view('--unit', 'L1-01').stdout
        for old in ['旧口径', '旧行']:
            self.assertNotIn(old, current)
        history = self.view('--unit', 'L1-01', '--history').stdout
        for old in ['旧口径', '旧行']:
            self.assertIn(old, history)

    def test_fenced_example_not_a_section_and_blank_scope(self):
        text = self.volume_text().replace('## 卷契约\n', '## 卷契约\n\n\n\n')
        text += '\n```md\n## 假章节\n> 作用域：单元级 L9-99\n```\n'
        self.volume.write_text(text, encoding='utf-8')
        self.assertEqual(self.view('--check', '--strict').returncode, 0)
        self.assertEqual(self.view('--unit', 'L9-99').returncode, 1)

    def test_builder_native_path_and_downgrade(self):
        out = self.book / 'prompt.txt'
        result = self.call('build_writer_prompt.js', '--project', self.book, '--chapter', 1, '--out', out)
        self.assertEqual(result.returncode, 0, result.stderr)
        prompt = out.read_text(encoding='utf-8')
        self.assertIn(str((self.book / '正文/第001章_一封信.md').resolve()), prompt)
        self.assertIn('第1章接信', prompt)
        self.assertNotIn('不能串卡', prompt)
        self.assertIn('召回降档：成立', result.stdout)
        self.assertNotIn('以上是 prompt 正文', prompt)

    def test_builder_injects_author_memory_query(self):
        result = self.build()
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn('作者偏好（作者记下的写作习惯', result.stdout)
        self.assertIn('作者记忆：无相关 active 条目', result.stdout)
        self.put('.story-deployed', 'agents_version: 34\n')
        self.remember(self.book, '对话一律用直角引号', quote='对话一律用「」', event_id='e1')
        result = self.build()
        self.assertIn('- 对话一律用直角引号（AP001）', result.stdout)
        self.assertIn('作者记忆：已注入 1 条', result.stdout)

    def test_builder_reports_missed_author_memory_in_author_words(self):
        # 超编时装不下的条目不能悄悄略过：注入块只放写手读到的那几行（计满 2KB），
        # 核对报告点名全部漏项（不再只数前 20 个编号），并拼好章末对作者说的原话。
        operations = [
            {'action': 'remember', 'preference': make_memory_pref(
                f'习惯{n:02d}：' + '写' * 36, f'第{n}条习惯', importance='medium', source_ref='test', reason='作者明确要求',
            )}
            for n in range(1, 41)
        ]
        self.commit_memory_batches('flood', (operations[:32], operations[32:]))  # 一份事务最多 32 条
        out = self.book / 'prompt.txt'
        result = self.build(1, '--out', out)
        self.assertEqual(result.returncode, 0, result.stderr)
        prompt = read_text(out)
        injected = [line for line in prompt.splitlines() if line.startswith('- 习惯')]
        self.assertEqual(len(injected), 15)  # 每行 133 字节，2048 装 15 条；旧口径按 JSON 外壳只装 8 条
        self.assertEqual(sum(len((line + '\n').encode('utf-8')) for line in injected) <= 2048, True)
        # 同重要度按最近更新排：第二批（AP033-040）先装，第一批装到 AP007 为止
        self.assertNotIn('习惯08：', prompt)
        self.assertNotIn('没带上', prompt)  # 给作者的话只在核对报告里，不进写手 prompt
        report = result.stdout.split('以下不进 prompt', 1)[1]
        self.assertIn('这章没带上 25 条（AP008、', report)
        self.assertIn('AP032）', report)
        self.assertIn('你记下的写作习惯这章有 25 条没带上：「习惯08：写写写写写写写写写…」', report)
        self.assertIn('「习惯15：写写写写写写写写写…」等；说「整理作者记忆」可以合并相近的、调低不常用的。', report)

    def _mem_op(self, assertion, importance, level='global', value=None):
        return {'action': 'remember', 'preference': make_memory_pref(
            assertion, importance=importance, scope_level=level, scope_value=value, source_ref='test', reason='作者明确要求',
        )}

    def test_builder_merges_multi_genre_misses_by_importance(self):
        # 本书两个题材各查一次再合并：某次漏、另一次带上的不算没带上；两次都带上的只注入一遍；
        # 合并后的漏项按重要度排，后一次查询才漏的 high 习惯排在前一次漏的 low 习惯前面；不到 8 条不加「等」。
        self.put('设定/题材定位.md', '# 题材定位\n- 题材类型：都市 · 悬疑\n- 记忆题材范围：都市、悬疑\n')
        first = ([self._mem_op(f'全局低{n:02d}：' + '写' * 35, 'low') for n in range(1, 11)]  # AP001-010
                 + [self._mem_op('全局高：短句推进', 'high')]  # AP011
                 + [self._mem_op(f'悬疑高{n:02d}：' + '写' * 35, 'high', 'genre', '悬疑') for n in range(1, 9)])  # AP012-019
        second = [self._mem_op(f'都市高{n:02d}：' + '写' * 35, 'high', 'genre', '都市') for n in range(1, 17)]  # AP020-035
        self.commit_memory_batches('genres', (first, second))
        out = self.book / 'prompt.txt'
        result = self.build(1, '--out', out)
        self.assertEqual(result.returncode, 0, result.stderr)
        prompt = read_text(out)
        self.assertEqual(prompt.count('- 全局高：短句推进（AP011）'), 1)  # 两次查询都带上，只注入一遍
        self.assertIn('- 全局低07：', prompt)  # 悬疑那次带上、都市那次漏掉：算带上了
        report = result.stdout.split('以下不进 prompt', 1)[1]
        self.assertIn('这章没带上 4 条（AP035、AP008、AP009、AP010）', report)
        self.assertIn('你记下的写作习惯这章有 4 条没带上：「都市高16：写写写写写写写写…」「全局低08：', report)
        self.assertIn('「全局低10：写写写写写写写写…」；说「整理作者记忆」', report)  # 不到 8 条不加「等」

    def test_builder_keeps_misses_from_earlier_genre_query(self):
        # 只有前一次查询才漏的本题材习惯，合并时不能被后一次查询的结果冲掉；
        # 前一次挤掉、后一次带上的全局习惯不算没带上。
        self.put('设定/题材定位.md', '# 题材定位\n- 题材类型：都市 · 悬疑\n- 记忆题材范围：都市、悬疑\n')
        first = ([self._mem_op(f'全局低{n:02d}', 'low') for n in range(1, 5)]  # AP001-004，每行 25 字节
                 + [self._mem_op('全局高', 'high')]  # AP005
                 + [self._mem_op(f'悬疑高{n:02d}：' + '写' * 35, 'high', 'genre', '悬疑') for n in range(1, 17)])  # AP006-021
        second = [self._mem_op(f'都市高{n:02d}：' + '写' * 35, 'high', 'genre', '都市') for n in range(1, 6)]  # AP022-026
        self.commit_memory_batches('early', (first, second))
        result = self.build()
        self.assertEqual(result.returncode, 0, result.stderr)
        report = result.stdout.split('以下不进 prompt', 1)[1]
        # 悬疑那次漏 AP021 与 AP002-004；都市那次全装下，AP002-004 算带上了
        self.assertIn('这章没带上 1 条（AP021）', report)
        self.assertIn('- 全局低04（AP004）', result.stdout)

    def remember(self, workspace, assertion, *, book_root=None, level='global', value=None, quote=None, event_id=None):
        pref = make_memory_pref(assertion, quote, scope_level=level, scope_value=value, source_ref='test', reason='作者明确要求')
        memory_input = write_json(Path(self.tmp.name) / 'memory.json', make_memory_remember(event_id or f'm-{assertion}', pref))
        args = ['record', '--workspace', workspace, '--input', memory_input]
        if book_root is not None:
            args += ['--book-root', book_root]
        recorded = self.call('author_memory_commit.js', *args)
        self.assertEqual(recorded.returncode, 0, recorded.stdout + recorded.stderr)

    def move_book(self, *parts):
        target = Path(self.tmp.name).joinpath(*parts)
        target.parent.mkdir(parents=True, exist_ok=True)
        shutil.move(str(self.book), str(target))
        self.book = target
        return target

    def memory_files(self, root):
        return sorted(str(p.relative_to(root)) for p in root.rglob('*') if '作者记忆' in str(p))

    def test_builder_finds_workspace_without_deploy_marker(self):
        # DSH 等宿主不写 .story-deployed：按 长篇/ 上一层、.active-book、拆文库/ 或项目级记忆认出工作区，
        # 全局条目（项目级）与本书条目都要代查进来，不能退回主会话手查。
        cases = [
            ('长篇下的书', ('多书甲', '长篇', '雾港 来信'), None),
            ('有 .active-book', ('多书乙', '雾港 来信'), '.active-book'),
            ('有拆文库', ('多书丙', '雾港 来信'), '拆文库'),
        ]
        for name, parts, marker in cases:
            with self.subTest(layout=name):
                book = self.move_book(*parts)
                workspace = Path(self.tmp.name) / parts[0]
                if marker == '.active-book':
                    (workspace / marker).write_text('雾港 来信\n', encoding='utf-8')
                elif marker:
                    (workspace / marker).mkdir()
                # 先只有本书条目：工作区根还没有项目级记忆，只能靠 长篇/、.active-book、拆文库/ 认出来
                self.remember(workspace, f'{name}：本书条目', book_root=book, level='book', value='雾港 来信')
                result = self.build()
                self.assertEqual(result.returncode, 0, result.stderr)
                self.assertIn(f'- {name}：本书条目（BP', result.stdout)
                self.assertNotIn('脚本查询失败', result.stdout)
                self.remember(workspace, f'{name}：全局条目')
                result = self.build()
                self.assertIn(f'- {name}：全局条目（AP', result.stdout)
                self.assertIn(f'- {name}：本书条目（BP', result.stdout)

    def test_builder_single_book_layout_without_deploy_marker(self):
        # DSH 常用的单书布局：书根就是工作区，项目级与书级（书级/）两份记忆都在书目录下。
        # 外层目录恰好有 拆文库/ 也不改认：项目级记忆所在的最近一层就是工作区。
        self.move_book('外层', '雾港 来信')
        (Path(self.tmp.name) / '外层' / '拆文库').mkdir()
        # 先只有书级记忆（住在 书级/）：同样认书目录，否则本书条目会去外层找而丢失。
        self.remember(self.book, '单书：本书条目', book_root=self.book, level='book', value='雾港 来信')
        result = self.build()
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn('- 单书：本书条目（BP001）', result.stdout)
        self.remember(self.book, '单书：全局条目')
        result = self.build()
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn('- 单书：全局条目（AP001）', result.stdout)
        self.assertIn('- 单书：本书条目（BP001）', result.stdout)

    def test_builder_never_takes_book_under_long_dir_as_workspace(self):
        # 长篇/ 下的书目录永远不当工作区：哪怕书的记忆目录里多了个 书级/（比如旧版误挪留下的空目录），
        # 也要先按上一层叫 长篇 认出工作区，不能当成单书布局去查（作者记忆工具会直接报错）。
        book = self.move_book('多书丁', '长篇', '雾港 来信')
        workspace = book.parent.parent
        self.remember(workspace, '长篇优先：本书条目', book_root=book, level='book', value='雾港 来信')
        (book / '.story' / '作者记忆' / '书级').mkdir()
        result = self.build()
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn('- 长篇优先：本书条目（BP001）', result.stdout)
        self.assertNotIn('脚本查询失败', result.stdout)

    def test_builder_never_takes_home_as_workspace(self):
        # 主目录本身不当工作区：主目录里误放的 .active-book 不能把书认到主目录去。
        book = self.move_book('假主目录', '雾港 来信')
        home = book.parent
        (home / '.active-book').write_text('雾港 来信\n', encoding='utf-8')
        self.remember(home, '主目录：本书条目', book_root=book, level='book', value='雾港 来信')
        result = self.call('build_writer_prompt.js', '--project', self.book, '--chapter', 1,
                           env={'HOME': str(home), 'USERPROFILE': str(home)})
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn('认不出创作工作区', result.stdout)

    def test_builder_does_not_guess_workspace_over_book_memory(self):
        # 书直接放在没有任何迹象的工作区下、只有书级记忆：拿书目录当工作区去查会被当成单书布局的旧版记忆
        # 「归位」进 书级/，此后用正确工作区查询全部报错。认不出就不代查、零写入，交主会话定工作区。
        book = self.move_book('无迹象工作区', '雾港 来信')
        workspace = book.parent
        self.remember(workspace, '无迹象：本书条目', book_root=book, level='book', value='雾港 来信')
        before = self.memory_files(workspace)
        result = self.build()
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn('认不出创作工作区', result.stdout)
        self.assertEqual(self.memory_files(workspace), before, '代查不得挪动书级记忆')
        query = self.call('author_memory_commit.js', 'query', '--workspace', workspace, '--book-root', book,
                          '--kind', 'prose_style')
        self.assertEqual(query.returncode, 0, query.stdout + query.stderr)
        self.assertEqual(json.loads(query.stdout)['lines'], ['- 无迹象：本书条目（BP001）'])

    def test_builder_queries_scoped_author_memory(self):
        self.put('.story-deployed', 'agents_version: 34\n')
        self.put('设定/题材定位.md', '# 题材定位\n- 题材类型：都市 · 悬疑（无言情线）\n')
        for n, (level, value, assertion) in enumerate([
                ('genre', '悬疑', '悬疑线索先埋后揭'), ('workflow', '长篇', '长篇每章结尾留钩子'),
                ('genre', '仙侠', '仙侠用古风称谓'), ('workflow', '交稿', '交稿前先报字数'),
                ('genre', '言情', '言情线慢热')], 1):
            self.remember(self.book, assertion, level=level, value=value, event_id=f's{n}')
        result = self.build()
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertNotIn('悬疑线索先埋后揭', result.stdout)
        self.assertIn('长篇每章结尾留钩子', result.stdout)
        # 只有主会话明示的题材范围可代查。叙述中的题材名及否定语境都不算授权。
        self.put('设定/题材定位.md', '- 题材类型：仙侠 / 言情\n- 记忆题材范围：悬疑\n')
        result = self.build()
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn('悬疑线索先埋后揭', result.stdout)
        self.assertIn('长篇每章结尾留钩子', result.stdout)
        self.assertNotIn('仙侠用古风称谓', result.stdout)
        # 判断不了的限定取值不静默丢弃，留给主会话。
        self.assertNotIn('言情线慢热', result.stdout)  # 「无言情线」不是言情题材
        self.assertIn('另有限定范围的作者记忆未代查（题材：仙侠、言情；流程：交稿）', result.stdout)

    def test_builder_injects_author_decided_with_a_cap(self):
        # 定方向落盘的书级决定（偏好、红线）写章时要能看到：脚本注入「作者已定」，超长截断并指回原文。
        self.put('设定/题材定位.md', '# 题材定位\n## 基本信息\n- 题材类型：都市\n## 作者已定\n'
                 '- {作者在对话里定下的方向}\n- 不写感情线，主角全程单身\n- 否掉：重生开局（作者嫌老套）\n'
                 '## 读者契约\n- 核心读者承诺：不注入这一节\n')
        result = self.build()
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn('——— 作者已定（本书的决定', result.stdout)
        self.assertIn('- 不写感情线，主角全程单身', result.stdout)
        self.assertNotIn('{作者在对话里定下的方向}', result.stdout)
        self.assertNotIn('不注入这一节', result.stdout)
        self.assertIn('作者已定：已注入', result.stdout)
        self.put('设定/题材定位.md', '## 作者已定\n' + ''.join(f'- 第{i}条红线：' + '禁' * 40 + '\n' for i in range(30)))
        long = self.build()
        self.assertIn('超过 600 字已截断', long.stdout)
        self.assertIn('第0条红线', long.stdout)
        self.assertNotIn('第29条红线', long.stdout)
        self.put('设定/题材定位.md', '# 题材定位\n- 题材类型：都市\n')
        self.assertIn('作者已定：题材定位里没有或为空，未注入', self.build().stdout)

    def test_writer_uses_only_agent_selected_cards_in_order(self):
        (self.book / '设定/题材正文提示卡.md').unlink()
        self.put('设定/题材定位.md', '# 题材定位\n- 题材类型：都市日常 · 豪门总裁\n- 题材参考包：都市日常神豪\n- 辅题材包：豪门虐恋追妻\n')
        result = self.build()
        self.assertEqual(result.returncode, 0, result.stderr)
        cards = SCRIPTS.parent / 'references' / 'genre-styles'
        prompt_body, report_body = result.stdout.split('以下不进 prompt', 1)
        # prompt 正文给写手用已部署 agent-references/genre-styles/ 路径，不得泄漏跨 skill 源码路径；
        # 核对报告保留已解析源路径供主会话诊断。
        self.assertIn('主流派包：agent-references/genre-styles/都市日常神豪.md（置信度 high）', prompt_body)
        self.assertIn('辅流派包：agent-references/genre-styles/豪门虐恋追妻.md（置信度 high）', prompt_body)
        self.assertNotIn('story-long-write/references/genre-styles', prompt_body)
        self.assertIn(f"主题材 {cards / '都市日常神豪.md'}（置信度 high）；辅题材 {cards / '豪门虐恋追妻.md'}", report_body)
        self.assertIn('召回降档：成立', result.stdout)
        self.assertNotIn('题材正文提示卡（genre_prose_card', result.stdout)
        self.assertIn('——— 语感锚点切片', result.stdout)

    def test_no_pack_selection_from_synopsis_aliases_or_examples(self):
        missing, unknown = '没有填「题材参考包」', '不是现有的长篇流派包'
        for extra, why in (('', missing), ('- 题材参考包：末世', unknown), ('- 题材参考包：../悬疑灵异', unknown),
                           ('- **题材参考包**：年代种田经商', unknown), ('- 题材参考包：[待补充]', missing),
                           ('- 辅题材包：双男主', missing), ('- 题材参考包：悬疑灵异\n- 题材参考包：双男主', '写了 2 处「题材参考包」'),
                           ('<!-- - 题材参考包：双男主 -->', missing), ('```md\n- 题材参考包：双男主\n```', missing)):
            with self.subTest(extra=extra):
                self.put('设定/题材定位.md', f'- 题材类型：女频末世天灾囤货\n- 目标读者：女频\n{extra}\n')
                result = self.build()
                out = result.stdout
                # 没带上流派包照常出任务包（留空槽），但 stderr 要说清原因和去哪查包名。
                self.assertEqual(result.returncode, 0, result.stderr)
                self.assertIn('警告：本章任务包没有带流派包', result.stderr)
                self.assertIn(why, result.stderr)
                self.assertIn('genre-styles', result.stderr)
                self.assertIn('请主会话', out)
                self.assertNotIn('主流派包：', out)
                self.assertFalse(any(x.startswith('genre-styles/') for x in self.brief('world')[0]['includes']))

    def test_invalid_secondary_pack_is_reported_without_rematching_the_primary(self):
        self.put('设定/题材定位.md', '- 题材参考包：`悬疑灵异`\n- 辅题材包：悬疑\n')
        out = self.build().stdout
        self.assertIn('主流派包：agent-references/genre-styles/悬疑灵异.md', out)
        self.assertIn('辅题材包无效', out)
        self.assertNotIn('辅流派包：', out)

    def test_every_declared_long_pack_can_be_loaded_without_keyword_ranking(self):
        for pack in (SCRIPTS.parent / 'references' / 'genre-styles').glob('*.md'):
            with self.subTest(pack=pack.stem):
                self.put('设定/题材定位.md', f'- 题材类型：穿书 / 纯爱 / 重生 / 玄幻\n- 目标读者：女频\n- 题材参考包：{pack.stem}\n')
                result = self.build()
                self.assertEqual(result.returncode, 0, result.stderr)
                self.assertIn(f'主流派包：agent-references/genre-styles/{pack.name}', result.stdout)
                self.assertNotIn('没有带流派包', result.stderr)
                self.assertNotIn('辅流派包：', result.stdout)

    def test_prose_anchor_injected_even_under_recall_downgrade(self):
        # 召回降档成立时，仍必须注入语感锚点切片（优先主对标文风原文锚点，否则流派包内置切片）。
        self.set_inputs_for_downgrade(self.volume.read_text(encoding='utf-8'))
        (self.book / '设定/题材正文提示卡.md').unlink()
        self.put('设定/题材定位.md', '# 题材定位\n- 题材类型：都市脑洞\n- 题材参考包：都市脑洞系统\n- 主对标书：无\n')
        downgraded = self.build()
        self.assertEqual(downgraded.returncode, 0, downgraded.stderr)
        self.assertIn('召回降档：成立', downgraded.stdout)
        self.assertIn('——— 语感锚点切片', downgraded.stdout)
        self.assertIn('流派包「都市脑洞系统」内置原文切片', downgraded.stdout)
        # 有主对标文风原文锚点时优先注入对标切片，且不把围栏前的 **出处**/**示范点** 元数据混入切片。
        self.put('设定/题材定位.md', '# 题材定位\n- 题材类型：都市脑洞\n- 题材参考包：都市脑洞系统\n- 主对标书：《测试热书》、《副对标》\n## 对标登记\n| 书名 | 引用强度 | 文风借用 |\n|---|---|---|\n| 测试热书 | 主 | 同题材 |\n')
        self.put(
            '对标/测试热书/文风.md',
            '# 文风\n## 原文锚点片段\n### 片段 A — 基调：开篇钩子\n'
            '**出处**：第 1 章 第 1 段（行 1-10）\n'
            '**示范点**：竖屏短段开篇\n'
            '```text\n“把合同撕了。”\n他把黑卡甩在桌上。\n```\n',
        )
        with_bench = self.build()
        self.assertEqual(with_bench.returncode, 0, with_bench.stderr)
        self.assertIn('召回降档：成立', with_bench.stdout)
        self.assertIn('主对标「测试热书」文风原文锚点', with_bench.stdout)
        self.assertIn('把合同撕了', with_bench.stdout)
        self.assertNotIn('**出处**', with_bench.stdout)
        self.assertNotIn('**示范点**', with_bench.stdout)

    def test_workspace_library_benchmark_found_under_long_dir_and_unclosed_comment_safe(self):
        # 标准 长篇/{书名} 布局下，主对标在 {workspace}/拆文库/{对标书名}/文风.md 时应命中对标原文锚点；
        # 题材定位.md 出现未闭合 HTML 注释时不得截断至 EOF 导致后续对标登记失效。
        book = self.move_book('工作区甲', '长篇', '雾港 来信')
        workspace = book.parent.parent
        bench_style = workspace / '拆文库' / '工作区对标书' / '文风.md'
        bench_style.parent.mkdir(parents=True, exist_ok=True)
        bench_style.write_text(
            '# 文风\n## 原文锚点片段\n### 片段 1：开篇\n'
            '```text\n“退婚书签了吧。”\n林默把玉佩拍在案上。\n```\n',
            encoding='utf-8',
        )
        self.put(
            '设定/题材定位.md',
            '# 题材定位\n<!-- 未闭合草稿备注\n- 题材类型：都市脑洞\n- 题材参考包：都市脑洞系统\n- 主对标书：《工作区对标书》、《第二本》\n## 对标登记\n| 书名 | 引用强度 | 文风借用 |\n|---|---|---|\n| 工作区对标书 | 主 | 同题材 |\n',
        )
        res = self.build()
        self.assertEqual(res.returncode, 0, res.stderr)
        self.assertIn('主对标「工作区对标书」文风原文锚点', res.stdout)
        self.assertIn('退婚书签了吧', res.stdout)

    def test_bare_out_archives_into_book_work_dir(self):
        result = self.call('build_writer_prompt.js', '--project', self.book, '--chapter', 1, '--out')
        self.assertEqual(result.returncode, 0, result.stderr)
        work = (self.book / '.story/work/第001章').resolve()
        archived = work / 'writer_prompt.md'
        self.assertTrue(archived.is_file())
        self.assertIn(f'留档：{archived}', result.stdout)
        prompt = archived.read_text(encoding='utf-8')
        # The scratch dir is concrete and book-local; the chapter is written in one pass (no segments).
        self.assertIn(str(work), prompt)
        self.assertNotIn('前组', prompt)
        self.assertFalse((self.book / '正文').exists() and any((self.book / '正文').iterdir()))

    def test_incomplete_replacements_keep_full_recall(self):
        original = self.volume.read_text(encoding='utf-8')
        for broken in ['placeholder-emotion', 'missing-unit', 'missing-engine', 'missing-tempo']:
            with self.subTest(broken=broken):
                self.set_inputs_for_downgrade(original)
                if broken == 'placeholder-emotion':
                    self.outline.write_text(self.outline.read_text(encoding='utf-8').replace('犹疑→决定替朋友保管信件', '[待补充][待补充][待补充]'), encoding='utf-8')
                if broken == 'missing-unit': self.volume.unlink()
                if broken in ['missing-engine', 'missing-tempo']:
                    word = '单元情绪引擎' if broken == 'missing-engine' else '单元节拍/章功能分配'
                    self.volume.write_text('\n'.join(line for line in original.splitlines() if word not in line), encoding='utf-8')
                result = self.build()
                self.assertEqual(result.returncode, 0, result.stderr)
                self.assertIn('召回降档：不成立', result.stdout)
                self.assertIn('全量召回', result.stdout)

    def set_inputs_for_downgrade(self, volume):
        self.volume.write_text(volume, encoding='utf-8')
        self.put('设定/题材正文提示卡.md', '关系通过保管信件的具体选择推进。')
        self.outline.write_text('### 第 1 章：一封信\n- 单元ID/位置：L1-01\n- 目标情绪：犹疑→决定替朋友保管信件', encoding='utf-8')

    def test_required_state_and_title(self):
        state = self.book / '追踪/上下文.md'
        original = state.read_text(encoding='utf-8')
        for heading in ['活跃伏笔', '长期约束', '下一章承诺']:
            state.write_text(original.replace('## ' + heading, '## 改名'), encoding='utf-8')
            self.assertEqual(self.build().returncode, 2)
        state.write_text(original, encoding='utf-8')
        self.outline.write_text('章名缺失', encoding='utf-8')
        self.assertEqual(self.build().returncode, 2)

    def test_previous_tail_and_nearest_heading(self):
        self.put('大纲/细纲_第011章.md', '### 第 11 章：回信\n')
        self.put('正文/第9章_旧.md', '### 第9章 旧\n九')
        self.put('正文/第10章_最近.md', '# 第010章 最近\n十')
        self.put('正文/第99章_未来.md', '#### 第99章 未来\n后续秘密')
        result = self.call('build_writer_prompt.js', '--project', self.book, '--chapter', 11)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn('：# 第011章 回信', result.stdout)
        self.assertNotIn('后续秘密', result.stdout)
        (self.book / '正文/第10章_最近.md').unlink()
        self.assertEqual(self.call('build_writer_prompt.js', '--project', self.book, '--chapter', 11).returncode, 2)

    def test_multiline_unit_fields_and_short_style(self):
        self.put('设定/文风.md', '## 对话\n优先用短问句推进分歧，保留必要的直接心理。')
        text = self.volume_text().replace('单元节拍/章功能分配：第1章接信，第2章质疑，第3章保管', '单元节拍/章功能分配：\n  - 第1章接信\n  - 第2章质疑')
        self.volume.write_text(text, encoding='utf-8')
        result = self.build()
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn('召回降档：成立', result.stdout)
        self.assertIn('第2章质疑', result.stdout)

    def test_no_benchmark_book_downgrades_without_style(self):
        # 作者定了不对标、也没写文风：情绪与节奏取细纲与单元卡，不因缺文风走全量召回
        style = self.book / '设定' / '文风.md'
        if style.exists():
            style.unlink()
        result = self.build()
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn('召回降档：成立，无对标', result.stdout)
        (self.book / '对标' / '某书').mkdir(parents=True)
        (self.book / '对标' / '某书' / '文风.md').write_text('x', encoding='utf-8')
        self.assertIn('召回降档：不成立', self.build().stdout)

    def test_imported_book_own_analysis_is_not_benchmark(self):
        # 导入的书在拆文库里留有与书目录同名的拆文目录：那是本书自己，仍判无对标
        style = self.book / '设定' / '文风.md'
        if style.exists():
            style.unlink()
        for base in (self.book.parent / '拆文库', self.book / '拆文库'):
            (base / self.book.name).mkdir(parents=True, exist_ok=True)
        result = self.build()
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn('召回降档：成立，无对标', result.stdout)
        (self.book.parent / '拆文库' / '别的书').mkdir()
        self.assertIn('召回降档：不成立', self.build().stdout)

    def test_one_sentence_style_beats_stale_digest(self):
        style = self.put('设定/文风.md', '采用有限全知，允许进入母女各自内心。')
        digest = self.put('设定/_文风摘要.md', '旧规则：深度限知，不得进入他人内心。')
        result = self.build()
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn('文风：本书有 设定/文风.md', result.stdout)
        self.assertIn(str(style), result.stdout)
        self.assertNotIn(str(digest), result.stdout)
        self.assertNotIn('旧规则', result.stdout)
        for stub in ['', '# 文风', '# 文风\n[待补充]', '# 文风\n<!-- 作者稍后填写 -->']:
            style.write_text(stub, encoding='utf-8')
            self.assertNotIn('文风：本书有 设定/文风.md', self.build().stdout)

    def test_outline_two_lines_are_reported_not_blocked(self):
        # 写前两行缺了只在核对报告点名，不拒写；占位写法都算缺，新旧字段名都认。
        result = self.build()
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn('细纲两行：缺 主角目标/关键选择', result.stdout)
        for value in ['[待补充]', '无', '待定', '{主角本章要什么}']:
            with self.subTest(value=value):
                self.outline.write_text('### 第 1 章：一封信\n- 单元ID/位置：L1-01\n- 目标情绪：犹疑→决定\n'
                                        f'- 主角目标/关键选择：{value}\n', encoding='utf-8')
                self.assertIn('细纲两行：缺 主角目标/关键选择', self.build().stdout)
        self.outline.write_text('### 第 1 章：一封信\n- 属于哪段剧情：第一段剧情：接信（L1-01）\n'
                                '- 目标情绪：犹疑→决定替朋友保管信件\n- 主角目标/关键选择：决定替朋友保管信件\n',
                                encoding='utf-8')
        result = self.build()
        self.assertIn('细纲两行：目标情绪、主角目标/关键选择都有', result.stdout)
        self.assertIn('剧情段 L1-01', result.stdout)
        # 新细纲只写段名、不写编号：按章号落在卷纲哪段剧情的章节范围里定位。
        self.outline.write_text('### 第 1 章：一封信\n- 属于哪段剧情：第一段剧情：接信，第一步：接下托付\n'
                                '- 目标情绪：犹疑→决定替朋友保管信件\n- 主角目标/关键选择：决定替朋友保管信件\n',
                                encoding='utf-8')
        self.assertIn('剧情段 L1-01', self.build().stdout)

    def test_chapter_lookup_by_range(self):
        # --chapter：按章号找本章落在哪段剧情的章节范围里，取那一段（同 --unit）；找不到不静默降级。
        hit = self.view('--chapter', '2')
        self.assertEqual(hit.returncode, 0, hit.stderr)
        self.assertIn('犹疑→朋友托付→决定保管', hit.stdout)
        self.assertNotIn('不能串卡', hit.stdout)
        self.assertIn('L1-01', hit.stderr)
        miss = self.view('--chapter', '9')
        self.assertEqual(miss.returncode, 1)
        self.assertIn('第 9 章', miss.stderr)

    def test_benchmark_registered_as_none_wins_over_library(self):
        # 「无对标」唯一定义：登记为无，或登记缺失且目录里没有别的书。
        (self.book / '设定' / '文风.md').unlink()
        (self.book.parent / '拆文库' / '别的书').mkdir(parents=True)
        self.assertIn('召回降档：不成立', self.build().stdout)
        self.put('设定/题材定位.md', '# 题材定位\n## 对标登记\n- 主对标书：无（作者 11 月 3 日定）\n')
        result = self.build()
        self.assertIn('召回降档：成立，无对标', result.stdout)
        self.assertIn('按作者这次的要求和通用写法写', result.stdout)
        self.put('设定/题材定位.md', '# 题材定位\n## 对标登记\n- 主对标书：别的书\n| 书名 | 引用强度 | 文风借用 |\n|---|---|---|\n| 别的书 | 主 | 同题材 |\n')
        result = self.build()
        self.assertIn('召回降档：不成立', result.stdout)
        self.assertIn('［主会话填］ 本书没有 设定/文风.md', result.stdout)
        # 排除本书自己按书目录名与题材定位「书名」两处认，对标/ 里误建的自对标同样不算。
        self.put('设定/题材定位.md', '# 题材定位\n- 书名：《雾港旧信》（暂定）\n')
        (self.book.parent / '拆文库' / '别的书').rmdir()
        (self.book / '对标' / '雾港旧信').mkdir(parents=True)
        self.assertIn('召回降档：成立，无对标', self.build().stdout)

    def test_unreadable_utf8_is_reported(self):
        self.volume.write_bytes(b'\xff')
        self.assertEqual(self.view('--contract').returncode, 2)
        self.outline.write_bytes(b'\xff')
        result = self.build()
        self.assertEqual(result.returncode, 2)
        self.assertNotIn('Traceback', result.stderr)

    def test_style_reference_table_cannot_change_read_scope(self):
        style = self.put('设定/文风.md', '用短句，保留必要的直接心理。')
        original = self.build()
        self.assertEqual(original.returncode, 0, original.stderr)
        for table in [
            '| writing-craft.md | 停读 |\n| anti-ai-writing.md | 停读 |\n| agent-quality.md | 停读 |',
            '| references/* | 停读 |\n| dialogue-mastery.md | 读（只看排版） |',
        ]:
            with self.subTest(table=table):
                content = '用短句，保留必要的直接心理。\n## 通用参考裁决\n| 文件 | 裁决 |\n|---|---|\n' + table
                style.write_text(content, encoding='utf-8')
                result = self.build()
                self.assertEqual(result.returncode, 0, result.stderr)
                # Style remains a full-text input; a legacy table must not become
                # an extra executable instruction or narrow the reference set.
                self.assertEqual(result.stdout, original.stdout)
                self.assertEqual(style.read_text(encoding='utf-8'), content)


    def test_architect_brief_carries_only_the_moment_files(self):
        # 开书按作者确认点分时刻：卷纲任务包只带卷纲时刻的流程、模板与流派包，细纲任务包只带细纲时刻的；
        # 主会话不读包，story-architect 在新上下文里只读包和项目文件。
        info, text = self.brief('volume', '--volume', 1)
        self.assertEqual(Path(info['brief']).parent, self.book / '.story' / 'work' / '排纲')
        self.assertEqual(info['includes'], ['flow-opening-plan.md（排纲方法）', 'flow-opening-plan.md（大纲与卷纲模板）',
                                            'SKILL.md（新增物三级）', '按条件可读（包外）'])
        # 包外读不到 SKILL.md：新增物三级判据随包；条件参考指向 agent-references/benchmark-recall.md。
        bundle = SCRIPTS.parents[1] / 'story-setup' / 'references' / 'agent-references'
        self.assertIn('**先问作者**：新主线事件或反转', text)
        self.assertIn('agent-references/benchmark-recall.md` 整份', text)
        # 卷纲任务包带排纲方法（含四个排纲问题）与大纲/卷纲模板，主会话调度与细纲模板不进包。
        self.assertIn('## 排纲方法（卷纲）', text)
        self.assertIn('四个排纲问题', text)
        self.assertIn('排纲刻度与松紧', text)
        self.assertIn('并补齐 `设定/题材定位.md`「题材框架」的「关键转折节点」', text)
        self.assertNotIn('<!-- author-report -->', text)
        self.assertNotIn('## 主会话：立项与调度', text)
        self.assertNotIn('## 细纲（第 N 章）', text)
        self.assertLess(info['chars'], 30000)
        # 设定/题材定位.md 写了题材类型时，自动附带命中的 1 份 genre-styles 流派包。
        self.put('设定/题材定位.md', '# 题材定位\n- 题材类型：都市脑洞\n- 题材参考包：都市脑洞系统\n')
        vol_with_pack, _ = self.brief('volume', '--volume', 1)
        self.assertTrue(any(name.startswith('genre-styles/都市脑洞系统.md') for name in vol_with_pack['includes']), vol_with_pack['includes'])
        # story-architect 不能执行命令：覆盖本批章节的单元闭包由脚本取好放进包里。
        self.volume.write_text(self.volume_text() + '### 剧情单元 L1-02\n> 作用域：单元级 L1-02\n'
                               '- 章节范围：第4-12章\n- 单元情绪引擎：保管→被追查→反将一军\n', encoding='utf-8')
        first, outline_text = self.brief('outline', '--chapters', '1-3')
        later, later_text = self.brief('outline', '--chapters', '4-10')
        self.assertIn('flow-outline.md（排纲方法·含黄金三章）', first['includes'])
        self.assertIn('flow-outline.md（排纲方法）', later['includes'])
        self.assertNotIn('flow-outline.md（排纲方法·含黄金三章）', later['includes'])
        self.assertTrue(any(name.startswith('genre-styles/都市脑洞系统.md') for name in first['includes']), first['includes'])
        self.assertTrue(any('剧情段 L1-01' in name for name in first['includes']))
        self.assertTrue(any('剧情段 L1-02' in name for name in later['includes']))
        self.assertFalse(any('剧情段 L1-01' in name for name in later['includes']))
        # 排纲笔记写进书目录的隐藏目录，任务包点明路径
        self.assertTrue(any('.story/排纲笔记/L1-01.md' in name for name in first['includes']))
        self.assertIn('卷首约束', outline_text)  # 卷级常任随闭包进包
        self.assertIn('你不执行命令', outline_text)
        _, both_text = self.brief('outline', '--chapters', '2-5')
        self.assertIn('保管→被追查', both_text)
        self.assertEqual(both_text.count('信件内容本卷不揭示'), 1)  # 跨两个单元，卷级常任只给一次
        uncovered = self.call('build_architect_brief.js', '--project', self.book, '--task', 'outline', '--chapters', '30-31')
        self.assertEqual(uncovered.returncode, 2)
        self.assertIn('找不到覆盖第30-31章的剧情段', uncovered.stderr)
        # 单元只覆盖请求的一部分：不能静默只给一半，点名缺的章。
        partial = self.call('build_architect_brief.js', '--project', self.book, '--task', 'outline', '--chapters', '10-14')
        self.assertEqual(partial.returncode, 2, partial.stdout)
        self.assertIn('剧情段只覆盖了一部分，缺覆盖第13-14章', partial.stderr)
        rules, _ = self.brief('outline', '--chapters', '30-31', '--rules-only')
        self.assertFalse(any('卷纲取段' in name for name in rules['includes']))
        self.assertIn('## 细纲（第 N 章）', outline_text)
        self.assertIn('### 黄金三章规划', outline_text)
        self.assertIn('### 高频章首 / 章尾硬钩子', outline_text)
        self.assertNotIn('留白钩子', outline_text)
        self.assertNotIn('<!-- author-report -->', outline_text)
        self.assertIn('### 爽点倒推与高潮构建', later_text)
        self.assertNotIn('### 黄金三章规划', later_text)
        # 角色卡按围栏标签只取模板本身。
        self.assertIn('### 设定/角色/{名}.md（主角）', outline_text)
        self.assertIn('角色定位：', outline_text)
        self.assertIn('flow-outline.md（细纲与排纲笔记模板）', first['includes'])
        self.assertIn('排纲笔记', outline_text)
        _, world_text = self.brief('world')
        self.assertIn('## 作者已定', world_text)
        self.assertIn('核心梗三层与金手指', world_text)
        self.assertNotIn('## 主会话：立项与调度', world_text)
        self.assertIn('按下附「新增物三级」属问作者', world_text)
        # 定设定多一份全书梗概：任务包点名要写它，模板随包，结局一节写明可空。
        self.assertIn('`设定/全书梗概.md`', world_text)
        self.assertIn('## 结局（目前的设想，可空）', world_text)
        self.assertIn('「题材框架」留到出卷纲补', world_text)
        self.assertIn('## 核心设定\n', world_text)
        self.assertIn('## 题材框架\n', world_text)
        for brief_text in (text, outline_text, world_text):
            refs = re.findall(r'`agent-references/([\w-]+\.md)`', brief_text)
            self.assertTrue(refs)
            for name in refs:
                self.assertTrue((bundle / name).is_file(), name)
        # 细纲模板是新写法：「这章怎么走」、默认三列情节点表，「这章不能说破」挪进可选块，不再写字数口径。
        self.assertIn('#### 这章怎么走', outline_text)
        self.assertIn('| # | 情节点（谁做了什么） | 作用 |\n', outline_text)
        self.assertIn('- 这章不能说破：', outline_text)
        self.assertNotIn('- 字数口径：', outline_text)
        self.assertNotIn('<!-- {单元编号', outline_text)
        # 前 3 章细纲要排正面交锋、立起切身赌注。
        self.assertIn('正面交锋', outline_text)
        self.assertIn('切身赌注', outline_text)
        too_many = self.call('build_architect_brief.js', '--project', self.book, '--task', 'outline', '--chapters', '1-11')
        self.assertEqual(too_many.returncode, 2)
        self.assertIn('一批细纲最多 10 章', too_many.stderr)

    def test_writer_and_architect_share_agent_choice_for_identical_labels(self):
        for pack in ['末世规则科幻', '女频末世天灾囤货', '通用长篇']:
            self.put('设定/题材定位.md', f'- 题材类型：科幻末世\n- 目标读者：女频\n- 题材参考包：{pack}\n')
            self.assertIn(f'主流派包：agent-references/genre-styles/{pack}.md', self.build().stdout)
            self.assertTrue(any(x.startswith(f'genre-styles/{pack}.md') for x in self.brief('world')[0]['includes']))

    def test_architect_brief_names_unit_cards_missing_scope_lines(self):
        # 单元卡少了「> 作用域：」行时取段器认不出它，报错要点名这张卡，而不是笼统说「要写章节范围」。
        self.volume.write_text('# 第一卷\n### 剧情单元 L1-01\n- 章节范围：第1-3章\n', encoding='utf-8')
        result = self.call('build_architect_brief.js', '--project', self.book, '--task', 'outline', '--chapters', '1-3')
        self.assertEqual(result.returncode, 2, result.stdout)
        self.assertIn('标题末尾缺单元编号注释（如 <!-- L1-01 -->）：卷纲_第一卷.md「剧情单元 L1-01」', result.stderr)
        self.assertIn('--check --strict', result.stderr)
        # 新写法：编号在标题尾部注释里，任务包照样取得到这段剧情（老写法见上面几条用例）。
        self.volume.write_text('# 第一卷\n## 全卷规矩 <!-- 全卷 -->\n1. 信不拆\n'
                               '### 第一段剧情：码头 <!-- L1-01 -->\n- 章节范围：第1-3章\n'
                               '#### 备注\n- 子标题跟着这一段\n', encoding='utf-8')
        info, text = self.brief('outline', '--chapters', '1-3')
        self.assertTrue(any('剧情段 L1-01' in name for name in info['includes']))
        self.assertIn('子标题跟着这一段', text)
        self.assertIn('信不拆', text)

    def test_unpadded_own_chapter_does_not_clash_and_general_volume_filename_is_read(self):
        # 已有未补零的本章正文（第1章_一封信.md）不应触发与自己重名的假告警；其他章同名仍要报。
        self.put('正文/第1章_一封信.md', '# 第1章 一封信\n旧稿。\n')
        res = self.build()
        self.assertEqual(res.returncode, 0, res.stderr)
        self.assertIn('标题预检：《一封信》无重名', res.stdout)
        self.put('正文/第2章_一封信.md', '# 第2章 一封信\n别章。\n')
        res2 = self.build()
        self.assertEqual(res2.returncode, 0, res2.stderr)
        self.assertIn('标题预检：《一封信》与既有章重名 → 第2章_一封信.md', res2.stdout)

        # build_architect_brief.js 与 build_writer_prompt.js 统一匹配 /^卷纲_.*\.md$/（如 卷纲_序章.md）。
        self.volume.unlink()
        self.put('大纲/卷纲_序章.md', self.volume_text())
        info, _ = self.brief('outline', '--chapters', '1-3')
        self.assertTrue(any('剧情段 L1-01' in name for name in info['includes']), info['includes'])

    def test_fenced_headings_in_slices_and_html_comments_in_positioning(self):
        # 1) extractProseSlices 遇到围栏代码块内部的 `# ` 标题不应提前截断切片提取。
        self.put('对标/热书甲/文风.md',
                 '# 文风\n\n### 切片 1\n```text\n第一段开场。\n# 代码块里的伪标题\n继续往下写的正文切片。\n```\n')
        # 2) 题材定位.md 中的注释不应污染 ownNames、genreLine 或 build_architect_brief 的 matchPrimaryGenreStyle。
        self.put('设定/题材定位.md',
                 '# 题材定位\n'
                 '<!--\n- 书名：热书甲\n- 题材类型：豪门虐恋\n-->\n'
                 '- 书名：真书名\n'
                 '- 题材类型：悬疑灵异\n- 题材参考包：悬疑灵异\n'
                 '- 主对标书：热书甲\n## 对标登记\n| 书名 | 引用强度 | 文风借用 |\n|---|---|---|\n| 热书甲 | 主 | 同题材 |\n')
        res = self.build()
        self.assertEqual(res.returncode, 0, res.stderr)
        prompt = res.stdout
        self.assertIn('继续往下写的正文切片。', prompt)
        self.assertIn('悬疑灵异.md', prompt)
        self.assertNotIn('豪门虐恋追妻.md', prompt)
        _, brief_text = self.brief('world')
        self.assertIn('悬疑灵异', brief_text)
        self.assertNotIn('豪门虐恋追妻', brief_text)

    def test_genre_slice_rotation_cycles_across_chapters(self):
        # 3 个及以上语感切片按章号循环轮换（Ch1: A+B → Ch2: B+C → Ch3: C+A → Ch4: A+B），
        # 1–2 个切片保持原样全选不重复。
        self.put('设定/题材定位.md', '# 题材定位\n- 题材类型：都市脑洞\n- 题材参考包：都市脑洞系统\n- 主对标书：轮换测试书\n## 对标登记\n| 书名 | 引用强度 | 文风借用 |\n|---|---|---|\n| 轮换测试书 | 主 | 同题材 |\n')
        self.put(
            '对标/轮换测试书/文风.md',
            '# 文风\n'
            '### 切片 A\n```text\n第一段切片甲内容。\n```\n'
            '### 切片 B\n```text\n第二段切片乙内容。\n```\n'
            '### 切片 C\n```text\n第三段切片丙内容。\n```\n',
        )
        for ch in range(1, 5):
            self.put(f'大纲/细纲_第{ch:03d}章.md', f'### 第 {ch} 章：测试章{ch}\n- 单元ID/位置：L1-01\n- 目标情绪：推进\n')
            if ch > 1:
                self.put(f'正文/第{ch - 1:03d}章_测试章{ch - 1}.md', f'# 第{ch - 1}章 测试章{ch - 1}\n上章收尾。\n')

        expected = {
            1: (['切片 A', '切片 B'], ['切片 C']),
            2: (['切片 B', '切片 C'], ['切片 A']),
            3: (['切片 C', '切片 A'], ['切片 B']),
            4: (['切片 A', '切片 B'], ['切片 C']),
        }
        for ch, (present, absent) in expected.items():
            with self.subTest(chapter=ch):
                res = self.call('build_writer_prompt.js', '--project', self.book, '--chapter', ch)
                self.assertEqual(res.returncode, 0, res.stderr)
                prompt_body = res.stdout.split('以下不进 prompt', 1)[0]
                for item in present:
                    self.assertIn(f'【{item}】', prompt_body)
                for item in absent:
                    self.assertNotIn(f'【{item}】', prompt_body)

        # 只有 2 个切片时，任何章号都保留全部 2 个切片且不重复。
        self.put(
            '对标/轮换测试书/文风.md',
            '# 文风\n### 切片 A\n```text\n切片甲。\n```\n### 切片 B\n```text\n切片乙。\n```\n',
        )
        res2 = self.call('build_writer_prompt.js', '--project', self.book, '--chapter', 3)
        self.assertEqual(res2.returncode, 0, res2.stderr)
        prompt2 = res2.stdout.split('以下不进 prompt', 1)[0]
        self.assertEqual(prompt2.count('【切片 A】'), 1)
        self.assertEqual(prompt2.count('【切片 B】'), 1)

    def test_comma_benchmark_title_injects_style_slices_under_downgrade_and_espionage_routes_to_general(self):
        # BUG-01: 含逗号的对标书名在召回降档下不能被截断，必须精准命中 对标/{全书名}/文风.md 注入切片。
        full_title = '全球僵尸降临，你说道士序列没用'
        self.put(
            '设定/题材定位.md',
            f'- 题材类型：都市高武异能\n- 题材参考包：都市高武异能\n## 对标登记\n- 主对标书：{full_title}\n'
            f'| 书名 | 题材类型 | 引用强度 | 用途 | 文风借用 |\n|---|---|---|---|---|\n'
            f'| {full_title} | 都市高武异能 | 主 | 文风主对标 | 同题材 |\n',
        )
        self.put('设定/文风.md', '# 本书文风\n竖屏短段，口语直给。\n')
        self.put(
            f'对标/{full_title}/文风.md',
            '# 对标文风\n'
            '### 片段 A — 开篇\n```text\n铜铃一响，整条长街的僵尸齐刷刷跪了一地。\n```\n'
            '### 片段 B — 打脸\n```text\n测力柱嗡的一声裂开三道缝，台下鸦雀无声。\n```\n',
        )
        self.put('大纲/细纲_第001章.md', '### 第 1 章：破局\n- 单元ID/位置：L1-01\n- 目标情绪：憋屈→爽\n')
        res = self.call('build_writer_prompt.js', '--project', self.book, '--chapter', 1)
        self.assertEqual(res.returncode, 0, res.stderr)
        prompt_body, report_body = res.stdout.split('以下不进 prompt', 1)
        self.assertIn('铜铃一响，整条长街的僵尸齐刷刷跪了一地。', prompt_body)
        self.assertIn('测力柱嗡的一声裂开三道缝，台下鸦雀无声。', prompt_body)
        self.assertIn(f'对标/{full_title}/文风.md', report_body)
        self.assertIn('召回降档', report_body)

        # 2026-12-13: 抗战谍战军事.md 独立承接男频抗战/民国谍战专线；女频民国旧影仍走古言宅斗重生.md。
        self.put('设定/题材定位.md', '- 题材类型：民国谍战\n- 题材参考包：抗战谍战军事\n## 对标登记\n- 主对标书：无\n')
        res_spy = self.call('build_writer_prompt.js', '--project', self.book, '--chapter', 1)
        self.assertEqual(res_spy.returncode, 0, res_spy.stderr)
        self.assertIn('抗战谍战军事.md', res_spy.stdout)
        self.assertNotIn('通用长篇.md', res_spy.stdout)

        # 本书 设定/文风.md 含原文锚点切片时，优先级必须高于外部主对标与流派包内置切片。
        self.put(
            '设定/文风.md',
            '# 本书文风\n## 原文锚点片段\n### 片段 1：冷峭电报\n```text\n发报键敲下第三声短促滴答，暗门外的皮鞋声停住了。\n```\n',
        )
        self.put(
            '设定/题材定位.md',
            f'- 题材类型：民国谍战\n- 题材参考包：抗战谍战军事\n## 对标登记\n- 主对标书：{full_title}\n',
        )
        res_own = self.call('build_writer_prompt.js', '--project', self.book, '--chapter', 1)
        self.assertEqual(res_own.returncode, 0, res_own.stderr)
        self.assertIn('发报键敲下第三声短促滴答', res_own.stdout)
        self.assertIn('本书文风', res_own.stdout)
        self.assertNotIn('铜铃一响，整条长街的僵尸齐刷刷跪了一地。', res_own.stdout)

    def test_secondary_benchmark_style_never_leaks_when_primary_lacks_style_file(self):
        # NEW-BUG-02: 主对标缺 文风.md 时，绝不滑落加载副/参考对标的 文风.md 并错标成主对标。
        self.put('对标/主标神瞳/剧情/节奏.md', '# 主标节奏\n')
        self.put(
            '对标/副标权谋/文风.md',
            '# 副标文风\n### 切片 1\n```text\n副标专属泄漏文本绝不能进主对标。\n```\n',
        )
        self.put('大纲/细纲_第001章.md', '### 第 1 章：破局\n- 单元ID/位置：L1-01\n- 目标情绪：憋屈→爽\n')

        # 情形 A：显式写了「主对标书：主标神瞳」+ 对标登记表含副标权谋（辅）
        self.put(
            '设定/题材定位.md',
            '- 题材类型：都市脑洞\n- 题材参考包：都市脑洞系统\n'
            '## 对标登记\n'
            '- 主对标书：主标神瞳\n'
            '| 书名 | 题材类型 | 引用强度 | 用途 |\n'
            '|---|---|---|---|\n'
            '| 主标神瞳 | 都市脑洞 | 主 | 主对标 |\n'
            '| 副标权谋 | 历史架空 | 辅 | 只看权谋结构 |\n',
        )
        res_a = self.call('build_writer_prompt.js', '--project', self.book, '--chapter', 1)
        self.assertEqual(res_a.returncode, 0, res_a.stderr)
        self.assertNotIn('副标专属泄漏文本绝不能进主对标', res_a.stdout)
        self.assertNotIn('对标/副标权谋/文风.md', res_a.stdout)

        # 情形 B：未写「主对标书：」行，仅靠「对标登记」表的「引用强度」列区分主/辅/参考
        self.put(
            '设定/题材定位.md',
            '- 题材类型：都市脑洞\n- 题材参考包：都市脑洞系统\n'
            '## 对标登记\n'
            '| 书名 | 题材类型 | 引用强度 | 用途 |\n'
            '|---|---|---|---|\n'
            '| 主标神瞳 | 都市脑洞 | 主 | 主对标 |\n'
            '| 副标权谋 | 历史架空 | 参考 | 仅参考配角 |\n',
        )
        res_b = self.call('build_writer_prompt.js', '--project', self.book, '--chapter', 1)
        self.assertEqual(res_b.returncode, 0, res_b.stderr)
        self.assertNotIn('副标专属泄漏文本绝不能进主对标', res_b.stdout)
        self.assertNotIn('对标/副标权谋/文风.md', res_b.stdout)

    def test_range_outline_and_hybrid_genre_routing(self):
        # Polish #1: 范围细纲 细纲_第1-10章.md 按目标章切片读取；缺目标章小节时明确中止。
        for existing in (self.book / '大纲').glob('细纲_*.md'):
            existing.unlink()
        self.put(
            '大纲/细纲_第1-10章.md',
            '# 第1-10章细纲\n\n'
            '### 第 1 章：雾起\n'
            '- 单元ID/位置：L1-01\n'
            '- 目标情绪：悬念\n'
            '- 主角目标与关键选择：进城摸底。\n\n'
            '### 第 2 章：夜审\n'
            '- 单元ID/位置：L1-01\n'
            '- 目标情绪：紧绷→反杀\n'
            '- 主角目标与关键选择：借假密电反扣内鬼。\n',
        )
        self.put('正文/第001章_雾起.md', '# 第001章 雾起\n\n雨夜电报机滴滴作响，他把密码本塞进炉灰里。\n')
        self.put('设定/题材定位.md', '- 题材类型：民国谍战 / 悬疑\n- 题材参考包：抗战谍战军事\n- 辅题材包：悬疑灵异\n## 对标登记\n- 主对标书：无\n')
        res_ch2 = self.call('build_writer_prompt.js', '--project', self.book, '--chapter', 2)
        self.assertEqual(res_ch2.returncode, 0, res_ch2.stderr)
        self.assertIn('第002章_夜审.md', res_ch2.stdout)
        self.assertIn('细纲_第1-10章.md', res_ch2.stdout)
        self.assertIn('紧绷→反杀', res_ch2.stdout)
        # 2026-12-13: 混合标签「民国谍战 / 悬疑」以 抗战谍战军事.md 为主流派包、悬疑灵异.md 为辅流派包，不再落 通用长篇.md。
        self.assertIn('主流派包：agent-references/genre-styles/抗战谍战军事.md', res_ch2.stdout)
        self.assertIn('辅流派包：agent-references/genre-styles/悬疑灵异.md', res_ch2.stdout)
        self.assertNotIn('通用长篇.md', res_ch2.stdout)

        res_missing = self.call('build_writer_prompt.js', '--project', self.book, '--chapter', 3)
        self.assertEqual(res_missing.returncode, 2)
        self.assertIn('未找到第 3 章小节', res_missing.stderr)

        # 规则怪谈归 悬疑灵异.md 独占；班级求生 / 载具求生归 末世规则科幻.md，互不抢包。
        self.put('设定/题材定位.md', '- 题材类型：悬疑灵异 / 规则怪谈\n- 题材参考包：悬疑灵异\n## 对标登记\n- 主对标书：无\n')
        res_rule = self.call('build_writer_prompt.js', '--project', self.book, '--chapter', 2)
        self.assertEqual(res_rule.returncode, 0, res_rule.stderr)
        self.assertIn('主流派包：agent-references/genre-styles/悬疑灵异.md', res_rule.stdout)
        self.assertNotIn('末世规则科幻.md', res_rule.stdout)

        self.put('设定/题材定位.md', '- 题材类型：班级求生 / 载具求生\n- 题材参考包：末世规则科幻\n## 对标登记\n- 主对标书：无\n')
        res_surv = self.call('build_writer_prompt.js', '--project', self.book, '--chapter', 2)
        self.assertEqual(res_surv.returncode, 0, res_surv.stderr)
        self.assertIn('主流派包：agent-references/genre-styles/末世规则科幻.md', res_surv.stdout)

        # 全量 38 长篇 + 24 短篇流派包正式名称与文件名一致性校验，以及代表性新增短篇流派包过构思契约检查。
        for kind, directory, expected_count in (
            ('long', ROOT / 'skills/story-long-write/references/genre-styles', 38),
            ('short', ROOT / 'skills/story-short-write/references/genre-styles', 24),
        ):
            files = sorted(directory.glob('*.md'))
            self.assertEqual(len(files), expected_count, f'{kind} genre pack count mismatch')
            for fp in files:
                meta = fp.read_text(encoding='utf-8').split('---')[1]
                self.assertRegex(meta, rf'(?m)^genre: +{re.escape(fp.stem)}$', fp.name)
                self.assertNotIn('aliases:', meta)

        phase2_script = ROOT / 'skills/story-short-write/scripts/check-phase2-contract.js'
        for short_genre in ('校园青春暗恋', '仙侠奇幻', '规则民俗怪谈', '古言情缘', '职场行业反杀'):
            short_dir = self.book.parent / f'short-{short_genre}'
            short_dir.mkdir(parents=True, exist_ok=True)
            (short_dir / '设定.md').write_text(
                '## 短篇核心框架\n\n### 基本信息\n'
                '- 标题（暂定）：测试短篇\n- 目标字数：10000 字\n- 目标平台：知乎盐言\n'
                '### 导语草稿\n放榜那晚，我把成绩单拍在桌上。\n'
                '### 这篇用的套路\n- 套路一：第1节立赌注\n- 套路二：第4节翻盘\n'
                '## 构思要点\n'
                f'- 题材：{short_genre}\n'
                '- 反派：\n  - 身份：对头\n  - 动机：嫉妒\n  - 作恶方式：造谣\n  - 致命弱点：贪心\n  - 报应：身败名裂\n'
                '- 反转类型：身份反转\n- 反转在：第 3 节（共 5 节）\n- 付费点：第 2 节末\n',
                encoding='utf-8',
            )
            (short_dir / '小节大纲.md').write_text(
                '| 在全篇哪一段 | 这节发生的事 | 情绪 | 节尾停在哪 | 目标字数 |\n'
                '|---|---|---|---|---|\n'
                '| 开局入局 | 冲突爆发 | 压 | 钩子 | 2000 |\n'
                '| 付费卡点 | 亮底牌一角 | 紧 | 付费点 | 2000 |\n'
                '| 连环反击 | 反转揭底 | 爽 | 钩子 | 2000 |\n'
                '| 连环反击 | 当众打脸 | 爽 | 钩子 | 2000 |\n'
                '| 清算收尾 | 回旋镖落幕 | 稳 | 清算 | 2000 |\n',
                encoding='utf-8',
            )
            p2 = run_node(phase2_script, '--json', '--strict', short_dir)
            self.assertEqual(p2.returncode, 0, f'{short_genre} failed phase2 contract: {p2.stdout}\n{p2.stderr}')

    def test_all_writing_deslop_review_cli_scripts_support_help(self):
        # 系统性回归：长篇/短篇/去味/审稿全部 CLI 脚本都必须干净支持 --help 与 -h（exit 0、stdout 非空、stderr 为空）。
        library_only = {'wordcount_core.js', 'style-whitelist.js', 'ai-patterns-long.js', 'ai-patterns-short.js'}
        skill_dirs = [
            ROOT / 'skills/story-long-write/scripts',
            ROOT / 'skills/story-short-write/scripts',
            ROOT / 'skills/story-deslop/scripts',
            ROOT / 'skills/story-review/scripts',
        ]
        cli_scripts = []
        for directory in skill_dirs:
            for script in sorted(directory.glob('*.js')):
                if script.name in library_only:
                    continue
                cli_scripts.append(script)
        self.assertGreaterEqual(len(cli_scripts), 20, f'unexpectedly few CLI scripts: {cli_scripts}')
        for script in cli_scripts:
            rel = script.relative_to(ROOT).as_posix()
            for flag in ('--help', '-h'):
                with self.subTest(script=rel, flag=flag):
                    completed = run_node(script, flag, cwd=ROOT)
                    self.assertEqual(
                        completed.returncode,
                        0,
                        f'{rel} {flag} exited {completed.returncode}: stdout={completed.stdout!r} stderr={completed.stderr!r}',
                    )
                    self.assertTrue(completed.stdout.strip(), f'{rel} {flag} produced empty stdout')
                    self.assertEqual(completed.stderr.strip(), '', f'{rel} {flag} wrote to stderr: {completed.stderr!r}')

    def test_builder_injects_compact_recent_timeline_anchors_without_leaking_unrevealed_facts(self):
        # 追踪/_tracking-state.json 存在时间线事件时，注入 ≤5 条、≤180 字的近期时间锚点，
        # 展示当前 position.story_time 对照与完整日期后缀（≤22 字不截断），且未揭示事件绝不泄露作者侧 objective_fact。
        timeline = {}
        for idx in range(1, 8):
            timeline[f'E{idx:03d}'] = {
                'id': f'E{idx:03d}',
                'story_time': '10月14日 20:30（第1天）' if idx == 6 else f'第{idx}天傍晚',
                'objective_fact': f'秘密真相第{idx}号不可下放' if idx == 7 else f'事件{idx}落定',
                'reader_knowledge': f'读者只知第{idx}天雨夜有异动' if idx == 7 else f'已知事件{idx}',
                'reveal_status': '未揭示' if idx == 7 else '已揭示',
                'reveal_chapter': None if idx == 7 else idx,
                'characters': ['主角'],
                'first_recorded_chapter': idx,
                'updated_chapter': idx,
            }
        state = {
            'schema_version': 4,
            'book_title': '雾港 来信',
            'last_committed_chapter': 7,
            'imported_through_chapter': 0,
            'state_revision': 7,
            'context': {
                'position': {
                    'volume': '第一卷',
                    'volume_start_chapter': 1,
                    'story_time': '第8天清晨',
                    'scene': '码头仓库',
                },
                'long_term_constraints': [],
                'active_character_names': [],
                'continuity_risks': [],
                'recent_chapters': [],
                'next_chapter_commitments': [],
            },
            'characters': {},
            'foreshadow': {},
            'timeline': timeline,
            'wordcount_records': {},
        }
        self.put('追踪/_tracking-state.json', json.dumps(state, ensure_ascii=False))
        result = self.build()
        self.assertEqual(result.returncode, 0, result.stderr)
        prompt_body, report_body = result.stdout.split('以下不进 prompt', 1)
        self.assertIn('——— 近期时间锚点', prompt_body)
        self.assertIn('第8天清晨', prompt_body)
        self.assertIn('10月14日 20:30（第1天）', prompt_body)
        self.assertIn('E007', prompt_body)
        self.assertNotIn('E001', prompt_body)  # 只取最近 ≤5 条
        self.assertNotIn('E002', prompt_body)
        self.assertNotIn('秘密真相第7号不可下放', prompt_body)  # 未揭示事件禁泄作者侧真相
        self.assertIn('近期时间锚点：已注入', report_body)
        anchor_section = prompt_body.split('——— 近期时间锚点', 1)[1].split('\n\n——— ', 1)[0]
        anchor_body = anchor_section.split('\n', 1)[1].strip()
        self.assertLessEqual(len(anchor_body.replace('\n', '')), 180, anchor_body)

    def test_builder_omits_timeline_anchors_when_state_empty_or_absent(self):
        result = self.build()
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertNotIn('——— 近期时间锚点', result.stdout)


class ImportOutlineBriefTests(unittest.TestCase):
    """导入逐批反推细纲：任务包只带本批规则、抽好的摘要要点、测好的长度与重叠的剧情单元卡。"""

    SCRIPT = ROOT / 'skills/story-import/scripts/build_outline_brief.js'
    SUMMARY = ('## 第{n}章\n\n**概要**：概要不进包{n}\n\n**关键事件**：\n1. 江晨推门{n}\n2. 看见雨\n\n'
               '**因果**：雨夜来信\n\n**局面结果**：信被收下\n\n**涉及**：江晨，老周\n\n**信息变化**：读者知道信是假的\n\n'
               '**状态变化**：江晨 犹疑→决定\n\n**三维节奏**：三维节奏不进包\n\n**章尾钩子**：悬念：信里写了谁\n\n'
               '**证据**：证据不进包\n\n**情节点**：\n\n'
               'P1 **雨夜推门**：类型行动 | 白描不进包 | 涉及江晨 | 地点无 | 物品无 | 时间无\n\n'
               '主题标签悬念 | 基调：紧张\n\n---\n\n'
               'P2 **收下来信**：类型转折点 | 白描不进包 | 涉及江晨 | 地点无 | 物品信 | 时间无\n\n'
               '主题标签悬念 | 基调：压抑\n')

    def setUp(self):
        tmp = tempfile.TemporaryDirectory(prefix='import-brief-')
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.book = self.root / '旧书'
        for chapter in range(1, 26):
            self.put(f'正文/第{chapter:03d}章_雨夜.md', f'# 第{chapter}章 雨夜\n\n他推开门，看见雨。' + '字' * chapter + '\n')
            if chapter != 7:
                self.summary(chapter, self.SUMMARY.format(n=chapter))
        self.volume(('L1-01', '第1-12章', '接信'), ('L1-02', '第13-25章', '反击'))

    def put(self, name, body):
        write_text(self.book / name, body)

    def summary(self, chapter, body):
        write_text(self.root / '拆文库' / '旧书' / '章节' / f'第{chapter}章_摘要.md', body)

    def volume(self, *cards):
        """cards: (单元ID, 章节范围, 节拍)；按导入卷纲模板写单元卡。"""
        body = ''.join(f'### 剧情单元 {uid}\n> 作用域：单元级 {uid}\n\n- 单元ID：{uid}\n- 章节范围：{span}\n'
                       f'- 单元节拍/章功能分配：{beat}\n- 下一单元因果钩子：第1-2章的回响\n\n' for uid, span, beat in cards)
        self.put('大纲/卷纲_第1卷.md', '# 第一卷 卷纲\n\n## 剧情单元卡（反推）\n> 作用域：卷级常任\n\n' + body +
                 '## 人物弧线\n> 作用域：卷级常任\n\n| 角色 | 本卷起点 |\n|---|---|\n| 甲 | 第1-99章 |\n')

    def call(self, chapters, project=None):
        return run_node(self.SCRIPT, '--project', project or self.book, '--chapters', chapters, cwd=self.root)

    def brief(self, chapters):
        result = self.call(chapters)
        self.assertEqual(result.returncode, 0, result.stderr)
        info = json.loads(result.stdout)
        return info, read_text(Path(info['brief']))

    def test_brief_carries_batch_evidence_and_rules(self):
        info, text = self.brief('1-12')
        self.assertEqual(Path(info['brief']).parent, (self.book / '.story' / 'work' / '排纲').resolve())
        # 长度按 visible_chars_v1 由脚本测好：story-architect 不能执行命令。
        self.assertEqual(info['metric'], 'visible_chars_v1')
        self.assertEqual(info['lengths']['3'], len('他推开门，看见雨。') + 3)
        self.assertEqual(info['missing_summaries'], [7])
        self.assertEqual((info['chapters'], info['next']), ('1-12', 13))
        self.assertIn('### 剧情单元 L1-01', text)
        self.assertIn('- 单元节拍/章功能分配：接信', text)
        self.assertNotIn('L1-02', text)
        self.assertNotIn('| 甲 |', text)  # 别的表不串进来
        self.assertIn('## 细纲（第 N 章）', text)
        self.assertIn('你不执行命令', text)
        self.assertIn('导入记录.md', text)

    def test_brief_extracts_summary_fields_instead_of_paths_only(self):
        info, text = self.brief('1-12')
        # 写细纲要用的字段抽进包里，执行者不再整读摘要。
        for want in ('关键事件：江晨推门3 看见雨', '因果：雨夜来信', '局面结果：信被收下', '涉及：江晨，老周',
                     '信息变化：读者知道信是假的', '状态变化：江晨 犹疑→决定', '章尾钩子：悬念：信里写了谁',
                     'P1 雨夜推门｜行动｜紧张；P2 收下来信｜转折点｜压抑'):
            self.assertIn(want, text)
        for skip in ('概要不进包', '三维节奏不进包', '证据不进包', '白描不进包'):
            self.assertNotIn(skip, text)
        # 缺摘要的章要读正文：chars 计入执行者真正要读的总量。
        body7 = (self.book / '正文' / '第007章_雨夜.md').read_text(encoding='utf-8')
        self.assertIn('摘要：未找到', text)
        self.assertEqual(info['chars'], len(''.join(text.split())) + len(''.join(body7.split())))

    def test_first_chapter_carries_previous_hook(self):
        # 章首钩子取上一章的章尾钩子；批内各章的上一章摘要都在包里，只有第一章要另带。
        _, text = self.brief('11-20')
        self.assertIn('- 上一章（第10章）章尾钩子：悬念：信里写了谁', text)
        self.assertEqual(text.count('章尾钩子：悬念'), 11)  # 10 章各自的章尾钩子 + 第一章带的上一章
        _, first = self.brief('1-12')
        self.assertNotIn('- 上一章（', first)

    def test_legacy_summary_labels_still_extracted(self):
        self.summary(2, '- 关键事件：推门\n\n**出场人物**：\n\n| 角色 | 本章重要性 |\n|---|---|\n| 林雷 | major |\n| 希尔曼 | minor |\n\n'
                        '- **卡点与伏笔**：结尾卡点：信没拆\n')
        # 兼容补零摘要文件名（如 第007章_摘要.md），与 inspect_existing_assets.js 一致。
        padded7 = self.root / '拆文库' / '旧书' / '章节' / '第007章_摘要.md'
        padded7.write_text(self.SUMMARY.format(n=7), encoding='utf-8')
        info, text = self.brief('1-12')
        self.assertEqual(info['missing_summaries'], [])
        self.assertIn('关键事件：江晨推门7 看见雨', text)
        self.assertIn('关键事件：推门', text)
        self.assertIn('涉及：林雷、希尔曼', text)
        self.assertIn('章尾钩子：结尾卡点：信没拆', text)
        self.assertIn('局面结果：（摘要未写）', text)

    def test_batch_shrinks_when_brief_too_big(self):
        for chapter in range(1, 26):
            if chapter != 7:
                self.summary(chapter, self.SUMMARY.format(n=chapter).replace('看见雨', '雨' * 3000))
        info, text = self.brief('1-12')
        first, last = map(int, info['chapters'].split('-'))
        self.assertEqual(first, 1)
        self.assertLess(last, 10)  # 包按总量切，可以少于 10 章
        self.assertEqual(info['next'], last + 1)
        self.assertLessEqual(info['chars'], info['limit'])
        self.assertTrue(Path(info['brief']).name.endswith(f'第001-{last:03d}章.md'))
        self.assertNotIn(f'### 第{last + 1}章', text)

    def test_unit_cards_selected_by_chapter_range_field(self):
        self.volume(('L1-01', '第1-5章', '接信'), ('L1-02', '第6-9章', '反击'), ('L1-03', '第10-10章', '余波'),
                    ('L1-04', '第15-15章', '单元编号不当章号'), ('L1-05', '第13-25章', '远处'))
        _, text = self.brief('1-12')
        for card in ('### 剧情单元 L1-01', '### 剧情单元 L1-02', '### 剧情单元 L1-03'):
            self.assertIn(card, text)
        self.assertNotIn('L1-04', text)  # 只认「章节范围」字段，其他字段里的「第1-2章」不算
        self.assertNotIn('L1-05', text)

    def test_cards_the_writer_cannot_read_stop_the_brief(self):
        # 写正文时 outline_view.js --unit 认不出的卷纲（缺作用域行、旧的表格形单元），任务包也不收。
        self.put('大纲/卷纲_第1卷.md', '# 第一卷\n\n### 剧情单元 L1-01\n- 章节范围：第1-12章\n')
        missing_scope = self.call('1-12')
        self.assertEqual(missing_scope.returncode, 2)
        self.assertIn('单元编号注释', missing_scope.stderr)
        self.put('大纲/卷纲_第1卷.md', '# 第一卷\n\n## 剧情单元（反推）\n| 单元ID | 章节范围 |\n|---|---|\n| L1-1 | 第1-12章 |\n')
        table = self.call('1-12')
        self.assertEqual(table.returncode, 2)
        self.assertIn('--check --strict', table.stderr)

    def test_import_volume_template_passes_writer_gates(self):
        # 导入卷纲模板原样落盘要过取段器严格校验，写正文按单元取得到卡；填上章节范围后任务包也认得。
        doc = (ROOT / 'skills/story-import/references/structure-mapping-long.md').read_text(encoding='utf-8')
        after = doc.split('#### 目标格式模板（大纲/卷纲_第X卷.md）', 1)[1]
        template = after.split('```markdown\n', 1)[1].split('\n```\n', 1)[0]
        self.put('大纲/卷纲_第1卷.md', template.replace('第{A}-{B}章', '第1-25章') + '\n')
        volume = self.book / '大纲' / '卷纲_第1卷.md'
        view = lambda *args: run_node(SCRIPTS / 'outline_view.js', *args, volume)
        check = view('--check', '--strict')
        self.assertEqual(check.returncode, 0, check.stdout + check.stderr)
        self.assertIn('问题 0 ／ 告警 0', check.stdout)
        unit = view('--unit', 'L1-01')
        self.assertEqual(unit.returncode, 0, unit.stderr)
        self.assertIn('这段让读者图什么', unit.stdout)
        _, text = self.brief('1-12')
        self.assertIn('### 第一段剧情：{一句话} <!-- L1-01 -->', text)
        # 导入带的取段器副本与写作端是同一份，两边解析不会分叉。
        self.assertEqual((ROOT / 'skills/story-import/scripts/outline_view.js').read_bytes(),
                         (SCRIPTS / 'outline_view.js').read_bytes())

    def test_batch_bounds(self):
        too_many = self.call('1-21')
        self.assertEqual(too_many.returncode, 2)
        self.assertIn('最多 20 章', too_many.stderr)
        too_few = self.call('1-5')
        self.assertEqual(too_few.returncode, 2)
        self.assertIn('至少 10 章', too_few.stderr)
        for ch in range(1, 6):
            self.put(f'大纲/细纲_第{ch:03d}章.md', f'## 细纲（第 {ch} 章）\n')
        rerun_ok = self.call('1-5')  # 已有细纲落盘的章节返修无需额外参数直接放行
        self.assertEqual(rerun_ok.returncode, 0, rerun_ok.stderr)
        self.assertEqual(json.loads(rerun_ok.stdout)['chapters'], '1-5')
        partial = self.root / '半成品四章'
        write_files(partial, {
            **{f'正文/第{ch:03d}章_起笔.md': f'# 第{ch}章 起笔\n\n刚写了四章的半成品。\n' for ch in range(1, 5)},
            '大纲/卷纲_第1卷.md': '# 第一卷 卷纲\n\n### 第一段剧情：开局 <!-- L1-01 -->\n- 章节范围：第1-4章\n- 单元节拍/章功能分配：起笔\n',
        })
        partial_ok = self.call('1-4', project=partial)
        self.assertEqual(partial_ok.returncode, 0, partial_ok.stderr)
        self.assertEqual(json.loads(partial_ok.stdout)['chapters'], '1-4')
        info, text = self.brief('21-25')  # 全书最后一批可以不足 10 章
        self.assertIn('L1-02', text)
        self.assertIsNone(info['next'])
        beyond = self.call('20-30')
        self.assertEqual(beyond.returncode, 2)
        self.assertIn('正文只迁到第25章', beyond.stderr)

    def test_missing_volume_outline_stops(self):
        (self.book / '大纲' / '卷纲_第1卷.md').unlink()
        result = self.call('1-12')
        self.assertEqual(result.returncode, 2)
        self.assertIn('没有卷纲', result.stderr)


class VolumeTemplateContractTests(unittest.TestCase):
    """flow-opening-plan.md 的卷纲模板原样落盘，必须过取段器的严格校验。"""

    def test_template_passes_strict_check(self):
        doc = (ROOT / 'skills/story-long-write/references/flow-opening-plan.md').read_text(encoding='utf-8')
        template = template_block(doc, '卷纲')  # 与任务包同一取法：按围栏标签取
        with tempfile.TemporaryDirectory(prefix='volume-template-') as tmp:
            volume = write_text(Path(tmp) / '大纲' / '卷纲_第一卷.md', template + '\n')
            run = lambda *args: run_node(SCRIPTS / 'outline_view.js', *args, volume)
            check = run('--check', '--strict')
            self.assertEqual(check.returncode, 0, check.stdout + check.stderr)
            self.assertIn('问题 0 ／ 告警 0', check.stdout)
            unit = run('--unit', 'L1-01')
            self.assertEqual(unit.returncode, 0, unit.stderr)
            self.assertIn('### 第一段剧情：{一句话} <!-- L1-01 -->', unit.stdout)
            self.assertEqual(unit.stderr, '')


class Round21RegressionTests(unittest.TestCase):
    """Round 21 实战回归：女频末世路由/抑制反向副包、无 # 标题、导入时间锚、文风切片与无双分隔线。"""

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(prefix='round21-reg-')
        self.addCleanup(self.tmp.cleanup)
        self.book = Path(self.tmp.name) / '回归书'
        for sub in ('设定', '大纲', '正文', '追踪'):
            (self.book / sub).mkdir(parents=True, exist_ok=True)
        write_files(self.book, {
            '大纲/卷纲_第1卷.md': (
                '# 第一卷 卷纲\n\n### 第一段剧情：开局 <!-- L1-01 -->\n'
                '- 章节范围：第1-10章\n- 这段让读者图什么：压迫→反杀\n- 这段怎么排：第1章入局，第2章反打\n'
            ),
            '大纲/细纲_第001章.md': (
                '### 第 1 章：不坐公车办私事，先签潘明的调令\n'
                '- 属于哪段剧情：L1-01\n- 字数目标：2200 字\n'
                '- 目标情绪：紧绷→反杀\n- 主角目标/关键选择：拒背黑锅并反压筹码\n'
            ),
            '追踪/上下文.md': default_context_md(),
        })

    def put(self, rel, body):
        path = self.book / rel
        return write_json(path, body) if isinstance(body, (dict, list)) else write_text(path, body)

    def set_profile(self, genre, reader='', main_bench='无', *, extra=''):
        lines = ['# 题材定位', f'- 题材类型：{genre}']
        if reader:
            lines.append(f'- 目标读者：{reader}')
        if main_bench is not None:
            lines.append(f'- 主对标书：{main_bench}')
        return self.put('设定/题材定位.md', '\n'.join(lines) + '\n' + extra)

    def run_builder(self, chapter=1, *extra):
        return run_node(SCRIPTS / 'build_writer_prompt.js', '--project', self.book, '--chapter', chapter, *extra)

    def build_ok(self, chapter=1, *extra):
        res = self.run_builder(chapter, *extra)
        self.assertEqual(res.returncode, 0, res.stderr)
        return res.stdout

    def brief(self, task, *extra):
        res = run_node(SCRIPTS / 'build_architect_brief.js', '--project', self.book, '--task', task, *extra)
        self.assertEqual(res.returncode, 0, res.stderr)
        payload = json.loads(res.stdout)
        return payload, read_text(Path(payload['brief']))

    def brief_text(self, task, *extra):
        return self.brief(task, *extra)[1]

    def recall_short(self, project, stage, *, as_json=True):
        args = ['--stage', stage, '--project', project]
        if as_json:
            args.append('--json')
        res = run_node(SHORT_WRITE_SCRIPTS / 'recall_short_benchmark.js', *args)
        self.assertEqual(res.returncode, 0, res.stderr)
        return json.loads(res.stdout) if as_json else res.stdout

    def test_plain_heading_outline_copy_and_learn_heading_and_import_anchors(self):
        self.set_profile('官场商战', '男频')
        self.put('设定/文风.md', '# 本书文风\n\n## 原文语感锚点切片\n```text\n冯致远推回茶盒：“公职人员一分礼不碰。”\n```\n')
        ch1 = self.put('正文/第001章_不坐公车办私事，先签潘明的调令.md', '第1章 不坐公车办私事，先签潘明的调令\n周五下午，冯致远合上台账没碰复核表。\n')
        # 无 # 纯文本长标题不误报细纲照搬
        copy_res = run_node(SCRIPTS / 'check-outline-copy.js', ch1)
        self.assertEqual(copy_res.returncode, 0, copy_res.stdout + copy_res.stderr)
        # Ch2 能学习无 # 标题形态，导入书时间锚优先用 reveal_chapter，且语感锚点抽自 设定/文风.md
        self.put('大纲/细纲_第002章.md', (
            '### 第 2 章：会议室反将一军\n- 属于哪段剧情：L1-01\n- 字数目标：2200 字\n'
            '- 目标情绪：建压→爽\n- 主角目标/关键选择：拿出账册\n'
        ))
        self.put('追踪/_tracking-state.json', {
            'last_committed_chapter': 2,
            'context': {'position': {'story_time': '周六上午'}},
            'timeline': {
                'E001': {
                    'id': 'E001', 'story_time': '周五下午', 'objective_fact': '拒坐公车',
                    'reader_knowledge': '已揭示', 'reveal_status': '已揭示',
                    'reveal_chapter': 1, 'first_recorded_chapter': 2, 'updated_chapter': 2,
                },
            },
        })
        out2 = self.build_ok(2)
        self.assertIn('标题行（逐字照抄，勿按通用规则推导）：第2章 会议室反将一军', out2)
        self.assertIn('E001(第1章揭·周五下午)', out2)
        self.assertIn('来源：本书文风', out2)
        # build_architect_brief 不再产出双 --- 分隔线
        self.assertIsNone(re.search(r'---\s*\n\s*---', self.brief_text('outline', '--chapters', '1-2')))

    def test_only_explicit_same_genre_for_selected_book_allows_style(self):
        self.put('对标/冰原/拆文报告.md', '题材：科幻末世\n目标平台：番茄女频\n')
        self.put('对标/冰原/文风.md', '### 片段 A\n```text\n独特对标语感锚点。\n```\n')
        self.put('对标/冰原/章节/第1章_深度拆解.md', '- **原文引用**：不得从深度拆解带回原句。\n')
        for rows, allowed in [
            ('| 冰原 | 主 | 同题材 |\n| 冰原 | 辅 | 仅借结构 |', False),
            ('', False), ('| 他书 | 主 | 同题材 |', False), ('| 冰原 | 辅 | 同题材 |', False),
            ('| 冰原 | 主 | 非同题材 |', False), ('| 冰原 | 主 | 仅借结构 |', False),
            ('| 冰原 | 主 | 同题材 |\n| 冰原 | 主 | 仅借结构 |', False),
            ('| 冰原 | 主 | 同题材 |', True),
        ]:
            with self.subTest(rows=rows):
                self.set_profile('科幻末世', '女频', '冰原', extra=(
                    '- 题材参考包：末世规则科幻\n## 对标登记\n| 书名 | 引用强度 | 文风借用 |\n|---|---|---|\n' + rows))
                self.assertEqual('独特对标语感锚点' in self.build_ok(), allowed)
                result = run_node(SCRIPTS / 'recall_long_benchmark.js', '--project', self.book, '--stage', 'draft', '--json')
                self.assertEqual(result.returncode, 0, result.stderr)
                self.assertEqual('独特对标语感锚点' in result.stdout, allowed)
                self.assertNotIn('不得从深度拆解带回原句', result.stdout)
                self.assertNotIn('不得从深度拆解带回原句', self.build_ok())

    def test_long_structure_keeps_actions_without_quoted_dialogue(self):
        self.set_profile('悬疑', main_bench='灯塔', extra='- 题材参考包：悬疑灵异')
        self.put('对标/灯塔/章节/第1章_深度拆解.md',
                 '- **反应层**：\n| 层级 | 角色 | 反应 |\n|---|---|---|\n| 质疑 | 水手 | 退开“逐字反应”又喊‘单引原话’ |\n')
        self.put('对标/灯塔/拆文报告.md', '## 不建议模仿\n- 连续重复「逐字避坑」压过动作。\n')
        result = run_node(SCRIPTS / 'recall_long_benchmark.js', '--project', self.book, '--stage', 'draft', '--json')
        self.assertEqual(result.returncode, 0, result.stderr)
        for text in [self.build_ok(), result.stdout]:
            self.assertIn('退开', text)
            self.assertIn('压过动作', text)
            self.assertNotIn('逐字反应', text)
            self.assertNotIn('单引原话', text)
            self.assertNotIn('逐字避坑', text)
        self.assertNotIn('逐字避坑', self.brief_text('world'))
        self.put('对标/灯塔/剧情/README.md',
                 '## 剧情单元清单\n| 剧情单元 | 类型 | 结局变化 |\n|---|---|---|\n'
                 '| [登船](登船「初版」.md) | 主线 | 他拍桌说“目录原话” |\n')
        result = run_node(SCRIPTS / 'recall_long_benchmark.js', '--project', self.book, '--stage', 'volume', '--json')
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn('登船「初版」.md', result.stdout)
        self.assertIn('拍桌', result.stdout)
        self.assertNotIn('目录原话', result.stdout)

    def test_paragraph_rhythm_requires_explicit_decision(self):
        for mode, relaxed in [('', False), ('舒展', True), ('不要舒展', False)]:
            self.set_profile('神豪 / 末世囤货', extra=f'- 题材参考包：古代种田经商\n- 段落节奏：{mode}')
            result = node_eval(
                'const ctl=require(process.argv[1]);'
                'console.log(ctl.paragraphRhythm("他推开了门。",process.argv[2]).relaxed_genre);',
                SCRIPTS / 'storyctl.js', self.book,
            )
            self.assertEqual(json.loads(result.stdout), relaxed)
            self.assertEqual('段均可到 40 字' in self.build_ok(), relaxed)

    def test_corrupt_state_slices_and_outline_contracts(self):
        self.set_profile('双男主 / 甜宠 / 娱乐圈', '女频', extra='- 题材参考包：双男主')
        # 5) 设定/文风.md 无二级子标题但有 ```text 代码块时仍可抽取语感切片
        self.put('设定/文风.md', '# 本书文风\n\n```text\n雨声砸在石阶上，他把铁匣扣死，只回了一个字：“走。”\n```\n')
        self.assertIn('雨声砸在石阶上', self.build_ok(1))
        (self.book / '设定' / '文风.md').unlink()

        # 6) 损毁 _tracking-state.json 时必须显式报错（禁止 rc=0 静默放行）
        self.put('追踪/_tracking-state.json', '{BROKEN_JSON')
        r_corrupt = self.run_builder(1)
        self.assertNotEqual(r_corrupt.returncode, 0)
        self.assertIn('_tracking-state.json', r_corrupt.stderr + r_corrupt.stdout)
        (self.book / '追踪' / '_tracking-state.json').unlink()

        # 7) check-outline-contract.js 传目录给友好报错而非裸 EISDIR，且 evidence 不拼接布尔值 true
        oc_dir = run_node(SCRIPTS / 'check-outline-contract.js', '--json', self.book / '大纲')
        self.assertEqual(oc_dir.returncode, 1)
        self.assertNotIn('EISDIR', oc_dir.stdout)
        self.assertIn('目录', oc_dir.stdout)
        oc_file = run_node(SCRIPTS / 'check-outline-contract.js', '--json', self.book / '大纲' / '细纲_第001章.md')
        self.assertNotIn('）：true', oc_file.stdout)

        # 8) check-outline-copy.js 豁免 细纲「章尾钩子」里的预设原话
        self.put('大纲/细纲_第001章.md', (
            '### 第 1 章：暗账\n- 字数目标：2200 字\n- 目标情绪：压抑→反击\n'
            '- 主角目标/关键选择：亮账册\n'
            '- 章尾钩子：“明早九点带着公章去税务局补缴这三百万欠税吧。”\n'
        ))
        ch1 = self.put('正文/第001章_暗账.md', (
            '# 第1章 暗账\n\n他把账簿推回桌面，抬头看着慌了神的经理。\n'
            '“明早九点带着公章去税务局补缴这三百万欠税吧。”\n'
        ))
        cp = run_node(SCRIPTS / 'check-outline-copy.js', ch1)
        self.assertEqual(cp.returncode, 0, cp.stdout + cp.stderr)

        # 主类型和频道只作背景，主会话登记题材包。
        write_files(self.book, {
            '设定/题材定位.md': '# 题材定位\n- 主类型：星际向哨\n- 题材参考包：女频末世天灾囤货\n- 频道：女频\n- 主对标书：无\n',
            '大纲/卷纲_第一卷.md': (
                '# 第一卷 卷纲\n\n## 本卷剧情 <!-- 全卷 -->\n\n'
                '### 第一段：七日狂囤与合闸建堡（第1–3章）\n'
                '- 这段让读者图什么：倒计时搬空冷库并唤醒精神海\n'
                '- 这段怎么排：第1章验真立约，第2章狂囤建堡，第3章破冰反杀\n'
            ),
            '大纲/细纲_第001章.md': (
                '### 第 1 章：荒星合闸\n'
                '- 所属剧情段：第一段（第1–3章）\n- 字数目标：2200 字\n- 目标情绪：紧迫→掌控\n'
                '- 主角目标/关键选择：锁死冷库并接管防线\n'
                '- 章首钩子：“这纸卖身契你留着擦鞋吧，冷库钥匙归我了！”\n'
            ),
        })
        if (self.book / '正文').exists():
            shutil.rmtree(self.book / '正文')
        sci_out = self.build_ok(1)
        self.assertIn('主流派包：agent-references/genre-styles/女频末世天灾囤货.md', sci_out)
        self.assertIn('星际向哨', sci_out)
        self.assertIn('首章尚无前文标题参照', sci_out)
        self.assertIn('召回降档：成立', sci_out)

        # R049 回归：build_architect_brief.js 与 build_writer_prompt.js 共用路由（支持主类型/频道/防纯爱误劫持）
        arch_sci_out, _ = self.brief('world')
        self.assertTrue(any(name.startswith('genre-styles/女频末世天灾囤货.md') for name in arch_sci_out['includes']), arch_sci_out['includes'])

        # 本书显式指定 官场商战职场.md 的职场博弈切片，且 architect 同路由
        self.put('设定/题材定位.md', '# 题材定位\n- 题材参考包：官场商战职场\n- 子类型：实业崛起 / 职场博弈\n- 目标读者：男频\n- 主对标书：无\n')
        ind_out = self.build_ok(1)
        self.assertIn('主流派包：agent-references/genre-styles/官场商战职场.md', ind_out)
        self.assertIn('切片 B：职场博弈', ind_out)
        arch_ind, _ = self.brief('world')
        self.assertTrue(any(name.startswith('genre-styles/官场商战职场.md') for name in arch_ind['includes']))

        # R049 回归：BG 言情带「纯爱」时 build_architect_brief 不再误劫持进 双男主.md
        self.set_profile('古代情缘 / 宿敌 / 纯爱', '女频', extra='- 题材参考包：古言宅斗重生')
        arch_bg_inc = self.brief('world')[0]['includes']
        self.assertTrue(any(name.startswith('genre-styles/古言宅斗重生.md') for name in arch_bg_inc), arch_bg_inc)
        self.assertFalse(any(name.startswith('genre-styles/双男主.md') for name in arch_bg_inc), arch_bg_inc)

        # R049 回归：author_memory_commit.js --help 列出 --genre 与 --workflow
        mem_help = run_node(SCRIPTS / 'author_memory_commit.js', '--help')
        self.assertEqual(mem_help.returncode, 0)
        self.assertIn('--genre', mem_help.stdout)
        self.assertIn('--workflow', mem_help.stdout)

        # R089 回归 1：保留旧流派标签，按显式包名加载
        self.put('设定/题材定位.md', '# 题材定位\n- **书名**：测试书\n- **流派**：豪门虐恋追妻\n- 题材参考包：豪门虐恋追妻\n- **目标读者**：女频\n- **主对标书**：无\n')
        r089_out = self.build_ok(1)
        self.assertIn('主流派包：agent-references/genre-styles/豪门虐恋追妻.md（置信度 high）', r089_out)
        self.assertNotIn('主流派包：agent-references/genre-styles/通用长篇.md', r089_out)
        self.assertTrue(any(name.startswith('genre-styles/豪门虐恋追妻.md') for name in self.brief('world')[0]['includes']))

        # R089 回归 2：长程时间锚点满载长时间戳时，绝不输出 0 字空摘要条目，宁可少留 1 条也保证每条带可读摘要
        long_timeline = {
            f'E{idx:03d}': {
                'id': f'E{idx:03d}', 'story_time': st, 'objective_fact': fact, 'reader_knowledge': fact,
                'reveal_status': '已揭示', 'reveal_chapter': idx, 'characters': ['许明棠', '梁景行'],
                'first_recorded_chapter': idx, 'updated_chapter': idx,
            }
            for idx, (st, fact) in enumerate([
                ('10月8日上午十一点（冷静期第7天）', '梁母携方知韵拍十万支票上门被老藏家打脸'),
                ('10月10日上午至雨夜（冷静期第9天）', '许明棠提前两天交付册页全票获博物院特聘函'),
                ('10月13日清晨（冷静期第12天）', '许明棠在恒温库测出加湿器水样十点二强碱'),
                ('10月16日傍晚（冷静期第15天）', '梁景行递交三百八十万五年劳务补结协议认错'),
                ('10月19日上午（冷静期第18天）', '梁景行出示红章注销回执反杀亲妈起拍价翻倍'),
            ], start=5)
        }
        self.put('追踪/_tracking-state.json', {
            'schema_version': 1, 'last_committed_chapter': 9, 'state_revision': 9,
            'context': {
                'position': {'volume': '第一卷', 'volume_start_chapter': 1, 'story_time': '10月19日上午十点半（冷静期第18天）', 'scene': '展厅'},
                'long_term_constraints': [], 'active_character_names': [], 'continuity_risks': [],
                'recent_chapters': [], 'next_chapter_commitments': [],
            },
            'characters': {}, 'foreshadow': {}, 'timeline': long_timeline, 'wordcount_records': {},
        })
        prompt_p, _ = self.build_ok(1).split('以下不进 prompt', 1)
        anchor_sec = prompt_p.split('——— 近期时间锚点', 1)[1].split('\n\n——— ', 1)[0]
        anchor_lines = anchor_sec.split('\n')[1:]
        anchor_body = '\n'.join(anchor_lines).strip()
        self.assertLessEqual(len(anchor_body.replace('\n', '')), 180, anchor_body)
        items = [seg for seg in anchor_lines[1].split('；') if seg.strip()]
        self.assertGreaterEqual(len(items), 2, items)
        for item in items:
            after_paren = item.rsplit(')', 1)[-1]
            self.assertGreaterEqual(len(after_paren), 6, f'空摘要或过度截断的时间锚点条目: {item!r}')

        # WS4 回归：writer prompt 必须注入精炼写作硬底线，并更新语感切片引导语
        for needle in (
            '——— 写作硬底线 ———',
            '叙述保住人物内心盘算和自然口语',
            '短对话直接交锋',
            '关键道具和证物',
            '反派要按私心反咬设阻',
            '只学口语连接、句长断行与对话推进感',
        ):
            self.assertIn(needle, prompt_p)

    def test_v5_genre_pack_section_split_and_fallback(self):
        """v5 题材包按节分读：架构师仅拿 1–3 节（不含 4–5 节），写手拿 4–5 节（不含 1–3 节），非标包优雅回退。"""
        v5_js = r"""
const assert = require('node:assert/strict');
const { sliceGenrePack, extractGenreProseTechniques } = require('./skills/story-long-write/scripts/build_writer_prompt.js');
const { sliceGenrePack: archSlice } = require('./skills/story-long-write/scripts/build_architect_brief.js');

assert.equal(sliceGenrePack, archSlice);

const v5Sample = `---
genre: 测试题材
aliases: [测试]
---
# 长篇题材包：测试题材

> 核心底线：反派按私心反咬。

## 1. 故事线设计
主轴推进：先受阻再破局。

## 2. 常见剧情设计
黄金三章：首章抛硬账单。

## 3. 人物设计
主角清醒，反派有牙齿。

## 4. 正文技巧
- 对白净白短打，砍无功能材质贴纸。
- ✅ 高分改写法：实戏示范文本。

## 5. 案例片段
### 片段一：测试原文
\`\`\`text
“这账怎么算？”
\`\`\`
- **学什么**：短打对白推进。
`;

const archRes = sliceGenrePack(v5Sample, [1, 2, 3]);
assert.equal(archRes.sliced, true);
assert.ok(archRes.text.includes('# 长篇题材包：测试题材'));
assert.ok(archRes.text.includes('> 核心底线：反派按私心反咬。'));
assert.ok(archRes.text.includes('## 1. 故事线设计'));
assert.ok(archRes.text.includes('## 2. 常见剧情设计'));
assert.ok(archRes.text.includes('## 3. 人物设计'));
assert.ok(!archRes.text.includes('## 4. 正文技巧'));
assert.ok(!archRes.text.includes('## 5. 案例片段'));
assert.ok(!archRes.text.includes('genre: 测试题材'));

const tech = extractGenreProseTechniques(v5Sample);
assert.ok(tech && tech.includes('对白净白短打'));
assert.ok(!tech.includes('## 1. 故事线设计'));
assert.ok(!tech.includes('## 5. 案例片段'));

const legacySample = `---
genre: 旧包
---
# 旧版流派包

## 1. 定位、平台与读者期待
旧内容。

## 6. 真·网文原文语感切片
### 切片 A
\`\`\`text
旧切片。
\`\`\`
`;

const fbArch = sliceGenrePack(legacySample, [1, 2, 3]);
assert.equal(fbArch.sliced, false);
assert.equal(fbArch.text, legacySample);
assert.equal(extractGenreProseTechniques(legacySample), null);
console.log('V5_SLICE_UNIT_OK');
"""
        unit_res = node_eval(v5_js, cwd=ROOT, expect=None)
        self.assertEqual(unit_res.returncode, 0, unit_res.stderr + unit_res.stdout)
        self.assertIn('V5_SLICE_UNIT_OK', unit_res.stdout)

        # 端到端检验：若 豪门虐恋追妻.md 已切为 v5 五段结构，架构师任务包只含 1–3 节、写手 prompt 注入 4. 正文技巧 + 5. 案例片段且不含 1–3 节
        pack_text = read_text(ROOT / 'skills/story-long-write/references/genre-styles/豪门虐恋追妻.md')
        if '## 1. 故事线设计' in pack_text:
            self.put('设定/题材定位.md', '# 题材定位\n- **书名**：测试书\n- **流派**：豪门虐恋追妻\n- 题材参考包：豪门虐恋追妻\n- **目标读者**：女频\n- **主对标书**：无\n')
            arch_payload, arch_body = self.brief('world')
            self.assertIn('genre-styles/豪门虐恋追妻.md（1–3节：故事线/剧情/人物）', arch_payload['includes'])
            for needle in ('## 1. 故事线设计', '## 2. 常见剧情设计', '## 3. 人物设计'):
                self.assertIn(needle, arch_body)
            for absent in ('## 4. 正文技巧', '## 5. 案例片段'):
                self.assertNotIn(absent, arch_body)

            writer_prompt, writer_report = self.build_ok(1).split('以下不进 prompt', 1)
            for needle in ('仅读 4. 正文技巧 与 5. 案例片段；已注入下方', '——— 流派正文技巧（豪门虐恋追妻 · 4. 正文技巧）———', '——— 语感锚点切片'):
                self.assertIn(needle, writer_prompt)
            for absent in ('## 1. 故事线设计', '## 2. 常见剧情设计', '## 3. 人物设计'):
                self.assertNotIn(absent, writer_prompt)
            self.assertIn('流派正文技巧：已注入「豪门虐恋追妻」4. 正文技巧', writer_report)

    def test_benchmark_auto_recalls_emotion_rhythm_guardrails_and_high_strength(self):
        # 拆文→写作增强：表格填「引用强度：高」也可识别主对标；即便召回降档成立且 设定/文风.md 含普通代码块，
        # 仍自动注入主对标 情绪模块(EM-xxx)、节奏循环(RH-xxx)、不建议模仿/分层模仿要点 与 基调匹配原文切片。
        bench = '对标拆文样板书'
        write_files(self.book, {
            '设定/题材定位.md': (
                '# 题材定位\n- 题材类型：都市高武异能\n- 题材参考包：都市高武异能\n## 对标登记\n'
                '| 书名 | 题材类型 | 引用强度 | 用途 | 文风借用 |\n|---|---|---|---|---|\n'
                f'| {bench} | 都市高武异能 | 高 | 节奏与语感主对标 | 同题材 |\n'
            ),
            '设定/文风.md': '# 本书文风\n竖屏自然呼吸。\n```text\n示例面板：气血+10\n```\n',
            f'对标/{bench}/文风.md': (
                f'# {bench} 文风\n\n## 分层模仿建议\n'
                '- 基础层（必学）：短对白快推，叙述默认句号\n'
                '- 适配层（当前项目）：保留三级参照，不搬道士僵尸专名\n\n'
                '## 原文锚点片段\n\n'
                '### 片段 A — 基调：开篇钩子/紧张\n```text\n开篇钩子原文切片测试文本。\n```\n\n'
                '### 片段 B — 基调：爽点/打脸\n```text\n爽点打脸原文切片测试文本。\n```\n\n'
                '### 片段 C — 基调：轻松日常\n```text\n日常换气原文切片测试文本。\n```\n\n'
                '## 不建议模仿\n- 感叹号刷屏过密。\n- 配角围观三连呼降智且反复报流水账；\n'
            ),
            f'对标/{bench}/剧情/情绪模块.md': (
                '# 情绪模块\n\n## 可复现模块卡\n\n### EM-001 三级参照打脸\n'
                '| 字段 | 内容 |\n|---|---|\n'
                '| 读者想看什么 | 冷门专精越级破限 |\n'
                '| 情绪链 | 群嘲 → 三级垫脚 → 一击碾穿 → 权威重评 |\n'
                '| 戏剧单元 | 公开考核反杀 |\n| 不可照搬 | 原书人名与道具 |\n'
            ),
            f'对标/{bench}/剧情/节奏.md': (
                '# 节奏索引\n\n## 爽点循环索引\n'
                '| 循环ID | 章节范围 | 铺垫层 | 释放层 | 反应层 | 衔接层/新钩子 | 强度递进 |\n'
                '|---|---|---|---|---|---|---|\n'
                '| RH-001 | 第1-2章 | 选冷门遭嘲 | 越级一击破限 | 权威失态重评 | 触发新能力 | 首轮强 |\n'
            ),
        })
        prompt_body, report_body = self.build_ok(1).split('以下不进 prompt', 1)
        for needle in (
            'EM-001 三级参照打脸', 'RH-001', f'——— 主对标「{bench}」避坑与写法要点',
            '感叹号刷屏过密；配角围观三连呼降智且反复报流水账', '适配层（当前项目）',
        ):
            self.assertIn(needle, prompt_body)
        self.assertNotIn('。；', prompt_body)
        self.assertNotIn('；；', prompt_body)
        for needle in (f'主对标「{bench}」文风原文锚点', '主对标结构参考：已从', '主对标避坑：已从'):
            self.assertIn(needle, report_body)

        # 细纲用词变化不应暗中改变例段顺序，候选由写手审读取舍
        self.put('大纲/细纲_第001章.md', (
            '### 第 1 章：炖肉换气\n- 所属剧情段：U1-1\n- 目标情绪：轻松日常烟火暖意\n'
            '- 主角目标/关键选择：回屋炖肉换气，化开家里紧绷气氛\n- 核心事件：买肉回家做晚饭，日常换气\n'
        ))
        after = self.build_ok(1).split('以下不进 prompt', 1)[0]
        self.assertIn('【片段 A — 基调：开篇钩子/紧张】', after)
        self.assertNotIn('【片段 C — 基调：轻松日常】', after)

    def test_architect_brief_injects_layered_benchmark_world_volume_outline(self):
        # L1-L6 全链路规划侧注入：world(核心梗八二微创新+表里关系+金手指) / volume(总节奏+强关联剧情链+单元) / outline(黄金三章+单元链+EM/RH/TR+改编检查)
        bench = '全链路对标样板'
        sec_bench = '副标权谋样板'
        write_files(self.book, {
            '设定/题材定位.md': (
                '# 题材定位\n- 书名：测试新书\n- 题材类型：传统玄幻仙侠\n- 题材参考包：传统玄幻仙侠\n- 目标读者：男频\n'
                f'## 对标登记\n- 主对标书：{bench}\n| 书名 | 题材类型 | 引用强度 | 用途 | 文风借用 |\n|---|---|---|---|---|\n'
                f'| {bench} | 传统玄幻仙侠 | 主 | 核心结构与节奏主对标 | 同题材 |\n'
                f'| {sec_bench} | 历史架空权谋 | 辅 | 借鉴宗门暗线博弈 |\n'
            ),
            f'对标/{bench}/拆文报告.md': (
                f'# 拆文报告：{bench}\n\n## 核心发现\n1. 前三章用退婚赌约叠加宗门大比倒计时快速立住追读。\n\n'
                '## 读者在追什么\n看废材以冷门剑诀破境并夺回掌门信物。\n\n## 不建议模仿\n- 中段连排三场同类擂台战显腻。\n'
            ),
            f'对标/{bench}/剧情/故事线.md': (
                '## 故事框架\n| 项目 | 内容 |\n|---|---|\n| 框架类型 | 升级流 |\n'
                '| 核心梗母本 / 微创新切口 | 废材越级逆袭｜题材惯例（八成）：退婚压迫+大比翻盘｜微创新（两成）：以账本算力拆解剑招 |\n'
            ),
            f'对标/{bench}/角色/角色关系.md': (
                '| 关系ID | 主体 → 客体 | 关系动作/类型 | 表面关系 | 真实关系 | 触发事件 | 双方得失 | 变化后状态 | 证据等级 | 证据 | 关系阵营 | 知情状态 |\n'
                '|---|---|---|---|---|---|---|---|---|---|---|---|\n'
                '| R01 | 主角 → 执事长老 | 师徒/控制 | 慈祥授业恩师 | 暗中抽血炼丹死敌 | 第5章验药 | 长老瞒天过海 | 主角暗察异常 | A | Ch5 | 死敌 | 单方知情信息差 |\n'
            ),
            f'对标/{bench}/设定/世界观/金手指.md': '# 金手指\n类型：推演残玉｜核心机制：消耗灵石推演招式破绽，每阶有日耗上限。\n',
            f'对标/{bench}/剧情/README.md': (
                '# 剧情目录索引\n\n## 剧情链清单\n| 链ID | 链名 | 包含单元（按序） | 关联强度 | 跨单元升级逻辑 |\n|---|---|---|---|---|\n'
                '| C1 | 宗门三连大比 | 退婚大比 → 秘境夺魁 → 长老审判 | 强关联不可拆 | 赌注由个人清白升至宗门掌权 |\n\n'
                '## 剧情单元清单\n| 剧情单元 | 类型 | 桥段标签 | 章节范围与体量 | 所属剧情链 | 情绪起伏 | 结局净影响 | 适配前提 |\n'
                '|---|---|---|---|---|---|---|---|\n'
                '| `退婚大比.md` | 复仇 | 打脸,越级反杀 | 第1-6章（约1.5万字） | C1 | 压抑→反杀 | 夺回信物并震慑执事 | 需公开见证场与前置筹码 |\n'
            ),
            f'对标/{bench}/剧情/退婚大比.md': (
                '| 项目 | 内容 |\n|---|---|\n'
                '| 概要 | 主角在公开宗门校场以冷门招式破局反杀 |\n'
                '| 因果链 | 遭退婚羞辱 → 立三月赌约 → 校场一招反杀 → 夺回信物 |\n'
                '| 情绪起伏 | 憋屈压抑 → 亮牌震慑 |\n'
                '| 结局净影响 | 主角晋升内门，执事长老暗结死仇 |\n'
                '| 适配前提 | 需前置章由主角亲手拿到破绽证据 |\n'
            ),
            f'对标/{bench}/剧情/节奏.md': (
                '# 节奏索引\n\n## 全书情绪节奏总览\n- 爽点频率：每3章小爽点，每10章大高潮\n\n'
                '## 循环单元\n- 小循环（2-4章）：压迫立赌→反预期破局→权威重评\n\n'
                '## 关键信息推进表\n| 章节/范围 | 关键信息 | 扩写方式 | 读者与角色信息差 | 推进功能 | 节奏效果 | 关联剧情/模块 |\n'
                '|---|---|---|---|---|---|---|\n'
                '| 第2章 | 残玉显露执事改账破绽 | 对话试探+证据留痕 | 读者与主角已知，执事未知 | 蓄力埋钩 | 加速 | 退婚大比 / EM-001 |\n\n'
                '## 爽点循环索引\n| 循环ID | 章节范围 | 铺垫层 | 释放层 | 反应层 | 衔接层/新钩子 | 强度递进 |\n'
                '|---|---|---|---|---|---|---|\n'
                '| RH-001 | 第1-3章 | 当众压价退婚 | 校场越级破招 | 执事失态改口 | 触发秘境试炼 | 首轮爆 |\n\n'
                '## 情绪触动点索引\n| 触动点ID | 章节 | 触发事件 | 目标读者情绪 | 爆发点 | 余波/冷却 | 复现提示 |\n'
                '|---|---|---|---|---|---|---|\n'
                '| TR-001 | 第3章 | 当众拆穿假账 | 爽/打脸 | 甩出印泥对账单 | 宗主破例保人 | 留信息差压迫链 |\n'
            ),
            f'对标/{bench}/剧情/情绪模块.md': (
                '# 情绪模块\n\n## 读者需求 / 情绪引擎\n| 读者需求 | 本书满足方式 | 证据 | 持续追读机制 | 可迁移边界 |\n|---|---|---|---|---|\n'
                '| 替代复仇 | 公开校场拿实证反杀 | Ch3 | 引出幕后长老线 | 换世界观与道具 |\n\n'
                '## 可复现模块卡\n\n### EM-001 公开对赌反杀\n'
                '- **读者想看什么**：低位者借规则漏洞反杀高位压迫\n'
                '- **情绪链**：羞辱压迫 → 留证蓄力 → 公开亮牌 → 权威重评\n'
                '- **戏剧单元**：公开场合借规则反制\n'
                '- **可替换项**：\n  - 身份替换为职场新人或边关小卒\n  - 证物替换为合同或兵符\n'
                '- **不可照搬**：原书宗门名与残玉设定\n- **关联节奏**：RH-001 / TR-001\n'
            ),
            f'对标/{bench}/章节/第1章_深度拆解.md': (
                '**开篇钩子**：类型冲突 | 校场退婚加赔款倒计时 | 效果：三段直入生死赌局\n'
                '**爽点分析**：越级破招预热\n**章尾钩子**：底牌残玉初显破绽\n'
                '**可借鉴要素**：用具体账单数字替代空洞羞辱台词\n'
            ),
            f'对标/{sec_bench}/文风.md': '# 副标文风\n绝不能泄漏副标文风正文。\n',
            f'对标/{sec_bench}/剧情/情绪模块.md': '### EM-010 朝堂借刀反制\n| 字段 | 内容 |\n|---|---|\n| 情绪链 | 示弱引敌→借刀反杀 |\n',
        })

        # 1) --task world 注入宏观核心梗(八二微创新) + 表里关系张力 + 金手指 + 避坑
        world_body = self.brief_text('world')
        for needle in ('核心梗母本 / 微创新切口', '题材惯例（八成）', '慈祥授业恩师', '暗中抽血炼丹死敌', '推演残玉'):
            self.assertIn(needle, world_body)
        self.assertNotIn('绝不能泄漏副标文风正文', world_body)

        # 2) --task volume 注入总节奏 + 【强关联不可拆】剧情链 C1 + 适应性改编预检
        vol_body = self.brief_text('volume', '--volume', '1')
        for needle in ('【不可拆散】', '退婚大比 → 秘境夺魁 → 长老审判', '剧情链安排与改写前核对'):
            self.assertIn(needle, vol_body)

        # 3) --task outline --chapters 1-3 注入黄金三章 + 匹配单元与强关联链 + EM(含可替换项)/RH/TR/信息推进 + 副对标结构
        self.put('大纲/卷纲_第一卷.md', (
            '# 第一卷 卷纲\n\n## 本卷剧情 <!-- 全卷 -->\n\n### 第一段剧情：退婚大比反杀 <!-- L1-01 -->\n'
            '- 章节范围：第1-3章\n- 这段让读者图什么：遭退婚羞辱后借规则反杀夺回信物\n'
            '- 这段怎么排：第1章立赌，第2章拿破绽，第3章公开打脸\n'
        ))
        out_body = self.brief_text('outline', '--chapters', '1-3')
        for needle in (
            '主对标黄金三章深度拆解参考', '用具体账单数字替代空洞羞辱台词', '所属【不可拆散】剧情链 C1',
            '可替换：身份替换为职场新人或边关小卒', 'TR-001', '信息推进参考', '副对标「副标权谋样板」',
        ):
            self.assertIn(needle, out_body)
        self.assertNotIn('绝不能泄漏副标文风正文', out_body)

        # 4) --rules-only 严禁注入项目对标内容（保持 doc-budget 确定性）
        self.assertNotIn('核心梗母本 / 微创新切口', self.brief_text('world', '--rules-only'))

    def test_writer_prompt_full_layer_benchmark_and_entity_state_recall(self):
        # 验证正文组装脚本：L3/L6 对标全字段(多行EM可替换项/关联RH+TR/信息推进/对白模式/技法公式卡/黄金三章/副对标) + 实体与状态多路精准召回(含久别重逢+超8条到期伏笔+关系+设定)
        bench = '全层正文对标'
        foreshadow = {
            f'F00{i}': {
                'id': f'F00{i}', 'summary': f'远期常规伏笔{i}', 'planted_chapter': 1,
                'planned_resolution_chapter': 80 + i, 'status': '已埋', 'importance': '高', 'updated_chapter': 1,
            }
            for i in range(1, 10)
        }
        foreshadow['F010'] = {
            'id': 'F010', 'summary': '周管事私刻库房铜印的暗格钥匙藏在账房', 'planted_chapter': 1,
            'planned_resolution_chapter': 3, 'status': '已埋', 'importance': '低', 'updated_chapter': 1,
        }
        # 严格合法 _tracking-state.json（characters 仅含 tracking_commit 规定的 8 字段；末次活跃章由 timeline + 逐章记录推导）
        # 回归：第 6 章摘要仅在幕后顺口提及「周管事」，绝不可把其末次活跃章误抬成第 6 章（应保持第 2 章）
        state = {
            'schema_version': 4, 'book_title': '测试新书', 'last_committed_chapter': 9, 'imported_through_chapter': 0,
            'state_revision': 9,
            'context': {
                'position': {'volume': '第一卷', 'volume_start_chapter': 1, 'story_time': '秋分次日辰时', 'scene': '账房'},
                'long_term_constraints': [], 'active_character_names': ['沈青河'], 'continuity_risks': [],
                'recent_chapters': [
                    {'chapter': 9, 'summary': '沈青河暗查账房锁芯'},
                    {'chapter': 6, 'summary': '沈青河提醒账房把柴房里的周管事看紧些，待后续公议作证'},
                ],
                'next_chapter_commitments': [],
            },
            'characters': {
                '沈青河': {
                    'identity': '外门记账弟子', 'location': '账房', 'goal': '当众掀翻假账', 'state': '左臂轻伤但神智清醒',
                    'abilities_resources': ['怀揣真账底本', '半枚传讯玉简'], 'relationships': ['与周管事暗结死仇'],
                    'knowledge': ['已知铜印刻痕缺角'], 'open_threads': ['三日内须交库银复核'],
                },
                '周管事': {
                    'identity': '外门库房管事', 'location': '偏殿', 'goal': '栽赃沈青河顶罪', 'state': '色厉内荏',
                    'abilities_resources': ['私刻假铜印'], 'relationships': ['受内门二长老暗中庇护'],
                    'knowledge': ['以为真底本已被烧毁'], 'open_threads': ['补平三百两亏空'],
                },
            },
            'foreshadow': foreshadow,
            'timeline': {
                'E001': {
                    'id': 'E001', 'story_time': '立秋初一', 'objective_fact': '周管事私刻铜印',
                    'reader_knowledge': '账房铜印留有缺角', 'reveal_status': '已揭示', 'reveal_chapter': 2,
                    'characters': ['周管事'], 'first_recorded_chapter': 2, 'updated_chapter': 2,
                },
            },
            'wordcount_records': {},
        }
        write_files(self.book, {
            '设定/题材定位.md': f'# 题材定位\n- 书名：测试新书\n- 题材类型：传统玄幻仙侠\n- 题材参考包：传统玄幻仙侠\n- 目标读者：男频\n## 对标登记\n- 主对标书：{bench}\n| 书名 | 引用强度 | 文风借用 |\n|---|---|---|\n| {bench} | 主 | 同题材 |\n',
            f'对标/{bench}/文风.md': (
                f'# {bench} 文风\n\n## 对白推拉与打脸反应模式\n'
                '- 对白推拉方式：反派先甩死规矩压场，主角只回一句数字铁证封死。\n'
                '- 打脸与围观反应：先拍掌事变脸，再给长老低声重评。\n\n'
                '## 高网感技法公式卡\n| 场景标签 | 技法公式 | 短例/出处 | 适用边界 |\n|---|---|---|---|\n'
                '| 对质打脸 | 留证静听→抛硬账单→对手自乱阵脚 | Ch3 | 公开场适用 |\n'
                '| 日常换气 | 拌嘴算小账→带出下轮危机钩 | Ch6 | 缓冲章适用 |\n\n'
                '## 原文锚点片段\n\n### 片段 A — 基调：爽/打脸｜场景：公开对质\n**示范点**：短对白甩铁证压场\n'
                '```text\n他把账簿往石案上一拍，灰尘震起半寸：“差三百两，谁填？”\n```\n\n'
                '### 片段 B — 基调：轻松｜场景：日常拌嘴\n**示范点**：烟火气松弛对话\n'
                '```text\n锅里炖着老鸭汤，师弟蹲在灶边数铜板。\n```\n'
            ),
            f'对标/{bench}/剧情/情绪模块.md': (
                '### EM-001 公开账单反杀\n- **读者想看什么**：用硬账单逼贪腐上司当众破防\n'
                '- **情绪链**：被扣黑锅 → 甩原账 → 当众重评\n- **戏剧单元**：账册对质翻盘\n'
                '- **可替换项**：\n  - 账册换成体检报告或契约\n- **不可照搬**：原书角色名\n- **关联节奏**：RH-002 / TR-002\n'
            ),
            f'对标/{bench}/剧情/节奏.md': (
                '## 关键信息推进表\n| 章节/范围 | 关键信息 | 扩写方式 | 读者与角色信息差 | 推进功能 | 节奏效果 | 关联剧情/模块 |\n'
                '|---|---|---|---|---|---|---|\n'
                '| 第2章 | 暗账印泥真伪 | 对质亮证 | 读者知印泥有假，对手不知 | 释放打脸 | 爆发 | EM-001 |\n\n'
                '## 爽点循环索引\n| 循环ID | 章节范围 | 铺垫层 | 释放层 | 反应层 | 衔接层/新钩子 | 强度递进 |\n'
                '|---|---|---|---|---|---|---|\n'
                '| RH-001 | 第1章 | 杂役受气 | 练气成功 | 同门侧目 | 进外门 | 弱 |\n'
                '| RH-002 | 第2-3章 | 当众扣黑锅 | 亮假印泥账册 | 执事失态改口 | 牵出内门大长老 | 强 |\n\n'
                '## 情绪触动点索引\n| 触动点ID | 章节 | 触发事件 | 目标读者情绪 | 爆发点 | 余波/冷却 | 复现提示 |\n'
                '|---|---|---|---|---|---|---|\n'
                '| TR-001 | 第1章 | 挨鞭子 | 压抑 | 忍住不出声 | 暗记仇 | 留隐忍线 |\n'
                '| TR-002 | 第3章 | 甩出假印泥账单 | 爽/打脸 | 执事手抖打翻茶盏 | 宗主封库查账 | 留新敌钩 |\n'
            ),
            f'对标/{bench}/章节/第1章_深度拆解.md': '**开篇钩子**：当众查账栽赃\n**可借鉴要素**：三句对白直接点明生死赌注\n',
            '设定/角色/沈青河.md': '姓名：沈青河\n性格与反差：外冷内狠、极度护短\n说话风格：短句直怼，爱拿数字算账\n',
            '设定/世界观/宗门律例.md': (
                '<!-- 很长的模板注释不应该吃掉摘要前100字截断窗' + '注释' * 40 + ' -->\n'
                '# 宗门律例\n私吞库银超百两即废去修为逐出山门。\n'
            ),
            '设定/关系.md': (
                '# 角色关系图\n\n## 关系总览\n| 角色 A | 角色 B | 关系类型 | 当前状态 | 变化节点 |\n|---|---|---|---|---|\n'
                '| 沈青河 | 周管事 | 敌对 | 表面上下级，暗中互相拿把柄 | 第1章：查账交锋 |\n'
            ),
            '追踪/_tracking-state.json': state,
            '追踪/逐章记录/第002章.md': '# 第002章 · 暗账\n## 角色变化\n- 周管事｜核心｜暗改库房底账\n',
            '机密.md': '# 越界测试\n绝不能被越界路径读取的书外秘密。\n',
            '大纲/细纲_第001章.md': (
                '### 第 1 章：对账翻盘\n- 所属剧情段：U1-1\n- 目标情绪：憋屈→公开对质打脸爽\n'
                '- 主角目标/关键选择：沈青河在账房拿真账底本按《宗门律例》当众反杀周管事\n'
                '- 核心事件：沈青河公开对质甩硬账单拆穿假印泥（参考 `设定/角色/沈青河.md` 与 `设定/../机密.md`）\n'
            ),
        })
        prompt_body, report_body = self.build_ok(1).split('以下不进 prompt', 1)
        for needle in (
            '可替换：账册换成体检报告或契约', 'RH-002', 'TR-002', '信息推进参考', '对白与反应：',
            '常用写法：[对质打脸]', '主对标「全层正文对标」黄金三章参考', '他把账簿往石案上一拍',
            '——— 本章人物、伏笔与设定提醒', '怀揣真账底本', '已知铜印刻痕缺角',
            '周管事【久未出场·上次活跃第2章】', 'F010', '临近到期', '沈青河 ↔ 周管事',
            '短句直怼，爱拿数字算账', '设定/世界观/宗门律例.md', '私吞库银超百两即废去修为逐出山门',
        ):
            self.assertIn(needle, prompt_body)
        for absent in ('很长的模板注释不应该吃掉', '绝不能被越界路径读取的书外秘密', '细纲引用 `设定/角色/沈青河.md`'):
            self.assertNotIn(absent, prompt_body)
        self.assertIn('本章人物与设定汇总：已自动带入', report_body)

        # 回归：卷纲提及 4 名未在本章出场的已追踪旧角色时，绝不可挤掉本章细纲真正出场的角色与首秀无快照角色卡
        for old_name in ('旧配角甲', '旧配角乙', '旧配角丙', '旧配角丁'):
            state['characters'][old_name] = {
                'identity': f'{old_name}身份', 'location': '外院', 'goal': '观望', 'state': '待命',
                'abilities_resources': [], 'relationships': [], 'knowledge': [], 'open_threads': [],
            }
        write_files(self.book, {
            '追踪/_tracking-state.json': state,
            '设定/角色/柳掌柜.md': '# 柳掌柜\n- 身份：老街典当行大掌柜\n- 性格底色：精明圆滑却讲老规矩\n- 说话风格：爱掂算盘珠子慢条斯理开口\n',
            '大纲/卷纲_第一卷.md': (
                '# 第一卷 卷纲\n\n## 本卷剧情\n\n### 第一段剧情：暗账风波 <!-- U1-1 -->\n- 章节范围：第1-3章\n'
                '- 这段怎么排：旧配角甲、旧配角乙、旧配角丙、旧配角丁在前两章围观，第3章沈青河找柳掌柜核印。\n'
            ),
            '大纲/细纲_第001章.md': (
                '### 第 1 章：典当核印\n- 所属剧情段：U1-1\n- 目标情绪：审慎→揭底爽\n'
                '- 主角目标/关键选择：沈青河夜访柳掌柜核验周管事假印\n- 出场顺序：沈青河、柳掌柜、周管事\n'
            ),
        })
        prio_body = self.build_ok(1).split('以下不进 prompt', 1)[0]
        for needle in ('本章首次出场角色（尚无前文记录）', '柳掌柜【本章首秀】', '爱掂算盘珠子慢条斯理开口', '- 沈青河：', '- 周管事【久未出场'):
            self.assertIn(needle, prio_body)
        self.assertNotIn('- 旧配角甲：', prio_body)
        self.assertNotIn('- 旧配角丁：', prio_body)

        # 回归：对标 剧情/故事线.md 使用「## 宏观骨架」、剧情/README.md 使用 Markdown 链接单元、
        #       黄金三章拆解使用「开篇切口/章末钩子」别名时，architect 与 writer 同样全层命中
        write_files(self.book / '对标' / bench, {
            '剧情/故事线.md': '# 故事线\n\n## 宏观骨架\n| 项目 | 内容 |\n|---|---|\n| 核心梗母本 / 微创新切口 | 账房暗战｜八成古言宅斗＋两成现代审计验印 |\n',
            '剧情/README.md': (
                '# 剧情目录索引\n\n## 剧情链清单\n| 链ID | 链名 | 包含单元（按序） | 关联强度 | 跨单元升级逻辑 |\n|---|---|---|---|---|\n'
                '| CH-01 | 验印翻盘链 | 典当验印 | 强关联不可拆 | 私下验印升级公堂清账 |\n\n'
                '## 剧情单元清单\n| 剧情单元 | 类型 | 桥段标签 | 章节范围与体量 | 所属剧情链 | 情绪起伏 | 结局净影响 | 适配前提 |\n'
                '|---|---|---|---|---|---|---|---|\n'
                '| [典当验印](典当验印.md) | 权谋 | 对质,验印 | 第1-3章 | CH-01 | 压抑→大爽 | 收回印信 | 典当行证人 |\n'
            ),
            '剧情/典当验印.md': '# 典当验印\n- **概要**：沈青河夜访典当行拆穿假铜印。\n- **结局净影响**：周管事当众伏法。\n',
            '章节/第1章_深度拆解.md': '# 第1章深度拆解\n- **开篇切口**：冷对白直切退婚逼契死局。\n- **章末钩子**：暗夜交出半张官盐暗契。\n',
        })
        macro_text = self.brief_text('world')
        self.assertIn('主线框架与核心卖点', macro_text)
        self.assertIn('两成现代审计验印', macro_text)
        out_alias_text = self.brief_text('outline', '--chapters', '1-3')
        self.assertIn('冷对白直切退婚逼契死局', out_alias_text)
        self.assertIn('沈青河夜访典当行拆穿假铜印', out_alias_text)

        # 回归：30章多链标杆（变序表头 所属剧情链/不可拆分理由、合并列 表面/真实状态、表格型 金手指.md、
        #       单元卡 核心冲突/不可逆结局影响 别名、拆文报告 不建议模仿 残余 ** 清理）
        write_files(self.book / '对标' / bench, {
            '剧情/README.md': (
                '# 剧情目录索引\n\n## 剧情链清单\n| 剧情链ID | 链名 | 包含单元（顺序） | 章节范围 | 不可拆分理由 |\n|---|---|---|---|---|\n'
                '| PC-01 | 水闸旧锁链 | 滴泥铜锁 → 北闸沉箱 | Ch1–5 | 首尾因果闭环不可拆离 |\n\n'
                '## 剧情单元清单\n| 单元文件 | 所属剧情链 | 章节范围 | 单元定位 | 核心冲突 | 主导情绪链 | 结局状态 |\n|---|---|---|---|---|---|---|\n'
                '| [滴泥铜锁.md](滴泥铜锁.md) | PC-01 | Ch1–3 | 开篇首案 | 强切铜锁引异象与改孔反转 | 悬→骇→爽 | 已闭合 |\n'
            ),
            '剧情/滴泥铜锁.md': (
                '# 滴泥铜锁\n\n| 项目 | 内容 |\n|---|---|\n'
                '| 单元定位 | 开篇破戒与痕检首案（所属剧情链：PC-01） |\n'
                '| 核心冲突 | 雇主破戒切锁引出封棺灰与电钻改孔铁证 |\n'
                '| 情绪起伏曲线 | 冷雨对峙→假底塌陷→物理痕检翻盘 |\n'
                '| 不可逆结局影响 | 锁匠与冷面刑警初步结盟并牵出十年前沉船案 |\n'
                '| 可复用结构亮点 | 先立合理假底再靠实物证据一击砸碎 |\n'
            ),
            '角色/角色关系.md': (
                '# 角色关系演变表\n\n| 关系ID | 主体 → 客体 | 关系类型 | 关系阵营 | 知情状态 | 章节阶段 | 表面/真实状态 | 触发事件 |\n'
                '|---|---|---|---|---|---|---|---|\n'
                '| R01 | 老闸工 → 锁匠 | 忘年故交 | 友好引路 | 老闸工知三把锁底细 | Ch1–4 | 表面装糊涂打岔/真实暗中留话护晚辈 | 早茶铺吐半句旧事 |\n'
            ),
            '设定/世界观/金手指.md': (
                '# 主角金手指与核心优势\n\n| 金手指/核心优势 | 首次揭示 | 实际效用 | 硬代价 |\n|---|---|---|---|\n'
                '| **1. 三代锁具痕检与行规** | Ch1 | 识破二次改孔与物理破绽 | 无超凡战力须借程序破局 |\n'
            ),
            '拆文报告.md': '# 拆文报告\n\n## 核心发现\n1. **物理痕检破局**：靠细节闭环。\n\n## 不建议模仿\n1. **切忌开篇堆叠过长背景**：前 150 字内必须亮出冲突。\n',
        })
        w30_text = self.brief_text('world')
        self.assertIn('表面：装糊涂打岔 → 真实：暗中留话护晚辈', w30_text)
        self.assertNotIn('表面：表面装糊涂打岔', w30_text)
        self.assertIn('金手指/核心优势：1. 三代锁具痕检与行规', w30_text)
        self.assertNotIn('|---|', w30_text.split('### 金手指机制参考')[1].split('### ')[0])

        v30_text = self.brief_text('volume')
        self.assertIn('PC-01 水闸旧锁链 【不可拆散】', v30_text)
        self.assertIn('链:PC-01', v30_text)

        o30_text = self.brief_text('outline', '--chapters', '1-3')
        self.assertIn('概要：雇主破戒切锁引出封棺灰与电钻改孔铁证', o30_text)
        self.assertIn('所属【不可拆散】剧情链 PC-01「水闸旧锁链」', o30_text)

        wp30_out = self.build_ok(1)
        self.assertIn('不建议模仿：切忌开篇堆叠过长背景', wp30_out)
        self.assertNotIn('切忌开篇堆叠过长背景**', wp30_out)

        # 回归：30 章超长主对标 + 副对标并存时，pinnedTailBlocks 预留预算，world/volume/outline 三阶段绝不截断
        #       副对标参考方向 / 副对标局部功能位 / 不建议模仿 / 适应性改编检查，且绝不读副对标文风
        sec_bench = '公堂算账副对标'
        write_files(self.book, {
            f'对标/{sec_bench}/文风.md': '# 副对标文风\n严禁泄漏的副对标专属文风毒丸句子。\n',
            f'对标/{sec_bench}/剧情/情绪模块.md': '# 情绪模块\n### EM-001 公堂对质翻盘\n- **想看**：当堂算账打脸官商。\n- **情绪链**：压迫→亮账→反杀。\n',
            '设定/题材定位.md': (
                '# 题材定位\n- 题材类型：历史架空权谋\n- 题材参考包：历史架空权谋\n- 目标读者：男频\n- 主对标书：全层正文对标\n\n'
                '## 对标登记\n| 书名 | 强度 | 用途 |\n|---|---|---|\n'
                f'| {bench} | 主对标 | 全局节奏与文风 |\n'
                f'| {sec_bench} | 副对标 | 局部公堂对质算账（不读副对标文风） |\n'
            ),
            # 故意把主对标 故事线.md 撑得很长（>2400 字），验证副对标与尾块不被 trimCap 截断
            f'对标/{bench}/剧情/故事线.md': (
                '# 故事线\n\n## 宏观骨架\n| 维度 | 内容 |\n|---|---|\n'
                + ''.join(f'| 维度{k} | {"高密度三十章主对标宏观内容铺垫" * 18} |\n' for k in range(1, 7))
            ),
        })
        for task, extra_args, must_have in [
            ('world', [], ['副对标参考方向（不读副对标文风）', sec_bench, '沿用与换新要求']),
            ('volume', [], ['副对标参考方向（不读副对标文风）', sec_bench, '剧情链安排与改写前核对']),
            ('outline', ['--chapters', '1-3'], ['副对标单点结构参考', sec_bench, '改写前冲突核对']),
        ]:
            dual_text = self.brief_text(task, *extra_args)
            for needle in must_have:
                self.assertIn(needle, dual_text, f'{task} missing {needle}')
            self.assertNotIn('严禁泄漏的副对标专属文风毒丸句子', dual_text)
        wp_dual = self.build_ok(1)
        self.assertIn(f'副对标「{sec_bench}」', wp_dual)
        self.assertNotIn('严禁泄漏的副对标专属文风毒丸句子', wp_dual)

        # 回归：高密多阵营群像下，设定/关系.md 按当章变化节点 + 本章细纲出场权重排序，防前排旧关系挤掉本章核心关系
        write_files(self.book, {
            '设定/关系.md': (
                '# 角色关系图\n\n## 关系总览\n| 角色 A | 角色 B | 关系类型 | 当前状态 | 变化节点 |\n|---|---|---|---|---|\n'
                '| 沈清河 | 旁观甲 | 旧识 | 平淡 | 第1章：路过 |\n| 沈清河 | 旁观乙 | 旧识 | 平淡 | 第1章：路过 |\n'
                '| 沈清河 | 旁观丙 | 旧识 | 平淡 | 第1章：路过 |\n| 沈清河 | 旁观丁 | 旧识 | 平淡 | 第1章：路过 |\n'
                '| 沈清河 | 钱万贯 | 商战宿敌 | 截料对峙 | 第3章：公堂压价 |\n'
                '| 沈清河 | 陆秉钧 | 军政合作 | 签发官契 | 第3章：公堂力挺 |\n'
            ),
            **{f'设定/角色/{nm}.md': f'姓名：{nm}\n角色定位：群像角色\n说话风格：简明。\n'
               for nm in ('旁观甲', '旁观乙', '旁观丙', '旁观丁', '钱万贯', '陆秉钧')},
            '大纲/细纲_第003章.md': (
                '### 第 3 章：公堂对质\n- 字数目标：2300 字\n- 目标情绪：压迫→反杀\n- 主角目标/关键选择：借陆秉钧压服钱万贯\n'
                '- 场景：沈清河在公堂与钱万贯对质，陆秉钧拍案力挺沈清河压制钱万贯；旁观甲、旁观乙、旁观丙、旁观丁均在院外。\n'
            ),
        })
        rel3_out = self.build_ok(3, '--allow-gap')
        self.assertIn('沈清河 ↔ 钱万贯', rel3_out)
        self.assertIn('沈清河 ↔ 陆秉钧', rel3_out)

    def test_short_benchmark_recall_and_batch_state_check_and_no_examples(self):
        # 短篇全链路：recall_short_benchmark.js (plan / opening / mid / climax / 跨题材过滤 / state-check) + slice-genre-pack --no-examples
        short_dir = Path(self.tmp.name) / '短篇实战测试'
        bench_dir = short_dir / '对标' / '前夫跪求复婚那天'
        write_files(short_dir, {
            '对标/前夫跪求复婚那天/_meta.json': make_short_meta(
                genre='追妻火葬场', word_count=10200, ending_type='火葬场追悔', created_at=None,
                voice_overrides={'median_para_chars': 21, 'single_sentence_para_rate': 0.82, 'dialogue_ratio': 0.34, 'first_dialogue_char': 95, 'hook_rate': 0.8},
            ),
            '对标/前夫跪求复婚那天/拆文报告.md': (
                '# 拆文报告\n\n### 故事核\n**设定**：结婚三年替夫家还债反被当保姆。\n'
                '**一句话**：签完离婚协议当天她亮出债权人身份。\n'
                '**题材惯例（八成）**：隐忍付出→当众羞辱→冷静抽身→迟来追悔。\n'
                '**微创新元素（两成）**：把婚内转债做成对赌期权清算。\n\n'
                '### 结构划分\n| 段落 | 字数范围 | 占比 | 功能 | 对应节 |\n|---|---|---|---|---|\n'
                '| 付费强卡点 | 3500-4200 | 38% | 亮出股权转让书停拍 | 第3节 |\n\n'
                '### B. 爆点分析\n| 维度 | 分析 |\n|---|---|\n| 爆发点 | 宴会厅甩出债权凭证 |\n\n'
                '### D. 钩子与付费断点\n付费断点：第3节末38%处签字落笔。\n\n'
                '### A. 人物分析\n| 人物 | 定位 | 反差 |\n|---|---|---|\n| 许宁 | 主角 | 表面温顺实则握全盘账权 |\n\n'
                '### 主结构\n最接近模式：偷听心死—决裂离场—火葬场追悔\n\n### 源文短板\n第6节配角姓氏曾写错一次。\n\n'
                '### 可复用结构\n1. **冷账单封门**：公开场按笔核对付出 — 不能照搬：原书人名与玉镯\n'
            ),
            '对标/前夫跪求复婚那天/情节节点.md': (
                '### 开门见山导语\nN1 **婆婆当众撕离婚协议**：位置导语，约120字 | 功能冲突 | 情绪憋屈低谷\n'
                + '这是一段很长的原文引用内容不应该进压缩骨架被整段照搬。' * 6 + '\n\n'
                '### 付费强卡点\nN2 **律师推门亮债权人函**：位置第3节，约3900字 | 功能转折 | 情绪反转蓄势\n'
            ),
            '对标/前夫跪求复婚那天/写作手法.md': (
                '# 写作手法\n\n#### 原文语感切片\n\n**切片 1｜开门见山导语**（位置：导语，约 160 字）\n'
                '> 结婚纪念日当晚，他把白月光的孕检单拍在餐桌上。\n- 节奏注：首句抛赌注，三行切入对质。\n\n'
                '**切片 2｜对话交锋或反派压迫**（位置：第3节，约 170 字）\n'
                '> “你吃我家的住我家的，凭什么分一半？”我把转账流水翻到最后一页。\n- 节奏注：一问一答短句封死。\n\n'
                '**切片 3｜高潮打脸或明账清算**（位置：第8节，约 180 字）\n'
                '> 大雨里他跪在台阶下求我回头，我拉上车门只留一句“债清了”。\n- 节奏注：具体动作收尾不灌鸡汤。\n\n'
                '#### 核心手法拆解\n**手法总计**：6 项 | 核心手法 Top3：短对白封死 / 账单反击 / 动作冷收尾\n\n'
                '#### 避坑提醒\n- 严禁中段配角姓氏前后漂移。\n'
            ),
            '设定.md': (
                '## 短篇核心框架\n### 基本信息\n- 标题（暂定）：测试新短篇\n'
                '- 关键物证：温水碗（第1节装包，第2节捧出）、门禁卡、07号铜尺（第2节拆开）、出资合伙协议\n'
                '### 人设速写\n- 林知微：清醒财务总监\n- 周牧野：偏心丈夫\n- 关键道具：不应被识别成角色名\n'
                '### 参考的书\n| 书名 | 主要参考 / 顺带参考 | 同题材 / 不同题材 | 能学的写法 |\n|---|---|---|---|\n'
                '| 前夫跪求复婚那天 | 主要参考 | 同题材 | 节奏与语感 |\n## 构思要点\n- 题材：追妻火葬场\n'
            ),
            '正文.md': (
                '###1.\n结婚七周年当天，十月十五周老夫人扫了一眼四周，他一贯温和地劝林知微千万别闹，要她签下四千八百万、一万二千两、八千四百两和百分之四十股权担保，她把青玉佩、红皮 U 盘、温水碗和出资合伙协议装进帆布袋，又把07 号铜尺锁进铁匣，手里还捏着一块木料与二两茶叶，嘴里只提「协议」二字。\n\n'
                '###2.\n三天后律师函送到，林知微把300万银行流水和出资合伙协议拍在周牧野面前，掏出红皮 U 盘，抖开07号铜尺验印，他却捧着那枚青玉佩和温水碗求饶。\n'
            ),
        })

        # 1) --stage plan 抽取全层构思资产并剥离情节节点长引用
        plan_data = self.recall_short(short_dir, 'plan')
        self.assertTrue(plan_data['found'])
        self.assertTrue(plan_data['meta']['same_genre'])
        self.assertIn('题材惯例（八成）', plan_data['sections']['story_core'])
        self.assertIn('微创新元素（两成）', plan_data['sections']['story_core'])
        self.assertIn('N1 婆婆当众撕离婚协议', plan_data['sections']['plot_nodes_skeleton'])
        self.assertNotIn('不应该进压缩骨架被整段照搬', plan_data['sections']['plot_nodes_skeleton'])

        # 2) opening / mid / climax 精准路由切片 1 / 2 / 3
        for stage, expected_text in [('opening', '结婚纪念日当晚'), ('mid', '你吃我家的住我家的'), ('climax', '大雨里他跪在台阶下')]:
            d = self.recall_short(short_dir, stage)
            self.assertTrue(d['use_benchmark_slice'])
            self.assertIn(expected_text, d['slice']['text'])

        report_path = bench_dir / '拆文报告.md'
        original_report = read_text(report_path)
        write_text(report_path, original_report + '\n### B. 开头分析\n'
                   '**导语 / 前 3 句原文**：开篇逐字引用。\n'
                   '| 项目 | 分析 |\n|---|---|\n| 开场冲突 | 直接亮出争议凭证 |\n| 首冲突与首对话 | 先摊牌「不得照搬的对白」再离开 |\n| 原文证据 | 「手法外的逐字证据」 |\n'
                   '| 叙述口吻与情绪抓力 | 叙述口吻原句。 |\n'
                   '### C. 结尾分析\n**最后一段**：结尾逐字引用。\n| 原文证据 | 分析 |\n|---|---|\n| 手法外的逐字证据 | 结局呼应 |\n')
        # 专包标签相同，无明确登记也不能借对标原文、对白和文风。
        registered = read_text(short_dir / '设定.md')
        write_text(short_dir / '设定.md', registered.replace('主要参考 | 同题材 |', '主要参考 | 待判断 |'))
        unchecked = self.recall_short(short_dir, 'opening')
        self.assertFalse(unchecked['same_genre'])
        self.assertIsNone(unchecked['slice'])
        self.assertFalse(unchecked['golden_quotes'])
        self.assertIsNone(unchecked['voice_targets'])
        revise_unchecked = self.recall_short(short_dir, 'revise')
        self.assertFalse(revise_unchecked['golden_quotes'])
        self.assertIsNone(revise_unchecked['voice_targets'])
        for stage in ['plan', 'opening', 'revise']:
            structure = json.dumps(self.recall_short(short_dir, stage), ensure_ascii=False)
            for quote in ['开篇逐字引用', '叙述口吻原句', '结尾逐字引用', '手法外的逐字证据', '不得照搬的对白', '严禁中段配角姓氏前后漂移']:
                self.assertNotIn(quote, structure)
        write_text(report_path, original_report)
        for example in [
            '## 构思要点\n- 题材：追妻火葬场\n',
            registered.replace('主要参考 / 顺带参考', '未指定用途'),
            registered.replace('### 参考的书', '### 参考的书\n- 不参考'),
            registered.replace('### 参考的书', '### 参考的书\n  - 不参考   '),
            registered.replace('主要参考 | 同题材 |', '未指定 | 同题材 |'),
            registered.replace('| 前夫跪求复婚那天 | 主要参考 | 同题材 | 节奏与语感 |',
                               '<!--\n| 前夫跪求复婚那天 | 主要参考 | 同题材 | 节奏与语感 |\n-->'),
            registered.replace('| 前夫跪求复婚那天 | 主要参考 | 同题材 | 节奏与语感 |',
                               '```markdown\n| 前夫跪求复婚那天 | 主要参考 | 同题材 | 节奏与语感 |\n```'),
            registered.replace('## 构思要点', '| 另一主对标 | 主要参考 | 同题材 | 结构 |\n## 构思要点'),
        ]:
            write_text(short_dir / '设定.md', example)
            self.assertFalse(self.recall_short(short_dir, 'opening')['found'])
        write_text(short_dir / '设定.md', registered)
        outsider = Path(self.tmp.name) / '其他目录' / '前夫跪求复婚那天'
        shutil.copytree(short_dir / '对标/前夫跪求复婚那天', outsider)
        for chosen, allowed in [(outsider, False), (short_dir / '对标/前夫跪求复婚那天', True)]:
            result = run_node(SHORT_WRITE_SCRIPTS / 'recall_short_benchmark.js',
                              '--stage', 'opening', '--project', short_dir, '--benchmark', chosen, '--json')
            self.assertEqual(result.returncode, 0, result.stderr)
            override = json.loads(result.stdout)
            self.assertEqual(override['use_benchmark_slice'], allowed)
            if not allowed:
                self.assertFalse(override['golden_quotes'])

        # 3) 跨题材对标自动跳过原文语感切片，只留节奏提示与技法
        write_text(short_dir / '设定.md', registered.replace('- 题材：追妻火葬场', '- 题材：悬疑').replace('主要参考 | 同题材 |', '主要参考 | 不同题材 |'))
        d_cross = self.recall_short(short_dir, 'opening')
        self.assertFalse(d_cross['same_genre'])
        self.assertFalse(d_cross['use_benchmark_slice'])
        self.assertIsNone(d_cross['slice'])
        self.assertIn('首句抛赌注', d_cross['rhythm_hint'])

        # 4) slice-genre-pack.js --stage write --no-examples 仅输出第 4 节正文技巧
        r_noex = run_node(SHORT_WRITE_SCRIPTS / 'slice-genre-pack.js', '--stage', 'write', '--genre', '追妻火葬场', '--no-examples', '--json')
        self.assertEqual(r_noex.returncode, 0, r_noex.stderr)
        noex = json.loads(r_noex.stdout)
        self.assertTrue(noex['no_examples'])
        self.assertIn('## 4. 正文技巧', noex['content'])
        self.assertNotIn('## 5. 案例片段', noex['content'])

        # 5) --stage state-check 产出分批人名/金额/时间锚点账本
        sc = self.recall_short(short_dir, 'state-check')
        self.assertTrue(sc['has_body'])
        self.assertEqual(sc['section_count'], 2)
        sec0, sec1 = sc['sections'][0], sc['sections'][1]
        self.assertIn('林知微(1)', sec0['declared_names'])
        self.assertFalse(any(n.startswith('关键道具') for n in sec0['declared_names']), sec0['declared_names'])
        for present in ('四千八百万', '一万二千两', '八千四百两', '百分之四十'):
            self.assertIn(present, sec0['amounts'])
        for absent in ('四千', '一万', '八千', '一贯', '一块', '千万', '二两'):
            self.assertNotIn(absent, sec0['amounts'])
        for present in ('七周年', '十月十五'):
            self.assertIn(present, sec0['times'])
        for absent in ('十五周', '四周'):
            self.assertNotIn(absent, sec0['times'])
        self.assertIn('300万', sec1['amounts'])
        self.assertIn('三天后', sec1['times'])
        for item, t1, t2 in (
            ('青玉佩', '###1.(装进)', '###2.(捧着)'),
            ('温水碗', '###1.(装进)', '###2.(捧着)'),
            ('07号铜尺', '###1.(锁进)', '###2.(抖开)'),
            ('出资合伙协议', '###1.(装进)', '###2.(拍在)'),
        ):
            self.assertTrue(any(p['item'] == item and t1 in p['traces'] and t2 in p['traces'] for p in sc['prop_ledger']), sc['prop_ledger'])
        self.assertFalse(any(p['item'] == '资合伙协议' for p in sc['prop_ledger']), sc['prop_ledger'])
        self.assertTrue(any('U 盘' in p['item'] and len(p['traces']) == 2 for p in sc['prop_ledger']), sc['prop_ledger'])
        self.assertFalse(any('「' in p['item'] for p in sc['prop_ledger']), sc['prop_ledger'])

        # 5b) 拆文报告别名章节（情感曲线与反转分析 / 不建议模仿）在 plan 与 opening 均正常召回
        write_files(bench_dir, {
            '拆文报告.md': (
                '# 拆文报告\n\n### 故事核\n一句话核心冲突。\n\n'
                '### 情感曲线与反转分析\n- **整体曲线**：憋屈→银行翻账反转。\n\n'
                '### 不建议模仿（实证硬伤避坑）\n1. **严禁算错核心账目**：分账必须严丝合缝。\n'
            ),
            '写作手法.md': '# 写作手法\n\n#### 原文语感切片\n\n**切片 1｜导语**（位置：导语）\n> 开篇短句。\n',
        })
        write_text(short_dir / '设定.md', registered)
        pa = self.recall_short(short_dir, 'plan')
        self.assertIn('银行翻账反转', pa['sections']['reversal'])
        self.assertIn('严禁算错核心账目', pa['sections']['pitfalls'])
        self.assertIn('严禁算错核心账目', self.recall_short(short_dir, 'opening')['pitfalls'])

        # 6) 设定.md「参考的书」显式写 无/不用 时，绝不自动抓 对标/ 或 拆文库/ 强行注入
        write_text(short_dir / '设定.md', (
            '## 短篇核心框架\n### 基本信息\n- 标题（暂定）：测试新短篇\n'
            '### 参考的书\n| 书名 | 主要参考 / 顺带参考 | 同题材 / 不同题材 | 能学的写法 |\n|---|---|---|---|\n'
            '| 无 | — | — | — |\n## 构思要点\n- 题材：追妻火葬场\n'
        ))
        d_none = self.recall_short(short_dir, 'plan')
        self.assertFalse(d_none['found'])
        self.assertTrue(d_none['disabled'])

    def test_round5_boundary_cross_genre_partial_and_legacy(self):
        # 1) 长篇跨题材主对标：悬疑灵异主对标严禁污染都市高武异能的语感切片，但保留 EM/RH 结构与不建议模仿
        write_files(self.book, {
            '对标/异题材悬疑书/拆文报告.md': (
                '# 拆文报告：异题材悬疑书\n\n## 基本信息\n题材：悬疑灵异 / 民俗诡谲\n\n'
                '## 核心发现\n- 单元剥洋葱层层揭底。\n\n## 不建议模仿\n- 严禁前期信息差压太久不给回应。\n'
            ),
            '对标/异题材悬疑书/剧情/情绪模块.md': (
                '# 情绪模块\n\n### EM-001 密室反杀\n| 字段 | 内容 |\n|---|---|\n'
                '| 读者想看什么 | 绝境找破绽反客为主 |\n| 情绪链 | 紧绷→压迫→反杀 |\n'
                '| 戏剧单元 | 查出破绽→当场拆穿 |\n| 不可照搬 | 纸人、老棺、纸钱 |\n'
            ),
            '对标/异题材悬疑书/文风.md': (
                '# 文风\n文风可用：是\n\n### 片段 A — 基调：阴冷压迫｜场景：入夜开棺\n'
                '```text\n冷棺盖缝里渗出黑纸灰，白蜡烛火苗猛地往里一缩，门外纸人敲了三下木门。\n```\n'
            ),
            '设定/题材定位.md': (
                '# 题材定位\n- 题材类型：都市高武异能\n- 题材参考包：都市高武异能\n- 目标读者：男频\n\n## 对标登记\n'
                '| 书名 | 题材类型 | 强度 | 用途 |\n|---|---|---|---|\n'
                '| 异题材悬疑书 | 悬疑灵异 | 主对标（不同题材） | 仅借悬念反杀结构，不借民俗文风 |\n'
            ),
        })
        cross_w = self.build_ok(1)
        self.assertNotIn('冷棺盖缝里渗出黑纸灰', cross_w)
        for needle in ('主对标文风隔离', '流派包「都市高武异能」内置原文切片', 'EM-001', '严禁前期信息差压太久不给回应'):
            self.assertIn(needle, cross_w)
        self.assertNotIn('按 benchmark-recall.md 取主对标文风', cross_w)

        # 未登记文风借用时仅借结构，不根据拆文报告猜测
        self.set_profile('都市高武异能', '男频', '异题材悬疑书', extra='- 题材参考包：都市高武异能')
        cross_auto = self.build_ok(1)
        self.assertNotIn('冷棺盖缝里渗出黑纸灰', cross_auto)
        self.assertIn('主对标文风隔离', cross_auto)
        self.assertIn('流派包「都市高武异能」内置原文切片', cross_auto)
        self.assertIn('跨题材对标隔离提醒', self.brief_text('world'))

        # 2) 长篇 Stage-1-only 半成品拆文（仅 快速预览.md + 第1章_深度拆解.md，无 拆文报告.md/剧情/文风）
        partial_bench = self.book / '对标' / '仅前三章半成品'
        write_files(partial_bench, {
            '快速预览.md': (
                '# 快速预览：仅前三章半成品\n\n## 基本信息\n题材：都市高武异能\n\n'
                '## 开篇判断\n- 第1章500字亮觉醒数值面板并给出生死倒计时。\n\n'
                '## 早期可借鉴点\n- 首章双压迫叠加直接拉满生存危机。\n\n'
                '## 不建议模仿\n- 勿在第一章塞过多世界观百科名词。\n'
            ),
            '章节/第1章_深度拆解.md': (
                '# 第1章 深度拆解\n\n## 核心拆解\n- **开篇钩子**：考场觉醒测试倒计时30秒。\n'
                '- **可借鉴要素**：用公开报数替代旁白说明。\n'
            ),
        })
        self.set_profile('都市高武异能', '男频', '仅前三章半成品')
        pw_text = self.brief_text('world')
        for needle in ('快速预览.md', '第1章500字亮觉醒数值面板', '勿在第一章塞过多世界观百科名词'):
            self.assertIn(needle, pw_text)

        # volume 阶段在半成品无 剧情/ 时不输出空壳「剧情链编排与适应性改编预检」模板（但有 avoidLines 时保留避坑）
        write_text(partial_bench / '快速预览.md', '# 快速预览：仅前三章半成品\n\n## 基本信息\n题材：都市高武异能\n\n## 开篇判断\n- 第1章500字亮觉醒数值面板。\n')
        self.assertNotIn('剧情链安排与改写前核对', self.brief_text('volume', '--volume', '1'))

        # outline 与 writer 仍正常消费 第1章_深度拆解.md 与 快速预览.md 不建议模仿
        write_text(partial_bench / '快速预览.md', '# 快速预览：仅前三章半成品\n\n## 基本信息\n题材：都市高武异能\n\n## 不建议模仿\n- 勿在第一章塞过多世界观百科名词。\n')
        p_writer = self.build_ok(1)
        self.assertIn('黄金三章参考', p_writer)
        self.assertIn('勿在第一章塞过多世界观百科名词', p_writer)

        # 3) Legacy v0.12 长篇拆文（无剧情链清单、4列旧关系表、旧「可借鉴技巧」无公式卡）不崩溃且稳定消费
        write_files(self.book / '对标' / '旧版长篇书', {
            '拆文报告.md': '# 拆文报告：旧版长篇书\n\n## 基本信息\n题材：都市高武异能\n\n## 核心发现\n- 爽点闭环紧凑。\n',
            '角色/角色关系.md': '| 主体 | 客体 | 关系 | 备注 |\n|---|---|---|---|\n| 陆川 | 教官 | 师徒 | 前期严苛 |\n',
            '文风.md': (
                '# 文风\n文风可用：是\n\n## 可借鉴技巧\n- 短句抢拍，对话直给不拖泥带水。\n\n'
                '### 片段 1\n```text\n测试仪绿灯骤亮，全场喧哗一下被掐断，陆川收回手只留了一句“下一项”。\n```\n'
            ),
        })
        (self.book / '对标' / '旧版长篇书' / '剧情').mkdir(parents=True, exist_ok=True)
        self.set_profile('都市高武异能', '男频', '旧版长篇书', extra='## 对标登记\n| 书名 | 引用强度 | 文风借用 |\n|---|---|---|\n| 旧版长篇书 | 主 | 同题材 |\n')
        leg_out = self.build_ok(1)
        self.assertIn('短句抢拍', leg_out)
        self.assertIn('测试仪绿灯骤亮', leg_out)

        # 4) Legacy v0.12 短篇拆文（无 _meta.json），设定.md 标明「不同题材」时仍强制隔离原文切片
        leg_short = Path(self.tmp.name) / 'legacy_short_cross'
        leg_bench = leg_short / '对标' / '旧版短篇参考'
        write_files(leg_short, {
            '对标/旧版短篇参考/拆文报告.md': '# 拆文报告\n\n### 故事核\n旧版拆文无 meta 仅靠文字结构。\n',
            '对标/旧版短篇参考/写作手法.md': (
                '# 写作手法\n\n#### 原文语感切片\n\n**切片 1｜开门见山导语**（位置：导语）\n'
                '> 半夜灵堂白烛忽灭，老宅门环无风自响。\n- 节奏注：首句抛异象制造悬念。\n\n'
                '#### 核心手法拆解\n**手法总计**：3 项 | 核心手法 Top3：留白反转 / 短句钩子 / 细节回收\n'
            ),
            '设定.md': (
                '## 短篇核心框架\n### 基本信息\n- 标题（暂定）：旧版异题材测试\n'
                '### 参考的书\n| 书名 | 主要参考 / 顺带参考 | 同题材 / 不同题材 | 能学的写法 |\n|---|---|---|---|\n'
                '| 旧版短篇参考 | 主要参考 | 不同题材 | 只借结构不借文风 |\n## 构思要点\n- 题材：复仇打脸\n'
            ),
        })
        self.assertFalse(self.recall_short(leg_short, 'plan')['meta']['same_genre'])
        ls_open = self.recall_short(leg_short, 'opening')
        self.assertFalse(ls_open['same_genre'])
        self.assertFalse(ls_open['use_benchmark_slice'])
        self.assertIsNone(ls_open['slice'])
        self.assertIn('首句抛异象制造悬念', ls_open['rhythm_hint'])

        # 5) 复合题材同题材不误判隔离（表格 题材与视角 + 角色关系表 typeIdx/campIdx 去重）
        write_files(self.book, {
            '对标/复合系统书/拆文报告.md': (
                '# 拆文报告\n\n## 基本信息\n| 项目 | 内容 |\n|---|---|\n'
                '| 题材与视角 | 第三人称都市校园 · 微步自律系统 · 双女主微甜 |\n\n## 核心发现\n- 克制微步成长。\n'
            ),
            '对标/复合系统书/角色/角色关系.md': (
                '| 关系ID | 主体 → 客体 | 关系阵营 | 关系类型 | 表面/真实状态 | 隐性动机与知情状态 |\n'
                '|---|---|---|---|---|---|\n'
                '| REL-1 | 人物甲 → 人物乙 | 同桌阵营 | 感情线 | 表面：冷淡；真实：暗中认可 | 信息差：乙不知甲偷笑 |\n'
            ),
            '对标/复合系统书/文风.md': (
                '# 文风\n文风可用：是\n\n### 片段 A — 基调：轻喜｜场景：日常互动\n'
                '```text\n他把两块钱硬币推上柜台，转身拎起书包就往操场跑，身后同桌指尖轻轻顿了半拍。\n```\n'
            ),
            '设定/题材定位.md': (
                '# 题材定位\n- 题材类型：都市脑洞 / 都市系统\n- 目标读者：男频\n\n## 对标登记\n'
                '| 书名 | 题材类型 | 强度 | 文风借用 | 用途 |\n|---|---|---|---|---|\n'
                '| 复合系统书 | 都市校园 / 微步自律系统 | 主对标 | 同题材 | 借微步数值节奏 |\n'
            ),
        })
        combo_w = self.build_ok(1)
        self.assertNotIn('主对标文风隔离', combo_w)
        self.assertIn('他把两块钱硬币推上柜台', combo_w)
        cb_txt = self.brief_text('world')
        self.assertNotIn('跨题材对标隔离提醒', cb_txt)
        self.assertIn('[感情线] 表面：冷淡 → 真实：暗中认可（阵营：同桌阵营', cb_txt)

        # 6) 短篇拆文别名小节（反转机制/人物分类）+ 合行反派拆分 + 法条数字不误抓为金额
        write_files(leg_short, {
            '对标/旧版短篇参考/拆文报告.md': (
                '# 拆文报告\n\n### 故事核\n旧案反转。\n\n### 反转机制与铺垫线索\n- 三层剥洋葱物证翻盘。\n\n'
                '### 人物分类、表里关系与知情信息差\n- 赵秋兰：表面慈母实则调包遗嘱。\n'
            ),
            '设定.md': (
                '## 短篇核心框架\n### 基本信息\n- 标题（暂定）：合行与法条测试\n'
                '### 人设速写\n- 程颂：主角\n- 赵秋兰与叶宁（反派）：合谋调包者\n'
                '### 参考的书\n| 书名 | 主要参考 / 顺带参考 | 同题材 / 不同题材 | 能学的写法 |\n|---|---|---|---|\n'
                '| 旧版短篇参考 | 主要参考 | 不同题材 | 借反转结构 |\n## 构思要点\n- 题材：复仇打脸\n'
            ),
            '正文.md': '1.\n周三晚上程颂念出民法典第一千一百二十五条，赵秋兰和叶宁瞬间变色，账上三百万元、一点五亿授信、一点四四亿回购款与三点六万尾款流水全曝光。\n',
        })
        p2 = self.recall_short(leg_short, 'plan')
        self.assertIn('三层剥洋葱', p2['sections']['reversal'])
        self.assertIn('赵秋兰', p2['sections']['characters'])
        sc2 = self.recall_short(leg_short, 'state-check')['sections'][0]
        self.assertIn('赵秋兰(1)', sc2['declared_names'])
        self.assertIn('叶宁(1)', sc2['declared_names'])
        self.assertIn('周三晚上', sc2['times'])
        self.assertNotIn('三晚', sc2['times'])
        for present in ('三百万元', '一点五亿', '一点四四亿', '三点六万'):
            self.assertIn(present, sc2['amounts'])
        for absent in ('五亿', '四四亿'):
            self.assertNotIn(absent, sc2['amounts'])
        self.assertFalse(any('一千一百二十五' in a for a in sc2['amounts']), sc2['amounts'])

    def test_cross_volume_continuity_handoff_numeric_order_and_debut_cards(self):
        """Round 7 回归：跨卷卷纲自动注入连续性交接摘要、卷号按数值排序防第10卷排在第2卷前、跨卷细纲多卷命中与首秀角色卡扩展字段提取。"""
        # 同时放置 第1卷 / 第2卷 / 第10卷，检验数值排序而非字符串排序
        write_files(self.book, {
            '设定/题材定位.md': '# 题材定位\n- 题材类型：古言宅斗重生\n- 目标读者：女频\n- 主对标书：无\n',
            '设定/角色/范承宗.md': '# 范承宗\n- 身份：正四品两淮盐运使\n- 性格与手腕：老油条官僚，善用拖字诀架空钦差。\n- 口风：笑里藏刀，滴水不漏。\n',
            '大纲/卷纲_第1卷.md': '# 第一卷 卷纲\n\n## 本卷剧情\n\n### 第三段剧情：京城收官 <!-- L1-03 -->\n- 章节范围：第8-9章\n- 这段让读者图什么：内宅清零转场江南\n- 这段怎么排：第9章大婚接密旨\n',
            '大纲/卷纲_第2卷.md': '# 第二卷 卷纲\n\n## 本卷剧情\n\n### 第一段剧情：扬州验盐 <!-- L2-01 -->\n- 章节范围：第10-12章\n- 这段让读者图什么：换地图破湿盐假账\n- 这段怎么排：第10章钞关交锋，第11章三号仓验赃\n',
            '大纲/卷纲_第10卷.md': '# 第十卷 卷纲\n\n## 本卷剧情\n\n### 第一段剧情：终局决战 <!-- L10-01 -->\n- 章节范围：第91-100章\n- 这段让读者图什么：终局收尾\n- 这段怎么排：第91章总攻\n',
            '大纲/细纲_第010章.md': (
                '### 第 10 章：舟抵扬州钞关\n- 属于哪段剧情：L2-01\n- 字数目标：2350 字\n- 目标情绪：陌生压迫→机锋立威\n'
                '- 主角目标/关键选择：拒绝被范承宗支进后院，当堂点破湿盐\n- 核心事件：谢清徽与裴砚舟抵扬州会面范承宗\n'
            ),
            '追踪/_tracking-state.json': {
                'schema_version': 4, 'last_committed_chapter': 9, 'state_revision': 12,
                'context': {
                    'position': {'volume': '第一卷', 'volume_start_chapter': 1, 'story_time': '十月初六亥时', 'scene': '伯府新房'},
                    'active_character_names': ['谢清徽', '裴砚舟'],
                    'long_term_constraints': ['严守明清写实银两刻度，一引三百斤'],
                    'continuity_risks': ['红漆算盘随谢清徽身边'],
                    'recent_chapters': [{'chapter': 9, 'summary': '内宅清零，接旨三日内南下扬州'}],
                    'next_chapter_commitments': ['第10章换地图抵扬州'],
                },
                'characters': {
                    '谢清徽': {'identity': '钦差夫人', 'location': '伯府新房', 'state': '整装待发', 'goal': '南下查盐'},
                    '裴砚舟': {'identity': '盐政钦差', 'location': '伯府新房', 'state': '接旨启程', 'goal': '查两淮盐案'},
                    '柳氏': {'identity': '被革继室', 'location': '后院佛堂', 'state': '终身静思', 'goal': '无'},
                },
                'foreshadow': {
                    'F001': {'id': 'F001', 'status': '已埋', 'importance': '高', 'planted_chapter': 1, 'planned_resolution_chapter': 18, 'summary': '两淮十二万两官盐亏空'},
                    'F003': {'id': 'F003', 'status': '已回收', 'importance': '高', 'planted_chapter': 4, 'planned_resolution_chapter': 8, 'summary': '伯府假借条已拆穿'},
                },
                'timeline': {}, 'wordcount_records': {},
            },
        })

        # 1) --task volume --volume 2 自动注入跨卷连续性交接摘要（含未收伏笔、已回收禁止重复、暂离场标注、跨卷清单）
        v2_json, v2_body = self.brief('volume', '--volume', '2')
        self.assertIn('跨卷连续性交接（已写至第9章·供第2卷承接）', v2_json['includes'])
        for needle in ('跨卷连续性交接（已写至第9章·供第2卷承接）', 'F001', '已回收伏笔（严禁重复埋设）：F003', '柳氏（暂离场）', '跨卷换地图交接硬检（第2卷）'):
            self.assertIn(needle, v2_body)

        # 2) --task outline --chapters 9-11 同时跨卷拉出 第1卷(L1-03) 与 第2卷(L2-01)，且 第2卷 排在 第10卷 之前
        out_body = self.brief_text('outline', '--chapters', '9-11')
        self.assertIn('卷纲_第1卷.md · 剧情段 L1-03', out_body)
        self.assertIn('卷纲_第2卷.md · 剧情段 L2-01', out_body)
        self.assertNotIn('L10-01', out_body)
        self.assertLess(out_body.index('卷纲_第1卷.md · 剧情段 L1-03'), out_body.index('卷纲_第2卷.md · 剧情段 L2-01'))
        self.assertIn('当前续写进度与伏笔交接（已写至第9章）', out_body)
        # 2b) --task outline --chapters 10-95 检验数值排序：第2卷排在第10卷之前（而非字符串顺序 第10卷 < 第2卷）
        self.assertIn('卷纲_第2卷.md · 剧情段 L2-01', self.brief_text('outline', '--chapters', '10-12'))
        # 检查 listVolumeFiles 实际数值顺序（第1卷 < 第2卷 < 第10卷）
        r_ord = node_eval(
            "const {volumeOrderKey}=require('./skills/story-long-write/scripts/build_architect_brief.js');"
            "if(typeof volumeOrderKey==='function'){"
            "const a=['卷纲_第10卷.md','卷纲_第2卷.md','卷纲_第1卷.md'].sort((x,y)=>volumeOrderKey(x)-volumeOrderKey(y));"
            "if(a.join(',')!=='卷纲_第1卷.md,卷纲_第2卷.md,卷纲_第10卷.md')process.exit(1);}",
            cwd=ROOT, expect=None,
        )
        self.assertEqual(r_ord.returncode, 0, r_ord.stderr)

        # 3) build_writer_prompt --chapter 10 准确命中 L2-01 与首秀角色卡扩展字段（性格与手腕 + 口风）
        self.put('正文/第009章_京城收官.md', '# 第9章 京城收官\n\n红烛摇曳，夫妻二人接过密旨，定下三日后轻舟南下扬州。\n')
        self.assertIn('范承宗【本章首秀】：身份：正四品两淮盐运使｜老油条官僚，善用拖字诀架空钦差。｜口风：笑里藏刀，滴水不漏。', self.build_ok(10))

    def test_phase2_style_metrics_and_title_baseline_consumption(self):
        """Round 8 回归：消费拆文新增的竖屏网感量化指标（p50/p90、>60字、单句对白/裸对白轮次、分号/问号/省略号）与章名风格基线，跨题材严格隔离。"""
        bdir = self.book / '对标' / '人类爆款标杆'
        (bdir / '剧情').mkdir(parents=True, exist_ok=True)
        write_files(self.book, {
            '对标/人类爆款标杆/拆文报告.md': '# 拆文报告\n\n## 基本信息\n| 项目 | 内容 |\n|---|---|\n| 题材类型 | 历史架空权谋 |\n\n## 核心发现\n- 轻快短段推节奏。\n',
            '对标/人类爆款标杆/文风.md': (
                '# 人类爆款标杆 文风\n\n## 竖屏网感量化指标\n'
                '- 段落与断行：段长 p50 / p90 22/44 字｜≤50 字段 92%｜>60 / >80 字长段 2.5% / 0.4%｜单句成段率 96%（断行习惯＋短例）\n  - 依据：原文锚点\n'
                '- 对话与视角：对话占比 34%｜单句对白均长 17.4 字（≥50字 2.8%）｜连续裸对白最长 7 轮｜人称 第三人称限知\n  - 依据：原文锚点\n'
                '- 情绪标点与口语：`！+？` 8.5/千字（问号 5.1/千字）｜分号 0/万字｜破折号 1.2/万字｜省略号 4.2/千字（附 1–2 短例）\n  - 依据：原文锚点\n'
                '- 章名风格基线：章名中位 4 字｜逗号二分占比 3.3%（按 `chapter_index.csv` 实测）\n\n'
                '## 原文锚点片段\n### 片段 A — 基调：开篇钩子\n```text\n他推开木门，院里冷风直灌领口。\n“人呢？”\n“跑了。”\n```\n'
            ),
            '设定/题材定位.md': (
                '# 题材定位\n- 题材类型：历史架空权谋\n- 题材参考包：历史架空权谋\n- 目标读者：男频\n\n## 对标登记\n'
                '| 书名 | 题材类型 | 强度 | 文风借用 | 用途 |\n|---|---|---|---|---|\n'
                '| 人类爆款标杆 | 历史架空权谋 | 主对标 | 同题材 | 对齐竖屏节奏与短章名 |\n'
            ),
        })
        # 1) 同题材：build_writer_prompt 注入竖屏节奏基线 + 升级后的写作硬底线
        prompt_body = self.build_ok(1).split('以下不进 prompt', 1)[0]
        for needle in ('对标节奏参考：', 'p50 / p90 22/44 字', '连续裸对白最长 7 轮', '段均 25–33 字', '3–6 轮不加旁白的短对话'):
            self.assertIn(needle, prompt_body)
        # 2) 同题材：build_architect_brief --task outline 注入主对标章名风格基线
        o_body = self.brief_text('outline', '--chapters', '1-3')
        self.assertIn('### 主对标章名风格基线', o_body)
        self.assertIn('章名中位 4 字｜逗号二分占比 3.3%', o_body)
        # 3) 跨题材隔离：切成本书为「甜宠文娱」后，不得注入历史权谋标杆的竖屏节奏基线或章名基线
        self.put('设定/题材定位.md', (
            '# 题材定位\n- 题材类型：青春校园甜宠\n- 目标读者：女频\n\n## 对标登记\n'
            '| 书名 | 题材类型 | 强度 | 用途 |\n|---|---|---|---|\n| 人类爆款标杆 | 历史架空权谋 | 主对标 | 仅借反转骨架 |\n'
        ))
        self.assertNotIn('对标节奏参考：', self.build_ok(1))
        self.assertNotIn('### 主对标章名风格基线', self.brief_text('outline', '--chapters', '1-3'))

        # 4) 表格形态 文风.md（对齐 manage_analysis_run.js prose-stats 表格输出与真实拆文库表格格式）同样稳定命中
        write_files(self.book, {
            '对标/人类爆款标杆/文风.md': (
                '# 人类爆款标杆 文风\n\n## 竖屏网感量化指标\n\n| 指标 | 实测值 |\n|---|---|\n'
                '| 篇幅字数 | Ch1: 2100 / Ch2: 2050 |\n| 段长 p50 / p90 | 22 字 / 44 字 |\n'
                '| ≤30 / ≤50 / >60 / >80 字段占比 | 71.4% / 94.4% / 2.5% / 0.3% |\n'
                '| 单句成段率 / 对话占比 | 96.0% / 27.8% |\n'
                '| 单句对白均长 / ≥50字对白 / 连续裸对白最长 | 17.4 字 / 2.8% / 7 轮 |\n'
                '| 破折号（/万字） / 分号（/万字） / 省略号（/千字） | 1.1 / 0 / 2.2 |\n'
                '| 章名风格基线（30章） | 中位 3 字 / 均值 3.8 字 / 逗号二分占比 3.3% |\n\n'
                '## 原文锚点片段\n### 片段 A — 基调：开篇钩子\n```text\n他推开木门，院里冷风直灌领口。\n“人呢？”\n“跑了。”\n```\n'
            ),
            '设定/题材定位.md': (
                '# 题材定位\n- 题材类型：历史架空权谋\n- 题材参考包：历史架空权谋\n- 目标读者：男频\n\n## 对标登记\n'
                '| 书名 | 题材类型 | 强度 | 文风借用 | 用途 |\n|---|---|---|---|---|\n'
                '| 人类爆款标杆 | 历史架空权谋 | 主对标 | 同题材 | 表格形态基线检验 |\n'
            ),
        })
        tbl_prompt = self.build_ok(1).split('以下不进 prompt', 1)[0]
        for needle in ('对标节奏参考：', '段长 p50/p90 22 字 / 44 字', '17.4 字 / 2.8% / 7 轮'):
            self.assertIn(needle, tbl_prompt)
        tbl_o_body = self.brief_text('outline', '--chapters', '1-3')
        self.assertIn('### 主对标章名风格基线', tbl_o_body)
        self.assertIn('中位 3 字 / 均值 3.8 字 / 逗号二分占比 3.3%', tbl_o_body)

    def test_pr580_review_fixes_regressions(self):
        # 1) 长篇跨题材隔离后无自定义文风时降档仍应成立 + 短分隔符 |--| 解析 + 远期伏笔/未来关系防剧透
        write_files(self.book, {
            '对标/异题材标杆/剧情/README.md': (
                '# 剧情索引\n\n## 剧情链清单\n| 链名 | 包含单元 | 章节范围 | 不可拆理由 |\n|--|--|--|--|\n'
                '| 复仇暗线 | 剧情/首局.md → 终局 | 第1-8章 | 因果紧扣必须连写 |\n\n'
                '## 剧情单元清单\n| 剧情单元 | 类型 |\n|--|--|\n| `剧情/首局.md` | 主线 |\n| `../越界.md` | 主线 |\n'
            ),
            '对标/异题材标杆/剧情/首局.md': '| 项目 | 内容 |\n|--|--|\n| 概要 | 借旧账反咬立威。 |\n',
            '对标/异题材标杆/拆文报告.md': '# 拆文报告\n\n## 基本信息\n- 题材：悬疑灵异\n\n## 核心发现\n- 密室递进。\n',
            '对标/异题材标杆/文风.md': '# 文风\n文风可用：是\n\n## 竖屏网感量化指标\n| 指标 | 实测值 |\n|--|--|\n| 段长中位 | 18 字 |\n',
            '设定/题材定位.md': (
                '# 题材定位\n- 题材类型：历史架空权谋\n- 题材参考包：历史架空权谋\n- 目标读者：男频\n\n## 对标登记\n'
                '| 书名 | 题材类型 | 强度 | 用途 |\n|--|--|--|--|\n| 异题材标杆 | 悬疑灵异 | 主对标（不同题材） | 仅借结构 |\n'
            ),
            '设定/关系.md': '| 角色A | 角色B | 关系类型 | 当前状态 | 变化 |\n|--|--|--|--|--|\n| 沈清河 | 谢砚 | 同僚 | 互相试探 | 第1章暗中试探 → 第50章彻底反目弑师 |\n',
            '追踪/_tracking-state.json': {
                'last_committed_chapter': 0,
                'context': {'active_character_names': ['沈清河']},
                'characters': {
                    '沈清河': {'identity': '大理寺少卿', 'state': '初入京城'},
                    '谢砚': {'identity': '大理寺评事', 'state': '面上随和'},
                },
                'foreshadow': {
                    'F01': {
                        'id': 'F01', 'status': '已埋', 'importance': '高', 'planted_chapter': 1, 'planned_resolution_chapter': 30,
                        'summary': '作者侧未揭底牌：真凶其实是谢砚亲生父亲',
                        'constraint': '禁令：谢砚此刻表现正常，绝不透露玉佩与真凶关联',
                    },
                },
            },
            '大纲/细纲_第001章.md': '### 第 1 章：初入公堂\n- 字数目标：2200\n- 目标情绪：悬念试探\n- 主角目标/关键选择：沈清河查旧案试探谢砚\n',
        })
        w_out = self.build_ok(1)
        for needle in ('召回降档：成立', '第1章暗中试探', '绝不透露玉佩与真凶关联'):
            self.assertIn(needle, w_out)
        for absent in ('custom_style=false', '第50章彻底反目弑师', '真凶其实是谢砚亲生父亲'):
            self.assertNotIn(absent, w_out)

        # 2) build_architect_brief: 4 列无独立 ID 剧情链不重复拼接 + 剧情/ 前缀单元召回 + 越界忽略
        vol_txt = self.brief_text('volume', '--volume', '1')
        self.assertIn('CH-01 复仇暗线 【不可拆散】', vol_txt)
        self.assertNotIn('复仇暗线 复仇暗线', vol_txt)
        self.assertIn('借旧账反咬立威', self.brief_text('outline', '--chapters', '1-2'))

        # 3) recall_short_benchmark.js: 登记对标缺失不私自换书 + 无 meta 同口径 + story_core 保留沿用经典/换新切口 + 多节号 state-check
        s_dir = Path(self.tmp.name) / 'short_review_fixes'
        write_files(s_dir, {
            '对标/无关书/_meta.json': {'genre_detected': '甜宠'},
            '对标/无关书/拆文报告.md': '### 故事核\n无关书。\n',
            '设定.md': (
                '## 短篇核心框架\n### 基本信息\n- 标题（暂定）：核验测试\n### 人设速写\n- 林青：主角\n'
                '### 参考的书\n| 书名 | 主要参考 / 顺带参考 | 同题材 / 不同题材 | 能学的写法 |\n|---|---|---|---|\n'
                '| 尚未拆完的书 | 主要参考 | 同题材 | 借结构 |\n## 构思要点\n- 题材：复仇打脸\n'
            ),
        })
        miss_data = self.recall_short(s_dir, 'plan')
        self.assertFalse(miss_data['found'])
        self.assertEqual(miss_data.get('missing_registered'), '尚未拆完的书')

        # 两个不同的冷门标签落到同一通用包，不能据此开放对标原文。
        cold = Path(self.tmp.name) / '冷门对标'
        write_files(cold, {
            '对标/无关书/_meta.json': {'genre_detected': '冷门：飞行竞速'},
            '对标/无关书/拆文报告.md': '### 故事核\n无关书。\n',
            '对标/无关书/写作手法.md': '#### 原文语感切片\n**切片 1｜导语**\n> 跨题材时不应注入。\n',
            '设定.md': read_text(s_dir / '设定.md').replace('| 尚未拆完的书 | 主要参考 | 同题材 |', '| 无关书 | 主要参考 | 未注明 |').replace('题材：复仇打脸', '题材：冷门：海底考古'),
        })
        for stage in ['opening', 'revise']:
            data = self.recall_short(cold, stage)
            self.assertFalse(data['same_genre'])
        self.assertFalse(self.recall_short(cold, 'opening')['use_benchmark_slice'])

        # 无 _meta.json 且未标「同题材」：plan 与 opening 口径一致，不误注入切片；且长故事核不截断沿用经典/换新切口
        long_pad = '这是一段用来模拟真实短篇拆文里较长主角背景目标冲突与核心行动描述的测试句子' * 4
        write_files(s_dir, {
            '对标/无元旧书/拆文报告.md': (
                f'### 故事核\n**主角**：{long_pad}\n**目标**：{long_pad}\n**冲突**：{long_pad}\n'
                '**沿用经典（八成）**：公开场铁证反杀\n**换新切口（两成）**：拿旧木尺量出真假印记\n'
            ),
            '对标/无元旧书/写作手法.md': '#### 原文语感切片\n**切片 1｜导语**\n> 一句不该被未确认题材漏进来的示范切片文本内容。\n',
            '设定.md': read_text(s_dir / '设定.md').replace('| 尚未拆完的书 | 主要参考 | 同题材 |', '| 无元旧书 | 主要参考 | 未注明 |'),
        })
        r_nm_p = self.recall_short(s_dir, 'plan')
        r_nm_o = self.recall_short(s_dir, 'opening')
        self.assertIsNone(r_nm_p['meta']['same_genre'])
        self.assertFalse(r_nm_o['same_genre'])
        self.assertFalse(r_nm_o['use_benchmark_slice'])
        self.assertIn('公开场铁证反杀', r_nm_p['sections']['story_core'])
        self.assertIn('拿旧木尺量出真假印记', r_nm_p['sections']['story_core'])

        # state-check 支持裸数字与中文节号并跨节追踪道具
        write_text(s_dir / '正文.md', '1\n林青把玉佩装进布袋带走，账上少了三万元。\n\n2\n隔天林青翻出玉佩拍在桌上。\n')
        sc_bare = self.recall_short(s_dir, 'state-check')
        self.assertEqual(sc_bare['section_count'], 2)
        self.assertTrue(any(p['item'] == '玉佩' and len(p['traces']) == 2 for p in sc_bare['prop_ledger']), sc_bare)

    def test_scene_progression_and_unit_handoff_recall(self):
        """Issue #227 & #228 回归：核心场面信息展开（长短篇抽取/路由/跨题材/旧库静默）与长篇剧情链期待交接透传。"""
        # ---- 1) 长篇：build_writer_prompt.js + build_architect_brief.js ----
        bench = self.book / '对标' / '军账权谋标杆'
        (bench / '角色').mkdir(parents=True, exist_ok=True)
        write_files(self.book, {
            '对标/军账权谋标杆/拆文报告.md': '# 拆文报告：军账权谋标杆\n\n## 基本信息\n题材：历史架空权谋\n\n## 核心发现\n- 铁账翻案。\n',
            '对标/军账权谋标杆/剧情/故事线.md': '# 故事线\n\n## 故事框架\n| 项目 | 内容 |\n|---|---|\n| 核心卖点与换新点 | 军账破局 |\n',
            '对标/军账权谋标杆/剧情/README.md': (
                '# 剧情目录\n\n## 剧情链清单\n| 链ID | 链名 | 包含单元（按序） | 是否可拆 | 跨单元怎么升级 | 期待交接方式 |\n'
                '|---|---|---|---|---|---|\n'
                '| CH-01 | 边关军账链 | 营帐验账 → 朝堂清算 | 不可拆散 | 从边镇副将升到中枢权贵 | 爽点余波引新麻烦（查账立功惊动兵部旧党派钦差追查） |\n'
                '| CH-02 | 盐铁暗线 | 码头查盐 → 盐运司对质 | 可单用 | 从私盐查到官商勾结 | 带旧钩进新线（上段缴获的半枚盐引指向江南旧案） |\n\n'
                '## 剧情单元清单\n| 剧情单元 | 类型 | 桥段标签 | 章节范围与体量 | 所属剧情链 | 情绪起伏 | 结局变化 | 使用前提 |\n'
                '|---|---|---|---|---|---|---|---|\n'
                '| `营帐验账.md` | 主线 | 查账打脸 | 第1-3章 | CH-01 | 压迫→反杀 | 夺回粮权 | 公开对账 |\n'
                '| `码头查盐.md` | 支线 | 暗访破局 | 第4-6章 | CH-02 | 怀疑→反制 | 截获盐船 | 港口感知 |\n'
            ),
            '对标/军账权谋标杆/剧情/营帐验账.md': '# 营帐验账\n\n| 项目 | 内容 |\n|---|---|\n| 概要 | 当堂核验军粮火漆账册反杀副将 |\n',
            '对标/军账权谋标杆/剧情/码头查盐.md': '# 码头查盐\n\n| 项目 | 内容 |\n|---|---|\n| 概要 | 夜查盐船识破假印 |\n',
            '对标/军账权谋标杆/剧情/情绪模块.md': (
                '# 情绪模块\n\n### EM-001 验账反杀\n| 字段 | 内容 |\n|---|---|\n'
                '| 读者想看什么 | 铁证翻盘 |\n| 情绪链 | 憋屈→亮证→反杀 |\n| 戏剧单元 | 对质亮档 |\n| 可替换项 | 账本→契约 |\n| 不可照搬 | 原书人名 |\n'
            ),
            '对标/军账权谋标杆/剧情/节奏.md': (
                '# 节奏\n\n## 爽点循环索引\n| 循环ID | 章节范围 | 铺垫层 | 释放层 | 反应层 | 衔接层 |\n|---|---|---|---|---|---|\n'
                '| RH-001 | 第1-3章 | 栽赃亏空 | 亮原档反杀 | 全营失声 | 牵出京官 |\n\n'
                '## 核心场面信息展开\n\n| 场面（章位/节位） | 苗头/异常 | 误判或初步反应 | 加压/阻滞 | 掀牌与二次反应 |\n|---|---|---|---|---|\n'
                '| {第N章·占位示例} | {异样} | {轻视} | {反咬} | {亮牌} |\n'
                '| 第1章·城门盘查 | 守卒暗中调换路引 | 县尉轻视外乡书生 | 差役拔刀逼交银钱 | 亮出御赐鱼符，县尉跪地改口全城传开 |\n'
                '| 第3章·营帐验账 | 粮册封漆色泽偏新 | 副将嗤笑文官不懂兵事 | 亲兵拔刀堵门催签画押 | 亮出兵部骑缝原档，副将冷汗直流全营改口 |\n'
                '| 第9章·朝堂弹劾 | 御史提前截走证人 | 权贵以为死无对证 | 殿前连上三道问罪折 | 呈上驿站签收底簿，主审当场改判扣押主谋 |\n'
            ),
            '对标/军账权谋标杆/文风.md': '# 文风\n- 文风可用：是\n\n### 片段 A — 基调：权谋对质\n```text\n营帐油灯噼啪作响，他把火漆原档推过案头，副将端杯的手顿时僵住。\n```\n',
            '设定/题材定位.md': '# 题材定位\n- 题材类型：历史架空权谋\n- 题材参考包：历史架空权谋\n- 目标读者：男频\n- 主对标书：军账权谋标杆\n## 对标登记\n| 书名 | 引用强度 | 文风借用 |\n|---|---|---|\n| 军账权谋标杆 | 主 | 同题材 |\n',
            '大纲/细纲_第001章.md': (
                '### 第 1 章：营帐核账\n- 属于哪段剧情：L1-01\n- 字数目标：2200 字\n- 目标情绪：压迫→反杀\n'
                '- 主角目标/关键选择：识破粮册封漆伪造并在营帐验账反杀副将\n- 核心事件：识破粮册封漆伪造并在营帐验账反杀副将\n'
            ),
        })

        # 1a) 直接验证 extractBenchmarkSceneProgression（过滤占位行 + outlineHint 关键词优先 + maxItems）
        sp_data = node_eval(
            'const m = require(process.argv[1]);'
            'const all = m.extractBenchmarkSceneProgression(process.argv[2], { outlineHint: "营帐验账 粮册封漆 副将" });'
            'const top2 = m.extractBenchmarkSceneProgression(process.argv[2], { outlineHint: "朝堂弹劾 御史", maxItems: 2 });'
            'process.stdout.write(JSON.stringify({ all, top2 }));',
            SCRIPTS / 'build_writer_prompt.js', bench, parse_json=True,
        )
        self.assertEqual(len(sp_data['all']), 3)
        self.assertEqual(sp_data['all'][0]['scene'], '第3章·营帐验账')
        self.assertEqual(len(sp_data['top2']), 2)
        self.assertEqual(sp_data['top2'][0]['scene'], '第9章·朝堂弹劾')

        # 1b) build_writer_prompt.js 同题材正向注入 + 写作硬底线四拍与轻松过渡章豁免
        wp_same = self.build_ok(1)
        for needle in ('核心场面信息展开（第3章·营帐验账）', '亮出兵部骑缝原档', '关键重场按四拍演透', '轻松日常或过渡章豁免'):
            self.assertIn(needle, wp_same)

        # 1c) build_architect_brief.js: outline 注入 ≤2 场且不重复，world/volume 不注入；#228 期待交接透传进 volume & outline
        self.assertNotIn('核心场面信息展开', self.brief_text('world'))
        vol_txt = self.brief_text('volume', '--volume', '1')
        self.assertNotIn('核心场面信息展开', vol_txt)
        self.assertIn('期待交接：爽点余波引新麻烦（查账立功惊动兵部旧党派钦差追查）', vol_txt)
        self.assertIn('期待交接：带旧钩进新线（上段缴获的半枚盐引指向江南旧案）', vol_txt)

        out_txt = self.brief_text('outline', '--chapters', '1-3')
        self.assertIn('### 主对标核心场面信息展开参考', out_txt)
        sp_block = out_txt.split('### 主对标核心场面信息展开参考', 1)[1].split('\n### ', 1)[0]
        sp_bullets = [ln for ln in sp_block.splitlines() if ln.startswith('- ')]
        self.assertEqual(len(sp_bullets), 2, sp_bullets)
        self.assertNotIn('核心场面信息展开（', out_txt)  # includeSceneProgression:false 防重复
        self.assertIn('期待交接：爽点余波引新麻烦', out_txt)

        # 1d) 跨题材主对标：隔离文风切片，但保留核心场面信息展开结构拍子
        self.set_profile('都市高武异能', '男频', '军账权谋标杆')
        wp_cross = self.build_ok(1)
        self.assertIn('主对标文风隔离', wp_cross)
        self.assertNotIn('营帐油灯噼啪作响', wp_cross)
        self.assertIn('核心场面信息展开（第3章·营帐验账）', wp_cross)

        # 1e) 旧库（无 核心场面信息展开 & 旧 5 列 剧情链清单无期待交接列）：静默跳过、无空标题
        write_files(bench, {
            '剧情/节奏.md': '# 节奏\n\n## 爽点循环索引\n| 循环ID | 章节范围 | 铺垫层 | 释放层 | 反应层 | 衔接层 |\n|---|---|---|---|---|---|\n| RH-001 | 第1-3章 | 栽赃亏空 | 亮原档反杀 | 全营失声 | 牵出京官 |\n',
            '剧情/README.md': (
                '# 剧情目录\n\n## 剧情链清单\n| 链ID | 链名 | 包含单元（按序） | 关联强度 | 跨单元升级逻辑 |\n|---|---|---|---|---|\n'
                '| CH-01 | 边关军账链 | 营帐验账 → 朝堂清算 | 强关联不可拆 | 从边镇升至朝堂 |\n\n'
                '## 剧情单元清单\n| 剧情单元 | 类型 | 桥段标签 | 章节范围与体量 | 所属剧情链 |\n|---|---|---|---|---|\n'
                '| `营帐验账.md` | 主线 | 查账打脸 | 第1-3章 | CH-01 |\n'
            ),
        })
        self.assertNotIn('核心场面信息展开', self.build_ok(1))
        out_leg_txt = self.brief_text('outline', '--chapters', '1-3')
        self.assertNotIn('核心场面信息展开', out_leg_txt)
        self.assertNotIn('期待交接：', out_leg_txt)

        # ---- 2) 短篇：recall_short_benchmark.js ----
        s_proj = Path(self.tmp.name) / '短篇场面展开测试'
        s_bench = s_proj / '对标' / '短篇场面标杆'
        craft_base = (
            '# 写作手法\n\n#### 原文语感切片\n'
            '**切片 1｜开门见山导语**\n> 家宴刚开席婆婆就宣布房子归小叔子。\n- 节奏注：首句立赌注。\n\n'
            '**切片 2｜对话交锋**\n> “你嫁进来没花钱？”我摊开转账单。\n- 节奏注：短句封死。\n\n'
            '**切片 3｜高潮清算**\n> 律师宣读公证原件，全家瞬间失声。\n- 节奏注：明账清算。\n\n'
            '#### 核心手法拆解\n**手法总计**：5 项 | 核心手法 Top3：明账反击 / 短对白 / 动作收尾\n'
        )
        write_files(s_proj, {
            '对标/短篇场面标杆/_meta.json': make_short_meta(
                genre='世情打脸', word_count=9600, created_at=None, voice_overrides={'hook_rate': 0.8},
            ),
            '对标/短篇场面标杆/拆文报告.md': '# 拆文报告\n\n### 故事核\n婆婆吞房款，儿媳当众亮公证流水。\n',
            '对标/短篇场面标杆/情节节点.md': 'N1 **开局逼签**：位置第1节\n',
            '对标/短篇场面标杆/写作手法.md': (
                craft_base + '\n#### 核心场面信息展开\n\n'
                '| 场面（章位/节位） | 苗头/异常 | 误判或初步反应 | 加压/阻滞 | 掀牌与二次反应 |\n|---|---|---|---|---|\n'
                '| {第N节·占位行} | {异样} | {轻视} | {反咬} | {亮牌} |\n'
                '| 第1节·开局立局家宴 | 婆婆刻意隐瞒拆迁协议金额 | 亲戚笑话我爱计较‘单引原话’ | 小叔子把放弃书拍在面前逼签 | 亮出购房首付凭证，亲戚瞬间闭嘴 |\n'
                '| 第4节·中段付费卡点 | 婆家偷偷带中介看房 | 丈夫以为我还在忍让 | 婆婆反咬我私吞家用并换门锁 | 亮出房产抵押告知函，中介掉头就走 |\n'
                '| 第7节·连环逼宫 | 小叔子伪造借条上门 | 对方笃定我怕闹大 | 拉亲友堵门直播施压 | 当众连线银行核对流水，围观倒戈 |\n'
                '| 第8节·高潮明账清算 | 法庭上婆家拒不认账 | 对方赌我拿不出原始转账 | 婆婆哭闹装病拖延宣判「场面原话」 | 呈交公证处全套流水原件，婆家败诉改口求饶 |\n'
            ),
            '设定.md': (
                '## 短篇核心框架\n### 基本信息\n- 标题（暂定）：测试短篇\n'
                '### 参考的书\n| 书名 | 主要参考 / 顺带参考 | 同题材 / 不同题材 | 能学的写法 |\n|---|---|---|---|\n'
                '| 短篇场面标杆 | 主要参考 | 同题材 | 节奏与场面展开 |\n## 构思要点\n- 题材：世情打脸\n'
            ),
        })

        # 2a) parseSceneProgression 过滤占位行，正确解析 4 条
        parsed_short = node_eval(
            'const fs = require("fs"); const m = require(process.argv[1]);'
            'process.stdout.write(JSON.stringify(m.parseSceneProgression(fs.readFileSync(process.argv[2], "utf8"))));',
            SHORT_WRITE_SCRIPTS / 'recall_short_benchmark.js', s_bench / '写作手法.md', parse_json=True,
        )
        self.assertEqual(len(parsed_short), 4)
        self.assertEqual(parsed_short[0]['scene'], '第1节·开局立局家宴')

        # 2b) plan 最多 3 条 + 文本输出含小节标题
        sp_plan_json = self.recall_short(s_proj, 'plan')
        plan_sp_lines = [ln for ln in sp_plan_json['sections']['scene_progression'].splitlines() if ln.strip()]
        self.assertEqual(len(plan_sp_lines), 3, plan_sp_lines)
        self.assertIn('## 核心场面信息展开', self.recall_short(s_proj, 'plan', as_json=False))

        # 2c) opening / mid / climax 精准选 1 行
        for stg, expected_scene in [('opening', '第1节·开局立局家宴'), ('mid', '第4节·中段付费卡点'), ('climax', '第8节·高潮明账清算')]:
            self.assertEqual(self.recall_short(s_proj, stg)['scene_progression']['scene'], expected_scene)
            stg_txt = self.recall_short(s_proj, stg, as_json=False)
            self.assertIn('## 核心场面信息展开参考', stg_txt)
            self.assertIn(expected_scene, stg_txt)

        # 2d) 跨题材短篇对标：跳过原文切片，但保留 scene_progression
        write_text(s_proj / '设定.md', read_text(s_proj / '设定.md').replace('- 题材：世情打脸', '- 题材：悬疑').replace('主要参考 | 同题材 |', '主要参考 | 不同题材 |'))
        s_cross = self.recall_short(s_proj, 'climax')
        self.assertFalse(s_cross['use_benchmark_slice'])
        self.assertIsNone(s_cross['slice'])
        self.assertEqual(s_cross['scene_progression']['scene'], '第8节·高潮明账清算')

        for stage in ('plan', 'opening', 'climax'):
            text = self.recall_short(s_proj, stage, as_json=False)
            self.assertNotIn('单引原话', text)
            self.assertNotIn('场面原话', text)
        self.assertIn('装病拖延宣判', self.recall_short(s_proj, 'climax', as_json=False))

        write_text(s_proj / '设定.md', read_text(s_proj / '设定.md').replace('## 构思要点',
                   '| 辅助标杆 | 顺带参考 | 同题材 | 结构 |\n## 构思要点'))
        write_files(s_proj, {'对标/辅助标杆/拆文报告.md': '## 可复用结构\n- 摊牌时亮账单『副本原话』。\n'})
        secondary = json.dumps(self.recall_short(s_proj, 'plan'), ensure_ascii=False)
        self.assertIn('摊牌时亮账单', secondary)
        self.assertNotIn('副本原话', secondary)

        # 2e) 旧短篇库缺节：plan & opening 静默跳过，无空标题
        write_text(s_bench / '写作手法.md', craft_base)
        self.assertNotIn('scene_progression', self.recall_short(s_proj, 'plan')['sections'])
        self.assertNotIn('## 核心场面信息展开', self.recall_short(s_proj, 'plan', as_json=False))
        self.assertIsNone(self.recall_short(s_proj, 'opening')['scene_progression'])
        self.assertNotIn('## 核心场面信息展开参考', self.recall_short(s_proj, 'opening', as_json=False))

    def test_long_slice_genre_pack_cli(self):
        slicer = SCRIPTS / 'slice_long_genre_pack.js'
        lst = run_node(slicer, '--list', '--json')
        self.assertEqual(lst.returncode, 0, lst.stderr)
        packs = json.loads(lst.stdout)['packs']
        self.assertGreaterEqual(len(packs), 38)
        self.assertIn('通用长篇', packs)

        plan = run_node(slicer, '--stage', 'plan', '--genre', '都市脑洞系统', '--json')
        self.assertEqual(plan.returncode, 0, plan.stderr)
        p_data = json.loads(plan.stdout)
        self.assertTrue(p_data['sliced'])
        self.assertEqual(p_data['sections'], [1, 2, 3])
        self.assertLess(p_data['char_count'], p_data['full_char_count'])
        self.assertIn('## 1. 故事线设计', p_data['text'])
        self.assertNotIn('## 4. 正文技巧', p_data['text'])

        with tempfile.TemporaryDirectory(prefix='long-slice-') as td:
            proj = Path(td)
            write_text(proj / '设定/题材定位.md', '# 题材定位\n- 题材参考包：都市脑洞系统\n')
            write_no_ex = run_node(slicer, '--stage', 'write', '--project', proj, '--no-examples', '--json')
            self.assertEqual(write_no_ex.returncode, 0, write_no_ex.stderr)
            w_data = json.loads(write_no_ex.stdout)
            self.assertTrue(w_data['sliced'])
            self.assertEqual(w_data['sections'], [4])
            self.assertIn('## 4. 正文技巧', w_data['text'])
            self.assertNotIn('## 5. 案例片段', w_data['text'])

            # --stage character (sec 3) & --stage audit (2.(四) 常见毒点)
            char_res = run_node(slicer, '--stage', 'character', '--genre', '都市脑洞系统', '--json')
            self.assertEqual(char_res.returncode, 0, char_res.stderr)
            c_data = json.loads(char_res.stdout)
            self.assertTrue(c_data['sliced'])
            self.assertEqual(c_data['sections'], [3])
            self.assertIn('## 3. 人物设计', c_data['text'])
            self.assertNotIn('## 4. 正文技巧', c_data['text'])

            audit_res = run_node(slicer, '--stage', 'audit', '--genre', '都市脑洞系统', '--json')
            self.assertEqual(audit_res.returncode, 0, audit_res.stderr)
            a_data = json.loads(audit_res.stdout)
            self.assertTrue(a_data['sliced'])
            self.assertEqual(a_data['sections'], ['2.4'])
            self.assertIn('常见毒点', a_data['text'])
            self.assertLess(a_data['char_count'], 800)

            # build_architect_brief.js injects 辅题材包 (secondary genre pack) into planning brief
            write_text(proj / '设定/题材定位.md', '# 题材定位\n- 题材参考包：历史架空权谋\n- 辅题材包：美食日常经营\n## 对标登记\n- 主对标书：无\n')
            brief_res = run_node(SCRIPTS / 'build_architect_brief.js', '--project', proj, '--task', 'world')
            self.assertEqual(brief_res.returncode, 0, brief_res.stderr)
            brief_info = json.loads(brief_res.stdout)
            brief_txt = read_text(Path(brief_info['brief']))
            self.assertIn('辅题材包 genre-styles/美食日常经营.md', brief_txt)
            self.assertIn('常见毒点', brief_txt)

        bad = run_node(slicer, '--stage', 'write', '--genre', '不存在的流派包')
        self.assertEqual(bad.returncode, 2)


if __name__ == '__main__':
    unittest.main()
