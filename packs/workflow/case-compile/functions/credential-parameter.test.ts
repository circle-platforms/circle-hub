import assert from 'node:assert/strict';
import {test} from 'node:test';
import {checkCommandsKnown} from './checks.ts';
import {policyOf} from './authoring-brief.ts';
import {policy,fixture,cleanup} from '../testing/authority-scope.ts';

// The owner's answer of 2026-12-20 (item 8): a command written with a password parameter is neither refused nor rewritten, and what a
// product pack declares in command_policy.credentials (the positions of passwords) no longer decides anything in a compile. Until then the
// plan check refused such a command (decision 235, rule one: the command is not sent to a device).
const SOURCE='the synthetic manual row of demo pool add: the second parameter is the passphrase of the pool';
type Catalog={policy:Record<string,unknown>};
function declared(lines:Parameters<typeof fixture>[0],parameter:number,prefix='/commands/demo/pool/add'){
 const value=fixture(lines);
 (value.input.subject.command_catalog as Catalog).policy={...policy,credentials:[{command_prefix:prefix,parameter,source:SOURCE}]};
 return value.input;
}
const PLAN=['demo pool add one 10',cleanup('no demo pool add one')];

test('a command written with a parameter the product declares as a credential passes the checks it was refused by',()=>{
 const rows=checkCommandsKnown(declared(PLAN,1));
 assert.ok(rows.every(row=>row.verdict==='pass'),JSON.stringify(rows));
 assert.ok(!rows.some(row=>/口令位|command_policy\.credentials/.test(row.statement)),'no row speaks of the declaration');
});

test('the declaration changes no verdict: the same plan reads the same where it names the written parameter, another parameter, another command, or nothing',()=>{
 const none=checkCommandsKnown(fixture(PLAN).input).map(row=>[row.verdict,row.statement]);
 assert.ok(none.length>0);
 for(const input of [declared(PLAN,1),declared(PLAN,5),declared(PLAN,1,'/commands/demo/poolish/add')])
  assert.deepEqual(checkCommandsKnown(input).map(row=>[row.verdict,row.statement]),none);
});

test('the writer\'s brief does not read the declaration',()=>{
 assert.deepEqual(policyOf({...policy,credentials:[{command_prefix:'/commands/demo/pool/add',parameter:1,source:SOURCE}]}),policyOf(policy));
});
