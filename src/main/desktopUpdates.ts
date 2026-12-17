import { tx } from '../interfaceLanguage';
import appMetadata from '../../release/app/package.json';
import { PRODUCT_NAME } from '../appIdentity';
import { WindowsUpdate } from './windowsUpdate';
import downloadAsset from './updateAsset';
import prepareInstaller from './windowsInstaller';
import { registerStudioUpdates } from './studioUpdates';
import path from 'path';
import { app, dialog, ipcMain, session, shell, type BrowserWindow } from 'electron';

export function registerDesktopUpdates(
  userData: string,
  trustedFrame: (event: Electron.IpcMainInvokeEvent) => boolean,
  getWindow: () => BrowserWindow | null,
  offline: boolean,
  busy: () => boolean,
  quit: () => void,
) {
  const current = app.isPackaged ? app.getVersion() : appMetadata.version;
  const windows = app.isPackaged && process.platform === 'win32' && process.arch === 'x64'
    ? new WindowsUpdate({
        folder: path.join(userData, 'updates-v1'), current, download: downloadAsset,
        busy,
        approve: async version => {
          const mainWindow = getWindow();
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
        quit,
      }) : undefined;
  registerStudioUpdates(ipcMain, trustedFrame, {
    file: path.join(userData, 'studio-updates.json'),
    current, windows,
    offline,
    packaged: app.isPackaged,
    request: (url, options) => session.defaultSession.fetch(url, options),
    openExternal: (url) => shell.openExternal(url),
  });
}
