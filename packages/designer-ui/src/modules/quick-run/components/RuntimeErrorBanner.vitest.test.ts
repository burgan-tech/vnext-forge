import { describe, expect, it } from 'vitest';

import { extractRuntimeErrorLines, runtimeErrorHint, summarizeRuntimeError } from './RuntimeErrorBanner';

describe('summarizeRuntimeError', () => {
  it('reads the Aether envelope the engine returns for a rejected filter', () => {
    const s = summarizeRuntimeError({
      code: 'RUNTIME_EXECUTION_FAILED',
      message: 'Runtime returned HTTP 400',
      traceId: 'forge-trace',
      details: {
        httpStatus: 400,
        error: {
          prefix: 'Validation',
          code: '900011',
          message: 'Instance filter is invalid.',
          target: 'filter',
          validationErrors: [
            { message: "Unsupported operator 'gte'. Did you mean 'ge'?", members: ['filter.unknownOperator'] },
            { message: 'Expected array for value list', members: ['filter.invalidJson'] },
          ],
        },
      },
    });
    expect(s.httpStatus).toBe(400);
    expect(s.code).toBe('Validation:900011');
    expect(s.summary).toBe('Instance filter is invalid.');
    expect(s.lines).toEqual([
      { code: 'filter.unknownOperator', message: "Unsupported operator 'gte'. Did you mean 'ge'?" },
      { code: 'filter.invalidJson', message: 'Expected array for value list' },
    ]);
    expect(s.traceId).toBe('forge-trace');
  });

  it('does not double the prefix when code already carries it', () => {
    const s = summarizeRuntimeError({
      code: 'X', message: 'm',
      details: { error: { prefix: 'Validation', code: 'Validation:900012', message: 'Sort is invalid.' } },
    });
    expect(s.code).toBe('Validation:900012');
  });

  it('reads flat and RFC 7807 shapes too', () => {
    const flat = summarizeRuntimeError({
      code: 'X', message: 'fallback',
      details: { httpStatus: 400, code: 'Validation:900011', message: 'flat', errors: [{ code: 'filter.noOperator', message: 'no op' }, 'plain'] },
    });
    expect(flat.code).toBe('Validation:900011');
    expect(flat.summary).toBe('flat');
    expect(flat.lines).toEqual([{ code: 'filter.noOperator', message: 'no op' }, { message: 'plain' }]);

    const problem = summarizeRuntimeError({
      code: 'X', message: 'fallback',
      details: { status: 400, title: 'Bad Request', detail: 'One or more validation errors occurred.', errors: { sort: ['invalid json'] } },
    });
    expect(problem.httpStatus).toBe(400);
    expect(problem.summary).toBe('One or more validation errors occurred.');
    expect(problem.lines).toEqual([{ code: 'sort', message: 'invalid json' }]);
  });

  it('falls back to the ApiFailure message when the body has nothing usable', () => {
    const s = summarizeRuntimeError({ code: 'RUNTIME_CONNECTION_FAILED', message: 'Could not reach the runtime.' });
    expect(s.summary).toBe('Could not reach the runtime.');
    expect(s.lines).toEqual([]);
    expect(s.code).toBeUndefined();
  });
});

describe('extractRuntimeErrorLines', () => {
  it('ignores malformed entries', () => {
    expect(extractRuntimeErrorLines({ validationErrors: [null, 42, { members: ['x'] }], errors: [{}] })).toEqual([]);
  });
});

describe('runtimeErrorHint', () => {
  it('explains the runtime 0.0.108 array-item protection codes', () => {
    expect(runtimeErrorHint('Instance:100056')).toContain('data mapping');
    expect(runtimeErrorHint('Instance:100041')).toContain('another element');
    expect(runtimeErrorHint('Validation:900010')).toContain('array items');
  });

  it('explains the runtime 0.0.100 history and file codes', () => {
    const s = summarizeRuntimeError({
      code: 'RUNTIME_EXECUTION_FAILED',
      message: 'Runtime returned HTTP 409',
      details: { httpStatus: 409, error: { prefix: 'Instance', code: '100045', message: 'Retry is not supported.' } },
    });
    expect(s.code).toBe('Instance:100045');
    expect(runtimeErrorHint(s.code)).toContain('cannot be retried');
    expect(runtimeErrorHint('Instance:100048')).toContain('not both');
    expect(runtimeErrorHint('Instance:100031')).toContain('forwards the transition to the SubFlow');
    expect(runtimeErrorHint('Instance:100001')).toBeUndefined();
    expect(runtimeErrorHint(undefined)).toBeUndefined();
  });

  it('tells the two resource-lock conflicts apart (runtime 0.0.106)', () => {
    const aborted = summarizeRuntimeError({
      code: 'RUNTIME_EXECUTION_FAILED',
      message: 'Runtime returned HTTP 409',
      details: { httpStatus: 409, error: { prefix: 'Execution', code: '200010', message: 'Resource lock conflict.' } },
    });
    expect(aborted.code).toBe('Execution:200010');
    expect(runtimeErrorHint(aborted.code)).toContain('start a new instance');

    const rejected = summarizeRuntimeError({
      code: 'RUNTIME_EXECUTION_FAILED',
      message: 'Runtime returned HTTP 409',
      details: { httpStatus: 409, error: { code: 'Execution:200014', message: 'Resource is locked by another instance.' } },
    });
    expect(rejected.code).toBe('Execution:200014');
    expect(runtimeErrorHint(rejected.code)).toContain('retry the same transition');
  });

  it('keeps a qualified code of a problem-details body (runtime 0.0.100 file function)', () => {
    const s = summarizeRuntimeError({
      code: 'RUNTIME_NOT_FOUND',
      message: 'Requested runtime resource was not found.',
      details: {
        httpStatus: 404,
        title: 'Not Found',
        status: 404,
        detail: 'File "00000000-0000-0000-0000-000000000000" is not referenced by this instance',
        errorCode: 'notfound.Instance:100049',
        prefix: 'notfound',
        code: 'Instance:100049',
      },
    });
    expect(s.code).toBe('Instance:100049');
    expect(s.summary).toContain('is not referenced by this instance');
    expect(runtimeErrorHint(s.code)).toContain('not in this instance');
  });
});
