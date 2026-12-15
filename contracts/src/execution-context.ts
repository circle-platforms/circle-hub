import { z } from 'zod';
import { VerdictSchema } from '../generated/vocabulary.ts';
import { Sha256 } from './common.ts';
import { CatalogParamType } from './tables.ts';

// Public identifiers only. An executor owns the identity-to-credential mapping.
const name = z.string().min(1).max(256).refine(s => s.trim() === s && !/\p{Cc}/u.test(s));
export const ExecutionIdentity = z.strictObject({ segment: name.nullable(), identity: name });
export type ExecutionIdentity = z.infer<typeof ExecutionIdentity>;
const rowNumber = z.number().int().positive();
const fact = z.union([z.number().int(), z.boolean(), Sha256]);
const facts = z.record(name, fact).refine(v => Object.keys(v).length > 0);
const interval = z.strictObject({
  minimum:z.number().int(),maximum:z.number().int(),valid_minimum:z.number().int(),valid_maximum:z.number().int(),
}).refine(v=>v.valid_minimum <= v.minimum && v.minimum <= v.maximum && v.maximum <= v.valid_maximum);
const selection = z.strictObject({
  source_row: rowNumber, selector_row: rowNumber, template: z.string().min(1),
  separator: z.string(), columns: rowNumber, column: rowNumber, header: z.boolean(), key_value: z.boolean(),
  address_family: CatalogParamType.extract(['ipv4', 'ipv6']).optional(),
  row: rowNumber.optional(), where: z.array(z.strictObject({ column: rowNumber, value: z.string() })).nonempty().optional(),
});
export const ExecutionRequirement = ExecutionIdentity.extend({
  row: z.number().int().positive(), object: name, method: name, context: name,
  command_sha256: Sha256, input_register: name.optional(), selection: selection.optional(),
  timeout: rowNumber.optional(), channel: name.optional(),
  runtime: z.strictObject({ initialization_sha256: Sha256.optional(), minimum: name, interface_sha256: Sha256, runners: z.record(name,Sha256) }).optional(),
  observations: z.array(z.strictObject({
    id:name, resource:name.optional(), equals:facts,
    ranges:z.record(name,interval).optional(), reject_when:z.record(name,z.boolean()).optional(),
  })).nonempty().optional(),
});
export type ExecutionRequirement = z.infer<typeof ExecutionRequirement>;

const observation = z.strictObject({ segment: name.nullable(), identity: name });
export const ExecutionReceipt = z.strictObject({
  request_id: name, sha256: Sha256, item: name,
  runner: z.strictObject({ initialization_sha256: Sha256.optional(), task_id: name, version: name, interface_sha256: Sha256, source_sha256: Sha256 }).optional(),
  rows: z.array(z.strictObject({
    row: z.number().int().positive(), object: name, method: name, context: name,
    before: observation, entered: ExecutionIdentity, executing: ExecutionIdentity, restored: observation,
    command_sha256: Sha256, executed_sha256: Sha256,
    timeout: rowNumber.optional(), channel: name.optional(),
    observations: z.array(z.strictObject({
      id: name, resource: name.optional(), complete: z.boolean(), facts,
    })).nonempty().optional(),
    input: z.strictObject({
      register: name, source_row: z.number().int().positive(),
      source_sha256: Sha256, selected_sha256: Sha256, consumed_sha256: Sha256,
    }).optional(),
  })).nonempty(),
});
export type ExecutionReceipt = z.infer<typeof ExecutionReceipt>;

export const ExecutionRuntime = z.strictObject({
  protocol: name, minimum: name, interface_sha256: Sha256, runners: z.record(name,Sha256),
  initialization_sha256: Sha256.optional(),
  bindings: z.array(Sha256).nonempty().optional(),
  services: z.array(z.strictObject({
    name, binding_sha256: Sha256, authenticated: z.boolean(),
    file: z.strictObject({bytes:z.number().int().nonnegative(),sha256:Sha256}).optional(),
  })),
});
export type ExecutionRuntime = z.infer<typeof ExecutionRuntime>;

// A checked prefix describes activity. It is never a terminal workbook receipt.
export const ExecutionProgress = z.strictObject({
  task_id: name, request_id: name, sha256: Sha256,
  rows: z.array(z.strictObject({
    row: rowNumber, item: name, command_sha256: Sha256, started_sha256: Sha256,
    sent_sha256: Sha256.optional(), executed_sha256: Sha256.optional(), restored_sha256: Sha256.optional(),
  })).nonempty(),
});
export const ExecutionCheck = z.strictObject({
  checked: z.boolean(), source: z.string().regex(/^src:[a-f0-9]{64}$/),
  observed: VerdictSchema.optional(), progress: z.array(ExecutionProgress.shape.rows.element).optional(),
});
export type ExecutionCheck = z.infer<typeof ExecutionCheck>;
