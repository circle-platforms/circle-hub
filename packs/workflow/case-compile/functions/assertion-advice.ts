// Every assertion of a plan decides the verdict of its case. Writers add checks of their own setup under the author's expectation, and three
// cases of one round failed on such a check while the expectation itself had been met.
import type { PlanExpect } from './slots.ts';

/** More assertions than this for one expectation usually hold checks of the setup among them. */
const PER_EXPECTATION = 3;

export function assertionAdvice(expects: readonly PlanExpect[]): string[] {
  const byExpectation = new Map<string, PlanExpect[]>();
  for (const expect of expects) {
    const key = expect.expectation ?? JSON.stringify([expect.quote.reference, expect.quote.text]);
    byExpectation.set(key, [...(byExpectation.get(key) ?? []), expect]);
  }
  return [...byExpectation.values()].filter((rows) => rows.length > PER_EXPECTATION).map((rows) => {
    const texts = rows.map((row) => JSON.stringify(row.text.length > 40 ? row.text.slice(0, 40) + '…' : row.text)).join(', ');
    return `${rows.length} assertions stand for the one expectation ${JSON.stringify(rows[0]!.quote.text.slice(0, 80))}: ${texts}. Each decides the verdict. Keep those that show this expectation, and turn a check of your own setup into a step without an assertion; its output stays in the log.`;
  });
}
