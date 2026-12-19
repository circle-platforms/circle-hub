export type JevJson = null | boolean | number | string | JevJson[] | { [key: string]: JevJson };
export type JevState = string | JevJson[] | { [key: string]: JevJson };
export interface JevNoulQuestion { type: 'noul'; instructions: string; criteria?: { true?: string | null; false?: string | null } | null }
export interface JevChoiceQuestion { type: 'choice'; instructions: string; criteria: { [option: string]: string | null } }
export interface JevScoreQuestion { type: 'score'; instructions: string; criteria: string[] }
export type JevQuestion = JevNoulQuestion | JevChoiceQuestion | JevScoreQuestion;
export type JevQuestionType = JevQuestion['type'];
export interface JevRequest { model: string; state: JevState; questions: { [id: string]: JevQuestion } }
export interface JevNoulAnswer { type: 'noul'; noul: number }
export interface JevChoiceAnswer { type: 'choice'; choice: string; confidence: number; probabilities: { [option: string]: number } }
export interface JevScoreAnswer { type: 'score'; score: number; confidence: number; legend: { [level: string]: JevJson }; probabilities: { [level: string]: number } }
export type JevAnswer = JevNoulAnswer | JevChoiceAnswer | JevScoreAnswer;
export interface JevUsage { inputTokens: number; outputTokens: number }
export interface JevResponse { model: string; answers: { [id: string]: JevAnswer }; usage: JevUsage; requestId?: string }
export interface JevCandidate { name: string; description: string | null }
export interface JevJudgmentRecord {
  requested_model: string; returned_model: string; exact_model: string | null; request_id: string | null;
  question_id: string; question_type: JevQuestionType; instructions: string; candidates: JevCandidate[];
  input_digest: string; state_digest: string; probabilities: { [name: string]: number }; answer: JevAnswer;
  usage: { input_tokens: number; output_tokens: number }; judged_at: string; reuse_key: string | null;
}

export type JudgmentProviderId = 'plumb' | 'jev' | 'model' | 'scripted';
export type JudgmentGateAction = 'pass' | 'review' | 'reject';
export interface CalibrationEntry { provider: JudgmentProviderId; question_type: JevQuestionType; task: string; calibrated: boolean; source?: string; pass_threshold?: number; reject_threshold?: number }
export interface JudgmentBudget { maxEstTokens: number; maxBytes: number; maxConcurrency: number; timeoutMs: number }
export interface JudgeBatchInput {
  provider: JudgmentProviderId; task: string; model?: string;
  questions: Record<string, { state: JevState; question: JevQuestion }>;
  budget: JudgmentBudget; calibration: CalibrationEntry; auditPath?: string; answersCachePath?: string;
}
export type NormalizedJudgmentAnswer = JevAnswer & { choice?: string; confidence?: number; probabilities?: { [option: string]: number } };
export interface JudgmentGate {
  action: JudgmentGateAction; advisory_only: boolean; reason?: string; calibrated?: boolean;
  calibration_source?: string | null; threshold?: number | null; reject_threshold?: number | null;
  score_for_gate?: number | null; none_threshold?: number | null;
}
export interface JudgmentDisclosure { status: 'unconfirmed'; decided_by: 'model'; model_version: string }
export interface JudgmentResultEntry { answer: NormalizedJudgmentAnswer; gate: JudgmentGate; disclosure: JudgmentDisclosure; record?: JevJudgmentRecord }
export interface JudgmentOutcome {
  provider: JudgmentProviderId; model_version: string | null; advisory_only: boolean; request_id?: string;
  results: Record<string, JudgmentResultEntry>; unanswered: Record<string, { code: string; status: number; reason: string }>;
}
export interface JudgmentResilienceGuard {
  allowRequest(key: string): { allowed: true } | { allowed: false; retryAfterMs: number; reason: string };
  recordSuccess(key: string): void;
  recordFailure(key: string, reason?: string): void;
}
export interface JudgmentProvider {
  readonly id: JudgmentProviderId; readonly breakerKey?: string;
  status?(config: unknown): Promise<{ ready: boolean; detail: string }>;
  wake?(config: unknown): Promise<{ ready: boolean }>;
  judgeBatch(input: JudgeBatchInput, resilience: JudgmentResilienceGuard): Promise<JudgmentOutcome>;
}
export interface JudgmentAuditEntry {
  ts: string; provider: JudgmentProviderId; task: string; model_version: string | null; request_sha256: string;
  questions: number; question_types: JevQuestionType[]; advisory_only: boolean; cache_hit: boolean; error_code: string | null;
}
export {};
