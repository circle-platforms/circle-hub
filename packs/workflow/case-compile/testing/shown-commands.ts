import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PACK_DIR } from '../pack-files.ts';
import { objectRefSha256 } from '../functions/text.ts';

type Row = Record<string, unknown>;
const isRow = (value: unknown): value is Row => value !== null && typeof value === 'object' && !Array.isArray(value);
const readJson = (path: string): unknown => JSON.parse(readFileSync(join(PACK_DIR, path), 'utf8'));
const LOCAL_TOOLS = new Set(['node', 'circle-hub']);

function sampleFiles(): string[] {
  return ['positive', 'negative'].flatMap((kind) => readdirSync(join(PACK_DIR, 'samples', kind)).filter((name) => name.endsWith('.json')).map((name) => `samples/${kind}/${name}`));
}

function syntheticFixtures(): { heads: Set<string>; deviceCalls: Set<string> } {
  const heads = new Set<string>(), deviceCalls = new Set<string>();
  const profiles: unknown[] = [];
  for (const path of sampleFiles()) {
    const sample = readJson(path) as Row;
    const subject = sample.subject;
    if (!isRow(subject)) continue;
    const catalog = subject.command_catalog;
    if (isRow(catalog) && Array.isArray(catalog.entries)) for (const entry of catalog.entries) if (isRow(entry) && Array.isArray(entry.words) && typeof entry.words[0] === 'string') heads.add(entry.words[0]);
    const sha = objectRefSha256(subject.profile);
    const rawProfile = sha !== null && isRow(sample.sources) ? sample.sources[`src:${sha}`] : undefined;
    profiles.push(typeof rawProfile === 'string' ? JSON.parse(rawProfile) : subject.profile);
  }
  for (const name of readdirSync(join(PACK_DIR, 'examples'))) {
    if (name.endsWith('.xml')) for (const item of readFileSync(join(PACK_DIR, 'examples', name), 'utf8').matchAll(/<item name="([^"]+)"/g)) heads.add(item[1]!.split(' ')[0]!);
    if (name.startsWith('runtime-profile') && name.endsWith('.json')) profiles.push(readJson(`examples/${name}`));
  }
  for (const profile of profiles) {
    if (!isRow(profile) || !Array.isArray(profile.allowed)) continue;
    for (const row of profile.allowed) if (isRow(row) && isRow(row.parameters) && Object.values(row.parameters).includes('device_cli')) deviceCalls.add(`${row.object}.${row.method}`);
  }
  return { heads, deviceCalls };
}

export const SYNTHETIC = syntheticFixtures();

function jsonValues(text: string): unknown[] {
  try { return [JSON.parse(text)]; } catch { /* not one JSON document: read its JSON lines */ }
  const values: unknown[] = [];
  // A draft is shown over many lines, from a brace at the edge to the next one there.
  for (const [document] of text.matchAll(/^\{\n[^]*?\n\}$/gm)) try { values.push(JSON.parse(document)); } catch { continue; }
  for (const line of text.split('\n')) {
    if (!/^\s*[[{]/.test(line)) continue;
    try { values.push(JSON.parse(line)); } catch { continue; }
  }
  return values;
}

export function shownCommands(text: string): string[] {
  const lines: string[] = [];
  const visit = (value: unknown): void => {
    if (Array.isArray(value)) { value.forEach(visit); return; }
    if (!isRow(value)) return;
    if (SYNTHETIC.deviceCalls.has(`${value.object}.${value.method}`) && Array.isArray(value.args) && typeof value.args[0] === 'string') lines.push(value.args[0]);
    Object.values(value).forEach(visit);
  };
  jsonValues(text).forEach(visit);
  for (const span of text.matchAll(/`([^`\n]+)`/g)) if (/^[a-z][a-z0-9_-]*\s/.test(span[1]!) && !LOCAL_TOOLS.has(span[1]!.split(/\s/)[0]!)) lines.push(span[1]!);
  return lines;
}

export function foreignCommands(text: string): string[] {
  return shownCommands(text).filter((line) => !SYNTHETIC.heads.has(line.trim().split(/\s+/)[0]!));
}
