import { componentsPage } from './components-page.ts';
import { connectionsPage } from './connections.ts';
import { healthPage } from './health.ts';
import { sessionPage, sessionsPage } from './sessions.ts';
import { jobPage } from './manage.ts';
import { operationsPage } from './operations.ts';
import { overviewPage } from './overview.ts';
import { packPage, packsPage } from './packs.ts';
import { personalPublishPage } from './personal-packs.ts';
import { neutralPage, type PageContext, type PageResult } from './context.ts';
import { knowledgePage, productPage, productSourcesPage, rootPage, runPage, runsPage, treePage, diffPage } from './pages.ts';
import { recordsPage } from './records.ts';
import { resultPage, resultsPage } from './results.ts';
import { searchPage } from './search.ts';
import { needsRebuildPage } from './reset.ts';
import { botPage } from './bot-page.ts';
import { settingsPage } from './settings.ts';
import { sourceArchivePage } from './source-archive.ts';
import { spacePage, spaceDiffPage, spaceSourcePage, shareHistoryPage, batchSharePage } from './spaces.ts';
import { teamPage, teamsPage, teamDetailPage } from './team.ts';
import { memberCapabilitiesPage } from './member-capabilities.ts';
import { flowsPage } from './knowledge-flows.ts';
import type { ConsoleSession } from './session.ts';
import { type ConsoleOptions, bridgeRun } from './console-http.ts';

type Route = (ctx: PageContext, rest: string[], options: ConsoleOptions, session: ConsoleSession) => Promise<PageResult>;

export const ROUTES: Record<string, Route> = {
  overview: (ctx, rest, options) => (rest.length === 0 ? overviewPage(ctx, options.observation?.traces) : Promise.resolve(neutralPage(ctx))),
  sessions: (ctx, rest, options) => (rest.length === 0 ? sessionsPage(ctx, options.observation?.traces) : rest.length === 1 ? sessionPage(ctx, rest[0], options.observation?.traces) : Promise.resolve(neutralPage(ctx))),
  me: (ctx, rest) => (rest.length === 0 ? memberCapabilitiesPage(ctx) : Promise.resolve(neutralPage(ctx))),
  results: (ctx, rest) => (rest.length === 0 ? resultsPage(ctx) : rest.length === 1 ? resultPage(ctx, rest[0]) : Promise.resolve(neutralPage(ctx))),
  runs: (ctx, rest, options) => (rest.length === 0 ? runsPage(ctx, options.observation?.traces) : rest.length === 1 ? runPage(ctx, rest[0]) : Promise.resolve(neutralPage(ctx))),
  knowledge: (ctx, rest) => {
    if (rest.length === 0) return knowledgePage(ctx);
    if (rest.length > 1) return Promise.resolve(neutralPage(ctx));
    const pages: Record<string, (c: PageContext) => Promise<PageResult>> = { product: productPage, root: rootPage, tree: treePage, diff: diffPage, space: spacePage, submissions: shareHistoryPage, 'space-diff': spaceDiffPage, source: spaceSourcePage, sources: sourceArchivePage, 'share-batch': batchSharePage, products: productSourcesPage, flows: flowsPage };
    return Object.hasOwn(pages, rest[0]) ? pages[rest[0]](ctx) : Promise.resolve(neutralPage(ctx));
  },
  workflows: (ctx, rest, options) => (rest.length === 0 ? packsPage(ctx) : rest.join('/') === '-/publish' ? personalPublishPage(ctx, options.staging) : rest.length === 1 ? packPage(ctx, rest[0]) : Promise.resolve(neutralPage(ctx))),
  skills: (ctx, rest) => (rest.length === 0 ? packsPage(ctx, 'skill') : rest.length === 1 ? packPage(ctx, rest[0]) : Promise.resolve(neutralPage(ctx))),
  connections: (ctx, rest) => (rest.length === 0 ? connectionsPage(ctx) : Promise.resolve(neutralPage(ctx))),
  records: (ctx, rest) => (rest.length === 0 ? recordsPage(ctx, '/console/records') : Promise.resolve(neutralPage(ctx))),
  search: (ctx, rest) => (rest.length === 0 ? searchPage(ctx) : Promise.resolve(neutralPage(ctx))),
  settings: (ctx, rest, options, session) => (rest.length === 0 ? settingsPage(ctx, bridgeRun(options, session)) : Promise.resolve(neutralPage(ctx))),
  bot: (ctx, rest) => (rest.length === 0 ? botPage(ctx) : Promise.resolve(neutralPage(ctx))),
  rebuild: (ctx, rest) => (rest.length === 0 ? Promise.resolve(needsRebuildPage(ctx, ctx.rebuildNeeded ?? null)) : Promise.resolve(neutralPage(ctx))),
  health: (ctx, rest, options) => (rest.length === 0 && ctx.admin ? healthPage(ctx, options.observation, options.log) : Promise.resolve(neutralPage(ctx))),
  components: (ctx, rest, options) => (rest.length === 0 && ctx.admin ? componentsPage(ctx, options.log) : Promise.resolve(neutralPage(ctx))),
  team: (ctx, rest) => {
    if (rest.length === 0) return teamPage(ctx);
    if (rest.length === 1) return rest[0].startsWith('tm_') ? teamDetailPage(ctx, rest[0]) : teamPage(ctx, rest[0]);
    return Promise.resolve(neutralPage(ctx));
  },
  teams: (ctx, rest) => (rest.length === 0 ? teamsPage(ctx) : rest.length === 1 ? teamDetailPage(ctx, rest[0]) : Promise.resolve(neutralPage(ctx))),
  operations: (ctx, rest, options) => (rest.length <= 1 ? operationsPage(ctx, rest[0], options.jobs, options.staging) : Promise.resolve(neutralPage(ctx))),
  admin: (ctx, rest, options) => {
    if (!ctx.admin) return Promise.resolve(neutralPage(ctx));
    if (rest.length === 2 && rest[0] === 'jobs') return Promise.resolve(jobPage(ctx, options.jobs.get(rest[1])));
    return Promise.resolve(neutralPage(ctx));
  },
};
