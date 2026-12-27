import { RecordsError } from '../../hub/records/api.ts';
// Decision 131 phase 2 over the real assembly and official MCP client, with no products or business systems.
import assert from 'node:assert/strict';
import { after, before, describe, it, test } from 'node:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { writePack } from '../../hub/runs/packs/testing/builder.ts';
import { reviewPack, REVIEW_PACK, locatePack, LOCATE_PACK } from '../../hub/server/assemble/test-packs.ts';
import { openConsole, type ConsoleClient } from './support/console.ts';
import { withoutNonces } from '../../hub/server/console/testing-security.ts';
import { wordingProblems } from '../../hub/server/console/testing-wording.ts';
import { productPack, writePack as writeBuiltPack } from '../../hub/runs/packs/testing/builder.ts';
import { createTestHub, type TestHub } from '../../hub/server/testing-real.ts';
import { connect, type McpClient, type Answer, type Outputs } from './support/mcp.ts';
import { citationIndex } from '../../hub/runs/api.ts';
let packDirectory: string;
let hub: TestHub, owner: Awaited<ReturnType<TestHub['createUser']>>, other: typeof owner;
let client: McpClient, outsider: McpClient, admin: McpClient;
before(async () => {
  packDirectory = await mkdtemp(join(tmpdir(), 'knowledge-spaces-packs-'));
  const pack = await writePack(join(packDirectory, 'review'), reviewPack());
  const locate=await writePack(join(packDirectory,'locate'),locatePack());
  hub = await createTestHub({ repositoryPacks: false, packs: [pack.dir,locate.dir], limits: { maxUploadBytes: 256 * 1024 }, stubs: false, mindmapSkill: true, workbookSkill: false, xmlSkill: false, htmlSkill: false });
  owner = await hub.createUser('合成空间成员');
  other = await hub.createUser('合成空间读者');
  client = await connect(hub, owner.token);
  outsider = await connect(hub, other.token);
  admin = await connect(hub, hub.admin.token);
});
after(async () => { await client?.close(); await outsider?.close(); await admin?.close(); await hub?.close(); await rm(packDirectory, { recursive: true, force: true }); });
test('personal entry writes, scoped full-text search and revoked tree references cross all package boundaries', async () => {
  const saved = await client.call('upload_file', { personal_entry: { kind: 'observation', statement: '合成空间中保存的可检索观察', path: '/notes' } });
  assert.equal(saved.isError, false, saved.text);
  const entry = saved.out.personal_entry;
  assert.ok(entry);
  assert.equal(entry.status, 'unverified');
  assert.match(saved.text, /^The entry is saved in your personal space: tree:/);
  const read = await client.call('get_nodes', { space: owner.user.id, paths: ['/notes'] });
  assert.equal(read.isError, false, read.text);
  assert.equal(read.out.nodes?.[0].entries[0].entry, entry.entry);
  assert.equal(read.out.nodes?.[0].entries[0].status, 'unverified');
  const search = await client.call('get_nodes', { search: '可检索观察', scope: 'personal' });
  assert.equal(search.isError, false, search.text);
  assert.equal(search.out.matches?.length, 1);
  for (const reader of [client, admin])
    assert.equal((await reader.call('get_nodes', { reference: 'rec:' + entry.root })).isError, true, 'raw records never bypass path authorization');
  for (const denied of [outsider, admin]) {
    const answer: Answer<Outputs['get_nodes']> = await denied.call('get_nodes', { reference: entry.reference });
    assert.equal(answer.isError, true);
    assert.ok(!answer.text.includes('保存的可检索观察'));
  }
  await hub.hub.knowledge.spaces!.grant(owner.principal, { path: '/notes', audience: 'member', member: other.user.id });
  assert.equal((await outsider.call('get_nodes', { reference: entry.reference })).isError, false);
  assert.equal((await outsider.call('get_nodes', { search: '可检索观察', scope: 'shared' })).out.matches?.length, 1);
  const resolved = await outsider.call('resolve_reference', { root: entry.root, text: entry.reference });
  assert.equal(resolved.isError, false, resolved.text);
  assert.equal(resolved.out.resolution, 'resolved');
  // What the owner does not share and what is not there look the same to the reader of another folder, by a path and by a reference.
  const root = (await client.call('upload_file', { personal_entry: { kind: 'observation', statement: '合成没有共享的观察', path: '/kept' } })).out.personal_entry!.root;
  const told = async (path: string) => Promise.all([{ root, paths: [path], depth: 0 }, { reference: `tree:${root}${path}` }].map(async (asked) => (await outsider.call('get_nodes', asked)).out.errors));
  assert.deepEqual((await told('/kept')).map(([error]) => error?.code), ['SOURCE_UNAVAILABLE', 'SOURCE_UNAVAILABLE']);
  // The administrator's log has the cause, and not the name of the folder.
  const reasons = (await hub.records.callLog.query(hub.admin.principal, { tool: 'get_nodes', limit: 2 })).items.map((row) => (row.admin_reasons ?? []).join('\n'));
  assert.ok(reasons.length === 2 && reasons.every((text) => text.includes(`not shared with ${other.user.id}`) && !text.includes('/kept')), reasons.join('\n\n'));
  assert.deepEqual(await told('/kept'), await told('/nowhere'));
  await hub.hub.knowledge.spaces!.grant(owner.principal, { path: '/notes', audience: 'member', member: other.user.id, revoke: true });
  // With nothing shared any more the root itself is told neither as there nor as absent (D05 R[3]).
  const ended = [await outsider.call('get_nodes', { reference: entry.reference }), await outsider.call('get_nodes', { root }), await outsider.call('resolve_reference', { root, text: entry.reference })];
  assert.deepEqual(ended.map(({ out }) => out.errors[0]?.code), ['SOURCE_UNAVAILABLE', 'SOURCE_UNAVAILABLE', 'SOURCE_UNAVAILABLE']);
  const refused = await client.call('get_nodes', { run: 'run_00000000000000000000000001', search: '合成空间', scope: 'all' });
  assert.equal(refused.out.errors[0].code, 'SPACE_SEARCH_IN_RUN');
  const log = (await hub.records.callLog.query(hub.admin.principal, { tool: 'upload_file', limit: 1 })).items[0];
  assert.equal(log.args_preview, null);
});
test('private source imports verify exact quotations and capacity errors keep their registered codes through MCP', async () => {
  const source = await client.call('upload_file', { file_path: Buffer.from('合成来源：处理两项。').toString('base64'), media_type: 'text/plain', name: 'synthetic.txt', space: 'personal' });
  assert.equal(source.isError, false, source.text);
  assert.ok(source.out.reference);
  assert.equal((await admin.call('get_nodes', { reference: source.out.reference })).isError, true);
  const saved = await client.call('upload_file', { personal_entry: { kind: 'observation', statement: '合成已验证的观察', grounds: [{ reference: source.out.reference, quotation: '处理两项' }] } });
  assert.equal(saved.isError, false, saved.text);
  assert.equal(saved.out.personal_entry?.status, 'verified');
  const fullEntry = await client.call('get_nodes', { reference: saved.out.personal_entry!.reference });
  assert.match(fullEntry.text, /合成已验证的观察/);
  assert.equal(fullEntry.out.content?.structure?.entry_status, 'verified');
  assert.deepEqual(fullEntry.out.content?.structure?.grounds, [{ reference: source.out.reference, quotation: '处理两项' }]);
  assert.equal((await client.call('resolve_reference', { root: saved.out.personal_entry!.root, text: '处理两项', expect: 'quotation' })).out.resolution, 'resolved');
  const bad = await client.call('upload_file', { personal_entry: { kind: 'observation', statement: '合成错误引文', grounds: [{ reference: source.out.reference, quotation: '处理三项' }] } });
  assert.equal(bad.out.errors[0].code, 'SPACE_ENTRY_INVALID');
  await hub.hub.knowledge.spaces!.setCapacity(hub.admin.principal, owner.user.id, 0);
  const limited = await client.call('upload_file', { personal_entry: { kind: 'observation', statement: '合成超出容量' } });
  assert.equal(limited.out.errors[0].code, 'SPACE_CAPACITY_EXCEEDED');
  await hub.hub.knowledge.spaces!.setCapacity(hub.admin.principal, owner.user.id, 1024 ** 3);
});
// A real workflow freezes both spaces; extra permissions of an administrator cannot enlarge its initiator scope.
test('run space locks survive later writes and administrator reads remain limited to the initiator', async () => {
  await hub.assignPack(owner.principal, REVIEW_PACK);
  const spaces = hub.hub.knowledge.spaces!;
  const independentText='合成独立来源原有读取权';
  const independent=await client.upload(Buffer.from(independentText),'independent.txt','text/plain');
  const privateText='合成目录原文不参与运行内文本查找';
  await spaces.importFile(owner.principal,Buffer.from(privateText),'text/plain','private-candidate.txt');
  const locked = await spaces.write(owner.principal, { kind: 'observation', statement: '合成锁定的笔记', path: '/run-notes' });
  const node = (id: string, text: string, children: unknown[] = [], data: Record<string, unknown> = {}) => ({ data: { id, text, ...data }, children });
  const map = { root: node('r1', '合成脑图', [node('c1', '合成用例', [node('e1', '合成期望')], { resource: ['合成功能'] })]), template: 'default', theme: 'fresh-blue', version: '1.4.43' };
  const uploaded = await client.call('upload_file', { file_path: Buffer.from(JSON.stringify(map)).toString('base64'), name: 'map.json' });
  assert.equal(uploaded.isError, false, uploaded.text);
  const started = await client.call('start_run', { pack: REVIEW_PACK, inputs: { map: { reference: uploaded.out.reference } } });
  assert.equal(started.isError, false, started.text);
  const run = started.out.run!;
  const beforeCopy=await client.call('get_nodes',{run:run.run,reference:independent});
  assert.equal(beforeCopy.isError,false,beforeCopy.text);
  const scopedBefore=await client.call('resolve_reference',{run:run.run,text:independent});
  const functionBytes=Buffer.from('{"synthetic":"function-only-source"}');
  const functionSource=await hub.records.artifacts.ingest({bytes:functionBytes,mediaType:'application/json',origin:{read:{object:'synthetic:document:function-only'}},author:{user:null},provenanceType:'observed',visibility:{readers:[owner.user.id],admins:true,packs:[],shareable:false},readTier:'function_bytes_only'});
  const functionReference='src:'+functionSource.body.sha256+'/json@1/p/synthetic';
  const functionBefore=await client.call('get_nodes',{reference:functionReference,run:run.run});
  assert.equal(functionBefore.isError,false,functionBefore.text);
  assert.equal(functionBefore.out.content?.readable,false);
  assert.ok(functionBefore.out.content?.structure,'the function-only structure summary remains available');
  await spaces.importFile(other.principal,Buffer.from(independentText),'text/plain','unrelated-private-copy.txt');
  await spaces.importFile(other.principal,functionBytes,'application/json','function-copy.json');
  const functionAfter=await client.call('get_nodes',{reference:functionReference,run:run.run});
  assert.deepEqual(functionAfter.out.content,functionBefore.out.content);
  const afterCopy=await client.call('get_nodes',{run:run.run,reference:independent});
  assert.equal(afterCopy.isError,false,afterCopy.text);
  assert.equal(afterCopy.out.content?.text,beforeCopy.out.content?.text,'another personal copy cannot change the source read');
  const scopedAfter=await client.call('resolve_reference',{run:run.run,text:independent});
  assert.equal(scopedAfter.out.resolution,scopedBefore.out.resolution,'private-copy existence cannot change exact-reference scope');
  const privateCandidate=await client.call('resolve_reference',{run:run.run,text:privateText,expect:'quotation'});
  assert.equal(privateCandidate.out.resolution,'unresolved',privateCandidate.text);
  assert.deepEqual(privateCandidate.out.references,[]);
  const declared=await client.call('resolve_reference',{run:run.run,text:'合成用例',expect:'quotation'});
  assert.equal(declared.out.resolution,'resolved',declared.text);
  assert.equal(run.knowledge_spaces?.personal, locked.root);
  assert.equal(run.knowledge_spaces?.owner, owner.user.id);
  assert.ok(run.knowledge_spaces?.team);
  const later = await spaces.write(owner.principal, { kind: 'observation', statement: '合成后来添加的笔记', path: '/run-notes' });
  const frozen = await client.call('get_nodes', { run: run.run, space: owner.user.id, paths: ['/run-notes'] });
  assert.equal(frozen.isError, false, frozen.text);
  assert.equal(frozen.out.root, locked.root);
  assert.equal(frozen.out.nodes?.[0].entries.length, 1);
  assert.equal((await client.call('get_nodes', { run: run.run, reference: later.reference })).isError, true);
  assert.equal((await client.call('resolve_reference', { run: run.run, text: locked.reference })).out.resolution, 'resolved');
  assert.equal((await client.call('resolve_reference', { run: run.run, text: later.reference })).out.resolution, 'unresolved');
  const frozenSource = (await spaces.sources(owner.principal))[0];
  assert.ok(frozenSource);
  for(const ground of [locked.reference,'src:'+frozenSource.sha256]){
    const refused=await client.call('submit_result',{run:run.run,model:'synthetic-scripted@1',items:[],cross_item:[{epistemic:'model_judgment',statement:'合成个人依据不得进入共享结果',grounds:[ground]}]});
    assert.equal(refused.out.errors[0]?.code,'RESULT_GROUNDS_UNREADABLE',refused.text);
    assert.equal(refused.out.acceptance,'not_accepted');
  }
  assert.equal((await hub.hub.runs.getRun(hub.admin.principal,run.run))?.latest,null);
  assert.equal((await client.call('resolve_reference', { run: run.run, text: 'src:' + frozenSource.sha256 })).out.resolution, 'resolved');
  const laterSource = await spaces.importFile(owner.principal, Buffer.from('合成任务启动之后的来源'), 'text/plain', 'later.txt');
  assert.equal((await client.call('get_nodes', { run: run.run, reference: 'src:' + laterSource.body.sha256 })).isError, true);
  const observed = await hub.records.artifacts.ingest({ bytes: Buffer.from('合成团队记录：每次两项。'), mediaType: 'text/plain', origin: { read: { object: 'synthetic:document:team' } }, author: { user: null, declared: null }, provenanceType: 'observed', visibility: { readers: [], admins: true, packs: [], shareable: false }, readTier: 'model_readable' });
  const teamEntry = await spaces.write(hub.admin.principal, { kind: 'observation', statement: '合成后续团队条目', grounds: [{ reference: 'src:' + observed.body.sha256, quotation: '每次两项' }] }, null, 'team');
  assert.equal((await client.call('get_nodes', { reference: teamEntry.reference })).isError, false);
  assert.equal((await client.call('get_nodes', { run: run.run, reference: teamEntry.reference })).isError, true);
  const privateAdmin = await spaces.write(hub.admin.principal, { kind: 'observation', statement: '合成管理员私有笔记', path: '/notes' });
  const adminRead = await admin.call('get_nodes', { run: run.run, reference: privateAdmin.reference });
  assert.equal(adminRead.isError, true);
  assert.ok(!adminRead.text.includes('管理员私有笔记'));
  const denied = await client.call('resolve_reference', { run: run.run, text: privateAdmin.reference });
  const missing = await client.call('resolve_reference', { run: run.run, text: privateAdmin.reference.replace(privateAdmin.root, 'a'.repeat(64)) });
  assert.deepEqual(denied.out.diagnostics, missing.out.diagnostics);
  assert.equal(denied.out.resolution, missing.out.resolution);
  await spaces.grant(hub.admin.principal, { path: '/notes', audience: 'member', member: owner.user.id });
  assert.equal((await client.call('get_nodes', { run: run.run, reference: privateAdmin.reference })).isError, false);
  await spaces.grant(hub.admin.principal, { path: '/notes', audience: 'member', member: owner.user.id, revoke: true });
  assert.equal((await client.call('get_nodes', { run: run.run, reference: privateAdmin.reference })).isError, true);
});
const csrf = (body: string) => /name="csrf" value="([^"]+)"/.exec(body)?.[1] ?? '';
const spacePath = (space: string, path = '/', root?: string) => '/console/knowledge/space?' + new URLSearchParams({ space, path, ...(root ? { root } : {}) });
test('console password sessions browse the three spaces and owner forms enforce grants, CSRF and administrator boundaries', async (t) => {
  const ownConsole = await openConsole(hub, owner.token), otherConsole = await openConsole(hub, other.token), adminConsole = await openConsole(hub, hub.admin.token);
  const home = await ownConsole.get('/console/knowledge');
  assert.equal(home.status, 200);
  for (const text of ['全部', '我的', '公共空间', '服务器备份', '最近更新'])
    assert.ok(home.body.includes(text), text);
  assert.ok(!home.body.includes('与我共享'),'the empty received group is hidden');
  assert.match((await ownConsole.get('/console/knowledge?scope=personal')).body,/导入我的知识/);
  assert.ok(!home.body.includes('href="/console/operations/knowledge"'));
  const ownPage = await ownConsole.get(spacePath(owner.user.id));
  assert.equal(ownPage.status, 200);
  const nonce = csrf(ownPage.body);
  assert.ok(nonce);
  const fields = { csrf: nonce, space: owner.user.id, path: '/合成/目录', kind: 'observation', statement: '合成控制台观察', data: '{}', reason: '合成手动添加' };
  assert.equal((await ownConsole.post('/console/knowledge/do/entry', { ...fields, csrf: 'wrong' })).status, 403);
  const foreign = await ownConsole.send('/console/knowledge/do/entry', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', origin: 'http://192.0.2.20' }, body: new URLSearchParams(fields).toString() });
  assert.equal(foreign.status, 403);
  assert.equal((await ownConsole.post('/console/knowledge/do/entry', fields)).status, 303);
  const spaces = hub.hub.knowledge.spaces!, saved = (await spaces.current(owner.user.id))!;
  const originalEntry = saved.body.entries.find(row => row.path === '/合成/目录');
  assert.ok(originalEntry);
  const editor = await ownConsole.get(spacePath(owner.user.id, '/合成/目录', saved.root) + '&entry=' + originalEntry.entry + '&edit=1');
  assert.equal(editor.status, 200);
  assert.ok(editor.body.includes('编辑知识条目'));
  assert.ok(editor.body.includes(`name="replaces" value="${originalEntry.entry}"`));
  assert.ok(editor.body.includes('>合成控制台观察</textarea>'));
  const edited = await ownConsole.post('/console/knowledge/do/entry', { ...fields, statement: '合成控制台观察（修订）', replaces: originalEntry.entry, expected_version: saved.root });
  assert.equal(edited.status, 303, edited.body);
  assert.equal((await spaces.entry(owner.principal, saved.root, '/合成/目录', originalEntry.entry))?.row.status, 'superseded');
  const page = await ownConsole.get(spacePath(owner.user.id, '/合成/目录'));
  assert.equal(page.status, 200);
  assert.ok(page.body.includes('合成控制台观察'));
  assert.ok(page.body.includes('待验证'));
  assert.ok(page.body.includes('知识版本记录'));
  const hidden = await otherConsole.get(spacePath(owner.user.id, '/合成/目录', saved.root));
  const absent = await otherConsole.get(spacePath('usr_' + '0'.repeat(26), '/合成/目录', saved.root));
  assert.equal(hidden.status, 404);
  assert.equal(withoutNonces(hidden.body), withoutNonces(absent.body));
  assert.equal((await adminConsole.get(spacePath(owner.user.id, '/合成/目录', saved.root))).status, 404);
  const outsiderPage = await otherConsole.get(spacePath(other.user.id));
  const outsiderCsrf = csrf(outsiderPage.body);
  assert.equal((await otherConsole.post('/console/knowledge/do/entry', { ...fields, csrf: outsiderCsrf, statement: '合成越权修改' })).status, 404);
  assert.equal((await ownConsole.post('/console/knowledge/do/grant', { csrf: nonce, path: '/合成', audience: 'member', member: other.user.name })).status, 303);
  const shared = await otherConsole.get(spacePath(owner.user.id, '/合成/目录'));
  assert.equal(shared.status, 200);
  assert.ok(shared.body.includes('合成控制台观察'));
  assert.ok(!shared.body.includes('action="/console/knowledge/do/entry"'));
  assert.ok(!shared.body.includes('action="/console/knowledge/do/grant"'));
  assert.doesNotMatch(shared.body, /知识版本记录|history=1/, 'the versions of a space are its owner\'s to read');
  assert.deepEqual(await spaces.history(other.principal,owner.user.id),{items:[],next:null});
  await spaces.grant(owner.principal,{path:'/',audience:'member',member:other.user.id});
  assert.deepEqual(await spaces.history(other.principal,owner.user.id),{items:[],next:null},'a whole-space grant does not grant the audit history');
  await spaces.grant(owner.principal,{path:'/',audience:'member',member:other.user.id,revoke:true});
  const cited=(await spaces.current(owner.user.id))!;
  const currentEntry=cited.body.entries.find(row=>row.path==='/合成/目录'&&row.status==='unverified')!;
  const citation={reference:`tree:${cited.root}/合成/目录@${currentEntry.entry}`};
  await hub.records.store.put({kind:'submission',schema:'submission@1',provenance:'declared',body:citation,index:citationIndex(citation,'1',new Map([[cited.root,owner.user.id]]))});
  const nodeQuery='?'+new URLSearchParams({root:cited.root,path:'/合成/目录'});
  const entryPage=spacePath(owner.user.id,'/合成/目录',cited.root)+'&entry='+currentEntry.entry;
  const ownNode=await ownConsole.get(entryPage);
  assert.equal(ownNode.status,200,ownNode.body);
  assert.match(ownNode.body,/合成控制台观察（修订）/);
  assert.match(ownNode.body,/<dt>被引用<\/dt><dd>1 次<\/dd>/);
  assert.match(ownNode.body,/data-label="被引用"[^>]*>(?:<[^>]+>)*1</);
  const sharedNode=await otherConsole.get(entryPage);
  assert.equal(sharedNode.status,200,sharedNode.body);
  assert.match(sharedNode.body,/合成控制台观察（修订）/);
  assert.doesNotMatch(sharedNode.body,/被引用次数|data-label="被引用"/);
  assert.equal((await adminConsole.get(entryPage)).status,404);
  const sharedTree=await otherConsole.get('/console/knowledge/tree'+nodeQuery);
  assert.equal(sharedTree.status,200,sharedTree.body);assert.ok(!sharedTree.body.includes('被引用'));
  const found = await otherConsole.get('/console/search?q=' + encodeURIComponent('控制台观察') + '&scope=shared');
  assert.equal(found.status, 200);
  assert.ok(found.body.includes('合成控制台观察'));
  assert.equal((await ownConsole.post('/console/knowledge/do/revoke', { csrf: nonce, path: '/合成', audience: 'member', member_id: other.user.id })).status, 303);
  assert.equal((await otherConsole.get(spacePath(owner.user.id, '/合成/目录'))).status, 404);
  assert.equal((await otherConsole.get(entryPage)).status,404);
  // Text that looks like a credential is written like any other (decisions 154, 161): the space does not refuse it.
  const credentialLike = await ownConsole.post('/console/knowledge/do/entry', { ...fields, statement: 'DB_PASSWORD=hunter22x' });
  assert.equal(credentialLike.status, 303);
  const adminPage = await adminConsole.get('/console/team/' + owner.user.id);
  assert.equal(adminPage.status, 200);
  assert.ok(adminPage.body.includes('私人空间容量'));
  assert.equal((await otherConsole.post('/console/knowledge/do/quota', { csrf: outsiderCsrf, space: owner.user.id, bytes: '1024' })).status, 404);
  assert.equal((await adminConsole.post('/console/knowledge/do/quota', { csrf: csrf(adminPage.body), space: owner.user.id, amount: '0', unit: 'gb' })).status, 303);
  assert.equal((await ownConsole.post('/console/knowledge/do/directory', { csrf: nonce, path: '/capacity-test' })).status, 400);
  await spaces.setCapacity(hub.admin.principal, owner.user.id, 1024 ** 3);
});
test('console original imports remain private and version comparison selects history while oversized forms are refused', async () => {
  const ownConsole = await openConsole(hub, owner.token), adminConsole = await openConsole(hub, hub.admin.token);
  const ownPage = await ownConsole.get(spacePath(owner.user.id));
  const nonce = csrf(ownPage.body);
  const boundary = 'synthetic-space-upload';
  const original = '合成控制台原文：保留两份。';
  const body = `--${boundary}\r\nContent-Disposition: form-data; name="csrf"\r\n\r\n${nonce}\r\n--${boundary}\r\nContent-Disposition: form-data; name="path"\r\n\r\n/console-import\r\n--${boundary}\r\nContent-Disposition: form-data; name="archive"; filename="synthetic.txt"\r\nContent-Type: text/plain\r\n\r\n${original}\r\n--${boundary}--\r\n`;
  const imported = await ownConsole.send('/console/knowledge/do/import', { method: 'POST', headers: { 'content-type': `multipart/form-data; boundary=${boundary}`, origin: 'http://127.0.0.1:' + hub.port }, body });
  assert.equal(imported.status, 303, imported.body);
  const oversized = await ownConsole.send('/console/knowledge/do/import', { method: 'POST', headers: { 'content-type': `multipart/form-data; boundary=${boundary}`, origin: 'http://127.0.0.1:' + hub.port }, body: body.replace(original, 'x'.repeat(256 * 1024 + 1)) });
  assert.equal(oversized.status, 413);
  const spaces = hub.hub.knowledge.spaces!, source = (await spaces.sources(owner.principal)).find(s => s.path === '/console-import');
  assert.ok(source);
  const sourceUrl = '/console/knowledge/source?sha256=' + source.sha256;
  assert.ok((await ownConsole.get(sourceUrl)).body.includes(original));
  assert.equal((await adminConsole.get(sourceUrl)).status, 404);
  const history = await spaces.history(owner.principal, owner.user.id);
  const current = history.items[0], previous = history.items[1];
  assert.ok(previous);
  const page = await ownConsole.get(spacePath(owner.user.id) + '&history=1');
  assert.match(page.body, new RegExp(`value="${previous.root}" selected`));
  assert.ok(page.body.includes(`value="${current.root}"`));
  const diff = await ownConsole.get('/console/knowledge/space-diff?' + new URLSearchParams({ from: previous.root, to: current.root }));
  assert.equal(diff.status, 200);
  assert.ok(diff.body.includes('知识版本差异'));
  assert.equal((await adminConsole.get('/console/knowledge/space-diff?' + new URLSearchParams({ from: previous.root, to: current.root }))).status, 404);
  const tooLarge = await ownConsole.post('/console/knowledge/do/entry', { csrf: nonce, kind: 'observation', statement: 'x'.repeat(1024 * 1024 + 1) });
  assert.equal(tooLarge.status, 413);
});

test('space ensure, search and starting another run do not wait behind an unrelated space index write',async()=>{
  const spaces=hub.hub.knowledge.spaces!,index=hub.records.spaceIndex!;
  await spaces.ensure(other.principal);await spaces.ensure(other.principal,'team');await hub.assignPack(other.principal,REVIEW_PACK);
  let release!:()=>void,entered!:()=>void;
  const gate=new Promise<void>(resolve=>{release=resolve;}),waiting=new Promise<void>(resolve=>{entered=resolve;});
  const original=index.add.bind(index);let blocked=false;
  index.add=async(version,rows,tx)=>{if(!blocked&&rows.some(row=>row.space===owner.user.id)){blocked=true;entered();await gate;}return original(version,rows,tx);};
  const write=spaces.write(owner.principal,{kind:'observation',statement:'合成索引等待',path:'/review-queue'});
  let timer:ReturnType<typeof setTimeout>|undefined;
  try{
    await waiting;
    const reads=(async()=>{
      assert.ok(await spaces.ensure(other.principal));
      await spaces.search(other.principal,'合成','personal');
      const map={root:{data:{id:'r1',text:'合成输入'},children:[{data:{id:'c1',text:'合成用例',resource:['合成功能']},children:[]}]},template:'default',theme:'fresh-blue',version:'1.4.43'};
      const upload=await outsider.upload(Buffer.from(JSON.stringify(map)),'synthetic-map.json','application/json');
      const started=await outsider.call('start_run',{pack:REVIEW_PACK,inputs:{map:{reference:upload}}});assert.equal(started.isError,false,started.text);
    })();
    await Promise.race([reads,new Promise<never>((_,reject)=>{timer=setTimeout(()=>reject(new Error('read paths queued behind an unrelated write')),5000);})]);
  }finally{if(timer)clearTimeout(timer);release();await write;index.add=original;}
});

test('private input labels follow actual reader rights and automatic production requires every result reader',async()=>{
  await hub.assignPack(owner.principal,LOCATE_PACK);
  const map={root:{data:{id:'r1',text:'合成个人输入'},children:[{data:{id:'c1',text:'合成个人用例',resource:['合成功能']},children:[]}]},template:'default',theme:'fresh-blue',version:'1.4.43'};
  const bytes=Buffer.from(JSON.stringify(map)),source=await hub.hub.knowledge.spaces!.importFile(owner.principal,bytes,'application/json','synthetic-private-map.json');
  const references=[{reference:'src:'+source.body.sha256},{reference:'src:'+source.body.sha256,artifact:source.digest},{reference:'rec:'+source.digest}];
  let privateRun='';
  for(const reference of references){
    const started=await client.call('start_run',{pack:REVIEW_PACK,inputs:{map:reference}});
    if(reference.reference.startsWith('rec:')){assert.equal(started.out.errors[0]?.code,'demo-check.invalid_input',started.text);assert.equal(started.out.run,undefined);continue;}
    assert.equal(started.isError,false,started.text);assert.ok(started.out.run);privateRun=started.out.run.run;
    assert.equal(await hub.hub.runs.getRun(hub.admin.principal,started.out.run.run),null,'administrator run queries never expose private projected labels');
    const stored=(await hub.records.store.find({key:'runs.id',value:started.out.run.run,kind:'run',limit:1})).items[0];
    const hidden=await admin.call('get_nodes',{reference:'rec:'+stored.digest});assert.equal(hidden.out.errors[0]?.code,'SOURCE_UNAVAILABLE',hidden.text);
    assert.ok(!hidden.text.includes('synthetic-private-map.json'));assert.ok(!hidden.text.includes('合成个人用例'));
  }
  const before=(await hub.records.store.list({kind:'run',limit:500})).items.length;
  for(const reference of references){
    const refused=await client.call('start_run',{pack:LOCATE_PACK,inputs:{map:reference}});
    if(reference.reference.startsWith('rec:')){assert.equal(refused.out.errors[0]?.code,'SUBMISSION_SCHEMA_VIOLATION',refused.text);assert.match(refused.text,/demo-check\.invalid_input/);}
    else assert.equal(refused.out.errors[0]?.code,'RESULT_GROUNDS_UNREADABLE',refused.text);
    assert.equal(refused.out.run,undefined);assert.equal(refused.out.result,undefined);
  }
  assert.equal((await hub.records.store.list({kind:'run',limit:500})).items.length,before,'a refused automatic result does not leave its run');
  // An unassigned team pack is answered as not permitted at /pack first (D05 R[3], model 37); assigned, the private input stays neutral.
  await hub.assignPack(hub.admin.principal,LOCATE_PACK);
  const adminInput=await admin.call('start_run',{pack:LOCATE_PACK,inputs:{map:{reference:'rec:'+source.digest}}});assert.equal(adminInput.out.errors[0]?.code,'SOURCE_UNAVAILABLE');
  await hub.assignPack(other.principal,LOCATE_PACK);
  const outsiderInput=await outsider.call('start_run',{pack:LOCATE_PACK,inputs:{map:{reference:'rec:'+source.digest}}});assert.equal(outsiderInput.out.errors[0]?.code,'SOURCE_UNAVAILABLE');
  // The same for a run named with knowledge_of: a run that read a member's private input is not told apart from no run, and a run number nobody has is absent.
  const outsiderBeside=await outsider.call('start_run',{pack:LOCATE_PACK,knowledge_of:privateRun,inputs:{map:{reference:'rec:'+source.digest}}});
  assert.deepEqual([outsiderBeside.out.errors[0]?.code,outsiderBeside.out.errors[0]?.path,outsiderBeside.out.run],['SOURCE_UNAVAILABLE','/knowledge_of',undefined],outsiderBeside.text);assert.ok(!outsiderBeside.text.includes(privateRun));
  const nobodyBeside=await outsider.call('start_run',{pack:LOCATE_PACK,knowledge_of:'run_00000000000000000000000000',inputs:{map:{reference:'rec:'+source.digest}}});
  assert.deepEqual([nobodyBeside.out.errors[0]?.code,nobodyBeside.out.errors[0]?.path],['SOURCE_ABSENT','/knowledge_of'],nobodyBeside.text);
  const ordinary=await hub.records.artifacts.ingest({bytes,mediaType:'application/json',name:'synthetic-common-map.json',origin:{upload:{session:null,message:null}},author:{user:owner.user.id},provenanceType:'declared',visibility:{readers:[owner.user.id],admins:true,packs:[],shareable:true}});
  const allowed=await client.call('start_run',{pack:REVIEW_PACK,inputs:{map:{reference:'src:'+ordinary.body.sha256,artifact:ordinary.digest}}});assert.equal(allowed.isError,false,allowed.text);assert.ok(allowed.out.run);
  assert.ok(await hub.hub.runs.getRun(hub.admin.principal,allowed.out.run.run),'a private duplicate does not hide an independent authorized input');
});

test('MCP and console search report skipped over-limit scopes while retaining available matches',async()=>{
  const spaces=hub.hub.knowledge.spaces!,index=hub.records.spaceIndex!;
  const input={kind:'observation',statement:'合成降级检索可用观察',path:'/degraded-search'};
  await spaces.write(other.principal,input);
  await spaces.grant(other.principal,{path:input.path,audience:'member',member:owner.user.id});
  const own=await spaces.ensure(owner.principal,owner.user.id);
  const states=index.states.bind(index),search=spaces.search.bind(spaces);
  const failure=new RecordsError('当前版本知识索引超过合成限额',{code:'SPACE_INDEX_LIMIT',fix:'联系管理员调整空间索引限额'});
  await spaces.indexRound();
  index.states=async scopes=>(await states(scopes)).map((state,at)=>scopes[at].version===own.root?{ready:false,refused:failure}:state);
  const browser=await openConsole(hub,owner.token);
  try{
    const found=await client.call('get_nodes',{search:'降级检索',scope:'all'});
    assert.equal(found.isError,false,found.text);assert.ok(found.out.matches?.some(hit=>hit.statement===input.statement));
    assert.equal(found.out.warnings?.[0].code,'SPACE_INDEX_LIMIT');assert.match(found.text,/This scope was not searched/);
    assert.ok(found.text.includes(found.out.warnings![0].fix!));
    const response=await browser.get('/console/search?'+new URLSearchParams({q:'降级检索',scope:'all'}));
    assert.equal(response.status,200,response.body);assert.match(response.body,/未检索该范围/);assert.ok(response.body.includes(input.statement));
    spaces.search=async()=>{throw failure;};
    const fallback=await browser.get('/console/search?'+new URLSearchParams({q:'降级检索',scope:'all'}));
    assert.equal(fallback.status,200,fallback.body);assert.ok(fallback.body.includes(failure.fix!));assert.match(fallback.body,/知识没有搜索/);
  }finally{index.states=states;spaces.search=search;await spaces.grant(other.principal,{path:input.path,audience:'member',member:owner.user.id,revoke:true});}
});

// What was left of the console review issues after the reorganization (issues 212, 213, 217, 219, 220, 234, 238): one place that says
// where a reader is in the knowledge base, a source chosen by name, the publish choice, what each product source imports, and empty
// states and input hints that name their object. The last test publishes two products, so it stays at the end.
describe('the console pages of the knowledge base and of the administrator', () => {
  let author: Awaited<ReturnType<TestHub['createUser']>>, member: ConsoleClient, adminConsole: ConsoleClient;
  const csrf = (body: string) => /name="csrf" value="([^"]+)"/.exec(body)?.[1] ?? '';
  /** Where the reader is: the place marked in the navigation, the kind of content marked in the tabs. */
  const placeOf = (body: string) => [/<a class="ch-nav-subitem" href="[^"]*scope=(\w+)[^"]*" aria-current="page"/.exec(body)?.[1], /aria-label="知识库内容">(?:(?!<\/nav>)[\s\S])*?aria-current="page">([^<]+)</.exec(body)?.[1]];

  before(async () => {
    author = await hub.createUser('合成页面读者');
    member = await openConsole(hub, author.token);
    adminConsole = await openConsole(hub, hub.admin.token);
  });

  describe('the knowledge base says where the reader is, at the same place on every view (issue 212)', () => {
    it('names the range and the kind of content on the home, the memories and the originals, and the folder inside one', async () => {
      const spaces = hub.hub.knowledge.spaces!;
      await spaces.ensure(author.principal, author.user.id);
      await spaces.write(author.principal, { path: '/方法/步骤', kind: 'observation', statement: '合成条目：上下文要说全' });
      const home = await member.get('/console/knowledge?scope=personal');
      assert.equal(home.status, 200);
      assert.deepEqual(placeOf(home.body), ['personal', '知识']);
      assert.deepEqual(placeOf((await member.get('/console/knowledge?scope=team')).body), ['team', '知识']);
      assert.deepEqual(placeOf((await member.get('/console/knowledge?view=memory&scope=personal')).body), ['personal', '记忆']);
      assert.deepEqual(placeOf((await member.get('/console/knowledge?view=sources&scope=personal')).body), ['personal', '原文']);
      const folder = await member.get('/console/knowledge/space?' + new URLSearchParams({ space: author.user.id, path: '/方法/步骤', scope: 'personal' }));
      assert.deepEqual(placeOf(folder.body), ['personal', '知识']);
      assert.match(folder.body, /<nav class="ch-crumbs" aria-label="位置">(?:(?!<\/nav>)[\s\S])*>我的<(?:(?!<\/nav>)[\s\S])*>方法<(?:(?!<\/nav>)[\s\S])*aria-current="page">步骤</);
      // What the three kinds are is the title's hint.
      assert.match(home.body, /id="page-hint" role="tooltip"[^>]*>知识是带来源的陈述，可以分享到公共空间，供任务引用。记忆是客户端会话用的偏好和习惯，不作为任务的来源。原文是上传或读取到的文件，供知识逐字引用。/);
      assert.deepEqual(wordingProblems(home.body), []);
    });
  });

  describe('a source is chosen by the name of an original, and an empty list names its folder (issues 213, 217)', () => {
    it('offers the folder\'s originals for the first source, saves a picked one, and lets a typed reference win', async () => {
      const spaces = hub.hub.knowledge.spaces!, owner = author;
      const place = { space: owner.user.id, path: '/来源', scope: 'personal' };
      // Before any original is in the folder there is nothing to pick from.
      await spaces.write(owner.principal, { path: '/来源', kind: 'observation', statement: '合成条目：占一个文件夹' });
      const empty = await member.get('/console/knowledge/space?' + new URLSearchParams(place));
      assert.equal(empty.status, 200);
      assert.doesNotMatch((await member.get('/console/knowledge/space?' + new URLSearchParams({ ...place, edit: '1' }))).body, /name="source_pick_0"/);
      const quoted = '合成原文里可以逐字引用的一句话';
      const source = await spaces.importFile(owner.principal, Buffer.from(`第一行\n${quoted}\n第三行`), 'text/plain', '合成说明.txt', '/来源');
      const editor = await member.get('/console/knowledge/space?' + new URLSearchParams({ ...place, edit: '1' }));
      assert.equal(editor.status, 200);
      // The statement comes first, then the first source by name; JSON and further sources stay folded away.
      const picker = /<select name="source_pick_0">(.*?)<\/select>/s.exec(editor.body)?.[1] ?? '';
      assert.match(picker, new RegExp(`<option value="">不从原文中选</option><option value="src:${source.body.sha256}">合成说明\\.txt</option>`));
      assert.ok(editor.body.indexOf('name="statement"') < editor.body.indexOf('name="source_pick_0"'));
      assert.ok(editor.body.indexOf('name="source_pick_0"') < editor.body.indexOf('name="ground_0"'));
      assert.match(editor.body, /<details class="ch-form-fold" data-editor-advanced><summary>.*?<span class="ch-form-fold-title">结构化数据与适用条件<\/span><\/summary>/);
      assert.match(editor.body, /<details class="ch-form-fold" data-editor-sources><summary>.*?<span class="ch-form-fold-title">更多来源与逐字引文<\/span><\/summary>/);
      const fields = { csrf: csrf(editor.body), space: owner.user.id, path: '/来源', kind: 'observation', statement: '合成条目：来源按名字选', data: '', applicability: '', reason: '我的条目写入', source_pick_0: `src:${source.body.sha256}`, ground_0: '', quotation_0: quoted };
      const saved = await member.post('/console/knowledge/do/entry', fields);
      assert.ok(saved.status === 303 || saved.status === 200, `${saved.status} ${saved.body.slice(0, 300)}`);
      const version = (await spaces.visible(owner.principal, 'personal')).find((row) => row.space === owner.user.id)!.version;
      const row = version.body.entries.find((entry) => entry.path === '/来源' && entry.status === 'verified');
      assert.ok(row, 'the entry was saved and its quotation verified against the picked original');
      const entry = await spaces.entry(owner.principal, version.root, '/来源', row.entry);
      assert.deepEqual(entry!.body.grounds.map((ground) => [ground.reference, ground.quotation]), [[`src:${source.body.sha256}`, quoted]]);
      // A reference typed in the field wins over the pick: here it does not resolve, so the save is refused and says so.
      const typed = await member.post('/console/knowledge/do/entry', { ...fields, csrf: csrf((await member.get('/console/knowledge/space?' + new URLSearchParams({ ...place, edit: '1' }))).body), statement: '合成条目：填写的引用优先', ground_0: `src:${'0'.repeat(64)}` });
      assert.equal(typed.status, 400);
      // The refused form comes back with what was typed, and the fields keep the wording of the editor (issue 234).
      assert.match(typed.body, new RegExp(`name="ground_0" value="src:${'0'.repeat(64)}"`));
      assert.match(typed.body, /结构化数据（可选 JSON）/);
    });

    it('says what is wrong with a JSON field in the field\'s own terms when a save is refused (issue 234)', async () => {
      const owner = author;
      const editor = await member.get('/console/knowledge/space?' + new URLSearchParams({ space: owner.user.id, path: '/来源', scope: 'personal', edit: '1' }));
      const refused = await member.post('/console/knowledge/do/entry', { csrf: csrf(editor.body), space: owner.user.id, path: '/来源', kind: 'observation', statement: '合成条目：数据不是 JSON', data: '不是 JSON', applicability: '', reason: '我的条目写入', ground_0: '', quotation_0: '' });
      assert.equal(refused.status, 400);
      assert.match(refused.body, /结构化数据的格式不正确/);
      assert.match(refused.body, /请按下面标出的字段旁的说明修改后重新保存。/);
      assert.match(refused.body, /<span class="ch-field-error" id="editor-data-error" data-field-error>这里填的不是 JSON 对象。写成 \{&quot;字段&quot;:&quot;值&quot;\} 这样；不需要时留空。<\/span>/);
      assert.match(refused.body, /name="data"[^>]*aria-invalid="true"/);
      assert.doesNotMatch(refused.body, /请核对 JSON 格式和必填字段后重新保存/);
      // The memory editor names its body the same way wherever it is shown.
      const memory = await member.get('/console/knowledge?view=memory&scope=personal&edit=1');
      if (memory.body.includes('name="markdown"')) assert.match(memory.body, /正文（可使用 Markdown 文本）/);
    });
  });

  describe('the administrator\'s entries say what they are for (issues 219, 220, 238)', () => {
    it('marks the publish entry the page is on among the purposes', async () => {
      for (const [kind, text] of [['workflow', '工作流'], ['skill', '通用 skill'], ['system', '业务系统接入'], ['product', '产品知识来源']] as const) {
        const page = await adminConsole.get('/console/operations/pack?kind=' + kind);
        assert.equal(page.status, 200, kind);
        const nav = /<nav class="ch-page-tabs" aria-label="发布什么">(.*?)<\/nav>/s.exec(page.body)?.[1] ?? '';
        const current = [...nav.matchAll(/<a href="[^"]*kind=([a-z]+)"( aria-current="page")?>([^<]+)<\/a>/g)].filter((link) => link[2] !== undefined).map((link) => [link[1], link[3]]);
        assert.deepEqual(current, [[kind, text]], kind);
      }
    });

    it('lists what each enabled product source imports, by the titles its own pack declares, and keeps no planned card', async () => {
      for (const [id, name] of [['synthetic-source-one', '合成产品甲'], ['synthetic-source-two', '合成产品乙']] as const) {
        await hub.publishPack((await writeBuiltPack(join(packDirectory, id), productPack({ id, names: [name], catalogs: [] }))).dir);
      }
      const page = await adminConsole.get('/console/operations/knowledge');
      assert.equal(page.status, 200);
      const materials = /<div data-product-materials>(.*?)<\/ul>/s.exec(page.body)?.[0] ?? '';
      const rows = [...materials.matchAll(/<li class="ch-row"><div class="ch-row-body"><span class="ch-row-title">([^<]+)<\/span><div class="ch-row-meta">((?:<span>[^<]+<\/span>)+)<\/div>/g)];
      const offered = [...(/<select name="product">(.*?)<\/select>/s.exec(page.body)?.[1] ?? '').matchAll(/<option value="[^"]+">([^<]+)</g)].map((option) => option[1]);
      assert.equal(offered.length, 2);
      for (const row of rows) assert.match(row[2]!, /<span>命令<\/span>/, 'the title the pack gives its producer');
      assert.deepEqual(rows.map((row) => row[1]).sort(), [...offered].sort());
      // The general card assumes no kind of material; a planned module no longer takes a card of its own.
      assert.doesNotMatch(page.body, /例如构建、手册、命令树|规划中|上传文档导入/);
      assert.deepEqual(wordingProblems(page.body), []);
    });
  });
});
