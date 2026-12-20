// Runs on the executor. The session provider holds the account mapping and never returns a credential.
import { createHash } from 'node:crypto';
import { ExecutionReceipt, ExecutionRequirement } from '../../../../contracts/src/execution-context.ts';

type ReceiptRow = ExecutionReceipt['rows'][number];
type Observation = ReceiptRow['before'];
type BoundCommand = { template: string; rendered: string; input?: ReceiptRow['input'] };
interface Session {
  observe(): Promise<Observation>;
  enter(): Promise<void>;
  execute(command: string, options?: { timeout: number }): Promise<{
    identity: Observation; executed_sha256: string; timeout?: number; channel?: string; observations?: ReceiptRow['observations'];
  }>;
  restore(): Promise<void>;
  close(): Promise<void>;
}
export interface ContextProvider {
  // Open an exclusive handle to this object; resolve the administrator's mapping locally.
  runner?: ExecutionReceipt['runner'];
  open(object: string, method: string, context: string): Promise<Session>;
}

const digest = (text: string) => createHash('sha256').update(text, 'utf8').digest('hex');
const same = (a: Observation, b: Observation) => a.identity === b.identity && a.segment === b.segment;

/** The runner supplies a resolver bound to its independently read workbook and private register file.
 * Invalid input or incomplete restoration aborts the handle. No partial receipt is returned. */
export function managedExecution(
  provider: ContextProvider, binding: Pick<ExecutionReceipt, 'request_id' | 'sha256' | 'item'>,
  requirements: readonly ExecutionRequirement[], resolve: (physicalRow: number) => BoundCommand | null,
) {
  const steps = requirements.map(row => ExecutionRequirement.parse(row));
  const observed = ExecutionReceipt.shape.rows.element.shape;
  const ordered = steps.every((step, i) => !i || steps[i - 1].row < step.row);
  const receipt = ExecutionReceipt.pick({ request_id:true, sha256:true, item:true }).parse(binding);
  const runner = provider.runner && structuredClone(provider.runner);
  const rows: ReceiptRow[] = [];
  let active = false, aborted = false;
  return {
    async run(row: number): Promise<boolean> {
      const step = steps[rows.length];
      if (!ordered || active || aborted || !step || row !== step.row || (rows.at(-1)?.row ?? 0) >= row) return false;
      active = true;
      try {
        if (step.runtime && (!runner || runner.interface_sha256 !== step.runtime.interface_sha256 ||
            step.runtime.runners[runner.version] !== runner.source_sha256)) return false;
        const bound = resolve(row);
        if (!bound || digest(bound.template) !== step.command_sha256 ||
            (step.input_register === undefined ? (bound.input || bound.template !== bound.rendered) :
             (!bound.input || bound.input.register !== step.input_register || bound.input.source_row >= row ||
              bound.input.selected_sha256 !== bound.input.consumed_sha256 || bound.template === bound.rendered))) return false;
        if (bound.input && !observed.input.safeParse(bound.input).success) return false;
        const session = await provider.open(step.object, step.method, step.context);
        try {
          const before = observed.before.parse(await session.observe());
          let entered: Observation, restored: Observation, result: Awaited<ReturnType<Session['execute']>>;
          try {
            await session.enter();
            entered = observed.entered.parse(await session.observe());
            if (!same(entered, step)) return false;
            result = structuredClone(await session.execute(bound.rendered, step.timeout ? { timeout: step.timeout } : undefined));
          } finally {
            await session.restore();
            restored = observed.restored.parse(await session.observe());
          }
          if (result.channel !== step.channel || result.timeout !== step.timeout || !same(result.identity, step) || result.executed_sha256 !== digest(bound.rendered) || !same(restored, before)) return false;
          rows.push(ExecutionReceipt.shape.rows.element.parse({
            row, object: step.object, method: step.method, context: step.context, command_sha256: step.command_sha256,
            ...(result.channel ? { channel: result.channel } : {}), ...(result.timeout ? { timeout: result.timeout } : {}),
            ...(result.observations ? { observations: result.observations } : {}),
            executed_sha256: result.executed_sha256, before, entered, executing: result.identity, restored, input: bound.input,
          }));
        } finally {
          await session.close();
        }
        active = false;
        return true;
      } catch {
        // A provider failure can include secrets. Never expose its error as an observation.
        return false;
      } finally {
        if (active) aborted = true;
      }
    },
    receipt(): ExecutionReceipt | null {
      if (active || aborted || !steps.length || rows.length !== steps.length) return null;
      return ExecutionReceipt.parse({ ...receipt, ...(runner ? {runner} : {}), rows });
    },
  };
}
