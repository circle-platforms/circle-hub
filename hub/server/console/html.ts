// Server-rendered HTML for the console: a tagged template that escapes every interpolated value, a fixed
// content-hashed stylesheet and scripts, a tiny hash-allowed pre-paint bootstrap, and a strict
// Content-Security-Policy. Dynamic values only ever go into element text or double-quoted attributes; links are built
// from fixed paths and encoded query parameters. Every page of a signed-in account has the side navigation of the design
// canvas; all pages have the theme script, and only pages with live modules have the live script.
import { AsyncLocalStorage } from 'node:async_hooks';
import { createHash, randomBytes } from 'node:crypto';
import { KnowledgeSearchScopeSchema, uiLabelOf } from '../../../contracts/generated/vocabulary.ts';
import type { LiveEventName } from './live.ts';
import { LIVE_SCRIPT } from './script.ts';
import { THEME_BOOTSTRAP } from './theme.ts';
import {CONSOLE_CSS,CONSOLE_THEME,CONSOLE_LIVE} from './assets.ts';
import { count } from './numbers.ts';
import { raw, toHtml, icon as designIcon, type Child } from 'circle-design/markup';
import { table as designTable, nameTables as designNameTables } from 'circle-design/components/data-table';
import { emptyState } from 'circle-design/components/empty-state';
import { descriptionList } from 'circle-design/components/description-list';
import { tip } from 'circle-design/components/tooltip';
import { crumbs as designCrumbs } from 'circle-design/components/breadcrumb';
import { pageHead, backLink } from 'circle-design/components/page-header';
import { section as designSection } from 'circle-design/components/section';
import { appShell, signInShell } from 'circle-design/components/app-shell';
import { inspector as designInspector } from 'circle-design/components/inspector';
import { toast as designToast, toastsClass } from 'circle-design/components/toast';
import { navigation as designNavigation, navSub } from 'circle-design/components/sidebar';
import { linkButton } from 'circle-design/components/button';
import { iconBtnClass } from 'circle-design/components/icon-button';
import { liveIndicator } from 'circle-design/components/live-indicator';
import { brand as designBrand } from 'circle-design/components/logo';
import { segmented } from 'circle-design/components/segmented';
import { BASE, AREA } from 'circle-design/base';
import {
  botPath,
  connectionsPath,
  healthPath,
  knowledgePath,
  logoutPath,
  mePath,
  overviewPath, sessionsPath,
  recordsPath,
  runsPath,
  searchPath,
  settingsPath,
  skillsPath,
  teamPath,
  workflowsPath,
} from './routes.ts';

// How often each tooltip id has been given in the request being rendered (see tipId).
const tipIds = new AsyncLocalStorage<Map<string, number>>();
/** Runs a request with its own count of tooltip ids. */
export const countingTipIds = <T>(render: () => T): T => tipIds.run(new Map(), render);
/**
 * The id of a tooltip's description (the library's tip() describes its trigger by reference), made from its words: a
 * page rendered again from the same content is the same page, and a part of a later render that a live refresh puts into
 * the page reuses the ids of the same words, so an id that meets another always stands for the same words. In one request
 * a second tooltip with the same words takes a number after the id.
 */
export const tipId = (text: string): string => {
  const id = 'tip-' + createHash('sha256').update(text, 'utf8').digest('hex').slice(0, 10);
  const seen = tipIds.getStore();
  if (!seen) return id;
  const n = (seen.get(id) ?? 0) + 1;
  seen.set(id, n);
  return n === 1 ? id : `${id}-${n}`;
};

/** Markup that is already safe: produced by `html` or a constant of this module. */
export class Html {
  readonly text: string;
  readonly layout: PageLayout;
  constructor(text: string, layout: PageLayout = {}) {
    this.text = text;
    this.layout = layout;
  }
  toString(): string {
    return this.text;
  }
}

/** Page producers supply authorized content, never a path-driven lookup in the shell. */
export interface PageLayout {
  sidebar?: Html;
  inspector?: Html | null;
  /** A selected object's inspector becomes the main view below 1180px. */
  detail?: boolean;
  /** Where the detail view returns to: the list it was opened from. */
  back?: { href: string; label: string };
  actions?: Html;
  /** The page draws its own heading (the home page): no title row above the content. */
  ownHead?: boolean;
}

export function pageLayout(content: Html, layout: PageLayout): Html {
  return new Html(content.text, { ...content.layout, ...layout });
}

const ENTITIES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

export function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (char) => ENTITIES[char]);
}

function render(value: unknown): string {
  if (value instanceof Html) return value.text;
  if (Array.isArray(value)) return value.map(render).join('');
  if (value === null || value === undefined || value === false) return '';
  return escapeHtml(String(value));
}

/** A console value as a child of a design component, by the same rules as `html`: Html passes as it is, arrays join, null,
 * undefined and false vanish, anything else is text. */
export function asChild(value: unknown): Child {
  if (value instanceof Html) return raw(value.text);
  if (Array.isArray(value)) return value.map(asChild);
  if (value === null || value === undefined || value === false) return null;
  return String(value);
}

/** A design component's markup as console Html. */
export function fromDesign(node: Child): Html {
  return new Html(toHtml(node));
}

/** Escapes every interpolation that is not already Html; arrays are joined. */
export function html(strings: TemplateStringsArray, ...values: unknown[]): Html {
  let out = strings[0];
  for (let i = 0; i < values.length; i++) out += render(values[i]) + strings[i + 1];
  return new Html(out);
}

/** A path of this console with encoded query parameters (undefined and empty values are left out). */
export function href(path: string, params: Record<string, string | number | null | undefined> = {}): string {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) if (value !== undefined && value !== null && value !== '') query.set(key, String(value));
  const text = query.toString();
  return text.length === 0 ? path : `${path}?${text}`;
}

export function link(path: string, text: unknown, params: Record<string, string | number | null | undefined> = {}): Html {
  return html`<a href="${href(path, params)}">${text}</a>`;
}

/**
 * An empty list: what it is (one fact), one line on what appears here, and at most one primary action. On the page it has
 * its own edge; card: inside a card (box()), whose edge it takes, standing off it by the card's inset (the library's
 * empty state in a card).
 */
export interface EmptyState { title: string; text?: string; action?: Html }
export function emptyBlock(empty: string | EmptyState, options: { card?: boolean } = {}): Html {
  const state = typeof empty === 'string' ? { title: empty } : empty;
  return fromDesign(emptyState({ framed: !options.card, card: options.card, title: state.title, text: state.text, action: state.action ? asChild(state.action) : undefined }));
}

/** The one primary action of an empty state: the library's primary link button. */
export function emptyAction(path: string, text: unknown, params: Record<string, string | number | null | undefined> = {}): Html {
  return fromDesign(linkButton({ href: href(path, params), variant: 'primary', children: asChild(text) }));
}

export function csrfField(csrf: string): Html {
  return html`<input type="hidden" name="csrf" value="${csrf}">`;
}

/**
 * What a column needs beyond its head (the library's table): num, a column of measures written with their unit, right-aligned
 * like numbers; nowrap, its cells on one line; min, the least width of a long text column (sm 192, md 224, lg 288 px);
 * primary, the row's main words, whose plain link reads as text until pointed at; check, the selection column; label, the
 * words a folding table writes before each value, for a head that is not plain text.
 */
export interface TableColumn { num?: boolean; nowrap?: boolean; min?: 'sm' | 'md' | 'lg'; primary?: boolean; check?: boolean; label?: string }
/**
 * columns: by position. fill: the table fills its region and long cells wrap (a list read row by row); without it each
 * column is as wide as its text, a long cell wraps at about 40 characters and a wider table scrolls inside its region.
 * fold: below 560px of region each row folds into a card. tight: a table of many columns pads less below 640px of region.
 * flush: the table is the whole body of a card (box() with flush): the library's flush table, without a frame of its own,
 * its first and last cells at the card's inset, its first column the row's name (primary, a plain link in it reading as
 * text until pointed at); an empty one is the empty state in a card.
 */
export interface TableOptions { columns?: readonly (TableColumn | undefined)[]; fill?: boolean; fold?: boolean; tight?: boolean; flush?: boolean }

/**
 * A table (the library's data table). A column holding a number is a number column; a text cell in it ("未知", "—") stays
 * text, since the library gives a cell its column's alignment unless the cell says otherwise. A column the caller marks
 * num aligns every cell as a number. Every table is legible: while the console's script loads the next page (the frame
 * busy) its rows fade to 90 %, so their words keep 4.5:1.
 */
export function table(headers: readonly (string|Html)[], rows: readonly unknown[][], empty: string | EmptyState = '没有记录', cls?: string, selection?: {selected?:number;hrefs?:readonly string[]}, options: TableOptions = {}): Html {
  if (rows.length === 0) return emptyBlock(empty, { card: options.flush });
  const own = (i: number): TableColumn | undefined => options.columns?.[i];
  const primary = (i: number): boolean | undefined => own(i)?.primary ?? (options.flush && i === 0 && !own(i)?.check ? true : undefined);
  return fromDesign(designTable({
    label: '表格',
    view: cls,
    width: options.fill ? undefined : 'content',
    fold: options.fold,
    tight: options.tight,
    flush: options.flush,
    legible: true,
    columns: headers.map((head, i) => ({ ...own(i), head: asChild(head), num: own(i)?.num ?? rows.some((row) => typeof row[i] === 'number'), primary: primary(i) })),
    rows: rows.map((row, i) => ({
      selected: selection?.selected === i,
      href: selection?.hrefs?.[i],
      cells: row.map((cell, c) => (typeof cell === 'number' ? { value: count(cell), num: true } : { value: asChild(cell), num: own(c)?.num ? undefined : false })),
    })),
  }));
}

/**
 * Names the tables in a part of a page that nothing named yet (accessibility guide, tables; responsive-table guide): the
 * scroll region around a table and the table itself say what they list, by the title of the section that holds them or,
 * for a table that stands in no titled section, the page's. The name is a caption only assistive technology gets: the
 * visible heading above the table already says it to a sighted reader. A table named earlier is left as it is. The
 * pattern it rewrites lives in the design library next to the table it matches.
 */
export function nameTables<T>(part: T, name: string): T | Html {
  if (!(part instanceof Html) || !part.text.includes(`<caption class="${BASE.visuallyHidden}">表格</caption>`) || !name.trim()) return part;
  return new Html(designNameTables(part.text, name.trim(), '表格'), part.layout);
}

/** wide: the name column as wide as the longest name, so no name breaks onto a second line. */
export function definitions(pairs: readonly (readonly [string | Html, unknown])[], options: { wide?: boolean } = {}): Html {
  return fromDesign(descriptionList({ pairs: pairs.map(([term, value]) => [asChild(term), asChild(value)] as const), wide: options.wide }));
}

/** A titled part of a page (the library's section); the hint shows on hover over the title, the count right after it. */
export function section(title: string, body: unknown, hint?: string, count?: number): Html {
  return fromDesign(designSection({ head: { title: hint === undefined ? title : tip({ start: true, id: tipId(hint), label: title, text: hint }), ...(count === undefined ? {} : { count: String(count) }) }, children: asChild(body) }));
}

/**
 * A module the live updates refresh (script.ts): a stable id, the events of console/live.ts that change it, and the run or
 * the job it shows when it shows one. It adds no box of its own (the library's ch-contents).
 */
export function liveModule(id: string, events: readonly LiveEventName[], body: unknown, of: { run?: string; job?: string } = {}): Html {
  return html`<div class="${BASE.contents}" id="live-${id}" data-live="${events.join(' ')}"${of.run === undefined ? '' : html` data-live-run="${of.run}"`}${of.job === undefined ? '' : html` data-live-job="${of.job}"`}>${body}</div>`;
}

/** Monospace text, for digests, references and JSON. */
export function code(value: unknown): Html {
  return html`<code>${value}</code>`;
}

/** Preformatted output that is code or data (a command's output, a JSON body): `pre` holding `code` (html guide, code blocks). */
export function pre(value: unknown): Html {
  return html`<pre><code>${value}</code></pre>`;
}

/**
 * Where a page is (breadcrumbs guide): an ordered list in a navigation landmark, the places above as links and the page
 * itself last, a link to itself marked as the current page, so that every step of the trail is the same kind of thing.
 * The separators are drawn by the style sheet, so a screen reader reads the names only.
 */
export function trail(above: readonly { href: string; label: unknown }[], current: unknown): Html {
  return fromDesign(designCrumbs({ label: '位置', above: above.map((level) => ({ href: level.href, label: asChild(level.label) })), current: asChild(current) }));
}

export const SCRIPT_HASH = createHash('sha256').update(LIVE_SCRIPT, 'utf8').digest('base64');
export const THEME_SCRIPT_HASH = createHash('sha256').update(THEME_BOOTSTRAP, 'utf8').digest('base64');
const THEME_RUNTIME_TAG=`<script defer src="${CONSOLE_THEME.path}" integrity="${CONSOLE_THEME.integrity}" crossorigin="anonymous"></script>`;
export const THEME_TAGS=`<script data-console-theme>${THEME_BOOTSTRAP}</script>${THEME_RUNTIME_TAG}`;
export const LIVE_TAG=`<script type="module" src="${CONSOLE_LIVE.path}" integrity="${CONSOLE_LIVE.integrity}" crossorigin="anonymous"></script>`;

/**
 * No framing or third-party assets: the fixed same-origin stylesheet, external scripts pinned by SRI and a response nonce, the hash-allowed bootstrap, its event
 * stream and page fetches to this server, the console's own icon (favicon.svg) and forms to this console.
 */
export const CONTENT_SECURITY_POLICY = [
  "default-src 'none'",
  "style-src 'self'",
  "font-src 'self'",
  `script-src 'sha256-${THEME_SCRIPT_HASH}'`,
  "connect-src 'self'",
  "img-src 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
  "base-uri 'none'",
].join('; ');

/** Final response boundary: grant this response's nonce only to our two fixed SRI script tags. */
export function secureConsoleResponse(body:Html,policy=CONTENT_SECURITY_POLICY):{text:string;policy:string}{
 const nonce=randomBytes(18).toString('base64');
 const tag=(source:string)=>source.replace('<script ',`<script nonce="${nonce}" `);
 return {text:body.text.replaceAll(THEME_RUNTIME_TAG,tag(THEME_RUNTIME_TAG)).replaceAll(LIVE_TAG,tag(LIVE_TAG)),policy:policy.replace('script-src ',`script-src 'nonce-${nonce}' `)};
}

/**
 * The places of the navigation (decision 151: skills left the workflows place and the places stand in four groups); only
 * the current place may expand its authorized navigation. The components of the Hub are a tab of the connections.
 */
export type NavKey = 'overview' | 'sessions' | 'tasks' | 'knowledge' | 'workflows' | 'skills' | 'connections' | 'records' | 'team' | 'settings' | 'health' | 'bot';
/** The name of the skills place. The kind it lists keeps its vocabulary name (pack_kind skill). */
export const SKILLS_PLACE = 'skill';

export interface PageChrome {
  title: string;
  /** The heading when it holds recorded names (marked as evidence); the document title stays `title`. */
  heading?: Html;
  notice?: string;
  /** Signed-in user: user name, role label and the full name he wrote on his personal settings, if any; null on the login page. */
  user: { name: string; role: string; admin: boolean; fullName?: string } | null;
  /** CSRF token of the session for the logout form. */
  csrf: string | null;
  /** The place of the navigation this page belongs to; none on the neutral page, which never depends on the path. */
  active?: NavKey;
  /** The factual line under the title (a period, a count, who and when), one fact per item: the line draws the " · " between them. */
  facts?: readonly unknown[];
  /** The state of what the page shows, under its facts: a badge in a live module, so that it changes without a reload. */
  state?: Html;
  /** How to read the page: shown on hover over the title, never inline. */
  hint?: string;
  /** Buttons to the right of the title. */
  actions?: unknown;
  /** Explicit parent location, above the title; no URL guessing or additional reads. */
  /** The places above this page, the nearest last; page() adds the page itself (breadcrumbs guide). */
  crumbs?: readonly { href: string; label: unknown }[];
  /** A page without an account shown as a wider card (the setup steps). */
  wide?: boolean;
}

/** Path data of the line icons (24 x 24, stroked), from the design canvas. */
export const ICONS = {
  home: 'M4 11l8-7 8 7M6 9.5V20h12V9.5M10 20v-5h4v5',
  search: 'M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM20 20l-4.2-4.2',
  review: 'M12 3l7 3v5c0 4.5-3 8-7 10-4-2-7-5.5-7-10V6l7-3zM9 12l2 2 4-4',
  book: 'M5 4h10a4 4 0 0 1 4 4v12H9a4 4 0 0 1-4-4V4zM5 16a4 4 0 0 1 4-4h10M9 8h6',
  pack: 'M12 3l8 4.5v9L12 21l-8-4.5v-9L12 3zM4 7.5l8 4.5 8-4.5M12 12v9',
  sys: 'M4 5h16v5H4zM4 14h16v5H4zM7.5 7.5h.01M7.5 16.5h.01',
  rec: 'M7 3h7l5 5v13H7zM14 3v5h5M10 13h6M10 17h6',
  gear: 'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z',
  logout: 'M15 4h4v16h-4M10 8l-4 4 4 4M6 12h10',
  lock: 'M7 11V8a5 5 0 0 1 10 0v3M5 11h14v10H5z',
  info: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM12 11v5M12 8h.01',
  warn: 'M12 3l9 16H3l9-16zM12 10v4M12 17h.01',
  terminal: 'M4 5h16v11H4zM8 20h8M7.5 9l2.5 2-2.5 2M12 13h4',
  plus: 'M12 5v14M5 12h14',
  upload: 'M12 15V4M7 9l5-5 5 5M5 20h14',
  users: 'M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM2 21a7 7 0 0 1 14 0M16 3.5a4 4 0 0 1 0 7.5M22 21a7 7 0 0 0-4-6.3',
  key: 'M8 15a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM12 11h9M18 11v3M21 11v2',
  back: 'M15 18l-6-6 6-6',
  chat: 'M4 5h16v11H10l-5 4v-4H4z',
  talk: 'M14 9a2 2 0 0 1-2 2H6l-4 4V4a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2zM18 9h2a2 2 0 0 1 2 2v11l-4-4h-6a2 2 0 0 1-2-2v-1',
  clock: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM12 7.5V12l3 2',
  flow: 'M3 6h5c5 0 5 12 10 12h3M3 18h5c2.5 0 3.5-3 4.5-6M15 6h6',
  menu: 'M4 6h16M4 12h16M4 18h16',
  skill: 'M9 18h6M10 21h4M12 3a6 6 0 0 0-4 10.5c.7.7 1 1.5 1 2.5h6c0-1 .3-1.8 1-2.5A6 6 0 0 0 12 3z',
} as const;

/**
 * The mark of circle-hub (owner decision 129): the Hub at the centre, the Circles it serves on an orbit around it, in
 * Circle's four colours. The centre and the orbit take the text colour; satellites use the shared brand tokens.
 */

/** The same mark as the browser's icon of the console (/console/favicon.svg): its own colours, darker ink on a dark tab bar. */
export const FAVICON_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><style>.k{fill:#141a20}.o{stroke:#141a20}@media (prefers-color-scheme:dark){.k{fill:#e8edf2}.o{stroke:#e8edf2}}</style><circle class="o" cx="32" cy="32" r="20" fill="none" stroke-width="2.5" stroke-opacity="0.35"/><circle class="k" cx="32" cy="32" r="8"/><circle cx="32" cy="12" r="6.5" fill="#0894ff"/><circle cx="52" cy="32" r="6.5" fill="#c959dd"/><circle cx="32" cy="52" r="6.5" fill="#ff2e54"/><circle cx="12" cy="32" r="6.5" fill="#ff9004"/></svg>
`;

/** One of the console's line icons, drawn as the library's icon (ch-i, 16px), as the navigation draws them. */
export function icon(name: keyof typeof ICONS): Html {
  return fromDesign(designIcon(`<path d="${ICONS[name]}"/>`, { size: 16 }));
}

type Place = readonly [NavKey, string, string, keyof typeof ICONS];

/**
 * The places in four named groups: the work, what the work uses, who and what is connected, and the Hub itself. Every
 * place has its own line icon; the current one takes the colour of its area where it has one.
 */
const NAV_GROUPS: readonly (readonly [string, readonly Place[]])[] = [
  ['工作', [['overview', '总览', overviewPath(), 'home'], ['sessions', '会话', sessionsPath(), 'talk'], ['tasks', '任务', runsPath(), 'review']]],
  ['内容', [['knowledge', '知识库', knowledgePath(), 'book'], ['workflows', uiLabelOf('pack_kind', 'workflow'), workflowsPath(), 'pack'], ['skills', SKILLS_PLACE, skillsPath(), 'skill']]],
  ['接入', [['connections', '连接', connectionsPath(), 'sys'], ['team', '团队', teamPath(), 'users']]],
  ['系统', [['records', '记录', recordsPath(), 'rec'], ['health', '运行状况', healthPath(), 'flow'], ['bot', 'Bot 管理', botPath(), 'chat'], ['settings', '设置', settingsPath(), 'gear']]],
];
const NAV: readonly Place[] = NAV_GROUPS.flatMap(([, places]) => places);

/** A place only an administrator's navigation lists; its page answers a member as any other administrators' page does. */
const ADMIN_PLACES: ReadonlySet<NavKey> = new Set<NavKey>(['health', 'bot']);

// data-notes="small": the console reads its notes and heads at the library's small size, 13px (decision 151); ch-running-text: its
// own running text (plain lists and headings) keeps the spacing of running text.
function htmlDocument(title: string, body: Html, script = false): Html {
  return html`<!doctype html>
<html lang="zh-CN" data-notes="small"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="color-scheme" content="light dark">
<title>${title} · circle-hub</title><link rel="icon" type="image/svg+xml" href="/console/favicon.svg">${new Html(THEME_TAGS)}<link rel="stylesheet" href="${CONSOLE_CSS.path}" integrity="${CONSOLE_CSS.integrity}" crossorigin="anonymous"></head>
<body class="hub ${BASE.runningText}">${body}${script ? new Html(LIVE_TAG) : ''}</body></html>`;
}

/** A page of the console: the side navigation and the signed-in account, then the title and the body. */
export function page(chrome: PageChrome, body: unknown): Html {
  const user = chrome.user;
  const layout = body instanceof Html ? body.layout : {};
  // A table no titled section named takes the page's title.
  const content = nameTables(html`${body}`, chrome.title) as Html;
  // Escaped text can never hold this attribute: only liveModule() writes it.
  const updates = user !== null && [content, layout.inspector, layout.sidebar, chrome.state].some((part) => part?.text.includes(' data-live="'));
  // The library's live indicator of a page that never pauses (liveIndicator()): shown by the live script only while the
  // connection is down (data-state reconnecting), its word, its separator and the time of the last update the page took,
  // which only the script knows and writes, to the minute.
  const state = updates ? fromDesign(liveIndicator({ id: 'live-state', word: '连接中断，正在重新连接', sep: '· 数据截至' })) : '';
  const current = NAV.find(([key]) => key === chrome.active);
  const heading = chrome.heading ?? chrome.title;
  const above = chrome.crumbs ?? (user !== null && current && chrome.title !== current[1] ? [{ href: current[2], label: current[1] }] : undefined);
  const crumbs = above === undefined || above.length === 0 ? undefined : trail(above, heading);
  const title = chrome.hint === undefined ? heading : fromDesign(tip({ start: true, id: 'page-hint', label: asChild(heading), text: chrome.hint }));
  const actions=layout.actions??chrome.actions;
  // The head is a column: in a box of its own a badge keeps the width of its words.
  const badge = chrome.state === undefined ? undefined : html`<div>${chrome.state}</div>`;
  const notice=chrome.notice?html`<div class="${toastsClass({inline:true})}">${fromDesign(designToast({tone:'pass',text:asChild(chrome.notice),attrs:{role:'status','data-toast-success':true,tabindex:'0'}}))}</div>`:'';
  const top = layout.ownHead ? html`${notice}${state}` : html`${layout.detail?'':notice}${fromDesign(pageHead({ crumbs: asChild(crumbs), title: asChild(title), facts: chrome.facts?.map(asChild), factsId: chrome.facts === undefined ? undefined : 'page-sub', state: layout.detail ? badge && asChild(badge) : asChild(html`${badge}${state}`), actions: actions === undefined ? undefined : asChild(actions) }))}`;
  // Nobody is signed in: the library's sign-in panel, without the frame; data-sign-in marks it for the console's script.
  if (user === null) return htmlDocument(chrome.title, fromDesign(signInShell({ brand: asChild(brand()), head: asChild(top), body: asChild(content), bodyAttrs: { 'data-sign-in-content': true }, foot: asChild(themeSwitch()), wide: chrome.wide, attrs: { 'data-sign-in': true } })));
  const area = areaClass(chrome.active);
  // The library's navigation: its line icons are the console's own glyphs, drawn as the library's icons.
  const glyph = (name: keyof typeof ICONS) => designIcon(`<path d="${ICONS[name]}"/>`, { size: 16 });
  const groups = NAV_GROUPS.map(([group, places]) => ({ label: group, places: places.filter(([key]) => user.admin || !ADMIN_PLACES.has(key)).map(([key, label, path, name]) => ({ href: path, label, icon: glyph(name), area: areaClass(key) || undefined, current: key === chrome.active, sub: key === chrome.active ? asChild(layout.sidebar ?? scopeNavigation(key)) : undefined })) }));
  const inspector = layout.inspector;
  const navigation = fromDesign(designNavigation({
    label: '主导航',
    menu: { id: 'console-navigation-toggle', label: '展开导航', controls: 'console-navigation-links' },
    brand: { word: 'circle-hub' },
    search: { action: searchPath(), label: '搜索', placeholder: '搜索', id: 'console-search', shortcut: '⌘K' },
    groups,
    me: { initials: [...(user.fullName ?? user.name)][0] ?? '', name: user.fullName ?? user.name, nameAttrs: { 'data-evidence': true, title: user.name }, role: user.role, href: mePath(), title: '我能做的事', out: asChild(html`<form method="post" action="${logoutPath()}">${csrfField(chrome.csrf ?? '')}<button type="submit" class="${iconBtnClass({ size: 'sm' })}" aria-label="退出登录" title="退出登录">${fromDesign(glyph('logout'))}</button></form>`) },
  }));
  // The library's frame: the navigation, the main area and, on a page that has one, the detail column.
  // A detail page keeps its title as the level-one heading where the detail column stands in for the main area (the library's
  // side.heading, for assistive technology only).
  const side = inspector ? { label: layout.detail ? '详情' : '概况', heading: layout.detail ? asChild(html`${heading}`) : undefined, content: designInspector({ children: asChild(html`${layout.detail && layout.back ? html`<nav aria-label="返回列表">${fromDesign(backLink(layout.back))}</nav>` : ''}${layout.detail ? html`${notice}${state}` : ''}${inspector}`) }) } : undefined;
  return htmlDocument(chrome.title, html`${fromDesign(appShell({ area: area || undefined, detail: layout.detail, skip: '跳到主要内容', nav: asChild(navigation), main: asChild(html`${top}<div class="hub-stack" data-area-content>${content}</div>`), mainAttrs: { id: 'console-main', tabindex: '-1' }, side }))}`, updates);
}

/** circle-hub's lockup at the top of the sign-in panel (the library's brand()). */
function brand(): Html {
  return fromDesign(designBrand({ word: 'circle-hub' }));
}

/**
 * The theme of this browser: before sign-in at the foot of the panel, after it on the appearance tab of the settings (the
 * library's segmented()). The fixed script shows it and keeps the choice in the browser; without scripts the page follows
 * the system.
 */
export function themeSwitch(): Html {
  const choice = (value: string, label: string, checked = false) => ({ label, checked, attrs: { 'data-theme-choice': value } });
  return html`${fromDesign(segmented({ label: '主题', attrs: { 'data-theme-switch': true, hidden: true }, choices: [choice('system', '跟随系统', true), choice('light', '浅色'), choice('dark', '深色')] }))}<noscript><span class="${BASE.meta}">主题跟随系统</span></noscript>`;
}

function areaClass(active?: NavKey): string {
  return active === 'knowledge' ? AREA.knowledge : active === 'workflows' || active === 'skills' ? AREA.workflow : active === 'tasks' ? AREA.task : '';
}

/** Detail pages without a directory projection still offer scope links, without inventing counts or a selected scope. */
function scopeNavigation(active: NavKey): Html {
  if (active !== 'knowledge' && active !== 'workflows' && active !== 'skills') return html``;
  const base = active === 'knowledge' ? knowledgePath() : active === 'skills' ? skillsPath() : workflowsPath();
  const values = KnowledgeSearchScopeSchema.enum;
  return fromDesign(navSub({ label: '空间', spaces: [values.all, values.personal, values.shared, values.team].map((scope) => ({ href: href(base, { scope }), label: uiLabelOf('knowledge_search_scope', scope) })) }));
}
