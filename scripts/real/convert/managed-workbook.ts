// Executor-side entry point. The authenticated run provides the accepted recipes and the executor
// provides observation handles. Neither the plan nor the caller can pass a rendered command here.
import { createHash } from 'node:crypto';
import { xlsxParser } from '../../../packs/skill/workbook-format/api.ts';
import { managedExecution, type ContextProvider } from '../../../packs/system/automation-platform/runner/managed.ts';
import { createCellRuntime, type CellRuntimeOptions } from '../../../packs/workflow/case-compile/functions/cell-runtime.ts';
import { readWorkbook } from '../../../packs/workflow/case-compile/functions/workbook.ts';

export function openManagedWorkbook(provider: ContextProvider, input: Omit<CellRuntimeOptions, 'workbook'> & {
  bytes: Uint8Array; sha256: string; request_id: string;
}) {
  try {
    const { bytes, sha256, recipes, autoid, readOutput, request_id } = input;
    if (createHash('sha256').update(bytes).digest('hex') !== sha256) return null;
    const model = xlsxParser.parse(bytes).model;
    const checked = readWorkbook(model, recipes);
    if (!checked.ok || !checked.execution_contexts || !Object.hasOwn(checked.execution_contexts, autoid)) return null;
    const resolver = createCellRuntime({ recipes, autoid, readOutput, workbook: { model, sha256 } });
    return resolver ? managedExecution(provider, { item: autoid, request_id, sha256 }, checked.execution_contexts[autoid], resolver) : null;
  } catch {
    return null;
  }
}
