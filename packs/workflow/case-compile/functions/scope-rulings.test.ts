import assert from 'node:assert/strict';
import { test } from 'node:test';
import { extractScopeUserRulings } from './scope.ts';
import { buildCompileBrief, withScopeUserRulings, validateCompileBrief } from './authoring-brief.ts';

test('scope rulings bind exact declared headings and preserve the recorded wording', () => {
  const text = '# 范围\n## 全局\n使用者决定：全局原话  \n## 用例 case-a\n- 使用者决定：本条原话\n## 用例 case-b\n使用者决定：另一条原话\n';
  assert.deepEqual(extractScopeUserRulings(text, new Set(['case-a']), 'case-a'), [
    { target: 'case-a', ruling: '使用者决定：全局原话  ' },
    { target: 'case-a', ruling: '使用者决定：本条原话' },
  ]);
});
test('scope decisions refresh cached brief derivations without mutating sealed files or keeping withdrawn decisions', () => {
  const brief = buildCompileBrief({item:{id:'item-synthetic',fields:{autoid:'case-a',title:'合成裁定',recomposition:{receipt:`rec:${'b'.repeat(64)}`,record:{schema:'recompose-record@2',test_case_identifier:{id:'case-a'},traceability:{source_atoms:[]},preconditions:[],expected_results:{slots:[]},test_inputs:{actions:[]},open_issues:[]}}}}, index:'0', knowledge:{root:'a'.repeat(64),nodes:new Map(),lines:new Map(),parameters:new Map()},policy:null,createdAt:'2026-01-01T00:00:00.000Z'})!;
  const original = JSON.stringify(brief);
  const current = withScopeUserRulings(brief,[{target:'case-a',ruling:'使用者决定：按原话重写'}],'cards/current.md');
  assert.deepEqual(current.task.user_rulings,[{source:'cards/current.md',target:'case-a',ruling:'使用者决定：按原话重写',from_scope:true}]);
  assert.notEqual(current.brief_sha256,brief.brief_sha256);
  assert.equal(validateCompileBrief(current).ok,true);
  assert.equal(JSON.stringify(brief),original);
  assert.deepEqual(withScopeUserRulings(current,[],'cards/current.md').task.user_rulings,[]);
  const prev = structuredClone(current);
  prev.task.user_rulings = [{ source: 'scope.md', target: 'case-a', ruling: '用户决定：旧记录' }];
  assert.deepEqual(withScopeUserRulings(prev, []).task.user_rulings, []);
  assert.throws(()=>withScopeUserRulings(brief,[{target:'case-b',ruling:'用户决定：其他用例'}]),(e:Error&{category?:string})=>e.category==='invalid_parameters');
});
test('scope headings are declared syntax, never global keywords, ID substrings or quoted evidence', () => {
  const text = '## 全局其他文字\n使用者决定：不属于全局声明\n## Global extra\nUser decision: not global\n## 用例 case-ab\n使用者决定：不属于case-a\n## Case case-ab\nUser decision: not case-a\n## case-a（显示标题）\n```text\n使用者决定：这是引用\n用户决定：这是引用\nUser decision: fenced quote\n```\n使用者决定：这是明确记录\n### 未声明的标题\n使用者决定：没有明确归属\n';
  assert.deepEqual(extractScopeUserRulings(text, new Set(['case-a']), 'case-a'), [{ target: 'case-a', ruling: '使用者决定：这是明确记录' }]);
});
test('scope rulings accept both English and Chinese declared headings and all three ruling prefixes', () => {
  const text = [
    '# Scope',
    '## Global',
    'User decision: use ipv4 only',
    '- 用户决定：跳过对端重启',
    '## Case case-a (display)',
    '- User decision: keep default port',
    '使用者决定：保留原超时',
    '## 用例 case-a',
    '用户决定：使用测试端口',
    '## Case case-b',
    'User decision: for another case',
  ].join('\n');
  assert.deepEqual(extractScopeUserRulings(text, new Set(['case-a']), 'case-a'), [
    { target: 'case-a', ruling: 'User decision: use ipv4 only' },
    { target: 'case-a', ruling: '用户决定：跳过对端重启' },
    { target: 'case-a', ruling: 'User decision: keep default port' },
    { target: 'case-a', ruling: '使用者决定：保留原超时' },
    { target: 'case-a', ruling: '用户决定：使用测试端口' },
  ]);
});
