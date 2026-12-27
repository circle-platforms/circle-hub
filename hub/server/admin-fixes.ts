// What an administrator can do about an error that a member can only report: the next step of an answer to an administrator. It names
// commands of the command line and pages of the console; their names come from the registries, so that none is written here that is gone.
import { PROTOCOL_CODES } from '../../contracts/generated/protocol.ts';
import type { ProtocolError } from '../../contracts/src/common.ts';
import { COMMAND_METADATA } from './command-registry.ts';
import { COMMAND_PARAMETERS, type CommandParameterId } from './command-parameters.ts';
import { connectionsPath, knowledgePath, settingsPath, teamPath } from './console/routes.ts';

/** A command as it is typed, without its arguments: its help lists them. */
export const commandOf = (id: CommandParameterId): string => `circle-hub ${COMMAND_PARAMETERS[id].path.join(' ')}`;

function command(name: string): string {
  if (!COMMAND_METADATA.some((row) => row.name === name)) throw new Error(`command not in COMMAND_METADATA: ${name}`);
  return `circle-hub ${name}`;
}

/** Whom or what a SOURCE_NOT_PERMITTED is about is said by its place in the call. */
function assignmentFix(path: string | undefined): string | undefined {
  if (path === '/pack' || path === '/pack_id' || path === '/booking/workflow') return `Assign it with ${commandOf('pack.assign')} or on the console page ${teamPath()}`;
  if (path === '/resource') return `Assign the system to a team of the account with ${commandOf('resource.assign')} or on the console page ${teamPath()}`;
  if (path === '/root') return `Assign a workflow of this product line to the account with ${commandOf('pack.assign')}, or read the knowledge of a build that a run locked`;
  return undefined;
}

/** The next step of an error for an administrator, or undefined where it is the one a member gets. */
export function adminFix(error: Pick<ProtocolError, 'code' | 'fix' | 'path'>): string | undefined {
  switch (error.code) {
    // Where the refusal names a step of its own, it knows what is missing; the general one is said only in the place of the general one.
    case 'SOURCE_UNAVAILABLE': return error.fix !== undefined && error.fix !== PROTOCOL_CODES.SOURCE_UNAVAILABLE.english.fix ? undefined : `Check the reference, or ask its owner to share it. The reason is in the call log: ${command('logs')}`;
    case 'SOURCE_NOT_PERMITTED': return assignmentFix(error.path);
    case 'LEASE_UNAVAILABLE': return `Wait until they are free, or book other ones. ${commandOf('lease.release')} releases a key by force`;
    case 'SOURCE_INTEGRITY_UNPROVEN': return `Restore the original from a backup with ${command('restore')}, check the digests with ${command('records')}, then read the same reference again`;
    case 'IDENTITY_UNMAPPED': return `Map the outside account to a user on the console page ${teamPath()}`;
    case 'SOURCE_RETRYABLE': return `Read the same source again at the time that is given. If it fails again, check the resource on the console page ${connectionsPath()}`;
    case 'SOURCE_READ_FAILED': return `Repair the cause that is named, on the console page ${connectionsPath()} or with ${command('resource')}, then read again`;
    case 'SOURCE_READ_LIMIT': return `Raise the limit of the resource on the console page ${connectionsPath()}, or read a smaller part`;
    case 'SOURCE_REDIRECT_REFUSED': return `Compare the Location that is given with the declared routes on the console page ${connectionsPath()}, correct them and read again`;
    case 'AUDIENCE_VISIBILITY_EXCEEDED': return `Send it to fewer people, or add the mapping on the console page ${teamPath()} and the right to read with ${command('share')}`;
    case 'SPACE_CAPACITY_EXCEEDED': return `Raise the limit on the console page ${teamPath()}. Withdrawing or disabling content frees nothing`;
    case 'SPACE_INDEX_LIMIT': return `Shorten or split the entry, withdraw or replace entries, or raise the limit on the console page ${settingsPath()}`;
    case 'PACK_PERSONAL_CAPABILITY_DENIED': return `Use uploads, knowledge and files that the Hub makes. For more, publish it to the team and assign it with ${commandOf('pack.assign')}`;
    case 'MEMORY_DOCUMENT_LIMIT': return `Shorten the text, or raise the limit on the console page ${settingsPath()}`;
    case 'MEMORY_SPACE_LIMIT': return `Disable old memory, shorten titles, folders and texts, or raise the limits on the console page ${settingsPath()}`;
    case 'MEMORY_TEAM_DISABLED': return `Check the memory on the console page ${knowledgePath()} and enable it again, then share`;
    default: return undefined;
  }
}
