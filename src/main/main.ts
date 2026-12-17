import { tx, setInterfaceLanguage } from '../interfaceLanguage';
/* eslint global-require: off, no-console: off, promise/always-return: off */

/**
 * This module executes inside of electron's main process. You can start
 * electron renderer process from here and communicate with the other processes
 * through IPC.
 *
 * When running `npm run build` or `npm run build:main`, this file is compiled to
 * `./src/main.js` using webpack. This gives us some performance wins.
 */
import developmentProfile from './profileBootstrap';
import appMetadata from '../../release/app/package.json';
import { FORK_APP_ID, PRODUCT_NAME } from '../appIdentity';
import { storageDirectory } from './developmentProfile';
import { usesDevelopmentAssets, resolvePreloadPath, startDesktop } from './desktopStartup';
import { createRuntimeOptions } from '../runtimeOptions';
import { WindowsUpdate } from './windowsUpdate';
import downloadAsset from './updateAsset';
import prepareInstaller from './windowsInstaller';
import { registerStudioUpdates } from './studioUpdates';
import { installOfflineRequestGuard } from './offlineNetwork';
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
import { registerNaiAuth, registerImageBalance, isTrustedAuthFrame } from './nai/authIpc';
import { registerDirectorTools } from './nai/directorToolsIpc';
import { GenerationJournal } from './nai/generationJournal';
import { WorkspaceGeneration } from './nai/workspaceGeneration';
import { clearStudioMcpSession, registerStudioMcp } from './studioMcp';
import { registerGeneration } from './nai/generationIpc';
import { createNaiTransport } from './nai/electronTransport';
import { firstGenerationObserver } from './nai/generationDiagnostics';
import { ProjectService } from './projects/projectService';
import { ProjectCloseCoordinator } from './projects/projectClose';
import registerResultExport from './projects/resultExport';
import { registerWorkspaceBackup } from './projects/workspaceBackupIpc';
import registerImageConversion from './imageConversion';
import { registerProjects } from './projects/projectIpc';
import { PromptLibraryStore } from './prompts/promptLibraryStore';
import { registerPromptLibrary } from './prompts/promptLibraryIpc';
import { NetworkModeSettings, registerNetworkMode } from './networkMode';
import fs from 'node:fs/promises';
import path from 'path';
import {
  app,
  session,
  BrowserWindow,
  shell,
  ipcMain,
  screen,
  dialog,
  safeStorage,
} from 'electron';
import log from 'electron-log';
import MenuBuilder from './menu';
import { resolveHtmlPath } from './util';
import webpackPaths from '../../.erb/configs/webpack.paths';
import { readConfig, registerPreferences } from './config';
import contextMenu from 'electron-context-menu';

const native = require('sdsnative');
let tagDBId = -1;

let mainWindow: BrowserWindow | null = null;
if (developmentProfile.active) {
  // electron-log v4 may cache its fallback directory independently of app.setPath.
  log.transports.file.resolvePath = () => path.join(app.getPath('logs'), 'main.log');
}
const networkMode = new NetworkModeSettings(
  path.join(app.getPath('userData'), 'network-mode.v1.json'),
  developmentProfile.explicit,
  process.env,
);
const runtimeOptions = createRuntimeOptions(
  { ...process.env, SDSTUDIO_OFFLINE: networkMode.current === 'offline' ? '1' : '0' },
  developmentProfile.active,
);
const DEFAULT_APP_DIR = developmentProfile.appDirectory;
const configPath = path.join(DEFAULT_APP_DIR, 'config.json');

let projectClose: ProjectCloseCoordinator | undefined;
let installingUpdate = false;
let workspaceGeneration: WorkspaceGeneration | undefined;
let config: Awaited<ReturnType<typeof readConfig>>;

if (process.env.NODE_ENV === 'production') {
  const sourceMapSupport = require('source-map-support');
  sourceMapSupport.install();
}

const isDebug =
  process.env.NODE_ENV === 'development' || process.env.DEBUG_PROD === 'true';
const isDevelopment = usesDevelopmentAssets(app.isPackaged, process.env.NODE_ENV);

if (isDebug && !runtimeOptions.offline) {
  require('electron-debug')({ showDevTools: true });
}

const installExtensions = async () => {
  const installer = require('electron-devtools-installer');
  const forceDownload = !!process.env.UPGRADE_EXTENSIONS;
  const extensions = ['REACT_DEVELOPER_TOOLS'];

  return installer
    .default(
      extensions.map((name) => installer[name]),
      forceDownload,
    )
    .catch(console.log);
};

const RESOURCES_PATH = app.isPackaged
  ? path.join(process.resourcesPath, 'assets')
  : path.join(__dirname, '../../assets');

app.commandLine.appendSwitch('remote-allow-origins', 'http://localhost:8315');

const getAssetPath = (...paths: string[]): string => {
  return path.join(RESOURCES_PATH, ...paths);
};

if (process.platform === 'win32') app.setAppUserModelId(FORK_APP_ID);

const createWindow = async () => {
  if (isDebug && !runtimeOptions.offline) {
    await installExtensions();
  }

  const primaryDisplay = screen.getPrimaryDisplay();
  const { width, height } = primaryDisplay.workAreaSize;

  projectClose?.reset();
  mainWindow = new BrowserWindow({
    title: PRODUCT_NAME,
    show: false,
    width: width,
    height: height,
    minWidth: runtimeOptions.mockBackend ? 360 : 1024,
    minHeight: runtimeOptions.mockBackend ? 600 : 728,
    icon: getAssetPath(process.platform === 'win32' ? 'icon.ico' : 'icon.png'),
    webPreferences: {
      preload: resolvePreloadPath(__dirname, isDevelopment),
      additionalArguments: [
        ...(runtimeOptions.offline ? ['--sdstudio-offline'] : []),
        ...(runtimeOptions.mockBackend ? ['--sdstudio-mock-backend'] : []),
      ],
    },
  });

  if (process.platform === 'win32' && app.isPackaged)
    mainWindow.setAppDetails({ appId: FORK_APP_ID, appIconPath: getAssetPath('icon.ico'), appIconIndex: 0 });

  contextMenu({
    window: mainWindow,
    showSearchWithGoogle: !runtimeOptions.offline,
    showLookUpSelection: !runtimeOptions.offline,
  });

  mainWindow.loadURL(resolveHtmlPath('index.html'));

  mainWindow.on('ready-to-show', () => {
    if (!mainWindow) {
      throw new Error('"mainWindow" is not defined');
    }
    if (process.env.START_MINIMIZED) {
      mainWindow.minimize();
    } else {
      mainWindow.show();
    }
  });

  let rendererGone = false;
  mainWindow.webContents.on('render-process-gone', () => {
    rendererGone = true;
    workspaceGeneration?.cancel();
    projectClose?.setRendererState('gone');
  });
  mainWindow.on('unresponsive', () => { if (!rendererGone) projectClose?.setRendererState('unresponsive'); });
  mainWindow.on('responsive', () => { if (!rendererGone) projectClose?.setRendererState(); });
  mainWindow.webContents.on('did-finish-load', () => { rendererGone = false; projectClose?.setRendererState(); });

  mainWindow.on('close', (e) => {
    if (networkMode.restarting || installingUpdate) return; // UI already awaited saveAll before relaunch.
    if (!projectClose?.request()) e.preventDefault();
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });

  const menuBuilder = new MenuBuilder(mainWindow);
  menuBuilder.buildMenu();
  mainWindow.setMenu(null);

  // Open urls in the user's browser
  mainWindow.webContents.setWindowOpenHandler((edata) => {
    if (!runtimeOptions.offline) shell.openExternal(edata.url);
    return { action: 'deny' };
  });
};

const dataDir = isDevelopment
  ? path.join(webpackPaths.appPath, 'data')
  : path.join(__dirname, '../../data');

async function init() {
  await fs.mkdir(DEFAULT_APP_DIR, { recursive: true });
  config = await readConfig(configPath);
  setInterfaceLanguage(config.workspaceLanguage);
  const dbCsvContent = await fs.readFile(path.join(dataDir, 'db.csv'), 'utf-8');
  tagDBId = native.createDB('danbooru');
  native.loadDB(tagDBId, dbCsvContent);
  // Existing profiles may still point at a custom V3 storage directory.
  const directory = storageDirectory(developmentProfile, config.saveLocation, DEFAULT_APP_DIR);
  await fs.mkdir(directory, { recursive: true });
}

const gotTheLock = app.requestSingleInstanceLock();

if (!gotTheLock) {
  app.quit();
} else {
  app.on('second-instance', (event, commandLine, workingDirectory) => {
    // Someone tried to run a second instance, we should focus our window.
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });
  /**
   * Add event listeners...
   */

  app.on('window-all-closed', () => {
    // Respect the OSX convention of having the application in memory even
    // after all windows have been closed
    if (process.platform !== 'darwin') {
      app.quit();
    }
  });

  void startDesktop({
    ready: () => app.whenReady(),
    initialize: init,
    open: async () => {
      if (runtimeOptions.offline) {
        installOfflineRequestGuard(session.defaultSession);
      }
      const tokenStore = new NaiTokenStore(
        path.join(app.getPath('userData'), 'auth', 'novelai-token.v1.json'),
        safeStorage,
      );
      const trustedFrame = (event: Electron.IpcMainInvokeEvent) =>
        isTrustedAuthFrame(event, mainWindow?.webContents, resolveHtmlPath('index.html'));
      registerPreferences(ipcMain, trustedFrame, configPath, config, query => native.search(tagDBId, query));
      const supportsMcp = process.platform === 'win32' || process.platform === 'linux';
      if (supportsMcp) clearStudioMcpSession(app.getPath('userData'));
      const closeMcp = runtimeOptions.offline || !supportsMcp ? undefined : registerStudioMcp(ipcMain, app.getPath('userData'),
        app.isPackaged ? path.join(process.resourcesPath, 'studio-mcp.cjs') : path.resolve('tools/studio-mcp.cjs'),
        () => mainWindow, trustedFrame);
      const offline = () => runtimeOptions.offline;
      registerNaiAuth(ipcMain, tokenStore, offline, trustedFrame);
      registerImageBalance(ipcMain, tokenStore, offline, trustedFrame,
        (url, options) => session.defaultSession.fetch(url, options));
      registerDirectorTools(ipcMain, tokenStore, offline, trustedFrame,
        (url, options) => session.defaultSession.fetch(url, options));
      const keys = new Map<Provider, NaiTokenStore>();
      for (const provider of PROVIDERS) {
        const store = new NaiTokenStore(
          path.join(app.getPath('userData'), 'auth', `${provider}-key.v1.json`),
          safeStorage, process.platform, `sdstudio-${provider}-key`,
          provider === 'vertexAccount' ? normalizeVertexAccount : undefined,
        );
        keys.set(provider, store);
        registerNaiAuth(ipcMain, store, offline, trustedFrame, `${provider}-auth`);
        app.on('will-quit', () => store.lock());
      }
      const customKeys = compatibleKeys(ipcMain, path.join(app.getPath('userData'), 'auth'), safeStorage,
        event => trustedFrame(event) && !offline());
      app.on('will-quit', () => customKeys.lock());
      const readProvider = (provider: Provider, connection?: CompatibleConnection) =>
        provider === 'compatible' ? customKeys.read(connection) : keys.get(provider)!.read();
      const catalog = modelCatalog(readProvider);
      const usage = usageBook(path.join(app.getPath('userData'), 'vibe-months.v1.json'));
      ipcMain.handle('vibe-models', (event, provider, refresh, connection) =>
        catalog(provider, refresh === true, () => trustedFrame(event) && !offline(), connection));
      ipcMain.handle('vibe-months', event => trustedFrame(event) ? usage.summary() : undefined);
      registerGeminiCuts(ipcMain, readProvider, offline, trustedFrame, undefined, usage.record);
      const projectService = new ProjectService(app.getPath('userData'),
        usesDevelopmentAssets(app.isPackaged, process.env.NODE_ENV)
          ? path.join(__dirname, 'projects/projectWorker.ts') : path.join(__dirname, 'projectWorker.js'),
        (completed, total) => {
          if (mainWindow && !mainWindow.isDestroyed() && !mainWindow.webContents.isDestroyed())
            mainWindow.webContents.send('workspace-backup-progress', completed, total);
        });
      registerReview(ipcMain, projectService, readProvider, offline, trustedFrame, undefined, usage.record);
      const promptLibrary = new PromptLibraryStore(app.getPath('userData'));
      registerPromptLibrary(ipcMain, promptLibrary,
        event => isTrustedAuthFrame(event, mainWindow?.webContents, resolveHtmlPath('index.html')));
      const generationTransport = createNaiTransport(tokenStore, () => runtimeOptions.offline,
        firstGenerationObserver(app.getPath('userData')));
      workspaceGeneration = new WorkspaceGeneration({ store: projectService, journal: new GenerationJournal(app.getPath('userData')), offline: () => runtimeOptions.offline,
        sendImage: (bytes, signal) => generationTransport.sendImage(bytes, signal) });
      registerGeneration(ipcMain, workspaceGeneration, (event) => isTrustedAuthFrame(event, mainWindow?.webContents, resolveHtmlPath('index.html')));
      app.on('will-quit', () => { closeMcp?.(); workspaceGeneration?.cancel(); });
      app.on('will-quit', () => projectService.close());
      const converting = registerImageConversion(ipcMain, projectService, app.getPath('userData'), trustedFrame, async () => {
        if (!mainWindow) return undefined;
        const result = await dialog.showOpenDialog(mainWindow, {
          title: tx('변환 이미지 저장 폴더'), properties: ['openDirectory', 'createDirectory'],
        });
        return result.canceled ? undefined : result.filePaths[0];
      });
      const current = app.isPackaged ? app.getVersion() : appMetadata.version;
      const windows = app.isPackaged && process.platform === 'win32' && process.arch === 'x64'
        ? new WindowsUpdate({
            folder: path.join(app.getPath('userData'), 'updates-v1'), current, download: downloadAsset,
            busy: () => {
              const queue = workspaceGeneration?.queueStatus().queue;
              return !mainWindow || mainWindow.isDestroyed() || networkMode.restarting ||
                converting() || projectService.hasPending() || !!workspaceGeneration?.hasWork() ||
                !!queue?.running || !!queue?.items.some(item => item.status === 'pending');
            },
            approve: async version => {
              if (!mainWindow) return false;
              const result = await dialog.showMessageBox(mainWindow, {
                type: 'question', title: PRODUCT_NAME,
                message: tx('{0} 버전을 설치하고 작업실을 다시 시작할까요?', version),
                detail: tx('현재 설치 위치와 사용자 범위를 유지합니다. 설치본은 앱의 배포 키로 확인하며 Windows 코드 서명은 없습니다.'),
                buttons: [tx('취소'), tx('설치하고 다시 시작')], defaultId: 0, cancelId: 0,
              });
              return result.response === 1;
            },
            prepare: prepareInstaller,
            quit: () => { installingUpdate = true; app.quit(); },
          }) : undefined;
      registerStudioUpdates(ipcMain, trustedFrame, {
        file: path.join(app.getPath('userData'), 'studio-updates.json'),
        current, windows,
        offline: runtimeOptions.offline,
        packaged: app.isPackaged,
        request: (url, options) => session.defaultSession.fetch(url, options),
        openExternal: (url) => shell.openExternal(url),
      });
      registerResultExport(ipcMain, projectService, app.getPath('userData'),
        event => isTrustedAuthFrame(event, mainWindow?.webContents, resolveHtmlPath('index.html')),
        async (defaultPath, extension) => {
          if (!mainWindow) return undefined;
          const result = await dialog.showSaveDialog(mainWindow, { defaultPath, filters: [{ name: extension.toUpperCase(), extensions: [extension] }] });
          return result.canceled ? undefined : result.filePath;
        });
      registerProjects(
        ipcMain,
        projectService,
        (event) => isTrustedAuthFrame(
          event, mainWindow?.webContents, resolveHtmlPath('index.html'),
        ),
        (action, id) => workspaceGeneration!.withProjectMutation(action, id),
      );
      registerWorkspaceBackup(ipcMain, projectService, promptLibrary, trustedFrame,
        action => workspaceGeneration!.withProjectMutation(action),
        async (restore) => {
          if (!mainWindow) return undefined;
          const selection = await dialog.showOpenDialog(mainWindow, {
            title: restore ? tx('복원할 작업실 백업 폴더 선택') : tx('작업실 백업을 저장할 위치 선택'),
            properties: restore ? ['openDirectory'] : ['openDirectory', 'createDirectory'],
          });
          return selection.canceled ? undefined : selection.filePaths[0];
        });
      projectClose = new ProjectCloseCoordinator(
        () => mainWindow?.webContents.send('workspace-close-request'),
        () => mainWindow?.close(),
        async (state) => {
          const window = mainWindow;
          if (!window || window.isDestroyed()) return false;
          const result = await dialog.showMessageBox(window, {
            type: 'warning',
            title: state === 'gone' ? tx('화면이 중단됐습니다') : tx('화면이 응답하지 않습니다'),
            message: tx('저장하지 않은 입력·생성 결과를 확인할 수 없습니다. 저장하지 않고 닫으시겠습니까?'),
            detail: tx('메모리에만 남은 PNG는 사라질 수 있습니다. 저장된 프로젝트 파일은 삭제하지 않습니다. 진행 중이던 저장은 다음 실행에서 확인해야 하며, 남은 잠금이나 부분 기록을 자동 정리하지 않습니다.'),
            buttons: [state === 'gone' ? tx('취소') : tx('기다리기'), tx('저장하지 않고 닫기')],
            defaultId: 0, cancelId: 0, noLink: true,
          });
          return result.response === 1 && mainWindow === window && !window.isDestroyed();
        },
        () => !workspaceGeneration?.hasWork(),
      );
      projectClose.register(ipcMain, (event) => isTrustedAuthFrame(event, mainWindow?.webContents, resolveHtmlPath('index.html')));
      registerNetworkMode(
        ipcMain,
        networkMode,
        (event) => isTrustedAuthFrame(
          event, mainWindow?.webContents, resolveHtmlPath('index.html'),
        ),
        () => {
          if (workspaceGeneration?.hasWork()) throw new Error('Generation is active or has an unsaved result');
          app.relaunch();
          setImmediate(() => app.quit());
        },
      );
      app.on('will-quit', () => tokenStore.lock());
      await createWindow();
      app.on('activate', () => {
        // On macOS it's common to re-create a window in the app when the
        // dock icon is clicked and there are no other windows open.
        if (mainWindow === null) void createWindow().catch((error) => {
          log.error('Window activation failed', error);
          dialog.showErrorBox(tx('{0} 시작 실패', PRODUCT_NAME), String(error));
          app.exit(1);
        });
      });
    },
    logError: (error) => log.error('Desktop initialization failed', error),
    showError: (title, message) => dialog.showErrorBox(title, message),
    quit: () => app.exit(1),
  });
}
