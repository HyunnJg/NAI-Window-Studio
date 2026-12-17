import { app, ipcMain, safeStorage, session, type BrowserWindow } from 'electron';
import log from 'electron-log';
import path from 'path';
import { shutdownDesktop } from './desktopStartup';
import { resolveHtmlPath } from './util';
import { registerPreferences, type readConfig } from './config';
import { registerNetworkMode, type NetworkModeSettings } from './networkMode';
import { registerDesktopUpdates } from './desktopUpdates';
import { registerProjectTools } from './desktopProjects';
import { registerVibeIpc } from './vibeIpc';
import { installOfflineRequestGuard } from './offlineNetwork';
import { NaiTokenStore } from './nai/tokenStore';
import { registerNaiAuth, registerImageBalance, isTrustedAuthFrame } from './nai/authIpc';
import { registerDirectorTools } from './nai/directorToolsIpc';
import { GenerationJournal } from './nai/generationJournal';
import { WorkspaceGeneration } from './nai/workspaceGeneration';
import { clearStudioMcpSession, registerStudioMcp } from './studioMcp';
import { registerGeneration } from './nai/generationIpc';
import { createNaiTransport } from './nai/electronTransport';
import { firstGenerationObserver } from './nai/generationDiagnostics';
import { ProjectService } from './projects/projectService';
import { startTagSearch } from './tagSearchClient';

interface DesktopOptions {
  getWindow: () => BrowserWindow | null;
  configPath: string;
  config: Awaited<ReturnType<typeof readConfig>>;
  dataDir: string;
  isDevelopment: boolean;
  networkMode: NetworkModeSettings;
  offline: () => boolean;
  quitForUpdate: () => void;
}

// Register once per process. Each call from a renderer must still match the current window.
export function registerDesktopIpc({
  getWindow, configPath, config, dataDir, isDevelopment, networkMode, offline, quitForUpdate,
}: DesktopOptions) {
  const userData = app.getPath('userData');
  if (offline()) {
    installOfflineRequestGuard(session.defaultSession);
  }
  const tokenStore = new NaiTokenStore(
    path.join(userData, 'auth', 'novelai-token.v1.json'),
    safeStorage,
  );
  const trustedFrame = (event: Electron.IpcMainInvokeEvent) =>
    isTrustedAuthFrame(event, getWindow()?.webContents, resolveHtmlPath('index.html'));
  const tags = startTagSearch(path.join(dataDir, 'db.csv'), isDevelopment,
    reason => log.warn('Tag autocomplete unavailable', reason));
  registerPreferences(ipcMain, trustedFrame, configPath, config, tags.search);
  const supportsMcp = process.platform === 'win32' || process.platform === 'linux';
  if (supportsMcp) clearStudioMcpSession(userData);
  const closeMcp = offline() || !supportsMcp ? undefined : registerStudioMcp(ipcMain, userData,
    app.isPackaged ? path.join(process.resourcesPath, 'studio-mcp.cjs') : path.resolve('tools/studio-mcp.cjs'),
    getWindow, trustedFrame);
  registerNaiAuth(ipcMain, tokenStore, offline, trustedFrame);
  registerImageBalance(ipcMain, tokenStore, offline, trustedFrame,
    (url, options) => session.defaultSession.fetch(url, options));
  registerDirectorTools(ipcMain, tokenStore, offline, trustedFrame,
    (url, options) => session.defaultSession.fetch(url, options));
  const projectService = new ProjectService(userData,
    isDevelopment
      ? path.join(__dirname, 'projects/projectWorker.ts') : path.join(__dirname, 'projectWorker.js'),
    (completed, total) => {
      const mainWindow = getWindow();
      if (mainWindow && !mainWindow.isDestroyed() && !mainWindow.webContents.isDestroyed())
        mainWindow.webContents.send('workspace-backup-progress', completed, total);
    });
  const lockVibe = registerVibeIpc(userData, offline, trustedFrame, projectService);
  const transport = createNaiTransport(tokenStore, offline, firstGenerationObserver(userData));
  const generation = new WorkspaceGeneration({
    store: projectService,
    journal: new GenerationJournal(userData),
    offline,
    sendImage: (bytes, signal) => transport.sendImage(bytes, signal),
  });
  registerGeneration(ipcMain, generation, trustedFrame);
  const { projectClose, converting } = registerProjectTools(
    userData, trustedFrame, getWindow, projectService, generation,
  );
  registerDesktopUpdates(userData, trustedFrame, getWindow, offline(), () => {
    const mainWindow = getWindow();
    const queue = generation.queueStatus().queue;
    return !mainWindow || mainWindow.isDestroyed() || networkMode.restarting ||
      converting() || projectService.hasPending() || generation.hasWork() ||
      !!queue?.running || !!queue?.items.some(item => item.status === 'pending');
  }, quitForUpdate);
  registerNetworkMode(ipcMain, networkMode, trustedFrame, () => {
    if (generation.hasWork()) throw new Error('Generation is active or has an unsaved result');
    app.relaunch();
    setImmediate(() => app.quit());
  });

  return {
    projectClose,
    cancelGeneration: () => generation.cancel(),
    shutdown() {
      const failed = shutdownDesktop({
        lockVibe,
        closeMcp,
        cancelGeneration: () => generation.cancel(),
        stopTags: tags.stop,
        closeProjects: () => projectService.close(),
        lockToken: () => tokenStore.lock(),
      });
      if (failed.length) log.warn('Desktop cleanup failed', failed);
    },
  };
}
