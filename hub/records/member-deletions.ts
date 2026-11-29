import {randomBytes} from 'node:crypto';
import {retireReadScope} from './read-scope.ts';
import {retirePersonalCaches} from './personal-caches.ts';
import {lstat,readdir,rm} from 'node:fs/promises';
import {isAbsolute,join} from 'node:path';
// Administrator coordination shares the native payload purger; progress contains digests and counts only.
import {UserId} from '../../contracts/src/common.ts';
import {MemberDeletionBody,MemberDeletionCounts,type MemberDeletionBody as Receipt} from '../../contracts/src/spaces.ts';
import {PermissionRoleSchema,TokenActionSchema,type MemberHandoverStatus} from '../../contracts/generated/vocabulary.ts';
import type {PersonalPackVersionBody} from '../../contracts/src/sharing.ts';
import {canonicalize} from './canonical.ts';
import {parseStrictJson} from './strict-json.ts';
import {RecordKindSchema} from '../../contracts/src/records.ts';
import {sha256Hex} from './digest.ts';
import {iso} from './db.ts';
import type {Database} from './db.ts';
import type {Authorizations,Principal,RecordStore,Transaction} from './api.ts';
import {AccessError,ConflictError,IntegrityError,RecordsError} from './errors.ts';
import {appendTokenIssuance} from './token-issuance.ts';
import {appendExternalIdentityAudit,lockAdministratorSet} from './principals.ts';
import {INITIAL_PERSONAL_EPOCH} from './personal-payloads.ts';
import type {PgPersonalPayloads} from './personal-payloads.ts';
export interface MemberDeletionScopeCounts {knowledge:number;memory:number;originals:number;attributions:number;archived_originals:number;private_versions:number}
export interface MemberBotFilesSummary {count:number;bytes:number}
/** One private workflow or skill version of the member and what deletion does with it (owner ruling 4, issue 141). */
export interface MemberHandoverItem {pack:string;version:string;kind:PersonalPackVersionBody['kind'];title:string;digest:string;status:MemberHandoverStatus}
/** The packs port registers how private versions are handed to the receiving administrator. */
export interface MemberHandover {plan(admin:string,member:string,tx?:Transaction):Promise<MemberHandoverItem[]>;transfer(by:Principal,member:string,tx:Transaction,recipient?:Principal):Promise<number>}
/** The leases port registers how lease prefixes and held leases are planned and handed over on member deletion. */
export interface MemberLeaseHandover {plan(member:string,tx?:Transaction):Promise<{prefixes:string[];activeLeases:number}>;execute(by:Principal,to:string,member:string,tx:Transaction):Promise<void>}
export interface MemberAssetHandover {team_packs:string[];lease_prefixes:string[];active_leases:number}
export interface MemberDeletionPreview {member:string;epoch:string;state:string;purge_manifest:string;counts:Receipt['counts'];scope_counts:MemberDeletionScopeCounts;bot_files:MemberBotFilesSummary;
 /** Receiving active administrator (earliest active admin by default, or explicitly chosen). */
 handover_to?:string|null;
 handover_source?:'earliest'|'explicit';
 handover_assets?:MemberAssetHandover;
 /** The receiving administrator's personal-pack handover plan; null when no recipient is available. */
 handover?:{to:string|null;items:MemberHandoverItem[]}}

async function countBotFiles(member:string,roots:ReadonlySet<string>):Promise<MemberBotFilesSummary>{
 const folder=sha256Hex(member);let count=0,bytes=0;
 const walk=async(dir:string):Promise<void>=>{
  let entries;
  try{entries=await readdir(dir,{withFileTypes:true});}catch(error){if((error as NodeJS.ErrnoException).code==='ENOENT')return;throw error;}
  for(const entry of entries){
   if(entry.name.startsWith('.'))continue;
   const full=join(dir,entry.name);
   const st=await lstat(full).catch(error=>{if((error as NodeJS.ErrnoException).code==='ENOENT')return null;throw error;});
   if(!st||st.isSymbolicLink())continue;
   if(st.isDirectory())await walk(full);
   else if(st.isFile()){count++;bytes+=st.size;}
  }
 };
 for(const root of roots)await walk(join(root,folder));
 return {count,bytes};
}

async function retireMemberBotFiles(member:string,roots:ReadonlySet<string>):Promise<void>{
 const folder=sha256Hex(member);
 for(const root of roots){
  const target=join(root,folder);
  const st=await lstat(target).catch(error=>{if((error as NodeJS.ErrnoException).code==='ENOENT')return null;throw error;});
  if(!st)continue;
  await rm(target,{recursive:true,force:true});
 }
}
export class PgMemberDeletions {
 readonly cacheRoots=new Set<string>();
 readonly sharedCacheRoots=new Set<string>();
 readonly botFilesRoots=new Set<string>();
 registerCacheRoot(root:string,options:{shared?:boolean}={}){if(!isAbsolute(root))throw new TypeError('private cache root');this.cacheRoots.add(root);if(options.shared)this.sharedCacheRoots.add(root);}
 registerBotFilesRoot(root:string){if(!isAbsolute(root))throw new TypeError('bot files root');this.botFilesRoots.add(root);}
 #handover?:MemberHandover;
 #leaseHandover?:MemberLeaseHandover;
 #authorizations?:Authorizations;
 registerHandover(handover:MemberHandover){this.#handover=handover;}
 registerLeaseHandover(handover:MemberLeaseHandover){this.#leaseHandover=handover;}
 async #handoverRecipient(member:string,requested?:string|null,tx?:Transaction):Promise<{id:string;name:string;source:'earliest'|'explicit'}|null>{
  if(requested!==undefined&&requested!==null){
   const clean=requested.trim();
   if(!UserId.safeParse(clean).success)throw new ConflictError('接收交接的管理员编号格式不对');
   if(clean===member)throw new ConflictError('不能将权限和资产交接给正在删除的成员自己');
   const row=(await this.db.query('SELECT id,name,role,disabled,deleted_at FROM users WHERE id=$1'+(tx?' FOR SHARE':''),[clean],tx)).rows[0];
   if(!row||row.deleted_at||row.disabled||row.role!==PermissionRoleSchema.enum.admin)throw new ConflictError('指定的接收人必须是启用中的管理员');
   return {id:String(row.id),name:String(row.name),source:'explicit'};
  }
  const earliest=(await this.db.query('SELECT id,name FROM users WHERE role=$1 AND NOT disabled AND deleted_at IS NULL AND id<>$2 ORDER BY created_at ASC,id ASC LIMIT 1'+(tx?' FOR SHARE':''),[PermissionRoleSchema.enum.admin,member],tx)).rows[0];
  return earliest?{id:String(earliest.id),name:String(earliest.name),source:'earliest'}:null;
 }
 /** The plan is part of the checked state, so a changed plan or recipient makes the administrator check again. */
 async #withHandover(preview:Omit<MemberDeletionPreview,'handover'|'handover_to'|'handover_source'|'handover_assets'>,recipient:{id:string;name:string;source:'earliest'|'explicit'}|null,tx?:Transaction):Promise<MemberDeletionPreview>{
  const to=recipient?.id??null;
  const items=this.#handover&&to?await this.#handover.plan(to,preview.member,tx):[];
  const team_packs=this.#authorizations?await this.#authorizations.ownedPacks(preview.member,tx):[];
  const leasePlan=this.#leaseHandover?await this.#leaseHandover.plan(preview.member,tx):{prefixes:[],activeLeases:0};
  const handover_assets:MemberAssetHandover={team_packs,lease_prefixes:leasePlan.prefixes,active_leases:leasePlan.activeLeases};
  const state=sha256Hex(canonicalize({
   state:preview.state,
   to,
   ...(this.#handover?{handover:{to,items}}:{}),
   ...(this.#authorizations||this.#leaseHandover?{handover_assets}:{}),
  }));
  return {
   ...preview,
   handover_to:to,
   ...(recipient?{handover_source:recipient.source}:{}),
   ...(this.#authorizations||this.#leaseHandover?{handover_assets}:{}),
   ...(this.#handover?{handover:{to,items}}:{}),
   state,
  };
 }
 readonly db:Database;readonly store:RecordStore;readonly payloads:Pick<PgPersonalPayloads,'purge'|'scope'|'inspect'|'beforePurge'>;readonly now:()=>Date;readonly #resolveAuditKey:()=>Promise<Uint8Array>;
 constructor(db:Database,store:RecordStore,payloads:Pick<PgPersonalPayloads,'purge'|'scope'|'inspect'|'beforePurge'>,now:()=>Date,auditKey?:Uint8Array|(()=>Promise<Uint8Array>),authorizations?:Authorizations){this.db=db;this.store=store;this.payloads=payloads;this.now=now;this.#authorizations=authorizations;if(typeof auditKey==='function'){this.#resolveAuditKey=auditKey;}else{const staticKey=auditKey??randomBytes(32);this.#resolveAuditKey=async()=>staticKey;}}
 async #admin(by:Principal,tx?:Transaction){const user=(await this.db.query('SELECT * FROM users WHERE id=$1'+(tx?' FOR SHARE':''),[by.id],tx)).rows[0];if(!user||user.disabled||user.role!==PermissionRoleSchema.enum.admin)throw new AccessError('对象不存在或无权读取');}
 async #preview(member:string,tx?:Transaction):Promise<MemberDeletionPreview>{
  const user=(await this.db.query('SELECT * FROM users WHERE id=$1',[member],tx)).rows[0];if(!user||user.deleted_at)throw new AccessError('对象不存在或无权读取');
  if(user.role===PermissionRoleSchema.enum.admin&&!user.disabled&&!(await this.db.query('SELECT 1 FROM users WHERE role=$1 AND NOT disabled AND id<>$2',[PermissionRoleSchema.enum.admin,member],tx)).rowCount)throw new ConflictError('至少须保留一名启用的管理员');
  if((await this.db.query("SELECT 1 FROM records r JOIN record_index i ON i.digest=r.digest AND i.key='personal.pack.owner' WHERE r.kind='personal_pack_version' AND i.value=$1 AND NOT EXISTS(SELECT 1 FROM personal_record_bindings b WHERE b.record=r.digest) LIMIT 1",[member],tx)).rowCount)throw new ConflictError('私人包清除准备尚未完成，不能删除成员');
  const unscoped=await this.db.query(`SELECT 1 FROM records r JOIN record_index i ON i.digest=r.digest AND i.key IN ('artifact.author','artifact.reader') AND i.value=$1
   CROSS JOIN LATERAL (SELECT pg_catalog.replace(r.body,pg_catalog.chr(92)||'u0000',pg_catalog.chr(92)||'u0001')::pg_catalog.jsonb AS b) x
   WHERE r.kind='source_artifact' AND NOT EXISTS(SELECT 1 FROM personal_record_bindings q WHERE q.record=r.digest)
   AND public.hub_capture_owner(x.b)=$1 LIMIT 1`,[member],tx);
  if(unscoped.rowCount)throw new ConflictError('私人原文清除准备尚未完成，不能删除成员');
  try{await this.db.query('SELECT hub_check_member_holders($1)',[member],tx);}catch(cause){throw new ConflictError('已有任务的冻结副本无法核对，不能删除成员',{cause});}
  const scope=(await this.db.query('SELECT epoch FROM personal_spaces WHERE owner=$1',[member],tx)).rows[0];
  const records=(await this.db.query(`SELECT b.record,r.kind,CASE WHEN r.kind='personal_pack_version' THEN pg_catalog.convert_from(v.data,'UTF8') END AS pack_body
   FROM personal_record_bindings b JOIN records r ON r.digest=b.record
   LEFT JOIN personal_payloads v ON r.kind='personal_pack_version' AND (v.owner,v.epoch,v.sha256)=(b.owner,b.epoch,b.sha256)
   WHERE b.owner=$1 AND NOT EXISTS(SELECT 1 FROM personal_purges p WHERE (p.owner,p.epoch)=(b.owner,b.epoch)) ORDER BY b.record`,[member],tx)).rows;
  const payloads=(await this.db.query('SELECT epoch,sha256 FROM personal_payloads WHERE owner=$1 ORDER BY epoch,sha256',[member],tx)).rows;
  const objects=(await this.db.query('SELECT o.epoch,o.sha256 FROM personal_objects o WHERE owner=$1 AND NOT EXISTS(SELECT 1 FROM personal_purges p WHERE (p.owner,p.epoch)=(o.owner,o.epoch)) ORDER BY epoch,sha256',[member],tx)).rows;
  const caches=(await this.db.query('SELECT digest FROM personal_cache_installs WHERE owner=$1 ORDER BY digest',[member],tx)).rows.map(row=>String(row.digest));
  const holders=(await this.db.query(`SELECT 'original' AS category,h.record AS holder,h.sha256 AS node FROM object_holds h JOIN personal_record_bindings b ON b.record=h.sha256 WHERE h.artifact AND b.owner=$1 AND NOT EXISTS(SELECT 1 FROM personal_record_bindings p WHERE p.record=h.record)
   UNION ALL SELECT 'pack',held_by,sha256 FROM held_object_targets WHERE owner=$1
   UNION ALL SELECT 'sharing',digest,digest FROM record_index WHERE key IN ('knowledge.share.by','memory.share.by') AND value=$1 ORDER BY category,holder,node`,[member],tx)).rows;
  const counts=MemberDeletionCounts.parse({records:records.length,payloads:payloads.length,objects:objects.length,attributions:records.filter(r=>r.kind==='knowledge_source_attribution').length,archives:records.filter(r=>r.kind==='knowledge_space_source').length,private_versions:records.filter(r=>r.kind==='personal_pack_version').length});
  // Display categories count scoped content versions/captures, never payload blobs or shared hashes.
  // Only an exact file-capture relation excludes a pack file from the original-document category.
  const packFiles=new Set<string>();for(const record of records)if(record.kind===RecordKindSchema.enum.personal_pack_version&&typeof record.pack_body==='string'){
   const body=parseStrictJson(record.pack_body) as {files?:Record<string,unknown>};for(const capture of Object.values(body.files??{}))if(typeof capture==='string')packFiles.add(capture);
  }
  const scope_counts:MemberDeletionScopeCounts={knowledge:records.filter(r=>r.kind===RecordKindSchema.enum.knowledge_space_entry).length,memory:records.filter(r=>r.kind===RecordKindSchema.enum.memory_version).length,originals:records.filter(r=>r.kind===RecordKindSchema.enum.source_artifact&&!packFiles.has(r.record as string)).length,attributions:counts.attributions,archived_originals:counts.archives,private_versions:counts.private_versions};
  const purge_manifest=sha256Hex(canonicalize({records:records.map(r=>r.record),payloads,objects,caches})),epoch=scope?String(scope.epoch):INITIAL_PERSONAL_EPOCH;
  const bot_files=await countBotFiles(member,this.botFilesRoots);
  return {member,epoch,purge_manifest,counts,scope_counts,bot_files,state:sha256Hex(canonicalize({member,epoch,purge_manifest,counts,holders,role:user.role,disabled:user.disabled,updated_at:iso(user.updated_at)}))};
 }
 async preview(by:Principal,member:string,options?:{handoverTo?:string|null}){await this.#admin(by);return this.store.withTransaction(async tx=>{await this.store.lock('knowledge-space:'+member,tx);await this.#admin(by,tx);const base=await this.#preview(member,tx),recipient=await this.#handoverRecipient(member,options?.handoverTo,tx);return this.#withHandover(base,recipient,tx);});}
 async status(by:Principal,member:string){return this.store.withTransaction(async tx=>{
  await this.#admin(by,tx);const intent=await this.intent(member,tx);if(!intent)return null;
  const row=await this.store.getByKey<Receipt>('member_deletion',intent.operation_id,tx);
  return {intent,result:row?{record:row.digest,...MemberDeletionBody.parse(row.body)}:null};
 });}
 async prepare(by:Principal,input:Omit<MemberDeletionPreview,'scope_counts'|'handover'|'handover_source'|'handover_assets'|'bot_files'>&{operation_id:string;handover_to?:string|null}):Promise<Receipt>{
  // Parse the operation and immutable manifest before touching an identity.
  MemberDeletionBody.parse({operation_id:input.operation_id,member:input.member,epoch:input.epoch,purge_manifest:input.purge_manifest,counts:input.counts,by:by.id,at:this.now().toISOString()});
  return this.store.withTransaction(async tx=>{
   await this.store.lock('knowledge-space:'+input.member,tx);
   await lockAdministratorSet(this.db,tx);
   const intent=await this.intent(input.member,tx);
   if(intent){await this.#admin(by,tx);if(intent.operation_id!==input.operation_id||intent.epoch!==input.epoch||intent.purge_manifest!==input.purge_manifest||canonicalize(intent.counts)!==canonicalize(input.counts))throw new ConflictError('删除操作与已记录的操作不符');return intent;}
   await this.#admin(by,tx);
   const user=(await this.db.query('SELECT updated_at FROM users WHERE id=$1 FOR UPDATE',[input.member],tx)).rows[0];
   const recipient=await this.#handoverRecipient(input.member,input.handover_to,tx);
   const current=await this.#withHandover(await this.#preview(input.member,tx),recipient,tx);if(current.state!==input.state||current.epoch!==input.epoch||current.purge_manifest!==input.purge_manifest||canonicalize(current.counts)!==canonicalize(input.counts))throw new ConflictError('成员或清除范围已变化，请重新检查');
   const receipt=MemberDeletionBody.parse({operation_id:input.operation_id,member:input.member,epoch:input.epoch,purge_manifest:input.purge_manifest,counts:input.counts,by:by.id,at:this.now().toISOString()});
   // Step 14 (14-4): hand over personal workflows/skills, team pack ownership, and lease registrations to the target
   // administrator (earliest active admin by default, or explicit --handover-to) and release held leases atomically.
   if(recipient){
    const targetPrincipal:Principal={id:recipient.id,name:recipient.name,role:PermissionRoleSchema.enum.admin};
    if(this.#handover&&current.handover?.to)await this.#handover.transfer(by,input.member,tx,targetPrincipal);
    if(this.#authorizations){
     for(const pack of current.handover_assets?.team_packs??await this.#authorizations.ownedPacks(input.member,tx)){
      await this.store.lock('pack.publish:'+pack,tx);
      await this.#authorizations.transferPackOwnership(by,pack,recipient.id,'成员删除前自动交接包所有者',tx);
     }
    }
    if(this.#leaseHandover)await this.#leaseHandover.execute(by,recipient.id,input.member,tx);
   }
   // The SQL function revokes the member's live tokens (applied migrations 19-23 never change). Locking them after the
   // member row fixes that set: a new token needs the member row, a concurrent revocation needs the token row. Each one
   // then gets its token_issuance revocation, naming this operation, in the same transaction (model 38, R01 R[12]).
   const live=(await this.db.query('SELECT id FROM tokens WHERE user_id=$1 AND revoked_at IS NULL ORDER BY id FOR UPDATE',[input.member],tx)).rows.map(row=>String(row.id));
   try{await this.db.query('SELECT hub_begin_member_deletion($1,$2,$3,$4,$5,$6,$7,$8)',[by.id,input.member,input.epoch,input.operation_id,input.purge_manifest,JSON.stringify(input.counts),receipt.at,user.updated_at],tx);}catch(cause){throw new ConflictError('删除检查未通过；成员、清除范围或存储准备已变化',{cause});}
   if(live.length){
    const revoked=new Set((await this.db.query('SELECT id FROM tokens WHERE id=ANY($1::text[]) AND revoked_at=$2 AND revoked_by=$3',[live,receipt.at,by.id],tx)).rows.map(row=>String(row.id)));
    if(revoked.size!==live.length)throw new IntegrityError('删除成员时没有吊销该成员的全部令牌',{detail:{member:input.member}});
    for(const token of live)await appendTokenIssuance(this.store,{action:TokenActionSchema.enum.revoke,token,user:input.member,by:by.id,at:receipt.at,member_deletion:input.operation_id},tx);
   }
   return receipt;
  }).finally(retireReadScope);
 }
 async intent(member:string,tx?:Transaction):Promise<Receipt|null>{
  const r=(await this.db.query('SELECT * FROM member_deletion_intents WHERE member=$1',[member],tx)).rows[0];return r?MemberDeletionBody.parse({operation_id:r.operation_id,member:r.member,by:r.by_user,epoch:r.epoch,at:iso(r.at),purge_manifest:r.purge_manifest,counts:r.counts}):null;
 }
 async finish(by:Principal,member:string,operation_id:string){
  const intent=await this.intent(member);if(!intent||intent.operation_id!==operation_id)throw new ConflictError('没有对应的删除操作');
  // Self-deletion may finish only its already authorized operation; no new operation is admitted by a tombstone.
  if(by.id!==member||intent.by!==by.id)await this.#admin(by);
  try{await retirePersonalCaches(this.db,member,this.cacheRoots,this.sharedCacheRoots);await retireMemberBotFiles(member,this.botFilesRoots);}catch(cause){throw new RecordsError('私人内容的存储清理未完成，请修复存储后重试同一删除操作',{cause});}
  return this.store.withTransaction(async tx=>{
   await this.store.lock('knowledge-space:'+member,tx);
   if(by.id!==member||intent.by!==by.id)await this.#admin(by,tx);
   const existing=await this.store.getByKey<Receipt>('member_deletion',operation_id,tx);if(existing)return {record:existing.digest,...MemberDeletionBody.parse(existing.body)};
   await this.payloads.beforePurge?.(member,by,tx);
   try{await this.db.query('SELECT hub_finish_member_deletion($1,$2)',[member,operation_id],tx);}catch(cause){throw new ConflictError('私人内容尚未完成清除，请修复存储后重试同一删除操作',{cause});}
   await this.db.query('DELETE FROM bot_interaction_decisions WHERE owner = $1',[member],tx);
   await this.db.query('DELETE FROM bot_conversation_states WHERE owner = $1',[member],tx);
   await this.db.query('DELETE FROM bot_member_secrets WHERE owner = $1',[member],tx);
   await this.db.query('DELETE FROM bot_shared_sessions WHERE owner = $1 OR recipient = $1',[member],tx);
   await this.db.query('DELETE FROM bot_encrypted_sessions WHERE owner = $1',[member],tx);
   await this.db.query('DELETE FROM bot_member_enablements WHERE user_id = $1',[member],tx);
   await this.db.query('DELETE FROM private_member_artifacts WHERE owner = $1',[member],tx);
   const removedIdentities=await this.db.query<{issuer:string;subject:string}>('DELETE FROM external_member_identities WHERE owner = $1 RETURNING issuer, subject',[member],tx);
   const at=this.now().toISOString();
   const sortedIdentities=[...removedIdentities.rows].sort((a,b)=>String(a.issuer).localeCompare(String(b.issuer))||String(a.subject).localeCompare(String(b.subject)));
   if(sortedIdentities.length>0){
    const auditKey=await this.#resolveAuditKey();
    for(const row of sortedIdentities){
     await appendExternalIdentityAudit(this.store,{auditKey,action:'unbind',by:by.id,member,issuer:String(row.issuer),subject:String(row.subject),at,reason:'deleted'},tx);
    }
   }
   const record=await this.store.put({kind:'member_deletion',schema:'member-deletion@1',provenance:'observed',body:{...intent,by:by.id,at},unique_key:operation_id,index:[{key:'member.deletion.member',value:member}]},tx);
   return {record:record.digest,...MemberDeletionBody.parse(record.body)};
  }).finally(retireReadScope);
 }
}
