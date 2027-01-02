export const REQUIRED_CAPABILITIES = [
  'summary-items',
  'open-link',
  'session-roadmaps',
  'card-links',
  'task-boards',
  'workspace-reviews',
  'file-assets',
  'task-results',
  'result-versions',
  'review-rounds',
  'review-feedback',
  'review-references',
  'review-regions',
  'review-video',
  'review-finalize',
] as const;
export type DaemonCapability = (typeof REQUIRED_CAPABILITIES)[number];

export interface DaemonInfo {
  version: 1;
  capabilities?: string[];
  pid: number;
  bindHost: string;
  port: number;
  localUrl: string;
  lanUrls: string[];
  localIPCKey: string;
  startedAt: string;
}

export function hasRequiredCapabilities(capabilities: unknown): boolean {
  if (!Array.isArray(capabilities)) return false;
  return REQUIRED_CAPABILITIES.every((capability) => capabilities.includes(capability));
}

export type State = Record<string, unknown>;

export interface SessionMetadata {
  sessionId: string;
  sessionName?: string;
  cwd: string;
  gitRemote?: string;
}

export type StepStatus = 'pending' | 'working' | 'need_you' | 'done';
export interface BoardTask {
  id: number;
  subject: string;
  status: StepStatus;
  activeForm?: string;
  needYou?: string;
  blockedBy?: number[];
  agentActivity?: Record<string, string>;
}

export interface Board {
  taskScope?: string;
  sessionId: string;
  cwd: string;
  leafId: string | null;
  tasks: BoardTask[];
  updatedAt: string;
}

export interface Step {
  id: string;
  title: string;
  status: StepStatus;
}

export interface Task extends SessionMetadata {
  goal: string;
  background: string;
  plan: Step[];
  activity: string;
  constraints: string[];
  needYou: string;
  status: StepStatus;
  revision: string;
  updatedAt: string;
  archived?: boolean;
}

export interface CardLink {
  label: string;
  url: string;
  group?: string;
  note?: string;
}

export interface Asset {
  digest: string;
  name: string;
  label?: string;
  bytes: number;
  mime: string;
  width?: number;
  height?: number;
}
export interface Publication extends SessionMetadata {
  cardId: string;
  taskScope?: string;
  taskId?: number;
  images?: { label: string; src?: string; path?: string }[];
  attachments?: { path: string; label?: string }[];
  title: string;
  kind: 'brief' | 'decision';
  summaryMarkdown: string;
  links?: CardLink[];
  html?: string;
  script?: string;
  initialState?: State;
  action?: 'publish' | 'close';
}

export interface Card extends Publication {
  publishedAt?: string;
  assets?: Asset[];
  archived?: boolean;
  restored?: boolean;
  publicationTask?: Task;
  deliveryStatus?: Snapshot['deliveryStatus'];
  uid: string;
  revision: string;
  updatedAt: string;
  status: 'pending' | 'unread' | 'read' | 'committed' | 'dismissed' | 'closed';
}

export function linkedTask(card: Pick<Card, 'cardId' | 'taskId'>) {
  // Older publishers used task-<id>-<slug> as their explicit task namespace.
  const id = card.taskId ?? Number(/^task-([1-9]\d*)-/.exec(card.cardId)?.[1]);
  return Number.isSafeInteger(id) && id > 0 ? id : undefined;
}
export type SummaryItem = Pick<
  Card,
  'taskId' | 'uid' | 'cardId' | 'title' | 'kind' | 'status' | 'updatedAt'
>;

export interface Summary {
  pendingDecisions: number;
  unreadBriefs: number;
  latest?: Pick<Card, 'uid' | 'title'>;
  items: SummaryItem[];
  resultTaskIds: number[];
}

export type PublicAsset = Omit<Asset, 'digest'> & {
  url: string;
  download: string;
  thumbnail?: string;
};

export interface ReviewReference {
  start: number;
  end: number;
  source: 'asset' | 'attachment';
  index: number;
  // Fractions of the original image from its top left after applying display orientation.
  region?: { x: number; y: number; width: number; height: number };
  time?: { startMs: number; endMs?: number };
}

export interface Commit<T = Pick<Asset, 'name' | 'bytes' | 'mime'> & { path: string }> extends Pick<
  Card,
  'uid' | 'cardId' | 'sessionId' | 'title' | 'kind'
> {
  attachments?: T[];
  references?: ReviewReference[];
  revision?: string;
  finalized?: true;
  finalAssetIndex?: number;
  // Only populated for the authenticated session stream.
  finalAsset?: T;
  referenceFiles?: (T & Pick<ReviewReference, 'source' | 'index'> & { label: string })[];
  taskId?: number;
  revisionRequested?: boolean;
  commitId: string;
  commitSeq: number;
  action: 'commit' | 'dismiss';
  committedState: State;
  note: string;
  committedAt: string;
}

export interface Snapshot extends Commit<Asset> {
  revision: string;
  deliveryStatus: 'pending_delivery' | 'delivered';
}

export interface CardDetail {
  card: Card;
  task?: Task;
  historical: boolean;
  answer?: Commit<PublicAsset>;
  publishedAt?: string;
  versions: (Pick<
    Snapshot,
    'revision' | 'title' | 'action' | 'committedAt' | 'deliveryStatus' | 'revisionRequested'
  > & { publishedAt?: string })[];
}

export function isObject(value: unknown): value is State {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

export function isHttpUrl(value: unknown): value is string {
  if (typeof value !== 'string' || !value.trim()) return false;
  try {
    const parsed = new URL(value);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

export function normalizeCardLinks(value: unknown): CardLink[] | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value)) throw new Error('links must be an array');
  if (value.length > 50) throw new Error('links may contain at most 50 entries');
  return value.map((entry, idx) => {
    if (!isObject(entry)) throw new Error(`links[${idx}] must be an object`);
    const label = typeof entry.label === 'string' ? entry.label.trim() : '';
    if (!label) throw new Error(`links[${idx}].label is required`);
    if (label.length > 200) throw new Error(`links[${idx}].label is too long`);
    const rawUrl = typeof entry.url === 'string' ? entry.url.trim() : '';
    if (!isHttpUrl(rawUrl)) throw new Error(`links[${idx}].url must be an absolute http(s) URL`);
    if (entry.group !== undefined && typeof entry.group !== 'string')
      throw new Error(`links[${idx}].group must be a string`);
    if (entry.note !== undefined && typeof entry.note !== 'string')
      throw new Error(`links[${idx}].note must be a string`);
    const group = entry.group?.trim();
    const note = entry.note?.trim();
    const link: CardLink = { label, url: rawUrl };
    if (group) link.group = group.slice(0, 80);
    if (note) link.note = note.slice(0, 240);
    return link;
  });
}

export function validatePublication(p: Publication) {
  for (const key of ['sessionId', 'cardId', 'title', 'summaryMarkdown'] as const) {
    if (typeof p[key] !== 'string' || !p[key].trim()) throw new Error(`${key} is required`);
  }
  if (
    typeof p.cwd !== 'string' ||
    (p.sessionName !== undefined && typeof p.sessionName !== 'string')
  ) {
    throw new Error('Invalid session metadata');
  }
  if (p.kind !== 'brief' && p.kind !== 'decision') throw new Error('Expected brief or decision');
  if (p.action !== undefined && p.action !== 'publish' && p.action !== 'close')
    throw new Error('Invalid action');
  if (p.taskScope !== undefined && typeof p.taskScope !== 'string')
    throw new Error('Invalid task scope');
  if (p.taskId !== undefined && (!Number.isSafeInteger(p.taskId) || p.taskId < 1))
    throw new Error('Invalid task_id');
  const validPath = (path: unknown) =>
    typeof path === 'string' && !!path.trim() && !path.includes('\0');
  if (
    p.attachments !== undefined &&
    (!Array.isArray(p.attachments) ||
      p.attachments.length > 24 ||
      p.attachments.some(
        (a) =>
          !a ||
          !validPath(a.path) ||
          (a.label !== undefined && (typeof a.label !== 'string' || a.label.length > 160)),
      ))
  )
    throw new Error('Expected up to 24 file attachments');
  if (p.images !== undefined) {
    if (
      p.kind !== 'decision' ||
      !Array.isArray(p.images) ||
      p.images.length !== 2 ||
      p.html ||
      p.script ||
      p.images.some(
        (i) =>
          !i ||
          typeof i.label !== 'string' ||
          !i.label.trim() ||
          i.label.length > 80 ||
          i.label === '退回修改' ||
          (i.path !== undefined
            ? !validPath(i.path) || i.src !== undefined
            : typeof i.src !== 'string' ||
              !/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/]+=*$/i.test(i.src)),
      ) ||
      p.images[0].label === p.images[1].label
    )
      throw new Error('Expected two distinct labeled raster images for a decision');
  }
  if (p.html !== undefined && typeof p.html !== 'string') throw new Error('Invalid html');
  if (!p.images && !p.attachments?.length && p.action !== 'close' && !p.html?.trim())
    throw new Error('Supply HTML, an image pair or file attachments');
  if (p.script !== undefined && typeof p.script !== 'string') throw new Error('Invalid script');
  if (p.initialState !== undefined && !isObject(p.initialState))
    throw new Error('Invalid initial_state');
  if (p.links !== undefined) p.links = normalizeCardLinks(p.links);
}

function browserBaseUrl(info: DaemonInfo) {
  return info.lanUrls[0] ?? info.localUrl;
}

export function cardUrls(info: DaemonInfo, uid: string) {
  const path = `/tasks?review=${encodeURIComponent(uid)}`;
  const localUrl = info.localUrl + path;
  const lanUrls = info.lanUrls.map((url) => url + path);
  return { localUrl, lanUrls, url: browserBaseUrl(info) + path };
}

export function cardOpenUrl(info: DaemonInfo, uid: string) {
  return `${browserBaseUrl(info)}/open/${encodeURIComponent(uid)}`;
}
