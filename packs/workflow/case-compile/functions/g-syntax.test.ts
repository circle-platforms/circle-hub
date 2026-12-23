import { test } from 'node:test';
import assert from 'node:assert/strict';
import { encodeG, decodeG, GSyntaxError } from './generated/skills/runner-workbook/workbook-writer/g-syntax.ts';
import { assertEnglish } from '../testing/two-readers.ts';
const round = (args: string[], keywords: Record<string, string | number> = {}, options = {}) => {
  const expected = { args, keywords }; const cell = encodeG(expected, { keywordNames: Object.keys(keywords), ...options });
  const back = decodeG(cell, options); assert.deepEqual(back.args, args); assert.deepEqual({ ...back.keywords }, keywords); return cell;
};
test('empty cells, empty fragments and positional digits follow runner behavior', () => {
  assert.deepEqual(decodeG(null).args, ['None']); assert.deepEqual(decodeG('').args, ['None']);
  assert.deepEqual(decodeG('a,, ,b,').args, ['a', 'b']);
  const v = decodeG('007,k=001'); assert.deepEqual(v.args, ['007']); assert.deepEqual({ ...v.keywords }, { k: 1 });
  assert.equal(decodeG('k=１２').keywords.k, 12); assert.equal(decodeG('k=١٢').keywords.k, 12);
});
test('paired and nested opposite quotes and backslashes remain literal, and what the runner cannot read is not written', () => {
  assert.deepEqual(decodeG('"a,b",c').args, ['a,b', 'c']);
  assert.deepEqual(decodeG('"a\\"b",c').args, ['a\\"b', 'c']);
  for (const v of ['a,b', '"quoted"', "'quoted'", 'a\\b', 'a"b', "it's, so", 'a=b c=ok', 'a=b', '--x=1,2 --y', 'echo a=b', 'echo "a, b" \'c\'', 'ends\\']) round([v]);
  round(['a"b', 'k=v', "80 'end with \\'"], { label: 'x, "y"' });
  assert.throws(() => round(['x"y\'z']), { rule: 'mixed_quotes' }, 'a quote that is not closed ends the run of the whole workbook');
  assert.throws(() => round(['ends\\', 'more']), { rule: 'quoted_backslash' }, 'the backslash takes the comma behind it along');
});
test('Python whitespace stripping includes full-width spaces but excludes BOM', () => {
  assert.deepEqual(decodeG('\u3000 a \u3000,\u0085b\u001c').args, ['a', 'b']); round(['\ufeffx']);
});
test('an equals sign inside quotes is text, and keywords preserve strings versus integers', () => {
  const read = decodeG('"k=value",a b=c,k="v, w",中=1,empty=');
  assert.deepEqual([read.args, { ...read.keywords }], [['k=value', 'a b=c', '中=1'], { k: 'v, w', empty: '' }]);
  assert.deepEqual(decodeG('a b=c').args, ['a b=c']);
  round(['007'], { count: 7, label: 'x=ok', comma: 'a,b', empty: '' });
});
test('newline passthrough and explicitly folded methods are different behaviors', () => {
  const v = '\"a,b\"\n k=2'; round([v]);
  assert.deepEqual(decodeG(' a\n,b\r\n', { foldNewlines: true }).args, ['a', 'b']);
  assert.deepEqual(decodeG('a\nk=2').args, ['a\nk=2']); round(['k=2\nnext']);
});
test('literal assertions are unsplit and waiting accepts one ASCII duration', () => {
  round(['a,b\n"c"'], {}, { literalAssertion: true });
  round(['001'], {}, { wait: true }); assert.throws(() => round(['-1'], {}, { wait: true }));
});
for (const [name, args, keywords, options, rule] of [
  [
    "zero arguments",
    [],
    {},
    {},
    "empty_cell"
  ],
  [
    "empty positional",
    [
      ""
    ],
    {},
    {},
    "positional_text"
  ],
  [
    "edge whitespace",
    [
      " a"
    ],
    {},
    {},
    "positional_text"
  ],
  [
    "CR",
    [
      "a\rb"
    ],
    {},
    {},
    "positional_text"
  ],
  [
    "mixed quotes requiring wrapping",
    [
      "a,b\"c'd"
    ],
    {},
    {},
    "mixed_quotes"
  ],
  [
    "quoted trailing slash",
    [
      "a,b\\"
    ],
    {},
    {},
    "quoted_backslash"
  ],
  [
    "newline with another argument",
    [
      "a\nb",
      "c"
    ],
    {},
    {},
    "newline_single"
  ],
  [
    "folded newline",
    [
      "a\nb"
    ],
    {},
    {
      "foldNewlines": true
    },
    "newline_single"
  ],
  [
    "numeric text keyword",
    [],
    {
      "k": "007"
    },
    {},
    "keyword_numeric_text"
  ],
  [
    "unicode numeric text",
    [],
    {
      "k": "１２"
    },
    {},
    "keyword_numeric_text"
  ],
  [
    "negative keyword",
    [],
    {
      "k": -1
    },
    {},
    "keyword_integer"
  ],
  [
    "fraction keyword",
    [],
    {
      "k": 1.5
    },
    {},
    "keyword_integer"
  ],
  [
    "unknown keyword",
    [],
    {
      "k": "text"
    },
    {
      "keywordNames": []
    },
    "keyword_name"
  ],
  [
    "empty assertion",
    [
      ""
    ],
    {},
    {
      "literalAssertion": true
    },
    "assertion_literal"
  ]
] as const) test(`encoding refusal names the failing rule: ${name}`, () => assert.throws(() => encodeG({ args: [...args], keywords: { ...keywords } }, { keywordNames: Object.keys(keywords), ...options }), (e: unknown) => e instanceof GSyntaxError && e.rule === rule));
test('each refusal of column G says in English too what is wrong, for the model that wrote the call', () => {
  const write = (args: string[], keywords: Record<string, string | number> = {}, options = {}) => () => encodeG({ args, keywords }, { keywordNames: ['k'], ...options }), read = (cell: string, options = {}) => () => decodeG(cell, options);
  const refused: Array<[string, () => unknown]> = [
    ['integer_range', read('k=' + '9'.repeat(20))], ['repeated_keyword', read('k=1,k=2')], ['unicode_numeric', read('k=²')], ['unclosed_quote', read('"a,b')], ['unclosed_quote', write(['line "one\ntwo'])], ['wait_ascii', read('-1', { wait: true })],
    ['mixed_quotes', write(['x"y\'z'])], ['quoted_backslash', write(['ends\\', 'more'])], ['assertion_literal', write([''], {}, { literalAssertion: true })], ['empty_cell', write([])], ['positional_text', write([''])], ['newline_single', write(['a\nb', 'c'])],
    ['keyword_name', write([], { other: 'x' })], ['keyword_integer', write([], { k: -1 })], ['keyword_text', write([], { k: ' x' })], ['keyword_numeric_text', write([], { k: '12' })],
  ];
  for (const [rule, call] of refused) assert.throws(call, (error) => { assert.ok(error instanceof GSyntaxError); assert.equal(error.rule, rule); assert.match(error.message, new RegExp(`^G 写法 ${rule}：.*[\u4e00-\u9fff]`)); assertEnglish(error.english); return true; });
});
test('fixed-seed supported argument corpus roundtrips', () => {
  let seed = 173;
  const alphabet = 'abcXYZ09,=_- \\"';
  for (let i = 0; i < 500; i++) {
    let text = 'echo fixture '; for (let k = 0; k < 12; k++) { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; text += alphabet[seed % alphabet.length]; } text += 'z';
    round([text], { limit: i, label: `value${i}` });
  }
});

for(const [text,rule]of [['k='+ '9'.repeat(20),'integer_range'],['k=²','unicode_numeric'],['k=1,k=2','repeated_keyword'],['"a,b','unclosed_quote']] as const)test(`decoding names ${rule}`,()=>assert.throws(()=>decodeG(text),(error:unknown)=>error instanceof GSyntaxError&&error.rule===rule));
test('keyword text and a multi-line text have exact refusal rules',()=>{for(const [value,rule]of [[{args:[],keywords:{k:' x'}},'keyword_text'],[{args:['line "one\ntwo'],keywords:{}},'unclosed_quote']] as const)assert.throws(()=>encodeG({args:[...value.args],keywords:{...value.keywords}},{keywordNames:['k']}),(error:unknown)=>error instanceof GSyntaxError&&error.rule===rule);});
test('expanded deterministic corpus either roundtrips exactly or reports its codec rule',()=>{let seed=173;const alphabet=Array.from("abc09,=_- \\\"'\u3000\u0085\n");const known=new Set(['positional_text','unclosed_quote','newline_single','mixed_quotes','quoted_backslash','keyword_text','keyword_numeric_text','roundtrip']);for(let i=0;i<500;i++){let value='';for(let n=0;n<12;n++){seed=(Math.imul(seed,1664525)+1013904223)>>>0;value+=alphabet[seed%alphabet.length];}try{round([value],{label:i%2?'value'+i:value});}catch(error){assert.ok(error instanceof GSyntaxError);assert.ok(known.has(error.rule),error.rule);}}});
