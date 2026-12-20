import { commandBlock, issuedToken } from './presentation.ts';
import {UNREPORTED_CLIENT} from './client-provenance.ts';
import {technicalCode} from './presentation.ts';
// The console's management (owner decision 122): administrators manage users and tokens, task packs, resources, secrets and
// knowledge sync from the browser. Every action is a form POST (this server's own origin, the session's CSRF token, an
// administrator's session) that runs the matching `circle-hub` commands through the command bridge, as the signed-in
// administrator: the same checks, records and messages as the command line, shown on the result page. The console's pages
// offer four of them (proposal decision 6 of 2026-10-31: adding a member, connecting a business system, publishing a task
// pack, importing knowledge); the first two are a sequence of commands that stops at the first one that does not finish. Values from a form
// become argv words only after the checks here (a positional never starts with `-`; flag values are passed as
// `--flag=value`), and a secret value goes to `secret set` through the bridge, never into argv. Knowledge sync can run for
// minutes, so it runs as a background job whose output the jobs page shows. Publishing a task pack takes two steps (item 5
// of the console interface doc, 2026-11-01): an uploaded zip is checked with `pack publish <dir> --stage --dry-run` and,
// when it passes, kept in the staging store (staging.ts) until its administrator publishes it with `pack publish <dir>
// --stage` or discards it. Backup, restore, deploy and rollback stop the server and stay on the command line.
//
// The first administrator is created at /console/setup with the one-time setup code (`circle-hub setup-code`) while no
import { randomBytes } from 'node:crypto';
import { lstat, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { ENVIRONMENT, PERMISSION_ROLE, isEnvironment, uiLabelOf, type PackKind } from '../../../contracts/generated/vocabulary.ts';
import { initialPassword, passwordPolicyProblem } from '../../records/api.ts';
import type { Principal } from '../../records/api.ts';
import { MANIFEST_FILE } from '../../runs/api.ts';
import type { CommandBridge, CommandRun } from '../command-bridge.ts';
import { discoverPackBundle, formatMissingDependencies, PackBundleError, planPackBundle } from '../pack-bundle.ts';
import { NEUTRAL, neutralPage } from './context.ts';
import { stagedDigest, type PackStaging, type StagedBundleItem, type StagedPack } from './staging.ts';
import { checkSetupCode, removeSetupCode } from '../setup-code.ts';
import { code, html, link, liveModule, page, type Html, type PageChrome } from './html.ts';
import { circleEntry, componentEntriesNote, originOf } from './context.ts';
import { box, button, callout, chip, listTable, stepper, when } from './ui.ts';
import type { PageContext, PageResult } from './context.ts';
import { errorLine, notice, postForm, selectControl, submitButton } from './components.ts';
import { UploadError, unpackZip } from './upload.ts';
import { packHome, publication, publishingKind } from './pack-display.ts';
import { buildRegisteredAction, registeredActionForm, type RegisteredActionName } from './command-form.ts';
import { UsageError } from '../errors.ts';
import { field } from './presentation.ts';
import { BASE } from 'circle-design/base';
import { btnClass } from 'circle-design/components/button';
import { listClass } from 'circle-design/components/list-row';

/** A form's fields, trimmed; absent fields are the empty string. */
export type Form = { get(name: string): string };

export interface Built {
  argv: string[];
  secrets?: Record<string, string>;
}

export type BuiltStepRun = { argv: readonly string[]; run: CommandRun };

export async function runBuiltSteps(
  bridge: CommandBridge,
  built: readonly Built[],
  token: string,
  log: (line: string) => void,
  who: string,
  viaApi = false,
): Promise<BuiltStepRun[]> {
  const runs: BuiltStepRun[] = [];
  for (const step of built) {
    const result = await bridge.run(step.argv, { token, ...(step.secrets ? { secrets: step.secrets } : {}) });
    log(`控制台管理操作 ${step.argv.slice(0, 2).join(' ')}（${who}${viaApi ? '，经接口' : ''}）：退出码 ${result.code}`);
    runs.push({ argv: step.argv, run: result });
    if (result.code !== 0) break;
  }
  return runs;
}

export class FormError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'FormError';
  }
}

function fromRegistration(action: RegisteredActionName, form: Form): Built {
  try {
    return buildRegisteredAction(action, form);
  } catch (error) {
    if (error instanceof UsageError) throw new FormError(error.message);
    throw error;
  }
}

/** A positional argument from a form: present, one line, and never something the parser would read as a flag. */
export function word(form: Form, name: string, label: string): string {
  const value = form.get(name);
  if (value === '') throw new FormError(`请填写${label}`);
  if (value.startsWith('-') || /[\u0000-\u001f\u007f]/.test(value) || value.length > 512) throw new FormError(`${label}的写法不对`);
  return value;
}

/** `--flag=value`: the value may start with `-`, it is never read as another flag. */
function flag(name: string, value: string): string {
  if (/[\u0000-\u0008\u000b-\u001f\u007f]/.test(value)) throw new FormError(`--${name} 的内容不能有控制字符`);
  return `--${name}=${value}`;
}

/** Non-empty lines of a textarea, each `left=right` (role=url, key=value, item=secret name). */
export function pairs(form: Form, name: string, label: string): string[] {
  const lines = form.get(name).split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  for (const line of lines) if (line.indexOf('=') <= 0) throw new FormError(`${label}每行写成 名字=值：${line.slice(0, 80)}`);
  return lines;
}

function botModelAction(): Action {
  return {
    title: '保存模型配置',
    back: '/console/bot',
    active: 'bot',
    build: (form) => {
      const family = form.get('family').trim();
      return {
        argv: ['bot', 'set'],
        secrets: {
          'bot-model': JSON.stringify({
            // The form no longer asks for a name (decision 231): the model's own is shown wherever a name was.
            name: form.get('name').trim() || form.get('model').trim(),
            protocol: form.get('protocol'),
            model: form.get('model'),
            ...(family ? { family } : {}),
            endpoint: form.get('endpoint'),
            key: form.get('value'),
          }),
        },
      };
    },
  };
}

export interface Action {
  title: string;
  /** Where the result page links back to. */
  back: string;
  active?: NonNullable<PageChrome['active']>;
  /** One command, or several run in order; a command that does not finish (exit code other than 0) stops the rest. */
  build(form: Form): Built | Built[];
  /** Runs as a background job (knowledge sync). */
  background?: boolean;
  /** The result's standard output holds a value shown only once (an issued token). */
  once?: boolean;
  /** A more specific one-time notice for an output other than a token. */
  onceNotice?: string;
}

const USERS = '/console/team?tab=members';
const OPERATIONS = '/console/operations';

/** Up to three credentials of a business system, each a name and its content (the content is taken as typed). */
const SECRET_SLOTS = [1, 2, 3] as const;

export function credentialValues(form: Form): Record<string, string> {
  const out: Record<string, string> = {};
  for (const slot of SECRET_SLOTS) {
    const name = form.get(`secret_name_${slot}`);
    const value = form.get(`value_${slot}`);
    if (name === '' && value === '') continue;
    if (name === '' || value === '') throw new FormError('凭据的名称与内容都要填写');
    if (!/^[A-Z][A-Z0-9_]{0,63}$/.test(name)) throw new FormError(`凭据名称 ${name.slice(0, 64)} 只能用大写字母、数字和下划线，并以字母开头`);
    if (Object.hasOwn(out, name)) throw new FormError(`凭据 ${name} 填了两次`);
    out[name] = value;
  }
  return out;
}
const PACKS = '/console/workflows';
const RESOURCES = '/console/connections';
const SECRETS = '/console/settings?tab=secrets';
const KNOWLEDGE = '/console/operations/knowledge';

export const ACTIONS: Record<string, Action> = {
  'password-reset': {
    title: '重置密码',
    back: '/console/team',
    once: true,
    onceNotice: '初始密码仅显示一次；首次登录必须修改，请交给该账户的用户。',
    build: (form) => fromRegistration('password-reset', form),
  },
  'user-create': {
    title: '新建用户',
    back: USERS,
    build: (form) => fromRegistration('user-create', form),
  },
  'user-disable': { title: '停用用户', back: USERS, build: (form) => fromRegistration('user-disable', form) },
  'user-enable': { title: '恢复用户', back: USERS, build: (form) => fromRegistration('user-enable', form) },
  'user-rename': { title: '修改账户名', back: USERS, build: (form) => fromRegistration('user-rename', form) },
  'user-set-role': { title: '修改角色', back: USERS, build: (form) => fromRegistration('user-set-role', form) },
  'token-issue': {
    title: '签发令牌',
    back: USERS,
    once: true,
    build: (form) => fromRegistration('token-issue', form),
  },
  'token-revoke': { title: '撤销令牌', back: USERS, build: (form) => fromRegistration('token-revoke', form) },
  'pack-grant': { title: '授予发布权', back: PACKS, build: (form) => fromRegistration('pack-grant', form) },
  'pack-revoke': { title: '撤销发布权', back: PACKS, build: (form) => fromRegistration('pack-revoke', form) },
  'pack-assign': { title: '分配工作流', back: PACKS, build: (form) => fromRegistration('pack-assign', form) },
  'pack-unassign': { title: '取消分配', back: PACKS, build: (form) => fromRegistration('pack-unassign', form) },
  'pack-install': { title: '安装通用 skill', back: '/console/skills', build: (form) => fromRegistration('pack-install', form) },
  'pack-uninstall': { title: '卸载通用 skill', back: '/console/skills', build: (form) => fromRegistration('pack-uninstall', form) },
  'pack-activate': { title: '启用产品知识来源', back: PACKS, build: (form) => fromRegistration('pack-activate', form) },
  'pack-deactivate': { title: '停用产品知识来源', back: PACKS, build: (form) => fromRegistration('pack-deactivate', form) },
  'executor-disable': { title: '停用执行器', back: RESOURCES, build: (form) => fromRegistration('executor-disable', form) },
  'executor-add': { title: '登记测试环境', back: `${RESOURCES}?tab=environments`, active: 'connections', build: (form) => fromRegistration('executor-add', form) },
  'executor-update': { title: '更新测试环境的定义', back: `${RESOURCES}?tab=environments`, active: 'connections', build: (form) => fromRegistration('executor-update', form) },
  // Only the input documents of the stored definition change (`executor documents`): the lines of the form are the
  // `<slot>=<document>` words of the command and the slots to drop its `--remove`. The command refuses what does not hold.
  'executor-documents': {
    title: '更新执行器的输入槽文档',
    back: `${RESOURCES}?tab=environments`,
    active: 'connections',
    build: (form) => {
      const lines = (name: string, label: string): string[] => {
        const found = form.get(name).split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
        for (const line of found) if (line.startsWith('-') || /[\u0000-\u001f\u007f]/.test(line) || line.length > 512) throw new FormError(`${label}的写法不对：${line.slice(0, 80)}`);
        return found;
      };
      const documents = lines('documents', '输入槽文档');
      for (const line of documents) if (line.indexOf('=') <= 0) throw new FormError(`输入槽文档每行写成 槽位=文档名：${line.slice(0, 80)}`);
      const remove = lines('remove', '去掉的输入槽');
      if (documents.length === 0 && remove.length === 0) throw new FormError('请写出要改的输入槽文档，或要去掉的输入槽');
      return { argv: ['executor', 'documents', word(form, 'executor', '执行器'), ...documents, ...remove.map((slot) => flag('remove', slot))] };
    },
  },
  'executor-assign': {
    title: '分配测试环境',
    back: `${RESOURCES}?tab=environments`,
    active: 'connections',
    build: (form) => {
      const listed = form.get('executors').split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
      const single = form.get('executor').trim();
      const ids = listed.length > 0 ? listed : single === '' ? [] : [single];
      if (ids.length === 0) throw new FormError('请选择测试环境');
      const team = form.get('team').trim();
      const user = form.get('user').trim();
      if ((team === '') === (user === '')) throw new FormError('请选择团队或账户之一');
      return ids.map((executor) => fromRegistration('executor-assign', {
        get: (name) => name === 'executor' ? executor : name === 'team' ? team : name === 'user' ? user : form.get(name),
      }));
    },
  },
  'executor-unassign': {
    title: '收回测试环境的分配',
    back: `${RESOURCES}?tab=environments`,
    active: 'connections',
    build: (form) => {
      const unassign = fromRegistration('executor-unassign', form);
      const keys = [...new Set(form.get('force_release').split(/\r?\n/).map((line) => line.trim()).filter(Boolean))];
      if (keys.length === 0) return unassign;
      const reason = form.get('release_reason').trim() || '管理员收回测试环境分配时强制释放';
      return [
        unassign,
        ...keys.map((key) => fromRegistration('lease-release', {
          get: (name) => (name === 'key' ? key : name === 'reason' ? reason : ''),
        })),
      ];
    },
  },
  'doc-put': { title: '登记环境清单文档', back: `${RESOURCES}?tab=environments`, active: 'connections', build: (form) => fromRegistration('doc-put', form) },
  'lease-register': { title: '登记租约前缀归属', back: `${RESOURCES}?tab=environments`, active: 'connections', build: (form) => fromRegistration('lease-register', form) },
  'lease-unregister': { title: '注销租约前缀登记', back: `${RESOURCES}?tab=environments`, active: 'connections', build: (form) => fromRegistration('lease-unregister', form) },
  'lease-release': { title: '强制释放租约键', back: `${RESOURCES}?tab=environments`, active: 'connections', build: (form) => fromRegistration('lease-release', form) },
  'bed-baseline-record': { title: '登记干净基线', back: `${RESOURCES}?tab=environments`, active: 'connections', build: (form) => fromRegistration('bed-baseline-record', form) },
  'bed-hold-clear': { title: '结清运行环境占用', back: `${RESOURCES}?tab=environments`, active: 'connections', build: (form) => fromRegistration('bed-hold-clear', form) },
  'resource-add': {
    title: '添加资源',
    back: RESOURCES,
    build: (form) => {
      const environment = form.get('environment');
      if (!isEnvironment(environment)) throw new FormError('请选择环境');
      const origins = pairs(form, 'origins', '地址');
      if (origins.length === 0) throw new FormError('至少写一行 角色=地址');
      const plaintext = form.get('plaintext').split(/[,，\s]+/).filter(Boolean);
      const audience = form.get('audience') || 'none';
      const audienceFlags =
        audience === 'none' ? [] :
        audience === 'all' ? ['--all'] :
        audience === 'team' ? [flag('team', word(form, 'team', '团队'))] :
        (() => { throw new FormError('请选择使用对象'); })();
      return {
        argv: [
          'resource', 'add', word(form, 'system_pack', uiLabelOf('pack_kind', 'system')),
          flag('name', word(form, 'name', '资源名')),
          flag('environment', environment),
          ...origins.map((line) => flag('origin', line)),
          ...plaintext.map((role) => flag('allow-plaintext', role)),
          ...pairs(form, 'settings', '设置').map((line) => flag('setting', line)),
          ...pairs(form, 'credentials', '凭据').map((line) => flag('credential', line)),
          ...audienceFlags,
        ],
      };
    },
  },
  'resource-disable': { title: '停用资源', back: RESOURCES, build: (form) => ({ argv: ['resource', 'disable', word(form, 'resource', '资源')] }) },
  'resource-enable': { title: '启用资源', back: RESOURCES, build: (form) => ({ argv: ['resource', 'enable', word(form, 'resource', '资源')] }) },
  'resource-reset-login': { title: '重置登录状态', back: RESOURCES, build: (form) => ({ argv: ['resource', 'reset-login', word(form, 'resource', '资源')] }) },
  'secret-set': {
    title: '设置密钥',
    back: SECRETS,
    build: (form) => fromRegistration('secret-set', form),
  },
  'secret-unset': {
    title: '撤回密钥',
    back: SECRETS,
    build: (form) => fromRegistration('secret-unset', form),
  },
  'member-add': {
    title: '添加用户',
    back: `${OPERATIONS}/member`,
    once: true,
    build: (form) => {
      const role = form.get('role') || 'user';
      if (!(PERMISSION_ROLE as readonly string[]).includes(role)) throw new FormError('角色不对');
      const name = word(form, 'name', '用户名');
      const connect = form.get('connect') || 'password';
      if (connect !== 'password' && connect !== 'token') throw new FormError('连接方式不对');
      const create = { argv: ['user', 'create', name, flag('role', role)] };
      return connect === 'token' ? [create, { argv: ['token', 'issue', name, flag('label', form.get('label') || UNREPORTED_CLIENT)] }] : [create];
    },
  },
  'system-add': {
    title: '接入业务系统',
    back: `${OPERATIONS}/system`,
    build: (form) => {
      const add = ACTIONS['resource-add'].build(form) as Built;
      const secrets = credentialValues(form);
      const names = Object.keys(secrets);
      if (names.length === 0) return [add];
      return [{ argv: ['secret', 'set', ...names.map((name) => flag('name', name)), flag('reason', `接入业务系统 ${form.get('name')}`)], secrets }, add];
    },
  },
  'knowledge-sync': {
    title: '知识同步',
    back: KNOWLEDGE,
    background: true,
    build: (form) => fromRegistration('knowledge-sync', form),
  },
  'bot-set': botModelAction(),
  'bot-scope': {
    title: '更新 Bot 使用范围',
    back: '/console/bot',
    active: 'bot',
    build: (form) => {
      const scope = form.get('scope').trim();
      if (scope !== 'all' && scope !== 'selected') throw new FormError('Bot 使用范围须为 all 或 selected');
      return { argv: ['bot', 'scope', scope] };
    },
  },
  'bot-limit': {
    title: '保存 Bot 并发上限',
    back: '/console/bot',
    active: 'bot',
    build: (form) => {
      const limit = Number(form.get('limit').trim());
      if (!Number.isInteger(limit) || limit < 1 || limit > 64) throw new FormError('并发上限须为 1 到 64 的整数');
      return { argv: ['bot', 'limit', String(limit)] };
    },
  },
  'bot-member-enable': {
    title: '启用用户 Bot 权限',
    back: '/console/bot',
    active: 'bot',
    build: (form) => ({ argv: ['bot', 'member-enable', word(form, 'user', '用户')] }),
  },
  'bot-member-disable': {
    title: '停用用户 Bot 权限',
    back: '/console/bot',
    active: 'bot',
    build: (form) => ({ argv: ['bot', 'member-disable', word(form, 'user', '用户')] }),
  },
  'bot-identity': {
    title: '保存登录应用',
    back: '/console/bot',
    active: 'bot',
    build: (form) => ({
      argv: ['bot', 'identity-set'],
      secrets: {
        'personal-bot.identity': JSON.stringify({
          tenant: form.get('tenant'),
          application: form.get('application'),
          secret: form.get('value'),
          ...(form.get('adminLogin') === '1' ? { adminLogin: true } : {}),
        }),
      },
    }),
  },
  'bot-identity-unbind': {
    title: '解除外部身份绑定',
    back: USERS,
    build: (form) => {
      const user = word(form, 'user', '用户');
      const issuer = form.get('issuer').trim();
      return { argv: ['bot', 'identity-unbind', user, ...(issuer ? ['--issuer', issuer] : [])] };
    },
  },
  'bot-channel': {
    title: '保存企业微信 API 配置',
    back: '/console/bot',
    active: 'bot',
    // Saving connects (decision 230): the configuration is written, then the channel started; the Hub picks its own address.
    build: (form) => [
      {
        argv: ['bot', 'channel-set'],
        secrets: {
          'personal-bot.channel': JSON.stringify({
            bot: form.get('bot'),
            secret: form.get('value'),
          }),
        },
      },
      { argv: ['bot', 'channel-start'] },
    ],
  },
  'bot-channel-start': {
    title: '启用企业微信 API',
    back: '/console/bot',
    active: 'bot',
    build: () => ({ argv: ['bot', 'channel-start'] }),
  },
  'bot-channel-stop': {
    title: '停用企业微信 API',
    back: '/console/bot',
    active: 'bot',
    build: () => ({ argv: ['bot', 'channel-stop'] }),
  },
  'bot-test': {
    title: '测试模型连接',
    back: '/console/bot',
    active: 'bot',
    build: () => ({ argv: ['bot', 'test'] }),
  },
  'bot-disable': {
    title: '停用机器人模型',
    back: '/console/bot',
    active: 'bot',
    build: () => ({ argv: ['bot', 'disable'] }),
  },
};

export function registerActions(extra: Readonly<Record<string, Action>>): void {
  for (const [name, action] of Object.entries(extra)) {
    if (Object.hasOwn(ACTIONS, name)) throw new Error(`action already registered: ${name}`);
    ACTIONS[name] = action;
  }
}

// ---------------------------------------------------------------- jobs

export interface Job {
  id: string;
  title: string;
  argv: readonly string[];
  by: string;
  started: string;
  finished: string | null;
  result: CommandRun | null;
}

/** Background runs of this process, newest first; at most `keep`. They end with the process, the records they wrote stay. */
export class JobStore {
  readonly #jobs: Job[] = [];
  readonly #keep: number;
  readonly #now: () => Date;
  readonly #watchers: ((job: Job) => void)[] = [];
  constructor(now: () => Date = () => new Date(), keep = 50) {
    this.#now = now;
    this.#keep = keep;
  }

  /** Called when a job starts and when it ends (the live updates' import.progress). */
  watch(watcher: (job: Job) => void): void {
    this.#watchers.push(watcher);
  }

  start(title: string, argv: readonly string[], by: Principal, run: () => Promise<CommandRun>): Job {
    const job: Job = { id: randomBytes(6).toString('hex'), title, argv, by: by.name, started: this.#now().toISOString(), finished: null, result: null };
    this.#jobs.unshift(job);
    this.#jobs.splice(this.#keep);
    this.#tell(job);
    void run()
      .catch((error: unknown): CommandRun => ({ code: 1, stdout: [], stderr: [`执行出错：${error instanceof Error ? error.message : String(error)}`] }))
      .then((result) => {
        job.result = result;
        job.finished = this.#now().toISOString();
        this.#tell(job);
      });
    return job;
  }

  #tell(job: Job): void {
    for (const watcher of this.#watchers) {
      try {
        watcher(job);
      } catch {
        // A watcher's failure never changes the job.
      }
    }
  }

  list(): readonly Job[] {
    return this.#jobs;
  }

  get(id: string): Job | undefined {
    return this.#jobs.find((job) => job.id === id);
  }
}

// ---------------------------------------------------------------- rendering

/** A POST form to an action of this console, with the session's CSRF token. */
export function actionForm(name: string, csrf: string, fields: Html | string, submit: string, options: { multipart?: boolean; inline?: boolean; primary?: boolean; kind?: PackKind; stay?: string } = {}): Html {
  const kindQuery = options.kind && options.kind !== 'workflow' ? `?kind=${encodeURIComponent(options.kind)}` : '';
  return postForm({
    action: `/console/admin/do/${name}${kindQuery}`,
    csrf,
    fields,
    submit,
    // In a row of a table the button is the small one, so that the row keeps the height of its words.
    actions: options.inline ? submitButton(submit, { small: true, secondary: options.primary !== true }) : undefined,
    primary: options.primary === true,
    multipart: options.multipart,
    stay: options.stay,
  });
}

const TOKEN_ONCE = '下面的令牌只显示这一次：现在复制，保存到只有用户能读的地方。离开这页就再也看不到它。';

/** The notice of a command whose output holds a token, shown once. */
function onceNotice(argv: readonly string[]): string | null {
  return argv[0] === 'token' ? TOKEN_ONCE : null;
}

const INTERNAL_ID = /(?:usr_|tm_|exe_|res_)[0-9a-hjkmnp-tv-z]{26}/g;
const INTERNAL_ID_ONLY = /^(?:usr_|tm_|exe_|res_)[0-9a-hjkmnp-tv-z]{26}$/;

export function scrubInternalIds(text: string): string {
  return text
    .replace(/（(?:usr_|tm_|exe_|res_)[0-9a-hjkmnp-tv-z]{26}）/g, '')
    .replace(/（(?:usr_|tm_|exe_|res_)[0-9a-hjkmnp-tv-z]{26}，/g, '（')
    .replace(/(?:usr_|tm_|exe_|res_)[0-9a-hjkmnp-tv-z]{26}：/g, '')
    .replace(INTERNAL_ID, '')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/ +\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trimEnd();
}

async function displayNameFor(ctx: PageContext, id: string, form?: Form): Promise<string> {
  if (form) {
    for (const [field, labelField] of [['team', 'team_label'], ['user', 'user_label'], ['resource', 'resource_label'], ['executor', 'executor_label']] as const) {
      if (form.get(field) === id) {
        const label = form.get(labelField);
        if (label !== '') return label;
      }
    }
  }
  if (id.startsWith('usr_')) {
    const name = await ctx.userName(id);
    return name !== '' && name !== id ? name : '账户';
  }
  if (id.startsWith('tm_')) {
    const team = await ctx.deps.records.teams.get(ctx.principal, id);
    return team?.name ?? '团队';
  }
  if (id.startsWith('res_')) {
    const rows = await ctx.deps.resources.list(ctx.principal);
    return rows.find((row) => row.id === id)?.name ?? '资源';
  }
  if (id.startsWith('exe_')) {
    const rows = await ctx.deps.dispatch?.executors(ctx.principal) ?? [];
    return rows.find((row) => row.id === id)?.target ?? '测试环境';
  }
  return id;
}

export async function displayCommandLine(ctx: PageContext, argv: readonly string[], form?: Form): Promise<string> {
  const parts: string[] = [];
  for (const word of argv) {
    const flag = /^--([^=]+)=(.*)$/.exec(word);
    if (flag !== null && INTERNAL_ID_ONLY.test(flag[2])) {
      parts.push(`--${flag[1]}=${await displayNameFor(ctx, flag[2], form)}`);
      continue;
    }
    if (INTERNAL_ID_ONLY.test(word)) {
      parts.push(await displayNameFor(ctx, word, form));
      continue;
    }
    parts.push(word);
  }
  return ['circle-hub', ...parts].join(' ');
}

/** The way back from a page that tells what came of an action. */
const backTo = (path: string): Html => html`<div class="${BASE.actions}">${button(path, '返回')}</div>`;

function outputStreams(run: CommandRun, scrub: boolean): Html {
  const stdout = scrub ? scrubInternalIds(run.stdout.join('\n')) : run.stdout.join('\n');
  const stderr = scrub ? scrubInternalIds(run.stderr.join('\n')) : run.stderr.join('\n');
  return html`${stdout.length > 0 ? commandBlock(stdout) : ''}${stderr.length > 0 ? html`<pre class="${BASE.failed}"><code>${stderr}</code></pre>` : ''}`;
}

/** An access token as the records write one (32 random bytes in base64url), alone on its line of a command's output. */
const TOKEN_LINE = /^[A-Za-z0-9_-]{43}$/;

function runLines(run: CommandRun, once: string | null): Html {
  const at = once === null || run.code !== 0 ? -1 : run.stdout.findIndex((line) => TOKEN_LINE.test(line));
  if (once !== null && at !== -1) {
    return html`<p class="ok">${uiLabelOf('action_result', 'completed')}（退出码 ${run.code}）</p>
<div class="hub-stack">${outputStreams({ ...run, stdout: run.stdout.filter((_, index) => index !== at) }, true)}${issuedToken('issued-token', run.stdout[at], once)}</div>`;
  }
  return html`<p class="${run.code === 0 ? 'ok' : BASE.failed}">${uiLabelOf('action_result', run.code === 0 ? 'completed' : 'error')}（退出码 ${run.code}）</p>
${once !== null && run.code === 0 ? html`${notice(html`${once}`)}` : ''}${outputStreams(run, true)}`;
}

/** The chrome of a management result: the place of the navigation the action belongs to. */
function actionChrome(ctx: PageContext, action: Action) {
  return ctx.chrome(action.title, { active: action.active ?? ((action.back.startsWith('/console/operations/member') || action.back.startsWith('/console/team')) ? 'team' : action.back.startsWith('/console/operations/knowledge') || action.back === KNOWLEDGE || action.back.startsWith('/console/knowledge') ? 'knowledge' : action.back.startsWith('/console/operations/pack') || action.back.startsWith('/console/workflows') || action.back.startsWith('/console/skills') ? 'workflows' : action.back.startsWith('/console/operations/system') || action.back === RESOURCES ? 'connections' : 'settings') });
}

/** Each command of an action with its output; the commands after one that did not finish were not run. */
export async function resultPage(ctx: PageContext, action: Action, runs: CommandRun | readonly { argv: readonly string[]; run: CommandRun }[], form?: Form): Promise<PageResult> {
  const steps = 'code' in runs ? [{ argv: [] as readonly string[], run: runs }] : runs;
  const last = steps[steps.length - 1].run;
  const several = !('code' in runs);
  const body = html`${await Promise.all(steps.map(async (step, index) => several
    ? box({ title: `第 ${index + 1} 步`, meta: html`<code>${await displayCommandLine(ctx, step.argv, form)}</code>` }, runLines(step.run, action.once === true ? onceNotice(step.argv) : null))
    : box(null, runLines(step.run, action.once === true ? action.onceNotice ?? TOKEN_ONCE : null))))}`;
  const trust = ctx.secure ? '首次连接时检查页眉或登录页上的 SHA-256 指纹并确认一次即可，无需手动导入证书。' : '';
  const connected = html`<p>${link('/console/team','查看团队')}</p>`;
  const afterMember = last.code !== 0 || action !== ACTIONS['member-add'] || form === undefined
    ? ''
    : form.get('connect') === 'token'
      ? box({ title: '写入用户的客户端',hint:'把令牌保存为用户客户端的密钥 CIRCLE_HUB_TOKEN，再按下面 mcpServers 格式的条目填写 MCP 地址。'+trust+'完成连接后可在团队页查看最近使用时间。', meta: '访问令牌' }, html`${commandBlock(circleEntry(originOf(ctx)))}${componentEntriesNote(ctx.deps, originOf(ctx))}${connected}`)
      : box({ title: '用户的客户端如何连接',hint:'按下面 mcpServers 格式的条目在用户的客户端中填写 MCP 地址。'+trust+'首次连接时，用户在浏览器中用用户名和初始密码登录，修改密码后用新密码重新登录，再确认连接；完成后可在团队页查看。', meta: 'MCP 标准连接确认' }, html`${commandBlock(circleEntry(originOf(ctx), false))}${componentEntriesNote(ctx.deps, originOf(ctx))}${connected}`);
  const afterSystem = last.code === 0 && action === ACTIONS['system-add'] && form !== undefined && (form.get('audience') === 'none' || form.get('audience') === '')
    ? box({ title: '使用对象' }, html`<p>还没有分配，暂时谁都不能使用。可在连接页或团队页再分配。</p>`)
    : '';
  const after = html`${afterMember}${afterSystem}`;
  return {
    status: last.code === 0 ? 200 : last.code === 2 ? 400 : 409,
    body: page({...actionChrome(ctx, action),...(last.code===0?{notice:doneNotice(action.title)}:{})}, html`<div class="hub-stack">${body}${after}</div>${backTo(action.back)}`),
  };
}

export function formErrorPage(ctx: PageContext, action: Action, message: string): PageResult {
  return { status: 400, body: page(actionChrome(ctx, action), html`${box(null, errorLine(message))}${backTo(action.back)}`) };
}

const jobState = (job: Job): Html => chip(uiLabelOf('action_result', job.result === null ? 'unknown' : job.result.code === 0 ? 'completed' : 'error'), job.result === null ? 'unknown' : job.result.code === 0 ? 'pass' : 'fail');

export function jobsSection(jobs: readonly Job[]): Html {
  return box({ title: '导入进度', hint: 'Hub 重启后不再列出之前的任务，它们导入的内容保留。' }, listTable(jobs, [
    { head: '任务', min: 'sm', cell: (job) => link(`/console/admin/jobs/${job.id}`, `${job.title}：${job.argv.slice(2).join(' ')}`) },
    { head: '发起人', nowrap: true, cell: (job) => job.by },
    { head: '开始', nowrap: true, cell: (job) => when(job.started) },
    { head: '状态', nowrap: true, cell: jobState },
  ]), { flush: true });
}

export function jobPage(ctx: PageContext, job: Job | undefined): PageResult {
  const chrome = ctx.chrome('后台任务', { active: 'knowledge', facts: [link('/console/operations/knowledge', '导入公共知识'), '后台任务'], hint:'命令结果尚未返回时显示未知；结果返回后更新本页。服务重启后不再列出之前的后台任务，它们写下的记录保留。' });
  if (job === undefined) return { status: 404, body: page(chrome, html`${box(null, html`<p>没有这个任务</p>`)}${backTo('/console/operations/knowledge')}`) };
  const state = job.result === null
    ? html`${notice(html`尚未收到命令执行结果`)}`
    : runLines(job.result, null);
  return {
    status: 200,
    body: page(chrome, html`${liveModule('job', ['import.progress'], box({ title: job.title, tail: jobState(job), meta: html`发起人 ${job.by} · 开始于 ${when(job.started)}` }, html`<p>${code(job.argv.join(' '))}</p>${state}`), { job: job.id })}${backTo('/console/operations/knowledge')}`),
  };
}

// ---------------------------------------------------------------- executing

export interface ManageDeps {
  bridge: CommandBridge | undefined;
  jobs: JobStore;
  /** Task packs that passed the check of 发布任务包 and wait for its 发布 step. */
  staging: PackStaging;
  log: (line: string) => void;
}

/** The success line of a management action that exited 0: its title, which always starts with the verb, as done. */
function doneNotice(title: string): string {
  return title === '知识同步' ? '已完成知识同步' : '已' + title;
}

const BRIDGE_MISSING = '这个 Hub 进程没有接上命令执行，网页管理暂不可用；请在运行 Hub 的服务器上执行对应的命令';

/** A run's output with the private directories written as <文件夹>: no page shows where the server keeps an upload. */
function withoutPaths(run: CommandRun, ...paths: string[]): CommandRun {
  const hide = (line: string): string => paths.reduce((text, path) => text.split(path).join('<文件夹>'), line);
  return { ...run, stdout: run.stdout.map(hide), stderr: run.stderr.map(hide) };
}

// ---------------------------------------------------------------- publish a pack: check, then publish

/** The steps of 发布任务包 that are not one plain command: check an upload, publish a stage, discard one. */
export const PACK_STEPS = ['pack-stage', 'pack-publish', 'pack-discard'] as const;
export type PackStep = (typeof PACK_STEPS)[number];
export const isPackStep = (name: string): name is PackStep => (PACK_STEPS as readonly string[]).includes(name);

/** Why a step ran no command: no command bridge (503), an upload the form refuses (400), a stage that is not there (404). */
export interface StepRefusal {
  status: 400 | 404 | 409 | 503;
  message: string;
}

export interface StageResult {
  /** The check's run (`pack publish <dir> --stage --dry-run`); null when it did not run. */
  run: CommandRun | null;
  /** The stage that waits for the 发布 step: only when the check passed and the content is not published yet. */
  stage: StagedPack | null;
  /** The check passed for content already published as that version: nothing to publish, nothing kept. */
  published: { pack: string; version: string } | null;
  refused: StepRefusal | null;
}

export interface PublishStageResult {
  /** The publication's run (`pack publish <dir> --stage`); null when it did not run. */
  run: CommandRun | null;
  stage: StagedPack | null;
  refused: StepRefusal | null;
}

/** Renders an ordered pack list when staging or checking a multi-pack bundle. */
export function bundleSummaryList(items: readonly StagedBundleItem[]): Html {
  return html`<ul class="${listClass({ plain: true })}">${items.map((item) => html`<li>${technicalCode(`${item.pack}@${item.version}`)} <span class="${BASE.meta}">${uiLabelOf('pack_kind', item.kind)}${item.alreadyPublished ? ' · 已在 Hub 发布（同内容将跳过）' : ''}</span></li>`)}</ul>`;
}

/**
 * Checks an uploaded zip as the signed-in administrator (`token`): unpacked into a private temporary directory, checked
 * for multi-pack discovery and dependency closure over (uploaded ∪ already-published), then checked with the dry run of
 * `pack publish --stage` and kept in the staging store when new.
 */
export async function stagePack(ctx: PageContext, deps: ManageDeps, token: string, upload: Buffer | undefined): Promise<StageResult> {
  const none = { run: null, stage: null, published: null };
  if (deps.bridge === undefined) return { ...none, refused: { status: 503, message: BRIDGE_MISSING } };
  if (upload === undefined || upload.length === 0) return { ...none, refused: { status: 400, message: `请选择要上传的${uiLabelOf('pack_kind', publishingKind(ctx))} zip 文件` } };
  let unpacked: { root: string; dir: string };
  try {
    unpacked = await unpackZip(upload);
  } catch (error) {
    if (error instanceof UploadError) return { ...none, refused: { status: 400, message: error.message } };
    throw error;
  }
  let kept = false;
  try {
    let discovered;
    try {
      discovered = await discoverPackBundle(unpacked.dir);
    } catch (error) {
      if (error instanceof PackBundleError) return { ...none, refused: { status: 400, message: error.message } };
      throw error;
    }
    const listed = await ctx.deps.packs.list(ctx.principal);
    let orderedBundle: StagedBundleItem[] | undefined;
    if (discovered === null) {
      // Preserve single-pack CLI error output when root pack.json is unreadable, and reject empty zips cleanly.
      const hasRootManifest = (await lstat(join(unpacked.dir, MANIFEST_FILE)).catch(() => null)) !== null;
      if (!hasRootManifest) return { ...none, refused: { status: 400, message: '上传的 zip 里没有找到有效的 pack.json' } };
    } else {
      const plan = planPackBundle(discovered, listed);
      if (plan.duplicate !== null) return { ...none, refused: { status: 400, message: plan.duplicate } };
      if (plan.cycle !== null) return { ...none, refused: { status: 400, message: plan.cycle } };
      if (plan.missing.length > 0) return { ...none, refused: { status: 409, message: formatMissingDependencies(plan.missing) } };
      if (discovered.mode === 'bundle') {
        orderedBundle = plan.ordered.map((entry) => ({
          pack: entry.id,
          version: entry.version,
          kind: entry.kind,
          digest: entry.digest,
          alreadyPublished: listed.some((pack) => !pack.withdrawn && (!pack.space || pack.space === 'team') && pack.id === entry.id && pack.version === entry.version && pack.digest === entry.digest),
        }));
      }
    }

    const run = withoutPaths(await deps.bridge.run(['pack', 'publish', unpacked.dir, '--stage', '--dry-run'], { token }), unpacked.dir, unpacked.root);
    deps.log(`控制台管理操作 pack publish --dry-run（${ctx.principal.name}）：退出码 ${run.code}`);
    if (run.code !== 0) return { run, stage: null, published: null, refused: null };
    if (orderedBundle !== undefined) {
      if (orderedBundle.every((item) => item.alreadyPublished)) {
        const tail = orderedBundle.at(-1)!;
        return { run, stage: null, published: { pack: tail.pack, version: tail.version }, refused: null };
      }
      kept = true;
      return { run, stage: await deps.staging.add(ctx.principal.id, unpacked, undefined, orderedBundle), published: null, refused: null };
    }
    const read = await stagedDigest(unpacked.dir);
    if (read !== null && listed.some((pack) => pack.id === read.pack && pack.version === read.version && pack.digest === read.digest && !pack.withdrawn)) {
      return { run, stage: null, published: { pack: read.pack, version: read.version }, refused: null };
    }
    kept = true;
    return { run, stage: await deps.staging.add(ctx.principal.id, unpacked), published: null, refused: null };
  } finally {
    if (!kept) await rm(unpacked.root, { recursive: true, force: true });
  }
}

/**
 * Publishes a stage of the signed-in administrator with `pack publish <dir> --stage`, provided its pack.json still has the
 * digest that passed the check; the stage ends either way. Someone else's stage, an expired and an unknown one are absent.
 */
export async function publishStage(ctx: PageContext, deps: ManageDeps, token: string, id: string): Promise<PublishStageResult> {
  if (deps.bridge === undefined) return { run: null, stage: null, refused: { status: 503, message: BRIDGE_MISSING } };
  const taken = await deps.staging.take(id, ctx.principal.id);
  if (taken === null) return { run: null, stage: null, refused: { status: 404, message: NEUTRAL } };
  const { stage, dir } = taken;
  try {
    if (stage.space) return { run: null, stage, refused: { status: 404, message: NEUTRAL } };
    const digestNow = stage.bundle ? await deps.staging.bundleDigestOf(dir, stage.bundle) : (await stagedDigest(dir))?.digest ?? null;
    if (digestNow !== stage.digest) return { run: null, stage, refused: { status: 409, message: '暂存内容在校验后发生了变化，未发布；请重新上传并校验' } };
    const run = withoutPaths(await deps.bridge.run(['pack', 'publish', dir, '--stage'], { token }), dir);
    deps.log(`控制台管理操作 pack publish（${ctx.principal.name}）：退出码 ${run.code}`);
    return { run, stage, refused: null };
  } finally {
    await taken.done();
  }
}

/** Ends a stage of the signed-in administrator without publishing it; null when there is none by that id. */
export async function discardStage(ctx: PageContext, deps: ManageDeps, id: string): Promise<StagedPack | null> {
  const taken = await deps.staging.take(id, ctx.principal.id);
  if (taken === null) return null;
  await taken.done();
  return taken.stage;
}

const publishAction = (ctx: PageContext, kind: PackKind = publishingKind(ctx)): Action => ({
  ...publication(ctx, kind), build: () => { throw new FormError('请上传发布内容'); },
});
const PACK_STEP_NAMES = ['上传', '发布校验', '发布', '完成'] as const;
/** The steps after 发布校验: staged, 发布 is next; the same content already published, every step is done; otherwise
 *  发布校验 is the step that failed (its errors, or a stage that could not be saved). */
const stagedSteps = (result: { stage: unknown; published: unknown }): Html =>
  result.stage !== null ? stepper(PACK_STEP_NAMES, 2) : result.published !== null ? stepper(PACK_STEP_NAMES, PACK_STEP_NAMES.length) : stepper(PACK_STEP_NAMES, 1, { failed: true });

/** The 发布 and 放弃 forms of a stage, with the session's CSRF token. */
export function stageForms(stage: StagedPack, csrf: string): Html {
  const options = { inline: true, kind: stage.kind };
  const id = html`<input type="hidden" name="stage" value="${stage.id}">`;
  return html`<div class="${BASE.actions}">${actionForm('pack-publish', csrf, id, '发布', { ...options, primary: false })}${actionForm('pack-discard', csrf, id, '放弃', options)}</div>`;
}

function checkLines(run: CommandRun): Html {
  const state = run.code === 0 ? html`<p class="ok">发布校验正确（退出码 0）</p>` : run.code === 2 ? errorLine('参数不正确，未执行（退出码 2）') : errorLine(html`发布校验有错误（退出码 ${run.code}）`);
  return html`${state}${outputStreams(run, false)}`;
}

function refusedPage(ctx: PageContext, refusal: StepRefusal): PageResult {
  // A stage that ended, expired or belongs to someone else: the console's neutral answer.
  if (refusal.status === 404) return neutralPage(ctx);
  return { status: refusal.status, body: formErrorPage(ctx, publishAction(ctx), refusal.message).body };
}

/** The check's page: every result of the dry run, then the 发布 step when the pack was staged. */
export function stageResultPage(ctx: PageContext, result: StageResult): PageResult {
  const action = publishAction(ctx, result.stage?.kind);
  if (result.refused !== null) return refusedPage(ctx, result.refused);
  const run = result.run!;
  const stage = result.stage;
  const next = stage !== null
    ? box(
        { title: '发布', hint: '确认后按依赖顺序写入发布记录；暂存 30 分钟内有效，过期后需重新上传。', tail: chip('等待发布中', 'judgment'), meta: html`暂存至 ${when(new Date(stage.expires).toISOString())}` },
        stage.bundle
          ? html`<p>组合包已按依赖拓扑序暂存 ${technicalCode(`${stage.bundle.length} 个包`)}：</p>${bundleSummaryList(stage.bundle)}${stageForms(stage, ctx.csrf ?? '')}`
          : html`<p>${uiLabelOf('pack_kind', stage.kind ?? publishingKind(ctx))} 已暂存 ${technicalCode(`${stage.pack}@${stage.version} · ${stage.digest}`)}。</p>${stageForms(stage, ctx.csrf ?? '')}`,
      )
    : result.published !== null
      ? callout('info', html`相同内容已发布为 ${technicalCode(`${result.published.pack}@${result.published.version}`)}，无需再次发布；未暂存。`)
      : run.code === 0
        ? callout('warn', '发布校验正确，但暂存未能保存；请重新上传。')
        : callout('warn', '发布校验有错误，未暂存；按上面每条问题的处理修改后重新上传。');
  const status = run.code === 0 ? 200 : run.code === 2 ? 400 : 409;
  return {
    status,
    body: page(actionChrome(ctx, action), html`${stagedSteps(result)}<div class="hub-stack">${box({ title: '发布校验', meta: code('circle-hub pack publish <文件夹> --stage --dry-run') }, checkLines(run))}${next}</div>${backTo(action.back)}`),
  };
}

export async function publishFollowUp(ctx: PageContext, stage: StagedPack | undefined): Promise<Html> {
  if (stage === undefined) return html``;
  const csrf = ctx.csrf ?? '';
  const ref = `${stage.pack}@${stage.version}`;
  const kind = stage.kind ?? publishingKind(ctx);
  if (kind === 'skill') {
    return box({ title: '安装这个版本', hint: '通用 skill 发布后须安装精确版本后才可用；沿现有全员规则，不按团队隔离。' },
      registeredActionForm('pack-install', csrf, '立即安装', { values: { pack: ref }, primary: true }));
  }
  if (kind === 'product') {
    return box({ title: '启用产品知识来源', hint: '启用后可在“导入公共知识”按产品来源导入。' }, html`${
      registeredActionForm('pack-activate', csrf, '启用', { values: { pack: stage.pack }, primary: true })
    }<p class="${BASE.meta}">${link('/console/operations/knowledge', '去导入公共知识')}</p>`);
  }
  if (kind === 'system') {
    return box({ title: '接入业务系统', hint: '用刚发布的业务系统接入创建连接。' },
      html`<p><a class="${btnClass({ variant: 'primary' })}" href="/console/operations/system?system_pack=${encodeURIComponent(stage.pack)}">立即接入</a></p>`);
  }
  if (kind === 'workflow') {
    const teamsApi = (ctx.deps.records as { teams?: { list(by: PageContext['principal']): Promise<Array<{ id: string; name: string; deleted_at: string | null }>> } }).teams;
    const teams = teamsApi === undefined ? [] : (await teamsApi.list(ctx.principal)).filter((row) => row.id !== 'team' && row.deleted_at === null);
    const teamField = teams.length === 0
      ? html`<p class="${BASE.meta}">尚无团队；请先在团队页新建，再分配这个工作流。</p>`
      : html`${field('团队', selectControl('team', teams.map((row) => ({ value: row.id, label: row.name })), undefined, { required: true }))}<input type="hidden" name="pack" value="${stage.pack}">`;
    return box({ title: '分配给团队', hint: '启用的管理员默认可用已发布的团队工作流；普通用户须通过团队或用户单独分配后才能使用；下拉显示团队名。' },
      teams.length === 0 ? teamField : postForm({
        action: '/console/admin/do/pack-assign-team',
        csrf,
        fields: teamField,
        submit: '分配',
        primary: true,
      }));
  }
  return html``;
}

/** The publication's page: the command's output, the steps complete when it published. */
export async function publishResultPage(ctx: PageContext, result: PublishStageResult): Promise<PageResult> {
  const action = publishAction(ctx, result.stage?.kind);
  if (result.refused !== null) return refusedPage(ctx, result.refused);
  const run = result.run!;
  const status = run.code === 0 ? 200 : run.code === 2 ? 400 : 409;
  const follow = run.code === 0 ? await publishFollowUp(ctx, result.stage ?? undefined) : html``;
  return {
    status,
    body: page(actionChrome(ctx, action), html`${run.code === 0 ? stepper(PACK_STEP_NAMES, PACK_STEP_NAMES.length) : stepper(PACK_STEP_NAMES, 2, { failed: true })}<div class="hub-stack">${box({ title: '发布', meta: code('circle-hub pack publish <文件夹> --stage') }, runLines(run, null))}${follow}</div><p>${run.code === 0 ? html`${link(packHome(result.stage?.kind??publishingKind(ctx)).path,`查看${uiLabelOf('pack_kind',result.stage?.kind??publishingKind(ctx))}`)} · ` : ''}${link(action.back, '返回')}</p>`),
  };
}

/** One of the steps of 发布任务包, run and shown as a page. */
export async function runPackStep(ctx: PageContext, deps: ManageDeps, name: PackStep, form: Form, token: string, upload?: Buffer): Promise<PageResult> {
  if (name === 'pack-stage') return stageResultPage(ctx, await stagePack(ctx, deps, token, upload));
  if (name === 'pack-publish') return publishResultPage(ctx, await publishStage(ctx, deps, token, form.get('stage')));
  const discarded = await discardStage(ctx, deps, form.get('stage'));
  if (discarded === null) return refusedPage(ctx, { status: 404, message: NEUTRAL });
  const action = publishAction(ctx, discarded.kind);
  return { status: 200, body: page(actionChrome(ctx, action), html`${box(null, html`<p>已放弃暂存的${uiLabelOf('pack_kind',discarded.kind??publishingKind(ctx))} ${technicalCode(`${discarded.pack}@${discarded.version}`)}，暂存内容已删除。</p>`)}${backTo(action.back)}`) };
}

/** An address of this console, for a form that names where it came from; null for anything else. */
function consolePath(raw: string): string | null {
  if (raw === '' || raw.length > 2048 || !raw.startsWith('/console/')) return null;
  const url = new URL(raw, 'http://hub.invalid');
  return url.origin === 'http://hub.invalid' && url.pathname.startsWith('/console/') ? url.pathname + url.search : null;
}

/** Runs one action for `principal` (an administrator) with the session's token; the steps of 发布任务包 go to runPackStep. */
export async function runAction(ctx: PageContext, deps: ManageDeps, name: string, form: Form, token: string, upload?: Buffer): Promise<PageResult> {
  if (isPackStep(name)) return runPackStep(ctx, deps, name, form, token, upload);
  const action = ACTIONS[name];
  if (deps.bridge === undefined) return { status: 503, body: page(actionChrome(ctx, action), html`${box(null, errorLine(BRIDGE_MISSING))}${backTo(action.back)}`) };
  let built: Built[];
  try {
    const made = action.build(form);
    built = Array.isArray(made) ? made : [made];
  } catch (error) {
    if (error instanceof FormError) return formErrorPage(ctx, action, error.message);
    throw error;
  }
  const bridge = deps.bridge;
  if (action.background) {
    const [step] = built;
    const what = step.argv.slice(0, 2).join(' ');
    const job = deps.jobs.start(action.title, step.argv, ctx.principal, async () => {
      const [done] = await runBuiltSteps(bridge, [step], token, deps.log, ctx.principal.name);
      deps.log(`控制台后台任务 ${what}（${ctx.principal.name}）结束：退出码 ${done.run.code}`);
      return done.run;
    });
    deps.log(`控制台后台任务 ${what} 由 ${ctx.principal.name} 发起`);
    return { status: 202, body: page(actionChrome(ctx, action), html`${box(null, html`<p>已在后台开始，${link(`/console/admin/jobs/${job.id}`, '查看进展')}。Hub 重启时，进行中的任务需重新发起，已写入的内容不受影响。</p>`)}${backTo(action.back)}`) };
  }
  const runs = await runBuiltSteps(bridge, built, token, deps.log, ctx.principal.name);
  // A form that says where it came from goes back there; what is shown once, and what did not go well, keeps a page of its own.
  const stay = action.once === true || runs.at(-1)!.run.code !== 0 ? null : consolePath(form.get('return_to'));
  if (stay !== null) return { status: 303, body: html``, location: stay, notice: doneNotice(action.title) };
  return await resultPage(ctx, action, built.length === 1 ? runs[0].run : runs, form);
}

// ---------------------------------------------------------------- setup

export type SetupOutcome =
  | { ok: true; token: string; name: string; password: string | null }
  | { ok: false; status: number; message: string };

/**
 * Creates the first administrator when the setup code matches and none exists; the code is removed once used. The token
 * the records issue is returned once, for the page and the session.
 */
export async function completeSetup(
  dataDir: string,
  principals: { list(): Promise<{ role: string }[]>; bootstrapAdmin(name: string, credential?: {password:string;mustChange:boolean}): Promise<{ user: { name: string }; token: { token: string } }> },
  form: Form,
  now: Date = new Date(),
): Promise<SetupOutcome> {
  if ((await principals.list()).some((user) => user.role === 'admin')) return { ok: false, status: 409, message: '已经有管理员了：请用管理员的用户名和密码登录' };
  const name = form.get('name');
  if (name === '' || name.startsWith('-') || /[\u0000-\u001f\u007f]/.test(name)) return { ok: false, status: 400, message: '请填写管理员用户名' };
  const check = await checkSetupCode(dataDir, form.get('code'), now);
  if (check === 'none') return { ok: false, status: 403, message: '没有有效的初始化码：在运行 Hub 的服务器上执行 circle-hub setup-code 生成' };
  if (check === 'expired') return { ok: false, status: 403, message: '初始化码已过期：执行 circle-hub setup-code 重新生成' };
  if (check === 'wrong') return { ok: false, status: 403, message: '初始化码不正确' };
  const supplied=form.get('password');
  const policyProblem=supplied ? passwordPolicyProblem(supplied,{username:name}) : null;
  if (policyProblem !== null) return {ok:false,status:400,message:policyProblem};
  const password=supplied || initialPassword();
  let created;
  try {
    created = await principals.bootstrapAdmin(name,{password,mustChange:supplied === ''});
  } catch (error) {
    return { ok: false, status: 409, message: error instanceof Error ? error.message : String(error) };
  }
  await removeSetupCode(dataDir);
  return { ok: true, token: created.token.token, name: created.user.name, password: supplied ? null : password };
}

export function environmentOptions(selected = ''): Html {
  return html`${ENVIRONMENT.map((value) => html`<option value="${value}"${value === selected ? html` selected` : ''}>${uiLabelOf('environment', value)}</option>`)}`;
}

export function roleOptions(): Html {
  return html`${PERMISSION_ROLE.map((value) => html`<option value="${value}">${uiLabelOf('permission_role', value)}</option>`)}`;
}
