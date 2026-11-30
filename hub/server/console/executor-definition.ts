// The download of an executor's stored definition from the console (decision 122: every console action runs the matching
// command). The file is what `circle-hub executor show <executor> --json` prints, run through the command bridge as the signed-in
// administrator: the definition as the registry stores it, in which the credential is the reference to a named secret and no
// value of a secret stands. It is the file `executor update` takes back after an edit. A page for administrators only: for a
// member it is as if it were not there.
import type { ServerResponse } from 'node:http';
import { setCommonHeaders } from '../http.ts';
import { sendHtml, type ConsoleOptions } from './console-http.ts';
import { neutralPage, type PageContext } from './context.ts';
import { FormError, formErrorPage, resultPage, type Action } from './manage.ts';
import type { ConsoleSession } from './session.ts';

const EXECUTOR = /^exe_[0-9a-hjkmnp-tv-z]{26}$/;
const NO_BRIDGE = '这个 Hub 进程没有接上命令执行，不能下载；请在运行 Hub 的服务器上执行 circle-hub executor show <执行器> --json';

/** What the result page of a download that did not give a file links back to. */
const DOWNLOAD: Action = {
  title: '下载执行器定义',
  back: '/console/connections?tab=environments',
  active: 'connections',
  build: () => { throw new FormError('这个地址只用来下载定义'); },
};

export async function executorDefinitionDownload(response: ServerResponse, url: URL, options: ConsoleOptions, ctx: PageContext, session: ConsoleSession): Promise<void> {
  if (!ctx.admin) return sendHtml(response, 404, neutralPage(ctx).body);
  const id = url.searchParams.get('executor') ?? '';
  if (!EXECUTOR.test(id)) return sendHtml(response, 400, formErrorPage(ctx, DOWNLOAD, '执行器的写法不对').body);
  if (options.bridge === undefined) return sendHtml(response, 503, formErrorPage(ctx, DOWNLOAD, NO_BRIDGE).body);
  const run = await options.bridge.run(['executor', 'show', id, '--json'], { token: session.token });
  options.log(`控制台管理操作 executor show（${ctx.principal.name}）：退出码 ${run.code}`);
  if (run.code !== 0) {
    const page = await resultPage(ctx, DOWNLOAD, run);
    return sendHtml(response, page.status, page.body);
  }
  const body = Buffer.from(`${run.stdout.join('\n')}\n`, 'utf8');
  setCommonHeaders(response);
  response.writeHead(200, {
    'content-type': 'application/json; charset=utf-8',
    'content-disposition': `attachment; filename="executor-${id}.json"`,
    'content-length': String(body.length),
    'content-security-policy': "default-src 'none'; sandbox; frame-ancestors 'none'",
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
  });
  response.end(body);
}
