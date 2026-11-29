import type { IpcMain, IpcMainInvokeEvent, WebContents } from 'electron';
import type { ImageBalanceResult, NaiAuthResult } from '../../naiAuth';
import { IMAGE_SUBSCRIPTION_URL, imageAnlasBalance } from '../../imageAnlas';
import readBoundedJSON from '../vibeResponse';
import type { Provider } from '../../recipeAssistant';
import { wrongProviderKey, isProvider } from '../../recipeAssistant';
import { NaiError } from './errors';
import { NaiTokenStore } from './tokenStore';

export function isTrustedAuthFrame(
  event: IpcMainInvokeEvent,
  contents: WebContents | undefined,
  expectedURL: string,
): boolean {
  if (
    !contents ||
    event.sender !== contents ||
    event.senderFrame !== contents.mainFrame
  )
    return false;
  try {
    const actual = new URL(event.senderFrame.url);
    const expected = new URL(expectedURL);
    return (
      actual.protocol === expected.protocol &&
      actual.host === expected.host &&
      actual.pathname === expected.pathname &&
      !actual.username &&
      !actual.password
    );
  } catch {
    return false;
  }
}

export function registerNaiAuth(
  ipc: Pick<IpcMain, 'handle'>,
  store: NaiTokenStore,
  offline: () => boolean,
  trusted: (event: IpcMainInvokeEvent) => boolean,
  namespace: 'nai-auth' | `${Provider}-auth` = 'nai-auth',
): void {
  const handle = (
    channel: string,
    action: (...args: unknown[]) => ReturnType<NaiTokenStore['status']>,
  ) => {
    ipc.handle(channel, async (event, ...args): Promise<NaiAuthResult> => {
      try {
        if (!trusted(event)) throw new NaiError('UNTRUSTED_SENDER');
        if (offline()) throw new NaiError('OFFLINE');
        const status = await action(...args);
        if (!trusted(event)) throw new NaiError('UNTRUSTED_SENDER');
        if (offline()) throw new NaiError('OFFLINE');
        return { ok: true, status };
      } catch (error) {
        return {
          ok: false,
          code: error instanceof NaiError ? error.code : 'STORE_UNREADABLE',
        };
      }
    });
  };
  handle(`${namespace}-status`, () => store.status());
  handle(`${namespace}-set`, (token, remember) => {
    const provider = namespace.split('-')[0];
    if (isProvider(provider) && wrongProviderKey(provider, token))
      throw new NaiError('WRONG_PROVIDER');
    return store.set(token, remember);
  });
  handle(`${namespace}-clear`, () => store.clear());
  handle(`${namespace}-check`, async () => {
    await store.read();
    return { ...(await store.status()), locallyReadable: true };
  });
}

export function registerImageBalance(
  ipc: Pick<IpcMain, 'handle'>,
  store: NaiTokenStore,
  offline: () => boolean,
  trusted: (event: IpcMainInvokeEvent) => boolean,
  request: (url: string, options: RequestInit) => Promise<Response>,
) {
  ipc.handle('nai-image-balance', async (event): Promise<ImageBalanceResult> => {
    const revision = store.revision;
    const guard = () => {
      if (!trusted(event)) throw new NaiError('UNTRUSTED_SENDER');
      if (offline()) throw new NaiError('OFFLINE');
      if (revision !== store.revision) throw new NaiError('CANCELLED');
    };
    try {
      guard();
      const token = await store.read();
      guard();
      const response = await request(IMAGE_SUBSCRIPTION_URL, {
        headers: { Authorization: `Bearer ${token}` },
        credentials: 'omit',
        redirect: 'error',
        cache: 'no-store',
        signal: AbortSignal.timeout(10000),
      });
      if (!response.ok) {
        await response.body?.cancel().catch(() => undefined);
        guard();
        const denied = response.status === 401 || response.status === 403;
        return { ok: false, code: denied ? 'BALANCE_ACCESS_DENIED' : 'HTTP_ERROR' };
      }
      let balance: number;
      try {
        balance = imageAnlasBalance(await readBoundedJSON(response, 64 * 1024));
      } catch {
        throw new NaiError('RESPONSE_FORMAT');
      }
      guard();
      return { ok: true, balance };
    } catch (error) {
      return { ok: false, code: error instanceof NaiError ? error.code : 'NETWORK' };
    }
  });
}
