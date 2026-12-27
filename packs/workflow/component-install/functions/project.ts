// The projection (pack function, ProjectionInput -> ProjectionOutput): one item for the one installation. The request comes from the Hub
// itself, which made it from the kit in use; its shape is not checked again here, beyond what is read from it.
import { isRecord, REQUEST_SCHEMA } from './common.ts';

interface Failure { error: { code: string; message: string; fix: string; pointer: string }; warnings: [] }
const failure = (code: string, message: string, fix: string, pointer: string): Failure => ({ error: { code, message, fix, pointer }, warnings: [] });

/** What the signed list of the kit says of itself. */
function kitOf(request: unknown): { item: 'component' | 'libraries'; name: string; release: string; attempt: number } | null {
  if (!isRecord(request) || request.schema !== REQUEST_SCHEMA || typeof request.kit_b64 !== 'string' || typeof request.attempt !== 'number') return null;
  try {
    const kit: unknown = JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(request.kit_b64), (char) => char.charCodeAt(0))));
    if (!isRecord(kit) || (kit.kind !== 'component' && kit.kind !== 'libraries') || typeof kit.release !== 'string') return null;
    const name = kit.kind === 'component' ? kit.family : kit.name;
    return typeof name === 'string' ? { item: kit.kind, name, release: kit.release, attempt: request.attempt } : null;
  } catch {
    return null;
  }
}

export default function project(input: unknown): unknown {
  const raw = isRecord(input) ? input : {};
  const inputs = (Array.isArray(raw.inputs) ? raw.inputs : []).filter(isRecord);
  const bed = isRecord(raw.parameters) && typeof raw.parameters.bed === 'string' ? raw.parameters.bed : '';
  const inventory = inputs.find((slot) => slot.slot === 'inventory'), request = inputs.find((slot) => slot.slot === 'request');
  const beds = isRecord(inventory?.model) && Array.isArray(inventory.model.beds) ? inventory.model.beds : [];
  const at = beds.findIndex((entry) => isRecord(entry) && entry.name === bed);
  if (at < 0) return failure('component-install.bed_unknown', `清单里没有测试环境 ${bed}`, 'inputs.inventory 写预订这套环境用的清单，parameters.bed 写那份清单里的环境名', '/parameters/bed');
  const kit = kitOf(request?.model);
  if (kit === null) return failure('component-install.request_invalid', `安装请求不合 ${REQUEST_SCHEMA}`, '请管理员检查 Hub 上在用的安装包', '/inputs/request');
  const what = `${kit.item === 'component' ? '执行器组件' : 'Python 库'} ${kit.name} ${kit.release}`;
  return {
    items: [{ id: kit.item, label: what, summary: `给测试环境 ${bed} 装${what}`, location: { slot: 'inventory', parser: 'json@1', selector: `p/beds/${at}` }, fields: { bed, name: kit.name, release: kit.release, attempt: kit.attempt } }],
    groups: [{ kind: 'component-install', bed, bed_pointer: `p/beds/${at}`, manifest_sha256: inventory!.sha256, request_sha256: request!.sha256, item: kit.item, name: kit.name, release: kit.release, attempt: kit.attempt }],
    warnings: [],
  };
}
