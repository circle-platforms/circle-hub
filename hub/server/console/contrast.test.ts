import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import {test} from 'node:test';
import {auditContrast,contrast,composite} from './contrast.ts';
import {CSS} from './style.ts';
import {css as DESIGN_CSS} from 'circle-design/console-css';

test('both token themes pass text, control, selected-row, badge and chart contrast on their actual surfaces',()=>{
 assert.equal(contrast([0,0,0,1],[1,1,1,1]),21);assert.deepEqual(composite([1,1,1,.5],[0,0,0,1]),[.5,.5,.5,1]);
 const samples=auditContrast(JSON.parse(readFileSync(createRequire(import.meta.url).resolve('circle-design/tokens.json'),'utf8')));
 const failures=samples.filter(row=>row.ratio<row.required);assert.deepEqual(failures,[],JSON.stringify(failures,null,2));
 assert.ok(samples.length>250);assert.match(CSS,/PR #135/);assert.match(CSS,/\.ch-row-meta[\s\S]+color:var\(--text-secondary\)/);assert.match(CSS,/aria-pressed="true"[\s\S]+var\(--focus-ring\)/);assert.match(CSS,/\.ch-bars\.is-dim \.ch-bars-col:not\(\.is-hot\),\.ch-figure-svg\.is-dim \.ch-figure-span:not\(\.is-hot\)\{opacity:\.9\}/);
 // Decorative hairlines, chart grids, brand marks and disabled controls do not establish a passing sample.
 assert.ok(!samples.some(row=>/hairline|chart-grid|disabled|brand-/.test(row.role)));
 assert.equal(samples.filter(row=>row.role.includes('/source-hit/')).length,12);assert.match(CSS,/\.hub-source-hit\{color:var\(--text-primary\);background:var\(--surface-pressed\);outline:1px solid var\(--focus-ring\)/);
});
