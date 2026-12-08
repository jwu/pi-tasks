import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type { TaskState } from '../state/state.ts';

const execFileAsync = promisify(execFile);

export function hasWorkingHcTask(state: TaskState): boolean {
  const working = new Set(
    state.tasks.filter(({ status }) => status === 'working').map(({ id }) => id),
  );
  return (
    state.hcDispatches?.some(
      ({ taskId, delivery }) =>
        taskId !== undefined && working.has(taskId) && delivery === 'started',
    ) ?? false
  );
}

export async function readWorkingHcAddresses(signal?: AbortSignal): Promise<Set<string>> {
  const parent = process.env.HC_TERMINAL_ID;
  if (!parent) return new Set();

  try {
    const { stdout } = await execFileAsync(
      'hc',
      ['ls', '--json', '--label', 'pi-herdr-agents=agent'],
      {
        signal,
        timeout: 2_000,
      },
    );
    const { terminals } = JSON.parse(stdout) as {
      terminals: { address: string; parent?: string; state: string; status?: string }[];
    };
    return new Set(
      terminals
        .filter(
          (terminal) =>
            terminal.parent === parent &&
            terminal.state === 'live' &&
            terminal.status === 'working',
        )
        .map(({ address }) => address),
    );
  } catch {
    return new Set();
  }
}
