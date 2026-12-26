import assert from 'node:assert/strict';
import {test} from 'node:test';
import {frozenSlots} from '../testing/frozen-run.ts';
import {fieldHomes,counterparts,unknownFieldNote} from './field-homes.ts';
import {PLAN_DATA} from './refusal-form.ts';
import {assertEnglish} from '../testing/english.ts';
import {BASE_IR_SCHEMA} from './plan-ir.ts';

const schema=()=>frozenSlots().schema;

test('every property name lists the places the schema declares it, as pointers into the plan file', () => {
  const homes=fieldHomes(schema());
  assert.deepEqual(homes.get('precondition_source'),[PLAN_DATA+'/steps/<n>/precondition_source']);
  assert.deepEqual(homes.get('bucket'),[PLAN_DATA+'/bucket']);
  assert.ok((homes.get('quote')??[]).length>=3,'a name declared at several places lists every one: '+JSON.stringify(homes.get('quote')));
  assert.equal(homes.get('no_such_field'),undefined);
});

test('a place is listed once however many branches of a union declare the name', () => {
  const homes=fieldHomes(schema()),places=homes.get('author_step_refs')??[];
  assert.equal(new Set(places).size,places.length,JSON.stringify(places));
});

test('the counterparts name places that the plan as it is sent has, or a draft for a field that only a draft has', () => {
  const sent=fieldHomes(schema()),draft=fieldHomes(BASE_IR_SCHEMA,'');
  assert.ok(counterparts().length>=1);
  for(const row of counterparts()){
    const [homes,data]=sent.has(row.field)?[sent,PLAN_DATA]:[draft,''],last=row.instead.split('/').pop()!;
    assert.ok((homes.get(row.field)??[]).includes(data+row.declared_at),`${row.field} is declared at ${row.declared_at}`);
    assert.ok((homes.get(last)??[]).includes(data+row.instead),`${row.instead} is a place of the schema`);
    assertEnglish(row.says,row.field);
  }
});

// The self-check of a plan alone gives this note (functions/slot-record.ts), so its sentences are English.
test('the note of an unknown field lists the allowed fields and the places, and says nothing it cannot support', () => {
  const homes=fieldHomes(schema());
  const note=unknownFieldNote({homes,keys:['precondition_source'],allowed:['id','kind','call']});
  assert.deepEqual(note.allowed,['id','kind','call']);
  assert.ok(note.also.some(line=>line.includes(PLAN_DATA+'/steps/<n>/precondition_source')),JSON.stringify(note));
  assert.ok(note.also.some(line=>line.includes('block_context.preconditions')),JSON.stringify(note));
  assert.ok(note.next.startsWith('remove precondition_source here')&&note.next.endsWith(PLAN_DATA+'/block_context/preconditions'),note.next);
  for(const line of [...note.also,note.next])assertEnglish(line);
  const plain=unknownFieldNote({homes,keys:['nothing_like_it'],allowed:['id']});
  assert.deepEqual(plain.also,[]);assert.match(plain.next,/^remove nothing_like_it, or use one of the allowed fields$/);
  const placed=unknownFieldNote({homes,keys:['bucket'],allowed:['id']});
  assert.ok(placed.also.some(line=>line.includes(PLAN_DATA+'/bucket')),JSON.stringify(placed));assertEnglish(placed.next);assert.ok(!placed.also.some(line=>line.includes('block_context')),'no counterpart row, no counterpart sentence');
});

test('a file beside the call of a block is told to go into the call, where a draft has it; where there is no call it is only unknown', () => {
  const homes=fieldHomes(schema());assert.equal(homes.get('file'),undefined,'the lowered plan has no such field');
  const note=unknownFieldNote({homes,keys:['file'],allowed:['id','kind','call']});
  assert.equal(note.also.length,1);assertEnglish(note.also[0]);assert.ok(note.also[0]!.includes('inside call'),note.also[0]);
  assert.equal(note.next,'remove file here; put it into call of the same block');
  const two=unknownFieldNote({homes,keys:['file','precondition_source'],allowed:['call']});assertEnglish(two.next);assert.ok(two.next.startsWith('remove file, precondition_source here; put file into call')&&two.next.includes('what precondition_source says'),two.next);
  assert.deepEqual(unknownFieldNote({homes,keys:['file'],allowed:['id']}).also,[]);
});
