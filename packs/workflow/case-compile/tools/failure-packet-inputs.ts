// Gathers what failure-packet@1 is made from, for one case in one round: its device returns (the runner log and the device sessions), the
// plan that ran, and the entries of the command tree the run locked for the commands of that plan. Reads only under the work folder, and
// checks the packet against the files on disk before it is handed out: a packet that does not hold is not attached.
import { readFileSync } from 'node:fs';
import { readFile, readdir } from 'node:fs/promises';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';
import { buildFailurePacket, COMMAND_ENTRIES_MAX, packetProblems, renderFailurePacket, type FailurePacket, type PacketFile, type PacketRejection, type PacketRound } from '../functions/failure-packet.ts';
import { commandPath, nodeBlock, type BriefKnowledge } from '../functions/authoring-brief.ts';
import { parsePriorPlanSnapshot, type PriorPlanSnapshot, type PriorRoundRecord } from '../functions/rework-history.ts';
import { isRecord } from '../functions/text.ts';

export interface FailurePacketBuilt { packet: FailurePacket; rendered: string; file: string }
export const packetFileOf = (outPath: string): string => join(dirname(outPath), basename(outPath, '.json') + '.packet.json');

export async function makeFailurePacket(params: { cwd: string; returnsHint: string; outPath: string; caseIds: ReadonlySet<string>; round: number; pack: string; knowledge: BriefKnowledge | null; priorRounds?: readonly PriorRoundRecord[]; extraCommands?: readonly string[] }): Promise<FailurePacketBuilt | { skipped: string }> {
  const root = resolve(params.cwd), inside = (path: string): string | null => { const at = resolve(root, path); return at === root || at.startsWith(root + sep) ? at : null; };
  const text = async (path: string): Promise<string | null> => { const at = inside(path); return at === null ? null : readFile(at, 'utf8').catch(() => null); };
  // The returns of the round: the folder that holds index.json, at or above what the task names.
  let returns: string | null = null, index: Record<string, unknown> | null = null;
  for (let at = params.returnsHint, depth = 0; depth < 6 && at !== '.' && at !== ''; at = dirname(at), depth++) {
    const raw = await text(join(at, 'index.json'));
    if (raw === null) continue;
    try { const value: unknown = JSON.parse(raw); if (isRecord(value) && Array.isArray(value.jobs)) { returns = at; index = value; break; } } catch { }
  }
  if (returns === null || index === null) return { skipped: 'no index.json of device returns at or above ' + params.returnsHint };
  let job: Record<string, unknown> | null = null, row: Record<string, unknown> | null = null;
  for (const candidate of (index.jobs as unknown[]).filter(isRecord).reverse()) {
    const found = Array.isArray(candidate.rows) ? candidate.rows.filter(isRecord).find((r) => params.caseIds.has(String(r.item))) : undefined;
    if (found) { job = candidate; row = found; break; }
  }
  if (job === null || row === null) return { skipped: 'the device returns in ' + returns + ' have no row for this case' };
  const piece = async (name: unknown): Promise<PacketFile | null> => { if (typeof name !== 'string' || name === '') return null; const file = join(returns!, name), body = await text(file); return body === null ? null : { file, text: body }; };
  const log = await piece(row.log), sessions: PacketFile[] = [];
  for (const name of isRecord(row.sessions) ? Object.values(row.sessions) : []) { const s = await piece(name); if (s) sessions.push(s); }
  // The plan that ran: cases/<k>/ready/<index>.json, where <index> is the name of the analysis this task asks for.
  let plan: { file: string; text: string; summary: string } | null = null, snapshot: PriorPlanSnapshot | null = null;
  const planName = basename(params.outPath, '.json') + '.json';
  for (const k of await readdir(join(root, 'cases')).catch(() => [] as string[])) {
    const file = join('cases', k, 'ready', planName), body = await text(file);
    if (body === null) continue;
    try { snapshot = parsePriorPlanSnapshot(JSON.parse(body), params.caseIds, 'the plan that ran'); plan = { file, text: body, summary: snapshot.text }; break; } catch { }
  }
  const rejections = (key: 'syntax_rejected' | 'execution_refused'): PacketRejection[] => (Array.isArray(row![key]) ? (row![key] as unknown[]).filter(isRecord) : []).filter((r) => typeof r.command === 'string' && r.command.trim() !== '')
    .map((r) => ({ kind: 'verdict' as const, source: key, ...(typeof r.session === 'string' ? { session: r.session } : {}), command: String(r.command).trim(), ...(Array.isArray(r.reply) ? { reply: r.reply.filter((l): l is string => typeof l === 'string') } : {}) }));
  const rejected = [...rejections('syntax_rejected'), ...rejections('execution_refused')];
  // Commands: what the device rejected first, then what the plan sends, each once by its place in the locked tree.
  const commands: Array<{ command: string; path: string | null; text: string }> = [], seen = new Set<string>();
  const wanted = [...rejected.map((r) => ({ command: r.command, must: true })), ...(params.extraCommands ?? []).map((command) => ({ command, must: true })), ...(snapshot?.blocks ?? []).map((b) => ({ command: b.commandText ?? '', must: false }))];
  let more = 0;
  for (const want of wanted) {
    if (!want.command.trim() || params.knowledge === null) continue;
    const path = commandPath(params.knowledge, want.command), node = path === null ? undefined : params.knowledge.nodes.get(path);
    if (path === null || node === undefined) { if (want.must) commands.push({ command: want.command, path: null, text: '' }); continue; }
    if (seen.has(path)) continue;
    seen.add(path);
    if (commands.filter((c) => c.path !== null).length >= COMMAND_ENTRIES_MAX) { more++; continue; }
    commands.push({ command: want.command, path, text: nodeBlock(node).join('\n') });
  }
  const rows = Array.isArray(job.rows) ? job.rows.filter(isRecord) : [];
  const rounds: PacketRound[] = (params.priorRounds ?? []).map((r) => ({ round: r.round, verdict: r.deviceEvidence?.verdict ?? 'no device verdict on record', ...(r.attribution ? { analysis: { kind: 'unconfirmed' as const, judged: r.attribution.judged, remedy: r.attribution.remedy } } : {}) }));
  const packet = buildFailurePacket({
    pack: params.pack, autoid: String(row.item), round: params.round, verificationRun: String(job.verification_run ?? index.run ?? ''), job: String(job.job ?? ''), verdict: String(row.verdict ?? ''),
    log, sessions, rejected, plan, commands, batch: rows.length > 1 ? { of: rows.length - 1, failed: rows.filter((r) => r !== row && r.verdict !== 'pass').length } : null, rounds,
  });
  if (more > 0) packet.omitted.push({ file: plan?.file ?? 'the plan that ran', lines: '-', why: more + ' more commands of the plan have no entry here: the ' + COMMAND_ENTRIES_MAX + ' given are the rejected ones and the first of the plan' });
  const problems = packetProblems(packet, (file) => { const at = inside(file); if (at === null) return null; try { return readFileSync(at, 'utf8'); } catch { return null; } });
  if (problems.length) return { skipped: problems.join('; ') };
  return { packet, rendered: renderFailurePacket(packet), file: relative(root, resolve(root, packetFileOf(params.outPath))) };
}
