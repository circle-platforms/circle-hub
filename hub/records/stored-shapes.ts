// Read-time conversion of what the Hub stored outside the record table before model 97 (decision 206 of
// docs/hub-r4-progress.md): the report object a dispatched job keeps and the executor definitions. The records themselves are
// converted where the store reads them (store.ts). One module does the converting (contracts/src/stored-vocabulary.ts); this file
// only turns its refusals into the error a read of a stored record gives, with the same registered code and the same fix.
import { StoredVocabularyError, upcastExecutorDefinition, upcastProjection } from '../../contracts/src/stored-vocabulary.ts';
import { IntegrityError } from './errors.ts';

/**
 * The error of a stored body that cannot be read in the current vocabulary: it holds the old and the current words together,
 * or it leaves an old word's meaning to a fact it does not record. The nearest registered code is SOURCE_INTEGRITY_UNPROVEN; a
 * code that says "a stored record mixes two vocabularies" is what would fit, and is asked of the contracts owner.
 * `what` names the thing read (for example "记录 rcd_… 的 validation_result" or "执行器定义 <摘要>").
 */
export function vocabularyRefusal(what: string, detail: Record<string, unknown>, error: StoredVocabularyError): IntegrityError {
  const where = `${what} 的 ${error.at || '正文'}`;
  return new IntegrityError(
    error.problem === 'mixed'
      ? `${where} 同时写着升级前后两套用词，不是任何一版 Hub 写出的；本次读取没有执行`
      : `${where} 的旧用词没有写明换成哪个现行值；Hub 不猜，本次读取没有执行`,
    {
      code: 'SOURCE_INTEGRITY_UNPROVEN',
      fix: error.problem === 'mixed'
        ? '请管理员核对这份内容是否被改动过，从备份恢复它后重读；可用 circle-hub records verify --shape 列出全部这类记录'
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

/** The report object of a dispatched job (its rows and round notes) in the current vocabulary; `source` is its reference or digest. */
export function currentProjection(value: unknown, source: string): unknown {
  return converting(`作业报告 ${source}`, source, () => upcastProjection(value).value);
}

/** An executor definition, or the source it was resolved from, in the current vocabulary; `source` is its digest. */
export function currentExecutorDefinition(value: unknown, source: string): unknown {
  return converting(`执行器定义 ${source}`, source, () => upcastExecutorDefinition(value).value);
}
