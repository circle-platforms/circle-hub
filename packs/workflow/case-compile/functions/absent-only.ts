// The checks of a plan that a text is absent, where nothing in the plan shows that the output could have had it. A log that is off passes them too. No plan is refused for one: the check of the
// plan lists them, and the report says how many cases have them.
import { canonicalJson } from './canonical-json.ts';
import type { PlanSlots } from './slots.ts';

export interface AbsentOnly { step: number; object: string; command: string; text: string }
/** Not among them: a check beside one that finds something in the same output, and one of a text that the same command finds on the same object at another place of the plan, before it was removed or once it was there. */
export function absentOnly({ steps, expects }: Pick<PlanSlots, 'steps' | 'expects'>): AbsentOnly[] {
  const finds = expects.filter((one) => (one.operator ?? one.op) !== 'not_found'), asks = (after: number): string => { const step = steps[after - 1]; return step === undefined ? '' : canonicalJson([step.object, step.method, step.args, step.keywords]); };
  return expects.flatMap((one) => {
    const step = steps[one.after - 1];
    if ((one.operator ?? one.op) !== 'not_found' || step === undefined || finds.some((other) => other.after === one.after || other.text === one.text && asks(other.after) === asks(one.after))) return [];
    return [{ step: one.after, object: step.object, command: String(step.args[0] ?? ''), text: String(one.text ?? '') }];
  });
}
