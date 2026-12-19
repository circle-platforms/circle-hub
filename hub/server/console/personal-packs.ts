import {packPath,PACK_PLACES,PERSONAL_PUBLISH,personalPackDo} from './pack-display.ts';
// Member publication uses the same publisher as team packs, with an explicit personal namespace and owner-bound stages.
import {grantDialog,checkTable,grantPreviewLocation} from './grant-dialog.ts';
import {currentAudience} from './space-layout.ts';
import { rm } from 'node:fs/promises';
import { KnowledgeGranteeSchema, isKnowledgeGrantAction, uiLabelOf, isPackKind, type PackKind } from '../../../contracts/generated/vocabulary.ts';
import { AccessError, RecordsError } from '../../records/api.ts';
import type { PackListing } from '../../ports.ts';
import { html, page, pageLayout, type Html } from './html.ts';
import { neutralPage, type PageContext, type PageResult } from './context.ts';
import {box,foldedRow,rowList,when} from './ui.ts';
import {field,confirmation,actionLink} from './presentation.ts';
import { count, postForm, submitButton } from './components.ts';
import { skillPath, workflowPath } from './routes.ts';
import { unpackZip } from './upload.ts';
import { PackStaging, stagedDigest } from './staging.ts';
import { BASE } from 'circle-design/base';

export function personalPackForm(ctx:PageContext,action:string,fields:Html,label:string,multipart=false,disabled=false):Html{
  return postForm({
    action: personalPackDo(action),
    csrf: ctx.csrf ?? '',
    fields,
    submit: label,
    multipart,
    disabled,
    danger: action === 'retire' || action === 'revoke',
    primary: action === 'discard' ? false : undefined,
  });
}
export async function personalPublishPage(ctx:PageContext,staging:PackStaging):Promise<PageResult>{
 if(!ctx.deps.registry?.personal)return neutralPage(ctx);
 const stages=staging.list(ctx.principal.id).filter(stage=>stage.space===ctx.principal.id),selected=ctx.url.searchParams.get('stage'),stage=stages.find(stage=>stage.id===selected);
 if(selected&&!stage)return neutralPage(ctx);
 const upload=box({title:'上传',hint:'上传含 pack.json 的 zip；校验通过后暂存 30 分钟，确认发布时再校验一次。我的内容不能请求团队资源、租约或外部操作。'},personalPackForm(ctx,'stage',field('工作流或 skill 的 zip',html`<input type="file" name="archive" accept=".zip,application/zip" required>`),'上传并校验',true));
 const waiting=stages.length===0?'':box({title:'等待发布',meta:`${count(stages.length)} 个`},rowList(stages.map(item=>{const id=html`<input type="hidden" name="stage" value="${item.id}">`;
  return foldedRow({title:item.pack,facts:[`版本 ${item.version}`,html`暂存到 ${when(new Date(item.expires).toISOString())}`],open:item.id===selected,more:html`<div class="${BASE.actions}">${personalPackForm(ctx,'publish',id,'确认发布')}${personalPackForm(ctx,'discard',id,'放弃')}</div>`});}),{label:'等待发布',lined:true,flush:true}),{flush:true});
 return {status:200,body:page(ctx.chrome(`发布我的${uiLabelOf('pack_kind','workflow')}或${uiLabelOf('pack_kind','skill')}`,{active:'workflows',crumbs:[{href:PACK_PLACES.workflow.path,label:PACK_PLACES.workflow.title}],hint:'发布后只有本人可用，之后可以分享给用户；管理员没有默认读权。'}),pageLayout(html`<div class="hub-column">${waiting}${upload}</div>`,{inspector:null}))};
}
export async function personalPackControls(ctx:PageContext,pack:PackListing):Promise<{audience?:string;dialogs:Html;actions:Html}>{
  const personal=ctx.deps.registry?.personal;if(!personal||pack.space!==ctx.principal.id)return {dialogs:html``,actions:html``};
  const fields=html`<input type="hidden" name="pack" value="${pack.id}"><input type="hidden" name="version" value="${pack.version}">`;
  const grants=await personal.grants(ctx.principal,pack.id);
  const audience=await currentAudience(ctx,pack.space,'/',false,pack.id);
  const targets=ctx.url.searchParams.get('grant_audience')==='administrators'?(await ctx.deps.records.principals.list()).filter(u=>!u.disabled&&u.role==='admin'):ctx.url.searchParams.get('grant_member')?[await ctx.deps.records.principals.findByName(ctx.url.searchParams.get('grant_member')!)].filter((u):u is NonNullable<typeof u>=>!!u&&!u.disabled):undefined;
  const sharingDialog=await grantDialog(ctx,{id:'grant-pack',workflow:true,trigger:false,content:pack.title+' · 仅可使用',current:audience.text,checks:await personal.precheckGrant(ctx.principal,pack.id,targets),grants,fields,form:(action,controls,label,disabled)=>personalPackForm(ctx,action,controls,label,false,disabled)});
  const canPublish=await ctx.deps.records.authorizations.canPublish(ctx.principal.id);
  const checked=ctx.url.searchParams.get('promote')==='1'?await personal.precheckPromotion(ctx.principal,pack.id+'@'+pack.version):null;
  const preview=checked?confirmation('promote-personal-pack','发布到团队',html`<p>我的版本与分享保留；团队版本独立，确认时重新检查。</p>`,personalPackForm(ctx,'promote',fields,'确认发布到团队',false,!checked.ok),{tone:'share',size:'md',body:html`<p>我的：保留不变 · ${audience.text}</p><p>团队：${uiLabelOf('audience_scope','team')}</p>${checkTable(checked.checks)}`}):html``;
  const retire=pack.withdrawn?html``:confirmation('retire-personal-pack','退役我的版本',html`<p>退役后这个版本不再可用于新任务；已有任务照旧可读、可完成，版本记录仍按原摘要读取。</p>`,personalPackForm(ctx,'retire',fields,'退役此版本'),{tone:'danger'});
  return {audience:audience.text,dialogs:html`${sharingDialog}${preview}${retire}`,actions:html`${pack.withdrawn?'':actionLink('#retire-personal-pack','退役…','danger')}${actionLink('#grant-pack','分享…')}${canPublish?actionLink(packPath(pack)+'?'+new URLSearchParams({space:pack.space!,promote:'1'})+'#promote-personal-pack','分享到公共空间…'):html`<span title="没有发布权">${submitButton('分享到公共空间…', { secondary: true, disabled: true })}</span>`}`};

}
async function personalPackReturn(ctx:PageContext,packId:string,kindHint?:PackKind):Promise<{list:string;detail:string}>{
  const listings=await ctx.deps.packs.list(ctx.principal);
  const found=listings.find(row=>row.id===packId&&row.space===ctx.principal.id)??listings.find(row=>row.id===packId);
  const kind=found?.kind??kindHint;
  const place=kind==='skill'?PACK_PLACES.skill:PACK_PLACES.workflow;
  const detail=found?packPath(found):(kind==='skill'?skillPath(packId):workflowPath(packId));
  return {list:place.path,detail};
}
export async function performPersonalPackAction(ctx:PageContext,action:string,values:{get(key:string):string|null|undefined},staging:PackStaging,upload?:{bytes:Buffer}):Promise<string>{
  const personal=ctx.deps.registry?.personal;if(!personal)throw new AccessError('对象不存在或无权读取');
  const get=(key:string)=>values.get(key)??'';
  if(action==='stage'){
    if(!upload)throw new RecordsError('请选择发布内容 zip');
    const unpacked=await unpackZip(upload.bytes);let kept=false;
    try{const checked=await personal.check(ctx.principal,unpacked.dir);if(!checked.ok)throw new RecordsError('发布校验有错误：'+checked.problems.map(row=>row.rule).join('、'));const stage=await staging.add(ctx.principal.id,unpacked,ctx.principal.id);kept=stage!==null;if(!stage)throw new RecordsError('暂存未完成，请重新上传');}finally{if(!kept)await rm(unpacked.root,{recursive:true,force:true});}
    return PERSONAL_PUBLISH;
  }
  if(action==='publish'||action==='discard'){
    const opened=await staging.open(get('stage'),ctx.principal.id);if(opened?.stage.space!==ctx.principal.id)throw new AccessError('对象不存在或无权读取');
    const taken=await staging.take(get('stage'),ctx.principal.id);if(!taken)throw new AccessError('对象不存在或无权读取');
    const kind=taken.stage.kind&&isPackKind(taken.stage.kind)?taken.stage.kind:undefined;
    try{if(action==='publish'){if((await stagedDigest(taken.dir))?.digest!==taken.stage.digest)throw new RecordsError('暂存内容发生变化，请重新上传并校验');const published=await personal.publish(ctx.principal,taken.dir);if(!published.ok)throw new RecordsError('发布校验有错误：'+published.problems.map(row=>row.rule).join('、'));}}finally{await taken.done();}
    return (await personalPackReturn(ctx,taken.stage.pack,kind)).list;
  }
  const pack=get('pack');
  const paths=await personalPackReturn(ctx,pack);
  if(action==='grant'&&get('preview_grant')==='1')return grantPreviewLocation(paths.detail,{space:ctx.principal.id},'grant-pack',values);
  if(isKnowledgeGrantAction(action)){
    const audience=KnowledgeGranteeSchema.parse(get('audience'));
    const member=get('member_id')||(get('member')?(await ctx.deps.records.principals.findByName(get('member')))?.id:null);
    await personal.grant(ctx.principal,pack,{audience,member:member??null,revoke:action==='revoke'});
  }else if(action==='retire')await personal.retire(ctx.principal,pack,get('version'));
  else if(action==='promote'){const published=await personal.promote(ctx.principal,pack+'@'+get('version'));if(!published.ok)throw new RecordsError('发布校验有错误：'+published.problems.map(row=>row.rule).join('、'));return paths.detail;}
  else throw new AccessError('对象不存在或无权读取');
  return paths.detail+'?space='+encodeURIComponent(ctx.principal.id);
}
