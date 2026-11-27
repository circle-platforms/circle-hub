// Pure sandbox-safe read planners and projections for packs/system/automation-platform.

type ReadResponseLike = {
  ok?: boolean;
  status?: number | null;
  json?: unknown;
};

type InputShape = {
  external?: { type?: unknown; key?: unknown };
  responses?: Record<string, ReadResponseLike>;
};

const SAFE_BED_ID = /^[A-Za-z0-9_.-]{1,128}$/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function partsOf(input: unknown) {
  const rec = isRecord(input) ? (input as InputShape) : {};
  const ext = isRecord(rec.external) ? rec.external : {};
  return {
    type: typeof ext.type === 'string' ? ext.type : '',
    key: typeof ext.key === 'string' ? ext.key : '',
    responses: isRecord(rec.responses) ? rec.responses : {},
  };
}

export function bedsPlan(input: unknown) {
  const { type, key } = partsOf(input);
  if (type !== 'beds' || (key !== 'all' && key !== 'list')) {
    return { requests: [], done: true };
  }
  return { requests: [{ key: 'beds', route: 'beds-list' }], done: true };
}

export function bedsProject(input: unknown) {
  const { responses } = partsOf(input);
  const reply = responses.beds;
  if (!reply || !reply.ok || !isRecord(reply.json)) {
    return { error: { code: 'automation-platform.unreadable', message: '自动化平台环境列表响应不可读' } };
  }
  const data = reply.json.data;
  const rows = isRecord(data) && Array.isArray(data.beds) ? data.beds : Array.isArray(data) ? data : null;
  if (rows === null) {
    return { error: { code: 'automation-platform.invalid_shape', message: '自动化平台返回的环境列表缺少 beds 数组' } };
  }
  return {
    artifacts: [
      { name: 'content', media_type: 'application/json', json: { beds: rows } },
      { name: 'meta', media_type: 'application/json', json: { count: rows.length } },
    ],
  };
}

export function bedDetailPlan(input: unknown) {
  const { type, key } = partsOf(input);
  if (type !== 'bed' || !SAFE_BED_ID.test(key)) {
    return { requests: [], done: true };
  }
  return { requests: [{ key: 'bed', route: 'bed-detail', params: { bed_id: key } }], done: true };
}

export function bedDetailProject(input: unknown) {
  const { key, responses } = partsOf(input);
  const reply = responses.bed;
  if (!reply || !reply.ok) {
    if (reply?.status === 404) {
      return {
        error: { code: 'automation-platform.absent', message: `自动化平台不存在环境 ${key}` },
        absent: {
          system: 'automation-platform',
          object: `automation:bed:${key}`,
          reason: `自动化平台没有登记环境 ${key}`,
        },
      };
    }
    return { error: { code: 'automation-platform.unreadable', message: `读取环境 ${key} 失败` } };
  }
  if (!isRecord(reply.json) || !isRecord(reply.json.data)) {
    return { error: { code: 'automation-platform.invalid_shape', message: `环境 ${key} 响应格式无效` } };
  }
  const bed = reply.json.data;
  return {
    artifacts: [
      { name: 'content', media_type: 'application/json', json: bed },
      { name: 'meta', media_type: 'application/json', json: { bed_id: typeof bed.bed_id === 'string' ? bed.bed_id : key } },
    ],
  };
}
