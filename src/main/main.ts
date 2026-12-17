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
import { FORK_APP_ID, PRODUCT_NAME } from '../appIdentity';
import { usesDevelopmentAssets, resolvePreloadPath, startDesktop } from './desktopStartup';
import { createRuntimeOptions } from '../runtimeOptions';
import { registerDesktopIpc } from './desktopIpc';
import { NetworkModeSettings } from './networkMode';
import fs from 'node:fs/promises';
import path from 'path';
import {
  app,
  BrowserWindow,
  shell,
  screen,
  dialog,
} from 'electron';
import log from 'electron-log';
import MenuBuilder from './menu';
import { resolveHtmlPath } from './util';
import webpackPaths from '../../.erb/configs/webpack.paths';
import { readConfig } from './config';
import contextMenu from 'electron-context-menu';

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

let workspace: ReturnType<typeof registerDesktopIpc>;
let installingUpdate = false;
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

  workspace.projectClose.reset();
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
    workspace.cancelGeneration();
    workspace.projectClose.setRendererState('gone');
  });
  mainWindow.on('unresponsive', () => { if (!rendererGone) workspace.projectClose.setRendererState('unresponsive'); });
  mainWindow.on('responsive', () => { if (!rendererGone) workspace.projectClose.setRendererState(); });
  mainWindow.webContents.on('did-finish-load', () => { rendererGone = false; workspace.projectClose.setRendererState(); });

  mainWindow.on('close', (e) => {
    if (networkMode.restarting || installingUpdate) return; // UI already awaited saveAll before relaunch.
    if (!workspace.projectClose.request()) e.preventDefault();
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
      workspace = registerDesktopIpc({
        getWindow: () => mainWindow,
        configPath, config, dataDir, isDevelopment, networkMode,
        offline: () => runtimeOptions.offline,
        quitForUpdate: () => { installingUpdate = true; app.quit(); },
      });
      app.on('will-quit', workspace.shutdown);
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
