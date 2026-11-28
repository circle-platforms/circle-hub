// The components an installed Hub brings up in its own process (D06 R[8]). This is the one file of the Hub that names them: the server
// package hosts whatever the assembly hands it (ServerDeps.components) and names none. The assembly calls startComponents once the
// services a component keeps its state in exist (the records, the leases and dispatch) and closes what it started after the app has
// answered what was in flight.
import { COMPONENT_RUN_GRANT, createAutomationPlatformComponent } from '../../../packs/system/automation-platform/api.ts';
import type { HostedComponent, HostedComponentDeps, RunGrant } from '../../ports.ts';
import { createComponentRuns, type EngineRuns } from './component-runs.ts';

/**
 * Brings one component up over the services of the Hub that hosts it. A component that starts runs on a member's behalf carries the
 * grant it declared: the Hub hands it a run port that reaches no further than that (component-runs.ts); one without a grant is
 * handed a port that starts nothing.
 */
export type HostedComponentFactory = ((deps: HostedComponentDeps) => HostedComponent | Promise<HostedComponent>) & { readonly grant?: RunGrant };

const withGrant = (factory: (deps: HostedComponentDeps) => HostedComponent | Promise<HostedComponent>, grant: RunGrant): HostedComponentFactory =>
  Object.assign((deps: HostedComponentDeps) => factory(deps), { grant });

/** The components of an installed Hub, in the order they are started: nothing an administrator does is needed for any of them. */
export const INSTALLED_COMPONENTS: readonly HostedComponentFactory[] = [withGrant(createAutomationPlatformComponent, COMPONENT_RUN_GRANT)];

/**
 * Starts the components one after the other. One that cannot start is left out and the operator's log says so: the Hub's own six
 * tools and the other components serve all the same. `engine` is the run engine the run ports are made of: each component that
 * declared a grant gets a port of its own over it, and `deps.runs` stays what the caller gave for the others.
 */
export async function startComponents(deps: HostedComponentDeps, factories: readonly HostedComponentFactory[] = INSTALLED_COMPONENTS, engine?: EngineRuns): Promise<HostedComponent[]> {
  const started: HostedComponent[] = [];
  for (const [index, factory] of factories.entries()) {
    try {
      started.push(await factory(factory.grant === undefined || engine === undefined ? deps : { ...deps, runs: createComponentRuns(engine, factory.grant) }));
    } catch (error) {
      deps.log(`第 ${index + 1} 个托管组件没有启动，Hub 的其余部分照常服务：${error instanceof Error ? error.name : 'Error'}`);
    }
  }
  return started;
}

/** Closes the started components, each one whatever the others did; a component that fails to close is reported and does not stop the rest. */
export async function closeComponents(components: readonly HostedComponent[], log: (line: string) => void): Promise<void> {
  for (const component of components) {
    try {
      await component.close?.();
    } catch (error) {
      log(`托管组件「${component.id}」关闭时出错：${error instanceof Error ? error.name : 'Error'}`);
    }
  }
}
