import {fileURLToPath} from 'node:url';
import {packagingCli} from '../../workflow/case-review/packaging.ts';
export const PACK_DIR=fileURLToPath(new URL('./',import.meta.url));
if(import.meta.main)process.exitCode=await packagingCli({'docx-format':PACK_DIR},process.argv.slice(2));
export {docxParser} from './functions/docx.ts';
export type {DocxModel,DocxParagraph} from './functions/docx.ts';
