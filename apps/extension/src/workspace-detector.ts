import * as fs from 'node:fs/promises';
import * as path from 'node:path';

import * as vscode from 'vscode';

import {
  CONFIG_FILE,
  isSolutionFileName,
  resolveSolutionForComponent,
  resolveSolutionForPath as resolveSolutionForPathCore,
  scanSolutionRoot,
  type FileSystemAdapter,
  type SolutionIssue,
  type VnextSolutionFile,
} from '@vnext-forge-studio/services-core';

import { baseLogger } from './shared/logger.js';
import {
  ancestorDirsAbove,
  ancestorDirsWithin,
  candidateRootDirs,
  containingWorkspaceFolder,
  dirKey,
  isRelevantSolutionFileEvent,
  SOLUTION_FILE_EXCLUDE_GLOB,
  SOLUTION_FILE_GLOB,
  SOLUTION_FILE_SCAN_LIMIT,
} from './solution-root-discovery.js';

export const VNEXT_CONTEXT_KEY = 'vnextForge.isVnextWorkspace';

/** Debounce for bursts of solution-file events (wizard save + formatter + watcher echo). */
const REFRESH_DEBOUNCE_MS = 200;

/**
 * One folder that holds at least one solution file: a VS Code workspace folder
 * or a folder below one (nested domain, e.g. a git submodule in a superproject).
 *
 * `configPath` is kept for callers that only know about the default
 * `vnext.config.json`; it points at that file even when it does not exist
 * (a root may consist of domain-suffixed solutions only) — prefer
 * `defaultSolution` / `solutions`.
 */
export interface VnextWorkspaceRoot {
  folderUri: vscode.Uri;
  folderPath: string;
  configPath: string;
  /** Every solution file found directly in the folder (all statuses). */
  solutions: VnextSolutionFile[];
  defaultSolution?: VnextSolutionFile;
  /** Cross-file validation results for this root (published to the Problems panel). */
  issues: SolutionIssue[];
}

export interface ResolvedSolution {
  root: VnextWorkspaceRoot;
  /** Always `status.status === 'ok'` with a `config`. */
  solution: VnextSolutionFile;
  /** Component-level warnings produced while resolving (unknown domain, path outside root). */
  issues: SolutionIssue[];
}

/** Scan one directory for solution files; `null` when it holds none or cannot be read. */
async function scanRootDir(fsAdapter: FileSystemAdapter, dir: string): Promise<VnextWorkspaceRoot | null> {
  try {
    const scan = await scanSolutionRoot(fsAdapter, dir);
    if (scan.solutions.length === 0) return null;
    return {
      folderUri: vscode.Uri.file(dir),
      folderPath: dir,
      configPath: path.join(dir, CONFIG_FILE),
      solutions: scan.solutions,
      issues: scan.issues,
      ...(scan.defaultSolution ? { defaultSolution: scan.defaultSolution } : {}),
    };
  } catch (error) {
    baseLogger.error(
      { folder: dir, error: (error as Error).message },
      'Failed to scan folder for solution files',
    );
    return null;
  }
}

/** Solution files anywhere below the open workspace folders (excluding dependency / build folders). */
async function findNestedSolutionFiles(): Promise<string[]> {
  if ((vscode.workspace.workspaceFolders ?? []).length === 0) return [];
  try {
    const uris = await vscode.workspace.findFiles(
      SOLUTION_FILE_GLOB,
      SOLUTION_FILE_EXCLUDE_GLOB,
      SOLUTION_FILE_SCAN_LIMIT,
    );
    if (uris.length >= SOLUTION_FILE_SCAN_LIMIT) {
      baseLogger.warn(
        { limit: SOLUTION_FILE_SCAN_LIMIT },
        'Nested solution-file scan hit its limit; some vNext domains may not be detected until a file in them is opened',
      );
    }
    return uris.filter((uri) => uri.scheme === 'file').map((uri) => uri.fsPath);
  } catch (error) {
    baseLogger.warn({ error: (error as Error).message }, 'Nested solution-file scan failed');
    return [];
  }
}

/**
 * Detect every vNext solution root in the open workspace. A root is a folder
 * holding at least one solution file (`vnext.config.json`,
 * `vnext.<domain>.config.json`), valid or not. Candidates are each workspace
 * folder itself, every folder below one that holds a solution file (monorepo /
 * git submodule layouts, issue #82), and `extraDirs` found by the upward lookup
 * from a file. Candidates are scanned in parallel; workspace folders come first.
 */
export async function detectVnextWorkspaceRoots(
  fsAdapter: FileSystemAdapter,
  extraDirs: readonly string[] = [],
): Promise<VnextWorkspaceRoot[]> {
  const folders = (vscode.workspace.workspaceFolders ?? []).map((folder) => folder.uri.fsPath);
  const nestedFiles = await findNestedSolutionFiles();
  const dirs = candidateRootDirs(folders, nestedFiles, extraDirs);
  const scanned = await Promise.all(dirs.map((dir) => scanRootDir(fsAdapter, dir)));
  return scanned.filter((root): root is VnextWorkspaceRoot => root !== null);
}

/** Find the workspace root that owns a given file URI/path, if any. */
export function findOwningRoot(
  targetFsPath: string,
  roots: readonly VnextWorkspaceRoot[],
): VnextWorkspaceRoot | undefined {
  const normalizedTarget = path.resolve(targetFsPath);
  let best: VnextWorkspaceRoot | undefined;
  for (const root of roots) {
    const normalizedRoot = path.resolve(root.folderPath);
    const rel = path.relative(normalizedRoot, normalizedTarget);
    if (rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel))) {
      if (!best || root.folderPath.length > best.folderPath.length) {
        best = root;
      }
    }
  }
  return best;
}

function isOkSolution(solution: VnextSolutionFile | undefined): solution is VnextSolutionFile {
  return !!solution && solution.status.status === 'ok' && !!solution.config;
}

/** Best-effort `$.domain` of a component JSON; `undefined` when unreadable or absent. */
async function readComponentDomain(fsPath: string, text?: string): Promise<string | undefined> {
  try {
    const raw = text ?? (await fs.readFile(fsPath, 'utf-8'));
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return undefined;
    const domain = (parsed as { domain?: unknown }).domain;
    return typeof domain === 'string' && domain.trim() ? domain.trim() : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Centralised workspace detection state. Keeps the detected roots in sync with
 * VS Code workspace folder / solution-file changes and broadcasts the
 * `isVnextWorkspace` context key. Validation results travel on each root's
 * `issues`; publishing them is the `SolutionDiagnosticsPublisher`'s job.
 */
export class VnextWorkspaceDetector implements vscode.Disposable {
  private roots: VnextWorkspaceRoot[] = [];
  private readonly fs: FileSystemAdapter;
  private readonly disposables: vscode.Disposable[] = [];
  private readonly watcher: vscode.FileSystemWatcher;
  private readonly onDidChangeEmitter = new vscode.EventEmitter<VnextWorkspaceRoot[]>();
  private refreshTimer: NodeJS.Timeout | undefined;
  private refreshQueue: Promise<void> = Promise.resolve();
  /** Roots found by the upward lookup from a file (`ensureRootForPath`), keyed by `dirKey`. */
  private readonly extraRootDirs = new Map<string, string>();

  readonly onDidChange = this.onDidChangeEmitter.event;

  constructor(fsAdapter: FileSystemAdapter) {
    this.fs = fsAdapter;
    // `vnext*.config.json` over-matches (e.g. `vnext-foo.config.json`); the
    // handler narrows to real solution file names inside a workspace folder.
    this.watcher = vscode.workspace.createFileSystemWatcher(SOLUTION_FILE_GLOB);
    this.disposables.push(
      this.watcher,
      this.watcher.onDidCreate((uri) => this.onSolutionFileEvent(uri)),
      this.watcher.onDidDelete((uri) => this.onSolutionFileEvent(uri)),
      this.watcher.onDidChange((uri) => this.onSolutionFileEvent(uri)),
      vscode.workspace.onDidChangeWorkspaceFolders(() => this.scheduleRefresh()),
    );
  }

  getRoots(): readonly VnextWorkspaceRoot[] {
    return this.roots;
  }

  /** Every solution file across all roots (all statuses). */
  getSolutions(): { root: VnextWorkspaceRoot; solution: VnextSolutionFile }[] {
    return this.roots.flatMap((root) => root.solutions.map((solution) => ({ root, solution })));
  }

  findOwningRoot(targetFsPath: string): VnextWorkspaceRoot | undefined {
    return findOwningRoot(targetFsPath, this.roots);
  }

  /**
   * `findOwningRoot`, plus an upward lookup when no detected root owns the
   * path: walk from the file's folder up to its workspace folder and adopt the
   * nearest folder holding a solution file as a root. Covers domains the
   * startup scan missed (scan limit, excluded folder names, a config created
   * before the watcher saw it). Pass `isDirectory` for folder targets.
   */
  async ensureRootForPath(
    targetFsPath: string,
    opts?: { isDirectory?: boolean },
  ): Promise<VnextWorkspaceRoot | undefined> {
    const existing = this.findOwningRoot(targetFsPath);
    if (existing) return existing;

    const folders = (vscode.workspace.workspaceFolders ?? []).map((f) => f.uri.fsPath);
    const folder = containingWorkspaceFolder(folders, targetFsPath);
    if (!folder) return undefined;

    for (const dir of ancestorDirsWithin(targetFsPath, folder, opts?.isDirectory ?? false)) {
      const root = await scanRootDir(this.fs, dir);
      if (!root) continue;
      this.extraRootDirs.set(dirKey(dir), dir);
      baseLogger.info({ folder: dir, file: targetFsPath }, 'vnext solution root found by upward lookup');
      await this.refresh();
      return this.findOwningRoot(targetFsPath);
    }
    return undefined;
  }

  /**
   * When no root owns a path, look a few folders *above* its workspace folder
   * for a solution file that exists but cannot be used. Returns that file's
   * path so the warning can name it, else `undefined`.
   */
  async findSolutionFileOutsideWorkspace(targetFsPath: string): Promise<string | undefined> {
    const folders = (vscode.workspace.workspaceFolders ?? []).map((f) => f.uri.fsPath);
    const folder = containingWorkspaceFolder(folders, targetFsPath);
    if (!folder) return undefined;
    for (const dir of ancestorDirsAbove(folder)) {
      const root = await scanRootDir(this.fs, dir);
      const first = root?.defaultSolution ?? root?.solutions[0];
      if (first) return path.join(dir, first.fileName);
    }
    return undefined;
  }

  /**
   * Which solution does a file belong to?
   *
   * - A solution file resolves to itself (by name) when it is valid.
   * - A component resolves by its own `$.domain` first (pass `componentDomain`
   *   or the document `text` to avoid a disk read), then by path containment,
   *   then to the root's default solution — see `resolveSolutionForComponent`.
   */
  async resolveSolutionForFile(
    fsPath: string,
    opts?: { componentDomain?: string; text?: string },
  ): Promise<ResolvedSolution | undefined> {
    const root = this.findOwningRoot(fsPath);
    if (!root) return undefined;

    const fileName = path.basename(fsPath);
    if (isSolutionFileName(fileName) && path.resolve(path.dirname(fsPath)) === path.resolve(root.folderPath)) {
      const own = root.solutions.find((s) => s.fileName.toLowerCase() === fileName.toLowerCase());
      return isOkSolution(own) ? { root, solution: own, issues: [] } : undefined;
    }

    const domain = opts?.componentDomain ?? (await readComponentDomain(fsPath, opts?.text));
    const { solution, issues } = resolveSolutionForComponent(root.solutions, domain, fsPath);
    if (!isOkSolution(solution)) return undefined;
    return { root, solution, issues };
  }

  /**
   * Path-only resolution for files without a `$.domain` (`.csx`, folders):
   * the solution whose `componentsRoot` contains the path, else the root's
   * default solution when it is valid.
   */
  resolveSolutionForPath(fsPath: string): ResolvedSolution | undefined {
    const root = this.findOwningRoot(fsPath);
    if (!root) return undefined;
    const byPath = resolveSolutionForPathCore(root.solutions, fsPath);
    const solution = isOkSolution(byPath) ? byPath : root.defaultSolution;
    if (!isOkSolution(solution)) return undefined;
    return { root, solution, issues: [] };
  }

  /** Coalesce bursts of watcher events into a single refresh. */
  scheduleRefresh(): void {
    if (this.refreshTimer) clearTimeout(this.refreshTimer);
    this.refreshTimer = setTimeout(() => {
      this.refreshTimer = undefined;
      void this.refresh();
    }, REFRESH_DEBOUNCE_MS);
  }

  /** Re-scan every workspace folder and nested root. Concurrent calls are serialized. */
  refresh(): Promise<void> {
    this.refreshQueue = this.refreshQueue.then(() => this.doRefresh());
    return this.refreshQueue;
  }

  private async doRefresh(): Promise<void> {
    this.roots = await detectVnextWorkspaceRoots(this.fs, [...this.extraRootDirs.values()]);
    // Forget upward-lookup roots whose solution files are gone.
    const live = new Set(this.roots.map((root) => dirKey(root.folderPath)));
    for (const key of [...this.extraRootDirs.keys()]) {
      if (!live.has(key)) this.extraRootDirs.delete(key);
    }
    const isVnext = this.roots.length > 0;
    await vscode.commands.executeCommand('setContext', VNEXT_CONTEXT_KEY, isVnext);
    for (const root of this.roots) {
      for (const solution of root.solutions) {
        if (solution.status.status === 'ok') {
          baseLogger.info(
            { folder: root.folderPath, file: solution.fileName, domain: solution.config?.domain },
            'vnext solution detected',
          );
        } else if (solution.status.status === 'invalid') {
          baseLogger.warn(
            { folder: root.folderPath, file: solution.fileName, message: solution.status.message },
            'vnext solution file is invalid',
          );
        }
      }
    }
    this.onDidChangeEmitter.fire(this.roots);
  }

  private onSolutionFileEvent(uri: vscode.Uri): void {
    if (uri.scheme !== 'file') return;
    const folders = (vscode.workspace.workspaceFolders ?? []).map((f) => f.uri.fsPath);
    if (!isRelevantSolutionFileEvent(folders, uri.fsPath)) return;
    this.scheduleRefresh();
  }

  dispose(): void {
    if (this.refreshTimer) clearTimeout(this.refreshTimer);
    for (const d of this.disposables) {
      try {
        d.dispose();
      } catch {
        /* ignore */
      }
    }
    this.onDidChangeEmitter.dispose();
  }
}
