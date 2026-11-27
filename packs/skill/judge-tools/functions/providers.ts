import {
  fetchWithResilience,
  redactSecret,
} from './generated/skills/run-tools/http-resilience/index.ts';
import {
  DEFAULT_JEV_ENDPOINT,
  JevJudgmentProvider as BaseJevJudgmentProvider,
  ModelJudgmentProvider,
  PlumbJudgmentProvider as BasePlumbJudgmentProvider,
  ScriptedJudgmentProvider,
  type JevProviderConfig,
  type PlumbProviderConfig,
  type ScriptedJudgmentProviderOptions,
} from './modules/judgment/providers.ts';

export { DEFAULT_JEV_ENDPOINT, ModelJudgmentProvider, ScriptedJudgmentProvider, type JevProviderConfig, type PlumbProviderConfig, type ScriptedJudgmentProviderOptions };

const wiredFetch: NonNullable<PlumbProviderConfig['httpFetch']> = (input, init, opts) =>
  fetchWithResilience(typeof input === 'string' ? input : input.toString(), init, { ...opts, breaker: opts.breaker as never, clock: opts.clock as never });

export class PlumbJudgmentProvider extends BasePlumbJudgmentProvider {
  constructor(config: PlumbProviderConfig) {
    super({ httpFetch: wiredFetch, ...config });
  }
}

export class JevJudgmentProvider extends BaseJevJudgmentProvider {
  constructor(config: JevProviderConfig) {
    super({ httpFetch: wiredFetch, redact: redactSecret, ...config });
  }
}
