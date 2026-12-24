// The installation run and its job are separate observations. Only the Hub can supply them and the subsequent device reads.
import { parseRunJobs, type JobRow } from './delivery.ts';
import { isRecord, failCall } from './text.ts';

export const sameBuild = (a: string, b: string) => a.toLowerCase().replaceAll('_', '.') === b.toLowerCase().replaceAll('_', '.');
const uniqueNames = (value: unknown): value is string[] =>
  Array.isArray(value) && value.length > 0 && value.every(x => typeof x === 'string' && x.trim()) && new Set(value).size === value.length;

export interface InstallBinding {
  run: string;
  booking: string;
  build: string;
  bed: string;
  devices: string[];
  targets: string[];
  cases: string[];
  digest: string;
  inventory: string;
}

/** Bind to the original request and the owner-visible booking, never to a model's description of an installation. */
export function installBinding(run: string, booking: string, build: string, record: Record<string, unknown> | null): InstallBinding {
  const group = Array.isArray(record?.groups) && record.groups.length === 1 ? record.groups[0] : null;
  if (!record || record.run !== run || typeof record.pack !== 'string' || record.pack.split('@')[0] !== 'bed-install' ||
      record.predecessor !== booking || !isRecord(group) || group.kind !== 'bed-install' ||
      typeof group.bed !== 'string' || !group.bed || !isRecord(record.parameters) || record.parameters.bed !== group.bed ||
      !isRecord(group.request) || group.request.schema !== 'bed-install@1' || typeof group.request.build !== 'string' || !sameBuild(group.request.build, build)) {
    failCall('invalid_parameters', '装构建运行与本次预订或目标构建不符，或无法读取该运行', '检查 install_run、booking 和 build，使用同一预订下的装构建运行');
  }
  const { devices, targets, upgrade_cases: cases, request_sha256: digest, manifest_sha256: inventory } = group;
  const sources = Array.isArray(record.sources) ? record.sources.filter(isRecord) : [];
  const bound = (slot: string, sha: unknown) => typeof sha === 'string' && /^[a-f0-9]{64}$/.test(sha) &&
    sources.some(source => source.slot === slot && source.reference === 'src:' + sha);
  const items = Array.isArray(record.items) ? record.items.filter(isRecord) : [];
  if (!uniqueNames(devices) || !uniqueNames(targets) || !targets.every(device => devices.includes(device)) || !uniqueNames(cases) || targets.length !== cases.length || items.length !== targets.length ||
      !targets.every((device, i) => items.some(item => item.id === cases[i] && isRecord(item.fields) && item.fields.device === device && item.fields.position === i)) ||
      typeof digest !== 'string' || typeof inventory !== 'string' || !bound('request', digest) || !bound('inventory', inventory)) {
    failCall('temporarily_unavailable', '装构建运行的目标设备、升级用例或原件绑定不完整', '检查原装构建运行的设备清单和安装请求');
  }
  return { run, booking, build, bed: group.bed, devices, targets, cases, digest, inventory };
}

/** An accepted submission, a terminal job and all device verdicts are three distinct facts. */
export function verifiedInstallJob(binding: InstallBinding, answer: unknown): string {
  const jobs = parseRunJobs(answer, binding.run).filter(j => j.verification_run === binding.run);
  const next = '检查原装构建运行的派发和设备回执';
  if (jobs.length === 0) failCall('temporarily_unavailable', '装构建运行没有可检查的派发作业，不能确认设备已经升级', next);
  if (jobs.some(j => j.ended !== 'done' || j.frozen)) failCall('temporarily_unavailable', '装构建作业未结束或结果尚未确认', next);
  const effective = jobs.filter(job => job.outcome !== 'not_dispatched');
  const job = effective[0];
  if (effective.length !== 1 || job.outcome !== 'effective' || job.sha256 !== binding.digest ||
      !/^src:[0-9a-f]{64}$/.test(job.result ?? '') || !uniqueNames(job.items) || job.items.length !== binding.cases.length ||
      !job.rows || job.rows.length !== binding.cases.length || !binding.cases.every(id =>
        job.items.includes(id) && job.rows!.some(row => row.item === id))) {
    failCall('temporarily_unavailable', '没有取得同一安装请求下全部目标设备通过的执行结果', next);
  }
  // Bind verdicts by item identity. A shared target's pass permits a fresh read, never replaces it.
  const states = installationResults(binding, job.rows);
  if (states.some(state => state.passed !== true)) {
    const details = states.map(state => state.device + (state.passed === true ? ' 的安装用例通过' :
      state.passed === false ? ' 的安装用例失败' : ' 的安装用例没有可确认的通过结果'));
    failCall('temporarily_unavailable', details.join('，'), next);
  }
  return job.job;
}

export function installationResults(binding: InstallBinding, rows: readonly JobRow[]): Array<{ device: string; passed: boolean | null }> {
  return binding.targets.map((device, index) => {
    const matches = rows.filter(row => row.item === binding.cases[index]);
    const row = matches.length === 1 ? matches[0] : undefined;
    if (!row || row.not_executed || row.missing_fact || row.missing_facts?.length ||
        (row.reported_verdict != null && row.reported_verdict !== row.verdict)) {
      return { device, passed: null };
    }
    return { device, passed: row.verdict === 'pass' ? true : row.verdict === 'fail' ? false : null };
  });
}

/**
 * The devices of a booking as the Hub has just read them, by their labels: the build of each, null where the device names none. One that was not read has no row. Null where the answer is of another run, or names a
 * device twice or one that the booking does not have. Whether any device of the booking has changed (`changed`) is no question here: a test host names no build, so the Hub cannot tell where one is among them.
 */
export function readingsOf(fresh: Record<string, unknown> | null, booking: string, held: ReadonlySet<string>): Map<string, string | null> | null {
  const devices = fresh?.devices;
  if (fresh?.run !== booking || fresh.schema !== 'run-inputs@1' || !isRecord(devices) || !Array.isArray(devices.now)) return null;
  const read = new Map<string, string | null>();
  for (const row of devices.now) {
    if (!isRecord(row) || typeof row.label !== 'string' || !held.has(row.label) || read.has(row.label)) return null;
    read.set(row.label, typeof row.build === 'string' && row.build.trim() ? row.build : null);
  }
  return read;
}
/** What the Hub says of the devices of a booking that it did not read, in its own words for people. */
export const unreadOf = (fresh: Record<string, unknown> | null): string | undefined => {
  const reason = isRecord(fresh?.devices) ? fresh.devices.reason : undefined;
  return typeof reason === 'string' && reason.trim() ? reason.trim() : undefined;
};

/** No fallback to a registration or to a reading taken before the install. */
export function verifyInstalledBuild(binding: InstallBinding, fresh: Record<string, unknown> | null): void {
  // The booking may also include routers, clients and consoles. Only the installer names the devices to switch, and each of them is read now.
  const read = readingsOf(fresh, binding.booking, new Set(binding.devices.map(device => binding.bed + '/' + device)));
  const missing = binding.targets.filter(device => {
    const build = read?.get(binding.bed + '/' + device);
    return typeof build !== 'string' || !sameBuild(build, binding.build);
  });
  if (missing.length) failCall('temporarily_unavailable', `安装后未能确认${missing.join('、')} 均已运行目标构建 ${binding.build}`, '检查原预订的设备版本读取通道和实际构建');
}
