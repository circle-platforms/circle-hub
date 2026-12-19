import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

test('the skill says when it applies, gives the index form the pack binds, and promises no interface the Hub does not have', () => {
  const skill = readFileSync(new URL('./SKILL.md', import.meta.url), 'utf8');
  const head = /^---\nname: story-traceability\ndescription: ([^\n]+)\n---\n/.exec(skill);
  assert.ok(head, 'frontmatter');
  assert.match(head[1]!, /[A-Za-z]+ [A-Za-z]+ [A-Za-z]+/, 'English purpose sentence');
  assert.match(head[1]!, /\p{Script=Han}/u, 'Chinese trigger phrases');
  assert.ok(head[1]!.length <= 1024, 'description <= 1024');
  assert.ok(skill.includes('`knowledge:index:ORBIT:Rel_ORBIT_7_1_0_30?kind=case&key=stories`'));
  assert.ok(!skill.includes('等待核心') && !skill.includes('旧视图'));
});
