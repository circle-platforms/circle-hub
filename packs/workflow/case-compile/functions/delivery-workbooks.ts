import { canonicalJson } from './canonical-json.ts';
import { volumeOrder, type MovedCase } from './channels.ts';
import type { Dispatch, Unsent } from './delivery.ts';
import { generateWorkbookSet, type GenerationInput } from './generate.ts';
import { sha256 } from './generated/skills/run-tools/hub-client/index.ts';
import { failCall, isRecord } from './text.ts';

type Run = Record<string, unknown>;
type Verification = { run: Run; dispatch: Dispatch | Unsent };
export interface BoundWorkbook { bytes: Uint8Array; moved: MovedCase[]; batch?: number; historyOnly?: true }

function mismatch(): never {
  failCall('temporarily_unavailable', '上机验证用例清单与其实际自动化用例 Excel 的完整用例清单不一致，交付物尚未写入', '请维护者核对上机验证用的自动化用例 Excel、逐条结果和脚本编写运行绑定，恢复一致的原始记录后重试');
}

function batchesOf(run: Run): unknown[] {
  const group = Array.isArray(run.groups) && run.groups.find(g => isRecord(g) && g.kind === 'case-compile');
  return isRecord(group) && Array.isArray(group.batches) ? group.batches : [];
}

// Only the plan's frozen partition chooses the recipes. Each verification record and job must agree with that partition.
export function bindWorkbooks(plan: Run, recipes: GenerationInput[], verifications: Verification[], hasLaterPlan = false): Map<string, BoundWorkbook> {
  const batches = batchesOf(plan);
  const split = batches.length > 1 || verifications.some(v => isRecord(v.run.parameters) && v.run.parameters.batch !== undefined);
  const byBatch = new Map<number, GenerationInput[]>();
  if (split) {
    let offset = 0;
    for (const [i, b] of batches.entries()) {
      if (!isRecord(b) || b.batch !== i + 1 || b.total !== batches.length || !Array.isArray(b.cases) || !b.cases.length || b.count !== b.cases.length) mismatch();
      const selected = recipes.slice(offset, offset + b.count);
      if (canonicalJson(selected.map(r => r.fields.autoid)) !== canonicalJson(b.cases)) mismatch();
      byBatch.set(i + 1, selected);
      offset += b.count;
    }
    if (offset !== recipes.length || new Set(recipes.map(r => r.fields.autoid)).size !== offset) mismatch();
  }

  const seen = new Set<number>(), books = new Map<string, BoundWorkbook>();
  for (const { run, dispatch } of verifications) {
    if (dispatch.plan_run !== plan.run || run.run !== dispatch.run || run.predecessor !== plan.run || !isRecord(run.parameters) || run.parameters.plan_run !== plan.run) mismatch();
    const batch = run.parameters.batch;
    let selected = recipes;
    if (split) {
      if (typeof batch !== 'number' || !byBatch.has(batch) || canonicalJson(batchesOf(run)) !== canonicalJson(batches)) mismatch();
      selected = byBatch.get(batch)!;
      const ids = selected.map(r => r.fields.autoid);
      const items = Array.isArray(run.items) ? run.items.map(item => isRecord(item) && isRecord(item.fields) ? item.fields.autoid : null) : [];
      const sources = Array.isArray(run.sources) ? run.sources.filter(s => isRecord(s) && s.slot === 'workbook') : [];
      if (canonicalJson(items) !== canonicalJson(ids) || sources.length !== 1 || sources[0].reference !== 'src:' + dispatch.sha256) mismatch();
      seen.add(batch);
    }
    const { ordered, moved } = volumeOrder(selected);
    const ids = ordered.map(r => r.fields.autoid);
    if (split ? canonicalJson(ids) !== canonicalJson(dispatch.items) : canonicalJson(ids.sort()) !== canonicalJson([...dispatch.items].sort())) mismatch();
    const bytes = generateWorkbookSet(selected);
    if (sha256(bytes) !== dispatch.sha256) failCall('temporarily_unavailable', '上机验证用的自动化用例 Excel 摘要与其脚本编写结果不一致，交付物尚未写入', '请维护者核对上机验证用的自动化用例 Excel 与原脚本编写结果，恢复对应的原始自动化用例 Excel 和记录后重试');
    books.set(dispatch.run, { bytes, moved, ...(typeof batch === 'number' ? { batch } : {}) });
  }
  if (seen.size !== byBatch.size) {
    if (!hasLaterPlan) mismatch();
    // A later plan can replace an interrupted one. Its predecessor still contributes observations, never a pass volume.
    for (const book of books.values()) book.historyOnly = true;
  }
  return books;
}
