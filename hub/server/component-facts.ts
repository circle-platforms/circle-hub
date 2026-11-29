// What the console's page of components and `circle-hub component list` both show of a hosted component besides its name: the address of
// its endpoint and the few facts it says of itself (HostedComponent.facts). The Hub shows them as given and bounded, so that a component
// can neither flood a page nor keep it waiting: a component that does not answer in time, or answers what is not a list of facts, is
// unknown, and a value it cannot read stays unknown. This module names no component.
import type { HostedComponent, HostedComponentFact } from '../ports.ts';
import type { Principal } from '../records/api.ts';
import { componentEndpointPath } from './component-path.ts';

/** At most this many facts of one component are shown; the rest are left out. */
export const MAX_FACTS = 12;
/** A label is at most this many characters, a text value at most MAX_TEXT; what is longer ends in an ellipsis. */
export const MAX_LABEL = 40;
export const MAX_TEXT = 200;
/** How long the Hub waits for the facts of one component. */
export const FACTS_WAIT_MS = 5000;

/** The address of a component's endpoint on an origin: the one a member's Circle is given when it connects the Hub there (the discovery document lists the same). */
export const endpointOn = (origin: string, id: string): string => origin.toLowerCase() + componentEndpointPath(id);

/** Waits for `promise` at most `wait` milliseconds: after that it rejects, and what the promise gives later is nobody's. */
export async function within<T>(promise: Promise<T>, wait: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([promise, new Promise<never>((_resolve, reject) => { timer = setTimeout(() => reject(new Error('no answer in time')), wait); })]);
  } finally {
    clearTimeout(timer);
  }
}

const clip = (text: string, most: number): string => {
  const characters = [...text];
  return characters.length <= most ? text : `${characters.slice(0, most).join('')}…`;
};

/** One fact as shown: a label, and a number, a text or null (unknown); anything that is not that is left out, or unknown for its value. */
function shaped(fact: unknown): HostedComponentFact[] {
  if (typeof fact !== 'object' || fact === null) return [];
  const { label, value } = fact as { label?: unknown; value?: unknown };
  if (typeof label !== 'string' || label.trim() === '') return [];
  const shown = typeof value === 'number' ? (Number.isFinite(value) ? value : null) : typeof value === 'string' ? clip(value, MAX_TEXT) : null;
  return [{ label: clip(label.trim(), MAX_LABEL), value: shown }];
}

/**
 * The facts a component says of itself for `caller`, the administrator who is looking: undefined when it says none (it has no such
 * part), null when they are unknown (it did not answer in time, rejected, or answered what is not a list), else the list as shown.
 * What went wrong is written to `log` by the error's name only, never by what it said.
 */
export async function readFacts(component: HostedComponent, caller: Principal, log: (line: string) => void, wait = FACTS_WAIT_MS): Promise<readonly HostedComponentFact[] | null | undefined> {
  if (typeof component.facts !== 'function') return undefined;
  try {
    const given: unknown = await within(Promise.resolve().then(() => component.facts!(caller)), wait);
    if (!Array.isArray(given)) throw new TypeError('not a list');
    return given.slice(0, MAX_FACTS).flatMap(shaped);
  } catch (error) {
    log(`组件「${component.id}」没有给出自己的几项数字：${error instanceof Error ? error.name : 'Error'}`);
    return null;
  }
}
