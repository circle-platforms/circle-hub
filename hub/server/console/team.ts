import {memberDeletionDialog,memberDeletionProgress,deletionDialogId} from './member-deletion.ts';
import {spaceCapacityDialog} from './space-capacity.ts';
import {actionLink,commandModal,confirmation,evidence,facts,field,formDialog,recordFeed,technical,tooltip} from './presentation.ts';
import {PERMISSION_ROLE,labelOf,uiLabelOf} from '../../../contracts/generated/vocabulary.ts';
import {MemberExternalIdentityAudit} from '../../../contracts/src/resources.ts';
import {commands} from './commands.ts';
import {memberSpaceMetadata} from './member-space-metadata.ts';
import {tokensForMembers,assignmentsForMembers} from './member-reads.ts';
import {connectedClients,connectionText,clientLabel,type ConnectedClient} from './circles.ts';
import {CLIENT_COLUMNS,heldOccupancyForEnvironment,unassignOccupancyFields} from './connections.ts';
import type { ExecutorView } from '../api.ts';
import type { PackListing } from '../../ports.ts';
import {code,html,href,icon,link,liveModule,page,pageLayout,type Html} from './html.ts';
import { hereOf, neutralPage, type PageContext, type PageResult } from './context.ts';
import { checkbox, count, emptyBlock, postForm, selectControl } from './components.ts';
import {board,box,button,chip,listTable,rowList,when} from './ui.ts';
import {actionForm} from './manage.ts';
import { byId, shownVersion } from './pack-listing.ts';
import { workflowPath } from './routes.ts';
import {RESOURCE_AUDIENCE} from './team-actions.ts';
import { teamTabs } from './team-tabs.ts';
import {memberCapabilitiesHref} from './member-capabilities.ts';
import type {Team,TeamAssignments,TeamMember,TeamRow,Teams,TokenInfo,User} from '../../records/api.ts';
import { BASE } from 'circle-design/base';

const EXECUTOR_OBJECT = /^exe_[0-9a-hjkmnp-tv-z]{26}$/;
const isExecutorObject = (id: string): boolean => EXECUTOR_OBJECT.test(id);


export type ConsoleTeam = Team;
export type ConsoleTeamRow = TeamRow;
export type ConsoleTeamMember = TeamMember;
export type ConsoleTeamAssignments = TeamAssignments;
export type ConsoleTeams = Teams;

type PackSource = { pack: string; via: 'user' | { team: string } };

function teamsApi(ctx: PageContext): Teams | undefined {
  return (ctx.deps.records as { teams?: Teams }).teams;
}

function listedTeams(rows: readonly Team[]): TeamRow[] {
  return rows.filter((row) => row.id !== 'team' && row.deleted_at === null) as TeamRow[];
}

/** The full names (姓名) the members wrote on their personal settings; none when they cannot be read. */
async function fullNamesOf(ctx: PageContext, userIds: readonly string[]): Promise<Map<string, string>> {
  const read = ctx.deps.records.principals.fullNames;
  return read ? read.call(ctx.deps.records.principals, userIds).catch(() => new Map<string, string>()) : new Map<string, string>();
}

async function membershipsForUsers(ctx: PageContext, teams: Teams | undefined, userIds: readonly string[]): Promise<Map<string, Team[]>> {
  if (!teams) return new Map(userIds.map((id) => [id, []] as const));
  return teams.membershipsMany(ctx.principal, userIds);
}

async function packSourcesFor(ctx: PageContext, userId: string): Promise<PackSource[] | null> {
  if (!ctx.admin) return null;
  const auth = ctx.deps.records.authorizations;
  return auth.packSources ? auth.packSources(ctx.principal, userId) : null;
}

/** The bindings of a member's identity in another system, the newest first (administrators only). */
async function externalIdentityAuditCard(ctx: PageContext, memberId: string): Promise<Html | ''> {
  if (!ctx.admin || typeof ctx.deps.records.store?.find !== 'function') return '';
  const result = await ctx.deps.records.store.find({ kind: 'action', key: 'member.external_identity.member', value: memberId, newestFirst: true, limit: 50 });
  const audits = result.items
    .filter((item) => item.schema === 'member-external-identity@1')
    .map((item) => MemberExternalIdentityAudit.safeParse(item.body))
    .filter((parsed): parsed is { success: true; data: ReturnType<typeof MemberExternalIdentityAudit.parse> } => parsed.success)
    .map((parsed) => parsed.data);
  if (audits.length === 0) return '';
  return box({ title: '外部身份变更记录' }, recordFeed(await Promise.all(audits.map(async (entry) => ({
    text: labelOf('external_identity_action', entry.action),
    detail: [await ctx.userName(entry.by), ...(entry.reason ? [labelOf('external_identity_unbind_reason', entry.reason)] : [])].join(' · '),
    time: when(entry.at),
  })))));
}

const nameOf = (user: User): string => user.deleted_at ? uiLabelOf('account_display_name', 'deleted_member') : user.name;
const stateOf = (user: User): Html => chip(uiLabelOf('account_status', user.deleted_at ? 'deleted' : user.disabled ? 'disabled' : 'enabled'), user.deleted_at || user.disabled ? 'plain' : 'pass');
const workflowsOf = async (ctx: PageContext): Promise<PackListing[]> => [...byId((await ctx.deps.packs.list(ctx.principal)).filter((pack) => pack.kind === 'workflow' && (!pack.space || pack.space === 'team') && !pack.withdrawn)).values()].map(shownVersion);
const memberPath = (user: string): string => `/console/team/${user}`;
const connectionsOf = (tokens: readonly TokenInfo[], owner: string) => tokens.filter((token) => token.revoked_at === null).map((token) => ({ token, owner }));

/** The people and the teams of the Hub; with a member's id, the page of that member. */
export async function teamPage(ctx: PageContext, member?: string): Promise<PageResult> {
  if (member !== undefined) return memberPage(ctx, member);
  return ctx.admin && ctx.url.searchParams.get('tab') === 'members' ? membersPage(ctx) : teamsPage(ctx);
}

/** Every account, a row each: who it is, which teams and workflows it has and how many clients it connected. */
async function membersPage(ctx: PageContext): Promise<PageResult> {
  const { principals, authorizations } = ctx.deps.records, users = (await principals.list()).filter((user) => !user.deleted_at), ids = users.map((user) => user.id);
  const [packs, assigned, tokens, teams, fullNames] = await Promise.all([workflowsOf(ctx), assignmentsForMembers(authorizations, ids), tokensForMembers(principals, ids), membershipsForUsers(ctx, teamsApi(ctx), ids), fullNamesOf(ctx, ids)]);
  const titles = new Map(packs.map((pack) => [pack.id, pack.title]));
  const workflows = (user: User): unknown => {
    const names = (assigned.get(user.id) ?? []).map((id) => titles.get(id) ?? '名称暂不可读');
    return user.role === 'admin' ? '全部' : names.length === 0 ? '' : tooltip(`${count(names.length)} 个`, names.join('、'));
  };
  const clients = (user: User): number => user.disabled ? 0 : connectionsOf(tokens.get(user.id) ?? [], user.name).length;
  const list = box(null, listTable(users, [
    { head: '用户名', min: 'sm', cell: (user) => html`<a href="${memberPath(user.id)}">${user.name}</a>` },
    { head: '姓名', cell: (user) => fullNames.has(user.id) ? evidence(fullNames.get(user.id)!) : '', skip: users.every((user) => !fullNames.has(user.id)) },
    { head: '角色', nowrap: true, cell: (user) => uiLabelOf('permission_role', user.role) },
    { head: '团队', cell: (user) => (teams.get(user.id) ?? []).map((team) => team.name).join('、') },
    { head: uiLabelOf('pack_kind', 'workflow'), nowrap: true, cell: workflows },
    { head: '客户端', nowrap: true, cell: (user) => { const n = clients(user); return n === 0 ? '' : `${count(n)} 个`; } },
    { head: '状态', nowrap: true, cell: stateOf, skip: users.every((user) => !user.disabled) },
  ], { to: (user) => memberPath(user.id) }), { flush: true });
  // A deleted account keeps its page, which says how far the removal of its private content went.
  const deleted = (await principals.list()).filter((user) => user.deleted_at), gone = deleted.length === 0 ? '' : box({ title: '已删除的成员', meta: `${count(deleted.length)} 个` }, rowList(deleted.map((user) => ({ title: nameOf(user), href: memberPath(user.id), time: when(user.deleted_at!) })), { label: '已删除的成员', lined: true, flush: true }), { flush: true });
  return { status: 200, body: page(ctx.chrome('团队', { active: 'team', actions: button('/console/operations/member', '添加用户', { primary: true, icon: 'plus' }) }), pageLayout(html`<div class="hub-column" data-team>${await teamTabs(ctx, 'members')}<div class="hub-column" data-team-tab="members">${liveModule('members', ['member.connected'], list)}${gone}</div></div>`, { inspector: null })) };
}

/** One member: the workflows he may use and the clients he connected, beside his account and his space. */
async function memberPage(ctx: PageContext, member: string): Promise<PageResult> {
  if (!ctx.admin && member !== ctx.principal.id) return neutralPage(ctx);
  const { principals, authorizations } = ctx.deps.records, user = await principals.get(member);
  if (!user) return neutralPage(ctx);
  const crumbs = ctx.admin ? [{ href: '/console/team', label: '团队' }, { href: href('/console/team', { tab: 'members' }), label: '用户' }] : [{ href: '/console/team', label: '团队' }];
  if (user.deleted_at) {
    const body = html`${ctx.admin ? box({ title: '私人内容的清除' }, await memberDeletionProgress(ctx, user.id)) : ''}${await externalIdentityAuditCard(ctx, user.id)}${technical(code(user.id))}`;
    return { status: 200, body: page(ctx.chrome(nameOf(user), { active: 'team', crumbs, state: stateOf(user), facts: [html`${when(user.deleted_at)} 删除`] }), pageLayout(html`<div class="hub-column">${body}</div>`, { inspector: null })) };
  }
  const csrf = ctx.csrf ?? '', stay = hereOf(ctx), me = html`<input type="hidden" name="user" value="${user.id}">`, spaces = ctx.deps.knowledge?.spaces;
  const [packs, assignments, sources, teams, fullNames, tokens, canPublish, space] = await Promise.all([workflowsOf(ctx), assignmentsForMembers(authorizations, [user.id]), packSourcesFor(ctx, user.id), membershipsForUsers(ctx, teamsApi(ctx), [user.id]), fullNamesOf(ctx, [user.id]), tokensForMembers(principals, [user.id]), authorizations.canPublish(user.id), memberSpaceMetadata(ctx, user)]);
  const teamNames = new Map((teams.get(user.id) ?? []).map((team) => [team.id, team.name])), direct = new Set((sources ?? []).flatMap((row) => row.via === 'user' ? [row.pack] : [])), has = new Set(assignments.get(user.id) ?? []), clients = user.disabled ? [] : await connectedClients(ctx.deps.records, connectionsOf(tokens.get(user.id) ?? [], user.name));
  const given = (pack: PackListing): string => [...(direct.has(pack.id) ? ['直接分配'] : []), ...(sources ?? []).flatMap((row) => row.pack === pack.id && row.via !== 'user' ? [`团队 ${teamNames.get(row.via.team) ?? '名称暂不可读'}`] : [])].join('、');
  const usable = packs.filter((pack) => has.has(pack.id)), rest = ctx.admin ? packs.filter((pack) => !has.has(pack.id)) : [];
  // What a team gives is taken back on the team's page; here only what was given to this member, and what he lacks.
  const assign = (pack: PackListing): Html | '' => has.has(pack.id) && !direct.has(pack.id) ? '' : actionForm(direct.has(pack.id) ? 'pack-unassign' : 'pack-assign', csrf, html`${me}<input type="hidden" name="pack" value="${pack.id}">`, direct.has(pack.id) ? '收回' : '分配', { inline: true, stay });
  const workflowCard = user.role === 'admin' ? box({ title: uiLabelOf('pack_kind', 'workflow') }, html`<p>管理员可以用全部工作流，不用分配。</p>`)
    : usable.length + rest.length === 0 ? box({ title: uiLabelOf('pack_kind', 'workflow') }, html`<p>${ctx.admin ? '还没有发布工作流。' : '还没有分配工作流。'}</p>`)
      : box({ title: uiLabelOf('pack_kind', 'workflow'), meta: `可以用 ${count(usable.length)} 个` }, listTable([...usable, ...rest], [
        { head: '名称', min: 'sm', cell: (pack) => html`<a href="${workflowPath(pack.id)}">${pack.title}</a>` },
        { head: '怎样得到', cell: (pack) => given(pack) || '没有分配', skip: sources === null },
        { head: '操作', nowrap: true, cell: assign, skip: !ctx.admin },
      ]), { flush: true });
  const clientPath = (client: ConnectedClient): string => href('/console/connections', { circle: client.token.id });
  const clientCard = clients.length === 0 ? '' : box({ title: '客户端', meta: `${count(clients.length)} 个` }, listTable(clients, [
    { head: CLIENT_COLUMNS[0], min: 'sm', cell: (client) => html`<a href="${clientPath(client)}">${clientLabel(client)}</a>` },
    { head: CLIENT_COLUMNS[2], cell: connectionText },
    { head: CLIENT_COLUMNS[3], nowrap: true, cell: (client) => client.token.last_used_at === null ? '还没有用过' : when(client.token.last_used_at) },
  ], { to: clientPath }), { flush: true });

  const publish = commands.memberPublish(user.id, canPublish), belonging = teams.get(user.id) ?? [];
  const account = box({ title: '账户' }, facts([
    ...(fullNames.has(user.id) ? [['姓名', html`<span data-full-name>${evidence(fullNames.get(user.id)!)}</span>`] as const] : []),
    ['角色', uiLabelOf('permission_role', user.role)],
    ['团队', belonging.length === 0 ? '没有加入团队' : html`${belonging.map((team) => html`<div>${link(`/console/team/${team.id}`, team.name)}</div>`)}`],
    ['发布权', canPublish ? '有，可以发布和更新工作流' : '没有'],
  ]), ctx.admin ? { foot: html`<div class="${BASE.actions}"><a href="#member-role">更改角色…</a><a href="#${publish.id}">调整发布权…</a></div>` } : {});
  let capacity: Html | '' = '', capacityDialog: Html | '' = '';
  if (ctx.admin && spaces) {
    try { capacityDialog = await spaceCapacityDialog(ctx, user.id, await spaces.usage(ctx.principal, user.id)); } catch { capacityDialog = ''; }
    capacity = box({ title: '私人空间' }, html`${space.capacity ?? ''}${facts(space.rows)}`, capacityDialog === '' ? {} : { foot: html`<a href="#adjust-member-capacity">调整容量…</a>` });
  }
  const bound = ctx.admin && typeof principals.externalIdentities === 'function' ? await principals.externalIdentities(user.id) : [];
  const identities = bound.length === 0 ? '' : box({ title: '外部扫码身份' }, html`<p>绑定了 ${count(bound.length)} 个</p>`, { foot: html`<a href="#member-unbind">解除绑定…</a>` });

  const actions = !ctx.admin ? button(memberCapabilitiesHref(), '我能做的事') : html`${button(memberCapabilitiesHref(user.id), '能做的事')}${user.disabled ? '' : actionLink('#member-token', '签发令牌…')}${actionLink('#member-password', '重置密码…')}${actionLink('#member-account', user.disabled ? '启用…' : '停用…', user.disabled ? 'secondary' : 'danger')}${actionLink(`${memberPath(user.id)}?deletion=preview#${deletionDialogId}`, '删除…', 'danger')}`;
  const accountText = user.disabled ? '启用后，私人空间和仍有效的分享恢复可用，已收回的分享不会恢复。没有吊销也没有过期的令牌恢复可用；控制台要重新登录。'
    : '停用后，该用户不能访问 Hub，私人空间冻结，已分享的私人内容暂停访问；团队已取得的内容保留。重新启用后恢复。停用不会清除内容，也不会停止远程客户端。';
  const dialogs = !ctx.admin ? '' : html`${formDialog('member-role', '更改角色', { action: '/console/admin/do/user-set-role', csrf, stay, submit: '保存', text: '从下一次请求起生效；现有的会话和令牌不变。', fields: html`${me}${field('角色', selectControl('role', PERMISSION_ROLE.map((role) => ({ value: role, label: uiLabelOf('permission_role', role), selected: role === user.role }))))}` })}
${user.disabled ? '' : formDialog('member-token', '签发访问令牌', { action: '/console/admin/do/token-issue', csrf, submit: '签发', text: '新令牌只在结果页显示一次，只用来连接客户端，不能登录控制台。', fields: html`${me}${field('标签', html`<input name="label" value="客户端" maxlength="200" autocomplete="off">`, '区分同一用户的多个客户端')}` })}
${confirmation('member-password', '重置密码', html`<p>生成一个只显示一次的初始密码，下次登录必须修改；控制台的会话立即失效。</p>`, postForm({ action: '/console/admin/do/password-reset', csrf, fields: me, submit: '重置密码' }))}
${confirmation('member-account', `${user.disabled ? '启用' : '停用'}${user.name}`, html`<p>${accountText}</p>`, postForm({ action: `/console/admin/do/${user.disabled ? 'user-enable' : 'user-disable'}`, csrf, stay, fields: me, submit: user.disabled ? '启用' : '停用', danger: !user.disabled }), user.disabled ? {} : { tone: 'danger' })}
${bound.length === 0 ? '' : confirmation('member-unbind', '解除外部身份绑定', html`<p>解除后，这些外部身份可以马上绑定到别的账户。</p>`, actionForm('bot-identity-unbind', csrf, me, '解除绑定', { stay }), { tone: 'danger' })}
${capacityDialog}${commandModal(publish)}${ctx.url.searchParams.get('deletion') === 'preview' ? await memberDeletionDialog(ctx, user.id, ctx.url.searchParams.get('handover_to') ?? undefined) : ''}`;
  const body = html`<div class="hub-column" data-team-member>${liveModule('member', ['member.connected'], board(html`${workflowCard}${clientCard}`, [account, capacity, identities, await externalIdentityAuditCard(ctx, user.id)]))}${dialogs}</div>`;
  return { status: 200, body: page(ctx.chrome(user.name, { active: 'team', crumbs, actions, ...(user.disabled ? { state: stateOf(user) } : {}) }), pageLayout(body, { inspector: null })) };
}

/** The teams: an administrator sees what each has, a member the names of his own. */
export async function teamsPage(ctx: PageContext): Promise<PageResult> {
  const teams = teamsApi(ctx), rows = teams ? listedTeams(await teams.list(ctx.principal)) : [];
  if (!ctx.admin) {
    const list = rows.length === 0 ? box(null, emptyBlock({ title: '还没有加入团队', text: '管理员加入后列在这里。' }, { card: true })) : box({ title: '所在的团队' }, rowList(rows.map((row) => ({ lead: icon('users'), title: row.name })), { label: '所在的团队', lined: true, flush: true }), { flush: true });
    return { status: 200, body: page(ctx.chrome('团队', { active: 'team', actions: button(memberPath(ctx.principal.id), '我的账户') }), pageLayout(html`<div class="hub-column" data-teams>${list}</div>`, { inspector: null })) };
  }
  const list = rows.length === 0 ? box(null, emptyBlock({ title: '还没有团队', text: '建好团队后，把成员、工作流和业务系统分给它。' }, { card: true })) : box(null, listTable(rows, [
    { head: '名称', min: 'sm', cell: (row) => html`<a href="${memberPath(row.id)}">${row.name}</a>` },
    { head: '成员', nowrap: true, cell: (row) => `${count(row.member_count ?? 0)} 人` },
    { head: uiLabelOf('pack_kind', 'workflow'), nowrap: true, cell: (row) => `${count(row.pack_count ?? 0)} 个` },
    { head: '业务系统', nowrap: true, cell: (row) => `${count(row.resource_count ?? 0)} 个` },
  ], { to: (row) => memberPath(row.id) }), { flush: true });
  const create = formDialog('new-team', '新建团队', { action: '/console/admin/do/team-create', csrf: ctx.csrf ?? '', stay: hereOf(ctx), submit: '新建', fields: field('名称', html`<input name="name" required maxlength="200" autocomplete="off">`) });
  return { status: 200, body: page(ctx.chrome('团队', { active: 'team', actions: actionLink('#new-team', '新建团队…', 'primary') }), pageLayout(html`<div class="hub-column" data-teams>${await teamTabs(ctx, 'teams')}${list}${create}</div>`, { inspector: null })) };
}

/** One team: its members and the workflows given to it, beside the business systems and the test environments. */
export async function teamDetailPage(ctx: PageContext, teamId: string): Promise<PageResult> {
  if (!teamId.startsWith('tm_') || teamId === 'team') return neutralPage(ctx);
  const teams = teamsApi(ctx);
  if (!teams) return neutralPage(ctx);
  const team = await teams.get(ctx.principal, teamId);
  if (!team || team.id === 'team' || team.deleted_at) return neutralPage(ctx);
  const crumbs = [{ href: '/console/team', label: '团队' }];
  if (!ctx.admin) return { status: 200, body: page(ctx.chrome(team.name, { active: 'team', crumbs }), pageLayout(html`<div class="hub-column" data-team-detail>${box(null, html`<p>${team.name}的成员和分配由管理员管理。</p>`)}</div>`, { inspector: null })) };
  const [members, assignments, packs, resources, users] = await Promise.all([
    teams.members(ctx.principal, team.id),
    teams.assignments(ctx.principal, team.id),
    ctx.deps.packs.list(ctx.principal),
    ctx.deps.resources.list(ctx.principal),
    ctx.deps.records.principals.list(),
  ]);
  const fullNames = await fullNamesOf(ctx, members.map((row) => row.user.id));
  // The registry of environments only names the environments assigned to this team: a team with none does not wait for it.
  const namesEnvironments = assignments.resources.some((row) => !row.body.revoked && isExecutorObject(row.body.object));
  let executors: ExecutorView[] = [];
  if (namesEnvironments && ctx.deps.dispatch) {
    try { executors = await ctx.deps.dispatch.executors(ctx.principal); } catch { executors = []; }
  }
  const executorById = new Map(executors.map((row) => [row.id, row]));
  const workflows = packs.filter((pack) => pack.kind === 'workflow' && !pack.space && !pack.withdrawn);
  const resourceName = (id: string) => resources.find((row) => row.id === id)?.name ?? '名称暂不可读';
  const environmentName = (id: string) => executorById.get(id)?.target ?? '名称暂不可读';
  const activeUsers = users.filter((user) => !user.disabled && !user.deleted_at);
  const memberIds = new Set(members.map((row) => row.user.id));
  const assignedPacks = new Set(assignments.packs.filter((row) => !row.body.revoked).map((row) => row.body.object));
  const assignedObjects = assignments.resources.filter((row) => !row.body.revoked), systems = assignedObjects.filter((row) => !isExecutorObject(row.body.object)), environments = assignedObjects.filter((row) => isExecutorObject(row.body.object));
  const csrf = ctx.csrf ?? '', stay = hereOf(ctx), teamFields = html`<input type="hidden" name="team" value="${team.id}"><input type="hidden" name="team_label" value="${team.name}">`;
  const given = workflows.filter((pack) => assignedPacks.has(pack.id)), missing = workflows.filter((pack) => !assignedPacks.has(pack.id));
  const missingSystems = resources.filter((row) => !systems.some((one) => one.body.object === row.id)), candidates = activeUsers.filter((user) => !memberIds.has(user.id));
  const openers = (id: string, label: string, n: number): { foot?: Html } => n === 0 ? {} : { foot: html`<a href="#${id}">${label}</a>` };

  const memberCard = members.length === 0 ? box({ title: '成员' }, emptyBlock({ title: '还没有成员', text: '成员可以用分给团队的工作流和业务系统。' }, { card: true })) : box({ title: '成员', meta: `${count(members.length)} 人` }, listTable(members, [
    { head: '用户名', min: 'sm', cell: ({ user }) => html`<a href="${memberPath(user.id)}">${nameOf(user)}</a>` },
    { head: '姓名', cell: ({ user }) => fullNames.has(user.id) ? evidence(fullNames.get(user.id)!) : '', skip: members.every(({ user }) => !fullNames.has(user.id)) },
    { head: '角色', nowrap: true, cell: ({ user }) => uiLabelOf('permission_role', user.role) },
    { head: '状态', nowrap: true, cell: ({ user }) => stateOf(user), skip: members.every(({ user }) => !user.disabled && !user.deleted_at) },
    { head: '加入时间', nowrap: true, cell: (row) => when(row.added_at) },
    { head: '操作', nowrap: true, cell: ({ user }) => user.deleted_at ? '' : actionForm('team-remove', csrf, html`<input type="hidden" name="team" value="${team.id}"><input type="hidden" name="user" value="${user.id}">`, '移出', { inline: true, stay }) },
  ]), { flush: true });
  const workflowCard = given.length === 0 ? box({ title: uiLabelOf('pack_kind', 'workflow') }, html`<p>还没有分配。</p>`, openers('give-workflows', '分配工作流…', missing.length)) : box({ title: uiLabelOf('pack_kind', 'workflow'), meta: `${count(given.length)} 个` }, listTable(given, [
    { head: '名称', min: 'sm', cell: (pack) => html`<a href="${workflowPath(pack.id)}">${pack.title}</a>` },
    { head: '操作', nowrap: true, cell: (pack) => actionForm('pack-unassign-team', csrf, html`${teamFields}<input type="hidden" name="pack" value="${pack.id}">`, '收回', { inline: true, stay }) },
  ]), { flush: true, ...openers('give-workflows', '分配工作流…', missing.length) });
  const systemCard = box({ title: '业务系统', ...(systems.length === 0 ? {} : { meta: `${count(systems.length)} 个` }) }, systems.length === 0 ? html`<p>还没有分配。</p>` : listTable(systems, [
    { head: '名称', cell: (row) => resourceName(row.body.object) },
    { head: '操作', nowrap: true, cell: (row) => actionForm('resource-unassign', csrf, html`<input type="hidden" name="resource" value="${row.body.object}"><input type="hidden" name="audience" value="${RESOURCE_AUDIENCE.team}">${teamFields}`, '收回', { inline: true, stay }) },
  ]), { flush: systems.length > 0, ...openers('give-systems', '分配业务系统…', missingSystems.length) });
  const withdrawals = await Promise.all(environments.map(async (row, index) => {
    const id = row.body.object, target = environmentName(id), occupancy = await heldOccupancyForEnvironment(ctx, executorById.get(id) ?? { id, target, endpoint: '', enabled: true, resources: [] }, memberIds);
    return { target, dialogId: `unassign-environment-${index}`, dialog: confirmation(`unassign-environment-${index}`, `收回测试环境：${target}`, html`<p>${commands.executorUnassignConsequence}</p>`, postForm({
      action: '/console/admin/do/executor-unassign', csrf, stay, submit: '收回', danger: true,
      fields: html`<input type="hidden" name="executor" value="${id}">${teamFields}${unassignOccupancyFields(occupancy)}`,
    }), { tone: 'danger' }) };
  }));
  const environmentCard = withdrawals.length === 0 ? '' : box({ title: '测试环境', meta: `${count(withdrawals.length)} 个`, hint: '决定用户的“我能做的事”列出哪些测试环境；谁能预订和测试执行由工作流的规则决定。' }, listTable(withdrawals, [
    { head: '名称', cell: ({ target }) => target },
    { head: '操作', nowrap: true, cell: ({ dialogId }) => actionLink(`#${dialogId}`, '收回…', 'secondary', { small: true }) },
  ]), { flush: true });

  const choices = (name: string, rows: readonly { id: string; label: string }[]): Html => html`${rows.map((row) => checkbox({ name, value: row.id, label: row.label }))}`;
  const dialogs = html`${candidates.length === 0 ? '' : formDialog('add-member', '加入成员', { action: '/console/admin/do/team-add', csrf, stay, submit: '加入', fields: html`${teamFields}${field('成员', selectControl('user', candidates.map((user) => ({ value: user.id, label: user.name })), undefined, { required: true }))}` })}
${missing.length === 0 ? '' : formDialog('give-workflows', '分配工作流', { action: '/console/admin/do/pack-assign-team', csrf, stay, submit: '分配', fields: html`${teamFields}${choices('packs', missing.map((pack) => ({ id: pack.id, label: pack.title })))}` })}
${missingSystems.length === 0 ? '' : formDialog('give-systems', '分配业务系统', { action: '/console/admin/do/resource-assign', csrf, stay, submit: '分配', fields: html`<input type="hidden" name="audience" value="${RESOURCE_AUDIENCE.team}">${teamFields}${choices('resources', missingSystems.map((row) => ({ id: row.id, label: row.name })))}` })}
${confirmation('delete-team-detail', '删除团队', html`<p>删除“${team.name}”会一并收回分给它的 ${count(given.length)} 个工作流、${count(systems.length)} 个业务系统${withdrawals.length === 0 ? '' : `、${count(withdrawals.length)} 个测试环境`}。成员的账户不受影响。</p>`, postForm({ action: '/console/admin/do/team-delete', csrf, stay: '/console/team', fields: teamFields, submit: '删除', danger: true }), { tone: 'danger' })}
${withdrawals.map(({ dialog }) => dialog)}`;
  return {
    status: 200,
    body: page(ctx.chrome(team.name, { active: 'team', crumbs, facts: [html`${when(team.created_at)} 创建`], actions: html`${actionLink('#delete-team-detail', '删除团队…', 'danger')}${candidates.length === 0 ? '' : actionLink('#add-member', '加入成员…', 'primary')}` }),
      pageLayout(html`<div class="hub-column" data-team-detail>${board(html`${memberCard}${workflowCard}`, [systemCard, environmentCard])}${dialogs}</div>`, { inspector: null })),
  };
}

export { RESOURCE_AUDIENCE_OPTIONS, SYSTEM_ADD_AUDIENCE_HINT } from './team-actions.ts';
