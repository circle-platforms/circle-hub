import type { LeaseOp } from '../../../../contracts/generated/vocabulary.ts';
// Ownership plans and disclosure use only the frozen, already-authorized lease context.
import type { FrozenLeases, Normalized, PlanFailure } from './conclude.ts';
import type { ManifestBed } from './manifest.ts';

/**
 * The minute an instant falls in, in UTC: a pack function runs with its zone fixed to UTC (the sandbox sets TZ), so it cannot write the local time of
 * whoever reads it, and what it writes must not depend on the machine that checks it again. The sentence that uses it says the zone.
 */
export function minuteUtc(iso:string):string{
  const at=new Date(iso);
  if(Number.isNaN(at.getTime()))return iso;
  const two=(value:number):string=>String(value).padStart(2,'0');
  return `${at.getUTCFullYear()}-${two(at.getUTCMonth()+1)}-${two(at.getUTCDate())} ${two(at.getUTCHours())}:${two(at.getUTCMinutes())}`;
}

/**
 * What a member is told of who holds the devices of an environment. The owner's ruling of 2026-11-30: a member sees the occupancy, who holds it and
 * since when, only of the environments assigned to him or his team. The Hub marks the holder on a row of the lease view only for a member who may act on
 * its key (an administrator, the owner of the registration, whom an executor of the environment is given to), so a row with a holder is told in full
 * and a row without one is told only to be taken. The number of a run is the Hub's, not a member's: it is in no line, and neither is the number of a job.
 */
export function occupancyText(bed:ManifestBed,frozen:FrozenLeases):string[]{
  const prefix=`bed/${bed.name}/`;
  const registered=frozen.registrations?.find(row=>row.prefix===prefix);
  const lines=[registered?.mine?'你登记的':registered?'有主人':'未登记'];
  let withheld=false;
  for(const device of bed.devices){
    const row=frozen.entries.find(r=>r.key===prefix+device.name&&(r.until===null||Date.parse(r.until)>Date.parse(frozen.now)));
    if(!row){lines.push(`${device.name}：Hub 记录里空闲（未排除本地操作）`);continue;}
    if(row.holder===undefined){withheld=true;lines.push(`${device.name}：Hub 记录里被占用（未排除本地操作）`);continue;}
    lines.push(`${device.name}：Hub 记录里被 ${row.holder.name} 占用，${row.since===undefined?'起始时刻历史记录未提供，需重开运行读取':`自 ${minuteUtc(row.since)}（UTC）起`}（未排除本地操作）`);
    if((row.jobs??[]).length>0)lines.push(`${device.name} 上有 ${row.jobs!.length} 个作业还没有终态`);
  }
  if(withheld)lines.push('谁占用、自何时起，只对分配了这套环境的成员说明');
  return lines;
}

export type OwnershipRequest={op:Extract<LeaseOp,'register'>;prefix:string}|{op:Extract<LeaseOp,'unregister'>;prefix:string;reason:string}|{op:Extract<LeaseOp,'force_release'>;keys:string[];reason:string};
export interface OwnershipFields extends Record<string,unknown>{action:Normalized['action'];bed:string;keys:string[];reason:string;conclusion:string;}
export function ownershipPlan(beds:ManifestBed[],params:Normalized,frozen:FrozenLeases|undefined,forceReleasePrefixes?:readonly string[]|null):
 {ok:true;fields:OwnershipFields;request:OwnershipRequest}|{ok:false;failure:PlanFailure}{
  const fail=(code:string,message:string,fix:string):{ok:false;failure:PlanFailure}=>({ok:false,failure:{code,message,fix}});
  const bed=beds.find(b=>b.name===params.bed);
  if(!bed)return fail('test-bed.unknown_bed','当前清单里没有这个自动化测试环境','bed 写当前清单里的自动化测试环境名');
  if(!frozen||!Array.isArray(frozen.registrations))return fail('test-bed.no_ownership','缺少冻结的登记表','请管理员启用登记视图后重开这次运行');
  const prefix=`bed/${bed.name}/`;const registered=frozen.registrations.find(row=>row.prefix===prefix);
  let request:OwnershipRequest;let keys:string[]=[];let conclusion:string;
  if(params.action==='register'){
    if(frozen.registrations.some(row=>row.prefix.startsWith(prefix)||prefix.startsWith(row.prefix)))return fail('test-bed.already_owned','这个自动化测试环境已经有主人','请管理员核对并纠正登记，不要重复登记');
    request={op:'register',prefix};conclusion=`登记 ${bed.name} 到你名下`;
  }else if(params.action==='unregister'){
    if(!registered?.mine)return fail('test-bed.not_owner','这个自动化测试环境不是你登记的','由登记主人或管理员带理由注销');
    request={op:'unregister',prefix,reason:params.reason};conclusion=`注销你登记的 ${bed.name}（理由：${params.reason}）`;
  }else{
    const mayForceRelease=Boolean(registered?.mine)||(Array.isArray(forceReleasePrefixes)&&forceReleasePrefixes.includes(prefix));
    if(!mayForceRelease)return fail('test-bed.not_owner','这个自动化测试环境不是你登记的','由登记主人、获分配成员强制释放，或请管理员处置');
    if(params.devices?.some(name=>!bed.devices.some(device=>device.name===name)))return fail('test-bed.bad_devices','设备不在这个自动化测试环境的清单里','devices 写这个自动化测试环境里的设备名');
    keys=params.devices?params.devices.map(name=>prefix+name):frozen.entries.filter(row=>row.key.startsWith(prefix)&&(row.until===null||Date.parse(row.until)>Date.parse(frozen.now))).map(row=>row.key).sort();
    if(!keys.length||keys.some(key=>!frozen.entries.some(row=>row.key===key&&(row.until===null||Date.parse(row.until)>Date.parse(frozen.now)))))return fail('test-bed.not_occupied','要释放的键没有当前占用','重新搜索自动化测试环境，核对当前占用后再决定');
    request={op:'force_release',keys,reason:params.reason};conclusion=`强制释放 ${bed.name}：${keys.join('、')}（理由：${params.reason}）`;
  }
  return {ok:true,fields:{action:params.action,bed:bed.name,keys,reason:params.reason,conclusion},request};
}
