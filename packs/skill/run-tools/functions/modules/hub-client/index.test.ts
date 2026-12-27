import '../../../../../../hub/testing/own-folder.ts';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, truncate, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { fetchBytesOnce, fetchBytesRetrying, HubCallError, HubReplyError, MAX_BYTES, parseSubmittedJson, readSubmittedFileBytes, requireBearerToken, type FetchLike } from './index.ts';

const URL_ = 'https://hub.example.invalid/run-export/x', MIB = 1024 * 1024;
/** A text for a model is English; what it quotes is of its source. */
function assertEnglish(text: string): void {
  assert.doesNotMatch(text.replace(/"(?:[^"\\]|\\.)*"/g, '""'), /[\u3000-\u9fff\uff00-\uffef]/, text);
}
async function failureOf(run: () => unknown): Promise<HubCallError | HubReplyError> {
  try { await run(); } catch (error) { assert.ok(error instanceof HubCallError || error instanceof HubReplyError, String(error)); return error; }
  throw new Error('nothing was refused');
}
/** What a failure says to people and to a model, as the callers of this module take it. */
const said = (error: HubCallError | HubReplyError): [string, string | undefined] => (error instanceof HubReplyError ? [error.message, error.english] : [error.fact, error.for_model?.fact]);

const throwing = (error: unknown): FetchLike => async () => { throw error; };
const answering = (status: number, body: string, headers: Record<string, string> = {}): FetchLike => async () => new Response(body, { status, headers });
const cutOff = (error: unknown): FetchLike => async () => ({ status: 200, ok: true, headers: new Headers(), arrayBuffer: async () => { throw error; } }) as unknown as Response;
const timeout = Object.assign(new Error('late'), { name: 'TimeoutError' }), refused = new TypeError('fetch failed', { cause: Object.assign(new Error('x'), { code: 'ECONNREFUSED' }) });
const broken = (code: string): TypeError => new TypeError('fetch failed', { cause: Object.assign(new Error('x'), { code }) });
const once = (fetch: FetchLike, limit = MIB) => fetchBytesOnce(URL_, 'synthetic-token-1234', limit, { fetch, timeoutMs: 120_000 });
const retrying = (fetch: FetchLike) => fetchBytesRetrying(URL_, 'synthetic-token-1234', MIB, { fetch, maxWaitMs: 0, timing: { now: () => 0, pause: async () => {} } });

describe('hub-client: a failed read has a text for people and one for a model', () => {
  const cases: Array<[string, () => Promise<unknown>, string, string[]]> = [
    ['no answer in time', () => once(throwing(timeout)), 'Hub 120 秒内没有答复', ['no answer', '120 s']],
    ['connection refused', () => once(throwing(refused)), 'Hub 不可达（ECONNREFUSED）', ['ECONNREFUSED']],
    ['another failure of the network', () => once(throwing(Object.assign(new Error('x'), { code: 'ENOTFOUND' }))), '未取得 Hub 答复（ENOTFOUND）', ['ENOTFOUND']],
    ['a failure that names no cause', () => once(throwing('x')), '未取得 Hub 答复（未知原因）', ['cause unknown']],
    ['an answer that does not end in time', () => once(cutOff(timeout)), 'Hub 120 秒内没有传完答复', ['did not finish', '120 s']],
    ['an answer that breaks off', () => once(cutOff(Object.assign(new Error('x'), { code: 'ECONNRESET' }))), '未完整取得 Hub 答复（ECONNRESET）', ['did not arrive whole', 'ECONNRESET']],
    ['a reply that refuses', () => once(answering(500, '合成“故障”\n')), 'Hub 答复 500：合成“故障”', ['answered 500: "合成“故障”"']],
    ['a reply of JSON', () => once(answering(422, '{"message":"没有"}')), 'Hub 答复 422：{"message":"没有"}', ['answered 422', JSON.stringify('{"message":"没有"}')]],
    ['a reply without words', () => once(answering(404, '')), 'Hub 答复 404：', ['answered 404']],
    ['a reply that asks to come again', () => once(answering(503, '忙')), 'Hub 答复 503：忙', ['answered 503: "忙"']],
    ['an answer over the limit', () => once(answering(200, 'x'.repeat(MIB + 1))), 'Hub 答复超过 1 MiB 上限', ['1 MiB']],
    ['a Hub that stays away', () => retrying(throwing(refused)), 'Hub 不可达（ECONNREFUSED），已等待 0 秒并尝试 1 次仍未恢复', ['ECONNREFUSED', '0 s and 1 attempt']],
    ['a connection that keeps breaking', () => retrying(throwing(broken('ECONNRESET'))), '未取得 Hub 答复（ECONNRESET），已等待 0 秒并尝试 1 次仍未恢复', ['ECONNRESET', '0 s and 1 attempt']],
    ['a Hub that stays busy', () => retrying(answering(503, '忙')), 'Hub 答复 503：忙，已等待 0 秒并尝试 1 次仍未恢复', ['"忙"', '0 s and 1 attempt']],
    ['a longer wait than allowed', () => fetchBytesRetrying(URL_, 'synthetic-token-1234', MIB, { fetch: answering(503, '', { 'retry-after': '100' }), maxWaitMs: 60_000, timing: { now: () => 0, pause: async () => {} } }), 'Hub 答复 503，已等待 0 秒并尝试 1 次，Hub 要求等待 100 秒超过最多等待 60 秒上限', ['100 s', '60 s']],
  ];
  for (const [name, run, chinese, parts] of cases) it(name, async () => {
    const error = await failureOf(run), [forPeople, forModel] = said(error);
    assert.equal(forPeople, chinese);
    assert.ok(forModel, 'there is a text for a model');
    assertEnglish(forModel);
    for (const part of parts) assert.ok(forModel.includes(part), `${part} in ${forModel}`);
    if (error instanceof HubCallError) assertEnglish(error.for_model!.next_action);
  });
});

// On 2026-12-24 one ECONNRESET while a batch of records was read ended the start of a compile, and somebody had to start it again.
describe('hub-client: a read is made again when the network fails, and only then', () => {
  const read = async (...answers: FetchLike[]): Promise<{ calls: number; result: string }> => {
    let calls = 0;
    const fetch: FetchLike = (...args) => answers[Math.min(calls++, answers.length - 1)]!(...args);
    const result = await fetchBytesRetrying(URL_, 'synthetic-token-1234', MIB, { fetch, timing: { now: () => 0, pause: async () => {} } }).then(({ bytes }) => new TextDecoder().decode(bytes), (error: Error) => (error as HubCallError).fact ?? error.message);
    return { calls, result };
  };
  it('a connection that breaks before the answer or in it, or that cannot be made at the moment', async () => {
    for (const code of ['ECONNRESET', 'EPIPE', 'ENETUNREACH', 'EHOSTUNREACH', 'EAI_AGAIN', 'UND_ERR_SOCKET', 'UND_ERR_CONNECT_TIMEOUT', 'ECONNREFUSED']) assert.deepEqual(await read(throwing(broken(code)), cutOff(broken(code)), answering(200, 'whole')), { calls: 3, result: 'whole' }, code);
  });
  it('not a name that does not exist, a certificate that is not trusted, a time limit, or a reply that refuses', async () => {
    for (const code of ['ENOTFOUND', 'DEPTH_ZERO_SELF_SIGNED_CERT']) assert.deepEqual(await read(throwing(broken(code)), answering(200, 'whole')), { calls: 1, result: `未取得 Hub 答复（${code}）` });
    assert.deepEqual(await read(throwing(timeout), answering(200, 'whole')), { calls: 1, result: 'Hub 120 秒内没有答复' });
    assert.equal((await read(answering(404, 'x'), answering(200, 'whole'))).calls, 1);
  });
});

describe('hub-client: what a tool of a model meets before it calls the Hub', () => {
  let root = '';
  before(async () => { root = await mkdtemp(join(tmpdir(), 'hub-client-')); });
  after(async () => { await rm(root, { recursive: true, force: true }); });
  const checked = async (run: () => unknown, chinese: string, parts: string[]): Promise<HubCallError> => {
    const error = await failureOf(run); assert.ok(error instanceof HubCallError);
    assert.ok(error.fact.includes(chinese), error.fact);
    const english = error.for_model; assert.ok(english, 'there is a text for a model');
    for (const text of [english.fact, english.next_action, english.legal_form ?? '']) assertEnglish(text);
    for (const part of parts) assert.ok(english.fact.includes(part) || english.next_action.includes(part), `${part} in ${JSON.stringify(english)}`);
    assert.equal(error.legal_form === undefined, english.legal_form === undefined, 'a correct form that people are shown has its English');
    return error;
  };

  it('a token that is not there, was not put in place of its name, or has another shape', async () => {
    await checked(() => requireBearerToken(async () => '%HUB_TOKEN%'), 'Circle 里没有存密钥 HUB_TOKEN', ['HUB_TOKEN', '/secrets HUB_TOKEN']);
    await checked(() => requireBearerToken(async () => ''), '标准输入为空', ["<<'EOF'", '%HUB_TOKEN%']);
    await checked(() => requireBearerToken(async () => 'two words here'), '标准输入里没有令牌', ['8 to 4096']);
  });

  it('a file that is not there, is no regular file, is too large or is no JSON', async () => {
    const missing = join(root, 'missing.json'), folder = join(root, 'folder'), large = join(root, 'large.json');
    await mkdir(folder); await writeFile(large, ''); await truncate(large, MAX_BYTES + 1);
    const absent = await checked(() => readSubmittedFileBytes(missing, 'file'), '--file 指定的普通文件无法读取', ['--file', missing]);
    assert.deepEqual([absent.category, absent.legal_form, absent.for_model!.legal_form], ['not_found', '--file <普通文件>', '--file <regular file>']);
    await checked(() => readSubmittedFileBytes(folder, 'file'), '--file 指定的路径不是普通文件', ['--file', 'not a regular file']);
    await checked(() => readSubmittedFileBytes(large, 'file'), '--file 文件超过 16 MiB 上限', ['--file', '16 MiB']);
    await checked(() => parseSubmittedJson('file', 'a.json', Buffer.from([0x7b, 0xff]), '重试'), '不是有效的 UTF-8 JSON 文本', ['a.json', '--file', 'UTF-8']);
    await checked(() => parseSubmittedJson('file', 'a.json', Buffer.from('{"a": 1,'), '重试'), '不是合法的 UTF-8 JSON', ['a.json', '--file', 'line 1 column 9']);
  });
});
