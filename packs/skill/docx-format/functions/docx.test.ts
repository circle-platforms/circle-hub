import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { SkillDeclaration } from '../../../../contracts/src/pack.ts';
import { zipSync, strToU8 } from 'fflate';
import { docxParser } from './docx.ts';
import { ParseLimitError, ParseSyntaxError } from './format.ts';
import parseWire, { locate as locateWire } from './parse.ts';

const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';

function docx(body: string, options: { styles?: string; prefix?: string; extra?: Record<string, Uint8Array>; stored?: boolean } = {}): Uint8Array {
  const prefix = options.prefix ?? 'w';
  const files: Record<string, Uint8Array> = {
    '[Content_Types].xml': strToU8('<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>'),
    '_rels/.rels': strToU8(`<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${REL}/officeDocument" Target="word/document.xml"/></Relationships>`),
    'word/document.xml': strToU8(`<?xml version="1.0" encoding="UTF-8"?><${prefix}:document xmlns:${prefix}="${W}"><${prefix}:body>${body}</${prefix}:body></${prefix}:document>`),
    ...options.extra,
  };
  if (options.styles !== undefined) {
    files['word/_rels/document.xml.rels'] = strToU8(`<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${REL}/styles" Target="styles.xml"/></Relationships>`);
    files['word/styles.xml'] = strToU8(`<?xml version="1.0" encoding="UTF-8"?><w:styles xmlns:w="${W}">${options.styles}</w:styles>`);
  }
  return zipSync(files, options.stored ? { level: 0 } : {});
}

const p = (text: string, pPr = ''): string => `<w:p>${pPr}<w:r><w:t xml:space="preserve">${text}</w:t></w:r></w:p>`;

test('docx@1 reads body paragraphs, table cells and inserted revisions in document order', () => {
  const styles = '<w:style w:type="paragraph" w:styleId="H1"><w:name w:val="heading 1"/></w:style>'
    + '<w:style w:type="paragraph" w:styleId="Chapter"><w:name w:val="Chapter"/><w:pPr><w:outlineLvl w:val="1"/></w:pPr></w:style>'
    + '<w:style w:type="paragraph" w:styleId="ChapterX"><w:name w:val="ChapterX"/><w:basedOn w:val="Chapter"/></w:style>';
  const body = p('概述', '<w:pPr><w:pStyle w:val="H1"/></w:pPr>')
    + p('', '')
    + '<w:p><w:r><w:t>甲</w:t><w:tab/><w:t>乙</w:t><w:br/><w:t>丙</w:t></w:r><w:ins><w:r><w:t>新增</w:t></w:r></w:ins><w:del><w:r><w:delText>删除</w:delText></w:r></w:del></w:p>'
    + '<w:p><w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText> PAGE </w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r><w:r><w:t>7</w:t></w:r><w:r><w:fldChar w:fldCharType="end"/></w:r></w:p>'
    + p('规格', '<w:pPr><w:pStyle w:val="ChapterX"/></w:pPr>')
    + '<w:tbl><w:tr><w:tc>' + p('参数') + '</w:tc><w:tc>' + p('取值') + '</w:tc></w:tr><w:tr><w:tc>' + p('port') + '</w:tc><w:tc><w:sdt><w:sdtContent>' + p('443') + '</w:sdtContent></w:sdt></w:tc></w:tr></w:tbl>'
    + '<w:p><w:hyperlink><w:r><w:t>链接</w:t></w:r></w:hyperlink></w:p>';
  const document = docxParser.parse(docx(body, { styles }));
  assert.deepEqual(document.model.paragraphs.map((row) => row.text), ['概述', '甲\t乙\n丙新增', '7', '规格', '参数', '取值', 'port', '443', '链接']);
  assert.deepEqual(document.model.paragraphs.map((row) => row.heading), [1, null, null, 2, null, null, null, null, null]);
  assert.deepEqual(document.listSelectors(''), ['p/1', 'p/2', 'p/3', 'p/4', 'p/5', 'p/6', 'p/7', 'p/8', 'p/9']);
  assert.deepEqual(document.locate('p/8'), { selector: 'p/8', text: '443', byteRange: null, data: { style: null, heading: null, table: { table: 1, row: 2, cell: 2 } } });
  assert.equal(document.locate('p/10'), null);
  assert.equal(document.locate('p/01'), null);
  assert.equal(document.locate('q/1'), null);
  assert.deepEqual(document.summary(), { paragraphs: 9, headings: 2, tables: 1, styles: true });
});

test('docx@1 resolves the WordprocessingML namespace by URI, not by prefix', () => {
  const body = '<x:p><x:r><x:t>任意前缀</x:t></x:r></x:p>';
  assert.deepEqual(docxParser.parse(docx(body, { prefix: 'x' })).model.paragraphs.map((row) => row.text), ['任意前缀']);
});

test('docx@1 leaves media members compressed and unread', () => {
  // Ten MiB of zeros deflate far beyond the ratio cap; inflating it would refuse the document.
  const media = zipSync({ 'big.bin': new Uint8Array(10 * 1024 * 1024) }, { level: 9 });
  const document = docxParser.parse(docx(p('正文'), { extra: { 'word/media/image1.png': media, 'word/media/zeros.bin': new Uint8Array(10 * 1024 * 1024) } }));
  assert.deepEqual(document.model.paragraphs.map((row) => row.text), ['正文']);
});

test('docx@1 reads a package above the 16 MiB it was first limited to, and refuses one above its size limit', () => {
  const media = (mib: number) => ({ 'word/media/image1.bin': new Uint8Array(mib * 1024 * 1024).map((_, at) => (at * 7) % 251) });
  const large = docx(p('正文'), { extra: media(20), stored: true });
  assert.ok(large.length > 16 * 1024 * 1024);
  assert.deepEqual(docxParser.parse(large).model.paragraphs.map((row) => row.text), ['正文']);
  const larger = docx(p('正文'), { extra: media(65), stored: true });
  assert.ok(larger.length > docxParser.limits.maxBytes);
  assert.throws(() => docxParser.parse(larger), ParseLimitError);
});

test('docx@1 refuses bytes that are not a WordprocessingML package', () => {
  assert.throws(() => docxParser.parse(strToU8('%PDF-1.7')), ParseSyntaxError);
  const noMain = zipSync({ '_rels/.rels': strToU8('<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"/>') });
  assert.throws(() => docxParser.parse(noMain), /officeDocument/);
});

test('skill.json is a skill@1 declaration that names the parser, its media types and its limits', () => {
  const declaration = SkillDeclaration.parse(JSON.parse(readFileSync(new URL('../skill.json', import.meta.url), 'utf8')));
  assert.deepEqual(declaration.parsers.map((row) => [row.parser, row.media_types, row.limits]), [[`${docxParser.id}@${docxParser.version}`, [...docxParser.mediaTypes], { ...docxParser.limits }]]);
});

test('the sandbox wire returns paragraphs as fragments and locates them on demand', () => {
  const bytes = Buffer.from(docx(p('第一段') + p('第二段'))).toString('base64');
  const parsed = parseWire({ bytes }) as { document: { parser: string; selectors: string[]; fragments: Array<{ selector: string; text: string }> } };
  assert.equal(parsed.document.parser, 'docx@1');
  assert.deepEqual(parsed.document.selectors, ['p/1', 'p/2']);
  assert.deepEqual(parsed.document.fragments.map((row) => row.text), ['第一段', '第二段']);
  const located = locateWire({ bytes, selectors: ['p/2', 'p/3', 'doc'] }) as { fragments: Array<{ selector: string; text: string }> };
  assert.deepEqual(located.fragments.map((row) => [row.selector, row.text]), [['p/2', '第二段'], ['doc', '第一段\n第二段']]);
  assert.ok(!parsed.document.selectors.includes('doc'), 'the whole text is located on demand, not listed');
  const refused = parseWire({ bytes: Buffer.from('not a zip').toString('base64') }) as { error: { name: string } };
  assert.equal(refused.error.name, 'ParseSyntaxError');
});
