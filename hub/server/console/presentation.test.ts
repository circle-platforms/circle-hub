import assert from 'node:assert/strict';
import {test} from 'node:test';
import {parse,type DefaultTreeAdapterMap} from 'parse5';
import {html,table} from './html.ts';
import {issuedToken,technical,sourceBlock} from './presentation.ts';
import type { PageContext } from './context.ts';
import {byRole,read} from './testing-read.ts';
import {tableWrapClass} from 'circle-design/components/data-table';

type Node=DefaultTreeAdapterMap['node'];
const text=(node:Node):string=>'value' in node?node.value:'childNodes' in node?node.childNodes.map(text).join(''):'';
const visible=(node:Node):string=>{
 if('tagName' in node&&node.tagName==='details'&&!node.attrs.some(a=>a.name==='open'))return node.childNodes.filter(child=>'tagName' in child&&child.tagName==='summary').map(text).join('');
 return 'value' in node?node.value:'childNodes' in node?node.childNodes.map(visible).join(''):'';
};

test('technical identifiers require an explicit view while the table retains a named scrolling region and selected canonical links',()=>{
 const hash='a'.repeat(64),url='/console/knowledge/space?scope=personal&root='+hash+'&entry='+hash;
 const source=table(['名称','版本'],[['合成知识',technical(html`<code>${hash}</code>`,'查看')]],'',undefined,{selected:0,hrefs:[url]}).text;
 assert.doesNotMatch(visible(parse(source)),new RegExp(hash));
 assert.match(visible(parse(source)),/合成知识查看/);
 // The console's tables are as wide as their columns' text unless a page says the table fills its region.
 assert.equal(byRole(source,'region','表格').length,1,'a table scrolls in a region a keyboard reaches');assert.ok(read(source).some(el=>el.attrs.class===tableWrapClass({content:true,legible:true})),'as wide as its columns, in the legible size');assert.equal(byRole(source,'table').length,1);
 assert.equal(read(source).filter(el=>el.attrs['aria-selected']==='true').length,1);
 assert.match(source,/data-row-href="\/console\/knowledge\/space\?scope=personal&amp;root=/);
 assert.match(source,/<th scope="col">名称<\/th>/);
});

test('source panels use authorized readable names and exact quotations, with references behind view entries',async()=>{
 const sha='b'.repeat(64),quote='<合成逐字引文>';
 const ctx={principal:{id:'reader'},deps:{knowledge:{spaces:{source:async(_who:unknown,digest:string)=>{assert.equal(digest,sha);return {artifact:{body:{name:'合成来源.txt'}}};}}}}} as unknown as PageContext;
 const rendered=(await sourceBlock(ctx,'src:'+sha,quote)).text;
 // The link names the original it opens, in text kept for screen readers: several sources on a page carry the same words.
 assert.match(visible(parse(rendered)),/合成来源.txt打开原文：合成来源.txt<合成逐字引文>查看引用/);
 assert.ok(byRole(rendered,'link').some(a=>a.text==='打开原文：合成来源.txt'),'the link names the original it opens');
 assert.doesNotMatch(visible(parse(rendered)),new RegExp(sha));
 assert.match(rendered,/&lt;合成逐字引文&gt;/);
 ctx.deps.knowledge.spaces!.source=async()=>null;
 const unavailable=(await sourceBlock(ctx,'src:'+sha)).text;
 assert.match(visible(parse(unavailable)),/无法打开/);assert.doesNotMatch(visible(parse(unavailable)),new RegExp(sha));
 assert.doesNotMatch(unavailable,/合成来源.txt|打开原文/);
});

test('a newly issued token is masked, never in the page\'s words, and plain only where no script runs',()=>{
 const token='A'.repeat(43),shown=issuedToken('t',token,'只显示这一次').text;
 assert.match(shown,new RegExp(`<input id="t" type="password" readonly[^>]* value="${token}"`));
 assert.equal(shown.split(token).length-1,2,'the field and the part for a page without script');
 assert.ok(!shown.replace(/<noscript>[\s\S]*<\/noscript>/,'').replace(/<input[^>]*>/,'').includes(token));
});
