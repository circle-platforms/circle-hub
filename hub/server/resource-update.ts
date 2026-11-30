// What `circle-hub resource update` does once its arguments are read, so that the publication of a system pack can move
// the resources made from an older version by the same call (decision 204): the old definition is read, a change that
// reaches the business system (the system pack, the environment, the addresses, the plaintext declarations or the
// credentials) is checked against it first, and the new definition is saved only when that check holds. The check is
// verifyConnection of the connectors: the login the definition needs is sent once, a login that failed is never sent
// again, and nothing is saved on a failure. A disabled resource is checked and updated the same way and stays disabled: that is how it
// gets off a pack version that a newer one replaced, the version it can no longer be enabled with, and enabling does not check the
// connection, so the update is the one place a definition is checked before it is in use.
import type { Environment } from '../../contracts/generated/vocabulary.ts';
import type { ResourceRecord } from '../../contracts/src/resources.ts';
import type { CredentialDescription, ResourceAdmin, SystemVerifyResult, UpdateResourceInput } from '../connectors/api.ts';
import type { Principal } from '../records/api.ts';
import { decided } from './cli-arguments.ts';
import { CliError } from './errors.ts';

export interface ResourceUpdated {
  record: ResourceRecord;
  /** Roles whose plaintext declaration went with the address it was declared for. */
  clearedRoles: string[];
  /** Credential items that now name a secret the vault has no entry for. */
  notInVault: CredentialDescription[];
  /** The connection check made before the definition was saved; null when the change needed none. */
  verified: SystemVerifyResult | null;
  /** Whether the resource is in use: an update does not enable a disabled one. */
  enabled: boolean;
}

/** The checked update of one resource. A refusal of the check or of the update is a CliError carrying the reason and the fix; any other failure is thrown as it came. */
export async function updateResourceChecked(
  connectors: Pick<ResourceAdmin, 'describe' | 'verifyConnection' | 'updateResource'>,
  by: Principal,
  id: string,
  request: UpdateResourceInput,
): Promise<ResourceUpdated> {
  const changes: UpdateResourceInput = { ...request };
  const previous = await connectors.describe(by, id);
  const clearedRoles: string[] = [];
  if (changes.origins !== undefined && changes.allow_plaintext === undefined && previous) {
    const prevOrigins = previous.origins ?? {};
    const prevPlaintext = new Set(previous.allow_plaintext ?? []);
    const kept = new Set<string>();
    for (const [role, oldUrl] of Object.entries(prevOrigins)) {
      try {
        const oldOrigin = new URL(oldUrl).origin;
        if (prevPlaintext.has(oldOrigin)) {
          if (changes.origins[role] === oldUrl) {
            kept.add(oldOrigin);
          } else {
            clearedRoles.push(role);
          }
        }
      } catch {}
    }
    changes.allow_plaintext = [...kept];
  }
  const notInVault = (previous?.credentials ?? []).filter((c) => !c.entry.startsWith('${secret:') && !c.set && changes.credentials?.[c.name]);
  let verified: SystemVerifyResult | null = null;
  if (previous && (changes.system_pack !== undefined || changes.environment !== undefined || changes.origins !== undefined || changes.allow_plaintext !== undefined || changes.credentials !== undefined)) {
    const credentialNames: Record<string, string> = {};
    for (const item of previous.credentials ?? []) {
      const match = /^\$\{secret:([^}]+)\}$/.exec(item.entry);
      if (match) credentialNames[item.name] = match[1];
    }
    if (changes.credentials) Object.assign(credentialNames, changes.credentials);
    verified = await decided(() => connectors.verifyConnection(by, {
      system_pack: changes.system_pack ?? previous.system_pack,
      environment: (changes.environment ?? previous.environment) as Environment,
      origins: changes.origins ?? previous.origins ?? {},
      ...(changes.allow_plaintext !== undefined ? { allow_plaintext: changes.allow_plaintext } : previous.allow_plaintext !== undefined ? { allow_plaintext: previous.allow_plaintext } : {}),
      ...(Object.keys(credentialNames).length > 0 ? { credential_names: credentialNames } : {}),
    }));
    if (!verified.ok) throw new CliError(verified.reason ?? '更新后的业务系统连接验证失败，未保存修改', verified.hint);
  }
  const record = await decided(() => connectors.updateResource(by, id, changes));
  return { record, clearedRoles, notInVault, verified, enabled: previous?.enabled !== false };
}
