import { MindmapCallError } from './modules/case-structure/index.ts';
import type { MindmapSourceFormat } from './xmind.ts';

export type SearchLocationKind = 'agile_root' | 'circle_workspace' | 'knowledge_flow';
export type SearchLocationOutcome = 'searched' | 'permission_denied' | 'unavailable' | 'truncated';
export type SearchReportStatus = 'single_match' | 'multiple_matches' | 'no_match' | 'partial_failure';

export interface SearchedLocation {
  location_kind: SearchLocationKind;
  name: string;
  outcome: SearchLocationOutcome;
  detail?: string;
}

export interface MindmapSearchCandidate {
  title: string;
  location: string;
  source_ref: string;
  format: MindmapSourceFormat;
  updated_at?: string;
}

export interface MindmapSearchReport {
  schema: 'mindmap-search-report@1';
  status: SearchReportStatus;
  query_terms: string[];
  searched_locations: SearchedLocation[];
  candidates: MindmapSearchCandidate[];
}

export const MAX_SEARCH_TERMS = 32;
export const MAX_SEARCH_LOCATIONS = 100;
export const MAX_SEARCH_CANDIDATES = 200;

const VALID_KINDS = new Set<SearchLocationKind>(['agile_root', 'circle_workspace', 'knowledge_flow']);
const VALID_OUTCOMES = new Set<SearchLocationOutcome>(['searched', 'permission_denied', 'unavailable', 'truncated']);
const VALID_FORMATS = new Set<MindmapSourceFormat>(['kityminder', 'xmind', 'markdown']);

/**
 * Builds `mindmap-search-report@1` without keyword-score filtering or rank truncation:
 * 2+ hits list all candidates in original discovery order (`multiple_matches`);
 * 0 hits disclose all `searched_locations` and `query_terms` (`no_match` or `partial_failure`).
 */
export function buildMindmapSearchReport(input: {
  query_terms: readonly string[];
  searched_locations: readonly SearchedLocation[];
  candidates: readonly MindmapSearchCandidate[];
}): MindmapSearchReport {
  const queryTerms: string[] = [];
  const seenTerms = new Set<string>();
  for (const term of input.query_terms) {
    const trimmed = term.trim();
    if (!trimmed || seenTerms.has(trimmed)) continue;
    seenTerms.add(trimmed);
    queryTerms.push(trimmed.slice(0, 200));
    if (queryTerms.length >= MAX_SEARCH_TERMS) break;
  }

  if (!Array.isArray(input.searched_locations) || input.searched_locations.length === 0) {
    throw new MindmapCallError(
      'invalid_parameters',
      'searched_locations 至少需要列出 1 个已检索位置',
      '请提供本次查找尝试过的敏捷根目录、本地工作区或知识库位置后重试',
    );
  }

  const locations: SearchedLocation[] = [];
  for (const loc of input.searched_locations.slice(0, MAX_SEARCH_LOCATIONS)) {
    if (!VALID_KINDS.has(loc.location_kind) || !VALID_OUTCOMES.has(loc.outcome) || typeof loc.name !== 'string' || loc.name.trim() === '') {
      throw new MindmapCallError('invalid_parameters', 'searched_locations 条目格式无效', '请检查 location_kind、name 与 outcome 字段');
    }
    locations.push({
      location_kind: loc.location_kind,
      name: loc.name.trim().slice(0, 300),
      outcome: loc.outcome,
      ...(typeof loc.detail === 'string' && loc.detail.trim() !== '' ? { detail: loc.detail.trim().slice(0, 300) } : {}),
    });
  }

  const candidates: MindmapSearchCandidate[] = [];
  const seenCandidates = new Set<string>();
  for (const cand of input.candidates) {
    if (
      !VALID_FORMATS.has(cand.format) ||
      typeof cand.title !== 'string' ||
      typeof cand.location !== 'string' ||
      typeof cand.source_ref !== 'string'
    ) {
      throw new MindmapCallError('invalid_parameters', 'candidates 条目格式无效', '请检查 title、location、source_ref 与 format 字段');
    }
    const key = `${cand.source_ref}\u0000${cand.location}`;
    if (seenCandidates.has(key)) continue;
    seenCandidates.add(key);
    candidates.push({
      title: cand.title.slice(0, 300),
      location: cand.location.slice(0, 500),
      source_ref: cand.source_ref.slice(0, 512),
      format: cand.format,
      ...(typeof cand.updated_at === 'string' && cand.updated_at.length > 0 ? { updated_at: cand.updated_at } : {}),
    });
    if (candidates.length >= MAX_SEARCH_CANDIDATES) break;
  }

  const hasLocationIssue = locations.some((loc) => loc.outcome !== 'searched');
  const status: SearchReportStatus =
    candidates.length >= 2
      ? 'multiple_matches'
      : candidates.length === 1
        ? hasLocationIssue
          ? 'partial_failure'
          : 'single_match'
        : hasLocationIssue
          ? 'partial_failure'
          : 'no_match';

  return {
    schema: 'mindmap-search-report@1',
    status,
    query_terms: queryTerms,
    searched_locations: locations,
    candidates,
  };
}
