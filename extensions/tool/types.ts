import { type Static, type TUnsafe, Type } from 'typebox';

/**
 * A `{ type: "string", enum }` schema, the form Google's API and other providers accept where
 * anyOf/const unions fail. Local rather than pi-ai's `StringEnum`, whose return type changed in
 * Pi 1.5 to one typebox's `Static` reads as `unknown`; the JSON sent is the same on any Pi.
 */
function StringEnum<const T extends readonly string[]>(
  values: T,
  options?: { description?: string },
): TUnsafe<T[number]> {
  return Type.Unsafe<T[number]>({ type: 'string', enum: values, ...options });
}

// ---------------------------------------------------------------------------
// Tool / command identity — verbatim string boundaries.
// Tool name "task" is the persistence key for branch replay (filtering
// `toolResult.toolName === "task"`) AND the permissions entry at
// `templates/pi-permissions.jsonc:26`. DO NOT rename.
// ---------------------------------------------------------------------------

export const TOOL_NAME = 'task';
export const TOOL_LABEL = 'Task';
export const COMMAND_NAME = 'tasks';

/**
 * Custom session-entry type carrying the `details` snapshot of every
 * state-changing `task` call — the replay source that survives calls made
 * through another tool (`ctx.executeTool`, e.g. Pi's codemode), whose results
 * never land on the branch as standalone `toolResult` messages. Persistence key
 * for branch replay, like `TOOL_NAME`. DO NOT rename.
 */
export const STATE_ENTRY_TYPE = 'pi-tasks-state';

// ---------------------------------------------------------------------------
// User-facing strings (kept stable for /tasks UX parity).
// ---------------------------------------------------------------------------

export const ERR_REQUIRES_INTERACTIVE = '/tasks requires interactive mode';
export const MSG_NO_TASKS = 'No tasks yet. Ask the agent to add some!';

// ---------------------------------------------------------------------------
// Public domain types
// ---------------------------------------------------------------------------

export const TASK_STATUSES = ['pending', 'working', 'need_you', 'done', 'deleted'] as const;
export type TaskStatus = (typeof TASK_STATUSES)[number];

export type TaskAction = 'create' | 'update' | 'list' | 'get' | 'delete' | 'clear';

export interface Task {
  id: number;
  subject: string;
  description?: string;
  activeForm?: string;
  status: TaskStatus;
  blockedBy?: number[];
  owner?: string;
  metadata?: Record<string, unknown>;
  needYou?: string;
  agentActivity?: Record<string, string>;
}

export interface HcDispatch {
  id: number;
  callId: string;
  taskId?: number;
  address: string;
  name?: string;
  summary: string;
  delivery: 'started' | 'failed' | 'unconfirmed';
}

/**
 * Persistence + replay snapshot. Every successful `task` tool call returns this
 * shape under `details`; `state/replay.ts` reads the latest one from the branch
 * to reconstruct module state. Field order and field names are pinned by
 * cross-version replay compatibility.
 */
export interface TaskDetails {
  action: TaskAction;
  params: Record<string, unknown>;
  tasks: Task[];
  nextId: number;
  hcDispatches?: HcDispatch[];
  error?: string;
}

/**
 * Open-shape input bag the reducer accepts. Stays an interface so the index
 * signature (`[key: string]: unknown`) lets the runtime pass through TypeBox
 * `Static<typeof TaskParamsSchema>` without `as` casts.
 */
/** One item in a batch `create` `tasks[]` payload. Same create-shaped fields as a single create, minus nested `tasks`. */
export interface CreateTaskInput {
  subject: string;
  description?: string;
  activeForm?: string;
  blockedBy?: number[];
  owner?: string;
  metadata?: Record<string, unknown>;
}

export interface TaskMutationParams {
  [key: string]: unknown;
  subject?: string;
  description?: string;
  activeForm?: string;
  status?: TaskStatus;
  blockedBy?: number[];
  addBlockedBy?: number[];
  removeBlockedBy?: number[];
  owner?: string;
  metadata?: Record<string, unknown>;
  id?: number;
  includeDeleted?: boolean;
  needYou?: string;
  dispatchIds?: number[];
  agentActivity?: Record<string, string>;
  /** Batch create items. One-of with `subject` on `create`. */
  tasks?: CreateTaskInput[];
}

// ---------------------------------------------------------------------------
// TypeBox parameter schema — every `description` doubles as LLM-facing prompt
// copy. Field order and wording are pinned by registration tests.
// ---------------------------------------------------------------------------

const TASK_SUBJECT_DESCRIPTION =
  'Title for one verifiable outcome. Prefer Issue #<number> <GitHub title> for a tracked issue, then PR #<number> <GitHub title> for a tracked pull request, then a short, verb-led title. Preserve original GitHub titles.';
const TASK_ACTIVE_FORM_DESCRIPTION =
  'Short phrase naming the step underway (e.g. testing legacy saves). Update when the step changes. The UI adds parentheses.';

const CreateTaskInputSchema = Type.Object({
  subject: Type.String({ description: TASK_SUBJECT_DESCRIPTION }),
  description: Type.Optional(Type.String({ description: 'Long-form task description' })),
  activeForm: Type.Optional(Type.String({ description: TASK_ACTIVE_FORM_DESCRIPTION })),
  blockedBy: Type.Optional(
    Type.Array(Type.Number(), {
      description:
        'Existing task ids this item waits on. Cannot name another item in this same batch; create the prerequisite first, then the dependent with blockedBy.',
    }),
  ),
  owner: Type.Optional(Type.String({ description: 'Agent/owner assigned to this task' })),
  metadata: Type.Optional(
    Type.Record(Type.String(), Type.Unknown(), {
      description: 'Arbitrary metadata',
    }),
  ),
});

export const TaskParamsSchema = Type.Object({
  action: StringEnum(['create', 'update', 'list', 'get', 'delete', 'clear'] as const, {
    description:
      'Required in every call — the operation to perform: create (one task by subject, or several with tasks[]), update (change an existing task by id), list, get (one task by id), delete (tombstone by id), clear (reset all).',
  }),
  subject: Type.Optional(
    Type.String({
      description: `${TASK_SUBJECT_DESCRIPTION} Required for create unless tasks[] is set.`,
    }),
  ),
  description: Type.Optional(Type.String({ description: 'Long-form task description' })),
  activeForm: Type.Optional(Type.String({ description: TASK_ACTIVE_FORM_DESCRIPTION })),
  status: Type.Optional(
    StringEnum(TASK_STATUSES, {
      description:
        "Set this task's status (update): one of pending, working, need_you, done, deleted. When action is list, filters returned tasks by this status.",
    }),
  ),
  blockedBy: Type.Optional(
    Type.Array(Type.Number(), {
      description: 'Initial blockedBy ids (create only)',
    }),
  ),
  addBlockedBy: Type.Optional(
    Type.Array(Type.Number(), {
      description: 'Task ids to add to blockedBy (update only, additive merge)',
    }),
  ),
  removeBlockedBy: Type.Optional(
    Type.Array(Type.Number(), {
      description: 'Task ids to remove from blockedBy (update only, additive merge)',
    }),
  ),
  owner: Type.Optional(Type.String({ description: 'Agent/owner assigned to this task' })),
  metadata: Type.Optional(
    Type.Record(Type.String(), Type.Unknown(), {
      description: 'Arbitrary metadata; pass null value for a key to delete that key on update',
    }),
  ),
  needYou: Type.Optional(
    Type.String({
      maxLength: 500,
      description:
        'Update only. For a new task, create it first, then pass the returned id and this short, actionable request (e.g. Choose save formats) to update. The task row shows up to 20 characters in parentheses. A nonempty value enters need_you. An empty value returns a waiting task to working.',
    }),
  ),
  dispatchIds: Type.Optional(
    Type.Array(Type.Integer({ minimum: 1 }), {
      minItems: 1,
      uniqueItems: true,
      description:
        'HC dispatch IDs to assign or reassign to this task on update. Use list to find unassigned dispatches.',
    }),
  ),
  id: Type.Optional(
    Type.Number({
      description: 'Task id (required for update, get, delete)',
    }),
  ),
  agentActivity: Type.Optional(
    Type.Record(Type.String({ pattern: '^[a-zA-Z0-9_-]+$' }), Type.String({ minLength: 1 }), {
      additionalProperties: false,
      description:
        'Replace the displayed subagent actions (update only), keyed by address. Use short phrases, up to 20 characters. Pass {} to clear the actions and show activeForm.',
    }),
  ),
  includeDeleted: Type.Optional(
    Type.Boolean({
      description:
        'If true, list action returns deleted (tombstoned) tasks as well. Default: false.',
    }),
  ),
  tasks: Type.Optional(
    Type.Array(CreateTaskInputSchema, {
      description:
        'Batch create: independent tasks in one call, one-of with subject. The whole list is validated then committed together. Items cannot blockedBy each other; create the prerequisite first, then the dependent with blockedBy.',
    }),
  ),
});

export type TaskParams = Static<typeof TaskParamsSchema>;
