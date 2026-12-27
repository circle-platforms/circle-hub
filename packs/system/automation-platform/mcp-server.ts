// Standard Streamable HTTP MCP server & client + Hub read-only HTTP routes for automation-platform (06-1).
import { createServer, type IncomingMessage, type Server as HttpServer, type ServerResponse } from 'node:http';
import { readFileSync } from 'node:fs';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import { formatCallErrorEnglish } from '../../../contracts/generated/protocol.ts';
import { KNOWLEDGE_GRANT_ACTION, KnowledgeGrantActionSchema } from '../../../contracts/generated/vocabulary.ts';
import { quoted } from '../../../contracts/src/english.ts';
import type { UpgradeExecutorHooks, VersionServerClient } from '../version-server/api.ts';
import { AutomationPlatformStore, type PlatformToolResult, type PrecheckProbeInput, type RecheckProbeSnapshot } from './store.ts';
import { argumentRefusal, publishedSchema } from './argument-problems.ts';
import { nameForPrecheckKey } from './precheck.ts';
import { AutomationBedInventorySchema, CallerIdentitySchema, CaseRequirementSpecSchema, MatchNeedInputSchema, type CallerIdentity } from './types.ts';

// What a call is parsed with is what tools/list shows: a model that is told only `object` can only guess.
const INVENTORY_SCHEMA = publishedSchema(AutomationBedInventorySchema);
const NEED_SCHEMA = publishedSchema(MatchNeedInputSchema);
/** bed/acquire parses the list by itself; bed/match parses it as the field of the need, where it has a bound. */
const CASE_REQUIREMENTS_SCHEMA = publishedSchema(z.array(CaseRequirementSpecSchema));
const MATCH_CASE_REQUIREMENTS_SCHEMA = publishedSchema(MatchNeedInputSchema.shape.case_requirements.unwrap());

const READ_ANNOTATIONS = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
} as const;

const MUTATE_ANNOTATIONS = {
  readOnlyHint: false,
  destructiveHint: false,
  idempotentHint: false,
  openWorldHint: true,
} as const;

const INTERACTIVE_DESTRUCTIVE_ANNOTATIONS = {
  readOnlyHint: false,
  destructiveHint: true,
  idempotentHint: false,
  openWorldHint: true,
} as const;

const CONFIRMATION_ARGS_META = 'circle/confirmationArguments';

/** The last line an installation of the verification program prints: where the program answers and the digest of the certificate it presents. */
const ProgramReceiptSchema = z.looseObject({
  ok: z.literal(true).describe('true when the installation ended with the program running; a receipt of a failed installation is not handed in'),
  endpoint: z.string().min(1).max(300).describe('the address the program answers at, as the installation printed it'),
  certificate_sha256: z.string().regex(/^[0-9a-f]{64}$/).describe('SHA-256 of the certificate the program presents, 64 lower-case hexadecimal digits'),
});
const RECEIPT_SCHEMA = publishedSchema(ProgramReceiptSchema);

/** What a client is told of this server when it connects. */
export const COMPONENT_INSTRUCTIONS = `Always respond to the user in Chinese. These tools manage the test environments of this Hub: whose they are, who holds them now, and whether one is ready for a compile or a test execution.
The server answers in English, so tell the user in Chinese what it says, add nothing to it and leave nothing out. A name or a passage in “…” was written by somebody: pass it on as it is.`;

export const AUTOMATION_PLATFORM_TOOL_DEFINITIONS = [
  {
    name: 'bed/list',
    description:
      "List the automation test environments the caller may use, with IP, build, license and current occupancy. The text names each environment, whether it is available or in use, who holds it and since when; the data has the rest. The booking number of a booking the caller holds himself is in the data (occupancy.booking_id, held_by_caller true); the number of another member's booking is never given.",
    inputSchema: { type: 'object', additionalProperties: false, properties: {} },
    annotations: { ...READ_ANNOTATIONS },
  },
  {
    name: 'bed/match',
    description:
      'Match authorized test environments against required devices, licenses, labels, and cases (09-2/09-4). The beds list reports capability. Use an existing booking only when its own_bookings entry is eligible.',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        need: NEED_SCHEMA,
        case_requirements: MATCH_CASE_REQUIREMENTS_SCHEMA,
      },
    },
    annotations: { ...READ_ANNOTATIONS },
  },
  {
    name: 'bed/register',
    description:
      'Register an environment (a jump host and the devices behind it) in the caller\'s name, after the foreign activity scan and the user\'s confirmation (11-2/11-4). `inventory` is written by the caller from what was read of the environment, in the shape its schema gives: every field of it is named there. An environment somebody else registered is not registered again under its name: a new environment takes a name of its own. Its owner registers it again under the same name to update its inventory; it stays his, and one set of devices keeps one name. The answer says whether on-device verification is possible for the environment (on_device_verification). When it is not and the Hub holds an installation kit, the answer carries one command (on_device_verification.install.command, also in the text): run it on the jump host and hand the last line of its output to bed/program; no administrator and no package from elsewhere is needed. The answer carries the same command when verification is possible and the program on the jump host was installed from another kit than the Hub holds now: running it installs the kit the Hub holds now, and the environment can be used meanwhile. Devices under test are written with every interface address they have, since the Hub compares them with what the device shows before a verification.',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['inventory'],
      properties: {
        inventory: INVENTORY_SCHEMA,
        rules_identity_sha256: { type: 'string' },
        foreign_activity: { type: 'array', items: { type: 'string' } },
        foreign_activity_confirmed: { type: 'boolean' },
        expected_devices: { type: 'object' },
        topology_diff_confirmed: { type: 'boolean' },
      },
    },
    annotations: { ...MUTATE_ANNOTATIONS },
    _meta: { [CONFIRMATION_ARGS_META]: ['foreign_activity_confirmed', 'topology_diff_confirmed'] },
  },
  {
    name: 'bed/program',
    description:
      "Hand in the receipt of an installation of the verification program on the jump host of an environment the caller registered. When the Hub holds an installation kit and an environment has no verification program, or has one installed from another kit than the Hub holds now, bed/register answers with one command (on_device_verification.install.command): run it on the jump host as the account that runs the test framework (no sudo; it installs into that account's own directories and leaves the framework as it is), then pass the last line of its output, which starts with RECEIPT, as `receipt` (the whole line as text, or the JSON object in it). The Hub reads the certificate of the program at that address, checks it against the receipt, registers the program and binds the environment to it with the inventory the environment is registered with: the inventory is not sent again and no administrator is needed. The answer says whether on-device verification is possible now and, if not, what is missing. An installation that did not end with a RECEIPT line of ok true is not handed in: read its output, correct what it names and run the command again.",
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['bed_id', 'receipt'],
      properties: {
        bed_id: { type: 'string', description: 'the environment, by the name it is registered under' },
        receipt: { description: 'the RECEIPT line the installation printed last, as text, or the JSON object in that line', anyOf: [{ type: 'string', maxLength: 4000 }, RECEIPT_SCHEMA] },
      },
    },
    annotations: { ...MUTATE_ANNOTATIONS, idempotentHint: true },
  },
  {
    name: 'bed/share',
    description: 'Grant or revoke access to an automation bed for a member user or team (14-1). target_id is the id or the name of the account or team; a name that is nobody\'s is refused, and a name that is both a member and a team asks which (write target_kind).',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['bed_id', 'target_id', 'op'],
      properties: {
        bed_id: { type: 'string' },
        target_kind: { type: 'string', enum: ['user', 'team'] },
        target_id: { type: 'string' },
        op: { type: 'string', enum: [...KNOWLEDGE_GRANT_ACTION] },
      },
    },
    annotations: { ...MUTATE_ANNOTATIONS, idempotentHint: true, openWorldHint: false },
  },
  {
    name: 'bed/acquire',
    description:
      'Acquire an idle authorized automation bed without timeout or queueing, blocking on capacity gaps unless partial compile confirmed (09-2/09-4). When the caller already holds the environment nothing is booked again: the booking he holds is handed back (already_held true, the same booking_id), whoever made it and by whatever route.',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['bed_id'],
      properties: {
        bed_id: { type: 'string' },
        booking_id: { type: 'string' },
        need: NEED_SCHEMA,
        case_requirements: CASE_REQUIREMENTS_SCHEMA,
        allow_partial_cases: { type: 'boolean' },
      },
    },
    annotations: { ...MUTATE_ANNOTATIONS },
    _meta: { [CONFIRMATION_ARGS_META]: ['allow_partial_cases'] },
  },
  {
    name: 'bed/release',
    description:
      "Release the caller's own booking of an environment; refused while a remote job still runs on it. When nobody holds a booking of the environment (it shows as free) but the caller still holds addresses of its network segments (an address is no booking), this lets those addresses go instead, refused in the same way while a remote job runs on them, and names them in released_addresses. Another member's booking or address is not released by this tool.",
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['bed_id'],
      properties: {
        bed_id: { type: 'string' },
        booking_id: { type: 'string' },
      },
    },
    annotations: { ...MUTATE_ANNOTATIONS, idempotentHint: true, openWorldHint: false },
  },
  {
    name: 'bed/force_release',
    description:
      'Force-release an occupied automation bed by an authorized caller after displaying holder and getting user confirmation (14-2). The confirmation counts only for what this same member was shown for this booking (who holds it, since when and for how long): a call that brings confirmed=true without that answers with it (confirmation_required true) and releases nothing. The call that only shows is not put to the person; confirmed is the person\'s decision (circle/confirmationArguments).',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['bed_id', 'reason', 'confirmed'],
      properties: {
        bed_id: { type: 'string' },
        devices: { type: 'array', items: { type: 'string' } },
        reason: { type: 'string', minLength: 1, maxLength: 500 },
        confirmed: { type: 'boolean' },
      },
    },
    annotations: { ...INTERACTIVE_DESTRUCTIVE_ANNOTATIONS },
    _meta: { [CONFIRMATION_ARGS_META]: ['confirmed'] },
  },
  {
    name: 'bed/unregister',
    description:
      "Unregister an environment the caller registered with bed/register (an administrator may, for any member's): it leaves the list and its name is no longer registered. For an environment registered by mistake, under a name that is no longer used, or that the member no longer has. Refused while the environment is booked: release it first. When the Hub had made a verification executor for the environment, that executor is disabled and taken back from everybody it was shared with, and the name stays reserved for the member who registered it: he may register it again, another member takes another name. Nothing on the devices or on the jump host is touched; a verification program installed there stays installed. To change the inventory of an environment that stays, do not unregister: register it again under the same name.",
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['bed_id', 'reason'],
      properties: {
        bed_id: { type: 'string', description: 'the environment, by the name it is registered under' },
        reason: { type: 'string', minLength: 1, maxLength: 500, description: "why it is unregistered, in the user's words; kept in the record of it" },
      },
    },
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
  },
  {
    name: 'bed/recheck',
    description:
      'Re-verify gateway rules identity, device IP/build changes, credentials, and reachability before compile (13-2/14-3). With no probe.devices, the Hub itself reads the devices under test of a member-registered environment that is bound to a verification program (the build and the interface addresses each shows), while the environment is free or booked by the caller. What differs is written into the registration, and the answer names every line that was not read and every address that was not written. Any other environment is compared only with what the call hands in.',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['bed_id'],
      properties: {
        bed_id: { type: 'string' },
        probe: { type: 'object' },
      },
    },
    // It rewrites the registration where the devices differ from it: no read-only tool.
    annotations: { ...MUTATE_ANNOTATIONS, idempotentHint: true, openWorldHint: false },
  },
  {
    name: 'bed/precheck',
    description:
      'Run strictly read-only structured pre-compile or pre-dispatch environment precheck (env-precheck-contract@1, 11-3). An item is fine only on a reading: one that could not be read (no way to read the devices, the read failed, or the call carries nothing to compare it with) is reported unknown and blocks readiness; it is never reported as normal or clean. What the member\'s Circle read travels in probe: jump_host, serial_reset_configured, bed_probe (target_build, free_ip_pool, executor_rules_match, expected_rules_identity_sha256, observed_rules_identity_sha256), workbook_probe, and extra_findings (the findings of another component for the items this one does not check: the ten items of the knowledge side, each with owner_component knowledge_flow). Such an item that was not handed in is reported as not checked here, and the check is not ready.',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['bed_id'],
      properties: {
        bed_id: { type: 'string' },
        probe: { type: 'object' },
      },
    },
    annotations: { ...READ_ANNOTATIONS },
  },
  {
    name: 'bed/repair',
    description: 'Execute explicit auto-remediation steps registered in AUTO_FIX_REGISTRY outside read-only bed/precheck.',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['bed_id'],
      properties: {
        bed_id: { type: 'string' },
        probe: { type: 'object' },
      },
    },
    annotations: { ...MUTATE_ANNOTATIONS },
  },
  {
    name: 'bed/clean',
    description:
      'Clear device residual configuration after explicit user confirmation, then re-read all devices (S11-7). Without confirmed it only lists what the devices hold. It clears only what the user was shown: the items in approved_items, or the list this member was last given for the environment; a call that only says confirmed clears nothing and answers with the list to show. When the devices cannot be read the answer is unknown and nothing is cleared. The call that only lists is not put to the person; confirmed and residual_cleanup_confirmed are the person\'s decision (circle/confirmationArguments).',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['bed_id'],
      properties: {
        bed_id: { type: 'string' },
        confirmed: { type: 'boolean' },
        residual_cleanup_confirmed: { type: 'boolean' },
        approved_items: { type: 'array', items: { type: 'string' }, description: 'The items the user was shown and agreed to have cleared, as listed by the earlier answer.' },
        probe: { type: 'object' },
      },
    },
    annotations: { ...INTERACTIVE_DESTRUCTIVE_ANNOTATIONS },
    _meta: { [CONFIRMATION_ARGS_META]: ['confirmed', 'residual_cleanup_confirmed'] },
  },
  {
    name: 'bed/onboarding_progress',
    description:
      "Read, save, or reset the calling member's own onboarding checkpoints for an environment name so an interrupted onboarding resumes cleanly (S11-10). One record per member and environment name: another member's record under the same name is neither read nor changed, and reset only starts the caller's own record over.",
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['bed_id', 'action'],
      properties: {
        bed_id: { type: 'string' },
        action: { type: 'string', enum: ['get', 'set', 'reset'] },
        current_step: { type: 'string' },
        completed_step: { type: 'string' },
        pending_steps: { type: 'array', items: { type: 'string' } },
        step_data: { type: 'object' },
      },
    },
    annotations: { ...MUTATE_ANNOTATIONS, idempotentHint: true, openWorldHint: false },
  },
  {
    name: 'bed/upgrade',
    description:
      "Install a build on the devices of a test environment through the version server (09-3, Step 15). The first call never installs: it answers how long the install takes and which devices it changes (confirmation_required true) and names the plan (plan). Putting the build that is to be tested on devices that do not have it is not the person's to decide: tell him how long it takes, then call again with plan set to what the answer named, and it installs; plan claims no confirmation of his. Switching between versions on an environment that runs several (multi_version_switch) is his to decide: it installs only on confirmed=true, which is the person's decision (circle/confirmationArguments), after he was told. Either way a call goes ahead only after this same member was given that answer for this environment and this install; one that brings confirmed or plan without it gets the answer and changes nothing. The tool is not marked to be put to the person at every call. A failed install says at which device and step it stopped, what state the devices are in, and whom to turn to.",
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['bed_id', 'target_build'],
      properties: {
        bed_id: { type: 'string' },
        target_build: { type: 'string' },
        confirmed: { type: 'boolean' },
        plan: { type: 'string' },
        multi_version_switch: { type: 'boolean' },
        require_confirmation: { type: 'boolean' },
      },
    },
    annotations: { ...INTERACTIVE_DESTRUCTIVE_ANNOTATIONS },
    _meta: { [CONFIRMATION_ARGS_META]: ['confirmed'] },
  },
] as const;

export type CallerTokenResolver = (token: string) => Promise<CallerIdentity | null> | CallerIdentity | null;

export interface AutomationServerDeps {
  store: AutomationPlatformStore;
  /** Server-verified caller resolved from the HTTP Bearer token (never trusted from args.caller). */
  caller?: CallerIdentity;
  /** The address of the Hub as the caller's client reached it, when a Hub hosts the component: what an installation command fetches from. */
  origin?: string;
  resolveCaller?: CallerTokenResolver;
  /** Per-token caller directory for synthetic tests or static deployments. */
  tokens?: Readonly<Record<string, CallerIdentity>>;
  /** Single token ONLY for unauthenticated tool-listing probes when no caller directory/resolver is configured. */
  token?: string;
  versionClient?: VersionServerClient;
  upgradeExecutor?: UpgradeExecutorHooks;
}

function mcpReply(result: PlatformToolResult) {
  if (!result.ok) {
    return {
      isError: true,
      content: [{ type: 'text' as const, text: result.text }],
      structuredContent: { ok: false, code: result.code, message: result.text, ...(result.data ?? {}) },
    };
  }
  const content = [{ type: 'text' as const, text: result.text }];
  const references = new Map<string, Set<string>>();
  const add = (ref: string, name: string) => {
    const names = references.get(ref) ?? new Set<string>();
    names.add(name);
    references.set(ref,names);
  };
  if (Array.isArray(result.data.verified_services))
    for (const row of result.data.verified_services) add(row.reference, row.name);
  if (Array.isArray(result.data.verified_bed_checks))
    for (const row of result.data.verified_bed_checks) for (const ref of row.references) add(ref, nameForPrecheckKey(row.key));
  if (references.size) content.push({ type: 'text', text: 'References\n' + [...references].map(
    ([ref,names]) => [...names].join(', ')+' '+ref).join('\n') });
  return {
    isError: false,
    content,
    structuredContent: { ok: true, ...result.data },
  };
}

function callerMatches(authenticated: CallerIdentity, claimed: CallerIdentity): boolean {
  if (claimed.user_id !== authenticated.user_id) return false;
  if (claimed.is_admin !== authenticated.is_admin) return false;
  const authTeams = [...authenticated.teams].sort();
  const claimedTeams = [...claimed.teams].sort();
  return authTeams.length === claimedTeams.length && authTeams.every((t, i) => t === claimedTeams[i]);
}

function bearerTokenOf(req: IncomingMessage): string | null {
  const header = req.headers.authorization;
  if (typeof header !== 'string') return null;
  const match = /^Bearer\s+(\S+)$/.exec(header.trim());
  return match ? match[1]! : null;
}

async function authenticateRequest(req: IncomingMessage, deps: AutomationServerDeps): Promise<{ caller: CallerIdentity | null; listingOnly: boolean } | null> {
  const token = bearerTokenOf(req);
  if (!token) return null;
  if (deps.resolveCaller) {
    const caller = await deps.resolveCaller(token);
    return caller ? { caller, listingOnly: false } : null;
  }
  if (deps.tokens && Object.hasOwn(deps.tokens, token)) return { caller: deps.tokens[token]!, listingOnly: false };
  if (!deps.resolveCaller && !deps.tokens && deps.token && token === deps.token) return { caller: null, listingOnly: true };
  return null;
}

const manifest = JSON.parse(readFileSync(new URL('./pack.json', import.meta.url), 'utf8')) as { id: string; version: string };

export function createAutomationPlatformMcpServer(deps: AutomationServerDeps, info = { name: manifest.id, version: manifest.version }): Server {
  const server = new Server(info, { capabilities: { tools: {} }, instructions: COMPONENT_INSTRUCTIONS });

  server.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools: AUTOMATION_PLATFORM_TOOL_DEFINITIONS.map((tool) => ({ ...tool })),
  }));

  server.setRequestHandler(CallToolRequestSchema, async (request) => {
    try {
      if (!deps.caller) {
        return mcpReply({ ok: false, code: 'permission_denied', text: formatCallErrorEnglish('permission_denied', 'The request has no valid access token') });
      }
      const caller = deps.caller;
      const name = request.params.name;
      const args = (request.params.arguments ?? {}) as Record<string, unknown>;
      if (args.caller !== undefined) {
        const claimed = CallerIdentitySchema.safeParse(args.caller);
        if (!claimed.success) {
          return mcpReply({ ok: false, code: 'invalid_parameters', text: formatCallErrorEnglish('invalid_parameters', '/caller does not have the fields of a caller') });
        }
        if (!callerMatches(caller, claimed.data)) {
          return mcpReply({ ok: false, code: 'permission_denied', text: formatCallErrorEnglish('permission_denied', '/caller is not the account of the access token, and a call is answered as the owner of its token'), data: { count: 0, beds: [] } });
        }
      }

      // Who holds an environment and whose it is are read from the Hub when a tool is asked for, never taken from what this process
      // remembers; when they cannot be read the answer below is unknown.
      await deps.store.refresh();

      if (name === 'bed/list') {
        return mcpReply(deps.store.listAnswer(caller));
      }

      if (name === 'bed/match') {
        const rawNeed =
          args.need !== undefined
            ? args.need
            : args.case_requirements !== undefined
              ? { case_requirements: args.case_requirements }
              : undefined;
        const needParsed = rawNeed === undefined ? { success: true as const, data: {} } : MatchNeedInputSchema.safeParse(rawNeed);
        // Without `need` the parsed value is { case_requirements }: its problems are named from the arguments' own root.
        if (!needParsed.success) return mcpReply(args.need !== undefined ? argumentRefusal('need', needParsed.error, rawNeed) : argumentRefusal('', needParsed.error, rawNeed));
        const combined = args.need !== undefined && args.case_requirements !== undefined
          ? MatchNeedInputSchema.safeParse({ ...(needParsed.data), case_requirements: args.case_requirements })
          : needParsed;
        if (!combined.success) return mcpReply(argumentRefusal('', combined.error, { case_requirements: args.case_requirements }));
        return mcpReply(await deps.store.matchAsync(caller, combined.data));
      }

      if (name === 'bed/register') {
        const inv = AutomationBedInventorySchema.safeParse(args.inventory);
        if (!inv.success) return mcpReply(argumentRefusal('inventory', inv.error, args.inventory));
        return mcpReply(
          await deps.store.registerAsync(caller, {
            inventory: inv.data,
            ...(typeof args.rules_identity_sha256 === 'string' ? { rules_identity_sha256: args.rules_identity_sha256 } : {}),
            ...(Array.isArray(args.foreign_activity) ? { foreign_activity: args.foreign_activity.filter((x): x is string => typeof x === 'string') } : {}),
            ...(typeof args.foreign_activity_confirmed === 'boolean' ? { foreign_activity_confirmed: args.foreign_activity_confirmed } : {}),
            ...(args.expected_devices !== null && typeof args.expected_devices === 'object' ? { expected_devices: args.expected_devices as Record<string, number> } : {}),
            ...(typeof args.topology_diff_confirmed === 'boolean' ? { topology_diff_confirmed: args.topology_diff_confirmed } : {}),
          }, deps.origin === undefined ? {} : { origin: deps.origin }),
        );
      }

      if (name === 'bed/program') {
        if (typeof args.bed_id !== 'string' || args.bed_id === '') return mcpReply({ ok: false, code: 'invalid_parameters', text: formatCallErrorEnglish('invalid_parameters', '/bed_id is required: the name with which the environment is registered') });
        // The line as printed ("RECEIPT {…}") or the object in it: either way it is parsed as the object.
        let receipt: unknown = args.receipt;
        if (typeof receipt === 'string') {
          const text = receipt.trim().replace(/^RECEIPT\s*/, '');
          try { receipt = JSON.parse(text); } catch { return mcpReply({ ok: false, code: 'invalid_parameters', text: formatCallErrorEnglish('invalid_parameters', '/receipt is not the RECEIPT line of the install command. After RECEIPT it has one JSON object', 'Fill in that line as it was printed') }); }
        }
        if (receipt !== null && typeof receipt === 'object' && (receipt as { ok?: unknown }).ok === false) {
          return mcpReply({ ok: false, code: 'invalid_parameters', text: formatCallErrorEnglish('invalid_parameters', '/receipt says that the install did not succeed (ok is false), so it registers nothing', 'Correct what the line with STOP in the output says, run the same command again, and fill in the new RECEIPT line') });
        }
        const parsed = ProgramReceiptSchema.safeParse(receipt);
        if (!parsed.success) return mcpReply(argumentRefusal('receipt', parsed.error, receipt));
        return mcpReply(await deps.store.programAsync(caller, { bed_id: args.bed_id, endpoint: parsed.data.endpoint, certificate_sha256: parsed.data.certificate_sha256 }));
      }

      if (name === 'bed/share') {
        const parsed = z.strictObject({ bed_id: z.string().min(1), target_kind: z.enum(['user', 'team']).optional(), target_id: z.string().min(1), op: KnowledgeGrantActionSchema }).safeParse({
          bed_id: args.bed_id,
          target_kind: args.target_kind,
          target_id: args.target_id,
          op: args.op,
        });
        if (!parsed.success) return mcpReply({ ok: false, code: 'invalid_parameters', text: formatCallErrorEnglish('invalid_parameters', 'bed/share needs bed_id, target_id (the id or the name of a user or of a team) and op. target_kind may be left out') });
        return mcpReply(await deps.store.shareAsync(caller, parsed.data));
      }

      if (name === 'bed/acquire') {
        if (typeof args.bed_id !== 'string' || args.bed_id === '') return mcpReply({ ok: false, code: 'invalid_parameters', text: formatCallErrorEnglish('invalid_parameters', '/bed_id is required') });
        const needParsed = args.need === undefined ? undefined : MatchNeedInputSchema.safeParse(args.need);
        if (needParsed && !needParsed.success) return mcpReply(argumentRefusal('need', needParsed.error, args.need));
        const reqsParsed = args.case_requirements === undefined ? undefined : z.array(CaseRequirementSpecSchema).safeParse(args.case_requirements);
        if (reqsParsed && !reqsParsed.success) return mcpReply(argumentRefusal('case_requirements', reqsParsed.error, args.case_requirements));
        return mcpReply(
          await deps.store.acquireAsync(caller, {
            bed_id: args.bed_id,
            ...(typeof args.booking_id === 'string' ? { booking_id: args.booking_id } : {}),
            ...(needParsed?.success ? { need: needParsed.data } : {}),
            ...(reqsParsed?.success ? { case_requirements: reqsParsed.data } : {}),
            ...(typeof args.allow_partial_cases === 'boolean' ? { allow_partial_cases: args.allow_partial_cases } : {}),
          }),
        );
      }

      if (name === 'bed/release') {
        if (typeof args.bed_id !== 'string' || args.bed_id === '') return mcpReply({ ok: false, code: 'invalid_parameters', text: formatCallErrorEnglish('invalid_parameters', '/bed_id is required') });
        return mcpReply(await deps.store.releaseAsync(caller, { bed_id: args.bed_id, ...(typeof args.booking_id === 'string' ? { booking_id: args.booking_id } : {}) }));
      }

      if (name === 'bed/force_release') {
        if (typeof args.bed_id !== 'string' || args.bed_id === '' || typeof args.reason !== 'string' || args.reason.trim() === '') {
          return mcpReply({ ok: false, code: 'invalid_parameters', text: formatCallErrorEnglish('invalid_parameters', '/bed_id is required, and /reason is required and not empty') });
        }
        return mcpReply(
          await deps.store.forceReleaseAsync(caller, {
            bed_id: args.bed_id,
            reason: args.reason,
            ...(typeof args.confirmed === 'boolean' ? { confirmed: args.confirmed } : {}),
            ...(Array.isArray(args.devices) ? { devices: args.devices.filter((x): x is string => typeof x === 'string') } : {}),
          }),
        );
      }

      if (name === 'bed/unregister') {
        const parsed = z.strictObject({ bed_id: z.string().min(1), reason: z.string().trim().min(1).max(500) }).safeParse({ bed_id: args.bed_id, reason: args.reason });
        if (!parsed.success) return mcpReply({ ok: false, code: 'invalid_parameters', text: formatCallErrorEnglish('invalid_parameters', '/bed_id is required, and /reason is required: why the environment is unregistered, in the words of the user, 1 to 500 characters') });
        return mcpReply(await deps.store.unregisterAsync(caller, parsed.data));
      }

      if (name === 'bed/recheck') {
        if (typeof args.bed_id !== 'string' || args.bed_id === '') return mcpReply({ ok: false, code: 'invalid_parameters', text: formatCallErrorEnglish('invalid_parameters', '/bed_id is required') });
        return mcpReply(await deps.store.recheckAsync(caller, { bed_id: args.bed_id, ...(args.probe !== null && typeof args.probe === 'object' ? { probe: args.probe as RecheckProbeSnapshot } : {}) }));
      }

      if (name === 'bed/precheck') {
        if (typeof args.bed_id !== 'string' || args.bed_id === '') return mcpReply({ ok: false, code: 'invalid_parameters', text: formatCallErrorEnglish('invalid_parameters', '/bed_id is required') });
        return mcpReply(await deps.store.precheck(caller, { bed_id: args.bed_id, ...(args.probe !== null && typeof args.probe === 'object' ? { probe: args.probe as PrecheckProbeInput } : {}) }));
      }

      if (name === 'bed/repair') {
        if (typeof args.bed_id !== 'string' || args.bed_id === '') return mcpReply({ ok: false, code: 'invalid_parameters', text: formatCallErrorEnglish('invalid_parameters', '/bed_id is required') });
        return mcpReply(await deps.store.repair(caller, { bed_id: args.bed_id, ...(args.probe !== null && typeof args.probe === 'object' ? { probe: args.probe as PrecheckProbeInput } : {}) }));
      }

      if (name === 'bed/clean') {
        if (typeof args.bed_id !== 'string' || args.bed_id === '') return mcpReply({ ok: false, code: 'invalid_parameters', text: formatCallErrorEnglish('invalid_parameters', '/bed_id is required') });
        return mcpReply(
          await deps.store.clean(caller, {
            bed_id: args.bed_id,
            ...(typeof args.confirmed === 'boolean' ? { confirmed: args.confirmed } : {}),
            ...(typeof args.residual_cleanup_confirmed === 'boolean' ? { residual_cleanup_confirmed: args.residual_cleanup_confirmed } : {}),
            ...(Array.isArray(args.approved_items) ? { approved_items: args.approved_items.filter((x): x is string => typeof x === 'string') } : {}),
            ...(args.probe !== null && typeof args.probe === 'object' ? { probe: args.probe as PrecheckProbeInput } : {}),
          }),
        );
      }

      if (name === 'bed/onboarding_progress') {
        if (typeof args.bed_id !== 'string' || args.bed_id === '' || (args.action !== 'get' && args.action !== 'set' && args.action !== 'reset')) {
          return mcpReply({ ok: false, code: 'invalid_parameters', text: formatCallErrorEnglish('invalid_parameters', '/bed_id is required, and /action must be "get", "set" or "reset"') });
        }
        return mcpReply(
          await deps.store.onboardingProgress(caller, {
            bed_id: args.bed_id,
            action: args.action,
            ...(typeof args.current_step === 'string' ? { current_step: args.current_step } : {}),
            ...(typeof args.completed_step === 'string' ? { completed_step: args.completed_step } : {}),
            ...(Array.isArray(args.pending_steps) ? { pending_steps: args.pending_steps.filter((x): x is string => typeof x === 'string') } : {}),
            ...(args.step_data !== null && typeof args.step_data === 'object' && !Array.isArray(args.step_data) ? { step_data: args.step_data as Record<string, unknown> } : {}),
          }),
        );
      }

      if (name === 'bed/upgrade') {
        if (typeof args.bed_id !== 'string' || args.bed_id === '' || typeof args.target_build !== 'string' || args.target_build === '') {
          return mcpReply({ ok: false, code: 'invalid_parameters', text: formatCallErrorEnglish('invalid_parameters', '/bed_id and /target_build are required') });
        }
        if (!deps.versionClient || !deps.upgradeExecutor) {
          return mcpReply({ ok: false, code: 'temporarily_unavailable', text: formatCallErrorEnglish('temporarily_unavailable', 'This component has no version server and no way to install a build', 'An administrator connects a version server to it') });
        }
        const upgraded = await deps.store.upgrade(caller, {
          bed_id: args.bed_id,
          target_build: args.target_build,
          ...(typeof args.confirmed === 'boolean' ? { confirmed: args.confirmed } : {}),
          ...(typeof args.plan === 'string' ? { plan: args.plan } : {}),
          ...(typeof args.multi_version_switch === 'boolean' ? { multi_version_switch: args.multi_version_switch } : {}),
          ...(typeof args.require_confirmation === 'boolean' ? { require_confirmation: args.require_confirmation } : {}),
          versionClient: deps.versionClient,
          executor: deps.upgradeExecutor,
        });
        return mcpReply(upgraded);
      }

      return mcpReply({ ok: false, code: 'invalid_parameters', text: formatCallErrorEnglish('invalid_parameters', `There is no tool ${quoted(name)}`, 'Call one of the tools of tools/list') });
    } catch (error) {
      const errorType = error instanceof Error && error.name ? error.name : 'ToolError';
      return mcpReply({
        ok: false,
        code: 'temporarily_unavailable',
        text: formatCallErrorEnglish('temporarily_unavailable', `The tool stopped with ${errorType}. The state of the environment is not known`),
      });
    }
  });

  return server;
}

async function readBodyBytes(req: IncomingMessage): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
  return Buffer.concat(chunks);
}

function writeJson(res: ServerResponse, status: number, body: unknown): void {
  const bytes = Buffer.from(JSON.stringify(body), 'utf8');
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'content-length': bytes.byteLength });
  res.end(bytes);
}

export function createAutomationPlatformHttpHandler(options: AutomationServerDeps & { hostLabel?: string }) {
  return async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    const parsedUrl = new URL(req.url ?? '/', options.hostLabel ?? 'http://127.0.0.1');
    const path = parsedUrl.pathname;

    const auth = await authenticateRequest(req, options);
    if (auth === null) {
      writeJson(res, 401, { code: 401, message: 'unauthorized' });
      return;
    }

    if (path === '/mcp') {
      if (req.method !== 'POST') {
        res.writeHead(405, { Allow: 'POST' }).end();
        return;
      }
      const bodyBytes = await readBodyBytes(req);
      let parsedBody: unknown;
      try {
        parsedBody = JSON.parse(bodyBytes.toString('utf8'));
      } catch {
        writeJson(res, 400, { jsonrpc: '2.0', error: { code: -32700, message: 'Parse error' }, id: null });
        return;
      }
      const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
      const server = createAutomationPlatformMcpServer({ ...options, ...(auth.caller ? { caller: auth.caller } : {}) });
      await server.connect(transport);
      try {
        const headers = new Headers();
        for (const [k, v] of Object.entries(req.headers)) {
          if (typeof v === 'string') headers.set(k, v);
          else if (Array.isArray(v)) headers.set(k, v.join(', '));
        }
        const webReq = new Request(parsedUrl.toString(), { method: 'POST', headers, body: bodyBytes.toString('utf8') });
        const webRes = await transport.handleRequest(webReq, { parsedBody });
        const replyBytes = Buffer.from(await webRes.arrayBuffer());
        res.writeHead(webRes.status, {
          'content-type': webRes.headers.get('content-type') ?? 'application/json',
          'content-length': replyBytes.byteLength,
        });
        res.end(replyBytes);
      } finally {
        await transport.close();
        await server.close();
      }
      return;
    }

    if (req.method !== 'GET') {
      res.writeHead(405, { Allow: 'GET' }).end();
      return;
    }

    if (!auth.caller) {
      writeJson(res, 401, { code: 401, message: 'unauthorized' });
      return;
    }
    const authenticatedCaller = auth.caller;

    const detailMatch = /^\/automation\/beds\/([A-Za-z0-9_.-]+)$/.exec(path);
    if (path !== '/automation/beds' && detailMatch === null) {
      writeJson(res, 404, { code: 404, message: 'not_found' });
      return;
    }
    // What the Hub's leases say of who holds an environment is read for this request, not taken from what the process remembers.
    try {
      await options.store.refresh();
    } catch {
      writeJson(res, 503, { code: 503, message: 'unavailable' });
      return;
    }

    if (path === '/automation/beds') {
      writeJson(res, 200, { code: 0, message: 'ok', data: { beds: options.store.list(authenticatedCaller) } });
      return;
    }

    if (detailMatch !== null) {
      const found = options.store.getRaw(decodeURIComponent(detailMatch[1]!));
      if (found === null) {
        writeJson(res, 404, { code: 404, message: 'not_found' });
        return;
      }
      if (!options.store.isAuthorized(found, authenticatedCaller)) {
        writeJson(res, 403, { code: 403, message: 'forbidden' });
        return;
      }
      writeJson(res, 200, {
        code: 0,
        message: 'ok',
        data: {
          bed_id: found.inventory.bed_id,
          owner: found.owner.display_name,
          visibility: found.visibility,
          devices: found.inventory.devices,
          capabilities: found.inventory.capabilities,
          occupancy: found.occupancy,
        },
      });
      return;
    }

    writeJson(res, 404, { code: 404, message: 'not_found' });
  };
}

export interface RunningAutomationServer {
  origin: string;
  mcpUrl: string;
  server: HttpServer;
  close(): Promise<void>;
}

export async function startAutomationPlatformHttp(options: AutomationServerDeps & { host?: string; port?: number }): Promise<RunningAutomationServer> {
  const host = options.host ?? '127.0.0.1';
  const server = createServer(createAutomationPlatformHttpHandler(options));
  await new Promise<void>((resolveReady, rejectReady) => {
    server.once('error', rejectReady);
    server.listen(options.port ?? 0, host, () => resolveReady());
  });
  const addr = server.address();
  if (addr === null || typeof addr === 'string') throw new Error('Expected TCP address');
  const origin = `http://${host}:${addr.port}`;
  return {
    origin,
    mcpUrl: `${origin}/mcp`,
    server,
    close: () => new Promise<void>((resolveClose) => server.close(() => resolveClose())),
  };
}

export async function connectAutomationPlatformMcpClient(options: { mcpUrl: string; token: string; clientName?: string }) {
  const transport = new StreamableHTTPClientTransport(new URL(options.mcpUrl), {
    requestInit: { headers: { authorization: `Bearer ${options.token}` } },
  });
  const client = new Client({ name: options.clientName ?? 'automation-platform-client', version: '1.0.0' });
  await client.connect(transport);
  return {
    listTools: () => client.listTools(),
    call: (name: string, args: Record<string, unknown> = {}) => client.callTool({ name, arguments: args }),
    close: () => client.close(),
  };
}
