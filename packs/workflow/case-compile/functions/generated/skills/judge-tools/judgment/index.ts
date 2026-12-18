import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import { mkdir, open, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { formatJudgmentCallError } from './calibration.ts';
import { isCallErrorCategory, type CallErrorCategory } from './vocabulary.ts';
import type { JevAnswer, JevChoiceQuestion, JevJson, JevQuestion, JevQuestionType, JevScoreQuestion, JudgeBatchInput, JudgmentAuditEntry, JudgmentOutcome, JudgmentProvider, JudgmentResilienceGuard, NormalizedJudgmentAnswer } from './types.ts';

export * from './types.ts';
export * from './calibration.ts';
export * from './providers.ts';

export const UNCALIBRATED_ADVISORY_REASON = '该题型未完成标定，只作参考';
export const QUESTION_ID_PATTERN = /^[A-Za-z0-9_.:-]{1,128}$/;
export const MAX_JSON_DEPTH = 64, MAX_CHOICE_OPTIONS = 255, MIN_SCORE_LEVELS = 2, MAX_SCORE_LEVELS = 10;
const ARRAY_INDEX = /^(?:0|[1-9][0-9]{0,9})$/, BEARER_PATTERN = /\bBearer\s+[A-Za-z0-9._~+/-]{8,}=*/giu;
const CLIENT_REFUSAL_CATEGORY: Readonly<Record<CallErrorCategory, boolean>> = { invalid_parameters: true, permission_denied: true, not_found: false, occupied: false, temporarily_unavailable: false };
const isPlainObject = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v) && [Object.prototype, null].includes(Object.getPrototypeOf(v));
const bad = (fact: string, next: string): never => { throw new Error(formatJudgmentCallError('invalid_parameters', fact, next)); };

function checkJsonValue(value: unknown, depth: number): void {
  if (value === null || typeof value === 'boolean') return;
  if (typeof value === 'number') { if (!Number.isFinite(value)) bad('state 含非有限数字', '请清理 NaN 或无穷大后重试'); return; }
  if (typeof value === 'string') { if (!value.isWellFormed()) bad('state 含非法 UTF-16 代理字符', '请转为合法 UTF-8 文本后重试'); return; }
  if (depth > MAX_JSON_DEPTH) bad(`state 嵌套超过 ${MAX_JSON_DEPTH} 层`, '请精简材料结构后重试');
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i += 1) { if (!(i in value) || value[i] === undefined) bad('state 数组含空位或 undefined', '请传入完整 JSON 数组'); checkJsonValue(value[i], depth + 1); }
    return;
  }
  if (!isPlainObject(value)) return bad('state 必须是文本、数组或普通 JSON 对象', '请勿传入类实例或特殊对象');
  for (const k of Object.keys(value)) { if (!k.isWellFormed()) bad('state 对象键含非法字符', '请使用合法 UTF-8 键名'); if (value[k] !== undefined) checkJsonValue(value[k], depth + 1); }
}

export function validateQuestion(id: string, q: JevQuestion): void {
  if (!QUESTION_ID_PATTERN.test(id) || id === '__proto__') bad(`题目标识 ${id} 非法`, '题目标识须为 1..128 个字母、数字、下划线或连字符');
  if (typeof q.instructions !== 'string' || !q.instructions.trim() || !q.instructions.isWellFormed()) bad(`题目 ${id} 的 instructions 不能为空`, '请补全题目说明');
  if (q.type === 'choice') {
    const keys = Object.keys((q as JevChoiceQuestion).criteria ?? {});
    if (keys.length < 1 || keys.length > MAX_CHOICE_OPTIONS) bad(`单选题 ${id} 选项数须在 1..${MAX_CHOICE_OPTIONS} 之间`, '请调整选项列表后重试');
    for (const k of keys) if (ARRAY_INDEX.test(k)) bad(`单选题 ${id} 选项名 ${k} 不能是纯数字索引`, '请使用非数字选项名');
  } else if (q.type === 'score') {
    const levels = (q as JevScoreQuestion).criteria;
    if (!Array.isArray(levels) || levels.length < MIN_SCORE_LEVELS || levels.length > MAX_SCORE_LEVELS) bad(`评分题 ${id} 等级数须在 ${MIN_SCORE_LEVELS}..${MAX_SCORE_LEVELS} 之间`, '请调整评分等级后重试');
    for (const l of levels) if (typeof l !== 'string' || !l.trim()) bad(`评分题 ${id} 等级说明不能为空`, '请为每级写明描述');
  } else if (q.type !== 'noul') bad(`题目 ${id} 题型不受支持`, '只支持 noul、choice、score 三种题型');
}

export function validateBatchInput(input: JudgeBatchInput): JevQuestionType[] {
  if (!input.task?.trim()) bad('判断任务名 task 不能为空', '请传入有效任务名');
  const entries = Object.entries(input.questions ?? {});
  if (entries.length === 0) bad('判断题目列表为空', '请至少提供 1 道题目');
  for (const f of ['maxEstTokens', 'maxBytes', 'maxConcurrency', 'timeoutMs'] as const) if (!Number.isSafeInteger(input.budget[f]) || input.budget[f] <= 0) bad(`预算参数 budget.${f} 须为正整数`, '请修正预算配置');
  return entries.map(([id, item]) => {
    if (typeof item.state !== 'string' && !Array.isArray(item.state) && !isPlainObject(item.state)) bad(`题目 ${id} 的 state 必须是字符串、数组或普通对象`, '请传入合法 JSON state');
    checkJsonValue(item.state, 1); validateQuestion(id, item.question);
    return item.question.type;
  });
}

export function canonicalDigest(value: unknown): string {
  const norm = (v: unknown): unknown => {
    if (v === null || typeof v !== 'object') return v;
    if (Array.isArray(v)) return v.map(norm);
    const out: Record<string, unknown> = {};
    for (const k of Object.keys(v as Record<string, unknown>).sort()) { const m = (v as Record<string, unknown>)[k]; if (m !== undefined) out[k] = norm(m); }
    return out;
  };
  return createHash('sha256').update(JSON.stringify(norm(value))).digest('hex');
}

export function normalizeAnswer(answer: JevAnswer): NormalizedJudgmentAnswer {
  if (answer.type !== 'noul') return { ...answer };
  const rec = answer as NormalizedJudgmentAnswer;
  return { ...answer, choice: rec.choice ?? (answer.noul >= 0.5 ? 'true' : 'false'), confidence: rec.confidence ?? answer.noul, probabilities: rec.probabilities ?? { true: answer.noul, false: Math.round((1 - answer.noul) * 1e9) / 1e9 } };
}

async function appendAuditLine(path: string, entry: JudgmentAuditEntry, extraSecrets: readonly string[] = []): Promise<void> {
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  let line = JSON.stringify(entry).replace(BEARER_PATTERN, 'Bearer [REDACTED]');
  for (const s of extraSecrets) if (s.length >= 4) line = line.split(s).join('[REDACTED]');
  const h = await open(path, constants.O_WRONLY | constants.O_CREAT | constants.O_APPEND | constants.O_NOFOLLOW, 0o600);
  try { await h.writeFile(`${line}\n`, 'utf8'); } finally { await h.close(); }
}

async function readVersionPinnedCache(path: string, expectedVersion: string | undefined, requestSha: string, calibrated: boolean): Promise<JudgmentOutcome | null> {
  if (!expectedVersion) return null;
  let h;
  try {
    h = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW);
    const info = await h.stat();
    if (!info.isFile() || info.size > 16 * 1024 * 1024) return null;
    const p = JSON.parse(await h.readFile({ encoding: 'utf8' })) as Record<string, unknown>;
    return p.schema === 'judgment-cache@1' && p.request_sha256 === requestSha && p.model_version === expectedVersion && p.calibrated === calibrated ? (p.outcome as JudgmentOutcome) : null;
  } catch { return null; } finally { await h?.close().catch(() => {}); }
}

async function writeVersionPinnedCache(path: string, requestSha: string, calibrated: boolean, outcome: JudgmentOutcome): Promise<void> {
  if (!outcome.model_version) return;
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  try { await writeFile(path, JSON.stringify({ schema: 'judgment-cache@1', request_sha256: requestSha, model_version: outcome.model_version, calibrated, outcome }) + '\n', { flag: 'wx', mode: 0o600 }); }
  catch (err) { if ((err as NodeJS.ErrnoException)?.code !== 'EEXIST') throw err; }
}

const isUnconfirmedStatus = (v: unknown): boolean => v === 'unconfirmed' || v === '未确认';
const isModelActor = (v: unknown): boolean => v === 'model' || v === '模型';

function enforceCalibrationAndDisclosure(outcome: JudgmentOutcome, input: JudgeBatchInput): JudgmentOutcome {
  const calibrated = input.calibration.calibrated === true, results: JudgmentOutcome['results'] = {};
  for (const [id, item] of Object.entries(outcome.results)) {
    if (!isUnconfirmedStatus(item.disclosure.status) || !isModelActor(item.disclosure.decided_by) || !item.disclosure.model_version.trim()) {
      throw new Error(formatJudgmentCallError('temporarily_unavailable', `题目 ${id} 缺少模型未确认披露字段或模型版本`, '不能消费未携带完整披露字段的判断结果'));
    }
    const gate = calibrated ? item.gate : { action: 'review' as const, advisory_only: true, reason: UNCALIBRATED_ADVISORY_REASON };
    results[id] = { ...item, answer: normalizeAnswer(item.answer), gate, disclosure: { status: 'unconfirmed', decided_by: 'model', model_version: item.disclosure.model_version } };
  }
  return { provider: outcome.provider, model_version: outcome.model_version, advisory_only: calibrated ? outcome.advisory_only : true, ...(outcome.request_id ? { request_id: outcome.request_id } : {}), results, unanswered: { ...outcome.unanswered } };
}

export interface EvaluateJudgmentsOptions { now?: () => Date; redactSecrets?: readonly string[] }

export async function evaluateJudgments(provider: JudgmentProvider, input: JudgeBatchInput, resilience: JudgmentResilienceGuard, options: EvaluateJudgmentsOptions = {}): Promise<JudgmentOutcome> {
  if (provider.id !== input.provider) bad(`传入适配器 ${provider.id} 与请求 provider=${input.provider} 不匹配`, '请传入对应判断实现');
  const questionTypes = validateBatchInput(input), now = options.now ?? (() => new Date()), calibrated = input.calibration.calibrated === true;
  const requestSha = canonicalDigest({ provider: input.provider, task: input.task, model: input.model ?? null, questions: input.questions, calibration: input.calibration });
  const writeAudit = (entry: Omit<JudgmentAuditEntry, 'ts' | 'provider' | 'task' | 'request_sha256' | 'questions' | 'question_types'>) =>
    input.auditPath ? appendAuditLine(input.auditPath, { ts: now().toISOString(), provider: input.provider, task: input.task, request_sha256: requestSha, questions: questionTypes.length, question_types: questionTypes, ...entry }, options.redactSecrets) : Promise.resolve();
  if (input.answersCachePath) {
    const hit = await readVersionPinnedCache(input.answersCachePath, input.model, requestSha, calibrated);
    if (hit) {
      const checked = enforceCalibrationAndDisclosure(hit, input);
      await writeAudit({ model_version: checked.model_version, advisory_only: checked.advisory_only, cache_hit: true, error_code: null });
      return checked;
    }
  }
  const breakerKey = provider.breakerKey ?? `provider:${provider.id}`, gate = resilience.allowRequest(breakerKey);
  if (!gate.allowed) throw new Error(formatJudgmentCallError('temporarily_unavailable', gate.reason, `请等待 ${Math.ceil(gate.retryAfterMs / 1000)} 秒冷却后重试`));
  try {
    const verified = enforceCalibrationAndDisclosure(await provider.judgeBatch(input, resilience), input);
    resilience.recordSuccess(breakerKey);
    if (input.answersCachePath) await writeVersionPinnedCache(input.answersCachePath, requestSha, calibrated, verified);
    await writeAudit({ model_version: verified.model_version, advisory_only: verified.advisory_only, cache_hit: false, error_code: null });
    return verified;
  } catch (error) {
    const cat = typeof error === 'object' && error !== null && 'category' in error ? error.category : undefined;
    if (!(isCallErrorCategory(cat) && CLIENT_REFUSAL_CATEGORY[cat])) resilience.recordFailure(breakerKey, error instanceof Error ? error.name : 'provider_error');
    await writeAudit({ model_version: input.model ?? null, advisory_only: !calibrated, cache_hit: false, error_code: 'provider_failed' }).catch(() => {});
    throw error;
  }
}

export const serializeJevJsonState = (state: JevJson): string => JSON.stringify(state);
