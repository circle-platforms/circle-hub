// Current synthetic author samples; no historical results or legacy bytes are rewritten.
import {writeFileSync} from 'node:fs';
import {fixture,cleanup} from './authority-scope.ts';
import {objectSources,PROFILE_DOC,withSubjectDocs} from '../functions/test-support.ts';
import {runtimeDigest} from '../functions/runtime-contract.ts';
const save=(name:string,input:{subject:unknown;objects:Record<string,unknown>},code?:string,check='commands_catalog')=>writeFileSync(new URL(`../samples/${code?'negative':'positive'}/typed-${name}.json`,import.meta.url),JSON.stringify({id:name.replaceAll('-','_')+'_'+(code?'negative':'positive'),source:'author',check,note:'合成闭集命令范围、逆序清理、作者次数与自动化测试环境容量',subject:input.subject,sources:objectSources(input.objects),expect:[{verdict:code?'refute':'support',...(code?{code}:{}),item:'doc-1:c-1',tier:'blocking'}]},null,2)+'\n');
const valid=['demo pool add one 10',cleanup('no demo pool add one')];
save('scope-authorized',fixture(valid).input);
save('scope-missing-cleanup',fixture(['demo pool add one 10']).input,'case-compile.method_forbidden');
save('scope-deleted-occurrence',fixture(valid,['demo pool add one 10','demo pool add one 10']).input,'case-compile.method_forbidden');
const capacity=withSubjectDocs(fixture(valid).input,{profile:{...structuredClone(PROFILE_DOC),seats:[{...PROFILE_DOC.seats[0],ordinal:2}]}});save('scope-bed-capacity',capacity,'case-compile.bed_unknown','contract_shape');
const example=fixture(valid).contract;example.contract_sha256=runtimeDigest(example);writeFileSync(new URL('../examples/runtime-contract-scope.json',import.meta.url),JSON.stringify(example,null,2)+'\n');
const forbidden=fixture(['demo poolish add one 10']).input;save('scope-authorized',forbidden,'case-compile.method_forbidden');
save('scope-missing-cleanup',fixture(valid).input);
save('scope-deleted-occurrence',fixture(['demo pool add one 10','demo pool add one 11',cleanup('no demo pool add one'),cleanup('no demo pool add one')],['demo pool add one 10','demo pool add one 10']).input);
save('scope-bed-capacity',fixture(valid).input,undefined,'contract_shape');
