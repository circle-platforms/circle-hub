// A Hub on the loopback address that answers start_run as it is told to. The tools call it through the client they always use (hubTools), so what that client makes of a status, of an error of JSON-RPC or of a lost connection is
// part of what is tested.
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { TestContext } from 'node:test';

/** One answer: a bare HTTP status, an error of JSON-RPC, the connection closed without an answer, or the structured answer of the tool. */
export type ScriptedAnswer = { status: number } | { error: { code: number; message: string } } | 'closed' | { says: Record<string, unknown>; failed?: true };
/** What the Hub answers where a call failed for a reason without a registered code (internalError of hub/server/tools.ts). */
export const INTERNAL: ScriptedAnswer = { error: { code: -32603, message: 'Hub 内部错误，原因已记入管理员日志（追踪 synthetic）' } };

/** `starts`: the arguments of every start_run, in their order; `answer` is given those of one and how many came before it. `exported`: what the Hub gives under a path of its export. */
export async function scriptedHub(t: TestContext, answer: (args: Record<string, unknown>, before: number) => ScriptedAnswer, exported: Record<string, unknown> = {}): Promise<{ origin: string; hub: string; starts: Record<string, unknown>[] }> {
  const starts: Record<string, unknown>[] = [];
  const server = createServer(async (request, reply) => {
    const path = request.url ?? '';
    if (request.method === 'GET') { reply.writeHead(path in exported ? 200 : 404); reply.end(JSON.stringify(exported[path] ?? null)); return; }
    let text = '';
    for await (const part of request) text += String(part);
    const args = (JSON.parse(text) as { params: { arguments: Record<string, unknown> } }).params.arguments, said = answer(args, starts.length);
    starts.push(args);
    if (said === 'closed') { request.socket.destroy(); return; }
    if ('status' in said) { reply.writeHead(said.status); reply.end('合成'); return; }
    reply.end(JSON.stringify({ jsonrpc: '2.0', id: 1, ...('error' in said ? said : { result: { content: [{ type: 'text', text: '合成' }], structuredContent: said.says, ...(said.failed ? { isError: true } : {}) } }) }));
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  t.after(() => { server.closeAllConnections(); server.close(); });
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return { origin, hub: origin + '/mcp', starts };
}
/** A clock that only the pauses move on, and those that were made. */
export function pausedClock(): { timing: { now: () => number; pause: (ms: number) => Promise<void> }; paused: number[]; pass: (ms: number) => void } {
  let at = 0;
  const paused: number[] = [];
  return { timing: { now: () => at, pause: async (ms) => { paused.push(ms); at += ms; } }, paused, pass: (ms) => { at += ms; } };
}
