import {technicalCode} from './presentation.ts';
import {personalOriginCleared,clearedPersonalFolder,singleItemOrigin} from './personal-origin.ts';
// Decision 135 audit summaries: query only participant/all-administrator indexes, never private content or raw receipts.
import { SpaceGrantBody } from '../../../contracts/src/spaces.ts';
import { KnowledgeShareBody, PersonalPackGrantBody } from '../../../contracts/src/sharing.ts';
import {MemoryGrantBody,MemoryShareBody} from '../../../contracts/src/memory.ts';
import { KnowledgeGranteeSchema, MemoryFieldSchema, uiLabelOf } from '../../../contracts/generated/vocabulary.ts';
import {PROTOCOL_CODES} from '../../../contracts/generated/protocol.ts';
import { pathSegments } from '../../refs/api.ts';
import { html, link, table, code, type Html } from './html.ts';
import { count } from './components.ts';
import { card, when } from './ui.ts';
import { warmUsers, type PageContext } from './context.ts';
import { BASE } from 'circle-design/base';

const PAGE_SIZE = 50;
/** Several lists stand on one tab: a list with nothing in it is one line under its title, not an empty card of its own. */
const rowsOrNote=(headers:readonly string[],rows:readonly unknown[][],none:string):Html=>rows.length?table(headers,rows,none):html`<p class="${BASE.meta}" data-none>${none}</p>`;
const directory = (path: string, team = false) => pathSegments(path).join(' › ') || uiLabelOf('knowledge_space_kind', team ? 'team' : 'personal') + '知识';
const object=(value:unknown):value is Record<string,unknown>=>value!==null&&typeof value==='object'&&!Array.isArray(value);

async function memoryRefusals(ctx:PageContext,path:string,user?:string,from?:string,to?:string):Promise<Html>{
 const title=uiLabelOf('knowledge_view','memory')+'写入拒收记录',store=ctx.deps.records.store;
 if(ctx.admin){
  if(user==='')return card({title},html`<p>0 次</p>`);
  if(!store.countIndexed)return card({title},'统计暂不可用');
  const users=user?[user]:(await ctx.deps.records.principals.list()).map(account=>account.id);let total=0,capped=false;
  for(let offset=0;offset<users.length;offset+=1000){
   const index=users.slice(offset,offset+1000).map(value=>({key:'memory.refusal.by',value}));
   const lower=await store.countIndexed({kind:'action',index,since:from,cap:100_000});
   const upper=to?await store.countIndexed({kind:'action',index,since:new Date(Date.parse(to)+1).toISOString(),cap:100_000}):{count:0,capped:false};
   total+=Math.max(0,lower.count-upper.count);capped||=lower.capped||upper.capped;
  }
  return card({title,hint:'按记录创建时间和成员筛选统计；只计数，不读取或显示拒收码、字段、行或正文'},capped?'统计超过上限':html`<p>${count(total)} 次</p>`);
 }
 const cursor='memory_refusals',page=await store.find({kind:'action',key:'memory.refusal.by',value:ctx.principal.id,newestFirst:true,limit:PAGE_SIZE,cursor:ctx.url.searchParams.get(cursor)}),rows=[];
 const fields={title:MemoryFieldSchema.enum.document_title,path:MemoryFieldSchema.enum.directory_path,markdown:MemoryFieldSchema.enum.markdown_text};
 for(const record of page.items){
  const body=record.body;if(record.schema!=='memory-refusal@1'||!object(body)||body.by!==ctx.principal.id||typeof body.code!=='string'||!Object.hasOwn(PROTOCOL_CODES,body.code)||user!==undefined&&body.by!==user||from!==undefined&&record.created_at<from||to!==undefined&&record.created_at>to)continue;
  const positions=Array.isArray(body.positions)?body.positions.filter(position=>object(position)&&typeof position.field==='string'&&Object.hasOwn(fields,position.field)&&Number.isSafeInteger(position.line)&&Number(position.line)>0):[];
  for(const position of positions.length?positions:[null])rows.push([when(record.created_at),code(body.code),position?uiLabelOf('memory_field',fields[position.field as keyof typeof fields]):'未记录',position?'第 '+position.line+' 行':'未记录']);
 }
 const parameters=new URLSearchParams(ctx.url.searchParams);if(page.next)parameters.set(cursor,page.next);
 return card({title,hint:'仅显示本人的安全摘要；不显示原文、凭据、内部摘要或自由说明'},html`${rowsOrNote(['时间','拒收码','字段','行'], rows, '本页没有匹配的拒收记录')}${page.next?link(path,'更早的拒收记录',Object.fromEntries(parameters)):''}`);
}

export async function spaceRecords(ctx: PageContext, path: string, user?: string, from?: string, to?: string): Promise<Html> {
  if (ctx.url.searchParams.get('tool') || ctx.url.searchParams.get('run')) return html``;
  const inFilter = (by: string, at: string) => (user === undefined || by === user) && (from === undefined || at >= from) && (to === undefined || at <= to);
  const more = (cursor: string, next: string, label: string) => {
    const parameters = new URLSearchParams(ctx.url.searchParams);
    parameters.set(cursor, next);
    return link(path, label, Object.fromEntries(parameters));
  };
  const cards: Html[] = [];
  const kinds = [
    { kind: 'knowledge_space_grant', owner: 'knowledge.space.grant', grantee: 'knowledge.space.grantee', cursor: 'knowledge_grants', schema: SpaceGrantBody, title: uiLabelOf('knowledge_space_kind','personal')+'知识分享记录' },
    { kind: 'personal_pack_grant', owner: 'personal.pack.grant_owner', grantee: 'personal.pack.grantee', cursor: 'pack_grants', schema: PersonalPackGrantBody, title: uiLabelOf('knowledge_space_kind','personal')+uiLabelOf('pack_kind','workflow')+'与'+uiLabelOf('pack_kind','skill')+'分享记录' },
    { kind: 'memory_grant', owner: 'memory.grant.owner', grantee: 'memory.grant.grantee', cursor: 'memory_grants', schema: MemoryGrantBody, title: uiLabelOf('knowledge_view','memory')+'分享记录' },
  ] as const;
  const userIds = new Set<string>();
  const kindRows = await Promise.all(kinds.map(async (kind) => {
    const sources = [{ key: kind.owner, value: ctx.principal.id, cursor: kind.cursor + '_sent', label: '更早的本人发出分享' }, { key: kind.grantee, value: ctx.principal.id, cursor: kind.cursor + '_received', label: '更早的本人收到分享' }, ...(ctx.admin ? [{ key: kind.grantee, value: KnowledgeGranteeSchema.enum.administrators, cursor: kind.cursor + '_admins', label: '更早的全体管理员分享' }] : [])];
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
      return [when(body.at), await ctx.userName(body.by), 'pack' in body ? technicalCode(body.pack) : directory(body.path), target, uiLabelOf('knowledge_grant_action', body.action)];
    }));
    cards.push(card({ title: kind.title, hint: ctx.admin ? '列出本人发出、本人收到及分享给全体管理员的记录；其他成员之间的分享设置不显示' : '仅列出本人发出或本人收到的分享设置版本记录；收回不删除版本记录' }, html`${rowsOrNote(['时间', '分享人', '对象', '受众', '操作'], rows, '本页没有匹配的分享设置记录')}${pages.map((page, i) => page.next ? more(sources[i].cursor, page.next, sources[i].label) : '')}`));
  }
  const clearedMemo = new Map<string, Promise<boolean>>();
  const isCleared = (root: string) => clearedMemo.get(root) ?? clearedMemo.set(root, personalOriginCleared(ctx, root)).get(root)!;
  const rows = await Promise.all(shareBodies.map(async (body) => {
    const origin = body.source, cleared = origin ? await isCleared(origin.root) : false;
    const target = body.target_path ? directory(body.target_path, true) : cleared || !origin ? '未记录' : directory(origin.path, true);
    const message = cleared ? (body.code ? PROTOCOL_CODES[body.code as keyof typeof PROTOCOL_CODES].when : '') : body.message;
    return [when(body.at), await ctx.userName(body.by), target, uiLabelOf('knowledge_share_status', body.status), body.code ?? '无', message, cleared ? clearedPersonalFolder() : origin ? technicalCode(`tree:${origin.root}${origin.path}@${origin.entry}`) : singleItemOrigin()];
  }));
  const teamShareCard = (title: string, hint: string, lastCol: string, bodyRows: unknown[][], next: string | null, cursorName: string) =>
    card({ title, hint }, html`${rowsOrNote(['时间', '分享人', '公共空间文件夹', '状态', '拒收码', '说明', lastCol], bodyRows, '本页没有匹配的分享到公共空间记录')}${next ? more(cursorName, next, '更早的分享到公共空间') : ''}`);
  cards.push(teamShareCard('分享到公共空间记录', ctx.admin ? '管理员可见全部分享到公共空间的安全核对记录；不包含私人原文或分享内容' : '仅显示本人分享到公共空间的安全核对记录，拒收后我的原条目保留', '来源条目', rows, shares.next, 'knowledge_shares'));
  const memoryRows = await Promise.all(memoryBodies.map(async (body) => [
    when(body.at), await ctx.userName(body.by), body.target_path ? directory(body.target_path, true) : '未记录', uiLabelOf('knowledge_share_status', body.status), body.code ?? '无', body.message, body.team_document ? link('/console/knowledge', uiLabelOf('knowledge_view', 'memory'), { view: 'memory', document: body.team_document, scope: 'team' }) : '无',
  ]));
  cards.push(teamShareCard(uiLabelOf('knowledge_view', 'memory') + '分享到公共空间记录', '只列安全核对记录，不显示私人记忆标题或正文', '公共空间文档', memoryRows, memoryShares.next, 'memory_shares'));
  return html`${cards}${await memoryRefusals(ctx,path,user,from,to)}`;
}
