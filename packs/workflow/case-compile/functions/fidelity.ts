import { PLAN_DATA } from './refusal-form.ts';
import {
  fidelityProblems as genericFidelityProblems,
  uncoveredAuthorStepText as genericUncoveredAuthorStepText,
  type AuthorStep, type AuthorStepCoverage, type FidelityBrief,
} from './generated/skills/case-fidelity/fidelity-audit/index.ts';

export * from './generated/skills/case-fidelity/fidelity-audit/index.ts';

export function uncoveredAuthorStepText(brief: FidelityBrief, coverage: AuthorStepCoverage, step: AuthorStep): string {
  return genericUncoveredAuthorStepText(brief, coverage, step, {
    placePrefix: PLAN_DATA,
    refSourceHint: `\`author_step_refs\` 里只能写本条重组记录里测试步骤的编号：冻结条目文件 \`items/<序号>.json\`（里面的 \`id\` 是 ${brief.item}）的 \`/fields/recomposition/record/traceability/source_atoms\` 里 \`kind\` 为 \`action\` 的 \`id\``,
  });
}

export const fidelityProblems = (brief: FidelityBrief, fidelity: unknown) =>
  genericFidelityProblems(brief, fidelity, {
    missingMessage: '缺场景保真审计：用 `fidelity-brief` 算出这份计划的简报，交给 Plumb 或独立检查流程按简报规则逐条判断，再用 `fidelity-apply` 把结果并进计划后再做脚本合并',
    staleHint: '计划改过就重跑 `fidelity-brief`、重新审计、再用 `fidelity-apply` 并进计划',
  });
