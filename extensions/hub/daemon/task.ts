import { randomUUID } from 'node:crypto';
import { isObject, type State, type Step, type Task } from '../protocol.ts';
import { normalizeRemote } from '../remote.ts';

export class Conflict extends Error {}

function required(value: unknown, field: string, max = 4000) {
  if (typeof value !== 'string' || !value.trim() || value.length > max)
    throw new SyntaxError(`Invalid ${field}`);
  return value.trim();
}

function steps(value: unknown, current?: Step[]): Step[] {
  if (!Array.isArray(value) || !value.length || value.length > 100)
    throw new SyntaxError('Expected 1–100 steps');
  const seen = new Set<string>();
  const plan = current ? [...current] : [];
  for (const entry of value) {
    if (!isObject(entry)) throw new SyntaxError('Invalid step');
    const id = required(entry.id, 'step id', 100);
    if (seen.has(id)) throw new SyntaxError('Duplicate step id');
    seen.add(id);
    const { status } = entry;
    if (
      status !== 'pending' &&
      status !== 'working' &&
      status !== 'need_you' &&
      status !== 'done'
    ) {
      throw new SyntaxError('Invalid step status');
    }
    if (current) {
      const index = plan.findIndex((step) => step.id === id);
      if (index < 0) throw new SyntaxError('Unknown step id');
      plan[index] = { ...plan[index], status };
    } else {
      plan.push({ id, title: required(entry.title, 'step title', 500), status });
    }
  }
  return plan;
}

export function reviseTask(sessionId: string, input: State, current?: Task): Task {
  const { action, revision } = input;
  if (action !== 'set' && action !== 'update' && action !== 'complete')
    throw new SyntaxError('Invalid task action');
  if (revision !== undefined && required(revision, 'revision', 100) !== current?.revision) {
    throw new Conflict('Task changed. Get the current task and reconcile your changes.');
  }
  const base = action === 'set' ? undefined : current;
  if (action !== 'set' && (!base || base.status === 'done'))
    throw new Conflict('Use set to start a task');
  if (input.steps !== undefined && (!base || input.plan !== undefined))
    throw new SyntaxError('Use steps only to patch the current plan');
  const plan =
    input.steps !== undefined
      ? steps(input.steps, base!.plan)
      : input.plan === undefined && base
        ? base.plan
        : steps(input.plan);
  function text(key: 'background' | 'activity' | 'needYou') {
    const value = input[key] === undefined ? (base?.[key] ?? '') : input[key];
    if (typeof value !== 'string' || value.length > 8000) throw new SyntaxError(`Invalid ${key}`);
    return value.trim();
  }
  const needYou = text('needYou');
  const constraints =
    input.constraints === undefined ? (base?.constraints ?? []) : input.constraints;
  if (!Array.isArray(constraints) || constraints.length > 50)
    throw new SyntaxError('Invalid constraints');
  if (input.sessionName !== undefined && typeof input.sessionName !== 'string')
    throw new SyntaxError('Invalid session name');
  const status =
    action === 'complete'
      ? 'done'
      : needYou || plan.some((s) => s.status === 'need_you')
        ? 'need_you'
        : plan.every((s) => s.status === 'pending')
          ? 'pending'
          : 'working';
  return {
    sessionId,
    sessionName: input.sessionName ?? current?.sessionName,
    cwd: required(input.cwd === undefined ? current?.cwd : input.cwd, 'cwd'),
    gitRemote:
      input.gitRemote === undefined && input.cwd === undefined
        ? current?.gitRemote
        : normalizeRemote(input.gitRemote),
    goal: required(input.goal === undefined ? base?.goal : input.goal, 'goal'),
    background: text('background'),
    plan,
    activity: text('activity'),
    constraints: constraints.map((value) => required(value, 'constraint')),
    needYou: status === 'done' ? '' : needYou,
    status,
    revision: randomUUID(),
    updatedAt: new Date().toISOString(),
    archived: status === 'done' || !!base?.archived,
  };
}
