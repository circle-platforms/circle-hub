// Vault (adapted from the earlier private vault): AES-256-GCM sealed entries under <data>/vault. The entry name is bound as
// associated data, so a renamed or copied entry does not open; replaces are atomic; the key comes only from a KeyProvider and
// is never created implicitly. A key-check file tells a wrong key apart from an altered entry.
import { createCipheriv, createDecipheriv, createHmac, createHash, randomBytes } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, mkdir, open, readFile, readdir, rename, stat, unlink, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import type { KeyProvider, Vault, VaultVerification, VaultSecretMetadata, VaultSecretMaterial, VaultSecretWrite, VaultSecretWriteResult, VaultArchiveReceipt } from './api.ts';
import { VariableName, SecretRecord, SecretSidecar, SecretMetadataFile } from '../../contracts/src/variables.ts';
import { validateChangeReason, VariableError } from './variables.ts';
import { isDigestRule } from '../../contracts/generated/vocabulary.ts';
import { VaultError, VaultReadinessError, type VaultReadinessIssue, isVaultReadBoundaryError, unexpectedVaultReadError } from './errors.ts';

const NAME = /^[a-z0-9][a-z0-9._-]{0,99}$/;
const SECRET_VALUE = /^secret\.([a-z][a-z0-9_]{0,63})\.[a-f0-9]{24}$/;
const SUFFIX = '.sealed';
const KEY_CHECK = 'key-check';
const FORMAT = 1;
const MAX_VALUE_BYTES = 64 * 1024;
const MAX_SEALED_BYTES = 128 * 1024;
/** AES-256-GCM with a 96-bit IV and the full 128-bit tag; anything shorter is refused, never accepted as a weaker tag. */
const IV_BYTES = 12;
const TAG_BYTES = 16;

function errno(error: unknown): string | undefined {
  return (error as NodeJS.ErrnoException | undefined)?.code;
}

/** Shows that a secret is set and how long it is, never any of its characters. */
export function maskedForDisplay(value: string | Uint8Array | null | undefined): string {
  if (value === null || value === undefined) return '未设置';
  const length = typeof value === 'string' ? [...value].length : value.byteLength;
  return length === 0 ? '已设置（空值）' : `已设置（长度 ${length}）`;
}

/** Key in a 0600 file. For tests and development; the deployed Hub uses the platform's key file provider (hubKeyProvider). */
export class FileKeyProvider implements KeyProvider {
  readonly path: string;

  constructor(path: string) {
    this.path = path;
  }

  async getKey(): Promise<Uint8Array> {
    let key: Buffer;
    try {
      key = await readFile(this.path);
    } catch (error) {
      if (errno(error) === 'ENOENT') throw new VaultError('密钥库主密钥不存在；密钥只在显式初始化时创建');
      throw error;
    }
    if (key.byteLength !== 32) throw new VaultError('密钥库主密钥长度不对（应为 32 字节）');
    return new Uint8Array(key);
  }

  async initKey(): Promise<void> {
    await mkdir(dirname(this.path), { recursive: true, mode: 0o700 });
    let handle;
    try {
      handle = await open(this.path, 'wx', 0o600);
    } catch (error) {
      if (errno(error) === 'EEXIST') throw new VaultError('密钥库主密钥已经存在，不会替换');
      throw error;
    }
    try {
      await handle.writeFile(randomBytes(32));
      await handle.sync();
    } finally {
      await handle.close();
    }
  }
}

interface Sealed {
  v: number;
  iv: string;
  tag: string;
  data: string;
}

// Values and authenticated metadata are in separate directories. Retain only the facts needed to compare
// them, collected from the exact bytes the read-only verifier opened. Normal vault reads may write a key check.
interface NamedSecretCheck {
  metadata?: SecretMetadataFile;
  values: Map<string, { digest: string; length: number }>;
  invalid?: true;
}

function matchesMetadata(name: string, check: NamedSecretCheck): boolean {
  if (check.invalid || !check.metadata || 'secret.' + check.metadata.name.toLowerCase() !== name) return false;
  const retained = check.metadata.versions.filter(row => row.sealed_sha256 !== null);
  return retained.length === check.values.size && retained.every(row => {
    const value = check.values.get(row.sealed_entry);
    return value?.digest === row.sealed_sha256 && value.length === row.metadata.length;
  });
}

const SECRET_QUEUES = new Map<string, Promise<unknown>>();

export class FileVault implements Vault {
  readonly directory: string;
  readonly #provider: KeyProvider | undefined;
  readonly #move: typeof rename;
  readonly #writeReceipt: typeof writeFile;

  constructor(directory: string, provider?: KeyProvider, move: typeof rename = rename, writeReceipt: typeof writeFile = writeFile) {
    this.directory = directory;
    this.#provider = provider;
    this.#move = move;
    this.#writeReceipt = writeReceipt;
  }

  #secretEntry(name: string): string {
    if (!VariableName.safeParse(name).success) throw new VaultError('密钥名字不合规则');
    return 'secret.' + name.toLowerCase();
  }
  #metadataVault(): FileVault { return new FileVault(join(this.directory, 'metadata'), this.#provider); }

  #metadataFailure(name: string, entry: string, missing: readonly string[], reason: string): VaultReadinessError {
    return new VaultReadinessError([{ name, entry, missing, reason, next_action: `管理员持有值时可执行 circle-hub secret set --name ${name} --reason <理由>（值从标准输入）；未认证旧条目会归档保留并记录“归档后重新设置”，无可信旧版本时新序数从1开始、以新cipher身份区分。若有可信原事实，也可先恢复 vault/metadata/${this.#secretEntry(name)}.sealed；不猜版本，不运行 key init` }]);
  }

  async #metadataFile(name: string): Promise<SecretMetadataFile | null> {
    const entry = this.#secretEntry(name), metadata = this.#metadataVault();
    let present: boolean;
    try { present = await metadata.has(entry); }
    catch (error) { if (!isVaultReadBoundaryError(error)) throw unexpectedVaultReadError(); throw this.#metadataFailure(name, 'metadata/' + entry + '.sealed', ['metadata'], '认证元数据文件无法访问；请检查目录和读取权限'); }
    if (!present) {
      let values: string[];
      try { values = (await this.list()).filter(candidate => candidate.startsWith(entry + '.') && /^[a-f0-9]{24}$/.test(candidate.slice(entry.length + 1))); }
      catch (error) { if (!isVaultReadBoundaryError(error)) throw unexpectedVaultReadError(); throw this.#metadataFailure(name, entry, ['inventory'], '无法列出该名字的封存条目'); }
      if (values.length) throw new VaultReadinessError(values.map(value => ({ name, entry: value + '.sealed', missing: ['metadata', 'version', 'current', 'digest_rule', 'set_by', 'set_at'], reason: '封存缺少认证元数据；不能从文件时间推断版本或原设置事实', next_action: `管理员持有值时可执行 circle-hub secret set --name ${name} --reason <理由>（标准输入提供值）；程序归档保留原条目并审计“归档后重新设置”，不伪造旧版本。若有可信原设置事实，可恢复 vault/metadata/${entry}.sealed 后重试；不要猜版本或新建主密钥` })));
      return null;
    }
    let text: string | null;
    try { text = await metadata.getText(entry); }
    catch (error) { if (!isVaultReadBoundaryError(error)) throw unexpectedVaultReadError(); throw new VaultReadinessError([{ name, entry: 'metadata/' + entry + '.sealed', missing: ['authentication'], reason: '密钥元数据无法认证；当前主密钥不可用、原件或认证标签不合', next_action: '请管理员运行 circle-hub key status 检查主密钥，并恢复匹配的原主密钥或经过核验的认证元数据备份；不要运行 key init' }]); }
    let input: unknown;
    try { input = text === null ? null : JSON.parse(text); }
    catch (error) { if (!(error instanceof SyntaxError)) throw unexpectedVaultReadError(); throw this.#metadataFailure(name, 'metadata/' + entry + '.sealed', ['metadata'], '认证内容不是可解析的元数据JSON；没有使用其中任何值'); }
    const parsed = SecretMetadataFile.safeParse(input);
    if (!parsed.success) {
      const allowed = new Set([...Object.keys(SecretMetadataFile.shape), ...Object.keys(SecretSidecar.shape), ...Object.keys(SecretRecord.shape)]);
      const fields = new Set(parsed.error.issues.flatMap(issue => issue.path.filter((part): part is string => typeof part === 'string' && allowed.has(part)).slice(-1)));
      const versions = input !== null && typeof input === 'object' && !Array.isArray(input) ? (input as { versions?: unknown }).versions : undefined;
      if (Array.isArray(versions)) {
        const rows = versions.filter((row): row is Record<string, unknown> => row !== null && typeof row === 'object' && !Array.isArray(row));
        if (rows.length !== versions.length || rows.filter(row => row.current === true).length !== 1 || rows.at(-1)?.current !== true) fields.add('current');
        let previous = 0;
        for (const row of rows) {
          const m = row.metadata !== null && typeof row.metadata === 'object' && !Array.isArray(row.metadata) ? row.metadata as Record<string, unknown> : null;
          if (!m) { fields.add('metadata'); continue; }
          if (!Number.isSafeInteger(m.version) || (m.version as number) <= previous) fields.add('version');
          if (typeof m.version === 'number') previous = m.version;
          if (!isDigestRule(m.digest_rule)) fields.add('digest_rule');
        }
      } else { fields.add('versions'); fields.add('current'); }
      if (!fields.size) fields.add('metadata');
      throw this.#metadataFailure(name, 'metadata/' + entry + '.sealed', [...fields], `认证元数据字段缺失或不符合规则：${[...fields].join('、')}`);
    }
    if (parsed.data.name !== name) throw this.#metadataFailure(name, 'metadata/' + entry + '.sealed', ['name'], '认证元数据中的名字与请求名字不一致');
    return parsed.data;
  }

  async #writeMetadata(input: SecretMetadataFile): Promise<void> {
    const parsed = SecretMetadataFile.safeParse(input);
    if (!parsed.success) throw new VaultError('密钥元数据缺少可验证的名字、版本、当前标记或密文身份');
    await this.#key();
    for (const row of parsed.data.versions) if (row.sealed_sha256 !== null) {
      try {
        const original = await readVerifiedFile(this.#path(row.sealed_entry), MAX_SEALED_BYTES);
        if (createHash('sha256').update(original.bytes).digest('hex') !== row.sealed_sha256) throw new Error();
      } catch { throw new VaultError('原封存密文不存在或与提供的身份不符；未写入元数据'); }
    }
    try { await this.#metadataVault().put(this.#secretEntry(parsed.data.name), JSON.stringify(parsed.data)); }
    catch { throw new VaultError('认证元数据写入未完成；请检查主密钥、目录和容量'); }
  }

  async writeSecretMetadata(input: SecretMetadataFile): Promise<void> {
    const parsed = SecretMetadataFile.safeParse(input);
    if (!parsed.success) throw new VaultError('密钥元数据缺少可验证的名字、版本、当前标记或密文身份');
    await this.#changeSecret(parsed.data.name, () => this.#writeMetadata(parsed.data));
  }

  async #sidecarValue(row: SecretSidecar): Promise<string | undefined> {
    if (row.sealed_sha256 === null || row.metadata.revoked) return undefined;
    const name = row.metadata.name, entry = row.sealed_entry + '.sealed';
    const fail = (missing: readonly string[], reason: string, next_action: string) => new VaultReadinessError([{ name, entry, missing, reason, next_action }]);
    let original: Awaited<ReturnType<typeof readVerifiedFile>>;
    try { original = await readVerifiedFile(this.#path(row.sealed_entry), MAX_SEALED_BYTES); }
    catch (error) {
      if (!isVaultReadBoundaryError(error)) throw unexpectedVaultReadError();
      if (errno(error) === 'ENOENT') throw fail(['cipher'], '引用的原封存文件不存在；没有取值', '请管理员从校验过的备份恢复该原sealed文件；保留原文件名和字节，再重试');
      throw fail(['cipher'], '原封存文件无法安全读取；没有取值', '请管理员检查该sealed文件的类型、属主和读取权限，或恢复校验过的原件后重试');
    }
    if (createHash('sha256').update(original.bytes).digest('hex') !== row.sealed_sha256) throw fail(['sealed_sha256'], '原封存密文字节与认证身份不符；没有取值', '请管理员恢复与认证元数据中cipher身份一致的原sealed文件；不要重新计算摘要掩盖原件变化');
    let key: Buffer;
    try { key = await this.#key(); }
    catch (error) { if (!isVaultReadBoundaryError(error)) throw unexpectedVaultReadError(); throw fail(['authentication'], '当前主密钥不可用或与密钥库不符；没有取值', '请管理员运行 circle-hub key status 检查并恢复本数据根对应的原主密钥；不要运行 key init'); }
    let plain: Uint8Array;
    try { plain = openSealed(row.sealed_entry, original.bytes.toString('utf8'), key); }
    catch (error) { if (!isVaultReadBoundaryError(error)) throw unexpectedVaultReadError(); throw fail(['authentication'], '原封存认证失败；主密钥或原件不匹配；没有取值', '请管理员检查原主密钥和原sealed文件来自同一备份，并恢复核验过的原件'); }
    try {
      let value: string;
      try { value = new TextDecoder('utf-8', { fatal: true }).decode(plain); }
      catch (error) { if (!isVaultReadBoundaryError(error)) throw unexpectedVaultReadError(); throw fail(['cipher'], '原封存不是有效UTF-8凭据文本；没有取值', '请管理员检查该条目是否确为命名密钥；不要把登录状态或脱敏字典作为密钥导入'); }
      if ([...value].length !== row.metadata.length) throw fail(['length'], '封存值字符长度与认证元数据不等；没有取值', '请管理员根据原设置记录检查length并恢复相匹配的原sealed文件或认证元数据，不推断或输出值');
      return value;
    } finally { plain.fill(0); }
  }

  async #changeSecret<T>(name: string, change: () => Promise<T>): Promise<T> {
    const entry = this.#secretEntry(name), identity = this.directory + '/' + entry;
    const before = SECRET_QUEUES.get(identity) ?? Promise.resolve();
    const pending = before.catch(() => {}).then(async () => {
      const locks = this.directory + '.locks';
      await mkdir(locks, { recursive: true, mode: 0o700 });
      let lock;
      try { lock = await open(join(locks, entry), 'wx', 0o600); }
      catch { throw new VaultError('该名字的密钥正在修改，或上次操作未结束；请管理员检查后重试'); }
      try { return await change(); }
      finally { await lock.close(); await unlink(join(locks, entry)); }
    });
    SECRET_QUEUES.set(identity, pending);
    try { return await pending; }
    finally { if (SECRET_QUEUES.get(identity) === pending) SECRET_QUEUES.delete(identity); }
  }

  async secretNames(): Promise<string[]> {
    const names = (await this.list()).flatMap(entry => {
      const match = SECRET_VALUE.exec(entry);
      return match ? [match[1].toUpperCase()] : [];
    });
    for (const entry of await this.#metadataVault().list()) {
      const match = /^secret\.([a-z][a-z0-9_]{0,63})$/.exec(entry);
      if (!match) throw new VaultReadinessError([{ name: null, entry: 'metadata/', missing: ['namespace'], reason: '密钥元数据目录中有不属于正式命名空间的条目', next_action: '请管理员检查metadata目录；仅接受secret.<逻辑名小写>.sealed，登录状态、脱敏字典与key-check按各自命名空间原样保留' }]);
      names.push(match[1].toUpperCase());
    }
    return [...new Set(names)].sort();
  }

  async secretMetadata(name: string): Promise<VaultSecretMetadata | null> {
    return (await this.#metadataFile(name))?.versions.at(-1)?.metadata ?? null;
  }

  async secretIdentity(name: string): Promise<import('../../contracts/src/variables.ts').SecretCipherIdentity | null> {
    const current = (await this.#metadataFile(name))?.versions.at(-1);
    if (!current || current.metadata.revoked || current.sealed_sha256 === null) return null;
    return { name, version: current.metadata.version, sealed_sha256: current.sealed_sha256 };
  }

  async secretHistoryIdentities(name: string): Promise<import('../../contracts/src/variables.ts').SecretCipherIdentity[]> {
    const rows = (await this.#metadataFile(name))?.versions ?? [];
    return rows.flatMap(row => row.sealed_sha256 === null ? [] : [{ name, version: row.metadata.version, sealed_sha256: row.sealed_sha256 }]).reverse();
  }

  async secretHistory(name: string): Promise<VaultSecretMetadata[]> {
    return (await this.#metadataFile(name))?.versions.map(row => row.metadata).reverse() ?? [];
  }

  async readSecret(name: string): Promise<VaultSecretMaterial | null> {
    const current = (await this.#metadataFile(name))?.versions.at(-1);
    if (!current || current.metadata.revoked) return null;
    const value = await this.#sidecarValue(current);
    if (value === undefined) throw new VaultError('当前版本缺少封存值；没有取值');
    if (current.sealed_sha256 === null) throw new VaultError('当前版本缺少认证密文身份；没有取值');
    return { name, version: current.metadata.version, sealed_sha256: current.sealed_sha256, metadata: current.metadata, value };
  }

  async recentSecrets(names?: readonly string[]): Promise<VaultSecretMaterial[]> {
    const out: VaultSecretMaterial[] = [], issues: VaultReadinessIssue[] = [];
    let selected: string[];
    try { selected = names === undefined ? await this.secretNames() : [...new Set(names.map(name => { this.#secretEntry(name); return name; }))]; }
    catch (error) {
      if (error instanceof VaultReadinessError) throw error;
      if (!isVaultReadBoundaryError(error)) throw unexpectedVaultReadError();
      throw new VaultReadinessError([{ name: null, entry: 'vault/', missing: ['inventory'], reason: '无法列出密钥库的正式命名条目', next_action: '请管理员检查vault与metadata目录的属主和读取权限，再重试；不要改动或解释其他命名空间的opaque状态文件' }]);
    }
    for (const name of selected) {
      try {
        const state = await this.#metadataFile(name);
        if (state?.versions.at(-1)?.metadata.revoked) continue;
        for (const row of (state?.versions ?? []).filter(row => row.sealed_sha256 !== null).slice(-2)) {
          try {
            const value = await this.#sidecarValue(row);
            if (value !== undefined && row.sealed_sha256 !== null) out.push({ name, version: row.metadata.version, sealed_sha256: row.sealed_sha256, metadata: row.metadata, value });
          } catch (error) {
            if (error instanceof VaultReadinessError) issues.push(...error.issues);
            else throw error;
          }
        }
      } catch (error) {
        if (error instanceof VaultReadinessError) issues.push(...error.issues);
        else if (isVaultReadBoundaryError(error)) issues.push({ name, entry: this.#secretEntry(name), missing: ['metadata'], reason: '该名字的认证元数据未能验证', next_action: '请管理员依据原设置事实恢复该名字的认证元数据，并检查目录读取权限；不会从旧数据库或文件时间补造事实' });
        else throw unexpectedVaultReadError();
      }
    }
    if (issues.length) throw new VaultReadinessError(issues);
    return out;
  }

  async #archiveAndSet(input: VaultSecretWrite, previous: SecretMetadataFile | null): Promise<VaultSecretWriteResult> {
    const logical = this.#secretEntry(input.name);
    const next = (previous?.versions.at(-1)?.metadata.version ?? 0) + 1;
    const metadata: VaultSecretMetadata = { schema: 'secret@1', name: input.name, entry: logical, version: next, digest_rule: input.digest_rule, length: [...input.value].length, set_by: input.set_by, set_at: input.set_at, revoked: false };
    if (!SecretRecord.safeParse(metadata).success || !metadata.set_by || !metadata.set_at) throw new VaultError('设置人的身份或时间不合认证元数据规则；没有归档');
    await this.#key();
    const originals = (await this.list()).filter(entry => entry.startsWith(logical + '.') && /^[a-f0-9]{24}$/.test(entry.slice(logical.length + 1))).map(entry => ({ source: this.#path(entry), entry: entry + '.sealed', folder: 'values' }));
    if (await this.#metadataVault().has(logical)) originals.push({ source: join(this.directory, 'metadata', logical + '.sealed'), entry: 'metadata/' + logical + '.sealed', folder: 'metadata' });
    if (!originals.length) throw new VaultError('没有可归档的原条目；未重新设置');
    const directory = 'archive/' + randomBytes(16).toString('hex');
    const target = join(this.directory, directory);
    await mkdir(join(this.directory, 'archive'), { recursive: true, mode: 0o700 });
    await mkdir(target, { mode: 0o700 });
    await mkdir(join(target, 'values'), { mode: 0o700 });
    await mkdir(join(target, 'metadata'), { mode: 0o700 });
    const planned = [];
    for (const original of originals) {
      const bytes = await readVerifiedFile(original.source, MAX_SEALED_BYTES);
      const basename = original.entry.slice(original.entry.lastIndexOf('/') + 1);
      planned.push({ ...original, destination: join(target, original.folder, basename), archived_entry: directory + '/' + original.folder + '/' + basename, sealed_sha256: createHash('sha256').update(bytes.bytes).digest('hex') });
    }
    const receipt: VaultArchiveReceipt = { name: input.name, by: input.set_by, at: input.set_at, directory, previous_version: previous?.versions.at(-1)?.metadata.version ?? null, new_version: next, entries: planned.map(({ entry, archived_entry, sealed_sha256 }) => ({ entry, archived_entry, sealed_sha256 })) };
    const receiptPath = join(target, 'receipt.json');
    await this.#writeReceipt(receiptPath, JSON.stringify({ operation: '归档后重新设置', completed: false, ...receipt }), { mode: 0o600 });
    const moved: typeof planned = [];
    const entry = logical + '.' + randomBytes(12).toString('hex');
    let metadataWriteCompleted = false;
    let newCipherIdentity: string | null = null;
    try {
      for (const file of planned) {
        await this.#move(file.source, file.destination);
        moved.push(file);
        const archived = await readVerifiedFile(file.destination, MAX_SEALED_BYTES);
        if (createHash('sha256').update(archived.bytes).digest('hex') !== file.sealed_sha256) throw new VaultError('归档文件与原密文身份不符');
      }
      await this.put(entry, input.value);
      const cipher = await readVerifiedFile(this.#path(entry), MAX_SEALED_BYTES);
      newCipherIdentity = createHash('sha256').update(cipher.bytes).digest('hex');
      const rows: SecretMetadataFile['versions'] = (previous?.versions ?? []).map(row => ({ ...row, current: false, sealed_sha256: null }));
      rows.push({ metadata, sealed_entry: entry, sealed_sha256: newCipherIdentity, current: true });
      await this.#writeMetadata({ name: input.name, versions: rows });
      metadataWriteCompleted = true;
      await this.#writeReceipt(receiptPath, JSON.stringify({ operation: '归档后重新设置', completed: true, ...receipt }), { mode: 0o600 });
      return { ...metadata, archive: receipt };
    } catch {
      const activeMetadata = this.#metadataVault();
      let observedNewPublication = false;
      try {
        const text = await activeMetadata.getText(logical);
        const parsed = SecretMetadataFile.safeParse(text === null ? null : JSON.parse(text));
        const current = parsed.success ? parsed.data.versions.at(-1) : null;
        if (current?.sealed_entry === entry && current.sealed_sha256 === newCipherIdentity && newCipherIdentity !== null) {
          const actual = await readVerifiedFile(this.#path(entry), MAX_SEALED_BYTES);
          observedNewPublication = createHash('sha256').update(actual.bytes).digest('hex') === newCipherIdentity;
        }
      } catch { /* The rollback below checks the original bytes itself. */ }
      if (metadataWriteCompleted && observedNewPublication) {
        try { await this.#writeReceipt(receiptPath, JSON.stringify({ operation: '归档后重新设置', completed: false, published: true, ...receipt }), { mode: 0o600 }); } catch { /* The original pending receipt remains. */ }
        throw new VaultError(`新值与认证元数据已发布，但归档收据完成标记未写成；原件保留于 ${directory}，本次未完成审计，不能视为成功`);
      }
      const originalMetadata = planned.find(file => file.folder === 'metadata');
      if (!originalMetadata || moved.includes(originalMetadata)) {
        try { await activeMetadata.remove(logical); } catch { /* The final identity checks decide whether recovery succeeded. */ }
      }
      try { await this.remove(entry); } catch { /* Absence is checked below, not the result of the call. */ }
      for (const file of [...moved].reverse()) {
        try { await this.#move(file.destination, file.source); } catch { /* Every original identity is checked below. */ }
      }
      let restored = true;
      for (const file of planned) {
        try {
          const actual = await readVerifiedFile(file.source, MAX_SEALED_BYTES);
          if (createHash('sha256').update(actual.bytes).digest('hex') !== file.sealed_sha256) restored = false;
        } catch { restored = false; }
      }
      try { if (await this.has(entry) || !originalMetadata && await activeMetadata.has(logical)) restored = false; } catch { restored = false; }
      let receiptRecorded = true;
      try { await this.#writeReceipt(receiptPath, JSON.stringify({ operation: '归档后重新设置', completed: false, published: observedNewPublication, restored, ...receipt }), { mode: 0o600 }); } catch { receiptRecorded = false; }
      if (restored && !receiptRecorded) throw new VaultError(`归档后重新设置未完成；原active文件已逐项验证SHA恢复，但失败收据未更新，请管理员检查 ${directory}/receipt.json；不能视为成功`);
      if (!restored) throw new VaultError(`归档后重新设置未完成，原active条目未全部恢复；请管理员依据 ${directory}/receipt.json 恢复，原件未删除，不能视为成功`);
      throw new VaultError('归档后重新设置未完成；已恢复同名原active文件，本次新元数据已撤销，请修复故障后重试');
    }
  }

  async #checkPriorValueDisclosure(name: string, reason: string | undefined): Promise<void> {
    if (reason === undefined) return;
    const logical = this.#secretEntry(name), key = await this.#key();
    try {
      for (const entry of (await this.list()).filter(candidate => candidate.startsWith(logical + '.') && /^[a-f0-9]{24}$/.test(candidate.slice(logical.length + 1)))) {
        const original = await readVerifiedFile(this.#path(entry), MAX_SEALED_BYTES);
        let plain: Uint8Array | undefined;
        try {
          try { plain = openSealed(entry, original.bytes.toString('utf8'), key); }
          catch (error) { if (error instanceof VaultError) continue; throw error; }
          let value: string;
          try { value = new TextDecoder('utf-8', { fatal: true }).decode(plain); }
          catch (error) { if (error instanceof TypeError && (error as NodeJS.ErrnoException).code === 'ERR_ENCODING_INVALID_ENCODED_DATA') continue; throw error; }
          try { validateChangeReason(reason, [value]); }
          catch (error) { if (error instanceof VariableError) throw new VaultError('理由含同名原封存值或其可逆表示；归档和设置均未执行，请重写理由'); throw error; }
        } finally { plain?.fill(0); }
      }
    } finally { key.fill(0); }
  }

  async putSecret(input: VaultSecretWrite): Promise<VaultSecretWriteResult> {
    const logical = this.#secretEntry(input.name);
    if (!isDigestRule(input.digest_rule) || typeof input.value !== 'string' || !input.value.isWellFormed() || /[\x00-\x1f\x7f-\x9f]/.test(input.value) || [...input.value].length < 1 || [...input.value].length > 4096) throw new VaultError('密钥值或摘要规则不合规则');
    return this.#changeSecret(input.name, async () => {
      await this.#checkPriorValueDisclosure(input.name, input.reason);
      let previous: SecretMetadataFile | null = null;
      try { previous = await this.#metadataFile(input.name); if (previous) await this.recentSecrets([input.name]); }
      catch (error) {
        if (!(error instanceof VaultReadinessError)) throw error;
        return this.#archiveAndSet(input, previous);
      }
      const metadata: VaultSecretMetadata = { schema: 'secret@1', name: input.name, entry: logical, version: (previous?.versions.at(-1)?.metadata.version ?? 0) + 1, digest_rule: input.digest_rule, length: [...input.value].length, set_by: input.set_by, set_at: input.set_at, revoked: false };
      if (!SecretRecord.safeParse(metadata).success || !metadata.set_by || !metadata.set_at) throw new VaultError('设置人的身份或时间不合认证元数据规则');
      const entry = logical + '.' + randomBytes(12).toString('hex');
      try { await this.put(entry, input.value); }
      catch { throw new VaultError('密钥值封存未完成；请检查主密钥、目录和容量'); }
      const cipher = await readVerifiedFile(this.#path(entry), MAX_SEALED_BYTES);
      const rows = (previous?.versions ?? []).map(row => ({ ...row, current: false }));
      rows.push({ metadata, sealed_entry: entry, sealed_sha256: createHash('sha256').update(cipher.bytes).digest('hex'), current: true });
      const retained = rows.filter(row => row.sealed_sha256 !== null && !row.metadata.revoked).slice(-2);
      const removed = rows.filter(row => row.sealed_sha256 !== null && !retained.includes(row));
      for (const row of removed) row.sealed_sha256 = null;
      try { await this.#writeMetadata({ name: input.name, versions: rows }); }
      catch (error) {
        try { await this.remove(entry); }
        catch { throw new VaultError('元数据未发布，新封存值清理未完成；请管理员检查密钥库'); }
        throw error;
      }
      try { for (const row of removed) await this.remove(row.sealed_entry); }
      catch { throw new VaultError('密钥元数据已更新，历史值清理未完成；请管理员检查密钥库'); }
      return metadata;
    });
  }

  async unsetSecret(name: string, by: string, at: string): Promise<VaultSecretMetadata> {
    return this.#changeSecret(name, async () => {
      const state = await this.#metadataFile(name), latest = state?.versions.at(-1);
      if (!state || !latest) throw new VaultError('密钥名字不存在；没有可撤回的封存值');
      if (!by || !Number.isFinite(Date.parse(at))) throw new VaultError('撤回操作者或时刻不合规则');
      const removed = state.versions.filter(row => row.sealed_sha256 !== null).map(row => row.sealed_entry);
      latest.metadata.revoked = true;
      for (const row of state.versions) row.sealed_sha256 = null;
      await this.#writeMetadata(state);
      try { for (const entry of removed) await this.remove(entry); }
      catch { throw new VaultError('密钥已撤回，历史值清理未完成；请管理员检查密钥库'); }
      return latest.metadata;
    });
  }

  async initKey(): Promise<void> {
    if (this.#provider?.initKey === undefined) throw new VaultError('当前的密钥来源不支持初始化密钥');
    await this.#provider.initKey();
  }

  async put(name: string, value: string | Uint8Array): Promise<void> {
    const target = this.#path(name);
    const plain = toBytes(value);
    const key = await this.#key();
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', key, iv);
    cipher.setAAD(associatedData(name));
    const data = Buffer.concat([cipher.update(plain), cipher.final()]);
    const sealed: Sealed = { v: FORMAT, iv: iv.toString('base64'), tag: cipher.getAuthTag().toString('base64'), data: data.toString('base64') };
    await mkdir(this.directory, { recursive: true, mode: 0o700 });
    const temporary = `${target}.${randomBytes(8).toString('hex')}.tmp`;
    try {
      const handle = await open(temporary, 'wx', 0o600);
      try {
        await handle.writeFile(JSON.stringify(sealed));
        await handle.sync();
      } finally {
        await handle.close();
      }
      await rename(temporary, target);
    } finally {
      await unlink(temporary).catch(() => {});
    }
    await syncDirectory(this.directory);
  }

  async get(name: string): Promise<Uint8Array | null> {
    const target = this.#path(name);
    const key = await this.#key();
    let text: string;
    try {
      text = await readFile(target, 'utf8');
    } catch (error) {
      if (errno(error) === 'ENOENT') return null;
      throw error;
    }
    return openSealed(name, text, key);
  }

  async getText(name: string): Promise<string | null> {
    const bytes = await this.get(name);
    return bytes === null ? null : new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  }

  async has(name: string): Promise<boolean> {
    try {
      return (await stat(this.#path(name))).isFile();
    } catch (error) {
      if (errno(error) === 'ENOENT') return false;
      throw error;
    }
  }

  async stat(name: string): Promise<{ written_at: string } | null> {
    try { const info = await stat(this.#path(name)); return info.isFile() ? { written_at: info.mtime.toISOString() } : null; }
    catch (error) { if (errno(error) === 'ENOENT') return null; throw error; }
  }

  async list(): Promise<string[]> {
    let names: string[];
    try {
      names = await readdir(this.directory);
    } catch (error) {
      if (errno(error) === 'ENOENT') return [];
      throw error;
    }
    return names
      .filter((file) => file.endsWith(SUFFIX))
      .map((file) => file.slice(0, -SUFFIX.length))
      .filter((name) => NAME.test(name))
      .sort();
  }

  /** Writers must be stopped while this runs: its metadata checks see changes during the scan but cannot freeze another process. */
  async verify(): Promise<VaultVerification> {
    const unavailable = { checked: 0, failed: 0, unknown: true };
    if (!this.#provider) return unavailable;
    let key: Buffer;
    try { key = Buffer.from(await this.#provider.getKey()); }
    catch { return unavailable; }
    try {
      if (key.byteLength !== 32) return unavailable;
      const secrets = new Map<string, NamedSecretCheck>();
      const result = await this.#verifyEntries(key, secrets, false);
      if (secrets.size) {
        let matched = 0;
        for (const [name, check] of secrets) if (matchesMetadata(name, check)) matched++;
        result.named = { matched, failed: secrets.size - matched };
      }
      return result;
    } finally { key.fill(0); }
  }

  async #verifyEntries(key: Buffer, secrets: Map<string, NamedSecretCheck>, metadata: boolean): Promise<VaultVerification> {
    const result: VaultVerification = { checked: 0, failed: 0, unknown: false };
    try {
      let before;
      try { before = await lstat(this.directory, { bigint: true }); }
      catch (error) {
        if (errno(error) === 'ENOENT') return { ...result, unknown: true };
        throw error;
      }
      if (!before.isDirectory() || before.isSymbolicLink()) throw new Error('invalid directory');
      const files = (await readdir(this.directory)).sort();
      const names = files.filter(file => file.endsWith(SUFFIX) && NAME.test(file.slice(0, -SUFFIX.length)));
      result.failed += files.length - names.length - (files.includes(KEY_CHECK) ? 1 : 0) - (!metadata && files.includes('metadata') ? 1 : 0) - (!metadata && files.includes('archive') ? 1 : 0);
      if (!metadata && files.includes('metadata')) {
        const nested = await this.#metadataVault().#verifyEntries(key, secrets, true);
        result.checked += nested.checked;
        result.failed += nested.failed;
        result.unknown ||= nested.unknown;
      }

      const observed = new Map<string, Awaited<ReturnType<typeof fingerprint>>>();
      if (files.includes(KEY_CHECK)) {
        try {
          const entry = await readVerifiedFile(join(this.directory, KEY_CHECK), 1024);
          observed.set(KEY_CHECK, entry.fingerprint);
          const expected = createHmac('sha256', key).update('circle-hub vault key check v1').digest('hex');
          if (entry.bytes.toString('utf8').trim() !== expected) result.failed++;
        } catch { result.failed++; }
      }
      for (const file of names) {
        const name = file.slice(0, -SUFFIX.length);
        const logical = metadata ? name : SECRET_VALUE.test(name) ? name.slice(0, name.lastIndexOf('.')) : null;
        let check: NamedSecretCheck | undefined;
        if (logical !== null) {
          check = secrets.get(logical) ?? { values: new Map() };
          secrets.set(logical, check);
        }
        try {
          const entry = await readVerifiedFile(join(this.directory, file), MAX_SEALED_BYTES);
          observed.set(file, entry.fingerprint);
          const plain = openSealed(name, entry.bytes.toString('utf8'), key);
          result.checked++;
          try {
            if (check) {
              const text = new TextDecoder('utf-8', { fatal: true }).decode(plain);
              if (metadata) check.metadata = SecretMetadataFile.parse(JSON.parse(text));
              else check.values.set(name, { digest: createHash('sha256').update(entry.bytes).digest('hex'), length: [...text].length });
            }
          } catch { if (check) check.invalid = true; }
          finally { plain.fill(0); }
        } catch { result.failed++; if (check) check.invalid = true; }
      }
      const after = await lstat(this.directory, { bigint: true });
      if (!sameFingerprint(before, after) || JSON.stringify((await readdir(this.directory)).sort()) !== JSON.stringify(files)) result.failed++;
      for (const [file, identity] of observed) {
        try { if (!sameFingerprint(identity, await fingerprint(join(this.directory, file)))) result.failed++; }
        catch { result.failed++; }
      }
      result.unknown ||= result.checked === 0 && result.failed === 0;
      return result;
    } catch {
      // Filesystem errors can contain a path or an entry name: never return the original error.
      return { ...result, failed: result.failed + 1, unknown: true };
    }
  }

  async remove(name: string): Promise<boolean> {
    try {
      await unlink(this.#path(name));
    } catch (error) {
      if (errno(error) === 'ENOENT') return false;
      throw error;
    }
    await syncDirectory(this.directory);
    return true;
  }

  #path(name: string): string {
    if (typeof name !== 'string' || !NAME.test(name)) throw new TypeError('vault entry names are lowercase letters, digits, dot, underscore and dash');
    return join(this.directory, `${name}${SUFFIX}`);
  }

  async #key(): Promise<Buffer> {
    if (this.#provider === undefined) throw new VaultError('没有配置密钥来源，密钥库不可用');
    const key = Buffer.from(await this.#provider.getKey());
    if (key.byteLength !== 32) throw new VaultError('密钥库主密钥长度不对（应为 32 字节）');
    await this.#checkKey(key);
    return key;
  }

  /** Compares an HMAC of a fixed text under the key with the one recorded when the vault was first used. */
  async #checkKey(key: Buffer): Promise<void> {
    const expected = createHmac('sha256', key).update('circle-hub vault key check v1').digest('hex');
    const path = join(this.directory, KEY_CHECK);
    let stored: string | null = null;
    try {
      stored = (await readFile(path, 'utf8')).trim();
    } catch (error) {
      if (errno(error) !== 'ENOENT') throw error;
    }
    if (stored === null) {
      // Entries but no check file (restored without it): the key must open an existing entry before the check is written,
      // or a second key would silently seal new entries next to the old ones.
      const names = await this.list();
      if (names.length > 0 && !(await this.#opensAnEntry(names, key))) {
        throw new VaultError('密钥与密钥库不符：现有条目没有一条能用这把主密钥解开');
      }
      await mkdir(this.directory, { recursive: true, mode: 0o700 });
      try {
        const handle = await open(path, 'wx', 0o600);
        try {
          await handle.writeFile(`${expected}\n`);
          await handle.sync();
        } finally {
          await handle.close();
        }
        return;
      } catch (error) {
        if (errno(error) !== 'EEXIST') throw error;
        stored = (await readFile(path, 'utf8')).trim();
      }
    }
    if (stored !== expected) throw new VaultError('密钥与密钥库不符：密钥库是用另一把主密钥封存的');
  }

  /** True when the key opens at least one entry (GCM authentication: a wrong key never opens one). */
  async #opensAnEntry(names: readonly string[], key: Buffer): Promise<boolean> {
    for (const name of names) {
      try {
        openSealed(name, await readFile(this.#path(name), 'utf8'), key);
        return true;
      } catch (error) {
        if (!isVaultReadBoundaryError(error)) throw unexpectedVaultReadError();
        // An altered entry or another key; try the next one.
      }
    }
    return false;
  }
}

async function fingerprint(path: string) { return lstat(path, { bigint: true }); }

function sameFingerprint(a: Awaited<ReturnType<typeof fingerprint>>, b: Awaited<ReturnType<typeof fingerprint>>): boolean {
  return a.dev === b.dev && a.ino === b.ino && a.size === b.size && a.mtimeNs === b.mtimeNs && a.ctimeNs === b.ctimeNs;
}

async function readVerifiedFile(path: string, limit: number): Promise<{ bytes: Buffer; fingerprint: Awaited<ReturnType<typeof fingerprint>> }> {
  // Nonblocking prevents an unexpected FIFO from hanging before fstat can refuse it.
  const handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const before = await handle.stat({ bigint: true });
    if (!before.isFile() || before.nlink !== 1n || before.size > BigInt(limit)) throw new VaultError('封存不是可安全读取的普通单链接文件');
    // Bound the read itself as well as the initial size check: another writer can grow a file after fstat.
    const buffer = Buffer.allocUnsafe(limit + 1);
    let offset = 0;
    while (offset < buffer.length) {
      const read = await handle.read(buffer, offset, buffer.length - offset, null);
      if (read.bytesRead === 0) break;
      offset += read.bytesRead;
    }
    if (offset > limit) throw new VaultError('封存文件超过读取上限');
    const bytes = buffer.subarray(0, offset);
    const after = await handle.stat({ bigint: true });
    const named = await fingerprint(path);
    if (!sameFingerprint(before, after) || !sameFingerprint(before, named)) throw new VaultError('封存文件在读取期间改变');
    return { bytes, fingerprint: named };
  } finally { await handle.close(); }
}

/** Opens one sealed entry; refuses a wrong format, an IV that is not 12 bytes and a tag that is not 16 bytes. */
function openSealed(name: string, text: string, key: Buffer): Uint8Array {
  let sealed: Sealed;
  try {
    sealed = JSON.parse(text) as Sealed;
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw unexpectedVaultReadError();
    throw new VaultError(`密钥库条目 ${name} 已损坏`);
  }
  if (sealed?.v !== FORMAT || typeof sealed.iv !== 'string' || typeof sealed.tag !== 'string' || typeof sealed.data !== 'string') {
    throw new VaultError(`密钥库条目 ${name} 的格式不对`);
  }
  const iv = Buffer.from(sealed.iv, 'base64');
  const tag = Buffer.from(sealed.tag, 'base64');
  if (iv.byteLength !== IV_BYTES || tag.byteLength !== TAG_BYTES) throw new VaultError(`密钥库条目 ${name} 的格式不对：初始向量或认证标签长度不对`);
  const decipher = createDecipheriv('aes-256-gcm', key, iv, { authTagLength: TAG_BYTES });
  decipher.setAAD(associatedData(name));
  decipher.setAuthTag(tag);
  const first = decipher.update(Buffer.from(sealed.data, 'base64'));
  let last: Buffer;
  try { last = decipher.final(); }
  catch (error) {
    if (!(error instanceof Error) || error.constructor !== Error || Object.hasOwn(error, 'code')) throw unexpectedVaultReadError();
    throw new VaultError(`密钥库条目 ${name} 无法解开：内容被改动过，或文件名与封存时不同`);
  }
  return new Uint8Array(Buffer.concat([first, last]));
}

function associatedData(name: string): Buffer {
  return Buffer.from(`circle-hub vault v1\0${name}`, 'utf8');
}

function toBytes(value: string | Uint8Array): Buffer {
  let bytes: Buffer;
  if (typeof value === 'string') {
    if (!value.isWellFormed()) throw new TypeError('vault values must be well-formed text');
    bytes = Buffer.from(value, 'utf8');
  } else if (value instanceof Uint8Array) {
    bytes = Buffer.from(value);
  } else {
    throw new TypeError('vault values are text or bytes');
  }
  if (bytes.byteLength > MAX_VALUE_BYTES) throw new TypeError(`vault values are at most ${MAX_VALUE_BYTES} bytes`);
  return bytes;
}

async function syncDirectory(directory: string): Promise<void> {
  try {
    const handle = await open(directory, 'r');
    try {
      await handle.sync();
    } finally {
      await handle.close();
    }
  } catch {
    // Directory fsync is best effort.
  }
}
