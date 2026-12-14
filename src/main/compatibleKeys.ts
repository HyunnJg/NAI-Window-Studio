import { createHash } from 'node:crypto';
import { join } from 'node:path';
import type { IpcMain, IpcMainInvokeEvent, SafeStorage } from 'electron';
import { wrongProviderKey } from '../recipeAssistant';
import { compatibleConnection } from '../vibeConnection';
import type { NaiAuthResult } from '../naiAuth';
import { NaiTokenStore } from './nai/tokenStore';
import { NaiError, validateToken } from './nai/errors';

// No access to built-in provider stores. A different port or path is a different connection.
export function compatibleKeys(
  ipc: Pick<IpcMain, 'handle'>, directory: string, storage: SafeStorage,
  allowed: (event: IpcMainInvokeEvent) => boolean,
) {
  const stores = new Map<string, NaiTokenStore>();
  function storeFor(base: string, retain = true) {
    const id = createHash('sha256').update(base).digest('hex');
    let store = stores.get(id);
    if (!store) {
      store = new NaiTokenStore(join(directory, 'compatible-' + id + '.json'), storage,
        process.platform, 'sdstudio-compatible-' + id, value => {
          const key = validateToken(value);
          if (wrongProviderKey('compatible', key))
            throw new NaiError('WRONG_PROVIDER');
          return key;
        });
      // Typing a URL can produce many valid prefixes. A status query needs no new session.
      if (retain) stores.set(id, store);
    }
    return { id, store };
  }
  ipc.handle('vibe-compatible-key', async (event, input, op, value, remember): Promise<NaiAuthResult> => {
    try {
      if (!allowed(event)) throw new NaiError('OFFLINE');
      const connection = compatibleConnection(input);
      if (connection?.auth !== 'bearer' || !['status','set','clear'].includes(op))
        throw new NaiError('INVALID_INPUT');
      const { id, store } = storeFor(connection.baseUrl, op === 'set');
      const pending = op === 'set' ? store.set(value, remember) :
        op === 'clear' ? store.clear() : store.status();
      const revision = store.revision;
      const status = await pending;
      if (op === 'clear' && !status.configured && revision === store.revision && stores.get(id) === store)
        stores.delete(id);
      if (!allowed(event)) throw new NaiError('OFFLINE');
      return { ok:true, status };
    } catch (error) {
      return { ok:false, code:error instanceof NaiError ? error.code : 'STORE_UNREADABLE' };
    }
  });
  return {
    async read(input: unknown) {
      const connection = compatibleConnection(input);
      if (!connection) throw new NaiError('INVALID_INPUT');
      if (connection.auth === 'none') return '';
      return storeFor(connection.baseUrl).store.read();
    },
    lock() { for (const store of stores.values()) store.lock(); },
  };
}
