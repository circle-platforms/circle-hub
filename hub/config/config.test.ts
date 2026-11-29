import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  DEFAULT_LIMITS,
  HUB_ENVIRONMENT,
  HubConfigError,
  HubEnvironmentError,
  PLATFORM_ONLY_ENVIRONMENT,
  RETIRED_NAMES,
  assertNoRetiredEnvironment,
  isLoopbackAddress,
  loadConfig,
  retiredEnvironmentKeys,
} from './index.ts';

const BASE = { CIRCLE_HUB_DATA_DIR: '/srv/hub-data', CIRCLE_HUB_PORT: '7999', CIRCLE_HUB_DATABASE_SOCKET_DIR: '/srv/hub-data/pg' };

function problems(env: Record<string, string | undefined>, options?: Parameters<typeof loadConfig>[1]): readonly string[] {
  try {
    loadConfig(env, options);
  } catch (error) {
    assert.ok(error instanceof HubConfigError, String(error));
    return error.problems;
  }
  assert.fail('loadConfig accepted an invalid configuration');
}

test('defaults with the required variables only', () => {
  const config = loadConfig(BASE);
  assert.deepEqual(config, {
    dataDir: '/srv/hub-data',
    logDir: '/srv/hub-data/logs',
    host: '127.0.0.1',
    port: 7999,
    database: { host: '/srv/hub-data/pg', port: 5432, database: 'circle_hub', user: 'circle_hub' },
    limits: { ...DEFAULT_LIMITS },
  });
  assert.equal('password' in config.database, false);
});

test('every variable is read and validated', () => {
  const config = loadConfig({
    CIRCLE_HUB_DATA_DIR: '/srv/a/../hub',
    CIRCLE_HUB_LOG_DIR: '/var/log/hub',
    CIRCLE_HUB_HOST: '::1',
    CIRCLE_HUB_PORT: '0',
    CIRCLE_HUB_DATABASE_HOST: '127.0.0.2',
    CIRCLE_HUB_DATABASE_PORT: '6543',
    CIRCLE_HUB_DATABASE_NAME: 'hub_main',
    CIRCLE_HUB_DATABASE_USER: 'hub_owner',
    CIRCLE_HUB_SYNC_MAX_BATCH_BYTES:'2097152',
    CIRCLE_HUB_MAX_UPLOAD_BYTES: '1048576',
    CIRCLE_HUB_MAX_RECORD_BYTES: '65536',
    CIRCLE_HUB_MAX_REQUEST_BYTES: '2000000',
    CIRCLE_HUB_MAX_ENTRY_INDEX_BYTES: '2097152',
    CIRCLE_HUB_MAX_SPACE_INDEX_BYTES: '134217728',
    CIRCLE_HUB_MAX_PRODUCT_INDEX_BYTES: '268435456',
    UNRELATED: 'ignored',
  });
  assert.equal(config.dataDir, '/srv/hub');
  assert.equal(config.logDir, '/var/log/hub');
  assert.equal(config.host, '::1');
  assert.equal(config.port, 0);
  assert.deepEqual(config.database, { host: '127.0.0.2', port: 6543, database: 'hub_main', user: 'hub_owner' });
  assert.deepEqual(config.limits, { syncRequestsPerMinute:120,maxSyncBatchBytes:2097152,maxUploadBytes: 1048576, maxRecordBytes: 65536, maxRequestBytes: 2000000, maxEntryIndexBytes:2097152,maxSpaceIndexBytes:134217728,maxProductIndexBytes:268435456,maxMemoryDocumentBytes:24000,maxMemorySpaceBytes:48000,maxMemorySpaceDocuments:20 });
  // The request limit follows a raised upload limit unless set explicitly.
  const raised = loadConfig({ ...BASE, CIRCLE_HUB_MAX_UPLOAD_BYTES: String(96 * 1024 * 1024) });
  assert.ok(raised.limits.maxRequestBytes >= Math.ceil((96 * 1024 * 1024) / 3) * 4);
});

test('uploads are capped at 256 MiB: the credential scan decodes an upload into one string', () => {
  const largest = loadConfig({ ...BASE, CIRCLE_HUB_MAX_UPLOAD_BYTES: String(256 * 1024 * 1024) });
  assert.equal(largest.limits.maxUploadBytes, 256 * 1024 * 1024);
  // The derived request limit of the largest upload fits under the request cap.
  assert.ok(largest.limits.maxRequestBytes <= 512 * 1024 * 1024);
  for (const value of [256 * 1024 * 1024 + 1, 1024 * 1024 * 1024]) {
    assert.ok(problems({ ...BASE, CIRCLE_HUB_MAX_UPLOAD_BYTES: String(value) }).some((problem) => /CIRCLE_HUB_MAX_UPLOAD_BYTES 必须是 1024 到 268435456/.test(problem)), String(value));
  }
  assert.ok(problems({ ...BASE, CIRCLE_HUB_MAX_REQUEST_BYTES: String(512 * 1024 * 1024 + 1) }).some((problem) => problem.includes('CIRCLE_HUB_MAX_REQUEST_BYTES')));
});

test('missing and invalid values are all reported, in Chinese, before refusing to start', () => {
  assert.deepEqual(problems({}).length, 3);
  assert.match(problems({})[0], /必须设置 CIRCLE_HUB_DATA_DIR/);
  const found = problems({
    CIRCLE_HUB_DATA_DIR: 'relative/path',
    CIRCLE_HUB_PORT: '65536',
    CIRCLE_HUB_HOST: '0.0.0.0',
    CIRCLE_HUB_DATABASE_HOST: '192.0.2.10',
    CIRCLE_HUB_DATABASE_PORT: '05432',
    CIRCLE_HUB_DATABASE_NAME: 'bad name',
    CIRCLE_HUB_MAX_UPLOAD_BYTES: '12abc',
  });
  for (const pattern of [
    /CIRCLE_HUB_DATA_DIR 必须是绝对路径/,
    /CIRCLE_HUB_PORT 必须是 0 到 65535/,
    /CIRCLE_HUB_HOST 只允许回环地址/,
    /CIRCLE_HUB_DATABASE_HOST 只允许回环地址/,
    /CIRCLE_HUB_DATABASE_PORT 必须是/,
    /CIRCLE_HUB_DATABASE_NAME 的写法不对/,
    /CIRCLE_HUB_MAX_UPLOAD_BYTES 必须是/,
  ]) {
    assert.ok(found.some((problem) => pattern.test(problem)), `${pattern} in ${found.join(' | ')}`);
  }
  assert.ok(problems({ ...BASE, CIRCLE_HUB_HOST: 'localhost' }).some((problem) => problem.includes('请写 127.0.0.1')));
  assert.ok(problems({ ...BASE, CIRCLE_HUB_DATABASE_HOST: '127.0.0.1' }).some((problem) => problem.includes('只能设置一个')));
  assert.ok(problems({ CIRCLE_HUB_DATA_DIR: '/d', CIRCLE_HUB_PORT: '1' }).some((problem) => problem.includes('不使用默认数据库')));
  assert.ok(
    problems({ ...BASE, CIRCLE_HUB_MAX_UPLOAD_BYTES: String(64 * 1024 * 1024), CIRCLE_HUB_MAX_REQUEST_BYTES: String(64 * 1024 * 1024) }).some((problem) =>
      problem.includes('base64'),
    ),
  );
  const longSocket = `/${'s'.repeat(95)}`;
  assert.ok(problems({ ...BASE, CIRCLE_HUB_DATABASE_SOCKET_DIR: longSocket }).some((problem) => problem.includes('太长')));
  assert.ok(problems({ ...BASE, CIRCLE_HUB_DATABASE_SOCKET_DIR: 'pg' }).some((problem) => problem.includes('绝对路径')));
});

test('loopback addresses only', () => {
  for (const host of ['127.0.0.1', '127.255.0.9', '::1']) assert.equal(isLoopbackAddress(host), true, host);
  for (const host of ['localhost', '0.0.0.0', '128.0.0.1', '127.0.0.256', '127.0.0.01', '::', '::ffff:127.0.0.1', '192.0.2.1', '']) {
    assert.equal(isLoopbackAddress(host), false, host);
  }
});

test('unknown CIRCLE_HUB_* names refuse to start; secret-looking names are pointed at the vault', () => {
  const typo = problems({ ...BASE, CIRCLE_HUB_DATADIR: '/x' });
  assert.equal(typo.length, 1);
  assert.match(typo[0], /CIRCLE_HUB_DATADIR 不是 Hub 的配置项（可能拼错了）/);
  for (const name of ['CIRCLE_HUB_DATABASE_PASSWORD', 'CIRCLE_HUB_TOKEN', 'CIRCLE_HUB_API_KEY', 'CIRCLE_HUB_SECRET']) {
    const found = problems({ ...BASE, [name]: 'value-that-must-not-echo' });
    assert.equal(found.length, 1, name);
    assert.match(found[0], /只经密钥库命令进入 Hub/);
    assert.doesNotMatch(found[0], /value-that-must-not-echo/);
  }
  // A program that reads a client-side name itself may say so; the Hub configuration still never reads it.
  const config = loadConfig({ ...BASE, CIRCLE_HUB_TOKEN: 'client-side' }, { allowUnknown: ['CIRCLE_HUB_TOKEN'] });
  assert.equal(JSON.stringify(config).includes('client-side'), false);
  assert.equal(Object.keys(HUB_ENVIRONMENT).every((name) => name.startsWith('CIRCLE_HUB_')), true);
});

test('CIRCLE_HUB_JEV_MODEL, the removed judgment-service model variable, is an unknown name now and refuses to start', () => {
  for (const value of ['jev-1.13.0', 'jev-latest', '']) {
    const found = problems({ ...BASE, CIRCLE_HUB_JEV_MODEL: value });
    assert.equal(found.length, 1, JSON.stringify(value));
    assert.match(found[0], /CIRCLE_HUB_JEV_MODEL 不是 Hub 的配置项（可能拼错了）/);
    assert.match(found[0], /CIRCLE_HUB_DATA_DIR/, 'the problem lists the names that do exist');
  }
});

test('the names only platform commands read are tolerated and never read; other unknown names still refuse to start', () => {
  assert.deepEqual(Object.keys(PLATFORM_ONLY_ENVIRONMENT), ['CIRCLE_HUB_LIBPQ_BIN']);
  const config = loadConfig({ ...BASE, CIRCLE_HUB_LIBPQ_BIN: '/opt/synthetic/libpq/bin' });
  assert.deepEqual(config, loadConfig(BASE));
  assert.equal(JSON.stringify(config).includes('/opt/synthetic/libpq/bin'), false);
  assert.equal(Object.keys(HUB_ENVIRONMENT).some((name) => name in PLATFORM_ONLY_ENVIRONMENT), false);
  // CIRCLE_HUB_HOME is not a platform name (hub/platform reads the data root from CIRCLE_HUB_DATA_DIR and refuses it too).
  const home = problems({ ...BASE, CIRCLE_HUB_HOME: '/srv/elsewhere' });
  assert.equal(home.length, 1);
  assert.match(home[0], /CIRCLE_HUB_HOME 不是 Hub 的配置项/);
});

test('retired CIRCLE_SERVER_* names refuse to start, even empty or beside the new name, and values never appear', () => {
  assert.deepEqual(retiredEnvironmentKeys({ CIRCLE_SERVER_B: 'x', OTHER: 'y', CIRCLE_SERVER_A: '' }), ['CIRCLE_SERVER_A', 'CIRCLE_SERVER_B']);
  assert.doesNotThrow(() => assertNoRetiredEnvironment({ CIRCLE_HUB_PORT: '1', CIRCLE_SERVERLESS: 'unrelated' }));
  for (const env of [
    { CIRCLE_SERVER_DATA_DIR: '/old/secret-path' },
    { CIRCLE_SERVER_PORT: '' },
    { ...BASE, CIRCLE_SERVER_DATA_DIR: '/old/secret-path' },
  ]) {
    assert.throws(
      () => loadConfig(env),
      (error: unknown) => error instanceof HubEnvironmentError && !error.message.includes('/old/secret-path') && error.keys.length === 1,
    );
  }
  assert.throws(
    () => assertNoRetiredEnvironment({ CIRCLE_SERVER_DATA_DIR: 'x', CIRCLE_SERVER_DATABASE_CONFIG: 'y' }),
    (error: unknown) =>
      error instanceof HubEnvironmentError &&
      error.message.includes('CIRCLE_SERVER_DATA_DIR -> CIRCLE_HUB_DATA_DIR') &&
      error.message.includes('CIRCLE_SERVER_DATABASE_CONFIG（没有同名的新变量'),
  );
});

test('the retired keychain names refuse to start, even empty or beside the required variables, saying where the keys are now', () => {
  assert.deepEqual(Object.keys(RETIRED_NAMES).sort(), ['CIRCLE_HUB_KEYCHAIN_ACCOUNT', 'CIRCLE_HUB_KEYCHAIN_SERVICE']);
  assert.deepEqual(retiredEnvironmentKeys({ CIRCLE_HUB_KEYCHAIN_SERVICE: '', CIRCLE_HUB_PORT: '1' }), ['CIRCLE_HUB_KEYCHAIN_SERVICE']);
  for (const env of [
    { CIRCLE_HUB_KEYCHAIN_SERVICE: 'synthetic-service' },
    { ...BASE, CIRCLE_HUB_KEYCHAIN_ACCOUNT: '' },
    { ...BASE, CIRCLE_HUB_KEYCHAIN_SERVICE: 'synthetic-service', CIRCLE_HUB_KEYCHAIN_ACCOUNT: 'synthetic-account' },
  ]) {
    assert.throws(
      () => loadConfig(env),
      (error: unknown) =>
        error instanceof HubEnvironmentError &&
        error.keys.every((key) => key in RETIRED_NAMES) &&
        error.message.includes('不再使用 macOS 钥匙串') &&
        error.message.includes('$CIRCLE_HUB_DATA_DIR/keys') &&
        !error.message.includes('synthetic-'),
      JSON.stringify(env),
    );
  }
  // Both kinds of retired name in one environment are both named.
  assert.throws(
    () => assertNoRetiredEnvironment({ CIRCLE_SERVER_PORT: '1', CIRCLE_HUB_KEYCHAIN_ACCOUNT: 'x' }),
    (error: unknown) => error instanceof HubEnvironmentError && error.keys.length === 2 && error.message.includes('CIRCLE_SERVER_PORT -> CIRCLE_HUB_PORT') && error.message.includes('CIRCLE_HUB_KEYCHAIN_ACCOUNT'),
  );
});

test('the guard module stops a process that carries a retired name', () => {
  const guard = join(fileURLToPath(new URL('.', import.meta.url)), 'guard.ts');
  const environment = { PATH: process.env.PATH ?? '' };
  const clean = spawnSync(process.execPath, ['--input-type=module', '-e', `await import(${JSON.stringify(guard)}); console.log('started')`], {
    env: environment,
    encoding: 'utf8',
  });
  assert.equal(clean.status, 0, clean.stderr);
  assert.match(clean.stdout, /started/);
  const retired = spawnSync(process.execPath, ['--input-type=module', '-e', `await import(${JSON.stringify(guard)}); console.log('started')`], {
    env: { ...environment, CIRCLE_SERVER_PORT: '1' },
    encoding: 'utf8',
  });
  assert.notEqual(retired.status, 0);
  assert.doesNotMatch(retired.stdout, /started/);
  assert.match(retired.stderr, /HubEnvironmentError/);
  const keychain = spawnSync(process.execPath, ['--input-type=module', '-e', `await import(${JSON.stringify(guard)}); console.log('started')`], {
    env: { ...environment, CIRCLE_HUB_KEYCHAIN_SERVICE: 'circle-hub' },
    encoding: 'utf8',
  });
  assert.notEqual(keychain.status, 0);
  assert.doesNotMatch(keychain.stdout, /started/);
  assert.match(keychain.stderr, /HubEnvironmentError/);
});


test('knowledge index configuration bounds both byte limits independently of personal content capacity',()=>{
  assert.equal(loadConfig(BASE).limits.maxEntryIndexBytes,1024*1024);
  assert.equal(loadConfig(BASE).limits.maxSpaceIndexBytes,64*1024*1024);
  assert.equal(loadConfig(BASE).limits.maxProductIndexBytes,1024*1024*1024);
  for(const [key,maximum] of [['CIRCLE_HUB_MAX_ENTRY_INDEX_BYTES',16*1024*1024],['CIRCLE_HUB_MAX_SPACE_INDEX_BYTES',4*1024*1024*1024],['CIRCLE_HUB_MAX_PRODUCT_INDEX_BYTES',16*1024*1024*1024]] as const){
    for(const value of ['0','1023',String(maximum+1),'1.5','NaN'])assert.ok(problems({...BASE,[key]:value}).some(problem=>problem.includes(key)),key+':'+value);
    for(const value of ['1024',String(maximum)])assert.doesNotThrow(()=>loadConfig({...BASE,[key]:value}));
  }
});

test('memory document and active-space caps default to decimal bytes and are configurable',()=>{
 assert.equal(loadConfig(BASE).limits.maxMemoryDocumentBytes,24000);assert.equal(loadConfig(BASE).limits.maxMemorySpaceBytes,48000);assert.equal(loadConfig(BASE).limits.maxMemorySpaceDocuments,20);
 const limits=loadConfig({...BASE,CIRCLE_HUB_MAX_MEMORY_DOCUMENT_BYTES:'12000',CIRCLE_HUB_MAX_MEMORY_SPACE_BYTES:'36000'}).limits;assert.equal(limits.maxMemoryDocumentBytes,12000);assert.equal(limits.maxMemorySpaceBytes,36000);
 assert.equal(loadConfig({...BASE,CIRCLE_HUB_MAX_MEMORY_SPACE_DOCUMENTS:'7'}).limits.maxMemorySpaceDocuments,7);
 for(const key of ['CIRCLE_HUB_MAX_MEMORY_DOCUMENT_BYTES','CIRCLE_HUB_MAX_MEMORY_SPACE_BYTES','CIRCLE_HUB_MAX_MEMORY_SPACE_DOCUMENTS'])assert.throws(()=>loadConfig({...BASE,[key]:'0'}));
});

 test('sync batch bytes are configurable within the approved range',()=>{
  assert.equal(loadConfig(BASE).limits.maxSyncBatchBytes,8*1024*1024);
  for(const value of ['0','1023','67108865','NaN'])assert.throws(()=>loadConfig({...BASE,CIRCLE_HUB_SYNC_MAX_BATCH_BYTES:value}));
  assert.equal(loadConfig({...BASE,CIRCLE_HUB_SYNC_MAX_BATCH_BYTES:'1024'}).limits.maxSyncBatchBytes,1024);
 });

test('sync request limits use the approved variable and reject invalid values', () => {
  assert.equal(loadConfig(BASE).limits.syncRequestsPerMinute,120);
  for(const value of ['1','10000'])assert.equal(loadConfig({...BASE,CIRCLE_HUB_SYNC_REQUESTS_PER_MINUTE:value}).limits.syncRequestsPerMinute,Number(value));
  for(const value of ['0','10001','1.5','-1','NaN'])assert.throws(()=>loadConfig({...BASE,CIRCLE_HUB_SYNC_REQUESTS_PER_MINUTE:value}));
});

test('CIRCLE_HUB_MIN_CIRCLE_VERSION accepts strict MAJOR.MINOR.PATCH and rejects ranges or leading zeros', () => {
  assert.equal('minCircleVersion' in loadConfig(BASE), false);
  assert.equal(loadConfig({ ...BASE, CIRCLE_HUB_MIN_CIRCLE_VERSION: '' }).minCircleVersion, undefined);
  assert.equal(loadConfig({ ...BASE, CIRCLE_HUB_MIN_CIRCLE_VERSION: '1.18.1' }).minCircleVersion, '1.18.1');
  assert.equal(loadConfig({ ...BASE, CIRCLE_HUB_MIN_CIRCLE_VERSION: '0.0.1' }).minCircleVersion, '0.0.1');
  for (const bad of ['>=1.18.1', '^1.18.0', '1.18', '01.18.1', '1.18.1-beta.1']) {
    const found = problems({ ...BASE, CIRCLE_HUB_MIN_CIRCLE_VERSION: bad });
    assert.ok(found.some((problem) => problem.includes('CIRCLE_HUB_MIN_CIRCLE_VERSION')), bad);
  }
});
