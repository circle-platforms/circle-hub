// One unit style for byte counts across the console, the exact count kept in the tooltip (issue 244).
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {exactSize} from './knowledge-display.ts';
import {read,textOf} from './testing-read.ts';

// What a reader sees and the tooltip it is given (#440: the markup around them is the design library's).
const shown=(bytes:number)=>{const [outer]=read(exactSize(bytes));return [outer?.text,outer?.attrs.title];};

test('a byte count shows in the console unit style with its exact count in the tooltip, never as a bare number or a second unit word',()=>{
 assert.deepEqual(shown(164),['164 B','164 字节']);
 assert.deepEqual(shown(0),['0 B','0 字节']);
 // Larger counts keep the 1024-based units of the rest of the console and the exact count in the tooltip.
 assert.deepEqual(shown(1536),['1.5 KB','1,536 字节']);
 assert.deepEqual(shown(1048576),['1.0 MB','1,048,576 字节']);
 assert.ok(!String(exactSize(164)).includes('164 字节</span>'),'the visible text carries the unit style, not the long unit word');
});

test('an unreadable count says it is unknown, not a size',()=>{
 assert.equal(textOf(exactSize(-1)),'未知');assert.equal(textOf(exactSize(Number.NaN)),'未知');
});
