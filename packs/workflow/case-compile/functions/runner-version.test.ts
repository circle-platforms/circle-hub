import assert from 'node:assert/strict';
import { test } from 'node:test';
import { coreModel } from '../testing/workbook-model.ts';
import { fixture, session } from '../testing/managed.ts';
import { generateWorkbook } from './generate.ts';
import { readWorkbook } from './workbook.ts';
import { PROTOCOL, validCertification, type Certification } from './runner-version.ts';

function v2() {
  const { recipe } = fixture();
  const first = '20260101-1';
  const cert: Certification = {
    protocol: PROTOCOL, runners: { '20260101-10': '7'.repeat(64) }, interface_sha256: recipe.contract.pinned.identity, minimum: first, recovery: '20260101-2',
    methods: [{
      object: session.object, method: session.method, minimum: first,
      parameters: { line: first, context: first }, contexts: { [session.id]: '20260101-9' },
      observations: [{ id: 'length@1', resource: 'document', minimum: '20260101-10', equals: { bytes: 18 } }],
    }],
  };
  recipe.profile.certification = cert;
  const quote = recipe.slots.expects[0].quote;
  recipe.fields.expected_nodes = [quote];
  recipe.fields.bed_services = [{name:'document',host:'server',ip:'192.0.2.12',port:80,application:'http'}];
  recipe.slots.expects = [];
  recipe.slots.steps = [recipe.slots.steps[0]];
  recipe.slots.execution_requirements = [{ after: 1, expectation: quote.reference, criterion: 'length@1' }];
  return { recipe, cert };
}

test('the independent reader checks every declaration and the greatest certified revision without adding checkpoint rows', () => {
  const { recipe, cert } = v2();
  assert.ok(validCertification(cert, recipe.contract));
  const bytes = generateWorkbook(recipe);
  const model = coreModel(bytes);
  const read = readWorkbook(model,recipe);
  assert.ok(read.ok, JSON.stringify(read));
  assert.equal(read.executions.length, 1);
  const marker = model.sheets[0].rows[0].cells;
  assert.equal(marker.find(c => c.reference === 'H1')?.text, '20260101-10');
  assert.equal(model.sheets[1].name,'执行要求');
  for (const change of ['lower','hidden','formula','omitted','unbound','duplicate']) {
    const m = structuredClone(model), sheet = m.sheets[1];
    if (change === 'lower') m.sheets[0].rows[0].cells.find(c => c.reference === 'H1')!.text = '20260101-9';
    if (change === 'hidden') sheet.state = 'hidden';
    if (change === 'formula') sheet.rows[1].cells[0].formula = true;
    if (change === 'omitted') m.sheets.pop();
    if (change === 'unbound') sheet.rows[1].cells[1].text = '999';
    if (change === 'duplicate') sheet.rows.push(sheet.rows[1]);
    assert.equal(readWorkbook(m,recipe).ok,false,change);
  }
  assert.deepEqual(bytes,generateWorkbook(recipe));
});

test('an unspecified parameter floor or an uncovered expectation cannot be lowered', () => {
  const { recipe, cert } = v2();
  assert.equal(validCertification({...cert,recovery:'20260230-1'},recipe.contract),false);
  assert.equal(validCertification({...cert,interface_sha256:'0'.repeat(64)},recipe.contract),false);
  delete cert.methods[0].parameters.line;
  assert.throws(() => generateWorkbook(recipe));
  cert.methods[0].parameters.line = cert.minimum;
  (recipe.fields.expected_nodes as unknown[]).push({reference:'other',text:'another outcome'});
  assert.throws(() => generateWorkbook(recipe));
});

test('a registered file and the original explicit assertion cannot be replaced by a length claim', () => {
  const { recipe } = v2();
  const services = recipe.fields.bed_services as Record<string,unknown>[];
  services[0].file = {bytes:18,sha256:'f'.repeat(64)};
  assert.throws(()=>generateWorkbook(recipe));
  delete services[0].file;
  const [node] = recipe.fields.expected_nodes as Record<string,unknown>[];
  node.declaration = {op:'not_found',literal:'literal'};
  assert.throws(()=>generateWorkbook(recipe));
});
