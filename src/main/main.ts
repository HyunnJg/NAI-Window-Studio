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
import * as net from 'node:net';
import path from 'path';
import {
  app,
  session,
  BrowserWindow,
  shell,
  ipcMain,
  screen,
  webContents,
  dialog,
  safeStorage,
} from 'electron';
import log from 'electron-log';
import MenuBuilder from './menu';
import { copyImageToClipboard } from './imageClipboard';
import { resolveHtmlPath } from './util';
import { v4 as uuidv4 } from 'uuid';
const sharp = require('sharp');
const native = require('sdsnative');
const { exiftool } = require('exiftool-vendored');
const chokidar = require('chokidar');
import webpackPaths from '../../.erb/configs/webpack.paths';
import { Config } from './config';
import { spawn } from 'child_process';
import fsExtra from 'fs-extra';
import LocalAIService from './localai';
const StreamZip = require('node-stream-zip');

import contextMenu from 'electron-context-menu';
import * as electronDL from 'electron-dl';
import { createGzip } from 'zlib';
import { ImageOptimizeMethod } from '../renderer/backend';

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
const requireOnline = () => {
  if (runtimeOptions.offline) {
    throw new Error('This operation is disabled in offline preview');
  }
};
let tagMap: Map<string, any> = new Map();

async function listFilesInDirectory(dir: any) {
  try {
    const files = await fs.readdir(dir);
    return files; // Return the list of files
  } catch (err: any) {
    if (err.code === 'ENOENT') {
      return [];
    } else {
      throw err;
    }
  }
}

// Function to get the MIME type based on file extension
function getMimeType(filePath: any) {
  const ext = path.extname(filePath).toLowerCase();
  switch (ext) {
    case '.jpeg':
    case '.jpg':
      return 'image/jpeg';
    case '.png':
      return 'image/png';
    case '.gif':
      return 'image/gif';
    case '.pdf':
      return 'application/pdf';
    case '.txt':
      return 'text/plain';
    case '.html':
      return 'text/html';
    default:
      return 'application/octet-stream';
  }
}

// Function to read file as Data URL
async function readFileAsDataURL(filePath: any) {
  try {
    const data = await fs.readFile(filePath);
    const mimeType = getMimeType(filePath);
    const base64Data = data.toString('base64');
    const dataURL = `data:${mimeType};base64,${base64Data}`;
    return dataURL;
  } catch (err) {
    console.error('Error reading file:', err);
    throw err;
  }
}

const DEFAULT_APP_DIR = developmentProfile.appDirectory;
let APP_DIR = DEFAULT_APP_DIR;

let projectClose: ProjectCloseCoordinator | undefined;
let installingUpdate = false;
let workspaceGeneration: WorkspaceGeneration | undefined;
let config: Config = {};

ipcMain.handle('get-config', async (event) => {
  return config;
});

ipcMain.handle('set-config', async (event, newConfig) => {
  await fs.writeFile(
    path.join(DEFAULT_APP_DIR, 'config.json'),
    JSON.stringify(newConfig),
    'utf-8',
  );
  config = newConfig;
  setInterfaceLanguage(config.workspaceLanguage);
});

ipcMain.handle('get-version', async (event) => {
  return app.getVersion();
});

ipcMain.handle('open-web-page', async (event, url) => {
  requireOnline();
  await shell.openExternal(url);
});

ipcMain.handle('show-file', async (event, arg) => {
  shell.showItemInFolder(path.join(APP_DIR, arg));
});

const AdmZip = require('adm-zip');

const fsSync = require('fs');
const tar = require('tar-fs');
const tarStream = require('tar-stream');
const fs = require('fs').promises;

ipcMain.handle('zip-files', async (event, files, outPath) => {
  const dir = path.dirname(APP_DIR + '/' + outPath);
  files = files.map((x: any) => ({
    name: x.name,
    path: APP_DIR + '/' + x.path,
  }));
  await fs.mkdir(dir, { recursive: true });
  const pack = tarStream.pack();

  pack.pipe(fsSync.createWriteStream(APP_DIR + '/' + outPath));
  let done = 0;
  for (const file of files) {
    mainWindow!.webContents.send('zip-progress', {
      done: done,
      total: files.length,
    });
    await new Promise((resolve, reject) => {
      const srcPath = file.path;
      const destPath = file.name;
      const size = fsSync.statSync(srcPath).size;
      const stream = fsSync.createReadStream(srcPath);
      const entry = pack.entry({ name: destPath, size: size });
      stream.on('error', reject);
      entry.on('error', reject);
      entry.on('finish', resolve);
      stream.pipe(entry);
    });
    done++;
  }
  pack.finalize();
});

ipcMain.handle('unzip-files', async (event, zipPath, outPath) => {
  outPath = APP_DIR + '/' + outPath;
  await fs.mkdir(outPath, { recursive: true });
  const stream = fsSync.createReadStream(zipPath).pipe(tar.extract(outPath));
  await new Promise((resolve, reject) => {
    stream.on('finish', resolve);
    stream.on('error', reject);
  });
});

ipcMain.handle('search-tags', async (event, word) => {
  return native.search(tagDBId, word);
});

ipcMain.handle('list-files', async (event, arg) => {
  return await listFilesInDirectory(APP_DIR + '/' + arg);
});

ipcMain.handle('read-file', async (event, filename) => {
  const data = await fs.readFile(APP_DIR + '/' + filename, 'utf-8');
  return data;
});

ipcMain.handle('write-file', async (event, filename, data) => {
  const dir = path.dirname(APP_DIR + '/' + filename);
  await fs.mkdir(dir, { recursive: true });
  const tmpFile = APP_DIR + '/' + uuidv4();
  await fs.writeFile(tmpFile, data, 'utf-8');
  await fs.rename(tmpFile, APP_DIR + '/' + filename, { recursive: true });
});

ipcMain.handle('copy-file', async (event, src, dest) => {
  const dir = path.dirname(APP_DIR + '/' + dest);
  await fs.mkdir(dir, { recursive: true });
  await fs.copyFile(APP_DIR + '/' + src, APP_DIR + '/' + dest);
});

ipcMain.handle('read-data-file', async (event, arg) => {
  return await readFileAsDataURL(APP_DIR + '/' + arg);
});

ipcMain.handle('write-data-file', async (event, filename, data) => {
  const binaryData = Buffer.from(data, 'base64');
  const dir = path.dirname(APP_DIR + '/' + filename);
  await fs.mkdir(dir, { recursive: true });
  const tmpFile = APP_DIR + '/' + uuidv4();
  await fs.writeFile(tmpFile, binaryData);
  await fs.rename(tmpFile, APP_DIR + '/' + filename, { recursive: true });
});

ipcMain.handle('rename-file', async (event, oldfile, newfile) => {
  const oldPath = path.join(APP_DIR, oldfile);
  const newPath = path.join(APP_DIR, newfile);
  watchHandles.delete(oldPath);
  watchHandles.delete(newPath);
  return await fs.rename(APP_DIR + '/' + oldfile, APP_DIR + '/' + newfile);
});

ipcMain.handle('rename-dir', async (event, oldfile, newfile) => {
  const platform = os.platform();

  if (platform === 'win32') {
    // What the fuck windows
    await fsExtra.copy(APP_DIR + '/' + oldfile, APP_DIR + '/' + newfile);
    await fsExtra.rmdir(APP_DIR + '/' + oldfile, { recursive: true });
  } else {
    return await fs.rename(APP_DIR + '/' + oldfile, APP_DIR + '/' + newfile);
  }
});

ipcMain.handle('delete-file', async (event, filename) => {
  return await fs.unlink(APP_DIR + '/' + filename);
});

ipcMain.handle('delete-dir', async (event, filename) => {
  return await fs.rmdir(APP_DIR + '/' + filename, { recursive: true });
});

ipcMain.handle('trash-file', async (event, filename) => {
  await shell.trashItem(path.join(APP_DIR, filename));
});

ipcMain.handle('close', async (event) => {
  if (isTrustedAuthFrame(event, mainWindow?.webContents, resolveHtmlPath('index.html'))) projectClose?.finish();
});

ipcMain.handle('exist-file', async (event, filename) => {
  try {
    await fs.access(APP_DIR + '/' + filename);
    return true;
  } catch (e) {
    return false;
  }
});

ipcMain.handle('download', async (event, url, dest, filename) => {
  requireOnline();
  dest = path.join(APP_DIR, dest);
  await fs.mkdir(dest, { recursive: true });
  const options = {
    directory: dest,
    saveAs: false,
    openFolderWhenDone: false,
    filename,
    onProgress: (progress: any) => {
      mainWindow!.webContents.send('download-progress', progress);
    },
  };
  try {
    await electronDL.download(mainWindow!, url, options);
  } catch (e) {
    if (!(e instanceof electronDL.CancelError)) {
      console.error(e);
    }
  }
});

ipcMain.handle(
  'resize-image',
  async (event, { inputPath, outputPath, maxWidth, maxHeight, optimize }) => {
    inputPath = APP_DIR + '/' + inputPath;
    outputPath = APP_DIR + '/' + outputPath;
    const dir = path.dirname(outputPath);
    await fs.mkdir(dir, { recursive: true });
    let instance = sharp(inputPath).resize(maxWidth, maxHeight, {
      fit: sharp.fit.inside,
      withoutEnlargement: true,
    });
    if (optimize === ImageOptimizeMethod.LOSSY) {
      instance = instance.webp({
        quality: 80,
        lossless: false,
      });
    }
    if (optimize === ImageOptimizeMethod.LOSSLESS) {
      instance = instance.webp({
        lossless: true,
      });
    }
    await instance.toFile(outputPath);
  },
);

ipcMain.handle('select-dir', async () => {
  const { canceled, filePaths } = await dialog.showOpenDialog(mainWindow!, {
    properties: ['openDirectory'],
  });
  if (canceled) {
    return;
  } else {
    return filePaths[0];
  }
});

ipcMain.handle('select-file', async () => {
  const { canceled, filePaths } = await dialog.showOpenDialog(mainWindow!, {
    properties: ['openFile'],
  });
  if (canceled) {
    return;
  } else {
    return filePaths[0];
  }
});

ipcMain.handle('copy-image-to-clipboard', async (event, imagePath) => {
  await copyImageToClipboard(APP_DIR + '/' + imagePath);
});

const util = require('util');
const { exec } = require('child_process');
const execPromise = util.promisify(exec);

const dirWatchHandles = new Map<string, any>();
const watchHandles = new Map<string, any>();
const exclusiveCounter = new Map<string, number>();
let isWritingExifData = false;
const os = require('os');

async function openImageEditor(inputPath: string) {
  const editor = config.imageEditor ?? 'photoshop';
  const homeDir = os.homedir();
  const gimpBaseDirCand1 = path.join(homeDir, 'AppData', 'Local', 'Programs');
  const gimpBaseDirCand2 = 'C:\\Program Files';
  async function findGimpPath(baseDir: string) {
    const platform = os.platform();

    if (platform === 'win32') {
      const gimpDir = 'GIMP 2';
      const binDir = 'bin';
      const gimpPath = path.join(baseDir, gimpDir, binDir);
      const files = await fs.readdir(gimpPath);
      const gimpExecutable = files.find(
        (file: string) => file.startsWith('gimp-') && file.endsWith('.exe'),
      );
      if (gimpExecutable) {
        return path.join(gimpPath, gimpExecutable);
      } else {
        throw new Error('GIMP executable not found.');
      }
    } else if (platform === 'darwin') {
      return '/Applications/GIMP.app';
    } else {
      throw new Error('Unsupported platform: ' + platform);
    }
  }

  const commonPaths = [
    'C:\\Program Files\\Adobe\\Adobe Photoshop CC 2019\\Photoshop.exe',
    'C:\\Program Files\\Adobe\\Adobe Photoshop CC 2020\\Photoshop.exe',
    'C:\\Program Files\\Adobe\\Adobe Photoshop CC 2021\\Photoshop.exe',
    'C:\\Program Files\\Adobe\\Adobe Photoshop 2022\\Photoshop.exe',
    'C:\\Program Files\\Adobe\\Adobe Photoshop 2023\\Photoshop.exe',
    'C:\\Program Files\\Adobe\\Adobe Photoshop 2024\\Photoshop.exe',
    '/Applications/Adobe Photoshop CC 2019/Adobe Photoshop CC 2019.app',
    '/Applications/Adobe Photoshop CC 2020/Adobe Photoshop CC 2020.app',
    '/Applications/Adobe Photoshop CC 2021/Adobe Photoshop CC 2021.app',
    '/Applications/Adobe Photoshop 2022/Adobe Photoshop 2022.app',
    '/Applications/Adobe Photoshop 2023/Adobe Photoshop 2023.app',
    '/Applications/Adobe Photoshop 2024/Adobe Photoshop 2024.app',
  ];

  async function findPhotoshopPath(paths: string[]) {
    for (let photoshopPath of paths) {
      if (
        await fs
          .access(photoshopPath)
          .then(() => true)
          .catch(() => false)
      ) {
        return photoshopPath;
      }
    }
    return null;
  }

  const editorsToTry = ['photoshop', 'gimp', 'mspaint'];
  editorsToTry.splice(editorsToTry.indexOf(editor), 1);
  editorsToTry.unshift(editor);
  const runProgram = async (program: string) => {
    const command =
      os.platform() === 'win32'
        ? `"${program}" "${path.resolve(inputPath)}"`
        : `open -a "${program}" "${path.resolve(inputPath)}"`;

    exec(command, (err: any) => {
      if (err) {
        console.error(`Error opening Photoshop: ${err.message}`);
        return;
      }
      console.log('Image editor opened successfully.');
    });
  };
  for (const edi of editorsToTry) {
    switch (edi) {
      case 'photoshop':
        try {
          const photoshopPath = await findPhotoshopPath(commonPaths);
          if (photoshopPath) {
            runProgram(photoshopPath);
            return;
          }
        } catch (e) {}
        break;
      case 'gimp':
        try {
          const gimpPath = await findGimpPath(gimpBaseDirCand1);
          if (gimpPath) {
            runProgram(gimpPath);
            return;
          }
        } catch (e) {}
        try {
          const gimpPath = await findGimpPath(gimpBaseDirCand2);
          if (gimpPath) {
            runProgram(gimpPath);
            return;
          }
        } catch (e) {}
        break;
      case 'mspaint':
        if (os.platform() === 'win32') {
          runProgram('mspaint');
          return;
        }
        break;
    }
  }
}

ipcMain.handle('open-image-editor', async (event, inputPath) => {
  await openImageEditor(APP_DIR + '/' + inputPath);
});

ipcMain.handle('watch-image', async (event, inputPath) => {
  const orgDir = inputPath.split('/').slice(0, -1).join('/');
  inputPath = path.join(APP_DIR, inputPath);
  const dir = path.dirname(inputPath);
  console.log(orgDir);
  const curPath = path.join(dir, path.basename(inputPath));

  let tags = null;
  if (watchHandles.has(curPath) && watchHandles.get(curPath) !== 'null') {
    tags = watchHandles.get(curPath);
  } else {
    try {
      tags = await exiftool.read(curPath);
    } catch (e) {
      console.error('Could not read exif:', curPath, e);
    }
  }
  if (!dirWatchHandles.has(dir)) {
    const handle = chokidar.watch(dir, {
      persistent: true,
      ignoreInitial: true,
      usePolling: false,
    });

    handle.on('change', async (changedPath: string) => {
      console.log('File changed:', changedPath);
      const candPath = path.join(dir, path.basename(changedPath));
      if (watchHandles.has(candPath)) {
        console.log('Image changed:', changedPath);
        if (!isWritingExifData) {
          if (watchHandles.get(candPath) !== 'null') {
            const trigger = (dur: number, retry: boolean) => {
              const myCounter = (exclusiveCounter.get(changedPath) ?? 0) + 1;
              exclusiveCounter.set(changedPath, myCounter);
              setTimeout(async () => {
                if (exclusiveCounter.get(changedPath) !== myCounter) {
                  return;
                }
                try {
                  isWritingExifData = true;
                  await exiftool.write(changedPath, watchHandles.get(candPath));
                  console.log(
                    'Exif data written:',
                    orgDir + '/' + path.basename(changedPath),
                  );
                  mainWindow!.webContents.send(
                    'image-changed',
                    orgDir + '/' + path.basename(changedPath),
                  );
                } catch (e) {
                } finally {
                  isWritingExifData = false;
                  exclusiveCounter.delete(changedPath);
                }
                if (retry) {
                  setTimeout(() => {
                    trigger(0, false);
                  }, dur);
                }
              }, 1000);
            };
            trigger(4000, true);
          }
          mainWindow!.webContents.send(
            'image-changed',
            orgDir + '/' + path.basename(changedPath),
          );
        }
      }
    });

    dirWatchHandles.set(dir, handle);
  }
  watchHandles.set(curPath, tags ?? 'null');
});

ipcMain.handle('unwatch-image', async (event, inputPath) => {
  const dir = path.dirname(inputPath);
  const curPath = path.join(dir, path.basename(inputPath));
  watchHandles.delete(curPath);
});

ipcMain.handle('load-model', async (event, modelPath) => {
  requireOnline();
  modelPath = path.resolve(path.join(APP_DIR, modelPath));
  await localAI.loadModel(modelPath, config.useCUDA ?? false);
});

ipcMain.handle('extract-zip', async (event, zipPath, outPath) => {
  const platform = os.platform();

  if (platform === 'win32') {
    const dir = path.join(APP_DIR, outPath);
    const zip = new StreamZip.async({ file: path.join(APP_DIR, zipPath) });

    let numExtracted = 0;
    const entries = Object.values(await zip.entries());
    zip.on('extract', (entry: any, file: any) => {
      numExtracted++;
      mainWindow!.webContents.send('download-progress', {
        percent: numExtracted / entries.length,
      });
    });
    await fs.mkdir(dir, { recursive: true });
    await zip.extract(null, dir);
    await zip.close();
  } else {
    const command = `unzip -o "${APP_DIR}/${zipPath}" -d "${APP_DIR}/${outPath}"`;
    await execPromise(command);
  }
});

ipcMain.handle('lookup-tag', (event, word) => {
  return tagMap.get(word);
});

let localAIRunning = false;

function checkPort(port: number) {
  return new Promise<boolean>((resolve, reject) => {
    const server = net.createServer();

    server.once('error', (err: NodeJS.ErrnoException) => {
      if (err.code === 'EADDRINUSE') {
        resolve(false); // Port is in use
      } else {
        reject(err); // Other errors
      }
    });

    server.once('listening', () => {
      server.close(() => {
        resolve(true); // Port is available
      });
    });

    server.listen(port);
  });
}

async function findAvailablePort(startPort: number) {
  let port = startPort;
  while (!(await checkPort(port))) {
    port++;
  }
  return port;
}

async function spawnLocalAI() {
  localAI.port = await findAvailablePort(5353);
  const localaiProcess = spawn(
    path.join(APP_DIR, 'localai', 'localai'),
    ['--port', localAI.port.toString()],
    {
      stdio: 'inherit',
      windowsHide: true,
    },
  );
  localAIRunning = true;
  localaiProcess.on('close', (code) => {
    localAIRunning = false;
  });

  const killIt = () => {
    localaiProcess.kill();
  };
  process.on('uncaughtException', killIt);
  process.on('SIGINT', killIt);
  process.on('SIGTERM', killIt);
  mainWindow!.on('close', killIt);
}

ipcMain.handle('spawn-local-ai', async (event) => {
  requireOnline();
  if (!localAIRunning) {
    await spawnLocalAI();
  }
});

ipcMain.handle('is-local-ai-running', async (event) => {
  return localAIRunning;
});

const qualityMap: any = {
  low: 320,
  normal: 640,
  high: 1024,
  veryhigh: 1536,
  veryveryhigh: 2048,
};

ipcMain.handle('remove-bg', async (event, inputImageBase64, outputPath) => {
  requireOnline();
  outputPath = path.join(APP_DIR, outputPath);
  await localAI.runModel(
    inputImageBase64,
    qualityMap[config.removeBgQuality ?? 'normal'],
    outputPath,
  );
});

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
    prepend: (defaultActions, params, browserWindow) => {
      console.log(params.mediaType);
      console.log(params.altText);
      console.log(params.titleText);
      const handleContextAlt = (altContext: any) => {
        if (altContext.type === 'image') {
          return [
            {
              label: tx('해당 이미지를 다른 씬으로 복사'),
              click: () => {
                mainWindow!.webContents.send('copy-image', altContext);
              },
            },
            {
              label: tx('해당 이미지를 복제'),
              click: () => {
                mainWindow!.webContents.send('duplicate-image', altContext);
              },
            },
          ];
        } else {
          return [
            {
              label: tx('해당 씬을 맨위로 이동'),
              click: () => {
                mainWindow!.webContents.send('move-scene-front', altContext);
              },
            },
            {
              label: tx('해당 씬을 맨뒤로 이동'),
              click: () => {
                mainWindow!.webContents.send('move-scene-back', altContext);
              },
            },
            {
              label: tx('해당 씬을 복제'),
              click: () => {
                mainWindow!.webContents.send('duplicate-scene', altContext);
              },
            },
          ];
        }
      };
      if (params.mediaType === 'image' && params.altText) {
        try {
          const altContext = JSON.parse(params.altText);
          return handleContextAlt(altContext);
        } catch (e) {
          console.error(e);
        }
      }
      if (params.mediaType === 'none' && params.titleText) {
        try {
          const altContext = JSON.parse(params.titleText);
          return handleContextAlt(altContext);
        } catch (e) {
          console.error(e);
        }
      }
      return [];
    },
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

const localAI = new LocalAIService('http://127.0.0.1');

async function init() {
  await fs.mkdir(DEFAULT_APP_DIR, { recursive: true });
  try {
    config = JSON.parse(
      await fs.readFile(path.join(DEFAULT_APP_DIR, 'config.json'), 'utf-8'),
    );
  } catch (e) {}
  setInterfaceLanguage(config?.workspaceLanguage);
  const dbCsvContent = await fs.readFile(path.join(dataDir, 'db.csv'), 'utf-8');
  tagDBId = native.createDB('danbooru');
  native.loadDB(tagDBId, dbCsvContent);
  dbCsvContent.split('\n').forEach((x: string) => {
    const comps: string[] = x.split(',');
    if (comps.length !== 4) return;
    tagMap.set(comps[0], {
      word: comps[0],
      normalized: comps[0],
      freq: parseInt(comps[2]),
      category: parseInt(comps[1]),
      redirect: comps[3],
      priority: 0,
    });
  });
  await initFolder();
}

async function initFolder() {
  APP_DIR = storageDirectory(developmentProfile, config.saveLocation, APP_DIR);
  await fs.mkdir(APP_DIR, { recursive: true });
  if (config.refreshImage) {
    const handle = chokidar.watch(APP_DIR, {
      persistent: true,
      ignoreInitial: true,
      usePolling: false,
    });
    handle.on('change', async (changedPath: string) => {
      let curPath = path.relative(APP_DIR, changedPath);
      const comps = curPath.split(path.sep);
      if (comps.length === 0) return;
      if (comps[0] === '.') {
        comps.shift();
      }
      if (comps[0] === 'outs' || comps[0] === 'inpaints') {
        mainWindow!.webContents.send('image-changed', comps.join('/'));
      }
    });
  }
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
        // APP_DIR = app.getPath('userData');
      });
    },
    logError: (error) => log.error('Desktop initialization failed', error),
    showError: (title, message) => dialog.showErrorBox(title, message),
    quit: () => app.exit(1),
  });
}
