// Step 01 of the story on the Hub's side, the lowest Circle version that a pack or the Hub itself asks for: writing a workflow
// pack that declares one, and a Hub that has been told one. How a Hub is told (the deployment's setting) is written in one place,
// hubConfigRequiringCircle(); when the setting changes only that function changes.
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { loadConfig, type HubConfig } from '../../../../hub/config/index.ts';
import { workflowPack, writePack } from '../../../../hub/runs/packs/testing/builder.ts';
import { createApp } from '../../../../hub/server/app.ts';
import { Browser } from './browser.ts';
import type { StoryHub } from './hub.ts';

/** The deployment's way of telling the Hub the lowest Circle version it accepts: an environment variable of the Hub's own process. */
export const MINIMUM_CIRCLE_VARIABLE = 'CIRCLE_HUB_MIN_CIRCLE_VERSION';

/**
 * What the Hub's configuration becomes when it is started with the lowest Circle version set the deployment's way: the
 * difference between the configuration it loads from this environment without and with the setting. A Hub that does not know
 * the setting refuses it, which is what this reports.
 */
export function hubConfigRequiringCircle(environment: NodeJS.ProcessEnv, version: string): Partial<HubConfig> {
  const plain = loadConfig(environment) as unknown as Record<string, unknown>;
  let configured: Record<string, unknown>;
  try {
    configured = loadConfig({ ...environment, [MINIMUM_CIRCLE_VARIABLE]: version }) as unknown as Record<string, unknown>;
  } catch (error) {
    assert.fail('Hub 不认识配置项 ' + MINIMUM_CIRCLE_VARIABLE + '：' + (error instanceof Error ? error.message : String(error)));
  }
  const patch: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(configured)) {
    if (JSON.stringify(value) !== JSON.stringify(plain[key])) patch[key] = value;
  }
  assert.notDeepEqual(patch, {}, 'Hub 认下了 ' + MINIMUM_CIRCLE_VARIABLE + '，但配置没有因此变化');
  return patch as Partial<HubConfig>;
}

/** A second listener over the story Hub's services, as a Hub started with the lowest Circle version set. */
export async function openHubRequiringCircle(story: StoryHub, version: string): Promise<{ port: number; close(): Promise<void> }> {
  const patch = hubConfigRequiringCircle(story.environment, version);
  const app = createApp({ ...story.hub.deps, config: { ...story.hub.deps.config, ...patch } }, { codeRoot: story.hub.records.dataDir, log: () => undefined, closeTimeoutMs: 5000 });
  const listening = await app.listen();
  return { port: listening.port, close: () => app.close() };
}

/** What a client reads from the Hub before it connects: the discovery document at /.well-known/knowledge-sync. */
export async function discoveryOf(port: number): Promise<{ status: number; document: Record<string, unknown> }> {
  const reply = await new Browser({ port }).get('/.well-known/knowledge-sync');
  let document: Record<string, unknown> = {};
  try {
    document = JSON.parse(reply.body) as Record<string, unknown>;
  } catch {
    // not JSON: the status says what it was
  }
  return { status: reply.status, document };
}

/**
 * A workflow pack in a directory of its own under `parent`, ready for `circle-hub pack publish`. `engines` is written into
 * pack.json exactly as given (a string where a value is wrong on purpose), so a Hub that does not know the field sees it too.
 */
export async function writeWorkflowPack(parent: string, id: string, engines?: unknown): Promise<string> {
  const spec = workflowPack({ id, product: { catalogs: [] } });
  spec.files['knowledge.json'] = { schema: 'knowledge@1', requires: [] };
  const written = await writePack(join(parent, id), spec);
  if (engines !== undefined) {
    const path = join(written.dir, 'pack.json');
    const manifest = JSON.parse(await readFile(path, 'utf8')) as Record<string, unknown>;
    await writeFile(path, JSON.stringify({ ...manifest, engines }, null, 2) + '\n');
  }
  return written.dir;
}
