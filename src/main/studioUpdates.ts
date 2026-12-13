import fs from 'fs';
import os from 'os';
import type { IpcMain, IpcMainInvokeEvent } from 'electron';
import type {
  StableRelease,
  UpdateClient,
  UpdateStatus,
} from '../studioUpdates';

const repository = 'HyunnJg/NAI-Window-Studio';
const page = `https://github.com/${repository}`;
const links = {
  latest: `${page}/releases/latest`,
  history: `${page}/releases`,
  feedback: `${page}/issues/new`,
};
const day = 24 * 60 * 60 * 1000;
const stable = /^(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})$/;
const notesLimit = 12000;

export function isNewer(current: string, latest: string) {
  const [base, prerelease] = current.split('+')[0].split('-');
  if (!stable.test(base) || !stable.test(latest)) return false;
  const installed = base.split('.').map(Number);
  const target = latest.split('.').map(Number);
  const index = target.findIndex((n, i) => n !== installed[i]);
  return index < 0 ? !!prerelease : target[index] > installed[index];
}

type ReleaseRequest = (
  url: string,
  options: NonNullable<Parameters<typeof fetch>[1]>,
) => Promise<Response>;

async function getRelease(request: ReleaseRequest) {
  const response = await request(
    `https://api.github.com/repos/${repository}/releases/latest`,
    {
      headers: {
        Accept: 'application/vnd.github+json',
        'User-Agent': 'NAI-Window-Studio',
      },
      redirect: 'error',
      credentials: 'omit',
      signal: AbortSignal.timeout(8000),
    },
  );
  if (response.status === 403 || response.status === 429) return 'limit';
  if (!response.ok) return 'network';
  if (!response.body) return 'invalid';
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    // eslint-disable-next-line no-await-in-loop
    const chunk = await reader.read();
    if (chunk.done) break;
    size += chunk.value.length;
    if (size > 512 * 1024) {
      return reader.cancel().then(() => 'invalid' as const);
    }
    chunks.push(chunk.value);
  }
  const data = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  const version =
    typeof data?.tag_name === 'string' ? data.tag_name.replace(/^v/, '') : '';
  if (
    !stable.test(version) ||
    data.draft !== false ||
    data.prerelease !== false
  )
    return 'invalid';
  // Release text is always displayed as plain text. Ignore all URLs and assets.
  const text = typeof data.body === 'string' ? data.body.trim() : '';
  const notes =
    text.length > notesLimit ? `${text.slice(0, notesLimit - 1)}…` : text;
  return { version, notes };
}

interface Preferences {
  automatic: boolean;
  attemptedAt: number;
  latest?: StableRelease;
}

function readPreferences(file: string): Preferences {
  const empty = { automatic: false, attemptedAt: 0 };
  if (!fs.existsSync(file)) return empty;
  try {
    if (fs.statSync(file).size > 100000) return empty;
    const { automatic, attemptedAt, latest } = JSON.parse(
      fs.readFileSync(file, 'utf8'),
    );
    if (
      automatic !== true ||
      !Number.isSafeInteger(attemptedAt) ||
      attemptedAt < 0
    )
      return empty;
    const prefs: Preferences = { automatic, attemptedAt };
    if (
      typeof latest?.version === 'string' &&
      stable.test(latest.version) &&
      Number.isSafeInteger(latest.checkedAt) &&
      latest.checkedAt > 0 &&
      typeof latest.notes === 'string' &&
      latest.notes.length <= notesLimit
    ) {
      prefs.latest = {
        version: latest.version,
        checkedAt: latest.checkedAt,
        notes: latest.notes,
      };
    }
    return prefs;
  } catch {
    return empty;
  }
}

interface Options {
  file: string;
  current: string;
  offline: boolean;
  packaged: boolean;
  openExternal: (url: string) => Promise<void>;
  request?: ReleaseRequest;
  now?: () => number;
}

export function createUpdates({
  file,
  current,
  offline,
  packaged,
  openExternal,
  request = fetch,
  now = Date.now,
}: Options): UpdateClient {
  const system = `${process.platform === 'win32' ? 'Windows' : os.type()} ${os.release()} ${process.arch}`;
  let prefs = readPreferences(file);
  let pending: Promise<UpdateStatus> | undefined;
  const status = (error?: UpdateStatus['error']): UpdateStatus => ({
    current,
    system,
    automatic: prefs.automatic,
    latest: prefs.latest,
    available: !!prefs.latest && isNewer(current, prefs.latest.version),
    error,
  });
  const save = (next: Preferences) => {
    try {
      fs.writeFileSync(
        `${file}.tmp`,
        JSON.stringify(next.automatic ? next : { automatic: false }),
      );
      fs.renameSync(`${file}.tmp`, file);
      prefs = next;
      return true;
    } catch {
      return false;
    }
  };
  const check = async (): Promise<UpdateStatus> => {
    const attemptedAt = now();
    // Reserve the daily check before I/O, including when GitHub is unavailable.
    if (prefs.automatic && !save({ ...prefs, attemptedAt }))
      return status('storage');
    try {
      const result = await getRelease(request);
      if (typeof result === 'string') return status(result);
      prefs = {
        ...prefs,
        attemptedAt,
        latest: { ...result, checkedAt: now() },
      };
      if (prefs.automatic && !save(prefs)) return status('storage');
      return status();
    } catch (error) {
      return status(error instanceof SyntaxError ? 'invalid' : 'network');
    }
  };
  return {
    status: async () => status(),
    check: async (trigger) => {
      if (offline) return status('offline');
      if (trigger !== 'manual' && trigger !== 'startup')
        throw Error('Invalid trigger');
      if (pending) return pending;
      const elapsed = now() - prefs.attemptedAt;
      if (
        trigger === 'startup' &&
        (!packaged ||
          !prefs.automatic ||
          (prefs.attemptedAt > 0 && elapsed >= 0 && elapsed < day))
      )
        return status();
      pending = check().finally(() => {
        pending = undefined;
      });
      return pending;
    },
    setAutomatic: async (enabled) => {
      if (typeof enabled !== 'boolean' || (offline && enabled))
        return status('offline');
      return save({ ...prefs, automatic: enabled })
        ? status()
        : status('storage');
    },
    open: async (target) => {
      if (
        offline ||
        typeof target !== 'string' ||
        !Object.hasOwn(links, target)
      )
        return false;
      try {
        await openExternal(links[target]);
        return true;
      } catch {
        return false;
      }
    },
  };
}

export function registerStudioUpdates(
  ipc: IpcMain,
  trusted: (event: IpcMainInvokeEvent) => boolean,
  options: Options,
) {
  const client = createUpdates(options);
  ipc.handle('studio-updates', (event, action, value) => {
    if (!trusted(event)) throw Error('Untrusted sender');
    switch (action) {
      case 'status':
        return client.status();
      case 'check':
        return client.check(value);
      case 'automatic':
        return client.setAutomatic(value);
      case 'open':
        return client.open(value);
      default:
        throw Error('Invalid update operation');
    }
  });
}
