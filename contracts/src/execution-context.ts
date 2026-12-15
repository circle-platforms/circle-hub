import { z } from 'zod';
import { Sha256 } from './common.ts';

// Public identifiers only. An executor owns the identity-to-credential mapping.
const name = z.string().min(1).max(256).refine(s => s.trim() === s && !/\p{Cc}/u.test(s));
export const ExecutionIdentity = z.strictObject({ segment: name, identity: name });
export type ExecutionIdentity = z.infer<typeof ExecutionIdentity>;
export const ExecutionRequirement = ExecutionIdentity.extend({
  row: z.number().int().positive(), object: name, method: name, context: name,
  command_sha256: Sha256, input_register: name.optional(),
});
export type ExecutionRequirement = z.infer<typeof ExecutionRequirement>;

const observation = z.strictObject({ segment: name.nullable(), identity: name });
export const ExecutionReceipt = z.strictObject({
  request_id: name, sha256: Sha256, item: name,
  rows: z.array(z.strictObject({
    row: z.number().int().positive(), object: name, method: name, context: name,
    before: observation, entered: ExecutionIdentity, executing: ExecutionIdentity, restored: observation,
    command_sha256: Sha256, executed_sha256: Sha256,
    input: z.strictObject({
      register: name, source_row: z.number().int().positive(),
      source_sha256: Sha256, selected_sha256: Sha256, consumed_sha256: Sha256,
    }).optional(),
  })).nonempty(),
});
export type ExecutionReceipt = z.infer<typeof ExecutionReceipt>;
