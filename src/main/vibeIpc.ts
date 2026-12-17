import { ipcMain, safeStorage } from 'electron';
import path from 'path';
import type { ProjectService } from './projects/projectService';
import { registerNaiAuth } from './nai/authIpc';
import { NaiTokenStore } from './nai/tokenStore';
import { normalizeVertexAccount } from './vertexAccount';
import { PROVIDERS } from '../recipeAssistant';
import type { Provider } from '../recipeAssistant';
import registerGeminiCuts from './geminiCuts';
import { modelCatalog } from './vibeCatalog';
import { compatibleKeys } from './compatibleKeys';
import type { CompatibleConnection } from '../vibeConnection';
import { usageBook } from './vibeUsage';
import registerReview from './vibeReview';

export function registerVibeIpc(
  userData: string,
  offline: () => boolean,
  trustedFrame: (event: Electron.IpcMainInvokeEvent) => boolean,
  projectService: ProjectService,
) {
  const keys = new Map<Provider, NaiTokenStore>();
  for (const provider of PROVIDERS) {
    const store = new NaiTokenStore(
      path.join(userData, 'auth', `${provider}-key.v1.json`),
      safeStorage, process.platform, `sdstudio-${provider}-key`,
      provider === 'vertexAccount' ? normalizeVertexAccount : undefined,
    );
    keys.set(provider, store);
    registerNaiAuth(ipcMain, store, offline, trustedFrame, `${provider}-auth`);
  }
  const customKeys = compatibleKeys(ipcMain, path.join(userData, 'auth'), safeStorage,
    event => trustedFrame(event) && !offline());
  const readProvider = (provider: Provider, connection?: CompatibleConnection) =>
    provider === 'compatible' ? customKeys.read(connection) : keys.get(provider)!.read();
  const catalog = modelCatalog(readProvider);
  const usage = usageBook(path.join(userData, 'vibe-months.v1.json'));
  ipcMain.handle('vibe-models', (event, provider, refresh, connection) =>
    catalog(provider, refresh === true, () => trustedFrame(event) && !offline(), connection));
  ipcMain.handle('vibe-months', event => trustedFrame(event) ? usage.summary() : undefined);
  registerGeminiCuts(ipcMain, readProvider, offline, trustedFrame, undefined, usage.record);
  registerReview(ipcMain, projectService, readProvider, offline, trustedFrame, undefined, usage.record);

  return () => {
    for (const store of keys.values()) store.lock();
    customKeys.lock();
  };
}
