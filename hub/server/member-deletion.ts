import {uiLabelOf} from '../../contracts/generated/vocabulary.ts';
// Read-only confirmation facts; execution remains an explicit administrator command on the Hub host.
import {randomUUID} from 'node:crypto';
import type {LeaseService} from '../leases/api.ts';
import type {RecordsKit,Principal,MemberHandoverItem,MemberDeletionPreview} from '../records/api.ts';
import {ConflictError,RecordsError} from '../records/api.ts';
// Step 14 (14-4): private workflows/skills, team pack ownership and lease prefix registrations go to the earliest active
// administrator (or explicit --handover-to target), held leases are released, and run-held copies of private knowledge
// originals are purged with those runs showing grounds as unavailable.
export const DELETION_EFFECT=`永久清除该用户在 Hub 的私人知识、原文和记忆，以及机器人私聊附件（含已存和暂存），现有私人分享失效；该用户的私人${uiLabelOf('pack_kind','workflow')}和${uiLabelOf('pack_kind','skill')}、团队包所有者及租约前缀登记转给接收管理员（默认最早在职管理员），活动租约立即释放，分享不随之转移。团队已取得的独立内容保留；任务引用过的私人知识原文一并清除，这些任务的根据标为“${uiLabelOf('validity_status','grounds_purged')}”。仅依赖被清除私人内容的知识条目转为${uiLabelOf('knowledge_entry_status','unverified')}。旧密码、令牌、会话和同步请求均不能恢复该账户；该用户客户端设备上的本地副本不受影响。此操作不可撤销。`;
/**
 * The same consequences as DELETION_EFFECT, grouped by who or what they touch, for the console preview (issue 236). The host
 * command keeps the paragraph; member-deletion-effect.test.ts fails when either form drops a consequence of the other.
 */
export const DELETION_EFFECT_GROUPS:ReadonlyArray<{title:string;items:readonly string[]}>=[
 {title:'将清除',items:['该用户在 Hub 的私人知识、原文和记忆（数量见下方）','机器人私聊附件（含已存和暂存），数量见下方','任务引用过的私人知识原文一并清除']},
 {title:'将转移',items:[`私人${uiLabelOf('pack_kind','workflow')}和${uiLabelOf('pack_kind','skill')}、团队包及租约登记转给接收管理员`,'该用户持有的活动租约立即释放','分享不随之转移']},
 {title:'将保留',items:['团队已取得的独立内容保留']},
 {title:'引用和分享的影响',items:['现有私人分享失效',`引用过被清除原文的任务，其根据标为“${uiLabelOf('validity_status','grounds_purged')}”`,`仅依赖被清除私人内容的知识条目转为${uiLabelOf('knowledge_entry_status','unverified')}`]},
 {title:'账户和登录',items:['旧密码、令牌、会话和同步请求均不能恢复该账户','该用户客户端设备上的本地副本不受影响']},
 {title:'不可撤销',items:['此操作不可撤销']},
];
/** Wires lease release and lease-prefix handover onto `records.memberDeletions`. */
export function attachLeaseHandover(
  records:Pick<RecordsKit,'memberDeletions'>,
  leases:Pick<LeaseService,'ownedPrefixes'|'activeForUser'|'releaseForUser'|'transferRegistrations'>,
):void{
  records.memberDeletions?.registerLeaseHandover?.({
    plan:async(member,tx)=>{
      const [prefixes,active]=await Promise.all([leases.ownedPrefixes(member,tx),leases.activeForUser(member,tx)]);
      return {prefixes,activeLeases:active.length};
    },
    execute:async(by,to,member,tx)=>{
      await leases.releaseForUser({userId:member,by:by.id,reason:'删除用户前自动释放持有的租约',tx});
      await leases.transferRegistrations({from:member,to,by:by.id,reason:'删除用户前自动交接租约前缀登记',tx});
    },
  });
}
/** One line per handed-over version, for the console dialog and the host command. */
export function handoverLines(preview:{handover?:{to:string|null;items:MemberHandoverItem[]}}):string[]{
 const items=preview.handover?.items??[];if(!preview.handover?.to)return items.length?['没有可接收的交接管理员，私人工作流和 skill 不转移，随账户清除']:[];
 return items.map(item=>`${uiLabelOf('pack_kind',item.kind)} ${item.title}（${item.pack}@${item.version}）：${uiLabelOf('member_handover_status',item.status)}`);
}
/** Summary lines for team packs, lease prefix registrations and active leases handled during deletion. */
export function assetHandoverLines(preview:Pick<MemberDeletionPreview,'handover_assets'>):string[]{
 const assets=preview.handover_assets;if(!assets)return [];
 const out:string[]=[];
 if(assets.team_packs.length)out.push(`团队包所有者转移（${assets.team_packs.length} 个）：${assets.team_packs.join('、')}`);
 if(assets.lease_prefixes.length)out.push(`租约前缀登记转移（${assets.lease_prefixes.length} 个）：${assets.lease_prefixes.join('、')}`);
 if(assets.active_leases>0)out.push(`将自动释放的活动租约：${assets.active_leases} 个`);
 return out;
}
export const deletionRetryCommand=(member:string,operation:string)=>`circle-hub user delete ${member} --operation-id=${operation} --confirm`;
export async function deletionCheck(records:RecordsKit,by:Principal,member:string,options?:{handoverTo?:string|null}){
 if(!records.memberDeletions)throw new RecordsError('用户删除暂不可用');
 const preview=await records.memberDeletions.preview(by,member,options),operation_id=randomUUID();
 const targetFlag=options?.handoverTo?` --handover-to=${options.handoverTo}`:'';
 return {preview,operation_id,command:deletionRetryCommand(member,operation_id)+`${targetFlag} --expected-state=${preview.state} --epoch=${preview.epoch}`};
}
export async function deleteMember(records:RecordsKit,by:Principal,member:string,operation_id:string,state?:string,epoch?:string,options?:{handoverTo?:string|null}){
 const api=records.memberDeletions;if(!api)throw new RecordsError('用户删除暂不可用');
 const progress=await api.status(by,member);
 if(progress){if(progress.intent.operation_id!==operation_id)throw new ConflictError('删除操作与已记录的操作不符');return api.finish(by,member,operation_id);}
 if(!state||!epoch)throw new ConflictError('确认前须重新检查用户及清除范围');
 const preview=await api.preview(by,member,options);await api.prepare(by,{...preview,handover_to:options?.handoverTo??preview.handover_to,state,epoch,operation_id});
 return api.finish(by,member,operation_id);
}
