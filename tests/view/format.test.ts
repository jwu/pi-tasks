import type { Theme } from '@earendil-works/pi-coding-agent';
import { makeTheme } from '@juicesharp/rpiv-test-utils';
import { describe, expect, it } from 'vitest';
import type { Task } from '../../extensions/tool/types.ts';
import { formatCommandTaskLine, formatOverlayTaskLine } from '../../extensions/view/format.ts';

const recordingTheme = makeTheme({
  fg: (color, text) => `<${color}>${text}</${color}>`,
  strikethrough: (text) => `<strike>${text}</strike>`,
}) as unknown as Theme;

function task(overrides: Partial<Task> = {}): Task {
  return {
    id: 1,
    subject: 'quiet task',
    status: 'pending',
    ...overrides,
  };
}

describe('formatOverlayTaskLine — semantic color hierarchy', () => {
  it('keeps pending subjects primary while rendering IDs quietly', () => {
    expect(formatOverlayTaskLine(task(), recordingTheme, true)).toBe(
      '<dim>○</dim> <dim>#1</dim> <text>quiet task</text>',
    );
  });

  it('emphasizes the current task while muting its supporting metadata', () => {
    expect(
      formatOverlayTaskLine(
        task({ status: 'working', activeForm: 'Working', blockedBy: [2, 3] }),
        recordingTheme,
        true,
      ),
    ).toBe(
      '<warning>◐</warning> <dim>#1</dim> <accent>quiet task</accent> <muted>(Working)</muted> <muted>⛓ #2,#3</muted>',
    );
  });

  it('colors the user request marker separately from the title and muted request', () => {
    expect(
      formatOverlayTaskLine(
        task({ status: 'need_you', activeForm: 'Confirm scope' }),
        recordingTheme,
        true,
      ),
    ).toBe(
      '<error>!</error> <dim>#1</dim> <accent>quiet task</accent> <muted>(Confirm scope)</muted>',
    );
  });

  it('mutes and strikes done subjects', () => {
    expect(formatOverlayTaskLine(task({ status: 'done' }), recordingTheme, false)).toBe(
      '<success>✓</success> <strike><muted>quiet task</muted></strike>',
    );
  });
});

describe('task row titles', () => {
  it.each([
    [
      'PR #123 Update the release workflow for all targets',
      'PR #123 Update the release workflow f...',
    ],
    ['Issue #42 修复任务列表布局显示问题并验证回放', 'Issue #42 修复任务列表布局显示问题并...'],
    ['一二三四五六七八九十一二三四五六七八👩‍💻九十甲', '一二三四五六七八九十一二三四五六七八...'],
    ['一二三四五六七八九十一二三四五六七八九十', '一二三四五六七八九十一二三四五六七八九十'],
    ['一二三四五六七八九十一二三四五六七八九十甲', '一二三四五六七八九十一二三四五六七八...'],
    ['A一二三四五六七八九十一二三四五六七八九十', 'A一二三四五六七八九十一二三四五六七八...'],
  ])('formats %s before the activity description', (subject, expected) => {
    const working = task({ subject, status: 'working', activeForm: 'Reviewing' });
    expect(formatOverlayTaskLine(working, recordingTheme, false)).toContain(
      `<accent>${expected}</accent> <muted>(Reviewing)</muted>`,
    );
    expect(formatCommandTaskLine(working)).toBe(`  ◐ #1 ${expected} (Reviewing)`);
  });
});

describe('formatOverlayTaskLine — terminal control characters', () => {
  it('strips escape sequences from subject and activeForm before theming', () => {
    expect(
      formatOverlayTaskLine(
        task({ status: 'working', subject: 'quiet\u001b[2Jtask', activeForm: 'Work\u009bcing' }),
        recordingTheme,
        false,
      ),
    ).toBe('<warning>◐</warning> <accent>quiettask</accent> <muted>(Working)</muted>');
  });
});
