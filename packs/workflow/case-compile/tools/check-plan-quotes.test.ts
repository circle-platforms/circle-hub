import assert from 'node:assert/strict';
import {mkdtemp,mkdir,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test} from 'node:test';
import {checkPlanObject,main} from './check-plan.ts';
import {caseGroup,frozenRun,writeSources} from '../testing/frozen-run.ts';
import {lockedTreeOf,nodesText,RUN,type FlatCatalog} from '../testing/locked-tree.ts';
import {knowledgeFiles} from '../functions/generated/skills/command-tools/command-check/knowledge-text.ts';
import {fixture,positiveBlocks,quote as blockQuote} from '../testing/blocks.ts';
import {assertEnglish} from '../testing/english.ts';
import {APPENDIX,CHAPTER,ECHOED,FLAGS_INTRO,HOST_ROW,HOST_SIGNED,MANUAL,PUBLISH,REPEATED,SIGN,manualReference} from '../testing/manual-fixture.ts';

const LEASES={now:'2026-10-23T02:00:00.000Z',entries:[]};
const f=fixture();
const ROOT=f.catalog.root;
const CATALOG:FlatCatalog={...(f.catalog as unknown as FlatCatalog),manual:MANUAL};
const ref=(words:readonly string[],statement:string)=>manualReference(ROOT,words,statement);
const cg=caseGroup({contract:f.contractDoc,profile:f.profileDoc,manifest:f.inventory},{leases:LEASES});
const run=()=>frozenRun({groups:[cg.group],sources:cg.sources,items:[{id:'synthetic-case',label:'合成用例',location:'src:'+'a'.repeat(64)+'/kityminder@1/n/expected',fields:f.fields}],root:ROOT,command_policy:(f.catalog as {policy:unknown}).policy});
const planOf=(quotes:Array<{reference:string;text:string}>)=>{
 const data=positiveBlocks().CONFIG;
 data.block_context!.causal_links=quotes.map(quote=>({from:'configure',to:'observe',quote}));
 return {item:'synthetic-case',handling:'handled',slots:{plan:[{text:'合成块计划',quotes:[blockQuote()],data}]}};
};
const check=(quotes:Array<{reference:string;text:string}>)=>checkPlanObject('plan.json',planOf(quotes),run(),lockedTreeOf(CATALOG),undefined,undefined,cg.objects);
const quotesOf=(result:ReturnType<typeof check>)=>result.problems.filter(row=>row.code==='QUOTE_MISMATCH');

test('a quote the entry it cites holds passes, and the plan check says it ran the Hub\'s quotation check',()=>{
 const result=check([{reference:ref(CHAPTER,PUBLISH),text:PUBLISH},{reference:ref(CHAPTER,HOST_ROW),text:'该参数指定一个已存在的演示域名。'}]);
 assert.deepEqual(result.problems,[],JSON.stringify(result.problems));assert.equal(result.ok,true);
 const row=result.hub_checks!.find(value=>value.check==='expected_quotes')!;assert.equal(row.ran,true,JSON.stringify(row));
 assert.deepEqual(row.unread!.map(value=>value.pointer),['frozen item /fields/expected_nodes/0'],JSON.stringify(row));
 assert.match(result.disclosure!,/expected_quotes/);
});

test('the quotes the claim itself carries are the Hub\'s own step when it takes a submission: the plan check says it does not run it, and says nothing when the claim has none',()=>{
 const withQuotes=check([{reference:ref(CHAPTER,PUBLISH),text:PUBLISH}]);
 assert.match(withQuotes.disclosure!,/1 top-level claim quote\(s\) are checked by Hub on submission/);
 const plan=planOf([{reference:ref(CHAPTER,PUBLISH),text:PUBLISH}]);delete (plan.slots.plan[0] as Record<string,unknown>).quotes;
 const without=checkPlanObject('plan.json',plan,run(),lockedTreeOf(CATALOG),undefined,undefined,cg.objects);
 assert.equal(without.ok,true);assert.ok(!without.disclosure!.includes('top-level claim quote'),without.disclosure);
});

test('the sentence of one entry cited with the reference of the entry beside it is refused with the reference that holds it (round 37)',()=>{
 const neighbour=ref(CHAPTER,HOST_ROW),right=ref(CHAPTER,PUBLISH);
 const result=check([{reference:neighbour,text:PUBLISH}]);
 const [own,...rest]=quotesOf(result);assert.ok(own,JSON.stringify(result.problems));assert.deepEqual(rest,[]);
 assert.equal(result.ok,false);assert.equal(own.verdict,'fail');
 assert.equal(own.pointer,'/block_context/causal_links/0/quote/reference','the field to change is the reference');
 assertEnglish(own.message);assert.ok(own.message.startsWith(`the quote "${PUBLISH}" does not stand in the fragment it cites (at /slots/plan/0/data/block_context/causal_links/0/quote/reference; got ${neighbour})`),own.message);
 assert.ok(own.message.includes(`The fragment reads "${HOST_ROW}"`),own.message);
 assert.ok(own.message.endsWith(`Next: the sentence stands at ${right}; set reference to that`),own.message);
 assert.ok(!own.message.includes(neighbour+' ('),'the cited reference is not offered back');
});

test('the same sentence at several places is refused at each, and several entries that hold it are all named, the chapter of the cited entry first',()=>{
 const neighbour=ref(CHAPTER,HOST_ROW),chapter=ref(CHAPTER,ECHOED),appendix=ref(APPENDIX,REPEATED);
 const result=check([{reference:neighbour,text:ECHOED},{reference:chapter,text:ECHOED},{reference:neighbour,text:ECHOED}]);
 assert.deepEqual(quotesOf(result).map(row=>row.pointer),['/block_context/causal_links/0/quote/reference','/block_context/causal_links/2/quote/reference']);
 const own=quotesOf(result)[0];
 assertEnglish(own.message);assert.ok(own.message.includes(`allowed: ${chapter}`)&&own.message.includes(appendix),own.message);
 assert.ok(own.message.indexOf(chapter)<own.message.indexOf(appendix),'the entry of the cited chapter comes first');
 assert.ok(own.message.includes('at the 2 places allowed above; set reference to one of them'),own.message);
});

test('a sentence that stands in no entry is refused and told it has to be copied from the knowledge, with the reference left alone',()=>{
 const cited=ref(CHAPTER,SIGN),made=SIGN.replace('合成签名','合成的签名');
 const result=check([{reference:cited,text:made}]);
 const [own]=quotesOf(result);assert.ok(own,JSON.stringify(result.problems));
 assert.equal(own.pointer,'/block_context/causal_links/0/quote/text','nothing else holds the text: the text is what has to change');
 assertEnglish(own.message);assert.ok(own.message.startsWith(`the quote "${made}" does not stand in the fragment it cites`),own.message);
 assert.ok(own.message.includes('copy the sentence word for word')&&own.message.includes('stands nowhere in the download'),own.message);
 assert.ok(!own.message.includes('set reference to'),own.message);
});

test('the other refusals of the Hub\'s quotation check are made here too: a reference that is no reference, an entry the tree does not have, a standalone entry and an empty quote',()=>{
 const good=ref(CHAPTER,PUBLISH),missing=good.replace(/@[0-9a-f]{64}$/,'@'+'c'.repeat(64));
 const result=check([
  {reference:good.replace('Widget%20Signing','Widget Signing'),text:PUBLISH},
  {reference:missing,text:PUBLISH},
  {reference:'entry:'+'d'.repeat(64),text:PUBLISH},
  {reference:good,text:'   '},
 ]);
 const rows=quotesOf(result),words=[['src:<digest>, tree:<root>/<path>@<entry>'],['leads to no fragment',missing],['an entry: reference alone'],['the quote is empty']];
 assert.deepEqual(rows.map(row=>row.pointer.split('/').slice(3).join('/')),['0/quote/reference','1/quote/reference','2/quote/reference','3/quote/text']);
 for(const [at,row] of rows.entries()){assertEnglish(row.message);for(const word of words[at]!)assert.ok(row.message.includes(word),`${word} in ${row.message}`);}
});

test('a flagged status line and an introduction beside each other: the three sentences of round 37 are each refused with the entry that holds them',()=>{
 const result=check([{reference:ref(CHAPTER,HOST_ROW),text:SIGN},{reference:ref(CHAPTER,HOST_ROW),text:PUBLISH},{reference:ref(CHAPTER,FLAGS_INTRO),text:HOST_SIGNED}]);
 const rows=quotesOf(result);assert.equal(rows.length,3,JSON.stringify(result.problems));
 for(const [index,[statement,words]] of ([[SIGN,CHAPTER],[PUBLISH,CHAPTER],[HOST_SIGNED,CHAPTER]] as const).entries())assert.ok(rows[index].message.includes(`the sentence stands at ${ref(words,statement)}`),rows[index].message);
});

async function runCli(argv:string[]):Promise<{code:number;stdout:string;stderr:string}>{
 const out:string[]=[],err:string[]=[],stdoutWrite=process.stdout.write.bind(process.stdout),stderrWrite=process.stderr.write.bind(process.stderr);
 process.stdout.write=((chunk:string|Uint8Array)=>{out.push(String(chunk));return true;}) as typeof process.stdout.write;
 process.stderr.write=((chunk:string|Uint8Array)=>{err.push(String(chunk));return true;}) as typeof process.stderr.write;
 try{return {code:await main(argv),stdout:out.join(''),stderr:err.join('')};}finally{process.stdout.write=stdoutWrite;process.stderr.write=stderrWrite;}
}

test('from a run download the refusal says which lines of knowledge/manual.txt the entry stands on, and says nothing of lines when the file is not there',async()=>{
 // A download of an earlier pack has the line of the children in Chinese. A compile that goes on with it is told the same lines.
 for(const form of ['today','earlier'] as const){
 const dir=await mkdtemp(join(tmpdir(),'plan-quote-lines-'));
 try{
  const bytes=Buffer.from(nodesText(CATALOG,RUN));
  const files=knowledgeFiles(bytes,RUN).outputs.map(file=>form==='today'||!file.name.endsWith('.txt')?file:{...file,bytes:Buffer.from(Buffer.from(file.bytes).toString('utf8').replace(/^  children \((\d+)\): (.*)$/gm,(_line,n:string,names:string)=>`  子节点 ${n} 个：${names.split(', ').join('、')}`))});
  assert.equal(files.some(file=>file.name.endsWith('.txt')&&/^  子节点 \d+ 个：/m.test(Buffer.from(file.bytes).toString('utf8'))),form==='earlier');
  await mkdir(join(dir,'knowledge'));
  for(const file of files)await writeFile(join(dir,file.name),file.bytes);
  await writeFile(join(dir,'run.json'),JSON.stringify(run()));
  await writeSources(dir,cg.sources,cg.objects);
  const planFile=join(dir,'plan.json');
  await writeFile(planFile,JSON.stringify(planOf([{reference:ref(CHAPTER,HOST_ROW),text:PUBLISH},{reference:ref(CHAPTER,FLAGS_INTRO),text:HOST_SIGNED}])));
  const refused=await runCli(['--file',planFile,'--run',dir]);
  assert.equal(refused.code,1,refused.stderr);
  const report=JSON.parse(refused.stdout) as {ok:boolean;problems:Array<{code:string;pointer:string;message:string}>;disclosure:string};
  assert.deepEqual([Object.keys(report).slice(0,3),report.ok,'hub_checks' in report],[['mode','ok','problems'],false,false],'a writer reads what is wrong first, and which checks ran once');
  assert.match(report.disclosure.split(' against the frozen run;')[0]!,/^Checked .*\bexpected_quotes\b/);
  const quotes=report.problems.filter(row=>row.code==='QUOTE_MISMATCH');assert.equal(quotes.length,2,JSON.stringify(report.problems));
  const text=Buffer.from(files.find(file=>file.name===join('knowledge','manual.txt'))!.bytes).toString('utf8').split('\n');
  for(const [problem,statement] of [[quotes[0]!,PUBLISH],[quotes[1]!,HOST_SIGNED]] as const){
   const at=text.findIndex(line=>line.startsWith(`· Ref ${ref(CHAPTER,statement)}`))+1;assert.ok(at>1,statement);
   assert.equal(text[at],statement,'the statement is the line under the heading');
   assert.ok(problem.message.includes(`${ref(CHAPTER,statement)} (knowledge/manual.txt lines ${at}-${at+1}); set reference to that`),problem.message);
  }
  assert.ok(refused.stderr.includes('/block_context/causal_links/0/quote/reference:'),refused.stderr);
  await rm(join(dir,'knowledge','manual.txt'));await rm(join(dir,'knowledge','commands.txt'));
  const bare=JSON.parse((await runCli(['--file',planFile,'--run',dir])).stdout) as typeof report;
  const own=bare.problems.filter(row=>row.code==='QUOTE_MISMATCH')[0]!;
  assert.ok(own.message.includes(`the sentence stands at ${ref(CHAPTER,PUBLISH)}; set reference to that`)&&!own.message.includes(' lines '),own.message);
 }finally{await rm(dir,{recursive:true,force:true});}
 }
});
