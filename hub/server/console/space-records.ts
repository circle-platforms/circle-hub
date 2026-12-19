import {technicalCode} from './presentation.ts';
import {personalOriginCleared,clearedPersonalFolder,singleItemOrigin} from './personal-origin.ts';
// Decision 135 audit summaries: query only participant/all-administrator indexes, never private content or raw receipts.
import { SpaceGrantBody } from '../../../contracts/src/spaces.ts';
import { KnowledgeShareBody, PersonalPackGrantBody } from '../../../contracts/src/sharing.ts';
import {MemoryGrantBody,MemoryShareBody} from '../../../contracts/src/memory.ts';
import { KnowledgeGranteeSchema, MemoryFieldSchema, uiLabelOf } from '../../../contracts/generated/vocabulary.ts';
import {PROTOCOL_CODES} from '../../../contracts/generated/protocol.ts';
import { pathSegments } from '../../refs/api.ts';
import { emptyBlock, html, link, table, code, type Html } from './html.ts';
import { count } from './components.ts';
import { box, when } from './ui.ts';
import { warmUsers, type PageContext } from './context.ts';
import { BASE } from 'circle-design/base';

const PAGE_SIZE = 50;
/** Several lists stand on one tab: one that holds nothing, here or on an earlier page, is not shown. */
const listed=(title:string,hint:string,headers:readonly string[],rows:readonly unknown[][],more:readonly (Html|'')[]):Html|''=>{
  const links=more.filter(one=>one!=='');if(rows.length===0&&links.length===0)return '';
  return box({title,hint},rows.length===0?html`<p>这段时间没有记录。</p>`:table(headers,rows,'没有记录',undefined,undefined,{flush:true}),{flush:rows.length>0,...(links.length===0?{}:{foot:html`<div class="${BASE.actions}">${links}</div>`})});
};
const directory = (path: string, team = false) => pathSegments(path).join(' › ') || uiLabelOf('knowledge_space_kind', team ? 'team' : 'personal') + '知识';
const object=(value:unknown):value is Record<string,unknown>=>value!==null&&typeof value==='object'&&!Array.isArray(value);

async function memoryRefusals(ctx:PageContext,path:string,user?:string,from?:string,to?:string):Promise<Html|''>{
 const title='被拒收的'+uiLabelOf('knowledge_view','memory')+'写入',store=ctx.deps.records.store;
 if(ctx.admin){
  if(user===''||!store.countIndexed)return '';
  const users=user?[user]:(await ctx.deps.records.principals.list()).map(account=>account.id);let total=0,capped=false;
  for(let offset=0;offset<users.length;offset+=1000){
   const index=users.slice(offset,offset+1000).map(value=>({key:'memory.refusal.by',value}));
   const lower=await store.countIndexed({kind:'action',index,since:from,cap:100_000});
   const upper=to?await store.countIndexed({kind:'action',index,since:new Date(Date.parse(to)+1).toISOString(),cap:100_000}):{count:0,capped:false};
   total+=Math.max(0,lower.count-upper.count);capped||=lower.capped||upper.capped;
  }
  return total===0&&!capped?'':box({title,hint:'只计次数，不显示内容。'},html`<p>${capped?'至少 ':''}${count(total)} 次</p>`);
 }
 const cursor='memory_refusals',page=await store.find({kind:'action',key:'memory.refusal.by',value:ctx.principal.id,newestFirst:true,limit:PAGE_SIZE,cursor:ctx.url.searchParams.get(cursor)}),rows=[];
 const fields={title:MemoryFieldSchema.enum.document_title,path:MemoryFieldSchema.enum.directory_path,markdown:MemoryFieldSchema.enum.markdown_text};
 for(const record of page.items){
  const body=record.body;if(record.schema!=='memory-refusal@1'||!object(body)||body.by!==ctx.principal.id||typeof body.code!=='string'||!Object.hasOwn(PROTOCOL_CODES,body.code)||user!==undefined&&body.by!==user||from!==undefined&&record.created_at<from||to!==undefined&&record.created_at>to)continue;
  const positions=Array.isArray(body.positions)?body.positions.filter(position=>object(position)&&typeof position.field==='string'&&Object.hasOwn(fields,position.field)&&Number.isSafeInteger(position.line)&&Number(position.line)>0):[];
  for(const position of positions.length?positions:[null])rows.push([when(record.created_at),PROTOCOL_CODES[body.code as keyof typeof PROTOCOL_CODES].when,position?uiLabelOf('memory_field',fields[position.field as keyof typeof fields])+' 第 '+position.line+' 行':'没有记录']);
 }
 const parameters=new URLSearchParams(ctx.url.searchParams);if(page.next)parameters.set(cursor,page.next);
 return listed(title,'不显示原文和凭据。',['时间','原因','位置'],rows,[page.next?link(path,'更早的记录',Object.fromEntries(parameters)):'']);
}

export async function spaceRecords(ctx: PageContext, path: string, user?: string, from?: string, to?: string): Promise<Html> {
  if (ctx.url.searchParams.get('tool') || ctx.url.searchParams.get('run')) return html``;
  const inFilter = (by: string, at: string) => (user === undefined || by === user) && (from === undefined || at >= from) && (to === undefined || at <= to);
  const more = (cursor: string, next: string, label: string) => {
    const parameters = new URLSearchParams(ctx.url.searchParams);
    parameters.set(cursor, next);
    return link(path, label, Object.fromEntries(parameters));
  };
  const cards: (Html | '')[] = [];
  const kinds = [
    { kind: 'knowledge_space_grant', owner: 'knowledge.space.grant', grantee: 'knowledge.space.grantee', cursor: 'knowledge_grants', schema: SpaceGrantBody, title: uiLabelOf('knowledge_view','knowledge')+'的分享' },
    { kind: 'personal_pack_grant', owner: 'personal.pack.grant_owner', grantee: 'personal.pack.grantee', cursor: 'pack_grants', schema: PersonalPackGrantBody, title: uiLabelOf('pack_kind','workflow')+'和'+uiLabelOf('pack_kind','skill')+'的分享' },
    { kind: 'memory_grant', owner: 'memory.grant.owner', grantee: 'memory.grant.grantee', cursor: 'memory_grants', schema: MemoryGrantBody, title: uiLabelOf('knowledge_view','memory')+'的分享' },
  ] as const;
  const userIds = new Set<string>();
  const kindRows = await Promise.all(kinds.map(async (kind) => {
    const sources = [{ key: kind.owner, value: ctx.principal.id, cursor: kind.cursor + '_sent', label: '更早发出的' }, { key: kind.grantee, value: ctx.principal.id, cursor: kind.cursor + '_received', label: '更早收到的' }, ...(ctx.admin ? [{ key: kind.grantee, value: KnowledgeGranteeSchema.enum.administrators, cursor: kind.cursor + '_admins', label: '更早分享给管理员的' }] : [])];
    const pages = await Promise.all(sources.map((source) => ctx.deps.records.store.find({ kind: kind.kind, key: source.key, value: source.value, newestFirst: true, limit: PAGE_SIZE, cursor: ctx.url.searchParams.get(source.cursor) })));
    const records = [...new Map(pages.flatMap((page) => page.items).map((record) => [record.digest, record])).values()].sort((a, b) => b.created_at.localeCompare(a.created_at) || a.digest.localeCompare(b.digest));
    const visibleBodies = records.flatMap((record) => {
      const parsed = kind.schema.safeParse(record.body);
      if (!parsed.success) return [];
      const body = parsed.data;
      const visible = body.space === ctx.principal.id || body.audience === KnowledgeGranteeSchema.enum.member && body.member === ctx.principal.id || ctx.admin && body.audience === KnowledgeGranteeSchema.enum.administrators;
      if (!visible || !inFilter(body.by, body.at)) return [];
      if (body.audience !== KnowledgeGranteeSchema.enum.administrators && body.member) userIds.add(body.member);
      userIds.add(body.by);
      return [body];
    });
    return { kind, sources, pages, visibleBodies };
  }));
  const readShares = <T extends { by: string; at: string }>(records: readonly { body: unknown }[], parse: { safeParse(v: unknown): { success: true; data: T } | { success: false } }): T[] =>
    records.flatMap((r) => {
      const parsed = parse.safeParse(r.body);
      if (!parsed.success || (!ctx.admin && parsed.data.by !== ctx.principal.id) || !inFilter(parsed.data.by, parsed.data.at)) return [];
      userIds.add(parsed.data.by);
      return [parsed.data];
    });
  const listOrFind = (kind: 'knowledge_share' | 'memory_share', key: string, cursorName: string) => {
    const c = ctx.url.searchParams.get(cursorName);
    return ctx.admin ? ctx.deps.records.store.list({ kind, newestFirst: true, limit: PAGE_SIZE, cursor: c }) : ctx.deps.records.store.find({ kind, key, value: ctx.principal.id, newestFirst: true, limit: PAGE_SIZE, cursor: c });
  };
  const [shares, memoryShares] = await Promise.all([
    listOrFind('knowledge_share', 'knowledge.share.by', 'knowledge_shares'),
    listOrFind('memory_share', 'memory.share.by', 'memory_shares'),
  ]);
  const shareBodies = readShares(shares.items, KnowledgeShareBody);
  const memoryBodies = readShares(memoryShares.items, MemoryShareBody);
  await warmUsers(ctx, [...userIds]);
  for (const { kind, sources, pages, visibleBodies } of kindRows) {
    const rows = await Promise.all(visibleBodies.map(async (body) => {
      const target = body.audience === KnowledgeGranteeSchema.enum.administrators ? uiLabelOf('knowledge_grantee', body.audience) : `${uiLabelOf('knowledge_grantee', body.audience)}：${await ctx.userName(body.member)}`;
      return [when(body.at), await ctx.userName(body.by), 'pack' in body ? code(body.pack) : directory(body.path), target, uiLabelOf('knowledge_grant_action', body.action)];
    }));
    cards.push(listed(kind.title, ctx.admin ? '本人发出的、收到的和分享给全体管理员的；其他用户之间的不显示。' : '本人发出的和收到的；收回分享不删除记录。', ['时间', '分享人', '内容', '分享给', '操作'], rows, pages.map((page, i) => page.next ? more(sources[i].cursor, page.next, sources[i].label) : '')));
  }
  const clearedMemo = new Map<string, Promise<boolean>>();
  const isCleared = (root: string) => clearedMemo.get(root) ?? clearedMemo.set(root, personalOriginCleared(ctx, root)).get(root)!;
  const rows = await Promise.all(shareBodies.map(async (body) => {
    const origin = body.source, cleared = origin ? await isCleared(origin.root) : false;
    const target = body.target_path ? directory(body.target_path, true) : cleared || !origin ? '没有记录' : directory(origin.path, true);
    const message = cleared ? (body.code ? PROTOCOL_CODES[body.code as keyof typeof PROTOCOL_CODES].when : '') : body.message;
    return [when(body.at), await ctx.userName(body.by), target, uiLabelOf('knowledge_share_status', body.status), message, cleared ? clearedPersonalFolder() : origin ? technicalCode(`tree:${origin.root}${origin.path}@${origin.entry}`) : singleItemOrigin()];
  }));
  const shareHint = ctx.admin ? '每次分享到公共空间的检查结果；不显示原文。' : '本人每次分享到公共空间的检查结果；拒收后原条目保留。', shareHead = ['时间', '分享人', '公共空间文件夹', '结果', '说明'];
  cards.push(listed('分享到公共空间的' + uiLabelOf('knowledge_view', 'knowledge'), shareHint, [...shareHead, '来源'], rows, [shares.next ? more('knowledge_shares', shares.next, '更早的记录') : '']));
  const memoryRows = await Promise.all(memoryBodies.map(async (body) => [
    when(body.at), await ctx.userName(body.by), body.target_path ? directory(body.target_path, true) : '没有记录', uiLabelOf('knowledge_share_status', body.status), body.message, body.team_document ? link('/console/knowledge', '打开', { view: 'memory', document: body.team_document, scope: 'team' }) : '',
  ]));
  cards.push(listed('分享到公共空间的' + uiLabelOf('knowledge_view', 'memory'), shareHint, [...shareHead, uiLabelOf('knowledge_view', 'memory')], memoryRows, [memoryShares.next ? more('memory_shares', memoryShares.next, '更早的记录') : '']));
  cards.push(await memoryRefusals(ctx, path, user, from, to));
  return cards.every((card) => card === '') ? box(null, emptyBlock({ title: '这段时间没有分享', text: '分享或收回知识、记忆、工作流和 skill 后，记录列在这里。' }, { card: true })) : html`${cards}`;
}
