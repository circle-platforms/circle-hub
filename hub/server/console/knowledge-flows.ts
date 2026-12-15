// The page where an administrator sees which knowledge bases the members built and decides who may use each one (08-12): the
// maintainer alone, or everybody who may read its product (general). The list shows that a base exists, who keeps it, where its
// content comes from and who may use it now; never what is in it: a base is its maintainer's own until the administrator decides
// otherwise. Deciding runs the command `circle-hub knowledge flow-set` through the command bridge, like every action of the console.
import { flowKindLabel, type FlowSummary } from '../../knowledge/api.ts';
import { UsageError } from '../errors.ts';
import { buildRegisteredAction } from './command-form.ts';
import { neutralPage, type PageContext, type PageResult } from './context.ts';
import { code, html, page, pageLayout, table, type Html } from './html.ts';
import { FormError, actionForm, registerActions, type Action } from './manage.ts';
import { panel as knowledgePanel } from './presentation.ts';
import { FLOWS_PATH, knowledgeTabs, spaceLayout } from './space-layout.ts';
import { chip, when } from './ui.ts';
import { BASE } from 'circle-design/base';

export const KNOWLEDGE_FLOW_ACTIONS: Readonly<Record<string, Action>> = {
  'knowledge-flow-set': {
    title: '决定知识库谁能用',
    back: FLOWS_PATH,
    active: 'knowledge',
    build: (form) => {
      try {
        return buildRegisteredAction('knowledge-flow-set', form);
      } catch (error) {
        if (error instanceof UsageError) throw new FormError(error.message);
        throw error;
      }
    },
  },
};

registerActions(KNOWLEDGE_FLOW_ACTIONS);

const wording = (visibility: FlowSummary['visibility']): string => (visibility === 'public' ? '通用：大家按各自读产品的权限用' : '只给维护人自己用');

export async function flowsPage(ctx: PageContext): Promise<PageResult> {
  if (!ctx.admin) return neutralPage(ctx);
  const flows = ctx.deps.knowledge.flows;
  const rows = flows === undefined ? [] : await flows.listAll(ctx.principal);
  const csrf = ctx.csrf ?? '';
  const names = new Map<string, string>();
  for (const row of rows) for (const id of [row.maintainer, row.decided_by]) if (id !== null && !names.has(id)) names.set(id, await ctx.userName(id));
  const decide = (row: FlowSummary): Html => {
    const to = row.visibility === 'public' ? 'personal' : 'public';
    return actionForm('knowledge-flow-set', csrf, html`<input type="hidden" name="flow" value="${row.id}"><input type="hidden" name="visibility" value="${to}">`, to === 'public' ? '设成通用' : '改回只给维护人自己用', { inline: true, primary: to === 'public' });
  };
  const body = table(
    ['知识库', '维护人', '来源', '谁能用', '操作'],
    rows.map((row) => [
      html`${row.title}<br>${code(row.id)}`,
      names.get(row.maintainer) ?? '账户已不存在',
      flowKindLabel(row.kind),
      html`${chip(wording(row.visibility), row.visibility === 'public' ? 'pass' : 'plain')}${row.asked_visibility === 'public' && row.visibility !== 'public' ? html`<br><span class="${BASE.meta}">维护人申请设成通用，等你决定</span>` : ''}${row.decided_at === null ? '' : html`<br><span class="${BASE.meta}">${names.get(row.decided_by ?? '') ?? '管理员'} 于 ${when(row.decided_at)} 决定</span>`}`,
      decide(row),
    ]),
    '还没有成员建过知识库',
  );
  const content = html`${knowledgeTabs(ctx)}${knowledgePanel({ title: '成员建的知识库', meta: '这里只看得到有哪些、谁维护、谁能用；知识库里的内容管理员读不到。成员建好的知识库只有他自己用，设成通用后，大家按各自读产品的权限读得到、问得到。' }, body)}`;
  return { status: 200, body: page(ctx.chrome('知识库', { active: 'knowledge', hint: '成员用知识库工作流建自己的知识库，谁建谁维护；是否通用由管理员决定' }), await spaceLayout(ctx, pageLayout(content, { inspector: null }))) };
}
