import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Principal } from '../../records/api.ts';
import type { PageContext } from './context.ts';
import {
  needsRebuildPage,
  rebuildNeededBanner,
  renderRebuildPage,
  RESET_CONFIRM_WORD,
  RESET_SCOPES,
  resetRebuildSection,
} from './reset.ts';

const ADMIN: Principal = { id: 'usr_01aryz0123456789abcdefghjk', name: '合成管理员', role: 'admin' };
const MEMBER: Principal = { id: 'usr_01bryyz0123456789abcdefghjm', name: '合成成员', role: 'user' };

function ctx(principal: Principal, path = '/console/settings?tab=hub'): PageContext {
  const url = new URL(path, 'http://127.0.0.1');
  return {
    deps: {} as PageContext['deps'],
    principal,
    admin: principal.role === 'admin',
    url,
    csrf: 'synthetic-csrf',
    chrome: (title, extra = {}) => ({ title, user: { name: principal.name, role: principal.role, admin: principal.role === 'admin' }, csrf: 'synthetic-csrf', ...extra }),
    userName: async () => principal.name,
  };
}

test('the dialog that resets the Hub posts to admin/do/reset with confirm and keep_config', () => {
  const body = String(resetRebuildSection(ctx(ADMIN)));
  assert.match(body, /id="reset-rebuild"/);
  assert.match(body, /action="\/console\/admin\/do\/reset"/);
  assert.match(body, /name="confirm"/);
  assert.match(body, /name="keep_config"/);
  assert.match(body, new RegExp(RESET_CONFIRM_WORD));
  for (const row of RESET_SCOPES) {
    assert.match(body, new RegExp(row.label));
    assert.match(body, new RegExp(row.clears.replace(/^清掉|。$/g, '').slice(0, 8)));
  }
  assert.equal(String(resetRebuildSection(ctx(MEMBER))), '');
});

test('needs-rebuild page offers archive-and-init and definition restore for an admin', () => {
  const page = needsRebuildPage(ctx(ADMIN, '/console/rebuild'), {
    reason: '当前数据与本版本对不上。',
    detail: '合成检查未通过。',
  });
  assert.equal(page.status, 200);
  const body = String(page.body);
  assert.match(body, /需要重建/);
  assert.match(body, /当前数据与本版本对不上/);
  assert.match(body, /归档并初始化/);
  assert.match(body, /用定义文件恢复/);
  assert.match(body, /circle-hub apply/);
  assert.match(body, /action="\/console\/rebuild\/preview"/);
  assert.match(body, /name="scope" value="all"/);
  assert.match(body, /name="confirm" value="重建"/);
});

test('renderRebuildPage is a pure document for the lightweight server', () => {
  const anonymous = renderRebuildPage({
    authorized: false,
    csrf: 'anon-csrf',
    loginNonce: 'nonce-1',
    rebuildNeeded: { reason: '库结构与本版本不一致。' },
  });
  assert.match(anonymous, /需要重建/);
  assert.match(anonymous, /action="\/console\/rebuild\/authorize"/);
  assert.match(anonymous, /name="setup_code"/);
  assert.match(anonymous, /name="nonce" value="nonce-1"/);
  assert.doesNotMatch(anonymous, /归档并初始化/);

  const authorized = renderRebuildPage({
    authorized: true,
    csrf: 'auth-csrf',
    actionId: 'action-1',
    rebuildNeeded: { reason: '库结构与本版本不一致。', detail: '合成诊断。' },
    plan: {
      request: { scopes: 'all', keepConfig: false },
      inspection: {
        available: true,
        compatible: false,
        needsRebuild: true,
        diagnostics: [],
        canKeepConfig: false,
        choices: [{ scopes: 'all', keepConfig: false, definitionAllowed: true }],
      },
      counts: [{ scope: 'history', retained: 0, cleared: 0 }],
      blocked: [],
    },
  });
  assert.match(authorized, /合成诊断/);
  assert.match(authorized, /action="\/console\/rebuild\/preview"/);
  assert.match(authorized, /action="\/console\/rebuild\/execute"/);
  assert.match(authorized, /name="actionId" value="action-1"/);
  assert.match(authorized, /预检正确/);

  const running = renderRebuildPage({
    authorized: true,
    csrf: 'auth-csrf',
    rebuildNeeded: { reason: '库结构与本版本不一致。' },
    operation: { operationId: '11111111-1111-1111-1111-111111111111', acknowledged: true, running: true, completed: false },
  });
  assert.match(running, /重建进行中/);
  assert.match(running, /href="\/console\/reset\/status\/11111111-1111-1111-1111-111111111111"/);
});

test('the preview of a reset that is held back (a member\'s bot works) says why and what to do, and offers no way to confirm it', () => {
  const reason = '已被占用：成员 合成成员甲 的机器人正在运行任务，Hub 没有记下它是什么时候开始运行的，这次重置会先停掉 Hub，它用的凭据随之失效。';
  const nextAction = '请等任务结束后再试；成员自己可以停止他的任务，停止后就可以重置。';
  const page = renderRebuildPage({
    authorized: true,
    csrf: 'auth-csrf',
    actionId: 'action-1',
    rebuildNeeded: { reason: '库结构与本版本不一致。' },
    plan: {
      request: { scopes: 'all', keepConfig: false },
      inspection: { available: true, compatible: true, needsRebuild: false, diagnostics: [], canKeepConfig: true, choices: [{ scopes: 'all', keepConfig: false, definitionAllowed: false }] },
      counts: [{ scope: 'history', retained: 0, cleared: null }],
      blocked: [{ reason, nextAction }],
    },
  });
  assert.match(page, new RegExp(`当前不能执行：${reason}`), 'the reason, with the next step beside it');
  assert.ok(page.includes(nextAction), 'what to do and when to try again');
  assert.doesNotMatch(page, /action="\/console\/rebuild\/execute"/, 'no way to confirm a reset that is held back');
  assert.doesNotMatch(page, /预检正确，可以确认执行/, 'the page does not call the preview good');
});

test('overview banner names the rebuild page', () => {
  const body = String(rebuildNeededBanner({ reason: '库结构与本版本不一致。' }));
  assert.match(body, /需要重建/);
  assert.match(body, /href="\/console\/rebuild"/);
  assert.match(body, /库结构与本版本不一致/);
});
