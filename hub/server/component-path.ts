// Where a hosted component is reached on the Hub's own listener: /components/<id>/mcp (D06 R[8]). The host (components.ts) and the
// discovery document (sync-discovery.ts) both read the address from here, so that what the document lists is what the host serves.
import { HOSTED_COMPONENT_ID } from '../../contracts/src/sync.ts';

export const COMPONENTS_BASE = '/components';

/** The path of one component's MCP endpoint. */
export const componentEndpointPath = (id: string): string => `${COMPONENTS_BASE}/${id}/mcp`;

const ENDPOINT = new RegExp(`^${COMPONENTS_BASE}/(${HOSTED_COMPONENT_ID.source.slice(1, -1)})/mcp$`);

/** The component a request path addresses: exactly /components/<id>/mcp, with an id of the allowed form; anything else is null. */
export function componentIdOf(pathname: string | undefined): string | null {
  return pathname === undefined ? null : (ENDPOINT.exec(pathname)?.[1] ?? null);
}
