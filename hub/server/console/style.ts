// The shared Circle design library's console style sheet (circle-design, pinned in package.json), with composition rules for
// the server-rendered console.
import { FONT_CSS } from './fonts.ts';
import { css as DESIGN_CSS } from 'circle-design/console-css';

// Composition rules adapt the shared components without introducing a second palette.
const SHELL_CSS = `
.ch-app [data-editor-foreground]{width:100%;max-width:850px;min-width:0}
.hub-column{display:flex;flex-direction:column;gap:var(--space-4);min-width:0}


/* A plain column of blocks (the content area, a form, the account in the navigation): the console's own, so that only titled
   sections carry the library's section class. */
.hub-stack { display: flex; flex-direction: column; gap: var(--space-2); }
[data-columns] { display:grid; gap:var(--space-6); align-items:start; }
[data-columns="2"] { grid-template-columns:repeat(2,minmax(0,1fr)); }
[data-columns="3"] { grid-template-columns:repeat(3,minmax(0,1fr)); }
[data-columns="4"] { grid-template-columns:repeat(4,minmax(0,1fr)); }
[data-inspector-content] { display:flex;flex-direction:column;gap:var(--space-5);min-width:0;min-height:calc(100dvh - 90px); }
@media(max-width:1180px){[data-columns="3"],[data-columns="4"]{grid-template-columns:repeat(2,minmax(0,1fr));}}
@media(max-width:760px){[data-columns]{grid-template-columns:minmax(0,1fr);} [data-inspector-content]{min-height:calc(100dvh - 120px);}}
[data-area-content], [data-area-content] :is(.ch-section, .hub-stack) { min-width: 0; }
[data-area-content] :is(.ch-section, .hub-stack) { margin: 0; }
[data-area-content] > :is(.ch-section, .hub-stack) + :is(.ch-section, .hub-stack) { margin-top: var(--space-6); }
[data-knowledge-selection] { min-width: 0; }
.ch-inspector [data-area-content] :is(.ch-section, .hub-stack) + :is(.ch-section, .hub-stack) { margin-top: var(--space-5); }
.ch-app-pane > *, .ch-inspector > *, [data-page-content] > * { min-width: 0; max-width: 100%; }
.ch-inspector > :is(.ch-section, .hub-stack) { margin: 0; }
/* The stacks a page nests in the sign-in panel (the library's signInShell(), which spaces its sections itself) stand as
   far apart as the panel's own blocks. */
[data-sign-in] .hub-stack { gap: var(--space-4); }
`;

// 运行状况: the resource cards size by their own width, so a narrow window never squeezes a curve; a stretch of a curve with no
// reading is a band named 未知; a crash opens in place.
const HEALTH_CSS = `
[data-cards] { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(320px, 100%), 1fr)); gap: var(--space-6); align-items: start; }
.hub-resource { min-width: 0; }
[data-area-content] > [data-cards] { margin-top: var(--space-4); }
[data-area-content] > [data-cards] + :is(.ch-section, .hub-stack), [data-area-content] > :is(.ch-section, .hub-stack) + [data-cards] { margin-top: var(--space-5); }
.hub-event-top { display: grid; grid-template-columns: minmax(0, 1.5fr) minmax(0, 1fr); gap: var(--space-6); align-items: start; }
@media (max-width: 1180px) { .hub-event-top { grid-template-columns: minmax(0, 1fr); } }
`;

// 总览, the home page: one centred column without frames around its lists; only the figures stand in cards.
const HOME_CSS = `
.hub-home, .hub-home > *, .hub-home .ch-contents > * { min-width: 0; }
.hub-home { width: 100%; max-width: 1040px; margin: 0 auto; padding-top: clamp(16px, 5vh, 56px); display: flex; flex-direction: column; gap: 40px; }
.hub-home-hero { display: flex; flex-direction: column; align-items: center; gap: 24px; }
.hub-home-hero h1 { margin: 0; font: 600 34px/42px var(--font-sans); letter-spacing: -.02em; text-align: center; text-wrap: balance; animation: ch-rise var(--dur-emph) var(--ease-enter) both; }
.hub-home-connect { display: inline-flex; align-items: center; gap: 10px; min-height: 36px; padding: 0 16px; border-radius: 999px; background: var(--surface-1); box-shadow: inset 0 0 0 1px var(--line-hairline), 0 1px 2px rgba(0,0,0,.04); color: var(--text-primary); font: 500 13px/20px var(--font-sans); text-decoration: none; transition: box-shadow var(--dur-base) var(--ease-standard), background-color var(--dur-fast) var(--ease-standard); }
.hub-home-connect:hover { background: var(--surface-hover); box-shadow: inset 0 0 0 1px var(--line-control); text-decoration: none; }
.hub-home-marks { display: inline-flex; gap: 4px; }
.hub-home-search { position: relative; isolation: isolate; width: 100%; padding: 5px; border-radius: 18px; background: var(--surface-sunken); box-shadow: inset 0 0 0 1px var(--line-hairline); }
.hub-home-search::before, .hub-home-search::after { content: ""; position: absolute; z-index: -1; opacity: 0; background: var(--brand-gradient); transition: opacity var(--dur-slow) var(--ease-standard); }
.hub-home-search::before { inset: 4px 12px -6px; border-radius: 24px; filter: blur(18px); }
.hub-home-search::after { inset: 3px; border-radius: 15px; }
.hub-home-search:focus-within::before { opacity: .35; } .hub-home-search:focus-within::after { opacity: 1; }
.hub-home-search label { display: flex; align-items: center; gap: 12px; height: 48px; padding: 0 12px 0 16px; border-radius: 13px; background: var(--surface-1); box-shadow: 0 0 0 1px var(--line-hairline), 0 2px 6px rgba(0,0,0,.06); color: var(--text-tertiary); cursor: text; }
.hub-home-search input { flex: 1; min-width: 0; height: 100%; padding: 0; border: 0; outline: 0; background: transparent; color: var(--text-primary); font: 400 16px/24px var(--font-sans); }
.hub-home-search input::placeholder { color: var(--text-tertiary); }
.hub-home-search input::-webkit-search-cancel-button { display: none; }
.hub-home-search:focus-within .hub-home-key, .hub-home-search input:not(:placeholder-shown) ~ .hub-home-key { display: none; }
.hub-home-states { display: flex; flex-wrap: wrap; justify-content: center; gap: 4px; margin-top: -8px; }
.hub-home-states a { display: inline-flex; align-items: center; gap: 7px; min-height: 28px; padding: 0 10px; border-radius: 999px; color: var(--text-secondary); font: 400 13px/20px var(--font-sans); text-decoration: none; transition: background-color var(--dur-fast) var(--ease-standard); }
.hub-home-states a:hover { background: var(--surface-hover); color: var(--text-primary); }
.hub-home-states b { color: var(--text-primary); font-variant-numeric: tabular-nums; }
.hub-home-places { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 32px; align-items: start; }
.hub-home-place h2 { margin: 0 0 4px; font: 500 14px/24px var(--font-sans); }
.hub-home-place h2 a { display: inline-flex; align-items: center; gap: 6px; color: var(--text-secondary); text-decoration: none; }
.hub-home-place h2 a:hover { color: var(--text-primary); }
.hub-home-more { flex: none; width: 6px; height: 6px; margin-right: 2px; border: solid currentColor; border-width: 1.5px 1.5px 0 0; rotate: 45deg; opacity: .65; transition: translate var(--dur-base) var(--ease-standard), opacity var(--dur-base) var(--ease-standard); }
:is(.hub-home-row, .hub-home-place h2 a):hover .hub-home-more { translate: 3px 0; opacity: 1; }
.hub-home-place ul { margin: 0; padding: 0; list-style: none; }
.hub-home-place li { margin: 0; animation: ch-rise var(--dur-slow) var(--ease-enter) both; }
.hub-home-place li:nth-child(2) { animation-delay: 40ms; } .hub-home-place li:nth-child(3) { animation-delay: 80ms; } .hub-home-place li:nth-child(4) { animation-delay: 120ms; } .hub-home-place li:nth-child(5) { animation-delay: 160ms; }
.hub-home-place li + li { border-top: 1px solid var(--line-hairline); }
.hub-home-row { display: flex; align-items: center; gap: 10px; height: 48px; color: var(--text-primary); font: 500 14px/20px var(--font-sans); text-decoration: none; }
.hub-home-row:hover { color: var(--text-primary); text-decoration: none; }
.hub-home-row:hover .hub-home-name { text-decoration: underline; text-decoration-color: var(--line-control); text-underline-offset: 4px; }
.hub-home-lead { flex: none; display: inline-grid; place-items: center; width: 18px; color: var(--text-tertiary); }
.hub-home-name { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.hub-home-name > span, .hub-home-tail { color: var(--text-tertiary); font-weight: 400; }
.hub-home-tail { flex: none; font-size: 13px; font-variant-numeric: tabular-nums; }
.hub-home :is(a):focus-visible { outline: 2px solid var(--focus-ring); outline-offset: 2px; border-radius: var(--radius-sm); }
.hub-home-empty { display: grid; place-items: center; min-height: 72px; margin-top: 8px; padding: 12px; border-radius: var(--radius-lg); background: var(--surface-hover); color: var(--text-secondary); font: 500 13px/20px var(--font-sans); text-align: center; text-decoration: none; }
.hub-home-empty:hover { background: var(--surface-pressed); color: var(--text-primary); }
.hub-home-figures { display: flex; flex-direction: column; gap: 16px; }
.hub-home-figures-head { display: flex; align-items: center; gap: 12px; }
.hub-home-figures-head h2 { margin: 0; font: 600 18px/26px var(--font-sans); }
.hub-home-figures-head > nav { margin-left: auto; }
.hub-home-cards { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 16px; }
.hub-home-figure { display: flex; flex-direction: column; gap: 4px; padding: 16px 20px; }
.hub-home-figure-head { display: flex; align-items: center; justify-content: space-between; min-height: 28px; }
.hub-home-reasons { margin: 0; padding: 0; list-style: none; }
.hub-home-reasons li { display: flex; justify-content: space-between; gap: 16px; margin: 0; padding: 10px 0; border-top: 1px solid var(--line-hairline); color: var(--text-secondary); font: 400 13px/20px var(--font-sans); }
.hub-home-reasons b { color: var(--text-primary); font-variant-numeric: tabular-nums; }
.hub-home-figure h3 { margin: 0; font: 400 13px/20px var(--font-sans); color: var(--text-secondary); }
.hub-home-value { display: flex; align-items: baseline; gap: 6px; margin: 0 0 8px; color: var(--text-tertiary); font: 400 13px/20px var(--font-sans); }
.hub-home-value b { color: var(--text-primary); font: 600 28px/34px var(--font-sans); letter-spacing: -.01em; font-variant-numeric: tabular-nums; }
.hub-home-change { margin-left: 4px; color: var(--text-secondary); font-variant-numeric: tabular-nums; }
.hub-home-change[data-change="up"]::before { content: "↗ "; } .hub-home-change[data-change="down"]::before { content: "↘ "; } .hub-home-change[data-change="flat"]::before { content: "→ "; }
.hub-home-figure :is(.ch-figure, .ch-figure-body, .ch-figure-plot) { max-width: none; min-width: 0; }
.hub-home-figure .ch-figure-svg { width: 100%; max-width: none; height: auto; }
.hub-home-figure .ch-figure { min-width: 0; align-self: stretch; }
.hub-home-figure .ch-figure-plot { width: 100%; }
.hub-home-cards > :last-child:nth-child(odd) { grid-column: 1 / -1; }
@media (max-width: 1100px) { .hub-home { gap: 32px; } .hub-home-places { gap: 24px; } }
@media (max-width: 900px) { .hub-home-places, .hub-home-cards { grid-template-columns: minmax(0, 1fr); } .hub-home-hero h1 { font-size: 28px; line-height: 36px; } }
`;

export const CSS = `${FONT_CSS}\n${DESIGN_CSS}\n${SHELL_CSS}\n${HEALTH_CSS}\n${HOME_CSS}\n`;
