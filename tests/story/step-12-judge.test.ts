// M6, 2026-12-20: a shared judge configuration failure must leave the existing compile waiting at its gates.
// The 401 error shape is from the recorded refusal; the successful response below is derived from the Plumb gateway's source,
// rather than from an observed production reply. The synthetic bed remains separate from production.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { COMPILE_SKIP, autoids, standardCases } from './support/compile.ts';
import { all, bed, json } from './support/flow-bed.ts';
import { runCompileFlow } from './support/flow.ts';

test('S12 已设置密钥但缺判定服务地址时没有开始编译', { skip: COMPILE_SKIP, timeout: 120_000 }, async () => {
  const booking = await bed.book();
  assert.equal(booking.answer.isError, false, booking.answer.text);
  const ran = await runCompileFlow(bed, { cases: standardCases(autoids(2)), booking: booking.run, keepBooking: true, judge: 'plumb', plumb: { key: 'synthetic-key' } });
  assert.equal(ran.result.status, 'stopped', JSON.stringify(ran.result));
  assert.deepEqual(ran.agents, []);
  assert.equal(existsSync(join(ran.folder, 'open-compile.json')), false);
  assert.ok((await bed.held()).some(row => row.run === booking.run));
});

test('S12 判定服务拒绝密钥，保留计划，再启动时从关口继续', { skip: COMPILE_SKIP, timeout: 600_000 }, async () => {
  const oldKey = 'synthetic-expired-key', currentKey = 'synthetic-replacement-key';
  const model = 'synthetic-judge-1.0.0';
  const seen: Array<{ accepted: boolean; method?: string; path?: string }> = [];
  const server = createServer((req, res) => {
    const accepted = req.headers.authorization === 'Bearer ' + currentKey;
    seen.push({ accepted, method: req.method, path: req.url });
    let input = '';
    req.setEncoding('utf8'); req.on('data', chunk => { input += chunk; });
    req.on('end', () => {
      res.setHeader('Content-Type', 'application/json');
      res.setHeader('Cache-Control', 'no-store');
      if (!accepted) {
        res.statusCode = 401;
        res.end(JSON.stringify({ error: { type: 'invalid_api_key', message: 'Authentication failed (key_expired)', retryable: false } }));
        return;
      }
      if (req.method !== 'POST' || req.url !== '/v1/judge') { res.statusCode = 404; res.end('{}'); return; }
      const body = JSON.parse(input) as { task: string; questions: Record<string, { task?: string; type?: string }> };
      const gate = { action: 'pass', calibrated: true, calibration_source: 'synthetic-bench', threshold: 0.8, reject_threshold: 0.2 };
      const answers = Object.fromEntries(Object.entries(body.questions).map(([id, q]) => {
        const task = q.task ?? body.task;
        const choice = task === 'sequence' || task === 'scenario_fidelity' || q.type === 'choice';
        const answer = choice
          ? { type: 'choice', value: '保持', choice: '保持', confidence: 0.93, probabilities: { '保持': 0.93, '改变': 0.04, '未实现': 0.03 } }
          : { type: 'noul', value: 0.93, match: 0.93, probabilities: { yes: 0.93, no: 0.07 } };
        return [id, { answer, gate, status: '未确认', decided_by: '模型', model_version: model }];
      }));
      res.end(JSON.stringify({ model, answers, model_version: model, status: '未确认', decided_by: '模型' }));
    });
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  const url = 'http://127.0.0.1:' + address.port;
  try {
    const cases = standardCases(autoids(2));
    const first = await runCompileFlow(bed, { cases, judge: 'plumb', plumb: { url, key: oldKey }, keepBooking: true });
    assert.equal(first.result.status, 'stopped', JSON.stringify(first.result));
    const state = json(join(first.folder, 'pipeline.json'));
    assert.deepEqual(state.cases.map((c: any) => [c.stage, c.stop_kind, c.attempts.write]), [['stopped', 'judge_refused', 1], ['stopped', 'judge_refused', 1]]);
    assert.equal(seen.length > 0 && seen.every(row => !row.accepted && row.path === '/v1/judge'), true);
    assert.deepEqual(first.submissions, []);
    assert.ok((await bed.held()).some(row => row.run === first.booking));

    const second = await runCompileFlow(bed, { cases, folder: first.folder, booking: first.booking, judge: 'plumb', plumb: { url, key: currentKey }, keepBooking: true });
    assert.equal(second.result.status, 'done', JSON.stringify(second.result));
    assert.deepEqual(second.result.totals, all(2));
    assert.ok(seen.some(row => row.accepted && row.path === '/v1/judge'));
    assert.deepEqual(second.agents.filter(label => label.startsWith('重组 ') || label.startsWith('编写 ')), []);
    assert.deepEqual(second.submissions, [2]);
  } finally { await new Promise<void>((resolve, reject) => server.close(err => err ? reject(err) : resolve())); }
});
