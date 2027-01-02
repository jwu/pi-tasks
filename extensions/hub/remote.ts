// Grouping only. Never retain userinfo, query strings, fragments or local filesystem remotes.
export function normalizeRemote(value: unknown): string | undefined {
  if (typeof value !== 'string' || value.length > 2048) return;
  const remote = value.trim();
  let host: string, path: string;
  if (/^(https?|ssh|git):\/\//i.test(remote)) {
    let url: URL;
    try {
      url = new URL(remote);
    } catch {
      return;
    }
    host = url.protocol === 'ssh:' && url.port === '22' ? url.hostname : url.host;
    path = url.pathname.slice(1);
  } else {
    const match = /^(?:[^@\s/]+@)?([\w.-]+(?::\d+)?)(?::|\/)([^?#]+)/.exec(remote);
    if (!match || (match[1].length === 1 && remote[1] === ':')) return;
    [, host, path] = match;
    // scp syntax accepts an absolute repository path (host:/srv/team/repo.git).
    if (path.startsWith('/') && !remote.includes('://')) path = path.slice(1);
  }
  path = path.replace(/\/+$/, '').replace(/\.git$/, '');
  if (
    /^\.{1,2}$/.test(host) ||
    !/^[\w.-]+(:\d+)?$/.test(host) ||
    !path.split('/').every((part) => /^[\w.-]+$/.test(part) && !/^\.{1,2}$/.test(part))
  )
    return;
  return `${host.toLowerCase()}/${path}`;
}
