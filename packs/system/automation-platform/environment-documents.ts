// The documents a verification program reads, as one environment's own copies. The Hub copies each document the program names for the
// environment it binds (hub/server/assemble/environments.ts writes the copies); what a copy must say that the program's does not is the
// environment's name, and a document that names devices must name devices the environment has. The runtime profile of the compile
// workflow is such a document: it names the environment it was written for and the devices that carry its seats and its hosts. It is read
// here as plain JSON; any other document is copied as it is.
export type AdaptedDocuments = { ok: true; documents: Record<string, Uint8Array> } | { ok: false; said: string };

interface ProfileLike {
  schema?: unknown;
  bed?: unknown;
  seats?: unknown;
  hosts?: unknown;
  case_addresses?: unknown;
}

const devicesNamed = (list: unknown): string[] =>
  Array.isArray(list) ? list.flatMap((entry) => (entry !== null && typeof entry === 'object' && typeof (entry as { device?: unknown }).device === 'string' ? [(entry as { device: string }).device] : [])) : [];

/**
 * The environment's copies of the program's documents, or the devices a document names that the environment does not have. A document
 * that is not JSON, or not a runtime profile, is copied byte for byte.
 */
export function adaptDocuments(documents: Readonly<Record<string, Uint8Array>>, environment: { name: string; devices: readonly string[] }): AdaptedDocuments {
  const copies: Record<string, Uint8Array> = {};
  for (const [slot, bytes] of Object.entries(documents)) {
    let value: unknown;
    try {
      value = JSON.parse(Buffer.from(bytes).toString('utf8'));
    } catch {
      copies[slot] = bytes;
      continue;
    }
    const profile = value as ProfileLike | null;
    if (profile === null || typeof profile !== 'object' || profile.schema !== 'runtime-profile@1') {
      copies[slot] = bytes;
      continue;
    }
    const absent = [...new Set([...devicesNamed(profile.seats), ...devicesNamed(profile.hosts)])].filter((name) => !environment.devices.includes(name));
    if (absent.length > 0) {
      return { ok: false, said: `现在还不能测试执行：验证程序的运行配置（${slot}）点名了环境 ${environment.name} 里没有的设备：${absent.slice(0, 8).join('、')}${absent.length > 8 ? `等 ${absent.length} 台` : ''}。缺的是把这些设备登记进环境，或请管理员检查验证程序的运行配置。` };
    }
    // The addresses that a profile registers for the cases are free in its own environment, and nobody has said so of this one.
    const { case_addresses: _others, ...rules } = profile;
    copies[slot] = Buffer.from(JSON.stringify({ ...(profile.bed === environment.name ? profile : rules), ...(typeof profile.bed === 'string' ? { bed: environment.name } : {}) }));
  }
  return { ok: true, documents: copies };
}
