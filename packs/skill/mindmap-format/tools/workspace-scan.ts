import { lstat, readdir, readFile, realpath } from 'node:fs/promises';
import { isAbsolute, join, posix, relative, resolve, sep } from 'node:path';
import { MindmapCallError } from '../functions/call-error.ts';
import { type CaseRule } from '../functions/modules/case-structure/index.ts';
import {
  readMindmapDocumentBytes,
  type MindmapClues,
  type MindmapFormatOption,
  type MindmapSourceFormat,
  type ReadMindmapDocumentResult,
} from '../functions/xmind.ts';
import {
  buildMindmapSearchReport,
  type MindmapSearchCandidate,
  type MindmapSearchReport,
  type SearchedLocation,
} from '../functions/search-report.ts';

export const MAX_WORKSPACE_DEPTH = 8;
export const MAX_WORKSPACE_FILES = 200;
const SKIP_DIRS = new Set(['.git', 'node_modules', '.gemini', '.claude']);

export interface WorkspaceMindmapEntry {
  relative_path: string;
  source_ref: string;
  title: string;
  format: MindmapSourceFormat;
  updated_at: string;
  report: Omit<ReadMindmapDocumentResult, 'normalized_bytes'> | null;
  clues: MindmapClues;
  error?: string;
}

export interface WorkspaceMindmapScan {
  schema: 'workspace-mindmap-scan@1';
  workspace_root: string;
  scanned_path: string;
  truncated: boolean;
  files: WorkspaceMindmapEntry[];
  clues: MindmapClues;
}

function isInsideRoot(rootReal: string, targetReal: string): boolean {
  const rel = relative(rootReal, targetReal);
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel));
}

function toPosixRelative(rootReal: string, targetReal: string): string {
  return relative(rootReal, targetReal).split(sep).join('/');
}

function assertCleanRelativePath(userPath: string): void {
  if (
    !userPath ||
    userPath.includes('\u0000') ||
    isAbsolute(userPath) ||
    userPath.includes('\\') ||
    /^[A-Za-z]:/.test(userPath)
  ) {
    throw new MindmapCallError(
      'permission_denied',
      `Workspace mindmap path must stay inside the workspace (rejected absolute or out-of-bounds path: ${userPath.slice(0, 80)})`,
      'Pass a relative path inside the workspace (such as workspace or workspace/cases.xmind)',
    );
  }
  const normalized = posix.normalize(userPath);
  if (normalized === '..' || normalized.startsWith('../')) {
    throw new MindmapCallError(
      'permission_denied',
      `Workspace mindmap path must not traverse outside the workspace with .. (${userPath.slice(0, 80)})`,
      'Pass a relative path inside the workspace and retry',
    );
  }
}

function hasMindmapExtension(name: string, explicitTarget: boolean): boolean {
  const lower = name.toLowerCase();
  if (lower.endsWith('.xmind') || lower.endsWith('.km') || lower.endsWith('.km.json') || lower.endsWith('.md') || lower.endsWith('.markdown')) {
    return true;
  }
  if (explicitTarget && lower.endsWith('.json')) return true;
  return false;
}

function looksLikeKityMinderJson(bytes: Uint8Array): boolean {
  try {
    let text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
    if (text.startsWith('\uffff\ufeff') || text.startsWith('\uffff\uffff')) text = text.slice(2);
    const parsed: unknown = JSON.parse(text);
    if (Array.isArray(parsed)) return parsed.length === 1 && typeof parsed[0] === 'object' && parsed[0] !== null;
    return typeof parsed === 'object' && parsed !== null && Object.hasOwn(parsed, 'root');
  } catch {
    return false;
  }
}

function looksLikeMarkdownMindmap(bytes: Uint8Array): boolean {
  try {
    const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
    return /^\s*(?:#{1,6}\s+|(?:[-*+]|\d+\.)\s+)/m.test(text);
  } catch {
    return false;
  }
}

function mergeClues(entries: readonly WorkspaceMindmapEntry[]): MindmapClues {
  const defects = new Set<string>();
  const stories = new Set<string>();
  const products = new Set<string>();
  const commands = new Set<string>();
  for (const entry of entries) {
    for (const d of entry.clues.defects) defects.add(d);
    for (const s of entry.clues.stories) stories.add(s);
    for (const p of entry.clues.products) products.add(p);
    for (const c of entry.clues.commands) commands.add(c);
  }
  return {
    defects: [...defects],
    stories: [...stories],
    products: [...products],
    commands: [...commands],
  };
}

export async function readWorkspaceMindmaps(input: {
  workspaceRoot: string;
  workspacePath?: string;
  format?: MindmapFormatOption;
  rule?: CaseRule;
  autoidPattern?: string;
  autoid?: string;
  depths?: number[];
  maxDepth?: number;
  maxFiles?: number;
}): Promise<WorkspaceMindmapScan> {
  let rootReal: string;
  try {
    rootReal = await realpath(input.workspaceRoot);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException)?.code;
    throw new MindmapCallError(
      code === 'ENOENT' ? 'not_found' : 'permission_denied',
      'Workspace root directory does not exist or cannot be read',
      'Run from inside the workspace directory or check permissions and retry',
    );
  }

  const relRequested = input.workspacePath ?? 'workspace';
  assertCleanRelativePath(relRequested);
  const candidatePath = resolve(rootReal, relRequested);

  let targetReal: string;
  try {
    targetReal = await realpath(candidatePath);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException)?.code;
    if (code === 'ENOENT' || code === 'ENOTDIR') {
      throw new MindmapCallError('not_found', `Workspace path not found: ${relRequested}`, 'Verify the target directory or file exists inside the workspace and retry');
    }
    throw new MindmapCallError('permission_denied', `Cannot read workspace path: ${relRequested}`, 'Check directory permissions and retry');
  }

  if (!isInsideRoot(rootReal, targetReal)) {
    throw new MindmapCallError('permission_denied', `Workspace symlink or path points outside the workspace (${relRequested})`, 'Place the mindmap inside the workspace directory and retry');
  }

  const targetStat = await lstat(candidatePath);
  if (targetStat.isSymbolicLink()) {
    throw new MindmapCallError(
      'permission_denied',
      `Workspace mindmap path cannot be a symlink (${relRequested})`,
      'Use a real directory or regular file inside the workspace and retry',
    );
  }
  const maxDepth = Math.min(MAX_WORKSPACE_DEPTH, Math.max(0, input.maxDepth ?? MAX_WORKSPACE_DEPTH));
  const maxFiles = Math.min(MAX_WORKSPACE_FILES, Math.max(1, input.maxFiles ?? MAX_WORKSPACE_FILES));
  let truncated = false;
  const matchedFiles: Array<{ fullReal: string; relativePath: string; mtimeIso: string; explicit: boolean }> = [];

  if (targetStat.isFile()) {
    matchedFiles.push({
      fullReal: targetReal,
      relativePath: toPosixRelative(rootReal, targetReal),
      mtimeIso: targetStat.mtime.toISOString(),
      explicit: true,
    });
  } else {
    const walk = async (dirReal: string, depth: number): Promise<void> => {
      if (depth > maxDepth || matchedFiles.length >= maxFiles) {
        if (matchedFiles.length >= maxFiles) truncated = true;
        return;
      }
      const dirEntries = (await readdir(dirReal, { withFileTypes: true })).sort((a, b) =>
        a.name < b.name ? -1 : a.name > b.name ? 1 : 0,
      );
      for (const entry of dirEntries) {
        if (matchedFiles.length >= maxFiles) {
          truncated = true;
          return;
        }
        if (SKIP_DIRS.has(entry.name) || entry.name.startsWith('.') || entry.isSymbolicLink()) continue;
        const nextPath = join(dirReal, entry.name);
        let st: Awaited<ReturnType<typeof lstat>>;
        let nextReal: string;
        try {
          st = await lstat(nextPath);
          if (st.isSymbolicLink()) continue;
          nextReal = await realpath(nextPath);
        } catch {
          continue;
        }
        if (!isInsideRoot(rootReal, nextReal) || !isInsideRoot(targetReal, nextReal)) continue;
        if (st.isDirectory()) {
          await walk(nextReal, depth + 1);
        } else if (st.isFile() && hasMindmapExtension(entry.name, true)) {
          matchedFiles.push({
            fullReal: nextReal,
            relativePath: toPosixRelative(rootReal, nextReal),
            mtimeIso: st.mtime.toISOString(),
            explicit: false,
          });
        }
      }
    };
    await walk(targetReal, 0);
  }

  const entries: WorkspaceMindmapEntry[] = [];
  for (const file of matchedFiles) {
    const bytes = new Uint8Array(await readFile(file.fullReal));
    const lower = file.relativePath.toLowerCase();
    if (!file.explicit && lower.endsWith('.json') && !lower.endsWith('.km.json') && !looksLikeKityMinderJson(bytes)) {
      continue;
    }
    if (!file.explicit && (lower.endsWith('.md') || lower.endsWith('.markdown')) && !looksLikeMarkdownMindmap(bytes)) {
      continue;
    }
    try {
      const { normalized_bytes, ...report } = readMindmapDocumentBytes(bytes, {
        format: input.format ?? 'auto',
        filename: file.relativePath,
        rule: input.rule,
        autoidPattern: input.autoidPattern,
        autoid: input.autoid,
        depths: input.depths,
      });
      const decodedTitle = (() => {
        if (report.source_format === 'markdown') {
          const text = new TextDecoder('utf-8', { fatal: false }).decode(bytes);
          return /^\s*#\s+(.+)$/m.exec(text)?.[1]?.trim() ?? null;
        }
        if (normalized_bytes) {
          try {
            const parsed = JSON.parse(new TextDecoder('utf-8', { fatal: false }).decode(normalized_bytes)) as { root?: { data?: { text?: unknown } } };
            return typeof parsed?.root?.data?.text === 'string' ? parsed.root.data.text.trim() || null : null;
          } catch {
            return null;
          }
        }
        return null;
      })();
      const rootNode = decodedTitle ?? report.cases[0]?.title ?? report.modules[0]?.title ?? file.relativePath.split('/').pop() ?? file.relativePath;
      entries.push({
        relative_path: file.relativePath,
        source_ref: `src:${report.source_sha256}`,
        title: rootNode,
        format: report.source_format,
        updated_at: file.mtimeIso,
        report,
        clues: report.platform_enrichment,
      });
    } catch (error) {
      const formatGuess: MindmapSourceFormat = lower.endsWith('.xmind') ? 'xmind' : lower.endsWith('.md') || lower.endsWith('.markdown') ? 'markdown' : 'kityminder';
      if (file.explicit && matchedFiles.length === 1) throw error;
      entries.push({
        relative_path: file.relativePath,
        source_ref: '',
        title: file.relativePath.split('/').pop() ?? file.relativePath,
        format: formatGuess,
        updated_at: file.mtimeIso,
        report: null,
        clues: { defects: [], stories: [], products: [], commands: [] },
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  return {
    schema: 'workspace-mindmap-scan@1',
    workspace_root: '.',
    scanned_path: relRequested,
    truncated,
    files: entries,
    clues: mergeClues(entries),
  };
}

export async function searchMindmapsWithWorkspace(input: {
  query_terms: readonly string[];
  workspaceRoot?: string;
  workspacePath?: string;
  remoteLocations?: readonly SearchedLocation[];
  remoteCandidates?: readonly MindmapSearchCandidate[];
}): Promise<MindmapSearchReport> {
  const searchedLocations: SearchedLocation[] = [...(input.remoteLocations ?? [])];
  const candidates: MindmapSearchCandidate[] = [...(input.remoteCandidates ?? [])];
  const terms = input.query_terms.map((t) => t.trim().toLowerCase()).filter(Boolean);

  if (input.workspaceRoot !== undefined) {
    const targetPath = input.workspacePath ?? 'workspace';
    try {
      const scan = await readWorkspaceMindmaps({ workspaceRoot: input.workspaceRoot, workspacePath: targetPath });
      searchedLocations.push({
        location_kind: 'circle_workspace',
        name: targetPath,
        outcome: scan.truncated ? 'truncated' : 'searched',
        ...(scan.truncated ? { detail: `Scan reached the ${MAX_WORKSPACE_FILES}-file limit` } : {}),
      });
      for (const file of scan.files) {
        if (!file.report) continue;
        const haystack = [
          file.relative_path,
          file.title,
          ...file.report.modules.map((m) => m.title),
          ...file.report.cases.map((c) => `${c.title} ${c.autoid ?? ''}`),
          ...file.clues.products,
          ...file.clues.stories,
          ...file.clues.defects,
        ].join('\n').toLowerCase();
        const matches = terms.length === 0 || terms.some((t) => haystack.includes(t));
        if (matches) {
          candidates.push({
            title: file.title,
            location: file.relative_path,
            source_ref: file.source_ref,
            format: file.format,
            updated_at: file.updated_at,
          });
        }
      }
    } catch (error) {
      if (error instanceof MindmapCallError && error.category === 'not_found') {
        searchedLocations.push({
          location_kind: 'circle_workspace',
          name: targetPath,
          outcome: 'searched',
          detail: 'Directory is empty or contains no mindmap files',
        });
      } else {
        searchedLocations.push({
          location_kind: 'circle_workspace',
          name: targetPath,
          outcome: error instanceof MindmapCallError && error.category === 'permission_denied' ? 'permission_denied' : 'unavailable',
          detail: error instanceof Error ? error.message.slice(0, 200) : 'Scan failed',
        });
      }
    }
  }

  return buildMindmapSearchReport({
    query_terms: input.query_terms,
    searched_locations: searchedLocations,
    candidates,
  });
}
