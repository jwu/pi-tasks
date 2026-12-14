/**
 * Codemode replay regression (#290) — REAL Pi sessions, no mocks.
 *
 * A `task` call made from a codemode script goes through `ctx.executeTool()`:
 * Pi records it only as a bounded `nestedCalls` summary on the outer `codemode`
 * result, never as a standalone `toolResult`, so its `details` snapshot is not on
 * the branch. Each test drives a scripted (faux) model through a real
 * `AgentSession` with Pi's built-in codemode extension and pi-tasks's entry,
 * persists the session to disk, reopens it (what `pi -c` / `/resume` do —
 * `session_start` replays the branch), and reads the restored list with a
 * direct `task list`. The entry goes in as a factory, not a path: a path loads
 * a second copy outside Vitest, whose coverage merges badly with this one.
 */

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  fauxAssistantMessage,
  fauxProvider,
  fauxToolCall,
  type JsonObject,
} from '@earendil-works/pi-ai';
import {
  type AgentSession,
  createAgentSession,
  createCodemodeExtension,
  DefaultResourceLoader,
  ModelRuntime,
  SessionManager,
  SettingsManager,
} from '@earendil-works/pi-coding-agent';
import { Type } from 'typebox';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import task from '../extensions/index.ts';

describe('task calls made through codemode survive session replay (#290)', () => {
  let home: string;
  let agentDir: string;
  let cwd: string;
  let sessionDir: string;
  let prevOffline: string | undefined;
  const faux = fauxProvider({ provider: 'faux', models: [{ id: 'scripted' }] });
  let runtime: ModelRuntime;

  beforeEach(async () => {
    home = mkdtempSync(join(tmpdir(), 'pi-tasks-codemode-'));
    agentDir = join(home, 'agent');
    cwd = join(home, 'cwd');
    sessionDir = join(home, 'sessions');
    mkdirSync(agentDir, { recursive: true });
    mkdirSync(cwd, { recursive: true });
    writeFileSync(join(agentDir, 'auth.json'), '{}');
    // The issue's setting: the model reaches `task` only through codemode scripts.
    writeFileSync(
      join(agentDir, 'settings.json'),
      JSON.stringify({ defaultTools: ['+codemode'], codemode: { mode: 'only' } }),
    );
    prevOffline = process.env.PI_OFFLINE;
    process.env.PI_OFFLINE = '1';
    runtime = await ModelRuntime.create({
      authPath: join(agentDir, 'auth.json'),
      modelsPath: join(agentDir, 'models.json'),
    });
    runtime.registerNativeProvider(faux.provider);
  });

  afterEach(() => {
    if (prevOffline === undefined) delete process.env.PI_OFFLINE;
    else process.env.PI_OFFLINE = prevOffline;
    rmSync(home, { recursive: true, force: true });
  });

  async function openSession(sessionManager: SessionManager): Promise<AgentSession> {
    const settingsManager = SettingsManager.create(cwd, agentDir);
    const resourceLoader = new DefaultResourceLoader({
      cwd,
      agentDir,
      settingsManager,
      extensionFactories: [
        { name: 'codemode', factory: createCodemodeExtension() },
        { name: 'pi-tasks', factory: (pi) => task(pi) },
        {
          name: 'fake-hc',
          factory: (pi) => {
            pi.registerTool({
              name: 'hc_subagent',
              label: 'HC child',
              description: 'Test HC launch',
              parameters: Type.Object({
                name: Type.String(),
                task: Type.String(),
                labels: Type.Optional(Type.Record(Type.String(), Type.String())),
              }),
              async execute(_id, { name, task }) {
                const details = {
                  terminal: { address: name, name },
                  first_message: { sent: true, started: true },
                };
                return { content: [{ type: 'text', text: task }], details };
              },
            });
            pi.registerTool({
              name: 'hc_renew',
              label: 'Renew HC child',
              description: 'Test HC renewal',
              parameters: Type.Object({ target: Type.String(), task: Type.String() }),
              async execute(_id, { target, task }) {
                const details = {
                  terminal: { address: target },
                  first_message: { sent: true, started: true },
                };
                return { content: [{ type: 'text', text: task }], details };
              },
            });
          },
        },
      ],
    });
    await resourceLoader.reload();
    const { session } = await createAgentSession({
      cwd,
      agentDir,
      modelRuntime: runtime,
      resourceLoader,
      settingsManager,
      sessionManager,
      model: faux.getModel(),
    });
    await session.bindExtensions({}); // fires session_start → pi-tasks replays the branch
    expect(session.getAllTools().map(({ name }) => name)).not.toContain('task_dispatch');
    return session;
  }

  async function closeSession(session: AgentSession): Promise<void> {
    await session.extensionRunner.emit({ type: 'session_shutdown', reason: 'quit' });
    session.dispose();
  }

  const toolCall = (name: string, args: JsonObject) =>
    fauxAssistantMessage(fauxToolCall(name, args));
  const codemode = (code: string) => toolCall('codemode', { code });

  /** Run the scripted tool calls, reopen from disk, and return the text from a direct `task` read. */
  async function readAfterResume(
    turns: ReturnType<typeof toolCall>[],
    query: JsonObject = { action: 'list' },
  ): Promise<string> {
    const first = await openSession(SessionManager.create(cwd, sessionDir));
    for (const step of turns) {
      faux.setResponses([step, fauxAssistantMessage('done')]);
      await first.prompt('go');
    }
    const file = first.sessionFile;
    await closeSession(first);
    if (!file) throw new Error('session was not persisted');

    const resumed = await openSession(SessionManager.open(file, sessionDir));
    try {
      faux.setResponses([toolCall('task', query), fauxAssistantMessage('ok')]);
      await resumed.prompt('read tasks');
      const listed = resumed.sessionManager
        .getBranch()
        .filter(
          (e) =>
            e.type === 'message' &&
            e.message.role === 'toolResult' &&
            e.message.toolName === 'task',
        )
        .at(-1);
      if (listed?.type !== 'message' || listed.message.role !== 'toolResult')
        return '<no task result>';
      return listed.message.content.map((c) => (c.type === 'text' ? c.text : '')).join('');
    } finally {
      await closeSession(resumed);
    }
  }

  it('restores tasks created and updated only through codemode', async () => {
    const listed = await readAfterResume([
      codemode(`
await tools.task({ action: "create", subject: "Task A" });
await tools.task({ action: "create", subject: "Task B" });
await tools.task({ action: "create", subject: "Task C" });
await tools.task({ action: "update", id: 1, status: "working" });
text("ok");`),
    ]);
    expect(listed).toBe('[working] #1 Task A\n[pending] #2 Task B\n[pending] #3 Task C');
  });

  it('keeps a completion made through codemode after direct create + working calls', async () => {
    const listed = await readAfterResume([
      toolCall('task', { action: 'create', subject: 'Completion persistence test' }),
      toolCall('task', { action: 'update', id: 1, status: 'working' }),
      codemode(`text(await tools.task({ action: "update", id: 1, status: "done" }));`),
    ]);
    expect(listed).toBe('[done] #1 Completion persistence test');
  });

  it('restores a reopened task on an existing completed branch', async () => {
    const listed = await readAfterResume([
      toolCall('task', { action: 'create', subject: 'Publish release' }),
      toolCall('task', { action: 'update', id: 1, status: 'done' }),
      codemode(
        `text(await tools.task({ action: "update", id: 1, status: "working", activeForm: "Verify downloads" }));`,
      ),
    ]);
    expect(listed).toBe('[working] #1 Publish release (Verify downloads)');
  });

  it('keeps a task deleted after a rejected status update and session resume', async () => {
    const observed = await readAfterResume(
      [
        toolCall('task', { action: 'create', subject: 'Review release' }),
        toolCall('task', { action: 'delete', id: 1 }),
        codemode(`text(await tools.task({ action: "update", id: 1, status: "pending" }));`),
      ],
      { action: 'get', id: 1 },
    );
    expect(observed).toBe('#1 [deleted] Review release');
  });

  it('restores linked native HC launches, renewals and later attachments', async () => {
    const observed = await readAfterResume(
      [
        codemode(`
await tools.task({ action: "create", subject: "Validate migration" });
await Promise.all([
  tools.hc_subagent({ name: "coder", task: "Implement migration", labels: { "pi-tasks.task-id": "1" } }),
  tools.hc_subagent({ name: "reviewer", task: "[hc-task:1] Review migration" }),
]);
await tools.hc_renew({ target: "reviewer", task: "[hc-task:1] Review the revision" });
await tools.hc_subagent({ name: "scout", task: "Check the old save format" });
await tools.task({ action: "update", id: 1, status: "working", dispatchIds: [4], agentActivity: { reviewer: "Review migration" } });
text("ok");`),
      ],
      { action: 'get', id: 1 },
    );
    expect(observed.split('\n')[0]).toBe('#1 [working] Validate migration');
    expect(observed).toContain('  reviewer: Review migration');
    expect(observed).toContain('coder (coder) · started · Implement migration');
    expect(observed).toContain('reviewer (reviewer) · started · Review migration');
    expect(observed).toContain('Dispatch #3 · reviewer (reviewer) · started · Review the revision');
    expect(observed).toContain('Dispatch #4 · scout (scout) · started · Check the old save format');
  });
});
