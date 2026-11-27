// Deterministic projection for the knowledge-flow workflow pack (ProjectionInput -> ProjectionOutput).
// Pure function: validates declarative flow manifests without external network or model calls.

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

const SLUG = /^[a-z][a-z0-9_-]{0,63}$/;

export interface PackWarning {
  code: string;
  message: string;
}

export interface PackFailure {
  error: {
    code: string;
    message: string;
    fix: string;
  };
  warnings: PackWarning[];
}

export interface ProjectionSuccess {
  items: Array<{
    id: string;
    label: string;
    location: { parser: string; selector: string };
    fields: Record<string, unknown>;
  }>;
  warnings: PackWarning[];
}

export type ProjectionResult = ProjectionSuccess | PackFailure;

export default function project(input: unknown): ProjectionResult {
  const params = isRecord(input) ? input : {};
  const inputs = Array.isArray(params.inputs) ? params.inputs : [];
  const subject = inputs.find((row) => isRecord(row) && row.slot === 'subject');
  if (!isRecord(subject) || subject.parser !== 'json@1' || !isRecord(subject.model)) {
    return {
      error: {
        code: 'knowledge-flow.subject',
        message: '参数无效：subject 必须是 json@1 格式的 JSON 对象',
        fix: '上传合法的 JSON 操作清单（knowledge-flow@1、rag-ingest-batch@1、manual-fallback-decision@1 或含 items 的清单）并绑定到 subject',
      },
      warnings: [],
    };
  }
  const model = subject.model;
  if (model.schema === 'knowledge-flow@1') {
    if (typeof model.id !== 'string' || !SLUG.test(model.id) || typeof model.title !== 'string' || model.title.length === 0) {
      return {
        error: {
          code: 'knowledge-flow.definition',
          message: '参数无效：knowledge-flow@1 的 id 或 title 格式不合法',
          fix: '确保 id 为小写字母开头的标识符，并提供非空 title 后重试',
        },
        warnings: [],
      };
    }
    return {
      items: [
        {
          id: `flow:${model.id}`,
          label: model.title,
          location: { parser: 'json@1', selector: 'p/id' },
          fields: { schema: model.schema, visibility: model.visibility, format: model.format, index_mode: model.index_mode },
        },
      ],
      warnings: [],
    };
  }
  if (model.schema === 'rag-ingest-batch@1') {
    if (typeof model.flow_id !== 'string' || !SLUG.test(model.flow_id) || !Array.isArray(model.chunks) || model.chunks.length === 0) {
      return {
        error: {
          code: 'knowledge-flow.rag_batch',
          message: '参数无效：rag-ingest-batch@1 缺少合法的 flow_id 或 chunks',
          fix: '确保提供已配置知识库的 flow_id 以及客户端预先切片并完成嵌入的 chunks 后重试',
        },
        warnings: [],
      };
    }
    return {
      items: model.chunks.map((_, index) => ({
        id: `chunk:${model.flow_id}:${index}`,
        label: `${model.flow_id} 切片 #${index + 1}`,
        location: { parser: 'json@1', selector: `p/chunks/${index}` },
        fields: {},
      })),
      warnings: [],
    };
  }
  if (model.schema === 'manual-fallback-decision@1') {
    if (typeof model.product !== 'string' || typeof model.target_build !== 'string' || typeof model.decision !== 'string') {
      return {
        error: {
          code: 'knowledge-flow.fallback',
          message: '参数无效：manual-fallback-decision@1 缺少 product、target_build 或 decision',
          fix: '补充 product、target_build 和 decision 后重试',
        },
        warnings: [],
      };
    }
    return {
      items: [
        {
          id: `fallback:${model.product}:${model.target_build}`,
          label: `${model.product} ${model.target_build} 补充来源决策（${model.decision}）`,
          location: { parser: 'json@1', selector: 'p/decision' },
          fields: { decision: model.decision },
        },
      ],
      warnings: [],
    };
  }
  if (Array.isArray(model.items) && model.items.length <= 1000 && model.items.every((v) => isRecord(v) && typeof v.id === 'string' && typeof v.title === 'string')) {
    return {
      items: model.items.map((row, index) => ({
        id: row.id as string,
        label: row.title as string,
        location: { parser: 'json@1', selector: `p/items/${index}` },
        fields: {},
      })),
      warnings: [],
    };
  }
  return {
    error: {
      code: 'knowledge-flow.manifest',
      message: '参数无效：无法识别的 knowledge-flow 清单结构',
      fix: '请提交 knowledge-flow@1、rag-ingest-batch@1、manual-fallback-decision@1 或 items（id、title）清单',
    },
    warnings: [],
  };
}
