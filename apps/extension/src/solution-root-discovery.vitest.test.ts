import * as path from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  ancestorDirsAbove,
  ancestorDirsWithin,
  candidateRootDirs,
  containingWorkspaceFolder,
  isExcludedPath,
  isRelevantSolutionFileEvent,
  SOLUTION_FILE_EXCLUDE_GLOB,
} from './solution-root-discovery.js';

const p = (...parts: string[]): string => path.resolve('/ws', ...parts);
const platform = p();
const other = path.resolve('/other');

describe('candidateRootDirs', () => {
  it('keeps workspace folders first and adds nested solution folders (issue #82 layout)', () => {
    const dirs = candidateRootDirs(
      [platform],
      [p('my-domain', 'vnext.config.json'), p('service-a', 'readme.md')],
    );
    expect(dirs).toEqual([platform, p('my-domain')]);
  });

  it('adds one root per nested domain and dedupes domain-suffixed siblings', () => {
    const dirs = candidateRootDirs(
      [platform],
      [
        p('domain-b', 'vnext.config.json'),
        p('domain-a', 'vnext.config.json'),
        p('domain-a', 'vnext.payments.config.json'),
      ],
    );
    expect(dirs).toEqual([platform, p('domain-a'), p('domain-b')]);
  });

  it('does not duplicate a top-level solution file', () => {
    expect(candidateRootDirs([platform], [p('vnext.config.json')])).toEqual([platform]);
  });

  it('drops excluded folders, over-matched names and files outside the workspace', () => {
    const dirs = candidateRootDirs(
      [platform],
      [
        p('node_modules', '@burgan-tech', 'vnext-template', 'vnext.config.json'),
        p('my-domain', 'dist', 'vnext.config.json'),
        p('my-domain', 'vnext-foo.config.json'),
        path.join(other, 'vnext.config.json'),
      ],
    );
    expect(dirs).toEqual([platform]);
  });

  it('keeps multi-root workspaces as they are and accepts upward-lookup extras', () => {
    const second = path.resolve('/second');
    const dirs = candidateRootDirs([platform, second], [], [p('late-domain'), path.join(other, 'x')]);
    expect(dirs).toEqual([platform, second, p('late-domain')]);
  });
});

describe('isRelevantSolutionFileEvent', () => {
  it('accepts solution files at the root and at any depth', () => {
    expect(isRelevantSolutionFileEvent([platform], p('vnext.config.json'))).toBe(true);
    expect(isRelevantSolutionFileEvent([platform], p('a', 'b', 'vnext.core.config.json'))).toBe(true);
  });

  it('rejects excluded folders, non-solution names and outside paths', () => {
    expect(isRelevantSolutionFileEvent([platform], p('node_modules', 'x', 'vnext.config.json'))).toBe(false);
    expect(isRelevantSolutionFileEvent([platform], p('vnext-foo.config.json'))).toBe(false);
    expect(isRelevantSolutionFileEvent([platform], path.join(other, 'vnext.config.json'))).toBe(false);
  });
});

describe('ancestorDirsWithin', () => {
  it('walks from the file folder up to the workspace folder, nearest first', () => {
    const file = p('my-domain', 'my-domain', 'Workflows', 'wf.json');
    expect(ancestorDirsWithin(file, platform)).toEqual([
      p('my-domain', 'my-domain', 'Workflows'),
      p('my-domain', 'my-domain'),
      p('my-domain'),
      platform,
    ]);
  });

  it('treats a directory target as its own first candidate', () => {
    expect(ancestorDirsWithin(p('my-domain'), platform, true)).toEqual([p('my-domain'), platform]);
  });

  it('skips excluded folders and returns nothing outside the boundary', () => {
    expect(ancestorDirsWithin(p('d', 'node_modules', 'pkg', 'f.json'), platform)).toEqual([p('d'), platform]);
    expect(ancestorDirsWithin(path.join(other, 'f.json'), platform)).toEqual([]);
  });
});

describe('helpers', () => {
  it('containingWorkspaceFolder picks the most specific folder', () => {
    expect(containingWorkspaceFolder([platform, p('nested')], p('nested', 'f.json'))).toBe(p('nested'));
    expect(containingWorkspaceFolder([platform], path.join(other, 'f.json'))).toBeUndefined();
  });

  it('isExcludedPath only looks below the workspace folder', () => {
    const insideBin = path.resolve('/bin/ws');
    expect(isExcludedPath(insideBin, path.join(insideBin, 'domain'))).toBe(false);
    expect(isExcludedPath(platform, p('a', 'obj'))).toBe(true);
  });

  it('ancestorDirsAbove lists parents nearest first and stops at the filesystem root', () => {
    expect(ancestorDirsAbove(p('a', 'b'), 2)).toEqual([p('a'), platform]);
    expect(ancestorDirsAbove(path.parse(platform).root)).toEqual([]);
  });

  it('builds the findFiles exclude glob from the excluded names', () => {
    expect(SOLUTION_FILE_EXCLUDE_GLOB).toBe('{**/node_modules/**,**/.git/**,**/bin/**,**/obj/**,**/dist/**}');
  });
});
