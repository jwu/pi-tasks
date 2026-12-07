import { describe, expect, it } from 'vitest';
import { prepareTaskArguments } from '../../extensions/tool/normalize-params.ts';

describe('prepareTaskArguments — double-encoded tasks[] (#244 shape)', () => {
  it('decodes tasks sent as a JSON string', () => {
    expect(
      prepareTaskArguments({ action: 'create', tasks: '[{"subject":"a"},{"subject":"b"}]' }),
    ).toEqual({
      action: 'create',
      tasks: [{ subject: 'a' }, { subject: 'b' }],
    });
  });

  it('decodes items sent as JSON strings', () => {
    expect(
      prepareTaskArguments({ action: 'create', tasks: ['{"subject":"a"}', { subject: 'b' }] }),
    ).toEqual({
      action: 'create',
      tasks: [{ subject: 'a' }, { subject: 'b' }],
    });
  });

  it('returns well-formed arguments as-is', () => {
    const args = { action: 'create', tasks: [{ subject: 'a' }] };
    expect(prepareTaskArguments(args)).toBe(args);
    const single = { action: 'create', subject: 'a' };
    expect(prepareTaskArguments(single)).toBe(single);
  });

  it('leaves strings that are not the expected shape for validation to report', () => {
    expect(prepareTaskArguments({ action: 'create', tasks: 'not json' })).toEqual({
      action: 'create',
      tasks: 'not json',
    });
    expect(prepareTaskArguments({ action: 'create', tasks: ['"just a string"'] })).toEqual({
      action: 'create',
      tasks: ['"just a string"'],
    });
  });
});
