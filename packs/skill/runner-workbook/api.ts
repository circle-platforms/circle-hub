import {fileURLToPath} from 'node:url';
import {packagingCli} from '../../workflow/case-review/packaging.ts';
export const PACK_DIR=fileURLToPath(new URL('./',import.meta.url));
if(import.meta.main)process.exitCode=await packagingCli({'runner-workbook':PACK_DIR},process.argv.slice(2));
export { encodeG, decodeG, GSyntaxError, type GArguments, type GOptions } from './functions/modules/workbook-writer/g-syntax.ts';
export { readWorkbookModel, type WorkbookModel, type WorkbookRow, type WorkbookCell } from './functions/modules/workbook-writer/xlsx-model.ts';
export { fillTemplate, readTemplate, TemplateError, type TemplateBook, type WorkbookTemplate } from './functions/modules/workbook-writer/workbook-template.ts';
export { crc32, zipStore } from './functions/modules/workbook-writer/zip-store.ts';
export { PATH_SEPARATOR, WorkbookCellError, assembleCaseRows, cellTextProblem, closingRow, describedRun, escapeWorkbookCell, pathCell, renderWorkbookXlsx, stepDescription, type WorkbookAssertionCell, type WorkbookCaseRowsInput, type WorkbookStepRow } from './functions/modules/workbook-writer/workbook-rows.ts';
