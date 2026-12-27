// The components an installed Hub brings up in its own process (D06 R[8]). This is the one file of the Hub that names them: the server
// package hosts whatever the assembly hands it (ServerDeps.components) and names none. The assembly calls startComponents once the
// services a component keeps its state in exist (the records, the leases and dispatch) and closes what it started after the app has
// answered what was in flight.
export { hostReadRefusal, sameProgramDocument } from '../../../packs/system/automation-platform/api.ts';
import { COMPONENT_ID, COMPONENT_RUN_GRANT, COMPONENT_TITLE, createAutomationPlatformComponent } from '../../../packs/system/automation-platform/api.ts';
import type { HostedComponent, HostedComponentAttempt, HostedComponentDeps, RunGrant } from '../../ports.ts';
import { createComponentRuns, type EngineRuns } from './component-runs.ts';

/**
 * Brings one component up over the services of the Hub that hosts it. A component that starts runs on a member's behalf carries the
 * grant it declared: the Hub hands it a run port that reaches no further than that (component-runs.ts); one without a grant is
 * handed a port that starts nothing.
 */
export type HostedComponentFactory = ((deps: HostedComponentDeps) => HostedComponent | Promise<HostedComponent>) & { readonly grant?: RunGrant };

const withGrant = (factory: (deps: HostedComponentDeps) => HostedComponent | Promise<HostedComponent>, grant: RunGrant): HostedComponentFactory =>
  Object.assign((deps: HostedComponentDeps) => factory(deps), { grant });

/**
 * One entry of the assembly's list: a factory alone, or a factory with the id and title the assembly declares for its component. Only a
 * declared component can be listed by name on the console's page of components when it does not start.
 */
export type InstalledComponent = HostedComponentFactory | { readonly id: string; readonly title: string; readonly start: HostedComponentFactory };

/** The components of an installed Hub, in the order they are started: nothing an administrator does is needed for any of them. */
export const INSTALLED_COMPONENTS: readonly InstalledComponent[] = [
  { id: COMPONENT_ID, title: COMPONENT_TITLE, start: withGrant(createAutomationPlatformComponent, COMPONENT_RUN_GRANT) },
];

const declaration = (entry: InstalledComponent): { id: string | null; title: string | null } => (typeof entry === 'function' ? { id: null, title: null } : { id: entry.id, title: entry.title });

/** What the assembly declares for each entry of its list, in order: the place from 1, and the id and title (null for a factory with none). */
export function declaredComponents(entries: readonly InstalledComponent[] = INSTALLED_COMPONENTS): Array<{ place: number; id: string | null; title: string | null }> {
  return entries.map((entry, index) => ({ place: index + 1, ...declaration(entry) }));
}

/** What a start is given beside the entries. */
export interface StartExtras {
  /** Gets one entry for each entry of the list, the ones that did not start too, for the console's page of components. */
  attempts?: HostedComponentAttempt[];
  /** The run engine the run ports are made of: each component that declared a grant gets a port of its own over it. */
  engine?: EngineRuns;
}

/**
 * Starts the components one after the other. One that cannot start is left out and the operator's log says so: the Hub's own six
 * tools and the other components serve all the same. Without an engine, and for a component that declared no grant, `deps.runs` stays
 * what the caller gave (a port that starts nothing).
 */
export async function startComponents(deps: HostedComponentDeps, entries: readonly InstalledComponent[] = INSTALLED_COMPONENTS, extras: StartExtras = {}): Promise<HostedComponent[]> {
  const { attempts, engine } = extras;
  const started: HostedComponent[] = [];
  for (const [index, entry] of entries.entries()) {
    const place = index + 1;
    const factory = typeof entry === 'function' ? entry : entry.start;
    let component: HostedComponent;
    try {
      component = await factory(factory.grant === undefined || engine === undefined ? deps : { ...deps, runs: createComponentRuns(engine, factory.grant) });
    } catch (error) {
      const line = `第 ${place} 个托管组件没有启动，Hub 的其余部分照常服务：${error instanceof Error ? error.name : 'Error'}`;
      deps.log(line);
      attempts?.push({ place, ...declaration(entry), started: false, log: line });
      continue;
    }
    started.push(component);
    attempts?.push({ place, id: component.id, title: component.title, started: true, log: null });
  }
  return started;
}

/** Closes the started components, each one whatever the others did; a component that fails to close is reported and does not stop the rest. */
export async function closeComponents(components: readonly HostedComponent[], log: (line: string) => void): Promise<void> {
  for (const component of components) {
    try {
      await component.close?.();
    } catch (error) {
      log(`托管组件“${component.id}”关闭时出错：${error instanceof Error ? error.name : 'Error'}`);
    }
  }
}
