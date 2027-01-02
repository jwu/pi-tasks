import type { Commit, DaemonInfo, Summary, SummaryItem } from './protocol.ts';

async function request(info: DaemonInfo, path: string, signal: AbortSignal, data?: unknown) {
  const response = await fetch(info.localUrl + path, {
    method: data === undefined ? 'GET' : 'POST',
    signal,
    redirect: 'error',
    headers: { 'X-Pi-Local-Key': info.localIPCKey, 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
  });
  if (!response.ok) throw new Error(`UI Hub ${response.status}: ${await response.text()}`);
  return response;
}

export async function call<T>(
  info: DaemonInfo,
  path: string,
  data?: unknown,
  timeout = 5000,
): Promise<T> {
  const res = await request(info, path, AbortSignal.timeout(timeout), data);
  return res.json();
}

type HubEvent =
  | { event: 'session.summary'; data: Summary }
  | { event: 'card.committed'; data: Commit }
  | { event: 'card.read'; data: SummaryItem }
  | { event: 'card.closed'; data: { uid: string } };

export async function* events(
  info: DaemonInfo,
  sessionId: string,
  signal: AbortSignal,
): AsyncGenerator<HubEvent> {
  const res = await request(info, `/api/sessions/${encodeURIComponent(sessionId)}/events`, signal);
  let buffer = '';
  const decoder = new TextDecoder();
  for await (const chunk of res.body!) {
    buffer += decoder.decode(chunk, { stream: true });
    let end;
    while ((end = buffer.indexOf('\n\n')) !== -1) {
      const frame = buffer.slice(0, end);
      buffer = buffer.slice(end + 2);
      const match =
        /^event: (session\.summary|card\.committed|card\.read|card\.closed)\ndata: (.+)$/s.exec(
          frame,
        );
      if (match) yield { event: match[1], data: JSON.parse(match[2]) } as HubEvent;
    }
  }
}
