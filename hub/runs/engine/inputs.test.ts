// withRevision: the identity a run's sources record carries the revision the Hub read. An id already pinned (a trailing
// root or root pair, or exactly the revision read) is never pinned twice; a literal @ inside the id (the catalog name of
// a knowledge view) is percent-escaped, so the pinned identity still fits system:type:id[@revision] and the view parser
// decodes it back to the same id.
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { createTestParserRegistry as createDefaultRegistry } from '../../testing/parsers.ts';
import type { LoadedWorkflow } from '../../ports.ts';
import type { EngineContext } from './deps.ts';
import { Refusal } from './errors.ts';
import { bindInputs, withRevision } from './inputs.ts';

const FROM = 'a'.repeat(64);
const TO = 'b'.repeat(64);
const PAIR = `${FROM}..${TO}`;
const CATALOGED = 'knowledge:impact:famx:Rel_FAMX_10_6_1_56..Rel_FAMX_10_6_1_57?changed=definition&catalog=commands@1';

describe('withRevision', () => {
  test("an impact-view id that carries catalog=commands@1 escapes @ inside the id and then appends the root-pair revision", () => {
    assert.equal(withRevision(CATALOGED, PAIR), `knowledge:impact:famx:Rel_FAMX_10_6_1_56..Rel_FAMX_10_6_1_57?changed=definition&catalog=commands%401@${PAIR}`);
  });

  test("an id that already carries a revision is not appended again", () => {
    assert.equal(withRevision(`${CATALOGED}@${PAIR}`, PAIR), `${CATALOGED}@${PAIR}`, '根对修订');
    assert.equal(withRevision(`knowledge:index:famx:Rel_FAMX_10_6_1_57?kind=case&key=defects@${FROM}`, FROM), `knowledge:index:famx:Rel_FAMX_10_6_1_57?kind=case&key=defects@${FROM}`, '单根修订');
    assert.equal(withRevision('agile:mindmap:900301@1', '1'), 'agile:mindmap:900301@1', '标识末尾正是读到的修订');
  });

  test("an id with no revision is joined as it stands", () => {
    assert.equal(withRevision('agile:mindmap:900301', '1'), 'agile:mindmap:900301@1');
    assert.equal(withRevision('knowledge:impact:famx:Rel_FAMX_10_6_1_56..Rel_FAMX_10_6_1_57?changed=definition', PAIR), `knowledge:impact:famx:Rel_FAMX_10_6_1_56..Rel_FAMX_10_6_1_57?changed=definition@${PAIR}`);
    assert.equal(withRevision('doc:doc:规格', '9'.repeat(64)), `doc:doc:规格@${'9'.repeat(64)}`);
  });

  test("when no revision was read, or the join is not a legal id, the original id is kept", () => {
    assert.equal(withRevision(CATALOGED, null), CATALOGED);
    assert.equal(withRevision('not an id', '1'), 'not an id');
  });
});

test('bindInputs distinguishes unassigned enabled resources from unconfigured types (D05 R[3])', async () => {
  const workflow = {
    pack: { id: 'source-read', space: 'team' },
    workflow: { inputs: [{ slot: 'defect', role: 'subject', required: true, accepts: ['plm:bug'] }] },
  } as unknown as LoadedWorkflow;
  const user = { id: 'usr_0' + 'a'.repeat(25), name: '合成成员', role: 'user' as const };
  let readCalls = 0;

  // Case 1: Hub has no enabled resource for plm:bug (accepts false both with and without context) -> SOURCE_READ_FAILED without calling read.
  const noneCtx = {
    parsers: createDefaultRegistry(),
    deps: {
      records: { artifacts: {}, store: {} },
      external: {
        accepts: async () => false,
        read: async () => { readCalls++; return { ok: false, id: 'plm:bug:1', reason: 'should not be called' }; },
      },
    },
  } as unknown as EngineContext;
  await assert.rejects(
    bindInputs(noneCtx, user, workflow, { defect: { external: 'plm:bug:1' } }, 'run_0' + 'a'.repeat(25), 'trace'),
    (error: unknown) => {
      assert.ok(error instanceof Refusal);
      assert.equal(error.errors[0].code, 'SOURCE_READ_FAILED');
      assert.match(error.errors[0].message, /没有能读 plm:bug 的已启用资源/);
      return true;
    },
  );
  assert.equal(readCalls, 0);

  // Case 2: Hub has an enabled resource for plm:bug not assigned to user (accepts(id, ctx)=false, accepts(id)=true) -> delegates to read -> SOURCE_NOT_PERMITTED.
  const unassignedCtx = {
    parsers: createDefaultRegistry(),
    deps: {
      records: { artifacts: {}, store: {} },
      external: {
        accepts: async (_id: string, ctx?: unknown) => ctx === undefined,
        read: async (id: string) => {
          readCalls++;
          return {
            ok: false,
            id,
            reason: 'unassigned in Hub',
            inputError: {
              code: 'SOURCE_NOT_PERMITTED',
              message: '当前账户尚未在 Hub 获分配使用业务系统 合成 PLM（PLM 查询服务）（plm:bug），没有读取权限',
              fix: '请联系管理员在 Hub 把该业务系统资源分配给你或你所在的团队后再重新开始',
            },
          };
        },
      },
    },
  } as unknown as EngineContext;
  await assert.rejects(
    bindInputs(unassignedCtx, user, workflow, { defect: { external: 'plm:bug:1' } }, 'run_0' + 'a'.repeat(25), 'trace'),
    (error: unknown) => {
      assert.ok(error instanceof Refusal);
      assert.equal(error.errors[0].code, 'SOURCE_NOT_PERMITTED');
      assert.match(error.errors[0].message, /合成 PLM（PLM 查询服务）/);
      assert.match(error.errors[0].fix ?? '', /管理员.*分配/);
      return true;
    },
  );
  assert.equal(readCalls, 1);
});
