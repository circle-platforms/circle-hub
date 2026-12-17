// The page where an administrator sees which knowledge bases the members built and decides who may use each one (08-12): the
// maintainer alone, or everybody who may read its product (general). The list shows that a base exists, who keeps it, where its
// content comes from and who may use it now; never what is in it: a base is its maintainer's own until the administrator decides
// otherwise. Deciding runs the command `circle-hub knowledge flow-set` through the command bridge, like every action of the console.
import { flowKindLabel, type FlowSummary } from '../../knowledge/api.ts';
import { UsageError } from '../errors.ts';
import { buildRegisteredAction } from './command-form.ts';
import { hereOf, neutralPage, type PageContext, type PageResult } from './context.ts';
import { emptyBlock, html, page, pageLayout, type Html } from './html.ts';
import { FormError, actionForm, registerActions, type Action } from './manage.ts';
import { evidence } from './presentation.ts';
import { FLOWS_PATH } from './space-layout.ts';
import { teamTabs } from './team-tabs.ts';
import { box, count, listTable } from './ui.ts';
import { BASE } from 'circle-design/base';

export const KNOWLEDGE_FLOW_ACTIONS: Readonly<Record<string, Action>> = {
  'knowledge-flow-set': {
    title: '决定知识库谁能用',
    back: FLOWS_PATH,
    active: 'team',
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

export async function flowsPage(ctx: PageContext): Promise<PageResult> {
  if (!ctx.admin) return neutralPage(ctx);
  const flows = ctx.deps.knowledge.flows === undefined ? [] : await ctx.deps.knowledge.flows.listAll(ctx.principal), names = new Map<string, string>();
  for (const id of new Set(flows.map(({ maintainer }) => maintainer))) names.set(id, await ctx.userName(id));
  const decide = ({ id, visibility }: FlowSummary): Html => {
    const to = visibility === 'public' ? 'personal' : 'public';
    return actionForm('knowledge-flow-set', ctx.csrf ?? '', html`<input type="hidden" name="flow" value="${id}"><input type="hidden" name="visibility" value="${to}">`, to === 'public' ? '让大家都能用' : '改回只有维护人能用', { inline: true, stay: hereOf(ctx) });
  };
  const list = flows.length === 0 ? box(null, emptyBlock({ title: '还没有成员建过知识库', text: '成员在客户端里用工作流建好自己的知识库后列在这里；在这里决定谁能用。' }, { card: true })) : box({ title: '成员建的知识库', meta: `${count(flows.length)} 个`, hint: '建好后只有维护人自己能用；设成大家都能用以后，其他人按各自读产品的权限搜得到里面的内容。管理员在这里看不到内容。' }, listTable(flows, [
    { head: '知识库', min: 'sm', cell: ({ title }) => evidence(title) },
    { head: '维护人', nowrap: true, cell: ({ maintainer }) => names.get(maintainer) ?? '账户已不存在' },
    { head: '内容来自', cell: ({ kind }) => flowKindLabel(kind) },
    { head: '谁能用', cell: ({ visibility, asked_visibility: asked }) => html`${visibility === 'public' ? '大家都能用' : '只有维护人能用'}${asked === 'public' && visibility !== 'public' ? html`<p class="${BASE.meta}">维护人希望大家都能用</p>` : ''}` },
    { head: '操作', nowrap: true, cell: decide },
  ]), { flush: true });
  return { status: 200, body: page(ctx.chrome('团队', { active: 'team' }), pageLayout(html`<div class="hub-column">${await teamTabs(ctx, 'flows')}${list}</div>`, { inspector: null })) };
}
