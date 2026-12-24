import {createTestParserRegistry as createDefaultRegistry} from '../../../../hub/testing/parsers.ts';
import { recognize, parserKey } from '../../../../hub/refs/api.ts';
import { unzipSync } from 'fflate';
import { readWorkbookModel, type WorkbookModel } from '../functions/generated/skills/runner-workbook/workbook-writer/xlsx-model.ts';
import { zipStore } from '../functions/generated/skills/runner-workbook/workbook-writer/zip-store.ts';
import { generateWorkbook, GENERATOR, type GenerationInput } from '../functions/generate.ts';
import { frozenWorkbook } from '../functions/workbook.ts';
import { generationFixture } from './workbook.ts';
import { MANIFEST_DOC, subjectOf } from '../functions/test-support.ts';
import { createHash } from 'node:crypto';
export const digest = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
export function coreModel(bytes: Uint8Array): WorkbookModel {
  const parsed = recognize(createDefaultRegistry(), bytes, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  if (!parsed || parserKey(parsed.parser) !== 'xlsx@1') throw new Error('fixture did not parse as xlsx');
  const model = readWorkbookModel(parsed.document.model); if (!model) throw new Error('xlsx model shape drift'); return model;
}
export function changedWorkbook(edit: (parts: Map<string, string>) => void): Uint8Array {
  const original = unzipSync(generateWorkbook(generationFixture())); const parts = new Map(Object.entries(original).map(([name, bytes]) => [name, Buffer.from(bytes).toString('utf8')]));
  edit(parts); return zipStore([...parts].map(([name, text]) => ({ name, bytes: Buffer.from(text, 'utf8') })));
}
/** The object for the check of a case of several, whose workbook its run has judged when it was opened (functions/project.ts). `plans`: the accepted plan of each case. */
export function judgedAtStart<T extends Record<string, any>>(subject: T, plans: unknown[], { contract, profile }: Pick<GenerationInput, 'contract' | 'profile'>) {
  const { workbook: { model, sha256 }, generation: { plan_run, build }, bed_services, manifest_sha256, criteria_review } = subject;
  return { ...subject, workbook: { ...frozenWorkbook(model, plans, { contract, profile, plan_run, build }, { bed_services, manifest_sha256, criteria_review }), sha256 } };
}
export function workbookCheckInput(bytes = generateWorkbook(generationFixture())) {
  const recipe = generationFixture(); const { subject: base, objects } = subjectOf(recipe.slots);
  return { subject: { ...base, fields: recipe.fields, manifest_sha256: digest(Buffer.from(JSON.stringify(MANIFEST_DOC))), generation: { plan_run: recipe.plan_run, build: recipe.build, generator: GENERATOR }, workbook: { model: coreModel(bytes), sha256: digest(bytes) } }, objects };
}
