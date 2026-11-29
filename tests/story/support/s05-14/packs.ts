// Synthetic packs for the story tests: the small complete workflow pack of the pack builder (hub/runs/packs/testing), written
// to a folder with a manifest that matches its files, and the calls a member's Circle makes against it. Every name is invented.
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { workflowPack, writePack, type PackDescription } from '../../../../hub/runs/packs/testing/builder.ts';
import type { RunSummary } from '../../../../contracts/src/run.ts';
import type { McpClient } from '../../../acceptance/support/mcp.ts';

export interface FlowOptions {
  id: string;
  version?: string;
  title?: string;
  /** Text added to the procedure (SKILL.md): the same id and version with another note is the same version with other content. */
  note?: string;
}

export interface WrittenFlow {
  id: string;
  version: string;
  /** The folder, as `circle-hub pack publish <folder>` and the console's zip take it. */
  dir: string;
  /** SHA-256 of the canonical manifest: the pack's identity. */
  digest: string;
  description: PackDescription;
}

/** A complete workflow pack that needs no product and no knowledge: two judged requirements and a checked one. */
export function flowDescription(options: FlowOptions): PackDescription {
  const description = workflowPack({ id: options.id, version: options.version ?? '1.0.0', title: options.title ?? '合成故事工作流', product: { catalogs: [] } });
  description.files['knowledge.json'] = { schema: 'knowledge@1', requires: [] };
  if (options.note !== undefined) description.files['SKILL.md'] = `# 合成规程\n\n逐个条目判断，按槽位填写。\n\n${options.note}\n`;
  return description;
}

/** Writes the pack folder below `root`; the folder name tells id, version and note apart, so one test can keep several. */
export async function writeFlow(root: string, options: FlowOptions): Promise<WrittenFlow> {
  const description = flowDescription(options);
  const name = [options.id, description.version, options.note === undefined ? null : createHash('sha256').update(options.note).digest('hex').slice(0, 8)].filter((part) => part !== null).join('-');
  const written = await writePack(join(root, name), description);
  return { id: description.id, version: description.version, dir: written.dir, digest: written.digest, description };
}

/** The rows of list_task_packs for one pack id, as this person's Circle sees them. */
export async function listed(client: McpClient, id: string) {
  const answer = await client.call('list_task_packs', { pack_id: id });
  return { answer, rows: answer.out.packs.filter((row) => row.id === id) };
}

/** What a member's Circle does to start a run of the synthetic workflow: upload the object to judge, then start_run. */
export async function startFlowRun(client: McpClient, pack: string, parameters: Record<string, unknown> = {}) {
  const reference = await client.upload(Buffer.from(JSON.stringify({ title: '合成待判对象' })), 'subject.json');
  return client.call('start_run', { pack, inputs: { target: { reference } }, ...(Object.keys(parameters).length === 0 ? {} : { parameters }) });
}

/**
 * What a member's Circle does to end a run of the synthetic workflow: it has no item to judge, so the only claim to hand in
 * is the run-level `level`. The Hub accepts it and the run has its result (it is no longer "进行中").
 */
export async function finishRun(client: McpClient, run: RunSummary) {
  return client.call('submit_result', {
    run: run.run,
    model: 'scripted-story-model',
    model_identity: { model_id: 'synthetic-story-model', model_family_id: 'synthetic-story-family' },
    items: run.items.map((item) => ({ item: item.id, handling: 'handled', slots: { findings: [] } })),
    cross_item: [{ epistemic: 'model_judgment', statement: '等级理由：合成的故事测试', grounds: [], code: 'level', rank: 'a' }],
  });
}

/** The lines of `circle-hub pack list` that belong to one pack id, one per version the Hub shows. */
export const linesOf = (out: readonly string[], id: string): string[] => out.filter((line) => line.startsWith(`${id}@`));

/** The owner column (`所有者 <name>`) of a `pack list` line, or null. */
export function ownerOf(line: string): string | null {
  const column = line.split('\t').find((part) => part.startsWith('所有者 '));
  return column === undefined ? null : column.slice('所有者 '.length);
}
