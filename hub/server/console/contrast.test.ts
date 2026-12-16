import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import {test} from 'node:test';
import {auditContrast,contrast,composite} from './contrast.ts';
import {CSS} from './style.ts';
import {chart} from './charts.ts';
import {css as DESIGN_CSS} from 'circle-design/console-css';

test('both token themes pass text, control, selected-row, badge and chart contrast on their actual surfaces',()=>{
 assert.equal(contrast([0,0,0,1],[1,1,1,1]),21);assert.deepEqual(composite([1,1,1,.5],[0,0,0,1]),[.5,.5,.5,1]);
 const samples=auditContrast(JSON.parse(readFileSync(createRequire(import.meta.url).resolve('circle-design/tokens.json'),'utf8')));
 const failures=samples.filter(row=>row.ratio<row.required);assert.deepEqual(failures,[],JSON.stringify(failures,null,2));
 assert.ok(samples.length>250);
 // The states PR #135 asked for are the library's own (decisions 308 and 312; the console's style sheet keeps none of its
 // rules): a pressed or current chip and a checked option keep a
 // focus-colour line, and a pointed-at or selected list row's facts, owed words and time take the secondary colour.
 assert.match(DESIGN_CSS,/\.ch-chip\[aria-pressed="true"\], \.ch-chip\[aria-current="true"\], \.ch-chip\.is-active \{[^}]*box-shadow: inset 0 0 0 1px var\(--focus-ring\)/);
 assert.match(DESIGN_CSS,/\.ch-seg:not\(\.is-ready\) > button:is\(\[aria-checked="true"\], \[aria-pressed="true"\]\) \{[^}]*box-shadow: inset 0 0 0 1px var\(--focus-ring\)/);
 assert.match(DESIGN_CSS,/\.ch-row:hover \.ch-row-meta, \.ch-row\.is-selected \.ch-row-meta, \.ch-row\.is-checked \.ch-row-meta \{ color: var\(--text-secondary\); \}/);
 assert.match(DESIGN_CSS,/\.ch-row:hover \.ch-row-time, \.ch-row\.is-selected \.ch-row-time, \.ch-row\.is-checked \.ch-row-time \{ color: var\(--text-secondary\); \}/);
 assert.ok(samples.some(row=>row.role.endsWith('/surface-hover/quiet'))&&samples.some(row=>row.role.endsWith('/0.12/quiet')));assert.match(CSS,/\.ch-figure--legible \{ --chart-dim: \.9; --chart-loading: \.9; \}/);assert.match(CSS,/\.ch-figure--legible\.is-loading \{ --chart-dim: 1; \}/);assert.match(chart('T',[{label:'a',values:[1]}],[{label:'n'}]).text,/^<figure class="ch-figure ch-figure--legible"/);
 // Decorative hairlines, chart grids, brand marks and disabled controls do not establish a passing sample.
 assert.ok(!samples.some(row=>/hairline|chart-grid|disabled|brand-/.test(row.role)));
 // The quoted text marked in an original keeps its 1px focus-colour edge, now the library's own (decision 312): the tint alone
 // is about 1.3:1 against its ground.
 assert.equal(samples.filter(row=>row.role.includes('/source-hit/')).length,12);assert.match(DESIGN_CSS,/\.ch-source-quote mark, \.ch-source-mark \{[^}]*outline: 1px solid var\(--focus-ring\); scroll-margin-block: var\(--space-4\);/);
});
