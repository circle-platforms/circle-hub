// The automation environment component as a Hub hosts it (D06 R[8]): what the assembly of an installed Hub calls to bring it up in the
// Hub's own process, at /components/automation-platform/mcp. The Hub authenticates each request and hands over the member the token
// stands for; the component answers as that member and keeps nothing the Hub keeps: its environments and what was done are records,
// who holds an environment is read from the leases when asked, and whether a job still runs on a lease is asked of dispatch.
import type { HostedComponent, HostedComponentDeps } from '../../../hub/ports.ts';
import { createHubAutomationBacking, createHubCallerIdentity } from './hub-backing.ts';
import { createAutomationPlatformMcpServer } from './mcp-server.ts';
import { AutomationPlatformStore } from './store.ts';

/** The component's own name: the Hub's address of it (/components/<id>/mcp) and its entry in the discovery document. */
export const COMPONENT_ID = 'automation-platform';
/** A short name for people. */
export const COMPONENT_TITLE = '自动化环境管理';
const REGISTERED_LABEL = '已登记的环境';
const HELD_LABEL = '现在被占用的环境';

/**
 * Brings the component up over the services of the Hub that hosts it. No version service and no device functions are given to the
 * store: `bed/upgrade` answers that it is unavailable, and what needs a reading of the devices (`bed/precheck`, `bed/clean`,
 * `bed/repair`) answers unknown and names what is missing, until the Hub has a channel to the devices.
 */
export async function createAutomationPlatformComponent(deps: HostedComponentDeps): Promise<HostedComponent> {
  const backing = createHubAutomationBacking({ records: deps.records, leases: deps.leases, dispatch: deps.dispatch, runs: deps.runs, environments: deps.environments, now: deps.now });
  const store = new AutomationPlatformStore({ now: deps.now, backing, log: deps.log });
  // A Hub whose records cannot be read at this moment still starts: the store loads its environments again when a tool is asked for
  // and answers unknown until it can.
  await store.init().catch((error: unknown) => deps.log(`自动化平台组件启动时没有读到环境清单，调用时会重试：${error instanceof Error ? error.name : 'Error'}`));
  const identityOf = createHubCallerIdentity(deps.records);
  return {
    id: COMPONENT_ID,
    title: COMPONENT_TITLE,
    async serverFor(principal, context) {
      const caller = await identityOf(principal);
      // The token was valid a moment ago; an account that is disabled or gone since then is nobody this component answers.
      if (caller === null) throw new Error('the account of the caller is disabled or gone');
      return createAutomationPlatformMcpServer({ store, caller, ...(context?.origin === undefined ? {} : { origin: context.origin }) });
    },
    /**
     * What the administrator's page of components shows of this component: how many environments are registered and how many are held now,
     * counted as the caller may see them (an administrator sees every one) from what the Hub keeps. The environments are loaded again and
     * who holds each is read from the leases, as a tool does; when the Hub cannot be read neither number is known and neither is zero.
     */
    async facts(principal) {
      const caller = await identityOf(principal);
      if (caller === null) throw new Error('the account of the caller is disabled or gone');
      try {
        await store.refresh();
      } catch {
        return [{ label: REGISTERED_LABEL, value: null }, { label: HELD_LABEL, value: null }];
      }
      const beds = store.list(caller);
      return [{ label: REGISTERED_LABEL, value: beds.length }, { label: HELD_LABEL, value: beds.filter((bed) => bed.occupancy !== null).length }];
    },
  };
}
