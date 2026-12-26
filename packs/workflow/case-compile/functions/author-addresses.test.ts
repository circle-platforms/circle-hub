// Author provenance of addresses (decision 115, as the reference implementation does it; decision 245): an address the author wrote in
// the steps or the expectations of the case stays when it is not on the environment and is disclosed; an address the plan made up is
// refused. A replacement may only replace an address the locked tree parses out of the author's commands. When an inverse parses with
// several leading-parameter counts, the plan's own cleanup stands if it is one of them. Synthetic addresses only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkAddresses, checkCommandsKnown } from './checks.ts';
import { writtenAddresses } from './command-obligations.ts';
import { runtimeDigest } from './runtime-contract.ts';
import { editSubjectDoc } from './test-support.ts';
import { fixture, cleanup } from '../testing/inverse-alternatives.ts';

const OFF = '198.51.100.7', ON = '192.0.2.10';

/** The fixture with a read-only device command that takes an address, the author's case text and an optional replacement. */
function peer(planned: string, authored: string, replacements: Array<{ case: string; bed: string }> = []) {
  const value = fixture([`show demo peer ${planned}`]);
  const catalog = value.subject.command_catalog as { root: string; entries: Array<Record<string, unknown>> };
  catalog.entries.push({ words: ['show', 'demo', 'peer'], reference: `tree:${catalog.root}/commands/show/demo/peer`, signatures: [{ id: '1', reference: `src:${catalog.root}/xml@1/x/commands/peer[1]/arguments`, params: [{ name: 'address', type: 'ipv4', native_type: { name: 'IPADDR', declaration: `src:${catalog.root}/xml@1/x/commands/peer[1]/arguments/arg[1]`, grammar: 'famx-command-tree@1' } }] }] });
  const subject = value.subject as unknown as Record<string, unknown>;
  subject.case_texts = [`show demo peer ${authored}`];
  (subject.data as Record<string, unknown>).replacements = replacements;
  return value;
}

const MASK = [255, 255, 255, 0].join('.'), HOST_MASK = [255, 255, 255, 255].join('.');

test('an off-environment address the author wrote is kept and disclosed; the same address made up by the plan is refused', () => {
  const rows = checkAddresses(peer(OFF, OFF));
  assert.equal(rows[0]?.verdict, 'pass', JSON.stringify(rows));
  assert.match(rows[0]!.statement, new RegExp(`作者在步骤或预期结果里写的 1 个地址不在本环境可达范围里，照原值保留（同 SyntheticReference：只拒自动化用例自己编的地址，作者写的写入披露），测试执行时可能连不通：${OFF.replaceAll('.', '\\.')}`));
  const refused = checkAddresses(peer(OFF, '203.0.113.9'));
  assert.ok(refused.some((row) => row.code === 'case-compile.address_off_bed' && /也不是作者在步骤或预期结果里写的地址/.test(row.statement)), JSON.stringify(refused));
});

// On 2026-12-14 a real compile left 28 cases unwritten for one reason. Each configures a rule whose trigger is a network the author wrote inside a
// quoted string parameter, and expects an answer that carries an address of that network, which the author names in the sentence. The plan has to
// put that address into a record on the upstream device, in an address parameter; the tree resolves no address parameter in the author's own
// command, so the check took the author's address for one the plan had made up.
test('an address the author wrote in a string parameter or in a sentence is the author’s too, by value; one inside a longer address or another word is not', () => {
  const said = (planned: string, text: string, replacements: Array<{ case: string; bed: string }> = []) => { const value = peer(planned, '203.0.113.9', replacements); (value.subject as unknown as Record<string, unknown>).case_texts = [text]; return checkAddresses(value); };
  for (const text of [`demo rule "r1" 3 "${OFF}/32" 2，客户端查询，应答里的地址落在这个网段里`, `demo rule "r1" 3 "198.51.100.0/24" 2，客户端查询，应答附加记录包含${OFF}`, `应答里带 ${OFF}。`, `应答里带 ${OFF}.`, `上游 ip:${OFF}`, `上游 pool-a:${OFF}`, `curl http://${OFF}:8080/`, `应答里带 ::ffff:${OFF}`]) {
    const rows = said(OFF, text);
    assert.equal(rows[0]?.verdict, 'pass', text + ' ' + JSON.stringify(rows));
    assert.deepEqual((rows[0]!.data as { author_kept?: string[] }).author_kept, [OFF], text);
    assert.match(rows[0]!.statement, /作者在步骤或预期结果里写的 1 个地址不在本环境可达范围里，照原值保留/);
  }
  for (const text of [`demo rule "r1" 3 "${OFF}0/32" 2`, `应答里带 1${OFF}`, `应答里带 ${OFF}.5`, `应答里带 64:ff9b::${OFF}`, `主机 ip${OFF}`, `主机 ${OFF}a`, `主机 node1.${OFF}`, `主机 host.${OFF}`, `反查 ${OFF}.in-addr.arpa`, `名字 x_${OFF}`, '应答里带一个外部地址']) {
    assert.ok(said(OFF, text).some((row) => row.code === 'case-compile.address_off_bed'), text);
  }
  // By value, never by spelling; an address is read whole.
  const key = (text: string) => [...writtenAddresses([text]).keys()];
  assert.deepEqual(key('"2001:DB8:1::116/128" 6'), key('2001:db8:1:0::116'));
  assert.equal(key('2001:db8::192.0.2.4').length, 1);
  assert.notDeepEqual(key('2001:db8::192.0.2.4'), key('2001:db8::1'));
  assert.deepEqual([key('a2001:db8:1::116x'), key('不是地址'), key('版本 1.2.3'), key('deed face')], [[], [], [], []]);
  // The task of the writer asks for the name of every address of the author that one of the environment takes the place of, in a command or in a sentence, for the audit reads an exchange without a word as a changed
  // value. Four plans of one compile were refused for having done so with the address of a client that only a sentence names.
  const replaced = said(ON, `客户端使用${OFF}请求`, [{ case: OFF, bed: ON }]);
  assert.ok(!replaced.some((row) => row.code === 'case-compile.replacement_invalid'), JSON.stringify(replaced));
});

test('a replacement may replace an address of the author’s commands, and is refused, not left unknown, for any other source', () => {
  const ok = checkAddresses(peer(ON, OFF, [{ case: OFF, bed: ON }]));
  assert.ok(!ok.some((row) => row.code === 'case-compile.replacement_invalid' || row.verdict === 'inconc'), JSON.stringify(ok));
  const rows = checkAddresses(peer(ON, OFF, [{ case: '203.0.113.9', bed: ON }]));
  assert.ok(rows.some((row) => row.verdict === 'fail' && row.code === 'case-compile.replacement_invalid' && /替换的来源 203\.0\.113\.9 不是作者写过的地址/.test(row.statement)), JSON.stringify(rows));
  assert.ok(!rows.some((row) => row.verdict === 'inconc'), 'a plan error, not a missing maintainer fact');
});

test('an inverse with several valid leading-parameter counts accepts the cleanup the plan wrote and lists the forms otherwise', () => {
  const ambiguous = (lines: Parameters<typeof fixture>[0]) => {
    const value = fixture(lines, { schema: 'command-policy@1', read_only: ['/commands/show'], inverse_rules: [{ source_prefix: '/commands/demo/gate', inverse_prefix: '/commands/no/demo/gate' }] });
    const catalog = value.subject.command_catalog as { root: string; entries: Array<Record<string, unknown>> };
    const param = (name: string, type: string, position: number) => ({ name, type, native_type: { name: type === 'int' ? 'U16' : 'STRING', declaration: `src:${catalog.root}/xml@1/x/commands/gate/arg[${position + 1}]`, grammar: 'famx-command-tree@1' } });
    catalog.entries.push(
      { words: ['demo', 'gate', 'set'], reference: `tree:${catalog.root}/commands/demo/gate/set`, signatures: [{ id: '1', reference: `src:${catalog.root}/xml@1/x/commands/gate[1]/arguments`, params: [param('p0', 'string', 0), param('p1', 'int', 1)] }] },
      { words: ['no', 'demo', 'gate', 'set'], reference: `tree:${catalog.root}/commands/no/demo/gate/set`, signatures: [
        { id: '1', reference: `src:${catalog.root}/xml@1/x/commands/gate[2]/arguments`, params: [param('p0', 'string', 0)] },
        { id: '2', reference: `src:${catalog.root}/xml@1/x/commands/gate[3]/arguments`, params: [param('p0', 'string', 0), param('p1', 'int', 1)] },
      ] },
    );
    return editSubjectDoc(value, 'contract', (doc: Record<string, any>) => {
      doc.effects.effect_0.command_scope = [...doc.effects.effect_0.command_scope, '/commands/demo/gate', '/commands/no/demo/gate'];
      doc.contract_sha256 = runtimeDigest(doc);
    });
  };
  for (const written of ['no demo gate set g1', 'no demo gate set g1 5']) {
    const rows = checkCommandsKnown(ambiguous(['demo gate set g1 5', cleanup(written)]));
    assert.deepEqual(rows.map((row) => row.verdict), ['pass'], `${written}: ${JSON.stringify(rows)}`);
  }
  const wrong = checkCommandsKnown(ambiguous(['demo gate set g1 5', cleanup('no demo gate set g2')]));
  assert.ok(wrong.some((row) => row.verdict === 'fail' && /在逆序位置的清理应是下面之一：no demo gate set g1；no demo gate set g1 5/.test(row.statement)), JSON.stringify(wrong));
});

// Six cases of the compile of 2026-12-22 lost the route back to the client because its destination, a network, is no device's address.
test('the destination of a route is a network: one that covers a segment of the environment stands, one that does not is refused', () => {
  const route = (network: string, mask: string, gateway: string) => {
    const value = fixture([`show demo route ${network} ${mask} ${gateway}`]);
    const catalog = value.subject.command_catalog as { root: string; entries: Array<Record<string, unknown>> };
    const at = `src:${catalog.root}/xml@1/x/commands/route[1]/arguments`;
    const param = (name: string, type: string, n: number) => ({ name, type, native_type: { name: type.toUpperCase(), declaration: `${at}/arg[${n}]`, grammar: 'famx-command-tree@1' } });
    catalog.entries.push({ words: ['show', 'demo', 'route'], reference: `tree:${catalog.root}/commands/show/demo/route`, signatures: [{ id: '1', reference: at, params: [param('network', 'ipv4', 1), param('mask', 'string', 2), param('gateway', 'ipv4', 3)] }] });
    (value.subject as unknown as Record<string, unknown>).case_texts = [];
    return checkAddresses(value).filter((row) => row.code === 'case-compile.address_off_bed').map((row) => row.pointer);
  };
  const net = ON.replace(/\d+$/, '0');
  assert.deepEqual(route(net, MASK, ON), []);
  assert.deepEqual(route(net, '24', ON), []);
  assert.equal(route('198.51.100.0', MASK, ON).length, 1, 'a network no device is on');
  assert.equal(route(net, MASK, OFF).length, 1, 'the gateway is still a device address');
  assert.equal(route(OFF, HOST_MASK, ON).length, 1, 'a host route names one address');
  assert.equal(route(ON.replace(/\d+$/, '77'), MASK, ON).length, 1, 'host bits set: an address, not a network');
});
