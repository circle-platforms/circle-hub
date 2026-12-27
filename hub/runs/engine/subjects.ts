// Pure subject construction shared only inside one evaluation of one locked workflow version.
import { createHash } from 'node:crypto';
import { isExhaustedFunctionFailure, type PackFunctionTarget } from '../../rules/api.ts';

export class SubjectCopyError extends Error {
  constructor(cause: unknown) { super('Hub 无法复制被判对象数据', { cause }); this.name = 'SubjectCopyError'; }
}

/** `input` gives a copy of the input as it stands when it is called; a build that does not need the input spares the copy. */
type Build = (target: PackFunctionTarget, input: () => unknown, key: string) => Promise<unknown>;

export function subjectKey(target: PackFunctionTarget, digest: string): string {
  return createHash('sha256').update(JSON.stringify([target.packDir, target.module, target.export ?? 'default', digest])).digest('hex');
}

/** The digest of exactly the JSON the isolated function receives, including item identity and the run context. */
const wireDigest = (input: unknown): string => createHash('sha256').update(JSON.stringify(input)).digest('hex');

/** Create for one evaluation's run subject or one item, never across submissions. Checks still run independently. */
export function createSubjectBuilder(build: Build, digestOf: (input: unknown) => string = wireDigest): (target: PackFunctionTarget, input: unknown) => Promise<unknown> {
  const pending = new Map<string, { build: Promise<unknown>; json?: string }>();
  return async (target, input) => {
    // Non-JSON inputs keep the sandbox's existing refusal instead of inventing a cache error.
    let key: string;
    try { key = subjectKey(target, digestOf(input)); } catch { return build(target, () => input, ''); }
    let task = pending.get(key);
    if (task === undefined) {
      const copy = (): unknown => { try { return JSON.parse(JSON.stringify(input)); } catch (error) { throw new SubjectCopyError(error); } };
      task = { build: build(target, copy, key) };
      pending.set(key, task);
    }
    let output: unknown;
    try { output = await task.build; }
    catch (error) {
      // An exhausted transient build is shared; other failed builds are evicted. Copy failures keep its successful value/text.
      if (!isExhaustedFunctionFailure(error) && pending.get(key) === task) pending.delete(key);
      throw error;
    }
    try {
      if (task.json === undefined) {
        const text = JSON.stringify(output);
        if (text === undefined) throw new TypeError('successful subject was not JSON');
        task.json = text;
      }
      return JSON.parse(task.json);
    } catch (error) { throw new SubjectCopyError(error); }
  };
}
