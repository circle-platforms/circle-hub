// The two steps of the model form (decision 231), as Circle's own login asks them: a service and a key first, then one model
// out of the ones the service offers to that key. Between the two steps the key waits in this process, bound to the
// administrator who typed it, for ten minutes, and is used once; it never goes back into a page. Each step runs the matching
// circle-hub command (bot models, then bot set and bot test), as every administrator form does.
import { randomBytes } from 'node:crypto';
import { z } from 'zod';
import { BotModelProtocolSchema, type BotModelProtocol } from '../../../contracts/generated/vocabulary.ts';
import type { ConsoleSession } from './session.ts';
import type { ConsoleOptions } from './console-http.ts';
import type { PageContext, PageResult } from './context.ts';
import { errorLine, fieldGrid, selectBox } from './components.ts';
import { code, html, link, page } from './html.ts';
import { ACTIONS, actionForm, resultPage, runBuiltSteps, type Form } from './manage.ts';
import { field } from './presentation.ts';
import { card } from './ui.ts';

export const BOT_MODEL_STEPS: ReadonlySet<string> = new Set(['bot-models', 'bot-model-save']);

const CHOICE_TTL_MS = 10 * 60_000;
const MAX_CHOICES = 50;
const BACK = '/console/settings?tab=bot';

interface Choice {
  owner: string;
  protocol: BotModelProtocol;
  base_url: string;
  key: string;
  expires: number;
}

class ModelChoices {
  readonly #items = new Map<string, Choice>();

  put(choice: Omit<Choice, 'expires'>): string | null {
    const now = Date.now();
    for (const [id, item] of this.#items) if (item.expires <= now) this.#items.delete(id);
    if (this.#items.size >= MAX_CHOICES) return null;
    const id = randomBytes(18).toString('base64url');
    this.#items.set(id, { ...choice, expires: now + CHOICE_TTL_MS });
    return id;
  }

  /** The choice of this administrator, used up; null when it is someone else's, expired or used. */
  take(owner: string, id: string): Choice | null {
    const item = this.#items.get(id);
    if (item === undefined || item.owner !== owner) return null;
    this.#items.delete(id);
    return item.expires > Date.now() ? item : null;
  }
}

const ASSEMBLIES = new WeakMap<object, ModelChoices>();
function choicesOf(deps: object): ModelChoices {
  let store = ASSEMBLIES.get(deps);
  if (store === undefined) {
    store = new ModelChoices();
    ASSEMBLIES.set(deps, store);
  }
  return store;
}

const listing = z.object({
  protocol: BotModelProtocolSchema,
  base_url: z.string().min(1).max(2048),
  models: z.array(z.string().min(1).max(256)).max(5000),
  detail: z.string().max(2000).optional(),
});

function refusal(ctx: PageContext, status: number, line: string): PageResult {
  return { status, body: page(ctx.chrome('机器人模型', { active: 'settings' }), html`${card(null, errorLine(line))}<p>${link(BACK, '返回')}</p>`) };
}

export async function botModelStep(ctx: PageContext, options: ConsoleOptions, session: ConsoleSession, name: string, form: Form): Promise<PageResult> {
  const bridge = options.bridge;
  if (bridge === undefined) return refusal(ctx, 503, '暂时不可用：控制台没有接上命令执行。');
  if (name === 'bot-models') {
    const provider = form.get('provider').trim();
    const baseUrl = form.get('base_url').trim();
    const key = form.get('value');
    if (provider === '') return refusal(ctx, 400, '参数无效：请选择服务商。');
    if (key === '') return refusal(ctx, 400, '参数无效：请填写密钥。');
    const run = await bridge.run(['bot', 'models', '--json'], {
      token: session.token,
      secrets: { 'bot-model-probe': JSON.stringify({ provider, ...(baseUrl ? { base_url: baseUrl } : {}), key }) },
    });
    options.log(`控制台管理操作 bot models（${ctx.principal.name}）：退出码 ${run.code}`);
    if (run.code !== 0) return resultPage(ctx, ACTIONS['bot-set']!, run);
    const parsed = listing.safeParse((() => { try { return JSON.parse(run.stdout.join('\n')); } catch { return null; } })());
    if (!parsed.success) return refusal(ctx, 502, '上游出错：没有读到模型列表。');
    const id = choicesOf(options.deps).put({ owner: ctx.principal.id, protocol: parsed.data.protocol, base_url: parsed.data.base_url, key });
    if (id === null) return refusal(ctx, 429, '请求过多：等待选择的模型列表太多，请 10 分钟后再试。');
    const { models, detail } = parsed.data;
    const said = models.length > 0 ? `服务商列出了 ${models.length} 个模型。` : `服务商没有列出模型${detail ? `（${detail}）` : ''}。`;
    const fields = html`<input type="hidden" name="choice" value="${id}">${fieldGrid(html`
      ${models.length > 0 ? field('模型', selectBox(html`<select name="model">${models.map((model) => html`<option value="${model}">${model}</option>`)}</select>`)) : ''}
      ${field(models.length > 0 ? '列表里没有的模型' : '模型', html`<input name="model_manual" spellcheck="false"${models.length > 0 ? '' : html` required`}>`)}
    `)}`;
    const body = card(null, html`<p>${said}服务地址 ${code(parsed.data.base_url)}。</p>${actionForm('bot-model-save', ctx.csrf ?? '', fields, '保存并测试', { primary: true })}`);
    return { status: 200, body: page(ctx.chrome('选择模型', { active: 'settings' }), html`${body}<p>${link(BACK, '返回')}</p>`) };
  }
  const choice = choicesOf(options.deps).take(ctx.principal.id, form.get('choice'));
  if (choice === null) return refusal(ctx, 410, '已失效：这一步已过期或已经用过，请重新列出模型。');
  const model = form.get('model_manual').trim() || form.get('model').trim();
  if (model === '') return refusal(ctx, 400, '参数无效：请选一个模型，或填写模型名。');
  const runs = await runBuiltSteps(bridge, [
    {
      argv: ['bot', 'set'],
      secrets: { 'bot-model': JSON.stringify({ name: model, protocol: choice.protocol, model, endpoint: choice.base_url, key: choice.key }) },
    },
    { argv: ['bot', 'test'] },
  ], session.token, options.log, ctx.principal.name);
  return resultPage(ctx, ACTIONS['bot-set']!, runs);
}
