import * as path from 'node:path';

import { isSolutionFileName } from '@vnext-forge-studio/vnext-types';

/**
 * Pure path logic behind nested solution-root discovery (issue #82): a vNext
 * domain may live in a subfolder of a workspace folder (monorepo, git
 * submodule), not only at the folder root. Kept free of `vscode` imports so
 * it is unit-testable; `VnextWorkspaceDetector` feeds it workspace folders and
 * `workspace.findFiles` hits.
 */

/** Glob for `workspace.findFiles` / the watcher; over-matches, narrowed by `isSolutionFileName`. */
export const SOLUTION_FILE_GLOB = '**/vnext*.config.json';

/**
 * Folder names never treated as (or searched for) a domain root: dependency
 * trees (`node_modules` holds the vnext-template's own sample config), VCS
 * metadata and build output (a domain's `dist/` may carry a copy of its config).
 */
export const EXCLUDED_DIR_NAMES: readonly string[] = ['node_modules', '.git', 'bin', 'obj', 'dist'];

/** `findFiles` exclude glob matching `EXCLUDED_DIR_NAMES`. */
export const SOLUTION_FILE_EXCLUDE_GLOB = `{${EXCLUDED_DIR_NAMES.map((n) => `**/${n}/**`).join(',')}}`;

/** Upper bound for `findFiles` so a huge superproject cannot stall activation. */
export const SOLUTION_FILE_SCAN_LIMIT = 500;

/** How many folders above a workspace folder to look when explaining a miss. */
const OUTSIDE_LOOKUP_LEVELS = 5;

/** Comparison key for a directory: resolved, and case-folded on Windows. */
export function dirKey(dir: string): string {
  const resolved = path.resolve(dir);
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

/** `true` when `target` is `dir` itself or lies below it. */
export function isInsideDir(dir: string, target: string): boolean {
  const rel = path.relative(path.resolve(dir), path.resolve(target));
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

/** The most specific workspace folder containing `target`, if any. */
export function containingWorkspaceFolder(
  workspaceFolders: readonly string[],
  target: string,
): string | undefined {
  let best: string | undefined;
  for (const folder of workspaceFolders) {
    if (isInsideDir(folder, target) && (!best || path.resolve(folder).length > path.resolve(best).length)) {
      best = folder;
    }
  }
  return best;
}

/** `true` when any segment of `target` below `workspaceFolder` is an excluded folder name. */
export function isExcludedPath(workspaceFolder: string, target: string): boolean {
  const rel = path.relative(path.resolve(workspaceFolder), path.resolve(target));
  if (rel === '') return false;
  const excluded = new Set(EXCLUDED_DIR_NAMES.map((n) => n.toLowerCase()));
  return rel.split(/[\\/]+/).some((segment) => excluded.has(segment.toLowerCase()));
}

/**
 * Should a watcher event for this file trigger a root refresh? Any real
 * solution file inside a workspace folder (at any depth) outside excluded
 * folders does.
 */
export function isRelevantSolutionFileEvent(workspaceFolders: readonly string[], filePath: string): boolean {
  if (!isSolutionFileName(path.basename(filePath))) return false;
  const folder = containingWorkspaceFolder(workspaceFolders, filePath);
  if (!folder) return false;
  return !isExcludedPath(folder, path.dirname(filePath));
}

/**
 * Directories to scan as candidate solution roots: every workspace folder
 * (today's behaviour, always first and in order), then the directory of each
 * solution file found below a workspace folder, then `extraDirs` (roots found
 * by the upward lookup from a file). Duplicates, paths outside the workspace,
 * non-solution names and excluded folders are dropped.
 */
export function candidateRootDirs(
  workspaceFolders: readonly string[],
  solutionFilePaths: readonly string[],
  extraDirs: readonly string[] = [],
): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  const add = (dir: string): void => {
    const key = dirKey(dir);
    if (seen.has(key)) return;
    seen.add(key);
    out.push(path.resolve(dir));
  };
  for (const folder of workspaceFolders) add(folder);

  const nested = solutionFilePaths
    .filter((file) => isRelevantSolutionFileEvent(workspaceFolders, file))
    .map((file) => path.dirname(file))
    .sort((a, b) => a.localeCompare(b));
  for (const dir of nested) add(dir);

  for (const dir of extraDirs) {
    const folder = containingWorkspaceFolder(workspaceFolders, dir);
    if (folder && !isExcludedPath(folder, dir)) add(dir);
  }
  return out;
}

/**
 * Directories from `filePath`'s own folder up to `boundary` (inclusive),
 * nearest first, skipping excluded folders. Empty when `filePath` is not
 * inside `boundary`. A directory path is treated as its own first candidate.
 */
export function ancestorDirsWithin(filePath: string, boundary: string, isDirectory = false): string[] {
  if (!isInsideDir(boundary, filePath)) return [];
  const stop = path.resolve(boundary);
  const out: string[] = [];
  let dir = path.resolve(isDirectory ? filePath : path.dirname(filePath));
  for (;;) {
    if (!isExcludedPath(stop, dir)) out.push(dir);
    if (dir === stop) break;
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return out;
}

/**
 * A few directories above `workspaceFolder`, nearest first. Used only to name
 * a solution file that exists but cannot be used because it sits outside the
 * open workspace folder.
 */
export function ancestorDirsAbove(workspaceFolder: string, levels = OUTSIDE_LOOKUP_LEVELS): string[] {
  const out: string[] = [];
  let dir = path.resolve(workspaceFolder);
  for (let i = 0; i < levels; i++) {
    const parent = path.dirname(dir);
    if (parent === dir) break;
    out.push(parent);
    dir = parent;
  }
  return out;
}
