// Step 08, what a member may read and what he is told when he may not or when the system will not let him: the Hub's own
// permission (a business system is assigned to its members; the administrators read every one), the permission of the business
// system itself (the account the Hub reads with may not see an object), and a system that cannot be logged in to at the time.
// Every test starts its own Hub and its own loopback systems; nothing outside the machine is reached, every name is invented.
//
// A member reads a connected system through Circle, that is through the MCP tool start_run of the workflow that reads
// originals. What he is told is the text Circle shows plus the message and next step of each error of the answer.
//
// A test whose name ends with （今天已有） describes what the Hub does today and must keep doing; the others describe the goal
// and fail until it is built. A fact the goal names is asserted by the words the goal uses.
// Run: TZ=UTC node --test --test-concurrency=1 tests/story/step-08-permissions.test.ts
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { startPostgres, type TemporaryPostgres } from '../../hub/testing/postgres.ts';
import { BUG, NAME, connectAgile, connectPlm, lacks, openStory, readAgile, readPlm } from './support/story-hub.ts';

let postgres: TemporaryPostgres;
before(async () => {
  postgres = await startPostgres();
});
after(async () => {
  await postgres?.stop();
});

// ------------------------------------------------------------------------------------------------------------------ S08-8

test('S08-8 Hub 没有允许成员看某个业务系统（没分配给他）：他读它得到「无权限」，说明要找 Hub 的管理员分配', async (t) => {
  const { story, systems } = await openStory(t, { postgres });
  await connectPlm(story, systems, { assign: 'nobody' });
  const member = await story.member('synthetic-member-a', ['source-read']);
  const told = await readPlm(story, member);
  assert.equal(told.isError, true);
  assert.deepEqual(
    lacks(told.said, {
      '无权限': /无权限/,
      '要找管理员': /管理员/,
      '管理员要做的事是分配': /分配/,
    }),
    [],
    `回答没有说明这些事实。成员看到的回答：\n${told.said}`,
  );
});

test('S08-8 管理员不用分配就能读这个业务系统', async (t) => {
  const { story, systems } = await openStory(t, { postgres });
  await connectPlm(story, systems, { assign: 'nobody' });
  await story.hub.assignPack(story.admin.principal, 'source-read');
  const told = await readPlm(story, story.admin);
  assert.equal(told.isError, false, `管理员读未分配的业务系统，实际回答：\n${told.said}`);
});

test('S08-8 管理员把业务系统分配给全体成员以后，成员就读得到（今天已有）', async (t) => {
  const { story, systems } = await openStory(t, { postgres });
  await connectPlm(story, systems, { assign: 'nobody' });
  const member = await story.member('synthetic-member-a', ['source-read']);
  assert.equal((await readPlm(story, member)).isError, true, '没分配时读不到');
  const assigned = await story.circleHub(['resource', 'assign', await story.resourceId(NAME.plm), '--all']);
  assert.equal(assigned.code, 0, assigned.text);
  const told = await readPlm(story, member);
  assert.equal(told.isError, false, told.said);
});

// ------------------------------------------------------------------------------------------------------------------ S08-9

test('S08-9 Hub 允许成员看，但 PLM 对 Hub 用的账号返回 403：回答如实说明是 PLM 没有权限、要找 PLM 的维护者开，不是找 Hub 的管理员分配', async (t) => {
  const { story, systems } = await openStory(t, { postgres });
  systems.refused.add(BUG.refused);
  await connectPlm(story, systems);
  const member = await story.member('synthetic-member-a', ['source-read']);
  const told = await readPlm(story, member, BUG.refused);
  assert.equal(told.isError, true);
  assert.deepEqual(
    lacks(told.said, {
      '是 PLM 那边的事': /PLM/,
      '没有权限（被拒绝）': /没有权限|无权|拒绝|不允许/,
      '要找 PLM 的维护者': /维护者|维护人|负责人|PLM\s*(的)?管理员/,
    }),
    [],
    `回答没有说明这些事实。成员看到的回答：\n${told.said}`,
  );
  assert.doesNotMatch(told.said, /管理员[^。；\n]*分配|分配[^。；\n]*管理员/, '不能让他去找 Hub 的管理员分配：Hub 已经允许他看了');
});

test('S08-9 PLM 对某个缺陷返回 403，不影响同一个成员读 PLM 里别的缺陷（今天已有）', async (t) => {
  const { story, systems } = await openStory(t, { postgres });
  systems.refused.add(BUG.refused);
  await connectPlm(story, systems);
  const member = await story.member('synthetic-member-a', ['source-read']);
  assert.equal((await readPlm(story, member, BUG.refused)).isError, true);
  const other = await readPlm(story, member, BUG.readable);
  assert.equal(other.isError, false, other.said);
});

// ------------------------------------------------------------------------------------------------------------------ S08-10

test('S08-10 PLM 这时登不上：回答说明是哪个系统、该等谁', async (t) => {
  const { story, systems } = await openStory(t, { postgres });
  await connectPlm(story, systems);
  await connectAgile(story, systems);
  await systems.plmLogin.close();
  const member = await story.member('synthetic-member-a', ['source-read']);
  const told = await readPlm(story, member);
  assert.equal(told.isError, true);
  assert.deepEqual(
    lacks(told.said, {
      '是哪个系统（PLM）': /PLM/,
      '等谁（维护者、管理员或负责人）': /维护者|管理员|负责人/,
    }),
    [],
    `回答没有说明这些事实。成员看到的回答：\n${told.said}`,
  );
});

test('S08-10 PLM 登不上时，同一个成员读敏捷平台照常成功（今天已有）', async (t) => {
  const { story, systems } = await openStory(t, { postgres });
  await connectPlm(story, systems);
  await connectAgile(story, systems);
  await systems.plmLogin.close();
  const member = await story.member('synthetic-member-a', ['source-read']);
  assert.equal((await readPlm(story, member)).isError, true);
  const other = await readAgile(story, member);
  assert.equal(other.isError, false, other.said);
});

test('S08-10 两个系统同时有问题：PLM 登不上、敏捷平台的密码被改，两次回答各自说明自己的系统', async (t) => {
  const { story, systems } = await openStory(t, { postgres });
  await connectPlm(story, systems);
  await connectAgile(story, systems);
  await systems.plmLogin.close();
  systems.agile.setPassword('Changed#Pass999');
  systems.agile.expireTokens();
  const member = await story.member('synthetic-member-a', ['source-read']);
  const plm = await readPlm(story, member);
  const agile = await readAgile(story, member);
  assert.equal(plm.isError, true);
  assert.equal(agile.isError, true);
  assert.deepEqual(lacks(plm.said, { '说的是 PLM': /PLM/ }), [], `PLM 的回答没有说明是哪个系统：\n${plm.said}`);
  assert.deepEqual(lacks(agile.said, { '说的是敏捷平台': /敏捷/, '登录失败': /登录失败/ }), [], `敏捷平台的回答没有说明这些事实：\n${agile.said}`);
  assert.doesNotMatch(plm.said, /敏捷/, 'PLM 的回答里不会是敏捷平台的事');
  assert.doesNotMatch(agile.said, /PLM/, '敏捷平台的回答里不会是 PLM 的事');
});
