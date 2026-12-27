// The ports runs-packs provides (hub/ports.ts) over the registry: PacksPort (packs and the active product lines),
// WorkflowStore (what a run needs of a workflow pack) and PackCatalogPort (the console listing). Absent, unassigned,
// withdrawn and unknown give the same null or empty answer; the account is re-read on every call.
import type { LocalToolsSummary, PackSummary } from '../../../contracts/src/run.ts';
import type { CallAuthority, LoadedWorkflow, PackCatalogPort, PackHandle, PackListing, PacksPort, ProductHandle, WorkflowAbsence, WorkflowStore } from '../../ports.ts';
import {IntegrityError,withReadScope} from '../../records/api.ts';
import type { Principal } from '../../records/api.ts';
import type { ActiveProduct, PackRegistry } from './registry.ts';
import type { PackDeclarations, PackVersionInfo, WorkflowDeclarations } from './types.ts';
import { parsePackRef } from './versions.ts';
import { PACK_ENGLISH } from '../../../contracts/src/sentences.ts';
import { dispatchCountOf, repetitionSummary } from '../engine/repetition.ts';

/**
 * Product lines a workflow binds (W03 R[5]): the one its product.id names, else every active product pack whose catalogs
 * include every catalog the workflow requires (workflow.product.catalogs and knowledge.json); none when it names no product
 * and requires no catalog.
 */
export function boundProducts(declarations: WorkflowDeclarations, active: readonly ActiveProduct[]): ActiveProduct[] {
  const id = declarations.workflow.product.id;
  if (id !== undefined) return active.filter((a) => a.product.id === id);
  const required = new Set([...declarations.workflow.product.catalogs, ...(declarations.knowledge?.requires ?? []).map((r) => r.catalog)]);
  // A workflow that names no product and requires no catalog serves no product line: it is not bound to every active one,
  // which would also let anyone assigned it read the knowledge of every product (readableProducts).
  if (required.size === 0) return [];
  return active.filter((a) => {
    const offered = new Set(a.product.catalogs.map((c) => c.id));
    return [...required].every((catalog) => offered.has(catalog));
  });
}

/**
 * The client-installable tools of one pack version, or null when it ships none (script-distribution, step 2): every tools/
 * file of the manifest plus the install command pinned to this id@version and digest. The command carries no token; the
 * client supplies its own credentials when it downloads from /local-tools.
 */
export function localToolsOf(info: Pick<PackVersionInfo, 'id' | 'version' | 'digest' | 'manifest'>): LocalToolsSummary | null {
  const files = info.manifest.files.filter((file) => file.path.startsWith('tools/')).map((file) => ({ path: file.path, sha256: file.sha256, size: file.size }));
  if (files.length === 0) return null;
  return {
    count: files.length,
    files,
    install: `circle-hub local-tools install ${info.id}@${info.version} --digest ${info.digest} --into <目录>`,
  };
}

/** The list_task_packs entry of a workflow version. */
export function packSummary(info: Pick<PackVersionInfo, 'id' | 'version' | 'kind' | 'title' | 'description' | 'digest' | 'manifest' | 'space'>, declarations: WorkflowDeclarations, bound: readonly ActiveProduct[]): PackSummary {
  const names: string[] = [];
  for (const b of bound) for (const name of b.product.names) if (!names.includes(name)) names.push(name);
  const tools = localToolsOf(info);
  return {
    ...(info.space?{space:info.space}:{}),
    pack: `${info.id}@${info.version}`,
    id: info.id,
    version: info.version,
    kind: info.kind,
    title: info.title,
    description: info.description,
    digest: info.digest,
    products: names,
    inputs: declarations.workflow.inputs.map((i) => ({ slot: i.slot, role: i.role, description: i.description, accepts: [...i.accepts], required: i.required, many: i.many, ...(i.default_from_predecessor?{default_from_predecessor:{...i.default_from_predecessor}}:{}), ...(i.from_runs?{from_runs:{...i.from_runs}}:{}), ...(i.index_default?{index_default:structuredClone(i.index_default)}:{}) })),
    parameters: declarations.workflow.parameters.map((p) => ({ name: p.name, description: p.description, required: p.required, ...(p.schema !== undefined ? { schema: p.schema } : {}) })),
    requirements: declarations.requirements.requirements.map((r) => ({
      // V07 R[5]: the policy in force, from the same projection start_run freezes into the run record.
      repetition: repetitionSummary({
        workClass: declarations.workflow.work_class,
        layers: r.layers,
        declared: r.repetition,
        dispatchCount: dispatchCountOf(declarations.requirements.effects ?? [], r.key),
        fresh_context: r.repetition?.fresh_context,
        baseline_first: r.repetition?.baseline_first,
        window_seconds: r.repetition?.window_seconds,
      }),
      key: r.key,
      name: r.name,
      description: r.description,
      layers: [...r.layers],
      done_rule: r.done_rule,
      accepted_producer: r.accepted_producer,
      rules: r.checks.flatMap(id=>{const c=declarations.checks.checks.find(check=>check.id===id);return c ? [c.interpreter ?? `${info.id}.${c.id}@${info.version}`] : [];}),
      run_interpreters: r.run_table ? (declarations.ledger?.shapes.filter(row=>row.requirement===r.key).map(row=>row.interpreter) ?? []) : [],
      // The most rounds any repair row of the requirement allows (W02 F[7]); 0 without repair rows.
      repair_rounds: Math.max(0, ...r.error_handling.map((row) => row.max_rounds ?? 0)),
    })),
    ...((declarations.workflow.context ?? []).length > 0 ? { run_context: { parts: [...declarations.workflow.context!], ...(declarations.workflow.leases ? { lease_prefix: declarations.workflow.leases.prefix } : {}) } } : {}),
    ...(tools !== null ? { local_tools: tools } : {}),
    ...(info.manifest.engines !== undefined ? { engines: structuredClone(info.manifest.engines) } : {}),
  };
}

async function productHandle(registry: PackRegistry, active: ActiveProduct): Promise<ProductHandle | null> {
  const opened = await registry.open(active.info.digest);
  if (opened === null) return null;
  return { ...opened.handle, kind: 'product', product: structuredClone(active.product) };
}

/** Whether this version of a skill is the installed one, by its installation record. Its files are checked where it is opened to be used. */
async function isInstalled(registry: PackRegistry, info: Pick<PackVersionInfo, 'id' | 'digest'>): Promise<boolean> {
  return (await registry.installedVersions([info.id])).some((pinned) => pinned.digest === info.digest);
}

export function createPacksPort(registry: PackRegistry): PacksPort {
  return {
    async pack(ref: string): Promise<PackHandle | null> {
      const info = await registry.resolve(ref);
      if (info === null) return null;
      if(info.kind==='skill'&&!(await isInstalled(registry,info)))return null;
      if (info.kind === 'product' && !(await registry.isActive(info.id))) return null;
      return (await registry.open(info.digest))?.handle ?? null;
    },
    async packByDigest(digest: string): Promise<PackHandle | null> {
      const opened = await registry.open(digest);
      if (opened === null) return null;
      return opened.info.withdrawn ? { ...opened.handle, withdrawn: true } : opened.handle;
    },
    // Several active product packs claiming one name or line id is a state the registry refuses; should one slip past it,
    // the lookup answers null (and the registry reports it to the admin log) instead of picking one.
    async productByName(name: string): Promise<ProductHandle | null> {
      const hit = await registry.productNamed(name);
      return hit === null ? null : productHandle(registry, hit);
    },
    async productById(id: string): Promise<ProductHandle | null> {
      const hit = await registry.productWithId(id);
      return hit === null ? null : productHandle(registry, hit);
    },
    async products(): Promise<ProductHandle[]> {
      const handles = await Promise.all((await registry.activeProducts()).map((a) => productHandle(registry, a)));
      return handles.filter((h): h is ProductHandle => h !== null);
    },
    readableProducts(user: Principal): Promise<ReadonlySet<string>> {
     return withReadScope(async():Promise<ReadonlySet<string>>=>{
      const account = await registry.account(user);
      if (account === null) return new Set();
      const active = await registry.activeProducts();
      if (account.role === 'admin') return new Set(active.map((a) => a.product.id));
      const out = new Set<string>();
      for (const info of await Promise.all((await registry.packsFor(account.id)).map((id) => registry.latestVersion(id)))) {
        if (info === null || info.kind !== 'workflow') continue;
        const raw = await declarationsOrNull(registry, info.digest);
        if (raw === null) continue;
        const declarations=raw?.kind==='skill'?raw.method:raw;
        if (declarations?.kind !== 'workflow') continue;
        for (const bound of boundProducts(declarations, active)) out.add(bound.product.id);
      }
      return out;
     });
    },
  };
}

/**
 * The declarations of a published version, or null for one published before model 97 that no longer parses (the registry names it
 * and tells the admin log): a listing goes on without that pack, and `start_run` on it gives the named refusal.
 */
async function declarationsOrNull(registry: PackRegistry, digest: string) {
  try { return await registry.declarations(digest); } catch (error) {
    if (error instanceof IntegrityError && error.detail.pack_out_of_date === true) return null;
    throw error;
  }
}

/** A version that an account may use, and what it declares to run: null for a skill that declares nothing to run. */
interface ListedVersion { info: PackVersionInfo; method: WorkflowDeclarations | null }
export type ListedName = Pick<PackVersionInfo, 'space' | 'id' | 'version' | 'kind' | 'title'>;

const methodOf = (declarations: PackDeclarations | null): WorkflowDeclarations | null =>
  declarations?.kind === 'skill' ? declarations.method : declarations?.kind === 'workflow' ? declarations : null;

const has = (info: PackVersionInfo, path: string): boolean => info.manifest.files.some((file) => file.path === path);
/** Whether a version declares something to run: its manifest says so, and no file of it is read for that. */
const declaresMethod = (info: PackVersionInfo): boolean => info.kind === 'workflow' || has(info, 'workflow.json');

function once<T>(load: () => Promise<T>): () => Promise<T> {
  let value: Promise<T> | undefined;
  return () => (value ??= load());
}

export function createWorkflowStore(registry: PackRegistry): WorkflowStore & { names(user: Principal): Promise<ListedName[]> } {
  /** The team versions the account may use, of every pack or of one id. Both are found the same way, so one pack has the entry the whole list has. */
  const teamVersions = async (account: Principal, pack?: string): Promise<ListedVersion[]> => {
    const only = pack === undefined ? undefined : [pack];
    const installed = await registry.installedVersions(only);
    const ids = [...new Set([...(await registry.packsFor(account.id, only)), ...installed.map((info) => info.id)])];
    const out: ListedVersion[] = [];
    for (const info of await Promise.all(ids.map(async (id) => installed.find((pinned) => pinned.id === id) ?? await registry.latestVersion(id)))) {
      if (info === null || info.kind !== 'workflow' && info.kind !== 'skill') continue;
      // The declarations are read once in a process: for what they declare to run, and with them the registry learns the English of the texts.
      if (!declaresMethod(info) && !has(info, PACK_ENGLISH)) { out.push({ info, method: null }); continue; }
      const declarations = await declarationsOrNull(registry, info.digest);
      if (declarations === null) continue;
      const method = methodOf(declarations);
      if (method !== null || info.kind === 'skill') out.push({ info, method });
    }
    return out;
  };
  /** The newest version in use of each personal pack the account may use, its own and those it was granted. */
  const personalVersions = async (account: Principal, pack?: string): Promise<PackVersionInfo[]> => {
    const seen = new Set<string>();
    return (await registry.personal?.list(account, pack) ?? []).filter((info) => {
      const key = info.owner + '/' + info.id;
      if (info.withdrawn || seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  };
  const load = async (info: PackVersionInfo): Promise<LoadedWorkflow | null> => {
    if (info.kind !== 'workflow' && info.kind !== 'skill') return null;
    const opened = info.space&&info.space!=='team'?await registry.personal?.open(info.space,info.digest):await registry.open(info.digest);
    if (opened == null) return null;
    const method=opened.declarations.kind==='skill'?opened.declarations.method:opened.declarations;
    if(method?.kind!=='workflow')return null;
    // Copies: the declarations are shared by every caller of this version.
    const d = structuredClone(method);
    return {
      pack: {...opened.handle,...(!info.space&&await registry.personal?.transferred(info.digest)?{team_shared:true as const}:{})},
      owner: info.owner,
      manifest: structuredClone(info.manifest),
      workflow: d.workflow,
      requirements: d.requirements.requirements,
      effects: d.requirements.effects ?? [],
      checks: d.checks.checks,
      slots: d.slots,
      knowledge: d.knowledge,
      ledger: d.ledger,
      instructions: d.instructions,
      instructionsDigest: d.instructionsDigest,
      readJson: opened.readJson,
    };
  };
  return {
    forUser(user: Principal, ref: string, space?:string, authority?: CallAuthority): Promise<LoadedWorkflow | null> {
     return withReadScope(async()=>{
      if(space&&space!=='team'){const info=await registry.personal?.resolve(user,space,ref);return info?load(info):null;}
      const account = await registry.account(user);
      const parsed = parsePackRef(ref);
      if (account === null || parsed === null) return null;
      // A narrow authority names one workflow pack the call may use without the assignment; every other rule below is the same.
      const assigned = await registry.canUse(account.id, parsed.id);
      if (!assigned && authority?.pack !== parsed.id) return null;
      const info = await registry.resolve(ref);
      if (info === null || (!assigned && info.kind !== 'workflow')) return null;
      return info.kind==='skill'&&!(await isInstalled(registry,info)) ? null : load(info);
     });
    },
    async skillForTools(user: Principal, ref: string) {
      const account = await registry.account(user);
      const parsed = parsePackRef(ref);
      if (account === null || parsed?.version == null || !(await registry.canUse(account.id, parsed.id))) return null;
      const info = await registry.resolve(ref);
      if (info === null || info.kind !== 'skill' || !(await isInstalled(registry, info))) return null;
      const opened = await registry.open(info.digest);
      return opened === null ? null : { pack: opened.handle, manifest: structuredClone(info.manifest) };
    },
    async absence(user: Principal, ref: string, space?:string): Promise<WorkflowAbsence | null> {
      if(space&&space!=='team'){const parsed=parsePackRef(ref);if(!parsed||!await registry.personal?.mayUse(user,space,parsed.id))return 'unassigned';const rows=await registry.personal!.versions(space,parsed.id);const hit=rows.find(v=>!parsed.version||v.version===parsed.version);return !hit?'unknown':hit.withdrawn?'withdrawn':null;}
      return withReadScope(async():Promise<WorkflowAbsence | null>=>{
       const account = await registry.account(user);
       if (account === null) return 'disabled';
       const parsed = parsePackRef(ref);
       if (parsed === null) return 'unknown';
       // Only the current published version of a team pack exists; explicit historical revocations stay `withdrawn` for read-only audit compatibility.
       const current = await registry.latestVersion(parsed.id);
       if (current === null || (parsed.version !== null && current.version !== parsed.version)) {
         const probe = parsed.version === null ? parsed.id : ref;
         return (await registry.hasRevoked?.(probe)) ? 'withdrawn' : 'unknown';
       }
       if (current.kind==='skill'&&!(await isInstalled(registry,current))) return 'uninstalled';
       if (!(await registry.canUse(account.id, parsed.id))) return 'unassigned';
       return null;
      });
    },
    async publicationOf(digest: string,space?:string): Promise<string | null> {return (space&&space!=='team'?await registry.personal?.byDigest(space,digest):await registry.byDigest(digest))?.record??null;},
    async ownerOf(digest: string,space?:string): Promise<string | null> {
      return (space&&space!=='team'?await registry.personal?.byDigest(space,digest):await registry.byDigest(digest))?.owner ?? null;
    },
    async byDigest(digest: string,space?:string): Promise<LoadedWorkflow | null> {
      const info = (space&&space!=='team'?await registry.personal?.byDigest(space,digest):await registry.byDigest(digest))??null;
      return info === null ? null : load(info);
    },
    summaries(user: Principal, pack?: string): Promise<PackSummary[]> {
     return withReadScope(async()=>{
      const account = await registry.account(user);
      if (account === null) return [];
      const active = once(() => registry.activeProducts());
      // A personal pack is told of the product lines its reader may read, no others.
      const readable = once(async () => { const ids = await createPacksPort(registry).readableProducts(account); return (await active()).filter((product) => ids.has(product.product.id)); });
      const entry = async ({ info, method }: ListedVersion, products: () => Promise<ActiveProduct[]>): Promise<PackSummary> => (method === null ? skillSummary(info) : packSummary(info, method, boundProducts(method, await products())));
      const out: PackSummary[] = [];
      for (const version of await teamVersions(account, pack)) out.push(await entry(version, active));
      for (const info of await personalVersions(account, pack)) {
        const method = declaresMethod(info) ? methodOf(await registry.personal!.declarations(info.space!, info.digest)) : null;
        if (method !== null || info.kind === 'skill') out.push(await entry({ info, method }, readable));
      }
      return out.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
     });
    },
    names(user: Principal): Promise<ListedName[]> {
     return withReadScope(async () => {
      const account = await registry.account(user);
      return account === null ? [] : [...(await teamVersions(account)).map(({ info }) => info), ...(await personalVersions(account))];
     });
    },
  };
}

/**
 * The list entry of an installed generic skill. It names the skill's tools/ files as a workflow's entry does, so that a
 * client installs the skill by itself: a workflow dispatches subagents and runs tools of the skills it depends on, and the
 * member has them only when his client took them from here (decision 204).
 */
function skillSummary(info:PackVersionInfo):PackSummary{const tools=localToolsOf(info);return {...(info.space?{space:info.space}:{}),pack:info.id+'@'+info.version,id:info.id,version:info.version,kind:info.kind,title:info.title,description:info.description,digest:info.digest,products:[],inputs:[],parameters:[],requirements:[],...(tools!==null?{local_tools:tools}:{}),...(info.manifest.engines!==undefined?{engines:structuredClone(info.manifest.engines)}:{})};}

function listing(info: PackVersionInfo, active: boolean, assigned?: string[]): PackListing {
  const out: PackListing = {
    ...(info.space?{space:info.space}:{}),
    id: info.id,
    version: info.version,
    kind: info.kind,
    title: info.title,
    owner: info.owner,
    digest: info.digest,
    published_at: info.published_at,
    withdrawn: info.withdrawn,
    active,
    samples: { ...info.samples },
  };
  if (assigned !== undefined) out.assigned_to = assigned;
  if (info.manifest.embeds?.length) out.embeds = info.manifest.embeds;
  if (info.manifest.dependencies?.length) out.dependencies = info.manifest.dependencies;
  return out;
}

export function createPackCatalog(registry: PackRegistry): PackCatalogPort {
  return {
    async skillDeclaration(id: string, version: string) {
      const skill = await registry.embeddedSkill(id, version);
      return skill === null ? null : { parsers: skill.parsers, modules: skill.declared };
    },
    async list(user: Principal): Promise<PackListing[]> {
     return withReadScope(async()=>{
      const account = await registry.account(user);
      if (account === null) return [];
      if (account.role === 'admin') {
        const out: PackListing[] = [];
        const packs=await registry.listPacks(),ids=packs.filter(pack=>pack.kind==='workflow').map(pack=>pack.id);
        const assignments=registry.usersOfMany?await registry.usersOfMany(ids):new Map(await Promise.all(ids.map(async id=>[id,await registry.usersOf(id)] as const)));
        const installed=packs.some(pack=>pack.kind==='skill')?await registry.installedVersions():[];
        for (const pack of packs) {
          const assigned = pack.kind === 'workflow' ? assignments.get(pack.id)??[] : [];
          // A product pack is active in the version it is used in: the latest that is not withdrawn.
          for (const version of pack.versions) out.push(listing(version, pack.kind==='skill'?installed.some(info=>info.digest===version.digest):pack.active && version.version === pack.latest, assigned));
        }
        for(const info of await registry.personal?.list(account)??[])out.push(listing(info,!info.withdrawn));
        return out;
      }
      const out: PackListing[] = [];
      const assigned=await registry.packsFor(account.id),skills=await registry.installedVersions();
      const ids=[...new Set([...assigned,...skills.map(info=>info.id)])];
      const infos=await Promise.all(ids.map(async id=>skills.find(info=>info.id===id)??await registry.latestVersion(id)));
      for(const info of infos)if(info!==null&&(info.kind==='workflow'||info.kind==='skill'))out.push(listing(info,info.kind==='skill'));
      for(const info of await registry.personal?.list(account)??[])out.push(listing(info,!info.withdrawn));
      return out.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
     });
    },
  };
}
