import type { IncomingMessage, ServerResponse } from 'node:http';
import { readBody } from '../http.ts';
import { errorLine } from './components.ts';
import { page } from './html.ts';
import { ACTIONS, FormError, formErrorPage, isPackStep, runAction, type Form } from './manage.ts';
import './team-actions.ts';
import './reset-actions.ts';
import { UPLOAD_REFERENCE_ACTIONS, type RegisteredActionName } from './command-form.ts';
import { mediaTypeFor } from '../upload.ts';
import { systemForgetPage, systemTrialPage, systemVerifyFailedPage } from './operations.ts';
import { BOT_MODEL_STEPS, botModelStep } from './bot-model-steps.ts';
import { publication } from './pack-display.ts';
import { neutralPage, type PageContext, type PageResult } from './context.ts';
import { sessionOriginId, type ConsoleSession } from './session.ts';
import { runForgetTrial, runTrial, runVerify } from './trial.ts';
import { UploadError, boundaryOf, parseMultipart } from './upload.ts';
import {
  type ConsoleOptions, ACTION_FORM_LIMIT, sendHtml, forbidden, sameOrigin, formOf, fields,
} from './console-http.ts';

export async function action(request: IncomingMessage, response: ServerResponse, options: ConsoleOptions, ctx: PageContext, session: ConsoleSession, name: string): Promise<PageResult | null> {
  if (!sameOrigin(request, options.ownOrigins())) {
    request.resume();
    forbidden(response, '管理表单只能从本控制台的页面提交');
    return null;
  }
  if (!ctx.admin) {
    request.resume();
    return neutralPage(ctx);
  }
  if (!isPackStep(name) && !Object.hasOwn(ACTIONS, name) && !BOT_MODEL_STEPS.has(name) && name !== 'system-test' && name !== 'system-test-forget') {
    request.resume();
    return neutralPage(ctx);
  }
  let form: Form;
  let upload: Buffer | undefined;
  let uploadName = 'upload.bin';
  const needsUpload = name === 'pack-stage' || UPLOAD_REFERENCE_ACTIONS.has(name as RegisteredActionName);
  const fromEntries = (getAll: (key: string) => string[]) => fields((key) => { const all = getAll(key); return all.length > 1 ? all.join('\n') : all[0]; });
  if (needsUpload) {
    const boundary = boundaryOf(request.headers['content-type']);
    if (boundary === null) { request.resume(); forbidden(response, '上传请求的格式不对'); return null; }
    const body = await readBody(request, options.deps.config.limits.maxUploadBytes + ACTION_FORM_LIMIT);
    if (!body.ok) {
      if (body.reason === 'aborted') response.destroy();
      else sendHtml(response, 413, page(ctx.chrome(publication(ctx).title, { active: publication(ctx).active }), errorLine(`上传的文件太大（上限 ${options.deps.config.limits.maxUploadBytes} 字节）`)));
      return null;
    }
    let parsed;
    try { parsed = parseMultipart(body.bytes, boundary); } catch (error) {
      if (!(error instanceof UploadError)) throw error;
      forbidden(response, error.message);
      return null;
    }
    form = fromEntries((field) => [...parsed.fields.entries()].filter(([key]) => key === field).map(([, value]) => value));
    const file = parsed.files.find((row) => row.field === 'archive');
    upload = file?.bytes;
    uploadName = file?.filename || uploadName;
  } else {
    const parsed = await formOf(request, ACTION_FORM_LIMIT);
    if (parsed === 'aborted') { response.destroy(); return null; }
    if (typeof parsed === 'string') { forbidden(response, parsed === 'too_large' ? '表单太大' : '管理请求的格式不对'); return null; }
    form = fromEntries((field) => parsed.getAll(field));
  }
  if (form.get('csrf') !== session.csrf) {
    forbidden(response, '表单已过期或不是本控制台发出的，请刷新页面后重试');
    return null;
  }
  if (BOT_MODEL_STEPS.has(name)) return botModelStep(ctx, options, session, name, form);
  if (name === 'system-test') return systemTrialPage(ctx, form, await runTrial(ctx, form));
  if (name === 'system-test-forget') return systemForgetPage(ctx, form, await runForgetTrial(ctx, form));
  if (name === 'system-add' || name === 'resource-add') {
    try {
      ACTIONS[name].build(form);
    } catch (error) {
      if (error instanceof FormError) {
        return name === 'system-add'
          ? systemVerifyFailedPage(ctx, form, { ok: false, status: 400, reason: error.message, hint: null, stopped: false, report: null })
          : formErrorPage(ctx, ACTIONS[name], error.message);
      }
      throw error;
    }
    const verified = await runVerify(ctx, form);
    if (!verified.ok) {
      if (verified.status === 404) return neutralPage(ctx);
      return name === 'system-add'
        ? systemVerifyFailedPage(ctx, form, verified)
        : { status: verified.status, body: page(ctx.chrome(ACTIONS[name].title, { active: 'connections' }), errorLine(verified.reason)) };
    }
  }
  if (UPLOAD_REFERENCE_ACTIONS.has(name as RegisteredActionName)) {
    if (upload === undefined || upload.length === 0) {
      return { status: 400, body: page(ctx.chrome(ACTIONS[name]?.title ?? '管理操作', { active: 'connections' }), errorLine('请选择要上传的文件')) };
    }
    try {
      const stored = await options.deps.records.artifacts.ingest({
        bytes: upload,
        mediaType: mediaTypeFor(upload, undefined, uploadName),
        name: uploadName,
        origin: { upload: { session: sessionOriginId(session.token), message: null } },
        author: { user: ctx.principal.id },
        provenanceType: 'declared',
        visibility: { readers: [ctx.principal.id], admins: true, packs: [], shareable: false },
      });
      const reference = `src:${stored.body.sha256}`;
      const base = form;
      form = { get: (key) => key === 'reference' ? reference : base.get(key) };
    } catch (error) {
      const message = error instanceof Error ? error.message : '上传原件登记失败';
      return { status: 400, body: page(ctx.chrome(ACTIONS[name]?.title ?? '管理操作', { active: 'connections' }), errorLine(message)) };
    }
  }
  const result = await runAction(ctx, { bridge: options.bridge, jobs: options.jobs, staging: options.staging, log: options.log }, name, form, session.token, upload);
  if (name === 'password-reset' && result.status === 200) {
    const principals = options.deps.records.principals;
    const user = await principals.get(form.get('user')) ?? await principals.findByName(form.get('user'));
    if (user !== null) options.sessions.clearLoginAttempts(`account:${user.name}`);
  }
  return result;
}
