// Read-time conversion of what the Hub stored outside the record table before model 97 (decision 206 of
// docs/hub-r4-progress.md): the report object a dispatched job keeps and the executor definitions. The records themselves are
// converted where the store reads them (store.ts). This module also restores the shared premises of current reports.
import { StoredVocabularyError, upcastExecutorDefinition, upcastProjection } from '../../contracts/src/stored-vocabulary.ts';
import { Claim } from '../../contracts/src/claim.ts';
import { canonicalize } from './canonical.ts';
import { digestOf, isSha256, sha256Hex } from './digest.ts';
import { IntegrityError } from './errors.ts';

/**
 * The error of a stored body that cannot be read in the current vocabulary: it holds the old and the current words together,
 * or it leaves an old word's meaning to a fact it does not record. Its code is the one registered for this refusal in model 98
 * (`StoredVocabularyError.code`); model 97 used the nearest code it had, SOURCE_INTEGRITY_UNPROVEN.
 * `what` names the thing read (for example "记录 rcd_… 的 validation_result" or "执行器定义 <摘要>").
 */
export function vocabularyRefusal(what: string, detail: Record<string, unknown>, error: StoredVocabularyError): IntegrityError {
  const where = `${what} 的 ${error.at || '正文'}`;
  return new IntegrityError(
    error.problem === 'mixed'
      ? `${where} 同时写着升级前后两套用词，不是任何一版 Hub 写出的；本次读取没有执行`
      : `${where} 的旧用词没有写明换成哪个现行值；Hub 不猜，本次读取没有执行`,
    {
      code: error.code,
      fix: error.problem === 'mixed'
        ? '请管理员检查这份内容是否被改动过，从备份恢复它后重读；可用 circle-hub records verify --shape 列出全部这类记录'
        : '请管理员把这份内容的摘要交给维护者：旧用词需要的原因或来源没有写下来，换算规则要先补上；可用 circle-hub records verify --shape 列出全部这类记录；执行器定义可以用 executor update 按现行用词重新登记',
      detail: { ...detail, problem: error.problem, at: error.at },
      cause: error,
    },
  );
}

function converting<T>(what: string, source: string, read: () => T): T {
  try { return read(); } catch (error) {
    if (error instanceof StoredVocabularyError) throw vocabularyRefusal(what, { source }, error);
    throw error;
  }
}

const object = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value);
const JOB_PREMISES = '#/judgment_premises';

/** The full list remains at the root. A reused row can have a different list or none at all. */
export function storedProjectionRows(rows: readonly unknown[], judgments?: readonly Claim[]): readonly unknown[] {
  if (!judgments?.length) return rows;
  const text = canonicalize(judgments);
  const reference = { $ref: JOB_PREMISES, sha256: sha256Hex(text) };
  return rows.map(row => {
    if (!object(row) || !Array.isArray(row.judgment_premises)) return row;
    if (row.judgment_premises !== judgments && canonicalize(row.judgment_premises) !== text) return row;
    return { ...row, judgment_premises: reference };
  });
}

// Only this one field of a digest-bound job report can refer to this one array. No arbitrary reference is followed.
function restorePremises(value: unknown, source: string): unknown {
  if (!object(value) || !Array.isArray(value.rows) || !isSha256(value.job) || !isSha256(value.sha256)) return value;
  let digest: string | undefined;
  const invalid = (): never => { throw new IntegrityError('作业报告的判断前提与摘要不一致', { code: 'SOURCE_INTEGRITY_UNPROVEN', detail: { source } }); };
  const rows = value.rows.map(row => {
    if (!object(row) || !object(row.judgment_premises)) return row;
    const ref = row.judgment_premises;
    if (Object.keys(ref).length !== 2 || ref.$ref !== JOB_PREMISES) return invalid();
    if (!digest) {
      if (digestOf(value) !== source || !Claim.array().min(1).safeParse(value.judgment_premises).success) return invalid();
      digest = digestOf(value.judgment_premises);
    }
    if (ref.sha256 !== digest) return invalid();
    return { ...row, judgment_premises: value.judgment_premises };
  });
  return digest ? { ...value, rows } : value;
}

/** The report object of a dispatched job (its rows and round notes) in the current vocabulary; `source` is its digest. */
export function currentProjection(value: unknown, source: string): unknown {
  return converting(`作业报告 ${source}`, source, () => upcastProjection(restorePremises(value, source)).value);
}

/** An executor definition, or the source it was resolved from, in the current vocabulary; `source` is its digest. */
export function currentExecutorDefinition(value: unknown, source: string): unknown {
  return converting(`执行器定义 ${source}`, source, () => upcastExecutorDefinition(value).value);
}
