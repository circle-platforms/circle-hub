// The run port a hosted component is handed (D06 R[8], decision 5). A component that books an environment for a member does it as a run of
// the workflow that books it, with the member as the runner: the member need not have that workflow assigned, because the Hub lets this
// one component start it for him, and nothing else. The component declares what it needs (a RunGrant: one pack and, for one parameter,
// the values it may take); this module enforces it on every call, so that the grant is the whole of the authority:
//   - a run of another pack, another version of the parameter, a personal-space pack, is refused before the engine is asked;
//   - the engine is told, in the call context only, that this call may use that one pack unassigned (CallContext.authority); it still
//     applies every rule of a run to the member: his account, the environment rules (who may take, release or force-release which
//     environment) and the pack's own checks;
//   - a run the component reads back must be of the granted pack, and the engine's own visibility rule (a member sees his own runs)
//     decides the rest.
// A component with no grant, and an assembly with no run engine, get a port that starts nothing and reads nothing.
import { RecordsError, type Principal } from '../../records/api.ts';
import type { HostedRuns, RunGrant, RunsService } from '../../ports.ts';
import { currentTrace } from '../../telemetry/api.ts';
import { forModel } from '../for-model.ts';
import { newTraceId } from '../trace.ts';

/** The part of the run engine a component's port is made of. */
export type EngineRuns = Pick<RunsService, 'startRun' | 'getRun'>;

const packIdOf = (ref: string): string => (ref.includes('@') ? ref.slice(0, ref.indexOf('@')) : ref);

function refused(what: string): RecordsError {
  return new RecordsError(`托管组件没有这项权限：${what}`, { code: 'SOURCE_NOT_PERMITTED' });
}

/** The run port of one component: `grant` is what it declared, undefined when it declared none. */
export function createComponentRuns(engine: EngineRuns | undefined, grant: RunGrant | undefined): HostedRuns {
  return {
    async startRun(user: Principal, input) {
      if (engine === undefined || grant === undefined) throw refused('这个组件没有声明可以代用户开始的运行');
      if (packIdOf(input.pack) !== grant.pack) throw refused(`它只能开始工作流 ${grant.pack}`);
      if (input.pack_space !== undefined && input.pack_space !== 'team') throw refused('它只能开始公共空间的工作流');
      const value = input.parameters?.[grant.parameter];
      if (typeof value !== 'string' || !grant.values.includes(value)) throw refused(`它只能开始参数 ${grant.parameter} 取 ${grant.values.join('、')} 之一的运行`);
      // The component passes a refusal on to a model, so it gets it in English.
      const answer = await engine.startRun(user, input, { traceId: currentTrace()?.traceId ?? newTraceId(), sessionId: null, authority: { pack: grant.pack } });
      return answer.errors === undefined ? answer : { ...answer, errors: forModel(answer.errors) };
    },
    async getRun(user: Principal, run: string) {
      if (engine === undefined || grant === undefined) return null;
      const detail = await engine.getRun(user, run);
      return detail !== null && packIdOf(detail.run.pack) === grant.pack ? detail : null;
    },
  };
}
